import type { Author } from "@loadpath/contracts"
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  ImageRun,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TabStopType,
  TextRun,
  WidthType,
  convertMillimetersToTwip,
} from "docx"
import { STATUS_MARK } from "./icons"
import {
  DISCLAIMER,
  LABELS,
  NO_SINGULARITIES,
  REFUSED_RESULTS,
  type ForceCells,
  type ReportDocument,
  type ReportFigure,
  type ReportResults,
  type ReportSetupRow,
  footerParts,
  headlineText,
  verdictDetail,
} from "./model"
import { PAPER_MM, PAPER_TWIPS, type Paper } from "./paper"

/*
 * The report as a Word document, written from the same model as the HTML: no sentence or number is
 * made here. Sections are real Word headings (Heading 1 the study, Heading 2 each section), so
 * Word's navigation pane and an inserted table of contents work. The checks, key results,
 * reactions, setup and history are Word tables whose rows never split across pages; small tables
 * are kept on one page. Pictures are embedded at full resolution and drawn at print size.
 */

const INK = "16181C"
const DIM = "5A606A"
const FAIL = "C42B2B"
const AGENT = "6D28D9"
const LINE = "E2E5E9"
const LINE_STRONG = "CDD1D7"
const SANS = "Arial"
const MONO = "Consolas"

/** Page margins in mm: as the PDF's, a little wider at the sides for Word's default look. */
const MARGIN_MM = { top: 14, right: 16, bottom: 16, left: 16 }

/** Word sizes images in pixels at 96 to the inch. */
const PX_PER_MM = 96 / 25.4
/** The tallest the headline picture is drawn, as in the HTML (98 mm). */
const HERO_MAX_MM = 98

// ---------------------------------------------------------------------------------------------
// Text

interface Run {
  readonly text: string
  readonly bold?: boolean
  readonly color?: string
  readonly mono?: boolean
  readonly size?: number
}

const run = (r: Run | string): TextRun => {
  const o: Run = typeof r === "string" ? { text: r } : r
  // The font on every run, not only the document default: some readers (macOS, Pages) skip it.
  return new TextRun({
    text: o.text,
    font: o.mono === true ? MONO : SANS,
    ...(o.bold === true ? { bold: true } : {}),
    ...(o.color === undefined ? {} : { color: o.color }),
    ...(o.size === undefined ? {} : { size: o.size }),
  })
}

const para = (
  runs: readonly (Run | string)[],
  options: { readonly align?: "right" | "center"; readonly after?: number } = {},
): Paragraph =>
  new Paragraph({
    children: runs.map(run),
    ...(options.align === undefined
      ? {}
      : { alignment: options.align === "right" ? AlignmentType.RIGHT : AlignmentType.CENTER }),
    spacing: { after: options.after ?? 0 },
  })

const heading = (text: string, level: "1" | "2" | "3"): Paragraph =>
  new Paragraph({
    text,
    heading:
      level === "1"
        ? HeadingLevel.HEADING_1
        : level === "2"
          ? HeadingLevel.HEADING_2
          : HeadingLevel.HEADING_3,
    keepNext: true,
  })

const authorRuns = (a: Author | null): Run[] =>
  a === null
    ? [{ text: LABELS.defaultAuthor, color: DIM }]
    : a.kind === "agent"
      ? [
          { text: a.name, bold: true, color: AGENT },
          { text: " (agent)", color: AGENT },
        ]
      : [{ text: a.name, bold: true }]

// ---------------------------------------------------------------------------------------------
// Tables

const NONE = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" } as const
const HAIRLINE = { style: BorderStyle.SINGLE, size: 4, color: LINE } as const

interface Cell {
  readonly runs: readonly (Run | string)[]
  readonly align?: "right"
}

interface Grid {
  /** Column widths as fractions of the text width; they add up to 1. */
  readonly columns: readonly number[]
  readonly header: readonly Cell[] | null
  readonly rows: readonly (readonly Cell[])[]
  /** Rows under a strong rule, after the body (the reactions' sum and applied loads). */
  readonly totals?: readonly (readonly Cell[])[]
}

const cell = (c: Cell, width: number, extra: { bold?: boolean; topRule?: boolean } = {}) =>
  new TableCell({
    width: { size: width, type: WidthType.DXA },
    margins: { top: 50, bottom: 50, left: 90, right: 90 },
    ...(extra.topRule === true
      ? { borders: { top: { style: BorderStyle.SINGLE, size: 6, color: LINE_STRONG } } }
      : {}),
    children: [
      new Paragraph({
        children: c.runs.map((r) =>
          run(typeof r === "string" ? { text: r, bold: extra.bold === true } : r),
        ),
        ...(c.align === "right" ? { alignment: AlignmentType.RIGHT } : {}),
      }),
    ],
  })

