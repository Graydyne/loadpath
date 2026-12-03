import { existsSync, realpathSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, join } from "node:path"
import { Result } from "effect"
import { EXIT, cliError, output, parse, report } from "../cli.ts"
import {
  CLIENTS,
  type Client,
  type Machine,
  type Plan,
  SERVER_NAME,
  applyPlan,
  isClient,
  launchFor,
  planSetup,
} from "../mcp-clients.ts"

export const MCP_SETUP_HELP = `Usage: loadpath mcp setup <client> [--dry-run] [--json]

Register the local Loadpath MCP server ("loadpath mcp") with an AI agent, in the client's
user-level config. Other servers are left alone; running it again changes nothing.

Clients:
  claude           Claude Code (~/.claude.json, user scope; $CLAUDE_CONFIG_DIR if set)
  claude-desktop   Claude Desktop (claude_desktop_config.json)
  cursor           Cursor (~/.cursor/mcp.json)
  codex            Codex ($CODEX_HOME/config.toml, default ~/.codex/config.toml)
  gemini           Gemini CLI (~/.gemini/settings.json)

Options:
  --dry-run        Print the file and the entry it would write; change nothing
  --json           One JSON document on stdout
  -h, --help       Show this help`

const CLI_SCRIPT = join(import.meta.dirname, "..", "..", "bin", "loadpath.js")

const onPath = (machine: Machine): boolean =>
  (machine.env["PATH"] ?? "")
    .split(delimiter)
    .filter((dir) => dir !== "")
    .some((dir) =>
      (machine.platform === "win32" ? ["loadpath.cmd", "loadpath.exe"] : ["loadpath"]).some(
        (name) => existsSync(join(dir, name)),
      ),
    )

const VERB: Readonly<Record<Plan["action"], [string, string]>> = {
  create: ["created", "would create"],
  add: ["added", "would add"],
  update: ["updated", "would update"],
  unchanged: ["already set up in", "is already set up in"],
}

const describe = (plan: Plan, dryRun: boolean): string => {
  const [done, would] = VERB[plan.action]
  if (plan.action === "unchanged") {
    return `${plan.label}: "${SERVER_NAME}" ${dryRun ? would : `is ${done}`} ${plan.path}; nothing to change.`
  }
  const where =
    plan.action === "create"
      ? `${plan.path} with "${SERVER_NAME}"`
      : `"${SERVER_NAME}" in ${plan.path}`
  const lines = [
    `${plan.label}: ${dryRun ? would : done} ${where}${dryRun ? " (dry run, nothing written)" : ""}:`,
  ]
  lines.push(...plan.entry.split("\n").map((l) => `  ${l}`))
  if (!dryRun) lines.push(plan.restart)
  return lines.join("\n")
}

export const mcpSetup = async (argv: readonly string[]): Promise<number> => {
  const args = parse(
    argv,
    {
      "dry-run": { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    "mcp setup",
  )
  if (Result.isFailure(args)) return report(output(false), args.failure)
  const { values, positionals } = args.success
  const out = output(values.json === true)
  if (values.help === true) {
    process.stdout.write(`${MCP_SETUP_HELP}\n`)
    return EXIT.ok
  }
  const [client, ...extra] = positionals
  if (client === undefined || extra.length > 0 || !isClient(client)) {
    return report(
      out,
      cliError(
        "usage",
        client === undefined
          ? "Name the client to set up."
          : extra.length > 0
            ? `Set up one client at a time, got ${positionals.join(", ")}.`
            : `"${client}" is not a client loadpath can set up.`,
        `Run \`loadpath mcp setup <${CLIENTS.join("|")}>\`, e.g. \`loadpath mcp setup claude --dry-run\`. For another client, register the command \`loadpath mcp\` (stdio) by hand.`,
      ),
    )
  }
  const machine: Machine = { home: homedir(), platform: process.platform, env: process.env }
  const launch = launchFor(
    client satisfies Client,
    onPath(machine),
    process.execPath,
    realpathSync(CLI_SCRIPT),
  )
  const plan = planSetup(client, launch, machine)
  if (Result.isFailure(plan)) return report(out, plan.failure)
  const dryRun = values["dry-run"] === true
  if (!dryRun) applyPlan(plan.success)
  const p = plan.success
  out.text(describe(p, dryRun))
  out.result({
    ok: true,
    client: p.client,
    path: p.path,
    action: p.action,
    dryRun,
    written: !dryRun && p.action !== "unchanged",
    server: { name: SERVER_NAME, command: p.launch.command, args: p.launch.args },
  })
  return EXIT.ok
}
