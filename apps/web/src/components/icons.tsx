import type { ComponentType, ReactNode, SVGProps } from "react"

/**
 * FEA icons. Style follows SolidCraft's icon conventions: round caps and joins, flat duotone
 * (passive faces filled with a translucent ink, the active element in its semantic colour),
 * drawn on a 24 grid so they stay crisp at 16 and 24 px. Colours come from tokens.
 */
export type IconProps = Omit<SVGProps<SVGSVGElement>, "children"> & { size?: number }
export type Icon = ComponentType<IconProps>

const FACE = "color-mix(in srgb, currentColor 16%, transparent)"
const FACE_STRONG = "color-mix(in srgb, currentColor 28%, transparent)"

function Svg({ size = 24, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

/** A face drawn in isometric-ish perspective, used as the base of fixture/load icons. */
const Plate = () => <path d="M3 17.5 12 21l9-3.5L12 14z" fill={FACE} />

export const FixedIcon: Icon = (p) => (
  <Svg {...p}>
    <Plate />
    <g stroke="var(--fixture)" fill="var(--fixture)">
      <path d="M8 16.2 6.6 12.8h2.8z" />
      <path d="M12 17.6 10.6 14.2h2.8z" />
      <path d="M16 16.2l-1.4-3.4h2.8z" />
    </g>
    <g stroke="var(--fixture)">
      <path d="M8 12.6V6M12 14V7.4M16 12.6V6" />
      <path d="M6 6h4M10 7.4h4M14 6h4" />
    </g>
  </Svg>
)

export const RollerIcon: Icon = (p) => (
  <Svg {...p}>
    <Plate />
    <g stroke="var(--fixture)">
      <circle cx="8" cy="13" r="1.8" fill="var(--fixture)" fillOpacity={0.25} />
      <circle cx="12" cy="14.4" r="1.8" fill="var(--fixture)" fillOpacity={0.25} />
      <circle cx="16" cy="13" r="1.8" fill="var(--fixture)" fillOpacity={0.25} />
      <path d="M5 9.5h14" />
      <path d="M8 5.5l-2 4M12 5.5l-2 4M16 5.5l-2 4M20 5.5l-2 4" strokeWidth={1.2} />
    </g>
  </Svg>
)

export const HingeIcon: Icon = (p) => (
  <Svg {...p}>
    <ellipse cx="12" cy="15.5" rx="7.5" ry="3.2" fill={FACE} />
    <path d="M4.5 15.5v-3.2M19.5 15.5v-3.2" />
    <ellipse cx="12" cy="12.3" rx="7.5" ry="3.2" fill={FACE} />
    <ellipse cx="12" cy="12.3" rx="2.4" ry="1.1" />
    <g stroke="var(--fixture)">
      <path d="M12 12.3V3.5" strokeWidth={2} />
      <path d="M9.5 6.5a3.5 1.6 0 1 0 5 0" />
      <path d="m14.4 5.2.2 1.4-1.4.2" />
    </g>
  </Svg>
)

export const ForceIcon: Icon = (p) => (
  <Svg {...p}>
    <Plate />
    <g stroke="var(--load)">
      <path d="M12 3v11" strokeWidth={2} />
      <path d="m8.8 10.6 3.2 3.6 3.2-3.6" strokeWidth={2} />
    </g>
  </Svg>
)

export const PressureIcon: Icon = (p) => (
  <Svg {...p}>
    <Plate />
    <g stroke="var(--load)">
      <path d="M7 6v7.5M12 7.5V16M17 6v7.5" />
      <path d="m5.6 11.6 1.4 2 1.4-2M10.6 14.1 12 16l1.4-1.9M15.6 11.6l1.4 2 1.4-2" />
      <path d="M7 6c1.7 1 3.3 1.5 5 1.5S15.3 7 17 6" strokeDasharray="1.5 2" />
    </g>
  </Svg>
)

export const GravityIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M5 8.5h8l3 3H8z" fill={FACE} />
    <path d="M8 11.5v4l-3-3V8.5M16 11.5v4H8" />
    <g stroke="var(--load)">
      <path d="M18.5 4v13" strokeWidth={2} />
      <path d="m16 14.2 2.5 3 2.5-3" strokeWidth={2} />
    </g>
    <text
      x="3.2"
      y="21.5"
      fontSize="6.5"
      fontFamily="var(--font-mono)"
      fill="currentColor"
      stroke="none"
    >
      g
    </text>
  </Svg>
)

export const BearingIcon: Icon = (p) => (
  <Svg {...p}>
    <rect x="3.5" y="5" width="17" height="15" rx="2.5" fill={FACE} />
    <circle cx="12" cy="12.5" r="4.2" fill="var(--panel)" />
    <g stroke="var(--load)">
      <path d="M12 12.5v4.2" />
      <path d="M9 12.5c0 1.8 1.3 3.4 3 3.9 1.7-.5 3-2.1 3-3.9" strokeWidth={1.9} />
      <path d="M12 2.5v6" strokeWidth={2} />
      <path d="m10 6.7 2 2.2 2-2.2" strokeWidth={1.8} />
    </g>
  </Svg>
)

export const RemoteIcon: Icon = (p) => (
  <Svg {...p}>
    <Plate />
    <g stroke="var(--load)">
      <circle cx="18.5" cy="5.5" r="1.6" fill="var(--load)" />
      <path d="M17.3 6.6 9 16.2M17.6 7 14.6 17.4" strokeDasharray="1.4 1.8" strokeWidth={1.2} />
      <path d="M18.5 7.2v5.6" strokeWidth={1.8} />
      <path d="m16.8 11.2 1.7 1.9 1.7-1.9" strokeWidth={1.8} />
    </g>
  </Svg>
)

export const MaterialIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M12 3.5 19.5 7.8v8.4L12 20.5l-7.5-4.3V7.8z" fill={FACE} />
    <path d="M4.5 7.8 12 12l7.5-4.2M12 12v8.5" />
    <path d="M12 12 19.5 7.8v8.4L12 20.5z" fill={FACE_STRONG} stroke="none" />
    <path d="M14.2 14.6 17.4 12.8M14.2 17.2l3.2-1.8" strokeWidth={1.1} />
  </Svg>
)

