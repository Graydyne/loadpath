import { Check } from "lucide-react"
import { formatNumber, plural } from "../../lib/format"
import type { ReactNode } from "react"
import type { Problem, ProblemCode } from "@loadpath/contracts"
import { runCommand } from "../../lib/commands"
import { problemFix, problemText } from "../../lib/problems"
import { loadsOf, supportsOf } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { useUi } from "../../state/ui-store"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { ScrollArea } from "@/components/ui/scroll-area"
import { cn } from "@/lib/utils"

function Step({
  done,
  title,
  value,
  action,
}: {
  done: boolean
  title: ReactNode
  value?: ReactNode
  action: ReactNode
}) {
  return (
    <Item role="listitem" size="xs" className="px-0">
      <ItemMedia>
        {/* A checklist mark, not a numbered badge: an empty ring until the step is done. */}
        <span
          role="img"
          aria-label={done ? "Done" : "To do"}
          className={cn(
            "flex size-4 items-center justify-center rounded-full text-dim",
            done ? "bg-raised" : "ring-1 ring-input",
          )}
        >
          {done ? <Check className="size-3" strokeWidth={2.8} /> : null}
        </span>
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="w-full min-w-0 font-normal">
          <span className={cn("font-medium", value ? "shrink-0" : "min-w-0")}>{title}</span>
          {value ? <span className="truncate text-dim">{value}</span> : null}
        </ItemTitle>
      </ItemContent>
      <ItemActions>{action}</ItemActions>
    </Item>
  )
}

/** A blocking problem that is not one of the setup steps, with the action that fixes it. */
function ProblemStep({
  problem: p,
  snap,
  next,
}: {
  problem: Problem
  snap: StudySnapshot
  next: boolean
}) {
  const fix = problemFix(p)
  const action = fix ? (
    <Button size="sm" variant={next ? "default" : "ghost"} onClick={fix.run}>
      {fix.label}
    </Button>
  ) : null
  return (
    <Step
      done={false}
      title={
        <span className="font-normal whitespace-normal text-pretty">{problemText(p, snap)}</span>
      }
      action={action}
    />
  )
}

/**
 * Before the first run, while something still blocks it: the setup as a short checklist, each step
 * with its next action. The mesh has a default, so it is not a step; Run lives in the command bar.
 */
export function SetupGuide({ snap }: { snap: StudySnapshot }) {
  const openEditor = useUi((s) => s.openEditor)
  const sup = supportsOf(snap).filter((s) => !s.suppressed)
  const loads = loadsOf(snap).filter((s) => !s.suppressed)
  const criteria = snap.criteria
  const { left, problems } = setupProgress(snap)
  return (
    <div className="flex min-h-0 flex-col">
      <ScrollArea className="min-h-0 flex-1">
        <div className="px-4 pt-3.5 pb-2">
          <h2 className="text-base font-medium">
            Set up the study:{" "}
            <span className="font-normal text-dim">
              {plural(left, { one: "step", other: "steps" })} left
            </span>
          </h2>

          <ItemGroup role="list" className="mt-2.5 gap-0">
            <Step
              done={snap.material !== null}
              title="Material"
              value={snap.material?.name ?? "Not chosen"}
              action={
                <Button
                  size="sm"
                  variant={snap.material ? "ghost" : "default"}
                  onClick={() => openEditor({ kind: "material" })}
                >
                  {snap.material ? "Change" : "Choose"}
                </Button>
              }
            />
            <Step
              done={sup.length > 0}
              title="Fixtures"
              value={sup.length ? sup.map((x) => x.label).join(", ") : "How the part is held"}
              action={
                <Button
                  size="sm"
                  variant={sup.length || !snap.material ? "ghost" : "default"}
                  onClick={() => runCommand("fixture.advisor")}
                >
                  Add
                </Button>
              }
            />
            <Step
              done={loads.length > 0}
              title="External loads"
              value={
                loads.length
                  ? loads.map((l) => `${l.label} ${l.command.value}`).join(", ")
                  : "What pushes or pulls on it"
              }
              action={
                <Button
                  size="sm"
                  variant={loads.length || !snap.material || !sup.length ? "ghost" : "default"}
                  onClick={() => runCommand("load.advisor")}
                >
                  Add
                </Button>
              }
            />
            <Step
              done={criteria.targetSafetyFactor !== null}
              title="Targets"
              value={
                criteria.targetSafetyFactor !== null
                  ? `Safety factor ${formatNumber(criteria.targetSafetyFactor)}${criteria.maxDisplacement ? `, displacement ${criteria.maxDisplacement.text}` : ""}`
                  : "optional, needed for a pass or fail"
              }
              action={
                <Button size="sm" variant="ghost" onClick={() => openEditor({ kind: "study" })}>
                  Set
                </Button>
              }
            />
            {problems.map((p, i) => (
              <ProblemStep
                key={`${p.code}-${p.items?.join() ?? ""}`}
                problem={p}
                snap={snap}
                next={i === 0 && left === problems.length}
              />
            ))}
          </ItemGroup>
        </div>
      </ScrollArea>
    </div>
  )
}

/** Blocking problems the guide shows as its own steps (material, fixtures, loads). */
const STEP_CODES: ReadonlySet<ProblemCode> = new Set([
  "NoGeometry",
  "NoMaterial",
  "NoSupports",
  "NoLoads",
])

/**
 * What still blocks the run, as the setup guide shows it: the missing setup steps, plus every
 * other blocking problem as a row of its own, so "steps left" always matches the rows shown.
 */
export function setupProgress(snap: StudySnapshot): {
  readonly left: number
  readonly problems: readonly Problem[]
} {
  const errors = snap.problems.filter((p) => p.severity === "error")
  const problems = errors.filter((p) => !STEP_CODES.has(p.code))
  return { left: errors.length, problems }
}
