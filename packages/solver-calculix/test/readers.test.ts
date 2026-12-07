import { describe, expect, it } from "vitest"
import { parseDat, parseFrd } from "../src/readers.ts"

const STRESS_HEADER =
  " stresses (elem, integ.pnt.,sxx,syy,szz,sxy,sxz,syz) for set EALL and time  0.1000000E+01"
const ip = (
  element: number,
  point: number,
  sxx: string,
  rest = "0.000000E+00  ".repeat(5).trim(),
) => `${String(element).padStart(11)}${String(point).padStart(4)} ${sxx}  ${rest}`
/** Every integration point of a C3D10 element at the same uniaxial stress. */
const element = (e: number, sxx: string) => [1, 2, 3, 4].map((g) => ip(e, g, sxx))

const frdLine = (id: number, values: readonly string[]) =>
  ` -1${String(id).padStart(10)}${values.map((v) => v.padStart(12)).join("")}`
const frd = (disp: readonly string[]) =>
  [
    "    1C                                                                   1",
    " -4  DISP        4    1",
    frdLine(1, disp),
    " -3",
    " -4  STRESS      6    1",
    frdLine(1, [
      "1.00000E+00",
      "0.00000E+00",
      "0.00000E+00",
      "0.00000E+00",
      "0.00000E+00",
      "0.00000E+00",
    ]),
    " -3",
    "9999",
  ].join("\n")

const crlf = (text: string) => text.replaceAll("\n", "\r\n")

describe("result file readers", () => {
  it("reads the peak von Mises stress of each element over its integration points", () => {
    const dat = [
      STRESS_HEADER,
      "",
      ip(1, 1, " 1.000000E+00"),
      ip(1, 2, " 3.000000E+00"),
      ip(1, 3, " 1.000000E+00"),
      ip(1, 4, " 1.000000E+00"),
      ...element(2, "-2.000000E+00"),
    ]
    const result = parseDat(dat.join("\n"), 2)
    expect(typeof result).not.toBe("string")
    if (typeof result === "string") return
    expect([...result.elementPeakVonMises]).toEqual([3, 2])
  })

  it("reads every integration point's stress tensor, reordered to xx yy zz xy yz zx", () => {
    // ccx prints sxx syy szz sxy sxz syz.
    const dat = [
      STRESS_HEADER,
      "",
      ip(
        1,
        1,
        " 1.000000E+00",
        " 2.000000E+00  3.000000E+00  4.000000E+00  5.000000E+00  6.000000E+00",
      ),
      ip(1, 2, " 7.000000E+00"),
      ip(1, 3, " 8.000000E+00"),
      ip(1, 4, " 9.000000E+00"),
    ]
    const result = parseDat(dat.join("\n"), 1)
    if (typeof result === "string") throw new Error(result)
    expect([...result.integrationStress.subarray(0, 6)]).toEqual([1, 2, 3, 4, 6, 5])
    expect([6, 12, 18].map((k) => result.integrationStress[k])).toEqual([7, 8, 9])
  })

  it("rejects a .dat file in which an element has no stresses, instead of reporting zero", () => {
    const dat = [STRESS_HEADER, "", ...element(1, " 1.000000E+00")]
    expect(parseDat(dat.join("\n"), 2)).toMatch(/element 2/)
  })

  it("rejects a .dat file in which an integration point has no stress, instead of reading zero", () => {
    const dat = [STRESS_HEADER, "", ...element(1, " 1.000000E+00").slice(0, 3)]
    expect(parseDat(dat.join("\n"), 1)).toMatch(/integration point 4 of element 1/)
  })

  it("rejects a .dat file with NaN stresses, instead of reporting zero", () => {
    const dat = [STRESS_HEADER, "", ...element(1, " 1.000000E+00"), ...element(2, "          NaN")]
    expect(parseDat(dat.join("\n"), 2)).toMatch(/not a number/)
  })

  it("says the solution is not a number when the .frd file holds NaN, not that values are missing", () => {
    expect(parseFrd(frd(["NaN", "0.00000E+00", "0.00000E+00"]), 1)).toMatch(/not a number/)
    expect(parseFrd(frd(["NAN(IND)", "0.00000E+00", "0.00000E+00"]), 1)).toMatch(/not a number/)
  })

  it("reads CRLF result files (ccx built for Windows writes text mode) exactly as LF ones", () => {
    const disp = ["1.00000E-01", "2.00000E-01", "-3.00000E-01"]
    expect(parseFrd(crlf(frd(disp)), 1)).toEqual(parseFrd(frd(disp), 1))
    const dat = [
      STRESS_HEADER,
      "",
      ...element(1, " 1.000000E+00"),
      ...element(2, "-2.000000E+00"),
    ].join("\n")
    expect(parseDat(crlf(dat), 2)).toEqual(parseDat(dat, 2))
  })
})
