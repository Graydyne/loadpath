import {
  A_BASIS,
  CASTING_NOTE,
  type MaterialRow,
  READ_OFF,
  from70F,
  h5j,
  magnesiumCompression,
  notInHandbook,
  readAt,
  shigley,
} from "./material-row-kit"
import { al6061, al7075, ti64 } from "./material-rows"

// MIL-HDBK-5J's S-N figures for 7075 (3.7.6.1.8) are of T6 specimens: an overaged temper takes
// 7075's physical values but not its fatigue curve.
const { fatigue: _t6Curve, ...al7075Physical } = al7075

/*
 * Aluminium, magnesium and titanium rows added for breadth (spec 50). Every value is a
 * MIL-HDBK-5J design allowable unless its reference says otherwise. Where the L and LT columns
 * differ, the row takes the lower; the reference names the column.
 */

const al2014 = {
  E: { value: "10.5 Msi", ref: h5j("Table 3.2.1.0(b1), p. 3-28, T6 sheet") },
  nu: { value: 0.33, ref: h5j("Table 3.2.1.0(b1), p. 3-28") },
  density: { value: "0.101 lb/in^3", ref: h5j("Table 3.2.1.0(b1), p. 3-28") },
  thermalExpansion: { value: "12.5e-6 /F", ref: h5j(`Figure 3.2.1.0, p. 3-37, ${READ_OFF}`) },
  thermalConductivity: {
    value: "90 Btu/hr/ft/F",
    ref: h5j(`Figure 3.2.1.0, p. 3-37, K (T6) ${READ_OFF}`),
  },
  specificHeat: { value: "0.206 Btu/(lb*F)", ref: h5j(`Figure 3.2.1.0, p. 3-37, C ${READ_OFF}`) },
  thermalReference: from70F("Figure 3.2.1.0, p. 3-37"),
} as const

const al356 = {
  nu: { value: 0.33, ref: h5j("Table 3.9.4.0(b), p. 3-504") },
  density: { value: "0.097 lb/in^3", ref: h5j("Table 3.9.4.0(b), p. 3-504") },
  thermalExpansion: {
    value: "11.5e-6 /F",
    ref: h5j(`Figure 3.9.4.0, p. 3-505, ${READ_OFF}`),
  },
  thermalReference: from70F("Figure 3.9.4.0, p. 3-505"),
} as const

const az31b = {
  E: { value: "6.5 Msi", ref: h5j("Table 4.2.1.0(b), p. 4-7") },
  nu: { value: 0.35, ref: h5j("Table 4.2.1.0(b), p. 4-7") },
  density: { value: "0.0639 lb/in^3", ref: h5j("Table 4.2.1.0(b), p. 4-7") },
  thermalExpansion: { value: "14.0e-6 /F", ref: h5j(`Figure 4.2.1.0, p. 4-10, ${READ_OFF}`) },
  thermalConductivity: {
    value: "44 Btu/hr/ft/F",
    ref: h5j(`Figure 4.2.1.0, p. 4-10, K (O and H24) ${READ_OFF}`),
  },
  specificHeat: { value: "0.238 Btu/(lb*F)", ref: h5j(`Figure 4.2.1.0, p. 4-10, C ${READ_OFF}`) },
  thermalReference: from70F("Figure 4.2.1.0, p. 4-10"),
} as const

