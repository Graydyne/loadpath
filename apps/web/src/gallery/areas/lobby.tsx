import type { ProjectVerdict, ProjectView, ProjectsView } from "@loadpath/contracts"
import { type ReactNode, useState } from "react"
import { LobbyView, type StartActions } from "@/components/lobby/LobbyView"
import { type ProjectActions, ProjectCard } from "@/components/lobby/ProjectCard"
import { type PictureSource, PictureSourceContext } from "@/components/lobby/ProjectPicture"
import { GALLERY_NOW } from "../clock"
import type { GalleryEntry } from "../types"

/*
 * The lobby (components/lobby/): the first screen before any project, a few projects, two
 * hundred, a search and one with no matches, and the worst cases (long and non-Latin names, a
 * file that is gone, one that cannot be read, a picture not made yet), in both themes. The
 * pictures are drawn here, standing in for the renderer's.
 */

const FOLDER = "/Users/maya/Documents/Loadpath"
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const at = (ago: number) => new Date(GALLERY_NOW - ago).toISOString()

const holds = (sf: number): ProjectVerdict => ({
  state: "current",
  outcome: "holds",
  safetyFactor: sf,
  finishedAt: at(HOUR),
})
const fails = (sf: number): ProjectVerdict => ({
  state: "current",
  outcome: "fails",
  safetyFactor: sf,
  finishedAt: at(HOUR),
})
const stale: ProjectVerdict = {
  state: "stale",
  outcome: "holds",
  safetyFactor: 2.4,
  finishedAt: at(2 * DAY),
}
const unsolved: ProjectVerdict = { state: "unsolved" }

const ok = (name: string, ago: number, verdict: ProjectVerdict, picture = true): ProjectView => ({
  state: "ok",
  path: `${FOLDER}/${name}.loadpath.json`,
  name,
  where: "library",
  changedAt: at(ago),
  verdict,
  thumbnail: picture
    ? `${((name.length * 2654435761) % 4294967296) >>> 0}`.padStart(10, "0") + "-1"
    : null,
})

const FEW: readonly ProjectView[] = [
  ok("Robot arm link", 3 * MINUTE, holds(3.72)),
  ok("L-bracket", 2 * HOUR, unsolved),
  ok("Motor mount rev C", 26 * HOUR, stale),
  ok("Hinge plate", 4 * DAY, fails(0.81)),
  ok("Pump housing", 40 * DAY, holds(1.94)),
]

const NAMES = [
  "Bracket",
  "Motor mount",
  "Hinge plate",
  "Pump housing",
  "Gear cover",
  "Shaft collar",
  "Rail clamp",
  "Robot arm link",
]
const VERDICTS = [holds(3.72), unsolved, stale, fails(0.81), holds(1.5), holds(12.06)]
const MANY: readonly ProjectView[] = Array.from({ length: 200 }, (_, i) =>
  ok(
    `${NAMES[i % NAMES.length]} ${Math.floor(i / NAMES.length) + 1}`,
    i * 3 * HOUR,
    VERDICTS[i % VERDICTS.length] ?? unsolved,
  ),
)

const WORST: readonly ProjectView[] = [
  ok(
    "Rear suspension upright, left side, revision 14 after the second fatigue review with the supplier",
    40 * MINUTE,
    holds(2.18),
  ),
  ok("支架 試作 第三版", 5 * HOUR, holds(4.6)),
  ok("Кронштейн двигателя", 30 * HOUR, fails(0.46)),
  ok("Just imported", 30 * 1000, unsolved, false),
  {
    state: "missing",
    path: "/Volumes/Shared/Projects/Gearbox mount.loadpath.json",
    name: "Gearbox mount",
    where: "elsewhere",
  },
  {
    state: "damaged",
    path: `${FOLDER}/Old bracket.loadpath.json`,
    name: "Old bracket",
    where: "library",
    changedAt: at(9 * DAY),
    reason: "it is not a Loadpath study (the file is not JSON)",
  },
]

