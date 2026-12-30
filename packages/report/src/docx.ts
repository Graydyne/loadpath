import { type Author, unitRatio, authorName } from "@loadpath/contracts"
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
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
  NO_DEVIATIONS,
  NO_SINGULARITIES,
  REFUSED_RESULTS,
  STATUS_WORD,
  type ForceCells,
  type ReportDocument,
  type ReportFigure,
  type ReportResults,
  type ReportSetupRow,
  type ReportTable,
  headlineText,
  verdictDetail,
} from "./model"
import { PAPER_MM, PAPER_TWIPS, type Paper } from "./paper"
import { PAGE_MARGIN_MM } from "./styles"

/*
 * The report as a Word document, written from the same model and in the same order as the HTML:
 * no sentence or number is made here. The first page answers the question, the body follows on a
 * new page, the appendix on another. Sections are real Word headings (Heading 1 the study,
 * Heading 2 each section), so Word's navigation pane and an inserted table of contents work.
 * Tables keep their rows whole and small tables on one page; pictures are embedded at full
 * resolution, drawn at print size and numbered.
 */

const INK = "16181C"
const DIM = "5A606A"
const FAIL = "C42B2B"
const AGENT = "6D28D9"
const LINE = "E2E5E9"
const LINE_STRONG = "CDD1D7"
const SANS = "Arial"
const MONO = "Consolas"

/** Page margins in mm: the PDF's. */
const MARGIN_MM = PAGE_MARGIN_MM

/** Word sizes images in pixels at 96 to the inch. */
const PX_PER_MM = 96 / unitRatio("length", "in", "mm")
/** The tallest a picture is drawn, as in the HTML (100 mm). */
const FIGURE_MAX_MM = 100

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

const heading = (text: string, level: "1" | "2" | "3", newPage = false): Paragraph =>
  new Paragraph({
    text,
    heading:
      level === "1"
        ? HeadingLevel.HEADING_1
        : level === "2"
          ? HeadingLevel.HEADING_2
          : HeadingLevel.HEADING_3,
    keepNext: true,
    ...(newPage ? { pageBreakBefore: true } : {}),
  })

const authorRuns = (a: Author | null): Run[] =>
  a === null
    ? [{ text: LABELS.defaultAuthor, color: DIM }]
    : a.kind === "agent"
      ? [
          { text: a.name, bold: true, color: AGENT },
          { text: " (agent)", color: AGENT },
        ]
      : [{ text: authorName(a), bold: true }]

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
      spacing: { before: 60, after: 200 },
      children: [
        run({ text: `Figure ${f.number}. `, bold: true, size: 16 }),
        run({ text: f.caption, color: DIM, size: 16 }),
      ],
    }),
  ]
}

// ---------------------------------------------------------------------------------------------
// First page

type Block = Paragraph | Table

const MARK_COLOR = { pass: INK, warn: INK, fail: FAIL } as const

/** Short fields two to a row, fingerprints each across the full width, as the HTML's block. */
function documentBlock(m: ReportDocument, w: number): Table {
  const short = m.document.filter((f) => !f.code)
  const rows: Cell[][] = []
  for (let i = 0; i < short.length; i += 2) {
    const a = short[i]
    const b = short[i + 1]
    rows.push([
      { runs: [a === undefined ? "" : { text: a.label, color: DIM, size: 17 }] },
      { runs: [a === undefined ? "" : { text: a.value, size: 17 }] },
      { runs: [b === undefined ? "" : { text: b.label, color: DIM, size: 17 }] },
      { runs: [b === undefined ? "" : { text: b.value, size: 17 }] },
    ])
  }
  for (const f of m.document.filter((x) => x.code))
    rows.push([
      { runs: [{ text: f.label, color: DIM, size: 17 }] },
      { runs: [{ text: f.value, mono: true, size: 15 }] },
      { runs: [""] },
      { runs: [""] },
    ])
  return table({ columns: [0.16, 0.34, 0.16, 0.34], header: null, rows }, w)
}

function verdict(r: ReportResults): Paragraph[] {
  const h = r.verdict.headline
  const rule = { style: BorderStyle.SINGLE, size: 6, color: LINE_STRONG, space: 8 } as const
  return [
    new Paragraph({
      spacing: { before: 360, after: 80 },
      border: { top: rule },
      children: [
        ...(h.word === null
          ? []
          : [run({ text: h.word, bold: true, size: 30, ...(h.failed ? { color: FAIL } : {}) })]),
        run({ text: h.rest, size: 30 }),
      ],
    }),
    new Paragraph({
      spacing: { after: 80 },
      ...(r.verdict.notes.length === 0 ? { border: { bottom: rule } } : {}),
      children: [run(verdictDetail(r.verdict))],
    }),
    ...r.verdict.notes.map(
      (n, i) =>
        new Paragraph({
          spacing: { after: 40 },
          ...(i === r.verdict.notes.length - 1 ? { border: { bottom: rule } } : {}),
          children: [run(n)],
        }),
    ),
  ]
}

