import { Result } from "effect"
import { describe, expect, expectTypeOf, it } from "vitest"
import type { LoadpathError, ResultSummary } from "@loadpath/contracts"
import { commandsOf } from "../src/client/commands"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { WsSessionClient } from "../src/client/ws-client"

const you = { kind: "human", name: "You" } as const

describe("the web app's CommandClient", () => {
  it("answers each command's own value type, as a plain Promise", async () => {
    const client = commandsOf(new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 }), you)
    const checked = await client.run({ cmd: "study.check" })
    expect(Result.isSuccess(checked) && checked.success.problems.map((p) => p.code)).toContain(
      "NoGeometry",
    )
    const types = () =>
      expectTypeOf(client.run({ cmd: "results.summary" })).resolves.toEqualTypeOf<
        Result.Result<ResultSummary, LoadpathError>
      >()
    expectTypeOf(types).toBeFunction()
  })

  it("turns a dropped connection into AppDisconnected", async () => {
    const ws = new WsSessionClient({ url: "ws://127.0.0.1:9/" })
    const failed = await commandsOf(ws, you).run({ cmd: "study.check" })
    expect(Result.isFailure(failed) && failed.failure._tag).toBe("AppDisconnected")
    ws.close()
  })
})
