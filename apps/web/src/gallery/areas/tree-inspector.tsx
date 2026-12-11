import { STALE_CHANGED } from "@loadpath/study"
import {
  InterfaceIdSchema,
  ItemIdSchema,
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
import { THERMAL_KINDS } from "@loadpath/contracts"
import { THERMAL_UI } from "../../lib/item-kinds"
import { MaterialPanel } from "../../components/inspector/MaterialPanel"
import { NotesPanel, type SendMarkup } from "../../components/inspector/NotesPanel"
import { StudyTree } from "../../components/tree/StudyTree"
import { NEW_PATCH, type PatchEdit } from "../../lib/patch"
import { faceInfoMap, geometryNames } from "../../lib/study-view"
import type { Token } from "../../lib/selection"
import type { StudySnapshot } from "../../protocol"
import type { Run } from "../../state/run"
import { refresh, useSession } from "../../state/session-store"
import { useUi, type Editor } from "../../state/ui-store"
import { DECIDED_NOTES, NOTES, snapshotFixture } from "../fixtures"
import { STANDARDS_BROKEN } from "../standards-fixtures"
import { mockStudy, Seeded, typeInto } from "../seed"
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

/** Two more forces after SETUP's (load-2 on hole1 at 2 kN, load-3 on hole3 at 500 N). */
const SEVERAL: readonly CommandJson[] = [
  { ...FORCE, target: "hole1", value: "2 kN" } as CommandJson,
  FORCE,
  { cmd: "support.add", kind: "sliding", target: "face.-X" },
]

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
    const review = { was: "the upper hole in the wall", candidates: [] }
    return {
      ...s,
      items: s.items.map((i) =>
        i.id === item.id ? { ...i, status: "lost", review, faces: [] } : i,
      ),
      problems: [...s.problems, lost],
    }
  }

/**
 * Mark one item waiting for confirmation after a re-import, its best match first and one other
 * hole as the alternative, with the check's problem and its selection.confirm, as the server does.
 */
const waitFor =
  (idPrefix: string) =>
  (s: StudySnapshot): StudySnapshot => {
    const item = s.items.find((i) => i.id.startsWith(idPrefix))
    const holes =
      s.geometry.status === "loaded" ? s.geometry.features.filter((f) => f.kind === "hole") : []
    const [face, ...rest] = item?.faces ?? []
    if (!item || face === undefined) return s
    const other = holes.find((h) => !h.faces.some((f) => item.faces.includes(f)))
    const candidates = [
      { faces: [...item.faces], score: 0.42 },
      ...(other ? [{ faces: [...other.faces], score: 0.38 }] : []),
    ]
    const waiting: Problem = {
      code: "SelectorUnresolved",
      severity: "error",
      message: `${item.label} was on the right hole in the base; after the part changed its best match is not certain, so it waits for confirmation.`,
      fix: "Confirm the best match with selection.confirm.",
      items: [item.id],
      command: { cmd: "selection.confirm", target: { item: item.id }, faces: [face, ...rest] },
    }
    return {
      ...s,
      items: s.items.map((i) =>
        i.id === item.id
          ? {
              ...i,
              status: "needs-confirmation",
              review: { was: "the right hole in the base", candidates },
            }
          : i,
      ),
      problems: [...s.problems, waiting],
    }
  }

const withProblem =
  (p: Problem) =>
  (s: StudySnapshot): StudySnapshot => ({ ...s, problems: [...s.problems, p] })

// ---------------------------------------------------------------------------------------------
// Entries

