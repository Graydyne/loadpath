import { useLayoutEffect, useRef, type ReactNode } from "react"
import type { CommandJson, FaceId } from "@loadpath/contracts"
import { StudyTree } from "@/components/tree/StudyTree"
import { Viewport } from "@/components/viewport/Viewport"
import { geometryNames } from "../../lib/study-view"
import { useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { useViewMenu, type ViewMenu } from "../../state/view-menu"
import { BRACKET_SETUP, mockStudy, Seeded } from "../seed"
import type { GalleryEntry } from "../types"

/*
 * The viewport's right-click menu, Select Other, the selection line and a part shown Y up. Each
 * runs the mock session on the sample bracket; the menus open at a fixed spot of the frame.
 */

interface Head<C extends string> {
  readonly id: string
  readonly component: C
  readonly state: string
}

/** The faces of the bracket's named places ("hole3", "face.bottom"), in that order. */
const facesOf = (...names: readonly string[]): FaceId[] => {
  const snap = useSession.getState().snapshot
  const all = snap === null ? [] : geometryNames(snap)
  return names.flatMap((n) => (all.find((g) => g.name === n)?.faces ?? []) as FaceId[])
}

/** Where a menu opens in the frame, in its own pixels. */
const SPOT = { x: 420, y: 250 } as const

/** A menu to open: which, on what faces, and which row's face to show through the part. */
interface MenuAsk {
  readonly kind: ViewMenu["kind"]
  readonly faces: () => readonly FaceId[]
  readonly xray?: number
}

/** Opens a viewport menu once the frame is laid out, at SPOT inside it. */
function OpenMenu({
  ask,
  height,
  children,
}: {
  ask: MenuAsk | null
  height: number
  children: ReactNode
}) {
  const frame = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = frame.current
    if (el === null || ask === null) return
    const r = el.getBoundingClientRect()
    const faces = ask.faces()
    const menus = useViewMenu.getState()
    menus.open({ kind: ask.kind, spot: { x: r.left + SPOT.x, y: r.top + SPOT.y, faces } })
    const shown = ask.xray === undefined ? undefined : faces[ask.xray]
    if (shown !== undefined) menus.showXray(shown)
    return () => useViewMenu.getState().close()
  }, [ask])
  return (
    <div ref={frame} className="relative overflow-hidden" style={{ height }}>
      {children}
    </div>
  )
}

const settle = () => new Promise<void>((r) => setTimeout(r, 400))

/** The frame's height, and whether the study tree heads the left column as in the workspace. */
interface Room {
  readonly height: number
  readonly tree: boolean
}

const frame = <C extends string>(
  head: Head<C>,
  setup: () => Promise<void>,
  ask: MenuAsk | null = null,
  { height, tree }: Room = { height: 600, tree: false },
): GalleryEntry => ({
  ...head,
  area: "viewport-legend",
  width: 960,
  render: () => (
    <Seeded
      setup={async () => {
        const { theme } = useUi.getState()
        useUi.setState({ ...useUi.getInitialState(), theme })
        useViewMenu.getState().close()
        await setup()
        await settle()
      }}
    >
      <OpenMenu ask={ask} height={height}>
        <Viewport layout="beside" sidebar={tree ? <StudyTree /> : null} />
      </OpenMenu>
    </Seeded>
  ),
})

const study = (commands: readonly CommandJson[] = BRACKET_SETUP) =>
  mockStudy({ commands }).then(() => undefined)
const select = (...names: readonly string[]) => useUi.setState({ selection: facesOf(...names) })

export const entries: GalleryEntry[] = [
  frame(
    {
      id: "viewport-menu-face",
      component: "ViewportMenus",
      state: "right-click on a face with faces behind it",
    },
    () => study(),
    { kind: "context", faces: () => facesOf("hole3", "face.bottom") },
  ),
  frame(
    { id: "viewport-menu-empty", component: "ViewportMenus", state: "right-click on empty space" },
    () => study(),
    { kind: "context", faces: () => [] },
  ),
  frame(
    {
      id: "viewport-menu-results",
      component: "ViewportMenus",
      state: "right-click on a face of the results",
    },
    () => mockStudy({ run: true }).then(() => undefined),
    { kind: "context", faces: () => facesOf("hole3") },
  ),
  frame(
    {
      id: "viewport-select-other",
      component: "ViewportMenus",
      state: "select other: every face under the pointer, the second shown through the part",
    },
    () => study(),
    { kind: "other", faces: () => facesOf("hole3", "face.bottom"), xray: 1 },
  ),
  frame(
    { id: "selection-line-one", component: "SelectionLine", state: "one face selected" },
    async () => {
      await study()
      select("hole3")
    },
  ),
  frame(
    { id: "selection-line-several", component: "SelectionLine", state: "several faces selected" },
    async () => {
      await study()
      select("hole1", "hole2", "face.bottom")
    },
  ),
  frame(
    { id: "selection-line-none", component: "SelectionLine", state: "nothing selected: no line" },
    () => study(),
  ),
  // The line sat over the legend's foot once the tree and the legend filled the left column.
  ...[600, 520].map((height) =>
    frame(
      {
        id: `selection-line-legend-${height}`,
        component: "SelectionLine",
        state: `a face selected on the results, under the tree and the legend, ${height}px tall`,
      },
      async () => {
        await mockStudy({ run: true })
        select("hole3")
      },
      null,
      { height, tree: true },
    ),
  ),
  frame({ id: "viewport-y-up", component: "Viewport", state: "a part shown Y up" }, () =>
    study([...BRACKET_SETUP, { cmd: "study.set", up: "+Y" }]),
  ),
]
