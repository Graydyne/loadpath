import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { isRecord } from "@loadpath/contracts"
import { tempDir } from "@loadpath/temp/testing"
import { Schema } from "effect"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { HINTS, PATHS, validateSkills } from "../scripts/validate-skills.ts"
import { type Harness, connect } from "./harness.ts"

/*
 * The plugins agents install (skills/), the marketplace entry, the bundled playbook and the tool
 * annotation justifications: the repository passes the policy, the live tools/list matches the
 * recorded annotations, and each rule catches the mistake it exists for.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..")

/** A copy of just the files the policy reads, to break one rule at a time. */
const copy = (): string => {
  const dir = tempDir("loadpath-plugin-")
  for (const path of [
    PATHS.skills,
    PATHS.marketplace,
    PATHS.cursorMarketplace,
    PATHS.playbook,
    PATHS.annotations,
  ]) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    cpSync(join(ROOT, path), join(dir, path), { recursive: true })
  }
  return dir
}

/** Set (or with undefined, delete) the value at a key path of a JSON file. */
const patch = (root: string, path: string, keys: readonly (string | number)[], value: unknown) => {
  const doc: unknown = JSON.parse(readFileSync(join(root, path), "utf8"))
  let node: unknown = doc
  for (const key of keys.slice(0, -1))
    node = typeof node === "object" && node !== null ? Reflect.get(node, key) : undefined
  if (typeof node !== "object" || node === null) throw new Error(`${path} has no ${keys.join(".")}`)
  const last = keys.at(-1) ?? ""
  if (value === undefined) Reflect.deleteProperty(node, last)
  else Reflect.set(node, last, value)
  writeFileSync(join(root, path), JSON.stringify(doc))
}

const readRecorded = <T>(tool: Schema.Decoder<T>) =>
  Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ tools: Schema.Array(tool) })))(
    readFileSync(join(ROOT, PATHS.annotations), "utf8"),
  ).tools

const recordedTools = (): readonly unknown[] => readRecorded(Schema.Unknown)

/** Where a tool is in the recorded annotations, so a test patches the tool it names. */
const toolIndex = (name: string): number =>
  recordedTools().findIndex((t) => isRecord(t) && t["name"] === name)

const broken = (change: (root: string) => void): string[] => {
  const root = copy()
  change(root)
  return validateSkills(root)
}

