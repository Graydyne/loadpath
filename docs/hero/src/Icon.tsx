import {
  Box,
  ChartSpline,
  Check,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  FileBox,
  Folder,
  Play,
  Redo2,
  Search,
  SunMoon,
  Undo2,
} from "lucide-react"
import { GLYPHS, type GlyphName } from "./glyphs"

// The app's icon entry (apps/web/src/components/icon) in miniature: its names, lucide for the
// stock meanings and Loadpath's own glyphs for supports, loads, mesh and results, one stroke.
const LUCIDE = {
  part: Box,
  study: ChartSpline,
  check: Check,
  "chevron-down": ChevronDown,
  "chevron-right": ChevronRight,
  ellipsis: Ellipsis,
  "step-file": FileBox,
  folder: Folder,
  run: Play,
  redo: Redo2,
  search: Search,
  "sun-moon": SunMoon,
  undo: Undo2,
} as const

export type IconName = keyof typeof LUCIDE | GlyphName

/** Rendered stroke in pixels at every size, as the app's ICON_STROKE. */
const STROKE = 1.5

export function Icon({
  name,
  size = 16,
  className,
}: {
  name: IconName
  size?: 12 | 14 | 16
  className?: string
}) {
  const width = (STROKE * 24) / size
  if (name in LUCIDE) {
    const L = LUCIDE[name as keyof typeof LUCIDE]
    return <L size={size} strokeWidth={width} className={className} aria-hidden />
  }
  const node = GLYPHS[name as GlyphName]
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      {node.map(([tag, attrs], i) => {
        const Tag = tag
        // A convention colour is a CSS variable, which an SVG attribute can't read: set it as style.
        const { stroke, ...rest } = attrs as Record<string, string | number>
        return (
          <Tag
            key={i}
            {...rest}
            style={stroke === undefined ? undefined : { stroke: String(stroke) }}
          />
        )
      })}
    </svg>
  )
}
