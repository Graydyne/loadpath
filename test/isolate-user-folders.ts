import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

/**
 * Point every Loadpath folder of this process, and of the workers and processes it starts, at a
 * new temp folder: LOADPATH_HOME (`loadpath serve`'s tokens and recovery) and LOADPATH_USER_DATA
 * (the desktop app's). Set unconditionally: a value from the shell would be the user's own. The
 * root stays in LOADPATH_TEST_FOLDERS, so a test can check it is inside.
 */
export const isolateUserFolders = (env: NodeJS.ProcessEnv): string => {
  // Short: agent sockets live under it, and a socket path must fit in 103 bytes on macOS.
  const root = mkdtempSync(join(tmpdir(), "lp-test-"))
  env["LOADPATH_HOME"] = join(root, "home")
  env["LOADPATH_USER_DATA"] = join(root, "ud")
  env["LOADPATH_TEST_FOLDERS"] = root
  return root
}
