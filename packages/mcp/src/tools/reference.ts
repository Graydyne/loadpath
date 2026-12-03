import { readFileSync } from "node:fs"
import { join } from "node:path"
import { closestMatches, commandCatalog, loadpathError, quoteList } from "@loadpath/contracts"
import { compactSchema, hoistRepeats, objectSchema } from "../schemas.ts"
import { type ToolDef, annotations, failure, text } from "../tool.ts"

export const SKILL_NAME = "loadpath-fea"
export const SKILL_URI = `loadpath://skills/${SKILL_NAME}/SKILL.md`

/** The skill document, shipped next to this file. */
export const skillText = (): string =>
  readFileSync(join(import.meta.dirname, "..", "skill", `${SKILL_NAME}.md`), "utf8")

const describeAll = (): string =>
  [
    "Commands (study_apply takes the setup ones; the others have their own tools):",
    ...commandCatalog.map((c) => `  ${c.name}${c.mutating ? " [setup]" : ""}: ${c.summary}`),
    'commands_describe {"name": "<command>"} gives one command\'s fields, JSON Schema and examples.',
  ].join("\n")

const commandsDescribe: ToolDef = {
  name: "commands_describe",
  description:
    'Look up Loadpath commands. With a name ("load.add", "selection.name", ...) it returns that command\'s summary, full JSON Schema of its fields and valid examples; without one it lists every command with a one-line summary. Use it before writing an unfamiliar command for study_apply. Read-only.',
  inputSchema: objectSchema({
    name: {
      type: "string",
      enum: commandCatalog.map((c) => c.name),
      description: 'A command name, e.g. "load.add". Omit to list all commands.',
    },
  }),
  annotations: annotations("Describe commands", "read"),
  run: async (args) => {
    const name = args["name"]
    if (name === undefined) return text(describeAll())
    const spec = commandCatalog.find((c) => c.name === name)
    if (spec === undefined) {
      const names = commandCatalog.map((c) => c.name)
      const near = typeof name === "string" ? closestMatches(name, names) : []
      return failure(
        loadpathError(
          "UnknownCommand",
          `${JSON.stringify(name)} is not a Loadpath command${near.length > 0 ? `; did you mean ${quoteList(near)}?` : "."}`,
          `Use one of: ${names.join(", ")}.`,
        ),
      )
    }
    return text(
      [
        `${spec.name}${spec.mutating ? " (setup command: send it in study_apply)" : ""}: ${spec.summary}`,
        `Examples:\n${spec.examples.map((e) => `  ${JSON.stringify(e)}`).join("\n")}`,
        `JSON Schema: ${JSON.stringify(compactSchema(hoistRepeats(spec.jsonSchema as Parameters<typeof hoistRepeats>[0])))}`,
      ].join("\n"),
    )
  },
}

const skillReference: ToolDef = {
  name: "skill_reference",
  description:
    "The Loadpath FEA playbook: the setup-run-report loop, selector syntax, units, supports, how to read the verdict and quality checks (singularities, equilibrium, printed materials), and worked examples for a bracket, a lightweighting loop with SolidCraft and a printed hook described in words. Read it once at the start of a task. Read-only.",
  inputSchema: objectSchema({}),
  annotations: annotations("Read the playbook", "read"),
  run: async () => text(skillText()),
}

export const referenceTools: readonly ToolDef[] = [commandsDescribe, skillReference]
