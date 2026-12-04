/*
 * The publications the material library cites. Every value in the library names one of these
 * and where in it the value sits. Only public sources belong here: government and military
 * handbooks cleared for public release, standards bodies' published minimums, open-access
 * papers and textbooks. Never a commercial analysis tool's material library (docs/CLEAN-ROOM.md).
 */

export interface MaterialSource {
  /** A short name for one-line summaries: "MIL-HDBK-5J (2003)". */
  readonly short: string
  /** How the source is cited: author or body, title, edition, date. */
  readonly title: string
  /** Where a reader can get it, when it is online. */
  readonly url: string | null
}

export const MATERIAL_SOURCES = {
  "mil-hdbk-5j": {
    short: "MIL-HDBK-5J (2003)",
    title:
      "MIL-HDBK-5J, Metallic Materials and Elements for Aerospace Vehicle Structures, U.S. Department of Defense, 31 January 2003 (Distribution Statement A; cancelled, succeeded by MMPDS)",
    url: "https://everyspec.com/MIL-HDBK/MIL-HDBK-0001-0099/MIL_HDBK_5J_139/",
  },
  "qq-a-200-9d": {
    short: "QQ-A-200/9D (1983)",
    title:
      "Federal Specification QQ-A-200/9D, Aluminum Alloy 6063, Bar, Rod, Shapes, Tube and Wire, Extruded, General Services Administration, 23 August 1983 (cancelled in favour of ASTM B221)",
    url: "https://everyspec.com/FED_SPECS/Q/QQ-A-200-9D_10609/",
  },
  "nist-cryo": {
    short: "NIST cryogenic material properties",
    title:
      "NIST Cryogenic Technologies Group, Material Properties database (curve fits to published data), National Institute of Standards and Technology",
    url: "https://trc.nist.gov/cryogenics/materials/materialproperties.htm",
  },
  "alcoa-6063": {
    short: "Alcoa 6063 datasheet (2002)",
    title:
      "Alcoa Engineered Products, Alloy 6063 extruded products datasheet, December 2002 (producer's published datasheet; archived copy)",
    url: "https://web.archive.org/web/20031006212043/http://www.alcoa.com/adip/catalog/pdf/Extruded_Alloy_6063.pdf",
  },
  "shigley-10": {
    short: "Shigley 10th ed.",
    title:
      "R. G. Budynas and J. K. Nisbett, Shigley's Mechanical Engineering Design, 10th ed., McGraw-Hill, 2015, Appendix A tables",
    url: null,
  },
  "astm-a36": {
    short: "ASTM A36",
    title:
      "ASTM A36/A36M, Standard Specification for Carbon Structural Steel, ASTM International: tensile requirements for shapes and plates",
    url: null,
  },
  "astm-a48": {
    short: "ASTM A48",
    title:
      "ASTM A48/A48M, Standard Specification for Gray Iron Castings, ASTM International: the class number is the minimum tensile strength in ksi",
    url: null,
  },
  "ductile-iron-data": {
    short: "Ductile Iron Data for Design Engineers (1990)",
    title:
      "Ductile Iron Data for Design Engineers, Rio Tinto Iron & Titanium / QIT-Fer et Titane, 1990, Section III (published free by the Ductile Iron Society)",
    url: "https://assets.noviams.com/novi-file-uploads/dis/Education/Ductile_Iron_Data-49ae2969.pdf",
  },
  "copper-org": {
    short: "Copper Development Association alloy data",
    title:
      "Copper Development Association, Standard Designations for Wrought and Cast Copper and Copper Alloys, alloy pages (Mechanical Properties and Physical Properties tables)",
    url: "https://alloys.copper.org/",
  },
  "song-2017": {
    short: "Song et al. 2017",
    title:
      "Y. Song, Y. Li, W. Song, K. Yee, K.-Y. Lee and V. L. Tagarielli, Measurements of the mechanical response of unidirectional 3D-printed PLA, Materials & Design 123 (2017) 154-164, doi:10.1016/j.matdes.2017.03.051 (accepted manuscript, Imperial College Spiral repository)",
    url: "https://doi.org/10.1016/j.matdes.2017.03.051",
  },
  "filament-datasheets": {
    short: "Filament and powder datasheets",
    title:
      "Manufacturers' published technical datasheets for FDM filaments (e.g. Prusament PLA, PETG) and powder-bed PA12 (e.g. HP MJF PA12, EOS PA2200), typical in-plane (XY) values. Carried over from Loadpath's first material table; awaiting a public primary source.",
    url: null,
  },
} as const satisfies Record<string, MaterialSource>

export type MaterialSourceId = keyof typeof MATERIAL_SOURCES
