/*
 * The publications the material library cites. Every value in the library names one of these
 * and where in it the value sits. Only public sources belong here: government and military
 * handbooks cleared for public release, standards bodies' published minimums, open-access
 * papers, textbooks, producers' datasheets and industry associations' alloy data. Never a
 * commercial analysis tool's material library, or a database whose terms forbid compiling it
 * (docs/CLEAN-ROOM.md).
 */

/**
 * The kinds of source the library may cite. A kind outside this list (a commercial tool's
 * library, a database whose terms forbid compiling, a share-alike wiki) cannot be written down.
 */
type MaterialSourceKind =
  /** A government or military handbook or specification cleared for public release. */
  | "government"
  /** A standard's specified minimums, quoted as facts with the clause they come from. */
  | "standard-minimum"
  /** A producer's or supplier's published datasheet for its own product. */
  | "producer-datasheet"
  /** An industry association's published data for the alloys it represents. */
  | "trade-association"
  /** An open-access paper (CC BY or a public accepted manuscript). */
  | "open-access-paper"
  /** A textbook's table, cited by table; never copied as a whole. */
  | "textbook"

export interface MaterialSource {
  readonly kind: MaterialSourceKind
  /** A short name for one-line summaries: "MIL-HDBK-5J (2003)". */
  readonly short: string
  /** How the source is cited: author or body, title, edition, date. */
  readonly title: string
  /** Where a reader can get it, when it is online. */
  readonly url: string | null
}

