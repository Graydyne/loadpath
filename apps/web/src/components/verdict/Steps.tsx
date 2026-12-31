import { type ReactNode, useState } from "react"
import type { MeshStudy } from "@loadpath/contracts"
import { meshStudyTable } from "@loadpath/text"
import type { CheckStatus, CheckLine } from "@/lib/verdict"
import type { RunStep } from "@/lib/tool-rows"
import { STAGE_WORDS } from "@/lib/tool-rows"
import { Icon } from "@/components/icon"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { exec } from "@/state/session-store"
import { fixFaces, fixLabel } from "@/lib/suggested-fix"
import { useUi } from "@/state/ui-store"
import { cn } from "@/lib/utils"

/*
 * Steps: a short ordered list whose markers sit on one hairline rail, after prompt-kit's Steps and
 * Chain of Thought (MIT, ported onto our tokens and Base UI's Collapsible, no code copied). The
 * rail runs from each marker down to the next and stops at the last.
 */

/** The marker column and the rail through it; the rail stops at the last step. */
const STEP =
  "relative grid grid-cols-[14px_minmax(0,1fr)] items-start gap-x-2 pb-1.5 last:pb-0 before:absolute before:top-5 before:bottom-0.5 before:left-[6.5px] before:w-px before:bg-line-strong last:before:hidden"

function Steps({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <ol aria-label={label} className={cn("grid text-xs", className)}>
      {children}
    </ol>
  )
}

/** One step: its marker on the rail, then what it says. */
function Step({
  marker,
  children,
  onPointerEnter,
  onPointerLeave,
}: {
  marker: ReactNode
  children: ReactNode
  onPointerEnter?: () => void
  onPointerLeave?: () => void
}) {
  return (
    <li className={STEP} onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
      <span className="flex h-5 items-center justify-center">{marker}</span>
      <div className="min-w-0">{children}</div>
    </li>
  )
}

/** A step to come or going: a hollow or filled dot on the rail. */
function Dot({ filled, label }: { filled: boolean; label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "size-2 rounded-full border",
        filled ? "border-primary bg-primary" : "border-line-focus bg-background",
      )}
    />
  )
}

/**
 * The run's stages as steps while it goes: "Meshed", "Solving", then the two to come. The
 * stage going is the only one in the medium weight; nothing animates.
 */
export function RunSteps({ steps }: { steps: readonly RunStep[] }) {
  return (
    <Steps label="Run stages">
      {steps.map((s) => (
        <Step
          key={s.stage}
          marker={
            s.state === "done" ? (
              <Icon name="check" size="sm" label="Done" className="text-dim" />
            ) : (
              <Dot filled={s.state === "now"} label={s.state === "now" ? "Going" : "To come"} />
            )
          }
        >
          <p className={cn("flex h-5 items-center", s.state === "now" && "font-medium")}>
            {s.state === "done" ? STAGE_WORDS[s.stage].done : STAGE_WORDS[s.stage].now}
          </p>
        </Step>
      ))}
    </Steps>
  )
}

/** Check marks are ink; the shape tells pass from warning. Only a fail takes colour. */
export function StatusIcon({ s }: { s: CheckStatus }) {
  if (s === "pass") return <Icon name="check" size="sm" label="Pass" className="text-dim" />
  if (s === "warn")
    return <Icon name="triangle-alert" size="sm" label="Warning" className="text-foreground" />
  return <Icon name="x" size="sm" label="Fail" className="text-fail" />
}

/** A text action: no box, the verb is the affordance; body ink, underlined on hover. */
const TEXT_ACTION =
  "h-auto rounded-sm px-0 py-0 text-xs font-normal text-foreground underline-offset-4 hover:bg-transparent hover:underline aria-expanded:bg-transparent"

/**
 * One trust check as a step: what was checked and how it came out on the row ("Equilibrium
 * Reactions balance the loads"), and opened, the session's sentence with its numbers and limit,
 * and the fix when there is one. A check that did not pass starts open.
 */
