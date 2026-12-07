import { type RunSnapshot, type SessionEvent, percentOf } from "@loadpath/contracts"
import type { ToolContext } from "./tool.ts"

/*
 * Long calls (study.run, study.sweep) outlive MCP client timeouts. The session owns the job: a
 * tool sends the command and waits a bounded time, forwarding the session's progress events. If
 * the job is still going, the tool answers "still running" and the job keeps going in the
 * session; a later identical call (or results.summary for a run) attaches to it there.
 */

/**
 * The answer, or "timeout" if the time is up or the client cancelled the call (the job goes on).
 * Progress is forwarded for this call's own job only: the session runs one job at a time, so the
 * call's job is the one in progress while it waits, and its job.ended closes the forwarding.
 */
export const waitFor = async <A>(ctx: ToolContext, call: Promise<A>): Promise<A | "timeout"> => {
  let last = -1
  let ended = false
  const stop = ctx.backend.subscribe((event) => {
    if (event.type === "job.ended") ended = true
    if (ended || event.type !== "run.progress") return
    const pct = percentOf(event.progress)
    if (pct <= last) return
    last = pct
    void ctx.progress(pct, event.progress.stage)
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ctx.waitMs)
  })
  const cancelled = new Promise<"timeout">((resolve) => {
    if (ctx.signal.aborted) resolve("timeout")
    else ctx.signal.addEventListener("abort", () => resolve("timeout"), { once: true })
  })
  try {
    return await Promise.race([call, timeout, cancelled])
  } finally {
    clearTimeout(timer)
    stop()
  }
}

/** What a timed-out call says, from the session's own job state. Starts with "still running:". */
export const stillRunning = (run: RunSnapshot, retry: string): string => {
  if (run.state === "idle")
    return `still running: the job had just finished when this call stopped waiting. ${retry}`
  const what = run.kind === "run" ? "study run" : run.kind
  const seconds = Math.round((Date.now() - Date.parse(run.startedAt)) / 1000)
  const where =
    run.progress === null ? "starting" : `${run.progress.stage}, ${percentOf(run.progress)}%`
  return `still running: the ${what} is at ${where}, after ${seconds} s. It was not cancelled and keeps going on its own. Do not start it again: ${retry}`
}

/**
 * Resolves true when a session event passes `test`, false when the call may wait no longer
 * (waitMs, or the client cancelled). Subscribe before sending the command whose answer it awaits,
 * so an event between the reply and the wait is not missed.
 */
export const untilEvent = (
  ctx: ToolContext,
  test: (event: SessionEvent) => boolean,
): { readonly ended: Promise<boolean>; readonly stop: () => void } => {
  let settle: ((ended: boolean) => void) | undefined
  const ended = new Promise<boolean>((r) => (settle = r))
  const resolve = (value: boolean) => settle?.(value)
  const off = ctx.backend.subscribe((event) => {
    if (test(event)) resolve(true)
  })
  const timer = setTimeout(() => resolve(false), ctx.waitMs)
  const abort = () => resolve(false)
  ctx.signal.addEventListener("abort", abort, { once: true })
  const stop = () => {
    off()
    clearTimeout(timer)
    ctx.signal.removeEventListener("abort", abort)
    resolve(false)
  }
  return { ended, stop }
}

/**
 * Resolves true when the session's job ends (job.ended), false when the call may wait no longer.
 * Subscribe before sending the command that may be refused as Busy, so an end between the refusal
 * and the wait is not missed.
 */
export const jobEnd = (ctx: ToolContext) => untilEvent(ctx, (event) => event.type === "job.ended")
