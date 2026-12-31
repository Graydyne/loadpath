import { type SessionId, type StudySnapshot, type TabId, tabsInOrder } from "@loadpath/contracts"
import { create } from "zustand"
import { leaveStudy, refresh, useSession } from "./session-store"
import { shownTab, useTabs } from "./tabs-store"
import { type TabFields, tabFieldsOf, useUi } from "./ui-store"

/*
 * Another tab is shown: this connection now talks to its session. What was going on in the study
 * left behind ends, and how its results were looked at is put away with it, to be there again
 * when it comes back, as far as it still fits.
 */

/** What a view was made on: it fits only while these are the same. */
interface MadeOn {
  /** The part's file and the unit it was read in; null without a part. */
  readonly part: string | null
  /** The run; null without results. */
  readonly run: string | null
}

const madeOn = ({ geometry: g, results: r }: StudySnapshot): MadeOn => ({
  part: g.status === "loaded" ? `${g.sha256} ${g.readAs ?? ""}` : null,
  run: r === null ? null : `${r.finishedAt} ${r.skin?.positions ?? ""}`,
})

interface PutAway {
  readonly session: SessionId
  readonly tab: TabId
  readonly on: MadeOn
  readonly fields: TabFields
}

interface TabViews {
  /** The tab the shown study came up in; null before one has, and in a session without tabs. */
  readonly tab: TabId | null
  readonly putAway: readonly PutAway[]
}

const useTabViews = create<TabViews>(() => ({ tab: null, putAway: [] }))

/** What is left of a view on `snap`, its study as it is now. */
function stillFits({ on, fields }: PutAway, snap: StudySnapshot): TabFields {
  const now = madeOn(snap)
  const samePart = now.part === on.part
  const sameRun = samePart && now.run === on.run
  return {
    ...fields,
    probes: sameRun ? fields.probes : [],
    sectionProbes: sameRun ? fields.sectionProbes : [],
    clip: samePart ? fields.clip : null,
    compare: (snap.previousResults ?? null) === null ? null : fields.compare,
  }
}

const isOpen = (tab: TabId): boolean => {
  const { view } = useTabs.getState()
  return view !== null && tabsInOrder(view).some((t) => t.id === tab)
}

/** Put the view of the study being left away with its tab, unless that tab has closed. */
function putAway(session: SessionId, snap: StudySnapshot) {
  const { tab } = useTabViews.getState()
  const fields = tabFieldsOf(useUi.getState())
  if (tab !== null && isOpen(tab))
    useTabViews.setState((s) => ({
      putAway: [...s.putAway, { session, tab, on: madeOn(snap), fields }],
    }))
  useUi.getState().leaveStudy()
}

/** A study came up: its view, if one was put away, is back with it. */
function bringBack(session: SessionId, snap: StudySnapshot) {
  const kept = useTabViews.getState().putAway
  const own = kept.find((v) => v.session === session)
  useTabViews.setState({ tab: shownTab(), putAway: kept.filter((v) => v !== own) })
  if (own !== undefined) useUi.getState().restoreTabFields(stillFits(own, snap))
}

// By the session, not the tab: a reply can bring the next tab's study before its `tabs` news.
useSession.subscribe((s, prev) => {
  if (s.session === prev.session) return
  if (prev.session !== null && prev.snapshot !== null) putAway(prev.session, prev.snapshot)
  if (s.session !== null && s.snapshot !== null) bringBack(s.session, s.snapshot)
})

useTabs.subscribe(() => {
  const up = useSession.getState().session !== null
  useTabViews.setState((s) => ({
    // The first study can come up before the tabs are known.
    tab: s.tab ?? (up ? shownTab() : null),
    // A closed tab's view is forgotten.
    putAway: s.putAway.filter((v) => isOpen(v.tab)),
  }))
})

/** The shown tab changed: leave the study of the one before it and read this one's. */
export function tabShown(): Promise<void> {
  leaveStudy()
  return refresh()
}
