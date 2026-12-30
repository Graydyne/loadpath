import { createContext, use } from "react"

/** Whether the workspace's canvas is compact (lib/panels `isCompact`); Workspace measures it. */
export const CompactCanvas = createContext(false)

export const useCompact = (): boolean => use(CompactCanvas)
