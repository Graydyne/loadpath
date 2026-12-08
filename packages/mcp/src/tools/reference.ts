import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  type CommandName,
  commandCatalog,
  isMutatingCommandName,
  kindLinesOf,
  unknownCommandError,
} from "@loadpath/contracts"
import { compactSchema, hoistRepeats, objectSchema } from "../schemas.ts"
import { type ToolDef, annotations, failure, text } from "../tool.ts"

export const SKILL_NAME = "loadpath-fea"
export const SKILL_URI = `loadpath://skills/${SKILL_NAME}/SKILL.md`

/** The skill document, shipped next to this file. */
export const skillText = (): string =>
  readFileSync(join(import.meta.dirname, "..", "skill", `${SKILL_NAME}.md`), "utf8")

/** Every command in a line; in a headless session, the ones that act on the app are marked. */
const describeAll = (appCommands: readonly CommandName[]): string => {
  const mark = (name: CommandName) =>
    isMutatingCommandName(name) ? " [setup]" : appCommands.includes(name) ? " [app]" : ""
  return [
    appCommands.length === 0
      ? "Commands (study_apply takes the setup ones; the others have their own tools):"
      : "Commands (study_apply takes the setup ones; the others have their own tools, except [app] ones: they act on the Loadpath app, and no app shows this headless session):",
    ...commandCatalog.map((c) => `  ${c.name}${mark(c.name)}: ${c.summary}`),
    'commands_describe {"name": "<command>"} gives one command\'s fields, JSON Schema and examples.',
  ].join("\n")
}

/** "Kinds:" then one line per kind: when to use it, and whether this build applies it. */
const kindsText = (name: CommandName): string[] => {
  const lines = kindLinesOf(name)
  if (lines.length === 0) return []
  return [
    "Kinds:",
    ...lines.map((k) => `  ${k.kind}: ${k.when}${k.available ? "" : " (not in this build yet)"}`),
  ]
}

const commandsDescribe: ToolDef = {
  name: "commands_describe",
  sends: [],
  description:
    'Look up Loadpath commands. With a name ("load.add", "selection.name", ...) it returns that command\'s summary, full JSON Schema of its fields and valid examples; without one it lists every command with a one-line summary. Use it before writing an unfamiliar command for study_apply. Read-only.',
  // No enum of every name: the list without a name gives them, and a wrong name gets the closest.
  inputSchema: objectSchema({
    name: {
      type: "string",
      description: 'A command name, e.g. "load.add". Omit to list all commands.',
    },
  }),
  annotations: annotations("Describe commands", "read"),
  run: async (args, ctx) => {
    const name = args["name"]
    if (name === undefined) return text(describeAll(ctx.appCommands))
    const spec = commandCatalog.find((c) => c.name === name)
    if (spec === undefined) {
      return failure(unknownCommandError(typeof name === "string" ? name : JSON.stringify(name)))
    }
    return text(
      [
        `${spec.name}${isMutatingCommandName(spec.name) ? " (setup command: send it in study_apply)" : ""}: ${spec.summary}`,
        ...kindsText(spec.name),
        `Examples:\n${spec.examples.map((e) => `  ${JSON.stringify(e)}`).join("\n")}`,
        `JSON Schema: ${JSON.stringify(compactSchema(hoistRepeats(spec.jsonSchema as Parameters<typeof hoistRepeats>[0])))}`,
      ].join("\n"),
    )
  },
}

const skillReference: ToolDef = {
  name: "skill_reference",
  sends: [],
  description:
    "The Loadpath FEA playbook: the setup-run-report loop, selector syntax, units, supports, how to read the verdict and quality checks (singularities, equilibrium, printed materials), and worked examples for a bracket, a lightweighting loop with SolidCraft and a printed hook described in words. Read it once at the start of a task. Read-only.",
  inputSchema: objectSchema({}),
  annotations: annotations("Read the playbook", "read"),
  run: async () => text(skillText()),
}

export const referenceTools: readonly ToolDef[] = [commandsDescribe, skillReference]
