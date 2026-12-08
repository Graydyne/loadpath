import { describe, expect, it } from "vitest"
import {
  frequencyOf,
  parseBuckleDat,
  parseFrdModes,
  parseFrequencyDat,
  unitShape,
} from "../src/readers/eigen.ts"
import { num } from "../src/cards.ts"
import { writeBuckleBlock, writeFrequencyBlock } from "../src/eigen-step.ts"

// The tables as ccx 2.24 printed them for a coarse 100 x 10 x 10 steel cantilever (451 nodes).
const FREQUENCY_DAT = `
                        S T E P       1


     E I G E N V A L U E   O U T P U T

 MODE NO    EIGENVALUE                       FREQUENCY
                                     REAL PART            IMAGINARY PART
                           (RAD/TIME)      (CYCLES/TIME     (RAD/TIME)

      1   0.2761307E+08   0.5254814E+04   0.8363296E+03   0.0000000E+00
      2   0.2761845E+08   0.5255326E+04   0.8364110E+03   0.0000000E+00
      3   0.1000406E+10   0.3162919E+05   0.5033943E+04   0.0000000E+00

     P A R T I C I P A T I O N   F A C T O R S

MODE NO.   X-COMPONENT     Y-COMPONENT     Z-COMPONENT     X-ROTATION      Y-ROTATION      Z-ROTATION

      1   0.2886899E-08   0.6920367E-02   0.2145999E-03  -0.2264808E-06  -0.1562749E-01   0.5042313E+00
      2   0.1510824E-08   0.2142650E-03  -0.6920404E-02   0.3370842E-06   0.5042312E+00   0.1562111E-01
      3   0.9093942E-07   0.3305366E-02   0.2035908E-02  -0.4363585E-05  -0.4266414E-01   0.6929681E-01

     E F F E C T I V E   M O D A L   M A S S

MODE NO.   X-COMPONENT     Y-COMPONENT     Z-COMPONENT     X-ROTATION      Y-ROTATION      Z-ROTATION

      1   0.8334187E-17   0.4789147E-04   0.4605310E-07   0.5129357E-13   0.2442185E-03   0.2542492E+00
      2   0.2282591E-17   0.4590949E-07   0.4789199E-04   0.1136258E-12   0.2542491E+00   0.2440192E-03
      3   0.8269979E-14   0.1092544E-04   0.4144922E-05   0.1904087E-10   0.1820229E-02   0.4802048E-02
TOTAL     0.8279000E-14   0.5885001E-04   0.5242000E-04   0.1904100E-10   0.2563150E+00   0.2593000E+00

     T O T A L   E F F E C T I V E   M A S S

           X-COMPONENT     Y-COMPONENT     Z-COMPONENT     X-ROTATION      Y-ROTATION      Z-ROTATION

          0.7773844E-04   0.7773844E-04   0.7773844E-04   0.1296095E-02   0.2623147E+00   0.2623147E+00
`

const BUCKLE_DAT = `
                        S T E P       1


     B U C K L I N G   F A C T O R   O U T P U T

 MODE NO       BUCKLING
                FACTOR

      1   0.4320931E+02
      2  -0.4321706E+02
`

/** An .frd displacement block for two nodes, as ccx writes one per mode. */
const block = (header: string, rows: readonly string[]) =>
  [
    "    1PSTEP                         1           1           1          ",
    `  100CL  101 ${header}           2                     2    1MODAL      1`,
    " -4  DISP        4    1",
    " -5  D1          1    2    1    0",
    " -5  ALL         1    2    0    0    1ALL",
    ...rows,
    " -3",
  ].join("\n")

