// The README hero's part: runs the bundled robot arm link sample (examples/robot-arm-link.*) in
// process with Loadpath's own session (gmsh, CalculiX, the server's pipeline), then draws each
// state with Loadpath's renderer from one fixed camera: grey, the agent's picks on the root bolt
// holes, the fixture glyphs, its picks on the payload bolt holes, the load glyphs, and the von
// Mises plot. Writes src/link/render/<theme>/<state>.png (transparent, 2× the stage size),
// src/link/render/frame.json (where the picks land, in stage pixels) and
// src/link/render/run.json (the setup and the run's summary). Run it with `npm run render:link`.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createSession, resolveTools } from "../../../../apps/server/src/index.ts"
import type { RenderOptions } from "../../../../packages/viewport/src/headless/render.ts"
import type { V3 } from "../../../../packages/viewport/src/headless/camera.ts"
import { commandSpec, type StudySnapshot } from "../../../../packages/contracts/src/index.ts"
import { facesPlace, placesOf } from "../../../../packages/study/src/index.ts"
import { fitFrame, renderClean, renderGround, type Frame, type Pick } from "./clean.ts"
import { basisOf, pngRgba } from "./png.ts"

const HERE = fileURLToPath(new URL("../../", import.meta.url))
const REPO = join(HERE, "../..")
const OUT = join(HERE, "src/link/render")

/** The sample's own setup, read from its study file, so the hero follows the sample. */
const study = JSON.parse(readFileSync(join(REPO, "examples/robot-arm-link.loadpath.json"), "utf8"))
const SETUP = [
  { cmd: "geometry.import", path: "robot-arm-link.step" },
  study.material,
  ...(study.items as { command: unknown }[]).map((i) => i.command),
  {
    cmd: "study.set",
    name: study.name,
    targetSafetyFactor: study.analysis.criteria.targetSafetyFactor,
  },
]

/** Stage pixels the part image covers, and the render's scale over them. */
const SIZE = { width: 640, height: 400 }
/** The viewport the ground (background and grid) fills, and where the part's box sits in it. */
const VIEWPORT = { width: 896, height: 602 }
const PART_AT = { x: 236, y: 70 }
const SCALE = 2
/** The app's isometric (from +X, −Y, +Z), turned a little towards the front so the link lies flatter. */
const TOWARD: V3 = [0.62, -1, 0.92]

const tenth = (n: number) => Math.round(n * 10) / 10

/** Clears every pixel of `rgba` that matches the grey part, leaving only the tinted faces. */
const overGrey = (rgba: Uint8Array, grey: Uint8Array) => {
  for (let p = 0; p < rgba.length; p += 4) {
    let d = 0
    for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs((rgba[p + c] ?? 0) - (grey[p + c] ?? 0)))
    if (d <= 4) rgba[p + 3] = 0
  }
}

