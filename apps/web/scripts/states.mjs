#!/usr/bin/env node
// Render every /states gallery entry in both themes in headless Chrome, run the design-rule checks
// (src/gallery/design-rules.ts) on each, and optionally save screenshots and a contact sheet.
//
//   pnpm --filter @loadpath/web test:states -- [--area verdict-run] [--id some-id]
//        [--theme dark|light] [--shots <dir>] [--url http://127.0.0.1:5173]
//
// It starts its own Vite dev server (no live reload, so edits mid-run cannot reload a page) and
// its own headless Chrome, each on a free port the OS picks, printed at the start: runs never
// share a port or attach to another run's browser. --url uses a running server instead. Exit code 1
// when any entry breaks a rule or fails to render. Chrome comes from $CHROME or the macOS default.
import { spawn } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer as createNetServer } from "node:net"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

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
let ws
let cdpPort = null
for (let i = 0; i < 100 && !ws; i++) {
  try {
    cdpPort ??= Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0])
    const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()
    const page = list.find((t) => t.type === "page")
    if (page) ws = new WebSocket(page.webSocketDebuggerUrl)
  } catch {
    await sleep(100)
  }
}
if (!ws) throw new Error(`Chrome did not start (set $CHROME?)`)
log(`chrome on CDP port ${cdpPort}`)
await new Promise((r) => ws.addEventListener("open", r, { once: true }))
let seq = 0
const pending = new Map()
const errors = []
ws.addEventListener("message", (m) => {
  const d = JSON.parse(m.data)
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d)
    pending.delete(d.id)
  }
  // An entry that opens alert/confirm/beforeunload must not block the run.
  if (d.method === "Page.javascriptDialogOpening") {
    errors.push(`dialog opened: ${d.params.message}`)
    ws.send(
      JSON.stringify({
        id: ++seq,
        method: "Page.handleJavaScriptDialog",
        params: { accept: false },
      }),
    )
  }
  if (d.method === "Runtime.exceptionThrown")
    errors.push(d.params.exceptionDetails.exception?.description?.split("\n")[0] ?? "exception")
  if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error")
    errors.push(
      d.params.args
        .map((a) => a.value ?? a.description)
        .join(" ")
        .slice(0, 200),
    )
})
// Every CDP call times out, so one stuck entry (a dialog, a page that never loads) cannot hang
// the whole run; the entry is reported and the run goes on.
const send = (method, params = {}, ms = 30000) =>
  new Promise((ok, no) => {
    const id = ++seq
    const timer = setTimeout(() => {
      pending.delete(id)
      no(new Error(`${method} timed out after ${ms / 1000} s`))
    }, ms)
    pending.set(id, (d) => {
      clearTimeout(timer)
      ok(d)
    })
    ws.send(JSON.stringify({ id, method, params }))
  })
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
  if (r.result?.exceptionDetails)
    throw new Error(r.result.exceptionDetails.exception?.description ?? "evaluate failed")
  return r.result?.result?.value
}
await send("Runtime.enable")
await send("Page.enable")
await send("Emulation.setDeviceMetricsOverride", {
  width: 1280,
  height: 900,
  deviceScaleFactor: 1,
  mobile: false,
})
const go = async (url) => {
  await send("Page.navigate", { url })
  for (let i = 0; i < 100; i++) {
    await sleep(100)
    const state = await evaluate("document.readyState").catch(() => "")
    if (state === "complete") return
  }
}

// ── Entries ───────────────────────────────────────────────────────────────────────────────────
await go(`${base}/states?frame=1&id=__list__`)
const listed = await evaluate(
  `import("/src/gallery/registry.ts").then((m) => m.ENTRIES.map((e) => ({ id: e.id, area: e.area, component: e.component, state: e.state, media: e.media ?? "screen" })))`,
)
const entries = listed.filter((e) => (!area || e.area === area) && (!only || e.id === only))
if (entries.length === 0) log(`No gallery entries${area ? ` in area ${area}` : ""}.`)

