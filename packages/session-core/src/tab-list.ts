import {
  type LoadpathError,
  type TabId,
  TabIdSchema,
  commandText,
  loadpathError,
} from "@loadpath/contracts"

/*
 * The order of the study tabs, which one is shown, and the order they were last used in.
 *
 * The rules follow VS Code's editor group (src/vs/workbench/common/editor/editorGroupModel.ts,
 * MIT, Copyright (c) Microsoft Corporation; behaviour only, no code copied): a new tab opens to
 * the right of the shown one and goes second in the most-recently-used list until it is shown;
 * closing the shown tab shows the one used most recently before it (VS Code's default
 * `workbench.editor.focusRecentEditorAfterClose`); opening a tab that is already open shows it.
 *
 * The list is a zipper (tabs before the shown one, the shown one, tabs after), so it is never
 * empty and exactly one tab is shown. Every function returns a new list.
 */

export interface TabList {
  readonly before: readonly TabId[]
  readonly shown: TabId
  readonly after: readonly TabId[]
  /** Every tab, the shown one first, then by when it was last shown. */
  readonly used: readonly TabId[]
}

export const singleTab = (id: TabId): TabList => ({ before: [], shown: id, after: [], used: [id] })

export const order = (list: TabList): readonly TabId[] => [
  ...list.before,
  list.shown,
  ...list.after,
]

export const has = (list: TabList, id: TabId): boolean => order(list).includes(id)

/** The list with `ids` in this order and `shown` shown; `shown` must be one of `ids`. */
const zip = (ids: readonly TabId[], shown: TabId, used: readonly TabId[]): TabList => {
  const at = ids.indexOf(shown)
  return { before: ids.slice(0, at), shown, after: ids.slice(at + 1), used }
}

/** Show `id` (an open tab): it moves to the front of the used order. */
export const show = (list: TabList, id: TabId): TabList =>
  zip(order(list), id, [id, ...list.used.filter((t) => t !== id)])

/** Open `id` right of the shown tab, or at `index`, and show it. */
export const open = (list: TabList, id: TabId, index?: number): TabList => {
  const ids = order(list)
  const at = index === undefined ? list.before.length + 1 : Math.min(Math.max(0, index), ids.length)
  return zip([...ids.slice(0, at), id, ...ids.slice(at)], id, [id, ...list.used])
}

/** Open `id` at the end of the row, leaving the shown tab as it is. */
export const openBehind = (list: TabList, id: TabId): TabList =>
  zip([...order(list), id], list.shown, [...list.used, id])

/** Put `id` in the place of `old` (an open tab), shown if `old` was. */
export const replace = (list: TabList, old: TabId, id: TabId): TabList => {
  const swap = (t: TabId) => (t === old ? id : t)
  return zip(order(list).map(swap), swap(list.shown), list.used.map(swap))
}

export type Closed =
  /** The list without the tab, and where it was. */
  | { readonly kind: "closed"; readonly list: TabList; readonly index: number }
  /** It was the only tab: the caller puts another in its place. */
  | { readonly kind: "last"; readonly index: 0 }

/** Close `id` (an open tab). When it was shown, the tab used most recently before it is shown. */
export const close = (list: TabList, id: TabId): Closed => {
  const ids = order(list)
  const index = ids.indexOf(id)
  const rest = ids.filter((t) => t !== id)
  const used = list.used.filter((t) => t !== id)
  const next = list.shown === id ? used[0] : list.shown
  if (next === undefined) return { kind: "last", index: 0 }
  return { kind: "closed", list: zip(rest, next, used), index }
}

/** Move `id` (an open tab) to `index`, clamped to the row. */
export const move = (list: TabList, id: TabId, index: number): TabList => {
  const rest = order(list).filter((t) => t !== id)
  const at = Math.min(Math.max(0, index), rest.length)
  return zip([...rest.slice(0, at), id, ...rest.slice(at)], list.shown, list.used)
}

/** Tab ids in the order they are made: "tab-1", "tab-2", ... never reused. */
export const tabIds = (): (() => TabId) => {
  let next = 0
  return () => {
    next += 1
    return TabIdSchema.make(`tab-${next}`)
  }
}

/** VS Code keeps the last 20 closed editors (MAX_RECENTLY_CLOSED_EDITORS); so do we. */
export const MAX_CLOSED_TABS = 20

/** A session outside a workspace has no tabs: the tab commands are the workspace's. */
export const noTabs = (cmd: string): LoadpathError =>
  loadpathError(
    "NoTabs",
    `This session has one study and no tabs. For ${cmd}, use the app or \`loadpath serve\`.`,
    `Work on this study, or use ${commandText({ cmd: "study.open", path: "other.loadpath.json" })} to open another in its place.`,
  )
