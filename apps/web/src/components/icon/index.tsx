import { cn } from "@/lib/utils"
import type { GlyphName } from "./glyphs"
import { LOGOS, type LogoName } from "./logos"
import { GLYPH_ICONS, LUCIDE, type LucideName } from "./lucide"

/*
 * The one way to draw an icon in Loadpath: `<Icon name="fixed" size="sm" />`. lucide icons,
 * Loadpath's own glyphs (glyphs.ts) and agent-client logos (logos.ts) share this API, the size
 * tokens and the stroke, so they sit side by side without looking foreign. test/icon-entry.test.ts
 * rejects lucide-react imports and raw <svg> anywhere else.
 */

export type IconName = LucideName | GlyphName | LogoName

/** Pixel sizes. The class pins the size, so a parent's `[&_svg]:size-*` rule cannot change it. */
export const ICON_SIZE = { xs: 12, sm: 14, md: 16, lg: 18, xl: 20 } as const
export type IconSize = keyof typeof ICON_SIZE
const SIZE_CLASS: Record<IconSize, string> = {
  xs: "size-3",
  sm: "size-3.5",
  md: "size-4",
  lg: "size-4.5",
  xl: "size-5",
}

/**
 * Rendered stroke in pixels at every size, so a 12px badge and a 20px panel icon carry the same
 * weight as the 450-weight labels beside them. Glyphs are drawn for lucide's 2-unit stroke on the
 * 24 grid; at 16px this renders 1.5px instead of 1.33.
 */
export const ICON_STROKE = 1.5

const GLYPH: Record<LucideName | GlyphName, (typeof LUCIDE)[LucideName]> = {
  ...LUCIDE,
  ...GLYPH_ICONS,
}

// A name means one icon: the three tables must not share a key.
type Overlap = Extract<LucideName, GlyphName | LogoName> | Extract<GlyphName, LogoName>
const noOverlap: [Overlap] extends [never] ? true : never = true
void noOverlap

const isLogo = (name: IconName): name is LogoName => name in LOGOS

const keys = <K extends string>(table: Record<K, unknown>) => Object.keys(table) as K[]

/** Every name, by where it comes from: for the gallery's contact sheet. */
export const ICON_SOURCES = {
  lucide: keys(LUCIDE),
  loadpath: keys(GLYPH_ICONS),
  logos: keys(LOGOS),
} as const

export interface IconProps {
  readonly name: IconName
  readonly size: IconSize
  /** Names a standalone icon for assistive tech. Without it the icon is decorative and hidden. */
  readonly label?: string
  readonly className?: string
  /** shadcn Button and Badge pad their edge for an icon placed first or last. */
  readonly "data-icon"?: "inline-start" | "inline-end"
}

export function Icon({ name, size, label, className, "data-icon": slot }: IconProps) {
  const sizeClass = cn(SIZE_CLASS[size], "shrink-0", className)
  const a11y = label ? { role: "img", "aria-label": label } : { "aria-hidden": true }
  if (isLogo(name)) {
    const logo = LOGOS[name]
    const alt = label ?? ""
    // Both theme variants render; the theme shows one, so a theme switch needs no re-render.
    if (logo.light === logo.dark)
      return <img src={logo.light} alt={alt} data-icon={slot} className={sizeClass} />
    return (
      <span data-icon={slot} className="inline-flex shrink-0" {...a11y}>
        <img src={logo.light} alt="" className={cn(sizeClass, "dark:hidden")} />
        <img src={logo.dark} alt="" className={cn(sizeClass, "hidden dark:block")} />
      </span>
    )
  }
  const Draw = GLYPH[name]
  return (
    <Draw
      size={ICON_SIZE[size]}
      strokeWidth={ICON_STROKE}
      nonScalingStroke
      className={sizeClass}
      data-icon={slot}
      {...a11y}
    />
  )
}
