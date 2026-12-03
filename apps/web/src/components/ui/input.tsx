import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "cn"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-raised disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-fail-soft md:text-sm dark:bg-field dark:disabled:bg-raised dark:aria-invalid:border-fail dark:aria-invalid:ring-fail-soft",
        className,
      )}
      {...props}
    />
  )
}

export { Input }
