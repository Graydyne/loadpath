import type { FaceId, SelectorSchema } from "@loadpath/contracts"
import type { StudySnapshot } from "../protocol/snapshot"
import { type PatchEdit, type TargetJson, patchEditOf, patchJsonOf } from "./patch"
import { editedItem, type Editor } from "../state/editor"
import { faceInfoMap, findItem, geometryNames, type GeometryName } from "./study-view"

/** A selector as commands carry it: "hole1", "holes.mount[*]", {faces}, {query}. */
export type SelectorJson = typeof SelectorSchema.Encoded

/**
 * A selection box holds tokens: names (features and named sets, kept as names so they survive
 * geometry changes), CadQuery-style query strings (`query: true`, sent as {"query": ">Z"} and
 * re-resolved by the server like a name) and loose picked faces.
 */
export type Token =
  | {
      readonly kind: "name"
      readonly name: string
      readonly faces: readonly FaceId[]
      readonly query?: true
    }
  | { readonly kind: "face"; readonly face: FaceId }

export function tokensToSelector(tokens: readonly Token[]): SelectorJson | null {
  const [first, ...rest] = tokens
  if (first === undefined) return null
  if (first.kind === "name" && rest.length === 0)
    return first.query ? { query: first.name } : first.name
  const faces = [...new Set(tokens.flatMap((t) => (t.kind === "name" ? t.faces : [t.face])))]
  const [f0, ...fs] = faces
  return f0 === undefined ? null : { faces: [f0, ...fs] }
}

export function tokenFaces(tokens: readonly Token[]): FaceId[] {
  return [...new Set(tokens.flatMap((t) => (t.kind === "name" ? t.faces : [t.face])))]
}

const nameToken = (n: GeometryName): Token => ({ kind: "name", name: n.name, faces: n.faces })

/** Rebuild tokens from a selector (for editing an existing item). */
export function selectorToTokens(sel: TargetJson | undefined, snap: StudySnapshot): Token[] {
  if (sel === undefined) return []
  // A patch's face: the panel edits the patch itself beside it.
  if (typeof sel === "object" && "patch" in sel) return selectorToTokens(sel.patch.on, snap)
  if (typeof sel === "string") {
    const n = geometryNames(snap).find((x) => x.name === sel)
    if (n) return [nameToken(n)]
    return /^f\d+$/.test(sel) ? [{ kind: "face", face: sel as FaceId }] : []
  }
  if ("faces" in sel) return facesToTokens(sel.faces as unknown as readonly FaceId[], snap)
  return []
}

/** Prefer one-face feature names (hole3) over raw ids for picked faces. */
export function facesToTokens(faces: readonly FaceId[], snap: StudySnapshot): Token[] {
  const single = geometryNames(snap).filter((n) => n.source === "feature" && n.faces.length === 1)
  return faces.map((f) => {
    const n = single.find((x) => x.faces[0] === f)
    return n ? nameToken(n) : { kind: "face", face: f }
  })
}

export const tokenLabel = (t: Token): string => (t.kind === "name" ? t.name : t.face)

export interface Suggestion {
  readonly label: string
  readonly detail: string
  readonly tokens: readonly Token[]
  /** A typing completion: picking it sets the input to this text instead of adding a chip. */
  readonly complete?: string
}

/** Plain-language words → the name they most likely mean. */
const WORDS: readonly [RegExp, (n: GeometryName) => boolean][] = [
  [/mount|bolt/i, (n) => /mount|bolt/i.test(n.name)],
  [/top/i, (n) => n.name === "face.top"],
  [/bottom|under/i, (n) => n.name === "face.bottom"],
]

/** Autocomplete for typed names and plain-language phrases ("the two mount holes"). */
export function suggest(query: string, snap: StudySnapshot): Suggestion[] {
  const q = query.trim().toLowerCase()
  const names = geometryNames(snap)
  const out: Suggestion[] = []
  const seen = new Set<string>()
  const add = (s: Suggestion) => {
    if (seen.has(s.label)) return
    seen.add(s.label)
    out.push(s)
  }
  const offer = (n: GeometryName, why = "") =>
    add({ label: n.name, detail: `${n.detail}${why}`, tokens: [nameToken(n)] })
  if (q === "") {
    for (const n of names.filter((x) => x.source !== "member" || x.name.endsWith("[*]"))) offer(n)
    return out.slice(0, 9)
  }
  for (const [re, match] of WORDS) {
    if (!re.test(q)) continue
    for (const n of names.filter(match)) offer(n, ` · matches “${query.trim()}”`)
  }
  if (/hole/.test(q)) {
    const holes = names.filter((n) => n.source === "feature" && /^hole\d+$/.test(n.name))
    if (holes.length > 1)
      add({
        label: holes.map((h) => h.name).join(", "),
        detail: `all ${holes.length} holes`,
        tokens: holes.map(nameToken),
      })
  }
  for (const n of names) if (n.name.toLowerCase().includes(q)) offer(n)
  const face = faceInfoMap(snap).get(q)
  if (face) add({ label: face.id, detail: face.kind, tokens: [{ kind: "face", face: face.id }] })
  return out.slice(0, 8)
}

/** The patch an editor starts with: an existing item's patch target, else none. */
export function editorPatch(editor: Editor, snap: StudySnapshot | null): PatchEdit | null {
  const id = editedItem(editor)
  const item = snap === null || id === null ? null : findItem(snap, id)
  const c = item?.command
  const patch = c !== undefined && "target" in c ? patchJsonOf(c.target) : null
  return patch === null ? null : patchEditOf(patch)
}

/** The faces an editor starts with: an existing item's target, so editing never starts empty. */
export function editorPick(editor: Editor, snap: StudySnapshot | null): Token[] {
  const id = editedItem(editor)
  if (snap === null || id === null) return []
  const item = findItem(snap, id)
  if (item === null) return []
  const c = item.command
  const target = "target" in c ? c.target : undefined
  const tokens = selectorToTokens(target, snap)
  // A query target has no tokens; start from the faces it resolved to.
  return tokens.length > 0 ? tokens : facesToTokens(item.faces as FaceId[], snap)
}
