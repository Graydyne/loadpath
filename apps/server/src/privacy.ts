import { readFileSync, readdirSync } from "node:fs"
// oxlint-disable-next-line no-restricted-imports -- the user name is read only to redact it
import { homedir, userInfo } from "node:os"
import { join } from "node:path"
import type { Privacy } from "@loadpath/session-core"
import { cliTokenDir, desktopTokenDir, isAgentTokenFile } from "./agent-token.ts"

/*
 * What a draft issue must not contain on this machine (session-core redact.ts): the home folder,
 * the user name, and the contents of every agent token file the CLI or the desktop app wrote.
 * Read when a draft is made, so a token written after the session started is covered too.
 */

const tokenContents = (dir: string): string[] => {
  try {
    return readdirSync(dir)
      .filter(isAgentTokenFile)
      .map((name) => readFileSync(join(dir, name), "utf8"))
  } catch {
    // No such folder: no token was ever written there.
    return []
  }
}

const userName = (): string => {
  try {
    return userInfo().username
  } catch {
    // A user with no entry in the password database (some containers).
    return process.env["USER"] ?? process.env["USERNAME"] ?? ""
  }
}

/** This machine's home folder, user name and agent token files. */
export const machinePrivacy = (): Privacy => ({
  home: homedir(),
  user: userName(),
  secrets: [...new Set([cliTokenDir(), desktopTokenDir()])].flatMap(tokenContents),
})
