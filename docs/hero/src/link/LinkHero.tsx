import "@fontsource-variable/inter/index.css"
import { useLayoutEffect, useRef, type ReactNode } from "react"
import {
  Button,
  Collapse,
  Roll,
  Stage,
  Stream,
  States,
  Window,
  type Act,
  type Layout,
} from "../../kit"
import markDark from "../../../../apps/web/public/brand/mark-color-dark.svg"
import markLight from "../../../../apps/web/public/brand/mark-color-light.svg"
import { Icon, type IconName } from "../Icon"
import frame from "./render/frame.json"
import { RUN } from "./run"
import { TERM } from "./term"
import "./link.css"

// The README hero: a coding agent sets up the bundled robot arm link sample in Loadpath while you
// watch. Its pointer picks the root bolt holes (a fixture) and the payload bolt holes (a load), it
// runs the study, and the real von Mises plot arrives with the verdict card. Every picture of the
// part and the ground is Loadpath's own renderer (scripts/real/render-link.ts); every word about
// the study comes from that run (./run.ts).

const LAYERS = ["ground", "grey", "pickFix", "fixed", "pickLoad", "loaded", "stress"] as const
type LayerName = (typeof LAYERS)[number]
const images = import.meta.glob<string>("./render/*/*.png", { eager: true, import: "default" })
/** Every theme's every layer, checked once at load so a missing render fails loudly. */
const IMAGES = Object.fromEntries(
  (["dark", "light"] as const).map((theme) => [
    theme,
    Object.fromEntries(
      LAYERS.map((name) => {
        const src = images[`./render/${theme}/${name}.png`]
        if (src === undefined)
          throw new Error(`run npm run render:link: ${theme}/${name}.png is missing`)
        return [name, src]
      }),
    ) as Record<LayerName, string>,
  ]),
) as Record<"dark" | "light", Record<LayerName, string>>

/** A support or load: not there, being picked by the agent (its violet), or added (green, magenta). */
type Setup = "none" | "pick" | "on"
type Run = "idle" | "running" | "done"
type Stage4 = "Meshing" | "Solving" | "Finishing"
/** A tool call in the terminal: not sent, waiting on Loadpath, or answered. */
type Call = "off" | "run" | "ok"

type S = {
  fixture: Setup
  load: Setup
  run: Run
  stage: Stage4
  pct: number
  stress: boolean
  verdict: boolean
  working: boolean
  /** The agent's pointer is hidden while it has no faces to point at (a run). */
  gone: boolean
  /** The terminal: the question as typed, sent, how many lines followed, each call's state. */
  typed: string
  sent: boolean
  lines: number
  calls: readonly [Call, Call, Call]
  answer: number
  clear: string
}

const initial: S = {
  fixture: "none",
  load: "none",
  run: "idle",
  stage: "Meshing",
  pct: 0,
  stress: false,
  verdict: false,
  working: false,
  gone: false,
  typed: "",
  sent: false,
  lines: 0,
  calls: ["off", "off", "off"],
  answer: 0,
  clear: "",
}

const ANSWER_WORDS = TERM.answer.split(" ").length

/** The payoff, left on screen: the finished exchange, the plot, the legend and the verdict. */
const POSTER: S = {
  ...initial,
  fixture: "on",
  load: "on",
  run: "done",
  pct: 100,
  stress: true,
  verdict: true,
  gone: true,
  typed: TERM.prompt,
  sent: true,
  lines: 8,
  calls: ["ok", "ok", "ok"],
  answer: ANSWER_WORDS,
}

/** Where the pointer waits between loops: past the stage's right edge, so it enters with its first pick. */
const AWAY = { wide: { x: 1010, y: 300 }, compact: { x: 400, y: 200 } }

async function progress(a: Act<S>, stage: Stage4, from: number, to: number, ms: number) {
  await a.set({ stage })
  const steps = Math.max(1, Math.round(ms / 160))
  for (let i = 1; i <= steps; i++) {
    await a.wait(ms / steps)
    await a.set({ pct: Math.round(from + ((to - from) * i) / steps) })
  }
}

