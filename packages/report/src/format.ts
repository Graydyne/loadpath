/** "2 December 2026, 21:30 UTC". UTC so the output does not depend on the machine. */
export function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const date = d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
  const time = d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  })
  return `${date}, ${time} UTC`
}

export const shortHash = (h: string): string => (h.length > 12 ? `${h.slice(0, 12)}…` : h)
