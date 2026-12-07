/*
 * The solved volume as a VTK XML UnstructuredGrid (.vtu) for ParaView and anything built on VTK.
 * Format: "VTK File Formats", XML file formats (docs.vtk.org): version 1.0, little endian, UInt64
 * block headers, every array appended as raw binary after one "_". Each block is its byte count
 * (UInt64) then the bytes; a DataArray's `offset` is where its block starts, counted from the byte
 * after the "_". Values are written at the solver's full precision (Float64).
 */

/** VTK_QUADRATIC_TETRA. Its nodes are the corners, then the edges 01 12 20 03 13 23: C3D10's order. */
export const VTK_QUADRATIC_TETRA = 24

type VtuType = "Float64" | "Int64" | "UInt8"

/** One nodal field: its name, components per node and values (node-major). */
export interface VtuField {
  readonly name: string
  readonly components: 1 | 3
  readonly values: ArrayLike<number>
  readonly type?: "Float64" | "UInt8"
}

export interface VtuInput {
  /** xyz per node, mm. */
  readonly nodes: ArrayLike<number>
  /** 10 node indices per C3D10 element. */
  readonly elements: ArrayLike<number>
  readonly fields: readonly VtuField[]
}

interface Block {
  readonly type: VtuType
  readonly bytes: Uint8Array
}

const BYTES: { readonly [T in VtuType]: number } = { Float64: 8, Int64: 8, UInt8: 1 }

const pack = (type: VtuType, values: ArrayLike<number>): Block => {
  const n = values.length
  const bytes = new Uint8Array(n * BYTES[type])
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < n; i++) {
    const v = values[i] ?? 0
    if (type === "Float64") view.setFloat64(i * 8, v, true)
    else if (type === "Int64") view.setBigInt64(i * 8, BigInt(v), true)
    else bytes[i] = v
  }
  return { type, bytes }
}

const escape = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;")

/** The .vtu file's bytes. */
export function writeVtu(input: VtuInput): Uint8Array {
  const points = input.nodes.length / 3
  const cells = input.elements.length / 10
  const offsets = Array.from({ length: cells }, (_, i) => (i + 1) * 10)
  const blocks: Block[] = []
  let at = 0
  /** The DataArray tag for one appended block, its offset counted as it is added. */
  const array = (block: Block, attributes: string): string => {
    const tag = `<DataArray type="${block.type}" ${attributes} format="appended" offset="${at}"/>`
    blocks.push(block)
    at += 8 + block.bytes.length
    return tag
  }
  const pointData = input.fields.map((f) =>
    array(
      pack(f.type ?? "Float64", f.values),
      `Name="${escape(f.name)}" NumberOfComponents="${f.components}"`,
    ),
  )
  const firstScalar = input.fields.find((f) => f.components === 1)
  const firstVector = input.fields.find((f) => f.components === 3)
  const pointAttributes = [
    ...(firstScalar === undefined ? [] : [`Scalars="${escape(firstScalar.name)}"`]),
    ...(firstVector === undefined ? [] : [`Vectors="${escape(firstVector.name)}"`]),
  ].join(" ")
  const pointsTag = array(pack("Float64", input.nodes), 'Name="Points" NumberOfComponents="3"')
  const connectivity = array(pack("Int64", input.elements), 'Name="connectivity"')
  const offsetTag = array(pack("Int64", offsets), 'Name="offsets"')
  const types = array(
    pack("UInt8", new Uint8Array(cells).fill(VTK_QUADRATIC_TETRA)),
    'Name="types"',
  )
  const xml = [
    '<?xml version="1.0"?>',
    '<VTKFile type="UnstructuredGrid" version="1.0" byte_order="LittleEndian" header_type="UInt64">',
    "  <UnstructuredGrid>",
    `    <Piece NumberOfPoints="${points}" NumberOfCells="${cells}">`,
    `      <PointData${pointAttributes === "" ? "" : ` ${pointAttributes}`}>`,
    ...pointData.map((t) => `        ${t}`),
    "      </PointData>",
    "      <Points>",
    `        ${pointsTag}`,
    "      </Points>",
    "      <Cells>",
    `        ${connectivity}`,
    `        ${offsetTag}`,
    `        ${types}`,
    "      </Cells>",
    "    </Piece>",
    "  </UnstructuredGrid>",
    '  <AppendedData encoding="raw">',
    "   _",
  ].join("\n")
  const head = new TextEncoder().encode(xml)
  const tail = new TextEncoder().encode("\n  </AppendedData>\n</VTKFile>\n")
  const out = new Uint8Array(head.length + at + tail.length)
  out.set(head)
  let o = head.length
  for (const b of blocks) {
    new DataView(out.buffer).setBigUint64(o, BigInt(b.bytes.length), true)
    out.set(b.bytes, o + 8)
    o += 8 + b.bytes.length
  }
  out.set(tail, o)
  return out
}
