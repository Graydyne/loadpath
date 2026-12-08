import type {
  AvailableLoadKind,
  CommandJson,
  DirectionSchema,
  FixedDirectionSchema,
  Vec3,
} from "@loadpath/contracts"

/**
 * A direction as commands carry it: an axis label, a vector, or a reference to the part
 * ({"normal": …}, {"along": …}, with an optional "reverse").
 */
export type DirectionJson = typeof DirectionSchema.Encoded
/** Gravity's direction: an axis or a vector only. */
export type FixedDirectionJson = typeof FixedDirectionSchema.Encoded
import type { TargetJson } from "./patch"
import type { SelectorJson } from "./selection"
import type { LoadView } from "./study-view"

interface DraftBase {
  /** Parsed, normalised quantity text, e.g. "500 N" (pressure: negative pulls). */
  readonly value: string
  readonly name: string
}

/**
 * What the load editor holds, one shape per kind, so a pressure can't carry a direction and a
 * remote load always has its point.
 */
export type LoadDraft =
  | (DraftBase & { readonly kind: "gravity"; readonly direction: FixedDirectionJson })
  | (DraftBase & { readonly kind: "pressure"; readonly target: TargetJson })
  | (DraftBase & {
      readonly kind: Exclude<AvailableLoadKind, "gravity" | "remote" | "pressure">
      readonly target: TargetJson
      readonly direction: DirectionJson
    })
  | (DraftBase & {
      readonly kind: "remote"
      readonly target: SelectorJson
      readonly direction: DirectionJson
      readonly point: Vec3
    })

/** The fields of a draft that both load.add and item.update carry. */
const fields = (d: LoadDraft) => ({
  value: d.value,
  ...(d.kind === "pressure" ? {} : { direction: d.direction }),
  ...(d.kind === "gravity" ? {} : { target: d.target }),
  ...(d.kind === "remote" ? { point: d.point } : {}),
})

/** The command that saves the load editor: add a new load, or update the one being edited. */
export function loadCommand(item: LoadView | undefined, d: LoadDraft): CommandJson {
  if (item)
    return {
      cmd: "item.update",
      id: item.id,
      patch: { ...fields(d), ...(d.name ? { name: d.name } : {}) },
    }
  // Name each command through one generic, so the spread keeps its exact command type: spreading
  // `{} | { name }` into a literal whose kind is "force" | "bearing" defeats the union's match.
  const named = <C extends CommandJson>(command: C): C =>
    d.name ? { ...command, name: d.name } : command
  switch (d.kind) {
    case "gravity":
      return named({ cmd: "load.add", kind: d.kind, value: d.value, direction: d.direction })
    case "pressure":
      return named({ cmd: "load.add", kind: d.kind, value: d.value, target: d.target })
    case "remote":
      return named({
        cmd: "load.add",
        kind: d.kind,
        value: d.value,
        target: d.target,
        direction: d.direction,
        point: d.point,
      })
    case "force":
    case "bearing":
      return named({
        cmd: "load.add",
        kind: d.kind,
        value: d.value,
        target: d.target,
        direction: d.direction,
      })
  }
}