describe("plugin and annotation policy", () => {
  it("holds for the repository", () => {
    expect(validateSkills(ROOT)).toEqual([])
  })

  it.each<[string, (root: string) => void, RegExp]>([
    [
      "a second server",
      (r) => patch(r, PATHS.claudeMcp, ["mcpServers", "other"], { command: "x" }),
      /exactly one server/,
    ],
    [
      "a remote URL",
      (r) =>
        patch(r, PATHS.cursorMcp, ["mcpServers", "loadpath"], { type: "http", url: "https://x" }),
      /local stdio, no url/,
    ],
    [
      "credentials in env",
      (r) => patch(r, PATHS.claudeMcp, ["mcpServers", "loadpath", "env"], { LOADPATH_TOKEN: "s" }),
      /no url, headers or env/,
    ],
    [
      "a changed command",
      (r) => patch(r, PATHS.claudeMcp, ["mcpServers", "loadpath", "args"], ["mcp", "--headless"]),
      /must be exactly/,
    ],
    [
      "an inline server in the manifest",
      (r) => patch(r, PATHS.claudeManifest, ["mcpServers"], {}),
      /must not define "mcpServers"/,
    ],
    [
      "a version bumped in one manifest only",
      (r) => patch(r, PATHS.cursorManifest, ["version"], "9.9.9"),
      /"version" must match/,
    ],
    [
      "a marketplace that overrides servers",
      (r) => patch(r, PATHS.marketplace, ["plugins", 0, "mcpServers"], {}),
      /must not override/,
    ],
    [
      "a Cursor marketplace pointing elsewhere",
      (r) => patch(r, PATHS.cursorMarketplace, ["plugins", 0, "source"], "./plugin"),
      /\.cursor-plugin\/marketplace\.json must list the "loadpath" plugin/,
    ],
    [
      "a stale playbook copy",
      (r) =>
        writeFileSync(join(r, "skills/loadpath-fea/references/playbook.md"), "# old playbook\n"),
      /differs from packages\/mcp\/src\/skill\/loadpath-fea\.md; copy it over/,
    ],
    [
      "a tool the skill names but the server lacks",
      (r) => {
        const path = join(r, "skills/loadpath-fea/SKILL.md")
        writeFileSync(path, `${readFileSync(path, "utf8")}\nCall \`study_delete\`.\n`)
      },
      /names "study_delete", which is not a Loadpath MCP tool/,
    ],
    [
      "a frontmatter value YAML would cut at a colon",
      (r) => {
        const path = join(r, "skills/loadpath-fea/SKILL.md")
        const text = readFileSync(path, "utf8")
        writeFileSync(path, text.replace(/^compatibility: /m, "compatibility: Needs this: "))
      },
      /has ": " or " #" in its value/,
    ],
    [
      "a core rule dropped from the skill",
      (r) => {
        const path = join(r, PATHS.skill)
        const text = readFileSync(path, "utf8").replace(/\s+/g, " ")
        writeFileSync(path, text.replace("Never report a number", "Avoid reporting a number"))
      },
      /SKILL\.md must state, word for word: "Never report a number/,
    ],
    [
      "a core rule dropped from the playbook",
      (r) => {
        const path = join(r, PATHS.playbook)
        const text = readFileSync(path, "utf8").replace(/\s+/g, " ")
        writeFileSync(path, text.replace("never approximate it", "approximate it"))
      },
      /loadpath-fea\.md must state, word for word: "When a request needs/,
    ],
    [
      "a broken link",
      (r) => {
        const path = join(r, "skills/loadpath-fea/SKILL.md")
        writeFileSync(path, `${readFileSync(path, "utf8")}\nSee [x](references/missing.md).\n`)
      },
      /broken link: references\/missing\.md/,
    ],
    [
      "a symlink in the bundle",
      (r) => symlinkSync("/etc/hosts", join(r, "skills/loadpath-fea/references/hosts")),
      /is a symlink/,
    ],
    [
      "a missing tool",
      (r) => patch(r, PATHS.annotations, ["tools"], recordedTools().slice(0, -1)),
      /must list every tool once, sorted by name/,
    ],
    [
      "a hint that disagrees with the server",
      (r) => patch(r, PATHS.annotations, ["tools", 0, "annotations", "readOnlyHint"], false),
      /commands_describe\.readOnlyHint is false but the tool says true/,
    ],
    [
      "a missing justification",
      (r) =>
        patch(
          r,
          PATHS.annotations,
          ["tools", toolIndex("geometry_import"), "justifications", "destructiveHint"],
          undefined,
        ),
      /geometry_import needs a one-line destructiveHint justification/,
    ],
  ])("catches %s", (_name, change, expected) => {
    const failures = broken(change)
    expect(
      failures.some((f) => expected.test(f)),
      failures.join("\n"),
    ).toBe(true)
  })
})

describe("tools/list carries the recorded annotations", () => {
  let h: Harness
  beforeAll(async () => {
    // Bridged to the app: every tool is listed.
    h = await connect({ app: true })
  })
  afterAll(() => h.close())

  it("every tool has a title and exactly the recorded hint values", async () => {
    const recorded = {
      tools: readRecorded(
        Schema.Struct({
          name: Schema.String,
          annotations: Schema.Record(Schema.String, Schema.Boolean),
        }),
      ),
    }
    const { tools } = await h.client.listTools()
    expect(tools.map((t) => t.name).toSorted()).toEqual(recorded.tools.map((t) => t.name))
    for (const tool of tools) {
      const expected = recorded.tools.find((t) => t.name === tool.name)?.annotations
      expect(tool.annotations?.title, tool.name).toBeTruthy()
      for (const hint of HINTS) {
        expect(tool.annotations?.[hint], `${tool.name}.${hint}`).toBe(expected?.[hint])
      }
    }
  })
})
