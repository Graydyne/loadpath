import { closestMatches, commandCatalog, quoteList } from "@loadpath/contracts"
import { Result } from "effect"
import { EXIT, cliError, output, parse, report } from "../cli.ts"

export const COMMANDS_HELP = `Usage: loadpath commands [name] [--json]

List every Loadpath command with a one-line summary, or show one command's summary, examples and
JSON Schema. These are the objects scripts, the app and the MCP tools send.

Examples:
  loadpath commands
  loadpath commands load.add
  loadpath commands load.add --json | jq .jsonSchema`

export const commands = async (argv: readonly string[]): Promise<number> => {
  const args = parse(
    argv,
    {
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    "commands",
  )
  if (Result.isFailure(args)) return report(output(false), args.failure)
  const out = output(args.success.values.json === true)
  if (args.success.values.help === true) {
    process.stdout.write(`${COMMANDS_HELP}\n`)
    return EXIT.ok
  }
  const name = args.success.positionals[0]
  if (name === undefined) {
    const width = Math.max(...commandCatalog.map((c) => c.name.length))
    for (const c of commandCatalog)
      out.text(`${c.name.padEnd(width)}  ${c.mutating ? "setup " : "action"}  ${c.summary}`)
    out.result(
      commandCatalog.map((c) => ({ name: c.name, mutating: c.mutating, summary: c.summary })),
    )
    return EXIT.ok
  }
  const spec = commandCatalog.find((c) => c.name === name)
  if (spec === undefined) {
    const near = closestMatches(
      name,
      commandCatalog.map((c) => c.name),
    )
    return report(
      out,
      cliError(
        "usage",
        `"${name}" is not a Loadpath command${near.length > 0 ? `; did you mean ${quoteList(near)}?` : "."}`,
        "Run `loadpath commands` to list them.",
      ),
    )
  }
  out.text(
    `${spec.name} (${spec.mutating ? "setup command, recorded in history" : "read or run command"})`,
  )
  out.text(spec.summary)
  out.text("\nExamples:")
  for (const e of spec.examples) out.text(`  ${JSON.stringify(e)}`)
  out.text(`\nJSON Schema:\n${JSON.stringify(spec.jsonSchema, null, 2)}`)
  out.result(spec)
  return EXIT.ok
}
