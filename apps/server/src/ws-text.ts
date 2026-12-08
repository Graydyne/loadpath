import type { RawData } from "ws"

/** A WebSocket message's text: one buffer, an ArrayBuffer or fragments, read as UTF-8. */
export const messageText = (data: RawData): string => {
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8")
  if (Buffer.isBuffer(data)) return data.toString("utf8")
  return Buffer.from(data).toString("utf8")
}
