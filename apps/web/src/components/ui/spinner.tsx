import { cn } from "cn"
import { Arc } from "loading-dev"

/**
 * The one loading indicator (loading.dev Arc, 14px, currentColor), for waits with no measurable
 * progress. It stays invisible for the first 300ms so quick waits show nothing; the space is
 * kept so nothing shifts when it appears. The inner box turns (styles.css `.spinner-turn`) so the
 * motion is composited; still under reduced motion.
 */
function Spinner({ className, label = "Loading" }: { className?: string; label?: string }) {
  return (
    <span
      data-slot="spinner"
      role="status"
      aria-label={label}
      className={cn("spinner-delay inline-flex size-3.5 shrink-0", className)}
    >
      <span className="spinner-turn inline-flex">
        <Arc size={14} />
      </span>
    </span>
  )
}

export { Spinner }
