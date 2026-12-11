import {
  A_BASIS,
  G2_BASIS,
  type MaterialRow,
  READ_OFF,
  cda,
  dis,
  from70F,
  h5j,
  legacy,
  readAt,
  shigley,
  unsourced,
} from "./material-row-kit"

export type { MaterialRow } from "./material-row-kit"

/*
 * The material library as cited source data: the first table. The rows added for breadth are in
 * material-rows-more.ts. Each value is written in the units its source uses and parsed into
 * internal units by materials.ts.
 */

const al2024 = {
  density: { value: "0.100 lb/in^3", ref: h5j("Table 3.2.3.0(b1), p. 3-71") },
  nu: { value: 0.33, ref: h5j("Table 3.2.3.0(b1), p. 3-71") },
  thermalExpansion: {
    value: "12.5e-6 /F",
    ref: h5j(`Figure 3.2.3.0, p. 3-69, ${READ_OFF}`),
  },
  thermalConductivity: {
    value: "70 Btu/hr/ft/F",
    ref: h5j(`Figure 3.2.3.0, p. 3-69, K (T3XX, T4X) ${READ_OFF}`),
  },
  specificHeat: { value: "0.212 Btu/(lb*F)", ref: h5j(`Figure 3.2.3.0, p. 3-69, C ${READ_OFF}`) },
  thermalReference: from70F("Figure 3.2.3.0, p. 3-69"),
} as const

export const al6061 = {
  E: { value: "9.9 Msi", ref: h5j("Table 3.6.2.0(b1), p. 3-264") },
  nu: { value: 0.33, ref: h5j("Table 3.6.2.0(b1), p. 3-264") },
  density: { value: "0.098 lb/in^3", ref: h5j("Table 3.6.2.0(b1), p. 3-264") },
  thermalExpansion: { value: "12.7e-6 /F", ref: h5j(`Figure 3.6.2.0, p. 3-273, ${READ_OFF}`) },
  thermalConductivity: {
    value: "90 Btu/hr/ft/F",
    ref: h5j(`Figure 3.6.2.0, p. 3-273, K (T6) ${READ_OFF}`),
  },
  specificHeat: { value: "0.211 Btu/(lb*F)", ref: h5j(`Figure 3.6.2.0, p. 3-273, C ${READ_OFF}`) },
  thermalReference: from70F("Figure 3.6.2.0, p. 3-273"),
} as const

const al5052 = {
  E: { value: "10.1 Msi", ref: h5j("Table 3.5.1.0(b1), p. 3-220") },
  nu: { value: 0.33, ref: h5j("Table 3.5.1.0(b1), p. 3-220") },
  density: { value: "0.097 lb/in^3", ref: h5j("Table 3.5.1.0(b1), p. 3-220") },
  thermalExpansion: { value: "12.7e-6 /F", ref: h5j(`Figure 3.5.1.0, p. 3-222, ${READ_OFF}`) },
  thermalConductivity: {
    value: "79 Btu/hr/ft/F",
    ref: h5j(`Figure 3.5.1.0, p. 3-222, K (O temper) ${READ_OFF}`),
  },
  specificHeat: {
    value: "0.23 Btu/(lb*F)",
    ref: h5j("Table 3.5.1.0(b1), p. 3-220, at 212 °F, the only temperature given"),
  },
  thermalReference: from70F("Figure 3.5.1.0, p. 3-222"),
} as const

export const al7075 = {
  E: { value: "10.3 Msi", ref: h5j("Table 3.7.6.0(b1), p. 3-371") },
  nu: { value: 0.33, ref: h5j("Table 3.7.6.0(b1), p. 3-371") },
  density: { value: "0.101 lb/in^3", ref: h5j("Table 3.7.6.0(b1), p. 3-371") },
  thermalExpansion: { value: "12.3e-6 /F", ref: h5j(`Figure 3.7.6.0, p. 3-388, ${READ_OFF}`) },
  thermalConductivity: {
    value: "76 Btu/hr/ft/F",
    ref: h5j(`Figure 3.7.6.0, p. 3-388, K (T6XXX) ${READ_OFF}`),
  },
  specificHeat: { value: "0.202 Btu/(lb*F)", ref: h5j(`Figure 3.7.6.0, p. 3-388, C ${READ_OFF}`) },
  thermalReference: from70F("Figure 3.7.6.0, p. 3-388"),
  fatigue: {
    data: { cycles: { from: 3e3, to: 1e8 } },
    ratios: { min: -1, max: 0.5 },
    kind: "equivalent-stress",
    a: 18.22,
    b: 7.77,
    c: 10.15,
    m: 0.62,
    unit: "ksi",
    conditions:
      "Unnotched (Kt = 1) axial specimens from 7075-T6 rod and bar, longitudinal, room temperature, in air, 30 Hz; surface unspecified. 130 specimens, standard error of log(life) 0.626. The source cautions that the equivalent-stress model may mislead outside the stress ratios tested.",
    ref: h5j("Figure 3.7.6.1.8(a), p. 3-406"),
  },
} as const

export const ti64 = {
  E: { value: "16.0 Msi", ref: h5j("Table 5.4.1.0(b), p. 5-53") },
  nu: { value: 0.31, ref: h5j("Table 5.4.1.0(b), p. 5-53") },
  density: { value: "0.160 lb/in^3", ref: h5j("Table 5.4.1.0(b), p. 5-53") },
  thermalExpansion: { value: "4.8e-6 /F", ref: h5j(`Figure 5.4.1.0, p. 5-60, ${READ_OFF}`) },
  thermalConductivity: {
    value: "4.1 Btu/hr/ft/F",
    ref: h5j(`Figure 5.4.1.0, p. 5-60, ${READ_OFF}`),
  },
  specificHeat: { value: "0.133 Btu/(lb*F)", ref: h5j(`Figure 5.4.1.0, p. 5-60, C ${READ_OFF}`) },
  thermalReference: from70F("Figure 5.4.1.0, p. 5-60"),
} as const

export const lowAlloySteel = {
  E: { value: "29.0 Msi", ref: h5j("Table 2.3.1.0(c1), p. 2-17") },
  nu: { value: 0.32, ref: h5j("Table 2.3.1.0(c1), p. 2-17") },
  density: { value: "0.283 lb/in^3", ref: h5j("Table 2.3.1.0(c1), p. 2-17") },
  thermalExpansion: {
    value: "6.5e-6 /F",
    ref: h5j(`Figure 2.3.1.0 (4130 and 4340), p. 2-26, ${READ_OFF}`),
  },
  specificHeat: {
    value: "0.109 Btu/(lb*F)",
    ref: h5j(`Figure 2.3.1.0 (4130 and 4340), p. 2-26, C ${readAt("200 °F")}`),
  },
  thermalReference: from70F("Figure 2.3.1.0, p. 2-26"),
} as const

const austenitic = {
  E: { value: "29.0 Msi", ref: h5j("Table 2.7.1.0(b), p. 2-223, annealed") },
  nu: { value: 0.27, ref: h5j("Table 2.7.1.0(b), p. 2-223") },
  density: { value: "0.286 lb/in^3", ref: h5j("Table 2.7.1.0(b), p. 2-223") },
  yield: {
    value: "26 ksi",
    basis: "minimum",
    ref: h5j(
      "Table 2.7.1.0(b), p. 2-223, annealed, S-basis, L (footnotes b and c extend the column to 304 and 316)",
    ),
  },
  ultimate: {
    value: "73 ksi",
    basis: "minimum",
    ref: h5j("Table 2.7.1.0(b), p. 2-223, annealed, S-basis, L"),
  },
} as const

