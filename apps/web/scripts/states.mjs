#!/usr/bin/env node
// Render every /states gallery entry in both themes in headless Chrome, run the design-rule checks
// (src/gallery/design-rules.ts) on each, and optionally save screenshots and a contact sheet.
//
//   bun run --cwd apps/web test:states -- [--area verdict-run] [--id some-id]
//        [--theme dark|light] [--shots <dir>] [--url http://127.0.0.1:5173]
//
// It starts its own Vite dev server (no live reload, so edits mid-run cannot reload a page) and
// its own headless Chrome, each on a free port the OS picks, printed at the start: runs never
// share a port or attach to another run's browser. --url uses a running server instead. Exit code 1
// when any entry breaks a rule or fails to render. Chrome comes from $CHROME or the macOS default.
// Entries render in a tab that is replaced every 20 entries, and at once when its renderer crashes
// or hangs (the entry is then retried once): scripts/states/run-jobs.ts.
import { spawn } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer as createNetServer } from "node:net"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { mergeHeights } from "./states/heights.ts"
import { runJobs } from "./states/run-jobs.ts"
import { evaluate, navigate, openChromeTab } from "./states/tab.ts"

const args = process.argv.slice(2).filter((a) => a !== "--")
const opt = (name, fallback = null) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const area = opt("area")
const only = opt("id")
const themes = opt("theme") ? [opt("theme")] : ["dark", "light"]
const shots = opt("shots") ? resolve(opt("shots")) : null
const freePort = () =>
  new Promise((ok, no) => {
    const s = createNetServer()
    s.once("error", no)
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address()
      s.close(() => ok(port))
    })
  })
const chromePath =
  process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const log = (text) => process.stdout.write(`${text}\n`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── Vite ──────────────────────────────────────────────────────────────────────────────────────
let base = opt("url")
let vite = null
if (!base) {
  const { createServer } = await import("vite")
  const root = fileURLToPath(new URL("..", import.meta.url))
  vite = await createServer({
    root,
    configFile: join(root, "vite.config.ts"),
    server: {
      port: await freePort(),
      strictPort: true,
      host: "127.0.0.1",
      hmr: false,
      watch: null,
    },
    logLevel: "silent",
  })
  await vite.listen()
  base = `http://127.0.0.1:${vite.config.server.port}`
}
log(`gallery at ${base}/states`)

// ── Chrome over CDP ───────────────────────────────────────────────────────────────────────────
const profile = mkdtempSync(join(tmpdir(), "loadpath-states-"))
const chrome = spawn(
  chromePath,
  [
    "--headless=new",
    // Port 0: Chrome picks a free one and writes it to DevToolsActivePort in the profile.
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "about:blank",
  ],
  { stdio: "ignore" },
)
// Chrome dies with the runner: on any exit, a crash included, and when it is interrupted.
process.on("exit", () => chrome.kill())
for (const sig of ["SIGINT", "SIGTERM"])
  process.on(sig, () => {
    chrome.kill()
    process.exit(130)
  })
let cdpPort = null
for (let i = 0; i < 100 && cdpPort === null; i++) {
  try {
    const port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0])
    await fetch(`http://127.0.0.1:${port}/json/version`)
    cdpPort = port
  } catch {
    await sleep(100)
  }
}
if (cdpPort === null) throw new Error(`Chrome did not start (set $CHROME?)`)
log(`chrome on CDP port ${cdpPort}`)

// Console errors, exceptions and dialogs of the entry being rendered (cleared before each one).
const errors = []
/** A fresh tab set up for gallery frames: UTC clock, 1280×900, dialogs dismissed. */
const openTab = async () => {
  const tab = await openChromeTab(cdpPort)
  tab.onEvent(({ method, params }) => {
    // An entry that opens alert/confirm/beforeunload must not block the run.
    if (method === "Page.javascriptDialogOpening") {
      errors.push(`dialog opened: ${typeof params.message === "string" ? params.message : ""}`)
      tab.send("Page.handleJavaScriptDialog", { accept: false }).catch(() => {})
    }
    if (method === "Runtime.exceptionThrown")
      errors.push(params.exceptionDetails.exception?.description?.split("\n")[0] ?? "exception")
    if (method === "Runtime.consoleAPICalled" && params.type === "error")
      errors.push(
        params.args
          .map((a) => a.value ?? a.description)
          .join(" ")
          .slice(0, 200),
      )
  })
  await tab.send("Runtime.enable")
  await tab.send("Page.enable")
  // Clock times render in one zone wherever this runs (the gallery's own clock is fixed: clock.ts).
  await tab.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" })
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  })
  return tab
}

// ── Entries ───────────────────────────────────────────────────────────────────────────────────
const listTab = await openTab()
await navigate(listTab, `${base}/states?frame=1&id=__list__`)
const listed = await evaluate(
  listTab,
  `import("/src/gallery/registry.ts").then((m) => m.ENTRIES.map((e) => ({ id: e.id, area: e.area, component: e.component, state: e.state, media: e.media ?? "screen" })))`,
)
await listTab.close()
const entries = listed.filter((e) => (!area || e.area === area) && (!only || e.id === only))
if (entries.length === 0) log(`No gallery entries${area ? ` in area ${area}` : ""}.`)

