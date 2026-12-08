import type { ToolDef } from "./tool.ts"

/*
 * The session writes every fix as a command ({"cmd":"geometry.query"}), the form `loadpath run`
 * and study_apply take. Over MCP most read commands are tools of their own, so a reply shows such a
 * command as the call this agent makes: geometry_query {}. Only a command whose every field the
 * tool takes is rewritten; setup commands stay commands, because study_apply takes them.
 */

/** How commandText starts every command: the "cmd" key first, then its name as a string. */
const COMMAND_START = `{${JSON.stringify("cmd")}:"`

/** The end of the JSON object starting at `start`, or -1: braces counted outside strings. */
const objectEnd = (text: string, start: number): number => {
  let depth = 0
  let inString = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (c === "\\") i++
      else if (c === '"') inString = false
    } else if (c === '"') inString = true
    else if (c === "{") depth++
    else if (c === "}" && --depth === 0) return i + 1
  }
  return -1
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

const sendsCommand = (tool: ToolDef, cmd: string): boolean =>
  tool.sends.some((name) => name === cmd)

const propertiesOf = (tool: ToolDef): ReadonlySet<string> => {
  const props = isRecord(tool.inputSchema) ? tool.inputSchema["properties"] : undefined
  return new Set(isRecord(props) ? Object.keys(props) : [])
}

/** "tool {args}" for a command one listed tool takes field for field; null to keep it as it is. */
const asCall = (command: unknown, tools: readonly ToolDef[]): string | null => {
  if (!isRecord(command)) return null
  const { cmd, ...fields } = command
  if (typeof cmd !== "string") return null
  if (tools.some((t) => t.name === "study_apply" && sendsCommand(t, cmd))) return null
  const tool = tools.find((t) => sendsCommand(t, cmd))
  if (tool === undefined) return null
  const takes = propertiesOf(tool)
  return Object.keys(fields).every((f) => takes.has(f))
    ? `${tool.name} ${JSON.stringify(fields)}`
    : null
}

/** `text` with each command another tool sends written as that tool's call. */
export const asToolCalls = (text: string, tools: readonly ToolDef[]): string => {
  let out = ""
  let from = 0
  for (let at = text.indexOf(COMMAND_START); at !== -1; at = text.indexOf(COMMAND_START, from)) {
    const end = objectEnd(text, at)
    if (end === -1) break
    let call: string | null = null
    try {
      call = asCall(JSON.parse(text.slice(at, end)), tools)
    } catch {
      call = null
    }
    out += text.slice(from, at) + (call ?? text.slice(at, end))
    from = end
  }
  return out + text.slice(from)
}
