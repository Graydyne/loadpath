import { extname, isAbsolute, join, relative, resolve } from "node:path"

/** The built web app is served from this privileged scheme in production. */
export const APP_SCHEME = "app"
export const APP_ORIGIN = `${APP_SCHEME}://loadpath`

/** Where the renderer comes from: the built apps/web, or a Vite dev server. */
export type RendererSource =
  { readonly kind: "dist"; readonly root: string } | { readonly kind: "dev"; readonly url: URL }

/** `URL.origin` is "null" for custom schemes such as app:, so build it from protocol and host. */
const originOf = (url: URL): string => `${url.protocol}//${url.host}`

export const rendererOrigin = (source: RendererSource): string =>
  source.kind === "dist" ? APP_ORIGIN : originOf(source.url)

export const rendererEntry = (source: RendererSource): string =>
  source.kind === "dist" ? `${APP_ORIGIN}/` : source.url.href

/** Origins the core server accepts besides its built-in loopback http(s) origins. */
export const serverAllowedOrigins = (source: RendererSource): readonly string[] => [
  rendererOrigin(source),
]

/**
 * The renderer's Content-Security-Policy. The core server is on a random loopback port, so
 * connect-src allows any 127.0.0.1 port. Dev adds what Vite needs: its inline React-refresh
 * preamble and its HMR WebSocket.
 */
export const contentSecurityPolicy = (source: RendererSource): string => {
  const dev = source.kind === "dev"
  const hmr = dev ? ` ${source.url.protocol === "https:" ? "wss" : "ws"}://${source.url.host}` : ""
  return [
    "default-src 'self'",
    `script-src 'self'${dev ? " 'unsafe-inline'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ws://127.0.0.1:* http://127.0.0.1:*${hmr}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join("; ")
}

/** True when `url` belongs to the renderer and may be navigated to in its window. */
export const isRendererUrl = (source: RendererSource, url: string): boolean => {
  try {
    return originOf(new URL(url)) === rendererOrigin(source)
  } catch {
    return false
  }
}

export type AppRequest =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "not-found" }
  | { readonly kind: "forbidden" }

/**
 * Map an app:// URL to a file under `root`. Paths with an extension are files (404 when missing);
 * paths without one are client routes ("/", "/report") and get index.html. Paths that escape the
 * root are forbidden.
 */
export const resolveAppRequest = (
  root: string,
  url: string,
  exists: (path: string) => boolean,
): AppRequest => {
  const parsed = new URL(url)
  if (originOf(parsed) !== APP_ORIGIN) return { kind: "forbidden" }
  let pathname: string
  try {
    pathname = decodeURIComponent(parsed.pathname)
  } catch {
    return { kind: "forbidden" }
  }
  const target = resolve(root, `.${pathname}`)
  const rel = relative(root, target)
  if (rel.startsWith("..") || isAbsolute(rel)) return { kind: "forbidden" }
  if (rel !== "" && extname(rel) !== "") {
    return exists(target) ? { kind: "file", path: target } : { kind: "not-found" }
  }
  return { kind: "file", path: join(root, "index.html") }
}
