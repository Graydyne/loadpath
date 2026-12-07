import { describe, expect, it } from "vitest"
import { webAppLink } from "../src/commands/serve.ts"

describe("webAppLink", () => {
  it("carries the server and the bare token, as the web app parses them", () => {
    const link = new URL(
      webAppLink(new URL("http://127.0.0.1:5173/"), "ws://127.0.0.1:7890/", "abc123"),
    )
    expect(link.origin).toBe("http://127.0.0.1:5173")
    expect(link.searchParams.get("server")).toBe("ws://127.0.0.1:7890/")
    expect(link.searchParams.get("token")).toBe("abc123")
  })

  it("keeps a path and other query values on the web address", () => {
    const link = new URL(
      webAppLink(new URL("http://localhost:5178/app?x=1"), "ws://127.0.0.1:7878/", "t"),
    )
    expect(link.pathname).toBe("/app")
    expect(link.searchParams.get("x")).toBe("1")
    expect(link.searchParams.get("token")).toBe("t")
  })
})
