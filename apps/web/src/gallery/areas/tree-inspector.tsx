import { STALE_CHANGED } from "@loadpath/study"
import {
  progressOf,
  type Author,
  type CommandJson,
  type Problem,
  type RunStage,
} from "@loadpath/contracts"
import type { ReactNode } from "react"
import { CLAUDE } from "../../client/mock/agent-demo"
import { Dock, Inspector } from "../../components/inspector/Inspector"
import { FixturePanel } from "../../components/inspector/FixturePanel"
import { LoadPanel } from "../../components/inspector/LoadPanel"
import { MaterialPanel } from "../../components/inspector/MaterialPanel"
import { StudyTree } from "../../components/tree/StudyTree"
import { geometryNames } from "../../lib/study-view"
import type { Token } from "../../lib/selection"
import type { StudySnapshot } from "../../protocol"
import type { Run } from "../../state/run"
import { refresh, useSession } from "../../state/session-store"
import { useUi, type Editor } from "../../state/ui-store"
import { mockStudy, Seeded } from "../seed"
import type { GalleryEntry } from "../types"

/*
 * Study tree, PropertiesPanels and the setup guide. Each entry seeds a real mock session, then
 * drives the rendered DOM the way a person would (F2, right-click, typing, blur) for the states
 * that only interaction reaches.
 */

const YOU: Author = { kind: "human", name: "You" }
/** A run at this stage, as its progress events leave it. */
const runningAt = (stage: RunStage, pct: number): Run => ({
  state: "running",
  progress: { progress: progressOf(stage, pct / 100), at: 0 },
  startedAt: 0,
  by: YOU,
})
const IMPORT: CommandJson = { cmd: "geometry.import", path: "l-bracket.step" }
const MATERIAL: CommandJson = { cmd: "material.assign", material: "al-6061-t6" }
const FIXED: CommandJson = {
  cmd: "support.add",
  kind: "fixed",
  target: { query: { kind: "hole", diameter: "8 mm ± 0.5 mm" } },
}
const FORCE: CommandJson = {
  cmd: "load.add",
  kind: "force",
  target: "hole3",
  value: "500 N",
  direction: "-Z",
}
const TARGETS: CommandJson = { cmd: "study.set", targetSafetyFactor: 2 }

const frames = (n = 2) =>
  new Promise<void>((resolve) => {
    const step = (k: number) => (k === 0 ? resolve() : requestAnimationFrame(() => step(k - 1)))
    step(n)
  })

/** Runs `act` once the seeded children are on screen, before the page reports ready. */
function Then({ act }: { act: () => Promise<void> | void }) {
  return (
    <Seeded
      setup={async () => {
        await frames()
        await act()
        await frames()
      }}
    >
      {null}
    </Seeded>
  )
}

const snap = (): StudySnapshot => {
  const s = useSession.getState().snapshot
  if (!s) throw new Error("gallery: no snapshot after seeding")
  return s
}

/** Seed a study: setup commands as `author`, then more commands each with its own author. */
async function study(opts: {
  commands?: readonly CommandJson[]
  by?: readonly (readonly [Author, CommandJson])[]
  run?: boolean
  patch?: (s: StudySnapshot) => StudySnapshot
}) {
  const client = await mockStudy({
    commands: opts.commands ?? [IMPORT],
    ...(opts.run ? { run: !opts.by } : {}),
  })
  for (const [author, cmd] of opts.by ?? []) {
    const r = await client.execute(cmd, author)
    if (!r.ok)
      console.error(`gallery seed command refused: ${JSON.stringify(cmd)} ${r.error.message}`)
  }
  if (opts.by && opts.run) await client.execute({ cmd: "study.run" }, YOU)
  await refresh()
  if (opts.patch) useSession.setState({ snapshot: opts.patch(snap()) })
  return client
}

const treeItem = (name: string): HTMLElement => {
  const el = [...document.querySelectorAll<HTMLElement>("[role=treeitem]")].find((r) =>
    r.textContent?.includes(name),
  )
  if (!el) throw new Error(`gallery: no tree row "${name}"`)
  return el
}
const key = (el: Element, k: string, init: KeyboardEventInit = {}) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...init }))

