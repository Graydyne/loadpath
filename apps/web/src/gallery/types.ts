import type { ReactNode } from "react"

export type GalleryArea =
  | "verdict-run"
  | "viewport-legend"
  | "tree-inspector"
  | "report"
  | "chrome"
  | "lobby"
  | "activity"
  | "rules"

export interface GalleryEntry {
  readonly id: string
  readonly area: GalleryArea
  readonly component: string
  readonly state: string
  readonly width?: number
  /** "print": the runner renders and checks this entry with print media emulated. */
  readonly media?: "print"
  readonly render: () => ReactNode
}
