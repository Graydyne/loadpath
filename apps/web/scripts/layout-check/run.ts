#!/usr/bin/env node
// Layout-shift regression check for the browser demo. Replays ACTIONS (actions.ts) in agent-browser
// and fails when an action's own control moves more than 4 px or its CLS goes over 0.05.
//
//   node apps/web/scripts/layout-check/run.ts [--url http://127.0.0.1:5178/] [--width 1440]
//        [--height 900] [--out <dir>] [--settle 900] [--agent-browser <path>]
//
// Needs a running dev server (it does not start or stop one). Exit 0 when every action passes,
// 1 when any fails, 2 when the check itself could not run. See README.md.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { ACTIONS, type Action, CONNECTING, READY, type Step } from "./actions.ts"
import { agentBrowser, type Browser, BrowserError } from "./browser.ts"
import { describe, type Locator, toWire } from "./locator.ts"
import { type ActionResult, failureTable, judge, LIMITS, resultTable } from "./verdict.ts"

class UsageError extends Error {}

// ---------- options, parsed once at the edge ----------
interface Options {
  readonly url: string
  readonly width: number
  readonly height: number
  readonly out: string
  readonly settleMs: number
  readonly bin: string
}

const int = (name: string, raw: string, min: number, max: number): number => {
  const n = Number(raw)
  if (!Number.isInteger(n) || n < min || n > max)
    throw new UsageError(`--${name} must be a whole number from ${min} to ${max}, got "${raw}"`)
  return n
}

const parseOptions = (argv: readonly string[]): Options => {
  const { values } = parseArgs({
    args: argv.filter((a) => a !== "--"),
    strict: true,
    options: {
      url: { type: "string", default: "http://127.0.0.1:5178/" },
      width: { type: "string", default: "1440" },
      height: { type: "string", default: "900" },
      out: { type: "string" },
      settle: { type: "string", default: "900" },
      "agent-browser": { type: "string" },
    },
  })
  const url = new URL(values.url).href
  const width = int("width", values.width, 800, 3840)
  const height = int("height", values.height, 600, 2160)
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  return {
    url,
    width,
    height,
    out: resolve(
      values.out ?? join(tmpdir(), "loadpath-layout-check", `${stamp}-${width}x${height}`),
    ),
    settleMs: int("settle", values.settle, 0, 10_000),
    bin: values["agent-browser"] ?? process.env.AGENT_BROWSER ?? "agent-browser",
  }
}

