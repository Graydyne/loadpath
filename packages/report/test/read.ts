import { strFromU8, unzipSync } from "fflate"

/*
 * Read exported files back as a reader would: the words each format shows, so tests compare
 * formats by what they say, not by how they are built.
 */

/** Every file in a .docx (a zip), by path. */
export const docxParts = (bytes: Uint8Array): Record<string, Uint8Array> => unzipSync(bytes)

/** The Word document's main XML. */
export const docxXml = (bytes: Uint8Array, part = "word/document.xml"): string => {
  const file = docxParts(bytes)[part]
  if (file === undefined) throw new Error(`The .docx has no ${part}.`)
  return strFromU8(file)
}

const unescape = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")

/** The text of each paragraph (<w:p>), in document order, its runs joined. */
export const docxParagraphs = (xml: string): string[] =>
  [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((p) =>
    [...p[0].matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((t) => unescape(t[1] ?? "")).join(""),
  )

/** The visible text of an HTML report, tags and styles removed. */
export const htmlText = (html: string): string =>
  html
    .replace(/<style>[\s\S]*?<\/style>/, "")
    .replace(/<svg[\s\S]*?<\/svg>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")

const squash = (s: string) => s.replace(/\s+/g, "")

/**
 * Facts the text does not carry. Line breaks, table cells and wrapped hashes put whitespace where
 * the fact has none (or none where it has some), so both sides are compared without it.
 */
export const missingFacts = (text: string, facts: readonly string[]): string[] => {
  const all = squash(text)
  return facts.filter((f) => !all.includes(squash(f)))
}

/**
 * Selector syntax a report must never show (AGENTS.md: plain words, never ids): a member index or
 * wildcard ("holes.mount[*]", "[2]"), a geometry handle ("face.top", "holes.mount"), a feature
 * handle ("hole1", "bolts2") or a face id ("f12"). Each match, in order.
 */
export const selectorSyntax = (text: string): string[] =>
  [
    ...text.matchAll(
      /\[(?:\*|-?\d+)\]|\b(?:faces?|edges?|holes?|bosses|bolts|pockets?)\.[\w+-]+|\b(?:hole|boss|bolts|row|pocket)\d+\b|\bf\d+\b/g,
    ),
  ].map((m) => m[0])
