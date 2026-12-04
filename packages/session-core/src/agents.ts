import {
  type AgentsState,
  type ConnectedAgent,
  type FaceId,
  type GeometryQueryResult,
  type LoadpathError,
  type LookCommandName,
  type ProbeResult,
  type Problem,
  type Vec3,
  loadpathError,
} from "@loadpath/contracts"
import { Result } from "effect"
import type { Call, Core, Outcome } from "./state.ts"

/*
 * Agents on live connections, pausing them, and announcing where a look command looked.
 */

/** When an agent was first seen on a connection: the time, and its arrival order (never ties). */
interface Seen {
  readonly at: string
  readonly order: number
}

export const agentsPaused = (): LoadpathError =>
  loadpathError(
    "AgentsPaused",
    "The user has paused agents in Loadpath, so this command was not run.",
    "Stop and wait: tell the user what you were about to do, and ask the user to resume agents in the app when they are ready. Do not retry in a loop.",
  )

const notForAgents = (): LoadpathError =>
  loadpathError(
    "InvalidCommand",
    "Only a person can pause or resume agents.",
    "Ask the user to pause or resume agents in the Loadpath app.",
  )

export interface Connections {
  /** A new live connection; returns its id. */
  readonly open: () => number
  readonly close: (client: number) => void
  /** Remember that `agent` sent a command on `client`. */
  readonly seen: (client: number, agent: string) => void
  readonly state: () => AgentsState
}

export const createConnections = (core: Core): Connections => {
  /** Per live connection: the agents seen on it and when each was first seen. */
  const clients = new Map<number, Map<string, Seen>>()
  let seenCounter = 0
  let clientCounter = 0

  const connected = (): readonly ConnectedAgent[] => {
    const first = new Map<string, Seen>()
    for (const agents of clients.values()) {
      for (const [name, seen] of agents) {
        const known = first.get(name)
        if (known === undefined || seen.order < known.order) first.set(name, seen)
      }
    }
    return [...first]
      .toSorted(([, a], [, b]) => a.order - b.order)
      .map(([name, seen]) => ({ name, since: seen.at }))
  }

  /** Run `update` on the connection table; announce the connected list if it changed. */
  const update = (change: () => void) => {
    const before = JSON.stringify(connected())
    change()
    const after = connected()
    if (JSON.stringify(after) === before) return
    core.changed()
    core.emit({ type: "agents.connected", connected: after })
  }

  return {
    open: () => {
      clientCounter += 1
      clients.set(clientCounter, new Map())
      return clientCounter
    },
    close: (client) => update(() => clients.delete(client)),
    seen: (client, agent) =>
      update(() => {
        const agents = clients.get(client)
        if (agents !== undefined && !agents.has(agent)) {
          seenCounter += 1
          agents.set(agent, { at: core.platform.now(), order: seenCounter })
        }
      }),
    state: () => ({ paused: core.paused, connected: connected() }),
  }
}

export const pauseAgents = (
  core: Core,
  connections: Connections,
  next: boolean,
  { author, events }: Call,
): Outcome<AgentsState> => {
  if (author.kind === "agent") return Result.fail(notForAgents())
  if (core.paused !== next) {
    core.paused = next
    core.changed()
    core.emit({ type: "agents.paused", paused: next, by: author }, events)
  }
  return Result.succeed(connections.state())
}

/** Where a look command looked: the faces it involved and the probed point. */
interface Where {
  readonly faces: readonly FaceId[]
  readonly at?: Vec3
  /** The place in words, for the cursor: "the weakest spot, the underside of the base". */
  readonly place?: string
}

/** Someone only looked: say who and where, without rebuilding the snapshot. */
export const looked = <A>(
  core: Core,
  cmd: LookCommandName,
  { author, events }: Call,
  outcome: Outcome<A>,
  where: (value: A) => Where,
): Outcome<A> => {
  if (Result.isSuccess(outcome)) {
    const { faces, at, place } = where(outcome.success)
    core.emit(
      {
        type: "command.read",
        cmd,
        author,
        faces: [...new Set(faces)],
        ...(at === undefined ? {} : { at }),
        ...(place === undefined ? {} : { place }),
      },
      events,
    )
  }
  return outcome
}

export const nowhere = (): Where => ({ faces: [] })
export const queryFaces = (r: GeometryQueryResult, targeted: boolean): Where => ({
  faces: targeted ? r.matches.flatMap((m) => m.faces) : [],
})
export const problemFaces = (problems: readonly Problem[]): Where => ({
  faces: problems.flatMap((p) => p.faces ?? []),
})
/** Where a probe looked; `spot` names a named spot it was asked for ("the weakest spot"). */
export const probeWhere =
  (spot?: string) =>
  (p: ProbeResult): Where =>
    "at" in p
      ? { faces: [], at: p.at, place: spot === undefined ? p.region : `${spot}, ${p.region}` }
      : { faces: p.faces }
