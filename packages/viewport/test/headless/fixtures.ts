/** Procedural test parts tessellated the way CAD tessellations are: vertices duplicated per face. */

export interface TestSurface {
  positions: Float32Array
  indices: Uint32Array
  faceIds: Uint32Array
}

class Builder {
  readonly pos: number[] = []
  readonly idx: number[] = []
  readonly face: number[] = []
  nextFace = 0

  /** A subdivided planar quad: origin o, edge vectors u and v, n×m cells. */
  quad(
    o: number[],
    u: number[],
    v: number[],
    n: number,
    m: number,
    faceId = this.nextFace++,
  ): number {
    const base = this.pos.length / 3
    for (let j = 0; j <= m; j++)
      for (let i = 0; i <= n; i++)
        for (let c = 0; c < 3; c++)
          this.pos.push((o[c] ?? 0) + ((u[c] ?? 0) * i) / n + ((v[c] ?? 0) * j) / m)
    for (let j = 0; j < m; j++) {
      for (let i = 0; i < n; i++) {
        const a = base + j * (n + 1) + i
        this.idx.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1)
        this.face.push(faceId, faceId)
      }
    }
    return faceId
  }

  /** Axis-aligned box from min to max, cell size h. Returns face ids in order −X +X −Y +Y −Z +Z. */
  box(min: number[], max: number[], h: number): number[] {
    const [x0 = 0, y0 = 0, z0 = 0] = min
    const [x1 = 0, y1 = 0, z1 = 0] = max
    const dx = x1 - x0
    const dy = y1 - y0
    const dz = z1 - z0
    const c = (l: number) => Math.max(1, Math.round(l / h))
    return [
      this.quad([x0, y0, z0], [0, 0, dz], [0, dy, 0], c(dz), c(dy)),
      this.quad([x1, y0, z0], [0, dy, 0], [0, 0, dz], c(dy), c(dz)),
      this.quad([x0, y0, z0], [dx, 0, 0], [0, 0, dz], c(dx), c(dz)),
      this.quad([x0, y1, z0], [0, 0, dz], [dx, 0, 0], c(dz), c(dx)),
      this.quad([x0, y0, z0], [0, dy, 0], [dx, 0, 0], c(dy), c(dx)),
      this.quad([x0, y0, z1], [dx, 0, 0], [0, dy, 0], c(dx), c(dy)),
    ]
  }

  /** Vertical cylinder (side + top cap), segments around. */
  cylinder(
    cx: number,
    cy: number,
    z0: number,
    z1: number,
    r: number,
    segments: number,
    rings: number,
  ): number[] {
    const side = this.nextFace++
    const base = this.pos.length / 3
    for (let j = 0; j <= rings; j++) {
      for (let i = 0; i <= segments; i++) {
        const a = (i / segments) * Math.PI * 2
        this.pos.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z0 + ((z1 - z0) * j) / rings)
      }
    }
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < segments; i++) {
        const a = base + j * (segments + 1) + i
        this.idx.push(a, a + 1, a + segments + 2, a, a + segments + 2, a + segments + 1)
        this.face.push(side, side)
      }
    }
    const cap = this.nextFace++
    const centre = this.pos.length / 3
    this.pos.push(cx, cy, z1)
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2
      this.pos.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z1)
    }
    for (let i = 0; i < segments; i++) {
      this.idx.push(centre, centre + 1 + i, centre + 1 + ((i + 1) % segments))
      this.face.push(cap)
    }
    return [side, cap]
  }

  build(): TestSurface {
    return {
      positions: Float32Array.from(this.pos),
      indices: Uint32Array.from(this.idx),
      faceIds: Uint32Array.from(this.face),
    }
  }
}

export interface Bracket {
  surface: TestSurface
  /** Face ids: base top, upright +X face, upright top, base −Z, boss cap. */
  faces: {
    baseTop: number
    uprightFront: number
    uprightTop: number
    baseBottom: number
    bossCap: number
  }
  vonMises: Float32Array
  displacement: Float32Array
}