/** Type into a React-controlled input as a person would. */
function typeInto(input: HTMLInputElement, text: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
  input.focus()
  set?.call(input, text)
  input.dispatchEvent(new Event("input", { bubbles: true }))
}
/** The text input a label names (a choice such as the load type's "Force" is not one). */
const inputsLabelled = (label: string): HTMLInputElement[] =>
  [...document.querySelectorAll<HTMLLabelElement>("label")]
    .filter((l) => l.textContent?.trim() === label && l.htmlFor !== "")
    .map((l) => document.getElementById(l.htmlFor))
    .filter((el): el is HTMLInputElement => el instanceof HTMLInputElement)
const inputLabelled = (label: string): HTMLInputElement => {
  const input = inputsLabelled(label)[0]
  if (input === undefined) throw new Error(`gallery: no input "${label}"`)
  return input
}

const nameTokens = (...names: string[]): Token[] =>
  names.flatMap((n) => {
    const g = geometryNames(snap()).find((x) => x.name === n)
    return g ? [{ kind: "name" as const, name: g.name, faces: g.faces }] : []
  })

// ---------------------------------------------------------------------------------------------
// Frames

function TreeStage({ children }: { children: ReactNode }) {
  return <div className="flex h-[620px] items-start bg-sunken p-3">{children}</div>
}
function DockStage({ children }: { children: ReactNode }) {
  return <div className="relative h-[700px] w-[360px] bg-sunken">{children}</div>
}

interface Meta {
  readonly id: string
  readonly component: string
  readonly state: string
}

function tree(
  { id, component, state }: Meta,
  seed: () => Promise<unknown>,
  act?: () => Promise<void> | void,
): GalleryEntry {
  return {
    id: `tree-${id}`,
    area: "tree-inspector",
    component,
    state,
    width: 360,
    render: () => (
      <Seeded
        setup={async () => {
          await seed()
        }}
      >
        <TreeStage>
          <StudyTree />
        </TreeStage>
        {act ? <Then act={act} /> : null}
      </Seeded>
    ),
  }
}

function pm(
  { id, component, state }: Meta,
  seed: () => Promise<unknown>,
  editor: Editor,
  opts: { pick?: () => Token[]; act?: () => Promise<void> | void } = {},
): GalleryEntry {
  return {
    id: `pm-${id}`,
    area: "tree-inspector",
    component,
    state,
    width: 360,
    render: () => (
      <Seeded
        setup={async () => {
          await seed()
          useUi.getState().openEditor(editor, opts.pick?.())
        }}
      >
        <DockStage>
          <Inspector panel="editor" />
        </DockStage>
        {opts.act ? <Then act={opts.act} /> : null}
      </Seeded>
    ),
  }
}

function guide({ id, component, state }: Meta, seed: () => Promise<unknown>): GalleryEntry {
  return {
    id: `guide-${id}`,
    area: "tree-inspector",
    component,
    state,
    width: 360,
    render: () => (
      <Seeded
        setup={async () => {
          await seed()
        }}
      >
        <DockStage>
          <Inspector panel="guide" />
        </DockStage>
      </Seeded>
    ),
  }
}

// ---------------------------------------------------------------------------------------------
// Seeds

const SETUP = [IMPORT, MATERIAL, FIXED, FORCE, TARGETS]

/** Everything the tree can show: mixed authors, a suppressed item, named sets, a mesh control. */
const FULL_BY: readonly (readonly [Author, CommandJson])[] = [
  [CLAUDE, MATERIAL],
  [
    CLAUDE,
    { cmd: "selection.name", name: "holes.mount", target: { query: { kind: "hole", largest: 2 } } },
  ],
  [CLAUDE, { ...FIXED, target: "holes.mount[*]" } as CommandJson],
  [YOU, { cmd: "support.add", kind: "sliding", target: "face.-X" }],
  [YOU, FORCE],
  [CLAUDE, { cmd: "load.add", kind: "gravity", value: "9.81 m/s^2", direction: "-Z" }],
  [YOU, { cmd: "load.add", kind: "pressure", target: "face.top", value: "0.2 MPa" }],
  [CLAUDE, { cmd: "mesh.refine", target: "hole3", size: "0.8 mm" }],
  [YOU, TARGETS],
]