/** A part drawn in the picture's theme, standing in for the renderer: a plate with a boss. */
const drawn: PictureSource = async (file) => {
  const dark = file.endsWith("-dark.png")
  const seed = Number.parseInt(file.slice(0, 4), 10) % 5
  const ground = dark ? "#1c1f24" : "#eef0f3"
  const top = dark ? "#9aa4b2" : "#b7c0cc"
  const side = dark ? "#6b7480" : "#8d97a5"
  const hot = ["#2f6fdb", "#1f9e89", "#e0a526", "#d9534f", "#2f6fdb"][seed] ?? "#2f6fdb"
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 320">
    <rect width="480" height="320" fill="${ground}"/>
    <polygon points="110,190 260,120 380,170 230,240" fill="${top}"/>
    <polygon points="110,190 230,240 230,262 110,212" fill="${side}"/>
    <polygon points="230,240 380,170 380,192 230,262" fill="${side}" opacity="0.8"/>
    <ellipse cx="${250 + seed * 6}" cy="170" rx="38" ry="18" fill="${hot}"/>
    <rect x="${212 + seed * 6}" y="110" width="76" height="60" fill="${hot}" opacity="0.85"/>
    <ellipse cx="${250 + seed * 6}" cy="110" rx="38" ry="18" fill="${hot}"/>
  </svg>`
  return new Blob([svg], { type: "image/svg+xml" })
}

const nothing = () => {}
const ACTIONS: ProjectActions = {
  open: nothing,
  rename: async () => null,
  duplicate: nothing,
  trash: nothing,
  reveal: nothing,
}
const START: StartActions = { openStep: nothing, openSample: nothing }

function Stage({ children, h = 720 }: { children: ReactNode; h?: number }) {
  return (
    <PictureSourceContext.Provider value={drawn}>
      <div className="relative overflow-hidden bg-background" style={{ height: h }}>
        {children}
      </div>
    </PictureSourceContext.Provider>
  )
}

/** The lobby over `projects`, searchable, as the app shows it. */
function Lobby({
  projects,
  query: initial = "",
  dragging = false,
}: {
  projects: readonly ProjectView[]
  query?: string
  dragging?: boolean
}) {
  const [query, setQuery] = useState(initial)
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const view: ProjectsView = {
    folder: FOLDER,
    projects: projects.filter((p) => words.every((w) => p.name.toLowerCase().includes(w))),
  }
  return (
    <LobbyView
      view={view}
      listedFor={query}
      query={query}
      onQuery={setQuery}
      now={GALLERY_NOW}
      actions={ACTIONS}
      start={START}
      importing={false}
      dragging={dragging}
    />
  )
}

/** A LobbyView entry's id, area, width and render; each entry names its component and state. */
const lobby = (id: string, node: ReactNode, h?: number) =>
  ({
    id: `lobby-${id}`,
    area: "lobby",
    width: 1248,
    render: () => <Stage {...(h === undefined ? {} : { h })}>{node}</Stage>,
  }) as const

export const entries: readonly GalleryEntry[] = [
  {
    ...lobby("first-run", <Lobby projects={[]} />, 560),
    component: "LobbyView",
    state: "first run: no projects yet",
  },
  {
    ...lobby("first-run-dropping", <Lobby projects={[]} dragging />, 560),
    component: "LobbyView",
    state: "first run, dropping a STEP file",
  },
  {
    ...lobby("few", <Lobby projects={FEW} />, 560),
    component: "LobbyView",
    state: "a few projects",
  },
  { ...lobby("many", <Lobby projects={MANY} />), component: "LobbyView", state: "200 projects" },
  {
    ...lobby("searching", <Lobby projects={MANY} query="motor mount 1" />, 560),
    component: "LobbyView",
    state: "searching",
  },
  {
    ...lobby("no-matches", <Lobby projects={FEW} query="gearbox" />, 400),
    component: "LobbyView",
    state: "no matches",
  },
  {
    ...lobby("dropping", <Lobby projects={FEW} dragging />, 560),
    component: "LobbyView",
    state: "dropping a STEP file",
  },
  {
    ...lobby("worst-cases", <Lobby projects={WORST} />),
    component: "LobbyView",
    state: "worst cases: long, non-Latin, gone, unreadable",
  },
  {
    ...lobby("narrow", <Lobby projects={FEW} />, 720),
    component: "LobbyView",
    state: "narrow window",
  },
  {
    id: "project-card-every-state",
    area: "lobby",
    component: "ProjectCard",
    state: "every state, renaming one",
    width: 1248,
    render: () => (
      <Stage h={300}>
        <ul className="grid grid-cols-5 gap-4 p-6">
          {[FEW[0], FEW[2], FEW[3], WORST[4], WORST[5]].map((p, i) =>
            p === undefined ? null : (
              <ProjectCard
                key={p.path}
                project={p}
                now={GALLERY_NOW}
                actions={ACTIONS}
                focusable={i === 0}
                renaming={i === 1}
                onRenaming={nothing}
                onKeyDown={nothing}
                buttonRef={nothing}
              />
            ),
          )}
        </ul>
      </Stage>
    ),
  },
]