const ph174 = {
  E: { value: "28.5 Msi", ref: h5j("Table 2.6.9.0(b), p. 2-197") },
  nu: { value: 0.27, ref: h5j("Table 2.6.9.0(b), p. 2-197") },
  thermalConductivity: {
    value: "10.0 Btu/hr/ft/F",
    ref: h5j("Figure 2.6.9.0, p. 2-201, K at 200 °F, the lowest temperature plotted"),
  },
  specificHeat: { value: "0.106 Btu/(lb*F)", ref: h5j(`Figure 2.6.9.0, p. 2-201, C ${READ_OFF}`) },
  thermalReference: from70F("Figure 2.6.9.0, p. 2-201"),
} as const

export const carbonSteel = {
  E: { value: "29.0 Msi", ref: h5j("Table 2.2.1.0(b), p. 2-8 (AISI 1025)") },
  nu: { value: 0.32, ref: h5j("Table 2.2.1.0(b), p. 2-8 (AISI 1025)") },
  density: { value: "0.284 lb/in^3", ref: h5j("Table 2.2.1.0(b), p. 2-8 (AISI 1025)") },
  thermalExpansion: {
    value: "6.0e-6 /F",
    ref: h5j(
      "Figure 2.2.1.0 (AISI 1025), p. 2-9, mean from 70 °F at 150 °F, the lowest temperature plotted",
    ),
  },
  thermalConductivity: {
    value: "30.0 Btu/hr/ft/F",
    ref: h5j("Table 2.2.1.0(b), p. 2-8 (AISI 1025), at 32 °F"),
  },
  specificHeat: {
    value: "0.116 Btu/(lb*F)",
    ref: h5j("Table 2.2.1.0(b), p. 2-8 (AISI 1025), mean over 122-212 °F, the only range given"),
  },
  thermalReference: from70F("Figure 2.2.1.0 (AISI 1025), p. 2-9"),
} as const

export const CARBON_STEEL_NOTE =
  "Elastic and thermal values are MIL-HDBK-5J's AISI 1025 values; plain carbon steels share them to within a few percent."

const grayIron = {
  nu: { value: 0.211, ref: shigley("Table A-5, cast iron, gray") },
  density: { value: "0.260 lb/in^3", ref: shigley("Table A-5, cast iron, gray (unit weight)") },
  yield: {
    value: null,
    why: "Gray iron has no yield point: it fails in tension without yielding (Shigley 10th ed., Table A-24 lists none).",
  },
  thermalExpansion: unsourced("gray iron thermal expansion"),
  thermalConductivity: unsourced("gray iron thermal conductivity"),
  specificHeat: unsourced("gray iron specific heat"),
} as const

const GRAY_IRON_NOTES = [
  "Gray iron is brittle and has no yield strength, so Loadpath shows no von Mises safety factor for it. Compare the maximum principal stress with the ultimate strength, and use a brittle criterion (Coulomb-Mohr) for design.",
  "Its modulus falls as stress rises; the library uses the low end of the published range.",
  "The cited textbook pages were not checked against a printed copy.",
] as const

const ductileIron = {
  E: {
    value: "162 GPa",
    ref: dis("p. 3-3, Modulus of Elasticity: low end of the 162-170 GPa range in tension"),
  },
  nu: { value: 0.275, ref: dis("p. 3-3, Poisson's Ratio: 'a commonly accepted value'") },
  density: { value: "7.1 g/cm^3", ref: dis("p. 3-59, density (range 6.8-7.4)") },
  thermalExpansion: {
    value: "11.5e-6 /K",
    ref: dis("Table 3.5, p. 3-59, 20-100 °C, ferritic and pearlitic grades"),
  },
  specificHeat: {
    value: "461 J/(kg*K)",
    ref: dis(
      "p. 3-61, Specific Heat: unalloyed ductile iron, mean over 20-200 °C, the lowest range given",
    ),
  },
  thermalReference: {
    value: "20 °C",
    ref: dis("Table 3.5, p. 3-59: expansion is the mean over 20-100 °C"),
  },
} as const

const DUCTILE_NOTE =
  "Strengths are the ASTM A536 grade minimums the grade name encodes (tensile-yield-elongation, ksi-ksi-%)."

export const copperNu = (alloy: string, e: number, g: number) => ({
  value: Math.round((e / (2 * g) - 1) * 1000) / 1000,
  ref: cda(alloy, `Physical Properties: derived as E / 2G - 1 from E = ${e} ksi, G = ${g} ksi`),
})

const printedNote =
  "3D-printed parts are weaker across layers (Z) than these in-plane (XY) values: often half as strong. Treat the result as optimistic."

const NO_PLASTIC_MODEL = {
  value: null,
  why: "Not given: Loadpath has no plastic model for printed plastics.",
} as const

