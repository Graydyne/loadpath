import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  APP_ORIGIN,
  type RendererSource,
  contentSecurityPolicy,
  isRendererUrl,
  rendererEntry,
  resolveAppRequest,
  serverAllowedOrigins,
} from "../src/protocol.ts"

const dist: RendererSource = { kind: "dist", root: "/app/web" }
const dev: RendererSource = { kind: "dev", url: new URL("http://127.0.0.1:5178/") }

const directives = (csp: string) =>
  new Map(
    csp.split("; ").map((d) => {
      const [name = "", ...values] = d.split(" ")
      return [name, values] as const
    }),
  )

describe("content security policy", () => {
  it("is strict for the built app", () => {
    const csp = directives(contentSecurityPolicy(dist))
    expect(csp.get("default-src")).toEqual(["'self'"])
    expect(csp.get("script-src")).toEqual(["'self'"])
    expect(csp.get("connect-src")).toEqual(["'self'", "ws://127.0.0.1:*", "http://127.0.0.1:*"])
    expect(csp.get("object-src")).toEqual(["'none'"])
  })

  it("lets Vite's preamble and HMR socket through in dev", () => {
    const csp = directives(contentSecurityPolicy(dev))
    expect(csp.get("script-src")).toEqual(["'self'", "'unsafe-inline'"])
    expect(csp.get("connect-src")).toContain("ws://127.0.0.1:5178")
  })
})

describe("renderer origin", () => {
  it("adds the app origin to the server's allowed origins", () => {
    expect(serverAllowedOrigins(dist)).toEqual([APP_ORIGIN])
    expect(serverAllowedOrigins(dev)).toEqual(["http://127.0.0.1:5178"])
    expect(rendererEntry(dist)).toBe("app://loadpath/")
  })

  it("only treats its own origin as navigable", () => {
    expect(isRendererUrl(dist, "app://loadpath/report")).toBe(true)
    expect(isRendererUrl(dist, "https://example.com/")).toBe(false)
    expect(isRendererUrl(dev, "http://127.0.0.1:5178/report")).toBe(true)
    expect(isRendererUrl(dev, "http://127.0.0.1:9999/")).toBe(false)
    expect(isRendererUrl(dev, "not a url")).toBe(false)
  })
})

describe("resolveAppRequest", () => {
  const root = "/app/web"
  const exists = (path: string) => path === join(root, "assets", "index.js")

  it("serves index.html for client routes", () => {
    for (const url of ["app://loadpath/", "app://loadpath/report", "app://loadpath/report?x=1"]) {
      expect(resolveAppRequest(root, url, exists)).toEqual({
        kind: "file",
        path: join(root, "index.html"),
      })
    }
  })

  it("serves existing assets and 404s missing ones", () => {
    expect(resolveAppRequest(root, "app://loadpath/assets/index.js", exists)).toEqual({
      kind: "file",
      path: join(root, "assets", "index.js"),
    })
    expect(resolveAppRequest(root, "app://loadpath/assets/gone.js", exists)).toEqual({
      kind: "not-found",
    })
  })

  it("refuses paths outside the root and other hosts", () => {
    for (const path of ["..%2fsecret.txt", "%2e%2e%2f%2e%2e%2fetc%2fpasswd", "%2e%2e/x.js"]) {
      const resolved = resolveAppRequest(root, `app://loadpath/${path}`, () => true)
      if (resolved.kind === "file") expect(resolved.path.startsWith(`${root}/`)).toBe(true)
    }
    expect(resolveAppRequest(root, "app://loadpath/..%2fsecret.txt", exists)).toEqual({
      kind: "forbidden",
    })
    expect(resolveAppRequest(root, "app://other/index.html", exists)).toEqual({
      kind: "forbidden",
    })
  })
})