const fullStudy = () => study({ by: FULL_BY, run: true })

/** Mark one item lost (its faces vanished in a geometry change), as the server reports it. */
const lose =
  (idPrefix: string) =>
  (s: StudySnapshot): StudySnapshot => {
    const item = s.items.find((i) => i.id.startsWith(idPrefix))
    if (!item) return s
    const lost: Problem = {
      code: "SelectorUnresolved",
      severity: "error",
      message: `${item.label} lost its faces when the geometry changed; it applies to nothing.`,
      fix: "Re-target it, or remove it.",
      items: [item.id],
    }
    return {
      ...s,
      items: s.items.map((i) => (i.id === item.id ? { ...i, status: "lost", faces: [] } : i)),
      problems: [...s.problems, lost],
    }
  }

const withProblem =
  (p: Problem) =>
  (s: StudySnapshot): StudySnapshot => ({ ...s, problems: [...s.problems, p] })

// ---------------------------------------------------------------------------------------------
// Entries

const treeEntries: GalleryEntry[] = [
  tree({ id: "empty", component: "StudyTree", state: "empty study: a part and nothing else" }, () =>
    study({}),
  ),
  tree(
    {
      id: "setup",
      component: "TreeRow",
      state: "idle: set up, not run: only folders with content",
    },
    () => study({ commands: SETUP }),
  ),
  tree(
    { id: "full", component: "StudyTree", state: "full study after a run, agent and person rows" },
    fullStudy,
  ),
  tree({ id: "meshing", component: "TreeRow", state: "busy: running: meshing" }, async () => {
    await study({ commands: SETUP })
    useSession.setState({ run: runningAt("meshing", 40) })
  }),
  tree(
    { id: "solving", component: "StudyTree", state: "running: solving, mesh done" },
    async () => {
      await study({ commands: SETUP, run: true })
      useSession.setState({ run: runningAt("solving", 41) })
    },
  ),
  tree(
    { id: "done", component: "TreeRow", state: "done-unseen: done, not looked at yet" },
    async () => {
      await study({ commands: SETUP, run: true })
      useUi.setState({ unseenDone: ["mesh", "results"] })
    },
  ),
  tree(
    { id: "warning", component: "StudyTree", state: "warnings: lost faces, stale results" },
    () =>
      study({
        commands: SETUP,
        run: true,
        patch: (s) => {
          const lostLoad = lose("load")(s)
          return {
            ...lostLoad,
            results: lostLoad.results && {
              ...lostLoad.results,
              stale: true,
              staleReason: STALE_CHANGED,
            },
          }
        },
      }),
  ),
  tree(
    { id: "suppressed", component: "StudyTree", state: "suppressed fixture and load" },
    async () => {
      const client = await study({
        commands: SETUP,
        by: [
          [YOU, { cmd: "support.add", kind: "sliding", target: "face.-X" }],
          [YOU, { cmd: "load.add", kind: "pressure", target: "face.top", value: "0.2 MPa" }],
        ],
      })
      for (const it of snap().items.filter((i) => i.type === "sliding" || i.type === "pressure"))
        await client.execute({ cmd: "item.suppress", id: it.id, suppressed: true }, YOU)
      await refresh()
    },
  ),
  tree({ id: "long-names", component: "StudyTree", state: "long names" }, () =>
    study({
      commands: [
        { cmd: "geometry.import", path: "Mounting-Bracket-RevC-final.step" },
        MATERIAL,
        { ...FIXED, name: "Fixed Geometry-1 (-Mounting holes, both sides-)" } as CommandJson,
        { ...FORCE, name: "Force-1 (-Per item: 500 N on hole3-)" } as CommandJson,
        TARGETS,
      ],
      run: true,
    }),
  ),
  tree(
    { id: "selected", component: "StudyTree", state: "selected row (its editor is open)" },
    async () => {
      await study({ commands: SETUP })
      const load = snap().items.find((i) => i.kind === "load")
      if (load) useUi.getState().openEditor({ kind: "load", target: { edit: load.id } })
    },
  ),
  tree(
    {
      id: "focus",
      component: "StudyTree",
      state: "keyboard focus on a row: secondary text and the menu button revealed, as on hover",
    },
    () => study({ commands: SETUP }),
    () => {
      const row = treeItem("Fixed-1")
      row.focus()
      key(row, "ArrowDown")
    },
  ),
  tree(
    { id: "renaming", component: "StudyTree", state: "renaming a row in place (F2)" },
    () => study({ commands: SETUP }),
    () => {
      const row = treeItem("Force-1")
      row.focus()
      key(row, "F2")
    },
  ),
  tree(
    { id: "menu", component: "StudyTree", state: "context menu on a load" },
    () => study({ commands: SETUP }),
    () => {
      const row = treeItem("Force-1")
      const r = row.getBoundingClientRect()
      row.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: r.left + 60,
          clientY: r.top + r.height / 2,
          button: 2,
        }),
      )
    },
  ),
]

