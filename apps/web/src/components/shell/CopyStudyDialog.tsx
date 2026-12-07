import { useState } from "react"
import { Result } from "effect"
import type { AnalysisType, StudyCopied, StudySnapshot } from "@loadpath/contracts"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { ErrorLine } from "@/components/common/FieldRow"
import { COPY_TYPES, copyFileName, leftOut } from "@/lib/study-copy"
import { studyName } from "@/lib/study-view"
import { useSession } from "@/state/session-store"
import { useUi } from "@/state/ui-store"
import { commandContext } from "./command-context"

const titleOf = (type: AnalysisType): string =>
  (COPY_TYPES.find((t) => t.type === type)?.title ?? type).toLowerCase()

/** What the dialog shows: the form, or the copy it made and what that copy left out. */
export type CopyPhase =
  | {
      readonly kind: "form"
      readonly name: string
      readonly type: AnalysisType
      readonly busy: boolean
      /** The session's refusal of the last try; null while there is none. */
      readonly refused: string | null
    }
  | { readonly kind: "done"; readonly copied: StudyCopied }

/** "Copy study…": a new study file with this setup, as the same or another type (study.copy). */
export function CopyStudyDialog() {
  const open = useUi((s) => s.copyStudyOpen)
  const setOpen = useUi((s) => s.setOpen)
  const snap = useSession((s) => s.snapshot)
  return (
    <Dialog open={open && snap !== null} onOpenChange={(o) => !o && setOpen("copyStudy", false)}>
      <DialogContent className="sm:max-w-[480px]">
        {open && snap !== null ? (
          <CopyStudy snap={snap} onDone={() => setOpen("copyStudy", false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function CopyStudy({ snap, onDone }: { snap: StudySnapshot; onDone: () => void }) {
  const [phase, setPhase] = useState<CopyPhase>({
    kind: "form",
    name: `${studyName(snap)} copy`,
    type: snap.analysis.type,
    busy: false,
    refused: null,
  })
  const submit = async () => {
    if (phase.kind !== "form") return
    const path = copyFileName(phase.name)
    if (path === null) return
    setPhase({ ...phase, busy: true })
    const copied = await commandContext().run({
      cmd: "study.copy",
      path,
      name: phase.name.trim(),
      ...(phase.type === snap.analysis.type ? {} : { analysis: { type: phase.type } }),
    })
    if (Result.isSuccess(copied)) {
      if (copied.success.dropped.length === 0) {
        commandContext().toast(`Copied to ${copied.success.path} and opened it.`)
        onDone()
      } else setPhase({ kind: "done", copied: copied.success })
    } else {
      const e = copied.failure
      setPhase({ ...phase, busy: false, refused: `${e.message} ${e.fix}` })
    }
  }
  return (
    <CopyStudyView
      phase={phase}
      snap={snap}
      onChange={(next) => setPhase({ ...next, refused: null })}
      onSubmit={() => void submit()}
      onClose={onDone}
    />
  )
}

/** The dialog's content for one phase; the gallery shows each. */
export function CopyStudyView({
  phase,
  snap,
  onChange,
  onSubmit,
  onClose,
}: {
  phase: CopyPhase
  snap: StudySnapshot
  onChange: (next: Extract<CopyPhase, { kind: "form" }>) => void
  onSubmit: () => void
  onClose: () => void
}) {
  if (phase.kind === "done") {
    const { copied } = phase
    return (
      <>
        <DialogHeader>
          <DialogTitle>Copied as “{copied.name}”</DialogTitle>
          <DialogDescription>
            The copy is open. It left out what a {titleOf(copied.analysis)} study does not use; the
            original study keeps it.
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-1 text-sm">
          {copied.dropped.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </>
    )
  }
  const file = copyFileName(phase.name)
  const error =
    phase.refused ?? (file === null && phase.name.trim() !== "" ? "Use letters or digits." : null)
  const warnings = leftOut(snap, phase.type)
  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      <DialogHeader>
        <DialogTitle>Copy study</DialogTitle>
        <DialogDescription>
          {file === null
            ? "A new study file beside this one, with the same part and setup."
            : `Saved as ${file} beside this study, with the same part and setup.`}
        </DialogDescription>
      </DialogHeader>
      <Field className="gap-1.5" data-invalid={error !== null}>
        <FieldLabel htmlFor="copy-study-name">Name</FieldLabel>
        <Input
          id="copy-study-name"
          autoFocus
          value={phase.name}
          aria-invalid={error !== null}
          aria-describedby={error !== null ? "copy-study-error" : undefined}
          onChange={(e) => onChange({ ...phase, name: e.target.value })}
        />
        <ErrorLine id="copy-study-error" error={error} />
      </Field>
      <Field className="gap-1.5">
        <FieldLabel id="copy-study-type">Study type</FieldLabel>
        <RadioGroup
          aria-labelledby="copy-study-type"
          value={phase.type}
          onValueChange={(v) => {
            const t = COPY_TYPES.find((x) => x.type === v)
            if (t) onChange({ ...phase, type: t.type })
          }}
          className="gap-0"
        >
          {COPY_TYPES.map((t) => (
            <label
              key={t.type}
              className="flex h-7 cursor-default items-center gap-2 rounded-md px-1.5 text-xs hover:bg-hover has-[[data-checked]]:bg-selected"
            >
              <span className="min-w-0 flex-1 truncate">{t.title}</span>
              <RadioGroupItem value={t.type} aria-label={t.title} />
            </label>
          ))}
        </RadioGroup>
      </Field>
      {warnings.length > 0 ? (
        <ul className="flex flex-col gap-1 text-sm">
          {warnings.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={file === null || phase.busy}>
          {phase.busy ? (
            <>
              <Spinner label="Copying" /> Copying…
            </>
          ) : (
            "Copy study"
          )}
        </Button>
      </DialogFooter>
    </form>
  )
}
