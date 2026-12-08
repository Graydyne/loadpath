/*
 * Reads what a native binary links against, straight from its bytes, for all three formats we
 * ship. Parsing here (instead of shelling out to otool, readelf or dumpbin) means one tested
 * module answers the same question on every build host, including cross-checks of another
 * platform's binaries.
 */

export interface MachO {
  readonly format: "macho"
  /** LC_ID_DYLIB, for a dylib. */
  readonly id: string | null
  /** LC_LOAD_DYLIB, LC_LOAD_WEAK_DYLIB, LC_REEXPORT_DYLIB, LC_LAZY_LOAD_DYLIB, LC_LOAD_UPWARD_DYLIB. */
  readonly deps: readonly string[]
  readonly rpaths: readonly string[]
  readonly executable: boolean
  /**
   * The oldest macOS it runs on ("11.0"), from LC_BUILD_VERSION or LC_VERSION_MIN_MACOSX; the
   * newest of a universal binary's slices; null when it names none.
   */
  readonly minOs: string | null
}

export interface Elf {
  readonly format: "elf"
  readonly soname: string | null
  /** DT_NEEDED. */
  readonly deps: readonly string[]
  /** DT_RUNPATH, else DT_RPATH, split on ":". */
  readonly rpaths: readonly string[]
}

export interface Pe {
  readonly format: "pe"
  /** Imported and delay-loaded DLL names, as written. */
  readonly deps: readonly string[]
}

export type Binary = MachO | Elf | Pe

const cstring = (buf: Buffer, offset: number): string => {
  const end = buf.indexOf(0, offset)
  return buf.toString("utf8", offset, end === -1 ? buf.length : end)
}

// Literal unsigned values: `0x1c | 0x80000000` is a negative number in JavaScript.
const LC_ID_DYLIB = 0xd
const LC_RPATH = 0x8000001c
const DYLIB_LOADS = new Set([
  0xc, // LC_LOAD_DYLIB
  0x80000018, // LC_LOAD_WEAK_DYLIB
  0x8000001f, // LC_REEXPORT_DYLIB
  0x20, // LC_LAZY_LOAD_DYLIB
  0x80000023, // LC_LOAD_UPWARD_DYLIB
])
const LC_VERSION_MIN_MACOSX = 0x24
const LC_BUILD_VERSION = 0x32
const MH_EXECUTE = 2

/** A Mach-O version, xxxx.yy.zz in nibbles, as "major.minor" (or "major.minor.patch"). */
const machVersion = (v: number): string => {
  const patch = v & 0xff
  return `${v >>> 16}.${(v >>> 8) & 0xff}${patch === 0 ? "" : `.${patch}`}`
}

