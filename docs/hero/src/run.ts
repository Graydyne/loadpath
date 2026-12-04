import raw from "./render/run.json"

// Every word and number the demo shows about the study, from the real run that
// scripts/real/render.ts records (src/render/run.json). Parsed once here, so a re-run that
// changes a number changes the demo, and a run whose shape changed fails at load.

const fail = (what: string): never => {
  throw new Error(`src/render/run.json: ${what}; run npm run render`)
}

type Command = { cmd: string; [key: string]: unknown }
const setup = raw.setup as readonly Command[]
const command = (cmd: string, kind: string) =>
  setup.find((c) => c.cmd === cmd && c.kind === kind) ?? fail(`no ${cmd} ${kind} in the setup`)

const fixed = command("support.add", "fixed")
const force = command("load.add", "force")
const names = (fixed.target as { names?: unknown }).names
if (!Array.isArray(names) || !names.every((n) => typeof n === "string"))
  fail("the fixed support has no face names")
if (typeof force.target !== "string" || typeof force.value !== "string")
  fail("the force has no target or value")

const summary = raw.summary
const outcome = summary.verdict.outcome
if (outcome !== "holds" && outcome !== "fails") fail(`unexpected outcome ${outcome}`)
const badge = summary.quality.badge
const TRUST = { green: "Trusted", amber: "Trusted with caveats ›", red: "Not trusted ›" } as const
if (!(badge in TRUST)) fail(`unexpected quality ${badge}`)

const sf = summary.peaks.safetyFactor.min.toFixed(2)
const target = String(summary.peaks.safetyFactor.target)
const Outcome = outcome === "holds" ? "Holds" : "Fails"

export const RUN = {
  holds: outcome === "holds",
  /** The card's headline word. */
  outcome: Outcome,
  /** The card's one paragraph: the factor against its target, then where it is weakest. */
  numbers: `Safety factor ${sf}, target ${target}. Weakest at ${summary.peaks.governing.region.split(",")[0]}.`,
  trust: TRUST[badge as keyof typeof TRUST],
  prompt: `Will this bracket hold ${force.value as string} down with a safety factor of ${target}?`,
  /** One line per tool reply, shortened to fit whole. */
  replies: {
    fixed: `Fixed support on ${(names as string[]).join(", ")}`,
    force: `Force ${force.value as string} on ${force.target as string}`,
    run: `${Outcome}, safety factor ${sf}`,
  },
  answer: `It ${outcome === "holds" ? "holds" : "fails"}, with safety factor ${sf}.`,
  /** The plot's top, the legend's one other value. */
  peak: `${summary.peaks.vonMises.value.toFixed(2)} ${summary.peaks.vonMises.unit}`,
} as const