const setup = () => study({ commands: SETUP })
const itemOf = (type: string) => snap().items.find((i) => i.type === type)?.id

/**
 * Several panels in one frame, each in a dock the height of the right column: OK and Cancel sit
 * at the same place in all of them, whatever the panel holds (layout audit A2-A5: they moved 43 to
 * 234px on a tab, type or unit-error change). The stable-slot rule compares them.
 */
function FooterStages() {
  const s = snap()
  const custom: StudySnapshot = {
    ...s,
    material: s.material === null ? null : { ...s.material, id: null, name: "My alloy" },
  }
  const stages = [
    <MaterialPanel key="lib" snap={s} />,
    <MaterialPanel key="custom" snap={custom} />,
    <LoadPanel key="force" snap={s} target={{ new: "force" }} />,
    <LoadPanel key="force-error" snap={s} target={{ new: "force" }} />,
    <LoadPanel key="gravity" snap={s} target={{ new: "gravity" }} />,
    <FixturePanel key="fixed" snap={s} target={{ new: "fixed" }} />,
  ]
  return (
    <div className="flex gap-3 bg-sunken p-3">
      {stages.map((body) => (
        <div
          key={body.key}
          data-stable-slot="properties"
          className="flex h-[620px] w-[336px] shrink-0 flex-col"
        >
          <Dock panel="editor">{body}</Dock>
        </div>
      ))}
    </div>
  )
}

