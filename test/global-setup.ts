import { isolateUserFolders } from "./isolate-user-folders.ts"
import { clearRunFolder, describeLeaks, findTempLeaks } from "./temp-leaks.ts"
import {
  type FolderState,
  auditUserFolders,
  isAlive,
  readUserFolders,
  realUserFolders,
  shortSocketFolders,
} from "./user-folders.ts"

/*
 * Once per `vitest run`: give the run folders of its own (isolate-user-folders.ts; set here,
 * before the workers start, so they and what they start inherit them), note the real Loadpath
 * folders, and afterwards fail the run if the tests changed those in a way no running server
 * explains (test/user-folders.ts) or left a temp folder behind (test/temp-leaks.ts).
 */

let before: FolderState = new Map()
let sockets: readonly string[] = []
let root = ""

export const setup = () => {
  root = isolateUserFolders(process.env)
  before = readUserFolders(realUserFolders())
  sockets = shortSocketFolders()
}

export const teardown = () => {
  const findings = auditUserFolders(before, readUserFolders(realUserFolders()), isAlive)
  const leaks = findTempLeaks(root, isAlive)
  const described = describeLeaks(root, leaks.leaked)
  clearRunFolder(root, leaks.live)
  if (leaks.live.length > 0)
    console.warn(
      `Temp folders kept for processes that still run, in ${root}: ${leaks.live.join(", ")}`,
    )
  const left = shortSocketFolders().filter((dir) => !sockets.includes(dir))
  const problems = [
    ...(left.length === 0
      ? []
      : [
          `A server the tests started left its socket outside their folders (delete it): give it a shorter LOADPATH_HOME.\n${left.join("\n")}`,
        ]),
    ...(findings.length === 0
      ? []
      : [
          `The tests touched the real Loadpath folders; every test must use the temp folders in LOADPATH_HOME and LOADPATH_USER_DATA:\n${findings.join("\n")}`,
        ]),
    ...(leaks.leaked.length === 0
      ? []
      : [
          `The tests left ${leaks.leaked.length} temp folders behind (now removed); make them with tempDir from @loadpath/temp/testing, and close every session:\n${described.join("\n")}`,
        ]),
  ]
  if (problems.length > 0) throw new Error(problems.join("\n\n"))
}
