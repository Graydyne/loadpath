import { markSvg } from "@loadpath/brand"
import { type Author, authorName, isPerson } from "@loadpath/contracts"
import { base64, Html, html, raw } from "./html"
import { AGENT_ICON, HUMAN_ICON, STATUS_MARK } from "./icons"
import {
  DISCLAIMER,
  LABELS,
  NO_DEVIATIONS,
  NO_SINGULARITIES,
  REFUSED_RESULTS,
  STATUS_WORD,
  type ForceCells,
  type ReportDocument,
  type ReportField,
  type ReportFigure,
  type ReportResults,
  type ReportSetupRow,
  type ReportTable,
  verdictDetail,
} from "./model"

/*
 * The exported file's markup for each part of the report model. No wording or number is made
 * here; the model has written them all.
 *
 * DESIGN.md hard rules: no badges, no stacked labels, no subtext, no eyebrows. Status is a word;
 * colour only marks a fail (red), and always beside its word.
 */

const authorCell = (a: Author | null): Html =>
  a === null
    ? html`<span class="dim">${LABELS.defaultAuthor}</span>`
    : html`<span class="author ${a.kind}"
        >${a.kind === "agent" ? AGENT_ICON : isPerson(a) ? HUMAN_ICON : null}${authorName(a)}</span
      >`

const cells = (v: ForceCells) => v.map((x) => html`<td class="n">${x}</td>`)

/** A plain table from the model, its numeric columns (all but the first's) right-aligned. */
const plainTable = (t: ReportTable, label: string, cls: string, numeric: (i: number) => boolean) =>
  html`<table class="${cls}" aria-label="${label}">
    <thead>
      <tr>
        ${t.columns.map((c, i) => html`<th class="${numeric(i) ? "n" : ""}">${c}</th>`)}
      </tr>
    </thead>
    <tbody>
      ${t.rows.map(
        (row) =>
          html`<tr>
            ${row.map((c, i) => html`<td class="${numeric(i) ? "n" : ""}">${c}</td>`)}
          </tr>`,
      )}
    </tbody>
  </table>`

// ---------------------------------------------------------------------------------------------
// First page: title, document block, verdict, key results, one result figure.

/** The Loadpath mark, mono in the report's ink: vectors, so it prints crisp and black. */
const LOGO = html`<span class="logo" role="img" aria-label="Loadpath"
  >${raw(markSvg({ tone: "mono", inkColor: "var(--text)", size: 24 }))}</span
>`

export function header(h: ReportDocument["header"]): Html {
  return html`<header class="doc-head">
    <div>
      <h1>${h.title}</h1>
      <p class="part">${h.sub}</p>
    </div>
    ${LOGO}
  </header>`
}

/** Short fields two to a row; fingerprints each across the full width. */
export function documentBlock(fields: readonly ReportField[]): Html {
  const short = fields.filter((f) => !f.code)
  const pairs = Array.from({ length: Math.ceil(short.length / 2) }, (_, i) =>
    short.slice(i * 2, i * 2 + 2),
  )
  return html`<table class="doc-block" aria-label="Document">
    <tbody>
      ${pairs.map(
        (pair) =>
          html`<tr>
            ${pair.map(
              (f) =>
                html`<th scope="row" class="label">${f.label}</th>
                  <td>${f.value}</td>`,
            )}
            ${
              pair.length === 1
                ? html`<th></th>
                    <td></td>`
                : null
            }
          </tr>`,
      )}
      ${fields
        .filter((f) => f.code)
        .map(
          (f) =>
            html`<tr>
              <th scope="row" class="label">${f.label}</th>
              <td colspan="3" class="hash">${f.value}</td>
            </tr>`,
        )}
    </tbody>
  </table>`
}

export function verdict(r: ReportResults): Html {
  const { headline: h, notes: verdictNotes } = r.verdict
  // The server's headline unchanged; only its verb is styled: bold, and red too when it fails.
  const verb =
    h.word === null
      ? null
      : h.failed
        ? html`<strong class="fail">${h.word}</strong>`
        : html`<strong>${h.word}</strong>`
  return html`<section class="verdict" id="verdict" aria-label="Verdict">
    <p class="headline" aria-label="Headline">${verb}${h.rest}</p>
    <p class="detail" aria-label="Verdict detail">${verdictDetail(r.verdict)}</p>
    ${
      verdictNotes.length > 0
        ? html`<ul>
            ${verdictNotes.map((n) => html`<li>${n}</li>`)}
          </ul>`
        : null
    }
  </section>`
}

