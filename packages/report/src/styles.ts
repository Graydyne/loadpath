import { PAGE_MARGIN_MM as M } from "./pdf-page"

/** Light, print-first version of the DESIGN.md tokens. System fonts only: the file works offline. */
export const STYLES = `
:root {
  --text: #16181c;
  --text-dim: #5a606a;
  --text-faint: #868c96;
  --line: #e2e5e9;
  --line-strong: #cdd1d7;
  --paper: #ffffff;
  --desk: #eceef1;
  --raised: #f6f7f9;
  --accent: #2f6fe0;
  --fail: #c42b2b;
  --agent: #6d28d9;
  --sans: "Inter Variable", Inter, "Geist", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --mono: "Geist Mono", "JetBrains Mono", ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
}
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; background: var(--desk); color: var(--text); font: 12.5px/1.5 var(--sans); font-feature-settings: "cv11", "ss01"; -webkit-font-smoothing: antialiased; }
.page { width: 210mm; margin: 24px auto; padding: 13mm 14mm 11mm; background: var(--paper); box-shadow: 0 1px 3px rgba(16, 18, 22, 0.08), 0 8px 24px rgba(16, 18, 22, 0.06); }
h1, h2, h3, p { margin: 0; }
h1 { font-size: 21px; line-height: 1.2; font-weight: 650; letter-spacing: -0.01em; }
h2 { font-size: 14px; font-weight: 600; margin: 0 0 6px; letter-spacing: -0.011em; }
h3 { font-size: 12.5px; font-weight: 600; margin: 12px 0 5px; }
.num, td.n, .mono { font-variant-numeric: tabular-nums; }
.mono { font-family: var(--mono); font-size: 11px; }
.muted { color: var(--text-dim); }

.doc-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; padding-bottom: 10px; border-bottom: 1px solid var(--text); }
.doc-head .sub { margin-top: 3px; color: var(--text-dim); }
.doc-head > .logo { display: inline-flex; align-self: flex-end; margin-left: -4px; }
.doc-head > .logo svg { display: block; }
.doc-head .meta { text-align: right; color: var(--text-dim); font-size: 11.5px; white-space: nowrap; }

section { margin-top: 24px; }

.verdict { break-inside: avoid; }
.verdict .headline { font-size: 17px; line-height: 1.35; font-weight: 400; letter-spacing: -0.011em; text-wrap: balance; }
.verdict .headline strong { font-weight: 650; }
.verdict .detail { margin-top: 4px; color: var(--text-dim); }
.verdict h2 { margin-top: 14px; }
.notes { margin: 8px 0 0; padding: 0; list-style: none; color: var(--text-dim); }
.notes li + li { margin-top: 2px; }
.rows { margin: 0; padding: 0; list-style: none; }
.rows li { display: grid; gap: 8px; padding: 2px 0; align-items: baseline; }
.rows .label { color: var(--text-dim); }
.checks li { grid-template-columns: 14px 112px 1fr; }
.results li { grid-template-columns: 186px 1fr; }
.checks .mark { font-size: 11px; font-weight: 700; text-align: center; }
.checks li.fail .mark { color: var(--fail); }
.fail { color: var(--fail); }

table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--line); vertical-align: baseline; }
th { font-weight: 600; font-size: 11.5px; border-bottom-color: var(--line-strong); }
td.n, th.n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
tr { break-inside: avoid; }
tfoot td { border-bottom: 0; }
tfoot tr:first-child td { border-top: 1px solid var(--line-strong); }
.reactions td:first-child, .reactions th:first-child { width: 36%; }

figure { margin: 0; break-inside: avoid; }
figure img { display: block; width: 100%; height: auto; border-radius: 8px; border: 1px solid var(--line); }
figcaption { margin-top: 4px; color: var(--text-dim); font-size: 11px; }
.hero img { width: auto; max-width: 100%; max-height: 98mm; margin: 0 auto; }
.hero figcaption { text-align: center; }
.figs { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }

.setup td:first-child { width: 22%; }
.setup td:last-child { width: 21%; }
.setup tr.suppressed td { color: var(--text-dim); }
.hash { font-family: var(--mono); font-size: 10px; color: var(--text-dim); word-break: break-all; }

.author { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; font-weight: 550; }
.author svg { flex: none; }
.author.agent { color: var(--agent); }

.sing { break-inside: avoid; }
.sing + .sing { margin-top: 6px; }
.sing strong { font-weight: 600; }

.history td { font-size: 11.5px; }
.history td.when { white-space: nowrap; color: var(--text-dim); font-variant-numeric: tabular-nums; }

.disclaimer { margin-top: 16px; padding-top: 9px; border-top: 1px solid var(--line-strong); font-size: 11px; color: var(--text-dim); }
.doc-foot { margin-top: 6px; display: flex; justify-content: space-between; gap: 12px; font-size: 10px; color: var(--text-dim); }
.doc-foot .hash { font-size: 9.5px; }
.fact { white-space: nowrap; }

.break-before { break-before: page; }

/* Printed (and the PDF export): no picture, table or verdict is split across pages, and a heading
   stays with what follows it. */
.verdict, figure, table, tr, .sing { break-inside: avoid; }
h1, h2, h3 { break-after: avoid; }

@page { margin: ${M.top}mm ${M.right}mm ${M.bottom}mm ${M.left}mm; }
@media print {
  body { background: #fff; font-size: 11.5px; }
  .page { width: auto; margin: 0; padding: 0; box-shadow: none; }
}
`
