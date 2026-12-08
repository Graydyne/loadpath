import { formatPercent } from "@loadpath/contracts"
import { REMATCH } from "./report.ts"

/*
 * `bun run bench:rematch`: does a study keep its supports and loads on the right faces when the part
 * is edited in CAD and imported again? Each case sets up a sample part, then imports each edit of
 * it (examples/rematch/<part>--<edit>.step, made by examples/make_parts.py) over the open study
 * and grades every target against where it belongs on the edited part.
 *
 * Where a target belongs is written here as points on the edited part, found with geometry.query
 * (the nearest face of a kind), never with the re-matcher itself.
 */

export type Vec3 = readonly [number, number, number]

/** The face of a kind nearest a point on the edited part: one member of a target. */
export interface Spot {
  readonly kind: "hole" | "plane"
  readonly at: Vec3
  /** Planes only: which way the face looks, to tell a face from its neighbour across an edge. */
  readonly normal?: "+X" | "-X" | "+Y" | "-Y" | "+Z" | "-Z"
}

/**
 * Where a target belongs after an edit: on these spots; nowhere, because the edit removed what it
 * was on; or on fewer spots than before, because the edit removed some of its members (a support
 * on two holes when one is gone must be confirmed, never quietly halved).
 */
export type Expected =
  | { readonly on: readonly [Spot, ...Spot[]] }
  | { readonly removed: true }
  | { readonly fewer: readonly [Spot, ...Spot[]] }

/** A target of the setup: a named set or an item, as the re-match report names them. */
export type TargetKey = { readonly selection: string } | { readonly item: string }

export interface RematchTarget {
  readonly key: TargetKey
  /** What it is, in the report's words. */
  readonly what: string
  /** Where it belongs on the unedited part. */
  readonly where: Expected
}

export interface Edit {
  /** The edit's slug: examples/rematch/<part>--<slug>.step. */
  readonly slug: string
  readonly title: string
  /** Targets that belong somewhere else after this edit, by `targetName`. */
  readonly moves: Readonly<Record<string, Expected>>
}

export interface RematchCase {
  /** The sample part: examples/<part>.step. */
  readonly part: string
  /** Setup commands, as an agent sends them. */
  readonly setup: readonly unknown[]
  readonly targets: readonly RematchTarget[]
  readonly edits: readonly Edit[]
}

export const targetName = (key: TargetKey): string =>
  "selection" in key ? `set ${key.selection}` : key.item

const hole = (x: number, y: number, z: number): Spot => ({ kind: "hole", at: [x, y, z] })
const plane = (normal: NonNullable<Spot["normal"]>, x: number, y: number, z: number): Spot => ({
  kind: "plane",
  at: [x, y, z],
  normal,
})

const SAME = "Exported again, unchanged"

