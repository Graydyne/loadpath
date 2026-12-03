import { markSvg } from "@loadpath/brand"
import type { Author } from "@loadpath/contracts"
import { formatDate } from "./format"
import { base64, Html, html, raw } from "./html"
import { AGENT_ICON, HUMAN_ICON, STATUS_MARK } from "./icons"
import {
  DISCLAIMER,
  NO_SINGULARITIES,
  REFUSED_RESULTS,
  type ForceCells,
  type ReportDocument,
  type ReportFigure,
  type ReportResults,
  type ReportSetupRow,
} from "./model"

/*
 * The exported file's markup for each part of the report model. No wording or number is made
 * here; the model has written them all.
 *
 * DESIGN.md hard rules: no badges, no stacked labels, no subtext. Status is a word in a sentence;
 * colour only marks a fail (red) or a check's warning (amber).
 */

export const authorCell = (a: Author | null): Html =>
  a === null
    ? html`<span class="muted">Default</span>`
    : html`<span class="author ${a.kind}"
        >${a.kind === "agent" ? AGENT_ICON : HUMAN_ICON}${a.name}</span
      >`

// ---------------------------------------------------------------------------------------------
// Header

/** The Loadpath mark, mono in the report's ink: vectors, so it prints crisp and black. */
const LOGO = html`<span class="logo" role="img" aria-label="Loadpath"
  >${raw(markSvg({ tone: "mono", inkColor: "var(--text)", size: 22 }))}</span
>`

export function header(h: ReportDocument["header"]): Html {
  return html`<header class="doc-head">
    <div>
      <h1>${h.title}</h1>
      <p class="sub">${h.sub}</p>
    </div>
    <div class="meta">
      <div>${formatDate(h.generatedAt)}</div>
      <div>Linear static analysis</div>
    </div>
    ${LOGO}
  </header>`
}

// ---------------------------------------------------------------------------------------------
// Verdict and quality (always first, always together with the numbers' trust status)

const MARK: Record<ReportResults["checks"][number]["status"], Html> = {
  pass: html`<span class="mark" role="img" aria-label="Pass">${STATUS_MARK.pass}</span>`,
  warn: html`<span class="mark" role="img" aria-label="Warning">${STATUS_MARK.warn}</span>`,
  fail: html`<span class="mark" role="img" aria-label="Fail">${STATUS_MARK.fail}</span>`,
}

export function verdict(r: ReportResults): Html {
  const { headline: h, detail, quality, notes } = r.verdict
  // The server's headline unchanged; only its verb is styled, bold, and red when it fails.
  const verb =
    h.word === null
      ? null
      : h.failed
        ? html`<strong class="fail">${h.word}</strong>`
        : html`<strong>${h.word}</strong>`
  return html`<section class="verdict" id="verdict" aria-label="Verdict">
    <p class="headline" aria-label="Headline">${verb}${h.rest}</p>
    <p class="detail" aria-label="Verdict detail">${detail} ${quality}.</p>
    ${
      notes.length > 0
        ? html`<ul class="notes">
            ${notes.map((n) => html`<li>${n}</li>`)}
          </ul>`
        : null
    }
    <h2>Quality checks</h2>
    <ul class="checks rows" aria-label="Quality checks">
      ${r.checks.map(
        (c) =>
          html`<li class="${c.status}">
            ${MARK[c.status]}<span class="label">${c.label}</span><span>${c.text}</span>
          </li>`,
      )}
    </ul>
  </section>`
}

// ---------------------------------------------------------------------------------------------
// Key results: each value next to its limit. Whether it passes is the headline's job, said once.

const cells = (v: ForceCells) => v.map((x) => html`<td class="n">${x}</td>`)