/**
 * L-bracket: base plate 80×40×8, upright 8×40×52 at x = 0, a boss on the base.
 * Cell size `h` controls triangle count (h = 0.5 gives roughly 200k triangles).
 */
export function bracket(h = 2): Bracket {
  const b = new Builder()
  const base = b.box([0, 0, 0], [80, 40, 8], h)
  const upright = b.box([0, 0, 8], [8, 40, 60], h)
  const boss = b.cylinder(
    58,
    20,
    8,
    20,
    8,
    Math.max(24, Math.round(50 / h)),
    Math.max(2, Math.round(12 / h)),
  )
  const surface = b.build()
  const n = surface.positions.length / 3
  const vonMises = new Float32Array(n)
  const displacement = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const x = surface.positions[i * 3] ?? 0
    const y = surface.positions[i * 3 + 1] ?? 0
    const z = surface.positions[i * 3 + 2] ?? 0
    // Peak at the inside corner (x = 8, z = 8), decaying away; bending stress along the upright.
    const dc = Math.hypot(Math.max(0, x - 8), Math.max(0, z - 8))
    const bend = z > 8 ? Math.max(0, 1 - (z - 8) / 52) * (x <= 8 ? 70 + 30 * (x / 8) : 0) : 0
    vonMises[i] = 190 * Math.exp(-dc / 9) * (0.85 + 0.15 * Math.sin((y / 40) * Math.PI)) + bend + 6
    const s = z > 8 ? ((z - 8) / 52) ** 2 : 0
    displacement[i * 3] = 0.18 * s
    displacement[i * 3 + 2] = -0.02 * s
  }
  return {
    surface,
    faces: {
      baseTop: base[5] ?? 0,
      uprightFront: upright[1] ?? 0,
      uprightTop: upright[5] ?? 0,
      baseBottom: base[4] ?? 0,
      bossCap: boss[1] ?? 0,
    },
    vonMises,
    displacement,
  }
}

/** Minimal PNG decoder for tests (8-bit RGB/RGBA, all five filter types). */
export function decodePng(bytes: Uint8Array, inflate: (b: Uint8Array) => Uint8Array) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  sig.forEach((v, i) => {
    if (bytes[i] !== v) throw new Error("bad PNG signature")
  })
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let o = 8
  let width = 0
  let height = 0
  let channels = 0
  const idat: Uint8Array[] = []
  const chunks: string[] = []
  while (o < bytes.length) {
    const len = view.getUint32(o)
    const type = String.fromCharCode(...bytes.subarray(o + 4, o + 8))
    chunks.push(type)
    const data = bytes.subarray(o + 8, o + 8 + len)
    if (type === "IHDR") {
      width = view.getUint32(o + 8)
      height = view.getUint32(o + 12)
      channels = data[9] === 6 ? 4 : 3
    } else if (type === "IDAT") idat.push(data)
    o += 12 + len
  }
  const total = idat.reduce((n, c) => n + c.length, 0)
  const joined = new Uint8Array(total)
  let p = 0
  for (const c of idat) {
    joined.set(c, p)
    p += c.length
  }
  const raw = inflate(joined)
  const stride = width * channels
  const out = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)] ?? 0
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i] ?? 0
      const a = i >= channels ? (out[y * stride + i - channels] ?? 0) : 0
      const b = y > 0 ? (out[(y - 1) * stride + i] ?? 0) : 0
      const c = y > 0 && i >= channels ? (out[(y - 1) * stride + i - channels] ?? 0) : 0
      let v = x
      if (f === 1) v = x + a
      else if (f === 2) v = x + b
      else if (f === 3) v = x + ((a + b) >> 1)
      else if (f === 4) {
        const pp = a + b - c
        const pa = Math.abs(pp - a)
        const pb = Math.abs(pp - b)
        const pc = Math.abs(pp - c)
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
      }
      out[y * stride + i] = v & 0xff
    }
  }
  return { width, height, channels, pixels: out, chunks }
}