export const CASES: readonly RematchCase[] = [
  {
    part: "l-bracket",
    setup: [
      {
        cmd: "selection.name",
        name: "mounting_holes",
        target: { query: { kind: "hole", normal: "+Z" } },
      },
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: "mounting_holes[*]" },
      { cmd: "load.add", kind: "bearing", target: "hole2", value: "500 N", direction: "-Z" },
      { cmd: "load.add", kind: "pressure", target: "face.top", value: "1 MPa" },
      { cmd: "load.add", kind: "force", target: "face.+Y", value: "100 N", direction: "-Z" },
      { cmd: "mesh.refine", target: "hole1", size: "1 mm" },
    ],
    targets: [
      {
        key: { selection: "mounting_holes" },
        what: "the two mounting holes",
        where: { on: [hole(15, 25, 2.5), hole(45, 25, 2.5)] },
      },
      {
        key: { item: "support-1" },
        what: "fixed support on the mounting holes",
        where: { on: [hole(15, 25, 2.5), hole(45, 25, 2.5)] },
      },
      {
        key: { item: "load-1" },
        what: "bearing load in the upright hole",
        where: { on: [hole(30, 2.5, 20)] },
      },
      {
        key: { item: "load-2" },
        what: "pressure on the top of the upright",
        where: { on: [plane("+Z", 30, 2.5, 30)] },
      },
      {
        key: { item: "load-3" },
        what: "force on the end of the base",
        where: { on: [plane("+Y", 30, 40, 2.5)] },
      },
      {
        key: { item: "refine-1" },
        what: "mesh control on the left mounting hole",
        where: { on: [hole(15, 25, 2.5)] },
      },
    ],
    edits: [
      { slug: "same", title: SAME, moves: {} },
      {
        slug: "hole-moved",
        title: "Right mounting hole moved 5 mm",
        moves: {
          "set mounting_holes": { on: [hole(15, 25, 2.5), hole(40, 25, 2.5)] },
          "support-1": { on: [hole(15, 25, 2.5), hole(40, 25, 2.5)] },
        },
      },
      {
        slug: "hole-moved-far",
        title: "Right mounting hole moved 15 mm, halfway to the left one",
        moves: {
          "set mounting_holes": { on: [hole(15, 25, 2.5), hole(30, 25, 2.5)] },
          "support-1": { on: [hole(15, 25, 2.5), hole(30, 25, 2.5)] },
        },
      },
      {
        slug: "load-hole-moved",
        title: "Upright hole moved 15 mm sideways",
        moves: { "load-1": { on: [hole(45, 2.5, 20)] } },
      },
      { slug: "hole-bigger", title: "Mounting holes 6.5 to 8.5 mm", moves: {} },
      { slug: "fillet-added", title: "Inside corner filleted", moves: {} },
      {
        slug: "wall-thicker",
        title: "Upright 5 to 7 mm thick",
        moves: {
          "load-1": { on: [hole(30, 3.5, 20)] },
          "load-2": { on: [plane("+Z", 30, 3.5, 30)] },
        },
      },
      {
        slug: "hole-removed",
        title: "Upright hole deleted",
        moves: { "load-1": { removed: true } },
      },
      {
        slug: "mount-removed",
        title: "Left mounting hole deleted",
        moves: {
          "set mounting_holes": { fewer: [hole(45, 25, 2.5)] },
          "support-1": { fewer: [hole(45, 25, 2.5)] },
          "refine-1": { removed: true },
        },
      },
      { slug: "reordered", title: "Rebuilt from a profile, faces renumbered", moves: {} },
    ],
  },
  {
    part: "hook",
    setup: [
      { cmd: "selection.name", name: "screws", target: { query: { kind: "hole" } } },
      { cmd: "material.assign", material: "pla" },
      { cmd: "support.add", kind: "fixed", target: "screws[*]" },
      {
        cmd: "load.add",
        kind: "force",
        target: { query: { kind: "plane", normal: "+Z", near: [15, 20, 6], count: 1 } },
        value: "50 N",
        direction: "-Z",
      },
      { cmd: "load.add", kind: "pressure", target: "face.+Y", value: "0.1 MPa" },
      { cmd: "load.add", kind: "bearing", target: "hole2", value: "20 N", direction: "-Z" },
    ],
    targets: [
      {
        key: { selection: "screws" },
        what: "the two screw holes",
        where: { on: [hole(15, 2.5, 15), hole(15, 2.5, 45)] },
      },
      {
        key: { item: "support-1" },
        what: "fixed support on the screw holes",
        where: { on: [hole(15, 2.5, 15), hole(15, 2.5, 45)] },
      },
      {
        key: { item: "load-1" },
        what: "force on the top of the arm",
        where: { on: [plane("+Z", 15, 20, 6)] },
      },
      {
        key: { item: "load-2" },
        what: "pressure on the outside of the lip",
        where: { on: [plane("+Y", 15, 40, 10)] },
      },
      {
        key: { item: "load-3" },
        what: "bearing load in the upper screw hole",
        where: { on: [hole(15, 2.5, 45)] },
      },
    ],
    edits: [
      { slug: "same", title: SAME, moves: {} },
      {
        slug: "hole-moved",
        title: "Upper screw hole moved 5 mm down",
        moves: {
          "set screws": { on: [hole(15, 2.5, 15), hole(15, 2.5, 40)] },
          "support-1": { on: [hole(15, 2.5, 15), hole(15, 2.5, 40)] },
          "load-3": { on: [hole(15, 2.5, 40)] },
        },
      },
      {
        slug: "hole-moved-far",
        title: "Upper screw hole moved 15 mm, halfway to the lower one",
        moves: {
          "set screws": { on: [hole(15, 2.5, 15), hole(15, 2.5, 30)] },
          "support-1": { on: [hole(15, 2.5, 15), hole(15, 2.5, 30)] },
          "load-3": { on: [hole(15, 2.5, 30)] },
        },
      },
      {
        slug: "fillet-added",
        title: "Lip tip rounded",
        moves: { "load-2": { on: [plane("+Y", 15, 40, 9)] } },
      },
      {
        slug: "arm-thicker",
        title: "Arm 6 to 8 mm thick",
        moves: { "load-1": { on: [plane("+Z", 15, 20, 8)] } },
      },
      {
        slug: "hole-removed",
        title: "Lower screw hole deleted",
        moves: {
          "set screws": { fewer: [hole(15, 2.5, 45)] },
          "support-1": { fewer: [hole(15, 2.5, 45)] },
        },
      },
      { slug: "reordered", title: "Rebuilt from a profile, faces renumbered", moves: {} },
    ],
  },
  {
    part: "plate-with-hole",
    setup: [
      { cmd: "material.assign", material: "steel-a36" },
      { cmd: "support.add", kind: "fixed", target: "face.-X" },
      { cmd: "load.add", kind: "pressure", target: "face.+X", value: "-10 MPa" },
      { cmd: "load.add", kind: "pressure", target: "face.top", value: "0.01 MPa" },
      { cmd: "mesh.refine", target: "hole1", size: "1 mm" },
    ],
    targets: [
      {
        key: { item: "support-1" },
        what: "fixed support on the left end",
        where: { on: [plane("-X", -100, 0, 2.5)] },
      },
      {
        key: { item: "load-1" },
        what: "tension on the right end",
        where: { on: [plane("+X", 100, 0, 2.5)] },
      },
      {
        key: { item: "load-2" },
        what: "pressure on the top",
        where: { on: [plane("+Z", 0, 0, 5)] },
      },
      {
        key: { item: "refine-1" },
        what: "mesh control on the hole",
        where: { on: [hole(0, 0, 2.5)] },
      },
    ],
    edits: [
      { slug: "same", title: SAME, moves: {} },
      {
        slug: "hole-moved",
        title: "Hole moved 15 mm",
        moves: { "refine-1": { on: [hole(15, 0, 2.5)] } },
      },
      { slug: "fillet-added", title: "Corners rounded", moves: {} },
      {
        slug: "thicker",
        title: "Plate 5 to 6 mm thick",
        moves: {
          "support-1": { on: [plane("-X", -100, 0, 3)] },
          "load-1": { on: [plane("+X", 100, 0, 3)] },
          "load-2": { on: [plane("+Z", 0, 0, 6)] },
          "refine-1": { on: [hole(0, 0, 3)] },
        },
      },
      { slug: "hole-removed", title: "Hole deleted", moves: { "refine-1": { removed: true } } },
      {
        // Either new hole is as good a guess as the other: the mesh control must not pick one.
        slug: "twin-holes",
        title: "Hole replaced by two mirror-image holes",
        moves: { "refine-1": { removed: true } },
      },
    ],
  },
]

