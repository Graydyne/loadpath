import { currentOs } from "@loadpath/packaging/os"

/**
 * The tool processes alive right now, by pid. The scope that spawned each one kills it when it
 * ends; this registry is the last resort for when the scope never gets to: a host that calls
 * process.exit while a run is still going. Each kill takes the whole process tree (Gmsh's
 * workers too): see `Os.killTree`.
 */
const live = new Set<number>()

/** Kill every tool process still registered. Synchronous, so it can run in an "exit" handler. */
export const killLiveChildren = (): void => {
  const os = currentOs()
  for (const pid of live) os.killTree(pid)
  live.clear()
}

let exitHookInstalled = false

/** Register a spawned tool; returns the function that forgets it once its scope has ended. */
export const trackChild = (pid: number): (() => void) => {
  if (!exitHookInstalled) {
    exitHookInstalled = true
    process.on("exit", killLiveChildren)
  }
  live.add(pid)
  return () => {
    live.delete(pid)
  }
}

/** The pids still registered; for tests. */
export const liveChildren = (): readonly number[] => [...live]
