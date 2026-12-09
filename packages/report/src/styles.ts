import { PAPER_MM, type Paper } from "./paper"

/*
 * The report's stylesheet: a print-first version of the DESIGN.md tokens. The page is the paper:
 * on screen the report sits on a desk at the paper's width; printed, the `@page` rule gives the
 * size, margins, and the running header and footer, so Chromium's PDF printer and a browser's
 * own print of the HTML file make the same pages. System fonts only: the file works offline.
 *
 * Print rules: every colour has a word or shape beside it (the verdict word, a check's result),
 * so the report reads the same in greyscale; figures, tables and table rows never split across
 * pages; headings stay with what follows them; numbers are tabular.
 */

/** Page margins in mm. Top and bottom leave room for the running header and footer. */
export const PAGE_MARGIN_MM = { top: 18, right: 16, bottom: 18, left: 16 } as const

/** What the running header and footer say on every page after the first. */
export interface RunningText {
  /** "Bracket static · L-bracket" (top left). */
  readonly title: string
  /** "Dec 2, 2026 at 9:04 AM" (top right). */
  readonly date: string
  /** "Loadpath 0.1.0 · study file 9b8e7d6c5b4a" (bottom left). */
  readonly source: string
}

/**
 * A CSS string literal of any text: everything but letters, digits and spaces is escaped by code
 * point, so a study name can never close the string or the style element.
 */
const cssString = (s: string): string =>
  `"${s.replace(/[^A-Za-z0-9 ]/g, (c) => `\\${(c.codePointAt(0) ?? 32).toString(16)} `)}"`

const M = PAGE_MARGIN_MM
/** Page margin boxes do not inherit the document's custom properties: the font is spelt out. */
const RUNNING_FONT = `Inter, "Helvetica Neue", Helvetica, Arial, sans-serif`

