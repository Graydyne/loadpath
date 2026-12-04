/*
 * The paper a printed report is laid out on. North and Central America (bar a few) and the
 * Philippines print on US Letter; everywhere else prints on A4 (ISO 216).
 */

export const PAPERS = ["A4", "Letter"] as const
export type Paper = (typeof PAPERS)[number]

/** Size in millimetres, portrait. */
export const PAPER_MM: {
  readonly [K in Paper]: { readonly width: number; readonly height: number }
} = {
  A4: { width: 210, height: 297 },
  Letter: { width: 215.9, height: 279.4 },
}

/** Regions (ISO 3166-1) whose default paper is US Letter, as CLDR lists them. */
const LETTER_REGIONS = new Set([
  "US",
  "CA",
  "MX",
  "PR",
  "GT",
  "SV",
  "HN",
  "NI",
  "CR",
  "PA",
  "DO",
  "VE",
  "CO",
  "CL",
  "PH",
  "BZ",
])

/**
 * The paper for a BCP 47 locale ("en-US" → Letter, "en-GB" → A4). A locale without a region is
 * given its likely one ("en" → US); one that cannot be read prints on A4.
 */
export function paperFor(locale: string): Paper {
  try {
    const region = new Intl.Locale(locale).maximize().region
    return region !== undefined && LETTER_REGIONS.has(region) ? "Letter" : "A4"
  } catch {
    return "A4"
  }
}

/** Size in twips (1/1440 inch), as Word stores it: the exact values Word itself writes. */
export const PAPER_TWIPS: {
  readonly [K in Paper]: { readonly width: number; readonly height: number }
} = {
  A4: { width: 11906, height: 16838 },
  Letter: { width: 12240, height: 15840 },
}

/**
 * The pixel size the server renders pictures at for printed formats (PDF and Word): drawn at most
 * 98 mm tall or half a page wide, that is over 300 dots an inch.
 */
export const PRINT_IMAGE_PX = { width: 1800, height: 1350 } as const
