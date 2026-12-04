import { describe, expect, it } from "vitest"
import { parseDat, parseFrd } from "../src/readers.ts"

const STRESS_HEADER =
  " stresses (elem, integ.pnt.,sxx,syy,szz,sxy,sxz,syz) for set EALL and time  0.1000000E+01"
const ip = (element: number, point: number, sxx: string) =>
  `${String(element).padStart(11)}${String(point).padStart(4)} ${sxx}  0.000000E+00  0.000000E+00  0.000000E+00  0.000000E+00  0.000000E+00`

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
      ip(2, 1, "-2.000000E+00"),
    ]
    const result = parseDat(dat.join("\n"), 2)
    expect(typeof result).not.toBe("string")
    if (typeof result === "string") return
    expect([...result.elementPeakVonMises]).toEqual([3, 2])
  })

  it("rejects a .dat file in which an element has no stresses, instead of reporting zero", () => {
    const dat = [STRESS_HEADER, "", ip(1, 1, " 1.000000E+00")]
    expect(parseDat(dat.join("\n"), 2)).toMatch(/element 2/)
  })

  it("rejects a .dat file with NaN stresses, instead of reporting zero", () => {
    const dat = [STRESS_HEADER, "", ip(1, 1, " 1.000000E+00"), ip(2, 1, "          NaN")]
    expect(parseDat(dat.join("\n"), 2)).toMatch(/not a number/)
  })

  it("says the solution is not a number when the .frd file holds NaN, not that values are missing", () => {
    expect(parseFrd(frd(["NaN", "0.00000E+00", "0.00000E+00"]), 1)).toMatch(/not a number/)
    expect(parseFrd(frd(["NAN(IND)", "0.00000E+00", "0.00000E+00"]), 1)).toMatch(/not a number/)
  })

  it("reads CRLF result files (ccx built for Windows writes text mode) exactly as LF ones", () => {
    const disp = ["1.00000E-01", "2.00000E-01", "-3.00000E-01"]
    expect(parseFrd(crlf(frd(disp)), 1)).toEqual(parseFrd(frd(disp), 1))
    const dat = [STRESS_HEADER, "", ip(1, 1, " 1.000000E+00"), ip(2, 1, "-2.000000E+00")].join("\n")
    expect(parseDat(crlf(dat), 2)).toEqual(parseDat(dat, 2))
  })
})
