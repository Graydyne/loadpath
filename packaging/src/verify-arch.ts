/*
 * Check that every Mach-O in an app or tools folder is built for one Mac arch only:
 *
 *   node packaging/src/verify-arch.ts --platform osx-64 <Loadpath.app or tools folder>
 *
 * An Intel build made on an Apple-silicon Mac could carry an arm64 slice by mistake, or lack an
 * x86_64 one, and Rosetta on the build Mac would hide both. The afterPack hook runs this on every
 * macOS build (packaging/electron/after-pack.mjs).
 */
import { closeSync, openSync, readSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { fileURLToPath } from "node:url"
import { machArches } from "./binary.ts"
import { listFiles } from "./manifest.ts"
import { type MacPlatform, isMac, parsePlatform } from "./platform.ts"

/** The one CPU each Mac platform's binaries are built for. */
export const MACHO_ARCH: Readonly<Record<MacPlatform, string>> = {
  "osx-arm64": "arm64",
  "osx-64": "x86_64",
}

const HEAD_BYTES = 4096

const head = (file: string): Buffer => {
  const buf = Buffer.alloc(HEAD_BYTES)
  const fd = openSync(file, "r")
  try {
    return buf.subarray(0, readSync(fd, buf, 0, HEAD_BYTES, 0))
  } finally {
    closeSync(fd)
  }
}

export interface ArchReport {
  /** How many Mach-O files the folder holds. */
  readonly machO: number
  /** One line per Mach-O that is not the platform's arch alone. */
  readonly problems: readonly string[]
}

/** Every regular file under `root` (symlinks skipped: their targets are listed themselves). */
export const checkArches = (root: string, p: MacPlatform): ArchReport => {
  const want = MACHO_ARCH[p]
  let machO = 0
  const problems: string[] = []
  for (const rel of listFiles(root)) {
    const arches = machArches(head(join(root, rel)))
    if (arches === null) continue
    machO++
    if (arches.length !== 1 || arches[0] !== want)
      problems.push(`${rel}: ${arches.join(", ")} (${p} needs ${want} only)`)
  }
  return { machO, problems }
}

const main = () => {
  const { values, positionals } = parseArgs({
    options: { platform: { type: "string" } },
    allowPositionals: true,
  })
  const p = parsePlatform(values.platform ?? "")
  if (p === null || !isMac(p) || positionals.length === 0)
    throw new Error("Usage: verify-arch.ts --platform osx-arm64|osx-64 <folder>...")
  let failed = false
  for (const root of positionals) {
    const { machO, problems } = checkArches(root, p)
    for (const line of problems) console.warn(`FAIL  ${line}`)
    console.warn(
      `${problems.length === 0 ? "pass" : "FAIL"}  ${machO} Mach-O files in ${root}, ${problems.length} not ${MACHO_ARCH[p]} only`,
    )
    failed ||= problems.length > 0 || machO === 0
  }
  process.exitCode = failed ? 1 : 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
