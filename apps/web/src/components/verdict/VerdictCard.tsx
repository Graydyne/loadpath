import { Check, ChevronRight, TriangleAlert, X } from "lucide-react"
import { useState } from "react"
import type { Author, SuggestedFix } from "@loadpath/contracts"
import { runCommand } from "../../lib/commands"
import { fixLabel } from "../../lib/suggested-fix"
import { formatNumber } from "@loadpath/contracts"
import { formatClock } from "../../lib/format"
import { directionText, reactionName, loadsOf, supportsOf } from "../../lib/study-view"
import {
  BADGE,
  verdictView,
  type CheckStatus,
  type Headline,
  type QualityBadge,
  type SingularSpot,
} from "../../lib/verdict"
import type { StudySnapshot } from "../../protocol"
import { exec, useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { AuthorBadge } from "@/components/common/AuthorBadge"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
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
import { cn } from "@/lib/utils"

/** A text action: no box, the verb is the affordance. */
const TEXT_ACTION =
  "h-auto rounded-sm px-0 py-0 font-normal text-dim underline-offset-4 hover:bg-transparent hover:text-foreground hover:underline aria-expanded:bg-transparent"

/** Check marks are ink; the shape tells pass from warning. Only a fail takes colour. */
export function StatusIcon({ s }: { s: CheckStatus }) {
  if (s === "pass")
    return <Check className="size-3.5 text-dim" strokeWidth={2.5} aria-label="Pass" />
  if (s === "warn")
    return (
      <TriangleAlert className="size-3.5 text-foreground" strokeWidth={2.2} aria-label="Warning" />
    )
  return <X className="size-3.5 text-fail" strokeWidth={2.5} aria-label="Fail" />
}

/** The quality as a word with a small dot (DESIGN.md: never a pill). Red only when not trusted. */
export function QualityWord({ badge }: { badge: QualityBadge }) {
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

function Spot({ s, canFillet }: { s: SingularSpot; canFillet: boolean }) {
  const [open, setOpen] = useState(false)
  const focusAt = useUi((u) => u.focusAt)
  return (
    <li className="py-1">
      <div className="flex items-start gap-2">
        <span
          aria-hidden
          className="mt-1.5 size-2 shrink-0 rotate-45 rounded-[1px] border border-warn bg-[repeating-linear-gradient(45deg,var(--vp-above)_0_1.5px,transparent_1.5px_3px)]"
        />
        <p className="min-w-0 flex-1 text-xs">
          {s.place}, <span className="tnum">{s.growth}</span> on refinement
        </p>
        <Button
          variant="ghost"
          aria-expanded={open}
          className={cn(TEXT_ACTION, "text-xs")}
          onClick={() => setOpen((o) => !o)}
        >
          Why
          <ChevronRight
            data-icon="inline-end"
            className={cn("transition-transform duration-150", open && "rotate-90")}
          />
        </Button>
      </div>
      {open ? (
        <div className="panel-enter mt-1.5 grid gap-2 pl-4 text-xs text-dim" data-side="bottom">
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
            <Tip
              label="Add a 2 mm fillet in SolidCraft"
              detail={
                canFillet
                  ? "Changes the linked part; the study reruns with the same setup."
                  : "Link the part to SolidCraft first."
              }
            >
              <Button
                variant="ghost"
                className={TEXT_ACTION}
                disabled={!canFillet}
                focusableWhenDisabled
                onClick={async () => {
                  const r = await exec({
                    cmd: "geometry.import",
                    path: "solidcraft://active?fillet=2",
                  })
                  if (r.ok) await exec({ cmd: "study.run" })
                }}
              >
                Add a fillet
              </Button>
            </Tip>
          </div>
        </div>
      ) : null}
    </li>
  )
}

function SetupRow({ k, v, author }: { k: string; v: string; author: Author | null }) {
  return (
    <div className="flex items-center gap-2 py-1">
      <dt className="w-24 shrink-0 text-dim">{k}</dt>
      <dd className="min-w-0 flex-1 truncate">{v}</dd>
      {author ? <AuthorBadge author={author} /> : <span className="size-4" />}
    </div>
  )
}

/** Reaction component, with solver noise shown as 0. */
const n = (v: number) => formatNumber(Math.abs(v) < 1e-6 ? 0 : v)

function Details({ snap }: { snap: StudySnapshot }) {
  const results = snap.results
  if (!results) return null
  const s = results.summary
  return (
    <section aria-label="Reactions and setup" className="grid gap-4">
      <div>
        <h3 className="mb-1.5 text-xs font-medium text-dim">Reaction forces, N</h3>
        <Table className="text-xs">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-7 pl-0 font-normal text-dim">Fixture</TableHead>
              <TableHead className="h-7 text-right font-normal text-dim">Fx</TableHead>
              <TableHead className="h-7 text-right font-normal text-dim">Fy</TableHead>
              <TableHead className="h-7 pr-0 text-right font-normal text-dim">Fz</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {s.reactions.map((r) => (
              <TableRow key={r.itemId} className="hover:bg-transparent">
                <TableCell className="max-w-0 truncate py-1.5 pl-0">
                  {reactionName(snap, r)}
                </TableCell>
                <TableCell numeric className="py-1.5">
                  {n(r.force[0])}
                </TableCell>
                <TableCell numeric className="py-1.5">
                  {n(r.force[1])}
                </TableCell>
                <TableCell numeric className="py-1.5 pr-0">
                  {n(r.force[2])}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div>
        <h3 className="mb-1 text-xs font-medium text-dim">Setup</h3>
        <dl className="text-xs">
          {snap.material ? (
            <SetupRow k="Material" v={snap.material.name} author={snap.material.createdBy} />
          ) : null}
          {supportsOf(snap)
            .filter((x) => !x.suppressed)
            .map((x) => (
              <SetupRow key={x.id} k="Fixture" v={x.label} author={x.createdBy} />
            ))}
          {loadsOf(snap)
            .filter((x) => !x.suppressed)
            .map((x) => (
              <SetupRow
                key={x.id}
                k="Load"
                v={`${x.label} · ${x.command.value}${"direction" in x.command ? ` ${directionText(x.command.direction)}` : ""}`}
                author={x.createdBy}
              />
            ))}
        </dl>
      </div>
    </section>
  )
}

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

/**
 * The key numbers as one row. Each fact keeps its words together, and the row wraps only between
 * facts: the "·" before the first fact on each line falls into the clipped margin.
 */
export function FiguresRow({
  figures,
  className,
}: {
  figures: readonly string[]
  className?: string
}) {
  if (figures.length === 0) return null
  return (
    <div className={cn("overflow-hidden", className)}>
      <ul className="tnum -ml-4 flex flex-wrap">
        {figures.map((f) => (
          <li
            key={f}
            className="whitespace-nowrap before:inline-block before:w-4 before:text-center before:text-faint before:content-['·']"
          >
            {f}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The verdict card wired to the session: the dock shows it after a run. */
export function VerdictCard({ snap }: { snap: StudySnapshot }) {
  const kind = useSession((s) => s.clientKind)
  const open = useUi((s) => s.verdictOpen)
  const setUi = useUi((s) => s.set)
  const canFillet =
    kind === "mock" ||
    (snap.geometry.status === "loaded" && snap.geometry.path.startsWith("solidcraft://"))
  return (
    <VerdictPanel
      snap={snap}
      open={open}
      onOpenChange={(o) => setUi({ verdictOpen: o })}
      canFillet={canFillet}
    />
  )
}

export function VerdictPanel({
  snap,
  open,
  onOpenChange,
  canFillet,
}: {
  snap: StudySnapshot
  open: boolean
  onOpenChange: (open: boolean) => void
  canFillet: boolean
}) {
  const setUi = useUi((s) => s.set)
  const focusAt = useUi((s) => s.focusAt)
  const results = snap.results
  if (!results) return null
  const v = verdictView(results.summary, snap.criteria, snap.material?.yield ?? null)
  const blocked = snap.problems.some((p) => p.severity === "error")
  const stale = results.stale
  const weakest = results.summary.peaks.safetyFactor.min !== null

  return (
    <div className="flex min-h-0 flex-col">
      <section
        aria-label="Verdict"
        title={`Run finished ${formatClock(results.finishedAt)}`}
        className="shrink-0 px-4 pt-3.5 pb-3.5"
      >
        {stale ? (
          <p className="mb-2 text-xs text-pretty">
            {results.staleReason ?? "The study changed after this run."}{" "}
            <Button
              variant="ghost"
              className={cn(TEXT_ACTION, "text-foreground underline")}
              disabled={blocked}
              onClick={() => void exec({ cmd: "study.run" })}
            >
              Run again
            </Button>
          </p>
        ) : null}
        <div className={cn(stale && "text-dim")}>
          <h2 className="text-base text-pretty">
            {stale ? "Last result: " : ""}
            <VerdictHeadline h={v.headline} muted={stale} />
          </h2>
          <p className="mt-1 text-sm text-pretty text-dim">
            {v.place}{" "}
            <Button
              variant="ghost"
              aria-expanded={open}
              aria-controls="verdict-details"
              className={cn(TEXT_ACTION, "inline text-sm", stale ? "text-dim" : "text-foreground")}
              onClick={() => onOpenChange(!open)}
            >
              <QualityWord badge={v.badge} />
              {open ? "" : " ›"}
            </Button>
          </p>
          <FiguresRow figures={v.figures} className="mt-2.5 text-xs" />
        </div>
        <p className="mt-3 flex flex-wrap items-center gap-x-2 text-xs">
          {weakest ? (
            <>
              <Button
                variant="ghost"
                className={TEXT_ACTION}
                onClick={() => {
                  setUi({ plot: "safetyFactor" })
                  focusAt(results.summary.peaks.safetyFactor.at)
                }}
              >
                Show weakest spot
              </Button>
              <span aria-hidden className="text-faint">
                ·
              </span>
            </>
          ) : null}
          {v.fix ? (
            <>
              <FixAction fix={v.fix} />
              <span aria-hidden className="text-faint">
                ·
              </span>
            </>
          ) : null}
          <Button variant="ghost" className={TEXT_ACTION} onClick={() => runCommand("report.open")}>
            Report
          </Button>
        </p>
      </section>
      {open ? (
        <>
          <Separator />
          <ScrollArea className="min-h-0 flex-1">
            <div
              id="verdict-details"
              className="panel-enter grid gap-4 px-4 pt-3 pb-4"
              data-side="bottom"
            >
              <section aria-label="Quality checks">
                <ul className="grid gap-1.5">
                  {v.checks.map((c) => (
                    <li
                      key={c.id}
                      className="grid grid-cols-[14px_88px_1fr] items-start gap-x-2 text-xs"
                    >
                      <span className="mt-0.5">
                        <StatusIcon s={c.status} />
                      </span>
                      <span className="text-dim">{c.label}</span>
                      <span>
                        {c.line}
                        {c.detail ? `. ${c.detail}` : ""}
                        {c.fix ? (
                          <>
                            {" "}
                            <FixAction fix={c.fix} className="text-xs" />
                          </>
                        ) : null}
                      </span>
                    </li>
                  ))}
                  <li className="tnum grid grid-cols-[14px_88px_1fr] gap-x-2 text-xs">
                    <span />
                    <span className="text-dim">Mesh</span>
                    <span>{v.mesh}</span>
                  </li>
                </ul>
              </section>
              {v.singular.length > 0 ? (
                <section aria-label="Singular edges">
                  <h3 className="mb-1.5 text-xs font-medium">
                    Left out of the peak, not real values
                  </h3>
                  <ul className="grid gap-1">
                    {v.singular.map((s) => (
                      <Spot key={s.key} s={s} canFillet={canFillet} />
                    ))}
                  </ul>
                </section>
              ) : null}
              {v.notes.length > 0 ? (
                <ul className="grid gap-1 text-xs text-dim">
                  {v.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              ) : null}
              <Details snap={snap} />
            </div>
          </ScrollArea>
        </>
      ) : null}
    </div>
  )
}
