import * as THREE from 'three'

// Procedural forest world: ground, trails, lakes, trees, and the obstacle map used for collision.

export const WORLD = 360 // world is WORLD x WORLD units, centred on the origin
const TRAIL_W = 1.7 // trail half-width

// ---------- deterministic noise ----------

export function hash(x: number, y: number) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function noise(x: number, y: number) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  let tx = x - xi
  let ty = y - yi
  tx = tx * tx * (3 - 2 * tx)
  ty = ty * ty * (3 - 2 * ty)
  const a = hash(xi, yi)
  const b = hash(xi + 1, yi)
  const c = hash(xi, yi + 1)
  const d = hash(xi + 1, yi + 1)
  return a + (b - a) * tx + (c - a + (d - c - b + a) * tx) * ty
}

function fbm(x: number, y: number) {
  return noise(x, y) * 0.55 + noise(x * 2 + 5.2, y * 2 + 1.3) * 0.3 + noise(x * 4 + 9.7, y * 4 + 3.1) * 0.15
}

// ---------- layout ----------

// Distance to the nearest trail: three winding north–south and three east–west paths.
function trailDist(x: number, z: number) {
  let d = Infinity
  for (const x0 of [-120, 0, 120]) d = Math.min(d, Math.abs(x - (x0 + 9 * Math.sin(z * 0.035 + x0) + 4 * Math.sin(z * 0.09))))
  for (const z0 of [-110, 0, 110])
    d = Math.min(d, Math.abs(z - (z0 + 8 * Math.sin(x * 0.03 + z0 + 1) + 3 * Math.sin(x * 0.08 + 2))))
  return d
}

export const LAKES = [
  { x: 55, z: -52, r: 15 },
  { x: -62, z: 55, r: 19 },
  { x: 60, z: 62, r: 13 },
  { x: -58, z: -60, r: 17 },
  { x: 170, z: 55, r: 14 },
  { x: -165, z: -55, r: 16 },
]
const lakeDist = (x: number, z: number) => Math.min(...LAKES.map((l) => Math.hypot(x - l.x, z - l.z) - l.r))

type Tree = { x: number; z: number; kind: 0 | 1 | 2 | 3; s: number; rot: number } // pine, broadleaf, bush, rock

// Hero position for the canopy cut-out: tree crowns within a few units of it are not drawn
// (dithered edge), so the hero stays visible under the trees. The game updates it every frame.
export const canopyCut = { value: new THREE.Vector3(0, -999, 0) }
function cutCanopy(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCut = canopyCut
    shader.vertexShader =
      'varying vec3 vCut;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvCut = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;',
      )
    shader.fragmentShader =
      'uniform vec3 uCut;\nvarying vec3 vCut;\n' +
      shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        `float cutD = distance(vCut.xz, uCut.xz);
        if (vCut.y > 1.0 && cutD < 3.6) {
          float n = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
          if (cutD < 2.4 || n > (cutD - 2.4) / 1.2) discard;
        }
        #include <clipping_planes_fragment>`,
      )
  }
}
export type Obstacles = Map<string, { x: number; z: number; r: number }[]>
const cellKey = (x: number, z: number) => `${Math.floor(x / 8)},${Math.floor(z / 8)}`
// Register a round obstacle (trunk, pillar, wall segment) for collision.
export function addObstacle(obstacles: Obstacles, x: number, z: number, r: number) {
  const key = cellKey(x, z)
  if (!obstacles.has(key)) obstacles.set(key, [])
  obstacles.get(key)!.push({ x, z, r })
}
// The Joseon village (village.ts) occupies this radius around the origin; no forest there.
export const VILLAGE_R = 42

// Jittered grid with noise-driven density: thick forest in places, glades in others, pines vs
// broadleaf by region; trails, lakes and the spawn glade stay open.
function plantForest(): Tree[] {
  const trees: Tree[] = []
  const step = 3.4
  const n = Math.floor(WORLD / step)
  for (let gz = 0; gz < n; gz++)
    for (let gx = 0; gx < n; gx++) {
      const x = -WORLD / 2 + (gx + hash(gx, gz + 999)) * step
      const z = -WORLD / 2 + (gz + hash(gx + 555, gz)) * step
      const r = hash(gx * 3 + 1, gz * 7 + 2)
      const dens = Math.max(0.05, Math.min(0.92, (fbm(x * 0.025 + 7, z * 0.025 + 3) - 0.28) * 2.6))
      let kind: Tree['kind']
      if (r < dens) kind = fbm(x * 0.015 + 40, z * 0.015 - 10) > 0.5 === hash(gx, gz) < 0.85 ? 0 : 1
      else if (r < dens + 0.1) kind = hash(gz, gx) < 0.8 ? 2 : 3
      else continue
      const s = 0.75 + hash(gx + 7, gz + 11) * 0.6
      const clear = kind < 2 ? 2.2 * s : 1
      if (trailDist(x, z) < TRAIL_W + clear || lakeDist(x, z) < clear || Math.hypot(x, z) < VILLAGE_R) continue
      trees.push({ x, z, kind, s, rot: hash(gz + 3, gx + 5) * Math.PI * 2 })
    }
  return trees
}

