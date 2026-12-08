import { existsSync } from "node:fs"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Result } from "effect"
import { type RemoteZip, openRemoteZip, readMember } from "./remote-zip.ts"

/*
 * SimJEB (Whalen, Beyene, Mueller 2021): 381 jet engine bracket designs from GrabCAD's GE bracket
 * challenge, each solved by Altair OptiStruct for four load cases. Licence (README of the dataset):
 * the database is under the Open Data Commons Attribution License; the CAD files are GrabCAD
 * challenge entries "licensed for non-commercial use by GrabCAD". So nothing from it is committed:
 * the files a run needs are fetched from Harvard Dataverse at bench time (single members of the
 * dataset's zips, by HTTP range requests) into the git-ignored runs folder.
 *
 * This module is the boundary: it fetches a bracket's STEP file, OptiStruct deck and result field
 * and parses them into typed data (supports, loads, material, reference field).
 */

export const SIMJEB = {
  doi: "doi:10.7910/DVN/XFUWJG",
  citation:
    "E. Whalen, A. Beyene and C. Mueller, SimJEB: Simulated Jet Engine Bracket Dataset, Computer Graphics Forum 40(5), 2021; data: Harvard Dataverse, doi:10.7910/DVN/XFUWJG",
  licence:
    "Open Data Commons Attribution License; the CAD files are licensed for non-commercial use by GrabCAD, so they are never committed. `bun run bench` leaves SimJEB out; `bun run bench:simjeb --accept-simjeb-licence` downloads the brackets, and the flag says you accept that licence",
  files: {
    metadata: { id: 4639239 },
    stp: [{ id: 4639266, size: 207_566_478 }],
    fem: [
      { id: 4640545, size: 1_051_947_428 },
      { id: 4640683, size: 1_024_622_207 },
    ],
    csv: [
      { id: 4640686, size: 1_677_460_769 },
      { id: 4640716, size: 1_634_994_033 },
    ],
  },
} as const

const fileUrl = (id: number) => `https://dataverse.harvard.edu/api/access/datafile/${id}`

export type Vec3 = readonly [number, number, number]

export type LoadCaseKey = "ver" | "hor" | "dia" | "tor"
export const LOAD_CASES: readonly { readonly key: LoadCaseKey; readonly name: string }[] = [
  { key: "ver", name: "vertical" },
  { key: "hor", name: "horizontal" },
  { key: "dia", name: "diagonal" },
  { key: "tor", name: "torsion" },
]

export interface Coupling {
  /** The independent node: bolt centre (fixed) or pin centre (loaded). */
  readonly centre: Vec3
  /** The coupled surface nodes: their GRID ids and coordinates, in the same order. */
  readonly ids: readonly number[]
  readonly nodes: readonly Vec3[]
}

export interface BracketModel {
  readonly id: number
  readonly material: { readonly E: number; readonly nu: number; readonly density: number }
  /** RBE2 spiders to fixed nodes: the four bolt holes. */
  readonly bolts: readonly Coupling[]
  /** The RBE3 the loads act on: the pin (clevis) holes. */
  readonly pin: Coupling
  readonly loads: Readonly<Record<LoadCaseKey, { force: Vec3; moment: Vec3 }>>
  /** OptiStruct's own mesh: GRID points and four-node CTETRA elements (node ids, 4 per element). */
  readonly grid: ReadonlyMap<number, Vec3>
  readonly tets: Int32Array
}

export interface ReferenceField {
  /** The GRID id of each row, the same ids as the deck's nodes. */
  readonly ids: readonly number[]
  readonly points: readonly Vec3[]
  readonly surface: readonly boolean[]
  readonly displacement: Readonly<Record<LoadCaseKey, readonly number[]>>
  readonly stress: Readonly<Record<LoadCaseKey, readonly number[]>>
}

// ---------------------------------------------------------------------------------------------
// Nastran (OptiStruct) bulk data, small fixed-width fields

/** A Nastran real: "1.5", "-.2", "4.43-9" (exponent without E). */
const real = (field: string): number => {
  const s = field.trim()
  if (s === "") return 0
  const packed = /^([+-]?[\d.]+)([+-]\d+)$/.exec(s)
  return packed === null ? Number(s) : Number(`${packed[1]}e${packed[2]}`)
}

const fields = (line: string): string[] => {
  const out: string[] = []
  for (let k = 8; k < 72; k += 8) out.push(line.slice(k, k + 8))
  return out
}

