import { Schema } from "effect"
import { Vec3Schema } from "./geometry"

/*
 * A study's design goal: one quantity to make as small or as large as it can be, while the
 * study's own criteria hold (the constraints are the criteria, so a goal can never disagree with
 * the verdict). Each quantity has one sense: mass, peak stress and displacement are minimised,
 * the safety factor, the first natural frequency and the first buckling load factor are
 * maximised. The schema is a union of the two senses, so "maximise mass" cannot be written, and
 * each analysis type stores only the objectives its runs produce (ANALYSIS_SCHEMAS' `goal`).
 */

/** Quantities that are better smaller. */
export const MINIMISED = ["mass", "peakStress", "displacement"] as const
/** Quantities that are better larger. */
export const MAXIMISED = ["safetyFactor", "frequency", "loadFactor"] as const
export type Minimised = (typeof MINIMISED)[number]
export type Maximised = (typeof MAXIMISED)[number]
export type Objective = Minimised | Maximised

/** What people call each quantity, in the middle of a sentence. */
export const OBJECTIVE_TEXT: { readonly [K in Objective]: string } = {
  mass: "mass",
  peakStress: "peak stress",
  displacement: "displacement",
  safetyFactor: "safety factor",
  frequency: "first natural frequency",
  loadFactor: "buckling load factor",
}

/** The comparative a better value of each quantity takes: "9% lighter than candidate 4". */
export const OBJECTIVE_BETTER: { readonly [K in Objective]: string } = {
  mass: "lighter",
  peakStress: "lower in peak stress",
  displacement: "stiffer",
  safetyFactor: "safer",
  frequency: "higher in frequency",
  loadFactor: "higher in buckling load factor",
}

/** The best by each quantity, to head a list: "Lightest that holds at safety factor 2". */
export const OBJECTIVE_BEST: { readonly [K in Objective]: string } = {
  mass: "Lightest",
  peakStress: "Lowest peak stress",
  displacement: "Stiffest",
  safetyFactor: "Safest",
  frequency: "Highest first frequency",
  loadFactor: "Highest buckling load factor",
}

/**
 * A goal over a set of quantities: minimise one of its minimised members (displacement may be
 * read at a probe point instead of at its peak) or maximise one of its maximised members.
 */
const goalOver = (
  minimised: readonly Minimised[],
  maximised: readonly Maximised[],
): Schema.Codec<Goal, GoalJson> => {
  const flat = minimised.filter(
    (q): q is Exclude<Minimised, "displacement"> => q !== "displacement",
  )
  const members: Schema.Codec<Goal, GoalJson>[] = []
  if (flat.length > 0) members.push(Schema.Struct({ minimise: Schema.Literals(flat) }))
  if (minimised.includes("displacement"))
    members.push(
      Schema.Struct({
        minimise: Schema.Literal("displacement"),
        at: Schema.optionalKey(
          Vec3Schema.annotate({
            description: "Read the displacement at this point [x, y, z] mm, not at its peak.",
          }),
        ),
      }),
    )
  if (maximised.length > 0) members.push(Schema.Struct({ maximise: Schema.Literals(maximised) }))
  return Schema.Union(members).annotate({ identifier: "Goal" })
}

/** Any goal, whatever the study's type: what study.goal takes. */
export type Goal =
  | { readonly minimise: Exclude<Minimised, "displacement"> }
  | { readonly minimise: "displacement"; readonly at?: readonly [number, number, number] }
  | { readonly maximise: Maximised }
type GoalJson =
  | { readonly minimise: Exclude<Minimised, "displacement"> }
  | { readonly minimise: "displacement"; readonly at?: readonly [number, number, number] }
  | { readonly maximise: Maximised }

export const GoalSchema = goalOver(MINIMISED, MAXIMISED).annotate({
  description:
    'What to make better, e.g. {"minimise": "mass"}, {"maximise": "frequency"} or {"minimise": "displacement", "at": [40, 0, 5]}. Mass, peakStress and displacement are minimised; safetyFactor, frequency and loadFactor maximised. The study\'s criteria are its constraints.',
})

/** The quantities a type's runs produce, so the goals it can hold. */
export const goalSchemaOf = (objectives: readonly Objective[]): Schema.Codec<Goal, GoalJson> =>
  goalOver(
    MINIMISED.filter((q) => objectives.includes(q)),
    MAXIMISED.filter((q) => objectives.includes(q)),
  )

/** The goal's quantity, whichever sense it takes. */
export const objectiveOf = (goal: Goal): Objective =>
  "minimise" in goal ? goal.minimise : goal.maximise

const isMaximised = (q: Objective): q is Maximised => MAXIMISED.some((m) => m === q)

/** The goal over `quantity`, in the one sense it takes. */
export const goalFor = (quantity: Objective): Goal =>
  isMaximised(quantity)
    ? { maximise: quantity }
    : quantity === "displacement"
      ? { minimise: quantity }
      : { minimise: quantity }

/** True when a smaller value of the goal's quantity is better. */
export const minimises = (goal: Goal): boolean => "minimise" in goal

/** "minimise mass", "maximise first natural frequency", "minimise displacement at [40, 0, 5]". */
export const goalText = (goal: Goal): string => {
  if (!("minimise" in goal)) return `maximise ${OBJECTIVE_TEXT[goal.maximise]}`
  const at = "at" in goal && goal.at !== undefined ? ` at [${goal.at.join(", ")}] mm` : ""
  return `minimise ${OBJECTIVE_TEXT[goal.minimise]}${at}`
}
