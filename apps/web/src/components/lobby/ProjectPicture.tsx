import { createContext, useContext, useEffect, useState } from "react"
import { Icon } from "@/components/icon"
import { cn } from "@/lib/utils"
import { useUi } from "@/state/ui-store"

/**
 * Where a project's picture comes from: the session's /thumb route in the app, made-up pictures
 * in the gallery. A file is named by what it shows, so a fetched picture is kept for good.
 */
export type PictureSource = (file: string, signal: AbortSignal) => Promise<Blob>

export const PictureSourceContext = createContext<PictureSource | null>(null)

const urls = new Map<string, string>()

/** The picture of a project in the theme shown, or a quiet placeholder until it exists. */
export function ProjectPicture({
  thumbnail,
  className,
}: {
  /** The key project.list gives; null until the picture is made in the background. */
  thumbnail: string | null
  className?: string
}) {
  const source = useContext(PictureSourceContext)
  const theme = useUi((s) => s.theme)
  const file = thumbnail === null ? null : `${thumbnail}-${theme}.png`
  // Bumped when a fetched picture lands in `urls`, so the card draws it.
  const [, setLoaded] = useState(0)
  const url = file === null ? null : (urls.get(file) ?? null)

  useEffect(() => {
    if (file === null || source === null || urls.has(file)) return
    const abort = new AbortController()
    source(file, abort.signal).then(
      (blob) => {
        urls.set(file, URL.createObjectURL(blob))
        setLoaded((n) => n + 1)
      },
      // Gone or not made yet: the placeholder stays, and the next listing names a new one.
      () => undefined,
    )
    return () => abort.abort()
  }, [file, source])

  return (
    <div className={cn("relative overflow-hidden bg-muted", className)}>
      {url !== null ? (
        <img src={url} alt="" className="size-full object-cover" draggable={false} />
      ) : (
        <div className="flex size-full items-center justify-center text-icon">
          <Icon name="part" size="xl" />
        </div>
      )}
    </div>
  )
}