/** Each value next to its limit. Whether it passes is the headline's job, said once. */
export function keyResults(r: ReportResults): Html {
  return html`<section class="key" id="key-results">
    <h2>${LABELS.keyResults}</h2>
    ${
      r.keyResults === "refused"
        ? html`<p>${REFUSED_RESULTS}</p>`
        : html`<table aria-label="Key results">
            <tbody>
              ${r.keyResults.map(
                (k) =>
                  html`<tr>
                    <th scope="row" class="label">${k.quantity}</th>
                    <td>${k.line}</td>
                  </tr>`,
              )}
            </tbody>
          </table>`
    }
  </section>`
}

const figure = (f: ReportFigure, cls = "") =>
  html`<figure class="${cls}" id="fig-${f.number}">
    <img src="data:image/png;base64,${base64(f.bytes)}" alt="${f.caption}" />
    <figcaption><b>Figure ${f.number}.</b> ${f.caption}</figcaption>
  </figure>`

export const heroImage = (i: ReportDocument["images"]): Html | null =>
  i.hero === null ? null : figure(i.hero, "hero")

// ---------------------------------------------------------------------------------------------
// Setup and mesh

const setupRow = (r: ReportSetupRow) =>
  html`<tr class="${r.suppressed ? "suppressed" : ""}">
    <td>${r.item}</td>
    <td>
      ${r.details}
      ${r.facts.map((f, i) => html`${i > 0 ? " · " : null}<span class="fact">${f}</span>`)}
      ${r.note} ${r.hash === null ? null : html`<span class="hash">${r.hash}</span>`}
    </td>
    <td>${authorCell(r.by)}</td>
  </tr>`

const setupTable = (rows: readonly ReportSetupRow[], label: string) =>
  html`<table class="setup" aria-label="${label}">
    <thead>
      <tr>
        ${LABELS.setupColumns.map((c) => html`<th>${c}</th>`)}
      </tr>
    </thead>
    <tbody>
      ${rows.map(setupRow)}
    </tbody>
  </table>`

export function setup(m: ReportDocument): Html {
  return html`<section id="setup">
    <h2>${LABELS.setup}</h2>
    ${setupTable(m.setup, "Setup")} ${m.images.setup === null ? null : figure(m.images.setup)}
  </section>`
}

export function mesh(m: ReportDocument): Html {
  return html`<section id="mesh">
    <h2>${LABELS.mesh}</h2>
    ${setupTable(m.mesh, "Mesh")}
  </section>`
}

// ---------------------------------------------------------------------------------------------
// Results: the other pictures, the reactions, the singular spots.

function reactions(r: ReportResults): Html | null {
  const t = r.reactions
  if (t === null) return null
  return html`<h3>${LABELS.reactions}</h3>
    <table class="reactions" aria-label="Reaction forces">
      <thead>
        <tr>
          ${LABELS.reactionColumns.map((c, i) => html`<th class="${i > 0 ? "n" : ""}">${c}</th>`)}
        </tr>
      </thead>
      <tbody>
        ${t.rows.map(
          (x) =>
            html`<tr>
              <td>${x.name}</td>
              ${cells(x.cells)}
            </tr>`,
        )}
      </tbody>
      <tfoot>
        <tr>
          <td>${LABELS.sumOfReactions}</td>
          ${cells(t.sum)}
        </tr>
        <tr>
          <td>${LABELS.appliedLoads}</td>
          ${cells(t.applied)}
        </tr>
      </tfoot>
    </table>`
}

function singularities(r: ReportResults): Html | null {
  if (r.singularities === null) return null
  return html`<div aria-label="Stress singularities">
    <h3>${LABELS.singularities}</h3>
    ${
      r.singularities.length === 0
        ? html`<p>${NO_SINGULARITIES}</p>`
        : r.singularities.map(
            (x) => html`<p class="sing"><strong>${x.place}</strong>: ${x.text}</p>`,
          )
    }
  </div>`
}

export function results(m: ReportDocument, r: ReportResults): Html | null {
  const body = [...m.images.results.map((f) => figure(f)), reactions(r), singularities(r)].filter(
    (x) => x !== null,
  )
  if (body.length === 0) return null
  return html`<section id="results">
    <h2>${LABELS.results}</h2>
    ${body}
  </section>`
}

// ---------------------------------------------------------------------------------------------
// Checks, mesh independence, warnings, notes, assumptions

const MARK = {
  pass: html`<span class="mark" aria-hidden="true">${STATUS_MARK.pass}</span>`,
  warn: html`<span class="mark" aria-hidden="true">${STATUS_MARK.warn}</span>`,
  fail: html`<span class="mark" aria-hidden="true">${STATUS_MARK.fail}</span>`,
} as const

