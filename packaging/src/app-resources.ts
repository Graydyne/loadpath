/*
 * What a packaged app must hold in its resources folder, and the command that makes each. The
 * afterPack hook refuses the build when any is missing: electron-builder's extraResources copies
 * nothing, and says nothing, when a source folder does not exist.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { CLI_DIR, CLI_SCRIPT, CLI_SKILL } from "./cli-launcher.ts"
import { SOURCE_OFFER } from "./licenses.ts"
import type { Platform } from "./platform.ts"

export type RequiredResource = {
  /** Relative to the app's resources folder. */
  readonly path: string
  readonly makeWith: string
}

/**
 * The sample files the app copies from `<resources>/samples` (contracts SAMPLES, which this
 * package cannot import: apps/desktop/test/samples.test.ts holds the two lists equal).
 */
export const BUNDLED_SAMPLES = [
  "l-bracket.step",
  "robot-arm-link.step",
  "robot-arm-link.loadpath.json",
] as const

export const requiredResources = (p: Platform): readonly RequiredResource[] => {
  const notices = `node packaging/src/notices.ts --platform ${p}`
  return [
    { path: "web/index.html", makeWith: "bun run --cwd apps/web build" },
    // The `loadpath` command; the afterPack hook adds its launcher (cli-launcher.ts).
    { path: `${CLI_DIR}/${CLI_SCRIPT}`, makeWith: "bun run --cwd apps/desktop build" },
    { path: `${CLI_DIR}/${CLI_SKILL}`, makeWith: "bun run --cwd apps/desktop build" },
    { path: "tools/manifest.json", makeWith: `node packaging/src/build.ts --platform ${p}` },
    { path: "licenses/THIRD-PARTY-LICENSES.txt", makeWith: notices },
    { path: `licenses/${SOURCE_OFFER}`, makeWith: notices },
    { path: "licenses/NOTICE", makeWith: notices },
    ...BUNDLED_SAMPLES.map((file) => ({
      path: `samples/${file}`,
      makeWith: `examples/${file} in the repo (extraResources copies it)`,
    })),
  ]
}

/** One line per missing resource, naming the command that makes it. */
export const missingResources = (resources: string, p: Platform): string[] =>
  requiredResources(p)
    .filter((r) => !existsSync(join(resources, r.path)))
    .map((r) => `missing ${r.path} (make it with ${r.makeWith})`)
