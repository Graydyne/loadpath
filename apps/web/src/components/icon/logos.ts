import claudeCode from "@/assets/logos/claude-code.svg"
import claudeDesktop from "@/assets/logos/claude-ai-icon.svg"
import codexDark from "@/assets/logos/codex_dark.svg"
import codexLight from "@/assets/logos/codex_light.svg"
import cursorDark from "@/assets/logos/cursor_dark.svg"
import cursorLight from "@/assets/logos/cursor_light.svg"
import gemini from "@/assets/logos/gemini.svg"

/*
 * Logos of the agent clients Loadpath works with, from svgl.app, vendored into src/assets/logos
 * so the app works offline. The brands own them (ATTRIBUTION.md, "Third-party logos"); they only
 * identify a client next to its name and are never recoloured. `light` is the file for the light
 * theme, `dark` for the dark one; a logo svgl has in one version uses it for both.
 */

export interface Logo {
  readonly title: string
  readonly light: string
  readonly dark: string
  /** The brand's page, as svgl lists it. */
  readonly url: string
}

export const LOGOS = {
  "claude-code": {
    title: "Claude Code",
    light: claudeCode,
    dark: claudeCode,
    url: "https://claude.com/product/claude-code",
  },
  "claude-desktop": {
    title: "Claude Desktop",
    light: claudeDesktop,
    dark: claudeDesktop,
    url: "https://claude.ai/",
  },
  codex: { title: "Codex", light: codexLight, dark: codexDark, url: "https://openai.com/codex/" },
  cursor: {
    title: "Cursor",
    light: cursorLight,
    dark: cursorDark,
    url: "https://www.cursor.com",
  },
  gemini: {
    title: "Gemini CLI",
    light: gemini,
    dark: gemini,
    url: "https://gemini.google.com/",
  },
} as const satisfies Record<string, Logo>

export type LogoName = keyof typeof LOGOS

/**
 * Agent display names, as packages/mcp `agentName` writes them into the history, to their client's
 * logo. "Claude" is the name the Claude apps report.
 */
const AGENT_LOGO: Readonly<Record<string, LogoName>> = {
  "Claude Code": "claude-code",
  Claude: "claude-desktop",
  "Claude Desktop": "claude-desktop",
  Codex: "codex",
  Cursor: "cursor",
  "Gemini CLI": "gemini",
}

/** The client logo for an agent's display name, or null for a client we have no logo for. */
export const logoForAgent = (name: string): LogoName | null => AGENT_LOGO[name] ?? null
