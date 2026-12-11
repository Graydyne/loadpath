import {
  A_BASIS,
  ASTM_BASIS,
  G2_BASIS,
  type MaterialRow,
  READ_OFF,
  type Ref,
  from70F,
  h5j,
  notInHandbook,
  readAt,
  shigley,
} from "./material-row-kit"
import { CARBON_STEEL_NOTE, carbonSteel, lowAlloySteel } from "./material-rows"

/*
 * Steel and stainless steel rows added for breadth (spec 50): MIL-HDBK-5J allowables, the
 * minimums ASTM specifications set, Shigley's table of ASTM bar minimums, and suppliers'
 * datasheets for the two stainless grades the handbook does not cover.
 */

const ra410 = (at: string): Ref => ({ source: "rolled-alloys-410", at })
const ra2205 = (at: string): Ref => ({ source: "rolled-alloys-2205", at })

/** E, ν and density of the high-strength low-alloy steels, from the table that lists them. */
const highStrengthSteel = {
  E: { value: "29.0 Msi", ref: h5j("Table 2.3.1.0(f1), p. 2-22") },
  nu: { value: 0.32, ref: h5j("Table 2.3.1.0(f1), p. 2-22") },
  density: { value: "0.283 lb/in^3", ref: h5j("Table 2.3.1.0(f1), p. 2-22") },
  thermalExpansion: {
    value: "6.5e-6 /F",
    ref: h5j(
      `Figure 2.3.1.0, p. 2-26, α (4340) ${READ_OFF}; the handbook plots 4130 and 4340 only`,
    ),
  },
  thermalConductivity: {
    value: "20 Btu/hr/ft/F",
    ref: h5j(
      `Figure 2.3.1.0, p. 2-26, K (4340) ${READ_OFF}; the handbook plots 4130 and 4340 only`,
    ),
  },
  specificHeat: lowAlloySteel.specificHeat,
  thermalReference: lowAlloySteel.thermalReference,
} as const

const HIGH_STRENGTH_NOTE =
  "Thermal values are the handbook's 4340 curves; it plots 4130 and 4340 only. Steels this strong are notch-sensitive and prone to hydrogen embrittlement."