export const MATERIAL_SOURCES = {
  "mil-hdbk-5j": {
    kind: "government",
    short: "MIL-HDBK-5J (2003)",
    title:
      "MIL-HDBK-5J, Metallic Materials and Elements for Aerospace Vehicle Structures, U.S. Department of Defense, 31 January 2003 (Distribution Statement A; cancelled, succeeded by MMPDS)",
    url: "https://everyspec.com/MIL-HDBK/MIL-HDBK-0001-0099/MIL_HDBK_5J_139/",
  },
  "qq-a-200-9d": {
    kind: "government",
    short: "QQ-A-200/9D (1983)",
    title:
      "Federal Specification QQ-A-200/9D, Aluminum Alloy 6063, Bar, Rod, Shapes, Tube and Wire, Extruded, General Services Administration, 23 August 1983 (cancelled in favour of ASTM B221)",
    url: "https://everyspec.com/FED_SPECS/Q/QQ-A-200-9D_10609/",
  },
  "nist-cryo": {
    kind: "government",
    short: "NIST cryogenic material properties",
    title:
      "NIST Cryogenic Technologies Group, Material Properties database (curve fits to published data), National Institute of Standards and Technology",
    url: "https://trc.nist.gov/cryogenics/materials/materialproperties.htm",
  },
  "alcoa-6063": {
    kind: "producer-datasheet",
    short: "Alcoa 6063 datasheet (2002)",
    title:
      "Alcoa Engineered Products, Alloy 6063 extruded products datasheet, December 2002 (producer's published datasheet; archived copy)",
    url: "https://web.archive.org/web/20031006212043/http://www.alcoa.com/adip/catalog/pdf/Extruded_Alloy_6063.pdf",
  },
  "shigley-10": {
    kind: "textbook",
    short: "Shigley 10th ed.",
    title:
      "R. G. Budynas and J. K. Nisbett, Shigley's Mechanical Engineering Design, 10th ed., McGraw-Hill, 2015, Appendix A tables",
    url: null,
  },
  "astm-a36": {
    kind: "standard-minimum",
    short: "ASTM A36",
    title:
      "ASTM A36/A36M, Standard Specification for Carbon Structural Steel, ASTM International: tensile requirements for shapes and plates",
    url: null,
  },
  "astm-a48": {
    kind: "standard-minimum",
    short: "ASTM A48",
    title:
      "ASTM A48/A48M, Standard Specification for Gray Iron Castings, ASTM International: the class number is the minimum tensile strength in ksi",
    url: null,
  },
  "ductile-iron-data": {
    kind: "trade-association",
    short: "Ductile Iron Data for Design Engineers (1990)",
    title:
      "Ductile Iron Data for Design Engineers, Rio Tinto Iron & Titanium / QIT-Fer et Titane, 1990, Sections III and XII (published free by the Ductile Iron Society)",
    url: "https://assets.noviams.com/novi-file-uploads/dis/Education/Ductile_Iron_Data-49ae2969.pdf",
  },
  "copper-org": {
    kind: "trade-association",
    short: "Copper Development Association alloy data",
    title:
      "Copper Development Association, Standard Designations for Wrought and Cast Copper and Copper Alloys, alloy pages (Mechanical Properties and Physical Properties tables)",
    url: "https://alloys.copper.org/",
  },
  "song-2017": {
    kind: "open-access-paper",
    short: "Song et al. 2017",
    title:
      "Y. Song, Y. Li, W. Song, K. Yee, K.-Y. Lee and V. L. Tagarielli, Measurements of the mechanical response of unidirectional 3D-printed PLA, Materials & Design 123 (2017) 154-164, doi:10.1016/j.matdes.2017.03.051 (accepted manuscript, Imperial College Spiral repository)",
    url: "https://doi.org/10.1016/j.matdes.2017.03.051",
  },
  "filament-datasheets": {
    kind: "producer-datasheet",
    short: "Filament and powder datasheets",
    title:
      "Manufacturers' published technical datasheets for FDM filaments (e.g. Prusament PLA, PETG) and powder-bed PA12 (e.g. HP MJF PA12, EOS PA2200), typical in-plane (XY) values. Carried over from Loadpath's first material table; awaiting a public primary source.",
    url: null,
  },
  "astm-a572": {
    kind: "standard-minimum",
    short: "ASTM A572",
    title:
      "ASTM A572/A572M, Standard Specification for High-Strength Low-Alloy Columbium-Vanadium Structural Steel, ASTM International: tensile requirements by grade",
    url: null,
  },
  "astm-a992": {
    kind: "standard-minimum",
    short: "ASTM A992",
    title:
      "ASTM A992/A992M, Standard Specification for Structural Steel Shapes, ASTM International: tensile requirements",
    url: null,
  },
  "astm-a500": {
    kind: "standard-minimum",
    short: "ASTM A500-18",
    title:
      "ASTM A500/A500M-18, Standard Specification for Cold-Formed Welded and Seamless Carbon Steel Structural Tubing in Rounds and Shapes, ASTM International: tensile requirements, grade B",
    url: null,
  },
  "rolled-alloys-410": {
    kind: "producer-datasheet",
    short: "Rolled Alloys 410 datasheet",
    title:
      "Rolled Alloys, 410 stainless steel data sheet (UNS S41000): Physical Properties panel, and Mechanical Properties panel quoting the ASTM A240 annealed minimums",
    url: "https://www.rolledalloys.com/wp-content/uploads/410_stainless-steel-data-sheet-rolled-alloys-1.pdf",
  },
  "rolled-alloys-2205": {
    kind: "producer-datasheet",
    short: "Rolled Alloys 2205 datasheet",
    title:
      "Rolled Alloys, 2205 duplex stainless data sheet (UNS S31803, S32205): Physical Properties panel, and Mechanical Properties panel quoting the ASTM A240 minimums",
    url: "https://www.rolledalloys.com/wp-content/uploads/2022/07/2205_Duplex_Stainless_DataSheet_RolledAlloys.pdf",
  },
  "upmet-410": {
    kind: "producer-datasheet",
    short: "United Performance Metals 410 datasheet",
    title:
      "United Performance Metals, Alloy 410 datasheet (AMS 5504, UNS S41000): Physical Properties of 410 table",
    url: "https://www.upmet.com/sites/default/files/datasheets/410.pdf",
  },
  "alleima-saf-2205": {
    kind: "producer-datasheet",
    short: "Alleima SAF 2205 datasheet",
    title:
      "Alleima (formerly Sandvik Materials Technology), SAF 2205 seamless tube and pipe datasheet (UNS S31803, S32205): Physical properties, specific heat capacity table",
    url: "https://www.alleima.com/en/technical-center/material-datasheets/tube-and-pipe-seamless/saf-2205/",
  },
} as const satisfies Record<string, MaterialSource>

export type MaterialSourceId = keyof typeof MATERIAL_SOURCES
