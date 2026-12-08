import type { LoadpathError, PlacedRender, RenderResult } from "@loadpath/contracts"
import { Result } from "effect"
import { renderResults } from "../report.ts"
import { currentResults } from "../results-now.ts"
import type { Core } from "../state.ts"

/*
 * The projects list's picture of a study: its stress plot when its results are current, else the
 * part as set up (supports and loads drawn), in both themes. Drawn by the headless renderer
 * results.render uses, without announcing a read: nobody looked, the library did.
 */

export interface Pictures {
  readonly dark: Uint8Array
  readonly light: Uint8Array
}

/** Twice the lobby card's size, for sharp pictures on a Retina screen. */
export const PICTURE_SIZE = { width: 480, height: 320 } as const

const bytesOf = (image: RenderResult): Uint8Array =>
  Uint8Array.from(atob(image.base64), (c) => c.charCodeAt(0))

export const drawPictures = (core: Core): Result.Result<Pictures, LoadpathError> => {
  const field = Result.isSuccess(currentResults(core)) ? "vonMises" : "setup"
  const draw = (theme: "dark" | "light") => {
    const command: PlacedRender = { cmd: "results.render", field, theme, ...PICTURE_SIZE }
    return Result.map(renderResults(core, command), bytesOf)
  }
  return Result.flatMap(draw("dark"), (dark) =>
    Result.map(draw("light"), (light) => ({ dark, light })),
  )
}
