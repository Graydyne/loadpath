/*
 * Minimal, valid Mach-O, ELF and PE images holding only what the dependency reader looks at, so
 * the reader is tested on every OS without shipping third-party binaries.
 */

const cstrings = (strings: readonly string[]) => {
  const offsets: number[] = []
  const parts: Buffer[] = []
  let at = 0
  for (const s of strings) {
    offsets.push(at)
    const b = Buffer.from(`${s}\0`)
    parts.push(b)
    at += b.length
  }
  return { offsets, data: Buffer.concat(parts) }
}

const pad8 = (n: number) => (n + 7) & ~7

interface MachOSpec {
  readonly id?: string
  readonly deps?: readonly string[]
  readonly weakDeps?: readonly string[]
  readonly rpaths?: readonly string[]
  readonly executable?: boolean
  /** LC_BUILD_VERSION's minos, e.g. 0x000b0000 for macOS 11.0. */
  readonly minOs?: number
  /** The CPU it is built for; arm64 unless given. */
  readonly cpu?: "arm64" | "x86_64"
}

const CPU_TYPES = { arm64: 0x0100000c, x86_64: 0x01000007 } as const

const buildVersion = (minOs: number) => {
  const b = Buffer.alloc(24)
  b.writeUInt32LE(0x32, 0) // LC_BUILD_VERSION
  b.writeUInt32LE(24, 4)
  b.writeUInt32LE(1, 8) // PLATFORM_MACOS
  b.writeUInt32LE(minOs, 12)
  b.writeUInt32LE(minOs, 16) // sdk
  return b
}

const command = (cmd: number, headerSize: number, text: string) => {
  const size = pad8(headerSize + Buffer.byteLength(text) + 1)
  const b = Buffer.alloc(size)
  b.writeUInt32LE(cmd, 0)
  b.writeUInt32LE(size, 4)
  b.writeUInt32LE(headerSize, 8) // string offset
  b.write(text, headerSize)
  return b
}

/**
 * A thin 64-bit Mach-O with LC_ID_DYLIB, LC_LOAD_DYLIB, LC_LOAD_WEAK_DYLIB, LC_RPATH and
 * LC_BUILD_VERSION.
 */
export const machO = (spec: MachOSpec): Buffer => {
  const cmds = [
    ...(spec.minOs === undefined ? [] : [buildVersion(spec.minOs)]),
    ...(spec.id === undefined ? [] : [command(0xd, 24, spec.id)]),
    ...(spec.deps ?? []).map((d) => command(0xc, 24, d)),
    ...(spec.weakDeps ?? []).map((d) => command(0x80000018, 24, d)),
    ...(spec.rpaths ?? []).map((r) => command(0x8000001c, 12, r)),
  ]
  const header = Buffer.alloc(32)
  header.writeUInt32LE(0xfeedfacf, 0)
  header.writeUInt32LE(CPU_TYPES[spec.cpu ?? "arm64"], 4)
  header.writeUInt32LE(spec.executable === true ? 2 : 6, 12) // MH_EXECUTE or MH_DYLIB
  header.writeUInt32LE(cmds.length, 16)
  header.writeUInt32LE(
    cmds.reduce((n, c) => n + c.length, 0),
    20,
  )
  return Buffer.concat([header, ...cmds])
}

/** Two thin Mach-Os in a universal (fat) wrapper. */
export const fatMachO = (a: Buffer, b: Buffer): Buffer => {
  const head = Buffer.alloc(8 + 2 * 20)
  head.writeUInt32BE(0xcafebabe, 0)
  head.writeUInt32BE(2, 4)
  const first = 4096
  const second = first + a.length
  for (const [i, [offset, size]] of [
    [first, a.length],
    [second, b.length],
  ].entries()) {
    head.writeUInt32BE((i === 0 ? a : b).readUInt32LE(4), 8 + i * 20) // the slice's cputype
    head.writeUInt32BE(offset ?? 0, 8 + i * 20 + 8)
    head.writeUInt32BE(size ?? 0, 8 + i * 20 + 12)
  }
  return Buffer.concat([head, Buffer.alloc(first - head.length), a, b])
}

interface ElfSpec {
  readonly soname?: string
  readonly needed?: readonly string[]
  readonly runpath?: string
  readonly rpath?: string
}

