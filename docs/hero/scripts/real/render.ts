// Runs the hero's study in-process with Loadpath's own session (gmsh, CalculiX, the server's
// pipeline), then draws each state of the part with Loadpath's renderer from one fixed camera:
// grey, the holes as the agent picks them, the fixture and load glyphs, and the von Mises plot.
// Writes src/render/<theme>/<state>.png (transparent, 2× the stage size) and src/render/frame.json
// (where the holes and the part land, in stage pixels). Run it with `npm run render`.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { deflateSync } from "node:zlib"
import { fileURLToPath } from "node:url"
import { createSession, resolveTools } from "../../../../apps/server/src/index.ts"
import type { RenderOptions } from "../../../../packages/viewport/src/headless/render.ts"
import type { V3, ViewBasis } from "../../../../packages/viewport/src/headless/camera.ts"
import { fitFrame, renderClean, type Frame } from "./clean.ts"

const HERE = fileURLToPath(new URL("../../", import.meta.url))
const REPO = join(HERE, "../..")

/** The setup the terminal shows: the commands Claude sends through study_apply. */
const SETUP = [
  { cmd: "geometry.import", path: "l-bracket.step" },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: { names: ["hole1", "hole3"] } },
  { cmd: "load.add", kind: "force", target: "hole2", value: "500 N", direction: [0, 0, -1] },
  { cmd: "study.set", targetSafetyFactor: 2 },
]

/** Stage pixels the part image covers, and the render's scale over them. */
const SIZE = { width: 678, height: 486 }
const SCALE = 2
/** From behind the upright, above and to its left, Z up: the base top and its band of stress. */
const TOWARD: V3 = [-0.55, 1, 1.15]

const norm = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const basisOf = (toward: V3): ViewBasis => {
  const t = norm(toward)
  const k = t[2]
  const up = norm([-k * t[0], -k * t[1], 1 - k * t[2]])
  return { right: norm(cross([-t[0], -t[1], -t[2]], up)), up, toward: t }
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc = (buf: Uint8Array) => {
  let c = 0xffffffff
  for (const b of buf) c = (crcTable[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type: string, body: Uint8Array) => {
  const out = Buffer.alloc(12 + body.length)
  out.writeUInt32BE(body.length, 0)
  out.write(type, 4, "ascii")
  out.set(body, 8)
  out.writeUInt32BE(crc(out.subarray(4, 8 + body.length)), 8 + body.length)
  return out
}
const pngRgba = (w: number, h: number, rgba: Uint8Array) => {
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++)
    raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1)
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

const tenth = (n: number) => Math.round(n * 10) / 10

const work = mkdtempSync(join(tmpdir(), "loadpath-hero-render-"))
copyFileSync(join(REPO, "examples/l-bracket.step"), join(work, "l-bracket.step"))
const session = createSession({ workDir: work, tools: resolveTools() })
const author = { kind: "human", name: "hero" }
const run = async (command: unknown) => {
  const r = (await session.execute(command, author)) as { ok: boolean; error?: unknown }
  if (!r.ok) throw new Error(`${JSON.stringify(command)}: ${JSON.stringify(r).slice(0, 600)}`)
  return r
}
const captured = () => (globalThis as { heroRenders?: RenderOptions[] }).heroRenders ?? []

try {
  for (const c of SETUP) await run(c)
  await run({ cmd: "study.run" })
  // The run's own numbers, for the scene to read (src/run.ts): nothing in the demo is typed by hand.
  const summary = (await run({ cmd: "results.summary" })) as { value?: unknown }
  writeFileSync(
    join(HERE, "src/render/run.json"),
    `${JSON.stringify({ setup: SETUP, summary: summary.value }, null, 2)}\n`,
  )
  await run({ cmd: "results.render", field: "setup", width: 800, height: 600 })
  await run({ cmd: "results.render", field: "vonMises", width: 800, height: 600 })
  const [setup, stress] = captured()
  if (!setup || !stress?.plot)
    throw new Error("the renders were not captured; is launch.mjs's hook in place?")
  const fixture = setup.glyphs?.find((g) => g.kind === "fixture")
  const load = setup.glyphs?.find((g) => g.kind === "load")
  if (!fixture || !load) throw new Error("the setup render has no fixture or load glyph")
  const [hole1, hole3] = fixture.faces
  const [hole2] = load.faces
  const grey: RenderOptions = { ...setup, glyphs: [], highlightFaces: [] }
  const STATES: Record<string, RenderOptions> = {
    grey,
    pick1: { ...grey, highlightFaces: [hole1 ?? -1] },
    pick2: { ...grey, highlightFaces: [hole1 ?? -1, hole3 ?? -1] },
    fixed: { ...grey, glyphs: [fixture] },
    pick3: { ...grey, glyphs: [fixture], highlightFaces: [hole2 ?? -1] },
    loaded: { ...grey, glyphs: [fixture, load] },
    stress: { ...stress, glyphs: [fixture, load] },
  }
  const basis = basisOf(TOWARD)
  const frame: Frame = fitFrame(
    basis,
    setup.surface.positions,
    SIZE.width * SCALE,
    SIZE.height * SCALE,
    16 * SCALE,
  )
  for (const theme of ["dark", "light"] as const) {
    mkdirSync(join(HERE, `src/render/${theme}`), { recursive: true })
    for (const [name, options] of Object.entries(STATES)) {
      const rgba = renderClean(options, frame, theme)
      writeFileSync(
        join(HERE, `src/render/${theme}/${name}.png`),
        pngRgba(frame.width, frame.height, rgba),
      )
      process.stdout.write(`${theme}/${name}.png\n`)
    }
  }
  // Where things land, in stage pixels over the image's box: the cursor aims at these.
  const at = (p: V3) => {
    const u = p[0] * basis.right[0] + p[1] * basis.right[1] + p[2] * basis.right[2]
    const v = p[0] * basis.up[0] + p[1] * basis.up[1] + p[2] * basis.up[2]
    return {
      x: tenth((frame.offsetX + u * frame.scale) / SCALE),
      y: tenth((frame.offsetY - v * frame.scale) / SCALE),
    }
  }
  writeFileSync(
    join(HERE, "src/render/frame.json"),
    `${JSON.stringify(
      {
        size: SIZE,
        // l-bracket.step: base holes at (15, 25) and (45, 25), axis Z; upright hole at (30, z 20).
        hole1: at([15, 25, 5]),
        hole3: at([45, 25, 5]),
        hole2: at([30, 5, 20]),
        range: { min: stress.plot.range.min, max: stress.plot.range.max },
      },
      null,
      2,
    )}\n`,
  )
} finally {
  await session.execute({ cmd: "study.cancel" }, author).catch(() => undefined)
  rmSync(work, { recursive: true, force: true })
  process.exit(0)
}