export const STEEL_ROWS = {
  "steel-1020-hr": {
    name: "Steel AISI 1020 (hot rolled)",
    family: "Steel",
    aliases: ["1020", "C1020", "mild steel", "low carbon steel", "hot rolled"],
    printed: false,
    elongation: {
      percent: 25,
      basis: "minimum",
      ref: shigley("Table A-20, 1020 HR, elongation in 2 in."),
    },
    ...carbonSteel,
    yield: { value: "210 MPa", basis: "minimum", ref: shigley("Table A-20, 1020 HR") },
    ultimate: { value: "380 MPa", basis: "minimum", ref: shigley("Table A-20, 1020 HR") },
    notes: [
      "Strengths are the ASTM minimums Shigley tabulates for hot-rolled bar.",
      CARBON_STEEL_NOTE,
    ],
  },
  "steel-1045-hr": {
    name: "Steel AISI 1045 (hot rolled)",
    family: "Steel",
    aliases: ["1045", "C1045", "medium carbon steel", "hot rolled"],
    printed: false,
    elongation: {
      percent: 16,
      basis: "minimum",
      ref: shigley("Table A-20, 1045 HR, elongation in 2 in."),
    },
    ...carbonSteel,
    yield: { value: "310 MPa", basis: "minimum", ref: shigley("Table A-20, 1045 HR") },
    ultimate: { value: "570 MPa", basis: "minimum", ref: shigley("Table A-20, 1045 HR") },
    notes: [
      "Strengths are the ASTM minimums Shigley tabulates for hot-rolled bar.",
      CARBON_STEEL_NOTE,
    ],
  },
  "steel-1045-cd": {
    name: "Steel AISI 1045 (cold drawn)",
    family: "Steel",
    aliases: ["1045", "C1045", "medium carbon steel", "bright bar", "shafting"],
    printed: false,
    elongation: {
      percent: 12,
      basis: "minimum",
      ref: shigley("Table A-20, 1045 CD, elongation in 2 in."),
    },
    ...carbonSteel,
    yield: { value: "530 MPa", basis: "minimum", ref: shigley("Table A-20, 1045 CD") },
    ultimate: { value: "630 MPa", basis: "minimum", ref: shigley("Table A-20, 1045 CD") },
    notes: [
      "Strengths are the ASTM minimums Shigley tabulates for cold-drawn bar.",
      CARBON_STEEL_NOTE,
    ],
  },
  "steel-a572-50": {
    name: "Steel ASTM A572 grade 50",
    family: "Steel",
    aliases: ["A572", "grade 50", "HSLA", "structural steel", "S355"],
    printed: false,
    elongation: {
      percent: 18,
      basis: "minimum",
      ref: { source: "astm-a572", at: "tensile requirements, grade 50, elongation in 8 in." },
    },
    ...carbonSteel,
    yield: {
      value: "50 ksi",
      basis: "minimum",
      ref: { source: "astm-a572", at: "tensile requirements, grade 50, minimum yield point" },
    },
    ultimate: {
      value: "65 ksi",
      basis: "minimum",
      ref: { source: "astm-a572", at: "tensile requirements, grade 50, minimum tensile strength" },
    },
    notes: [ASTM_BASIS, CARBON_STEEL_NOTE],
  },
  "steel-a992": {
    name: "Steel ASTM A992 (wide-flange shapes)",
    family: "Steel",
    aliases: ["A992", "wide flange", "W shape", "I-beam", "structural steel"],
    printed: false,
    elongation: {
      percent: 18,
      basis: "minimum",
      ref: { source: "astm-a992", at: "Table 2, tensile requirements, elongation in 8 in." },
    },
    ...carbonSteel,
    yield: {
      value: "50 ksi",
      basis: "minimum",
      ref: { source: "astm-a992", at: "tensile requirements, minimum yield point" },
    },
    ultimate: {
      value: "65 ksi",
      basis: "minimum",
      ref: { source: "astm-a992", at: "tensile requirements, minimum tensile strength" },
    },
    notes: [ASTM_BASIS, "The standard also caps yield at 65 ksi.", CARBON_STEEL_NOTE],
  },
  "steel-a500-b": {
    name: "Steel ASTM A500 grade B (square and rectangular tube)",
    family: "Steel",
    aliases: ["A500", "grade B", "HSS", "box section", "square tube", "rectangular tube"],
    printed: false,
    elongation: {
      value: null,
      why: "ASTM A500 ties grade B's minimum elongation to wall thickness, and the limits differ between editions; not confirmed for A500-18, so left out rather than guessed.",
    },
    ...carbonSteel,
    yield: {
      value: "46 ksi",
      basis: "minimum",
      ref: {
        source: "astm-a500",
        at: "tensile requirements for shaped structural tubing, grade B",
      },
    },
    ultimate: {
      value: "58 ksi",
      basis: "minimum",
      ref: {
        source: "astm-a500",
        at: "tensile requirements for shaped structural tubing, grade B",
      },
    },
    notes: [ASTM_BASIS, CARBON_STEEL_NOTE],
  },
  "steel-4340-180": {
    name: "Steel AISI 4340 (quenched and tempered, 180 ksi)",
    family: "Steel",
    aliases: ["4340", "alloy steel", "NiCrMo"],
    printed: false,
    elongation: {
      percent: 3,
      basis: "minimum",
      ref: h5j(
        "Table 2.3.1.0(e), p. 2-21 (referred to by Table 2.3.1.0(g2)), Ftu = 180 ksi, sheet under 0.032 in., the lowest wrought form, elongation in 2 in.",
      ),
    },
    ...lowAlloySteel,
    yield: {
      value: "163 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 2.3.1.0(g2), p. 2-25, quenched and tempered to Ftu = 180 ksi (footnote d: no statistical or specification basis)",
      ),
    },
    ultimate: {
      value: "180 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 2.3.1.0(g2), p. 2-25, quenched and tempered to Ftu = 180 ksi (footnote d: no statistical or specification basis)",
      ),
    },
    thermalConductivity: {
      value: "20 Btu/hr/ft/F",
      ref: h5j(`Figure 2.3.1.0, p. 2-26, K (4340) ${READ_OFF}`),
    },
    notes: [
      G2_BASIS,
      "Values apply only where the part hardens through: up to 1.70 in. thick quenched in molten salt, 2.50 in. in oil, 3.50 in. in water (Table 2.3.1.0(g2), footnote b).",
    ],
  },
  "steel-300m": {
    name: "Steel 300M (quenched and tempered, 270 ksi)",
    family: "Steel",
    aliases: ["300M", "4340M", "landing gear steel", "ultra high strength"],
    printed: false,
    elongation: {
      percent: 8,
      basis: "minimum",
      ref: h5j("Table 2.3.1.0(f1), p. 2-22, 0.40C 300M (AMS 6417), S-basis, L, e"),
    },
    ...highStrengthSteel,
    yield: {
      value: "220 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 2.3.1.0(f1), p. 2-22, 0.40C 300M (AMS 6417) bar, forging and tubing, S-basis",
      ),
    },
    ultimate: {
      value: "270 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 2.3.1.0(f1), p. 2-22, 0.40C 300M (AMS 6417) bar, forging and tubing, S-basis",
      ),
    },
    notes: [
      A_BASIS,
      "Design values hold only where the stated strength is confirmed by quality-control testing (footnote b).",
      HIGH_STRENGTH_NOTE,
    ],
  },
  "steel-d6ac": {
    name: "Steel D6AC (quenched and tempered, 220 ksi)",
    family: "Steel",
    aliases: ["D6AC", "D6", "rocket motor case steel", "ultra high strength"],
    printed: false,
    elongation: {
      percent: 9,
      basis: "minimum",
      ref: h5j("Table 2.3.1.0(f1), p. 2-22, D6AC (AMS 6431), S-basis, LT, e"),
    },
    ...highStrengthSteel,
    yield: {
      value: "190 ksi",
      basis: "minimum",
      ref: h5j("Table 2.3.1.0(f1), p. 2-22, D6AC (AMS 6431) bar, forging and tubing, S-basis"),
    },
    ultimate: {
      value: "220 ksi",
      basis: "minimum",
      ref: h5j("Table 2.3.1.0(f1), p. 2-22, D6AC (AMS 6431) bar, forging and tubing, S-basis"),
    },
    notes: [
      A_BASIS,
      "Design values hold only where the stated strength is confirmed by quality-control testing (footnote b).",
      HIGH_STRENGTH_NOTE,
    ],
  },
  "steel-maraging-250": {
    name: "Maraging steel 250 (aged at 900 °F)",
    family: "Steel",
    aliases: ["maraging", "18Ni 250", "C250", "grade 250"],
    printed: false,
    elongation: {
      percent: 4,
      basis: "minimum",
      ref: h5j("Table 2.5.1.0(b), p. 2-94, bar under 4.000 in., maraged at 900 °F, S-basis, T, e"),
    },
    plastic: {
      n: 26,
      yield: "258 ksi",
      yieldFrom: "read",
      upTo: 0.004,
      curve: "L-tension at room temperature, bar",
      ref: h5j("Figure 2.5.1.1.6(a), p. 2-100"),
    },
    E: { value: "26.5 Msi", ref: h5j("Table 2.5.1.0(b), p. 2-94") },
    nu: { value: 0.31, ref: h5j("Table 2.5.1.0(b), p. 2-94") },
    density: { value: "0.286 lb/in^3", ref: h5j("Table 2.5.1.0(b), p. 2-94") },
    yield: {
      value: "250 ksi",
      basis: "minimum",
      ref: h5j("Table 2.5.1.0(b), p. 2-94, bar under 4.000 in., maraged at 900 °F, S-basis"),
    },
    ultimate: {
      value: "255 ksi",
      basis: "minimum",
      ref: h5j("Table 2.5.1.0(b), p. 2-94, bar under 4.000 in., maraged at 900 °F, S-basis"),
    },
    thermalExpansion: {
      value: "4.9e-6 /F",
      ref: h5j(`Figure 2.5.1.0, p. 2-96, α (250) ${READ_OFF}`),
    },
    thermalConductivity: {
      value: "14.3 Btu/hr/ft/F",
      ref: h5j(`Figure 2.5.1.0, p. 2-96, K (250 and 280) ${READ_OFF}`),
    },
    // The figure's C curve reads 0.086 Btu/(lb·°F) at 70 °F, about 20% below every other steel's;
    // a reading off a printed graph that far out stays out until a second source agrees.
    specificHeat: {
      value: null,
      why: "MIL-HDBK-5J Figure 2.5.1.0 (p. 2-96) reads about 20% below every other steel at 70 °F; left out until a second public source confirms it.",
    },
    thermalReference: from70F("Figure 2.5.1.0, p. 2-96"),
    notes: [
      A_BASIS,
      "Its modulus is about 10% below other steels'; the thermal values are read from closely spaced curves.",
    ],
  },
  "stainless-410": {
    name: "Stainless steel 410 (annealed)",
    family: "Stainless steel",
    aliases: ["410", "S41000", "martensitic stainless", "12% chromium"],
    printed: false,
    elongation: {
      percent: 20,
      basis: "minimum",
      ref: {
        source: "rolled-alloys-410",
        at: "Mechanical Properties panel, ASTM A240 annealed minimum, elongation",
      },
    },
    E: { value: "29e6 psi", ref: ra410("Physical Properties, modulus of elasticity at 68 °F") },
    nu: { value: 0.28, ref: ra410("Physical Properties, Poisson ratio") },
    density: { value: "0.28 lb/in^3", ref: ra410("Physical Properties, density") },
    yield: {
      value: "30 ksi",
      basis: "minimum",
      ref: ra410("Mechanical Properties, specification A240, annealed, 0.2% yield strength"),
    },
    ultimate: {
      value: "65 ksi",
      basis: "minimum",
      ref: ra410("Mechanical Properties, specification A240, annealed, ultimate tensile strength"),
    },
    thermalExpansion: {
      value: "5.5e-6 /F",
      ref: ra410("Physical Properties, mean over 68-212 °F"),
    },
    thermalConductivity: {
      value: "14.4 Btu/hr/ft/F",
      ref: ra410("Physical Properties, at 212 °F, the only temperature given"),
    },
    specificHeat: {
      value: "0.11 Btu/(lb*F)",
      ref: {
        source: "upmet-410",
        at: "Physical Properties of 410, specific heat (no temperature stated)",
      },
    },
    thermalReference: {
      value: "68 °F",
      ref: ra410("Physical Properties: expansion is the mean over 68-212 °F"),
    },
    notes: [
      "Strengths are the ASTM A240 annealed minimums the supplier quotes. Hardened and tempered 410 is far stronger; use a custom material for it.",
    ],
  },
  "stainless-2205": {
    name: "Duplex stainless steel 2205",
    family: "Stainless steel",
    aliases: ["2205", "duplex", "S32205", "1.4462"],
    printed: false,
    elongation: {
      percent: 25,
      basis: "minimum",
      ref: {
        source: "rolled-alloys-2205",
        at: "Mechanical Properties panel, ASTM A240 minimum, elongation",
      },
    },
    E: { value: "29e6 psi", ref: ra2205("Physical Properties, modulus of elasticity at 68 °F") },
    nu: { value: 0.3, ref: ra2205("Physical Properties, Poisson ratio") },
    density: { value: "0.283 lb/in^3", ref: ra2205("Physical Properties, density") },
    yield: {
      value: "65 ksi",
      basis: "minimum",
      ref: ra2205("Mechanical Properties, specification A240, 0.2% yield strength"),
    },
    ultimate: {
      value: "95 ksi",
      basis: "minimum",
      ref: ra2205("Mechanical Properties, specification A240, ultimate tensile strength"),
    },
    thermalExpansion: {
      value: "7.2e-6 /F",
      ref: ra2205("Physical Properties, mean over 68-212 °F"),
    },
    thermalConductivity: {
      value: "8.4 Btu/hr/ft/F",
      ref: ra2205("Physical Properties, at 212 °F, the only temperature given"),
    },
    specificHeat: {
      value: "480 J/(kg*K)",
      ref: {
        source: "alleima-saf-2205",
        at: "Physical properties, specific heat capacity at 20 °C (another producer's 2205, same UNS grades)",
      },
    },
    thermalReference: {
      value: "68 °F",
      ref: ra2205("Physical Properties: expansion is the mean over 68-212 °F"),
    },
    notes: ["Strengths are the ASTM A240 minimums the supplier quotes."],
  },
  "stainless-15-5-h1025": {
    name: "Stainless steel 15-5 (UNS S15500, H1025)",
    family: "Stainless steel",
    aliases: ["15-5", "15-5PH", "15-5 PH", "XM-12", "S15500", "precipitation hardening"],
    printed: false,
    elongation: {
      percent: 8,
      basis: "minimum",
      ref: h5j("Table 2.6.7.0(b), p. 2-169, H1025 bar up to 12 in., S-basis, T, e"),
    },
    plastic: {
      n: 24,
      yield: "165 ksi",
      yieldFrom: "read",
      upTo: 0.0049,
      curve: "L-tension, H1025 bar 1.000-1.250 in.",
      ref: h5j("Figure 2.6.7.1.6(a), p. 2-175"),
    },
    E: { value: "28.5 Msi", ref: h5j("Table 2.6.7.0(b), p. 2-169") },
    nu: { value: 0.27, ref: h5j("Table 2.6.7.0(b), p. 2-169") },
    density: { value: "0.283 lb/in^3", ref: h5j("Table 2.6.7.0(b), p. 2-169") },
    yield: {
      value: "145 ksi",
      basis: "minimum",
      ref: h5j("Table 2.6.7.0(b), p. 2-169, H1025 bar up to 12 in., S-basis"),
    },
    ultimate: {
      value: "155 ksi",
      basis: "minimum",
      ref: h5j("Table 2.6.7.0(b), p. 2-169, H1025 bar up to 12 in., S-basis"),
    },
    thermalExpansion: notInHandbook(
      "Figure 2.6.7.0 plots expansion for H900, H1075 and H1150 only",
    ),
    thermalConductivity: notInHandbook("Figure 2.6.7.0 plots conductivity for H900 only"),
    specificHeat: notInHandbook(
      "Table 2.6.7.0(b) leaves C blank and Figure 2.6.7.0 does not plot it",
    ),
    notes: [A_BASIS],
  },
  "stainless-13-8-h1000": {
    name: "Stainless steel 13-8 (UNS S13800, H1000)",
    family: "Stainless steel",
    aliases: ["13-8", "PH13-8Mo", "13-8Mo", "XM-13", "S13800", "precipitation hardening"],
    printed: false,
    elongation: {
      percent: 10,
      basis: "minimum",
      ref: h5j("Table 2.6.6.0(b), p. 2-158, H1000 bar under 8.0 in., S-basis, L and T, e"),
    },
    plastic: {
      n: 17,
      yield: "208.3 ksi",
      yieldFrom: "read",
      upTo: 0.0043,
      curve: "L-tension, H1000 bar 0.750-2.000 in.",
      ref: h5j("Figure 2.6.6.1.6(a), p. 2-162"),
    },
    E: { value: "28.3 Msi", ref: h5j("Table 2.6.6.0(b), p. 2-158") },
    nu: { value: 0.28, ref: h5j("Table 2.6.6.0(b), p. 2-158") },
    density: { value: "0.279 lb/in^3", ref: h5j("Table 2.6.6.0(b), p. 2-158") },
    yield: {
      value: "190 ksi",
      basis: "minimum",
      ref: h5j("Table 2.6.6.0(b), p. 2-158, H1000 bar under 8.0 in., S-basis (footnote b)"),
    },
    ultimate: {
      value: "201 ksi",
      basis: "minimum",
      ref: h5j("Table 2.6.6.0(b), p. 2-158, H1000 bar under 8.0 in., A-basis"),
    },
    thermalExpansion: {
      value: "5.8e-6 /F",
      ref: h5j(`Figure 2.6.6.0, p. 2-160, ${readAt("200 °F")}`),
    },
    thermalConductivity: {
      value: "8.1 Btu/hr/ft/F",
      ref: h5j(`Figure 2.6.6.0, p. 2-160, ${readAt("220 °F")}`),
    },
    specificHeat: {
      value: "0.11 Btu/(lb*F)",
      ref: h5j("Table 2.6.6.0(b), p. 2-158, mean over 32-212 °F, marked estimated"),
    },
    thermalReference: from70F("Figure 2.6.6.0, p. 2-160"),
    notes: [A_BASIS, "Its conductivity rises steeply with temperature; the value is at 220 °F."],
  },
  "stainless-a286": {
    name: "Stainless steel A-286 (UNS S66286, aged)",
    family: "Stainless steel",
    aliases: ["A-286", "A286", "S66286", "iron-base superalloy", "heat resistant"],
    printed: false,
    elongation: {
      percent: 12,
      basis: "minimum",
      ref: h5j(
        "Table 6.2.1.0(b), p. 6-6, AMS 5737 bar up to 2.499 in., solution treated and aged, S-basis, L, e",
      ),
    },
    E: { value: "29.1 Msi", ref: h5j("Table 6.2.1.0(b), p. 6-6") },
    nu: { value: 0.31, ref: h5j("Table 6.2.1.0(b), p. 6-6") },
    density: { value: "0.287 lb/in^3", ref: h5j("Table 6.2.1.0(b), p. 6-6") },
    yield: {
      value: "95 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 6.2.1.0(b), p. 6-6, AMS 5737 bar up to 2.499 in., solution treated and aged, S-basis, L",
      ),
    },
    ultimate: {
      value: "140 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 6.2.1.0(b), p. 6-6, AMS 5737 bar up to 2.499 in., solution treated and aged, S-basis, L",
      ),
    },
    thermalExpansion: { value: "9.0e-6 /F", ref: h5j(`Figure 6.2.1.0, p. 6-5, ${READ_OFF}`) },
    thermalConductivity: {
      value: "7.1 Btu/hr/ft/F",
      ref: h5j(`Figure 6.2.1.0, p. 6-5, ${READ_OFF}`),
    },
    specificHeat: { value: "0.110 Btu/(lb*F)", ref: h5j(`Figure 6.2.1.0, p. 6-5, C ${READ_OFF}`) },
    thermalReference: from70F("Figure 6.2.1.0, p. 6-5"),
    notes: [
      A_BASIS,
      "Bar solution treated at 1800 °F (AMS 5732) is weaker: 85 ksi yield, 130 ksi ultimate.",
    ],
  },
} as const satisfies Record<string, MaterialRow>