const work = mkdtempSync(join(tmpdir(), "loadpath-hero-link-"))
copyFileSync(join(REPO, "examples/robot-arm-link.step"), join(work, "robot-arm-link.step"))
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
  const summary = (await run({ cmd: "results.summary" })) as { value?: unknown }
  // What the agent's pointer says over each pick, built as the app builds it (apps/web
  // lib/agent-phrase.ts): the command's "doing" and the session's words for the picked faces.
  const snap = (await session.snapshot()) as StudySnapshot
  const geometry = snap.geometry
  if (geometry.status !== "loaded") throw new Error("the part did not load")
  const places = placesOf(geometry.faces, geometry.features, geometry.bbox)
  const doing = (cmd: "support.add" | "load.add", kind: "support" | "load") => {
    const item = snap.items.find((i) => i.kind === kind)
    if (item === undefined) throw new Error(`the study has no ${kind}`)
    return `${commandSpec(cmd).doing} on ${facesPlace(places, item.faces)}`
  }
  const agent = {
    fixture: doing("support.add", "support"),
    load: doing("load.add", "load"),
    run: commandSpec("study.run").doing,
  }
  mkdirSync(OUT, { recursive: true })
  writeFileSync(
    join(OUT, "run.json"),
    `${JSON.stringify({ setup: SETUP, agent, summary: summary.value }, null, 2)}\n`,
  )
  await run({ cmd: "results.render", field: "setup", width: 800, height: 600 })
  await run({ cmd: "results.render", field: "vonMises", width: 800, height: 600 })
  const [setup, stress] = captured()
  if (!setup || !stress?.plot)
    throw new Error("the renders were not captured; is launch.mjs's hook in place?")
  const fixture = setup.glyphs?.find((g) => g.kind === "fixture")
  const load = setup.glyphs?.find((g) => g.kind === "load")
  if (!fixture || !load) throw new Error("the setup render has no fixture or load glyph")
  const grey: RenderOptions = { ...setup, glyphs: [], highlightFaces: [] }
  const tinted = (faces: readonly number[]): RenderOptions => ({
    ...grey,
    highlightFaces: [...faces],
  })
  // The bolt bores are too small for the renderer's glyphs from this camera (it hides a glyph it
  // cannot inset on a face), so the setup shows as tinted faces: the agent's violet while it picks,
  // then fixture green and load magenta. Each tint is a layer over the grey part (only the pixels
  // that differ), so the fixture and the load can show at once.
  const LAYERS: Record<string, { options: RenderOptions; pick: Pick; over?: true }> = {
    grey: { options: grey, pick: "selected" },
    pickFix: { options: tinted(fixture.faces), pick: "agent", over: true },
    fixed: { options: tinted(fixture.faces), pick: "fixture", over: true },
    pickLoad: { options: tinted(load.faces), pick: "agent", over: true },
    loaded: { options: tinted(load.faces), pick: "load", over: true },
    stress: { options: { ...stress, glyphs: [] }, pick: "selected" },
  }
  const basis = basisOf(TOWARD)
  const frame: Frame = fitFrame(
    basis,
    setup.surface.positions,
    SIZE.width * SCALE,
    SIZE.height * SCALE,
    12 * SCALE,
  )
  for (const theme of ["dark", "light"] as const) {
    mkdirSync(join(OUT, theme), { recursive: true })
    const ground = renderGround(
      frame,
      theme,
      setup.surface.positions,
      VIEWPORT.width * SCALE,
      VIEWPORT.height * SCALE,
      { x: PART_AT.x * SCALE, y: PART_AT.y * SCALE },
      SCALE,
    )
    writeFileSync(
      join(OUT, `${theme}/ground.png`),
      pngRgba(VIEWPORT.width * SCALE, VIEWPORT.height * SCALE, ground),
    )
    const base = renderClean(grey, frame, theme)
    for (const [name, layer] of Object.entries(LAYERS)) {
      const rgba = renderClean(layer.options, frame, theme, layer.pick)
      if (layer.over) overGrey(rgba, base)
      writeFileSync(join(OUT, `${theme}/${name}.png`), pngRgba(frame.width, frame.height, rgba))
      process.stdout.write(`${theme}/${name}.png\n`)
    }
  }
  // Where things land, in stage pixels over the image's box: the agent's pointer aims at these.
  const at = (p: V3) => {
    const u = p[0] * basis.right[0] + p[1] * basis.right[1] + p[2] * basis.right[2]
    const v = p[0] * basis.up[0] + p[1] * basis.up[1] + p[2] * basis.up[2]
    return {
      x: tenth((frame.offsetX + u * frame.scale) / SCALE),
      y: tenth((frame.offsetY - v * frame.scale) / SCALE),
    }
  }
  writeFileSync(
    join(OUT, "frame.json"),
    `${JSON.stringify(
      {
        size: SIZE,
        viewport: VIEWPORT,
        partAt: PART_AT,
        // robot-arm-link.step: the root bolt circle (R19.5 about the origin) and the payload bolt
        // circle (about x 200), top faces at z 8.5; a point on each circle's near side.
        root: at([7.5, -18, 8.5]),
        payload: at([207, -10, 8.5]),
        range: { min: stress.plot.range.min, max: stress.plot.range.max },
      },
      null,
      2,
    )}\n`,
  )
} catch (e) {
  // Said here, since the exit below would otherwise end the process before the error is printed.
  console.error(e)
  process.exitCode = 1
} finally {
  await session.execute({ cmd: "study.cancel" }, author).catch(() => undefined)
  rmSync(work, { recursive: true, force: true })
  process.exit()
}
