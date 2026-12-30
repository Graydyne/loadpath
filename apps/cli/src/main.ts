import type { Host } from "@loadpath/tools"
import { LOADPATH_VERSION } from "@loadpath/server"
import { check } from "./commands/check.ts"
import { commands } from "./commands/catalog.ts"
import { converge } from "./commands/converge.ts"
import { doctor } from "./commands/doctor.ts"
import { exportResults } from "./commands/export.ts"
import { mcp } from "./commands/mcp.ts"
import { render } from "./commands/render.ts"
import { report } from "./commands/report.ts"
import { reportIssue } from "./commands/report-issue.ts"
import { run } from "./commands/run.ts"
import { serve } from "./commands/serve.ts"
import { sweep } from "./commands/sweep.ts"
import type { CliCommand } from "./place.ts"
import { EXIT, outputFor, report as fail, usage } from "./cli.ts"

export const HELP = `Loadpath: structural analysis (linear static FEA) for people and agents.

Usage: loadpath <command> [options]

Commands:
  run <script.json>     Run a JSON list of commands; --assert "sf>=2" for CI, --out to save the study
  check <study>         Pre-solve checks of a *.loadpath.json study; exit 1 on errors
  sweep <study>         Re-run a study for several values of one field; table, CSV, --assert
  converge <study>      Run a study on three meshes and say whether its numbers are mesh
                        independent (--region peak, --finer)
  render <study>        Run a study and write a PNG of a result (--field vonMises --out x.png)
  report <study>        Run a study and write the HTML report (--out report.html)
  export <study>        Run a study and write its results to share: an offline HTML viewer, VTU
                        for ParaView or a GIF (--format viewer|vtu|gif)
  report-issue <study>  Run a study and draft a GitHub issue for you to file (nothing is sent)
  commands [name]       List the command catalog, or one command's schema and examples
  serve                 Serve a session to the app and to agents (ws://127.0.0.1:7878)
  mcp                   MCP server for AI agents over stdio (auto: the running app, else headless)
  mcp setup <client>    Register the MCP server with Claude Code, Claude Desktop, Cursor, Codex or Gemini
  doctor                Check Node, the solver and mesher, token files, MCP clients and the server
  --version             Print the Loadpath version

run, sweep, converge, render, report and export work in the Loadpath app, each in a tab of its own, so
the person sees the part, the run and the verdict; --headless keeps them out of it, for CI and
batch work. An agent working with a person is better connected with \`loadpath mcp setup <client>\`.

Every command takes --help. Piped or captured, a command prints one JSON document on stdout;
--human forces text and --json forces JSON.
Exit codes: 0 ok, 1 failed, 2 bad arguments, 3 an --assert failed.`

type Command = (argv: readonly string[], host: Host) => Promise<number>

/** One per entry of PLACES, so a new command says there whether it works in the app. */
export const COMMANDS: Readonly<Record<CliCommand, Command>> = {
  run,
  check,
  sweep,
  converge,
  render,
  report,
  export: exportResults,
  "report-issue": reportIssue,
  commands,
  serve,
  mcp,
  doctor,
}

const isCliCommand = (name: string): name is CliCommand => Object.hasOwn(COMMANDS, name)

export const main = async (argv: readonly string[], host: Host): Promise<number> => {
  const [name, ...rest] = argv
  if (name === undefined || name === "--help" || name === "-h" || name === "help") {
    process.stdout.write(`${HELP}\n`)
    return name === undefined ? EXIT.usage : EXIT.ok
  }
  if (name === "--version" || name === "-v") {
    process.stdout.write(`${LOADPATH_VERSION}\n`)
    return EXIT.ok
  }
  const command = isCliCommand(name) ? COMMANDS[name] : undefined
  if (command === undefined) {
    return fail(
      outputFor(rest),
      usage(
        `"${name}" is not a loadpath command.`,
        `Use one of ${Object.keys(COMMANDS).join(", ")}; \`loadpath --help\` describes them.`,
      ),
    )
  }
  return command(rest, host)
}
