/*
 * Readers for what one ccx run leaves behind: the .dat print blocks, the .frd node coordinates and
 * result blocks, the log and the tie-miss .nam file. Only what the spikes measure.
 */

/** One ccx run of one deck. */
export interface DeckRun {
  readonly job: string
  readonly exitCode: number
  readonly seconds: number
  /** stdout then stderr. */
  readonly log: string
  readonly dat: string | null
  readonly frd: string | null
  readonly sta: string | null
  /** `<job>_WarnNodeMissTiedContact.nam`, when ccx wrote it. */
  readonly tieMissNam: string | null
}

/** Exit code 0 and no `*ERROR` line: ccx accepted the deck and finished. */
export const finished = (run: DeckRun): boolean => run.exitCode === 0 && !run.log.includes("*ERROR")

export interface DatBlock {
  /** The title without its time, e.g. "displacements (vx,vy,vz) for set TOP". */
  readonly title: string
  readonly time: number
  /** Every all-numeric line of the block, in order. */
  readonly rows: readonly (readonly number[])[]
}

const numeric = (line: string): number[] | null => {
  const fields = line.trim().split(/\s+/)
  if (fields.length === 0 || fields[0] === "") return null
  const values = fields.map(Number)
  return values.some((v) => Number.isNaN(v)) ? null : values
}

/** The print blocks of a .dat file: a title line "… and time  t" and the numeric rows under it. */
export const datBlocks = (dat: string): DatBlock[] => {
  const blocks: { title: string; time: number; rows: number[][] }[] = []
  for (const line of dat.split("\n")) {
    const titled = /^\s*(.*?)\s+and time\s+(\S+)/.exec(line)
    if (titled !== null) {
      blocks.push({ title: titled[1] ?? "", time: Number(titled[2]), rows: [] })
      continue
    }
    const values = numeric(line)
    const current = blocks.at(-1)
    if (values !== null && current !== undefined) current.rows.push(values)
  }
  return blocks
}

/** The last block whose title starts with `title` (optionally at a given time). */
export const lastBlock = (dat: string, title: string, time?: number): DatBlock => {
  const found = datBlocks(dat)
    .filter(
      (b) => b.title.startsWith(title) && (time === undefined || Math.abs(b.time - time) < 1e-9),
    )
    .at(-1)
  if (found === undefined) throw new Error(`no "${title}" block in the .dat`)
  return found
}

/** Rows of a node block keyed by node number: "node v1 v2 v3" → values. */
export const byNode = (block: DatBlock): Map<number, readonly number[]> =>
  new Map(block.rows.map((row) => [row[0] ?? NaN, row.slice(1)]))

export const mean = (values: readonly number[]): number =>
  values.reduce((sum, v) => sum + v, 0) / values.length

export interface FrdResult {
  readonly name: string
  /** node → values, from the last block of that name in the file. */
  readonly values: ReadonlyMap<number, readonly number[]>
}

/** An frd data line: " -1", the node in I10, then E12.5 values with no separator guaranteed. */
const frdRow = (line: string): [number, number[]] => {
  const node = Number(line.slice(3, 13))
  const values: number[] = []
  for (let at = 13; at + 12 <= line.length; at += 12) values.push(Number(line.slice(at, at + 12)))
  return [node, values]
}

/** Node coordinates (the "2C" block) and the last result block of each name. */
export const readFrd = (
  frd: string,
): { coords: Map<number, readonly number[]>; results: Map<string, FrdResult> } => {
  const coords = new Map<number, readonly number[]>()
  const results = new Map<string, FrdResult>()
  let target: Map<number, readonly number[]> | null = null
  for (const line of frd.split("\n")) {
    if (/^\s+2C/.test(line)) {
      target = coords
      continue
    }
    const result = /^ -4\s+(\S+)/.exec(line)
    if (result !== null) {
      const values = new Map<number, readonly number[]>()
      results.set(result[1] ?? "", { name: result[1] ?? "", values })
      target = values
      continue
    }
    if (line.startsWith(" -3")) {
      target = null
      continue
    }
    if (target !== null && line.startsWith(" -1")) {
      const [node, values] = frdRow(line)
      target.set(node, values)
    }
  }
  return { coords, results }
}

/** The .frd without its date and time header lines (ccx stamps them on every run). */
export const frdWithoutStamp = (frd: string): string =>
  frd
    .split("\n")
    .filter((line) => !/^\s+1U(DATE|TIME)/.test(line))
    .join("\n")

/** Node numbers of an `*NSET, NSET=<name>` block in a deck. */
export const deckNodeSet = (deck: string, name: string): number[] => {
  const out: number[] = []
  let inside = false
  for (const line of deck.split("\n")) {
    if (line.startsWith("*")) {
      inside = line.toUpperCase().replace(/\s/g, "") === `*NSET,NSET=${name.toUpperCase()}`
      continue
    }
    if (inside)
      for (const field of line.split(",")) if (field.trim() !== "") out.push(Number(field))
  }
  return out
}

/** Node numbers ccx reports in "no tied MPC generated for node N" warnings (missed tie nodes). */
export const tieMissesInLog = (log: string): number[] =>
  [...log.matchAll(/no tied MPC\s+generated for node\s+(\d+)/g)].map((m) => Number(m[1]))

/** Distinct node numbers listed in a WarnNodeMissTiedContact .nam file. */
export const namNodes = (nam: string): number[] => [
  ...new Set(
    nam
      .split("\n")
      .filter((line) => !line.trim().startsWith("*") && line.trim() !== "")
      .map((line) => Number(line.trim())),
  ),
]

/** Increments and total iterations from a .sta file. */
export const staTotals = (sta: string): { increments: number; iterations: number } => {
  let increments = 0
  let iterations = 0
  for (const line of sta.split("\n")) {
    const values = numeric(line)
    if (values === null || values.length !== 7) continue
    increments++
    iterations += values[3] ?? 0
  }
  return { increments, iterations }
}

/** Node coordinates of every `*NODE` block in a deck. */
export const deckCoords = (deck: string): Map<number, readonly number[]> => {
  const coords = new Map<number, readonly number[]>()
  let inside = false
  for (const line of deck.split("\n")) {
    if (line.startsWith("*")) {
      inside = line.toUpperCase().replace(/\s/g, "").split(",")[0] === "*NODE"
      continue
    }
    if (!inside || line.trim() === "") continue
    const [id, ...xyz] = line.split(",").map(Number)
    if (id !== undefined) coords.set(id, xyz)
  }
  return coords
}
