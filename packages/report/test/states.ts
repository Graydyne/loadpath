import {
  type MarkupSnapshot,
  type StaticSummary,
  makeItemId,
  makeMarkupId,
} from "@loadpath/contracts"
import type { ReportInput } from "../src"
import { CLAUDE, CODEX, input, MAYA, snapshot, summary } from "./fixture"

/*
 * One report input per state, the same states as the app's /states gallery. states.test.ts
 * writes them to files for the design-rule checker; rules.test.ts sweeps them for copy rules.
 */

type Check = StaticSummary["quality"]["checks"][number]

const note = (
  id: number,
  text: string,
  anchor: MarkupSnapshot["anchor"],
  over: Partial<MarkupSnapshot> = {},
): MarkupSnapshot => ({
  id: makeMarkupId(id),
  text,
  author: MAYA,
  at: `2026-12-02T15:1${id}:00Z`,
  state: { status: "open" },
  replies: [],
  anchor,
  ...over,
})

/** One open note in each place a note can be, and a resolved one the report leaves out. */
export const REVIEW_NOTES: readonly MarkupSnapshot[] = [
  note(
    1,
    "Is the edge distance enough for an M8 bolt?",
    {
      on: "part",
      status: "moved",
      was: "the right hole in the base",
      place: "the hole near the middle of the base",
      at: [40, 25, 2.5],
    },
    {
      replies: [
        {
          author: CLAUDE,
          at: "2026-12-02T15:20:00Z",
          text: "2.1 diameters: enough for a static load.",
        },
      ],
    },
  ),
  note(
    2,
    "Where does 500 N come from?",
    {
      on: "item",
      item: makeItemId("load", 1),
      status: "anchored",
      was: "Tab load on the load hole",
      place: "Tab load on the load hole",
      at: [30, 2.5, 20],
    },
    { author: CLAUDE },
  ),
  note(3, "Fillet this corner?", {
    on: "result",
    spot: "weakest",
    run: "2026-12-02T15:00:00Z",
    status: "stale",
    was: "the weakest spot, the inside corner between the base and the wall",
    place: "the weakest spot, the inside corner between the base and the wall",
    at: [30, 5, 5],
  }),
  note(4, "Was there a slot here?", { on: "part", status: "gone", was: "the slot in the wall" }),
  note(
    5,
    "Resolved already",
    {
      on: "part",
      status: "anchored",
      was: "the top of the base",
      place: "the top of the base",
      at: [30, 20, 5],
    },
    { state: { status: "resolved", by: MAYA, at: "2026-12-02T15:30:00Z" } },
  ),
]
const checks = (replace: Check): StaticSummary["quality"]["checks"] =>
  summary.quality.checks.some((c) => c.id === replace.id)
    ? summary.quality.checks.map((c) => (c.id === replace.id ? replace : c))
    : [...summary.quality.checks, replace]

const verdict = (v: Partial<StaticSummary["verdict"]>, over: Partial<StaticSummary> = {}) => ({
  ...summary,
  ...over,
  verdict: { ...summary.verdict, ...v },
})

const sf = (min: number, disp = summary.peaks.displacement.value) => ({
  ...summary.peaks,
  safetyFactor: { ...summary.peaks.safetyFactor, min },
  displacement: { ...summary.peaks.displacement, value: disp },
})

const PASS = verdict(
  {
    outcome: "holds",
    pass: true,
    headline:
      "Holds: safety factor 2.41 against a target of 2, and displacement 0.181 mm within a 0.5 mm limit.",
    notes: [],
  },
  {
    status: "ok",
    quality: {
      badge: "green",
      checks: summary.quality.checks.map((c) => ({ ...c, status: "pass" })),
    },
    singularities: [],
    peaks: sf(2.41),
  },
)

/** Every report state is of a static study: its images are drawn from static peaks. */
type StaticState = Omit<Partial<ReportInput>, "summary"> & { readonly summary?: StaticSummary }