async function script(a: Act<S>) {
  await a.wait(300)

  // 1. The question, typed into the coding agent in the terminal; it answers with its plan.
  await a.type("typed", TERM.prompt, { interval: 16 })
  await a.wait(200)
  await a.set({ sent: true, working: true })
  await a.wait(350)
  await a.set({ lines: 1 })
  await a.wait(450)

  // 2. Each tool call lands in the terminal a beat before the app reacts: the fixture call, then
  //    the agent's pointer picks the root bolt holes, they turn fixture green and the item
  //    arrives in the tree, and the call's reply comes back.
  await a.set({ lines: 2, calls: ["run", "off", "off"] })
  await a.enter("root")
  await a.click()
  await a.set({ fixture: "pick" })
  await a.wait(450)
  await a.set({ fixture: "on" })
  await a.wait(250)
  await a.set({ lines: 3, calls: ["ok", "off", "off"] })
  await a.wait(450)

  // 3. Then the load, on the payload bolt holes at the far end.
  await a.set({ lines: 4, calls: ["ok", "run", "off"] })
  await a.move("payload")
  await a.click()
  await a.set({ load: "pick" })
  await a.wait(450)
  await a.set({ load: "on" })
  await a.wait(250)
  await a.set({ lines: 5, calls: ["ok", "ok", "off"] })
  await a.wait(450)

  // 4. study_run: a run has no faces, so the pointer steps away and the run control shows the
  //    stages as the app does.
  await a.set({ lines: 6, calls: ["ok", "ok", "run"] })
  await a.wait(250)
  await a.set({ gone: true, run: "running", pct: 0 })
  a.mark("run")
  await progress(a, "Meshing", 0, 30, 550)
  await progress(a, "Solving", 30, 85, 750)
  await progress(a, "Finishing", 85, 100, 250)

  // 5. The payoff: the plot sweeps over the part, the verdict a beat later, then the reply and
  //    the agent's answer quoting it.
  await a.set({ run: "done", stress: true })
  a.mark("payoff")
  await a.wait(600)
  await a.set({ verdict: true, lines: 7, calls: ["ok", "ok", "ok"] })
  a.mark("verdict")
  await a.wait(350)
  await a.set({ lines: 8, working: false })
  for (let i = 1; i <= ANSWER_WORDS; i++) {
    await a.wait(60)
    await a.set({ answer: i })
  }
  a.mark("answered")
  await a.wait(3600)

  // 6. Reset with a cause: /clear in the terminal starts a new session, and what the agent added
  //    leaves the study (the verdict, then the plot, the load and the fixture together).
  await a.type("clear", "/clear", { interval: 70 })
  await a.wait(300)
  await a.set({ verdict: false })
  await a.wait(80)
  await a.set({
    stress: false,
    run: "idle",
    load: "none",
    fixture: "none",
    lines: 0,
    answer: 0,
    clear: "",
    sent: false,
    typed: "",
    calls: ["off", "off", "off"],
  })
  await a.wait(300)
  a.place(AWAY[a.layout])
  await a.snap({ pct: 0, stage: "Meshing", gone: false })
}

export function LinkHero({ theme }: { theme: "dark" | "light" }) {
  return (
    <Stage<S>
      width={960}
      height={600}
      compact={{ below: 720, width: 358, height: 690 }}
      theme={theme}
      fidelity="standard"
      initial={initial}
      poster={POSTER}
      script={script}
      cursor={{ at: AWAY, style: "large", ripple: true, idle: false }}
      className="lh"
    >
      {(s, _rect, layout) => <Scene s={s} theme={theme} layout={layout} />}
    </Stage>
  )
}

/** The app's agent pointer, after its AgentCursorMark: the stage's cursor, named, hidden during a run. */
function useAgentPointer(at: React.RefObject<HTMLElement | null>, gone: boolean, west: boolean) {
  useLayoutEffect(() => {
    const cursor = at.current?.closest(".ss-stage")?.querySelector<HTMLElement>(".ss-cursor")
    cursor?.toggleAttribute("data-gone", gone)
    // At the payload, near the compact stage's right edge, its name goes to the pointer's left,
    // as the app flips it.
    cursor?.toggleAttribute("data-west", west)
  }, [at, gone, west])
}

function Scene({ s, theme, layout }: { s: S; theme: "dark" | "light"; layout: Layout }) {
  const compact = layout === "compact"
  const anchor = useRef<HTMLSpanElement>(null)
  useAgentPointer(anchor, s.gone, compact && s.load !== "none")
  return (
    <>
      <span ref={anchor} hidden />
      <Window
        className="lh-window"
        lead={<TitleLead theme={theme} compact={compact} />}
        toolbar={compact ? null : <AgentStatus working={s.working} />}
        body={{ className: "lh-viewport" }}
      >
        <Viewport s={s} theme={theme} compact={compact} />
        {compact ? null : <Tree s={s} />}
        {compact ? null : <Legend show={s.stress} />}
        <CommandBar s={s} compact={compact} />
        {compact ? null : <Verdict show={s.verdict} />}
      </Window>
      <Terminal s={s} compact={compact} />
      {compact ? <Verdict show={s.verdict} /> : null}
    </>
  )
}

function TitleLead({ theme, compact }: { theme: "dark" | "light"; compact: boolean }) {
  return (
    <span className="lh-lead">
      <img src={theme === "dark" ? markDark : markLight} alt="" width={16} height={16} />
      <span className="lh-name">Loadpath</span>
      {compact ? null : (
        <>
          <span className="lh-history">
            <Icon name="undo" size={14} />
            <Icon name="redo" size={14} />
          </span>
          <span className="lh-tab">robot-arm-link</span>
        </>
      )}
    </span>
  )
}

