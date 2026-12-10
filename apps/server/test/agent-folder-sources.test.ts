import { delimiter, resolve } from "node:path"
import { describe, expect, it } from "vitest"
import {
  NO_FOLDER_LIMITS,
  envFolderLimits,
  flagFolderLimits,
  mergeFolderLimits,
} from "../src/agent-folders.ts"

/*
 * Where folder limits come from: the environment wins over flags, flags over the app's settings,
 * each of read and write on its own.
 */

describe("folder limit sources", () => {
  it("reads folder lists from the environment, absolute, ignoring empty entries", () => {
    expect(
      envFolderLimits({
        LOADPATH_AGENT_READ: `/a${delimiter}${delimiter} rel `,
        LOADPATH_AGENT_WRITE: "",
      }),
    ).toEqual({ read: ["/a", resolve("rel")], write: null })
    expect(envFolderLimits({})).toEqual(NO_FOLDER_LIMITS)
  })

  it("lets the environment win over flags and flags over settings, for read and write apart", () => {
    const env = envFolderLimits({ LOADPATH_AGENT_WRITE: "/company" })
    const flags = flagFolderLimits({ read: ["/flag-read"], write: ["/flag-write"] })
    const settings = { read: ["/settings-read"], write: ["/settings-write"] }
    expect(mergeFolderLimits(env, flags, settings)).toEqual({
      read: ["/flag-read"],
      write: ["/company"],
    })
    expect(mergeFolderLimits(NO_FOLDER_LIMITS, flagFolderLimits({}), settings)).toEqual(settings)
    expect(mergeFolderLimits(NO_FOLDER_LIMITS, NO_FOLDER_LIMITS)).toEqual(NO_FOLDER_LIMITS)
  })
})
