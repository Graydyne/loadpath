import { BufferAttribute, BufferGeometry, Uint8BufferAttribute } from "three"
import { describe, expect, it } from "vitest"
import { floatAttribute } from "../src/three/attribute"

describe("floatAttribute", () => {
  it("gives the float array a geometry was built with, to write in place", () => {
    const geometry = new BufferGeometry()
    const values = new Float32Array(6)
    geometry.setAttribute("scalar", new BufferAttribute(values, 1))
    expect(floatAttribute(geometry, "scalar").array).toBe(values)
  })

  it("names an attribute that is missing or not float", () => {
    const geometry = new BufferGeometry()
    geometry.setAttribute("flags", new Uint8BufferAttribute(new Uint8Array(3), 1))
    expect(() => floatAttribute(geometry, "scalar")).toThrow('no float attribute "scalar"')
    expect(() => floatAttribute(geometry, "flags")).toThrow('no float attribute "flags"')
  })
})