function AgentStatus({ working }: { working: boolean }) {
  return (
    <span className="lh-agent" data-working={working || undefined}>
      <span className="lh-agent__dot" />
      Claude Code
      <Roll className="lh-agent__state">{working ? "working" : "idle"}</Roll>
    </span>
  )
}

/** The viewport: the renderer's ground and grid, the part's layers over it, the agent's targets. */
function Viewport({ s, theme, compact }: { s: S; theme: "dark" | "light"; compact: boolean }) {
  const place = compact ? PART.compact : PART.wide
  const k = place.width / frame.size.width
  const { x: left, y: top } = place.at
  const shown: Record<LayerName, boolean> = {
    ground: true,
    grey: true,
    pickFix: s.fixture === "pick",
    fixed: s.fixture === "on",
    pickLoad: s.load === "pick",
    loaded: s.load === "on",
    stress: s.stress,
  }
  return (
    <>
      <img
        src={IMAGES[theme].ground}
        alt=""
        className="lh-ground"
        draggable={false}
        style={{
          left: left - frame.partAt.x * k,
          top: top - frame.partAt.y * k,
          width: frame.viewport.width * k,
        }}
      />
      <div
        className="lh-part"
        style={{
          left,
          top,
          width: frame.size.width * k,
          aspectRatio: `${frame.size.width} / ${frame.size.height}`,
        }}
      >
        {LAYERS.filter((l) => l !== "ground").map((l) => (
          <img
            key={l}
            src={IMAGES[theme][l]}
            alt=""
            className="lh-part__layer"
            data-layer={l}
            data-show={shown[l] || undefined}
            draggable={false}
          />
        ))}
        {(["root", "payload"] as const).map((t) => (
          <span
            key={t}
            className="lh-target"
            data-target={t}
            style={{
              left: `${(frame[t].x / frame.size.width) * 100}%`,
              top: `${(frame[t].y / frame.size.height) * 100}%`,
            }}
          />
        ))}
      </div>
    </>
  )
}

/**
 * Where the part sits in the viewport, and how wide. Wide: right of the tree and clear of the
 * terminal at the lower left. Compact: under the run control, the terminal and verdict below.
 */
const PART = {
  wide: { width: 544, at: { x: 280, y: 56 } },
  compact: { width: 330, at: { x: 0, y: 56 } },
} as const

function TreeRow({
  depth,
  icon,
  open,
  children,
  end,
}: {
  depth: number
  icon: IconName
  open?: boolean
  children: ReactNode
  end?: ReactNode
}) {
  return (
    <div className="lh-row" style={{ paddingLeft: 6 + depth * 18 }}>
      <span className="lh-row__chev">
        {open === undefined ? null : <Icon name="chevron-down" size={12} />}
      </span>
      <span className="lh-row__icon">
        <Icon name={icon} size={16} />
      </span>
      <span className="lh-row__label">{children}</span>
      <span className="lh-row__end">{end}</span>
    </div>
  )
}

/** The agent's mark on what it made, as the tree shows it. */
const ByAgent = () => <span className="lh-by-agent" />

function Tree({ s }: { s: S }) {
  return (
    <div className="lh-dock lh-tree">
      <TreeRow depth={0} icon="study" open>
        {RUN.study}
      </TreeRow>
      <TreeRow depth={1} icon="folder" open>
        Fixtures
      </TreeRow>
      <Collapse open={s.fixture === "on"} reveal="drop">
        <TreeRow depth={2} icon="fixed" end={<ByAgent />}>
          {RUN.fixture}
        </TreeRow>
      </Collapse>
      <TreeRow depth={1} icon="folder" open>
        External Loads
      </TreeRow>
      <Collapse open={s.load === "on"} reveal="drop">
        <TreeRow depth={2} icon="remote" end={<ByAgent />}>
          {RUN.load}
        </TreeRow>
      </Collapse>
      <TreeRow depth={1} icon="folder" open>
        Results
      </TreeRow>
      <Collapse open={s.stress} reveal="drop">
        <TreeRow depth={2} icon="stress">
          Stress1
        </TreeRow>
      </Collapse>
    </div>
  )
}

const READINESS = ["2 problems", "1 problem", "Ready"] as const

