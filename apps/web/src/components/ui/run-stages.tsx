import { RUN_STAGES, type RunStage } from "@loadpath/contracts"
import { cn } from "cn"
import { Steps } from "loading-dev"

/*
 * The run's stages, drawn with loading.dev Steps: its four segments are the four RUN_STAGES
 * (test/loading-indicators.test.ts holds the two counts together). Stages already done take the
 * progress bar's fill, the current one breathes, the rest sit on the bar's track colour. It goes
 * beside the stage word and the percent, never instead of them.
 *
 * The breathing segment is an HTML box laid over Steps' rect (single row: x = 1 + 6i, y = 9, 4 by 6
 * in a 24 viewBox, rx 1.25), because opacity on an SVG child repaints every frame and on an HTML
 * box it is composited (test/composited-loops.test.ts).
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
  fill: transparent;
}
.run-stage-now {
  position: absolute;
  top: calc(9 / 24 * 100%);
  width: calc(4 / 24 * 100%);
  height: calc(6 / 24 * 100%);
  border-radius: calc(1.25 / 4 * 100%) / calc(1.25 / 6 * 100%);
  background: var(--primary);
  animation: run-stage-breathe 1600ms ease-in-out infinite alternate;
}
${RUN_STAGES.map((_, i) => `.run-stages[data-at="${i}"] .run-stage-now { left: calc(${1 + 6 * i} / 24 * 100%); }`).join("\n")}
@keyframes run-stage-breathe {
  to {
    opacity: 0.35;
  }
}
@media (prefers-reduced-motion: reduce) {
  ${SEGMENT},
  .run-stage-now {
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
      className={cn("run-stages relative inline-flex size-3.5 shrink-0", className)}
    >
      <style href="loadpath-run-stages" precedence="loadpath">
        {css}
      </style>
      <Steps size={14} />
      <span aria-hidden className="run-stage-now" />
    </span>
  )
}

export { RunStages }
