/**
 * HTML built from tagged templates. Interpolated values are escaped unless they are `Html`
 * produced by `html` itself, so author names and descriptions (often written by agents)
 * can never inject markup.
 */
export class Html {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value
  }
}

type Part = Html | string | number | null | undefined | false | readonly Part[]

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c)

function render(p: Part): string {
  if (p === null || p === undefined || p === false) return ""
  if (p instanceof Html) return p.value
  if (Array.isArray(p)) return p.map(render).join("")
  return escapeHtml(String(p))
}

export function html(strings: TemplateStringsArray, ...parts: Part[]): Html {
  let out = strings[0] ?? ""
  parts.forEach((p, i) => {
    out += render(p) + (strings[i + 1] ?? "")
  })
  return new Html(out)
}

/** Trusted static markup (icons, CSS). Never pass user data. */
export const raw = (s: string): Html => new Html(s)

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

/** Portable base64 (no Buffer), so the package also works in a browser bundle. */
export function base64(bytes: Uint8Array): string {
  let out = ""
  let i = 0
  for (; i + 2 < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out +=
      (B64[(n >> 18) & 63] ?? "") +
      (B64[(n >> 12) & 63] ?? "") +
      (B64[(n >> 6) & 63] ?? "") +
      (B64[n & 63] ?? "")
  }
  const rest = bytes.length - i
  if (rest === 1) {
    const n = (bytes[i] ?? 0) << 16
    out += `${B64[(n >> 18) & 63] ?? ""}${B64[(n >> 12) & 63] ?? ""}==`
  } else if (rest === 2) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8)
    out += `${B64[(n >> 18) & 63] ?? ""}${B64[(n >> 12) & 63] ?? ""}${B64[(n >> 6) & 63] ?? ""}=`
  }
  return out
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
export const isPng = (b: Uint8Array): boolean => PNG_SIGNATURE.every((v, i) => b[i] === v)