function TrustStep({ c, study }: { c: CheckLine; study: MeshStudy | null }) {
  const fix = c.fix
  const setPreview = useUi((s) => s.setPreview)
  // A check whose fix names faces (a bond that missed part of its face) shows them while hovered.
  const faces = fix === null || c.status === "pass" ? [] : fixFaces(fix)
  const show =
    faces.length === 0
      ? {}
      : {
          onPointerEnter: () => setPreview("failure", faces),
          onPointerLeave: () => setPreview("failure", null),
        }
  const canGoFiner =
    c.id === "meshIndependence" && c.status !== "pass" && study?.direction === "coarser"
  const meshes = c.id === "meshIndependence" ? study : null
  // The card's lead gives this check's reason: with nothing else to show, there is nothing to open.
  if (c.message === null && fix === null && meshes === null)
    return (
      <Step marker={<StatusIcon s={c.status} />} {...show}>
        <p className="flex min-h-5 gap-2 py-0.5">
          <span className="w-[88px] shrink-0 text-dim">{c.label}</span>
          <span className="min-w-0 flex-1 text-pretty">{c.line}</span>
        </p>
      </Step>
    )
  return (
    <Step marker={<StatusIcon s={c.status} />} {...show}>
      <Collapsible defaultOpen={c.status !== "pass"}>
        <CollapsibleTrigger
          render={
            <Button
              variant="ghost"
              className="group/trust -my-0.5 -ml-1 h-auto min-h-6 w-[calc(100%+0.25rem)] justify-start gap-2 px-1 py-0.5 text-left text-xs font-normal whitespace-normal aria-expanded:bg-transparent"
            />
          }
        >
          <span className="w-[88px] shrink-0 self-start text-dim">{c.label}</span>
          <span className="min-w-0 flex-1 self-start text-pretty">{c.line}</span>
          <Icon
            name="chevron-right"
            size="sm"
            className="mt-0.5 self-start text-dim chevron-motion group-aria-expanded/trust:rotate-90"
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-1 pr-1 pb-1 pl-24">
          <p className="text-pretty">
            {c.message}
            {fix ? (
              <>
                {" "}
                <Button variant="ghost" className={TEXT_ACTION} onClick={() => void exec(fix)}>
                  {fixLabel(fix)}
                </Button>
              </>
            ) : null}
            {canGoFiner ? (
              <>
                {" "}
                <Button
                  variant="ghost"
                  className={TEXT_ACTION}
                  onClick={() => void exec({ cmd: "study.converge", finer: true })}
                >
                  Check with finer meshes
                </Button>
              </>
            ) : null}
          </p>
          {meshes === null ? null : <MeshStudyRows study={meshes} />}
        </CollapsibleContent>
      </Collapsible>
    </Step>
  )
}

/** A mesh study's three meshes, finest first, with each quantity on each: no chart. */
function MeshStudyRows({ study }: { study: MeshStudy }) {
  const table = meshStudyTable(study)
  if (table.rows.length === 0) return null
  return (
    <Table aria-label="Mesh study" className="mt-2 text-xs">
      <TableHeader>
        <TableRow>
          {table.columns.map((h) => (
            <TableHead key={h} className="h-6 px-1 text-xs font-normal text-dim">
              {h}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {table.rows.map((row) => (
          <TableRow key={row[0]}>
            {row.map((cell, i) => (
              <TableCell key={table.columns[i]} className="tnum px-1 py-1">
                {cell}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

/**
 * The verdict's trust checks as steps, each one opening to say what was checked, and the mesh as
 * the last step: a fact, not a check, so it has a neutral mark and nothing to open. Until a mesh
 * study has been made, the mesh step offers one (`converge`, null when it cannot run now).
 */
export function TrustSteps({
  checks,
  mesh,
  study = null,
  converge = null,
}: {
  checks: readonly CheckLine[]
  mesh: string
  study?: MeshStudy | null
  converge?: (() => void) | null
}) {
  // A check that warns or fails comes first, alone; the passing ones wait behind one action.
  const problems = checks.filter((c) => c.status !== "pass")
  const [allShown, setAllShown] = useState(false)
  const folded = problems.length > 0 && !allShown
  const passing = checks.length - problems.length
  return (
    <Steps label="Quality checks">
      {(folded ? problems : [...problems, ...checks.filter((c) => c.status === "pass")]).map(
        (c) => (
          <TrustStep key={c.id} c={c} study={study} />
        ),
      )}
      {folded ? (
        <Step marker={<span aria-hidden />}>
          <Button variant="ghost" className={TEXT_ACTION} onClick={() => setAllShown(true)}>
            {passing === 1
              ? "Show the check that passed"
              : `Show the ${passing} checks that passed`}
          </Button>
        </Step>
      ) : null}
      <Step marker={<Icon name="mesh" size="sm" label="Mesh" className="text-dim" />}>
        <p className="flex min-h-5 items-start gap-2 py-0.5">
          <span className="w-[88px] shrink-0 text-dim">Mesh</span>
          <span className="tnum min-w-0 flex-1">
            {mesh}
            {study === null && converge !== null ? (
              <>
                {" "}
                <Button variant="ghost" className={TEXT_ACTION} onClick={converge}>
                  Check mesh independence
                </Button>
              </>
            ) : null}
          </span>
        </p>
      </Step>
    </Steps>
  )
}
