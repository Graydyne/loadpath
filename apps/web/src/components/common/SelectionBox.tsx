import { plural } from "@loadpath/contracts"
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
} from "@/components/ui/combobox"
import { FieldRow } from "./FieldRow"
import { suggest, tokenFaces, tokenLabel, type Suggestion, type Token } from "@/lib/selection"
import type { StudySnapshot } from "@/protocol"
import { useUi } from "@/state/ui-store"
import { useId, useState, type ReactNode } from "react"
import { looksLikeFaceExpression } from "@loadpath/contracts"
import { queryCompletions } from "@/lib/selector-query"
import { useQueryPreview } from "./useQueryPreview"
import { MiddleName } from "./MiddleName"

export interface SelectionBoxProps {
  label: string
  tokens: readonly Token[]
  onChange: (tokens: Token[]) => void
  snapshot: StudySnapshot
  tone?: "fixture" | "load" | "thermal" | "brand"
  placeholder?: string
  /** Why the picked faces don't fit, on the line the row keeps for it; null while they do. */
  error?: ReactNode | null
}

/** The tone shows only while the box has focus: at rest it is a field like any other. */
const TONE = {
  fixture: "focus-within:border-fixture",
  load: "focus-within:border-load",
  thermal: "focus-within:border-thermal",
  brand: "focus-within:border-input",
} as const
const CHIP = {
  fixture: "bg-fixture-soft",
  load: "bg-load-soft",
  thermal: "bg-thermal-soft",
  brand: "bg-accent",
} as const

/** One chip per token; a suggestion may add several tokens at once. */
const asItem = (t: Token): Suggestion => ({ label: tokenLabel(t), detail: "", tokens: [t] })

/**
 * SolidWorks-style selection box on shadcn's Combobox with chips: picked faces and names as
 * chips; typed names (`hole3`, `holes.mount[*]`) and phrases ("mount holes") autocomplete.
 * Hovering a chip or suggestion highlights its faces in the viewport.
 */
export function SelectionBox({
  label,
  tokens,
  onChange,
  snapshot,
  tone = "brand",
  placeholder = "Pick faces or type a name",
  error,
}: SelectionBoxProps) {
  const id = useId()
  const anchor = useComboboxAnchor()
  const [text, setText] = useState("")
  const setPreview = useUi((s) => s.setPreview)
  const picked = new Set(tokens.map(tokenLabel))
  // A CadQuery-style string (">Z[-2]", "%CYLINDER and |Z") gets typing help and a live preview
  // of what it matches; names and plain words keep the name suggestions.
  const querying = looksLikeFaceExpression(text)
  const preview = useQueryPreview(text)
  const query = text.trim()
  const options: Suggestion[] = querying
    ? [
        ...(preview.state === "match" && preview.faces.length > 0
          ? [
              {
                label: query,
                detail: preview.sentence,
                tokens: [{ kind: "name", name: query, faces: preview.faces, query: true } as const],
              },
            ]
          : []),
        // After a parse error the completions would extend a string that cannot parse.
        ...(preview.state === "error" ? [] : queryCompletions(text)).map((c) => ({
          label: c.label,
          detail: c.detail,
          tokens: [],
          complete: c.text,
        })),
      ]
    : suggest(text, snapshot).filter((s) => !(s.tokens.length === 1 && picked.has(s.label)))
  const value = tokens.map(asItem)
  const count = new Set(tokenFaces(tokens)).size
  // The chips say what is picked; the face count only matters when names cover several faces.
  const help =
    count > tokens.length ? `${plural(count, { one: "face", other: "faces" })} picked.` : undefined

  const change = (next: Suggestion[]) => {
    const completion = next.find((s) => s.complete !== undefined)
    if (completion?.complete !== undefined) {
      setText(completion.complete)
      return
    }
    const out: Token[] = []
    for (const t of next.flatMap((s) => s.tokens))
      if (!out.some((x) => tokenLabel(x) === tokenLabel(t))) out.push(t)
    onChange(out)
    setText("")
    setPreview("combo", null)
  }

  return (
    <FieldRow
      label={label}
      htmlFor={id}
      help={help}
      error={error}
      data-query-preview={preview.state}
    >
      <Combobox
        multiple
        items={options}
        value={value}
        onValueChange={change}
        inputValue={text}
        onInputValueChange={setText}
        filter={null}
        itemToStringLabel={(s: Suggestion) => s.label}
        isItemEqualToValue={(a: Suggestion, b: Suggestion) =>
          a.label === b.label && a.complete === b.complete
        }
        onItemHighlighted={(s: Suggestion | undefined) =>
          setPreview("combo", s ? tokenFaces(s.tokens) : null)
        }
        onOpenChange={(open) => !open && setPreview("combo", null)}
      >
        <ComboboxChips ref={anchor} className={`min-h-7 content-start ${TONE[tone]}`}>
          {value.map((s) => (
            <ComboboxChip
              key={s.label}
              className={`num ${CHIP[tone]}`}
              onPointerEnter={() => setPreview("combo", tokenFaces(s.tokens))}
              onPointerLeave={() => setPreview("combo", null)}
            >
              {/* A long set name gives way in the middle; the whole name is on hover. */}
              <MiddleName name={s.label} />
            </ComboboxChip>
          ))}
          <ComboboxChipsInput
            id={id}
            placeholder={tokens.length === 0 ? placeholder : ""}
            className="num text-xs placeholder:font-sans"
          />
        </ComboboxChips>
        <ComboboxContent anchor={anchor}>
          {querying ? null : <ComboboxEmpty>No face or name matches.</ComboboxEmpty>}
          <ComboboxList>
            {(s: Suggestion) => (
              <ComboboxItem key={s.label} value={s}>
                <MiddleName name={s.label} className="num" />
                {/* Said inline, in the row's own colour: what the face string matches. */}
                <span className="ml-auto truncate text-xs">{s.detail}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {preview.state === "error" ? (
        <p role="alert" className="text-xs text-pretty text-fail">
          {preview.sentence}
        </p>
      ) : null}
    </FieldRow>
  )
}
