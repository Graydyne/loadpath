import { describe, expect, it } from "vitest"
import { plotLabel } from "@loadpath/viewport"
import type { Author, CommandJson } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { problemText } from "../src/lib/problems"
import { resultPlots } from "../src/lib/analysis-kinds"
import {
  abilitiesOf,
  menuOf,
  treeModel,
  visibleNodes,
  type TreeNode,
  type TreeRunState,
} from "../src/lib/tree-model"
import type { StudySnapshot } from "../src/protocol"

const you: Author = { kind: "human", name: "You" }
const IDLE: TreeRunState = { run: null, unseen: [] }

async function studyAfter(cmds: readonly CommandJson[], run = false): Promise<StudySnapshot> {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  for (const cmd of cmds) expect((await c.execute(cmd, you)).ok).toBe(true)
  if (run) expect((await c.execute({ cmd: "study.run" }, you)).ok).toBe(true)
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot
}

const IMPORT: CommandJson = { cmd: "geometry.import", path: "l-bracket.step" }
const SETUP: CommandJson[] = [
  IMPORT,
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "hole1" },
  { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
]

const ids = (nodes: readonly TreeNode[]) => nodes.map((n) => n.id)
const node = (nodes: readonly TreeNode[], id: string) => nodes.find((n) => n.id === id)
const warnOf = (nodes: readonly TreeNode[], id: string) => {
  const n = node(nodes, id)
  return n !== undefined && "warn" in n ? n.warn : undefined
}

describe("treeModel", () => {
  it("is empty until a part is open", async () => {
    expect(treeModel(await studyAfter([]), IDLE)).toEqual([])
  })

  it("names every result row differently", async () => {
    const rows = treeModel(await studyAfter(SETUP, true), IDLE)
    const names = rows.flatMap((n) => (n.kind === "result" ? [plotLabel(n.plot)] : []))
    expect(names.length).toBeGreaterThan(1)
    expect(new Set(names).size).toBe(names.length)
  })

  it("lists rows in SolidWorks order, and Results only once there are results", async () => {
    const before = await studyAfter(SETUP)
    const setupIds = ["study", "part", "fixtures", "support-1", "loads", "load-1", "mesh"]
    expect(ids(treeModel(before, IDLE))).toEqual(setupIds)
    const after = await studyAfter(SETUP, true)
    expect(ids(treeModel(after, IDLE))).toEqual([
      ...setupIds,
      "results",
      "vonMises",
      "displacement",
      "safetyFactor",
      "error",
    ])
  })

  it("shows the study's problems on the part and folders, in problemText's words", async () => {
    const snap = await studyAfter([IMPORT])
    const nodes = treeModel(snap, IDLE)
    for (const [row, code] of [
      ["part", "NoMaterial"],
      ["fixtures", "NoSupports"],
      ["loads", "NoLoads"],
    ] as const) {
      const p = snap.problems.find((x) => x.code === code)
      expect(p, code).toBeDefined()
      if (p) expect(warnOf(nodes, row)).toBe(problemText(p, snap))
    }
  })

  it("reads warnings from the problems, not from the items", async () => {
    // The tree used to re-derive "no fixtures" from the item list; the server's check is the truth.
    const snap = await studyAfter([IMPORT])
    const cleared = treeModel({ ...snap, problems: [] }, IDLE)
    expect(warnOf(cleared, "part")).toBeNull()
    expect(warnOf(cleared, "fixtures")).toBeNull()
    expect(warnOf(cleared, "loads")).toBeNull()
  })

  it("spins the mesh row while meshing and checks it until it is looked at", async () => {
    const snap = await studyAfter(SETUP, true)
    const status = (s: TreeRunState, id: string) => {
      const n = node(treeModel(snap, s), id)
      return n?.kind === "folder" ? n.status : undefined
    }
    expect(status({ run: "meshing", unseen: [] }, "mesh")).toBe("busy")
    expect(status({ run: "solving", unseen: [] }, "mesh")).toBe("done-unseen")
    expect(status({ run: "solving", unseen: [] }, "results")).toBe("busy")
    expect(status({ run: null, unseen: ["results"] }, "results")).toBe("done-unseen")
    expect(status(IDLE, "results")).toBe("idle")
  })

  it("hides the rows under a closed row, however deep", async () => {
    const nodes = treeModel(await studyAfter(SETUP), IDLE)
    expect(ids(visibleNodes(nodes, new Set(["fixtures"])))).not.toContain("support-1")
    expect(ids(visibleNodes(nodes, new Set(["study"])))).toEqual(["study"])
  })
})

