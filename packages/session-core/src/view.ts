import {
  type AppView,
  type FaceId,
  type FocusTarget,
  type LoadpathError,
  type ProbeResult,
  type ResultsProbe,
  type SelectionSet,
  type SelectionShown,
  type Vec3,
  type ViewerReport,
  type ViewFocus,
  type ViewFocused,
  type ViewSet,
  type ViewSettingsSet,
  commandText,
  loadpathError,
  staticResultsOf,
} from "@loadpath/contracts"
import { facesPlace, findItem, loadedGeometry, queryGeometry, targetFaces } from "@loadpath/study"
import { Result } from "effect"
import { looked } from "./agents.ts"
import { currentResults, probeResults } from "./report.ts"
import type { Call, Core, Outcome } from "./state.ts"

/*
 * The apps showing this session and what agents may do to their view. An app reports that it
 * shows a viewport, and each time the user moves its camera (RPC `viewer`). view.focus moves the
 * camera only when no user moved it in the last few seconds (Pascal's follow rule): the user's
 * hand on the camera wins, and the reply says so. view.set changes how the results are drawn.
 */

/** How long after the user moves a camera an agent leaves it alone. */
export const CAMERA_GRACE_MS = 3000

export type CameraState =
  | { readonly kind: "no-app" }
  | { readonly kind: "free" }
  | { readonly kind: "held"; readonly userMovedMsAgo: number }

export interface Viewers {
  /** `client` shows a viewport; with `cameraTouched`, its user just moved the camera (`now`, ms). */
  readonly report: (client: number, report: ViewerReport, now: number) => void
  /** `client` closed. */
  readonly drop: (client: number) => void
  /** Whether an agent may move a camera at `now` (ms). */
  readonly camera: (now: number) => CameraState
}

export const createViewers = (graceMs = CAMERA_GRACE_MS): Viewers => {
  /** Per viewer: when its user last moved the camera (ms), or null if never. */
  const touched = new Map<number, number | null>()
  return {
    report: (client, report, now) => {
      touched.set(client, report.cameraTouched ? now : (touched.get(client) ?? null))
    },
    drop: (client) => {
      touched.delete(client)
    },
    camera: (now) => {
      if (touched.size === 0) return { kind: "no-app" }
      const last = Math.max(...[...touched.values()].map((t) => t ?? -Infinity))
      const ago = now - last
      return ago < graceMs ? { kind: "held", userMovedMsAgo: ago } : { kind: "free" }
    },
  }
}

interface Spot {
  readonly at: Vec3
  readonly faces: readonly FaceId[]
  readonly place: string
}

const noGeometry = (): LoadpathError =>
  loadpathError(
    "NoGeometry",
    "There is no part to show.",
    `Import a part first: ${commandText({ cmd: "geometry.import", path: "part.step" })}.`,
  )

/** The area-weighted centre of some faces. */
const centreOf = (core: Core, faces: readonly FaceId[]): Vec3 => {
  const geometry = loadedGeometry(core.timeline.present)
  let area = 0
  const sum = [0, 0, 0]
  for (const id of faces) {
    const f = geometry?.faces.get(id)
    if (f === undefined) continue
    area += f.area
    for (let k = 0; k < 3; k++) sum[k] = (sum[k] ?? 0) + (f.centroid[k] ?? 0) * f.area
  }
  return area > 0 ? [(sum[0] ?? 0) / area, (sum[1] ?? 0) / area, (sum[2] ?? 0) / area] : [0, 0, 0]
}

/**
 * Where a named spot of the last run is ("weakest", "max"): the one resolver behind view.focus,
 * selection.set and results.probe.
 */
export const resultSpot = (core: Core): Outcome<Spot> =>
  // The trusted stress peak is where the part is weakest: the same governing point.
  Result.flatMap(currentResults(core), (r) => {
    const g = staticResultsOf(r.solved.summary)?.peaks.governing ?? null
    return g === null
      ? Result.fail(
          loadpathError(
            "NoSafetyFactor",
            "The last run has no trusted stress, so it has no weakest spot to show: every hot spot is a singularity.",
            `Show a singularity by its faces instead, or read why with ${commandText({ cmd: "results.summary" })}.`,
          ),
        )
      : Result.succeed({ at: g.at, faces: g.faces, place: g.region })
  })

/** Where a view.focus target is: a point, the faces to highlight and the place in words. */
const spotOf = (core: Core, target: FocusTarget): Outcome<Spot> => {
  if (target === "weakest" || target === "max") return resultSpot(core)
  const study = core.timeline.present
  const geometry = loadedGeometry(study)
  if (geometry === null) return Result.fail(noGeometry())
  // Selectors decode to tagged objects, so a string past the spot names is an item id.
  if (typeof target === "string") {
    const item = findItem(study, target)
    const faces = item?.target === null || item === undefined ? [] : targetFaces(item.target)
    if (item === undefined || faces.length === 0)
      return Result.fail(
        loadpathError(
          "ItemNotFound",
          item === undefined
            ? `There is no item "${target}" in the study.`
            : `"${target}" has no faces to show (gravity and ball refinements have none).`,
          'Use an item id from the study tree or study_snapshot, or a face name such as "hole1".',
        ),
      )
    return Result.succeed({
      at: centreOf(core, faces),
      faces,
      place: facesPlace(geometry.places, faces),
    })
  }
  return Result.map(queryGeometry(target, { geometry, selections: study.selections }), (result) => {
    const faces = [...new Set(result.matches.flatMap((m) => m.faces))]
    return {
      at: centreOf(core, faces),
      faces,
      // In the namer's words, not the selector's: "the front hole in the base", not "hole1".
      place: facesPlace(geometry.places, faces),
    }
  })
}

