import { targetsLine } from "../../lib/analysis-kinds"
import { Icon } from "../icon"
import { useEffect, useRef, type ReactNode } from "react"
import { Tip } from "@/components/common/Tip"
import { plural, type Problem, type ProblemCode } from "@loadpath/contracts"
import { runCommand, runFix } from "../shell/command-context"
import { ConfirmStep, confirmOf } from "./ConfirmStep"
import { problemFix, problemText } from "../../lib/problems"
import { type MotionPreviewProps, motionPreviewProps } from "../../lib/motion-preview"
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

/**
 * One checklist row: a ring that fills when the step is done, the step's name and, once set, its
 * value on the same line. What a step means is in the name's tooltip, never a grey hint after it.
 * Every action is a ghost button in one fixed-width column, so their edges line up.
 */
function Step({
  done,
  title,
  hint,
  value,
  action,
  preview,
}: {
  done: boolean
  title: ReactNode
  hint?: string
  value?: ReactNode
  action: ReactNode
  /** Hover and focus handlers that show the row's problem on the part. */
  preview?: MotionPreviewProps
}) {
  const name = <span className={cn("font-medium", value ? "shrink-0" : "min-w-0")}>{title}</span>
  return (
    <Item role="listitem" size="xs" className="px-0" data-todo={done ? undefined : ""} {...preview}>
      <ItemMedia>
        {/* The same ring in both states, filled with a check when done, so rows never shift. */}
        <span
          role="img"
          aria-label={done ? "Done" : "To do"}
          className={cn(
            "flex size-4 items-center justify-center rounded-full ring-1 ring-input",
            done && "bg-raised text-foreground",
          )}
        >
          {done ? <Icon name="check" size="xs" /> : null}
        </span>
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="w-full min-w-0 font-normal">
          {hint ? <Tip label={hint}>{name}</Tip> : name}
          {value ? <span className="truncate">{value}</span> : null}
        </ItemTitle>
      </ItemContent>
      <ItemActions className="w-16 justify-end">{action}</ItemActions>
    </Item>
  )
}

const ACTION = "w-full"

/** A blocking problem that is not one of the setup steps, with the action that fixes it. */
function ProblemStep({ problem: p, snap }: { problem: Problem; snap: StudySnapshot }) {
  const fix = problemFix(p, snap)
  const action = fix ? (
    <Button size="sm" variant="ghost" className={ACTION} onClick={() => runFix(fix)}>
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
      preview={motionPreviewProps(p)}
    />
  )
}

/**
 * Before the first run, while something still blocks it: the setup as a short checklist, each step
 * with its next action. The mesh has a default, so it is not a step; Run lives in the command bar.
 * The Run button's problem count points here (`guideFlash`): the first open step takes focus.
 */
export function SetupGuide({ snap }: { snap: StudySnapshot }) {
  const openEditor = useUi((s) => s.openEditor)
  const flash = useUi((s) => s.guideFlash)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (flash === 0) return
    list.current?.querySelector<HTMLElement>("[data-todo] button")?.focus()
  }, [flash])
  const sup = supportsOf(snap).filter((s) => !s.suppressed)
  const loads = loadsOf(snap).filter((s) => !s.suppressed)
  const targets = targetsLine(snap.analysis)
  const { left, problems } = setupProgress(snap)
  return (
    <div className="flex min-h-0 flex-col">
      <ScrollArea className="min-h-0 flex-1">
        <div className="px-4 pt-3.5 pb-2">
          <h2 className="text-base font-medium">
            Set up the study:{" "}
            <span className="font-normal">
              {plural(left, { one: "step", other: "steps" })} left
            </span>
          </h2>

          <ItemGroup
            ref={list}
            role="list"
            key={flash}
            className={cn("mt-2.5 gap-0", flash > 0 && "animate-[guide-flash_900ms_ease-out]")}
          >
            <Step
              done={snap.material !== null}
              title="Material"
              hint="What the part is made of"
              value={snap.material?.name}
              action={
                <Button
                  size="sm"
                  variant="ghost"
                  className={ACTION}
                  onClick={() => openEditor({ kind: "material" })}
                >
                  {snap.material ? "Change" : "Choose"}
                </Button>
              }
            />
            <Step
              done={sup.length > 0}
              title="Fixtures"
              hint="How the part is held"
              value={sup.length ? sup.map((x) => x.label).join(", ") : undefined}
              action={
                <Button
                  size="sm"
                  variant="ghost"
                  className={ACTION}
                  onClick={() => runCommand("fixture.advisor")}
                >
                  Add
                </Button>
              }
            />
            <Step
              done={loads.length > 0}
              title="External loads"
              hint="What pushes or pulls on it"
              value={
                loads.length
                  ? loads.map((l) => `${l.label} ${l.command.value}`).join(", ")
                  : undefined
              }
              action={
                <Button
                  size="sm"
                  variant="ghost"
                  className={ACTION}
                  onClick={() => runCommand("load.advisor")}
                >
                  Add
                </Button>
              }
            />
            <Step
              done={targets !== null}
              title={targets === null ? "Targets, optional" : "Targets"}
              hint="Needed for a pass or a fail."
              value={targets ?? undefined}
              action={
                <Button
                  size="sm"
                  variant="ghost"
                  className={ACTION}
                  onClick={() => openEditor({ kind: "study" })}
                >
                  Set
                </Button>
              }
            />
            {problems.map((p) =>
              confirmOf(p, snap) ? (
                <ConfirmStep key={`confirm-${JSON.stringify(p.command)}`} problem={p} snap={snap} />
              ) : (
                <ProblemStep key={`${p.code}-${p.items?.join() ?? ""}`} problem={p} snap={snap} />
              ),
            )}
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
