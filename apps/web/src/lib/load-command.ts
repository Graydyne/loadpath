import type { AxisLabel, CommandJson, LoadKind, Vec3 } from "@loadpath/contracts"

/** A direction as commands carry it: an axis label or a vector. */
export type DirectionJson = AxisLabel | Vec3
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
  | (DraftBase & { readonly kind: "gravity"; readonly direction: DirectionJson })
  | (DraftBase & { readonly kind: "pressure"; readonly target: SelectorJson })
  | (DraftBase & {
      readonly kind: Exclude<LoadKind, "gravity" | "remote" | "pressure">
      readonly target: SelectorJson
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
      patch: { ...fields(d), ...(d.name && d.name !== item.name ? { name: d.name } : {}) },
    }
  const name = d.name ? { name: d.name } : {}
  switch (d.kind) {
    case "gravity":
      return { cmd: "load.add", kind: d.kind, value: d.value, direction: d.direction, ...name }
    case "pressure":
      return { cmd: "load.add", kind: d.kind, value: d.value, target: d.target, ...name }
    case "remote":
      return {
        cmd: "load.add",
        kind: d.kind,
        value: d.value,
        target: d.target,
        direction: d.direction,
        point: d.point,
        ...name,
      }
    default:
      return {
        cmd: "load.add",
        kind: d.kind,
        value: d.value,
        target: d.target,
        direction: d.direction,
        ...name,
      }
  }
}