describe("what a row can do follows from its kind", () => {
  it("renames and deletes items only", async () => {
    const nodes = treeModel(await studyAfter(SETUP, true), IDLE)
    for (const n of nodes) {
      const can = abilitiesOf(n)
      expect(can.rename, n.id).toBe(n.kind === "item")
      expect(can.delete, n.id).toBe(n.kind === "item")
    }
  })

  it("offers every fixture and load kind from the folders' menus", async () => {
    const nodes = treeModel(await studyAfter(SETUP), IDLE)
    const labels = (id: string) => {
      const n = node(nodes, id)
      return n
        ? menuOf(n, {
            hasResults: false,
            hasMesh: false,
            plot: null,
            connections: [],
            follow: null,
          }).map((m) => m.label)
        : []
    }
    expect(labels("fixtures")).toEqual(["Fixed Geometry…", "Roller/Slider…", "Fixed Hinge…"])
    expect(labels("loads")).toEqual([
      "Force…",
      "Pressure…",
      "Gravity…",
      "Bearing Load…",
      "Remote Load…",
      "Temperature…",
    ])
    expect(labels("study")).toEqual(["Copy study…"])
  })

  // Audit #13: the Stress1 menu offered both Show and Hide while the plot was showing.
  it("offers a result plot's Show or Hide from what is on screen, never both", async () => {
    const nodes = treeModel(await studyAfter(SETUP, true), IDLE)
    const stress = node(nodes, "vonMises")
    if (!stress) throw new Error("no stress row")
    const labels = (plot: "vonMises" | "displacement" | null) =>
      menuOf(stress, { hasResults: true, hasMesh: false, plot, connections: [], follow: null }).map(
        (m) => m.label,
      )
    expect(labels("vonMises")).toEqual(["Hide"])
    expect(labels("displacement")).toEqual(["Show"])
    expect(labels(null)).toEqual(["Show"])
  })

  // Re-running on a new export is a setting of the part's file, not of a result: it left the
  // verdict card for the part row's menu, sending the same study.follow agents use.
  it("offers re-running on a new export from the part's row, as a switch", async () => {
    const part = node(treeModel(await studyAfter(SETUP), IDLE), "part")
    if (!part) throw new Error("no part row")
    const follow = (autoRerun: boolean) =>
      menuOf(part, {
        hasResults: false,
        hasMesh: false,
        plot: null,
        connections: [],
        follow: { autoRerun, by: null, watching: "l-bracket.step", changed: null },
      }).find((m) => m.label === "Re-run when the file changes")
    expect(follow(false)).toMatchObject({
      checked: false,
      action: { type: "apply", command: { cmd: "study.follow", autoRerun: true } },
    })
    expect(follow(true)).toMatchObject({
      checked: true,
      action: { type: "apply", command: { cmd: "study.follow", autoRerun: false } },
    })
  })
})

describe("a thermal study's tree", () => {
  const THERMAL: CommandJson[] = [
    IMPORT,
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "study.set", analysis: { type: "thermal" } },
  ]

  it("shows Thermal Loads, warned while nothing heats the part, and no fixtures or loads", async () => {
    const rows = treeModel(await studyAfter(THERMAL), IDLE)
    const folders = rows.flatMap((r) => (r.kind === "folder" ? [r.id] : []))
    expect(folders).toEqual(["thermals", "mesh"])
    const thermals = rows.find((r) => r.id === "thermals")
    expect(thermals?.kind === "folder" ? thermals.warn : null).toMatch(/heats or cools/)
  })

  it("lists each heat boundary under Thermal Loads with its values", async () => {
    const rows = treeModel(
      await studyAfter([
        ...THERMAL,
        {
          cmd: "thermal.add",
          kind: "convection",
          target: "face.top",
          ambient: "20 °C",
          coefficient: "10 W/(m^2*K)",
        },
      ]),
      IDLE,
    )
    const item = rows.find((r) => r.kind === "item" && r.parentId === "thermals")
    expect(item?.kind === "item" ? item.summary : null).toBe("20 °C · 10 W/(m^2*K)")
  })

  it("lists temperature and heat flux as a heat run's plots, before the stress of thermal stress", () => {
    expect(resultPlots("thermal")).toEqual(["temperature", "heatFlux"])
    expect(resultPlots("thermalStress")).toEqual([
      "temperature",
      "heatFlux",
      "vonMises",
      "displacement",
      "safetyFactor",
      "error",
    ])
    expect(resultPlots("static")).toEqual(["vonMises", "displacement", "safetyFactor", "error"])
  })
})
