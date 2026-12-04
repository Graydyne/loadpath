import "@fontsource-variable/inter/index.css"
import {
  Bar,
  Button,
  Collapse,
  Roll,
  Spinner,
  Stage,
  States,
  Stream,
  Window,
  type Act,
  type Layout,
} from "../kit"
import claudeCode from "./assets/claude-code.svg"
import { Icon } from "./Icon"
import frame from "./render/frame.json"
import { RUN } from "./run"
import "./hero.css"

// Claude runs a stress study in Loadpath while you watch: the prompt in Claude Code, the agent
// picking hole faces in the app, the run, then the real von Mises plot and the verdict.
// Every number is the real result of this setup (data/stress.json, scripts/probe.mjs); every
// picture of the part is Loadpath's own renderer (scripts/real/render.ts).

const PARTS = ["grey", "pick1", "pick2", "fixed", "pick3", "loaded", "stress"] as const
type Part = (typeof PARTS)[number]
const images = import.meta.glob<string>("./render/*/*.png", { eager: true, import: "default" })
/** Every theme's every state, checked once at load so a missing render fails loudly. */
const IMAGES = Object.fromEntries(
  (["dark", "light"] as const).map((theme) => [
    theme,
    Object.fromEntries(
      PARTS.map((part) => {
        const src = images[`./render/${theme}/${part}.png`]
        if (src === undefined)
          throw new Error(`run npm run render: ${theme}/${part}.png is missing`)
        return [part, src]
      }),
    ) as Record<Part, string>,
  ]),
) as Record<"dark" | "light", Record<Part, string>>

type Tool = "off" | "run" | "ok"
type Run = "ready" | "running" | "done"

type S = {
  typed: string
  sent: boolean
  /** Transcript lines shown under the prompt, in order. */
  lines: number
  tools: [Tool, Tool, Tool]
  answer: number
  part: Part
  stress: boolean
  fixed: boolean
  force: boolean
  meshed: boolean
  results: boolean
  run: Run
  stage: "Meshing" | "Solving" | "Finishing"
  pct: number
  verdict: boolean
  clear: string
}

const initial: S = {
  typed: "",
  sent: false,
  lines: 0,
  tools: ["off", "off", "off"],
  answer: 0,
  part: "grey",
  stress: false,
  fixed: false,
  force: false,
  meshed: false,
  results: false,
  run: "ready",
  stage: "Meshing",
  pct: 0,
  verdict: false,
  clear: "",
}

const PROMPT = RUN.prompt
const ANSWER = RUN.answer

/** The payoff, left on screen: the plot, the verdict and Claude's answer. */
const POSTER: S = {
  ...initial,
  typed: PROMPT,
  sent: true,
  lines: 7,
  tools: ["ok", "ok", "ok"],
  answer: ANSWER.split(" ").length,
  part: "loaded",
  stress: true,
  fixed: true,
  force: true,
  meshed: true,
  results: true,
  run: "done",
  pct: 100,
  verdict: true,
}

/** Where the cursor waits: off the stage's right edge, so Claude's pointer enters with its first pick. */
const AWAY = { wide: { x: 1010, y: 300 }, compact: { x: 400, y: 200 } }

async function progress(a: Act<S>, stage: S["stage"], from: number, to: number, ms: number) {
  await a.set({ stage })
  const steps = Math.max(1, Math.round(ms / 160))
  for (let i = 1; i <= steps; i++) {
    await a.wait(ms / steps)
    await a.set({ pct: Math.round(from + ((to - from) * i) / steps) })
  }
}

