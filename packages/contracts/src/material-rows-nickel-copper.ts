import {
  A_BASIS,
  type Cited,
  type MaterialRow,
  READ_OFF,
  cda,
  from70F,
  h5j,
  readAt,
} from "./material-row-kit"
import { copperNu } from "./material-rows"

/** The CDA alloy page's specific heat capacity, quoted at 68 °F. */
const copperHeat = (alloy: string, btu: string): Cited => ({
  value: `${btu} Btu/(lb*F)`,
  ref: cda(alloy, "Physical Properties, specific heat capacity at 68 °F"),
})

/** CDA quotes expansion as a mean from 68 °F. */
const copperReference = (alloy: string): Cited => ({
  value: "68 °F",
  ref: cda(alloy, "Physical Properties: expansion is the mean from 68 °F"),
})

/*
 * Nickel alloy and copper alloy rows added for breadth (spec 50). Nickel alloys are
 * MIL-HDBK-5J allowables, named by alloy number and UNS number: the producers' trade names are
 * search aliases only. Copper alloys are the Copper Development Association's alloy data:
 * standard minimums for the castings, typical values for the wrought tempers.
 */

const TYPICAL = "Strengths are typical values."
const CAST_BRONZE_NOTE =
  "Castings vary: the standard's minimums are for test bars, not for every section of a casting."