function keyResults(r: ReportResults, w: number): Block[] {
  return [
    heading(LABELS.keyResults, "2"),
    r.keyResults === "refused"
      ? para([REFUSED_RESULTS])
      : table(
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
  ]
}

// ---------------------------------------------------------------------------------------------
// Body

const setupDetailRuns = (r: ReportSetupRow): Run[] => {
  const dim = r.suppressed ? { color: DIM } : {}
  return [
    ...(r.details === "" ? [] : [{ text: r.details, ...dim }]),
    ...(r.facts.length > 0
      ? [{ text: `${r.details === "" ? "" : " "}${r.facts.join(" · ")}`, ...dim }]
      : []),
    ...(r.note === null ? [] : [{ text: ` ${r.note}`, ...dim }]),
    ...(r.hash === null ? [] : [{ text: ` ${r.hash}`, mono: true, color: DIM, size: 15 }]),
  ]
}

const setupTable = (rows: readonly ReportSetupRow[], w: number): Table =>
  table(
    {
      columns: [0.28, 0.52, 0.2],
      header: head(LABELS.setupColumns),
      rows: rows.map((r) => [
        { runs: [r.suppressed ? { text: r.item, color: DIM } : r.item] },
        { runs: setupDetailRuns(r) },
        { runs: authorRuns(r.by) },
      ]),
    },
    w,
  )

/** A model table with equal columns; numeric ones (all but the first) right-aligned when asked. */
const plainTable = (t: ReportTable, w: number, numeric: boolean): Table => {
  const right = (i: number) => numeric && i > 0
  return table(
    {
      columns: t.columns.map(() => 1 / t.columns.length),
      header: head(t.columns, right),
      rows: t.rows.map((row) =>
        row.map((c, i): Cell => (right(i) ? { runs: [c], align: "right" } : { runs: [c] })),
      ),
    },
    w,
  )
}

const forceCells = (v: ForceCells): Cell[] => v.map((x) => ({ runs: [x], align: "right" }))

function results(m: ReportDocument, r: ReportResults, w: number, px: number): Block[] {
  const t = r.reactions
  const body: Block[] = [
    ...m.images.results.flatMap((f) => figure(f, px, FIGURE_MAX_MM * PX_PER_MM, true)),
    ...(t === null
      ? []
      : [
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
        ]),
    ...(r.singularities === null
      ? []
      : [
          heading(LABELS.singularities, "3"),
          ...(r.singularities.length === 0
            ? [para([NO_SINGULARITIES])]
            : r.singularities.map((x) =>
                para([{ text: x.place, bold: true }, `: ${x.text}`], { after: 80 }),
              )),
        ]),
  ]
  return body.length === 0 ? [] : [heading(LABELS.results, "2"), ...body]
}

const checks = (r: ReportResults, w: number): Block[] => [
  heading(LABELS.checks, "2"),
  table(
    {
      columns: [0.15, 0.2, 0.65],
      header: head(LABELS.checkColumns),
      rows: r.checks.map((c) => [
        {
          runs: [
            {
              text: `${STATUS_MARK[c.status]} ${STATUS_WORD[c.status]}`,
              bold: true,
              color: MARK_COLOR[c.status],
            },
          ],
        },
        { runs: [c.label] },
        { runs: [c.text] },
      ]),
    },
    w,
  ),
]

function meshStudy(r: ReportResults, w: number): Block[] {
  const study = r.meshStudy
  if (study === null) return []
  return [
    heading(LABELS.meshStudy, "2"),
    para([study.sentence], { after: 80 }),
    ...(study.rows.length === 0 ? [] : [plainTable(study, w, true)]),
  ]
}

const standards = (s: ReportDocument["standards"]): Paragraph[] =>
  s === null
    ? []
    : [
        heading(LABELS.standards, "2"),
        para([s.sentence], { after: 80 }),
        ...(s.deviations.length === 0 ? [NO_DEVIATIONS] : s.deviations).map((x) =>
          para([x], { after: 80 }),
        ),
      ]

const warnings = (w: readonly string[]): Paragraph[] =>
  w.length === 0 ? [] : [heading(LABELS.warnings, "2"), ...w.map((x) => para([x], { after: 80 }))]

function notes(n: ReportDocument["notes"], w: number): Block[] {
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
              ...r.replies.map((x) => ({
                text: ` ${authorName(x.author)}: ${x.text}`,
                color: DIM,
              })),
            ],
          },
          { runs: authorRuns(r.by) },
        ]),
      },
      w,
    ),
  ]
}

const assumptions = (r: ReportResults | null): Paragraph[] => [
  heading(LABELS.assumptions, "2"),
  ...(r?.assumptions ?? []).map(
    (a) => new Paragraph({ bullet: { level: 0 }, spacing: { after: 60 }, children: [run(a)] }),
  ),
  para([DISCLAIMER], { after: 80 }),
]

// ---------------------------------------------------------------------------------------------
// Appendix

