import type { CommandJson } from "@loadpath/contracts"

type ItemUpdate = Extract<CommandJson, { cmd: "item.update" }>

/**
 * What an item editor's OK sends: an item.update keeps only the patch fields that differ from
 * the command the editor held when it opened, so a field someone else changed meanwhile, and
 * that was left alone here, keeps their value. Null when nothing changed. An add goes as it is.
 */
export function changedOnly(now: CommandJson, opened: CommandJson | null): CommandJson | null {
  if (now.cmd !== "item.update" || opened?.cmd !== "item.update" || opened.id !== now.id) return now
  const update: ItemUpdate = now
  const before: Readonly<Record<string, unknown>> = opened.patch
  const kept = Object.entries(update.patch).filter(
    ([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k]),
  )
  if (kept.length === 0) return null
  return { ...update, patch: Object.fromEntries(kept) as typeof update.patch }
}
