// Cutting a recorded take: which stretches play at real speed and which are sped up (with the
// speed shown in the corner), then the MP4, its poster and optionally a GIF, with ffmpeg.
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { chromium } from "playwright-core"
import {
  EVENTS_FILE,
  field,
  isBoolean,
  isString,
  listField,
  numberField,
  optionalField,
  parseAgentEvent,
  refuse,
  stringField,
} from "./demo-protocol.ts"

export const VIEWPORT = { width: 1280, height: 800 }
export const THEMES = ["dark", "light"] as const
export type Theme = (typeof THEMES)[number]

/** A moment in the take, in epoch ms. */
const MARK_KINDS = [
  "ready",
  "clip-start",
  "tool-use",
  "tool-result",
  "person",
  "done",
  "stop",
] as const
const isMarkKind = (value: unknown): value is Mark["kind"] => MARK_KINDS.some((k) => k === value)

export interface Mark {
  readonly at: number
  readonly kind: (typeof MARK_KINDS)[number]
  readonly tool?: string
  /** The tool call a tool-use or tool-result belongs to. */
  readonly id?: string
  /** The call moves the app's camera (a focus tool, or a view.focus command). */
  readonly camera?: boolean
}
/**
 * A raw recording and when it stopped (epoch ms). The stop anchors its timing: Playwright's video
 * begins at Chrome's first frame, which can come seconds after the page is created, but it ends
 * when the context closes.
 */
export interface RawVideo {
  readonly file: string
  readonly stoppedAt: number
}
export interface Timeline {
  readonly marks: Mark[]
  readonly videos: Partial<Record<Theme, RawVideo>>
}

const parseMark = (json: unknown, what: string): Mark => {
  const kind = field(json, "kind")
  return {
    at: numberField(json, "at", what),
    kind: isMarkKind(kind) ? kind : refuse(`${what}.kind`),
    ...optionalField(json, "tool", what, isString),
    ...optionalField(json, "id", what, isString),
    ...optionalField(json, "camera", what, isBoolean),
  }
}

/** A take's timeline.json, as record-demo.ts writes it. */
export const parseTimeline = (json: unknown, what: string): Timeline => {
  const videos = field(json, "videos")
  return {
    marks: listField(json, "marks", what, parseMark),
    videos: Object.fromEntries(
      THEMES.flatMap((theme) => {
        const video = field(videos, theme)
        const where = `${what}.videos.${theme}`
        return video === undefined
          ? []
          : [
              [
                theme,
                {
                  file: stringField(video, "file", where),
                  stoppedAt: numberField(video, "stoppedAt", where),
                },
              ],
            ]
      }),
    ),
  }
}

/** A piece of the raw video, played at `speed` (1 = real time). Seconds into the raw video. */
interface Segment {
  readonly from: number
  readonly to: number
  readonly speed: number
}

/**
 * Tools whose calls change what the app shows. The rest (reading the study, the skill, rendering
 * an image for the agent itself) leave the screen as it was, so they play fast.
 */
const ON_SCREEN = new Set([
  "geometry_import",
  "study_open",
  "study_apply",
  "study_run",
  "study_sweep",
  "history_undo",
  "report_export",
  "view_focus",
  "view_set",
])
/** Real-time seconds kept before a call, after its answer, and at each end of a long call. */
const LEAD_S = 0.3
const SETTLE_S = 2.5
const LONG_CALL_S = 4
/** After a camera move: its glide plus about 2 s held still, so the view can be read. */
const CAMERA_HOLD_S = 2.8

/** Whether a tool call moves the camera, from its name or the commands in its input. */
const movesCamera = (tool: string, input: unknown): boolean =>
  /focus/i.test(tool) || /"view\.focus"/.test(JSON.stringify(input ?? {}))

const total = (xs: readonly { from: number; to: number }[]) =>
  xs.reduce((sum, g) => sum + g.to - g.from, 0)