const treeEntries: GalleryEntry[] = [
  // Suppress is a row toggle that stays while on; the rename field selects the whole name.
  tree(
    {
      id: "suppressed",
      component: "TreeRow",
      state: "suppressed: toggle stays visible and pressed",
    },
    async () => {
      const client = await study({ commands: [...SETUP, ...SEVERAL] })
      const load = snap().items.find((i) => i.kind === "load")
      if (load) await client.execute({ cmd: "item.suppress", id: load.id, suppressed: true }, YOU)
      await refresh()
    },
  ),
  tree(
    { id: "renaming", component: "TreeRow", state: "renaming: the whole name selected" },
    () => study({ commands: [...SETUP, ...SEVERAL] }),
    () => {
      const row = treeItem("Force-1")
      row.focus()
      key(row, "F2")
    },
  ),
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
    {
      id: "rematch",
      component: "StudyTree",
      state: "after a re-import: one fixture matched, one load waiting for confirmation, one lost",
    },
    () =>
      study({
        commands: [
          ...SETUP,
          { cmd: "load.add", kind: "pressure", target: "face.top", value: "0.2 MPa" },
        ],
        patch: (s) => {
          const [, pressure] = s.items.filter((i) => i.kind === "load")
          return pressure ? lose(pressure.id)(waitFor("load-1")(s)) : waitFor("load-1")(s)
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
  tree(
    {
      id: "multi-select",
      component: "StudyTree",
      state: "several rows selected: two loads picked with ⌘-click, a range with Shift",
    },
    async () => {
      await study({ commands: [...SETUP, ...SEVERAL] })
      useUi.getState().selectRows({ ids: new Set(["load-1", "load-3"]), anchor: "load-1" })
    },
  ),
  tree(
    {
      id: "multi-menu",
      component: "StudyTree",
      state: "menu of a selection of several: edit together, suppress and delete all as one change",
    },
    async () => {
      await study({ commands: [...SETUP, ...SEVERAL] })
      useUi
        .getState()
        .selectRows({ ids: new Set(["load-1", "load-2", "load-3"]), anchor: "load-1" })
    },
    () => {
      const row = treeItem("Force-2")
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

/** A strap bonded onto a plate across 0.1 mm, as a two-body import would show it. */
const GAP_BOND = InterfaceIdSchema.make("i1")
const withGapBond = (s: StudySnapshot): StudySnapshot => ({
  ...s,
  connections: [
    {
      interface: GAP_BOND,
      between: ["the base plate", "the strap"],
      handles: ["body1", "body2"],
      shape: "parallelGap",
      status: "set",
      kind: "bonded",
      proposal: null,
      fits: ["bonded", "free"],
      reason: "The base plate and the strap are 0.1 mm apart over 800 mm².",
      distance: 0.1,
      item: null,
      friction: null,
      faces: [["f5"], ["f6"]],
    },
  ],
})

/** Two plates bolted through a pair of holes: one M8 bolt, with or without a preload. */
const withBolt =
  (preload: string | null) =>
  (s: StudySnapshot): StudySnapshot => ({
    ...s,
    items: [
      ...s.items,
      {
        id: ItemIdSchema.make("connector-1"),
        kind: "connector",
        type: "bolt",
        name: null,
        label: "Bolt-1",
        sentence: `Bolt M8 8.8${preload === null ? "" : `, preload ${preload}`} through hole1 (the 2 holes in the bracket and the base)`,
        plain: `Bolt M8 8.8${preload === null ? "" : `, preload ${preload}`} through the 2 holes in the bracket and the base`,
        suppressed: false,
        createdBy: YOU,
        faces: [],
        status: null,
        review: null,
        command: {
          cmd: "connector.add",
          kind: "bolt",
          through: "hole1",
          size: "M8",
          ...(preload === null ? {} : { preload }),
        },
      },
    ],
  })

/** A force on the top face with its direction taken from the part. */
const DIRECTED = (by: "normal" | "along", on: string, reverse = false): CommandJson => ({
  cmd: "load.add",
  kind: "force",
  target: "face.top",
  value: "200 N",
  direction: by === "normal" ? { normal: on, reverse } : { along: on, reverse },
})

/** Open the newest load's panel, as a double-click on its row does. */
const editLast = () => {
  const id = snap().items.findLast((i) => i.kind === "load")?.id
  if (id) useUi.getState().openEditor({ kind: "load", target: { edit: id } })
}

/** Press one of the load panel's direction choices by its words. */
const chooseDirection = (words: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("[aria-label=Direction] button")]
    .find((b) => b.textContent?.trim() === words)
    ?.click()
const itemOf = (type: string) => snap().items.find((i) => i.type === type)?.id

/** The open panel set to a patch centred on a named face's centroid. */
const patchOn =
  (name: string, patch: Partial<PatchEdit> = {}) =>
  () => {
    const [token] = nameTokens(name)
    const face = token?.kind === "name" ? token.faces[0] : undefined
    const centroid = face === undefined ? undefined : faceInfoMap(snap()).get(face)?.centroid
    if (token === undefined || centroid === undefined) throw new Error(`gallery: no face "${name}"`)
    useUi.getState().setPick([token])
    useUi.getState().setPatch({ ...NEW_PATCH, center: centroid, picking: false, ...patch })
  }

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
  pm(
    {
      id: "items-mixed",
      component: "ItemsPanel",
      state: "three forces: magnitude Mixed, faces differ, one suppressed (a dash)",
    },
    async () => {
      const client = await study({ commands: [...SETUP, ...SEVERAL] })
      await client.execute({ cmd: "item.suppress", id: "load-2", suppressed: true }, YOU)
      await refresh()
    },
    { kind: "items", ids: ["load-1", "load-2", "load-3"] },
  ),
  pm(
    {
      id: "items-same",
      component: "ItemsPanel",
      state: "two forces on the same faces at the same magnitude: values shown, faces named",
    },
    () => study({ commands: [...SETUP, ...SEVERAL] }),
    { kind: "items", ids: ["load-1", "load-3"] },
  ),
  pm(
    {
      id: "items-fixtures",
      component: "ItemsPanel",
      state: "two fixtures of different types: no type chosen until one is picked",
    },
    () => study({ commands: [...SETUP, ...SEVERAL] }),
    { kind: "items", ids: ["support-1", "support-2"] },
  ),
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
  // Heat boundaries (docs/specs/study-types/04 §8): one panel per kind, faces picked.
  ...THERMAL_KINDS.map((kind) =>
    pm(
      {
        id: `thermal-${kind}`,
        component: "ThermalPanel",
        state: `${kind}: new, ${THERMAL_UI[kind].faces === "optional" ? "no faces: the whole part" : "faces picked"}`,
      },
      setup,
      { kind: "thermal", target: { new: kind } },
      { pick: () => (THERMAL_UI[kind].faces === "optional" ? [] : nameTokens("face.top")) },
    ),
  ),
  pm(
    {
      id: "thermal-radiation-emissivity-error",
      component: "ThermalPanel",
      state: "radiation: emissivity over 1, refused on its line",
    },
    setup,
    { kind: "thermal", target: { new: "radiation" } },
    {
      pick: () => nameTokens("face.top"),
      act: () => {
        const input = inputsLabelled("Emissivity")[0]
        if (input === undefined) throw new Error("gallery: no Emissivity")
        typeInto(input, "1.4")
      },
    },
  ),

  pm(
    {
      id: "fixture-patch-picking",
      component: "PatchFields",
      state: "Patch… pressed: waiting for a click on the face",
    },
    setup,
    { kind: "fixture", target: { new: "fixed" } },
    { act: () => useUi.getState().setPatch(NEW_PATCH) },
  ),
  pm(
    { id: "fixture-patch-disc", component: "PatchFields", state: "a disc patch on a flat face" },
    setup,
    { kind: "fixture", target: { new: "fixed" } },
    { act: patchOn("face.bottom") },
  ),
  pm(
    {
      id: "load-patch-rectangle",
      component: "LoadPanel",
      state: "pressure on a rectangle patch",
    },
    setup,
    { kind: "load", target: { new: "pressure" } },
    { act: patchOn("face.bottom", { shape: "rectangle" }) },
  ),
  pm(
    { id: "fixture-patch-edit", component: "FixturePanel", state: "editing a fixture on a patch" },
    () =>
      study({
        commands: [
          IMPORT,
          MATERIAL,
          {
            cmd: "support.add",
            kind: "fixed",
            target: { patch: { on: "face.bottom", center: [30, 10, 0], radius: "4 mm" } },
          },
        ],
      }),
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
      id: "fixture-patch-curved",
      component: "PatchFields",
      state: "a patch on a hole: says it needs a flat face",
    },
    setup,
    { kind: "fixture", target: { new: "fixed" } },
    { act: patchOn("hole1") },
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
    {
      id: "load-temperature",
      component: "LoadPanel",
      state: "temperature: new, the whole part, stress-free at 20 °C",
    },
    setup,
    { kind: "load", target: { new: "temperature" } },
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
    {
      id: "load-direction-picking",
      component: "LoadPanel",
      state: "direction: Normal chosen, waiting for a click on the part",
    },
    setup,
    { kind: "load", target: { new: "force" } },
    {
      pick: () => nameTokens("face.top"),
      act: async () => {
        chooseDirection("Normal")
        await frames(1)
      },
    },
  ),
  pm(
    {
      id: "load-direction-normal",
      component: "LoadPanel",
      state: "editing a force normal to a face, into the part",
    },
    () => study({ commands: [...SETUP, DIRECTED("normal", "face.top")] }),
    { kind: "load", target: { new: "force" } },
    { act: () => editLast() },
  ),
  pm(
    {
      id: "load-direction-along",
      component: "LoadPanel",
      state: "editing a force along a hole's axis, reversed",
    },
    () => study({ commands: [...SETUP, DIRECTED("along", "hole3", true)] }),
    { kind: "load", target: { new: "force" } },
    { act: () => editLast() },
  ),
  pm(
    {
      id: "load-direction-refused",
      component: "LoadPanel",
      state: "normal to a curved face: says why and keeps OK off",
    },
    setup,
    { kind: "load", target: { new: "force" } },
    {
      pick: () => nameTokens("face.top"),
      act: async () => {
        chooseDirection("Normal")
        await frames(1)
        useUi.getState().setReference({ by: "normal", tokens: nameTokens("hole3"), picking: false })
        await frames(1)
      },
    },
  ),
  pm(
    {
      id: "contact-bonded-gap",
      component: "ContactPanel",
      state: "bonded across a gap, both sides shown",
    },
    () => study({ patch: withGapBond }),
    { kind: "contact", interface: GAP_BOND },
  ),
  pm(
    { id: "connector-bolt", component: "ConnectorPanel", state: "a bolt: size, grade, no preload" },
    () => study({ patch: withBolt(null) }),
    { kind: "connector", id: "connector-1" },
  ),
  pm(
    {
      id: "connector-bolt-preload",
      component: "ConnectorPanel",
      state: "a bolt with a preload",
    },
    () => study({ patch: withBolt("10 kN") }),
    { kind: "connector", id: "connector-1" },
  ),
  pm(
    { id: "material-library", component: "MaterialPanel", state: "library, a material chosen" },
    setup,
    { kind: "material" },
  ),
  pm(
    {
      id: "material-transient",
      component: "MaterialPanel",
      state: "library, transient thermal study: conductivity and specific heat, sources on hover",
    },
    () =>
      study({
        commands: [IMPORT, MATERIAL, { cmd: "study.set", analysis: { type: "transientThermal" } }],
      }),
    { kind: "material" },
  ),
  pm(
    {
      id: "material-custom-thermal",
      component: "MaterialPanel",
      state: "custom material in a thermal study: conductivity asked",
    },
    () =>
      study({ commands: [IMPORT, MATERIAL, { cmd: "study.set", analysis: { type: "thermal" } }] }),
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
    {
      id: "study-standards-error",
      component: "StudyPanel",
      state: "company standards file with an error: the line and Open file",
    },
    () =>
      study({
        commands: [IMPORT, MATERIAL],
        patch: (s) => ({ ...s, standards: STANDARDS_BROKEN }),
      }),
    { kind: "study" },
  ),
  pm(
    {
      id: "study-fatigue",
      component: "FatigueSettings",
      state: "fatigue study: cycle, required life, surface, survival, mean stress",
    },
    () =>
      study({
        commands: [
          ...SETUP,
          {
            cmd: "study.set",
            analysis: { type: "fatigue", cycle: { kind: "reversed" } },
            minLife: "1e6",
          },
        ],
      }),
    { kind: "study" },
  ),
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
  guide(
    {
      id: "under-constrained-turn",
      component: "SetupGuide",
      state: "one pinned hole leaves the part free to turn",
    },
    () =>
      study({
        commands: [
          IMPORT,
          MATERIAL,
          { cmd: "support.add", kind: "pinned", target: "hole1" },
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
  guide(
    {
      id: "confirm",
      component: "ConfirmStep",
      state: "confirm panel: a load waits after a re-import, best match and one other hole",
    },
    () => study({ commands: SETUP, patch: waitFor("load") }),
  ),
]

// ---------------------------------------------------------------------------------------------
// An agent's proposal, waiting and after the answer

/** The setup Claude proposes in every proposal entry: a fixture and a load on the bracket. */
const PROPOSE: CommandJson = { cmd: "study.apply", commands: [FIXED, FORCE], propose: true }

function proposalEntry(
  { id, component, state }: Meta,
  after: (id: string) => readonly (readonly [Author, CommandJson])[],
  ui: { rejecting?: boolean } = {},
): GalleryEntry {
  return {
    id: `proposal-${id}`,
    area: "tree-inspector",
    component,
    state,
    width: 360,
    render: () => (
      <Seeded
        setup={async () => {
          await study({ commands: [IMPORT, MATERIAL], by: [[CLAUDE, PROPOSE], ...after("p-1")] })
          if (ui.rejecting) useUi.setState({ rejecting: "p-1" })
        }}
      >
        <DockStage>
          <Inspector panel="proposal" />
        </DockStage>
      </Seeded>
    ),
  }
}

const proposalEntries: readonly GalleryEntry[] = [
  proposalEntry(
    { id: "pending", component: "ProposalPanel", state: "pending: Accept and Reject" },
    () => [],
  ),
  proposalEntry(
    {
      id: "pending-reason",
      component: "ProposalPanel",
      state: "pending, asking why it is rejected",
    },
    () => [],
    { rejecting: true },
  ),
  proposalEntry(
    {
      id: "rejected",
      component: "ProposalPanel",
      state: "rejected, with the reason Claude was told",
    },
    (p) => [
      [YOU, { cmd: "proposal.reject", id: p, reason: "It is welded at the base, not bolted." }],
    ],
  ),
  proposalEntry(
    { id: "rejected-no-reason", component: "ProposalPanel", state: "rejected without a reason" },
    (p) => [[YOU, { cmd: "proposal.reject", id: p }]],
  ),
  proposalEntry(
    {
      id: "stale",
      component: "ProposalPanel",
      state: "stale: the setup changed before the answer",
    },
    () => [[YOU, { cmd: "mesh.set", size: "3 mm" }]],
  ),
]

// ---------------------------------------------------------------------------------------------
// Review notes in the dock: one entry per place a note can be in and per decision, from fixtures
// worded as the session words them, and one live session where a note is being added.

/** A review note as the snapshot carries it; every fixture note, open or decided, is one. */
type NoteJson = (typeof NOTES)[keyof typeof NOTES]

const sendNothing: SendMarkup = () => Promise.resolve({ ok: true, value: null, events: [] })

function notes(
  { id, component, state }: Meta,
  markups: readonly NoteJson[],
  act?: () => Promise<void> | void,
): GalleryEntry {
  return {
    id: `notes-${id}`,
    area: "tree-inspector",
    component,
    state,
    width: 360,
    render: () => (
      <Seeded
        setup={() => {
          useUi.setState({ selection: [] })
        }}
      >
        <DockStage>
          <Dock panel="notes">
            <NotesPanel snap={snapshotFixture({ markups })} send={sendNothing} />
          </Dock>
        </DockStage>
        {act ? <Then act={act} /> : null}
      </Seeded>
    ),
  }
}

const press = (name: string) => () => {
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === name)
  if (!button) throw new Error(`gallery: no ${name} button`)
  button.click()
}

const notesEntries: GalleryEntry[] = [
  notes({ id: "empty", component: "NotesPanel", state: "empty: no notes yet" }, []),
  notes({ id: "anchored", component: "NotesPanel", state: "anchored: on a hole" }, [
    NOTES.anchored,
  ]),
  notes({ id: "moved", component: "NotesPanel", state: "moved: its hole moved on re-import" }, [
    NOTES.moved,
  ]),
  notes(
    { id: "waiting", component: "NotesPanel", state: "waiting: the part changed, a best guess" },
    [NOTES.waiting],
  ),
  notes({ id: "gone", component: "NotesPanel", state: "gone: its fixture was removed" }, [
    NOTES.gone,
  ]),
  notes({ id: "stale", component: "NotesPanel", state: "stale: on results now out of date" }, [
    NOTES.stale,
  ]),
  notes({ id: "open", component: "NotesPanel", state: "open: replied to, on current results" }, [
    DECIDED_NOTES.replied,
    NOTES.resultAnchored,
  ]),
  notes({ id: "resolved", component: "NotesPanel", state: "resolved" }, [DECIDED_NOTES.resolved]),
  notes({ id: "rejected", component: "NotesPanel", state: "rejected, with its reason" }, [
    DECIDED_NOTES.rejected,
  ]),
  notes(
    { id: "rejecting", component: "NotesPanel", state: "open, rejecting: a reason is needed" },
    [NOTES.anchored],
    press("Reject"),
  ),
  notes(
    { id: "replying", component: "NotesPanel", state: "open, replying" },
    [NOTES.anchored],
    press("Reply"),
  ),
  {
    id: "notes-adding",
    area: "tree-inspector",
    component: "NotesPanel",
    state: "open, adding a note on the selected hole (live session)",
    width: 360,
    render: () => (
      <Seeded
        setup={async () => {
          await study({
            commands: SETUP,
            by: [
              [
                CLAUDE,
                { cmd: "markup.add", text: "Bolt preload is not modelled here.", on: "hole2" },
              ],
              [YOU, { cmd: "markup.add", text: "Is 500 N the worst case?", on: "load-1" }],
            ],
          })
          const g = snap().geometry
          const hole =
            g.status === "loaded" ? g.features.find((f) => f.name === "hole1") : undefined
          useUi.setState({ selection: hole ? [...hole.faces] : [] })
        }}
      >
        <DockStage>
          <Inspector panel="notes" />
        </DockStage>
      </Seeded>
    ),
  },
]

export const entries: readonly GalleryEntry[] = [
  ...treeEntries,
  ...pmEntries,
  ...guideEntries,
  ...proposalEntries,
  ...notesEntries,
]
