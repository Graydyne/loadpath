import { cn } from "@/lib/utils"
import { splitForMiddle } from "@/lib/middle-truncate"

/**
 * A file or set name that gives way in the middle, "SUP-4471-02_Mou…Bracket_revC.step", with the
 * whole name on hover. The tail keeps at most three quarters of the box, so a box narrower than
 * the tail still holds it (cut at its end).
 */
export function MiddleName({
  name,
  className,
  titled = true,
}: {
  name: string
  className?: string
  /** False where a tooltip around it already says the whole name. */
  titled?: boolean
}) {
  const { head, tail } = splitForMiddle(name)
  return (
    <span
      data-middle-name
      title={titled ? name : undefined}
      className={cn("flex min-w-0", className)}
    >
      <span className="min-w-0 truncate whitespace-pre">{head}</span>
      {tail === "" ? null : (
        <span className="max-w-3/4 shrink-0 truncate whitespace-pre">{tail}</span>
      )}
    </span>
  )
}
