import { Icon, ICON_SOURCES, type IconName, type IconSize } from "@/components/icon"
import type { GalleryEntry } from "../types"

// The icon contact sheet: every icon at the two sizes the app uses most, then rows of icons as they
// sit together in the tree, command bar, viewport toolbar and activity, so a glyph that looks
// foreign beside its lucide neighbours shows up here first.

function Sheet({ names }: { names: readonly IconName[] }) {
  return (
    <div className="grid grid-cols-4 gap-x-4 gap-y-2 text-xs">
      {names.map((n) => (
        <div key={n} className="flex items-center gap-2">
          <Icon name={n} size="sm" className="text-icon" />
          <Icon name={n} size="md" className="text-icon" />
          <span className="truncate">{n}</span>
        </div>
      ))}
    </div>
  )
}

function Row({
  title,
  names,
  size,
}: {
  title: string
  names: readonly IconName[]
  size: IconSize
}) {
  return (
    <div className="flex items-center gap-3 text-xs">
      <span className="w-28 shrink-0">{title}</span>
      {names.map((n) => (
        <Icon key={n} name={n} size={size} className="text-icon" />
      ))}
    </div>
  )
}

export const entries: GalleryEntry[] = [
  {
    id: "icon-sheet-lucide",
    area: "chrome",
    component: "Icon",
    state: "lucide icons, sm and md",
    width: 720,
    render: () => <Sheet names={ICON_SOURCES.lucide} />,
  },
  {
    id: "icon-sheet-loadpath",
    area: "chrome",
    component: "Icon",
    state: "Loadpath glyphs, sm and md",
    width: 720,
    render: () => <Sheet names={ICON_SOURCES.loadpath} />,
  },
  {
    id: "icon-sheet-logos",
    area: "chrome",
    component: "Icon",
    state: "agent client logos, sm and md",
    width: 720,
    render: () => <Sheet names={ICON_SOURCES.logos} />,
  },
  {
    id: "icon-neighbours",
    area: "chrome",
    component: "Icon",
    state: "glyphs beside the lucide icons they sit with",
    width: 720,
    render: () => (
      <div className="flex flex-col gap-3">
        <Row
          title="Tree, md"
          size="md"
          names={["study", "part", "named-set", "folder", "fixed", "roller", "hinge", "force"]}
        />
        <Row
          title="Tree, md"
          size="md"
          names={["pressure", "gravity", "bearing", "remote", "mesh", "mesh-control", "stress"]}
        />
        <Row
          title="Tree rows, sm"
          size="sm"
          names={["chevron-right", "displacement", "safety-factor", "triangle-alert", "ellipsis"]}
        />
        <Row
          title="Command bar"
          size="md"
          names={["material", "fixed", "force", "mesh", "run", "stress", "chevron-down"]}
        />
        <Row
          title="Results menu"
          size="md"
          names={["stress", "displacement", "safety-factor", "deformed", "animate", "probe"]}
        />
        <Row
          title="View toolbar"
          size="lg"
          names={["maximize", "view", "grid-2x2", "deformed", "probe", "colormap", "contrast"]}
        />
        <Row
          title="Inspector"
          size="xl"
          names={["material", "targets", "fixed", "roller", "hinge", "mesh", "mesh-control"]}
        />
        <Row
          title="Activity"
          size="md"
          names={["person", "history", "rotate-ccw", "claude-code", "codex", "cursor"]}
        />
      </div>
    ),
  },
]