let failed = 0
const sheet = []
if (shots) mkdirSync(shots, { recursive: true })
for (const e of entries) {
  for (const theme of themes) {
    try {
      await send("Emulation.setEmulatedMedia", { media: e.media === "print" ? "print" : "" })
      errors.length = 0
      await go(`${base}/states?frame=1&id=${encodeURIComponent(e.id)}&theme=${theme}`)
      const label = `${e.area} ${e.id} (${e.component}, ${e.state}) [${theme}]`
      let violations
      try {
        violations = await evaluate(
          `new Promise((ok, no) => { const t0 = Date.now(); const poll = () => window.loadpathGallery ? ok() : Date.now() - t0 > 15000 ? no(new Error("no gallery frame after 15 s")) : setTimeout(poll, 50); poll() }).then(() => Promise.race([window.loadpathGallery.ready, new Promise((_, no) => setTimeout(() => no(new Error("not ready after 15 s")), 15000))])).then(() => window.loadpathGallery.check())`,
        )
        if (!Array.isArray(violations))
          throw new Error("no result: the entry navigated away or the check failed")
      } catch (err) {
        failed += 1
        log(`✗ ${label}: did not render: ${err.message.split("\n")[0]}`)
        continue
      }
      // An entry that shows an error state throws on purpose with a message starting "Gallery:".
      const unexpected = errors.filter((m) => !m.includes("Gallery:") && !m.startsWith("%o"))
      errors.length = 0
      errors.push(...unexpected)
      if (errors.length > 0) {
        failed += 1
        log(`✗ ${label}: console errors:\n    ${errors.join("\n    ")}`)
      }
      if (violations.length > 0) {
        failed += 1
        log(`✗ ${label}`)
        for (const v of violations)
          log(`    ${v.rule}: "${v.text}" at ${v.where}\n      ${v.message}`)
      } else if (errors.length === 0) log(`✓ ${label}`)
      if (shots) {
        const box = await evaluate(
          // Cropped to the component: the entry's content plus anything it portals out (popovers,
          // menus, tooltips), with a 16px margin, never the whole frame.
          `(() => {
          const entry = document.getElementById("gallery-entry")
          const els = [...entry.querySelectorAll("*"), ...document.querySelectorAll("body > :not(:has(#gallery-entry)) *")]
          let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
          for (const el of els) {
            const x = el.getBoundingClientRect()
            if (x.width === 0 || x.height === 0 || getComputedStyle(el).visibility === "hidden") continue
            l = Math.min(l, x.left); t = Math.min(t, x.top); r = Math.max(r, x.right); b = Math.max(b, x.bottom)
          }
          if (l === Infinity) { const x = entry.getBoundingClientRect(); l = x.left; t = x.top; r = x.right; b = x.bottom }
          const x0 = Math.max(0, Math.floor(l - 16)), y0 = Math.max(0, Math.floor(t - 16))
          return { x: x0, y: y0, width: Math.ceil(r + 16) - x0, height: Math.ceil(b + 16) - y0 }
        })()`,
        )
        const shot = await send("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: true,
          clip: { ...box, scale: 1 },
        })
        const file = `${e.area}--${e.id}--${theme}.png`
        writeFileSync(join(shots, file), Buffer.from(shot.result.data, "base64"))
        sheet.push({ ...e, theme, file, violations: violations.length })
      }
    } catch (err) {
      failed += 1
      log(`✗ ${e.area} ${e.id} [${theme}]: ${err.message.split("\n")[0]}`)
    }
  }
}

// ── Contact sheets: one per component, a 4-column grid with each state dark and light side by side
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
if (shots && sheet.length > 0) {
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
    await go(`file://${page}`)
    await evaluate(`Promise.all([...document.images].map((i) => i.decode().catch(() => {})))`)
    const size = await evaluate(
      `({ width: Math.ceil(document.body.getBoundingClientRect().right + 16), height: document.documentElement.scrollHeight })`,
    )
    const shot = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, ...size, scale: 1 },
    })
    const png = join(shots, `sheet-${key}.png`)
    writeFileSync(png, Buffer.from(shot.result.data, "base64"))
    log(`contact sheet: ${png}`)
  }
}

log(`\n${entries.length} entries × ${themes.length} themes, ${failed} failing.`)
ws.close()
const exited = new Promise((r) => chrome.once("exit", r))
chrome.kill()
await exited
await vite?.close()
rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
process.exit(failed > 0 ? 1 : 0)
