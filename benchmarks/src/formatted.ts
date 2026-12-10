import { writeFileSync } from "node:fs"
import { format, resolveConfig } from "prettier"

/** `text` as the repo's Prettier config writes a file at `path`. */
export const formatFor = async (path: string, text: string): Promise<string> =>
  format(text, { ...(await resolveConfig(path)), filepath: path })

/** Write through the repo's Prettier config, so generated files pass `bun run fmt:check`. */
export const writeFormatted = async (path: string, text: string): Promise<void> =>
  writeFileSync(path, await formatFor(path, text))