/**
 * A Word table with hairline rules between rows, as the HTML draws them. No row splits across
 * pages, the header repeats, and a table of up to `KEEP_TOGETHER` rows stays on one page.
 */
const KEEP_TOGETHER = 16

const table = (g: Grid, textWidth: number): Table => {
  const widths = g.columns.map((f) => Math.round(f * textWidth))
  const all = [...(g.header === null ? [] : [g.header]), ...g.rows, ...(g.totals ?? [])]
  const together = all.length <= KEEP_TOGETHER
  const last = all.length - 1
  let index = 0
  const row = (cells: readonly Cell[], kind: "header" | "body" | "total", first = false) => {
    const keepNext = together && index++ < last
    return new TableRow({
      cantSplit: true,
      ...(kind === "header" ? { tableHeader: true } : {}),
      ...(keepNext ? { keepNext: true } : {}),
      children: cells.map((c, i) =>
        cell(c, widths[i] ?? 0, { bold: kind === "header", topRule: kind === "total" && first }),
      ),
    })
  }
  return new Table({
    width: { size: textWidth, type: WidthType.DXA },
    columnWidths: widths,
    layout: TableLayoutType.FIXED,
    borders: {
      top: NONE,
      left: NONE,
      right: NONE,
      insideVertical: NONE,
      bottom: HAIRLINE,
      insideHorizontal: HAIRLINE,
    },
    rows: [
      ...(g.header === null ? [] : [row(g.header, "header")]),
      ...g.rows.map((r) => row(r, "body")),
      ...(g.totals ?? []).map((r, i) => row(r, "total", i === 0)),
    ],
  })
}

const head = (labels: readonly string[], right: (i: number) => boolean = () => false): Cell[] =>
  labels.map((l, i) => (right(i) ? { runs: [l], align: "right" } : { runs: [l] }))

// ---------------------------------------------------------------------------------------------
// Pictures