/** Speeds are powers of two, so the label on screen ("8×") is the exact speed-up. */
const powerOfTwo = (speed: number) => 2 ** Math.ceil(Math.log2(Math.max(1, speed) - 1e-9))

/**
 * Which stretches play at real speed: a moment of the app as the clip starts, each call or click
 * that changes the screen (from just before it until the app has settled; a long call such as a
 * solve keeps only its start and end), a camera move and its hold, and everything from the last
 * solve's contour appearing to the end. Between them, the waiting inside a long call (progress
 * moving) is sped up less than the waiting between calls, where nothing on screen changes. If the
 * real-time parts alone overrun `target`, they speed up too. Anything before the clip's start
 * (the app loading, the prelude) is cut.
 */
const planSegments = (
  marks: readonly Mark[],
  startedAt: number,
  duration: number,
  target: number,
): Segment[] => {
  const t = (m: Mark) => (m.at - startedAt) / 1000
  const opening =
    marks.find((m) => m.kind === "clip-start") ?? marks.find((m) => m.kind === "ready")
  const start = opening === undefined ? 0 : Math.max(0, t(opening) - 0.3)
  const keep: [number, number][] = [[start, start + 1.2]]
  const busy: [number, number][] = []
  for (const m of marks) {
    if (m.kind === "person") keep.push([t(m) - LEAD_S, t(m) + SETTLE_S])
    if (m.kind !== "tool-use") continue
    if (m.camera !== true && (m.tool === undefined || !ON_SCREEN.has(m.tool))) continue
    const a = t(m)
    const result = marks.find((r) => r.kind === "tool-result" && r.id === m.id)
    const b = result === undefined ? a + 2 : t(result)
    if (m.camera === true) keep.push([a - LEAD_S, Math.max(b, a) + CAMERA_HOLD_S])
    else if (b - a <= LONG_CALL_S) keep.push([a - LEAD_S, b + SETTLE_S])
    else keep.push([a - LEAD_S, a + 2], [b - 1.5, b + SETTLE_S])
    busy.push([a, b])
  }
  // The contour is the payoff: from just before the last solve's answer to the end, nothing is
  // sped up. Without a solve in the clip, the last 3 s.
  const solved = marks.findLast(
    (m) => m.kind === "tool-result" && m.tool === "study_run" && t(m) > start,
  )
  keep.push([solved === undefined ? duration - 3 : t(solved) - 1.5, duration])
  // Clamp to the clip, sort and merge overlaps.
  const merged: [number, number][] = []
  for (const [a0, b0] of keep
    .map(([a, b]): [number, number] => [Math.max(start, a), Math.min(duration, b)])
    .filter(([a, b]) => b > a)
    .toSorted((x, y) => x[0] - y[0])) {
    const last = merged.at(-1)
    if (last !== undefined && a0 <= last[1] + 0.5) last[1] = Math.max(last[1], b0)
    else merged.push([a0, b0])
  }
  const gaps: { from: number; to: number; busy: boolean }[] = []
  let cursor = start
  for (const [a, b] of [...merged, [duration, duration] as [number, number]]) {
    if (a > cursor) {
      const mid = (cursor + a) / 2
      gaps.push({ from: cursor, to: a, busy: busy.some(([x, y]) => mid > x && mid < y) })
    }
    cursor = Math.max(cursor, b)
  }
  const realTotal = merged.reduce((sum, [a, b]) => sum + b - a, 0)
  const busyTotal = total(gaps.filter((g) => g.busy))
  const idleTotal = total(gaps.filter((g) => !g.busy))
  // Progress gets about a sixth of the clip, at 8× or more; waiting gets what is left, at 16× or more.
  const busySpeed = powerOfTwo(Math.max(8, busyTotal / Math.max(target / 6, 1)))
  const idleBudget = Math.max(target - realTotal - busyTotal / busySpeed, 1)
  const idleSpeed = powerOfTwo(Math.max(16, idleTotal / idleBudget))
  const fastLength = busyTotal / busySpeed + idleTotal / idleSpeed
  // The real-time parts round to the nearest power of two, so the cut lands near `target`.
  const realSpeed =
    2 ** Math.max(0, Math.round(Math.log2(realTotal / Math.max(target - fastLength, 1))))
  return [
    ...merged.map(([from, to]) => ({ from, to, speed: realSpeed })),
    ...gaps.map((g) => ({ from: g.from, to: g.to, speed: g.busy ? busySpeed : idleSpeed })),
  ].toSorted((x, y) => x.from - y.from)
}