const pmEntries: GalleryEntry[] = [
  {
    id: "pm-footer-every-panel",
    area: "tree-inspector",
    component: "PropertiesPanel",
    state:
      "OK and Cancel in every panel: library, custom, force, force with a unit error, gravity, fixture",
    width: 2100,
    render: () => (
      <Seeded
        setup={async () => {
          await setup()
          useUi.getState().setPick(nameTokens("hole3"))
        }}
      >
        <FooterStages />
        <Then
          act={() => {
            // The fourth stage: a force with no unit, after blur, shows its error line.
            const input = inputsLabelled("Force")[1]
            if (input === undefined) throw new Error("gallery: no second Force")
            typeInto(input, "1250")
            input.blur()
          }}
        />
      </Seeded>
    ),
  },
  pm(
    { id: "fixture-fixed", component: "FixturePanel", state: "fixed: new, faces picked" },
    setup,
    { kind: "fixture", target: { new: "fixed" } },
    { pick: () => nameTokens("hole1") },
  ),
  pm(
    { id: "fixture-sliding", component: "FixturePanel", state: "sliding: new, faces picked" },
    setup,
    { kind: "fixture", target: { new: "sliding" } },
    { pick: () => nameTokens("face.-X") },
  ),
  pm(
    { id: "fixture-pinned", component: "FixturePanel", state: "pinned: new, faces picked" },
    setup,
    { kind: "fixture", target: { new: "pinned" } },
    { pick: () => nameTokens("hole1") },
  ),

  pm(
    { id: "fixture-edit", component: "FixturePanel", state: "editing an existing fixture" },
    setup,
    { kind: "fixture", target: { new: "fixed" } },
    {
      act: () => {
        const id = itemOf("fixed")
        if (id) useUi.getState().openEditor({ kind: "fixture", target: { edit: id } })
      },
    },
  ),
  pm(
    {
      id: "fixture-pinned-plane",
      component: "FixturePanel",
      state: "Fixed Hinge on a flat face: warns",
    },
    setup,
    {
      kind: "fixture",
      target: { new: "pinned" },
    },
    { pick: () => nameTokens("face.-X") },
  ),
  pm(
    { id: "load-force", component: "LoadPanel", state: "force: new" },
    setup,
    { kind: "load", target: { new: "force" } },
    { pick: () => nameTokens("hole3") },
  ),
  pm(
    { id: "load-pressure", component: "LoadPanel", state: "pressure: new" },
    setup,
    { kind: "load", target: { new: "pressure" } },
    { pick: () => nameTokens("face.top") },
  ),
  pm(
    { id: "load-gravity", component: "LoadPanel", state: "gravity: new" },
    setup,
    { kind: "load", target: { new: "gravity" } },
    { pick: () => [] },
  ),
  pm(
    { id: "load-bearing", component: "LoadPanel", state: "bearing: new" },
    setup,
    { kind: "load", target: { new: "bearing" } },
    { pick: () => nameTokens("hole3") },
  ),
  pm(
    { id: "load-remote", component: "LoadPanel", state: "remote: new" },
    setup,
    { kind: "load", target: { new: "remote" } },
    { pick: () => nameTokens("hole3") },
  ),

  pm(
    { id: "load-edit", component: "LoadPanel", state: "editing an existing force" },
    setup,
    { kind: "load", target: { new: "force" } },
    {
      act: () => {
        const id = itemOf("force")
        if (id) useUi.getState().openEditor({ kind: "load", target: { edit: id } })
      },
    },
  ),
  pm(
    { id: "material-library", component: "MaterialPanel", state: "library, a material chosen" },
    setup,
    { kind: "material" },
  ),
  pm(
    { id: "material-none", component: "MaterialPanel", state: "no material yet" },
    () => study({}),
    {
      kind: "material",
    },
  ),
  pm(
    { id: "material-custom", component: "MaterialPanel", state: "custom material" },
    setup,
    { kind: "material" },
    {
      act: () => {
        const tab = [...document.querySelectorAll<HTMLElement>("[role=tab]")].find(
          (t) => t.textContent === "Custom",
        )
        tab?.click()
      },
    },
  ),
  pm(
    {
      id: "material-custom-invalid",
      component: "MaterialPanel",
      state: "custom material, invalid Poisson's ratio",
    },
    setup,
    { kind: "material" },
    {
      act: async () => {
        const tab = [...document.querySelectorAll<HTMLElement>("[role=tab]")].find(
          (t) => t.textContent === "Custom",
        )
        tab?.click()
        await frames()
        typeInto(inputLabelled("Poisson's ratio"), "0.62")
      },
    },
  ),
  pm({ id: "mesh", component: "MeshPanel", state: "mesh, auto" }, setup, { kind: "mesh" }),
  pm(
    {
      id: "mesh-exact",
      component: "MeshPanel",
      state: "mesh, size set exactly, with a mesh control",
    },
    () =>
      study({
        commands: [
          ...SETUP,
          { cmd: "mesh.set", size: "1.5 mm" },
          { cmd: "mesh.refine", target: "hole3", size: "0.8 mm" },
        ],
      }),
    { kind: "mesh" },
  ),
  pm(
    { id: "refine", component: "RefinePanel", state: "new mesh control" },
    setup,
    { kind: "refine", target: { new: "refine" } },
    {
      pick: () => nameTokens("hole3"),
    },
  ),
  pm({ id: "study", component: "StudyPanel", state: "study criteria" }, setup, { kind: "study" }),
  pm(
    { id: "study-empty", component: "StudyPanel", state: "study criteria, none set" },
    () => study({ commands: [IMPORT, MATERIAL] }),
    { kind: "study" },
  ),
  // PropertiesPanel states
  pm(
    {
      id: "state-empty-selection",
      component: "FixturePanel",
      state: "empty selection: OK waits for faces",
    },
    setup,
    {
      kind: "fixture",
      target: { new: "fixed" },
    },
  ),
  pm(
    {
      id: "state-typed-name",
      component: "LoadPanel",
      state: "typed-name selection with suggestions open",
    },
    setup,
    {
      kind: "load",
      target: { new: "force" },
    },
    {
      pick: () => nameTokens("hole3"),
      act: () => {
        const input = document.querySelector<HTMLInputElement>("[data-slot=combobox-chip-input]")
        if (input) typeInto(input, "hole")
      },
    },
  ),
  pm(
    {
      id: "state-invalid",
      component: "LoadPanel",
      state: "invalid value with an error and its fix",
    },
    setup,
    {
      kind: "load",
      target: { new: "force" },
    },
    {
      pick: () => nameTokens("hole3"),
      act: async () => {
        const input = inputLabelled("Force")
        typeInto(input, "500 Nm")
        await frames(1)
        key(input, "Enter") // commits like a blur; a headless page has no window focus to lose
      },
    },
  ),
  pm(
    { id: "state-scrubbing", component: "LoadPanel", state: "scrubbing the value (Shift+↑ twice)" },
    setup,
    {
      kind: "load",
      target: { new: "pressure" },
    },
    {
      pick: () => nameTokens("face.top"),
      act: async () => {
        const input = inputLabelled("Pressure")
        input.focus()
        key(input, "ArrowUp", { shiftKey: true })
        await frames(1)
        key(input, "ArrowUp", { shiftKey: true })
      },
    },
  ),
  pm(
    {
      id: "state-refused",
      component: "FixturePanel",
      state: "refused by the session (BadRequest with a fix)",
    },
    async () => {
      const client = await setup()
      client.execute = async () => ({
        ok: false,
        error: {
          code: "BadRequest",
          retry: "never",
          message: "Fixed Hinge needs cylindrical faces; face.-X is planar.",
          fix: "Pick a hole such as hole1, or use Fixed Geometry for flat faces.",
        },
      })
    },
    { kind: "fixture", target: { new: "pinned" } },
    {
      pick: () => nameTokens("face.-X"),
      act: () => {
        const ok = [...document.querySelectorAll<HTMLButtonElement>("button[type=submit]")][0]
        ok?.click()
      },
    },
  ),
]