export const parseDeck = (id: number, text: string): BracketModel => {
  const lines = text.split(/\r?\n/)
  const grid = new Map<number, Vec3>()
  const rbe2: { ind: number; deps: number[] }[] = []
  let rbe3: { ind: number; deps: number[] } | null = null
  const cards: { kind: string; f: string[] }[] = []
  let material: BracketModel["material"] | null = null
  const tets: number[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ""
    if (line.startsWith("GRID")) {
      const f = fields(line)
      grid.set(Number(f[0]), [real(f[2] ?? ""), real(f[3] ?? ""), real(f[4] ?? "")])
    } else if (line.startsWith("CTETRA")) {
      const f = fields(line)
      for (let k = 2; k < 6; k++) tets.push(Number(f[k]))
    } else if (line.startsWith("RBE2") || line.startsWith("RBE3")) {
      const f = fields(line)
      while ((lines[i + 1] ?? "").startsWith("+"))
        for (const x of fields(lines[++i] ?? "")) f.push(x)
      const ints = (from: number) =>
        f
          .slice(from)
          .map((x) => x.trim())
          .filter((x) => /^\d+$/.test(x))
          .map(Number)
      // RBE2: EID GN CM GM1...; RBE3: EID blank REFGRID REFC WT1 C1 G1,1 ... (one weight group)
      if (line.startsWith("RBE2")) rbe2.push({ ind: Number(f[1]), deps: ints(3) })
      else rbe3 = { ind: Number(f[2]), deps: ints(6) }
    } else if (line.startsWith("MAT1")) {
      const f = fields(line)
      material = { E: real(f[1] ?? ""), nu: real(f[3] ?? ""), density: real(f[4] ?? "") }
    } else if (line.startsWith("FORCE") || line.startsWith("MOMENT")) {
      cards.push({ kind: line.slice(0, 8).trim(), f: fields(line) })
    }
  }
  const coupling = (c: { ind: number; deps: number[] }): Coupling => {
    const centre = grid.get(c.ind)
    if (centre === undefined) throw new Error(`bracket ${id}: no GRID ${c.ind}`)
    const ids: number[] = []
    const nodes: Vec3[] = []
    for (const n of c.deps) {
      const point = grid.get(n)
      if (point === undefined) throw new Error(`bracket ${id}: coupling node ${n} has no GRID`)
      ids.push(n)
      nodes.push(point)
    }
    return { centre, ids, nodes }
  }
  if (material === null || rbe3 === null || rbe2.length !== 4) {
    throw new Error(`bracket ${id}: expected MAT1, one RBE3 and four RBE2 (got ${rbe2.length})`)
  }
  // Load sets 2..5 are the vertical, horizontal, diagonal and torsion subcases.
  const set = (sid: number) => {
    const force: [number, number, number] = [0, 0, 0]
    const moment: [number, number, number] = [0, 0, 0]
    for (const c of cards.filter((x) => Number(x.f[0]) === sid)) {
      const scale = real(c.f[3] ?? "")
      const target = c.kind === "FORCE" ? force : moment
      for (let k = 0; k < 3; k++) target[k] = (target[k] ?? 0) + scale * real(c.f[4 + k] ?? "")
    }
    return { force: force as Vec3, moment: moment as Vec3 }
  }
  return {
    id,
    material,
    bolts: rbe2.map(coupling),
    pin: coupling(rbe3),
    loads: { ver: set(2), hor: set(3), dia: set(4), tor: set(5) },
    grid,
    tets: Int32Array.from(tets),
  }
}

export const parseField = (text: string): ReferenceField => {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "")
  const header = (lines[0] ?? "").split(",")
  const col = (name: string) => {
    const i = header.indexOf(name)
    if (i < 0) throw new Error(`result field has no column ${name}`)
    return i
  }
  const [idCol, x, y, z, surf] = [col("id"), col("x"), col("y"), col("z"), col("surf")]
  const ids: number[] = []
  const points: Vec3[] = []
  const surface: boolean[] = []
  const displacement = { ver: [], hor: [], dia: [], tor: [] } as Record<LoadCaseKey, number[]>
  const stress = { ver: [], hor: [], dia: [], tor: [] } as Record<LoadCaseKey, number[]>
  const cols = LOAD_CASES.map(({ key }) => ({
    key,
    d: col(`${key}_magdisp`),
    s: col(`${key}_stress`),
  }))
  for (const line of lines.slice(1)) {
    const v = line.split(",").map(Number)
    ids.push(v[idCol] ?? NaN)
    points.push([v[x] ?? NaN, v[y] ?? NaN, v[z] ?? NaN])
    surface.push(v[surf] === 1)
    for (const c of cols) {
      displacement[c.key].push(v[c.d] ?? NaN)
      stress[c.key].push(v[c.s] ?? NaN)
    }
  }
  return { ids, points, surface, displacement, stress }
}

