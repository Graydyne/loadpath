import { inflateRawSync } from "node:zlib"

/*
 * Read single members of a large zip archive over HTTP range requests, without downloading the
 * whole archive. SimJEB ships each kind of file for all 381 brackets in one multi-gigabyte zip;
 * a benchmark sample needs a few megabytes of it.
 */

export interface ZipMember {
  readonly name: string
  readonly method: number
  readonly compressedSize: number
  readonly size: number
  readonly localHeaderOffset: number
}

export interface RemoteZip {
  readonly url: string
  readonly members: ReadonlyMap<string, ZipMember>
}

const range = async (url: string, start: number, end: number): Promise<Buffer> => {
  const response = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } })
  if (response.status !== 206) {
    throw new Error(`range ${start}-${end} of ${url}: HTTP ${response.status}`)
  }
  return Buffer.from(await response.arrayBuffer())
}

/** The archive's central directory (ZIP32 and ZIP64). */
export const openRemoteZip = async (url: string, size: number): Promise<RemoteZip> => {
  const tailStart = Math.max(0, size - 65_557)
  const tail = await range(url, tailStart, size - 1)
  const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (eocd < 0) throw new Error(`${url}: no end of central directory`)
  let entries = tail.readUInt16LE(eocd + 10)
  let cdSize = tail.readUInt32LE(eocd + 12)
  let cdOffset = tail.readUInt32LE(eocd + 16)
  if (cdOffset === 0xffffffff || entries === 0xffff) {
    const locator = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]))
    const zip64At = Number(tail.readBigUInt64LE(locator + 8)) - tailStart
    entries = Number(tail.readBigUInt64LE(zip64At + 32))
    cdSize = Number(tail.readBigUInt64LE(zip64At + 40))
    cdOffset = Number(tail.readBigUInt64LE(zip64At + 48))
  }
  const cd = await range(url, cdOffset, cdOffset + cdSize - 1)
  const members = new Map<string, ZipMember>()
  let p = 0
  for (let i = 0; i < entries && cd.readUInt32LE(p) === 0x02014b50; i++) {
    const method = cd.readUInt16LE(p + 10)
    let compressedSize = cd.readUInt32LE(p + 20)
    let fileSize = cd.readUInt32LE(p + 24)
    const nameLength = cd.readUInt16LE(p + 28)
    const extraLength = cd.readUInt16LE(p + 30)
    const commentLength = cd.readUInt16LE(p + 32)
    let localHeaderOffset = cd.readUInt32LE(p + 42)
    const name = cd.toString("utf8", p + 46, p + 46 + nameLength)
    // ZIP64 extra field: the 64-bit values replace the saturated 32-bit ones, in this order.
    let e = p + 46 + nameLength
    const extraEnd = e + extraLength
    while (e + 4 <= extraEnd) {
      const id = cd.readUInt16LE(e)
      const length = cd.readUInt16LE(e + 2)
      if (id === 0x0001) {
        let q = e + 4
        if (fileSize === 0xffffffff) [fileSize, q] = [Number(cd.readBigUInt64LE(q)), q + 8]
        if (compressedSize === 0xffffffff) {
          ;[compressedSize, q] = [Number(cd.readBigUInt64LE(q)), q + 8]
        }
        if (localHeaderOffset === 0xffffffff) localHeaderOffset = Number(cd.readBigUInt64LE(q))
      }
      e += 4 + length
    }
    members.set(name, { name, method, compressedSize, size: fileSize, localHeaderOffset })
    p = extraEnd + commentLength
  }
  return { url, members }
}

/** One member's bytes, inflated. */
export const readMember = async (zip: RemoteZip, member: ZipMember): Promise<Buffer> => {
  const header = await range(zip.url, member.localHeaderOffset, member.localHeaderOffset + 29)
  if (header.readUInt32LE(0) !== 0x04034b50) throw new Error(`${member.name}: bad local header`)
  const dataStart =
    member.localHeaderOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
  const data = await range(zip.url, dataStart, dataStart + member.compressedSize - 1)
  if (member.method === 0) return data
  if (member.method === 8) return inflateRawSync(data)
  throw new Error(`${member.name}: compression method ${member.method} not supported`)
}