/**
 * Turn the agent's events (work/agent-events.jsonl) into marks. A failed call changed nothing on
 * screen, so it is left out; a call moved the camera if its tool or its commands say so.
 */
export const agentMarks = (work: string): Mark[] => {
  const file = join(work, EVENTS_FILE)
  if (!existsSync(file)) return []
  const events = readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => parseAgentEvent(JSON.parse(line)))
  const failed = new Set(
    events.flatMap((e) => (e.kind === "tool-result" && e.isError === true ? [e.id] : [])),
  )
  return events.flatMap((e): Mark[] => {
    if (e.kind === "clip-start") return [{ at: e.at, kind: e.kind }]
    if (e.kind === "person") return [{ at: e.at, kind: e.kind, id: e.id }]
    if (failed.has(e.id)) return []
    const camera = e.kind === "tool-use" && movesCamera(e.tool, e.input)
    return [{ at: e.at, kind: e.kind, tool: e.tool, id: e.id, ...(camera ? { camera } : {}) }]
  })
}

// ── ffmpeg ────────────────────────────────────────────────────────────────────────────────────

const run = (cmd: string, args: readonly string[]) =>
  new Promise<string>((ok, no) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] })
    let out = ""
    let err = ""
    child.stdout.on("data", (d: Buffer) => (out += d.toString()))
    child.stderr.on("data", (d: Buffer) => (err += d.toString()))
    child.on("exit", (code) =>
      code === 0 ? ok(out) : no(new Error(`${cmd} exited ${code}: ${err.slice(-2000)}`)),
    )
  })

/** Playwright's webm has no reliable duration header; ffprobe reads it from the stream. */
const probe = async (file: string): Promise<number> =>
  Number(
    (
      await run("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "csv=p=0",
        file,
      ])
    ).trim(),
  )

const mb = (f: string) => `${(statSync(f).size / 1024 / 1024).toFixed(1)} MB`
/** Where the speed label sits in the 1280×800 frame: bottom left, just right of the axis triad. */
const LABEL_AT = { x: 84, y: VIEWPORT.height - 44 }

/** Render "8×" labels as transparent PNGs (this ffmpeg may lack drawtext), one per speed. */
const renderLabels = async (speeds: readonly number[], dir: string) => {
  const browser = await chromium.launch({ channel: "chrome", headless: true })
  const page = await browser.newPage({ viewport: { width: 200, height: 60 } })
  const files = new Map<number, string>()
  for (const speed of speeds) {
    await page.setContent(
      `<body style="margin:0;background:transparent"><span id="l" style="display:inline-block;` +
        `padding:3px 9px;border-radius:999px;background:rgba(10,10,12,.78);color:#fff;` +
        `font:600 14px/20px Inter,-apple-system,system-ui,sans-serif;` +
        `font-variant-numeric:tabular-nums">${speed}×</span></body>`,
    )
    const file = join(dir, `label-${speed}x.png`)
    await page.locator("#l").screenshot({ path: file, omitBackground: true })
    files.set(speed, file)
  }
  await browser.close()
  return files
}

