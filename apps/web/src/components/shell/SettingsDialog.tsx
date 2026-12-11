import { fileName, standardsLine } from "@loadpath/contracts"
import { useEffect } from "react"
import { UpdateCheckRow } from "@/components/update/UpdateCheckRow"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import type { StudySnapshot } from "@/protocol"
import { forgetUpdateCheck, useDesktop } from "@/state/desktop-store"
import { exec, useSession } from "@/state/session-store"
import { useUi } from "@/state/ui-store"

/** Where the standards in force came from, in words: the file by its name, never its path. */
const sourceOf = (inForce: StudySnapshot["standards"]["inForce"]): string =>
  inForce.state === "none"
    ? "No loadpath.standards.json in this study's folder or any folder above it."
    : inForce.chosen
      ? `You chose ${fileName(inForce.path)}.`
      : `From ${fileName(inForce.path)} in this study's folder or a folder above it.`

/**
 * Settings: the company standards file in force, with Open file, Show in Finder and Choose… (the desktop
 * app keeps the choice for later launches; every tab follows it through standards.use), and in the
 * desktop app the running version with Check for updates.
 */
export function SettingsDialog() {
  const open = useUi((s) => s.settingsOpen)
  const setOpen = useUi((s) => s.setOpen)
  const snap = useSession((s) => s.snapshot)
  const updates = useDesktop((s) => s.bridge?.updates)
  // While Settings is open, the app menu's Check for Updates answers in its row, not an alert.
  useEffect(() => {
    if (updates === undefined) return
    updates.checkHere(open)
    if (!open) forgetUpdateCheck()
  }, [open, updates])
  return (
    <Dialog open={open} onOpenChange={(o) => setOpen("settings", o)}>
      <DialogContent className="gap-4 sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription className="sr-only">
            The company standards file every study is checked against, and this copy of Loadpath.
          </DialogDescription>
        </DialogHeader>
        {snap === null ? null : <CompanyStandards snap={snap} />}
        <UpdateCheckRow />
      </DialogContent>
    </Dialog>
  )
}

function CompanyStandards({ snap }: { readonly snap: StudySnapshot }) {
  const files = useDesktop((s) => s.bridge?.standards)
  const inForce = snap.standards.inForce
  const choose = async () => {
    const path = await files?.choose()
    if (path === undefined || path === null) return
    await exec({ cmd: "standards.use", path }, { quiet: true })
  }
  return (
    <section aria-label="Company standards" className="flex flex-col gap-2">
      <h3 className="font-medium">Company standards</h3>
      {inForce.state === "error" ? (
        <StandardsNotApplied inForce={inForce} />
      ) : (
        <p className="text-pretty">
          {standardsLine(inForce) ?? "No company standards apply."} {sourceOf(inForce)}
        </p>
      )}
      {snap.standards.changed === null ? null : (
        <p className="text-pretty">{snap.standards.changed}</p>
      )}
      {files === undefined ? (
        <p className="text-pretty">Choose a standards file in the Loadpath desktop app.</p>
      ) : (
        <div className="flex gap-2">
          {inForce.state === "none" ? null : (
            <>
              {inForce.state === "error" ? null : (
                <Button size="sm" variant="outline" onClick={() => files.open(inForce.path)}>
                  Open file
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => files.reveal(inForce.path)}>
                Show in Finder
              </Button>
            </>
          )}
          <Button size="sm" variant="outline" onClick={() => void choose()}>
            Choose…
          </Button>
        </div>
      )}
    </section>
  )
}

/**
 * The lasting line for a standards file with an error, where the standards are named (the
 * Targets panel, Settings): what is wrong, then one text action, Open file. Never a toast.
 */
export function StandardsNotApplied({
  inForce,
}: {
  inForce: Extract<StudySnapshot["standards"]["inForce"], { state: "error" }>
}) {
  const files = useDesktop((s) => s.bridge?.standards)
  return (
    <p className="text-pretty">
      {inForce.plain}
      {files === undefined ? null : (
        <>
          {" "}
          <Button
            size="sm"
            variant="link"
            className="h-auto p-0 align-baseline text-foreground underline"
            onClick={() => files.open(inForce.path)}
          >
            Open file
          </Button>
        </>
      )}
    </p>
  )
}
