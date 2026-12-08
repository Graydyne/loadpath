import { execFileSync } from "node:child_process"

/**
 * The tool processes this test process started that are still in the process table, running or
 * exited but not yet reaped, as "pid state command": none may be left once an interrupt or
 * study.cancel has returned.
 *
 * A tool leads its own process group (runProcess spawns it detached, so it can be killed with its
 * children). Node's own short-lived forks of this process are not tools: on a loaded Mac `ps` can
 * show one exiting as `?NE (node)`, in this process's group, before it ever ran a command.
 */
export const toolChildren = (): string[] =>
  execFileSync("ps", ["-A", "-o", "ppid=,pid=,pgid=,stat=,args="], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([ppid, pid, pgid]) => ppid === String(process.pid) && pgid === pid)
    .map(([, pid, , stat, ...args]) => `${pid ?? ""} ${stat ?? ""} ${args.join(" ")}`)
