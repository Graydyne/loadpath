# Tell the person when an item changes under its open editor

Loadpath lets a person and an agent edit one study at once. When an item editor (fixture, load,
mesh control) is open and an agent, an accepted proposal or an undo changes that item, the
editor's OK already sends only the fields the person changed, so it never writes the old values
back (`apps/web/src/lib/shared-fields.ts`, `apps/web/src/components/inspector/ItemsPanel.tsx`). But
the panel still shows what it read when it opened, and nothing says the item moved on.

Proposal: when the item changes while its editor is open, say so in the panel in one plain line,
and refresh the fields the person has not touched.

This needs a copy and layout decision against `docs/DESIGN.md` before code: where the line sits,
its words, and whether untouched fields refresh silently. Tests: an agent's `item.update` while
the editor is open shows the line, keeps the person's edited fields, and OK still sends only them.
