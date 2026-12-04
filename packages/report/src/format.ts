export const shortHash = (h: string): string => (h.length > 12 ? `${h.slice(0, 12)}…` : h)