async function script(a: Act<S>) {
  await a.wait(400)

  // 1. The question, typed into Claude Code.
  await a.type("typed", PROMPT, { interval: 20 })
  await a.wait(250)
  await a.set({ sent: true })
  await a.wait(300)

  // 2. Claude sets the study up; in the app its pointer picks the faces it names.
  await a.set({ lines: 1, tools: ["run", "off", "off"] })
  await a.enter("hole1")
  await a.click()
  await a.set({ part: "pick1" })
  await a.wait(250)
  await a.click("hole3")
  await a.set({ part: "pick2" })
  await a.wait(350)
  await a.set({ fixed: true, part: "fixed", tools: ["ok", "off", "off"], lines: 2 })
  await a.wait(400)
  await a.set({ lines: 3, tools: ["ok", "run", "off"] })
  await a.click("hole2")
  await a.set({ part: "pick3" })
  await a.wait(400)
  await a.set({ force: true, part: "loaded", tools: ["ok", "ok", "off"], lines: 4 })
  await a.wait(400)

  // 3. The run, on the command bar's run control.
  await a.set({ lines: 5, tools: ["ok", "ok", "run"] })
  await a.click("run")
  await a.set({ run: "running", pct: 0 })
  a.mark("run")
  void a.move("rest")
  await progress(a, "Meshing", 0, 30, 550)
  await a.set({ meshed: true })
  await progress(a, "Solving", 30, 82, 650)
  await progress(a, "Finishing", 82, 100, 200)

  // 4. The payoff: the plot arrives on the part, the verdict a beat later, then Claude's answer.
  await a.set({ run: "done", stress: true, results: true })
  a.mark("payoff")
  await a.wait(600)
  await a.set({ verdict: true, tools: ["ok", "ok", "ok"], lines: 6 })
  await a.wait(350)
  await a.set({ lines: 7 })
  for (let i = 1; i <= ANSWER.split(" ").length; i++) {
    await a.wait(55)
    await a.set({ answer: i })
  }
  a.mark("answered")
  await a.wait(1900)

  // 5. Reset with a cause: /clear starts a new session, and the study goes back to its part.
  await a.type("clear", "/clear", { interval: 60 })
  await a.wait(300)
  a.mark("clear")
  await a.set({ verdict: false })
  await a.wait(80)
  await a.set({
    stress: false,
    results: false,
    run: "ready",
    lines: 0,
    answer: 0,
    clear: "",
    sent: false,
    typed: "",
    tools: ["off", "off", "off"],
  })
  await a.wait(80)
  await a.set({ part: "grey", meshed: false })
  await a.wait(80)
  await a.set({ force: false })
  await a.wait(80)
  await a.set({ fixed: false })
  await a.wait(400)
  a.place(AWAY[a.layout])
  await a.snap({ pct: 0, stage: "Meshing" })
}

export function Hero({ theme }: { theme: "dark" | "light" }) {
  return (
    <Stage<S>
      width={960}
      height={640}
      compact={{ below: 720, width: 358, height: 760 }}
      theme={theme}
      fidelity="standard"
      initial={initial}
      poster={POSTER}
      script={script}
      cursor={{ at: AWAY, style: "arrow", ripple: true, idle: 2200 }}
      className="lp"
    >
      {(s, _rect, layout) => <Scene s={s} theme={theme} layout={layout} />}
    </Stage>
  )
}

function Scene({ s, theme, layout }: { s: S; theme: "dark" | "light"; layout: Layout }) {
  const compact = layout === "compact"
  return (
    <>
      <Window
        className="lp-window"
        title="l-bracket.step"
        lead={
          <span className="lp-crumb">
            <Bar w={64} h={6} tone={2} />
          </span>
        }
        toolbar={
          <span className="lp-titlebar-tools">
            <Icon name="undo" size={14} className="lp-dim" />
            <Icon name="redo" size={14} className="lp-dim" />
            <span className="lp-search">
              <Icon name="search" size={14} className="lp-dim" />
              <Bar w={34} h={6} tone={2} />
            </span>
            <Icon name="ellipsis" size={14} className="lp-dim" />
          </span>
        }
        body={{ className: "lp-viewport" }}
      >
        <Part s={s} theme={theme} />
        {compact ? null : <Tree s={s} />}
        <CommandBar s={s} compact={compact} />
        {compact ? null : <Verdict show={s.verdict} />}
        <Legend show={s.stress} />
      </Window>
      {compact ? <Verdict show={s.verdict} /> : null}
      <Terminal s={s} compact={compact} />
      <span className="lp-rest" data-target="rest" />
    </>
  )
}