export const styles = (paper: Paper, running: RunningText): string => `
@page {
  size: ${paper === "A4" ? "A4" : "letter"} portrait;
  margin: ${M.top}mm ${M.right}mm ${M.bottom}mm ${M.left}mm;
  @top-left { content: ${cssString(running.title)}; font: 7.5pt/1 ${RUNNING_FONT}; color: #4b515b; vertical-align: bottom; padding-bottom: 5mm; }
  @top-right { content: ${cssString(running.date)}; font: 7.5pt/1 ${RUNNING_FONT}; color: #4b515b; vertical-align: bottom; padding-bottom: 5mm; }
  @bottom-left { content: ${cssString(running.source)}; font: 7.5pt/1 ${RUNNING_FONT}; color: #4b515b; vertical-align: top; padding-top: 5mm; }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 7.5pt/1 ${RUNNING_FONT}; color: #16181c; vertical-align: top; padding-top: 5mm; }
}
@page :first {
  @top-left { content: none; }
  @top-right { content: none; }
}

:root {
  --text: #16181c;
  --text-dim: #4b515b;
  --line: #d9dce1;
  --line-strong: #8c929b;
  --paper: #ffffff;
  --desk: #eceef1;
  --fail: #b42318;
  --agent: #5b21b6;
  --sans: "Inter Variable", Inter, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --mono: "Geist Mono", "JetBrains Mono", ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
}
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body {
  margin: 0;
  background: var(--desk);
  color: var(--text);
  font: 9.5pt/1.45 var(--sans);
  font-variant-numeric: tabular-nums;
  font-feature-settings: "cv11", "ss01";
  -webkit-font-smoothing: antialiased;
}
.page {
  width: ${PAPER_MM[paper].width}mm;
  min-height: ${PAPER_MM[paper].height}mm;
  margin: 24px auto;
  padding: ${M.top}mm ${M.right}mm ${M.bottom}mm ${M.left}mm;
  background: var(--paper);
  box-shadow: 0 1px 3px rgba(16, 18, 22, 0.08), 0 8px 24px rgba(16, 18, 22, 0.06);
}
h1, h2, h3, p, figure, dl, dd { margin: 0; }
h1 { font-size: 20pt; line-height: 1.15; font-weight: 650; letter-spacing: -0.02em; text-wrap: balance; }
h2 { font-size: 12pt; line-height: 1.3; font-weight: 600; letter-spacing: -0.01em; margin: 0 0 2.5mm; }
h3 { font-size: 10pt; font-weight: 600; margin: 4mm 0 1.5mm; }
p + p { margin-top: 1.5mm; }
p, td, li, figcaption { text-wrap: pretty; }
h2, h3 { text-wrap: balance; }
.mono, .hash { font-family: var(--mono); }
.dim { color: var(--text-dim); }
.fail { color: var(--fail); }

/* First page: the answer. */
.summary { break-after: page; }
.doc-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 6mm; padding-bottom: 3mm; border-bottom: 1.5pt solid var(--text); }
.doc-head .part { margin-top: 1mm; font-size: 10.5pt; color: var(--text-dim); }
.doc-head .logo svg { display: block; }

.doc-block { width: 100%; margin-top: 2mm; font-size: 8.5pt; line-height: 1.35; }
.doc-block th { width: 25mm; padding-block: 0.9mm; padding-inline: 0 3mm; font-weight: 400; font-size: 8.5pt; white-space: nowrap; border: 0; vertical-align: baseline; }
.doc-block td { padding-block: 0.9mm; padding-inline: 0 4mm; border: 0; vertical-align: baseline; }
.doc-block tr + tr th, .doc-block tr + tr td { border-top: 0.5pt solid var(--line); }
.doc-block .hash { font-size: 7pt; word-break: break-all; }

.verdict { margin-top: 6mm; padding: 3.5mm 0; border-top: 0.75pt solid var(--line-strong); border-bottom: 0.75pt solid var(--line-strong); }
.verdict .headline { font-size: 15pt; line-height: 1.3; font-weight: 400; letter-spacing: -0.01em; text-wrap: balance; }
.verdict .headline strong { font-weight: 650; }
.verdict .detail { margin-top: 1.5mm; }
.verdict ul { margin: 1.5mm 0 0; padding-inline-start: 4mm; }

.key { margin-top: 5mm; }
.key h2 { margin-bottom: 1mm; }
.key th { width: 48mm; font-weight: 400; }
/* Row labels of the key-value tables (document block, key results), never column headers. */
.label { color: var(--text-dim); }
.summary .hero { margin-top: 5mm; }
.summary .hero img { max-height: 88mm; }

/* Body sections. */
section { margin-top: 8mm; }
/* Prose keeps a readable measure (about 75 characters); tables use the full width. */
section > p, .verdict .detail, .verdict li, .assumptions li, .sing { max-width: 75ch; }
.appendix { break-before: page; margin-top: 0; }
.appendix + section { margin-top: 8mm; }

table { width: 100%; border-collapse: collapse; }
th, td { text-align: start; padding-block: 1.3mm; padding-inline: 0 3mm; vertical-align: baseline; border-bottom: 0.5pt solid var(--line); }
th:last-child, td:last-child { padding-inline-end: 0; }
thead th { font-size: 8pt; font-weight: 600; border-bottom: 0.75pt solid var(--line-strong); }
td.n, th.n { text-align: end; white-space: nowrap; }
tfoot td { font-weight: 550; border-bottom: 0; }
tfoot tr:first-child td { border-top: 0.75pt solid var(--line-strong); }
caption { caption-side: top; text-align: start; font-size: 8pt; color: var(--text-dim); padding-bottom: 1mm; }
.setup td:first-child { width: 30%; }
.setup td:last-child { width: 20%; }
.setup tr.suppressed td { color: var(--text-dim); }
.setup .hash { display: block; font-size: 7.5pt; color: var(--text-dim); word-break: break-all; }
.fact { white-space: nowrap; }
.checks td:first-child { width: 22mm; white-space: nowrap; font-weight: 600; }
.checks td:nth-child(2) { width: 32mm; }
.checks .mark { display: inline-block; width: 3.5mm; }
.reactions td:first-child { width: 36%; }
.tools td:first-child { width: 45%; }
.numbers td:first-child { width: 38%; }
.numbers td:nth-child(2) { white-space: nowrap; }
.history td.when { white-space: nowrap; color: var(--text-dim); }

figure img { display: block; width: auto; max-width: 100%; max-height: 100mm; margin: 0; border: 0.5pt solid var(--line); }
figcaption { margin-top: 1.5mm; font-size: 8pt; line-height: 1.4; color: var(--text-dim); }
figcaption b { color: var(--text); font-weight: 600; }
figure + figure { margin-top: 6mm; }
section > figure { margin-top: 4mm; }

.author { display: inline-flex; align-items: center; gap: 1.2mm; white-space: nowrap; }
.author svg { flex: none; }
.author.agent { color: var(--agent); }
.sing + .sing { margin-top: 1.5mm; }
.sing strong { font-weight: 600; }
.assumptions { margin: 0; padding-inline-start: 4mm; }
.assumptions li + li { margin-top: 1mm; }
.disclaimer { margin-top: 3mm; }

/* Print: nothing a reader needs is split across pages, and a heading stays with what follows. */
figure, table, tr, .verdict, .sing, li { break-inside: avoid; }
h1, h2, h3, caption { break-after: avoid; }
@media print {
  body { background: #fff; }
  .page { width: auto; min-height: 0; margin: 0; padding: 0; box-shadow: none; }
}
`