export function keyResults(r: ReportResults): Html {
  if (r.keyResults === "refused" || r.reactions === null) {
    return html`<section id="results">
      <h2>Key results</h2>
      <p>${REFUSED_RESULTS}</p>
    </section>`
  }
  const t = r.reactions
  return html`<section id="results">
    <h2>Key results</h2>
    <ul class="rows results" aria-label="Key results">
      ${r.keyResults.map(
        (k) => html`<li><span class="label">${k.quantity}</span><span>${k.line}</span></li>`,
      )}
    </ul>
    <h3>Reaction forces (N)</h3>
    <table class="reactions" aria-label="Reaction forces">
      <thead>
        <tr>
          <th>Fixture</th>
          <th class="n">Fx</th>
          <th class="n">Fy</th>
          <th class="n">Fz</th>
          <th class="n">Resultant</th>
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
          <td>Sum of reactions</td>
          ${cells(t.sum)}
        </tr>
        <tr>
          <td>Applied loads</td>
          ${cells(t.applied)}
        </tr>
      </tfoot>
    </table>
  </section>`
}

// ---------------------------------------------------------------------------------------------
// Images

const figure = (f: ReportFigure, cls = "") =>
  html`<figure class="${cls}">
    <img src="data:image/png;base64,${base64(f.bytes)}" alt="${f.caption}" />
    <figcaption>${f.caption}</figcaption>
  </figure>`

export const heroImage = (i: ReportDocument["images"]): Html | null =>
  i.hero === null ? null : html`<section>${figure(i.hero, "hero")}</section>`

export const otherImages = (i: ReportDocument["images"]): Html | null =>
  i.rest.length > 0
    ? html`<section class="figs" id="images">${i.rest.map((f) => figure(f))}</section>`
    : null

// ---------------------------------------------------------------------------------------------
// Setup

const setupRow = (r: ReportSetupRow) =>
  html`<tr class="${r.suppressed ? "suppressed" : ""}">
    <td>${r.item}</td>
    <td>
      ${r.details}
      ${
        r.facts.length > 0
          ? html`<span class="num"
              >${r.facts.map(
                (f, i) => html`${i > 0 ? " · " : null}<span class="fact">${f}</span>`,
              )}</span
            >`
          : null
      }
      ${r.note} ${r.hash === null ? null : html`<span class="hash">${r.hash}</span>`}
    </td>
    <td>${authorCell(r.by)}</td>
  </tr>`

export function setup(rows: readonly ReportSetupRow[]): Html {
  return html`<section id="setup">
    <h2>Setup</h2>
    <table class="setup" aria-label="Setup">
      <thead>
        <tr>
          <th>Item</th>
          <th>Details</th>
          <th>Set up by</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map(setupRow)}
      </tbody>
    </table>
  </section>`
}

// ---------------------------------------------------------------------------------------------
// Singularities

export function singularities(r: ReportResults): Html {
  if (r.singularities === null) return html``
  return html`<section id="singularities" aria-label="Stress singularities">
    <h2>Stress singularities</h2>
    ${
      r.singularities.length === 0
        ? html`<p>${NO_SINGULARITIES}</p>`
        : r.singularities.map(
            (x) => html`<p class="sing"><strong>${x.place}</strong>: ${x.text}</p>`,
          )
    }
  </section>`
}

// ---------------------------------------------------------------------------------------------
// History

export function history(h: ReportDocument["history"]): Html {
  if (h.rows.length === 0) return html``
  return html`<section id="history">
    <h2>Change history</h2>
    ${h.earlier === null ? null : html`<p>${h.earlier}</p>`}
    <table class="history" aria-label="Change history">
      <thead>
        <tr>
          <th>Time (UTC)</th>
          <th>By</th>
          <th>Change</th>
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

// ---------------------------------------------------------------------------------------------
// Closing

export function footer(f: ReportDocument["footer"]): Html {
  return html`<p class="disclaimer">${DISCLAIMER}</p>
    ${
      f === null
        ? null
        : html`<footer class="doc-foot">
            <span>Loadpath ${f.loadpathVersion}</span
            ><span class="hash">Study file sha256 ${f.studyFileSha256}</span>
          </footer>`
    }`
}
