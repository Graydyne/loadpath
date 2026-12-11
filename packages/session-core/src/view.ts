import {
  type AppView,
  type Clip,
  type FaceId,
  type PlacedClip,
  type PlacedList,
  type PlacedRender,
  type ResultsList,
  type ResultsRender,
  type FocusTarget,
  type ItemId,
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
  ANALYSIS_FIELDS,
  ANALYSIS_TITLE,
  RESULT_FIELDS,
  type ResultField,
  commandText,
  flatFacesPlane,
  loadpathError,
  VIEW_FOCUS_SPOTS,
} from "@loadpath/contracts"
import { facesPlace, findItem, loadedGeometry, queryGeometry, targetFaces } from "@loadpath/study"
import { Result } from "effect"
import { looked } from "./agents.ts"
import { maxSpot, probeResults, resultSpot, type Spot } from "./results-now.ts"
import type { Call, Core, Outcome } from "./state.ts"

/*
 * The apps showing this session and what agents may do to their view. An app reports that it
 * shows a viewport, and each time the user moves its camera (RPC `viewer`). view.focus moves the
 * camera only when no user moved it in the last few seconds (Pascal's follow rule): the user's
 * hand on the camera wins, and the reply says so. view.set changes how the results are drawn.
 */

/** How long after the user moves a camera an agent leaves it alone. */
export const CAMERA_GRACE_MS = 3000

type CameraState =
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

const isPoint = (t: NonNullable<Clip["through"]>): t is Vec3 => Array.isArray(t)

/** A section's plane, worked out: a spot or faces become the point it passes through. */
const placeClip = (core: Core, clip: Clip): Outcome<PlacedClip> => {
  const { through, normal, at } = clip
  if (through === undefined) {
    // The schema refuses a section with neither a normal nor faces to take one from.
    const n = normal ?? "+Z"
    return Result.succeed(at === undefined ? { normal: n } : { normal: n, at })
  }
  if (isPoint(through)) return Result.succeed({ normal: normal ?? "+Z", through })
  const words = spotWords(through)
  if (words !== undefined)
    return Result.map(spotOf(core, through as FocusTarget), (s) => ({
      normal: normal ?? "+Z",
      through: s.at,
      label: words,
    }))
  return Result.flatMap(spotOf(core, through as FocusTarget), (s) => {
    if (normal !== undefined) return Result.succeed({ normal, through: s.at, label: s.place })
    const geometry = loadedGeometry(core.timeline.present)
    const faces = s.faces.flatMap((id) => {
      const f = geometry?.faces.get(id)
      return f === undefined ? [] : [f]
    })
    const plane = flatFacesPlane(faces)
    return plane === null
      ? Result.fail(
          loadpathError(
            "InvalidCommand",
            `The section has no normal, and ${s.place} is not one flat face to take a plane from.`,
            'Give a normal: {"through": ..., "normal": "+Z"} or a vector [x, y, z].',
          ),
        )
      : Result.succeed({ ...plane, label: s.place })
  })
}

/** results.render with its section placed. */
export const placeRender = (core: Core, command: ResultsRender): Outcome<PlacedRender> => {
  const { clip, ...rest } = command
  return Result.flatMap(fieldOfStudy(core, command.field), () =>
    clip === undefined
      ? Result.succeed(rest)
      : Result.map(placeClip(core, clip), (placed) => ({ ...rest, clip: placed })),
  )
}

const isResultField = (field: string): field is ResultField =>
  (RESULT_FIELDS as readonly string[]).includes(field)

/** '"temperature" or "heatFlux"'. */
const quoted = (fields: readonly string[]): string => {
  const q = fields.map((f) => `"${f}"`)
  return q.length < 2 ? (q[0] ?? "") : `${q.slice(0, -1).join(", ")} or ${q.at(-1) ?? ""}`
}

/**
 * A result field the study's type publishes (ANALYSIS_FIELDS), or InvalidCommand naming the ones
 * it does: field names are per type, so the schema cannot hold this (study-types README T1).
 * Drawings that are not result fields (setup, mesh, mesh quality) pass.
 */
export const fieldOfStudy = (core: Core, field: string): Outcome<void> => {
  if (!isResultField(field)) return Result.void
  const type = core.timeline.present.analysis.type
  const fields = ANALYSIS_FIELDS[type].filter(isResultField)
  if (fields.some((f) => f === field)) return Result.void
  return Result.fail(
    loadpathError(
      "InvalidCommand",
      `A ${ANALYSIS_TITLE[type].toLowerCase()} study draws ${quoted(fields)}, not "${field}".`,
      `Use one of the fields ${commandText({ cmd: "results.summary" })} lists.`,
    ),
  )
}

/** results.list with its section placed. */
export const placeList = (core: Core, command: ResultsList): Outcome<PlacedList> => {
  const { section, ...rest } = command
  return section === undefined
    ? Result.succeed(rest)
    : Result.map(placeClip(core, section), (placed) => ({ ...rest, section: placed }))
}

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
        // Normal To looks along the faces themselves, a named spot's included.
        ...(command.look === "normal" ? { normal: [...s.faces] } : {}),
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
  const { cmd: _cmd, clip, ...rest } = command
  const plot = rest.plot ?? null
  const drawn = plot === null ? Result.void : fieldOfStudy(core, plot)
  if (Result.isFailure(drawn)) return Result.fail(drawn.failure)
  // A section through a spot or a face is placed once here, so every app cuts at one point.
  const placed: Outcome<PlacedClip | null | undefined> =
    clip === undefined || clip === null ? Result.succeed(clip) : placeClip(core, clip)
  return Result.map(placed, (c): ViewSettingsSet => {
    const settings = c === undefined ? rest : { ...rest, clip: c }
    if (viewers.camera(nowMs(core)).kind === "no-app") return { settings, app: "no-app" }
    core.emit({ type: "view.set", author: call.author, ...settings }, call.events)
    return { settings, app: "shown" }
  })
}

/** The target names an item, not a spot of the result ("weakest", "max"). */
const isItemId = (target: FocusTarget): target is ItemId =>
  typeof target === "string" && !(VIEW_FOCUS_SPOTS as readonly string[]).includes(target)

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
    // A string past the spot names is an item id (spotOf has found it): its tree row is selected.
    const item = isItemId(command.target) ? command.target : null
    core.emit({ type: "selection.set", author: call.author, faces, item }, call.events)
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
    const at = "at" in p ? p.at : "vonMises" in p ? p.vonMises.maxAt : p.temperature.maxAt
    core.emit({ type: "probe.pinned", author: call.author, at }, call.events)
    return { ...p, pinned: "shown" }
  })
}

/** results.probe: a named spot ("weakest") probes its point, found as view.focus finds it. */
export const probeSpot = (core: Core, command: ResultsProbe): Outcome<ProbeResult> => {
  const { at } = command
  if (at !== "weakest" && at !== "max") return probeResults(core, { ...command, at })
  // "max" on a heat run alone is its hottest point; "weakest" is always the stress peak.
  const spot = at === "max" ? maxSpot(core) : resultSpot(core)
  return Result.flatMap(spot, (s) => probeResults(core, { ...command, at: s.at }))
}