/** Where `target` belongs after `edit`. */
export const expectedAfter = (target: RematchTarget, edit: Edit): Expected =>
  edit.moves[targetName(target.key)] ?? target.where

/** What the study did with a target after the re-import, as its snapshot shows it. */
export interface Observed {
  readonly status: "ok" | "needs-confirmation" | "lost"
  /** The faces it is on now: its match, or its best guess while it waits for confirmation. */
  readonly faces: readonly string[]
}

/**
 * How a target fared:
 * - "kept": on the right faces with nothing to do;
 * - "confirm": waits for a confirmation, and its best guess is right (one click, no re-picking);
 * - "asks": waits for a confirmation with a wrong best guess, or is lost though it survives
 *   (re-picking needed, but nothing is solved on the wrong faces);
 * - "lost": its feature was removed and it says so;
 * - "wrong": on wrong faces with nothing asked: the failure this benchmark exists to catch.
 */
export type Grade = "kept" | "confirm" | "asks" | "lost" | "wrong"

const sameFaces = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((f) => b.includes(f))

/** Grade one target, given the faces its expected spots name on the edited part. */
export const grade = (
  expected: Expected,
  observed: Observed,
  expectedFaces: readonly string[],
): Grade => {
  if ("removed" in expected) return observed.status === "ok" ? "wrong" : "lost"
  const right = sameFaces(observed.faces, expectedFaces)
  if ("fewer" in expected) {
    if (observed.status === "ok") return "wrong"
    return observed.status === "needs-confirmation" && right ? "confirm" : "asks"
  }
  if (observed.status === "ok") return right ? "kept" : "wrong"
  return observed.status === "needs-confirmation" && right ? "confirm" : "asks"
}

export interface TargetRun {
  readonly part: string
  readonly edit: string
  readonly target: string
  readonly what: string
  readonly expected: Expected
  readonly observed: Observed
  readonly expectedFaces: readonly string[]
  readonly grade: Grade
}

export interface EditRun {
  readonly part: string
  readonly edit: Edit
  /** Null when the edit imported; otherwise why the import failed. */
  readonly failure: string | null
  readonly targets: readonly TargetRun[]
  readonly seconds: number
}

