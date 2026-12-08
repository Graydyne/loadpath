/*
 * The input of the licence notices: every file the shipped bundles take code or assets from. Each
 * app lists its own with its own bundler, without writing anything: the web app's Vite build
 * (apps/web/scripts/bundled-modules.ts) and the desktop app's main and preload esbuild bundles
 * (apps/desktop/scripts/bundled-modules.ts). This is the only step that knows how the apps are
 * built; bundled.ts turns the files into packages and checks the notices, whatever installed them.
 */
import { execFileSync } from "node:child_process"
import { join } from "node:path"

/** The scripts that print a bundle's input files as a JSON array of absolute paths. */
export const BUNDLE_LISTERS = [
  "apps/web/scripts/bundled-modules.ts",
  "apps/desktop/scripts/bundled-modules.ts",
] as const

const parseFiles = (json: string, from: string): string[] => {
  const value: unknown = JSON.parse(json)
  if (!Array.isArray(value) || !value.every((f) => typeof f === "string"))
    throw new Error(`${from} printed something other than a list of files.`)
  return value
}

/** Every file the web app and the desktop app bundle, from the bundlers themselves. */
export const bundledFiles = (repo: string): string[] =>
  BUNDLE_LISTERS.flatMap((script) =>
    parseFiles(
      execFileSync(process.execPath, [join(repo, script)], {
        cwd: repo,
        encoding: "utf8",
        maxBuffer: 64 << 20,
        stdio: ["ignore", "pipe", "inherit"],
      }),
      script,
    ),
  )