export function checks(r: ReportResults): Html {
  return html`<section id="checks">
    <h2>${LABELS.checks}</h2>
    <table class="checks" aria-label="Quality checks">
      <thead>
        <tr>
          ${LABELS.checkColumns.map((c) => html`<th>${c}</th>`)}
        </tr>
      </thead>
      <tbody>
        ${r.checks.map(
          (c) =>
            html`<tr class="${c.status}">
              <td class="${c.status === "fail" ? "fail" : ""}">
                ${MARK[c.status]}${STATUS_WORD[c.status]}
              </td>
              <td>${c.label}</td>
              <td>${c.text}</td>
            </tr>`,
        )}
      </tbody>
    </table>
  </section>`
}

export function meshStudy(r: ReportResults): Html | null {
  const study = r.meshStudy
  if (study === null) return null
  return html`<section id="mesh-study" aria-label="Mesh independence">
    <h2>${LABELS.meshStudy}</h2>
    <p>${study.sentence}</p>
    ${study.rows.length === 0 ? null : plainTable(study, "Mesh study", "mesh-study", (i) => i > 0)}
  </section>`
}

export function standards(s: ReportDocument["standards"]): Html | null {
  if (s === null) return null
  return html`<section id="standards" aria-label="Company standards">
    <h2>${LABELS.standards}</h2>
    <p>${s.sentence}</p>
    ${s.deviations.length === 0 ? html`<p>${NO_DEVIATIONS}</p>` : s.deviations.map((d) => html`<p>${d}</p>`)}
  </section>`
}

export function warnings(w: readonly string[]): Html | null {
  if (w.length === 0) return null
  return html`<section id="warnings" aria-label="Warnings">
    <h2>${LABELS.warnings}</h2>
    ${w.map((x) => html`<p>${x}</p>`)}
  </section>`
}

export function notes(n: ReportDocument["notes"]): Html | null {
  if (n.length === 0) return null
  return html`<section id="notes">
    <h2>${LABELS.notes}</h2>
    <table class="history" aria-label="Review notes">
      <thead>
        <tr>
          ${LABELS.notesColumns.map((c) => html`<th>${c}</th>`)}
        </tr>
      </thead>
      <tbody>
        ${n.map(
          (r) =>
            html`<tr>
              <td>${r.where}</td>
              <td>
                ${r.text}
                ${r.replies.map((x) => html`<br /><span class="dim">${authorName(x.author)}: ${x.text}</span>`)}
              </td>
              <td>${authorCell(r.by)}</td>
            </tr>`,
        )}
      </tbody>
    </table>
  </section>`
}

export function assumptions(r: ReportResults | null): Html {
  return html`<section id="assumptions" aria-label="Assumptions and limits">
    <h2>${LABELS.assumptions}</h2>
    ${
      r === null
        ? null
        : html`<ul class="assumptions">
            ${r.assumptions.map((a) => html`<li>${a}</li>`)}
          </ul>`
    }
    <p class="disclaimer">${DISCLAIMER}</p>
  </section>`
}

// ---------------------------------------------------------------------------------------------
// Appendix

export function appendixTools(m: ReportDocument, r: ReportResults | null): Html {
  const files = m.document.filter((f) => f.code)
  return html`<section class="appendix" id="appendix-tools">
    <h2>${LABELS.appendixTools}</h2>
    <table class="tools" aria-label="Toolchain">
      <thead>
        <tr>
          ${LABELS.toolColumns.map((c) => html`<th>${c}</th>`)}
        </tr>
      </thead>
      <tbody>
        ${(r?.toolchainRows ?? []).map(
          (t) =>
            html`<tr>
              <td>${t.label}</td>
              <td>${t.value}</td>
            </tr>`,
        )}
        ${files.map(
          (f) =>
            html`<tr>
              <td>${f.label}</td>
              <td class="hash">${f.value}</td>
            </tr>`,
        )}
      </tbody>
    </table>
  </section>`
}

export function appendixNumbers(r: ReportResults): Html | null {
  if (r.numbers.rows.length === 0) return null
  return html`<section id="appendix-numbers">
    <h2>${LABELS.appendixNumbers}</h2>
    ${plainTable(r.numbers, "Numbers", "numbers", () => false)}
  </section>`
}

export function history(h: ReportDocument["history"]): Html | null {
  if (h.rows.length === 0) return null
  return html`<section id="history">
    <h2>${LABELS.history}</h2>
    ${h.earlier === null ? null : html`<p>${h.earlier}</p>`}
    <table class="history" aria-label="Change history">
      <thead>
        <tr>
          ${LABELS.historyColumns.map((c) => html`<th>${c}</th>`)}
        </tr>
      </thead>
      <tbody>
        ${h.rows.map(
          (r) =>
            html`<tr>
              <td class="when">${r.time}</td>
              <td>${r.author === null ? null : authorCell(r.author)}</td>
              <td>${r.text}</td>
            </tr>`,
        )}
      </tbody>
    </table>
  </section>`
}