export interface RematchTotals {
  /** Targets whose feature survives the edit (all but "removed"). */
  readonly surviving: number
  /** Of those, kept on the right faces with nothing to do. */
  readonly kept: number
  /** Of those, kept or waiting for one confirmation of a right guess. */
  readonly keptOrConfirm: number
  /** Targets on removed features, reported lost (out of `removed`). */
  readonly lostRight: number
  readonly removed: number
  /** Targets left on wrong faces with nothing asked. Must be 0. */
  readonly wrong: number
  /** Edits that failed to import. */
  readonly failedImports: number
}

/** O4: at least 90% of reference edits keep their supports and loads without re-picking. */
export const O4_TARGET = 0.9

export const totals = (runs: readonly EditRun[]): RematchTotals => {
  const targets = runs.flatMap((r) => r.targets)
  const surviving = targets.filter((t) => !("removed" in t.expected))
  return {
    surviving: surviving.length,
    kept: surviving.filter((t) => t.grade === "kept").length,
    keptOrConfirm: surviving.filter((t) => t.grade === "kept" || t.grade === "confirm").length,
    lostRight: targets.filter((t) => "removed" in t.expected && t.grade === "lost").length,
    removed: targets.length - surviving.length,
    wrong: targets.filter((t) => t.grade === "wrong").length,
    failedImports: runs.filter((r) => r.failure !== null).length,
  }
}

/** The benchmark fails when any target lands on wrong faces, or the confirm-inclusive rate misses O4. */
export const rematchFailed = (t: RematchTotals): boolean =>
  t.wrong > 0 ||
  t.failedImports > 0 ||
  t.surviving === 0 ||
  t.keptOrConfirm / t.surviving < O4_TARGET

const share = (n: number, of: number): string =>
  `${n} of ${of} (${formatPercent(of === 0 ? 0 : (100 * n) / of)})`

const GRADE_WORDS: Readonly<Record<Grade, string>> = {
  kept: "kept",
  confirm: "confirm",
  asks: "asks",
  lost: "lost",
  wrong: "**wrong**",
}

const cell = (runs: readonly TargetRun[]): string => {
  const counts = new Map<Grade, number>()
  for (const r of runs) counts.set(r.grade, (counts.get(r.grade) ?? 0) + 1)
  return (["kept", "confirm", "lost", "asks", "wrong"] as const)
    .flatMap((g) => {
      const n = counts.get(g) ?? 0
      return n === 0 ? [] : [`${n} ${GRADE_WORDS[g]}`]
    })
    .join(", ")
}

/** The re-import section of REPORT.md, between its marker comments. */
export const rematchMarkdown = (runs: readonly EditRun[], date: string): string => {
  const t = totals(runs)
  const parts = [...new Set(runs.map((r) => r.part))]
  const lines = [
    REMATCH.start,
    "",
    "## Re-import: supports and loads kept when the part changes",
    "",
    `**${share(t.kept, t.surviving)} targets kept on the right faces with nothing to do; ${share(t.keptOrConfirm, t.surviving)} kept or waiting for one confirmation of the right guess** (PRD O4: 90%). ${t.wrong} of ${t.surviving + t.removed} landed on a wrong face without asking; ${t.lostRight} of ${t.removed} targets on deleted features were reported lost. Generated by \`bun run bench:rematch --publish\` on ${date}.`,
    "",
    `Each sample part is set up with supports, loads, a named set and a mesh control, then each edit of it, made by \`examples/make_parts.py\` (examples/rematch/), is imported over the open study with \`geometry.import\`. Every target is graded against the face it belongs on in the edited part, found by \`geometry.query\` at a point, not by the re-matcher: **kept** (on it, nothing to do), **confirm** (waits for \`selection.confirm\`, and its best guess is right), **asks** (waits, but the guess is wrong or it says lost), **lost** (its feature was deleted, and it says so), **wrong** (on another face and nothing asked; \`study.run\` would solve it). \`study.run\` refuses while any target waits.`,
    "",
    "| Part | Edit | Targets |",
    "| --- | --- | --- |",
    ...runs.map(
      (r) =>
        `| ${r.part} | ${r.edit.title} | ${r.failure === null ? cell(r.targets) : `import failed: ${r.failure.replaceAll("|", "/")}`} |`,
    ),
    "",
    "| Part | Edits | Targets kept | Kept or confirm | Wrong |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...parts.map((part) => {
      const pt = totals(runs.filter((r) => r.part === part))
      const edits = runs.filter((r) => r.part === part).length
      return `| ${part} | ${edits} | ${share(pt.kept, pt.surviving)} | ${share(pt.keptOrConfirm, pt.surviving)} | ${pt.wrong} |`
    }),
    "",
    REMATCH.end,
  ]
  return lines.join("\n")
}