const label = ({ e, theme }) => `${e.area} ${e.id} (${e.component}, ${e.state}) [${theme}]`
/** Renders one entry in one theme, runs the design rules, and takes its screenshot. */
const visit = async (tab, { e, theme }) => {
  await tab.send("Emulation.setEmulatedMedia", { media: e.media === "print" ? "print" : "" })
  errors.length = 0
  await navigate(tab, `${base}/states?frame=1&id=${encodeURIComponent(e.id)}&theme=${theme}`)
  const violations = await evaluate(
    tab,
    `new Promise((ok, no) => { const t0 = performance.now(); const poll = () => window.loadpathGallery ? ok() : performance.now() - t0 > 15000 ? no(new Error("no gallery frame after 15 s")) : setTimeout(poll, 50); poll() }).then(() => Promise.race([window.loadpathGallery.ready, new Promise((_, no) => setTimeout(() => no(new Error("not ready after 15 s")), 15000))])).then(() => window.loadpathGallery.check())`,
  )
  if (!Array.isArray(violations))
    throw new Error("no result: the entry navigated away or the check failed")
  // An entry that shows an error state throws on purpose with a message starting "Gallery:".
  const unexpected = errors.filter((m) => !m.includes("Gallery:") && !m.startsWith("%o"))
  // How tall the entry's frame on the /states index is: recorded in heights.json below.
  const height = await evaluate(tab, `window.loadpathGallery.height()`)
  let file = null
  if (shots) {
    // Cropped to the component and what it portals out, never the whole frame (frame-size.ts).
    const box = await evaluate(tab, `window.loadpathGallery.box()`)
    const shot = await tab.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { ...box, scale: 1 },
    })
    file = `${e.area}--${e.id}--${theme}.png`
    writeFileSync(join(shots, file), Buffer.from(shot.data, "base64"))
  }
  return { violations, unexpected, file, height }
}

let failed = 0
const sheet = []
const heights = []
if (shots) mkdirSync(shots, { recursive: true })
await runJobs(
  entries.flatMap((e) => themes.map((theme) => ({ e, theme }))),
  {
    openTab,
    visit,
    // A renderer driven through a few hundred dev pages runs out of memory (run-jobs.ts).
    recycleEvery: 20,
    onRetry: (job, reason) => log(`↻ ${label(job)}: tab ${reason}; retrying in a fresh tab`),
    onOutcome: (job, outcome) => {
      if (!outcome.ok) {
        failed += 1
        log(`✗ ${label(job)}: did not render: ${outcome.error}`)
        return
      }
      const { violations, unexpected, file, height } = outcome.value
      heights.push({ id: job.e.id, height })
      if (unexpected.length > 0) {
        failed += 1
        log(`✗ ${label(job)}: console errors:\n    ${unexpected.join("\n    ")}`)
      }
      if (violations.length > 0) {
        failed += 1
        log(`✗ ${label(job)}`)
        for (const v of violations)
          log(`    ${v.rule}: "${v.text}" at ${v.where}\n      ${v.message}`)
      } else if (unexpected.length === 0) log(`✓ ${label(job)}`)
      if (file) sheet.push({ ...job.e, theme: job.theme, file, violations: violations.length })
    },
  },
)

// ── Frame heights for the /states index (src/gallery/frame-size.ts) ────────────────────────────
const heightsFile = fileURLToPath(new URL("../src/gallery/heights.json", import.meta.url))
const merged = mergeHeights(
  JSON.parse(readFileSync(heightsFile, "utf8")),
  heights,
  // A run over the whole gallery also drops entries that no longer exist.
  area || only ? undefined : new Set(listed.map((e) => e.id)),
)
writeFileSync(heightsFile, `${JSON.stringify(merged, null, 2)}\n`)

// ── Contact sheets: one per component, a 4-column grid with each state dark and light side by side
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
if (shots && sheet.length > 0) {
  const tab = await openTab()
  for (const key of new Set(sheet.map((s) => `${s.area}--${s.component}`))) {
    const cells = sheet.filter((s) => `${s.area}--${s.component}` === key)
    const first = cells[0]
    const html = `<!doctype html><meta charset="utf-8"><style>
      body{font:13px system-ui;background:#8a8a8f;margin:16px;width:max-content}
      h1{font-size:18px;margin:0 0 12px}
      main{display:grid;grid-template-columns:repeat(4,max-content);gap:16px 12px;align-items:start}
      figure{margin:0} img{display:block;box-shadow:0 0 0 1px #0004} .bad img{box-shadow:0 0 0 3px #d00}
      figcaption{font-size:12px;margin-top:4px;max-width:420px}</style>
      <h1>${esc(first.area)}: ${esc(first.component)}</h1><main>${cells
        .map(
          (c) =>
            `<figure class="${c.violations ? "bad" : ""}"><img src="${esc(c.file)}"><figcaption>${esc(c.state)}, ${c.theme}${c.violations ? `, ${c.violations} violations` : ""}</figcaption></figure>`,
        )
        .join("")}</main>`
    const page = join(shots, `sheet-${key}.html`)
    writeFileSync(page, html)
    await navigate(tab, `file://${page}`)
    await evaluate(tab, `Promise.all([...document.images].map((i) => i.decode().catch(() => {})))`)
    const size = await evaluate(
      tab,
      `({ width: Math.ceil(document.body.getBoundingClientRect().right + 16), height: document.documentElement.scrollHeight })`,
    )
    const shot = await tab.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, ...size, scale: 1 },
    })
    const png = join(shots, `sheet-${key}.png`)
    writeFileSync(png, Buffer.from(shot.data, "base64"))
    log(`contact sheet: ${png}`)
  }
  await tab.close()
}

log(`\n${entries.length} entries × ${themes.length} themes, ${failed} failing.`)
const exited = new Promise((r) => chrome.once("exit", r))
chrome.kill()
await exited
await vite?.close()
rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
process.exit(failed > 0 ? 1 : 0)
