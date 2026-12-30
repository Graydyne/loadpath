import { useEffect, useRef, useState, type ReactNode } from "react"
import type { FaceId } from "@loadpath/contracts"
import { Logo } from "@/components/brand/Logo"
import { Icon } from "@/components/icon"
import { AgentMark } from "@/components/common/AgentMark"
import { AuthorBadge } from "@/components/common/AuthorBadge"
import { FieldRow } from "@/components/common/FieldRow"
import { Input } from "@/components/ui/input"
import { ActionMenu } from "@/components/common/menus"
import { PanelBoundary } from "@/components/common/PanelBoundary"
import { SelectionBox } from "@/components/common/SelectionBox"
import { Tip } from "@/components/common/Tip"
import { UnitInput } from "@/components/common/UnitInput"
import { MiddleName } from "@/components/common/MiddleName"
import { Button } from "@/components/ui/button"
import type { QueryPreview } from "@/components/common/useQueryPreview"
import type { Token } from "@/lib/selection"
import type { QuantityKind } from "@/lib/quantity"
import { useSession } from "../../state/session-store"
import { holdReady, mockStudy, Seeded, typeInto } from "../seed"
import type { GalleryEntry } from "../types"
import { RUN_STAGES } from "@loadpath/contracts"
import { RunStages } from "@/components/ui/run-stages"
import { Spinner } from "@/components/ui/spinner"
import { STAGES } from "@/components/shell/RunControl"

// Shared building blocks from components/common. They live in the chrome area of the gallery.

/** Clicks the first button inside once mounted, to show a menu or tooltip open. */
function OpenOnMount({ children, hover = false }: { children: ReactNode; hover?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current?.querySelector("button, [tabindex]")
    if (!(el instanceof HTMLElement)) return
    if (hover) el.focus()
    else el.click()
  }, [hover])
  return <div ref={ref}>{children}</div>
}

/** Types into the first text field once mounted, as a person would (input events and all). */
function TypeOnMount({
  text,
  until,
  children,
}: {
  text: string
  /** The preview state the entry shows; "ready" waits for it, not for a guess at timing. */
  until: QueryPreview["state"]
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const input = ref.current?.querySelector("input")
    if (!input) return
    typeInto(input, text)
    // The live preview is debounced and asks the session: "ready" waits until it has landed.
    holdReady(
      new Promise<void>((resolve) => {
        const settled = () =>
          ref.current?.querySelector(`[data-query-preview=${until}]`)
            ? resolve()
            : requestAnimationFrame(settled)
        requestAnimationFrame(settled)
      }),
    )
  }, [text, until])
  return <div ref={ref}>{children}</div>
}

const FORCE = { dimension: "force-or-mass", sign: "positive" } as const

function Unit({
  value,
  help,
  label = "Force",
  kind = FORCE,
}: {
  value: string
  help?: string
  label?: string
  kind?: QuantityKind
}) {
  const [v, setV] = useState(value)
  return (
    <UnitInput
      label={label}
      kind={kind}
      value={v}
      onChange={setV}
      help={help}
      defaultValue={kind === FORCE ? "500 N" : undefined}
    />
  )
}

function Throws(): ReactNode {
  throw new Error("Gallery: a panel that fails to draw")
}

function Selection() {
  const snap = useSession((s) => s.snapshot)
  if (!snap) return null
  return (
    <SelectionBox
      label="Faces"
      tone="fixture"
      tokens={[
        { kind: "name", name: "hole1", faces: ["f-1" as FaceId] },
        { kind: "face", face: "f-7" as FaceId },
      ]}
      onChange={() => {}}
      snapshot={snap}
    />
  )
}

function SelectionEmpty() {
  const snap = useSession((s) => s.snapshot)
  const [tokens, setTokens] = useState<Token[]>([])
  if (!snap) return null
  return (
    <SelectionBox
      label="Faces"
      tone="fixture"
      tokens={tokens}
      onChange={setTokens}
      snapshot={snap}
    />
  )
}

