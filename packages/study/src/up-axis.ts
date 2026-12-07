import type { FaceInfo, UpAxis } from "@loadpath/contracts"

/*
 * Which way a just-imported part stands. SolidWorks is Y up and its STEP files keep that, so in a
 * Z-up view they open lying on their back. The header's FILE_NAME names the program that wrote
 * the file; when it names none we know, the part's flat faces say which way it rests. Only the
 * view uses the answer: the geometry keeps its own axes.
 */

/** Bytes at the start of a STEP file worth reading for its header. */
export const STEP_HEADER_BYTES = 64 * 1024

/** The STEP strings of a FILE_NAME record, in order, with doubled quotes undone. */
const stepStrings = (record: string): string[] =>
  [...record.matchAll(/'((?:[^']|'')*)'/g)].map((m) => (m[1] ?? "").replaceAll("''", "'"))

/**
 * The program that wrote a STEP file, from the start of its text: FILE_NAME's preprocessor
 * version and originating system (its last strings but the authorisation), joined. Null when
 * the header names none.
 */
export function stepProducer(head: string): string | null {
  const header = /HEADER\s*;([\s\S]*?)ENDSEC\s*;/i.exec(head)?.[1]
  if (header === undefined) return null
  const record = /FILE_NAME\s*\(([\s\S]*?)\)\s*;/i.exec(header)?.[1]
  if (record === undefined) return null
  // FILE_NAME(name, time_stamp, (author), (organization), preprocessor, originating, authorisation)
  const strings = stepStrings(record)
  const named = strings.slice(-3, -1).filter((s) => s.trim() !== "")
  return named.length === 0 ? null : named.join(" / ")
}

/** Programs whose files have a known up axis. Programs we are not sure of are left out. */
const KNOWN_UP: readonly { readonly match: RegExp; readonly up: UpAxis }[] = [
  { match: /solid\s*works/i, up: "+Y" },
  { match: /solidcraft/i, up: "+Z" },
]

/** A face counts toward a direction when its normal is within 10° of it. */
const FACING = Math.cos((10 * Math.PI) / 180)
/** One way of resting wins when its flat area is at least this many times the other's. */
const DOMINANCE = 1.5

/**
 * Which way a part rests, from its plane faces: its flat area facing down Z (a Z-up part's base)
 * against the larger of those facing down and up Y (a Y-up part's base, or its top). Null when
 * neither clearly wins.
 */
export function restingUp(faces: readonly FaceInfo[]): UpAxis | null {
  let zDown = 0
  let yDown = 0
  let yUp = 0
  for (const f of faces) {
    if (f.kind !== "plane" || f.normal === undefined) continue
    const [, ny, nz] = f.normal
    if (-nz >= FACING) zDown += f.area
    if (-ny >= FACING) yDown += f.area
    if (ny >= FACING) yUp += f.area
  }
  const y = Math.max(yDown, yUp)
  if (y > 0 && y >= DOMINANCE * zDown) return "+Y"
  if (zDown > 0 && zDown >= DOMINANCE * y) return "+Z"
  return null
}

/**
 * The up axis a new part opens with: the one its program is known to use, else Z unless its
 * flat faces clearly rest across Y. An unclear part keeps Z, Loadpath's default; the Views menu
 * turns it any time.
 */
export function detectUp(part: {
  readonly producer: string | null
  readonly faces: readonly FaceInfo[]
}): UpAxis {
  const known = KNOWN_UP.find((k) => part.producer !== null && k.match.test(part.producer))
  if (known !== undefined) return known.up
  return restingUp(part.faces) ?? "+Z"
}
