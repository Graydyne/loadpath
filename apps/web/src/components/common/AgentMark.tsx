import { cn } from "@/lib/utils"

/**
 * The one agent marker: a small dot in the agent colour, centred in a 16px status slot. No
 * sparkles (design rule `no-sparkles`): it says "an agent did this" as quietly as the warning mark
 * beside it. `working` pulses it while the agent is acting.
 */
export function AgentMark({
  working = false,
  className,
}: {
  working?: boolean
  className?: string
}) {
  return (
    <span aria-hidden className={cn("flex size-4 shrink-0 items-center justify-center", className)}>
      <span
        className={cn(
          "size-1.5 rounded-full bg-agent",
          working && "animate-[agent-pulse_1.2s_ease-in-out_infinite]",
        )}
      />
    </span>
  )
}
