import "./styles.css"
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { connectSession, sessionTarget } from "./client/connect"
import { ReportPending } from "./components/report/ReportPending"
import { Workspace } from "./components/shell/Workspace"
import { UnsavedChanges } from "./components/unsaved/UnsavedChanges"
import { UpdateNotice } from "./components/update/UpdateLine"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { registerAppActions, startAgentDemo } from "./components/shell/command-context"
import { chooseFile, openFile } from "./lib/open-part"
import { initDesktop } from "./state/desktop-store"
import { syncViewer } from "./state/viewer-sync"
import { syncSelection } from "./state/selection-sync"
import { attachClient, refresh } from "./state/session-store"
import { attachTabs } from "./state/tabs-store"
import { useUi } from "./state/ui-store"

interface AppSearch {
  mock?: boolean
  demo?: "agent"
  /** ws://host:port/ of a Loadpath server (e.g. `loadpath serve --port 0`). */
  server?: string
  token?: string
}

const isWsUrl = (v: unknown): v is string => {
  if (typeof v !== "string") return false
  try {
    const u = new URL(v)
    return u.protocol === "ws:" || u.protocol === "wss:"
  } catch {
    return false
  }
}

/** Parse the query string once at the boundary; the rest of the app sees typed values. */
function parseSearch(raw: Record<string, unknown>): AppSearch {
  const out: AppSearch = {}
  if (raw.mock === 1 || raw.mock === "1" || raw.mock === true) out.mock = true
  if (raw.demo === "agent") out.demo = "agent"
  if (isWsUrl(raw.server)) out.server = raw.server
  else if (raw.server !== undefined) console.error(`Ignoring ?server=: not a ws:// URL.`)
  if (typeof raw.token === "string" && raw.token !== "") out.token = raw.token
  return out
}

// One toaster for every route, so a failure on the report page is still shown.
const rootRoute = createRootRoute({
  validateSearch: parseSearch,
  component: function Root() {
    return (
      <>
        <Outlet />
        <Toaster position="bottom-right" offset={{ bottom: 60, right: 12 }} />
        <UnsavedChanges />
        <UpdateNotice />
      </>
    )
  },
})
const workspaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: Workspace,
})
const reportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/report",
  component: lazyRouteComponent(() => import("./components/report/ReportRoute"), "ReportRoute"),
  // The report's code loads on demand: after 150 ms its own frame shows, so the click answers.
  pendingComponent: ReportPending,
  pendingMs: 150,
  pendingMinMs: 300,
})

const router = createRouter({ routeTree: rootRoute.addChildren([workspaceRoute, reportRoute]) })

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}

// Hidden file input for "Open STEP" (⌘O); the registry calls it.
const picker = document.createElement("input")
picker.type = "file"
picker.accept = ".step,.stp"
picker.addEventListener("change", () => {
  const file = picker.files?.[0]
  picker.value = ""
  if (file) openFile(file)
})

registerAppActions({
  openFile: () => void chooseFile(() => picker.click()),
  navigate: (to) => void router.navigate({ to, search: (s) => s }),
})

const search = parseSearch(Object.fromEntries(new URLSearchParams(location.search)))
// The theme lives in the UI store; mirror it to <html> synchronously (before React renders)
// so components that read CSS variables, like the viewport, see the new values.
/**
 * Swap the theme with every transition suppressed for one frame, so colours change at once instead
 * of each control fading on its own schedule (better-motion: theme-switch suppression).
 */
const setThemeAttr = (theme: "dark" | "light") => {
  const el = document.documentElement
  el.classList.add("theme-switching")
  el.dataset.theme = theme
  el.getBoundingClientRect() // flush styles with transitions off
  requestAnimationFrame(() => el.classList.remove("theme-switching"))
}
const bridge = initDesktop()
const applyTheme = (theme: "dark" | "light") => {
  setThemeAttr(theme)
  localStorage.setItem("loadpath.theme", theme)
  bridge?.setTheme(theme)
}
applyTheme(useUi.getState().theme)
// Paper is white: print in the light theme whatever the screen shows.
window.addEventListener("beforeprint", () => setThemeAttr("light"))
window.addEventListener("afterprint", () => setThemeAttr(useUi.getState().theme))
useUi.subscribe((s, prev) => {
  if (s.theme !== prev.theme) applyTheme(s.theme)
})

// The /states gallery: dev only. In a production build the condition is false at build time, so
// the gallery and its fixtures are dropped from the bundle.
const gallery = import.meta.env.DEV && location.pathname.startsWith("/states")
if (gallery) void import("./gallery/main").then((m) => m.mountGallery())

const target = sessionTarget(
  { ...search, ...(search.demo === "agent" ? { mock: true } : {}) },
  bridge,
)
if (!gallery)
  void connectSession(target).then((client) => {
    attachClient(client)
    // Another tab shown: this connection now talks to its session. What was picked or being
    // edited belongs to the tab left behind; read the shown tab's study.
    attachTabs(client, () => {
      const ui = useUi.getState()
      if (ui.mode.kind === "editing") ui.closeEditor()
      ui.setSelection([])
      void refresh()
    })
    syncSelection((selection) => client.select(selection))
    syncViewer(client)
    if (search.demo === "agent") void startAgentDemo()
  })

const root = document.getElementById("root")
if (root && !gallery) {
  createRoot(root).render(
    <StrictMode>
      {/* First tooltip after 500 ms, then instant for neighbours (opencode); 120 ms in, 80 ms out. */}
      <TooltipProvider delay={500} closeDelay={0} timeout={500}>
        <RouterProvider router={router} />
      </TooltipProvider>
    </StrictMode>,
  )
}
