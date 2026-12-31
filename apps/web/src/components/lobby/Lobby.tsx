import type { CommandJson, ProjectView, ProjectsView } from "@loadpath/contracts"
import { useCallback, useEffect, useMemo, useState } from "react"
import { EmptyState } from "@/components/empty/EmptyState"
import { runCommand } from "@/components/shell/command-context"
import { type Listing, projectListing } from "@/lib/project-listing"
import { LOBBY_REFRESH_MS, projectsOf } from "@/lib/projects"
import type { ExecResult } from "@/protocol/rpc"
import { useDesktop } from "@/state/desktop-store"
import { exec, getClient, pushToast, useSession } from "@/state/session-store"
import { useTabs } from "@/state/tabs-store"
import type { ProjectActions } from "./ProjectCard"
import { type PictureSource, PictureSourceContext } from "./ProjectPicture"
import { LobbyView, type StartActions } from "./LobbyView"

/** The projects matching `query`, "none" in a session without projects, null with no answer. */
const askProjects = async (query: string): Promise<ProjectsView | "none" | null> => {
  const res = await exec(
    { cmd: "project.list", ...(query === "" ? {} : { query }) },
    { quiet: true },
  )
  if (res.ok) return projectsOf(res.value) ?? "none"
  // Anything else (a lost connection) keeps the last listing until the next try.
  return res.error.code === "NoTabs" || res.error.code === "InvalidCommand" ? "none" : null
}

/** A project command, its refusal said in a toast; the command's value, or null when refused. */
const send = async (command: CommandJson): Promise<ExecResult> => {
  const res = await exec(command, { quiet: true })
  if (!res.ok) pushToast({ tone: "error", message: res.error.message, fix: res.error.fix })
  return res
}

const START: StartActions = {
  openStep: () => runCommand("geometry.open"),
  openSample: (name) => runCommand(`geometry.sample.${name}`),
}

/**
 * The lobby on a tab with no part: the projects to open again and the ways to start one, with
 * every action a project.* command, as an agent sends it. It lists again while shown, so pictures
 * made in the background and changes made elsewhere arrive. A session without projects (the
 * in-browser demo, `loadpath serve` without --projects) shows the plain empty state instead.
 */
export function Lobby({ dragging }: { dragging: boolean }) {
  const importing = useSession((s) => s.importing)
  const bridge = useDesktop((s) => s.bridge)
  // A session without projects is known at once: no flash before the plain empty state.
  const pictures = getClient()?.projects ?? null
  const [query, setQuery] = useState("")
  const [listing, setListing] = useState<Listing>({ kind: "loading" })
  const [now, setNow] = useState(() => Date.now())

  const [ask] = useState(() =>
    projectListing(askProjects, (next) => {
      setNow(Date.now())
      setListing(next)
    }),
  )
  const list = useCallback(() => ask(query), [ask, query])

  // Again when the search, the tabs or the connection change, and every few seconds while shown.
  useEffect(() => {
    // The search types ahead: list once the keys pause (at once on the first listing).
    const first = setTimeout(() => void list(), query === "" ? 0 : 120)
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void list()
    }, LOBBY_REFRESH_MS)
    const offTabs = useTabs.subscribe(() => void list())
    const offStatus = useSession.subscribe((s, before) => {
      if (s.status.state === "connected" && before.status.state !== "connected") void list()
    })
    return () => {
      clearTimeout(first)
      clearInterval(timer)
      offTabs()
      offStatus()
    }
  }, [list, query])

  const source = useMemo<PictureSource | null>(
    () => (pictures === null ? null : (file, signal) => pictures.picture(file, signal)),
    [pictures],
  )

  const reveal = bridge?.showInFolder
  const actions: ProjectActions = useMemo(
    () => ({
      open: (p: ProjectView) => void send({ cmd: "project.open", path: p.path }),
      rename: async (p: ProjectView, name: string) => {
        const res = await exec({ cmd: "project.rename", path: p.path, name }, { quiet: true })
        if (!res.ok) return res.error.message
        void list()
        return null
      },
      duplicate: (p: ProjectView) =>
        void send({ cmd: "project.duplicate", path: p.path }).then(() => list()),
      trash: (p: ProjectView) =>
        void send({ cmd: "project.delete", path: p.path }).then((res) => {
          if (!res.ok) return
          pushToast({ tone: "info", message: `Moved ${p.name} to the Trash.` })
          void list()
        }),
      reveal: reveal === undefined ? null : (p: ProjectView) => reveal(p.path),
    }),
    [reveal, list],
  )

  if (pictures === null || listing.kind === "none") return <EmptyState dragging={dragging} />
  // The first listing is a moment away: an empty page, not a flash of the first-run screen.
  if (listing.kind === "loading") return null
  return (
    <PictureSourceContext.Provider value={source}>
      <LobbyView
        view={listing.view}
        listedFor={listing.query}
        query={query}
        onQuery={setQuery}
        now={now}
        actions={actions}
        start={START}
        importing={importing}
        dragging={dragging}
        revealFolder={reveal}
      />
    </PictureSourceContext.Provider>
  )
}
