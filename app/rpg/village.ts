import * as THREE from 'three'
import { Reflector } from 'three/examples/jsm/objects/Reflector.js'
import { addObstacle, VILLAGE_R, type Obstacles } from './world'

// Joseon-era village at night around the spawn point: walled hanok compounds facing south (towards
// the camera), a paved yard, a mirror pond with a plank bridge, reeds, pines and lanterns. Parts are
// instanced by geometry, so the whole village costs about a dozen draw calls.

// ---------- layout ----------

// Seeded PRNG (mulberry32): the same village on every load.
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Distance to the centre lines of the two trails crossing the village (same curves as world.ts).
function trailDist(x: number, z: number) {
  const ns = 9 * Math.sin(z * 0.035) + 4 * Math.sin(z * 0.09)
  const ew = 8 * Math.sin(x * 0.03 + 1) + 3 * Math.sin(x * 0.08 + 2)
  return Math.min(Math.abs(x - ns), Math.abs(z - ew))
}

const POND = { x: 10, z: -9, r: 6 }
const BRIDGE_Z = -10.5 // the bridge runs east–west, north of the pond centre, so the hero's reflection shows south of it
const FOUND = 0.45 // stone foundation height
const WALL_H = 2.3 // house wall height
const GATE_W = 2.4

// House sizes: width (x), depth (z), number of front bays between posts (odd: the door is central).
const SIZES = [
  { w: 4.5, d: 3.5, bays: 3 },
  { w: 6.5, d: 4, bays: 3 },
  { w: 8.5, d: 4.5, bays: 5 },
]
type House = { x: number; z: number; size: number; rot: number } // rot 0 faces south (+z)
type Compound = { x: number; z: number; w: number; d: number; gate: 'S' | 'W' | 'E'; at: number; houses: House[] }

// Walled compounds, all clear of the trails, the pond and the spawn yard.
const COMPOUNDS: Compound[] = [
  { x: 11, z: -24, w: 14, d: 11, gate: 'S', at: 0, houses: [{ x: 11, z: -26, size: 2, rot: 0 }] },
  {
    x: 28, z: -9, w: 12, d: 13, gate: 'W', at: 3,
    houses: [{ x: 28, z: -12, size: 1, rot: 0 }, { x: 31.5, z: -6.5, size: 0, rot: -Math.PI / 2 }],
  },
  { x: -24, z: -14, w: 12, d: 11, gate: 'S', at: 0, houses: [{ x: -24, z: -16.2, size: 2, rot: 0 }] },
  { x: -20, z: -29, w: 10, d: 8, gate: 'S', at: 0, houses: [{ x: -20, z: -30.2, size: 1, rot: 0 }] },
  { x: 24, z: 20, w: 11, d: 10, gate: 'W', at: 2, houses: [{ x: 24, z: 18.5, size: 1, rot: 0 }] },
  { x: -16, z: 22, w: 12, d: 10, gate: 'E', at: 2.5, houses: [{ x: -16, z: 20.2, size: 2, rot: 0 }] },
  { x: -31, z: 12, w: 9, d: 9, gate: 'E', at: 0, houses: [{ x: -32.5, z: 12, size: 0, rot: Math.PI / 2 }] },
  { x: 1.5, z: -34, w: 9, d: 8, gate: 'S', at: 0, houses: [{ x: 1.5, z: -35, size: 1, rot: 0 }] },
]
const LONE_HOUSES: House[] = [
  { x: 26, z: -24, size: 1, rot: 0 },
  { x: -13, z: -1, size: 0, rot: 0 }, // beside the spawn yard
]