function appendixTools(m: ReportDocument, r: ReportResults | null, w: number): Block[] {
  return [
    heading(LABELS.appendixTools, "2", true),
    table(
      {
        columns: [0.4, 0.6],
        header: head(LABELS.toolColumns),
        rows: [
          ...(r?.toolchainRows ?? []).map((t) => [{ runs: [t.label] }, { runs: [t.value] }]),
          ...m.document
            .filter((f) => f.code)
            .map((f) => [{ runs: [f.label] }, { runs: [{ text: f.value, mono: true, size: 15 }] }]),
        ],
      },
      w,
    ),
  ]
}

const appendixNumbers = (r: ReportResults, w: number): Block[] =>
  r.numbers.rows.length === 0
    ? []
    : [heading(LABELS.appendixNumbers, "2"), plainTable(r.numbers, w, false)]

function history(h: ReportDocument["history"], w: number): Block[] {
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

// ---------------------------------------------------------------------------------------------

/** One line at the page's edge: `left`, then `right` against the right margin. */
const edgeLine = (left: readonly TextRun[], right: readonly TextRun[], width: number) =>
  new Paragraph({
    children: [...left, new TextRun({ text: "\t", size: 15 }), ...right],
    tabStops: [{ type: TabStopType.RIGHT, position: width }],
  })

const small = (text: string, color = DIM) => new TextRun({ text, font: SANS, color, size: 15 })

/** The report as .docx bytes on `paper`, in the HTML's order (see toHtml). */
export async function toDocx(m: ReportDocument, paper: Paper): Promise<Uint8Array> {
  const size = PAPER_MM[paper]
  const textWidth = convertMillimetersToTwip(size.width - MARGIN_MM.left - MARGIN_MM.right)
  const textWidthPx = (size.width - MARGIN_MM.left - MARGIN_MM.right) * PX_PER_MM
  const r = m.results
  // A refused run has no numbers: its checks lead on the first page, as in the HTML.
  const checksFirst = r !== null && r.keyResults === "refused"
  const source =
    m.footer === null
      ? "Loadpath"
      : `Loadpath ${m.footer.loadpathVersion} · study file sha256 ${m.footer.studyFileSha256.slice(0, 12)}`
  const pageNumber = new TextRun({
    children: ["Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES],
    font: SANS,
    color: INK,
    size: 15,
  })
  const footer = () =>
    new Footer({ children: [edgeLine([small(source)], [pageNumber], textWidth)] })
  const doc = new Document({
    creator: "Loadpath",
    title: `${m.header.title}: ${m.header.part} report`,
    description: r === null ? m.header.sub : headlineText(r.verdict.headline),
    styles: {
      default: {
        document: { run: { font: SANS, size: 19, color: INK } },
        heading1: {
          run: { font: SANS, size: 40, bold: true, color: INK },
          paragraph: { spacing: { after: 40 } },
        },
        heading2: {
          run: { font: SANS, size: 24, bold: true, color: INK },
          paragraph: { spacing: { before: 360, after: 120 } },
        },
        heading3: {
          run: { font: SANS, size: 20, bold: true, color: INK },
          paragraph: { spacing: { before: 200, after: 80 } },
        },
      },
    },
    sections: [
      {
        properties: {
          titlePage: true,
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
        headers: {
          first: new Header({ children: [] }),
          default: new Header({
            children: [
              edgeLine(
                [small(`${m.header.title} · ${m.header.part}`)],
                [small(m.header.generated)],
                textWidth,
              ),
            ],
          }),
        },
        footers: { first: footer(), default: footer() },
        children: [
          heading(m.header.title, "1"),
          new Paragraph({
            spacing: { after: 120 },
            border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: INK, space: 6 } },
            children: [run({ text: m.header.sub, color: DIM, size: 21 })],
          }),
          documentBlock(m, textWidth),
          ...(r === null ? [] : [...verdict(r), ...keyResults(r, textWidth)]),
          ...(m.images.hero === null
            ? []
            : [
                new Paragraph({ spacing: { before: 200 }, children: [] }),
                ...figure(m.images.hero, textWidthPx, FIGURE_MAX_MM * PX_PER_MM, true),
              ]),
          ...(checksFirst ? checks(r, textWidth) : []),
          heading(LABELS.setup, "2", true),
          setupTable(m.setup, textWidth),
          ...(m.images.setup === null
            ? []
            : [
                new Paragraph({ spacing: { before: 200 }, children: [] }),
                ...figure(m.images.setup, textWidthPx, FIGURE_MAX_MM * PX_PER_MM, true),
              ]),
          heading(LABELS.mesh, "2"),
          setupTable(m.mesh, textWidth),
          ...(r === null
            ? []
            : [
                ...results(m, r, textWidth, textWidthPx),
                ...(checksFirst ? [] : checks(r, textWidth)),
                ...meshStudy(r, textWidth),
              ]),
          ...standards(m.standards),
          ...warnings(m.warnings),
          ...notes(m.notes, textWidth),
          ...assumptions(r),
          ...appendixTools(m, r, textWidth),
          ...(r === null ? [] : appendixNumbers(r, textWidth)),
          ...history(m.history, textWidth),
        ],
      },
    ],
  })
  return new Uint8Array(await Packer.toArrayBuffer(doc))
}
