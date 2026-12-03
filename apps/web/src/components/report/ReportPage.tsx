import { ArrowLeft, Check, FileDown, Printer } from "lucide-react"
import { type Author, ReportResultSchema } from "@loadpath/contracts"
import {
  type ForceCells,
  NO_SINGULARITIES,
  REFUSED_RESULTS,
  type ReportDocument as ReportModel,
  type ReportResults,
  type ReportSetupRow,
  reportModel,
} from "@loadpath/report"
import { Option, Schema } from "effect"
import { Fragment, useState, type ReactNode } from "react"
import { formatStamp } from "../../lib/format"
import { reportInputOf } from "../../lib/report-input"
import { geometryName } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec, useSession } from "../../state/session-store"
import { AuthorBadge } from "@/components/common/AuthorBadge"
import { Logo } from "@/components/brand/Logo"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { StatusIcon, VerdictHeadline } from "../verdict/VerdictCard"

/*
 * The study report on screen. It renders the same model as the exported file
 * (@loadpath/report `reportModel`), so every sentence and number reads the same in both; only
 * the stale state, which the file never shows, is the app's own.
 */

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-3 break-inside-avoid">
      <h2 className="text-sm font-medium">{title}</h2>
      {children}
    </section>
  )
}

function Verdict({ r, stale }: { r: ReportResults; stale: string | null }) {
  const v = r.verdict
  return (
    <section aria-label="Verdict" className="grid gap-1.5 break-inside-avoid">
      {stale !== null ? (
        <p className="mb-2 text-sm">{stale} This is the last run's report.</p>
      ) : null}
      <p aria-label="Headline" className={cn("text-base text-pretty", stale && "text-dim")}>
        <VerdictHeadline h={v.headline} muted={stale !== null} />
      </p>
      <p aria-label="Verdict detail" className="text-sm text-pretty">
        {v.detail}{" "}
        {stale !== null ? null : (
          <span className={cn(v.badge === "red" && "text-fail")}>{v.quality}.</span>
        )}
      </p>
      {v.notes.length > 0 ? (
        <ul className="mt-1 grid gap-1 text-sm">
          {v.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

function Checks({ r }: { r: ReportResults }) {
  return (
    <Section title="Quality checks">
      <ul aria-label="Quality checks" className="grid gap-1.5 text-sm">
        {r.checks.map((c) => (
          <li key={c.id} className="grid grid-cols-[16px_120px_1fr] items-start gap-x-2 leading-5">
            <span className="flex h-5 items-center">
              <StatusIcon s={c.status} />
            </span>
            <span className="text-dim">{c.label}</span>
            <span className="text-pretty">{c.text}</span>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function KeyResults({ r }: { r: ReportResults }) {
  return (
    <Section title="Key results">
      {r.keyResults === "refused" ? (
        <p className="text-sm">{REFUSED_RESULTS}</p>
      ) : (
        <ul aria-label="Key results" className="grid gap-1.5 text-sm">
          {r.keyResults.map((k) => (
            <li key={k.quantity} className="grid grid-cols-[200px_1fr] items-baseline gap-x-2">
              <span className="text-dim">{k.quantity}</span>
              <span className="text-pretty">{k.line}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

const FORCE_HEADS = ["Fx", "Fy", "Fz", "Resultant"] as const

function ForceRow({ name, cells, last }: { name: string; cells: ForceCells; last?: boolean }) {
  return (
    <TableRow className={cn("hover:bg-transparent", last && "border-0")}>
      <TableCell className="pl-0">{name}</TableCell>
      {cells.map((x, i) => (
        <TableCell key={FORCE_HEADS[i]} numeric className="last:pr-0">
          {x}
        </TableCell>
      ))}
    </TableRow>
  )
}

function Reactions({ r }: { r: ReportResults }) {
  const t = r.reactions
  if (t === null) return null
  return (
    <Section title="Reaction forces (N)">
      <Table aria-label="Reaction forces" className="text-sm">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-8 w-[36%] pl-0 font-medium">Fixture</TableHead>
            {FORCE_HEADS.map((h) => (
              <TableHead key={h} className="h-8 text-right font-medium last:pr-0">
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {t.rows.map((x, i) => (
            <ForceRow key={`${x.name}-${i}`} name={x.name} cells={x.cells} />
          ))}
        </TableBody>
        <TableFooter className="border-line-strong bg-transparent font-normal">
          <ForceRow name="Sum of reactions" cells={t.sum} />
          <ForceRow name="Applied loads" cells={t.applied} last />
        </TableFooter>
      </Table>
    </Section>
  )
}

function Who({ author }: { author: Author | null }) {
  if (author === null) return <span className="text-dim">Default</span>
  return (
    <span className="inline-flex items-center gap-1.5">
      <AuthorBadge author={author} /> {author.name}
    </span>
  )
}

/** A setup row's details: lead, facts that each stay on one line, closing note, hash. */
function Details({ row }: { row: ReportSetupRow }) {
  return (
    <>
      {row.details}
      {row.facts.length > 0 ? " " : null}
      {row.facts.map((f, i) => (
        <Fragment key={f}>
          {i > 0 ? " · " : null}
          <span className="whitespace-nowrap">{f}</span>
        </Fragment>
      ))}
      {row.note === null ? null : ` ${row.note}`}
      {row.hash === null ? null : (
        <span className="ml-1.5 font-mono text-xs break-all text-dim">{row.hash}</span>
      )}
    </>
  )
}

function Setup({ rows }: { rows: readonly ReportSetupRow[] }) {
  return (
    <Section title="Setup">
      <Table aria-label="Setup" className="text-sm">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-8 w-[30%] pl-0 font-medium">Item</TableHead>
            <TableHead className="h-8 font-medium">Details</TableHead>
            <TableHead className="h-8 pr-0 font-medium">Set up by</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow
              key={r.key}
              className={cn("hover:bg-transparent", r.suppressed && "text-faint")}
            >
              <TableCell className="pl-0 whitespace-normal">{r.item}</TableCell>
              <TableCell className="whitespace-normal text-pretty">
                <Details row={r} />
              </TableCell>
              <TableCell className="pr-0">
                <Who author={r.by} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

function Singularities({ r }: { r: ReportResults }) {
  if (r.singularities === null) return null
  return (
    <section aria-label="Stress singularities" className="grid gap-3 break-inside-avoid">
      <h2 className="text-sm font-medium">Stress singularities</h2>
      {r.singularities.length === 0 ? (
        <p className="text-sm">{NO_SINGULARITIES}</p>
      ) : (
        <ul className="grid gap-2 text-sm">
          {r.singularities.map((x, i) => (
            <li key={`${x.place}-${i}`} className="text-pretty">
              <span className="font-medium">{x.place}</span>: {x.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function History({ h }: { h: ReportModel["history"] }) {
  if (h.rows.length === 0) return null
  return (
    <Section title="Change history">
      {h.earlier === null ? null : <p className="text-sm">{h.earlier}</p>}
      <Table aria-label="Change history" className="text-sm">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-8 w-[22%] pl-0 font-medium">Time (UTC)</TableHead>
            <TableHead className="h-8 w-[18%] font-medium">By</TableHead>
            <TableHead className="h-8 pr-0 font-medium">Change</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {h.rows.map((r, i) => (
            <TableRow key={`${r.time}-${i}`} className="hover:bg-transparent">
              <TableCell className="tnum pl-0 text-dim">{r.time}</TableCell>
              <TableCell>{r.author === null ? null : <Who author={r.author} />}</TableCell>
              <TableCell className="pr-0 whitespace-normal text-pretty">{r.text}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

/**
 * The report model on screen. `run` is the header's run line; `stale` says why the results may
 * not describe the study any more (the exported file is never stale).
 */
export function ReportBody({
  model,
  run = null,
  stale = null,
}: {
  model: ReportModel
  run?: string | null
  stale?: string | null
}) {
  const r = model.results
  return (
    <article className="mx-auto grid max-w-[760px] gap-10 px-6 py-10 print:max-w-none print:px-0 print:py-0">
      <header className="flex items-end justify-between gap-6 border-b border-line-strong pb-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-balance">{model.header.title}</h1>
          <p className="mt-1 text-sm text-dim">{model.header.sub}</p>
        </div>
        <div className="flex items-center gap-3">
          <p className="tnum text-right text-sm whitespace-nowrap text-dim">
            {run ?? "Not run yet"}, linear static
          </p>
          <Logo variant="mark" decorative={false} tone="mono" size={20} />
        </div>
      </header>

      {r ? (
        <>
          <Verdict r={r} stale={stale} />
          <Checks r={r} />
          <KeyResults r={r} />
          <Reactions r={r} />
        </>
      ) : (
        <p className="text-sm">No results yet. Run the study, then come back for the report.</p>
      )}
      <Setup rows={model.setup} />
      {r ? <Singularities r={r} /> : null}
      <History h={model.history} />
    </article>
  )
}

/** The whole report for one snapshot: what the page shows and what the gallery renders. */
export function ReportDocument({ snap }: { snap: StudySnapshot }) {
  const results = snap.results
  return (
    <ReportBody
      model={reportModel(reportInputOf(snap))}
      run={results ? `Run ${formatStamp(results.finishedAt)}` : null}
      stale={
        results?.stale === true
          ? (results.staleReason ?? "The study changed after this run.")
          : null
      }
    />
  )
}

export interface ReportToolbarProps {
  readonly onBack: () => void
  readonly onExport: () => void
  readonly canExport: boolean
  readonly exporting: boolean
  /** The file the last export wrote, or null. */
  readonly exported: string | null
}

export function ReportToolbar({
  onBack,
  onExport,
  canExport,
  exporting,
  exported,
}: ReportToolbarProps) {
  return (
    <div className="sticky top-0 z-10 flex h-11 items-center gap-1 border-b border-line bg-background px-3 print:hidden">
      <Button size="sm" variant="ghost" onClick={onBack}>
        <ArrowLeft data-icon="inline-start" /> Study
      </Button>
      <span className="flex-1" />
      {exported !== null ? (
        <span role="status" className="mr-1 flex min-w-0 items-center gap-1.5 text-sm">
          <Check className="size-3.5 shrink-0 text-dim" aria-hidden />
          <span className="truncate">Saved to {exported}</span>
        </span>
      ) : null}
      <Button
        size="sm"
        variant="ghost"
        disabled={!canExport || exporting}
        focusableWhenDisabled
        title={canExport ? undefined : "Run the study first; reports need fresh results."}
        onClick={onExport}
      >
        {exporting ? <Spinner label="Exporting" /> : <FileDown data-icon="inline-start" />}
        Export report
      </Button>
      <Button size="sm" variant="outline" onClick={() => window.print()}>
        <Printer data-icon="inline-start" /> Print report
      </Button>
    </div>
  )
}

/** "l-bracket-report.html": a file name the server writes into the study folder. */
const reportFile = (snap: StudySnapshot) =>
  `${(geometryName(snap) ?? "study").replace(/\.[^.]+$/, "")}-report.html`

/**
 * The study report page: toolbar plus document. Prints black on white whatever the screen theme.
 */
export function ReportPage({ onBack }: { onBack: () => void }) {
  const snap = useSession((s) => s.snapshot)
  const [exporting, setExporting] = useState(false)
  const [exported, setExported] = useState<string | null>(null)
  const canExport = snap?.results !== null && snap?.results !== undefined && !snap.results.stale
  const exportReport = async () => {
    if (!snap) return
    setExporting(true)
    const res = await exec({ cmd: "report.export", path: reportFile(snap) })
    setExporting(false)
    if (!res.ok) return
    const written = Schema.decodeUnknownOption(ReportResultSchema)(res.value)
    setExported(Option.getOrNull(written)?.path ?? reportFile(snap))
  }
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <ReportToolbar
        onBack={onBack}
        onExport={() => void exportReport()}
        canExport={canExport}
        exporting={exporting}
        exported={exported}
      />
      {snap ? (
        <ReportDocument snap={snap} />
      ) : (
        <p className="flex items-center gap-2 p-8 text-dim">
          <Spinner label="Connecting" /> Connecting…
        </p>
      )}
    </div>
  )
}
