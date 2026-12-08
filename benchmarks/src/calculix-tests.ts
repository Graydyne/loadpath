import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { parseBuckleDat, parseFrequencyDat, runCcx } from "@loadpath/solver-calculix"
import { Result } from "effect"

/*
 * CalculiX's own test suite as an exemplar (tier 3). The decks are GPL and are not copied into
 * this repository: the official archive is downloaded on demand from dhondt.de, checked against a
 * pinned SHA-256, and extracted into the (git-ignored) runs folder.
 *
 * Two uses:
 *  - deck checks: run a reference deck with our ccx binary, read our .dat and compare it with the
 *    shipped .dat.ref (checks the binary we ship and our .dat reading);
 *  - product-path references: a value read from a .dat.ref, compared with what Loadpath computes
 *    for the same model set up through commands.
 */

export const CALCULIX_TESTS = {
  url: "https://www.dhondt.de/ccx_2.24.test.tar.bz2",
  sha256: "788bfafbfd2bf334af567b317decdd528129ecdcf7036a070cfd39076631531d",
  testDir: join("CalculiX", "ccx_2.24", "test"),
} as const

export const SOURCE_NOTE = `CalculiX 2.24 test suite, ${CALCULIX_TESTS.url} (SHA-256 ${CALCULIX_TESTS.sha256.slice(0, 12)}…)`

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

const run = (command: string, args: readonly string[], cwd: string): Promise<string | null> =>
  new Promise((done) => {
    const child = spawn(command, [...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, OMP_NUM_THREADS: "1" },
    })
    let log = ""
    child.stdout.on("data", (d: Buffer) => (log += d.toString()))
    child.stderr.on("data", (d: Buffer) => (log += d.toString()))
    child.on("error", (e) => done(`could not start ${command}: ${e.message}`))
    child.on("close", (code) =>
      done(code === 0 ? null : `${command} exited ${code}: ${log.slice(-600)}`),
    )
  })

/**
 * The extracted test folder, downloading and verifying the archive first if needed. Fails (with a
 * reason) when offline or when the download does not match the pinned checksum.
 */