export const MeshIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M4 5h16v14H4z" fill={FACE} />
    <path d="M4 12h16M12 5v14M4 5l8 7M12 5l8 7M4 12l8 7M12 12l8 7" strokeWidth={1.15} />
  </Svg>
)

export const MeshControlIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M4 5h16v14H4z" fill={FACE} />
    <path d="M4 12h8M12 5v14M4 5l8 7M4 12l8 7M12 12h8M12 12l8 7" strokeWidth={1.1} />
    <g stroke="var(--brand)" strokeWidth={1.1}>
      <path d="M12 8.5h8M16 5v7M12 5l4 3.5M16 5l4 3.5M12 8.5l4 3.5M16 8.5l4 3.5" />
    </g>
  </Svg>
)

export const VonMisesIcon: Icon = (p) => (
  <Svg {...p}>
    <defs>
      <linearGradient id="vm-g" x1="0" y1="1" x2="1" y2="0">
        <stop offset="0" stopColor="#2a5cff" />
        <stop offset=".35" stopColor="#00d0ff" />
        <stop offset=".6" stopColor="#5cff3a" />
        <stop offset=".8" stopColor="#ffd500" />
        <stop offset="1" stopColor="#ff3b2f" />
      </linearGradient>
    </defs>
    <path d="M4 4v16h16v-6h-9V4z" fill="url(#vm-g)" stroke="none" opacity={0.95} />
    <path d="M4 4v16h16v-6h-9V4z" />
  </Svg>
)

export const DisplacementIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M3 7h14v4H3z" fill={FACE} />
    <path
      d="M3 11c5 .3 10 1.8 14 6.5l2.8-2.5C15.6 10.5 9 8.8 3 7"
      stroke="var(--brand)"
      fill="var(--brand-soft)"
      strokeDasharray="0"
    />
    <path d="M3 4v16" />
  </Svg>
)

export const SafetyIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M12 3 19 6v5.5c0 4.4-3 7.8-7 9.5-4-1.7-7-5.1-7-9.5V6z" fill={FACE} />
    <text
      x="12"
      y="15"
      textAnchor="middle"
      fontSize="7"
      fontWeight="650"
      fontFamily="var(--font-sans)"
      fill="currentColor"
      stroke="none"
    >
      FS
    </text>
  </Svg>
)

