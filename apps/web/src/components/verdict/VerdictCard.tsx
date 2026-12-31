import { Fragment, useState } from "react"
import type { ContactState, SuggestedFix } from "@loadpath/contracts"
import { runCommand } from "../shell/command-context"
import { commandById } from "../../lib/commands"
import { fixLabel } from "../../lib/suggested-fix"
import { formatNumber, personWords, staticResultsOf, staticSummaryOf } from "@loadpath/contracts"
import { formatTime } from "@loadpath/contracts"
import { reactionName } from "../../lib/study-view"
import { changeBrief } from "../../lib/verdict-brief"
import {
  BADGE,
  standingWarnings,
  verdictView,
  type Headline,
  type QualityBadge,
  type SingularSpot,
} from "../../lib/verdict"
import type { StudySnapshot } from "../../protocol"
import { exec, jobOf, resultsDrawable, useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { Tip } from "@/components/common/Tip"
import { Icon } from "@/components/icon"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { STALE_CHANGED, STALE_RUNNING } from "@loadpath/study"
import { Spinner } from "@/components/ui/spinner"
import { BoltedJoints } from "./BoltedJoints"
import { ConnectorForces } from "./ConnectorForces"
import { StatusIcon, TrustSteps } from "./Steps"
import { Candidates } from "./Candidates"
import { Fold } from "./Fold"
import { HistoryChart } from "./HistoryChart"
import { type HeatBudget, temperatureLimitOf } from "../../lib/analysis-kinds"
import { PartChangedRow, VerdictDiffLine } from "./DesignChange"
import { cn } from "@/lib/utils"

/** A text action: no box, the verb is the affordance; body ink, underlined on hover. */
/** Fillet the linked part in SolidCraft, then rerun the study with the same setup. */
const addFillet = async () => {
  const r = await exec({ cmd: "geometry.import", path: "solidcraft://active?fillet=2" })
  if (r.ok) await exec({ cmd: "study.run" })
}

const TEXT_ACTION =
  "h-auto rounded-sm px-0 py-0 font-normal text-foreground underline-offset-4 hover:bg-transparent hover:underline aria-expanded:bg-transparent"

export { StatusIcon }

/** The quality as a word with a small dot (DESIGN.md: never a pill). Red only when not trusted. */
function QualityWord({ badge }: { badge: QualityBadge }) {
  return (
    <span className={cn("whitespace-nowrap", badge === "red" && "text-fail")}>
      {BADGE[badge].label}
    </span>
  )
}

/** The server's suggested fix as one quiet text action, run as the person's own command. */
function FixAction({ fix, className }: { fix: SuggestedFix; className?: string }) {
  return (
    <Button variant="ghost" className={cn(TEXT_ACTION, className)} onClick={() => void exec(fix)}>
      {fixLabel(fix)}
    </Button>
  )
}

/** The verdict's suggested fix as a button beside the other actions. */
function FixButton({ fix }: { fix: SuggestedFix }) {
  return (
    <Button variant="outline" size="sm" onClick={() => void exec(fix)}>
      {fixLabel(fix)}
    </Button>
  )
}

/** "The edge of the fixed support" from its name, to start a line. */
const sentenceStart = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

/**
 * The stress peaks left out of the verdict, said once, in one line of the card: what and that it
 * is not a real stress. The numbers, the why, the advice and the actions wait behind "Why".
 */
function LeftOut({
  spots,
  canFillet,
  defaultOpen = false,
}: {
  spots: readonly SingularSpot[]
  canFillet: boolean
  /** Starts with the why shown. */
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const first = spots[0]
  if (first === undefined) return null
  const what =
    spots.length === 1
      ? `${first.name}, not a real stress.`
      : `${spots.length} spots, not real stresses.`
  return (
    <div className="grid gap-1.5">
      <p className="text-sm text-pretty">
        Left out: {what}{" "}
        <Button
          variant="ghost"
          aria-expanded={open}
          className={TEXT_ACTION}
          onClick={() => setOpen((o) => !o)}
        >
          Why
          <Icon
            name="chevron-right"
            size="md"
            data-icon="inline-end"
            className={cn("chevron-motion", open && "rotate-90")}
          />
        </Button>
      </p>
      <Collapsible open={open}>
        <CollapsibleContent>
          <ul className="grid gap-3">
            {spots.map((s) => (
              <SpotWhy key={s.key} s={s} canFillet={canFillet} named={spots.length > 1} />
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

/** One left-out peak's numbers, why and advice, with its actions. */
function SpotWhy({ s, canFillet, named }: { s: SingularSpot; canFillet: boolean; named: boolean }) {
  const focusAt = useUi((u) => u.focusAt)
  const isolated = useUi((u) => u.isolate)
  const toggle = useUi((u) => u.toggle)
  const plot = useUi((u) => u.plot)
  const showPlot = useUi((u) => u.showPlot)
  return (
    <li>
      <div className="grid gap-2 pl-4 text-xs">
        <p className="tnum">
          {named ? `${sentenceStart(s.name)}: ` : ""}
          {s.evidence}.
        </p>
        <p>{s.why}</p>
        <p>
          {s.advice}
          {s.fix ? (
            <>
              {" "}
              <FixAction fix={s.fix} />
            </>
          ) : null}
        </p>
        <div className="flex gap-3">
          <Button variant="ghost" className={TEXT_ACTION} onClick={() => focusAt(s.at)}>
            Show spot
          </Button>
          <Button
            variant="ghost"
            aria-pressed={isolated}
            className={TEXT_ACTION}
            onClick={() => {
              // Isolating needs a plot that hatches the corners; displacement does not.
              if (!isolated && (plot === null || plot === "displacement")) showPlot("vonMises")
              toggle("isolate")
            }}
          >
            {isolated ? "Show all" : "Isolate"}
          </Button>
          {canFillet ? (
            <Tip
              label="Add a 2 mm fillet in SolidCraft"
              detail="Changes the linked part; the study reruns with the same setup."
            >
              <Button variant="ghost" className={TEXT_ACTION} onClick={() => void addFillet()}>
                Add a fillet
              </Button>
            </Tip>
          ) : null}
        </div>
      </div>
    </li>
  )
}

/** Reaction component, with solver noise shown as 0. */
const n = (v: number) => formatNumber(Math.abs(v) < 1e-6 ? 0 : v)

/**
 * The reaction forces. The setup itself is the study tree's (DESIGN.md: if it repeats something
 * visible elsewhere, cut it); the report keeps a setup table. The fixture column starts where the
 * check labels above start.
 */
function Reactions({ snap }: { snap: StudySnapshot }) {
  // Reactions are a static solve's; other types have none to show.
  const s = snap.results ? staticResultsOf(snap.results.summary) : null
  if (s === null || s.reactions.length === 0) return null
  return (
    <Fold title="Reaction forces, N" className="pl-[22px]">
      <Table className="text-xs">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-7 pl-0 font-normal">Fixture</TableHead>
            <TableHead className="h-7 text-right font-normal">Fx</TableHead>
            <TableHead className="h-7 text-right font-normal">Fy</TableHead>
            <TableHead className="h-7 pr-0 text-right font-normal">Fz</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {s.reactions.map((r) => (
            <TableRow key={r.itemId} className="hover:bg-transparent">
              <TableCell className="max-w-0 truncate py-1.5 pl-0">
                {reactionName(snap, r)}
              </TableCell>
              <TableCell numeric className="num py-1.5">
                {n(r.force[0])}
              </TableCell>
              <TableCell numeric className="num py-1.5">
                {n(r.force[1])}
              </TableCell>
              <TableCell numeric className="num py-1.5 pr-0">
                {n(r.force[2])}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Fold>
  )
}

/**
 * Where the heat goes (docs/specs/study-types/05 §8): one row per thermal boundary, its heat in
 * watts right-aligned, positive into the part. Folded under the verdict, one click away.
 */
function HeatBudgetTable({ budget }: { budget: HeatBudget }) {
  return (
    <Fold title="Where the heat goes">
      <Table className="text-xs">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-7 pl-0 font-normal">Thermal load</TableHead>
            <TableHead className="h-7 pr-0 text-right font-normal">Into the part, W</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {budget.rows.map((r) => (
            <TableRow key={r.key} className="hover:bg-transparent">
              <TableCell className="max-w-0 truncate py-1.5 pl-0">{r.name}</TableCell>
              <TableCell numeric className="num py-1.5 pr-0">
                {r.heat.replace(/ W$/, "")}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Fold>
  )
}

/** How a contact pair ended, as the table says it (assemblies spec 05). */
const CONTACT_STATE_WORDS: { readonly [S in ContactState]: string } = {
  closed: "Closed",
  sliding: "Sliding",
  open: "Open",
}

/**
 * Each contact pair's forces and how it ended: pressed (closed), at the friction limit (sliding)
 * or apart (open). Numbers right-aligned; an open pair has no pressure to show.
 */
function Contacts({ snap }: { snap: StudySnapshot }) {
  const s = snap.results ? staticResultsOf(snap.results.summary) : null
  const rows = (s?.interfaces ?? []).flatMap((i) =>
    i.contact === undefined ? [] : [{ between: i.between, c: i.contact }],
  )
  if (rows.length === 0) return null
  return (
    <section aria-label="Contact" className="pl-[22px]">
      <h3 className="mb-1 text-xs font-medium">Contact</h3>
      <Table className="text-xs">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-7 pl-0 font-normal">Pair</TableHead>
            <TableHead className="h-7 font-normal">State</TableHead>
            <TableHead className="h-7 text-right font-normal">Normal, N</TableHead>
            <TableHead className="h-7 text-right font-normal">Shear, N</TableHead>
            <TableHead className="h-7 text-right font-normal">Area, mm²</TableHead>
            <TableHead className="h-7 pr-0 text-right font-normal">Peak pressure, MPa</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ between, c }) => (
            <TableRow key={between.join("|")} className="hover:bg-transparent">
              <TableCell className="max-w-0 truncate py-1.5 pl-0">
                {`${capitalise(between[0])} and ${between[1]}`}
              </TableCell>
              <TableCell className="py-1.5">{CONTACT_STATE_WORDS[c.state]}</TableCell>
              <TableCell numeric className="num py-1.5">
                {n(c.normalForce)}
              </TableCell>
              <TableCell numeric className="num py-1.5">
                {n(c.shearForce)}
              </TableCell>
              <TableCell numeric className="num py-1.5">
                {n(c.area)}
              </TableCell>
              <TableCell numeric className="num py-1.5 pr-0">
                {c.peakPressure === null ? "" : n(c.peakPressure.value)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  )
}

const capitalise = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`

/** The server's headline, verbatim; only the outcome's word is styled, red only for a failure. */
export function VerdictHeadline({ h, muted = false }: { h: Headline; muted?: boolean }) {
  return (
    <>
      {h.word !== null ? (
        <span className={cn("font-semibold", h.failed && !muted && "text-fail")}>{h.word}</span>
      ) : null}
      {h.rest}
    </>
  )
}

/** The verdict card wired to the session: the dock shows it after a run. */
export function VerdictCard({
  snap,
  spotsOpen = false,
}: {
  snap: StudySnapshot
  spotsOpen?: boolean
}) {
  const canFillet = useSession((s) => s.capabilities.fillet)
  const running = useSession((s) => jobOf(s)?.kind === "run")
  // The verdict waits for the contour it describes, so the two appear together.
  const drawable = useSession(resultsDrawable)
  const open = useUi((s) => s.verdictOpen)
  const setOpen = useUi((s) => s.setOpen)
  // Only a failed check opens the checks on its own, once per run: closing them keeps them closed
  // for that run. Caveats are said in the card ("Left out: …") and the checks stay folded.
  const [closedRun, setClosedRun] = useState<string | null>(null)
  const results = snap.results
  const flagged =
    results !== null &&
    results.summary.quality.checks.some((c) => c.status === "fail") &&
    closedRun !== results.finishedAt
  if (!drawable)
    return (
      <section
        aria-label="Verdict"
        aria-busy
        className="flex items-center gap-2 px-4 py-3.5 text-sm"
      >
        <Spinner label="Drawing the results" /> Drawing the results.
      </section>
    )
  return (
    <VerdictPanel
      snap={snap}
      open={open || flagged}
      onOpenChange={(o) => {
        setOpen("verdict", o)
        if (!o && results !== null) setClosedRun(results.finishedAt)
      }}
      canFillet={canFillet}
      spotsOpen={spotsOpen}
      running={running}
    />
  )
}

export function VerdictPanel({
  snap,
  open,
  onOpenChange,
  canFillet,
  spotsOpen = false,
  running = false,
}: {
  snap: StudySnapshot
  open: boolean
  onOpenChange: (open: boolean) => void
  canFillet: boolean
  /** Singular spots start with their why and advice shown. */
  spotsOpen?: boolean
  /** A new run is going: the out-of-date row says so instead of offering one. */
  running?: boolean
}) {
  const showWeakestSpot = useUi((s) => s.showWeakestSpot)
  const results = snap.results
  if (!results) return null
  const v = verdictView(results.summary)
  const standing = standingWarnings(results.summary, snap.problems)
  const notes = v.notes.filter((said) => !standing.includes(said))
  const change = changeBrief(results.summary.diff, results.summary.design)
  const blocked = snap.problems.some((p) => p.severity === "error")
  const stale = results.stale
  // Where the part is weakest: the same point the verdict names and an agent's view.focus shows.
  const peaks = staticResultsOf(results.summary)?.peaks ?? null
  const weakest = peaks === null || peaks.safetyFactor.min === null ? null : peaks.governing
  const statics = staticSummaryOf(results.summary)
  // A mesh study checks these very results: offered while they are up to date and nothing runs.
  const converge = statics === null || stale || running ? null : () => runCommand("study.converge")
  // The design goal's candidates, under the goal as their heading; none without a goal. Below the
  // details, and in the same scroll as them when they are open: nothing is cut off mid-row.
  const candidates = snap.design ? (
    <>
      <Separator />
      <section
        aria-label="Candidates"
        className={cn("grid shrink-0 gap-1.5 px-4 pt-3 pb-3.5", stale && "opacity-60")}
      >
        <h3 className="text-sm font-medium text-balance">{snap.design.title}</h3>
        <Candidates design={snap.design} snap={snap} />
      </section>
    </>
  ) : null

  return (
    <div className="flex min-h-0 flex-col">
      <section
        aria-label="Verdict"
        data-stable-slot="verdict"
        title={`Run finished ${formatTime(results.finishedAt)}`}
        className="flex shrink-0 flex-col gap-3 px-4 pt-3.5 pb-3.5"
      >
        <div className={cn("flex flex-col gap-1.5", stale && "opacity-60")}>
          <h2 data-stable-part="headline" className="text-base font-semibold">
            <VerdictHeadline h={v.title} />
          </h2>
          {/* The judged numbers and where it is weakest. Each fact keeps its number with its
              label; lines break only between facts. The rest is in the details and the report. */}
          <p className="tnum text-sm text-pretty">
            {v.brief.map((f) => (
              <Fragment key={f}>
                <span className="whitespace-nowrap">{f}</span>{" "}
              </Fragment>
            ))}
            {v.place}
          </p>
          {/* A setup warning the run was made with: it says what the verdict is worth. */}
          {standing.map((w) => (
            <p key={w} className="text-sm text-pretty">
              {w}
            </p>
          ))}
          {/* Since the last run, in one short line; the full words one click away. */}
          {change === null ? null : <p className="tnum text-sm text-pretty">{change}</p>}
          {/* A stress peak left out of the verdict, said once; its numbers behind "Why". */}
          <LeftOut spots={v.singular} canFillet={canFillet} defaultOpen={spotsOpen} />
          {v.history ? (
            <Fold title="Temperature over time">
              <HistoryChart history={v.history} limit={temperatureLimitOf(snap.analysis)} />
            </Fold>
          ) : null}
          {v.heat ? <HeatBudgetTable budget={v.heat} /> : null}
        </div>
        {/* One row: the trust control, then the actions. When the panel is too narrow for all of
            them (a long trust word), the actions move down together, never one alone. */}
        <div data-stable-part="actions" className="flex flex-wrap items-center gap-x-1.5 gap-y-2">
          {/* How far to trust it, opening everything secondary: checks, mesh, the full change,
              reactions. Folded by default; a failed check opens it. */}
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-controls="verdict-details"
            className="-ml-2"
            onClick={() => onOpenChange(!open)}
          >
            <QualityWord badge={v.badge} />
            <Icon
              name="chevron-right"
              size="sm"
              data-icon="inline-end"
              className={cn("chevron-motion", open && "rotate-90")}
            />
          </Button>
          <span className="flex flex-wrap items-center gap-1.5">
            {weakest ? (
              <Button variant="outline" size="sm" onClick={() => showWeakestSpot(weakest)}>
                Show weakest spot
              </Button>
            ) : null}
            {v.fix ? <FixButton fix={v.fix} /> : null}
            <Button variant="outline" size="sm" onClick={() => runCommand("report.open")}>
              {commandById("report.open").label}
            </Button>
          </span>
        </div>
        {/* Out of date: one row says why and offers the run; the result above steps back. It is the
            card's last row, so going stale (often an agent's edit, with nobody touching the card)
            grows the card downward and never moves the headline or the actions under the pointer. */}
        {stale ? (
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 text-sm text-pretty">
              {running ? STALE_RUNNING : personWords(results.staleReason ?? STALE_CHANGED)}
            </p>
            {running ? null : (
              <Button
                variant="outline"
                size="sm"
                className="shrink-0"
                disabled={blocked}
                onClick={() => void exec({ cmd: "study.run" })}
              >
                Run again
              </Button>
            )}
          </div>
        ) : null}
        {/* The part's file changed on disk: offered as the next run, below everything else. */}
        {snap.follow ? <PartChangedRow follow={snap.follow} running={running} /> : null}
      </section>
      {open ? (
        <>
          <Separator />
          <ScrollArea className="min-h-0 flex-1">
            <div
              id="verdict-details"
              className={cn("panel-enter grid gap-4 px-4 pt-3 pb-4", stale && "opacity-60")}
              data-side="bottom"
            >
              {/* How far to trust it: each check a step that opens to say what was checked. */}
              {/* The singularity check is the card's "Left out" line: not said a second time. */}
              <TrustSteps
                checks={
                  v.singular.length > 0 ? v.checks.filter((c) => c.id !== "singularity") : v.checks
                }
                mesh={v.mesh}
                study={statics?.meshStudy ?? null}
                converge={converge}
              />
              {notes.length > 0 ? (
                <ul className="grid gap-1 pl-[22px] text-xs">
                  {notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              ) : null}
              {results.summary.diff || results.summary.design ? (
                <Fold title="What changed" className="pl-[22px]">
                  <div className="grid gap-1.5">
                    {results.summary.diff ? <VerdictDiffLine diff={results.summary.diff} /> : null}
                    {results.summary.design ? (
                      <p className="tnum text-sm text-pretty">{results.summary.design.line}</p>
                    ) : null}
                  </div>
                </Fold>
              ) : null}
              <Reactions snap={snap} />
              <Contacts snap={snap} />
              <ConnectorForces snap={snap} />
              <BoltedJoints snap={snap} />
            </div>
            {candidates}
          </ScrollArea>
        </>
      ) : null}
      {open ? null : candidates}
    </div>
  )
}
