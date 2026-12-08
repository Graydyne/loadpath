// Films one loop of a hero, frame by frame on the kit's virtual clock, and encodes it, and takes
// its posters (the payoff, as reduced motion shows it). Needs the dev server (npm run dev) and
// ffmpeg on the PATH.
//
//   --hero demo (default): the L-bracket demo, index.html: docs/images/demo-dark.mp4,
//     demo-{dark,light}.gif, demo-poster-{dark,light}.png
//   --hero link: the README hero, link.html: docs/images/hero-{dark,light}.{gif,mp4},
//     hero-poster-{dark,light}.png
//
//   node scripts/export.mjs [--hero link] [--url http://127.0.0.1:5199/] [--themes dark,light]
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { launch } from "./browser.mjs"

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : fallback
}
const HEROES = {
  demo: {
    page: "",
    name: "demo",
    poster: "demo-poster",
    size: { width: 960, height: 640 },
    mp4: ["dark"],
  },
  link: {
    page: "link.html",
    name: "hero",
    poster: "hero-poster",
    size: { width: 960, height: 600 },
    mp4: ["dark", "light"],
  },
}
const HERO = HEROES[arg("hero", "demo")]
if (HERO === undefined) throw new Error(`--hero is one of ${Object.keys(HEROES).join(", ")}`)
const URL_BASE = new URL(HERO.page, arg("url", "http://127.0.0.1:5199/")).href
const THEMES = arg("themes", "dark,light").split(",")
const OUT = fileURLToPath(new URL("../../images/", import.meta.url))
const SIZE = HERO.size
const FPS = 25
const GIF_FPS = 15
const GIF_LIMIT = 5 * 1024 * 1024

const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args])
const mb = (path) => `${(statSync(path).size / 1024 / 1024).toFixed(2)} MB`

/** One frame on the kit's virtual clock, which it publishes at window.__stageshow. */
// oxlint-disable-next-line no-underscore-dangle -- the kit's name for its recorder hook
const step = (p) => p.evaluate(() => window.__stageshow.clock.step(1))

async function page(browser, theme, { record, reduced }) {
  const context = await browser.newContext({
    viewport: SIZE,
    deviceScaleFactor: 2,
    reducedMotion: reduced ? "reduce" : "no-preference",
  })
  const p = await context.newPage()
  await p.goto(`${URL_BASE}?theme=${theme}${record ? `&record=1&fps=${FPS}` : ""}`)
  await p.waitForSelector(".ss-stage")
  await p.evaluate(() => document.fonts.ready)
  return { p, context }
}

/** Frames in one loop: the gap between the first two times the script reaches its "run" beat. */
async function loopLength(browser, theme) {
  const { p, context } = await page(browser, theme, { record: true, reduced: false })
  const stage = p.locator(".ss-stage").first()
  const runs = []
  let last = null
  for (let n = 0; runs.length < 2; n++) {
    if (n > FPS * 60) throw new Error("the run beat did not come round twice in 60 s")
    await step(p)
    const mark = await stage.getAttribute("data-mark")
    if (mark === "run" && last !== "run") runs.push(n)
    last = mark
  }
  await context.close()
  return runs[1] - runs[0]
}

/** One loop from the stage's first frame, the loop's seam included. */
async function filmLoop(browser, theme, dir, frames) {
  const { p, context } = await page(browser, theme, { record: true, reduced: false })
  const stage = p.locator(".ss-stage").first()
  for (let n = 0; n < frames; n++) {
    await stage.screenshot({ path: join(dir, `${String(n).padStart(4, "0")}.png`) })
    await step(p)
  }
  await context.close()
}

async function poster(browser, theme) {
  const { p, context } = await page(browser, theme, { record: false, reduced: true })
  await p.waitForTimeout(800)
  const path = join(OUT, `${HERO.poster}-${theme}.png`)
  await p.locator(".ss-stage").first().screenshot({ path })
  await context.close()
  return path
}

function gif(frames, path, width) {
  const scale = `fps=${GIF_FPS},scale=${width}:-1:flags=lanczos`
  ffmpeg(
    "-framerate",
    String(FPS),
    "-i",
    join(frames, "%04d.png"),
    "-vf",
    `${scale},split[a][b];[a]palettegen=max_colors=192:stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle`,
    "-loop",
    "0",
    path,
  )
}

mkdirSync(OUT, { recursive: true })
const browser = await launch()
try {
  for (const theme of THEMES) {
    const frames = mkdtempSync(join(tmpdir(), `loadpath-hero-${theme}-`))
    try {
      const n = await loopLength(browser, theme)
      await filmLoop(browser, theme, frames, n)
      process.stdout.write(`${theme}: ${n} frames, ${(n / FPS).toFixed(2)} s\n`)
      if (HERO.mp4.includes(theme)) {
        const mp4 = join(OUT, `${HERO.name}-${theme}.mp4`)
        ffmpeg(
          "-framerate",
          String(FPS),
          "-i",
          join(frames, "%04d.png"),
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-crf",
          "20",
          "-preset",
          "slow",
          "-movflags",
          "+faststart",
          mp4,
        )
        process.stdout.write(`${mp4} ${mb(mp4)}\n`)
      }
      const out = join(OUT, `${HERO.name}-${theme}.gif`)
      gif(frames, out, SIZE.width)
      if (statSync(out).size > GIF_LIMIT) gif(frames, out, 800)
      process.stdout.write(`${out} ${mb(out)}\n`)
    } finally {
      rmSync(frames, { recursive: true, force: true })
    }
    process.stdout.write(`${await poster(browser, theme)}\n`)
  }
} finally {
  await browser.close()
}
