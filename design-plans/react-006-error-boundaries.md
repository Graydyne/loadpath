# 006 — Contain crashes in the viewport and inspector

- **Status**: TODO
- **Commit**: unavailable (no commits; working tree of 2026-12-02)
- **Severity**: LOW (missed opportunity, additive)
- **Category**: Bugs & correctness
- **Rule**: Beyond the scan
- **Estimated scope**: 1 new component, 2 files edited, ~60 lines

## Problem

There is no error boundary anywhere in `apps/web/src` (`grep -rn ErrorBoundary apps/web/src` → no hits). `apps/web/src/components/shell/Workspace.tsx:96-115` renders `<Viewport />` and `<Inspector />` directly. Any render-time throw (a malformed tessellation or result blob decoded in `Viewport`/`PartMesh`, a three.js error, an unexpected snapshot shape in a PropertyManager) unmounts the whole React root. The user loses the study tree, the Run button and the activity dock, and sees a blank window. They cannot even undo the command that caused it.

## Target

A small class boundary (React 19 still needs a class for `componentDidCatch`/`getDerivedStateFromError`) that renders an in-panel fallback in the product's voice and a reset:

    // apps/web/src/components/common/PanelBoundary.tsx — new
    import { Component, type ReactNode } from "react"
    import { Button } from "@/components/ui/button"

    interface Props { readonly name: string; readonly children: ReactNode }
    interface State { readonly error: Error | null }

    /** Keeps a crash inside one panel; the rest of the workspace and undo stay usable. */
    export class PanelBoundary extends Component<Props, State> {
      override state: State = { error: null }
      static getDerivedStateFromError(error: Error): State { return { error } }
      override componentDidCatch(error: Error) { console.error(`[${this.props.name}]`, error) }
      override render() {
        if (!this.state.error) return this.props.children
        return (
          <div role="alert" className="flex h-full flex-col items-start justify-center gap-2 p-4">
            <p className="text-[13px] font-semibold">The {this.props.name} stopped drawing.</p>
            <p className="text-xs text-muted-foreground">{this.state.error.message}. Undo the last change or try again.</p>
            <Button size="sm" variant="outline" onClick={() => this.setState({ error: null })}>Try again</Button>
          </div>
        )
      }
    }

## Repo conventions to follow

- shadcn `Button` for actions (`.oxlintrc.json` forbids raw `<button>` outside `ui/`).
- Copy is plain and specific (DESIGN.md).
- Add a row for `common/PanelBoundary.tsx` to the "Components that are not shadcn" table in `apps/web/COMPONENTS.md`: "Error boundary; shadcn has none, and React requires a class component."

## Steps

1. Create `PanelBoundary.tsx` as above. If `override` errors because `noImplicitOverride` is off in `tsconfig.base.json`, drop the keyword.
2. In `Workspace.tsx`, wrap `<Viewport />` (inside `<main>`) in `<PanelBoundary name="3D view">` and `<Inspector />` in `<PanelBoundary name="inspector">`. Key the inspector boundary by the editor kind so opening another editor resets it: read `useUi((s) => s.editor?.kind ?? "none")` and pass it as `key`.
3. Add the COMPONENTS.md row.

## Boundaries

- Do not catch async errors or command failures; those already surface as toasts via `pushToast`.
- No new dependency (`react-error-boundary` is not needed).

## Verification

- **Mechanical**: `pnpm fmt:check && pnpm lint && pnpm typecheck && pnpm test`.
- **Behavior check**: temporarily add `throw new Error("test")` at the top of `Legend`'s render, run a study in `/?mock=1`. The viewport shows "The 3D view stopped drawing." The tree, ribbon, Run and activity dock still work, and ⌘Z works. Remove the throw.
- **Done when**: a forced throw is contained to its panel and the temporary throw is removed.
