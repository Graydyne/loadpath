import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { CORE_RULES } from "../src/rules.ts"
import { TOOLS } from "../src/server.ts"
import type { ToolDef } from "../src/tool.ts"

/*
 * Policy for what agents install: the Claude Code and Cursor plugins under skills/, the
 * marketplace entry, the bundled playbook, and the MCP tool annotations with their
 * justifications. Every rule returns a sentence naming the file and what to do, so a failure
 * reads as a fix. `bun run skills:validate` runs it; test/plugin-policy.test.ts runs it in `bun run test`.
 */

export const SERVER = { type: "stdio", command: "loadpath", args: ["mcp"] } as const
export const HINTS = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const

export const PATHS = {
  skills: "skills",
  claudeMcp: "skills/.mcp.json",
  claudeManifest: "skills/.claude-plugin/plugin.json",
  cursorManifest: "skills/.cursor-plugin/plugin.json",
  cursorMcp: "skills/.cursor-plugin/mcp.json",
  marketplace: ".claude-plugin/marketplace.json",
  cursorMarketplace: ".cursor-plugin/marketplace.json",
  playbook: "packages/mcp/src/skill/loadpath-fea.md",
  skill: "skills/loadpath-fea/SKILL.md",
  annotations: "packages/mcp/tool-annotations.json",
} as const

const SEMVER = /^\d+\.\d+\.\d+$/
const MAX_SKILL_LINES = 500
const MAX_JUSTIFICATION = 200
const MAX_COMPATIBILITY = 500

