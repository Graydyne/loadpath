import { useEffect, useId, useState } from "react"
import {
  PROPOSAL_REASON_MAX,
  authorName,
  personWords,
  plural,
  type Vec3,
} from "@loadpath/contracts"
import { AgentMark } from "@/components/common/AgentMark"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Textarea } from "@/components/ui/textarea"
import {
  type ProposedChange,
  proposedChanges,
  type ShownProposal,
  shownProposal,
} from "../../lib/proposal"
import type { StudySnapshot } from "../../protocol"
import type { ExecResult } from "../../protocol/rpc"
import { capitalise } from "@/lib/format"
import { faceCentre } from "../../lib/study-view"
import { useUi } from "../../state/ui-store"
import { Icon } from "../icon"
import { Fold } from "../verdict/Fold"

/**
 * An agent's proposed setup, beside its ghosts on the model: one line for each change, with the
 * agent's dot, the rest of the setup folded under them, and Accept and Reject. Pointing at a change
 * or tabbing to it lights its place on the part; pressing it turns the view to it. Reject asks for an optional reason, which the agent reads. A rejected or dropped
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
  return <ProposalView key={p.id} proposal={p} snap={snap} answer={answer} />
}

/** One change. With a place on the part it is a button; a change to the whole study is plain. */
function ChangeLine({ change, centre }: { change: ProposedChange; centre: () => Vec3 | null }) {
  const pointAt = useUi((s) => s.pointAt)
  const focusAt = useUi((s) => s.focusAt)
  if (change.faces.length === 0)
    return (
      <span className="min-w-0 border border-transparent px-1 py-0.5 text-pretty">
        {change.sentence}
      </span>
    )
  const point = () => pointAt({ item: change.item, faces: change.faces })
  const leave = () => pointAt(null)
  return (
    <Button
      variant="ghost"
      className="-mr-2 h-auto min-w-0 flex-1 justify-start px-1 py-0.5 text-left text-sm font-normal text-pretty whitespace-normal"
      onPointerEnter={point}
      onPointerLeave={leave}
      onFocus={point}
      onBlur={leave}
      onClick={() => {
        const at = centre()
        if (at !== null) focusAt(at)
      }}
    >
      {change.sentence}
    </Button>
  )
}

function ProposalView({
  proposal: p,
  snap,
  answer,
}: {
  proposal: ShownProposal
  snap: StudySnapshot
  answer: Parameters<typeof ProposalPanel>[0]["answer"]
}) {
  const agent = authorName(p.by)
  // "command line" is no name: it takes a capital where it starts a line.
  const starts = p.by.kind === "script" ? capitalise(agent) : agent
  // Violet is an agent's (DESIGN.md colour roles); a script's marks are neutral.
  const neutral = p.by.kind === "script"
  const dismiss = useUi((s) => s.dismissProposal)
  const rejecting = useUi((s) => s.rejecting === p.id)
  const askReason = useUi((s) => s.askRejectReason)
  const [reason, setReason] = useState("")
  const reasonId = useId()
  // Answered while a change is pointed at: its light goes with the list.
  const pointAt = useUi((s) => s.pointAt)
  useEffect(() => () => pointAt(null), [pointAt])
  const { changes, rest } = proposedChanges(p, snap)
  const blocking = p.problems.filter((x) => x.severity === "error")

  const title =
    p.status.state === "pending"
      ? `${starts} proposes ${plural(changes.length, { one: "change", other: "changes" })}`
      : p.status.state === "rejected"
        ? `${p.status.by.name} rejected ${agent}'s proposal`
        : `${starts}'s proposal was dropped`

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-proposal={p.status.state}>
      <header className="flex shrink-0 items-start gap-2 px-4 pt-3.5 pb-3">
        <AgentMark className="mt-0.5" neutral={neutral} working={p.status.state === "pending"} />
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
              <ul aria-label="Proposed changes" className="flex flex-col gap-1">
                {changes.map((c) => (
                  <li key={c.entry} className="flex gap-1">
                    <AgentMark className="mt-1" neutral={neutral} />
                    <ChangeLine change={c} centre={() => faceCentre(snap, c.faces)} />
                  </li>
                ))}
              </ul>
              {rest.length > 0 ? (
                <Fold title="The rest of the setup">
                  <ul className="flex flex-col gap-1.5 pl-5">
                    {rest.map((sentence) => (
                      <li key={sentence} className="text-pretty">
                        {sentence}
                      </li>
                    ))}
                  </ul>
                </Fold>
              ) : null}
              {blocking.length > 0 ? (
                <p className="text-pretty">
                  It would still not run: {blocking.map((x) => personWords(x.message)).join(" ")}
                </p>
              ) : null}
            </>
          ) : p.status.state === "rejected" ? (
            <p className="text-pretty">
              {p.status.reason === null
                ? `Nothing was applied. ${starts} was told, with no reason given.`
                : `Nothing was applied. ${starts} was told: “${p.status.reason}”`}
            </p>
          ) : (
            <p className="text-pretty">
              The setup changed before you answered, so nothing was applied. {starts} was told.
            </p>
          )}
          {rejecting && p.status.state === "pending" ? (
            <Field>
              <FieldLabel htmlFor={reasonId}>Why? {starts} reads this. Optional.</FieldLabel>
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
