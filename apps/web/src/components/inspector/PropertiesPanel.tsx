import { Check } from "lucide-react"
import { useId, useState, type ReactNode } from "react"
import type { ExecError, ExecResult } from "../../protocol/rpc"
import { useUi } from "../../state/ui-store"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldContent,
  FieldLabel,
  FieldSet,
  FieldLegend,
  FieldTitle,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroupItem } from "@/components/ui/radio-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"
import type { Icon } from "../icons"

const TONE = { fixture: "text-fixture", load: "text-load", default: "text-icon" } as const

/**
 * The properties panel frame: title, sections, OK / Cancel. Enter submits; Escape cancels
 * (handled globally). `onOk` sends the command quietly; the frame closes the editor when the
 * session accepts it and otherwise keeps the refusal and its fix in view, above OK.
 */
export function PropertiesPanel({
  icon: IconC,
  title,
  subtitle,
  okDisabled,
  okReason,
  onOk,
  onCancel,
  children,
  tone = "default",
}: {
  icon: Icon
  title: string
  subtitle?: string | undefined
  okDisabled?: boolean
  okReason?: string | null
  onOk: () => Promise<ExecResult | null>
  onCancel: () => void
  children: ReactNode
  tone?: keyof typeof TONE
}) {
  const close = useUi((s) => s.closeEditor)
  const [refusal, setRefusal] = useState<ExecError | null>(null)
  const submit = async () => {
    const done = settle(await onOk())
    if (done.close) close()
    else setRefusal(done.refusal)
  }
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault()
        if (!okDisabled) void submit()
      }}
    >
      <header className="flex shrink-0 items-start gap-2.5 px-4 pt-3.5 pb-3">
        <IconC size={20} className={cn("mt-px size-5 shrink-0", TONE[tone])} />
        <div className="min-w-0 flex-1">
          {/* The subtitle runs on in the heading (DESIGN.md: no subtext). */}
          <h2 className="text-base font-medium text-pretty">
            {title}
            {subtitle ? <span className="font-normal text-dim"> · {subtitle}</span> : null}
          </h2>
        </div>
      </header>
      <Separator />
      {/* A flex column, so the viewport shrinks to the dock and scrolls instead of spilling. */}
      <ScrollArea className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-col gap-5 px-4 py-3.5">{children}</div>
      </ScrollArea>
      <Separator />
      {refusal ? (
        <p role="alert" className="px-4 pt-3 text-xs text-pretty">
          <span className="text-fail">{refusal.message}</span> {refusal.fix}
        </p>
      ) : null}
      {/* SolidWorks puts OK and Cancel first; at the foot they stay put while the form scrolls. */}
      <footer className="flex shrink-0 items-center gap-1.5 px-4 py-3">
        {okDisabled && okReason ? (
          <span className="mr-auto min-w-0 text-xs text-pretty text-dim">{okReason}</span>
        ) : (
          <span className="mr-auto" />
        )}
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={okDisabled ?? false}
          focusableWhenDisabled
          className="min-w-16"
        >
          <Check data-icon="inline-start" /> OK
        </Button>
      </footer>
    </form>
  )
}

/** A titled group of controls (shadcn FieldSet + FieldLegend). */
export function Section({
  title,
  aside,
  children,
}: {
  title: string
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <FieldSet className="gap-2">
      <div className="flex items-baseline justify-between">
        <FieldLegend className="mb-0 font-medium text-dim data-[variant=legend]:text-xs">
          {title}
        </FieldLegend>
        {aside}
      </div>
      {children}
    </FieldSet>
  )
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  mono,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  mono?: boolean
}) {
  const id = useId()
  return (
    <Field className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-x-2">
      <FieldLabel htmlFor={id} className="truncate text-xs font-normal text-dim">
        {label}
      </FieldLabel>
      <Input
        id={id}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        className={cn("h-7", mono && "num")}
      />
    </Field>
  )
}

/**
 * shadcn choice card: a RadioGroupItem inside a FieldLabel-wrapped Field. Use inside RadioGroup.
 * Icon and title only; what the chosen option means belongs in the properties panel's heading.
 */
export function ChoiceCard({
  value,
  icon: IconC,
  title,
}: {
  value: string
  icon: Icon
  title: string
}) {
  return (
    <FieldLabel>
      <Field orientation="horizontal" className="items-center gap-2.5 px-2! py-1.5!">
        <IconC size={20} className="shrink-0 text-icon" />
        <FieldContent>
          <FieldTitle className="text-xs">{title}</FieldTitle>
        </FieldContent>
        <RadioGroupItem value={value} aria-label={title} />
      </Field>
    </FieldLabel>
  )
}

export type Settled =
  { readonly close: true } | { readonly close: false; readonly refusal: ExecError | null }

/**
 * What a properties panel does after OK: close once the session accepts the command, else stay open
 * and show the refusal (message and fix) in place. `null` means there was nothing to send.
 */
export function settle(res: ExecResult | null): Settled {
  if (res === null) return { close: false, refusal: null }
  return res.ok ? { close: true } : { close: false, refusal: res.error }
}