export const ensureCalculixTests = async (
  cacheDir: string,
): Promise<Result.Result<string, string>> => {
  const testDir = join(cacheDir, CALCULIX_TESTS.testDir)
  if (existsSync(join(testDir, "beam20p.dat.ref"))) return Result.succeed(testDir)
  await mkdir(cacheDir, { recursive: true })
  const archive = join(cacheDir, "ccx_2.24.test.tar.bz2")
  if (!existsSync(archive)) {
    let bytes: Uint8Array
    try {
      const response = await fetch(CALCULIX_TESTS.url)
      if (!response.ok) return Result.fail(`download failed: HTTP ${response.status}`)
      bytes = new Uint8Array(await response.arrayBuffer())
    } catch (error) {
      return Result.fail(
        `download failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    const digest = sha256(bytes)
    if (digest !== CALCULIX_TESTS.sha256) {
      return Result.fail(`archive checksum ${digest} does not match ${CALCULIX_TESTS.sha256}`)
    }
    await writeFile(`${archive}.part`, bytes)
    await rename(`${archive}.part`, archive)
  } else if (sha256(await readFile(archive)) !== CALCULIX_TESTS.sha256) {
    return Result.fail(`cached archive ${archive} does not match the pinned checksum; delete it`)
  }
  const failure = await run("tar", ["-xjf", archive], cacheDir)
  return failure === null ? Result.succeed(testDir) : Result.fail(failure)
}

// ---------------------------------------------------------------------------------------------
// Decks and .dat files

interface DeckNodes {
  readonly nodes: ReadonlyMap<number, readonly [number, number, number]>
}

/** Node coordinates of a deck (every *NODE block; continuation keywords end a block). */
const deckNodes = (text: string): DeckNodes => {
  const nodes = new Map<number, readonly [number, number, number]>()
  let inNodes = false
  for (const line of text.split("\n")) {
    if (line.startsWith("**")) continue
    if (line.startsWith("*")) {
      const keyword = line.split(",")[0]?.trim().toUpperCase()
      inNodes = keyword === "*NODE"
      continue
    }
    if (!inNodes || line.trim() === "") continue
    const [id, x, y, z] = line.split(",").map((f) => Number(f.trim()))
    if (id !== undefined && x !== undefined && y !== undefined) nodes.set(id, [x, y, z ?? 0])
  }
  return { nodes }
}

export interface DatBlock {
  /** e.g. "displacements (vx,vy,vz) for set NALL"; the time is left out. */
  readonly title: string
  /** Row key ("12" or "12/3" for element/integration point) → values. */
  readonly rows: ReadonlyMap<string, readonly number[]>
}

/** The result blocks of a CalculiX .dat file, in order. */
export const parseDat = (text: string): DatBlock[] => {
  const blocks: { title: string; keys: number; rows: Map<string, number[]> }[] = []
  for (const line of text.split("\n")) {
    if (line.includes(" for set ")) {
      const title = line.replace(/\s+and time.*$/, "").trim()
      blocks.push({ title, keys: title.includes("integ.pnt") ? 2 : 1, rows: new Map() })
      continue
    }
    const current = blocks[blocks.length - 1]
    const fields = line.trim().split(/\s+/)
    if (current === undefined || line.trim() === "" || !/^-?\d+$/.test(fields[0] ?? "")) continue
    const numbers = fields.map(Number)
    if (numbers.some((n) => Number.isNaN(n))) continue
    current.rows.set(numbers.slice(0, current.keys).join("/"), numbers.slice(current.keys))
  }
  return blocks
}

export interface DatComparison {
  /** Largest difference over all blocks, relative to the largest reference value of its column. */
  readonly maxError: number
  readonly worst: string
  readonly blocks: number
  readonly values: number
  readonly failure: string | null
}

export const compareDat = (ours: readonly DatBlock[], ref: readonly DatBlock[]): DatComparison => {
  if (ours.length !== ref.length) {
    return {
      maxError: Infinity,
      worst: "",
      blocks: 0,
      values: 0,
      failure: `${ours.length} result blocks, the reference has ${ref.length}`,
    }
  }
  let maxError = 0
  let worst = ""
  let values = 0
  for (const [i, r] of ref.entries()) {
    const o = ours[i]
    if (o === undefined || o.title !== r.title || o.rows.size !== r.rows.size) {
      return {
        maxError: Infinity,
        worst: r.title,
        blocks: i,
        values,
        failure: `block "${r.title}" does not match ("${o?.title ?? "missing"}")`,
      }
    }
    const width = Math.max(...[...r.rows.values()].map((v) => v.length))
    for (let k = 0; k < width; k++) {
      let scale = 0
      for (const v of r.rows.values()) scale = Math.max(scale, Math.abs(v[k] ?? 0))
      if (scale === 0) scale = 1e-30
      for (const [key, v] of r.rows) {
        const mine = o.rows.get(key)?.[k]
        const theirs = v[k] ?? 0
        const error = mine === undefined ? Infinity : Math.abs(mine - theirs) / scale
        values++
        if (error > maxError) {
          maxError = error
          worst = `${r.title}, row ${key}, column ${k + 1}`
        }
      }
    }
  }
  return { maxError, worst, blocks: ref.length, values, failure: null }
}

/**
 * How a deck's .dat is read: the result blocks of a static step, or the eigenvalue tables the
 * product's own readers take from a *FREQUENCY step (eigenvalue and effective mass per mode) or
 * a *BUCKLE step (the factors). Reading the eigen decks with those readers checks them too.
 */
type DatReader = "static" | "frequency" | "buckle"

const eigenBlock = (title: string, rows: readonly (readonly number[])[]): DatBlock[] => [
  { title, rows: new Map(rows.map((r, i) => [String(i + 1), r])) },
]

const READ_DAT: { readonly [R in DatReader]: (text: string) => DatBlock[] } = {
  static: parseDat,
  frequency: (text) => {
    const tables = parseFrequencyDat(text)
    return typeof tables === "string"
      ? []
      : eigenBlock(
          "eigenvalues and effective modal mass",
          tables.modes.map((m) => [m.eigenvalue, ...m.effectiveMass]),
        )
  },
  buckle: (text) => {
    const factors = parseBuckleDat(text)
    return typeof factors === "string"
      ? []
      : eigenBlock(
          "buckling factors",
          factors.map((f) => [f]),
        )
  },
}

/** Run one reference deck with our ccx and compare its .dat with the shipped .dat.ref. */
const checkDeck = async (
  testDir: string,
  deck: string,
  read: DatReader,
  workDir: string,
): Promise<DatComparison> => {
  await mkdir(workDir, { recursive: true })
  await copyFile(join(testDir, `${deck}.inp`), join(workDir, `${deck}.inp`))
  const ccx = await runCcx(workDir, deck, { threads: 1 })
  const failure = ccx.ok ? null : ccx.reason
  const datPath = join(workDir, `${deck}.dat`)
  if (failure !== null || !existsSync(datPath)) {
    return { maxError: Infinity, worst: "", blocks: 0, values: 0, failure: failure ?? "no .dat" }
  }
  return compareDat(
    READ_DAT[read](await readFile(datPath, "utf8")),
    READ_DAT[read](await readFile(join(testDir, `${deck}.dat.ref`), "utf8")),
  )
}

/**
 * A value from a deck's .dat.ref: the mean of one displacement component over the nodes that lie
 * on a coordinate plane (e.g. the loaded tip face of a beam).
 */
export const referenceDisplacement = (
  spec: {
    readonly deck: string
    readonly plane: { readonly axis: "x" | "y" | "z"; readonly value: number }
    readonly component: 1 | 2 | 3
  },
  files: { readonly inp: string; readonly datRef: string },
): Result.Result<{ value: number; nodes: number }, string> => {
  const axis = { x: 0, y: 1, z: 2 }[spec.plane.axis]
  const { nodes } = deckNodes(files.inp)
  const onPlane = new Set(
    [...nodes]
      .filter(([, p]) => Math.abs((p[axis] ?? NaN) - spec.plane.value) < 1e-6)
      .map(([id]) => id),
  )
  const block = parseDat(files.datRef).find((b) => b.title.startsWith("displacements"))
  if (block === undefined) return Result.fail(`${spec.deck}.dat.ref has no displacement block`)
  const values = [...block.rows]
    .filter(([key]) => onPlane.has(Number(key)))
    .map(([, v]) => v[spec.component - 1] ?? NaN)
  if (values.length === 0) {
    return Result.fail(
      `${spec.deck}: no printed node lies on ${spec.plane.axis} = ${spec.plane.value}`,
    )
  }
  return Result.succeed({
    value: values.reduce((s, x) => s + x, 0) / values.length,
    nodes: values.length,
  })
}

/**
 * The linear static solid decks of the CalculiX test suite whose loads and supports Loadpath also
 * has (zero-displacement supports, nodal forces, pressure, gravity) and that print results to the
 * .dat file. Chosen by reading every deck of the archive; the rest use features outside that set
 * (nonlinear geometry or material, equations, rigid bodies, prescribed displacements, centrifugal
 * loads) or print nothing to compare. Then the plain *FREQUENCY and *BUCKLE decks of a cantilever,
 * whose eigenvalue tables the product reads.
 */
const DECKS: readonly { deck: string; what: string; read: DatReader }[] = [
  { deck: "beam8p", what: "C3D8 cantilever, tip shear", read: "static" },
  { deck: "beam10p", what: "C3D10 cantilever, tip shear", read: "static" },
  { deck: "beam20p", what: "C3D20 cantilever, tip shear", read: "static" },
  { deck: "beampset", what: "C3D20R cantilever, tip shear", read: "static" },
  { deck: "beamidset", what: "C3D20R cantilever, tip shear (set names)", read: "static" },
  { deck: "beamp2stage", what: "C3D20R cantilever, tip shear (two-card set)", read: "static" },
  { deck: "beampic", what: "C3D20R cantilever, iterative Cholesky solver", read: "static" },
  { deck: "beampis", what: "C3D20R cantilever, iterative scaling solver", read: "static" },
  {
    deck: "beamd",
    what: "C3D20R cantilever, end tension (element face pressure)",
    read: "static",
  },
  { deck: "beamd3", what: "C3D20R cantilever, end tension (surface pressure)", read: "static" },
  { deck: "achtelp", what: "C3D20R cube, nodal forces", read: "static" },
  { deck: "achtelg", what: "C3D20R cube, gravity", read: "static" },
  // The eigenvalue steps; the suite has no C3D10 deck for either.
  { deck: "beamf", what: "C3D20R cantilever, natural frequencies", read: "frequency" },
  { deck: "beamb", what: "C3D20R cantilever, buckling factors", read: "buckle" },
]

export interface DeckCheckResult extends DatComparison {
  readonly deck: string
  readonly what: string
  readonly tolerance: number
  readonly pass: boolean
  readonly seconds: number
}

/** Run every deck of DECKS and compare each .dat with its .dat.ref. */
export const runDeckChecks = async (
  testDir: string,
  workDir: string,
  tolerance: number,
): Promise<DeckCheckResult[]> =>
  Promise.all(
    DECKS.map(async ({ deck, what, read }) => {
      const started = performance.now()
      const comparison = await checkDeck(testDir, deck, read, join(workDir, deck))
      return {
        ...comparison,
        deck,
        what,
        tolerance,
        pass: comparison.failure === null && comparison.maxError <= tolerance,
        seconds: (performance.now() - started) / 1000,
      }
    }),
  )
