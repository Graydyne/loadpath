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
      <TooltipContent side={side} className="max-w-72">
        {/* One line of words: "Run study ⌘R", or "Label. Detail." as one sentence, never a grey
            second line. The shortcut is a key hint after the label, not a key cap. */}
        <span className="text-pretty">
          <span className="font-medium">{label}</span>
          {detail ? (
            <>
              {typeof label === "string" && !/[.?!:…]$/.test(label) ? ". " : " "}
              {detail}
            </>
          ) : null}
          {shortcut ? (
            <span data-shortcut className="ml-1.5 text-tip-dim">
              {shortcutLabel(shortcut)}
            </span>
          ) : null}
        </span>
      </TooltipContent>
    </Tooltip>
  )
}