/** A 64-bit little-endian ELF with one PT_LOAD at a non-zero address and a PT_DYNAMIC. */
export const elf = (spec: ElfSpec): Buffer => {
  const strings = cstrings([
    "",
    ...(spec.needed ?? []),
    spec.soname ?? "",
    spec.runpath ?? "",
    spec.rpath ?? "",
  ])
  const needed = spec.needed ?? []
  const at = (i: number) => strings.offsets[i] ?? 0
  const entries: [bigint, bigint][] = [
    ...needed.map((_, i): [bigint, bigint] => [1n, BigInt(at(i + 1))]),
    ...(spec.soname === undefined
      ? []
      : [[14n, BigInt(at(needed.length + 1))] as [bigint, bigint]]),
    ...(spec.runpath === undefined
      ? []
      : [[29n, BigInt(at(needed.length + 2))] as [bigint, bigint]]),
    ...(spec.rpath === undefined ? [] : [[15n, BigInt(at(needed.length + 3))] as [bigint, bigint]]),
  ]
  const base = 0x400000n
  const phoff = 64
  const dynOff = phoff + 2 * 56
  const dynSize = (entries.length + 2) * 16 // + DT_STRTAB + DT_NULL
  const strOff = dynOff + dynSize
  const total = strOff + strings.data.length
  const b = Buffer.alloc(total)
  b.write("\x7fELF", 0, "latin1")
  b[4] = 2 // 64-bit
  b[5] = 1 // little endian
  b.writeBigUInt64LE(BigInt(phoff), 32)
  b.writeUInt16LE(56, 54)
  b.writeUInt16LE(2, 56)
  const ph = (i: number, type: number, offset: number, size: number) => {
    const p = phoff + i * 56
    b.writeUInt32LE(type, p)
    b.writeBigUInt64LE(BigInt(offset), p + 8)
    b.writeBigUInt64LE(base + BigInt(offset), p + 16)
    b.writeBigUInt64LE(BigInt(size), p + 32)
  }
  ph(0, 1, 0, total)
  ph(1, 2, dynOff, dynSize)
  const dyn: [bigint, bigint][] = [[5n, base + BigInt(strOff)], ...entries, [0n, 0n]]
  dyn.forEach(([tag, val], i) => {
    b.writeBigInt64LE(tag, dynOff + i * 16)
    b.writeBigUInt64LE(val, dynOff + i * 16 + 8)
  })
  strings.data.copy(b, strOff)
  return b
}

/** A PE32+ image with an import directory and a delay-import directory. */
/**
 * A PE32+ image with one section holding the import and delay-import directories and, when
 * `forwards` is given, an export directory whose functions forward to other DLLs
 * ("openblas.dgemm_": the loader loads openblas.dll to resolve them, with no import entry).
 */
export const pe = (
  imports: readonly string[],
  delayed: readonly string[] = [],
  forwards: readonly string[] = [],
): Buffer => {
  const peOff = 0x80
  const optOff = peOff + 24
  const optSize = 112 + 16 * 8
  const secTable = optOff + optSize
  const raw = 0x400
  const va = 0x1000
  const impSize = (imports.length + 1) * 20
  const delaySize = (delayed.length + 1) * 32
  const exportDir = 40
  const exportFunctions = forwards.length * 4
  const names = cstrings([...imports, ...delayed, ...forwards])
  const exportOff = impSize + delaySize
  const namesOff = exportOff + exportDir + exportFunctions
  const section = Buffer.alloc(namesOff + names.data.length)
  imports.forEach((_, i) =>
    section.writeUInt32LE(va + namesOff + (names.offsets[i] ?? 0), i * 20 + 12),
  )
  delayed.forEach((_, i) =>
    section.writeUInt32LE(
      va + namesOff + (names.offsets[imports.length + i] ?? 0),
      impSize + i * 32 + 4,
    ),
  )
  // IMAGE_EXPORT_DIRECTORY: NumberOfFunctions at +20, AddressOfFunctions at +28. A function RVA
  // inside the export directory's range is a forwarder string.
  section.writeUInt32LE(forwards.length, exportOff + 20)
  section.writeUInt32LE(va + exportOff + exportDir, exportOff + 28)
  forwards.forEach((_, i) =>
    section.writeUInt32LE(
      va + namesOff + (names.offsets[imports.length + delayed.length + i] ?? 0),
      exportOff + exportDir + i * 4,
    ),
  )
  names.data.copy(section, namesOff)
  const b = Buffer.alloc(raw + section.length)
  b.write("MZ", 0, "latin1")
  b.writeUInt32LE(peOff, 0x3c)
  b.write("PE\0\0", peOff, "latin1")
  b.writeUInt16LE(1, peOff + 4 + 2) // one section
  b.writeUInt16LE(optSize, peOff + 4 + 16)
  b.writeUInt16LE(0x20b, optOff)
  const dirs = optOff + 112
  if (forwards.length > 0) {
    b.writeUInt32LE(va + exportOff, dirs)
    b.writeUInt32LE(section.length - exportOff, dirs + 4)
  }
  if (imports.length > 0) b.writeUInt32LE(va, dirs + 8)
  if (delayed.length > 0) b.writeUInt32LE(va + impSize, dirs + 13 * 8)
  b.write(".rdata", secTable, "latin1")
  b.writeUInt32LE(section.length, secTable + 8)
  b.writeUInt32LE(va, secTable + 12)
  b.writeUInt32LE(section.length, secTable + 16)
  b.writeUInt32LE(raw, secTable + 20)
  section.copy(b, raw)
  return b
}