function CommandBar({ s, compact }: { s: S; compact: boolean }) {
  const set = (s.fixture === "on" ? 1 : 0) + (s.load === "on" ? 1 : 0)
  const word = s.run === "done" ? "Up to date" : READINESS[set]
  return (
    <div className="lh-dock lh-command">
      {compact ? null : (
        <>
          {(["fixed", "force"] as const).map((icon) => (
            <span key={icon} className="lh-tool">
              <Icon name={icon} size={16} />
            </span>
          ))}
          <span className="lh-command__rule" />
        </>
      )}
      <States
        className="lh-run"
        value={s.run === "running" ? "running" : "ready"}
        states={{
          ready: (
            <span className="lh-run__ready">
              <span className="lh-run__word" data-blocked={set < 2 || undefined}>
                <Roll variant="fade">{word}</Roll>
              </span>
              <Button
                className="lh-run__button"
                size="large"
                variant="primary"
                icon={<Icon name="run" size={14} />}
              >
                Run study
              </Button>
            </span>
          ),
          running: (
            <span className="lh-run__progress" role="status">
              <Roll className="lh-run__stage">{s.stage}</Roll>
              <Roll className="lh-run__pct">{`${s.pct}%`}</Roll>
              <span className="lh-run__track">
                <span className="lh-run__fill" style={{ transform: `scaleX(${s.pct / 100})` }} />
              </span>
            </span>
          ),
        }}
      />
    </div>
  )
}

function Verdict({ show }: { show: boolean }) {
  return (
    <div className="lh-dock lh-verdict" data-show={show || undefined}>
      <div className="lh-verdict__head" data-fails={!RUN.holds || undefined}>
        {RUN.outcome}
      </div>
      <p className="lh-verdict__numbers">{RUN.numbers}</p>
      <div className="lh-verdict__trust">
        {RUN.trust}
        <Icon name="chevron-right" size={14} />
      </div>
      <div className="lh-verdict__actions">
        <Button size="small">Show weakest spot</Button>
        <Button size="small">Open report</Button>
      </div>
    </div>
  )
}

function Legend({ show }: { show: boolean }) {
  return (
    <div className="lh-dock lh-legend" data-show={show || undefined}>
      <div className="lh-legend__head">{RUN.legend.heading}</div>
      <div className="lh-legend__scale">
        <span className="lh-legend__bar" />
        <span className="lh-legend__value">{RUN.legend.top}</span>
        <span className="lh-legend__value lh-legend__value--end">{RUN.legend.bottom}</span>
      </div>
    </div>
  )
}

/** Claude Code's dot before a line: grey while a tool call waits, green once it answered. */
function Dot({ state }: { state: Call | "say" }) {
  return (
    <span className="lh-term__dot" data-state={state}>
      ●
    </span>
  )
}

/**
 * The coding agent's terminal, in the style of the person's own terminal (a warm grey frame, the
 * session in an inset pane with its title): Claude Code's prompt, its plan, each Loadpath tool
 * call with a line of its reply, and its answer. Compact shows its last lines, as a strip.
 */
function Terminal({ s, compact }: { s: S; compact: boolean }) {
  return (
    <Window
      chrome="terminal"
      lights="grey"
      className="lh-term"
      data-verdict={s.verdict || undefined}
      body={{ className: "lh-term__pane" }}
    >
      <div className="lh-term__title">
        <span className="lh-term__spark">✻</span>
        robot-arm-link
      </div>
      <div className="lh-term__log" data-compact={compact || undefined}>
        <div className="lh-term__prompt" data-sent={s.sent || undefined}>
          <span className="lh-term__dim">❯</span>
          <span>
            {s.typed}
            {s.sent ? null : <span className="lh-term__caret" />}
          </span>
        </div>
        <Collapse open={s.lines >= 1}>
          <div className="lh-term__line">
            <Dot state="say" />
            <span>{TERM.plan}</span>
          </div>
        </Collapse>
        {TERM.calls.map((c, i) => (
          <div key={c.title + String(i)}>
            <Collapse open={s.lines >= 2 + i * 2}>
              <div className="lh-term__line">
                <Dot state={s.calls[i] ?? "off"} />
                <div>
                  <span className="lh-term__strong">{c.title}</span>
                  <span className="lh-term__dim lh-term__args">{c.args}</span>
                </div>
              </div>
            </Collapse>
            <Collapse open={s.lines >= 3 + i * 2}>
              <div className="lh-term__line lh-term__reply">
                <span className="lh-term__dim">⎿</span>
                <span>{c.reply}</span>
              </div>
            </Collapse>
          </div>
        ))}
        <Collapse open={s.lines >= 8}>
          <div className="lh-term__line lh-term__answer">
            <Dot state="say" />
            <Stream text={TERM.answer} count={s.answer} />
          </div>
        </Collapse>
        <Collapse open={s.lines >= 8 && s.answer > 0}>
          <div className="lh-term__prompt lh-term__next">
            <span className="lh-term__dim">❯</span>
            <span>
              {s.clear}
              <span className="lh-term__caret" />
            </span>
          </div>
        </Collapse>
      </div>
    </Window>
  )
}