// Ground: large-scale color in vertex colors (grass clumps, glades, dirt trails, sandy shores) on a
// finely subdivided plane, times a tiled grain texture so every ASCII cell gets its own texture.
function groundGeometry() {
  const geo = new THREE.PlaneGeometry(WORLD, WORLD, 600, 600).rotateX(-Math.PI / 2)
  const p = geo.attributes.position
  const colors = new Float32Array(p.count * 3)
  const c = new THREE.Color()
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i)
    const z = p.getZ(i)
    const grain = hash(Math.round(x * 7), Math.round(z * 7))
    if (trailDist(x, z) < TRAIL_W) {
      const k = 0.8 + 0.25 * noise(x * 0.8, z * 0.8)
      c.setRGB(0.42 * k, 0.4 * k, 0.48 * k, THREE.SRGBColorSpace)
    } else if (lakeDist(x, z) < 2) c.setRGB(0.42, 0.42, 0.48, THREE.SRGBColorSpace)
    else {
      // Grass clumps (green) over bare moonlit earth (blue-grey); clumps thin out in glades.
      const glade = fbm(x * 0.03 + 3, z * 0.03 + 9)
      const clump = fbm(x * 0.3, z * 0.3) + (grain - 0.5) * 0.25 - (glade - 0.5) * 0.7
      const k = 0.75 + 0.5 * fbm(x * 0.1, z * 0.1)
      if (clump > 0.5) c.setRGB(0.1 * k, 0.26 * k, 0.14 * k, THREE.SRGBColorSpace)
      else c.setRGB(0.3 * k, 0.31 * k, 0.48 * k, THREE.SRGBColorSpace)
    }
    colors.set([c.r, c.g, c.b], i * 3)
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geo
}

// Tiled grain: speckles and short blade strokes, used as a brightness multiplier on the ground.
function grainTexture() {
  const N = 256
  const cv = document.createElement('canvas')
  cv.width = cv.height = N
  const g = cv.getContext('2d')!
  const img = g.createImageData(N, N)
  for (let i = 0; i < N * N; i++) {
    const v = 120 + 135 * hash(i % N, Math.floor(i / N) + 77) ** 1.5
    img.data.set([v, v, v, 255], i * 4)
  }
  g.putImageData(img, 0, 0)
  g.lineWidth = 1
  for (let k = 0; k < 900; k++) {
    const x = hash(k, 1) * N
    const y = hash(k, 2) * N
    const a = hash(k, 3) * Math.PI
    const len = 2 + hash(k, 4) * 5
    g.strokeStyle = hash(k, 5) < 0.5 ? '#fff' : '#555'
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len)
    g.stroke()
  }
  const tex = new THREE.CanvasTexture(cv)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(WORLD / 6, WORLD / 6)
  tex.anisotropy = 4
  return tex
}