export const FIRST_ROWS = {
  "al-2024-t3": {
    name: "Aluminium 2024-T3 (sheet)",
    family: "Aluminium",
    aliases: ["2024", "2024-T3", "duralumin", "aircraft aluminium"],
    printed: false,
    elongation: {
      percent: 12,
      basis: "minimum",
      ref: h5j(
        "Table 3.2.3.0(c), p. 3-74 (footnote c of Table 3.2.3.0(b1)), T3 sheet 0.010-0.020 in., the thinnest step of the row's range, S-basis, LT, e",
      ),
    },
    plastic: {
      n: 12,
      yield: "46 ksi",
      yieldFrom: "read",
      upTo: 0.0049,
      curve: "LT-tension, bare sheet up to 0.249 in.",
      ref: h5j("Figure 3.2.3.1.6(a), p. 3-95"),
    },
    E: { value: "10.5 Msi", ref: h5j("Table 3.2.3.0(b1), p. 3-71, T3 sheet") },
    ...al2024,
    yield: {
      value: "42 ksi",
      basis: "minimum",
      ref: h5j("Table 3.2.3.0(b1), p. 3-71, T3 sheet 0.010-0.128 in., A-basis, LT"),
    },
    ultimate: {
      value: "63 ksi",
      basis: "minimum",
      ref: h5j("Table 3.2.3.0(b1), p. 3-71, T3 sheet 0.010-0.128 in., A-basis, LT"),
    },
    fatigue: {
      data: { cycles: { from: 5e3, to: 1e7 } },
      ratios: { min: -1, max: 0.5 },
      kind: "equivalent-stress",
      a: 11.1,
      b: 3.97,
      c: 15.8,
      m: 0.56,
      unit: "ksi",
      conditions:
        "Unnotched (Kt = 1) axial specimens of bare 0.090 in. 2024-T3 sheet, longitudinal, electropolished, room temperature. 107 specimens, standard error of log(life) 0.38. The source cautions that the equivalent-stress model may mislead outside the stress ratios tested.",
      ref: h5j("Figure 3.2.3.1.8(e), p. 3-116"),
    },
    notes: [A_BASIS, "Yield is the lower of the L and LT columns (LT)."],
  },
  "al-2024-t351": {
    name: "Aluminium 2024-T351 (plate)",
    family: "Aluminium",
    aliases: ["2024", "2024-T351", "2024 plate"],
    printed: false,
    elongation: {
      percent: 8,
      basis: "minimum",
      ref: h5j("Table 3.2.3.0(b1), p. 3-71, T351 plate 0.500-1.000 in., S-basis, LT, e"),
    },
    plastic: {
      n: 9.0,
      yield: "47 ksi",
      yieldFrom: "printed",
      upTo: 0.0048,
      curve: "LT-tension, plate 0.500-2.000 in.",
      ref: h5j("Figure 3.2.3.1.6(i), p. 3-99"),
    },
    E: { value: "10.7 Msi", ref: h5j("Table 3.2.3.0(b1), p. 3-71, T351 plate") },
    ...al2024,
    yield: {
      value: "42 ksi",
      basis: "minimum",
      ref: h5j("Table 3.2.3.0(b1), p. 3-71, T351 plate 0.500-1.000 in., A-basis, LT"),
    },
    ultimate: {
      value: "63 ksi",
      basis: "minimum",
      ref: h5j("Table 3.2.3.0(b1), p. 3-71, T351 plate 0.500-1.000 in., A-basis, LT"),
    },
    notes: [
      A_BASIS,
      "Plate over 1 in. thick has lower allowables; the short-transverse (ST) direction is lower again and prone to stress-corrosion cracking.",
    ],
  },
  "al-5052-o": {
    name: "Aluminium 5052-O (annealed)",
    family: "Aluminium",
    aliases: ["5052", "5052-O", "marine aluminium", "sheet metal"],
    printed: false,
    elongation: {
      percent: 14,
      basis: "minimum",
      ref: h5j(
        "Table 3.5.1.0(b2) (footnote b of Table 3.5.1.0(b1), p. 3-220), O temper 0.008-0.012 in., the thinnest step of the row's range, L, e",
      ),
    },
    ...al5052,
    yield: {
      value: "9.5 ksi",
      basis: "minimum",
      ref: h5j("Table 3.5.1.0(b1), p. 3-220, O temper, S-basis, L"),
    },
    ultimate: {
      value: "25 ksi",
      basis: "minimum",
      ref: h5j("Table 3.5.1.0(b1), p. 3-220, O temper, S-basis, L"),
    },
    notes: [A_BASIS],
  },
  "al-5052-h32": {
    name: "Aluminium 5052-H32",
    family: "Aluminium",
    aliases: ["5052", "5052-H32", "marine aluminium", "sheet metal"],
    printed: false,
    elongation: {
      percent: 4,
      basis: "minimum",
      ref: h5j(
        "Table 3.5.1.0(b2) (footnote b of Table 3.5.1.0(b1), p. 3-220), H32 0.017-0.019 in., the thinnest step of the row's range, L, e",
      ),
    },
    ...al5052,
    yield: {
      value: "22 ksi",
      basis: "minimum",
      ref: h5j("Table 3.5.1.0(b1), p. 3-220, H32, S-basis, LT"),
    },
    ultimate: {
      value: "31 ksi",
      basis: "minimum",
      ref: h5j("Table 3.5.1.0(b1), p. 3-220, H32, S-basis"),
    },
    notes: [
      A_BASIS,
      "Yield is the lower of the L and LT columns (LT). Conductivity is the handbook's O-temper curve; strain hardening changes it little.",
    ],
  },
  "al-6061-t6": {
    name: "Aluminium 6061-T6",
    family: "Aluminium",
    aliases: ["6061", "6061-T6", "6061-T651", "structural aluminium"],
    printed: false,
    elongation: {
      percent: 8,
      basis: "minimum",
      ref: h5j(
        "Table 3.6.2.0(b3), p. 3-266 (footnote c of Table 3.6.2.0(b1)), T6 sheet 0.010-0.020 in., the thinnest step of the row's range, LT, e",
      ),
    },
    plastic: {
      n: 21,
      yield: "40.5 ksi",
      yieldFrom: "read",
      upTo: 0.0048,
      curve: "LT-tension, sheet up to 0.249 in.",
      ref: h5j("Figure 3.6.2.2.6(a), p. 3-279"),
    },
    ...al6061,
    yield: {
      value: "35 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 3.6.2.0(b1), p. 3-264, T6 sheet 0.010-0.249 in., A-basis, LT; T651 plate 0.250-2.000 in. has the same value (Table 3.6.2.0(b2), p. 3-265)",
      ),
    },
    ultimate: {
      value: "42 ksi",
      basis: "minimum",
      ref: h5j("Table 3.6.2.0(b1), p. 3-264, T6 sheet 0.010-0.249 in., A-basis"),
    },
    fatigue: {
      data: { cycles: { from: 2e3, to: 1e8 } },
      ratios: { min: -1, max: 0.5 },
      kind: "equivalent-stress",
      a: 20.68,
      b: 9.84,
      c: 0,
      m: 0.63,
      unit: "ksi",
      conditions:
        "Unnotched (Kt = 1) axial specimens of 6061-T6 drawn rod and rolled bar, longitudinal, room temperature, in air, 2000 cpm; surface not specified. 55 specimens, standard error of log(life) 0.48. The source cautions that the equivalent-stress model may mislead outside the stress ratios tested.",
      ref: h5j("Figure 3.6.2.2.8, p. 3-289"),
    },
    notes: [
      A_BASIS,
      "Typical yield is about 40 ksi (276 MPa); the library uses the 35 ksi (241 MPa) design minimum, so safety factors are conservative.",
    ],
  },
  "al-6063-t6": {
    name: "Aluminium 6063-T6 (extrusion)",
    family: "Aluminium",
    aliases: ["6063", "6063-T6", "extrusion", "architectural aluminium"],
    printed: false,
    elongation: {
      percent: 8,
      basis: "minimum",
      ref: {
        source: "qq-a-200-9d",
        at: "Table II, p. 4, T6 up to 0.124 in., the thinnest step of the row's range, elongation in 2 in. or 4D",
      },
    },
    E: {
      value: "9.9 Msi",
      ref: h5j("Table 3.6.2.0(b1), p. 3-264: the 6061 value; MIL-HDBK-5J has no 6063 table"),
    },
    nu: {
      value: 0.33,
      ref: h5j("Table 3.6.2.0(b1), p. 3-264: the 6061 value; MIL-HDBK-5J has no 6063 table"),
    },
    density: {
      value: "0.097 lb/in^3",
      ref: { source: "alcoa-6063", at: "Chemical Analysis panel, density" },
    },
    thermalExpansion: {
      value: "13.0e-6 /F",
      ref: { source: "alcoa-6063", at: "average coefficient of thermal expansion, 68 to 212 °F" },
    },
    thermalConductivity: {
      value: "201 W/(m*K)",
      ref: {
        source: "nist-cryo",
        at: "Aluminum 6063-T5, thermal conductivity fit evaluated at 293 K (fit range 4-295 K, 2% error)",
      },
    },
    specificHeat: {
      value: null,
      why: "Neither Alcoa's 6063 datasheet nor NIST's 6063-T5 page gives a specific heat, and MIL-HDBK-5J has no 6063 section; left out rather than borrowed from 6061.",
    },
    thermalReference: {
      value: "68 °F",
      ref: { source: "alcoa-6063", at: "average coefficient of thermal expansion, from 68 °F" },
    },
    yield: {
      value: "25 ksi",
      basis: "minimum",
      ref: { source: "qq-a-200-9d", at: "Table II, p. 4, T6, up to 1.000 in." },
    },
    ultimate: {
      value: "30 ksi",
      basis: "minimum",
      ref: { source: "qq-a-200-9d", at: "Table II, p. 4, T6, up to 1.000 in." },
    },
    notes: [
      "Strengths are specification minimums for extruded bar, rod, shapes and tube.",
      "E and Poisson's ratio are the 6061 handbook values: no public primary source for 6063 was found, and 6xxx alloys differ by about 1%.",
      "Conductivity is NIST's 6063-T5 fit; T6 is slightly lower.",
    ],
  },
  "al-7075-t6": {
    name: "Aluminium 7075-T6 (sheet)",
    family: "Aluminium",
    aliases: ["7075", "7075-T6", "aircraft aluminium", "zicral"],
    printed: false,
    elongation: {
      percent: 8,
      basis: "minimum",
      ref: h5j("Table 3.7.6.0(b1), p. 3-371, T6 sheet 0.040-0.125 in., S-basis, LT, e"),
    },
    plastic: {
      n: 50,
      yield: "76.4 ksi",
      yieldFrom: "read",
      upTo: 0.0044,
      curve:
        "L-tension, T6 and T651 rolled bar, rod and shape up to 3.000 in. (the handbook draws no curve for bare T6 sheet)",
      ref: h5j("Figure 3.7.6.1.6(j), p. 3-400"),
    },
    ...al7075,
    yield: {
      value: "68 ksi",
      basis: "minimum",
      ref: h5j("Table 3.7.6.0(b1), p. 3-371, T6 sheet 0.040-0.125 in., A-basis, LT"),
    },
    ultimate: {
      value: "78 ksi",
      basis: "minimum",
      ref: h5j("Table 3.7.6.0(b1), p. 3-371, T6 sheet 0.040-0.125 in., A-basis"),
    },
    notes: [A_BASIS, "Yield is the lower of the L and LT columns (LT)."],
  },
  "al-7075-t651": {
    name: "Aluminium 7075-T651 (plate)",
    family: "Aluminium",
    aliases: ["7075", "7075-T651", "7075 plate", "aircraft aluminium"],
    printed: false,
    elongation: {
      percent: 7,
      basis: "minimum",
      ref: h5j("Table 3.7.6.0(b1), p. 3-371, T651 plate 0.500-1.000 in., S-basis, LT, e"),
    },
    plastic: {
      n: 17,
      yield: "75 ksi",
      yieldFrom: "read",
      upTo: 0.0044,
      curve: "LT-tension, plate 0.250-2.000 in.",
      ref: h5j("Figure 3.7.6.1.6(g), p. 3-398"),
    },
    ...al7075,
    yield: {
      value: "68 ksi",
      basis: "minimum",
      ref: h5j("Table 3.7.6.0(b1), p. 3-371, T651 plate 0.500-1.000 in., A-basis, LT"),
    },
    ultimate: {
      value: "77 ksi",
      basis: "minimum",
      ref: h5j("Table 3.7.6.0(b1), p. 3-371, T651 plate 0.500-1.000 in., A-basis, L"),
    },
    notes: [
      A_BASIS,
      "Thicker plate has lower allowables; the short-transverse (ST) direction is lower again and prone to stress-corrosion cracking.",
    ],
  },
  "ti-6al-4v": {
    name: "Titanium Ti-6Al-4V (grade 5, annealed)",
    family: "Titanium",
    aliases: ["Ti64", "Ti-6-4", "grade 5", "titanium"],
    printed: false,
    elongation: {
      percent: 8,
      basis: "minimum",
      ref: h5j(
        "Table 5.4.1.0(b), p. 5-53, annealed sheet up to 0.1875 in., S-basis, e (footnote e: 8% for 0.025-0.062 in., 10% above)",
      ),
    },
    plastic: {
      n: 33,
      yield: "131 ksi",
      yieldFrom: "read",
      upTo: 0.0048,
      curve:
        "tension at room temperature, annealed extrusion (the handbook draws no room-temperature curve for annealed sheet)",
      ref: h5j("Figure 5.4.1.1.6(a), p. 5-64"),
    },
    ...ti64,
    yield: {
      value: "126 ksi",
      basis: "minimum",
      ref: h5j("Table 5.4.1.0(b), p. 5-53, annealed sheet up to 0.1875 in., A-basis"),
    },
    ultimate: {
      value: "134 ksi",
      basis: "minimum",
      ref: h5j("Table 5.4.1.0(b), p. 5-53, annealed sheet up to 0.1875 in., A-basis"),
    },
    fatigue: {
      data: { cycles: { from: 1e4, to: 4e6 } },
      kind: "fully-reversed",
      a: 19.18,
      b: 7.55,
      c: 0,
      unit: "ksi",
      conditions:
        "Unnotched (Kt = 1) axial specimens of annealed Ti-6Al-4V bar, longitudinal, ground to 32 RMS, room temperature, zero mean stress. 134 specimens across the figure's three mean stresses.",
      ref: h5j("Figure 5.4.1.1.8(a), p. 5-67, the Sm = 0 equation"),
    },
    notes: [
      A_BASIS,
      "Annealed plate 0.1875-2.000 in. is lower: 120 ksi yield, 130 ksi ultimate (A-basis, same table).",
    ],
  },
  "steel-1025": {
    name: "Steel AISI 1025 (annealed or normalized)",
    family: "Steel",
    aliases: ["1025", "plain carbon steel", "mild steel", "low carbon steel"],
    printed: false,
    elongation: {
      value: null,
      why: "MIL-HDBK-5J Table 2.2.1.0(b) gives no elongation for AISI 1025: it refers to the applicable specification.",
    },
    E: { value: "29.0 Msi", ref: h5j("Table 2.2.1.0(b), p. 2-8") },
    nu: { value: 0.32, ref: h5j("Table 2.2.1.0(b), p. 2-8") },
    density: { value: "0.284 lb/in^3", ref: h5j("Table 2.2.1.0(b), p. 2-8") },
    yield: {
      value: "36 ksi",
      basis: "minimum",
      ref: h5j("Table 2.2.1.0(b), p. 2-8, S-basis"),
    },
    ultimate: {
      value: "55 ksi",
      basis: "minimum",
      ref: h5j("Table 2.2.1.0(b), p. 2-8, S-basis"),
    },
    thermalExpansion: {
      value: "6.0e-6 /F",
      ref: h5j("Figure 2.2.1.0, p. 2-9, mean from 70 °F at 150 °F, the lowest temperature plotted"),
    },
    thermalConductivity: {
      value: "30.0 Btu/hr/ft/F",
      ref: h5j("Table 2.2.1.0(b), p. 2-8, at 32 °F"),
    },
    specificHeat: carbonSteel.specificHeat,
    thermalReference: carbonSteel.thermalReference,
    notes: [A_BASIS],
  },
  "steel-4130-n": {
    name: "Steel AISI 4130 (normalized)",
    family: "Steel",
    aliases: ["4130", "chromoly", "chrome moly", "CrMo"],
    printed: false,
    elongation: {
      percent: 10,
      basis: "minimum",
      ref: h5j(
        "Table 2.3.1.0(d), p. 2-21 (referred to by Table 2.3.1.0(c1)), normalized over 0.188 in., tubing strip specimen, the lowest form in the column, e",
      ),
    },
    ...lowAlloySteel,
    yield: {
      value: "70 ksi",
      basis: "minimum",
      ref: h5j("Table 2.3.1.0(c1), p. 2-17, normalized, over 0.188 in., S-basis"),
    },
    ultimate: {
      value: "90 ksi",
      basis: "minimum",
      ref: h5j("Table 2.3.1.0(c1), p. 2-17, normalized, over 0.188 in., S-basis"),
    },
    thermalConductivity: {
      value: "22 Btu/hr/ft/F",
      ref: h5j(`Figure 2.3.1.0, p. 2-26, K (4130) ${READ_OFF}`),
    },
    fatigue: {
      data: { cycles: { from: 5e4, to: 3e6 } },
      ratios: { min: -0.6, max: 0.02 },
      kind: "equivalent-stress",
      a: 9.65,
      b: 2.85,
      c: 61.3,
      m: 0.41,
      unit: "ksi",
      conditions:
        "Unnotched (Kt = 1) axial specimens of normalized 4130 sheet (0.075 in.), longitudinal, electropolished, room temperature, stress ratios −0.60 to +0.02. 23 specimens, standard error of log(life) 0.21.",
      ref: h5j("Figure 2.3.1.2.8(a), p. 2-31"),
    },
    notes: [A_BASIS, "Sheet 0.188 in. and thinner is higher: 75 ksi yield, 95 ksi ultimate."],
  },
  "steel-4140-qt": {
    name: "Steel AISI 4140 (quenched and tempered, 125 ksi)",
    family: "Steel",
    aliases: ["4140", "chromoly", "CrMo", "alloy steel"],
    printed: false,
    elongation: {
      percent: 5,
      basis: "minimum",
      ref: h5j(
        "Table 2.3.1.0(e), p. 2-21 (referred to by Table 2.3.1.0(g2)), Ftu = 125 ksi, sheet under 0.032 in., the lowest wrought form, elongation in 2 in.",
      ),
    },
    ...lowAlloySteel,
    yield: {
      value: "100 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 2.3.1.0(g2), p. 2-25, quenched and tempered to Ftu = 125 ksi (footnote d: no statistical or specification basis)",
      ),
    },
    ultimate: {
      value: "125 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 2.3.1.0(g2), p. 2-25, quenched and tempered to Ftu = 125 ksi (footnote d: no statistical or specification basis)",
      ),
    },
    thermalConductivity: {
      value: "22 Btu/hr/ft/F",
      ref: h5j(
        `Figure 2.3.1.0, p. 2-26, K (4130) ${READ_OFF}; the handbook plots 4130 and 4340 only`,
      ),
    },
    notes: [
      G2_BASIS,
      "Values apply only where the part is through-hardened to the stated strength (Table 2.3.0.2: up to 1.0 in. diameter at 180 ksi).",
    ],
  },
  "steel-4340-qt": {
    name: "Steel AISI 4340 (quenched and tempered, 150 ksi)",
    family: "Steel",
    aliases: ["4340", "alloy steel", "NiCrMo"],
    printed: false,
    elongation: {
      percent: 4,
      basis: "minimum",
      ref: h5j(
        "Table 2.3.1.0(e), p. 2-21 (referred to by Table 2.3.1.0(g2)), Ftu = 150 ksi, sheet under 0.032 in., the lowest wrought form, elongation in 2 in.",
      ),
    },
    ...lowAlloySteel,
    yield: {
      value: "132 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 2.3.1.0(g2), p. 2-25, quenched and tempered to Ftu = 150 ksi (footnote d: no statistical or specification basis)",
      ),
    },
    ultimate: {
      value: "150 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 2.3.1.0(g2), p. 2-25, quenched and tempered to Ftu = 150 ksi (footnote d: no statistical or specification basis)",
      ),
    },
    thermalConductivity: {
      value: "20 Btu/hr/ft/F",
      ref: h5j(`Figure 2.3.1.0, p. 2-26, K (4340) ${READ_OFF}`),
    },
    fatigue: {
      data: { cycles: { from: 2e4, to: 1e7 } },
      ratios: { min: -1, max: 0 },
      kind: "equivalent-stress",
      a: 10.76,
      b: 3.91,
      c: 101.0,
      m: 0.77,
      unit: "ksi",
      conditions:
        "Unnotched (Kt = 1) axial specimens of air-melted 4340 bar heat treated to Ftu = 150 ksi, longitudinal, hand polished, room temperature. 9 specimens from one heat, standard error of log(life) 0.17.",
      ref: h5j("Figure 2.3.1.3.8(c), p. 2-47"),
    },
    notes: [
      G2_BASIS,
      "Values apply only where the part is through-hardened to the stated strength (Table 2.3.0.2).",
    ],
  },
  "stainless-304": {
    name: "Stainless steel 304 (annealed)",
    family: "Stainless steel",
    aliases: ["304", "18-8", "A2", "S30400"],
    printed: false,
    elongation: {
      percent: 40,
      basis: "minimum",
      ref: h5j("Table 2.7.1.0(b), p. 2-223, annealed, S-basis, LT, e"),
    },
    ...austenitic,
    thermalExpansion: {
      value: "8.5e-6 /F",
      ref: h5j(`Figure 2.7.1.0 (AISI 301, annealed), p. 2-224, ${READ_OFF}`),
    },
    thermalConductivity: {
      value: "9.4 Btu/hr/ft/F",
      ref: h5j(`Figure 2.7.1.0 (AISI 301), p. 2-224, ${READ_OFF}`),
    },
    specificHeat: {
      value: "0.109 Btu/(lb*F)",
      ref: h5j(`Figure 2.7.1.0 (AISI 301), p. 2-224, C ${READ_OFF}`),
    },
    thermalReference: from70F("Figure 2.7.1.0 (AISI 301), p. 2-224"),
    notes: [
      A_BASIS,
      "Sources disagree on yield: ASTM A240 specifies 30 ksi (205 MPa) minimum for 304 plate; MIL-HDBK-5J gives 26 ksi (179 MPa) in the L direction. The library uses the lower value.",
    ],
  },
  "stainless-316": {
    name: "Stainless steel 316 (annealed)",
    family: "Stainless steel",
    aliases: ["316", "A4", "marine stainless", "S31600"],
    printed: false,
    elongation: {
      percent: 40,
      basis: "minimum",
      ref: h5j("Table 2.7.1.0(b), p. 2-223, annealed, S-basis, LT, e"),
    },
    ...austenitic,
    thermalExpansion: {
      value: "8.5e-6 /F",
      ref: h5j(`Figure 2.7.1.0 (AISI 301, annealed), p. 2-224, ${READ_OFF}`),
    },
    thermalConductivity: {
      value: "9.4 Btu/hr/ft/F",
      ref: h5j(`Figure 2.7.1.0 (AISI 301), p. 2-224, ${READ_OFF}`),
    },
    specificHeat: {
      value: "0.109 Btu/(lb*F)",
      ref: h5j(`Figure 2.7.1.0 (AISI 301), p. 2-224, C ${READ_OFF}`),
    },
    thermalReference: from70F("Figure 2.7.1.0 (AISI 301), p. 2-224"),
    notes: [
      A_BASIS,
      "Sources disagree on yield: ASTM A240 specifies 30 ksi (205 MPa) minimum for 316 plate; MIL-HDBK-5J gives 26 ksi (179 MPa) in the L direction. The library uses the lower value.",
    ],
  },
  "stainless-17-4ph-h900": {
    name: "Stainless steel 17-4PH (H900)",
    family: "Stainless steel",
    aliases: ["17-4", "17-4PH", "630", "S17400", "precipitation hardening"],
    printed: false,
    elongation: {
      percent: 5,
      basis: "minimum",
      ref: h5j(
        "Table 2.6.9.0(c), p. 2-197 (footnote b of Table 2.6.9.0(b)), H900 0.015-0.186 in., the thinnest step of the row's range, LT, e",
      ),
    },
    plastic: {
      n: 11,
      yield: "185.1 ksi",
      yieldFrom: "read",
      upTo: 0.0046,
      curve: "L-tension, H900 bar 1.000-4.500 in.",
      ref: h5j("Figure 2.6.9.2.6(a), p. 2-208"),
    },
    ...ph174,
    density: { value: "0.282 lb/in^3", ref: h5j("Table 2.6.9.0(b), p. 2-197, H900") },
    yield: {
      value: "170 ksi",
      basis: "minimum",
      ref: h5j("Table 2.6.9.0(b), p. 2-197, H900, S-basis, LT"),
    },
    ultimate: {
      value: "190 ksi",
      basis: "minimum",
      ref: h5j("Table 2.6.9.0(b), p. 2-197, H900, S-basis, LT"),
    },
    thermalExpansion: {
      value: "5.8e-6 /F",
      ref: h5j(`Figure 2.6.9.0, p. 2-201, α (H900) ${READ_OFF}`),
    },
    fatigue: {
      data: { cycles: { from: 1e4, to: 1e6 } },
      ratios: { min: -1, max: 0.1 },
      kind: "equivalent-stress",
      a: 30.6,
      b: 11.2,
      c: 0,
      m: 0.52,
      unit: "ksi",
      conditions:
        "Unnotched (Kt = 1) axial specimens of 17-4PH (H900) bar, longitudinal, polished, room temperature. 42 specimens, standard error of log(life) 0.531, R² 38%: a weak fit.",
      ref: h5j("Figure 2.6.9.1.8(a), p. 2-204"),
    },
    notes: [A_BASIS, "H900 is the strongest and least tough condition."],
  },
  "stainless-17-4ph-h1150": {
    name: "Stainless steel 17-4PH (H1150)",
    family: "Stainless steel",
    aliases: ["17-4", "17-4PH", "630", "S17400", "precipitation hardening"],
    printed: false,
    elongation: {
      percent: 8,
      basis: "minimum",
      ref: h5j(
        "Table 2.6.9.0(c), p. 2-197 (footnote b of Table 2.6.9.0(b)), H1150 0.015-0.186 in., the thinnest step of the row's range, LT, e",
      ),
    },
    plastic: {
      n: 13,
      yield: "125.3 ksi",
      yieldFrom: "read",
      upTo: 0.0041,
      curve: "L-tension, H1150 bar 1.000-4.500 in.",
      ref: h5j("Figure 2.6.9.2.6(a), p. 2-208"),
    },
    ...ph174,
    density: { value: "0.284 lb/in^3", ref: h5j("Table 2.6.9.0(b), p. 2-197, H1150") },
    yield: {
      value: "105 ksi",
      basis: "minimum",
      ref: h5j("Table 2.6.9.0(b), p. 2-197, H1150, S-basis, LT"),
    },
    ultimate: {
      value: "135 ksi",
      basis: "minimum",
      ref: h5j("Table 2.6.9.0(b), p. 2-197, H1150, S-basis, LT"),
    },
    thermalExpansion: {
      value: "6.1e-6 /F",
      ref: h5j(`Figure 2.6.9.0, p. 2-201, α (H1150) ${READ_OFF}`),
    },
    notes: [A_BASIS],
  },
  "steel-1018": {
    name: "Steel AISI 1018 (cold drawn)",
    family: "Steel",
    aliases: ["1018", "mild steel", "low carbon steel", "bright bar", "C1018"],
    printed: false,
    elongation: {
      percent: 15,
      basis: "minimum",
      ref: shigley("Table A-20, 1018 CD, elongation in 2 in."),
    },
    ...carbonSteel,
    yield: { value: "370 MPa", basis: "minimum", ref: shigley("Table A-20, 1018 CD") },
    ultimate: { value: "440 MPa", basis: "minimum", ref: shigley("Table A-20, 1018 CD") },
    notes: [
      "Strengths are the ASTM minimums Shigley tabulates for cold-drawn bar.",
      CARBON_STEEL_NOTE,
    ],
  },
  "steel-a36": {
    name: "Steel ASTM A36",
    family: "Steel",
    aliases: ["A36", "structural steel", "mild steel", "S235"],
    printed: false,
    elongation: {
      percent: 20,
      basis: "minimum",
      ref: {
        source: "astm-a36",
        at: "tensile requirements, plates, bars and shapes, elongation in 8 in.",
      },
    },
    ...carbonSteel,
    yield: {
      value: "36 ksi",
      basis: "minimum",
      ref: { source: "astm-a36", at: "tensile requirements, shapes and plates up to 8 in." },
    },
    ultimate: {
      value: "58 ksi",
      basis: "minimum",
      ref: { source: "astm-a36", at: "tensile requirements: 58-80 ksi, lower bound" },
    },
    notes: ["Plates over 8 in. thick have a 32 ksi minimum yield.", CARBON_STEEL_NOTE],
  },
  "cast-iron-gray-30": {
    name: "Gray cast iron, ASTM A48 class 30",
    family: "Cast iron",
    aliases: ["gray iron", "grey iron", "class 30", "A48", "cast iron"],
    printed: false,
    elongation: {
      value: null,
      why: "Gray iron is brittle: it breaks with almost no plastic elongation, and ASTM A48 sets none.",
    },
    ...grayIron,
    E: { value: "13.0 Msi", ref: shigley("Table A-24, ASTM 30: low end of 13.0-16.4 Mpsi") },
    ultimate: {
      value: "30 ksi",
      basis: "minimum",
      ref: { source: "astm-a48", at: "class 30" },
    },
    notes: GRAY_IRON_NOTES,
  },
  "cast-iron-gray-40": {
    name: "Gray cast iron, ASTM A48 class 40",
    family: "Cast iron",
    aliases: ["gray iron", "grey iron", "class 40", "A48", "cast iron"],
    printed: false,
    elongation: {
      value: null,
      why: "Gray iron is brittle: it breaks with almost no plastic elongation, and ASTM A48 sets none.",
    },
    ...grayIron,
    E: { value: "16.0 Msi", ref: shigley("Table A-24, ASTM 40: low end of 16.0-20.0 Mpsi") },
    ultimate: {
      value: "40 ksi",
      basis: "minimum",
      ref: { source: "astm-a48", at: "class 40" },
    },
    notes: GRAY_IRON_NOTES,
  },
  "cast-iron-ductile-65-45-12": {
    name: "Ductile iron 65-45-12 (ferritic)",
    family: "Cast iron",
    aliases: [
      "ductile iron",
      "nodular iron",
      "SG iron",
      "spheroidal graphite",
      "A536",
      "cast iron",
    ],
    printed: false,
    elongation: {
      percent: 12,
      basis: "minimum",
      ref: dis(
        "p. 3-9: the grade designation 65-45-12 sets the minimum elongation (ASTM A536); Figure 3.5, p. 3-6",
      ),
    },
    ...ductileIron,
    yield: {
      value: "45 ksi",
      basis: "minimum",
      ref: dis("Figure 3.6, p. 3-9, ASTM A536 grade 65-45-12"),
    },
    ultimate: {
      value: "65 ksi",
      basis: "minimum",
      ref: dis("Figure 3.6, p. 3-9, ASTM A536 grade 65-45-12"),
    },
    thermalConductivity: {
      value: "36 W/(m*K)",
      ref: dis("p. 3-61, Thermal Conductivity, ferritic grades"),
    },
    notes: [DUCTILE_NOTE],
  },
  "cast-iron-ductile-80-55-06": {
    name: "Ductile iron 80-55-06 (pearlitic)",
    family: "Cast iron",
    aliases: [
      "ductile iron",
      "nodular iron",
      "SG iron",
      "spheroidal graphite",
      "A536",
      "cast iron",
    ],
    printed: false,
    elongation: {
      percent: 6,
      basis: "minimum",
      ref: dis(
        "p. 3-9: the grade designation 80-55-06 sets the minimum elongation (ASTM A536); Figure 3.5, p. 3-6",
      ),
    },
    ...ductileIron,
    yield: {
      value: "55 ksi",
      basis: "minimum",
      ref: dis("Figure 3.6, p. 3-9, ASTM A536 grade 80-55-06"),
    },
    ultimate: {
      value: "80 ksi",
      basis: "minimum",
      ref: dis("Figure 3.6, p. 3-9, ASTM A536 grade 80-55-06"),
    },
    thermalConductivity: {
      value: "29 W/(m*K)",
      ref: dis(
        "p. 3-61, Thermal Conductivity: the ferritic 36 W/(m·K) less the 20% stated for pearlitic grades",
      ),
    },
    notes: [DUCTILE_NOTE],
  },
  "copper-c11000-h04": {
    name: "Copper C11000 (ETP, hard H04 rod)",
    family: "Copper alloy",
    aliases: ["copper", "ETP copper", "C110", "C11000", "bus bar"],
    printed: false,
    elongation: {
      percent: 16,
      basis: "typical",
      ref: cda("C11000", "Mechanical Properties, rod, hard H04, 1 in., elongation"),
    },
    E: { value: "17000 ksi", ref: cda("C11000", "Physical Properties") },
    nu: copperNu("C11000", 17000, 6400),
    density: { value: "0.322 lb/in^3", ref: cda("C11000", "Physical Properties") },
    yield: {
      value: "40 ksi",
      basis: "typical",
      ref: cda("C11000", "Mechanical Properties, rod, hard H04, 1 in., YS at 0.5% extension"),
    },
    ultimate: {
      value: "45 ksi",
      basis: "typical",
      ref: cda("C11000", "Mechanical Properties, rod, hard H04, 1 in."),
    },
    thermalExpansion: { value: "9.4e-6 /F", ref: cda("C11000", "Physical Properties, 68-212 °F") },
    thermalConductivity: {
      value: "226 Btu/hr/ft/F",
      ref: cda("C11000", "Physical Properties, at 68 °F"),
    },
    specificHeat: {
      value: "0.092 Btu/(lb*F)",
      ref: cda("C11000", "Physical Properties, specific heat capacity at 68 °F"),
    },
    thermalReference: {
      value: "68 °F",
      ref: cda("C11000", "Physical Properties: expansion is the mean from 68 °F"),
    },
    notes: [
      "Strengths are typical values; annealed copper yields at about 10 ksi (69 MPa).",
      "Yield is defined at 0.5% extension under load, as copper standards do.",
    ],
  },
  "brass-c26000-h04": {
    name: "Cartridge brass C26000 (hard H04)",
    family: "Copper alloy",
    aliases: ["brass", "cartridge brass", "70/30 brass", "C260", "C26000"],
    printed: false,
    elongation: {
      percent: 8,
      basis: "typical",
      ref: cda("C26000", "Mechanical Properties, flat products, hard H04, 0.04 in., elongation"),
    },
    E: { value: "16000 ksi", ref: cda("C26000", "Physical Properties") },
    nu: copperNu("C26000", 16000, 6000),
    density: { value: "0.308 lb/in^3", ref: cda("C26000", "Physical Properties") },
    yield: {
      value: "63 ksi",
      basis: "typical",
      ref: cda("C26000", "Mechanical Properties, flat products, hard H04, YS at 0.5% extension"),
    },
    ultimate: {
      value: "76 ksi",
      basis: "typical",
      ref: cda("C26000", "Mechanical Properties, flat products, hard H04"),
    },
    thermalExpansion: {
      value: "11.1e-6 /F",
      ref: cda("C26000", "Physical Properties, mean over 68-572 °F (the only range given)"),
    },
    thermalConductivity: {
      value: "70 Btu/hr/ft/F",
      ref: cda("C26000", "Physical Properties, at 68 °F"),
    },
    specificHeat: {
      value: "0.09 Btu/(lb*F)",
      ref: cda("C26000", "Physical Properties, specific heat capacity at 68 °F"),
    },
    thermalReference: {
      value: "68 °F",
      ref: cda("C26000", "Physical Properties: expansion is the mean from 68 °F"),
    },
    notes: ["Strengths are typical values; annealed brass yields at about 15 ksi."],
  },
  "brass-c36000-h02": {
    name: "Free-cutting brass C36000 (half hard H02 rod)",
    family: "Copper alloy",
    aliases: ["brass", "free machining brass", "free-cutting brass", "C360", "C36000"],
    printed: false,
    elongation: {
      percent: 7,
      basis: "typical",
      ref: cda("C36000", "Mechanical Properties, rod, half hard H02, under 0.50 in., elongation"),
    },
    E: { value: "14000 ksi", ref: cda("C36000", "Physical Properties") },
    nu: copperNu("C36000", 14000, 5300),
    density: { value: "0.307 lb/in^3", ref: cda("C36000", "Physical Properties") },
    yield: {
      value: "25 ksi",
      basis: "typical",
      ref: cda(
        "C36000",
        "Mechanical Properties, rod, half hard H02, under 0.50 in., YS at 0.5% extension",
      ),
    },
    ultimate: {
      value: "57 ksi",
      basis: "typical",
      ref: cda("C36000", "Mechanical Properties, rod, half hard H02, under 0.50 in."),
    },
    thermalExpansion: {
      value: "11.4e-6 /F",
      ref: cda("C36000", "Physical Properties, mean over 68-572 °F (the only range given)"),
    },
    thermalConductivity: {
      value: "67 Btu/hr/ft/F",
      ref: cda("C36000", "Physical Properties, at 68 °F"),
    },
    specificHeat: {
      value: "0.09 Btu/(lb*F)",
      ref: cda("C36000", "Physical Properties, specific heat capacity at 68 °F"),
    },
    thermalReference: {
      value: "68 °F",
      ref: cda("C36000", "Physical Properties: expansion is the mean from 68 °F"),
    },
    notes: [
      "Strengths are typical values for small rod; the yield of larger rod varies widely with size and cold work.",
    ],
  },
  "copper-c17200-tf00": {
    name: "Beryllium copper C17200 (TF00)",
    family: "Copper alloy",
    aliases: ["beryllium copper", "BeCu", "C172", "C17200", "spring copper"],
    printed: false,
    elongation: {
      percent: 6,
      basis: "typical",
      ref: cda("C17200", "Mechanical Properties, flat products, TF00, elongation"),
    },
    plastic: {
      n: 11,
      yield: "153.6 ksi",
      yieldFrom: "read",
      upTo: 0.0046,
      curve: "L-tension, TF00 bar and rod 1.625-4.000 in.",
      ref: h5j("Figure 7.3.2.1.6(a), p. 7-19"),
    },
    E: { value: "18500 ksi", ref: cda("C17200", "Physical Properties") },
    nu: copperNu("C17200", 18500, 7300),
    density: {
      value: "8.26 g/cm^3",
      ref: cda("C17200", "Physical Properties, specific gravity 8.26"),
    },
    yield: {
      value: "155 ksi",
      basis: "typical",
      ref: cda(
        "C17200",
        "Mechanical Properties, flat products, TF00 (precipitation hardened), 0.2% offset",
      ),
    },
    ultimate: {
      value: "175 ksi",
      basis: "typical",
      ref: cda("C17200", "Mechanical Properties, flat products, TF00"),
    },
    thermalExpansion: {
      value: "9.9e-6 /F",
      ref: cda("C17200", "Physical Properties, mean over 68-572 °F (the only range given)"),
    },
    thermalConductivity: {
      value: "62 Btu/hr/ft/F",
      ref: cda("C17200", "Physical Properties, at 68 °F, precipitation hardened"),
    },
    specificHeat: {
      value: "0.1 Btu/(lb*F)",
      ref: cda("C17200", "Physical Properties, specific heat capacity at 68 °F"),
    },
    thermalReference: {
      value: "68 °F",
      ref: cda("C17200", "Physical Properties: expansion is the mean from 68 °F"),
    },
    notes: [
      "The source's density in lb/in³ (0.29, about 8.0 g/cm³) disagrees with its specific gravity (8.26); the library uses the specific gravity, the heavier value, which is conservative under gravity loads.",
      "Strengths are typical values.",
    ],
  },
  pla: {
    name: "PLA (FDM printed)",
    family: "Printed plastic",
    aliases: ["PLA", "polylactic acid", "3D print", "FDM"],
    printed: true,
    elongation: NO_PLASTIC_MODEL,
    E: {
      value: "3.98 GPa",
      ref: { source: "song-2017", at: "Table 4, tension along the filaments (0°)" },
    },
    nu: { value: 0.34, ref: { source: "song-2017", at: "Table 6, ν12" } },
    density: { value: "1.24 g/cm^3", ref: legacy("Prusament PLA datasheet, density") },
    yield: {
      value: "45.2 MPa",
      basis: "typical",
      ref: {
        source: "song-2017",
        at: "Table 4, tension across the filaments in the layer plane (90°), the weaker in-plane direction",
      },
    },
    ultimate: {
      value: "46.2 MPa",
      basis: "typical",
      ref: { source: "song-2017", at: "Table 4, tension at 90°" },
    },
    thermalExpansion: unsourced("PLA thermal expansion"),
    thermalConductivity: unsourced("PLA thermal conductivity"),
    specificHeat: unsourced("PLA specific heat"),
    notes: [
      printedNote,
      "The source's blocks were printed fully dense with every filament in one direction; ordinary parts with infill and perimeters are weaker.",
    ],
  },
  petg: {
    name: "PETG (FDM printed)",
    family: "Printed plastic",
    aliases: ["PETG", "PET-G", "3D print", "FDM"],
    printed: true,
    elongation: NO_PLASTIC_MODEL,
    E: { value: "2.1 GPa", ref: legacy("Prusament PETG datasheet, tensile modulus, XY") },
    nu: { value: 0.38, ref: legacy("typical value carried over; no datasheet gives it") },
    density: { value: "1.27 g/cm^3", ref: legacy("Prusament PETG datasheet, density") },
    yield: {
      value: "45 MPa",
      basis: "typical",
      ref: legacy("Prusament PETG datasheet, tensile yield strength, XY"),
    },
    ultimate: {
      value: "45 MPa",
      basis: "typical",
      ref: legacy("Prusament PETG datasheet: no separate ultimate is given, so the yield is used"),
    },
    thermalExpansion: unsourced("PETG thermal expansion"),
    thermalConductivity: unsourced("PETG thermal conductivity"),
    specificHeat: unsourced("PETG specific heat"),
    notes: [
      printedNote,
      "Values are a manufacturer's typical figures, not yet checked against a public primary source.",
    ],
  },
  abs: {
    name: "ABS (FDM printed)",
    family: "Printed plastic",
    aliases: ["ABS", "acrylonitrile butadiene styrene", "3D print", "FDM"],
    printed: true,
    elongation: NO_PLASTIC_MODEL,
    E: { value: "2.2 GPa", ref: legacy("typical FDM ABS filament datasheets, XY") },
    nu: { value: 0.35, ref: legacy("typical value carried over; no datasheet gives it") },
    density: { value: "1.04 g/cm^3", ref: legacy("typical FDM ABS filament datasheets, density") },
    yield: {
      value: "40 MPa",
      basis: "typical",
      ref: legacy("typical FDM ABS filament datasheets, XY"),
    },
    ultimate: {
      value: "40 MPa",
      basis: "typical",
      ref: legacy(
        "typical FDM ABS filament datasheets: no separate ultimate given, so the yield is used",
      ),
    },
    thermalExpansion: unsourced("ABS thermal expansion"),
    thermalConductivity: unsourced("ABS thermal conductivity"),
    specificHeat: unsourced("ABS specific heat"),
    notes: [
      printedNote,
      "Values are manufacturers' typical figures, not yet checked against a public primary source.",
    ],
  },
  "nylon-pa12": {
    name: "Nylon PA12 (SLS/MJF printed)",
    family: "Printed plastic",
    aliases: ["PA12", "nylon", "polyamide", "SLS", "MJF", "3D print"],
    printed: true,
    elongation: NO_PLASTIC_MODEL,
    E: { value: "1.7 GPa", ref: legacy("HP MJF PA12 and EOS PA2200 datasheets, XY") },
    nu: { value: 0.39, ref: legacy("typical value carried over; no datasheet gives it") },
    density: { value: "1.01 g/cm^3", ref: legacy("HP MJF PA12 datasheet, density of parts") },
    yield: {
      value: "48 MPa",
      basis: "typical",
      ref: legacy("HP MJF PA12 and EOS PA2200 datasheets, tensile strength, XY"),
    },
    ultimate: {
      value: "48 MPa",
      basis: "typical",
      ref: legacy("HP MJF PA12 and EOS PA2200 datasheets, tensile strength, XY"),
    },
    thermalExpansion: unsourced("PA12 thermal expansion"),
    thermalConductivity: unsourced("PA12 thermal conductivity"),
    specificHeat: unsourced("PA12 specific heat"),
    notes: [
      "Powder-bed parts are weaker in the build (Z) direction. Treat the result as optimistic.",
      "Values are manufacturers' typical figures, not yet checked against a public primary source.",
    ],
  },
} as const satisfies Record<string, MaterialRow>
