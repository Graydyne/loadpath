import { cn } from "cn"
import { Arc } from "loading-dev"

/**
 * The one loading indicator (loading.dev Arc, 14px, currentColor), for waits with no measurable
 * progress. It stays invisible for the first 300ms so quick waits show nothing; the space is
 * kept so nothing shifts when it appears. Respects reduced motion (loading-dev does).
 */
function Spinner({ className, label = "Loading" }: { className?: string; label?: string }) {
  return (
    <span
      data-slot="spinner"
      role="status"
      aria-label={label}
      className={cn("spinner-delay inline-flex size-3.5 shrink-0", className)}
    >
      <Arc size={14} />
    </span>
  )
}

export { Spinner }