// Adds ground, lakes and the instanced forest to the scene; returns the obstacle map.
export function buildWorld(scene: THREE.Scene): Obstacles {
  const ground = new THREE.Mesh(
    groundGeometry(),
    new THREE.MeshStandardMaterial({ map: grainTexture(), vertexColors: true, roughness: 1 }),
  )
  ground.receiveShadow = true
  scene.add(ground)

  const waterMat = new THREE.MeshStandardMaterial({ color: 0x0c1a44, emissive: 0x050a22, roughness: 0.1, metalness: 0.85 })
  for (const l of LAKES) {
    const water = new THREE.Mesh(new THREE.CircleGeometry(l.r, 48).rotateX(-Math.PI / 2), waterMat)
    water.position.set(l.x, 0.04, l.z)
    water.receiveShadow = true
    scene.add(water)
  }

  // Trees as instanced meshes; faceted (flat-shaded) crowns give the ASCII shading texture.
  const trees = plantForest()
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  const tint = new THREE.Color()
  // One instanced mesh per part; each tree contributes `parts` instances placed by `place`.
  // The material is white because per-instance colors multiply the material color.
  const instanced = (
    geo: THREE.BufferGeometry,
    color: number,
    list: Tree[],
    parts: number,
    place: (t: Tree, k: number) => [number, number, number, number, number, number],
    crown = false,
  ) => {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true })
    if (crown) cutCanopy(mat)
    const mesh = new THREE.InstancedMesh(geo, mat, list.length * parts)
    let i = 0
    for (const t of list)
      for (let k = 0; k < parts; k++) {
        const [ox, oy, oz, sx, sy, sz] = place(t, k)
        q.setFromAxisAngle(up, t.rot + k)
        m4.compose(new THREE.Vector3(t.x + ox, oy, t.z + oz), q, new THREE.Vector3(sx, sy, sz))
        mesh.setMatrixAt(i, m4)
        mesh.setColorAt(i++, tint.set(color).multiplyScalar(0.8 + hash(Math.round(t.x * 10), k) * 0.45))
      }
    mesh.castShadow = mesh.receiveShadow = true
    scene.add(mesh)
  }
  const [pines, oaks, bushes, rocks] = [0, 1, 2, 3].map((k) => trees.filter((t) => t.kind === k))
  instanced(new THREE.CylinderGeometry(0.12, 0.18, 1.4, 6).translate(0, 0.7, 0), 0x4a3322, pines, 1, (t) => [0, 0, 0, t.s, t.s, t.s])
  instanced(new THREE.ConeGeometry(1, 1.7, 8), 0x1d5236, pines, 3, (t, k) => {
    const r = [1.25, 0.95, 0.62][k] * t.s
    return [0, (1.5 + k * 0.85) * t.s, 0, r, t.s, r]
  }, true)
  instanced(new THREE.CylinderGeometry(0.15, 0.24, 1.9, 6).translate(0, 0.95, 0), 0x4e3624, oaks, 1, (t) => [0, 0, 0, t.s, t.s, t.s])
  instanced(new THREE.IcosahedronGeometry(1, 1), 0x2f6a2c, oaks, 3, (t, k) => {
    const a = t.rot + k * 2.1
    const o = k ? 0.75 * t.s : 0
    const r = (k ? 1.05 : 1.55) * t.s
    return [Math.cos(a) * o, (2.6 + (k ? -0.2 : 0.3)) * t.s, Math.sin(a) * o, r, r * 0.85, r]
  }, true)
  instanced(new THREE.IcosahedronGeometry(1, 0), 0x2a6236, bushes, 1, (t) => [0, 0.35 * t.s, 0, 0.75 * t.s, 0.6 * t.s, 0.75 * t.s])
  instanced(new THREE.DodecahedronGeometry(1, 0), 0x767b90, rocks, 1, (t) => [0, 0.15, 0, 0.7 * t.s, 0.45 * t.s, 0.6 * t.s])

  const obstacles: Obstacles = new Map()
  for (const t of trees) addObstacle(obstacles, t.x, t.z, [0.3, 0.38, 0.75, 0.7][t.kind] * t.s)
  return obstacles
}

// Push a walker of radius r out of trunks, rocks and lakes, and keep it inside the world.
export function collide(pos: THREE.Vector3, r: number, obstacles: Obstacles) {
  const push = (x: number, z: number, min: number) => {
    const dx = pos.x - x
    const dz = pos.z - z
    const d = Math.hypot(dx, dz)
    if (d < min && d > 1e-6) {
      pos.x = x + (dx / d) * min
      pos.z = z + (dz / d) * min
    }
  }
  const cx = Math.floor(pos.x / 8)
  const cz = Math.floor(pos.z / 8)
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++) for (const o of obstacles.get(`${cx + i},${cz + j}`) ?? []) push(o.x, o.z, o.r + r)
  for (const l of LAKES) push(l.x, l.z, l.r + r)
  const lim = WORLD / 2 - 6
  pos.x = Math.max(-lim, Math.min(lim, pos.x))
  pos.z = Math.max(-lim, Math.min(lim, pos.z))
}

// True if a creature can stand at (x, z): inside the world, off water, clear of trunks.
export function isOpen(x: number, z: number, obstacles: Obstacles) {
  const lim = WORLD / 2 - 8
  if (Math.abs(x) > lim || Math.abs(z) > lim || lakeDist(x, z) < 1.5) return false
  return !(obstacles.get(cellKey(x, z)) ?? []).some((o) => Math.hypot(x - o.x, z - o.z) < o.r + 1.2)
}
