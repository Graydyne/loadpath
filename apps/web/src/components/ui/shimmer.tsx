import { cn } from "cn"

/**
 * A word with a highlight sweeping across it, for the stage a job is in ("Meshing", "Solving").
 * The highlight is a bright copy of the word behind a moving window; the copy moves the other way
 * by the same amount, so the letters stay put and only `translate` animates, on the compositor
 * (styles.css `.stage-shimmer`). Under reduced motion it is the plain word.
 */
function Shimmer({
  children,
  className,
  ...props
}: Omit<React.ComponentProps<"span">, "children"> & { children: string }) {
  return (
    <span data-slot="shimmer" className={cn("stage-shimmer", className)} {...props}>
      {children}
      <span aria-hidden className="stage-shimmer-window">
        <span className="stage-shimmer-band">
          <span className="stage-shimmer-ink">{children}</span>
        </span>
      </span>
    </span>
  )
}

export { Shimmer }