describe("eigenvalue readers", () => {
  it("reads the eigenvalues and the effective mass of each mode", () => {
    const tables = parseFrequencyDat(FREQUENCY_DAT)
    if (typeof tables === "string") throw new Error(tables)
    expect(tables.modes).toHaveLength(3)
    expect(frequencyOf(tables.modes[0]?.eigenvalue ?? 0)).toBeCloseTo(836.3296, 2)
    expect(tables.modes[1]?.effectiveMass[2]).toBeCloseTo(0.4789199e-4, 10)
    expect(tables.totalMass).toEqual([0.7773844e-4, 0.7773844e-4, 0.7773844e-4])
  })

  it("matches effective masses by mode number when ccx printed only the range's modes", () => {
    const ranged = FREQUENCY_DAT.replace(/^ {6}1 {3}0\.2761307E\+08.*\n/m, "")
    const tables = parseFrequencyDat(ranged)
    if (typeof tables === "string") throw new Error(tables)
    expect(tables.modes).toHaveLength(2)
    expect(tables.modes[0]?.effectiveMass[2]).toBeCloseTo(0.4789199e-4, 10)
  })

  it("says what is missing", () => {
    expect(parseFrequencyDat("")).toBe("the .dat file has no eigenvalue table")
    expect(parseBuckleDat(FREQUENCY_DAT)).toBe("the .dat file has no buckling factor table")
  })

  it("reads buckling factors with their signs", () => {
    expect(parseBuckleDat(BUCKLE_DAT)).toEqual([43.20931, -43.21706])
  })

  it("reads each mode's displacement with its header value", () => {
    const frd = [
      block("836.3295637", [
        " -1         1 0.00000E+00 0.00000E+00 0.00000E+00",
        " -1         2 1.00000E+00-2.00000E+00 2.00000E+00",
      ]),
      block("836.4110000", [
        " -1         1 0.00000E+00 0.00000E+00 0.00000E+00",
        " -1         2 0.00000E+00 3.00000E+00 0.00000E+00",
      ]),
    ].join("\n")
    const modes = parseFrdModes(frd, 2)
    if (typeof modes === "string") throw new Error(modes)
    expect(modes.map((m) => m.value)).toEqual([836.3295637, 836.411])
    expect([...unitShape(modes[0]?.shape ?? new Float64Array())]).toEqual([
      0,
      0,
      0,
      1 / 3,
      -2 / 3,
      2 / 3,
    ])
  })

  it("refuses a mode that misses a node or holds NaN", () => {
    const missing = block("1.0", [" -1         1 0.00000E+00 0.00000E+00 0.00000E+00"])
    expect(parseFrdModes(missing, 2)).toMatch(/missing values/)
    const nan = block("1.0", [
      " -1         1 0.00000E+00 0.00000E+00 0.00000E+00",
      " -1         2         NaN 0.00000E+00 0.00000E+00",
    ])
    expect(parseFrdModes(nan, 2)).toMatch(/not a number/)
  })

  it("reads a negative eigenvalue (a rigid motion) as 0 Hz", () => {
    expect(frequencyOf(-1e-3)).toBe(0)
  })
})

describe("eigenvalue step blocks", () => {
  it("writes the mode count, and the band only when one is asked for", () => {
    const out: string[] = []
    writeFrequencyBlock(out, { count: 8, range: null, solver: "pastix" })
    expect(out).toEqual(["*STEP", "*FREQUENCY, SOLVER=PASTIX", "8", "*NODE FILE", "U", "*END STEP"])
    const ranged: string[] = []
    writeFrequencyBlock(ranged, { count: 4, range: { from: 10, to: 2000 }, solver: "spooles" })
    expect(ranged[2]).toBe(`4, ${num(10)}, ${num(2000)}`)
  })

  it("writes the loads inside the buckle step", () => {
    const out: string[] = []
    writeBuckleBlock(out, {
      count: 6,
      loads: {
        nodalForces: new Map([[4, [0, 0, -50] as const]]),
        gravity: undefined,
        appliedTotal: [0, 0, -50],
        equivalentNodalForces: new Map(),
      },
      parts: [],
      solver: "pastix",
    })
    expect(out).toEqual([
      "*STEP",
      "*BUCKLE, SOLVER=PASTIX",
      "6",
      "*CLOAD",
      `5, 3, ${num(-50)}`,
      "*NODE FILE",
      "U",
      "*END STEP",
    ])
  })
})