// Stepping-stone paths from the yard and trails to the bridge and the gates.
const PATHS: [number, number][][] = [
  [[2.5, -5], [2.6, -8.5], [3, -10.5]],
  [[17.2, -10.5], [19.5, -8], [21.4, -6]],
  [[2.6, -8.5], [2.2, -12.8], [3.5, -15.5], [7.5, -17.5], [11, -18]],
  [[-6, 0.8], [-9, 1.8], [-13, 2.4]],
  [[-4.6, -4.6], [-9, -5.5], [-15, -6.8], [-21, -7.6], [-24, -8]],
  [[26, -21], [21, -18.2], [18.4, -14], [17.4, -11.5]],
  [[-9.4, 24.5], [-4, 23.5], [3, 22.5]],
  [[18, 22], [15, 21]],
  [[-26, 12], [-22, 10], [-18, 8.5]],
  [[1.5, -29.4], [-2, -27], [-7, -24]],
  [[-20, -24.4], [-17, -22], [-13, -21]],
]
const POLE_LANTERNS: { x: number; z: number; dir: number; light: boolean }[] = [
  { x: 6.8, z: 2.2, dir: Math.PI, light: true }, // yard
  { x: 3.3, z: -12, dir: 0, light: true }, // bridge
  { x: 12.8, z: -17.6, dir: Math.PI, light: true }, // north compound gate
  { x: 21.1, z: -4.2, dir: -Math.PI / 2, light: true }, // east compound gate
  { x: -22.2, z: -7.6, dir: Math.PI, light: true }, // west compound gate
  { x: 3.3, z: -29.1, dir: Math.PI, light: false },
]
const STONE_LANTERNS: [number, number][] = [[-6.5, -3], [-6.5, 3.2], [5.8, -3.4], [7, -21], [15, -21]]

// ---------- geometry ----------

type V2 = [number, number]

// Hip roof with a sagging (concave) profile and upturned eave corners, built from stepped tile
// courses: each course is a tread plus a dark riser lip, which the ASCII pass draws as rows of dashes.
// Vertex colours carry the course shading; the eave gets a dark fascia.
function roofGeometry(ex: number, ez: number, rx: number, h: number, lift: number, seg: number, fascia: number) {
  const pos: number[] = []
  const col: number[] = []
  const courses = Math.max(2, Math.round((ez * 1.2) / 0.4))
  const lip = Math.min(0.08, h * 0.15)
  // Point on a slope with eave edge a→b and ridge edge c→d; u runs along the eave, v up to the ridge.
  const at = (a: V2, b: V2, c: V2, d: V2, u: number, v: number, up: number) => {
    const s = Math.abs(2 * u - 1) ** 3 * (1 - v) ** 2
    const ex0 = a[0] + (b[0] - a[0]) * u
    const ez0 = a[1] + (b[1] - a[1]) * u
    const rx0 = c[0] + (d[0] - c[0]) * u
    const rz0 = c[1] + (d[1] - c[1]) * u
    const k = (1 - v) * (1 + 0.08 * s) // corners also sweep outward a little
    return [rx0 + (ex0 - rx0) * k, h * v ** 1.7 + lift * s + up, rz0 + (ez0 - rz0) * k]
  }
  // Quad p0 p1 (bottom, shade c0) → p2 p3 (top, shade c1).
  const quad = (p0: number[], p1: number[], p2: number[], p3: number[], c0: number, c1: number) => {
    pos.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3)
    for (const c of [c0, c0, c1, c0, c1, c1]) col.push(c, c, c)
  }
  const slope = (a: V2, b: V2, c: V2, d: V2, n: number) => {
    for (let i = 0; i < courses; i++) {
      const v0 = i / courses
      const v1 = (i + 1) / courses
      for (let j = 0; j < n; j++) {
        const u0 = j / n
        const u1 = (j + 1) / n
        const up = i ? lip : 0
        quad(at(a, b, c, d, u0, v0, up), at(a, b, c, d, u1, v0, up), at(a, b, c, d, u1, v1, 0), at(a, b, c, d, u0, v1, 0), 1, 0.7)
        if (i) quad(at(a, b, c, d, u0, v0, 0), at(a, b, c, d, u1, v0, 0), at(a, b, c, d, u1, v0, lip), at(a, b, c, d, u0, v0, lip), 0.15, 0.2)
        else quad(at(a, b, c, d, u0, 0, -fascia), at(a, b, c, d, u1, 0, -fascia), at(a, b, c, d, u1, 0, 0), at(a, b, c, d, u0, 0, 0), 0.12, 0.2)
      }
    }
  }
  const hipSeg = Math.max(1, Math.round(seg / 2))
  slope([-ex, ez], [ex, ez], [-rx, 0], [rx, 0], seg) // front
  slope([ex, -ez], [-ex, -ez], [rx, 0], [-rx, 0], seg) // back
  slope([ex, ez], [ex, -ez], [rx, 0], [rx, 0], hipSeg) // east hip (a gable end when rx = ex)
  slope([-ex, -ez], [-ex, ez], [-rx, 0], [-rx, 0], hipSeg) // west hip
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  geo.computeVertexNormals()
  return geo
}