type Json = Readonly<Record<string, unknown>>
const isRecord = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export const validateSkills = (
  root: string,
  tools: readonly Pick<ToolDef, "name" | "annotations">[] = TOOLS,
): string[] => {
  const failures: string[] = []
  const fail = (message: string) => failures.push(message)
  const read = (path: string): string | null => {
    try {
      return readFileSync(join(root, path), "utf8")
    } catch {
      fail(`${path} is missing.`)
      return null
    }
  }
  const json = (path: string): Json => {
    const text = read(path)
    if (text === null) return {}
    try {
      const parsed: unknown = JSON.parse(text)
      if (isRecord(parsed)) return parsed
      fail(`${path} must be a JSON object.`)
    } catch (error) {
      fail(`${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
    }
    return {}
  }

  // MCP server entries: exactly the local stdio server, no remote URL, headers or credentials.
  for (const path of [PATHS.claudeMcp, PATHS.cursorMcp]) {
    const config = json(path)
    if (!same(Object.keys(config), ["mcpServers"]) || !isRecord(config["mcpServers"])) {
      fail(`${path} must contain only an "mcpServers" object.`)
      continue
    }
    const servers = config["mcpServers"]
    if (!same(Object.keys(servers), ["loadpath"])) {
      fail(
        `${path} must declare exactly one server, "loadpath"; found ${Object.keys(servers).join(", ") || "none"}.`,
      )
    } else if (!same(servers["loadpath"], SERVER)) {
      fail(
        `${path}: the "loadpath" server must be exactly ${JSON.stringify(SERVER)} (local stdio, no url, headers or env).`,
      )
    }
  }

  // Manifests: one name, version and skill list everywhere; servers only from the config files.
  const claude = json(PATHS.claudeManifest)
  const cursor = json(PATHS.cursorManifest)
  const market = json(PATHS.marketplace)
  const plugins = Array.isArray(market["plugins"]) ? (market["plugins"] as unknown[]) : []
  const entry = plugins.find((p) => isRecord(p) && p["name"] === claude["name"])
  if (claude["name"] !== "loadpath") fail(`${PATHS.claudeManifest}: "name" must be "loadpath".`)
  if (typeof claude["version"] !== "string" || !SEMVER.test(claude["version"]))
    fail(`${PATHS.claudeManifest}: "version" must be a semantic version such as "0.1.0".`)
  for (const key of ["mcpServers", "userConfig"]) {
    if (key in claude)
      fail(
        `${PATHS.claudeManifest} must not define "${key}": the server comes from ${PATHS.claudeMcp} and needs no configuration.`,
      )
  }
  for (const key of ["name", "version", "description", "skills"] as const) {
    if (!same(cursor[key], claude[key]))
      fail(`${PATHS.cursorManifest}: "${key}" must match ${PATHS.claudeManifest}.`)
  }
  if (cursor["mcpServers"] !== "./.cursor-plugin/mcp.json")
    fail(`${PATHS.cursorManifest}: "mcpServers" must be "./.cursor-plugin/mcp.json".`)
  if (!isRecord(entry)) {
    fail(`${PATHS.marketplace} must list the "${String(claude["name"])}" plugin.`)
  } else {
    if (entry["source"] !== "./skills")
      fail(`${PATHS.marketplace}: the plugin "source" must be "./skills".`)
    for (const key of ["version", "description", "skills"] as const) {
      if (!same(entry[key], claude[key]))
        fail(`${PATHS.marketplace}: the plugin's "${key}" must match ${PATHS.claudeManifest}.`)
    }
    if ("mcpServers" in entry)
      fail(`${PATHS.marketplace} must not override the plugin's MCP servers.`)
  }
  const cursorMarket = json(PATHS.cursorMarketplace)
  const cursorPlugins = Array.isArray(cursorMarket["plugins"]) ? cursorMarket["plugins"] : []
  const cursorEntry: unknown = cursorPlugins.find(
    (p: unknown) => isRecord(p) && p["name"] === cursor["name"],
  )
  if (
    !isRecord(cursorEntry) ||
    cursorEntry["source"] !== "./skills" ||
    !same(cursorEntry["description"], cursor["description"])
  )
    fail(
      `${PATHS.cursorMarketplace} must list the "${String(cursor["name"])}" plugin with "source": "./skills" and the description of ${PATHS.cursorManifest}.`,
    )

  // Skills: standalone folders, frontmatter that routes, links that resolve inside the bundle.
  const toolNames = new Set(tools.map((t) => t.name))
  const skills = Array.isArray(claude["skills"]) ? (claude["skills"] as unknown[]) : []
  for (const skill of skills) {
    if (typeof skill !== "string") continue
    const dir = join(PATHS.skills, skill)
    const name = skill.replace(/^\.\//, "")
    const text = read(join(dir, "SKILL.md"))
    if (text === null) continue
    const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? ""
    const field = (key: string) => new RegExp(`^${key}: (.+)$`, "m").exec(front)?.[1]?.trim()
    if (field("name") !== name) fail(`${dir}/SKILL.md: frontmatter "name" must be "${name}".`)
    const description = field("description") ?? ""
    if (description.length < 80 || description.length > 1024)
      fail(
        `${dir}/SKILL.md: "description" must say when to use the skill in 80 to 1024 characters.`,
      )
    if ((field("compatibility") ?? "").length > MAX_COMPATIBILITY)
      fail(`${dir}/SKILL.md: "compatibility" must be at most ${MAX_COMPATIBILITY} characters.`)
    // Plain YAML scalars end at ": " and start a comment at " #": a client would cut the value.
    for (const line of front.split("\n")) {
      const value = /^[a-z-]+: (.+)$/.exec(line)?.[1] ?? ""
      if (/: | #/.test(value))
        fail(
          `${dir}/SKILL.md: the frontmatter line "${line.slice(0, 40)}…" has ": " or " #" in its value, which YAML reads as a new key or a comment; reword it.`,
        )
    }
    if (text.split("\n").length > MAX_SKILL_LINES)
      fail(`${dir}/SKILL.md is over ${MAX_SKILL_LINES} lines; move detail into references/.`)
    for (const tool of text.matchAll(/`([a-z]+_[a-z_]+)\b/g)) {
      if (tool[1] !== undefined && !toolNames.has(tool[1]))
        fail(`${dir}/SKILL.md names "${tool[1]}", which is not a Loadpath MCP tool.`)
    }
    const files = walk(join(root, dir), fail, root)
    for (const file of files.filter((f) => f.endsWith(".md"))) {
      const body = readFileSync(file, "utf8")
      for (const link of body.matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)) {
        const target = link[1] ?? ""
        if (/^[a-z]+:/.test(target)) continue
        const resolved = resolve(dirname(file), target)
        if (!resolved.startsWith(join(root, dir)))
          fail(`${relative(root, file)} links outside its skill folder: ${target}.`)
        else if (!existsSync(resolved))
          fail(`${relative(root, file)} has a broken link: ${target}.`)
      }
    }
    const triggers = json(join(dir, "evals", "trigger-evals.json"))
    const cases = Array.isArray(triggers["evals"]) ? (triggers["evals"] as unknown[]) : []
    const count = (t: boolean) =>
      cases.filter((c) => isRecord(c) && c["should_trigger"] === t).length
    if (triggers["skill_name"] !== name || count(true) < 5 || count(false) < 3)
      fail(
        `${dir}/evals/trigger-evals.json needs skill_name "${name}", at least 5 queries that should trigger and 3 that should not.`,
      )
  }

  // The playbook shipped in the plugin is the one skill_reference serves.
  const playbook = read(PATHS.playbook)
  const copy = read("skills/loadpath-fea/references/playbook.md")

  // The rules the server instructions state (src/rules.ts), word for word in the skill too.
  for (const path of [PATHS.skill, PATHS.playbook]) {
    const text = (read(path) ?? "").replace(/\s+/g, " ")
    for (const rule of CORE_RULES) {
      if (!text.includes(rule)) fail(`${path} must state, word for word: "${rule}"`)
    }
  }
  if (playbook !== null && copy !== null && playbook !== copy)
    fail(
      `skills/loadpath-fea/references/playbook.md differs from ${PATHS.playbook}; copy it over (cp ${PATHS.playbook} skills/loadpath-fea/references/playbook.md).`,
    )

  // Annotations: every tool, every hint, the live value, and a one-line reason.
  const annotations = json(PATHS.annotations)
  if (!same(annotations["required_hints"], HINTS))
    fail(`${PATHS.annotations}: "required_hints" must be ${JSON.stringify(HINTS)}.`)
  const recorded = Array.isArray(annotations["tools"]) ? (annotations["tools"] as unknown[]) : []
  const names = recorded.map((t) => (isRecord(t) ? t["name"] : null))
  const live = tools.map((t) => t.name).toSorted()
  if (!same(names, live))
    fail(`${PATHS.annotations} must list every tool once, sorted by name: ${live.join(", ")}.`)
  for (const t of recorded) {
    if (!isRecord(t)) continue
    const tool = tools.find((x) => x.name === t["name"])
    const values = isRecord(t["annotations"]) ? t["annotations"] : {}
    const reasons = isRecord(t["justifications"]) ? t["justifications"] : {}
    for (const hint of HINTS) {
      if (tool !== undefined && values[hint] !== tool.annotations[hint])
        fail(
          `${PATHS.annotations}: ${String(t["name"])}.${hint} is ${String(values[hint])} but the tool says ${String(tool.annotations[hint])}; fix whichever is wrong.`,
        )
      const reason = reasons[hint]
      if (
        typeof reason !== "string" ||
        reason.trim() === "" ||
        reason.includes("\n") ||
        reason.length > MAX_JUSTIFICATION
      )
        fail(
          `${PATHS.annotations}: ${String(t["name"])} needs a one-line ${hint} justification (at most ${MAX_JUSTIFICATION} characters).`,
        )
    }
    if (
      !same(Object.keys(values).toSorted(), [...HINTS].toSorted()) ||
      !same(Object.keys(reasons).toSorted(), [...HINTS].toSorted())
    )
      fail(
        `${PATHS.annotations}: ${String(t["name"])} must have exactly the hints ${HINTS.join(", ")}.`,
      )
  }
  return failures
}

/** Every file of a skill folder; symlinks are refused because plugin installs copy folders. */
const walk = (dir: string, fail: (m: string) => void, root: string): string[] => {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    const stat = lstatSync(path)
    if (stat.isSymbolicLink()) {
      fail(`${relative(root, path)} is a symlink; skill folders must be standalone copies.`)
      return []
    }
    return stat.isDirectory() ? walk(path, fail, root) : [path]
  })
}

if (import.meta.main === true) {
  const root = resolve(import.meta.dirname, "..", "..", "..")
  const failures = validateSkills(root)
  for (const f of failures) process.stderr.write(`skills:validate: ${f}\n`)
  process.stdout.write(
    failures.length === 0
      ? `skills:validate: ok (${TOOLS.length} tools annotated, plugins consistent)\n`
      : "",
  )
  process.exitCode = failures.length === 0 ? 0 : 1
}
