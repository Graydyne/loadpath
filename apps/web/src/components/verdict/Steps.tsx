import type { ReactNode } from "react"
import type { CheckStatus, CheckLine } from "@/lib/verdict"
import type { RunStep } from "@/lib/tool-rows"
import { STAGE_WORDS } from "@/lib/tool-rows"
import { Icon } from "@/components/icon"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { exec } from "@/state/session-store"
import { fixLabel } from "@/lib/suggested-fix"
import { cn } from "@/lib/utils"

/*
 * Steps: a short ordered list whose markers sit on one hairline rail, after prompt-kit's Steps and
 * Chain of Thought (MIT, ported onto our tokens and Base UI's Collapsible, no code copied). The
 * rail runs from each marker down to the next and stops at the last.
 */

/** The marker column and the rail through it; the rail stops at the last step. */
const STEP =
  "relative grid grid-cols-[14px_minmax(0,1fr)] items-start gap-x-2 pb-1.5 last:pb-0 before:absolute before:top-5 before:bottom-0.5 before:left-[6.5px] before:w-px before:bg-line-strong last:before:hidden"

export function Steps({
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
export function Step({ marker, children }: { marker: ReactNode; children: ReactNode }) {
  return (
    <li className={STEP}>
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
 * The run's stages as steps while it goes: "Meshed", "Solving 41%", then the two to come. The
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
          <p className={cn("flex h-5 items-center gap-1.5", s.state === "now" && "font-medium")}>
            {s.state === "done" ? STAGE_WORDS[s.stage].done : STAGE_WORDS[s.stage].now}
            {s.percent !== null ? <span className="tnum font-normal">{s.percent}%</span> : null}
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
function TrustStep({ c }: { c: CheckLine }) {
  const fix = c.fix
  return (
    <Step marker={<StatusIcon s={c.status} />}>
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
            className="mt-0.5 self-start text-dim transition-transform duration-150 group-aria-expanded/trust:rotate-90 motion-reduce:transition-none"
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
          </p>
        </CollapsibleContent>
      </Collapsible>
    </Step>
  )
}

/**
 * The verdict's trust checks as steps, each one opening to say what was checked, and the mesh as
 * the last step: a fact, not a check, so it has a neutral mark and nothing to open.
 */
export function TrustSteps({ checks, mesh }: { checks: readonly CheckLine[]; mesh: string }) {
  return (
    <Steps label="Quality checks">
      {checks.map((c) => (
        <TrustStep key={c.id} c={c} />
      ))}
      <Step marker={<Icon name="mesh" size="sm" label="Mesh" className="text-dim" />}>
        <p className="flex min-h-5 items-start gap-2 py-0.5">
          <span className="w-[88px] shrink-0 text-dim">Mesh</span>
          <span className="tnum min-w-0 flex-1">{mesh}</span>
        </p>
      </Step>
    </Steps>
  )
}
