/*
 * SHA256SUMS: one line per release file, in the format `sha256sum -c` and `shasum -a 256 -c`
 * read ("<hex>  <name>"). release.ts rewrites it after every build, over every installer and
 * feed in the folder, so after the last platform it covers the whole release; it is uploaded
 * with them (packaging/MACOS.md, "Updates"). It first copies this version's DMGs to the fixed
 * names README's download button links to, so the copies are summed too.
 */
import { createHash } from "node:crypto"
import {
  copyFileSync,
  createReadStream,
  existsSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"

export const SHA256SUMS = "SHA256SUMS"

/** electron-builder's build logs: in the folder, never part of a release. */
export const BUILD_LOGS: ReadonlySet<string> = new Set([
  "builder-debug.yml",
  "builder-effective-config.yaml",
])

export const sha256File = (file: string): Promise<string> =>
  new Promise((done, fail) => {
    const hash = createHash("sha256")
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => done(hash.digest("hex")))
      .on("error", fail)
  })

/** The file's text: one "<sha256>  <name>" line per file, sorted by name. */
export const checksumText = (sums: readonly { file: string; sha256: string }[]): string =>
  sums
    .toSorted((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
    .map((s) => `${s.sha256}  ${s.file}\n`)
    .join("")

/** The release files in `dir`: its top-level files, without the build logs and SHA256SUMS. */
export const releaseFiles = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter(
          (name) =>
            name !== SHA256SUMS && !BUILD_LOGS.has(name) && statSync(join(dir, name)).isFile(),
        )
        .toSorted()
    : []

/**
 * `Loadpath-<arch>.dmg` for `Loadpath-<version>-<arch>.dmg`: the name that
 * releases/latest/download/ serves from the newest release, whatever its version.
 */
const fixedDmgName = (file: string, version: string): string | null => {
  const prefix = `Loadpath-${version}-`
  return file.startsWith(prefix) && file.endsWith(".dmg")
    ? `Loadpath-${file.slice(prefix.length)}`
    : null
}

/**
 * Copy this version's DMGs in `dir` to their fixed names, then write `dir`/SHA256SUMS over every
 * release file there; the files it lists.
 */
export const writeChecksums = async (dir: string, version: string): Promise<string[]> => {
  for (const file of releaseFiles(dir)) {
    const fixed = fixedDmgName(file, version)
    if (fixed !== null) copyFileSync(join(dir, file), join(dir, fixed))
  }
  const files = releaseFiles(dir)
  const sums = await Promise.all(
    files.map(async (file) => ({ file, sha256: await sha256File(join(dir, file)) })),
  )
  writeFileSync(join(dir, SHA256SUMS), checksumText(sums))
  return files
}
