import { useId, useState } from "react"
import { type CommandJson, type MarkupSnapshot, anchorWords, authorName } from "@loadpath/contracts"
import { AgentMark } from "@/components/common/AgentMark"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Textarea } from "@/components/ui/textarea"
import { type NoteTarget, noteLabel, noteTarget } from "../../lib/notes"
import type { StudySnapshot } from "../../protocol"
import type { ExecResult } from "../../protocol/rpc"
import { useUi } from "../../state/ui-store"
import { Icon } from "../icon"

/** A markup command, as the panel sends it (the session store's exec in the app). */
type MarkupCommand = Extract<CommandJson, { readonly cmd: `markup.${string}` }>
export type SendMarkup = (command: MarkupCommand) => Promise<ExecResult>

/**
 * Review notes in the right dock: each note headed by where it is now in words (moved, waiting,
 * gone or out of date said plainly), what it says and its replies, with Reply, Resolve and Reject
 * (which needs a reason) on an open note and Reopen on a decided one. A new note goes on the
 * selected faces, else on the weakest spot. Notes live beside the study, never in its history.
 */
export function NotesPanel({ snap, send }: { snap: StudySnapshot; send: SendMarkup }) {
  const selection = useUi((s) => s.selection)
  const close = useUi((s) => s.setOpen)
  const target = noteTarget(snap, selection)
  const open = snap.markups.filter((m) => m.state.status === "open").length
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex shrink-0 items-center gap-2 py-2.5 pr-2.5 pl-4">
        <h2 className="min-w-0 flex-1 text-base font-medium">
          {snap.markups.length === 0
            ? "Review notes"
            : open === 0
              ? "Review notes, all decided"
              : `Review notes, ${open} open`}
        </h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close review notes"
          onClick={() => close("notes", false)}
        >
          <Icon name="x" size="sm" />
        </Button>
      </header>
      <Separator />
      <ScrollArea className="flex min-h-0 flex-1 flex-col">
        {snap.markups.length === 0 ? (
          <p className="px-4 py-3.5 text-sm text-pretty">
            No review notes yet. A note stays beside the study and never changes it.
          </p>
        ) : (
          <ol aria-label="Review notes" className="flex flex-col">
            {snap.markups.map((m, i) => (
              <li key={m.id}>
                {i > 0 ? <Separator /> : null}
                <Note markup={m} send={send} />
              </li>
            ))}
          </ol>
        )}
      </ScrollArea>
      <Separator />
      <AddNote key={JSON.stringify(target?.on ?? null)} target={target} send={send} />
    </div>
  )
}

function Author({ by }: { by: MarkupSnapshot["author"] }) {
  return (
    <span className="font-medium">
      {by.kind === "agent" ? <AgentMark className="mr-1 inline-block align-[-2px]" /> : null}
      {authorName(by)}:
    </span>
  )
}

const decided = (state: MarkupSnapshot["state"]): string | null =>
  state.status === "resolved"
    ? `Resolved by ${authorName(state.by)}.`
    : state.status === "rejected"
      ? `Rejected by ${authorName(state.by)}: ${state.reason}`
      : null

function Note({ markup: m, send }: { markup: MarkupSnapshot; send: SendMarkup }) {
  const [writing, setWriting] = useState<"reply" | "reject" | null>(null)
  const [text, setText] = useState("")
  const fieldId = useId()
  const said = text.trim()
  const finish = (reply: ExecResult) => {
    if (!reply.ok) return
    setWriting(null)
    setText("")
  }
  const state = decided(m.state)
  return (
    <article
      aria-label={noteLabel(m)}
      data-anchor={m.anchor.status}
      data-state={m.state.status}
      className="flex flex-col gap-1.5 px-4 py-3 text-sm"
    >
      <h3 className="font-medium">
        {noteLabel(m)}: {anchorWords(m.anchor)}
      </h3>
      <p className="text-pretty">
        <Author by={m.author} /> {m.text}
      </p>
      {m.replies.map((r) => (
        <p key={r.at} className="border-l pl-2.5 text-pretty">
          <Author by={r.author} /> {r.text}
        </p>
      ))}
      {state === null ? null : <p className="text-pretty">{state}</p>}
      {writing === null ? null : (
        <Field>
          <FieldLabel htmlFor={fieldId}>
            {writing === "reply" ? "Reply" : "Why reject it? A reason is needed."}
          </FieldLabel>
          <Textarea
            id={fieldId}
            autoFocus
            value={text}
            maxLength={4000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation()
                setWriting(null)
              }
            }}
          />
        </Field>
      )}
      <div className="-ml-2 flex gap-1">
        {writing !== null ? (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={said === ""}
              onClick={() =>
                void send(
                  writing === "reply"
                    ? { cmd: "markup.reply", id: m.id, text: said }
                    : { cmd: "markup.reject", id: m.id, reason: said },
                ).then(finish)
              }
            >
              {writing === "reply" ? "Reply" : "Reject note"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setWriting(null)}>
              Cancel
            </Button>
          </>
        ) : m.state.status === "open" ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => setWriting("reply")}>
              Reply
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void send({ cmd: "markup.resolve", id: m.id })}
            >
              Resolve
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setWriting("reject")}>
              Reject
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void send({ cmd: "markup.reopen", id: m.id })}
          >
            Reopen
          </Button>
        )}
      </div>
    </article>
  )
}

function AddNote({ target, send }: { target: NoteTarget | null; send: SendMarkup }) {
  const [text, setText] = useState("")
  const fieldId = useId()
  const said = text.trim()
  if (target === null)
    return (
      <p className="px-4 py-3 text-sm text-pretty">
        Select faces, or run the study, to add a note on them or on the weakest spot.
      </p>
    )
  return (
    <form
      className="flex shrink-0 flex-col gap-2 px-4 py-3"
      onSubmit={(e) => {
        e.preventDefault()
        void send({ cmd: "markup.add", text: said, on: target.on }).then((reply) => {
          if (reply.ok) setText("")
        })
      }}
    >
      <Field>
        <FieldLabel htmlFor={fieldId}>Note on {target.where}</FieldLabel>
        <Textarea
          id={fieldId}
          value={text}
          maxLength={4000}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      <Button type="submit" size="sm" className="self-end" disabled={said === ""}>
        Add note
      </Button>
    </form>
  )
}
