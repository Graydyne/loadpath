import { existsSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { currentOs } from "@loadpath/tools"
import { MIN_WINDOW } from "@loadpath/contracts/desktop"
import { BrowserWindow, type Session, app, net, protocol, shell } from "electron"
import { testCopyChrome, windowChrome } from "./chrome.ts"
import type { LaunchConfig } from "./launch.ts"
import type { Theme } from "./prefs.ts"
import type { Placement } from "./window-place.ts"
import {
  APP_SCHEME,
  type RendererSource,
  contentSecurityPolicy,
  isRendererUrl,
  rendererEntry,
  rendererOrigin,
  resolveAppRequest,
} from "./protocol.ts"

/** Must run before app "ready". */
export const registerAppScheme = () => {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
    },
  ])
}

/** Serve the built web app on app://loadpath/ with SPA fallback and the CSP header. */
const serveDist = (root: string, csp: string) => {
  protocol.handle(APP_SCHEME, async (request) => {
    const resolved = resolveAppRequest(root, request.url, existsSync)
    if (resolved.kind !== "file") {
      return new Response(resolved.kind === "forbidden" ? "Forbidden" : "Not found", {
        status: resolved.kind === "forbidden" ? 403 : 404,
      })
    }
    const file = await net.fetch(pathToFileURL(resolved.path).href)
    const headers = new Headers(file.headers)
    headers.set("Content-Security-Policy", csp)
    headers.set("X-Content-Type-Options", "nosniff")
    return new Response(file.body, { status: file.status, headers })
  })
}

/** In dev the page comes from Vite; add the CSP header to its responses. */
const injectDevCsp = (session: Session, source: RendererSource, csp: string) => {
  const origin = rendererOrigin(source)
  session.webRequest.onHeadersReceived({ urls: [`${origin}/*`] }, (details, respond) => {
    respond({
      responseHeaders: { ...details.responseHeaders, "Content-Security-Policy": [csp] },
    })
  })
}

/** Lock every web contents to the renderer origin; deny popups, webviews and permissions. */
export const hardenSessions = (session: Session, source: RendererSource) => {
  const csp = contentSecurityPolicy(source)
  if (source.kind === "dist") serveDist(source.root, csp)
  else injectDevCsp(session, source, csp)

  const allowedPermissions = new Set(["clipboard-sanitized-write"])
  session.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(allowedPermissions.has(permission)),
  )
  session.setPermissionCheckHandler((_contents, permission) => allowedPermissions.has(permission))

  const blockForeign = (event: { preventDefault: () => void }, url: string) => {
    if (!isRendererUrl(source, url)) event.preventDefault()
  }
  app.on("web-contents-created", (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("https://")) void shell.openExternal(url)
      return { action: "deny" }
    })
    contents.on("will-navigate", blockForeign)
    contents.on("will-redirect", blockForeign)
    contents.on("will-attach-webview", (event) => event.preventDefault())
  })
}

export const createMainWindow = (
  { renderer, testCopy }: Pick<LaunchConfig, "renderer" | "testCopy">,
  theme: Theme,
  { bounds, state }: Placement,
): BrowserWindow => {
  const window = new BrowserWindow({
    ...bounds,
    minWidth: MIN_WINDOW.width,
    minHeight: MIN_WINDOW.height,
    show: false,
    title: "Loadpath",
    ...(testCopy !== null ? testCopyChrome(theme) : windowChrome(currentOs().name, theme)),
    webPreferences: {
      preload: join(import.meta.dirname, "..", "preload", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
    },
  })
  window.once("ready-to-show", () => {
    // Zoomed first: maximize also shows the window, so it never appears small and then grows.
    if (state === "zoomed") window.maximize()
    window.show()
    if (state === "fullScreen") window.setFullScreen(true)
  })
  void window.loadURL(rendererEntry(renderer))
  return window
}
