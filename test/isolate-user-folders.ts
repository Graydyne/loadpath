import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

/**
 * Point every folder of this run, in this process and in the workers and processes it starts, at
 * a new folder of its own: the OS temp folder (TMPDIR, so every temp folder a test or the code
 * under test makes lands here and the global teardown can find what was left), LOADPATH_HOME
 * (`loadpath serve`'s tokens and recovery) and LOADPATH_USER_DATA (the desktop app's). Set
 * LOADPATH_HEADLESS keeps every command a test starts from looking for the app, and from opening the
 * one installed on this computer; a test of the app path starts its own server and clears it. Set
 * unconditionally: a value from the shell would be the user's own. The root stays in
 * LOADPATH_TEST_FOLDERS, so a test can check it is inside.
 */
export const isolateUserFolders = (env: NodeJS.ProcessEnv): string => {
  // Short: agent sockets live under it, and a socket path must fit in 103 bytes on macOS. Not a
  // scoped temp folder (@loadpath/temp): the global teardown removes it.
  const root = mkdtempSync(join(tmpdir(), "lp-test-"))
  for (const name of ["TMPDIR", "TMP", "TEMP"]) env[name] = root
  env["LOADPATH_HOME"] = join(root, "home")
  env["LOADPATH_USER_DATA"] = join(root, "ud")
  env["LOADPATH_HEADLESS"] = "1"
  env["LOADPATH_TEST_FOLDERS"] = root
  return root
}