export const ProbeIcon: Icon = (p) => (
  <Svg {...p}>
    <circle cx="9" cy="15" r="2.4" fill="var(--brand)" stroke="var(--brand)" />
    <path d="M10.8 13.2 15 9h5" />
    <path d="M9 9.5V7M9 23v-2.5M3.5 15H6M12 15h2.5" strokeWidth={1.2} />
  </Svg>
)

export const DeformIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M3 8h15v3.5H3z" strokeDasharray="1.6 1.8" strokeWidth={1.1} />
    <path d="M3 11.5c6 .2 11 2 15 6l2-2.4C16 11 10.5 8.6 3 8" fill={FACE} />
    <path d="M3 5v15" />
  </Svg>
)

export const StepFileIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M6 3h8l4 4v14H6z" fill={FACE} />
    <path d="M14 3v4h4" />
    <path d="M9 12.5 12 11l3 1.5v3.2L12 17.2l-3-1.5z" stroke="var(--brand)" />
    <path d="M9 12.5l3 1.5 3-1.5M12 14v3.2" stroke="var(--brand)" strokeWidth={1.1} />
  </Svg>
)

export const LinkCadIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M4 15.5 9 18l5-2.5L9 13z" fill={FACE} />
    <path d="M4 15.5V11l5-2.5 5 2.5v4.5M9 13v5" />
    <path d="M14.5 6.5a3 3 0 0 1 4.2 0 3 3 0 0 1 0 4.2l-1.6 1.6" stroke="var(--brand)" />
    <path d="M13 8 15.6 5.4" stroke="var(--brand)" />
  </Svg>
)

export const SampleIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M5 4v14h14v-4H9V4z" fill={FACE} />
    <path d="M5 18 8 20.5h14L19 18M19 14l3 2.5v4" />
    <circle cx="7" cy="8" r="1" />
    <circle cx="15" cy="16" r="1.2" />
  </Svg>
)

export const StudyIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M5 4v15h15" />
    <path d="M9 15c3-.6 6-3.4 7-9" stroke="var(--brand)" />
    <path d="M14.5 7.4 16 6l1 1.7" stroke="var(--brand)" />
  </Svg>
)

export const AdvisorIcon: Icon = (p) => (
  <Svg {...p}>
    <Plate />
    <path
      d="M12 3.2a4 4 0 0 1 2.4 7.2c-.5.4-.8 1-.8 1.6v.5h-3.2V12c0-.6-.3-1.2-.8-1.6A4 4 0 0 1 12 3.2z"
      fill="var(--brand-soft)"
      stroke="var(--brand)"
    />
    <path d="M10.6 14.6h2.8" stroke="var(--brand)" />
  </Svg>
)

export const ReportIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M6 3h12v18H6z" fill={FACE} />
    <path d="M9 8h6M9 11h6" />
    <path d="M9 17v-2.5M12 17v-4M15 17v-1.5" stroke="var(--brand)" strokeWidth={1.8} />
  </Svg>
)

export const ExportIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M5 13v6h14v-6" fill={FACE} />
    <path d="M12 3v11M8 7l4-4 4 4" stroke="var(--brand)" />
  </Svg>
)

export const SettingsTargetIcon: Icon = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" fill={FACE} />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1.6" fill="var(--brand)" stroke="var(--brand)" />
  </Svg>
)

export const CheckStudyIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M5 4h10l4 4v12H5z" fill={FACE} />
    <path d="m8.5 13 2.4 2.4 4.6-5" stroke="var(--brand)" strokeWidth={1.9} />
  </Svg>
)

export const RunIcon: Icon = (p) => (
  <Svg {...p}>
    <path
      d="M7.5 5.2v13.6a.8.8 0 0 0 1.2.7l10.6-6.8a.8.8 0 0 0 0-1.4L8.7 4.5a.8.8 0 0 0-1.2.7z"
      fill="currentColor"
      stroke="none"
    />
  </Svg>
)