export const NICKEL_COPPER_ROWS = {
  "nickel-718": {
    name: "Nickel alloy 718 (UNS N07718, aged)",
    family: "Nickel alloy",
    aliases: ["718", "alloy 718", "N07718", "Inconel 718", "IN718", "superalloy"],
    printed: false,
    elongation: {
      percent: 12,
      basis: "minimum",
      ref: h5j(
        "Table 6.3.5.0(b), p. 6-52, AMS 5596 sheet 0.010-0.187 in., solution treated and aged, S-basis, LT, e",
      ),
    },
    plastic: {
      n: 21,
      yield: "177 ksi",
      yieldFrom: "read",
      upTo: 0.0039,
      curve: "L and LT tension, solution treated and aged sheet 0.010-0.250 in. (AMS 5596)",
      ref: h5j("Figure 6.3.5.1.6(a), p. 6-58"),
    },
    E: { value: "29.4 Msi", ref: h5j("Table 6.3.5.0(b), p. 6-52") },
    nu: { value: 0.29, ref: h5j("Table 6.3.5.0(b), p. 6-52") },
    density: { value: "0.297 lb/in^3", ref: h5j("Table 6.3.5.0(b), p. 6-52") },
    yield: {
      value: "145 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 6.3.5.0(b), p. 6-52, AMS 5596 sheet 0.010-0.187 in., solution treated and aged, A-basis, L",
      ),
    },
    ultimate: {
      value: "180 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 6.3.5.0(b), p. 6-52, AMS 5596 sheet 0.010-0.187 in., solution treated and aged, A-basis",
      ),
    },
    thermalExpansion: { value: "6.9e-6 /F", ref: h5j(`Figure 6.3.5.0, p. 6-51, ${READ_OFF}`) },
    thermalConductivity: {
      value: "6.6 Btu/hr/ft/F",
      ref: h5j(`Figure 6.3.5.0, p. 6-51, ${READ_OFF}`),
    },
    specificHeat: { value: "0.100 Btu/(lb*F)", ref: h5j(`Figure 6.3.5.0, p. 6-51, C ${READ_OFF}`) },
    thermalReference: from70F("Figure 6.3.5.0, p. 6-51"),
    notes: [A_BASIS, "Yield is the lower L column (LT is 147 ksi)."],
  },
  "nickel-625": {
    name: "Nickel alloy 625 (UNS N06625, annealed)",
    family: "Nickel alloy",
    aliases: ["625", "alloy 625", "N06625", "Inconel 625", "IN625", "superalloy"],
    printed: false,
    elongation: {
      percent: 30,
      basis: "minimum",
      ref: h5j("Table 6.3.3.0(c), p. 6-36, AMS 5666 annealed bar 0.500-3.999 in., S-basis, L, e"),
    },
    plastic: {
      n: 25,
      yield: "66.5 ksi",
      yieldFrom: "read",
      upTo: 0.0039,
      curve: "ST-tension, annealed bar 0.500-4.000 in.",
      ref: h5j("Figure 6.3.3.1.6(c), p. 6-40"),
    },
    E: { value: "29.8 Msi", ref: h5j("Table 6.3.3.0(c), p. 6-36") },
    nu: { value: 0.28, ref: h5j("Table 6.3.3.0(c), p. 6-36") },
    density: { value: "0.305 lb/in^3", ref: h5j("Table 6.3.3.0(c), p. 6-36") },
    yield: {
      value: "60 ksi",
      basis: "minimum",
      ref: h5j("Table 6.3.3.0(c), p. 6-36, AMS 5666 annealed bar 0.500-3.999 in., S-basis, L"),
    },
    ultimate: {
      value: "120 ksi",
      basis: "minimum",
      ref: h5j("Table 6.3.3.0(c), p. 6-36, AMS 5666 annealed bar 0.500-3.999 in., S-basis, L"),
    },
    thermalExpansion: {
      value: "7.1e-6 /F",
      ref: h5j(`Figure 6.3.3.0, p. 6-34, ${readAt("200 °F")}`),
    },
    thermalConductivity: {
      value: "5.7 Btu/hr/ft/F",
      ref: h5j(`Figure 6.3.3.0, p. 6-34, ${READ_OFF}`),
    },
    specificHeat: { value: "0.097 Btu/(lb*F)", ref: h5j(`Figure 6.3.3.0, p. 6-34, C ${READ_OFF}`) },
    thermalReference: from70F("Figure 6.3.3.0, p. 6-34"),
    notes: [
      A_BASIS,
      "Annealed sheet is a little lower: A-basis 53-57 ksi yield, depending on gauge (Table 6.3.3.0(b)).",
    ],
  },
  "nickel-x750": {
    name: "Nickel alloy X-750 (UNS N07750, aged)",
    family: "Nickel alloy",
    aliases: ["X-750", "X750", "alloy X-750", "N07750", "Inconel X-750", "superalloy"],
    printed: false,
    elongation: {
      percent: 20,
      basis: "minimum",
      ref: h5j(
        "Table 6.3.6.0(b), p. 6-78, AMS 5667 bars and forgings under 4.000 in., equalized and aged, L, e",
      ),
    },
    E: { value: "30.6 Msi", ref: h5j("Table 6.3.6.0(b), p. 6-78") },
    nu: { value: 0.3, ref: h5j("Table 6.3.6.0(b), p. 6-78") },
    density: { value: "0.298 lb/in^3", ref: h5j("Table 6.3.6.0(b), p. 6-78") },
    yield: {
      value: "105 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 6.3.6.0(b), p. 6-78, AMS 5667 bars and forgings under 4.000 in., equalized and aged, S-basis",
      ),
    },
    ultimate: {
      value: "165 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 6.3.6.0(b), p. 6-78, AMS 5667 bars and forgings under 4.000 in., equalized and aged, S-basis",
      ),
    },
    thermalExpansion: { value: "7.0e-6 /F", ref: h5j(`Figure 6.3.6.0, p. 6-79, ${READ_OFF}`) },
    thermalConductivity: {
      value: "6.8 Btu/hr/ft/F",
      ref: h5j(`Figure 6.3.6.0, p. 6-79, ${READ_OFF}`),
    },
    specificHeat: { value: "0.104 Btu/(lb*F)", ref: h5j(`Figure 6.3.6.0, p. 6-79, C ${READ_OFF}`) },
    thermalReference: from70F("Figure 6.3.6.0, p. 6-79"),
    notes: [A_BASIS],
  },
  "bronze-c93200": {
    name: "Bearing bronze C93200 (continuous cast)",
    family: "Copper alloy",
    aliases: ["C932", "C93200", "SAE 660", "bearing bronze", "leaded tin bronze", "bushing"],
    printed: false,
    elongation: {
      percent: 10,
      basis: "minimum",
      ref: cda(
        "C93200",
        "Mechanical Properties, as continuous cast M07, elongation, minimum for the standard",
      ),
    },
    E: { value: "14500 ksi", ref: cda("C93200", "Physical Properties") },
    nu: {
      ...copperNu("C51000", 16000, 6000),
      ref: cda(
        "C51000",
        "Physical Properties: the tin bronze C51000's E / 2G - 1 (E = 16000 ksi, G = 6000 ksi); the C93200 page gives no shear modulus",
      ),
    },
    density: { value: "0.322 lb/in^3", ref: cda("C93200", "Physical Properties") },
    yield: {
      value: "20 ksi",
      basis: "minimum",
      ref: cda(
        "C93200",
        "Mechanical Properties, as continuous cast M07, YS at 0.5% extension, minimum for the standard",
      ),
    },
    ultimate: {
      value: "35 ksi",
      basis: "minimum",
      ref: cda("C93200", "Mechanical Properties, as continuous cast M07, minimum for the standard"),
    },
    thermalExpansion: { value: "10e-6 /F", ref: cda("C93200", "Physical Properties, 68-212 °F") },
    thermalConductivity: {
      value: "33.6 Btu/hr/ft/F",
      ref: cda("C93200", "Physical Properties, at 68 °F"),
    },
    specificHeat: copperHeat("C93200", "0.09"),
    thermalReference: copperReference("C93200"),
    notes: [
      "Strengths are the standard's minimums. Sand castings are lower: 14 ksi yield, 30 ksi ultimate.",
      "Poisson's ratio is the tin bronze C51000's, derived from its moduli.",
      CAST_BRONZE_NOTE,
    ],
  },
  "bronze-c95400": {
    name: "Aluminium bronze C95400 (sand cast)",
    family: "Copper alloy",
    aliases: ["C954", "C95400", "aluminum bronze", "aluminium bronze", "cast bronze"],
    printed: false,
    elongation: {
      percent: 12,
      basis: "minimum",
      ref: cda(
        "C95400",
        "Mechanical Properties, as sand cast M01, elongation, minimum for the standard",
      ),
    },
    E: { value: "15500 ksi", ref: cda("C95400", "Physical Properties") },
    nu: {
      ...copperNu("C63000", 17500, 6400),
      ref: cda(
        "C63000",
        "Physical Properties: the aluminium bronze C63000's E / 2G - 1 (E = 17500 ksi, G = 6400 ksi); the C95400 page gives no shear modulus",
      ),
    },
    density: { value: "0.269 lb/in^3", ref: cda("C95400", "Physical Properties") },
    yield: {
      value: "30 ksi",
      basis: "minimum",
      ref: cda(
        "C95400",
        "Mechanical Properties, as sand cast M01, YS at 0.5% extension, minimum for the standard",
      ),
    },
    ultimate: {
      value: "75 ksi",
      basis: "minimum",
      ref: cda("C95400", "Mechanical Properties, as sand cast M01, minimum for the standard"),
    },
    thermalExpansion: {
      value: "9e-6 /F",
      ref: cda("C95400", "Physical Properties, mean over 68-572 °F (the only range given)"),
    },
    thermalConductivity: {
      value: "33.9 Btu/hr/ft/F",
      ref: cda("C95400", "Physical Properties, at 68 °F"),
    },
    specificHeat: copperHeat("C95400", "0.1"),
    thermalReference: copperReference("C95400"),
    notes: [
      "Strengths are the standard's minimums. Heat treated (TQ50) castings have a 90 ksi minimum ultimate.",
      "Poisson's ratio is the wrought aluminium bronze C63000's, derived from its moduli.",
      CAST_BRONZE_NOTE,
    ],
  },
  "bronze-c51000-h04": {
    name: "Phosphor bronze C51000 (hard H04 strip)",
    family: "Copper alloy",
    aliases: ["C510", "C51000", "phosphor bronze", "spring bronze"],
    printed: false,
    elongation: {
      percent: 7,
      basis: "typical",
      ref: cda("C51000", "Mechanical Properties, flat products, hard H04, 0.04 in., elongation"),
    },
    E: { value: "16000 ksi", ref: cda("C51000", "Physical Properties") },
    nu: copperNu("C51000", 16000, 6000),
    density: { value: "0.320 lb/in^3", ref: cda("C51000", "Physical Properties") },
    yield: {
      value: "80 ksi",
      basis: "typical",
      ref: cda(
        "C51000",
        "Mechanical Properties, flat products, hard H04, 0.04 in., YS at 0.2% offset",
      ),
    },
    ultimate: {
      value: "84 ksi",
      basis: "typical",
      ref: cda("C51000", "Mechanical Properties, flat products, hard H04, 0.04 in."),
    },
    thermalExpansion: {
      value: "9.9e-6 /F",
      ref: cda("C51000", "Physical Properties, mean over 68-572 °F (the only range given)"),
    },
    thermalConductivity: {
      value: "40 Btu/hr/ft/F",
      ref: cda("C51000", "Physical Properties, at 68 °F"),
    },
    specificHeat: copperHeat("C51000", "0.09"),
    thermalReference: copperReference("C51000"),
    notes: [TYPICAL, "Annealed strip yields at about 20 ksi."],
  },
  "bronze-c63000-hr50": {
    name: "Nickel aluminium bronze C63000 (drawn HR50 rod)",
    family: "Copper alloy",
    aliases: ["C630", "C63000", "nickel aluminum bronze", "NAB", "aluminium bronze"],
    printed: false,
    elongation: {
      percent: 15,
      basis: "typical",
      ref: cda(
        "C63000",
        "Mechanical Properties, rod, drawn and stress relieved HR50, 1 in., elongation",
      ),
    },
    E: { value: "17500 ksi", ref: cda("C63000", "Physical Properties") },
    nu: copperNu("C63000", 17500, 6400),
    density: { value: "0.274 lb/in^3", ref: cda("C63000", "Physical Properties") },
    yield: {
      value: "75 ksi",
      basis: "typical",
      ref: cda(
        "C63000",
        "Mechanical Properties, rod, drawn and stress relieved HR50, 1 in., YS at 0.5% extension",
      ),
    },
    ultimate: {
      value: "118 ksi",
      basis: "typical",
      ref: cda("C63000", "Mechanical Properties, rod, drawn and stress relieved HR50, 1 in."),
    },
    thermalExpansion: {
      value: "9e-6 /F",
      ref: cda("C63000", "Physical Properties, mean over 68-572 °F (the only range given)"),
    },
    thermalConductivity: {
      value: "22.6 Btu/hr/ft/F",
      ref: cda("C63000", "Physical Properties, at 68 °F"),
    },
    specificHeat: copperHeat("C63000", "0.09"),
    thermalReference: copperReference("C63000"),
    notes: [TYPICAL, "Larger rod is weaker: 3 in. HR50 rod yields at about 62 ksi."],
  },
  "bronze-c65500-h04": {
    name: "Silicon bronze C65500 (hard H04 rod)",
    family: "Copper alloy",
    aliases: ["C655", "C65500", "silicon bronze", "high silicon bronze"],
    printed: false,
    elongation: {
      percent: 22,
      basis: "typical",
      ref: cda("C65500", "Mechanical Properties, rod, hard H04, 1 in., elongation"),
    },
    E: { value: "15000 ksi", ref: cda("C65500", "Physical Properties") },
    nu: copperNu("C65500", 15000, 5600),
    density: { value: "0.308 lb/in^3", ref: cda("C65500", "Physical Properties") },
    yield: {
      value: "55 ksi",
      basis: "typical",
      ref: cda("C65500", "Mechanical Properties, rod, hard H04, 1 in., YS at 0.5% extension"),
    },
    ultimate: {
      value: "92 ksi",
      basis: "typical",
      ref: cda("C65500", "Mechanical Properties, rod, hard H04, 1 in."),
    },
    thermalExpansion: {
      value: "10e-6 /F",
      ref: cda("C65500", "Physical Properties, mean over 68-572 °F (the only range given)"),
    },
    thermalConductivity: {
      value: "21 Btu/hr/ft/F",
      ref: cda("C65500", "Physical Properties, at 68 °F"),
    },
    specificHeat: copperHeat("C65500", "0.09"),
    thermalReference: copperReference("C65500"),
    notes: [TYPICAL, "Annealed rod yields at about 22 ksi."],
  },
} as const satisfies Record<string, MaterialRow>
