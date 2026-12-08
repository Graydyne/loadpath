import { ITEM_KINDS } from "@loadpath/contracts"

/*
 * Words a person reads: the place on the part ("the 8 bolt holes around the large bore"), the
 * name someone gave an item, a value as typed. Never an id a command uses: a named set
 * ("holes.root"), a geometry handle ("hole1", "face.top"), a face id ("f12"), an item id
 * ("load-1") or an item's numbered label ("Fixed-2").
 *
 * History sentences take PlainText, so the compiler refuses a raw id where words belong. Only
 * the module that turns study values into words (packages/study/src/describe.ts) makes it, and
 * places.ts makes PlaceName, which is PlainText too; test/plain-text-makers.test.ts keeps it so.
 */

declare const plainBrand: unique symbol
/** Text a person reads, made only from words, never from an id. */
export type PlainText = string & { readonly [plainBrand]: true }

/** Mark words as plain: words, never an id. Only describe.ts calls it (test/plain-text-makers.test.ts). */
export const plainText = (words: string): PlainText =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the brand's one maker
  words as PlainText

/** The ids a study knows by name, so they can be found in text. */
export interface KnownIds {
  /** Names of named sets: "holes.mount". */
  readonly sets: readonly string[]
  /** Geometry handles: "hole1", "face.top", "faces.+X", "bolts1". */
  readonly handles: readonly string[]
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** "holes.mount", "holes.mount[*]", "holes.mount[0]" as a whole token, not inside other words. */
const nameToken = (name: string) =>
  new RegExp(`(?<![\\w.+-])${escape(name)}(?:\\[[^\\]]*\\])?(?![\\w.+-])`)

const ALWAYS: readonly RegExp[] = [
  // A face or edge id: "f12", "e3".
  /\b[fe]\d+\b/,
  // An item id: "load-1", "support-2".
  new RegExp(`\\b(?:${ITEM_KINDS.join("|")})-\\d+\\b`),
  // An item's numbered label: "Fixed-2", "Mesh Control-1", "Roller/Slider-2" (its last word).
  /\b[A-Z][a-z]+-\d+\b/,
  // A selector expression or a member index: ">Z[-2]", "[*]".
  /[<>][+-]?[XYZ]\b|\[\*\]/,
  // An object spelt into text.
  /\{"|\[object /,
]

/** Every raw id in `text`, as found: empty when it reads in plain words. */
export const rawIdsIn = (text: string, known: KnownIds): readonly string[] => [
  ...ALWAYS.flatMap((re) => re.exec(text)?.[0] ?? []),
  ...[...known.sets, ...known.handles].filter((name) => nameToken(name).test(text)),
]