/** A point of the render, as a share of its box, so the image can be shown at any size. */
const at = (p: { x: number; y: number }) => ({
  left: `${(p.x / frame.size.width) * 100}%`,
  top: `${(p.y / frame.size.height) * 100}%`,
})

const HOLES = ["hole1", "hole3", "hole2"] as const

function Part({ s, theme }: { s: S; theme: "dark" | "light" }) {
  return (
    <div className="lp-part" style={{ aspectRatio: `${frame.size.width} / ${frame.size.height}` }}>
      {PARTS.map((p) => (
        <img
          key={p}
          src={IMAGES[theme][p]}
          alt=""
          className="lp-part__layer"
          data-part={p}
          data-show={p === "grey" || (p === "stress" ? s.stress : p === s.part) || undefined}
          draggable={false}
        />
      ))}
      {HOLES.map((h) => (
        <span
          key={h}
          className="lp-hole"
          data-target={h}
          data-cursor="pointer"
          style={at(frame[h])}
        />
      ))}
    </div>
  )
}

function TreeRow({
  depth,
  icon,
  open,
  children,
  end,
}: {
  depth: number
  icon: Parameters<typeof Icon>[0]["name"]
  open?: boolean
  children: React.ReactNode
  end?: React.ReactNode
}) {
  return (
    <div className="lp-row" style={{ paddingLeft: 6 + depth * 16 }}>
      <span className="lp-row__chev">
        {open === undefined ? null : (
          <Icon name={open ? "chevron-down" : "chevron-right"} size={12} className="lp-faint" />
        )}
      </span>
      <span className="lp-row__icon">
        <Icon name={icon} size={16} />
      </span>
      <span className="lp-row__label">{children}</span>
      <span className="lp-row__end">{end}</span>
    </div>
  )
}

function Tree({ s }: { s: S }) {
  return (
    <div className="lp-dock lp-tree">
      <TreeRow depth={0} icon="study" open>
        <Bar w={84} h={7} tone={3} />
      </TreeRow>
      <TreeRow depth={1} icon="material">
        <Bar w={92} h={7} tone={2} />
      </TreeRow>
      <TreeRow depth={1} icon="folder" open>
        <Bar w={52} h={7} tone={2} />
      </TreeRow>
      <Collapse open={s.fixed} reveal="drop">
        <TreeRow depth={2} icon="fixed">
          Fixed-1
        </TreeRow>
      </Collapse>
      <TreeRow depth={1} icon="folder" open>
        <Bar w={78} h={7} tone={2} />
      </TreeRow>
      <Collapse open={s.force} reveal="drop">
        <TreeRow depth={2} icon="force">
          Force-1
        </TreeRow>
      </Collapse>
      <TreeRow
        depth={1}
        icon="mesh"
        end={
          <States
            value={s.meshed ? "done" : s.run === "running" ? "busy" : "none"}
            states={{ none: <span />, busy: <Spinner />, done: <Icon name="check" size={14} /> }}
          />
        }
      >
        <Bar w={34} h={7} tone={2} />
      </TreeRow>
      <TreeRow depth={1} icon="folder" open>
        <Bar w={48} h={7} tone={2} />
      </TreeRow>
      <Collapse open={s.results} reveal="drop">
        <TreeRow depth={2} icon="stress">
          Stress1
        </TreeRow>
      </Collapse>
    </div>
  )
}

function CommandBar({ s, compact }: { s: S; compact: boolean }) {
  return (
    <div className="lp-dock lp-command">
      {compact ? null : (
        <>
          <span className="lp-tool">
            <Icon name="part" size={16} />
          </span>
          <span className="lp-tool">
            <Icon name="fixed" size={16} />
          </span>
          <span className="lp-tool">
            <Icon name="force" size={16} />
          </span>
          <span className="lp-tool">
            <Icon name="mesh" size={16} />
          </span>
          <span className="lp-command__rule" />
        </>
      )}
      <States
        className="lp-run"
        value={s.run}
        states={{
          ready: (
            <Button
              className="lp-run__button"
              size="medium"
              variant="primary"
              icon={<Icon name="run" size={14} />}
              data-target="run"
            >
              Run study
            </Button>
          ),
          running: (
            <span className="lp-run__progress" role="status">
              <Roll className="lp-run__stage">{s.stage}</Roll>
              <span className="lp-run__track">
                <span className="lp-run__fill" style={{ transform: `scaleX(${s.pct / 100})` }} />
              </span>
            </span>
          ),
          done: <span className="lp-run__done">Up to date</span>,
        }}
      />
    </div>
  )
}

