import { ChevronsLeftRight } from "lucide-react"
import { useId, useRef, useState, type PointerEvent } from "react"
import { RowContextMenu } from "@/components/common/menus"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { parseField, type QuantityKind } from "@/lib/quantity"
import { scrubText, type ScrubMods } from "@/lib/scrub"

export interface UnitInputProps {
  /** Short name, left of the field ("Force", "Element size"). */
  label: string
  kind: QuantityKind
  value: string
  onChange: (text: string) => void
  placeholder?: string
  /** The longer explanation, in the label's tooltip (never grey text under the field). */
  help?: string | undefined
  /** Offered as "Reset to default" on right-click when the value differs from it. */
  defaultValue?: string | undefined
}

const mods = (e: { shiftKey: boolean; altKey: boolean }): ScrubMods => ({
  shift: e.shiftKey,
  alt: e.altKey,
})

/**
 * shadcn Field + InputGroup that takes a value with its unit ("500 N", "1 kN", "50 psi"), as one
 * row: label left, field right. Parses at the boundary on every keystroke; shows the
 * internal-unit value while valid and, after the first blur or Enter, an inline error with a
 * one-click fix.
 *
 * Scrubbing: drag the handle (pointer lock, so the screen edge never stops it) or press ↑/↓;
 * Shift ×10, Alt ×0.1; Esc returns to the value at focus. It only edits the properties panel's
 * draft, so a whole drag becomes one command (and one undo step) when the user presses OK.
 */
export function UnitInput({
  label,
  kind,
  value,
  onChange,
  placeholder,
  help,
  defaultValue,
}: UnitInputProps) {
  const id = useId()
  const [touched, setTouched] = useState(false)
  const atFocus = useRef(value)
  const drag = useRef<{ start: string; px: number } | null>(null)
  const parsed = parseField(value, kind)
  const showError = touched && !parsed.ok
  const internal = parsed.ok ? parsed.internal : null
  const differs = parsed.ok && internal !== parsed.text

  const onScrubDown = (e: PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0 || !parsed.ok) return
    e.preventDefault()
    drag.current = { start: value, px: 0 }
    e.currentTarget.setPointerCapture(e.pointerId)
    void e.currentTarget.requestPointerLock?.()
  }
  const onScrubMove = (e: PointerEvent<HTMLSpanElement>) => {
    const d = drag.current
    if (!d) return
    d.px += e.movementX
    const next = scrubText(d.start, kind, Math.round(d.px), mods(e))
    if (next !== null && next !== value) onChange(next)
  }
  const onScrubUp = () => {
    drag.current = null
    if (document.pointerLockElement) document.exitPointerLock()
  }

  const field = (
    <InputGroup>
      <InputGroupAddon align="inline-start" className="pl-1.5">
        <span
          aria-hidden
          className="flex h-6 w-4 cursor-ew-resize touch-none items-center justify-center text-faint hover:text-text"
          onPointerDown={onScrubDown}
          onPointerMove={onScrubMove}
          onPointerUp={onScrubUp}
          onPointerCancel={onScrubUp}
        >
          <ChevronsLeftRight className="size-3" />
        </span>
      </InputGroupAddon>
      <InputGroupInput
        id={id}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={showError}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => {
          atFocus.current = value
        }}
        onBlur={() => setTouched(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            const next = scrubText(value, kind, e.key === "ArrowUp" ? 1 : -1, mods(e))
            if (next !== null) {
              e.preventDefault()
              onChange(next)
            }
            return
          }
          if (e.key === "Escape" && value !== atFocus.current) {
            // Revert the field first; a second Esc cancels the properties panel.
            e.stopPropagation()
            onChange(atFocus.current)
            return
          }
          if (e.key !== "Enter") return
          setTouched(true)
          if (parsed.ok) onChange(parsed.text)
        }}
        className="num"
      />
      {differs ? (
        <InputGroupAddon align="inline-end">
          <InputGroupText className="num text-xs">= {internal}</InputGroupText>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  )

  return (
    <Field
      data-invalid={showError || undefined}
      className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1"
    >
      {help ? (
        <Tip label={label} detail={help}>
          <FieldLabel htmlFor={id} className="truncate text-xs font-normal text-dim">
            {label}
          </FieldLabel>
        </Tip>
      ) : (
        <FieldLabel htmlFor={id} className="truncate text-xs font-normal text-dim">
          {label}
        </FieldLabel>
      )}
      {defaultValue === undefined ? (
        field
      ) : (
        <RowContextMenu
          items={[
            {
              label: `Reset to default (${defaultValue})`,
              onSelect: () => onChange(defaultValue),
              disabled: value === defaultValue,
            },
          ]}
        >
          <div>{field}</div>
        </RowContextMenu>
      )}
      {showError && !parsed.ok ? (
        // One line for people; the agent's error, with every unit, stays in parsed.error.
        <FieldError className="col-start-2 flex flex-wrap items-baseline gap-x-1.5 text-xs">
          {parsed.say}
          {parsed.suggestion !== null ? (
            <Button
              variant="link"
              size="xs"
              className="h-auto px-0"
              onClick={() => onChange(parsed.suggestion ?? value)}
            >
              Use {parsed.suggestion}
            </Button>
          ) : null}
        </FieldError>
      ) : null}
    </Field>
  )
}
