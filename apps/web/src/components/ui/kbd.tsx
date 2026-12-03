import { cn } from "cn"

function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "tnum pointer-events-none inline-flex h-4 w-fit min-w-4 items-center justify-center gap-1 rounded-[3px] bg-press px-1 font-sans text-caption font-medium text-dim select-none in-data-[slot=tooltip-content]:bg-hover in-data-[slot=tooltip-content]:text-background dark:in-data-[slot=tooltip-content]:bg-hover [&_svg:not([class*='size-'])]:size-3",
        className,
      )}
      {...props}
    />
  )
}

function KbdGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <kbd
      data-slot="kbd-group"
      className={cn("inline-flex items-center gap-1", className)}
      {...props}
    />
  )
}

export { Kbd, KbdGroup }
