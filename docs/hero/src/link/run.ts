import raw from "./render/run.json"

// Every word and number the hero shows about the study, from the real run of the bundled sample
// that scripts/real/render-link.ts records (src/link/render/run.json): the item names, what the
// agent's pointer says, and the verdict card. Parsed once here, so a re-run that changes a number
// changes the hero, and a run whose shape changed fails at load.

const fail = (what: string): never => {
  throw new Error(`src/link/render/run.json: ${what}; run npm run render:link`)
}

type Command = { cmd: string; name?: unknown }
const setup = raw.setup as readonly Command[]
const named = (cmd: string) => {
  const c = setup.find((s) => s.cmd === cmd) ?? fail(`no ${cmd} in the setup`)
  return typeof c.name === "string" ? c.name : fail(`${cmd} has no name`)
}

const summary = raw.summary
const outcome = summary.verdict.outcome
if (outcome !== "holds" && outcome !== "fails") fail(`unexpected outcome ${outcome}`)
const badge = summary.quality.badge
// The verdict card's trust words (apps/web VerdictCard), a word in the sentence, never a pill.
const TRUST = { green: "Trusted", amber: "Trusted with caveats", red: "Not trusted" } as const
if (!(badge in TRUST)) fail(`unexpected quality ${badge}`)

const sf = summary.peaks.safetyFactor.min.toFixed(2)
const target = String(summary.peaks.safetyFactor.target)
const vm = summary.peaks.vonMises

export const RUN = {
  holds: outcome === "holds",
  /** The card's headline word. */
  outcome: outcome === "holds" ? "Holds" : "Fails",
  /** The card's first sentence, as the app writes it. */
  numbers: `Safety factor ${sf}, target ${target}.`,
  trust: TRUST[badge as keyof typeof TRUST],
  study: named("study.set"),
  fixture: named("support.add"),
  load: named("load.add"),
  /** What the agent's pointer says while it works (apps/web lib/agent-phrase.ts). */
  doing: raw.agent,
  /** The legend's heading and its two ends. */
  legend: {
    heading: `von Mises (${vm.unit})`,
    top: vm.value.toFixed(2),
    bottom: (0).toFixed(2),
  },
} as const
