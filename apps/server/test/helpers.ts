import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { CommandResult, ResultSummary } from "@loadpath/contracts"
import { type Session, createSession } from "../src/index.ts"

export const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")
export const example = (name: string) => join(EXAMPLES, `${name}.step`)

export const maya = { kind: "human", name: "Maya" } as const
export const claude = { kind: "agent", name: "Claude" } as const

export const tempDir = (prefix = "loadpath-server-test-") => mkdtempSync(join(tmpdir(), prefix))

/** A session whose study folder is a fresh temp dir (examples are referenced by absolute path). */
export const newSession = (options: { sweepLimit?: number } = {}): Session =>
  createSession({ workDir: tempDir(), ...options })

/** Execute and require success; the failure message is the test failure. */
export const ok = async (session: Session, command: unknown, author: unknown = maya) => {
  const result = await session.execute(command, author)
  if (!result.ok)
    throw new Error(
      `${JSON.stringify(command)} failed: ${result.error.code}: ${result.error.message}`,
    )
  return result
}

export const fail = async (session: Session, command: unknown, author: unknown = maya) => {
  const result: CommandResult = await session.execute(command, author)
  if (result.ok) throw new Error(`${JSON.stringify(command)} unexpectedly succeeded`)
  return result.error
}

/** A raw face id ("f12") in prose: verdicts and region names must use words instead. */
/** A raw face or edge id in prose ("f12", "e14"): summaries must use place words instead. */
export const FACE_ID = /\b[fe]\d+\b/

/** Every sentence of a summary a person reads: verdict, check messages, regions, advice. */
export const textsOf = (summary: ResultSummary): string[] => [
  summary.verdict.headline,
  summary.verdict.detail,
  ...summary.verdict.notes,
  ...summary.quality.checks.map((c) => c.message),
  summary.peaks.vonMises.region,
  summary.peaks.displacement.region,
  ...summary.singularities.flatMap((s) => [s.region, s.why, s.advice]),
]

/** A report's visible text: tags removed and whitespace collapsed, so styled words still match. */
export const reportText = (html: string): string =>
  html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ")