export const entries: GalleryEntry[] = [
  {
    id: "logo-mark",
    area: "chrome",
    component: "Logo",
    state: "mark, colour, 16 and 32",
    render: () => (
      <div className="flex items-center gap-4">
        <Logo variant="mark" decorative={false} />
        <Logo variant="mark" decorative={false} size={32} />
      </div>
    ),
  },
  {
    id: "logo-wordmark",
    area: "chrome",
    component: "Logo",
    state: "wordmark, colour and mono",
    render: () => (
      <div className="flex items-center gap-6">
        <Logo variant="wordmark" size={20} />
        <Logo variant="wordmark" tone="mono" size={20} />
      </div>
    ),
  },
  {
    id: "author-badge-agent",
    area: "chrome",
    component: "AuthorBadge",
    state: "agent",
    render: () => <AuthorBadge author={{ kind: "agent", name: "Claude Code" }} />,
  },
  {
    id: "author-badge-human",
    area: "chrome",
    component: "AuthorBadge",
    state: "human",
    render: () => <AuthorBadge author={{ kind: "human", name: "You" }} />,
  },
  {
    id: "author-badge-script",
    area: "chrome",
    component: "AuthorBadge",
    state: "script",
    render: () => <AuthorBadge author={{ kind: "script", name: "Maya" }} />,
  },
  {
    id: "agent-mark-rest",
    area: "chrome",
    component: "AgentMark",
    state: "at rest",
    render: () => <AgentMark />,
  },
  {
    id: "agent-mark-working",
    area: "chrome",
    component: "AgentMark",
    state: "working",
    render: () => <AgentMark working />,
  },
  {
    id: "field-row-text",
    area: "chrome",
    component: "FieldRow",
    state: "a text input with help",
    width: 320,
    render: () => (
      <FieldRow
        label="Study name"
        htmlFor="gallery-field-row"
        help="Shown in the tree and the report."
      >
        <Input id="gallery-field-row" defaultValue="Static study" className="h-7" />
      </FieldRow>
    ),
  },
  {
    id: "field-row-long-label",
    area: "chrome",
    component: "FieldRow",
    state: "a label longer than its column",
    width: 320,
    render: () => (
      <FieldRow label="Maximum displacement allowed" htmlFor="gallery-field-row-long">
        <Input id="gallery-field-row-long" defaultValue="3 mm" className="num h-7" />
      </FieldRow>
    ),
  },
  {
    id: "unit-input-valid",
    area: "chrome",
    component: "UnitInput",
    state: "valid, with help",
    width: 320,
    render: () => <Unit value="750 N" help="Total force, shared by the faces by area." />,
  },
  {
    id: "unit-input-invalid",
    area: "chrome",
    component: "UnitInput",
    state: "invalid unit",
    width: 320,
    render: () => <Unit value="750 kg/m" />,
  },
  {
    id: "middle-name-widths",
    area: "chrome",
    component: "MiddleName",
    state: "file, set and short names at three widths",
    width: 480,
    render: () => (
      <div className="flex flex-col gap-2 text-sm">
        {[96, 180, 420].flatMap((w) =>
          [
            "SUP-4471-02_Mounting-Bracket_Al6061-T6_RevC_FINAL.step",
            "holes.mount.base_flange.counterbored_M8x1.25",
            "hole3",
          ].map((name) => (
            <div key={`${w}-${name}`} style={{ width: w }} className="flex">
              <MiddleName name={name} />
            </div>
          )),
        )}
      </div>
    ),
  },
  {
    id: "unit-input-density-echo",
    area: "chrome",
    component: "UnitInput",
    state: "density in kg/m³, echoed in g/cm³",
    width: 440,
    render: () => (
      <Unit
        label="Mass density"
        kind={{ dimension: "density", sign: "positive" }}
        value="2700 kg/m^3"
      />
    ),
  },
  {
    id: "unit-input-empty",
    area: "chrome",
    component: "UnitInput",
    state: "empty",
    width: 320,
    render: () => <Unit value="" />,
  },
  {
    id: "tip-open",
    area: "chrome",
    component: "Tip",
    state: "open, with shortcut",
    width: 280,
    render: () => (
      <div className="pt-12 pl-16">
        <OpenOnMount hover>
          <Tip label="Run study" shortcut="mod+r" side="top">
            <Button variant="outline" size="sm">
              Run
            </Button>
          </Tip>
        </OpenOnMount>
      </div>
    ),
  },
  {
    id: "menus-open",
    area: "chrome",
    component: "menus",
    state: "action menu open",
    width: 280,
    render: () => (
      <div className="h-56">
        <OpenOnMount>
          <ActionMenu
            trigger={
              <Button variant="ghost" size="icon" aria-label="More">
                <Icon name="ellipsis" size="md" />
              </Button>
            }
            items={[
              {
                label: "Edit",
                icon: "square-dashed-mouse-pointer",
                onSelect: () => {},
                shortcut: "Enter",
              },
              { label: "Suppress", icon: "square", onSelect: () => {}, checked: false },
              {
                label: "Rename",
                icon: "chevrons-left-right",
                onSelect: () => {},
                disabled: true,
                hint: "Not for results",
              },
              {
                label: "Delete",
                icon: "circle-x",
                onSelect: () => {},
                danger: true,
                separatorBefore: true,
              },
            ]}
          />
        </OpenOnMount>
      </div>
    ),
  },
  {
    id: "panel-boundary-error",
    area: "chrome",
    component: "PanelBoundary",
    state: "error",
    width: 320,
    render: () => (
      <PanelBoundary name="inspector">
        <Throws />
      </PanelBoundary>
    ),
  },
  ...(
    [
      ["selection-box-query-suggestions", "query, suggestions open", "%CY", "idle"],
      ["selection-box-query-match", "query, live match preview", "%CYLINDER and |Z", "match"],
      ["selection-box-query-error", "query, parse error", ">>Z", "error"],
    ] as const
  ).map(([id, state, text, until]): GalleryEntry => ({
    id,
    area: "chrome",
    component: "SelectionBox",
    state,
    width: 320,
    render: () => (
      <div className="h-72">
        <Seeded setup={() => mockStudy().then(() => undefined)}>
          <TypeOnMount text={text} until={until}>
            <SelectionEmpty />
          </TypeOnMount>
        </Seeded>
      </div>
    ),
  })),
  {
    id: "selection-box-fixture",
    area: "chrome",
    component: "SelectionBox",
    state: "fixture, two picks",
    width: 320,
    render: () => (
      <Seeded setup={() => mockStudy().then(() => undefined)}>
        <Selection />
      </Seeded>
    ),
  },
  // The two loading indicators (docs/DESIGN.md: one family, from loading.dev). Each screen that
  // waits shows them in place; these put them side by side at the size they are used.
  {
    id: "spinner-waiting",
    area: "chrome",
    component: "Spinner",
    state: "a wait with no measurable progress, after its 300ms delay",
    width: 240,
    render: () => (
      <p className="flex items-center gap-1.5 text-xs">
        <Spinner label="Connecting" /> Connecting…
      </p>
    ),
  },
  {
    id: "run-stages-all",
    area: "chrome",
    component: "RunStages",
    state: "each run stage beside its word",
    width: 240,
    render: () => (
      <div className="flex flex-col gap-2 text-xs">
        {RUN_STAGES.map((stage) => (
          <p key={stage} className="flex items-center gap-1.5">
            <RunStages stage={stage} />
            <span className="font-medium">{STAGES.find((s) => s.id === stage)?.label}</span>
          </p>
        ))}
      </div>
    ),
  },
]
