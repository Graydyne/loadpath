import type { ReactNode } from "react"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { cn } from "@/lib/utils"
import { Tip } from "./Tip"

/**
 * The one field layout of the properties panel (DESIGN.md "Quantity fields are one row"): the
 * label on the left in a fixed 7rem column, the control filling the rest. Labels sit on the first
 * 28px line, so a tall control (a type list, a chip box) keeps its label at the top. What a field
 * means goes in the label's tooltip, never in a grey line under it.
 */
export const FIELD_ROW = "grid grid-cols-[7rem_minmax(0,1fr)] items-start gap-x-2 gap-y-1"
const LABEL = "flex h-7 min-w-0 items-center text-xs font-normal text-dim"

export function FieldRow({
  label,
  htmlFor,
  help,
  invalid,
  error,
  className,
  children,
  ...rest
}: {
  label: string
  htmlFor?: string
  help?: string | undefined
  invalid?: boolean
  /**
   * A field that can be refused passes its error here, `null` while it is fine: the row keeps one
   * line for it either way, so an error appearing never pushes the fields below down.
   */
  error?: ReactNode | null
  className?: string
  children: ReactNode
} & { readonly [data: `data-${string}`]: string | undefined }) {
  const text = (
    <FieldLabel htmlFor={htmlFor} className={LABEL}>
      <span className="truncate">{label}</span>
    </FieldLabel>
  )
  return (
    <Field {...rest} data-invalid={invalid || undefined} className={cn(FIELD_ROW, className)}>
      {help ? (
        <Tip label={label} detail={help}>
          {text}
        </Tip>
      ) : (
        text
      )}
      <div className="flex min-w-0 flex-col gap-1.5">
        {children}
        {error === undefined ? null : <ErrorLine error={error} className="-mt-0.5" />}
      </div>
    </Field>
  )
}

/** A labelled group of controls in the same two columns, for controls that are not one input. */
export function GroupRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className={FIELD_ROW}>
      <span className={LABEL}>
        <span className="truncate">{label}</span>
      </span>
      <div className="flex min-w-0 flex-col gap-1.5">{children}</div>
    </div>
  )
}

/**
 * The line an error appears on. It keeps its height while there is no error, so the error arriving
 * moves nothing below it (layout audit A2, A5). The only way to show a field error:
 * test/error-line.test.ts rejects FieldError anywhere else.
 */
export function ErrorLine({
  error,
  id,
  className,
}: {
  error: ReactNode | null
  id?: string
  className?: string
}) {
  return (
    <div className={cn("min-h-4 text-xs leading-4", className)}>
      {error === null ? null : (
        <FieldError id={id} className="text-xs leading-4">
          {error}
        </FieldError>
      )}
    </div>
  )
}
