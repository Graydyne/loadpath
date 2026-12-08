/*
 * Proof that a signed Loadpath.app is signed all the way down: every Mach-O file in it (the
 * Electron frameworks and helpers, and every ccx, gmsh, Python and dylib under
 * Contents/Resources/tools) carries a Developer ID signature from the app's own team, with the
 * hardened runtime. `codesign --verify --deep` does not show this: it checks nested bundles, but
 * a binary under Resources is only sealed by its hash, never checked as code.
 *
 *   node packaging/src/signatures.ts <path>/Loadpath.app
 *
 * Prints counts only, never the identity or team.
 */
import { execFileSync } from "node:child_process"
import { closeSync, openSync, readSync, readdirSync } from "node:fs"
import { join } from "node:path"

export type CodeSignature = {
  readonly adhoc: boolean
  readonly team: string | null
  readonly runtime: boolean
}

/** The parts of `codesign -dv --verbose=2` output (it writes to stderr) this check needs. */
export const parseCodesign = (output: string): CodeSignature => {
  const team = /^TeamIdentifier=(.+)$/m.exec(output)?.[1] ?? null
  const flags = /^CodeDirectory .*flags=0x[0-9a-f]+\(([^)]*)\)/m.exec(output)?.[1] ?? ""
  return {
    adhoc: /^Signature=adhoc$/m.test(output) || flags.split(",").includes("adhoc"),
    team: team === "not set" ? null : team,
    runtime: flags.split(",").includes("runtime"),
  }
}

/** What is wrong with one file's signature against the app's team, or null. */
export const signatureProblem = (sig: CodeSignature, team: string): string | null => {
  if (sig.adhoc) return "signed ad hoc"
  if (sig.team !== team) return "signed by another team"
  if (!sig.runtime) return "signed without the hardened runtime"
  return null
}

const MACHO_MAGIC = new Set([0xfeedfacf, 0xfeedface, 0xcffaedfe, 0xcefaedfe, 0xcafebabe])

const isMachO = (file: string): boolean => {
  const fd = openSync(file, "r")
  try {
    const head = Buffer.alloc(8)
    if (readSync(fd, head, 0, 8, 0) < 8) return false
    const magic = head.readUInt32BE(0)
    // 0xcafebabe is also a Java class file; a fat Mach-O has few architectures.
    return MACHO_MAGIC.has(magic) && (magic !== 0xcafebabe || head.readUInt32BE(4) < 32)
  } finally {
    closeSync(fd)
  }
}

/** Every Mach-O file under `dir`, not following symlinks. */
export const machOFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .filter(isMachO)

/** codesign -d reports on stderr; the shell folds it into stdout. */
const describe = (file: string): CodeSignature => {
  const out = execFileSync("sh", ["-c", 'codesign -dv --verbose=2 "$1" 2>&1', "sh", file], {
    encoding: "utf8",
  })
  return parseCodesign(out)
}
/** Problems with every Mach-O in `app`, one line each (paths relative to the app). */
export const appSignatureProblems = (app: string): { checked: number; problems: string[] } => {
  const main = describe(app)
  if (main.adhoc || main.team === null)
    return { checked: 0, problems: ["the app itself has no Developer ID signature"] }
  const files = machOFiles(app)
  const problems = files.flatMap((f) => {
    const p = signatureProblem(describe(f), main.team ?? "")
    return p === null ? [] : [`${f.slice(app.length + 1)}: ${p}`]
  })
  return { checked: files.length, problems }
}

if (import.meta.main) {
  const app = process.argv[2]
  if (app === undefined) throw new Error("usage: node packaging/src/signatures.ts <Loadpath.app>")
  const { checked, problems } = appSignatureProblems(app)
  if (problems.length > 0) {
    if (checked > 0)
      console.error(`${problems.length} of ${checked} binaries are not signed like the app:`)
    for (const p of problems.slice(0, 20)) console.error(`  ${p}`)
    process.exit(1)
  }
  console.warn(
    `signatures: ${checked} Mach-O files, all with the app's Developer ID and the hardened runtime`,
  )
}
