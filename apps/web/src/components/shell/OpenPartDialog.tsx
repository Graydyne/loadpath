import { useState } from "react"
import { Spinner } from "@/components/ui/spinner"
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
import { ErrorLine } from "@/components/common/FieldRow"
import { Input } from "@/components/ui/input"
import { importPath, isStepPath } from "@/lib/open-part"
import { useUi } from "@/state/ui-store"

/** Asks for the part's path on the server's disk (a browser page can't see a file's path). */
export function OpenPartDialog() {
  const openPart = useUi((s) => s.openPart)
  const askPartPath = useUi((s) => s.askPartPath)
  return (
    <Dialog open={openPart !== null} onOpenChange={(o) => !o && askPartPath(null)}>
      <DialogContent className="sm:max-w-[480px]">
        {openPart !== null ? (
          <PathForm key={openPart.path} initial={openPart.path} onDone={() => askPartPath(null)} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function PathForm({ initial, onDone }: { initial: string; onDone: () => void }) {
  const [path, setPath] = useState(initial)
  const [busy, setBusy] = useState(false)
  // The server's refusal of the last path tried; cleared as soon as the path changes.
  const [refused, setRefused] = useState<string | null>(null)
  const ok = isStepPath(path)
  const error = refused ?? (ok || path.trim() === "" ? null : "The path must end in .step or .stp.")
  const submit = async () => {
    if (!ok) return
    setBusy(true)
    const res = await importPath(path)
    setBusy(false)
    if (res.ok) onDone()
    else setRefused(res.error.fix ? `${res.error.message} ${res.error.fix}` : res.error.message)
  }
  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <DialogHeader>
        <DialogTitle>Where is the part?</DialogTitle>
        <DialogDescription>
          The Loadpath server reads the STEP file from disk. Give its path, absolute or relative to
          the folder <code className="font-mono">loadpath serve</code> runs in.
        </DialogDescription>
      </DialogHeader>
      <Field className="gap-1.5" data-invalid={error !== null}>
        <FieldLabel htmlFor="open-part-path">Path to the STEP file</FieldLabel>
        <Input
          id="open-part-path"
          autoFocus
          spellCheck={false}
          placeholder="examples/l-bracket.step"
          value={path}
          aria-invalid={error !== null}
          aria-describedby={error !== null ? "open-part-error" : undefined}
          onChange={(e) => {
            setPath(e.target.value)
            setRefused(null)
          }}
          className="num"
        />
        <ErrorLine id="open-part-error" error={error} />
      </Field>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ok || busy}>
          {busy ? (
            <>
              <Spinner label="Opening" /> Opening…
            </>
          ) : (
            "Open part"
          )}
        </Button>
      </DialogFooter>
    </form>
  )
}
