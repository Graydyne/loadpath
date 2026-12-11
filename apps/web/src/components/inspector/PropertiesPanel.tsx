import { useId, useState, type ReactNode } from "react"
import type { ExecError, ExecResult } from "../../protocol/rpc"
import { useUi } from "../../state/ui-store"
import { Button } from "@/components/ui/button"
import { FieldRow, GroupRow } from "@/components/common/FieldRow"
import { Tip } from "@/components/common/Tip"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"
import { Icon, type IconName } from "../icon"

const TONE = {
  fixture: "text-fixture",
  load: "text-load",
  thermal: "text-thermal",
  default: "text-icon",
} as const

/**
 * The properties panel frame: title, sections, OK / Cancel. Enter submits; Escape cancels
 * (handled globally). `onOk` sends the command quietly; the frame closes the editor when the
 * session accepts it and otherwise keeps the refusal and its fix in view, above OK.
 */
export function PropertiesPanel({
  icon,
  title,
  about,
  okDisabled,
  okReason,
  onOk,
  onCancel,
  children,
  tone = "default",
}: {
  icon: IconName
  title: string
  /** What the panel sets, in a sentence: the title's tooltip, never a grey line beside it. */
  about?: string | undefined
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
        <Icon name={icon} size="xl" className={cn("mt-px", TONE[tone])} />
        <div className="min-w-0 flex-1">
          {about ? (
            <Tip label={about} side="left">
              <h2
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- plain text whose tooltip keyboard users reach by focus (WCAG 1.4.13)
                tabIndex={0}
                className="w-fit text-base font-medium"
              >
                {title}
              </h2>
            </Tip>
          ) : (
            <h2 className="text-base font-medium">{title}</h2>
          )}
        </div>
      </header>
      <Separator />
      {/* A flex column, so the viewport shrinks to the dock and scrolls instead of spilling. */}
      <ScrollArea className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-col gap-3 px-4 py-3.5">{children}</div>
      </ScrollArea>
      <Separator />
      {refusal ? (
        <p role="alert" className="px-4 pt-3 text-xs text-pretty">
          <span className="text-fail">{refusal.message}</span> {refusal.fix}
        </p>
      ) : null}
      {/* SolidWorks puts OK and Cancel first; at the foot they stay put while the form scrolls. */}
      {/* One fixed height: a reason of up to two lines fits without moving OK. */}
      <footer data-stable-part="footer" className="flex h-12 shrink-0 items-center gap-1.5 px-4">
        {okDisabled && okReason ? (
          <span className="mr-auto line-clamp-2 min-w-0 text-xs text-pretty">{okReason}</span>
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
          <Icon name="check" size="sm" data-icon="inline-start" /> OK
        </Button>
      </footer>
    </form>
  )
}

/** A labelled group of controls, in the panel's one field layout (`FieldRow`'s columns). */
export const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <GroupRow label={title}>{children}</GroupRow>
)

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  mono,
  error,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  mono?: boolean
  /** For a field that can be refused: its error, null while fine (the row keeps the line). */
  error?: string | null
}) {
  const id = useId()
  return (
    <FieldRow label={label} htmlFor={id} invalid={!!error} error={error}>
      <Input
        id={id}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        className={cn("h-7", mono && "num")}
      />
    </FieldRow>
  )
}

/**
 * The one type picker for fixtures and loads: a radio list, one 28px row per kind with its icon,
 * the chosen row lifted. No cards, no tiles (DESIGN.md "Spacing over boxes").
 */
export function KindList<K extends string>({
  label,
  kinds,
  value,
  onChange,
  tone = "default",
}: {
  label: string
  kinds: readonly { readonly kind: K; readonly icon: IconName; readonly title: string }[]
  /** Null when several items differ (Mixed): no row is chosen until one is picked. */
  value: K | null
  onChange: (kind: K) => void
  tone?: keyof typeof TONE
}) {
  return (
    <Section title="Type">
      <RadioGroup
        aria-label={label}
        value={value}
        onValueChange={(v) => {
          const k = kinds.find((x) => x.kind === v)
          if (k) onChange(k.kind)
        }}
        className="gap-0"
      >
        {kinds.map((k) => (
          <label
            key={k.kind}
            className="flex h-7 cursor-default items-center gap-2 rounded-md px-1.5 text-xs hover:bg-hover has-[[data-checked]]:bg-selected"
          >
            <Icon name={k.icon} size="md" className={TONE[tone]} />
            <span className="min-w-0 flex-1 truncate">{k.title}</span>
            <RadioGroupItem value={k.kind} aria-label={k.title} />
          </label>
        ))}
      </RadioGroup>
    </Section>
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