/** What the cursor calls a spot target, before its place: "the weakest spot, the underside…". */
const SPOT_WORDS: Readonly<Record<string, string>> = {
  weakest: "the weakest spot",
  max: "the peak stress",
}

/** The cursor's words for a target that is a named spot; undefined for anything else. */
export const spotWords = (target: unknown): string | undefined =>
  typeof target === "string" ? SPOT_WORDS[target] : undefined

const nowMs = (core: Core): number => Date.parse(core.platform.now())

/** view.focus with a view: turn the camera to a standard view of the whole part. */
const turnView = (core: Core, viewers: Viewers, view: AppView, call: Call): ViewFocused => {
  const state = viewers.camera(nowMs(core))
  if (state.kind === "no-app") return { view, camera: "no-app" }
  core.emit(
    { type: "view.turn", author: call.author, view, camera: state.kind === "free" },
    call.events,
  )
  return state.kind === "free"
    ? { view, camera: "moved" }
    : { view, camera: "held", userMovedMsAgo: state.userMovedMsAgo }
}

export const focusView = (
  core: Core,
  viewers: Viewers,
  command: ViewFocus,
  call: Call,
): Outcome<ViewFocused> => {
  // The schema takes exactly one of target and view. A turn is a look too: the cursor moves on
  // from whatever the agent did before.
  if (command.target === undefined)
    return looked(
      core,
      command.cmd,
      call,
      Result.succeed(turnView(core, viewers, command.view ?? "fit", call)),
      () => ({ faces: [] }),
    )
  const spot = spotOf(core, command.target)
  // A spot (the weakest, the peak) is pointed at, not lit up: its face would wash out the
  // contour. Faces light up only when the target is faces.
  const namedSpot = spotWords(command.target)
  const lit = (s: Spot) => (namedSpot === undefined ? [...s.faces] : [])
  const shown = Result.map(spot, (s): ViewFocused => {
    const state = viewers.camera(nowMs(core))
    if (state.kind === "no-app") return { ...s, faces: [...s.faces], camera: "no-app" }
    core.emit(
      {
        type: "view.focus",
        author: call.author,
        at: s.at,
        faces: lit(s),
        camera: state.kind === "free",
      },
      call.events,
    )
    return state.kind === "free"
      ? { ...s, faces: [...s.faces], camera: "moved" }
      : { ...s, faces: [...s.faces], camera: "held", userMovedMsAgo: state.userMovedMsAgo }
  })
  // Where the agent looked, as for every look command: the app's cursor points there.
  return looked(core, command.cmd, call, shown, (v) =>
    "view" in v
      ? { faces: [] }
      : {
          faces: namedSpot === undefined ? v.faces : [],
          at: v.at,
          place: namedSpot === undefined ? v.place : `${namedSpot}, ${v.place}`,
        },
  )
}

export const setView = (
  core: Core,
  viewers: Viewers,
  command: ViewSet,
  call: Call,
): Outcome<ViewSettingsSet> => {
  const { cmd: _cmd, ...settings } = command
  if (viewers.camera(nowMs(core)).kind === "no-app")
    return Result.succeed({ settings, app: "no-app" })
  core.emit({ type: "view.set", author: call.author, ...settings }, call.events)
  return Result.succeed({ settings, app: "shown" })
}

/** selection.set: select the target's faces in the app, as if the user had picked them. */
export const selectInView = (
  core: Core,
  viewers: Viewers,
  command: SelectionSet,
  call: Call,
): Outcome<SelectionShown> =>
  Result.map(spotOf(core, command.target), (s) => {
    const faces = [...s.faces]
    if (viewers.camera(nowMs(core)).kind === "no-app") return { ...s, faces, app: "no-app" }
    core.emit({ type: "selection.set", author: call.author, faces }, call.events)
    return { ...s, faces, app: "shown" }
  })

/**
 * results.probe with pin: put a probe marker up in the app, at the probed point or at a selector's
 * peak stress, and say whether one went up.
 */
export const pinProbe = (
  core: Core,
  viewers: Viewers,
  pin: boolean | undefined,
  call: Call,
  probed: Outcome<ProbeResult>,
): Outcome<ProbeResult> => {
  if (pin !== true) return probed
  return Result.map(probed, (p): ProbeResult => {
    if (viewers.camera(nowMs(core)).kind === "no-app") return { ...p, pinned: "no-app" }
    const at = "at" in p ? p.at : p.vonMises.maxAt
    core.emit({ type: "probe.pinned", author: call.author, at }, call.events)
    return { ...p, pinned: "shown" }
  })
}

/** results.probe: a named spot ("weakest") probes its point, found as view.focus finds it. */
export const probeSpot = (core: Core, command: ResultsProbe): Outcome<ProbeResult> => {
  const { at } = command
  if (at !== "weakest" && at !== "max") return probeResults(core, { ...command, at })
  return Result.flatMap(resultSpot(core), (s) => probeResults(core, { ...command, at: s.at }))
}