function Verdict({ show }: { show: boolean }) {
  return (
    <div className="lp-dock lp-verdict" data-show={show || undefined}>
      <div className="lp-verdict__head" data-fails={!RUN.holds || undefined}>
        {RUN.outcome}
      </div>
      <p className="lp-verdict__numbers">{RUN.numbers}</p>
      <div className="lp-verdict__trust">{RUN.trust}</div>
      <div className="lp-verdict__actions">
        <Button size="small">Show weakest spot</Button>
        <Button size="small">Report</Button>
      </div>
    </div>
  )
}

function Legend({ show }: { show: boolean }) {
  return (
    <div className="lp-legend" data-show={show || undefined}>
      <span className="lp-legend__value">{RUN.peak}</span>
      <span className="lp-legend__bar" />
      <span className="lp-legend__value">0</span>
    </div>
  )
}

function ToolCall({ state, name }: { state: Tool; name: string }) {
  return (
    <div className="lp-term__line">
      <span className="lp-term__dot" data-state={state}>
        ⏺
      </span>
      <span>
        <span className="lp-term__strong">loadpath - {name}</span>{" "}
        <span className="lp-term__dim">(MCP)</span>
      </span>
    </div>
  )
}

function ToolResult({ children }: { children: string }) {
  return (
    <div className="lp-term__line lp-term__result">
      <span className="lp-term__dim">⎿</span>
      <span className="lp-term__clip">{children}</span>
    </div>
  )
}

function Terminal({ s, compact }: { s: S; compact: boolean }) {
  const typing = !s.sent
  return (
    <Window chrome="terminal" title="brackets — claude" className="lp-term" lights="grey">
      <div className="lp-term__body">
        <div className="lp-term__welcome">
          <img
            className="lp-term__mark"
            src={claudeCode}
            alt="Claude Code"
            width={14}
            height={14}
          />
          <span className="lp-term__strong">Claude Code</span>
          <span className="lp-term__dim">~/brackets</span>
        </div>
        <div className="lp-term__prompt" data-sent={s.sent || undefined}>
          <span className="lp-term__dim">&gt;</span>
          <span>
            {s.typed}
            {typing ? <span className="lp-term__caret" data-typing /> : null}
          </span>
        </div>
        <Collapse open={s.lines >= 1} reveal="drop">
          <ToolCall state={s.tools[0]} name="study_apply" />
        </Collapse>
        <Collapse open={!compact && s.lines >= 2} reveal="drop">
          <ToolResult>{RUN.replies.fixed}</ToolResult>
        </Collapse>
        <Collapse open={s.lines >= 3} reveal="drop">
          <ToolCall state={s.tools[1]} name="study_apply" />
        </Collapse>
        <Collapse open={!compact && s.lines >= 4} reveal="drop">
          <ToolResult>{RUN.replies.force}</ToolResult>
        </Collapse>
        <Collapse open={s.lines >= 5} reveal="drop">
          <ToolCall state={s.tools[2]} name="study_run" />
        </Collapse>
        <Collapse open={!compact && s.lines >= 6} reveal="drop">
          <ToolResult>{RUN.replies.run}</ToolResult>
        </Collapse>
        <Collapse open={s.lines >= 7} reveal="drop">
          <div className="lp-term__line lp-term__answer">
            <span className="lp-term__dot" data-state="answer">
              ⏺
            </span>
            <Stream text={ANSWER} count={s.answer} />
          </div>
        </Collapse>
        <Collapse open={s.answer > 0 && s.lines >= 7} reveal="drop">
          <div className="lp-term__prompt lp-term__next">
            <span className="lp-term__dim">&gt;</span>
            <span>
              {s.clear}
              <span className="lp-term__caret" data-typing />
            </span>
          </div>
        </Collapse>
      </div>
    </Window>
  )
}