/** A PNG's pixel size, from its IHDR chunk (bytes 16 to 23, big-endian). */
const pngSize = (b: Uint8Array): { width: number; height: number } => {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/** The figure drawn to fit `maxW` × `maxH` pixels (96 dpi), with its caption under it. */
const figure = (f: ReportFigure, maxW: number, maxH: number, center: boolean): Paragraph[] => {
  const { width, height } = pngSize(f.bytes)
  const scale = Math.min(maxW / width, maxH / height)
  const align = center ? { alignment: AlignmentType.CENTER } : {}
  return [
    new Paragraph({
      keepNext: true,
      ...align,
      children: [
        new ImageRun({
          type: "png",
          data: f.bytes,
          transformation: { width: Math.round(width * scale), height: Math.round(height * scale) },
          altText: { name: f.key, title: f.caption, description: f.caption },
        }),
      ],
    }),
    new Paragraph({
      ...align,
      spacing: { before: 60, after: 200 },
      children: [run({ text: f.caption, color: DIM, size: 18 })],
    }),
  ]
}

/** The other pictures two to a row, in a borderless table, as the HTML's grid. */
const figureGrid = (figures: readonly ReportFigure[], textWidth: number): Table | null => {
  if (figures.length === 0) return null
  const half = Math.floor(textWidth / 2)
  // Twips to pixels at 96 dpi (15 twips a pixel), less the cell's padding.
  const px = (half - 120) / 15
  const pairs: ReportFigure[][] = []
  figures.forEach((f, i) => {
    if (i % 2 === 0) pairs.push([f])
    else pairs[pairs.length - 1]?.push(f)
  })
  return new Table({
    width: { size: half * 2, type: WidthType.DXA },
    columnWidths: [half, half],
    layout: TableLayoutType.FIXED,
    borders: {
      top: NONE,
      bottom: NONE,
      left: NONE,
      right: NONE,
      insideHorizontal: NONE,
      insideVertical: NONE,
    },
    rows: pairs.map(
      (pair) =>
        new TableRow({
          cantSplit: true,
          children: [0, 1].map(
            (i) =>
              new TableCell({
                width: { size: half, type: WidthType.DXA },
                margins: { left: 60, right: 60 },
                children:
                  pair[i] === undefined ? [new Paragraph("")] : figure(pair[i], px, px, false),
              }),
          ),
        }),
    ),
  })
}

// ---------------------------------------------------------------------------------------------
// Sections

const MARK_COLOR = { pass: INK, warn: DIM, fail: FAIL } as const

function verdict(r: ReportResults): Paragraph[] {
  const h = r.verdict.headline
  return [
    new Paragraph({
      spacing: { before: 240, after: 80 },
      children: [
        ...(h.word === null
          ? []
          : [run({ text: h.word, bold: true, size: 30, ...(h.failed ? { color: FAIL } : {}) })]),
        run({ text: h.rest, size: 30 }),
      ],
    }),
    para([{ text: verdictDetail(r.verdict), color: DIM }], { after: 80 }),
    ...r.verdict.notes.map((n) => para([{ text: n, color: DIM }], { after: 40 })),
  ]
}

const checks = (r: ReportResults, w: number): (Paragraph | Table)[] => [
  heading(LABELS.checks, "2"),
  table(
    {
      columns: [0.05, 0.2, 0.75],
      header: null,
      rows: r.checks.map((c) => [
        { runs: [{ text: STATUS_MARK[c.status], bold: true, color: MARK_COLOR[c.status] }] },
        { runs: [{ text: c.label, color: DIM }] },
        { runs: [c.text] },
      ]),
    },
    w,
  ),
]

const forceCells = (v: ForceCells): Cell[] => v.map((x) => ({ runs: [x], align: "right" }))

function keyResults(r: ReportResults, w: number): (Paragraph | Table)[] {
  if (r.keyResults === "refused" || r.reactions === null)
    return [heading(LABELS.keyResults, "2"), para([REFUSED_RESULTS])]
  const t = r.reactions
  return [
    heading(LABELS.keyResults, "2"),
    table(
      {
        columns: [0.3, 0.7],
        header: null,
        rows: r.keyResults.map((k) => [
          { runs: [{ text: k.quantity, color: DIM }] },
          { runs: [k.line] },
        ]),
      },
      w,
    ),
    heading(LABELS.reactions, "3"),
    table(
      {
        columns: [0.36, 0.16, 0.16, 0.16, 0.16],
        header: head(LABELS.reactionColumns, (i) => i > 0),
        rows: t.rows.map((x) => [{ runs: [x.name] }, ...forceCells(x.cells)]),
        totals: [
          [{ runs: [LABELS.sumOfReactions] }, ...forceCells(t.sum)],
          [{ runs: [LABELS.appliedLoads] }, ...forceCells(t.applied)],
        ],
      },
      w,
    ),
  ]
}

const setupDetailRuns = (r: ReportSetupRow): Run[] => {
  const dim = r.suppressed ? { color: DIM } : {}
  return [
    ...(r.details === "" ? [] : [{ text: r.details, ...dim }]),
    ...(r.facts.length > 0
      ? [{ text: `${r.details === "" ? "" : " "}${r.facts.join(" · ")}`, ...dim }]
      : []),
    ...(r.note === null ? [] : [{ text: ` ${r.note}`, ...dim }]),
    ...(r.hash === null ? [] : [{ text: ` ${r.hash}`, mono: true, color: DIM, size: 16 }]),
  ]
}

const setup = (rows: readonly ReportSetupRow[], w: number): (Paragraph | Table)[] => [
  heading(LABELS.setup, "2"),
  table(
    {
      columns: [0.24, 0.55, 0.21],
      header: head(LABELS.setupColumns),
      rows: rows.map((r) => [
        { runs: [r.suppressed ? { text: r.item, color: DIM } : r.item] },
        { runs: setupDetailRuns(r) },
        { runs: authorRuns(r.by) },
      ]),
    },
    w,
  ),
]

function singularities(r: ReportResults): Paragraph[] {
  if (r.singularities === null) return []
  return [
    heading(LABELS.singularities, "2"),
    ...(r.singularities.length === 0
      ? [para([NO_SINGULARITIES])]
      : r.singularities.map((x) =>
          para([{ text: x.place, bold: true }, `: ${x.text}`], { after: 80 }),
        )),
  ]
}

function meshStudy(r: ReportResults, w: number): (Paragraph | Table)[] {
  const study = r.meshStudy
  if (study === null) return []
  const columns = study.columns.map(() => 1 / study.columns.length)
  return [
    heading(LABELS.meshStudy, "2"),
    para([study.sentence], { after: 80 }),
    ...(study.rows.length === 0
      ? []
      : [
          table(
            {
              columns,
              header: head(study.columns),
              rows: study.rows.map((row) => row.map((c) => ({ runs: [c] }))),
            },
            w,
          ),
        ]),
  ]
}

function toolchain(r: ReportResults): Paragraph[] {
  return [heading(LABELS.toolchain, "2"), para([r.toolchain.join(" · ")])]
}

function history(h: ReportDocument["history"], w: number): (Paragraph | Table)[] {
  if (h.rows.length === 0) return []
  return [
    heading(LABELS.history, "2"),
    ...(h.earlier === null ? [] : [para([h.earlier], { after: 80 })]),
    table(
      {
        columns: [0.24, 0.18, 0.58],
        header: head(LABELS.historyColumns),
        rows: h.rows.map((r) => [
          { runs: [{ text: r.time, color: DIM }] },
          { runs: r.author === null ? [] : authorRuns(r.author) },
          { runs: [r.text] },
        ]),
      },
      w,
    ),
  ]
}

function notes(n: ReportDocument["notes"], w: number): (Paragraph | Table)[] {
  if (n.length === 0) return []
  return [
    heading(LABELS.notes, "2"),
    table(
      {
        columns: [0.3, 0.52, 0.18],
        header: head(LABELS.notesColumns),
        rows: n.map((r) => [
          { runs: [r.where] },
          {
            runs: [
              r.text,
              ...r.replies.map((x) => ({ text: ` ${x.author.name}: ${x.text}`, color: DIM })),
            ],
          },
          { runs: authorRuns(r.by) },
        ]),
      },
      w,
    ),
  ]
}

function closing(f: ReportDocument["footer"]): Paragraph[] {
  const parts = f === null ? null : footerParts(f)
  return [
    new Paragraph({
      spacing: { before: 320, after: 80 },
      border: { top: { style: BorderStyle.SINGLE, size: 6, color: LINE_STRONG, space: 6 } },
      children: [run({ text: DISCLAIMER, color: DIM, size: 18 })],
    }),
    ...(parts === null
      ? []
      : [
          para([
            { text: parts[0], color: DIM, size: 16 },
            { text: `   ${parts[1]}`, mono: true, color: DIM, size: 15 },
          ]),
        ]),
  ]
}

// ---------------------------------------------------------------------------------------------

/** The report as .docx bytes on `paper`: the verdict first, then the numbers, pictures and setup. */
export async function toDocx(m: ReportDocument, paper: Paper): Promise<Uint8Array> {
  const size = PAPER_MM[paper]
  const textWidth = convertMillimetersToTwip(size.width - MARGIN_MM.left - MARGIN_MM.right)
  const textWidthPx = (size.width - MARGIN_MM.left - MARGIN_MM.right) * PX_PER_MM
  const r = m.results
  const others = figureGrid(m.images.rest, textWidth)
  const doc = new Document({
    creator: "Loadpath",
    title: `${m.header.title}: ${m.header.part} report`,
    description: r === null ? m.header.sub : headlineText(r.verdict.headline),
    styles: {
      default: {
        document: { run: { font: SANS, size: 20, color: INK } },
        heading1: {
          run: { font: SANS, size: 36, bold: true, color: INK },
          paragraph: { spacing: { after: 60 } },
        },
        heading2: {
          run: { font: SANS, size: 24, bold: true, color: INK },
          paragraph: { spacing: { before: 320, after: 100 } },
        },
        heading3: {
          run: { font: SANS, size: 21, bold: true, color: INK },
          paragraph: { spacing: { before: 200, after: 80 } },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: PAPER_TWIPS[paper],
            margin: {
              top: convertMillimetersToTwip(MARGIN_MM.top),
              right: convertMillimetersToTwip(MARGIN_MM.right),
              bottom: convertMillimetersToTwip(MARGIN_MM.bottom),
              left: convertMillimetersToTwip(MARGIN_MM.left),
            },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                children: [
                  run({ text: `${m.header.title} · ${m.header.part}`, color: DIM, size: 16 }),
                  new TextRun({ text: "\t", size: 16 }),
                  new TextRun({
                    children: ["Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES],
                    font: SANS,
                    color: DIM,
                    size: 16,
                  }),
                ],
                tabStops: [{ type: TabStopType.RIGHT, position: textWidth }],
              }),
            ],
          }),
        },
        children: [
          heading(m.header.title, "1"),
          para([{ text: m.header.sub, color: DIM }]),
          para([{ text: `${m.header.generated} · ${LABELS.analysis}`, color: DIM }]),
          ...(r === null
            ? []
            : [...verdict(r), ...checks(r, textWidth), ...keyResults(r, textWidth)]),
          ...(m.images.hero === null
            ? []
            : [
                new Paragraph({ spacing: { before: 240 }, children: [] }),
                ...figure(m.images.hero, textWidthPx, HERO_MAX_MM * PX_PER_MM, true),
              ]),
          ...(others === null ? [] : [others]),
          ...setup(m.setup, textWidth),
          ...(r === null ? [] : singularities(r)),
          ...(r === null ? [] : meshStudy(r, textWidth)),
          ...(r === null ? [] : toolchain(r)),
          ...notes(m.notes, textWidth),
          ...history(m.history, textWidth),
          ...closing(m.footer),
        ],
      },
    ],
  })
  return new Uint8Array(await Packer.toArrayBuffer(doc))
}
