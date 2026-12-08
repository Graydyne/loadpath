import { Icon } from "../icon"
import { useId, useRef, useState, type PointerEvent } from "react"
import { FieldRow } from "./FieldRow"
import { RowContextMenu } from "@/components/common/menus"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { displayUnit } from "@loadpath/contracts"
import { parseField, type QuantityKind } from "@/lib/quantity"
import { scrubText, type ScrubMods } from "@/lib/scrub"
import { useUi } from "@/state/ui-store"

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
  /**
   * A value that parses but that the command would still refuse (a density no solid has), shown
   * at once, with its one-click fix when there is one.
   */
  refusal?: { readonly say: string; readonly suggestion: string | null } | null | undefined
}

const mods = (e: { shiftKey: boolean; altKey: boolean }): ScrubMods => ({
  shift: e.shiftKey,
  alt: e.altKey,
})

/**
 * shadcn Field + InputGroup that takes a value with its unit ("500 N", "1 kN", "50 psi"), as one
 * row: label left, field right. Parses at the boundary on every keystroke; shows the
 * internal-unit value while valid and, after the first blur or Enter, an error on the line the row
 * keeps for it, with a one-click fix in the field.
 *
 * Arithmetic ("1200 N / 4", "2 kN + 300 N") is worked out by the same contracts parser the
 * commands use; Enter puts the result in the field.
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
  refusal,
}: UnitInputProps) {
  const id = useId()
  const [touched, setTouched] = useState(false)
  const atFocus = useRef(value)
  const drag = useRef<{ start: string; px: number } | null>(null)
  const setGesture = useUi((s) => s.setGesture)
  const parsed = parseField(value, kind)
  const refused = parsed.ok && refusal !== null && refusal !== undefined ? refusal : null
  const showError = (touched && !parsed.ok) || refused !== null
  const suggestion = refused !== null ? refused.suggestion : parsed.ok ? null : parsed.suggestion
  // Arithmetic ("1200 N / 4") echoes its result, which is what OK sends; a plain value its value
  // in the unit the app shows ("2700 kg/m³" → "2.7 g/cm³"), unless it was typed in that unit.
  const internal = parsed.ok ? (parsed.worked ? parsed.text : parsed.internal) : null
  const differs = parsed.ok && (parsed.worked || internal !== displayUnit(parsed.text))

  const onScrubDown = (e: PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0 || !parsed.ok) return
    e.preventDefault()
    drag.current = { start: value, px: 0 }
    setGesture("scrubbing")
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
    setGesture(null)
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
          <Icon name="chevrons-left-right" size="xs" />
        </span>
      </InputGroupAddon>
      <InputGroupInput
        id={id}
        value={value}
        // A quantity is read whole: the echo beside it gives way, never the typed value.
        data-never-truncate
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={showError}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => {
          atFocus.current = value
          // Typing replaces the value; arrows and Home still edit it.
          e.currentTarget.select()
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
        // Never narrower than its own text, so a long value pushes the echo out, not itself.
        className="num field-sizing-content min-w-min"
      />
      {differs && refused === null ? (
        // The echo is a number too: shown whole or not at all. When the field is too narrow it
        // wraps onto a second line the addon's one-line height hides, never cut mid-number.
        <InputGroupAddon
          align="inline-end"
          className="h-full min-w-0 flex-wrap content-start justify-end gap-0 overflow-hidden py-0"
        >
          <span aria-hidden className="h-full" />
          <InputGroupText className="num h-full text-xs whitespace-nowrap">
            = {internal}
          </InputGroupText>
        </InputGroupAddon>
      ) : showError && suggestion !== null ? (
        // The one-click fix sits in the field, so the error line stays one short line.
        <InputGroupAddon align="inline-end">
          <Button
            variant="link"
            size="xs"
            className="num h-auto px-0"
            onClick={() => onChange(suggestion)}
          >
            Use {displayUnit(suggestion)}
          </Button>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  )

  return (
    <FieldRow
      label={label}
      htmlFor={id}
      help={help}
      invalid={showError}
      // One line for people; the agent's error, with every unit, stays in parsed.error.
      error={refused !== null ? refused.say : showError && !parsed.ok ? parsed.say : null}
    >
      {defaultValue === undefined ? (
        field
      ) : (
        <RowContextMenu
          items={[
            {
              label: `Reset to default (${defaultValue})`,
              icon: "rotate-ccw",
              onSelect: () => onChange(defaultValue),
              disabled: value === defaultValue,
            },
          ]}
        >
          <div>{field}</div>
        </RowContextMenu>
      )}
    </FieldRow>
  )
}
