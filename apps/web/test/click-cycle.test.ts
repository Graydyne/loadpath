import { describe, expect, it } from "vitest"
import type { FaceId } from "@loadpath/contracts"
import { cycleClick, type ClickCycle } from "../src/lib/click-cycle"

const [front, middle, back] = ["f1", "f2", "f3"] as [FaceId, FaceId, FaceId]
const under = [front, middle, back] as const
const pick = (c: ClickCycle) => c.faces[c.at]

describe("clicking again at the same spot", () => {
  it("selects the nearest face on the first click", () => {
    expect(pick(cycleClick(null, { x: 10, y: 10, faces: under }, []))).toBe(front)
  })

  it("steps to the face behind, and round to the nearest again", () => {
    let c = cycleClick(null, { x: 10, y: 10, faces: under }, [])
    const seen = [pick(c)]
    for (let i = 0; i < 3; i++) {
      c = cycleClick(c, { x: 11, y: 10, faces: under }, [pick(c) as FaceId])
      seen.push(pick(c))
    }
    expect(seen).toEqual([front, middle, back, front])
  })

  it("starts over when the click moved, the faces differ, or the selection changed", () => {
    const first = cycleClick(null, { x: 10, y: 10, faces: under }, [])
    expect(pick(cycleClick(first, { x: 30, y: 10, faces: under }, [front]))).toBe(front)
    expect(pick(cycleClick(first, { x: 10, y: 10, faces: [front, back] }, [front]))).toBe(front)
    expect(pick(cycleClick(first, { x: 10, y: 10, faces: under }, [front, back]))).toBe(front)
  })
})
