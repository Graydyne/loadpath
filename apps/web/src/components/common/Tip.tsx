import type { ReactElement, ReactNode } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { shortcutLabel } from "@/lib/shortcuts"

export interface TipProps {
  label: ReactNode
  shortcut?: string | undefined
  detail?: ReactNode
  side?: "top" | "bottom" | "left" | "right"
  children: ReactElement<Record<string, unknown>>
}

/** shadcn Tooltip with Loadpath's label + shortcut + detail layout, so every tooltip reads the same. */
export function Tip({ label, shortcut, detail, side = "bottom", children }: TipProps) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side={side} className="max-w-72 flex-col items-start gap-0.5">
        {/* "Run study ⌘R": the shortcut is dim text after the label, not a key cap. */}
        <span className="font-medium">
          {label}
          {shortcut ? (
            <span className="ml-1.5 font-normal text-tip-dim">{shortcutLabel(shortcut)}</span>
          ) : null}
        </span>
        {detail ? <span className="text-tip-dim">{detail}</span> : null}
      </TooltipContent>
    </Tooltip>
  )
}
