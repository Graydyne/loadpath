import type { ReactNode } from "react"
import { Icon } from "@/components/icon"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"

/**
 * One quiet disclosure for the results panel: its title as a small text button with a chevron,
 * closed by default, so a detail is one click away without taking room ("What changed",
 * "Reaction forces"). The panel's one way to hold something back.
 */
export function Fold({
  title,
  children,
  className,
}: {
  title: string
  children: ReactNode
  className?: string
}) {
  return (
    <Collapsible className={cn("flex flex-col", className)}>
      <CollapsibleTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="group/fold -ml-2 self-start text-xs font-normal aria-expanded:bg-transparent"
          />
        }
      >
        {title}
        <Icon
          name="chevron-right"
          size="sm"
          data-icon="inline-end"
          className="transition-transform duration-150 group-aria-expanded/fold:rotate-90"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-1">{children}</CollapsibleContent>
    </Collapsible>
  )
}