const STATES: Record<string, StaticState> = {
  pass: { summary: PASS },
  "fail-sf": {
    summary: verdict({
      outcome: "fails",
      pass: false,
      headline: "Fails: safety factor 1.42 against a target of 2.",
    }),
  },
  "fail-displacement": {
    summary: verdict(
      {
        outcome: "fails",
        pass: false,
        headline: "Fails: displacement 0.741 mm against a 0.5 mm limit.",
      },
      { peaks: sf(2.41, 0.741) },
    ),
  },
  "fail-both": {
    summary: verdict(
      {
        outcome: "fails",
        pass: false,
        headline:
          "Fails: displacement 0.741 mm against a 0.5 mm limit, and safety factor 1.42 against a target of 2.",
      },
      { peaks: sf(1.42, 0.741) },
    ),
  },
  yields: {
    summary: verdict(
      {
        outcome: "yields",
        pass: false,
        headline:
          "Yields: safety factor 0.82 against a target of 2, and displacement 1.31 mm against a 0.5 mm limit.",
      },
      { peaks: sf(0.82, 1.31) },
    ),
  },
  "no-target": {
    snapshot: {
      ...snapshot,
      settings: { targetSafetyFactor: null, maxDisplacement: null, createdBy: null },
    },
    summary: verdict(
      {
        outcome: "unchecked",
        pass: null,
        headline: "No pass/fail criteria set: minimum safety factor 1.42.",
        notes: ["Set a target safety factor to get a pass or fail."],
        fix: { cmd: "study.set", targetSafetyFactor: 2 },
      },
      {
        peaks: { ...summary.peaks, safetyFactor: { ...summary.peaks.safetyFactor, target: null } },
      },
    ),
  },
  caveats: { summary },
  "solver-warnings": {
    summary: {
      ...PASS,
      status: "warning",
      quality: {
        badge: "amber",
        checks: checks({
          id: "solver",
          status: "warn",
          message:
            "Trusted with caveats: CalculiX warned that the load on the top of the base acts on 3 nodes with zero area; and that 12 elements have a Jacobian below 0.000123456.",
          value: 2,
        }),
      },
    },
  },
  "not-trusted": {
    summary: verdict(
      {
        outcome: "refused",
        pass: null,
        headline: "No result: the solution failed its quality checks.",
        detail: "Numbers are withheld rather than shown wrong.",
        notes: [
          "Try a different mesh size and run again; if it repeats, report it with the study file.",
        ],
        fix: { cmd: "mesh.set", size: "fine" },
      },
      {
        status: "refused",
        quality: {
          badge: "red",
          checks: [
            {
              id: "equilibrium",
              status: "fail",
              message:
                "Reactions and applied loads differ by 4.2% in force and 6.13% in moment (limit 0.1%): the solution is not in equilibrium, so its stresses cannot be trusted.",
              value: 6.13,
            },
            {
              id: "mesh",
              status: "fail",
              message:
                "The mesh has inverted elements (minimum quality -0.0213), so results are meaningless.",
              value: 3,
            },
          ],
        },
        reactions: [],
        singularities: [],
      },
    ),
  },
  "many-fixtures": {
    summary: {
      ...summary,
      reactions: Array.from({ length: 14 }, (_, i) => ({
        itemId: `support-${i + 1}`,
        name: `Fixed-${i + 1}`,
        force: [i === 0 ? 3e-9 : ((i % 4) - 1.5) * 1.37, -0.02 * i, 500 / 14] as const,
        magnitude: 500 / 14,
      })),
    },
  },
  "long-history": {
    snapshot: {
      ...snapshot,
      history: [
        ...snapshot.history,
        ...Array.from({ length: 24 }, (_, i) => ({
          author: [MAYA, CLAUDE, CLAUDE, CODEX][i % 4] ?? MAYA,
          at: `2026-12-02T15:${String(i * 2).padStart(2, "0")}:00Z`,
          text: `Updated Tab load: ${500 + i * 25} N → ${525 + i * 25} N`,
        })),
      ],
    },
  },
  "review-notes": { notes: REVIEW_NOTES },
}

/** Each state's full input. */
export const stateInputs = (): [string, ReportInput & { readonly summary: StaticSummary }][] =>
  Object.entries(STATES).map(([name, over]) => [
    name,
    { ...input(over), summary: over.summary ?? summary },
  ])
