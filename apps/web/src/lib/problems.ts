import {
  type Problem,
  type ProblemCode,
  type SuggestedFix,
  partSizeFinding,
  personWords,
  prerequisiteReason,
} from "@loadpath/contracts"
import { freeMotionWords } from "@loadpath/viewport"
import type { StudySnapshot } from "../protocol"
import type { Editor } from "../state/ui-store"
import { DEFAULT_SAMPLE_COMMAND, type CommandId } from "./commands"
import { findItem } from "./study-view"
import { fixLabel } from "./suggested-fix"

/*
 * Pre-solve problems as people read them. A Problem's `message` and `fix` are written for agents
 * (item ids, coordinates, command JSON); the UI phrases each code here from its structured
 * fields and the tree's labels, and every view that lists problems uses this one module.
 */

const list = (words: readonly string[]): string =>
  words.length <= 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`

/** What problemText needs from the study: the items' tree labels. */
export interface Labelled {
  readonly items: readonly { readonly id: string; readonly label: string }[]
}

const labelOf = (snap: Labelled, id: string | undefined): string | null =>
  id === undefined ? null : (snap.items.find((i) => i.id === id)?.label ?? null)

/** One short sentence for a problem, naming items by their tree labels. */
export const problemText = (p: Problem, snap: Labelled): string => personWords(wordsOf(p, snap))

function wordsOf(p: Problem, snap: Labelled): string {
  const first = labelOf(snap, p.items?.[0])
  switch (p.code) {
    case "AnalysisNotAvailable":
      // The study's own words: "This build cannot run a frequency study yet."
      return p.message
    case "NoGeometry":
      return prerequisiteReason("part")
    case "NoMaterial":
      return prerequisiteReason("material")
    case "NoSupports":
      return prerequisiteReason("support")
    case "NoLoads":
      return prerequisiteReason("load")
    case "UnderConstrained": {
      const names = (p.items ?? []).flatMap((id) => labelOf(snap, id) ?? [])
      const who = names.length > 0 ? list(names) : "The fixtures"
      const verb = names.length === 1 ? "lets" : "let"
      return p.motions && p.motions.length > 0
        ? `${who} ${verb} the part ${freeMotionWords(p.motions)}.`
        : `${who} ${verb} the part move freely.`
    }
    case "FreeBody":
      return "One body has no fixture, so nothing holds it."
    case "SelectorUnresolved":
      if (first === null) return p.message
      return /lost/.test(p.message)
        ? `${first} lost its faces when the part changed.`
        : `${first} may have moved when the part changed. Confirm where it is.`
    case "SuspiciousMagnitude":
      return `${first ?? "A load"} looks far too large. Check its unit.`
    // Plain sentences that name the value, the unit slip and the fix (spec 51).
    case "SuspiciousMaterial":
    case "SuspiciousPartSize":
      return p.message
    case "SlidingNeedsPlane":
      return `${first ?? "A Roller/Slider"} holds curved faces; it needs flat ones.`
    case "TargetNotCylindrical":
      return `${first ?? "An item"} needs cylindrical faces such as holes.`
    case "BearingAlongAxis":
      return `${first ?? "A bearing load"} points along its hole; it must push across it.`
    case "BearingFacesMissLoad":
      return `${first ?? "A bearing load"} points away from the faces it presses on. Select the whole hole.`
    case "MeshTooLarge":
      return "The mesh is too fine for this computer's memory. Use a coarser size."
    case "DirectionNotPlanar":
      return `${first ?? "A load"} is normal to faces that are not flat. Pick a flat face, or load along its axis.`
    case "DirectionNoAxis":
      return `${first ?? "A load"} runs along something with no axis or straight edge. Pick a hole or an edge.`
    // The study says where the patch runs off in place words, after the item's label.
    case "PatchOffFace":
    case "PatchNeedsFlatFace":
      return p.message
    // The study names the load, its place and the holes in words.
    case "LoadIntoSupport":
      return p.message
    case "LoadOnSupportedFace": {
      const support = labelOf(snap, p.items?.[1])
      return `${first ?? "A load"} acts on faces ${support ?? "a fixture"} holds, so it stresses nothing.`
    }
    // A setup that differs from the request an agent checked it against: the study's sentence
    // already names places in words and items by their labels, never a command.
    case "LoadMissing":
    case "LoadUnexpected":
    case "LoadKindMismatch":
    case "LoadValueMismatch":
    case "LoadDirectionMismatch":
    case "LoadPlaceMismatch":
    case "SupportMissing":
    case "SupportUnexpected":
    case "SupportKindMismatch":
    case "MaterialMismatch":
    case "CriterionMismatch":
      return p.message
    // Declared ahead of their builds (docs/specs/*/00): the study's plain sentence until the
    // lane that raises one phrases it here.
    case "KindNotAvailable":
    case "NoAxis":
    case "RemoteNoRotation":
    case "ComponentsNothingHeld":
    case "SymmetryNotPlanar":
    case "SymmetryMissesPart":
    case "SymmetryNotOnBoundary":
    case "ElasticNoNormal":
    case "MassWithoutBodyLoad":
    case "SymmetryAvailable":
    case "SpeedOverspeed":
    case "ShellThicknessMissing":
    case "ShellNotThin":
    case "BeamSectionInvalid":
    case "BeamNoOrientation":
    case "TrussMechanism":
    case "ConnectionProposed":
    case "ConnectionUnconfirmed":
    case "ConnectionsUnchecked":
    case "BodiesOverlap":
    case "NoInterface":
    case "TieGapTooLarge":
    case "ContactUnheldBody":
    case "FrictionNotGiven":
    case "PreloadNotGiven":
    case "PlasticCurveMissing":
    case "ConnectorOnSupportedFace":
    case "HolesNotCoaxial":
    case "ConnectorMisfit":
    case "NoBodyMaterial":
    case "LoadOnInterface":
    case "NoHeatPath":
    case "NoThermal":
    case "ThermalConflict":
    case "NoConductivity":
    case "NoExpansion":
    case "NoSpecificHeat":
    case "NoFatigueData":
    case "NoFatigueCycles":
    case "FatigueMaterialsDiffer":
    case "StandardsFileInvalid":
    case "BelowCompanyMinimum":
    case "MaterialNotAllowed":
    case "MeshCoarserThanStandard":
      return p.message
  }
}

/**
 * The tree row that carries a problem's warning triangle. Problems about one item are shown on
 * that item's row from its own target state, so they map to null here, as does a missing part
 * (the tree is empty then).
 */
export type ProblemRow = "part" | "connections" | "fixtures" | "loads" | "thermals"

const PROBLEM_ROW: { readonly [C in ProblemCode]: ProblemRow | null } = {
  AnalysisNotAvailable: null,
  NoGeometry: null,
  NoMaterial: "part",
  NoSupports: "fixtures",
  UnderConstrained: "fixtures",
  FreeBody: "fixtures",
  NoLoads: "loads",
  SelectorUnresolved: null,
  SuspiciousMagnitude: null,
  SuspiciousMaterial: "part",
  SuspiciousPartSize: "part",
  LoadOnSupportedFace: null,
  LoadIntoSupport: "loads",
  SlidingNeedsPlane: null,
  TargetNotCylindrical: null,
  BearingAlongAxis: null,
  BearingFacesMissLoad: null,
  PatchOffFace: null,
  PatchNeedsFlatFace: null,
  DirectionNotPlanar: null,
  DirectionNoAxis: null,
  MeshTooLarge: null,
  LoadMissing: "loads",
  LoadUnexpected: null,
  LoadKindMismatch: null,
  LoadValueMismatch: null,
  LoadDirectionMismatch: null,
  LoadPlaceMismatch: null,
  SupportMissing: "fixtures",
  SupportUnexpected: null,
  SupportKindMismatch: null,
  MaterialMismatch: "part",
  CriterionMismatch: null,
  KindNotAvailable: null,
  NoAxis: null,
  RemoteNoRotation: null,
  ComponentsNothingHeld: null,
  SymmetryNotPlanar: null,
  SymmetryMissesPart: null,
  SymmetryNotOnBoundary: null,
  ElasticNoNormal: null,
  MassWithoutBodyLoad: "loads",
  SymmetryAvailable: null,
  SpeedOverspeed: null,
  ShellThicknessMissing: null,
  ShellNotThin: null,
  BeamSectionInvalid: null,
  BeamNoOrientation: null,
  TrussMechanism: "fixtures",
  ConnectionProposed: null,
  ConnectionUnconfirmed: null,
  ConnectionsUnchecked: "connections",
  BodiesOverlap: null,
  NoInterface: "connections",
  TieGapTooLarge: null,
  ContactUnheldBody: "fixtures",
  FrictionNotGiven: null,
  PreloadNotGiven: null,
  PlasticCurveMissing: "part",
  ConnectorOnSupportedFace: null,
  HolesNotCoaxial: null,
  ConnectorMisfit: null,
  NoBodyMaterial: "part",
  LoadOnInterface: "loads",
  NoHeatPath: "thermals",
  NoThermal: "thermals",
  ThermalConflict: null,
  NoConductivity: "part",
  NoExpansion: "part",
  NoSpecificHeat: "part",
  NoFatigueData: "part",
  NoFatigueCycles: null,
  FatigueMaterialsDiffer: "part",
  StandardsFileInvalid: null,
  BelowCompanyMinimum: null,
  MaterialNotAllowed: "part",
  MeshCoarserThanStandard: null,
}

/** The warning a tree row shows for the study's problems, in problemText's words; null if none. */
export function problemsAt(
  snap: Pick<StudySnapshot, "items" | "problems">,
  row: ProblemRow,
): string | null {
  const texts = snap.problems
    .filter((p) => PROBLEM_ROW[p.code] === row)
    .map((p) => problemText(p, snap))
  return texts.length === 0 ? null : texts.join(" ")
}

/** The warning an item's own row shows: every problem that names it, in problemText's words. */
export function problemsOf(
  snap: Pick<StudySnapshot, "items" | "problems">,
  id: string,
): string | null {
  const texts = snap.problems
    .filter((p) => (p.items ?? []).some((i) => i === id))
    .map((p) => problemText(p, snap))
  return texts.length === 0 ? null : texts.join(" ")
}

/** The editor that changes an item, from the item's own kind. */
const EDITOR_KIND = {
  support: "fixture",
  load: "load",
  refine: "refine",
  thermal: "thermal",
} as const

/**
 * The action that fixes a problem: an app command to run, an item's editor to open, or the
 * setup command the check attached, applied as an agent would send it.
 */
export type ProblemFix =
  | { readonly label: string; readonly kind: "command"; readonly command: CommandId }
  | { readonly label: string; readonly kind: "editor"; readonly editor: Editor }
  | { readonly label: string; readonly kind: "apply"; readonly fix: SuggestedFix }

const apply = (fix: SuggestedFix): ProblemFix => ({ label: fixLabel(fix), kind: "apply", fix })

/** Unit slips whose one fix is the check's own command (spec 51): applied in one click. */
const APPLIES_ITS_COMMAND: ReadonlySet<ProblemCode> = new Set([
  "SuspiciousMaterial",
  "SuspiciousPartSize",
])

const command = (label: string, id: CommandId): ProblemFix => ({
  label,
  kind: "command",
  command: id,
})

const addFixture = command("Add fixture", "fixture.advisor")

/** The problems a study fixes by adding what it lacks; any other is fixed on its first item. */
const ADD_WHAT_IS_MISSING: Partial<Record<Problem["code"], ProblemFix>> = {
  NoGeometry: command("Open sample", DEFAULT_SAMPLE_COMMAND),
  NoMaterial: { label: "Add material", kind: "editor", editor: { kind: "material" } },
  NoSupports: addFixture,
  UnderConstrained: addFixture,
  FreeBody: addFixture,
  NoLoads: command("Add load", "load.advisor"),
  NoThermal: command("Add heat power", "thermal.heatPower"),
  NoHeatPath: command("Add convection", "thermal.convection"),
}

/** How a problem is fixed, as a button: its label and what it does. Null when no one button fixes it. */
export function problemFix(p: Problem, snap: Pick<StudySnapshot, "items">): ProblemFix | null {
  const add = ADD_WHAT_IS_MISSING[p.code]
  if (add !== undefined) return add
  if (p.command !== undefined && APPLIES_ITS_COMMAND.has(p.code)) return apply(p.command)
  if (p.code === "SuspiciousMaterial")
    return { label: "Edit material", kind: "editor", editor: { kind: "material" } }
  const item = p.items?.[0] === undefined ? null : findItem(snap, p.items[0])
  return item === null
    ? null
    : {
        label: "Edit",
        kind: "editor",
        editor: { kind: EDITOR_KIND[item.kind], target: { edit: item.id } },
      }
}

/**
 * A part whose size several readings of its file's lengths would fix (spec 51 G1): one button
 * each, "Read as inches", re-importing it as geometry.import with that `units`. Empty for any
 * other problem, and for a size the check's own one fix covers.
 */
export function partSizeReadings(
  p: Problem,
  snap: Pick<StudySnapshot, "geometry">,
): readonly ProblemFix[] {
  const g = snap.geometry
  if (p.code !== "SuspiciousPartSize" || p.command !== undefined || g.status !== "loaded") return []
  const diagonal = Math.hypot(...g.bbox.max.map((hi, i) => hi - (g.bbox.min[i] ?? 0)))
  const found = partSizeFinding(diagonal, g.readAs ?? g.declaredUnit)
  return (found?.readAs ?? []).map((units) =>
    apply({ cmd: "geometry.import", path: g.path, units }),
  )
}
