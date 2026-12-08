import "@fontsource-variable/inter/index.css"
import { useLayoutEffect, useRef, type ReactNode } from "react"
import {
  Button,
  Collapse,
  Roll,
  Spinner,
  Stage,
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
type Doing = keyof typeof RUN.doing

type S = {
  fixture: Setup
  load: Setup
  run: Run
  stage: Stage4
  pct: number
  meshed: boolean
  stress: boolean
  verdict: boolean
  working: boolean
  /** What the agent's pointer says, and whether it is showing; `gone` while it has no focus. */
  doing: Doing
  say: boolean
  gone: boolean
}

const initial: S = {
  fixture: "none",
  load: "none",
  run: "idle",
  stage: "Meshing",
  pct: 0,
  meshed: false,
  stress: false,
  verdict: false,
  working: false,
  doing: "fixture",
  say: false,
  gone: false,
}

/** The payoff, left on screen: the plot, the legend and the verdict, the agent's work in the tree. */
const POSTER: S = {
  ...initial,
  fixture: "on",
  load: "on",
  run: "done",
  pct: 100,
  meshed: true,
  stress: true,
  verdict: true,
  gone: true,
}

/** Where the pointer waits between loops: past the stage's right edge, so it enters with its first pick. */
const AWAY = { wide: { x: 1010, y: 330 }, compact: { x: 400, y: 240 } }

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

  // 1. The agent adds a fixture: its pointer glides to the root bolt circle saying so, and picks
  //    the eight bolt holes; they turn fixture green and the item arrives in the tree.
  await a.set({ working: true, doing: "fixture", say: true, gone: false })
  await a.enter("root")
  await a.click()
  await a.set({ fixture: "pick" })
  await a.wait(650)
  await a.set({ fixture: "on" })
  await a.wait(900)

  // 2. Then the load, on the payload bolt circle at the far end.
  await a.set({ say: false })
  await a.wait(120)
  await a.set({ doing: "load", say: true })
  await a.move("payload")
  await a.click()
  await a.set({ load: "pick" })
  await a.wait(650)
  await a.set({ load: "on" })
  await a.wait(900)

  // 3. It runs the study. A run has no faces, so the pointer steps away; the run control shows
  //    the stages as the app does.
  await a.set({ say: false })
  await a.wait(120)
  await a.set({ doing: "run", say: true })
  await a.wait(900)
  await a.set({ say: false, gone: true, run: "running", pct: 0 })
  a.mark("run")
  await progress(a, "Meshing", 0, 30, 600)
  await a.set({ meshed: true })
  await progress(a, "Solving", 30, 85, 800)
  await progress(a, "Finishing", 85, 100, 260)

  // 4. The payoff: the plot sweeps over the same part, the legend follows, the verdict a beat later.
  await a.set({ run: "done", stress: true })
  a.mark("payoff")
  await a.wait(700)
  await a.set({ verdict: true, working: false })
  a.mark("verdict")
  await a.wait(4200)

  // 5. Out around the anchor: what the agent added leaves (the verdict, then the plot, the load
  //    and the fixture together, so the run control says "2 problems" once rather than counting
  //    back), the part and the app stay, and the next loop starts.
  await a.set({ verdict: false })
  await a.wait(80)
  await a.set({ stress: false, run: "idle", meshed: false, load: "none", fixture: "none" })
  await a.wait(250)
  a.place(AWAY[a.layout])
  await a.snap({ pct: 0, stage: "Meshing", gone: false, doing: "fixture" })
}

export function LinkHero({ theme }: { theme: "dark" | "light" }) {
  return (
    <Stage<S>
      width={960}
      height={600}
      compact={{ below: 720, width: 358, height: 468 }}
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

/** The app's agent pointer, after its AgentCursorMark: the stage's cursor, with the agent's name and what it is doing beside it. */
function useAgentWords(at: React.RefObject<HTMLElement | null>, s: S) {
  useLayoutEffect(() => {
    const cursor = at.current?.closest(".ss-stage")?.querySelector<HTMLElement>(".ss-cursor")
    if (!cursor) return
    cursor.dataset.doing = RUN.doing[s.doing]
    cursor.toggleAttribute("data-say", s.say)
    cursor.toggleAttribute("data-gone", s.gone)
    // Near the right edge the words go to the pointer's left, as the app flips them.
    cursor.toggleAttribute("data-west", s.doing !== "fixture")
  }, [at, s.doing, s.say, s.gone])
}

function Scene({ s, theme, layout }: { s: S; theme: "dark" | "light"; layout: Layout }) {
  const compact = layout === "compact"
  const anchor = useRef<HTMLSpanElement>(null)
  useAgentWords(anchor, s)
  return (
    <>
      <span ref={anchor} hidden />
      <Window
        className="lh-window"
        lights="grey"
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
  const k = compact ? COMPACT_PART / frame.size.width : 1
  const left = compact ? COMPACT_AT.x : frame.partAt.x
  const top = compact ? COMPACT_AT.y : frame.partAt.y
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

/** The compact design's part: smaller, under the run control; the verdict straddles the window's foot. */
const COMPACT_PART = 330
const COMPACT_AT = { x: 0, y: 56 }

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
      <TreeRow depth={1} icon="part">
        robot-arm-link.step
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
        Mesh
      </TreeRow>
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
          {(["material", "fixed", "force", "mesh"] as const).map((icon) => (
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