// ---------------------------------------------------------------------------------------------
// Fetching

/** The flag by which the person running `bench:simjeb` accepts SimJEB's licence. */
export const SIMJEB_LICENCE_FLAG = "--accept-simjeb-licence"

declare const licenceAccepted: unique symbol
/** Proof that the licence was accepted: every function here that fetches SimJEB takes one. */
export interface SimjebLicenceAccepted {
  readonly [licenceAccepted]: true
}

export const acceptSimjebLicence = (
  flagGiven: boolean,
): Result.Result<SimjebLicenceAccepted, string> =>
  flagGiven
    ? Result.succeed({} as SimjebLicenceAccepted)
    : Result.fail(
        `SimJEB's CAD files are licensed by GrabCAD for non-commercial use only (${SIMJEB.doi}). ` +
          `Read the dataset's licence, then run again with ${SIMJEB_LICENCE_FLAG} to accept it ` +
          "and download the brackets.",
      )

const zips = new Map<number, Promise<RemoteZip>>()
const zip = (file: { id: number; size: number }) => {
  let z = zips.get(file.id)
  if (z === undefined) {
    z = openRemoteZip(fileUrl(file.id), file.size)
    zips.set(file.id, z)
  }
  return z
}

const member = async (
  files: readonly { id: number; size: number }[],
  name: string,
  path: string,
): Promise<string> => {
  if (!existsSync(path)) {
    for (const file of files) {
      const z = await zip(file)
      const m = z.members.get(name)
      if (m === undefined) continue
      await writeFile(`${path}.part`, await readMember(z, m))
      await rename(`${path}.part`, path)
      break
    }
    if (!existsSync(path)) throw new Error(`${name} is not in SimJEB`)
  }
  return path
}

export interface BracketFiles {
  readonly dir: string
  readonly step: string
  readonly model: BracketModel
  readonly field: ReferenceField
}

/** Fetch (once) and parse one bracket's STEP file, OptiStruct deck and result field. */
export const fetchBracket = async (
  _licence: SimjebLicenceAccepted,
  cacheDir: string,
  id: number,
): Promise<BracketFiles> => {
  const dir = join(cacheDir, String(id))
  await mkdir(dir, { recursive: true })
  const step = await member(SIMJEB.files.stp, `${id}.stp`, join(dir, "part.step"))
  const fem = await member(SIMJEB.files.fem, `${id}.fem`, join(dir, "deck.fem"))
  const csv = await member(SIMJEB.files.csv, `${id}field.csv`, join(dir, "field.csv"))
  return {
    dir,
    step,
    model: parseDeck(id, await readFile(fem, "utf8")),
    field: parseField(await readFile(csv, "utf8")),
  }
}

/** Every bracket id in the dataset, from its metadata table. */
export const bracketIds = async (
  _licence: SimjebLicenceAccepted,
  cacheDir: string,
): Promise<number[]> => {
  const path = join(cacheDir, "metadata.csv")
  if (!existsSync(path)) {
    await mkdir(cacheDir, { recursive: true })
    const response = await fetch(`${fileUrl(SIMJEB.files.metadata.id)}?format=original`)
    if (!response.ok) throw new Error(`SimJEB metadata: HTTP ${response.status}`)
    await writeFile(path, Buffer.from(await response.arrayBuffer()))
  }
  const rows = (await readFile(path, "utf8")).split(/\r?\n/).slice(1)
  return rows
    .map((r) => Number(r.split(",")[0]))
    .filter((n) => Number.isInteger(n))
    .toSorted((a, b) => a - b)
}

/** An evenly spaced, deterministic sample of `count` ids. */
export const sample = (ids: readonly number[], count: number): number[] =>
  Array.from(
    { length: Math.min(count, ids.length) },
    (_, i) => ids[Math.floor((i * ids.length) / count)] ?? 0,
  )