export const AnimateIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M3 10c6 .2 11 2 15 6" strokeDasharray="1.6 1.8" strokeWidth={1.1} />
    <path d="M3 8h15" strokeDasharray="1.6 1.8" strokeWidth={1.1} />
    <path d="M3 12c5 1 9 3.5 12.5 7.5" />
    <path d="M18 5.5a5 5 0 0 1 2.5 4.3" stroke="var(--brand)" />
    <path d="m20.9 7.8-.4 2-1.9-.6" stroke="var(--brand)" />
  </Svg>
)

export const ColormapIcon: Icon = (p) => (
  <Svg {...p}>
    <defs>
      <linearGradient id="cm-g" x1="0" y1="1" x2="0" y2="0">
        <stop offset="0" stopColor="#2a5cff" />
        <stop offset=".4" stopColor="#00d0ff" />
        <stop offset=".6" stopColor="#5cff3a" />
        <stop offset=".8" stopColor="#ffd500" />
        <stop offset="1" stopColor="#ff3b2f" />
      </linearGradient>
    </defs>
    <rect x="8" y="3.5" width="5" height="17" rx="1" fill="url(#cm-g)" stroke="none" />
    <rect x="8" y="3.5" width="5" height="17" rx="1" />
    <path d="M15.5 6h3M15.5 12h3M15.5 18h3" strokeWidth={1.2} />
  </Svg>
)

export const AgentGlyph: Icon = (p) => (
  <Svg {...p} strokeWidth={1.6}>
    <path
      d="M12 3.5 13.9 9.6 20 11.5 13.9 13.4 12 19.5 10.1 13.4 4 11.5 10.1 9.6z"
      fill="currentColor"
      stroke="none"
    />
  </Svg>
)

export const PersonGlyph: Icon = (p) => (
  <Svg {...p} strokeWidth={1.6}>
    <circle cx="12" cy="8.5" r="3.5" fill="currentColor" stroke="none" />
    <path d="M5 20c.8-3.6 3.6-5.6 7-5.6s6.2 2 7 5.6z" fill="currentColor" stroke="none" />
  </Svg>
)

export const ConnectionsIcon: Icon = (p) => (
  <Svg {...p}>
    <rect x="3.5" y="5" width="8" height="8" rx="1.5" fill={FACE} />
    <rect x="12.5" y="11" width="8" height="8" rx="1.5" fill={FACE} />
    <path d="M11.5 9h3v2" />
  </Svg>
)

export const ResultOptionsIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M4 6h16M4 12h16M4 18h16" strokeWidth={1.2} />
    <circle cx="9" cy="6" r="1.8" fill="var(--panel)" />
    <circle cx="15" cy="12" r="1.8" fill="var(--panel)" />
    <circle cx="7" cy="18" r="1.8" fill="var(--panel)" />
  </Svg>
)

export const PartIcon: Icon = (p) => (
  <Svg {...p}>
    <path d="M5 5v12l3 2.5h12L17 17V5z" fill={FACE} />
    <path d="M5 17h12M17 17V5" />
    <path d="M8 5v9h9" strokeWidth={1.1} />
  </Svg>
)

export const FolderIcon: Icon = (p) => (
  <Svg {...p}>
    <path
      d="M3.5 7.5V18a1.5 1.5 0 0 0 1.5 1.5h14a1.5 1.5 0 0 0 1.5-1.5V9a1.5 1.5 0 0 0-1.5-1.5h-7L10 5H5a1.5 1.5 0 0 0-1.5 1.5z"
      fill={FACE}
    />
  </Svg>
)

export const NamedSetIcon: Icon = (p) => (
  <Svg {...p}>
    <circle cx="8" cy="9" r="3" fill={FACE} />
    <circle cx="16" cy="9" r="3" fill={FACE} />
    <path d="M5 17.5h14" />
    <path d="M8 15v-3M16 15v-3" strokeWidth={1.1} />
  </Svg>
)

/** Lookup for item kinds. */
export const SUPPORT_ICON = { fixed: FixedIcon, sliding: RollerIcon, pinned: HingeIcon } as const
export const LOAD_ICON = {
  force: ForceIcon,
  pressure: PressureIcon,
  gravity: GravityIcon,
  bearing: BearingIcon,
  remote: RemoteIcon,
} as const
