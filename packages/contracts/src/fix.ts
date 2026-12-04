import type { CommandJson } from "./commands"

/**
 * A command as text shows it to an agent: {"cmd":"item.remove","id":"load-1"}. Every command in
 * an error's fix, a problem's fix or a description is written by this function from a typed
 * command, never by hand, so a renamed field or command fails to compile instead of misleading
 * an agent. A repo test bans the hand-written form.
 */
export const commandText = (command: CommandJson): string => JSON.stringify(command)