/** Compare dotted versions numerically: negative when a is older. */
export const compareVersions = (a: string, b: string): number => {
  const pa = a.split(".").map(Number)
  const pb = b.split(".").map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

const readThinMachO = (buf: Buffer): MachO => {
  const magic = buf.readUInt32LE(0)
  const is64 = magic === 0xfeedfacf
  if (!is64 && magic !== 0xfeedface) throw new Error("not a little-endian Mach-O image")
  const filetype = buf.readUInt32LE(12)
  const ncmds = buf.readUInt32LE(16)
  let offset = is64 ? 32 : 28
  let id: string | null = null
  const deps: string[] = []
  const rpaths: string[] = []
  let minOs: string | null = null
  for (let i = 0; i < ncmds; i++) {
    const cmd = buf.readUInt32LE(offset)
    const size = buf.readUInt32LE(offset + 4)
    // LC_BUILD_VERSION: platform at +8, minos at +12. LC_VERSION_MIN_MACOSX: version at +8.
    if (cmd === LC_BUILD_VERSION) minOs = machVersion(buf.readUInt32LE(offset + 12))
    else if (cmd === LC_VERSION_MIN_MACOSX) minOs = machVersion(buf.readUInt32LE(offset + 8))
    else if (cmd === LC_ID_DYLIB) id = cstring(buf, offset + buf.readUInt32LE(offset + 8))
    else if (DYLIB_LOADS.has(cmd)) deps.push(cstring(buf, offset + buf.readUInt32LE(offset + 8)))
    else if (cmd === LC_RPATH) rpaths.push(cstring(buf, offset + buf.readUInt32LE(offset + 8)))
    offset += size
  }
  return { format: "macho", id, deps, rpaths, executable: filetype === MH_EXECUTE, minOs }
}

const readMachO = (buf: Buffer): MachO => {
  if (buf.readUInt32BE(0) !== 0xcafebabe) return readThinMachO(buf)
  // Universal binary: the union of its slices.
  const count = buf.readUInt32BE(4)
  const slices: MachO[] = []
  for (let i = 0; i < count; i++) {
    const entry = 8 + i * 20
    const start = buf.readUInt32BE(entry + 8)
    const size = buf.readUInt32BE(entry + 12)
    slices.push(readThinMachO(buf.subarray(start, start + size)))
  }
  const union = (pick: (m: MachO) => readonly string[]) => [...new Set(slices.flatMap(pick))]
  return {
    format: "macho",
    id: slices[0]?.id ?? null,
    deps: union((m) => m.deps),
    rpaths: union((m) => m.rpaths),
    executable: slices.some((m) => m.executable),
    minOs: slices
      .map((m) => m.minOs)
      .filter((v) => v !== null)
      .reduce<string | null>((a, b) => (a === null || compareVersions(b, a) > 0 ? b : a), null),
  }
}

/** Mach-O CPU types (mach/machine.h). */
const CPU_NAMES: ReadonlyMap<number, string> = new Map([
  [0x01000007, "x86_64"],
  [0x0100000c, "arm64"],
  [0x00000007, "i386"],
  [0x0000000c, "arm"],
])
const cpuName = (cpu: number) => CPU_NAMES.get(cpu) ?? `cpu 0x${cpu.toString(16)}`

/**
 * The CPU of a thin Mach-O, or of each slice of a universal one, from the file's first bytes
 * (the header is enough: a few kB covers any universal binary's slice table); null when the bytes
 * are not a Mach-O.
 */
export const machArches = (head: Buffer): readonly string[] | null => {
  if (head.length < 8) return null
  const le = head.readUInt32LE(0)
  if (le === 0xfeedfacf || le === 0xfeedface) return [cpuName(head.readUInt32LE(4))]
  // 0xcafebabe is also a Java class file; those have a large version where nfat_arch would be.
  const count = head.readUInt32BE(4)
  if (head.readUInt32BE(0) !== 0xcafebabe || count >= 32 || head.length < 8 + count * 20)
    return null
  return Array.from({ length: count }, (_, i) => cpuName(head.readUInt32BE(8 + i * 20)))
}

const PT_LOAD = 1
const PT_DYNAMIC = 2
const DT_NEEDED = 1n
const DT_STRTAB = 5n
const DT_SONAME = 14n
const DT_RPATH = 15n
const DT_RUNPATH = 29n

const readElf = (buf: Buffer): Elf => {
  if (buf[4] !== 2 || buf[5] !== 1) throw new Error("only 64-bit little-endian ELF is supported")
  const phoff = Number(buf.readBigUInt64LE(32))
  const phentsize = buf.readUInt16LE(54)
  const phnum = buf.readUInt16LE(56)
  const loads: { vaddr: bigint; offset: bigint; filesz: bigint }[] = []
  let dynamic: { offset: number; size: number } | null = null
  for (let i = 0; i < phnum; i++) {
    const ph = phoff + i * phentsize
    const type = buf.readUInt32LE(ph)
    const offset = buf.readBigUInt64LE(ph + 8)
    const vaddr = buf.readBigUInt64LE(ph + 16)
    const filesz = buf.readBigUInt64LE(ph + 32)
    if (type === PT_LOAD) loads.push({ vaddr, offset, filesz })
    if (type === PT_DYNAMIC) dynamic = { offset: Number(offset), size: Number(filesz) }
  }
  if (dynamic === null) return { format: "elf", soname: null, deps: [], rpaths: [] }
  const toOffset = (vaddr: bigint): number => {
    const seg = loads.find((l) => vaddr >= l.vaddr && vaddr < l.vaddr + l.filesz)
    if (seg === undefined) throw new Error(`ELF address 0x${vaddr.toString(16)} is in no segment`)
    return Number(vaddr - seg.vaddr + seg.offset)
  }
  const entries: { tag: bigint; val: bigint }[] = []
  for (let p = dynamic.offset; p < dynamic.offset + dynamic.size; p += 16) {
    const tag = buf.readBigInt64LE(p)
    if (tag === 0n) break
    entries.push({ tag, val: buf.readBigUInt64LE(p + 8) })
  }
  const strtab = entries.find((e) => e.tag === DT_STRTAB)
  if (strtab === undefined) throw new Error("ELF dynamic section has no DT_STRTAB")
  const strings = toOffset(strtab.val)
  const str = (e: { val: bigint }) => cstring(buf, strings + Number(e.val))
  const runpath = entries.filter((e) => e.tag === DT_RUNPATH).map(str)
  const rpath = entries.filter((e) => e.tag === DT_RPATH).map(str)
  const soname = entries.find((e) => e.tag === DT_SONAME)
  return {
    format: "elf",
    soname: soname === undefined ? null : str(soname),
    deps: entries.filter((e) => e.tag === DT_NEEDED).map(str),
    rpaths: (runpath.length > 0 ? runpath : rpath)
      .flatMap((r) => r.split(":"))
      .filter((r) => r !== ""),
  }
}

const readPe = (buf: Buffer): Pe => {
  const pe = buf.readUInt32LE(0x3c)
  if (buf.readUInt32LE(pe) !== 0x00004550) throw new Error("no PE signature")
  const coff = pe + 4
  const nsections = buf.readUInt16LE(coff + 2)
  const optSize = buf.readUInt16LE(coff + 16)
  const opt = coff + 20
  const magic = buf.readUInt16LE(opt)
  const dirs = opt + (magic === 0x20b ? 112 : 96)
  const sections: { va: number; vsize: number; raw: number }[] = []
  for (let i = 0; i < nsections; i++) {
    const s = opt + optSize + i * 40
    sections.push({
      vsize: buf.readUInt32LE(s + 8),
      va: buf.readUInt32LE(s + 12),
      raw: buf.readUInt32LE(s + 20),
    })
  }
  const toOffset = (rva: number): number => {
    const s = sections.find((sec) => rva >= sec.va && rva < sec.va + Math.max(sec.vsize, 1))
    if (s === undefined) throw new Error(`PE RVA 0x${rva.toString(16)} is in no section`)
    return rva - s.va + s.raw
  }
  const names = (dirIndex: number, stride: number, nameField: number): string[] => {
    const rva = buf.readUInt32LE(dirs + dirIndex * 8)
    if (rva === 0) return []
    const out: string[] = []
    for (let d = toOffset(rva); ; d += stride) {
      const name = buf.readUInt32LE(d + nameField)
      if (name === 0) break
      out.push(cstring(buf, toOffset(name)))
    }
    return out
  }
  /**
   * DLLs named by forwarded exports (directory 0). A function whose RVA lies inside the export
   * directory is the string "module.function" (or "module.#ordinal"; the module name may keep
   * its ".dll"): the loader loads that DLL to
   * resolve it, though no import entry names it.
   */
  const forwarded = (): string[] => {
    const rva = buf.readUInt32LE(dirs)
    const size = buf.readUInt32LE(dirs + 4)
    if (rva === 0) return []
    const dir = toOffset(rva)
    const count = buf.readUInt32LE(dir + 20)
    const functions = toOffset(buf.readUInt32LE(dir + 28))
    const out: string[] = []
    for (let i = 0; i < count; i++) {
      const f = buf.readUInt32LE(functions + 4 * i)
      if (f < rva || f >= rva + size) continue
      const target = cstring(buf, toOffset(f))
      const dot = target.lastIndexOf(".")
      const dll = target.slice(0, dot)
      // Usually the module name alone ("openblas"); some linkers keep the extension.
      if (dot > 0) out.push(/\.dll$/i.test(dll) ? dll : `${dll}.dll`)
    }
    return out
  }
  // Import directory (1): 20-byte descriptors, Name at +12. Delay imports (13): 32 bytes, +4.
  return {
    format: "pe",
    deps: [...new Set([...names(1, 20, 12), ...names(13, 32, 4), ...forwarded()])],
  }
}

/** The binary in `buf`, or null when it is not a Mach-O, ELF or PE file. */
export const readBinary = (buf: Buffer): Binary | null => {
  if (buf.length < 64) return null
  const le = buf.readUInt32LE(0)
  if (le === 0xfeedfacf || le === 0xfeedface) return readMachO(buf)
  // 0xcafebabe is also a Java class file; those have a large version where nfat_arch would be.
  if (buf.readUInt32BE(0) === 0xcafebabe && buf.readUInt32BE(4) < 32) return readMachO(buf)
  if (buf.readUInt32BE(0) === 0x7f454c46) return readElf(buf)
  if (buf.readUInt16LE(0) === 0x5a4d && buf.readUInt32LE(0x3c) + 4 <= buf.length) {
    return buf.readUInt32LE(buf.readUInt32LE(0x3c)) === 0x00004550 ? readPe(buf) : null
  }
  return null
}

/**
 * DLL file names written as ASCII anywhere in a binary, lower case: the libraries it may load by
 * name at run time with LoadLibraryA, which no import table lists (MKL's mkl_rt loads its
 * kernels this way). UTF-16 is not scanned: every version resource holds its own file name in
 * UTF-16, which would flag zlib.dll for naming zlib1.dll.
 */
export const dllNamesIn = (buf: Buffer): string[] => [
  ...new Set((buf.toString("latin1").match(/[\w.+-]+\.dll\b/gi) ?? []).map((n) => n.toLowerCase())),
]
