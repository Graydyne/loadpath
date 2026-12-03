import type { Author } from "../../protocol"
import { AgentGlyph, PersonGlyph } from "../icons"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { cn } from "@/lib/utils"
import { Tip } from "./Tip"

/** "Set up by Claude (agent)": the badge's accessible name and its tooltip. */
export const authorLabel = (author: Author) =>
  author.kind === "agent" ? `Set up by ${author.name} (agent)` : `Set up by ${author.name}`

/**
 * Who made an item: violet spark for an agent, person glyph for a human, on a shadcn Avatar
 * fallback (there is no picture). It is an image with an accessible name, so a tree row reads
 * "Fixed-1, Set up by Claude (agent)". Pass `focusable={false}` inside a roving-focus widget such
 * as the study tree, where the row itself is the tab stop and carries the name.
 */
export function AuthorBadge({
  author,
  size = 12,
  focusable = true,
}: {
  author: Author
  size?: number
  focusable?: boolean
}) {
  const agent = author.kind === "agent"
  const label = authorLabel(author)
  return (
    <Tip label={label}>
      <Avatar
        role="img"
        aria-label={label}
        tabIndex={focusable ? 0 : -1}
        className={cn("size-4 after:hidden", agent ? "text-agent" : "text-faint")}
      >
        <AvatarFallback className="bg-transparent text-current" aria-hidden>
          {agent ? <AgentGlyph size={size} /> : <PersonGlyph size={size - 1} />}
        </AvatarFallback>
      </Avatar>
    </Tip>
  )
}

export function AuthorName({ author }: { author: Author }) {
  const agent = author.kind === "agent"
  return (
    <span
      className={`inline-flex items-center gap-1 font-medium ${agent ? "text-agent" : "text-text"}`}
    >
      {agent ? <AgentGlyph size={11} /> : <PersonGlyph size={10} className="text-faint" />}
      {author.name}
    </span>
  )
}