export interface CutOptions {
  /** Output path without extension, e.g. docs/images/real-run; the light theme adds "-light". */
  readonly out: string
  readonly themes: readonly Theme[]
  /** About how long the cut should be. */
  readonly seconds: number
  /** Also write a GIF this wide that fits this many bytes (fewer frames and colours until it does). */
  readonly gif?: { readonly width: number; readonly maxBytes: number }
}

/**
 * Write <out>.mp4 and <out>.png (the poster: the take's last frame, the contoured part where the
 * take ends on one) per theme, and <out>.gif if asked. The poster also opens the cut for 0.1 s, so
 * GitHub and players show it before playing (a single frame is lost when the fps filter merges it
 * with the next piece's first frame).
 */
export const cut = async (timeline: Timeline, work: string, options: CutOptions) => {
  mkdirSync(dirname(options.out), { recursive: true })
  for (const theme of options.themes) {
    const video = timeline.videos[theme]
    if (video === undefined) continue
    const duration = await probe(video.file)
    const startedAt = video.stoppedAt - duration * 1000
    const segments = planSegments(timeline.marks, startedAt, duration, options.seconds)
    const length = segments.reduce((sum, g) => sum + (g.to - g.from) / g.speed, 0)
    writeFileSync(join(work, `segments-${theme}.json`), `${JSON.stringify(segments, null, 2)}\n`)
    // Each sped-up piece carries its speed in the corner, so the cut never passes for real time.
    const speeds = [...new Set(segments.map((g) => g.speed).filter((v) => v > 1))]
    const labels = await renderLabels(speeds, work)
    const name = theme === "dark" ? options.out : `${options.out}-${theme}`
    const poster = `${name}.png`
    // prettier-ignore
    await run("ffmpeg", ["-y", "-v", "error", "-sseof", "-0.2", "-i", video.file, "-frames:v", "1", poster])
    const inputs = ["-i", video.file, "-framerate", "30", "-loop", "1", "-t", "0.1", "-i", poster]
    const same = "setsar=1,format=yuv420p"
    const filters = [
      `[1:v]scale=${VIEWPORT.width}:${VIEWPORT.height},${same}[p]`,
      ...segments.map((g, i) => {
        const piece = `[0:v]trim=start=${g.from.toFixed(3)}:end=${g.to.toFixed(3)},setpts=(PTS-STARTPTS)/${g.speed}`
        const label = labels.get(g.speed)
        if (label === undefined) return `${piece},${same}[s${i}]`
        inputs.push("-i", label)
        const n = inputs.filter((arg) => arg === "-i").length - 1
        return `${piece}[b${i}];[b${i}][${n}:v]overlay=${LABEL_AT.x}:${LABEL_AT.y}:eof_action=repeat,${same}[s${i}]`
      }),
    ]
    const concat = `[p]${segments.map((_, i) => `[s${i}]`).join("")}concat=n=${segments.length + 1}:v=1:a=0,fps=30[v]`
    const mp4 = `${name}.mp4`
    // prettier-ignore
    await run("ffmpeg", [
      "-y", "-v", "error", ...inputs,
      "-filter_complex", [...filters, concat].join(";"), "-map", "[v]",
      "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p",
      "-movflags", "+faststart", mp4,
    ])
    process.stdout.write(`${theme}: ${length.toFixed(1)} s from ${duration.toFixed(1)} s raw\n`)
    process.stdout.write(`  ${mp4} (${mb(mp4)}), poster ${poster}\n`)
    if (options.gif === undefined) continue
    const gif = `${name}.gif`
    for (const [fps, colors] of [
      [15, 256],
      [12, 256],
      [12, 128],
      [10, 96],
      [8, 64],
    ] as const) {
      // prettier-ignore
      await run("ffmpeg", [
        "-y", "-v", "error", "-i", mp4, "-filter_complex",
        `fps=${fps},scale=${options.gif.width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
        gif,
      ])
      if (statSync(gif).size <= options.gif.maxBytes) break
    }
    process.stdout.write(`  ${gif} (${mb(gif)})\n`)
  }
}
