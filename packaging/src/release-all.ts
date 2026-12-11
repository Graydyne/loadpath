/*
 * Every installer of a release, from one Apple-silicon Mac, into packaging/out/installers:
 *
 *   sh scripts/heavy.sh node packaging/src/release-all.ts [--sign] [--only osx-arm64,linux-64,win-64]
 *
 *   osx-arm64  here: release.ts (--sign: Developer ID and notarisation, packaging/MACOS.md)
 *   linux-64   in the x86-64 Linux container: release.ts, then the .deb installed on a clean Debian
 *              and tested offline (container.ts test-deb)
 *   win-64     in the same container: release.ts, the Windows checks under Wine (unsigned)
 *
 * One after another, each recorded and none stopping the others; the exit code is non-zero when
 * any failed. Each platform's report is packaging/out/<platform>/report.json (and
 * packaging/out/linux-64/smoke-deb.json). Last it writes packaging/out/installers/SHA256SUMS over
 * every installer and feed there (checksums.ts), to upload with them. Nothing is published: a
 * person uploads the release after reading the reports (packaging/PLATFORMS.md says what each one
 * proves).
 */
import { spawnSync } from "node:child_process"
import { dirname, join } from "node:path"
import { parseArgs } from "node:util"
import { fileURLToPath } from "node:url"
import { SHA256SUMS, writeChecksums } from "./checksums.ts"
import { type Platform, parsePlatform } from "./platform.ts"
import { INSTALLERS_DIR, desktopVersion } from "./release.ts"

const SRC = dirname(fileURLToPath(import.meta.url))

/** The platforms this Mac releases, in order. */
export const RELEASED: readonly Platform[] = ["osx-arm64", "linux-64", "win-64"]

export interface Step {
  readonly name: string
  readonly argv: readonly string[]
}

/** The commands for the platforms asked for: on this Mac, or in the Linux container. */
export const releaseSteps = (platforms: readonly Platform[], sign: boolean): readonly Step[] =>
  platforms.flatMap((p): Step[] => {
    if (p === "osx-arm64")
      return [
        {
          name: p,
          argv: [join(SRC, "release.ts"), "--platform", p, "--verify", ...(sign ? ["--sign"] : [])],
        },
      ]
    const release = {
      name: p,
      argv: [join(SRC, "container.ts"), "release", "--platform", p, "--verify"],
    }
    return p === "linux-64"
      ? [release, { name: "linux-64 clean install", argv: [join(SRC, "container.ts"), "test-deb"] }]
      : [release]
  })

const main = async () => {
  const { values } = parseArgs({
    options: { sign: { type: "boolean", default: false }, only: { type: "string" } },
  })
  const platforms =
    values.only === undefined
      ? RELEASED
      : values.only.split(",").map((raw) => {
          const p = parsePlatform(raw.trim())
          if (p === null || !RELEASED.includes(p))
            throw new Error(`--only takes ${RELEASED.join(", ")}, not "${raw}".`)
          return p
        })
  const results = releaseSteps(platforms, values.sign).map((step) => {
    console.warn(`release-all: ${step.name}`)
    const r = spawnSync(process.execPath, [...step.argv], { stdio: "inherit" })
    return { name: step.name, ok: r.status === 0 }
  })
  for (const r of results) console.warn(`${r.ok ? "pass" : "FAIL"}  ${r.name}`)
  const summed = await writeChecksums(INSTALLERS_DIR, desktopVersion())
  console.warn(`${SHA256SUMS}: ${summed.length} files in ${INSTALLERS_DIR}`)
  process.exitCode = results.every((r) => r.ok) ? 0 : 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
