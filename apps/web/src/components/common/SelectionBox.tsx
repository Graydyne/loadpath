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
import { Field, FieldLabel } from "@/components/ui/field"
import { suggest, tokenFaces, tokenLabel, type Suggestion, type Token } from "@/lib/selection"
import type { StudySnapshot } from "@/protocol"
import { useUi } from "@/state/ui-store"
import { useEffect, useId, useState } from "react"
import { looksLikeFaceExpression } from "@loadpath/contracts"
import { queryCompletions } from "@/lib/selector-query"
import { useQueryPreview } from "./useQueryPreview"

export interface SelectionBoxProps {
  label: string
  tokens: readonly Token[]
  onChange: (tokens: Token[]) => void
  snapshot: StudySnapshot
  tone?: "fixture" | "load" | "brand"
  placeholder?: string
}

const TONE = {
  fixture: "border-fixture",
  load: "border-load",
  brand: "border-input",
} as const
const CHIP = { fixture: "bg-fixture-soft", load: "bg-load-soft", brand: "bg-accent" } as const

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
}: SelectionBoxProps) {
  const id = useId()
  const anchor = useComboboxAnchor()
  const [text, setText] = useState("")
  const setUi = useUi((s) => s.set)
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
  const previewFaces = preview.state === "match" ? preview.faces : null
  useEffect(() => {
    if (previewFaces) setUi({ previewFaces: [...previewFaces] })
  }, [previewFaces, setUi])
  const value = tokens.map(asItem)
  const count = new Set(tokenFaces(tokens)).size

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
    setUi({ previewFaces: [] })
  }

  return (
    <Field className="gap-1.5" data-query-preview={preview.state}>
      <div className="flex items-baseline justify-between">
        <FieldLabel htmlFor={id} className="text-xs font-normal text-muted-foreground">
          {label}
        </FieldLabel>
        <span className="num text-caption text-faint">
          {count === 0 ? "nothing picked" : plural(count, { one: "face", other: "faces" })}
        </span>
      </div>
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
          setUi({ previewFaces: s ? tokenFaces(s.tokens) : [] })
        }
        onOpenChange={(open) => !open && setUi({ previewFaces: [] })}
      >
        <ComboboxChips ref={anchor} className={`min-h-16 content-start ${TONE[tone]}`}>
          {value.map((s) => (
            <ComboboxChip
              key={s.label}
              className={`num ${CHIP[tone]}`}
              onPointerEnter={() => setUi({ previewFaces: tokenFaces(s.tokens) })}
              onPointerLeave={() => setUi({ previewFaces: [] })}
            >
              {s.label}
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
                <span className="num truncate">{s.label}</span>
                <span className="ml-auto truncate text-xs text-muted-foreground">{s.detail}</span>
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
    </Field>
  )
}
