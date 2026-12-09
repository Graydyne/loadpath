import {
  type Candidate,
  type ConstraintCheck,
  type DesignState,
  OBJECTIVE_TEXT,
  candidateVersionText,
  formatFactor,
  formatNumber,
  objectiveOf,
} from "@loadpath/contracts"
import { useState } from "react"
import type { StudySnapshot } from "../../protocol"
import { useUi } from "../../state/ui-store"
import { Icon } from "../icon"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { capitalise } from "@/lib/format"
import { cn } from "@/lib/utils"

/*
 * The design loop's candidates, under the goal's heading in the verdict card: one row per version
 * of the part, its number, the goal's value and the one number it must keep. The best row is
 * semibold with a check after its number; a row that cannot count says why in a few words where
 * its number would be. The last few rows show, and the best; the rest wait behind "Show all".
 * Loadpath never rewrites the CAD, so each row says its file version and run time on hover.
 */

/** Rows shown before "Show all": the newest, and the best wherever it is. */
const RECENT = 5

const KEPT_NAME: { readonly [Q in ConstraintCheck["quantity"]]: string } = {
  safetyFactor: "Safety factor",
  displacement: "Displacement",
  frequency: "First frequency",
  loadFactor: "Load factor",
}

const KEPT_VALUE: { readonly [Q in ConstraintCheck["quantity"]]: (v: number) => string } = {
  safetyFactor: formatFactor,
  displacement: (v) => `${formatNumber(v, 3)} mm`,
  frequency: (v) => `${formatNumber(v)} Hz`,
  loadFactor: formatFactor,
}

/** The one number a candidate must keep: the first constraint that is not the goal itself. */
const keptOf = (design: DesignState): ConstraintCheck["quantity"] | null => {
  const objective = objectiveOf(design.goal)
  const first = design.candidates[0]?.constraints.find((k) => k.quantity !== objective)
  return first?.quantity ?? null
}

function CandidateRow({
  c,
  best,
  kept,
}: {
  c: Candidate
  best: number | null
  kept: ConstraintCheck["quantity"] | null
}) {
  const isBest = c.n === best
  const check = kept === null ? undefined : c.constraints.find((k) => k.quantity === kept)
  const keptText =
    check === undefined || check.value === null ? "" : KEPT_VALUE[check.quantity](check.value)
  return (
    // Which file version it was, on hover: Loadpath never rewrites the CAD to go back to it.
    <TableRow
      title={candidateVersionText(c)}
      className={cn("hover:bg-transparent", isBest && "font-semibold text-foreground")}
    >
      <TableCell className="tnum w-6 py-1 pl-0 text-right">{c.n}</TableCell>
      <TableCell className="tnum py-1 whitespace-nowrap">{c.value ?? "–"}</TableCell>
      <TableCell className="tnum py-1 pr-0 text-pretty whitespace-normal">
        {c.eligible ? keptText : (c.brief ?? "can't count")}
        {/* The best is marked right after its number, so the mark reads with the row. */}
        {isBest ? (
          <Icon
            name="check"
            size="sm"
            className="ml-1.5 inline-block align-[-2px]"
            label={`Best. ${candidateVersionText(c)}`}
          />
        ) : null}
      </TableCell>
    </TableRow>
  )
}

export function Candidates({ design, snap }: { design: DesignState; snap: StudySnapshot }) {
  const setCompare = useUi((s) => s.setCompare)
  const [all, setAll] = useState(false)
  const best = design.candidates.find((c) => c.n === design.best) ?? null
  const recent = design.candidates.slice(-RECENT)
  const short = best === null || recent.includes(best) ? recent : [best, ...recent]
  const rows = all ? design.candidates : short
  const kept = keptOf(design)
  // The best run's results are still here when it is the run kept before this one.
  const bestIsPrevious =
    best !== null &&
    snap.results?.finishedAt !== best.finishedAt &&
    snap.previousResults?.finishedAt === best.finishedAt
  if (design.candidates.length === 0)
    return <p className="text-xs">Each run of a new version of the part is listed here.</p>
  return (
    <div className="grid gap-1.5">
      <Table className="text-xs">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-6 pl-0 font-normal">
              <span className="sr-only">Candidate</span>
            </TableHead>
            <TableHead className="h-6 font-normal">
              {capitalise(OBJECTIVE_TEXT[objectiveOf(design.goal)])}
            </TableHead>
            <TableHead className="h-6 pr-0 font-normal">
              {kept === null ? "" : KEPT_NAME[kept]}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((c) => (
            <CandidateRow key={c.n} c={c} best={design.best} kept={kept} />
          ))}
        </TableBody>
      </Table>
      {!all && short.length < design.candidates.length ? (
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 self-start text-xs font-normal"
          onClick={() => setAll(true)}
        >
          Show all {design.candidates.length}
        </Button>
      ) : null}
      {bestIsPrevious ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => setCompare("side-by-side")}
        >
          Compare with candidate {best.n}
        </Button>
      ) : null}
    </div>
  )
}
