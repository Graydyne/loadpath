import raw from "./render/mcp.json"
import { RUN } from "./run"

// Every line the hero's terminal shows, from the real MCP session that
// scripts/real/transcript.mjs records (src/link/render/mcp.json): the tool names and their
// arguments as the agent sent them, and a line of each reply as Loadpath wrote it. The agent's
// own words are the question and its one-line plan; its answer quotes the verdict card. A
// re-recorded session that changed its replies, or disagrees with the rendered run, fails here.

const fail = (what: string): never => {
  throw new Error(`src/link/render/mcp.json: ${what}; run npm run transcript:link`)
}

type Command = { cmd: string; value?: unknown; point?: unknown; targetSafetyFactor?: unknown }
type Call = { name: string; args: { commands?: Command[] }; reply: string }
const calls = raw.calls as Call[]
const call = (i: number, name: string) => {
  const c = calls[i] ?? fail(`no call ${i}`)
  return c.name === name ? c : fail(`call ${i} is ${c.name}, not ${name}`)
}

const fixture = call(1, "study_apply")
const load = call(2, "study_apply")
const study = call(3, "study_run")

/** Claude Code's line for an MCP tool call: server, tool, then its arguments, compacted. */
const title = (c: Call) => `loadpath - ${c.name} (MCP)`
const args = (c: Call) =>
  c.args.commands === undefined ? "" : `(${c.args.commands.map((x) => x.cmd).join(", ")})`

/** The item a study_apply reply says it added, without its id and its set's handle. */
const added = (c: Call, cmd: string) => {
  const m = /^\s*\[\d+\] \w+-\d+: (.+?) \(\w+\)/m.exec(c.reply)
  if (m?.[1] === undefined) fail(`${cmd}'s reply names no item`)
  return m?.[1] ?? ""
}

const firstLine = study.reply.split("\n")[0] ?? ""
const pass = /^(PASS, quality \w+)\. (Holds|Fails): safety factor ([\d.]+)/.exec(firstLine)
if (pass === null) fail(`study_run's reply starts "${firstLine}"`)
if (pass?.[3] !== RUN.sf) fail(`study_run says ${pass?.[3]}, the rendered run ${RUN.sf}`)

const force = load.args.commands?.find((c) => c.cmd === "load.add") ?? fail("no load.add")
const point = force.point
if (!Array.isArray(point) || typeof point[0] !== "number" || typeof force.value !== "string")
  fail("the load has no value or point")

export const TERM = {
  prompt: `Will this arm link hold ${force.value as string} at ${(point as number[])[0]} mm reach with a safety factor of ${RUN.target}?`,
  plan: "I'll fix the root bolts, load the payload bolts and run it.",
  calls: [
    { title: title(fixture), args: args(fixture), reply: added(fixture, "support.add") },
    { title: title(load), args: args(load), reply: added(load, "load.add") },
    { title: title(study), args: "", reply: pass?.[1] ?? "" },
  ],
  answer: `${RUN.outcome}: safety factor ${RUN.sf}, target ${RUN.target}. ${RUN.trust}.`,
} as const
