import { appendFile, readFile } from "node:fs/promises"
import { join } from "node:path"

/*
 * When the person running an agent has to step in (answer its question, nudge it on after it
 * stopped, fix something for it), they record it in the task folder with
 * `bun run --cwd evals eval intervene <folder> "<what>"`. Grading counts the lines.
 */

export const INTERVENTIONS_FILE = "interventions.jsonl"

export const recordIntervention = async (workDir: string, note: string): Promise<void> => {
  await appendFile(
    join(workDir, INTERVENTIONS_FILE),
    `${JSON.stringify({ at: new Date().toISOString(), note })}\n`,
  )
}

export const countInterventions = async (workDir: string): Promise<number> => {
  let text: string
  try {
    text = await readFile(join(workDir, INTERVENTIONS_FILE), "utf8")
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return 0
    throw error
  }
  return text.split("\n").filter((l) => l.trim() !== "").length
}