// Paper lattice (frame + 3x4 grid) as a brightness map for the glowing windows.
function latticeTexture() {
  const N = 48
  const data = new Uint8Array(N * N * 4)
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const bar = x % 16 < 2 || y % 12 < 2 || x >= N - 2 || y >= N - 2
      const v = bar ? 50 : 255
      data.set([v, v, v, 255], (y * N + x) * 4)
    }
  const tex = new THREE.DataTexture(data, N, N)
  tex.magFilter = tex.minFilter = THREE.LinearFilter
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

// ---------- build ----------

export function buildVillage(scene: THREE.Scene, obstacles: Obstacles): void {
  const rand = rng(1392) // founding year of Joseon
  const color = (hex: number, k = 1) => new THREE.Color(hex).multiplyScalar(k)
  const jit = (hex: number, amount = 0.25) => color(hex, 1 - amount / 2 + rand() * amount)

  // Instance batches: matrices + colours collected first, one InstancedMesh each at the end.
  type Batch = { m: THREE.Matrix4[]; c: THREE.Color[] }
  const batch = (): Batch => ({ m: [], c: [] })
  const up = new THREE.Vector3(0, 1, 0)
  const qYaw = (rot: number) => new THREE.Quaternion().setFromAxisAngle(up, rot)
  const put = (b: Batch, p: THREE.Vector3, q: THREE.Quaternion, s: THREE.Vector3, c: THREE.Color) => {
    b.m.push(new THREE.Matrix4().compose(p, q, s))
    b.c.push(c)
  }

  const boxes = batch() // stone, wood, plaster, ridges, planks, path tiles: one unit box
  const windows = batch() // glowing paper panels
  const glows = batch() // hanging paper lanterns
  const roofs = SIZES.map(() => batch())
  const caps = batch() // little tiled roofs on the courtyard walls and gates
  const cones = batch() // stone lantern caps
  const trunks = batch()
  const crowns = batch()
  const reeds = batch()
  const plumes = batch()

  const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number, c: THREE.Color, rot = 0) =>
    put(boxes, new THREE.Vector3(x, y, z), qYaw(rot), new THREE.Vector3(sx, sy, sz), c)
  const panel = (x: number, y: number, z: number, w: number, h: number, rot: number, lit: boolean) =>
    put(windows, new THREE.Vector3(x, y, z), qYaw(rot), new THREE.Vector3(w, h, 1), lit ? color(0xffffff) : color(0x383430))

  const STONE = 0x6c707c
  const WALL_STONE = 0x5c606c
  const MORTAR = 0x24252a
  const PLASTER = 0xd8d2c2
  const WOOD = 0x3a2618
  const PLANK = 0x6a4a30
  const RIDGE = 0x1e2129
  const PATH = 0x7c7e88

  // ----- houses -----
  const house = (hs: House) => {
    const { w, d, bays } = SIZES[hs.size]
    const cos = Math.cos(hs.rot)
    const sin = Math.sin(hs.rot)
    // Local (facing +z) → world.
    const lb = (lx: number, y: number, lz: number, sx: number, sy: number, sz: number, c: THREE.Color) =>
      box(hs.x + lx * cos + lz * sin, y, hs.z - lx * sin + lz * cos, sx, sy, sz, c, hs.rot)
    const lp = (lx: number, y: number, lz: number, pw: number, ph: number, face: number, lit: boolean) =>
      panel(hs.x + lx * cos + lz * sin, y, hs.z - lx * sin + lz * cos, pw, ph, hs.rot + face, lit)

    lb(0, FOUND / 2, 0, w + 0.6, FOUND, d + 0.6, jit(STONE, 0.15)) // stone platform
    lb(0, 0.11, d / 2 + 0.6, 1.4, 0.22, 0.6, jit(STONE, 0.15)) // step stone
    lb(0, FOUND + WALL_H / 2, 0, w, WALL_H, d, jit(PLASTER, 0.08)) // white plaster walls
    const top = FOUND + WALL_H
    const wood = color(WOOD)
    const bw = w / bays
    for (let i = 0; i <= bays; i++) lb(-w / 2 + i * bw, FOUND + WALL_H / 2, d / 2, 0.26, WALL_H, 0.28, wood) // front posts
    for (const sx of [-1, 1]) {
      lb((sx * w) / 2, FOUND + WALL_H / 2, -d / 2, 0.26, WALL_H, 0.28, wood) // back corners
      lb((sx * w) / 2, FOUND + WALL_H / 2, 0, 0.28, WALL_H, 0.26, wood) // side middles
      lb((sx * w) / 2, top - 0.12, 0, 0.32, 0.24, d + 0.3, wood) // side beams
    }
    lb(0, top - 0.12, d / 2, w + 0.4, 0.24, 0.32, wood) // front beam
    lb(0, top - 0.12, -d / 2, w + 0.4, 0.24, 0.32, wood) // back beam
    lb(0, FOUND + 0.1, d / 2, w, 0.2, 0.3, wood) // front sill
    // Front: lattice door in the middle bay, windows in the others; one window on each side wall.
    const mid = (bays - 1) / 2
    for (let i = 0; i < bays; i++) {
      const x = -w / 2 + (i + 0.5) * bw
      if (i === mid) lp(x, FOUND + 0.2 + 0.875, d / 2 + 0.01, bw * 0.62, 1.75, 0, rand() < 0.75)
      else lp(x, FOUND + 1.35, d / 2 + 0.01, bw * 0.6, 0.85, 0, rand() < 0.7)
    }
    for (const sx of [-1, 1]) lp((sx * (w / 2 + 0.01)), FOUND + 1.35, d * 0.25, d * 0.3, 0.8, (sx * Math.PI) / 2, rand() < 0.6)

    // Roof (shared geometry per size) and the heavy ridge with raised ends.
    const ex = w / 2 + 0.95
    const ez = d / 2 + 0.95
    const rx = ex - ez * 0.75
    const rh = ez * 0.62
    const base = top - 0.05
    put(roofs[hs.size], new THREE.Vector3(hs.x, base, hs.z), qYaw(hs.rot), new THREE.Vector3(1, 1, 1), color(0xffffff))
    lb(0, base + rh + 0.1, 0, rx * 2 + 0.5, 0.34, 0.4, color(RIDGE))
    for (const sx of [-1, 1]) lb(sx * (rx + 0.3), base + rh + 0.3, 0, 0.32, 0.5, 0.44, color(RIDGE))

    // Collision: a grid of circles over the platform.
    const hw = (w + 0.6) / 2
    const hd = (d + 0.6) / 2
    const nx = Math.ceil((2 * hw - 1.8) / 1.6)
    const nz = Math.ceil((2 * hd - 1.8) / 1.6)
    for (let i = 0; i <= nx; i++)
      for (let j = 0; j <= nz; j++) {
        const lx = -hw + 0.9 + ((2 * hw - 1.8) * i) / nx
        const lz = -hd + 0.9 + ((2 * hd - 1.8) * j) / nz
        addObstacle(obstacles, hs.x + lx * cos + lz * sin, hs.z - lx * sin + lz * cos, 1)
      }
    return { ex, ez, rx, rh }
  }

  // ----- courtyard walls: stone courses on a dark core, a tiled cap, collision every 0.7 -----
  const wallRun = (x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0)
    if (len < 0.3) return
    const dx = (x1 - x0) / len
    const dz = (z1 - z0) / len
    const rot = Math.atan2(-dz, dx)
    const mx = (x0 + x1) / 2
    const mz = (z0 + z1) / 2
    box(mx, 0.6, mz, len, 1.2, 0.42, color(MORTAR), rot)
    for (let k = 0; k < 4; k++) {
      let t = k % 2 ? -0.3 : 0
      while (t < len) {
        const t0 = Math.max(0, t)
        const t1 = Math.min(len, t + 0.5 + rand() * 0.3)
        const c = (t0 + t1) / 2
        box(x0 + dx * c, k * 0.3 + 0.15, z0 + dz * c, t1 - t0 - 0.05, 0.26, 0.5, jit(WALL_STONE, 0.4), rot)
        t = t1
      }
    }
    put(caps, new THREE.Vector3(mx, 1.2, mz), qYaw(rot), new THREE.Vector3(len, 1, 1), color(0xffffff))
    box(mx, 1.56, mz, len, 0.1, 0.14, color(RIDGE), rot)
    const n = Math.ceil(len / 0.7)
    for (let i = 0; i <= n; i++) addObstacle(obstacles, x0 + (dx * len * i) / n, z0 + (dz * len * i) / n, 0.45)
  }

  // Gate: two posts, a lintel and a small tiled roof across a gap in the wall.
  const gate = (x: number, z: number, alongX: boolean) => {
    const rot = alongX ? 0 : Math.PI / 2
    const dx = alongX ? 1 : 0
    const dz = alongX ? 0 : 1
    for (const s of [-1, 1]) {
      const px = x + (dx * s * (GATE_W + 0.26)) / 2
      const pz = z + (dz * s * (GATE_W + 0.26)) / 2
      box(px, 1.3, pz, 0.26, 2.6, 0.26, color(WOOD), rot)
      addObstacle(obstacles, px, pz, 0.3)
    }
    box(x, 2.5, z, GATE_W + 0.6, 0.22, 0.3, color(WOOD), rot)
    put(caps, new THREE.Vector3(x, 2.6, z), qYaw(rot), new THREE.Vector3(GATE_W + 1, 1.6, 1.5), color(0xffffff))
  }

  for (const c of COMPOUNDS) {
    const [x0, x1, z0, z1] = [c.x - c.w / 2, c.x + c.w / 2, c.z - c.d / 2, c.z + c.d / 2]
    const g = GATE_W / 2 + 0.26
    wallRun(x0, z0, x1, z0) // north
    if (c.gate === 'S') {
      wallRun(x0, z1, c.x + c.at - g, z1)
      wallRun(c.x + c.at + g, z1, x1, z1)
      gate(c.x + c.at, z1, true)
    } else wallRun(x0, z1, x1, z1)
    for (const [side, x] of [['W', x0], ['E', x1]] as const) {
      if (c.gate === side) {
        wallRun(x, z0 + 0.25, x, c.z + c.at - g)
        wallRun(x, c.z + c.at + g, x, z1 - 0.25)
        gate(x, c.z + c.at, false)
      } else wallRun(x, z0 + 0.25, x, z1 - 0.25)
    }
    for (const hs of c.houses) house(hs)
  }
  const lone = LONE_HOUSES.map((hs) => ({ hs, roof: house(hs) }))

  // ----- lanterns -----
  const lights: [number, number, number][] = []
  const lantern = (x: number, y: number, z: number) => {
    put(glows, new THREE.Vector3(x, y, z), qYaw(0), new THREE.Vector3(1, 1, 1), color(0xffffff))
    box(x, y + 0.25, z, 0.34, 0.07, 0.34, color(0x5a1c14))
    box(x, y - 0.25, z, 0.3, 0.06, 0.3, color(0x5a1c14))
    box(x, y + 0.45, z, 0.04, 0.35, 0.04, color(WOOD)) // cord
  }
  for (const p of POLE_LANTERNS) {
    const ax = p.x + Math.cos(p.dir) * 0.55
    const az = p.z + Math.sin(p.dir) * 0.55
    box(p.x, 1.4, p.z, 0.16, 2.8, 0.16, color(WOOD))
    box(p.x + Math.cos(p.dir) * 0.3, 2.7, p.z + Math.sin(p.dir) * 0.3, 0.8, 0.09, 0.09, color(WOOD), -p.dir)
    lantern(ax, 2.0, az)
    addObstacle(obstacles, p.x, p.z, 0.25)
    if (p.light) lights.push([ax, 2.0, az])
  }
  // Two lanterns under the front eave corners of the house by the yard, sharing one light.
  {
    const { hs, roof } = lone[1]
    for (const s of [-1, 1]) lantern(hs.x + s * (SIZES[hs.size].w / 2 + 0.3), 2.15, hs.z + SIZES[hs.size].d / 2 + 0.6)
    lights.push([hs.x, 2.2, hs.z + roof.ez + 0.8])
  }
  // Stone lanterns: base, pillar, glowing lattice chamber, pyramid cap.
  for (const [x, z] of STONE_LANTERNS) {
    const c = jit(0x8a8c94, 0.15)
    box(x, 0.12, z, 0.7, 0.24, 0.7, c)
    box(x, 0.64, z, 0.3, 0.8, 0.3, c, Math.PI / 4)
    box(x, 1.1, z, 0.62, 0.12, 0.62, c)
    box(x, 1.36, z, 0.3, 0.4, 0.3, color(0x2a2620))
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2
      panel(x + Math.sin(a) * 0.16, 1.36, z + Math.cos(a) * 0.16, 0.28, 0.36, a, true)
    }
    put(cones, new THREE.Vector3(x, 1.56, z), qYaw(0), new THREE.Vector3(1, 1, 1), c)
    box(x, 2.0, z, 0.14, 0.16, 0.14, c)
    addObstacle(obstacles, x, z, 0.45)
  }
  // At most six static lights; everything else glows through emissive/basic materials.
  for (const [x, y, z] of lights.slice(0, 6)) {
    const l = new THREE.PointLight(0xffa050, 7, 9, 1.5)
    l.position.set(x, y, z)
    scene.add(l)
  }

  // ----- pond: mirror surface, rim stones, bridge, collision -----
  const water = new Reflector(new THREE.CircleGeometry(POND.r, 48), {
    textureWidth: 512,
    textureHeight: 512,
    color: 0x8a9ac0, // overlay tint: darker, bluer reflection
    clipBias: 0.003,
  })
  water.rotation.x = -Math.PI / 2
  water.position.set(POND.x, 0.03, POND.z)
  scene.add(water)

  const onBridge = (z: number) => Math.abs(z - BRIDGE_Z) < 1.6
  for (let k = 0; k < 46; k++) {
    const a = ((k + rand() * 0.5) / 46) * Math.PI * 2
    const x = POND.x + Math.cos(a) * (POND.r + 0.15)
    const z = POND.z + Math.sin(a) * (POND.r + 0.15)
    if (onBridge(z)) continue
    box(x, 0.06, z, 0.55 + rand() * 0.4, 0.2 + rand() * 0.14, 0.4 + rand() * 0.25, jit(STONE, 0.35), rand() * Math.PI)
  }
  const bx0 = POND.x - 6.8
  const bx1 = POND.x + 6.8
  for (let x = bx0 + 0.23; x < bx1; x += 0.47) box(x, 0.09, BRIDGE_Z, 0.42, 0.1, 1.8, jit(PLANK, 0.3), (rand() - 0.5) * 0.04)
  for (const s of [-1, 1]) {
    const z = BRIDGE_Z + s * 0.86
    for (let i = 0; i < 11; i++) box(bx0 + 0.2 + (i * (bx1 - bx0 - 0.4)) / 10, 0.56, z, 0.14, 0.84, 0.14, color(WOOD))
    box(POND.x, 0.98, z, bx1 - bx0 - 0.3, 0.1, 0.12, color(WOOD))
    box(POND.x, 0.6, z, bx1 - bx0 - 0.3, 0.08, 0.08, color(WOOD))
    // Rails are walls: the hero can stand on the deck but not step off into the water.
    for (let x = POND.x - 6.3; x <= POND.x + 6.3; x += 0.6) addObstacle(obstacles, x, BRIDGE_Z + s * 1.25, 0.4)
  }
  // Ring around the shore (open at both bridge ends) and a few big circles inside so nothing spawns in the water.
  for (let k = 0; k < 64; k++) {
    const a = (k / 64) * Math.PI * 2
    const z = POND.z + Math.sin(a) * 5.8
    if (!onBridge(z)) addObstacle(obstacles, POND.x + Math.cos(a) * 5.8, z, 0.6)
  }
  for (const [dx, dz, r] of [[-2.8, 3.2, 1.8], [2.8, 3.2, 1.8], [0, 3.8, 1.6], [0, -4.4, 1.2], [-2.6, -4, 1], [2.6, -4, 1]])
    addObstacle(obstacles, POND.x + dx, POND.z + dz, r)

  // ----- paths: a paved yard around the spawn and stepping stones to the gates -----
  const tile = (x: number, z: number, s: number, rot: number) =>
    box(x, 0.03, z, s, 0.06, s * (0.8 + rand() * 0.3), jit(PATH, 0.35), rot)
  for (let gx = -6; gx <= 6; gx++)
    for (let gz = -6; gz <= 6; gz++) {
      const x = gx * 1.02
      const z = gz * 1.02
      const r = Math.hypot(x, z)
      if (r > 5.6 || trailDist(x, z) < 2.2 || (r > 4.4 && rand() < 0.4)) continue
      tile(x, z, 0.92, (rand() - 0.5) * 0.12)
    }
  const segDist = (x: number, z: number, a: [number, number], b: [number, number]) => {
    const vx = b[0] - a[0]
    const vz = b[1] - a[1]
    const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (z - a[1]) * vz) / (vx * vx + vz * vz)))
    return Math.hypot(x - a[0] - vx * t, z - a[1] - vz * t)
  }
  const pathDist = (x: number, z: number) =>
    Math.min(...PATHS.flatMap((p) => p.slice(1).map((b, i) => segDist(x, z, p[i], b))))
  for (const p of PATHS)
    for (let i = 1; i < p.length; i++) {
      const [ax, az] = p[i - 1]
      const [bx, bz] = p[i]
      const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 1.1))
      for (let k = i === 1 ? 0 : 1; k <= n; k++) {
        const x = ax + ((bx - ax) * k) / n + (rand() - 0.5) * 0.3
        const z = az + ((bz - az) * k) / n + (rand() - 0.5) * 0.3
        if (trailDist(x, z) > 2.2) tile(x, z, 0.7 + rand() * 0.25, rand() * Math.PI)
      }
    }

  // ----- free ground for pines and reed clumps: off trails, paths, yard, pond and buildings -----
  const blocked: { x: number; z: number; r: number }[] = [
    ...POLE_LANTERNS.map((p) => ({ x: p.x, z: p.z, r: 1.5 })),
    ...STONE_LANTERNS.map(([x, z]) => ({ x, z, r: 1.5 })),
  ]
  const free = (x: number, z: number, trail: number, margin: number) => {
    const r = Math.hypot(x, z)
    if (r > VILLAGE_R - 3 || r < 9 || trailDist(x, z) < trail || pathDist(x, z) < 1.6) return false
    if (Math.hypot(x - POND.x, z - POND.z) < POND.r + 2.5) return false
    if (COMPOUNDS.some((c) => Math.abs(x - c.x) < c.w / 2 + margin && Math.abs(z - c.z) < c.d / 2 + margin)) return false
    if (LONE_HOUSES.some((h) => Math.hypot(x - h.x, z - h.z) < SIZES[h.size].w / 2 + 1 + margin)) return false
    return !blocked.some((b) => Math.hypot(x - b.x, z - b.z) < b.r)
  }

  // ----- pines: crooked trunks with flat, layered blue-teal crowns -----
  const spots: [number, number, number][] = []
  for (let gz = -9; gz <= 9; gz++)
    for (let gx = -9; gx <= 9; gx++) spots.push([gx * 4.4 + (rand() - 0.5) * 2.6, gz * 4.4 + (rand() - 0.5) * 2.6, rand()])
  spots.sort((a, b) => a[2] - b[2])
  let pines = 0
  for (const [x, z] of spots) {
    if (pines >= 22) break
    if (!free(x, z, 5.5, 1.8)) continue
    const s = 0.85 + rand() * 0.4
    const a = rand() * Math.PI * 2
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(Math.sin(a), 0, -Math.cos(a)), 0.06 + rand() * 0.16)
    const h = (3.2 + rand() * 1.4) * s
    const base = new THREE.Vector3(x, 0, z)
    put(trunks, base, q, new THREE.Vector3(s, h, s), jit(0x5a3424, 0.3))
    const topP = new THREE.Vector3(0, h, 0).applyQuaternion(q).add(base)
    for (let k = 0; k < 3; k++) {
      const off = k ? 0.9 * s : 0
      const ang = a + k * 2.4
      const r = [1.7, 1.25, 1][k] * s
      put(
        crowns,
        new THREE.Vector3(topP.x + Math.cos(ang) * off, topP.y - k * 0.75 * s, topP.z + Math.sin(ang) * off),
        qYaw(rand() * Math.PI),
        new THREE.Vector3(r, r * 0.42, r),
        jit(0x2c6668, 0.3),
      )
    }
    addObstacle(obstacles, x, z, 0.3 * s + 0.1)
    blocked.push({ x, z, r: 4 })
    pines++
  }

  // ----- reeds: dense clumps of thin blades, green to straw, some with pale plumes -----
  const green = new THREE.Color(0x4d7a34)
  const straw = new THREE.Color(0xc8b062)
  const tipOf = new THREE.Vector3()
  const clump = (cx: number, cz: number, r: number, n: number, dry: number) => {
    for (let k = 0; k < n; k++) {
      const a = rand() * Math.PI * 2
      const d = Math.sqrt(rand()) * r
      const lean = 0.08 + (0.35 * d) / r + rand() * 0.1
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(Math.sin(a), 0, -Math.cos(a)), lean)
      const h = (1.1 + rand() * 0.8) * (1 - (0.35 * d) / r)
      const p = new THREE.Vector3(cx + Math.cos(a) * d, 0, cz + Math.sin(a) * d)
      const sw = 0.8 + rand() * 0.6
      const c = new THREE.Color().lerpColors(green, straw, Math.min(1, dry + rand() * 0.6)).multiplyScalar(0.8 + rand() * 0.35)
      put(reeds, p, q, new THREE.Vector3(sw, h, sw), c)
      if (rand() < 0.28) {
        tipOf.set(0, h, 0).applyQuaternion(q).add(p)
        put(plumes, tipOf.clone(), q, new THREE.Vector3(1, 1, 1), jit(0xd8cc9c, 0.2))
      }
    }
  }
  for (let k = 0; k < 20; k++) {
    const a = ((k + rand() * 0.6) / 20) * Math.PI * 2
    const rr = POND.r - 0.2 + rand() * 0.7
    const z = POND.z + Math.sin(a) * rr
    if (Math.abs(z - BRIDGE_Z) < 2.4) continue
    clump(POND.x + Math.cos(a) * rr, z, 0.7 + rand() * 0.4, 30 + Math.floor(rand() * 16), rand() * 0.4)
  }
  let extra = 0
  for (const [x, z] of spots.slice().reverse()) {
    if (extra >= 9) break
    if (!free(x, z, 3, 0.8)) continue
    clump(x, z, 0.6 + rand() * 0.4, 24 + Math.floor(rand() * 12), 0.3 + rand() * 0.4)
    blocked.push({ x, z, r: 3 })
    extra++
  }

  // ----- instanced meshes -----
  const solid = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true })
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x59606f,
    vertexColors: true,
    roughness: 0.85,
    flatShading: true,
    side: THREE.DoubleSide,
  })
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xffa048 })
  const windowMat = new THREE.MeshBasicMaterial({ color: 0xffb060, map: latticeTexture() })
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, b: Batch, shadows = true) => {
    if (!b.m.length) return
    const mesh = new THREE.InstancedMesh(geo, mat, b.m.length)
    b.m.forEach((m, i) => {
      mesh.setMatrixAt(i, m)
      mesh.setColorAt(i, b.c[i])
    })
    mesh.castShadow = mesh.receiveShadow = shadows
    scene.add(mesh)
  }
  add(new THREE.BoxGeometry(1, 1, 1), solid, boxes)
  add(new THREE.PlaneGeometry(1, 1), windowMat, windows, false)
  add(new THREE.CylinderGeometry(0.2, 0.2, 0.42, 8), glowMat, glows, false)
  SIZES.forEach(({ w, d }, i) => {
    const ex = w / 2 + 0.95
    const ez = d / 2 + 0.95
    add(roofGeometry(ex, ez, ex - ez * 0.75, ez * 0.62, 0.5, 14, 0.18), roofMat, roofs[i])
  })
  add(roofGeometry(0.5, 0.42, 0.5, 0.3, 0, 1, 0.07), roofMat, caps)
  add(new THREE.ConeGeometry(0.5, 0.42, 4).rotateY(Math.PI / 4).translate(0, 0.21, 0), solid, cones)
  add(new THREE.CylinderGeometry(0.13, 0.22, 1, 6).translate(0, 0.5, 0), solid, trunks)
  add(new THREE.IcosahedronGeometry(1, 0), solid, crowns)
  add(new THREE.ConeGeometry(0.06, 1, 3).translate(0, 0.5, 0), solid, reeds)
  add(new THREE.SphereGeometry(0.08, 6, 4).scale(1, 3, 1).translate(0, 0.2, 0), solid, plumes)
}
