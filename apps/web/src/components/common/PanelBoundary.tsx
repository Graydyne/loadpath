import { Component, type ReactNode } from "react"
import { Button } from "@/components/ui/button"

interface Props {
  /** How the panel is named in the message: "3D view", "inspector". */
  readonly name: string
  readonly children: ReactNode
}
interface State {
  readonly error: Error | null
}

/** Keeps a crash inside one panel; the tree, Run, the activity dock and undo stay usable. */
export class PanelBoundary extends Component<Props, State> {
  override state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  override componentDidCatch(error: Error) {
    console.error(`[${this.props.name}]`, error)
  }

  override render() {
    if (!this.state.error) return this.props.children
    return (
      <div role="alert" className="flex h-full flex-col items-start justify-center gap-2 p-4">
        <p className="text-sm font-semibold">The {this.props.name} stopped drawing.</p>
        <p className="text-xs text-muted-foreground">
          {this.state.error.message}. Undo the last change or try again.
        </p>
        <Button size="sm" variant="outline" onClick={() => this.setState({ error: null })}>
          Try again
        </Button>
      </div>
    )
  }
}
