// Drive a list of jobs (gallery entry × theme) through Chrome tabs, one at a time.
//
// One renderer driven through a few hundred Vite dev pages keeps every old document in its heap
// faster than V8 collects them, until the renderer runs out of memory and dies. So each tab serves
// at most `recycleEvery` jobs; and when a job fails in a tab that has crashed or stopped answering,
// the tab is replaced and the job retried once, so one dead renderer costs one entry, not the run.
import { evaluate, type Tab } from "./tab.ts"

export type Outcome<R> =
  { readonly ok: true; readonly value: R } | { readonly ok: false; readonly error: string }

export interface RunJobsOptions<J, R> {
  /** Opens a fresh, set-up tab. */
  readonly openTab: () => Promise<Tab>
  /** Drives one job in `tab`; throws when the job fails. */
  readonly visit: (tab: Tab, job: J) => Promise<R>
  /** Jobs a tab serves before it is closed and a fresh one opened. */
  readonly recycleEvery: number
  /** Each job's outcome, in order, as it finishes. */
  readonly onOutcome: (job: J, outcome: Outcome<R>) => void
  /** A job is being retried in a fresh tab because its tab died. */
  readonly onRetry?: (job: J, reason: string) => void
}

const firstLine = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).split("\n")[0] ?? ""

/** Why the tab can no longer be used, or null when it still answers. */
async function deadReason(tab: Tab): Promise<string | null> {
  if (tab.gone !== null) return tab.gone
  try {
    await evaluate(tab, "1", 5000)
    return null
  } catch (err) {
    return tab.gone ?? `not answering (${firstLine(err)})`
  }
}

export async function runJobs<J, R>(
  jobs: readonly J[],
  { openTab, visit, recycleEvery, onOutcome, onRetry }: RunJobsOptions<J, R>,
): Promise<void> {
  if (recycleEvery < 1) throw new RangeError("recycleEvery must be at least 1")
  let tab: Tab | null = null
  let served = 0
  const freshTab = async () => {
    await tab?.close()
    tab = await openTab()
    served = 0
    return tab
  }
  for (const job of jobs) {
    let current: Tab = tab === null || served >= recycleEvery ? await freshTab() : tab
    let outcome: Outcome<R> | null = null
    for (let attempt = 1; outcome === null; attempt++) {
      served += 1
      try {
        outcome = { ok: true, value: await visit(current, job) }
      } catch (err) {
        const dead = await deadReason(current)
        if (dead !== null) {
          // The next job, or this one's retry, gets a tab that works.
          current = await freshTab()
          if (attempt === 1) {
            onRetry?.(job, dead)
            continue
          }
        }
        outcome = {
          ok: false,
          error: dead === null ? firstLine(err) : `${firstLine(err)} (tab ${dead})`,
        }
      }
    }
    onOutcome(job, outcome)
  }
  await (tab as Tab | null)?.close()
}
