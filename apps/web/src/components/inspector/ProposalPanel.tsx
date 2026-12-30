import { useId, useState } from "react"
import { PROPOSAL_REASON_MAX, plural, authorName } from "@loadpath/contracts"
import { AgentMark } from "@/components/common/AgentMark"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Textarea } from "@/components/ui/textarea"
import { type ShownProposal, shownProposal } from "../../lib/proposal"
import type { StudySnapshot } from "../../protocol"
import type { ExecResult } from "../../protocol/rpc"
import { useUi } from "../../state/ui-store"
import { Icon } from "../icon"

/**
 * An agent's proposed setup, beside its ghosts on the model: the setup in words as it would be
 * (study.check's intent), with the lines the proposal sets marked by the agent dot, and Accept and
 * Reject. Reject asks for an optional reason, which the agent reads. A rejected or dropped
 * proposal says so until it is closed. `answer` sends the person's command (the session store's
 * exec in the app).
 */
export function ProposalPanel({
  snap,
  answer,
}: {
  snap: StudySnapshot
  answer: (
    command:
      | { cmd: "proposal.accept"; id: string }
      | { cmd: "proposal.reject"; id: string; reason?: string },
  ) => Promise<ExecResult>
}) {
  const dismissed = useUi((s) => s.dismissedProposal)
  const p = shownProposal(snap, dismissed)
  if (p === null) return null
  return <ProposalView key={p.id} proposal={p} history={snap.history.length} answer={answer} />
}

function ProposalView({
  proposal: p,
  history,
  answer,
}: {
  proposal: ShownProposal
  history: number
  answer: Parameters<typeof ProposalPanel>[0]["answer"]
}) {
  const agent = authorName(p.by)
  const dismiss = useUi((s) => s.dismissProposal)
  const rejecting = useUi((s) => s.rejecting === p.id)
  const askReason = useUi((s) => s.askRejectReason)
  const [reason, setReason] = useState("")
  const reasonId = useId()
  // Entries past the study's own history are the proposal's: the lines they set are its changes.
  const proposed = (entry: string) => Number(entry.slice(2)) > history
  const blocking = p.problems.filter((x) => x.severity === "error")

  const title =
    p.status.state === "pending"
      ? `${agent} proposes ${plural(p.changes.length, { one: "change", other: "changes" })}`
      : p.status.state === "rejected"
        ? `${p.status.by.name} rejected ${agent}'s proposal`
        : `${agent}'s proposal was dropped`

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-proposal={p.status.state}>
      <header className="flex shrink-0 items-start gap-2 px-4 pt-3.5 pb-3">
        <AgentMark className="mt-0.5" working={p.status.state === "pending"} />
        <h2 className="min-w-0 flex-1 text-base font-medium">{title}</h2>
      </header>
      <Separator />
      <ScrollArea className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-col gap-3 px-4 py-3.5 text-sm">
          {p.status.state === "pending" ? (
            <>
              <p className="text-pretty">
                Drawn faintly on the model. Nothing changes until you accept.
              </p>
              <ul aria-label="The setup with this proposal" className="flex flex-col gap-1.5">
                {p.intent.map((line) => (
                  <li key={`${line.topic}-${line.item ?? line.sentence}`} className="flex gap-1">
                    {line.setBy !== null && proposed(line.setBy.entry) ? (
                      <AgentMark className="mt-0.5" />
                    ) : (
                      <span aria-hidden className="size-4 shrink-0" />
                    )}
                    <span className="min-w-0 text-pretty">{line.sentence}</span>
                  </li>
                ))}
              </ul>
              {blocking.length > 0 ? (
                <p className="text-pretty">
                  It would still not run: {blocking.map((x) => x.message).join(" ")}
                </p>
              ) : null}
            </>
          ) : p.status.state === "rejected" ? (
            <p className="text-pretty">
              {p.status.reason === null
                ? `Nothing was applied. ${agent} was told, with no reason given.`
                : `Nothing was applied. ${agent} was told: “${p.status.reason}”`}
            </p>
          ) : (
            <p className="text-pretty">
              The setup changed before you answered, so nothing was applied. {agent} was told.
            </p>
          )}
          {rejecting && p.status.state === "pending" ? (
            <Field>
              <FieldLabel htmlFor={reasonId}>Why? {agent} reads this. Optional.</FieldLabel>
              <Textarea
                id={reasonId}
                autoFocus
                value={reason}
                maxLength={PROPOSAL_REASON_MAX}
                onChange={(e) => setReason(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation()
                    askReason(null)
                  }
                }}
              />
            </Field>
          ) : null}
        </div>
      </ScrollArea>
      <Separator />
      <footer className="flex h-12 shrink-0 items-center justify-end gap-1.5 px-4">
        {p.status.state !== "pending" ? (
          <Button size="sm" variant="ghost" onClick={() => dismiss(p.id)}>
            Close
          </Button>
        ) : rejecting ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => askReason(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                askReason(null)
                const said = reason.trim()
                void answer({
                  cmd: "proposal.reject",
                  id: p.id,
                  ...(said === "" ? {} : { reason: said }),
                })
              }}
            >
              Reject proposal
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="ghost" onClick={() => askReason(p.id)}>
              <Icon name="x" size="sm" data-icon="inline-start" /> Reject
            </Button>
            <Button
              size="sm"
              className="min-w-16"
              onClick={() => void answer({ cmd: "proposal.accept", id: p.id })}
            >
              <Icon name="check" size="sm" data-icon="inline-start" /> Accept
            </Button>
          </>
        )}
      </footer>
    </div>
  )
}