export const LIGHT_ROWS = {
  "al-2014-t6": {
    name: "Aluminium 2014-T6 (sheet)",
    family: "Aluminium",
    aliases: ["2014", "2014-T6", "aircraft aluminium"],
    printed: false,
    elongation: {
      percent: 7,
      basis: "minimum",
      ref: h5j("Table 3.2.1.0(b1), p. 3-28, T6 sheet 0.040-0.249 in., S-basis, LT, e"),
    },
    plastic: {
      n: 23,
      yield: "62 ksi",
      yieldFrom: "printed",
      upTo: 0.0045,
      curve:
        "L-tension, T6 extrusion 0.125-0.499 in. (the handbook draws no curve for bare T6 sheet)",
      ref: h5j(
        "Table 3.2.1.0(h), p. 3-36, n and TYS; the curve drawn in Figure 3.2.1.1.6(o), p. 3-54",
      ),
    },
    ...al2014,
    yield: {
      value: "58 ksi",
      basis: "minimum",
      ref: h5j("Table 3.2.1.0(b1), p. 3-28, T6 sheet 0.040-0.249 in., A-basis, LT"),
    },
    ultimate: {
      value: "66 ksi",
      basis: "minimum",
      ref: h5j("Table 3.2.1.0(b1), p. 3-28, T6 sheet 0.040-0.249 in., A-basis, LT"),
    },
    notes: [A_BASIS, "Yield and ultimate are the lower LT column."],
  },
  "al-2219-t87": {
    name: "Aluminium 2219-T87 (plate)",
    family: "Aluminium",
    aliases: ["2219", "2219-T87", "weldable aluminium", "cryogenic tank"],
    printed: false,
    elongation: {
      percent: 7,
      basis: "minimum",
      ref: h5j("Table 3.2.8.0(b3), p. 3-170, T87 plate 0.250-1.000 in., S-basis, LT, e"),
    },
    plastic: {
      n: 14,
      yield: "55 ksi",
      yieldFrom: "read",
      upTo: 0.0048,
      curve: "L and LT tension, sheet and plate 0.125-1.000 in.",
      ref: h5j("Figure 3.2.8.4.6(a), p. 3-191"),
    },
    E: { value: "10.5 Msi", ref: h5j("Table 3.2.8.0(b3), p. 3-170") },
    nu: { value: 0.33, ref: h5j("Table 3.2.8.0(b3), p. 3-170") },
    density: { value: "0.103 lb/in^3", ref: h5j("Table 3.2.8.0(b3), p. 3-170") },
    yield: {
      value: "50 ksi",
      basis: "minimum",
      ref: h5j("Table 3.2.8.0(b3), p. 3-170, T87 plate 0.250-1.000 in., A-basis, L"),
    },
    ultimate: {
      value: "63 ksi",
      basis: "minimum",
      ref: h5j("Table 3.2.8.0(b3), p. 3-170, T87 plate 0.250-1.000 in., A-basis, L"),
    },
    thermalExpansion: { value: "12.2e-6 /F", ref: h5j(`Figure 3.2.8.0, p. 3-173, ${READ_OFF}`) },
    thermalConductivity: {
      value: "70 Btu/hr/ft/F",
      ref: h5j(`Figure 3.2.8.0, p. 3-173, K (T8XX) ${READ_OFF}`),
    },
    specificHeat: {
      value: "0.204 Btu/(lb*F)",
      ref: h5j(`Figure 3.2.8.0, p. 3-173, C ${READ_OFF}`),
    },
    thermalReference: from70F("Figure 3.2.8.0, p. 3-173"),
    notes: [A_BASIS, "Yield and ultimate are the lower L column."],
  },
  "al-5083-h321": {
    name: "Aluminium 5083-H321",
    family: "Aluminium",
    aliases: ["5083", "5083-H321", "5083-H116", "H116", "marine aluminium"],
    printed: false,
    elongation: {
      percent: 12,
      basis: "minimum",
      ref: h5j("Table 3.5.2.0(b), p. 3-232, H321 sheet and plate 0.188-1.500 in., S-basis, L, e"),
    },
    E: { value: "10.2 Msi", ref: h5j("Table 3.5.2.0(b), p. 3-232") },
    nu: { value: 0.33, ref: h5j("Table 3.5.2.0(b), p. 3-232") },
    density: { value: "0.096 lb/in^3", ref: h5j("Table 3.5.2.0(b), p. 3-232") },
    yield: {
      value: "28 ksi",
      basis: "minimum",
      ref: h5j("Table 3.5.2.0(b), p. 3-232, H321 sheet and plate 0.188-1.500 in., A-basis, LT"),
    },
    ultimate: {
      value: "44 ksi",
      basis: "minimum",
      ref: h5j("Table 3.5.2.0(b), p. 3-232, H321 sheet and plate 0.188-1.500 in., A-basis"),
    },
    thermalExpansion: { value: "13.0e-6 /F", ref: h5j(`Figure 3.5.2.0, p. 3-234, ${READ_OFF}`) },
    thermalConductivity: {
      value: "68 Btu/hr/ft/F",
      ref: h5j("Table 3.5.2.0(b), p. 3-232, at 77 °F"),
    },
    specificHeat: {
      value: "0.23 Btu/(lb*F)",
      ref: h5j("Table 3.5.2.0(b), p. 3-232, at 212 °F, the only temperature given"),
    },
    thermalReference: from70F("Figure 3.5.2.0, p. 3-234"),
    notes: [
      A_BASIS,
      "Yield is the lower LT column (L is 31 ksi). The handbook tabulates H321; marine plate is often sold as H116.",
    ],
  },
  "al-5456-h321": {
    name: "Aluminium 5456-H321",
    family: "Aluminium",
    aliases: ["5456", "5456-H321", "marine aluminium"],
    printed: false,
    elongation: {
      percent: 12,
      basis: "minimum",
      ref: h5j("Table 3.5.5.0(b), p. 3-253, H321 sheet and plate 0.188-0.624 in., L, e"),
    },
    E: { value: "10.2 Msi", ref: h5j("Table 3.5.5.0(b), p. 3-253") },
    nu: { value: 0.33, ref: h5j("Table 3.5.5.0(b), p. 3-253") },
    density: { value: "0.096 lb/in^3", ref: h5j("Table 3.5.5.0(b), p. 3-253") },
    yield: {
      value: "30 ksi",
      basis: "minimum",
      ref: h5j("Table 3.5.5.0(b), p. 3-253, H321 sheet and plate 0.188-0.624 in., S-basis, LT"),
    },
    ultimate: {
      value: "46 ksi",
      basis: "minimum",
      ref: h5j("Table 3.5.5.0(b), p. 3-253, H321 sheet and plate 0.188-0.624 in., S-basis"),
    },
    thermalExpansion: { value: "13.2e-6 /F", ref: h5j(`Figure 3.5.5.0, p. 3-255, ${READ_OFF}`) },
    thermalConductivity: notInHandbook("Table 3.5.5.0(b) leaves K blank"),
    specificHeat: {
      value: "0.23 Btu/(lb*F)",
      ref: h5j("Table 3.5.5.0(b), p. 3-253, at 212 °F, the only temperature given"),
    },
    thermalReference: from70F("Figure 3.5.5.0, p. 3-255"),
    notes: [A_BASIS, "Yield is the lower LT column (L is 33 ksi)."],
  },
  "al-6061-t4": {
    name: "Aluminium 6061-T4",
    family: "Aluminium",
    aliases: ["6061", "6061-T4", "solution treated aluminium"],
    printed: false,
    elongation: {
      percent: 14,
      basis: "minimum",
      ref: h5j(
        "Table 3.6.2.0(b3), p. 3-266 (footnote c of Table 3.6.2.0(b1)), T4 sheet 0.010-0.020 in., the thinnest step of the row's range, LT, e",
      ),
    },
    ...al6061,
    yield: {
      value: "16 ksi",
      basis: "minimum",
      ref: h5j("Table 3.6.2.0(b1), p. 3-264, T4 sheet 0.010-0.249 in., A-basis, LT"),
    },
    ultimate: {
      value: "30 ksi",
      basis: "minimum",
      ref: h5j("Table 3.6.2.0(b1), p. 3-264, T4 sheet 0.010-0.249 in., A-basis, LT"),
    },
    thermalConductivity: notInHandbook("Figure 3.6.2.0 plots conductivity for T6 only"),
    notes: [
      A_BASIS,
      "T4 is solution treated and naturally aged: formable, about half as strong as T6.",
    ],
  },
  "al-7050-t7451": {
    name: "Aluminium 7050-T7451 (plate)",
    family: "Aluminium",
    aliases: ["7050", "7050-T7451", "aircraft aluminium", "thick plate"],
    printed: false,
    elongation: {
      percent: 9,
      basis: "minimum",
      ref: h5j("Table 3.7.4.0(b1), p. 3-324, T7451 plate 0.250-1.500 in., S-basis, LT, e"),
    },
    plastic: {
      n: 10,
      yield: "62 ksi",
      yieldFrom: "read",
      upTo: 0.0024,
      curve: "ST-tension, plate 0.500-4.000 in.",
      ref: h5j("Figure 3.7.4.2.6(a), p. 3-337"),
    },
    E: { value: "10.3 Msi", ref: h5j("Table 3.7.4.0(b1), p. 3-324") },
    nu: { value: 0.33, ref: h5j("Table 3.7.4.0(b1), p. 3-324") },
    density: { value: "0.102 lb/in^3", ref: h5j("Table 3.7.4.0(b1), p. 3-324") },
    yield: {
      value: "64 ksi",
      basis: "minimum",
      ref: h5j("Table 3.7.4.0(b1), p. 3-324, T7451 plate 0.250-1.500 in., A-basis, LT"),
    },
    ultimate: {
      value: "74 ksi",
      basis: "minimum",
      ref: h5j("Table 3.7.4.0(b1), p. 3-324, T7451 plate 0.250-1.500 in., A-basis, LT"),
    },
    thermalExpansion: {
      value: "12.8e-6 /F",
      ref: h5j("Table 3.7.4.0(b1), p. 3-324, mean over 68-212 °F"),
    },
    thermalConductivity: {
      value: "91 Btu/hr/ft/F",
      ref: h5j("Table 3.7.4.0(b1), p. 3-324, at 77 °F"),
    },
    specificHeat: {
      value: "0.23 Btu/(lb*F)",
      ref: h5j("Table 3.7.4.0(b1), p. 3-324, at 212 °F, the only temperature given"),
    },
    thermalReference: {
      value: "68 °F",
      ref: h5j("Table 3.7.4.0(b1), p. 3-324: expansion is the mean over 68-212 °F"),
    },
    notes: [
      A_BASIS,
      "Thicker plate has lower allowables, down to 58 ksi yield at 7-8 in.; the short-transverse (ST) direction is lower again.",
    ],
  },
  "al-7075-t7351": {
    name: "Aluminium 7075-T7351 (plate)",
    family: "Aluminium",
    aliases: ["7075", "7075-T73", "7075-T7351", "overaged aluminium"],
    printed: false,
    elongation: {
      percent: 7,
      basis: "minimum",
      ref: h5j("Table 3.7.6.0(b3), p. 3-373, T7351 plate 0.500-1.000 in., S-basis, LT, e"),
    },
    ...al7075Physical,
    yield: {
      value: "57 ksi",
      basis: "minimum",
      ref: h5j("Table 3.7.6.0(b3), p. 3-373, T7351 plate 0.500-1.000 in., A-basis"),
    },
    ultimate: {
      value: "68 ksi",
      basis: "minimum",
      ref: h5j("Table 3.7.6.0(b3), p. 3-373, T7351 plate 0.500-1.000 in., A-basis, L"),
    },
    thermalConductivity: {
      value: "90 Btu/hr/ft/F",
      ref: h5j(`Figure 3.7.6.0, p. 3-388, K (T73XXX) ${READ_OFF}`),
    },
    notes: [
      A_BASIS,
      "T73 is overaged for resistance to stress-corrosion cracking, at about 15% less strength than T6.",
    ],
  },
  "al-7475-t7651": {
    name: "Aluminium 7475-T7651 (plate)",
    family: "Aluminium",
    aliases: ["7475", "7475-T7651", "aircraft aluminium"],
    printed: false,
    elongation: {
      percent: 9,
      basis: "minimum",
      ref: h5j("Table 3.7.10.0(b), p. 3-460, T7651 plate 0.250-0.499 in., S-basis, L and LT, e"),
    },
    plastic: {
      n: 19,
      yield: "66.5 ksi",
      yieldFrom: "read",
      upTo: 0.0024,
      curve: "LT-tension, plate 0.250-1.500 in.",
      ref: h5j("Figure 3.7.10.3.6(i), p. 3-482"),
    },
    E: { value: "10.2 Msi", ref: h5j("Table 3.7.10.0(b), p. 3-460, T7651 plate") },
    nu: { value: 0.33, ref: h5j("Table 3.7.10.0(b), p. 3-460") },
    density: { value: "0.101 lb/in^3", ref: h5j("Table 3.7.10.0(b), p. 3-460") },
    yield: {
      value: "60 ksi",
      basis: "minimum",
      ref: h5j("Table 3.7.10.0(b), p. 3-460, T7651 plate 0.250-0.499 in., S-basis"),
    },
    ultimate: {
      value: "70 ksi",
      basis: "minimum",
      ref: h5j("Table 3.7.10.0(b), p. 3-460, T7651 plate 0.250-0.499 in., S-basis, L"),
    },
    thermalExpansion: {
      value: "12.9e-6 /F",
      ref: h5j("Table 3.7.10.0(b), p. 3-460, mean over 68-212 °F"),
    },
    thermalConductivity: {
      value: "90 Btu/hr/ft/F",
      ref: h5j("Table 3.7.10.0(b), p. 3-460, at 77 °F, T761 and T7651"),
    },
    specificHeat: {
      value: "0.23 Btu/(lb*F)",
      ref: h5j(
        "Table 3.7.10.0(b), p. 3-460, at 212 °F, the only temperature given (the row is misprinted 'C, K, and α'; the value is C)",
      ),
    },
    thermalReference: {
      value: "68 °F",
      ref: h5j("Table 3.7.10.0(b), p. 3-460: expansion is the mean over 68-212 °F"),
    },
    notes: [A_BASIS],
  },
  "al-356-t6": {
    name: "Aluminium 356.0-T6 (permanent mould casting)",
    family: "Aluminium",
    aliases: ["356", "356.0", "356-T6", "cast aluminium", "casting"],
    printed: false,
    elongation: {
      percent: 0.7,
      basis: "minimum",
      ref: h5j(
        "Table 3.9.4.0(b), p. 3-504, T6 permanent mould casting, S-basis, e (footnote a: specimens cut from the casting only where the drawing says so)",
      ),
    },
    E: { value: "10.3 Msi", ref: h5j("Table 3.9.4.0(b), p. 3-504") },
    ...al356,
    yield: {
      value: "16 ksi",
      basis: "minimum",
      ref: h5j("Table 3.9.4.0(b), p. 3-504, T6 permanent mould casting, S-basis"),
    },
    ultimate: {
      value: "25 ksi",
      basis: "minimum",
      ref: h5j("Table 3.9.4.0(b), p. 3-504, T6 permanent mould casting, S-basis"),
    },
    thermalConductivity: {
      value: "88 Btu/hr/ft/F",
      ref: h5j("Table 3.9.4.0(b), p. 3-504, at 77 °F"),
    },
    specificHeat: {
      value: "0.23 Btu/(lb*F)",
      ref: h5j("Table 3.9.4.0(b), p. 3-504, at 212 °F, the only temperature given"),
    },
    notes: [
      A_BASIS,
      CASTING_NOTE,
      "Sand castings are weaker: the handbook gives 15 ksi yield and 22 ksi ultimate, as averages rather than minimums.",
    ],
  },
  "al-a356-t6": {
    name: "Aluminium A356.0-T6 (premium casting)",
    family: "Aluminium",
    aliases: ["A356", "A356.0", "A356-T6", "cast aluminium", "casting"],
    printed: false,
    elongation: {
      percent: 5,
      basis: "minimum",
      ref: h5j(
        "Table 3.9.5.0(b), p. 3-507, AMS-A-21180 strength class 10, nondesignated area, S-basis, e",
      ),
    },
    plastic: {
      n: 10,
      yield: "32.5 ksi",
      yieldFrom: "read",
      upTo: 0.0022,
      curve: "tension, A356.0-T6P casting",
      ref: h5j("Figure 3.9.5.1.6(a), p. 3-509"),
    },
    E: { value: "10.4 Msi", ref: h5j("Table 3.9.5.0(b), p. 3-507") },
    nu: { value: 0.33, ref: h5j("Table 3.9.5.0(b), p. 3-507") },
    density: { value: "0.097 lb/in^3", ref: h5j("Table 3.9.5.0(b), p. 3-507") },
    yield: {
      value: "28 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 3.9.5.0(b), p. 3-507, AMS-A-21180 strength class 10, nondesignated area, S-basis",
      ),
    },
    ultimate: {
      value: "38 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 3.9.5.0(b), p. 3-507, AMS-A-21180 strength class 10, nondesignated area, S-basis",
      ),
    },
    thermalExpansion: al356.thermalExpansion,
    thermalConductivity: {
      value: "88 Btu/hr/ft/F",
      ref: h5j("Table 3.9.5.0(b), p. 3-507, at 77 °F"),
    },
    specificHeat: {
      value: "0.23 Btu/(lb*F)",
      ref: h5j("Table 3.9.5.0(b), p. 3-507, at 212 °F, the only temperature given"),
    },
    thermalReference: al356.thermalReference,
    notes: [
      A_BASIS,
      "Values hold only for castings made under the AMS-A-21180 quality provisions (approved foundry, tested lots). Lower strength classes go down to 22 ksi yield.",
      CASTING_NOTE,
    ],
  },
  "mg-az31b-o": {
    name: "Magnesium AZ31B-O (sheet)",
    family: "Magnesium",
    aliases: ["AZ31", "AZ31B", "AZ31B-O", "magnesium sheet"],
    printed: false,
    elongation: {
      percent: 12,
      basis: "minimum",
      ref: h5j("Table 4.2.1.0(b), p. 4-7, O sheet 0.016-0.060 in., S-basis, L, e"),
    },
    ...az31b,
    yield: {
      value: "18 ksi",
      basis: "minimum",
      ref: h5j("Table 4.2.1.0(b), p. 4-7, O sheet 0.016-0.060 in., S-basis, L"),
    },
    ultimate: {
      value: "32 ksi",
      basis: "minimum",
      ref: h5j("Table 4.2.1.0(b), p. 4-7, O sheet 0.016-0.060 in., S-basis, L"),
    },
    notes: [
      A_BASIS,
      "Sheet 0.061 in. and thicker has 15 ksi yield. The handbook gives no compressive yield for this gauge; magnesium is weaker in compression than in tension.",
    ],
  },
  "mg-az31b-h24": {
    name: "Magnesium AZ31B-H24 (sheet)",
    family: "Magnesium",
    aliases: ["AZ31", "AZ31B", "AZ31B-H24", "magnesium sheet"],
    printed: false,
    elongation: {
      percent: 6,
      basis: "minimum",
      ref: h5j("Table 4.2.1.0(b), p. 4-7, H24 sheet 0.063-0.249 in., S-basis, L, e"),
    },
    ...az31b,
    yield: {
      value: "29 ksi",
      basis: "minimum",
      ref: h5j("Table 4.2.1.0(b), p. 4-7, H24 sheet 0.063-0.249 in., S-basis, L"),
    },
    ultimate: {
      value: "39 ksi",
      basis: "minimum",
      ref: h5j("Table 4.2.1.0(b), p. 4-7, H24 sheet 0.063-0.249 in., S-basis, L"),
    },
    notes: [A_BASIS, "Yield and ultimate are the lower L column.", magnesiumCompression("24 ksi")],
  },
  "mg-az61a-f": {
    name: "Magnesium AZ61A-F (extrusion)",
    family: "Magnesium",
    aliases: ["AZ61", "AZ61A", "AZ61A-F", "magnesium extrusion"],
    printed: false,
    elongation: {
      percent: 9,
      basis: "minimum",
      ref: h5j(
        "Table 4.2.2.0(b), p. 4-18, F extruded bar, rod and solid shapes 0.250-2.499 in., S-basis, L, e",
      ),
    },
    E: { value: "6.3 Msi", ref: h5j("Table 4.2.2.0(b), p. 4-18") },
    nu: { value: 0.31, ref: h5j("Table 4.2.2.0(b), p. 4-18") },
    density: { value: "0.0647 lb/in^3", ref: h5j("Table 4.2.2.0(b), p. 4-18") },
    yield: {
      value: "24 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 4.2.2.0(b), p. 4-18, F extruded bar, rod and solid shapes 0.250-2.499 in., S-basis",
      ),
    },
    ultimate: {
      value: "40 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 4.2.2.0(b), p. 4-18, F extruded bar, rod and solid shapes 0.250-2.499 in., S-basis",
      ),
    },
    thermalExpansion: {
      value: "14e-6 /F",
      ref: h5j("Table 4.2.2.0(b), p. 4-18, mean over 65-212 °F"),
    },
    thermalConductivity: {
      value: "46 Btu/hr/ft/F",
      ref: h5j("Table 4.2.2.0(b), p. 4-18, over 212-572 °F, the only range given"),
    },
    specificHeat: {
      value: "0.25 Btu/(lb*F)",
      ref: h5j("Table 4.2.2.0(b), p. 4-18, at 78 °F, marked estimated (footnote d)"),
    },
    thermalReference: {
      value: "65 °F",
      ref: h5j("Table 4.2.2.0(b), p. 4-18: expansion is the mean over 65-212 °F"),
    },
    notes: [A_BASIS, magnesiumCompression("14 ksi")],
  },
  "mg-zk60a-t5": {
    name: "Magnesium ZK60A-T5 (extrusion)",
    family: "Magnesium",
    aliases: ["ZK60", "ZK60A", "ZK60A-T5", "magnesium extrusion"],
    printed: false,
    elongation: {
      percent: 4,
      basis: "minimum",
      ref: h5j(
        "Table 4.2.3.0(c), p. 4-21, T5 extruded bar, rod and solid shapes under 2.000 in.², S-basis, L, e",
      ),
    },
    plastic: {
      n: 7.0,
      yield: "39.3 ksi",
      yieldFrom: "read",
      upTo: 0.0047,
      curve: "tension, T5 extrusion, room temperature",
      ref: h5j("Figure 4.2.3.2.6(a), p. 4-23"),
    },
    E: { value: "6.5 Msi", ref: h5j("Table 4.2.3.0(c), p. 4-21") },
    nu: { value: 0.35, ref: h5j("Table 4.2.3.0(c), p. 4-21") },
    density: { value: "0.0659 lb/in^3", ref: h5j("Table 4.2.3.0(c), p. 4-21") },
    yield: {
      value: "36 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 4.2.3.0(c), p. 4-21, T5 extruded bar, rod and solid shapes under 2.000 in.², S-basis",
      ),
    },
    ultimate: {
      value: "45 ksi",
      basis: "minimum",
      ref: h5j(
        "Table 4.2.3.0(c), p. 4-21, T5 extruded bar, rod and solid shapes under 2.000 in.², S-basis",
      ),
    },
    thermalExpansion: { value: "13.4e-6 /F", ref: h5j(`Figure 4.2.3.0, p. 4-22, ${READ_OFF}`) },
    thermalConductivity: {
      value: "71 Btu/hr/ft/F",
      ref: h5j(`Figure 4.2.3.0, p. 4-22, ${READ_OFF}`),
    },
    specificHeat: notInHandbook(
      "Figure 4.2.3.0 plots C from 300 °F up only, too far from room temperature to read off",
    ),
    thermalReference: from70F("Figure 4.2.3.0, p. 4-22"),
    notes: [A_BASIS, magnesiumCompression("30 ksi")],
  },
  "mg-az91c-t6": {
    name: "Magnesium AZ91C-T6 (sand casting)",
    family: "Magnesium",
    aliases: ["AZ91", "AZ91C", "AZ91C-T6", "cast magnesium", "casting"],
    printed: false,
    elongation: {
      percent: 0.75,
      basis: "minimum",
      ref: h5j("Table 4.3.2.0(b), p. 4-30, T6 sand casting, any area, S-basis, e"),
    },
    E: { value: "6.5 Msi", ref: h5j("Table 4.3.2.0(b), p. 4-30") },
    nu: { value: 0.35, ref: h5j("Table 4.3.2.0(b), p. 4-30") },
    density: { value: "0.0652 lb/in^3", ref: h5j("Table 4.3.2.0(b), p. 4-30") },
    yield: {
      value: "12 ksi",
      basis: "minimum",
      ref: h5j("Table 4.3.2.0(b), p. 4-30, T6 sand casting, any area, S-basis"),
    },
    ultimate: {
      value: "17 ksi",
      basis: "minimum",
      ref: h5j("Table 4.3.2.0(b), p. 4-30, T6 sand casting, any area, S-basis"),
    },
    thermalExpansion: {
      value: "14e-6 /F",
      ref: h5j("Table 4.3.2.0(b), p. 4-30, mean over 65-212 °F"),
    },
    thermalConductivity: {
      value: "41 Btu/hr/ft/F",
      ref: h5j("Table 4.3.2.0(b), p. 4-30, over 212-572 °F, the only range given"),
    },
    specificHeat: {
      value: "0.25 Btu/(lb*F)",
      ref: h5j("Table 4.3.2.0(b), p. 4-30, marked estimated (footnote c), no temperature given"),
    },
    thermalReference: {
      value: "65 °F",
      ref: h5j("Table 4.3.2.0(b), p. 4-30: expansion is the mean over 65-212 °F"),
    },
    notes: [A_BASIS, CASTING_NOTE, magnesiumCompression("12 ksi")],
  },
  "mg-ze41a-t5": {
    name: "Magnesium ZE41A-T5 (sand casting)",
    family: "Magnesium",
    aliases: ["ZE41", "ZE41A", "ZE41A-T5", "cast magnesium", "casting"],
    printed: false,
    elongation: {
      percent: 2,
      basis: "minimum",
      ref: h5j("Table 4.3.6.0(b), p. 4-49, T5 sand casting, any area, S-basis, e"),
    },
    E: { value: "6.5 Msi", ref: h5j("Table 4.3.6.0(b), p. 4-49") },
    nu: { value: 0.35, ref: h5j("Table 4.3.6.0(b), p. 4-49") },
    density: { value: "0.0656 lb/in^3", ref: h5j("Table 4.3.6.0(b), p. 4-49") },
    yield: {
      value: "17.5 ksi",
      basis: "minimum",
      ref: h5j("Table 4.3.6.0(b), p. 4-49, T5 sand casting, any area, S-basis"),
    },
    ultimate: {
      value: "26 ksi",
      basis: "minimum",
      ref: h5j("Table 4.3.6.0(b), p. 4-49, T5 sand casting, any area, S-basis"),
    },
    thermalExpansion: {
      value: "15.5e-6 /F",
      ref: h5j("Table 4.3.6.0(b), p. 4-49, mean over 68-212 °F"),
    },
    thermalConductivity: {
      value: "71 Btu/hr/ft/F",
      ref: h5j(`Figure 4.3.6.0, p. 4-50, ${readAt("120 °F")}`),
    },
    specificHeat: { value: "0.234 Btu/(lb*F)", ref: h5j("Table 4.3.6.0(b), p. 4-49, at 68 °F") },
    thermalReference: {
      value: "68 °F",
      ref: h5j("Table 4.3.6.0(b), p. 4-49: expansion is the mean over 68-212 °F"),
    },
    notes: [
      A_BASIS,
      "Values hold only for castings made under the AMS 4439 quality provisions.",
      CASTING_NOTE,
      magnesiumCompression("15 ksi"),
    ],
  },
  "ti-cp-grade-2": {
    name: "Titanium CP grade 2 (annealed)",
    family: "Titanium",
    aliases: ["grade 2", "CP titanium", "commercially pure titanium", "CP-3", "titanium"],
    printed: false,
    elongation: {
      percent: 20,
      basis: "minimum",
      ref: h5j(
        "Table 5.2.1.0(b), p. 5-7, CP-3 annealed sheet, strip and plate, S-basis, L and LT, e (footnote d: 0.025 in. and over)",
      ),
    },
    E: { value: "15.5 Msi", ref: h5j("Table 5.2.1.0(b), p. 5-7") },
    nu: { value: 0.34, ref: shigley("Table A-5, titanium alloys") },
    density: { value: "0.163 lb/in^3", ref: h5j("Table 5.2.1.0(b), p. 5-7") },
    yield: {
      value: "40 ksi",
      basis: "minimum",
      ref: h5j("Table 5.2.1.0(b), p. 5-7, CP-3 annealed sheet, strip and plate, S-basis"),
    },
    ultimate: {
      value: "50 ksi",
      basis: "minimum",
      ref: h5j("Table 5.2.1.0(b), p. 5-7, CP-3 annealed sheet, strip and plate, S-basis"),
    },
    thermalExpansion: {
      value: "4.9e-6 /F",
      ref: h5j(`Figure 5.2.1.0, p. 5-9, ${readAt("200 °F")}`),
    },
    thermalConductivity: {
      value: "11.7 Btu/hr/ft/F",
      ref: h5j(`Figure 5.2.1.0, p. 5-9, ${READ_OFF}`),
    },
    specificHeat: { value: "0.123 Btu/(lb*F)", ref: h5j(`Figure 5.2.1.0, p. 5-9, C ${READ_OFF}`) },
    thermalReference: from70F("Figure 5.2.1.0, p. 5-9"),
    notes: [
      A_BASIS,
      "The handbook's designation CP-3 has the minimums of ASTM grade 2 (40 ksi yield, 50 ksi ultimate).",
      "The handbook gives no Poisson's ratio for unalloyed titanium; the library uses the textbook value for titanium alloys.",
    ],
  },
  "ti-6al-4v-sta": {
    name: "Titanium Ti-6Al-4V (grade 5, solution treated and aged)",
    family: "Titanium",
    aliases: ["Ti64", "Ti-6-4", "grade 5", "STA", "titanium"],
    printed: false,
    elongation: {
      percent: 3,
      basis: "minimum",
      ref: h5j(
        "Table 5.4.1.0(b), p. 5-53, solution treated and aged, 0.032 in. and under (footnote f), the thinnest step of the row's range, S-basis, e",
      ),
    },
    plastic: {
      n: 16,
      yield: "153.7 ksi",
      yieldFrom: "read",
      upTo: 0.0048,
      curve: "L and LT tension at room temperature, solution treated and aged sheet",
      ref: h5j("Figure 5.4.1.2.6(a), p. 5-77"),
    },
    ...ti64,
    yield: {
      value: "145 ksi",
      basis: "minimum",
      ref: h5j("Table 5.4.1.0(b), p. 5-53, solution treated and aged, up to 0.1875 in., S-basis"),
    },
    ultimate: {
      value: "160 ksi",
      basis: "minimum",
      ref: h5j("Table 5.4.1.0(b), p. 5-53, solution treated and aged, up to 0.1875 in., S-basis"),
    },
    notes: [
      A_BASIS,
      "Thicker sections harden less: 0.751-1.000 in. has 140 ksi yield and 150 ksi ultimate.",
    ],
  },
} as const satisfies Record<string, MaterialRow>
