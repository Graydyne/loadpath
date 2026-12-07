import {
  type FolderState,
  auditUserFolders,
  isAlive,
  readUserFolders,
  realUserFolders,
} from "./user-folders.ts"

/*
 * Once per `vitest run`: note the real Loadpath folders before the tests, and fail the run if the
 * tests changed them in a way no running server explains (test/user-folders.ts).
 */

let before: FolderState = new Map()

export const setup = () => {
  before = readUserFolders(realUserFolders())
}

export const teardown = () => {
  const findings = auditUserFolders(before, readUserFolders(realUserFolders()), isAlive)
  if (findings.length > 0)
    throw new Error(
      `The tests touched the real Loadpath folders; every test must use the temp folders in LOADPATH_HOME and LOADPATH_USER_DATA:\n${findings.join("\n")}`,
    )
}
