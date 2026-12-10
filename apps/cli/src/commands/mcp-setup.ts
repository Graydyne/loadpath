import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, join } from "node:path"
import { currentOs } from "@loadpath/tools"
import { Result } from "effect"
import { EXIT, report, start, toolFailure, usage } from "../cli.ts"
import {
  CLIENTS,
  type Client,
  type Machine,
  type Plan,
  SERVER_NAME,
  applicationsOf,
  isClient,
  launchFor,
  planRemove,
  planSetup,
} from "../mcp-clients.ts"
import { applyPlan } from "../mcp-config-write.ts"
import { selfCommand, thisInstall } from "../install.ts"

const MCP_SETUP_HELP = `Usage: loadpath mcp setup <client> [--remove] [--dry-run] [--json]

Register the local Loadpath MCP server ("loadpath mcp") with an AI agent, in the client's
user-level config. Other servers are left alone; running it again changes nothing. The file is
copied to <file>.loadpath-backup before it is written.

Clients:
  claude           Claude Code (~/.claude.json, user scope; $CLAUDE_CONFIG_DIR if set)
  claude-desktop   Claude Desktop (claude_desktop_config.json)
  cursor           Cursor (~/.cursor/mcp.json)
  codex            Codex ($CODEX_HOME/config.toml, default ~/.codex/config.toml)
  gemini           Gemini CLI (~/.gemini/settings.json)

Options:
  --remove         Remove the "loadpath" entry instead (the app's Disconnect)
  --dry-run        Print the file and the entry it would write; change nothing
  --json           One JSON document on stdout
  -h, --help       Show this help`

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
  remove: ["removed", "would remove"],
  unchanged: ["already set up in", "is already set up in"],
}

const describe = (plan: Plan, dryRun: boolean): string => {
  const [done, would] = VERB[plan.action]
  const dry = dryRun ? " (dry run, nothing written)" : ""
  if (plan.action === "unchanged") {
    return plan.launch === null
      ? `${plan.label}: "${SERVER_NAME}" is not in ${plan.path}; nothing to change.`
      : `${plan.label}: "${SERVER_NAME}" ${dryRun ? would : `is ${done}`} ${plan.path}; nothing to change.`
  }
  if (plan.action === "remove")
    return `${plan.label}: ${dryRun ? would : done} "${SERVER_NAME}" from ${plan.path}${dry}.`
  const where =
    plan.action === "create"
      ? `${plan.path} with "${SERVER_NAME}"`
      : `"${SERVER_NAME}" in ${plan.path}`
  const lines = [`${plan.label}: ${dryRun ? would : done} ${where}${dry}:`]
  for (const x of plan.entry.split("\n").map((l) => `  ${l}`)) lines.push(x)
  if (!dryRun) lines.push(plan.restart)
  return lines.join("\n")
}

export const mcpSetup = async (argv: readonly string[]): Promise<number> => {
  const started = start(
    argv,
    {
      "dry-run": { type: "boolean", default: false },
      remove: { type: "boolean", default: false },
    },
    "mcp setup",
    MCP_SETUP_HELP,
  )
  if (started.done !== null) return started.done
  const { values, positionals, out } = started
  const [client, ...extra] = positionals
  if (client === undefined || extra.length > 0 || !isClient(client)) {
    return report(
      out,
      usage(
        client === undefined
          ? "Name the client to set up."
          : extra.length > 0
            ? `Set up one client at a time, got ${positionals.join(", ")}.`
            : `"${client}" is not a client loadpath can set up.`,
        `Run \`loadpath mcp setup <${CLIENTS.join("|")}>\`, e.g. \`loadpath mcp setup claude --dry-run\`. For another client, register the command \`loadpath mcp\` (stdio) by hand.`,
      ),
    )
  }
  const home = homedir()
  const platform = currentOs().name
  const machine: Machine = {
    home,
    platform,
    env: process.env,
    applications: applicationsOf(home, platform),
  }
  const plan =
    values.remove === true
      ? planRemove(client satisfies Client, machine)
      : planSetup(
          client,
          launchFor(client, onPath(machine), selfCommand(thisInstall()), platform),
          machine,
        )
  if (Result.isFailure(plan)) return report(out, toolFailure(plan.failure))
  const dryRun = values["dry-run"] === true
  if (!dryRun) {
    const applied = applyPlan(plan.success)
    if (Result.isFailure(applied)) return report(out, toolFailure(applied.failure))
  }
  const p = plan.success
  out.text(describe(p, dryRun))
  out.result({
    ok: true,
    client: p.client,
    path: p.path,
    action: p.action,
    dryRun,
    written: !dryRun && p.action !== "unchanged",
    server:
      p.launch === null
        ? null
        : { name: SERVER_NAME, command: p.launch.command, args: p.launch.args },
  })
  return EXIT.ok
}