// ---------- the recorder's window, validated at the page boundary ----------
interface PageOwn {
  readonly seen: boolean
  readonly movePx: number
}
interface PageWindow {
  readonly cls: number
  readonly own: readonly PageOwn[]
  /** The recorder's full entry per control (first and worst box, when), for the JSONL. */
  readonly pageOwn: readonly unknown[]
  readonly raw: Record<string, unknown>
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null

/** The recorder answers in JSON strings; anything else means the page lost it (crash, reload). */
const pageJson = (v: unknown): unknown => {
  if (typeof v !== "string") throw new BrowserError(`recorder answered ${String(v)}`)
  try {
    return JSON.parse(v)
  } catch {
    throw new BrowserError(`recorder answered ${v.slice(0, 200)}`)
  }
}

const parseWindow = (json: unknown, ownCount: number): PageWindow => {
  const raw = pageJson(json)
  if (!isRecord(raw) || typeof raw.cls !== "number" || !Array.isArray(raw.own))
    throw new BrowserError(`recorder returned ${JSON.stringify(raw).slice(0, 200)}`)
  const own = raw.own.map((o: unknown): PageOwn => {
    if (!isRecord(o) || typeof o.seen !== "boolean" || typeof o.movePx !== "number")
      throw new BrowserError(`recorder returned a bad control entry: ${JSON.stringify(o)}`)
    return { seen: o.seen, movePx: o.movePx }
  })
  if (own.length !== ownCount)
    throw new BrowserError(`recorder tracked ${own.length} controls, expected ${ownCount}`)
  return { cls: raw.cls, own, pageOwn: raw.own, raw }
}

// ---------- steps ----------
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
/** The page's shortcut modifier: Meta where the browser reports a Mac, Control elsewhere. */
type Mod = "Meta" | "Control"
const pageMod = async (b: Browser): Promise<Mod> =>
  (await b.eval("/Mac|iPhone|iPad/.test(navigator.platform)")) === true ? "Meta" : "Control"
const wireArg = (loc: Locator) => JSON.stringify(toWire(loc))

class StepError extends Error {}

/** Where to click, or why not (`missing: …`, `covered by …: …`). */
const pointAt = async (b: Browser, loc: Locator): Promise<{ x: number; y: number }> => {
  const p = pageJson(await b.eval(`layoutCheck.point(${wireArg(loc)})`))
  if (isRecord(p) && typeof p.x === "number" && typeof p.y === "number") return { x: p.x, y: p.y }
  const why = isRecord(p) && typeof p.error === "string" ? p.error : JSON.stringify(p)
  throw new StepError(`${why}: ${describe(loc)}`)
}

const mouseClick = (b: Browser, x: number, y: number, button: "left" | "right") =>
  b.batch([
    ["mouse", "move", String(x), String(y)],
    ["mouse", "down", button],
    ["mouse", "up", button],
  ])

/** Visible matches; 0 when the page cannot answer (it then reads as missing, never as present). */
const count = async (b: Browser, loc: Locator): Promise<number> => {
  const n = await b.eval(`layoutCheck.count(${wireArg(loc)})`).catch(() => 0)
  return typeof n === "number" ? n : 0
}

const runStep = async (b: Browser, step: Step, mod: Mod): Promise<void> => {
  switch (step.kind) {
    case "click": {
      const p = await pointAt(b, step.target)
      return mouseClick(b, p.x, p.y, step.button)
    }
    case "fill": {
      const p = await pointAt(b, step.target)
      await mouseClick(b, p.x, p.y, "left")
      await b.eval(`layoutCheck.select(${wireArg(step.target)})`)
      await b.cmd(["keyboard", "type", step.text])
      return
    }
    case "press":
      await b.cmd(["press", step.key.replace(/\bMod\b/, mod)])
      return
    case "type":
      await b.cmd(["keyboard", "type", step.text])
      return
    case "canvas": {
      const p = pageJson(await b.eval(`layoutCheck.canvasPoint(${step.fx}, ${step.fy})`))
      if (!isRecord(p) || typeof p.x !== "number" || typeof p.y !== "number")
        throw new StepError("missing: the viewport canvas")
      return mouseClick(b, p.x, p.y, "left")
    }
    case "wait":
      return sleep(step.ms)
    case "waitFor": {
      const until = Date.now() + step.timeoutMs
      while (Date.now() < until) {
        if ((await count(b, step.target)) > 0) return
        await sleep(250)
      }
      throw new StepError(`missing after ${step.timeoutMs / 1000} s: ${describe(step.target)}`)
    }
  }
}

// ---------- one action ----------
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")

const measure = async (
  b: Browser,
  action: Action,
  index: number,
  opts: Options,
  mod: Mod,
): Promise<ActionResult> => {
  const problems: string[] = []
  await b.eval(
    `layoutCheck.begin(${JSON.stringify(action.name)}, ${JSON.stringify(action.own.map(toWire))})`,
  )
  for (const step of action.steps) {
    try {
      await runStep(b, step, mod)
    } catch (err) {
      if (!(err instanceof StepError || err instanceof BrowserError)) throw err
      problems.push(err.message)
      break // later steps depend on this one
    }
  }
  await sleep(opts.settleMs)
  const win = await b
    .eval("layoutCheck.end()")
    .then((json) => parseWindow(json, action.own.length))
    .catch((err: unknown): PageWindow => {
      if (!(err instanceof BrowserError)) throw err
      // A crash or reload drops the window; the action fails and the run goes on.
      problems.push(`no measurement (${err.message})`)
      const own = action.own.map(() => ({ seen: false, movePx: 0 }))
      return { cls: 0, own, pageOwn: [], raw: {} }
    })
  if (action.expect && (await count(b, action.expect)) === 0)
    problems.push(`missing afterwards: ${describe(action.expect)}`)
  const result: ActionResult = {
    action: action.name,
    cls: win.cls,
    own: action.own.map((loc, i) => ({
      control: describe(loc),
      seen: win.own[i]?.seen ?? false,
      movePx: win.own[i]?.movePx ?? 0,
    })),
    problems,
  }
  const shot = join(
    opts.out,
    "shots",
    `${String(index + 1).padStart(2, "0")}-${slug(action.name)}.png`,
  )
  await b.cmd(["screenshot", shot])
  const failures = judge(result)
  appendFileSync(
    join(opts.out, "actions.jsonl"),
    JSON.stringify({
      ...win.raw,
      action: action.name,
      viewport: [opts.width, opts.height],
      pass: failures.length === 0,
      failures,
      problems,
      own: result.own.map((o, i) => ({ ...o, page: win.pageOwn[i] })),
      screenshot: shot,
    }) + "\n",
  )
  return result
}

// ---------- main ----------
const log = (line: string) => process.stdout.write(`${line}\n`)

const main = async (): Promise<number> => {
  const opts = parseOptions(process.argv.slice(2))
  const res = await fetch(opts.url).catch((err: unknown) => {
    throw new UsageError(
      `${opts.url} is not answering (${String(err)}). Start the dev server first.`,
    )
  })
  if (!res.ok) throw new UsageError(`${opts.url} answered ${res.status}`)

  mkdirSync(join(opts.out, "shots"), { recursive: true })
  writeFileSync(join(opts.out, "actions.jsonl"), "")
  log(`layout-check: ${opts.url} at ${opts.width}x${opts.height}, output in ${opts.out}`)

  const here = import.meta.dirname
  const b = agentBrowser(opts.bin, `layout-check-${process.pid}`)
  const stop = () => {
    void b.close().finally(() => process.exit(130))
  }
  process.once("SIGINT", stop)
  process.once("SIGTERM", stop)

  const results: ActionResult[] = []
  try {
    const init = [
      "--init-script",
      join(here, "no-hmr.js"),
      "--init-script",
      join(here, "ls-observer.js"),
    ]
    await b.cmd([...init, "set", "viewport", String(opts.width), String(opts.height)])
    await b.cmd([...init, "open", opts.url])
    await runStep(b, { kind: "waitFor", target: READY, timeoutMs: 60_000 }, "Control").catch(
      (err: unknown) => {
        throw new BrowserError(
          `the app did not render: ${err instanceof Error ? err.message : String(err)}`,
        )
      },
    )
    const connectedBy = Date.now() + 60_000
    while ((await count(b, CONNECTING)) > 0) {
      if (Date.now() > connectedBy) throw new BrowserError("the app never connected to its session")
      await sleep(250)
    }
    await sleep(1000)
    const mod = await pageMod(b)
    for (const [i, action] of ACTIONS.entries()) {
      const r = await measure(b, action, i, opts, mod)
      results.push(r)
      log(`${judge(r).length > 0 ? "FAIL" : "ok  "} ${action.name}`)
    }
  } finally {
    await b.close().catch((err: unknown) => log(`could not close the browser: ${String(err)}`))
  }

  const failures = results.flatMap(judge)
  const summary = [
    `${opts.url} at ${opts.width}x${opts.height}; limits: own control ${LIMITS.ownMovePx} px, CLS ${LIMITS.cls}`,
    "",
    resultTable(results),
    "",
    failures.length === 0
      ? `All ${results.length} actions pass.`
      : `${new Set(failures.map((f) => f.action)).size} of ${results.length} actions fail:\n\n${failureTable(failures)}`,
  ].join("\n")
  writeFileSync(join(opts.out, "summary.txt"), `${summary}\n`)
  log(`\n${summary}\n\nPer-action data: ${join(opts.out, "actions.jsonl")}`)
  return failures.length === 0 ? 0 : 1
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(
      err instanceof UsageError || err instanceof BrowserError
        ? `layout-check: ${err.message}`
        : err,
    )
    process.exit(2)
  },
)
