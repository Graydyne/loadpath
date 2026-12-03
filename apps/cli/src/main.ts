import { check } from "./commands/check.ts"
import { commands } from "./commands/catalog.ts"
import { mcp } from "./commands/mcp.ts"
import { render } from "./commands/render.ts"
import { report } from "./commands/report.ts"
import { run } from "./commands/run.ts"
import { serve } from "./commands/serve.ts"
import { sweep } from "./commands/sweep.ts"
import { EXIT } from "./cli.ts"

export const HELP = `Loadpath: structural analysis (linear static FEA) for people and agents.

Usage: loadpath <command> [options]

Commands:
  run <script.json>     Run a JSON list of commands; --assert "sf>=2" for CI, --out to save the study
  check <study>         Pre-solve checks of a *.loadpath.json study; exit 1 on errors
  sweep <study>         Re-run a study for several values of one field; table, CSV, --assert
  render <study>        Run a study and write a PNG of a result (--field vonMises --out x.png)
  report <study>        Run a study and write the HTML report (--out report.html)
  commands [name]       List the command catalog, or one command's schema and examples
  serve                 Serve a session to the app and to agents (ws://127.0.0.1:7878)
  mcp                   MCP server for AI agents over stdio (auto: the running app, else headless)
  mcp setup <client>    Register the MCP server with Claude Code, Claude Desktop, Cursor, Codex or Gemini

Every command takes --help; most take --json for one machine-readable JSON document on stdout.
Exit codes: 0 ok, 1 failed, 2 bad arguments, 3 an --assert failed.`

const COMMANDS: Readonly<Record<string, (argv: readonly string[]) => Promise<number>>> = {
  run,
  check,
  sweep,
  render,
  report,
  commands,
  serve,
  mcp,
}

export const main = async (argv: readonly string[]): Promise<number> => {
  const [name, ...rest] = argv
  if (name === undefined || name === "--help" || name === "-h" || name === "help") {
    process.stdout.write(`${HELP}\n`)
    return name === undefined ? EXIT.usage : EXIT.ok
  }
  const command = COMMANDS[name]
  if (command === undefined) {
    process.stderr.write(
      `error: "${name}" is not a loadpath command.\nFix: use one of ${Object.keys(COMMANDS).join(", ")}; \`loadpath --help\` describes them.\n`,
    )
    return EXIT.usage
  }
  return command(rest)
}

if (import.meta.main === true || process.argv[1]?.endsWith("main.ts") === true) {
  process.exitCode = await main(process.argv.slice(2))
}
