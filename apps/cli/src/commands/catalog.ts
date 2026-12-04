import { commandCatalog, isMutatingCommandName, unknownCommandError } from "@loadpath/contracts"
import { EXIT, report, start } from "../cli.ts"

export const COMMANDS_HELP = `Usage: loadpath commands [name] [--json | --human]

List every Loadpath command with what it does to the study (setup, replace, look, job, file,
control) and a one-line summary, or show one command's summary, examples and JSON Schema. These
are the objects scripts, the app and the MCP tools send.

Examples:
  loadpath commands
  loadpath commands load.add
  loadpath commands load.add --json | jq .jsonSchema`

export const commands = async (argv: readonly string[]): Promise<number> => {
  const started = start(argv, {}, "commands", COMMANDS_HELP)
  if (started.done !== null) return started.done
  const { out, positionals } = started
  const name = positionals[0]
  if (name === undefined) {
    const width = Math.max(...commandCatalog.map((c) => c.name.length))
    for (const c of commandCatalog)
      out.text(`${c.name.padEnd(width)}  ${c.access.padEnd(7)}  ${c.summary}`)
    out.result(
      commandCatalog.map((c) => ({
        name: c.name,
        access: c.access,
        mutating: isMutatingCommandName(c.name),
        summary: c.summary,
      })),
    )
    return EXIT.ok
  }
  const spec = commandCatalog.find((c) => c.name === name)
  if (spec === undefined) {
    return report(out, { kind: "usage", error: unknownCommandError(name) })
  }
  out.text(
    `${spec.name} (${spec.access}${isMutatingCommandName(spec.name) ? ", recorded in history" : ""})`,
  )
  out.text(spec.summary)
  out.text("\nExamples:")
  for (const e of spec.examples) out.text(`  ${JSON.stringify(e)}`)
  out.text(`\nJSON Schema:\n${JSON.stringify(spec.jsonSchema, null, 2)}`)
  out.result(spec)
  return EXIT.ok
}
