import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { DisplacementSchema } from "../../quantities"
import { SelectorSchema } from "../../selector"
import { OptionalName, supportOrLoadTarget } from "../shared"

/**
 * docs/specs/loads-elements-results/06-per-direction-fixtures.md and 07 (a component may move by
 * a set displacement).
 */
const Hold = Schema.Union([Schema.Literals(["fixed", "free"]), DisplacementSchema])

const ComponentsFrameSchema = Schema.Union([
  Schema.Literal("global"),
  Schema.Struct({ around: SelectorSchema }),
  Schema.Struct({ normal: SelectorSchema }),
]).annotate({ identifier: "ComponentsFrame" })

const GLOBAL_KEYS = ["x", "y", "z"] as const
const AROUND_KEYS = ["radial", "circumferential", "axial"] as const
const NORMAL_KEYS = ["normal"] as const
const ALL_KEYS = [...GLOBAL_KEYS, ...AROUND_KEYS, ...NORMAL_KEYS] as const

interface ComponentsShape {
  readonly frame?: "global" | { readonly around: unknown } | { readonly normal: unknown }
  readonly x?: unknown
  readonly y?: unknown
  readonly z?: unknown
  readonly radial?: unknown
  readonly circumferential?: unknown
  readonly axial?: unknown
  readonly normal?: unknown
}

/** The component keys a frame takes: x, y, z globally; radial, circumferential, axial around. */
const keysOf = (frame: ComponentsShape["frame"]): readonly (typeof ALL_KEYS)[number][] =>
  frame === undefined || frame === "global"
    ? GLOBAL_KEYS
    : "around" in frame
      ? AROUND_KEYS
      : NORMAL_KEYS

/** True when only the frame's own component keys are given. */
export const frameKeysMatch = (c: ComponentsShape): boolean => {
  const allowed: readonly string[] = keysOf(c.frame)
  return ALL_KEYS.every((k) => c[k] === undefined || allowed.includes(k))
}

/** True when at least one component is held or moved. */
export const anyHeld = (c: ComponentsShape): boolean =>
  ALL_KEYS.some((k) => c[k] !== undefined && c[k] !== "free")

export const ComponentsSupportSchema = Schema.Struct({
  cmd: Schema.Literal("support.add"),
  kind: Schema.Literal("components"),
  target: supportOrLoadTarget("Faces held in some directions."),
  frame: Schema.optionalKey(ComponentsFrameSchema),
  x: Schema.optionalKey(Hold),
  y: Schema.optionalKey(Hold),
  z: Schema.optionalKey(Hold),
  radial: Schema.optionalKey(Hold),
  circumferential: Schema.optionalKey(Hold),
  axial: Schema.optionalKey(Hold),
  normal: Schema.optionalKey(Hold),
  name: OptionalName,
}).check(
  Schema.makeFilter(
    (c) =>
      frameKeysMatch(c) ||
      'Use x, y, z with the global frame; radial, circumferential, axial with "around"; normal with "normal".',
  ),
  Schema.makeFilter((c) => anyHeld(c) || "Hold at least one direction."),
)

export const COMPONENTS_KIND = kindEntry({
  schema: ComponentsSupportSchema,
  available: false,
  noun: "a support held in chosen directions",
  when: "Faces held in chosen directions only, or moved by a set amount: x, y, z; radial, circumferential, axial around a hole; or normal to a face.",
  examples: [
    { cmd: "support.add", kind: "components", target: "face.bottom", z: "fixed" },
    {
      cmd: "support.add",
      kind: "components",
      target: "hole1",
      frame: { around: "hole1" },
      radial: "fixed",
      axial: "fixed",
    },
  ],
})
