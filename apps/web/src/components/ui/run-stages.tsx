import { RUN_STAGES, type RunStage } from "@loadpath/contracts"
import { cn } from "cn"
import { Steps } from "loading-dev"

/*
 * The run's stages, drawn with loading.dev Steps: its four segments are the four RUN_STAGES
 * (test/loading-indicators.test.ts holds the two counts together). Stages already done take the
 * progress bar's fill, the current one breathes, the rest sit on the bar's track colour. It goes
 * beside the stage word and the percent, never instead of them.
 */
const SEGMENT = ".run-stages .ld-steps-segment"
const at = (i: number) => `.run-stages[data-at="${i}"] .ld-steps-segment`
const css = `
${SEGMENT} {
  animation: none;
  opacity: 1;
  fill: var(--press);
}
${RUN_STAGES.map((_, i) => `${at(i)}:nth-child(-n + ${i + 1})`).join(",\n")} {
  fill: var(--primary);
}
${RUN_STAGES.map((_, i) => `${at(i)}:nth-child(${i + 1})`).join(",\n")} {
  animation: run-stage-breathe 1600ms ease-in-out infinite alternate;
}
@keyframes run-stage-breathe {
  to {
    opacity: 0.35;
  }
}
@media (prefers-reduced-motion: reduce) {
  ${SEGMENT} {
    animation: none !important;
  }
}
`

function RunStages({ stage, className }: { stage: RunStage; className?: string }) {
  const i = RUN_STAGES.indexOf(stage)
  return (
    <span
      data-slot="run-stages"
      data-at={i}
      role="img"
      aria-label={`Stage ${i + 1} of ${RUN_STAGES.length}`}
      className={cn("run-stages inline-flex size-3.5 shrink-0", className)}
    >
      <style href="loadpath-run-stages" precedence="loadpath">
        {css}
      </style>
      <Steps size={14} />
    </span>
  )
}

export { RunStages }