const guideEntries: GalleryEntry[] = [
  guide(
    {
      id: "fresh",
      component: "SetupGuide",
      state: "nothing set up: material, fixtures and loads missing",
    },
    () => study({}),
  ),
  guide(
    {
      id: "no-supports",
      component: "SetupGuide",
      state: "material set: fixtures and loads missing",
    },
    () => study({ commands: [IMPORT, MATERIAL] }),
  ),
  guide({ id: "no-loads", component: "SetupGuide", state: "only loads missing" }, () =>
    study({ commands: [IMPORT, MATERIAL, FIXED] }),
  ),
  guide(
    {
      id: "under-constrained",
      component: "SetupGuide",
      state: "fixtures leave the part free to move",
    },
    () =>
      study({
        commands: [
          IMPORT,
          MATERIAL,
          { cmd: "support.add", kind: "sliding", target: "face.-X" },
          FORCE,
        ],
      }),
  ),
  guide({ id: "free-body", component: "SetupGuide", state: "a body with no support" }, () =>
    study({
      commands: SETUP,
      patch: withProblem({
        code: "FreeBody",
        severity: "error",
        message:
          "Body 2 (6 faces) is not connected to any support, so nothing stops it from flying away.",
        fix: "Add a support on one of its faces.",
      }),
    }),
  ),
  guide(
    { id: "selector-unresolved", component: "SetupGuide", state: "a load lost its faces" },
    () => study({ commands: SETUP, patch: lose("load") }),
  ),
]

export const entries: readonly GalleryEntry[] = [...treeEntries, ...pmEntries, ...guideEntries]
