import * as THREE from 'three'

// Low-poly models built from primitives. Every model faces +z; `animate(t, gait)` poses it,
// where gait is 0 (standing) .. 1 (full speed). `mats` lets the game flash a model when hit.

export type Rig = {
  root: THREE.Group
  animate: (t: number, gait: number) => void
  mats: THREE.MeshStandardMaterial[]
}

// Shared helpers: materials are created per model so each one can flash on its own.
function kit() {
  const mats: THREE.MeshStandardMaterial[] = []
  const mat = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, emissive: 0xffffff, emissiveIntensity: 0, ...extra })
    mats.push(m)
    return m
  }
  const mesh = (geo: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
    const o = new THREE.Mesh(geo, m)
    o.position.set(x, y, z)
    parent.add(o)
    return o
  }
  const pivot = (parent: THREE.Object3D, x: number, y: number, z: number) => {
    const g = new THREE.Group()
    g.position.set(x, y, z)
    parent.add(g)
    return g
  }
  const shadows = (root: THREE.Object3D) =>
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && (o as THREE.Mesh).material instanceof THREE.MeshStandardMaterial) o.castShadow = true
    })
  return { mats, mat, mesh, pivot, shadows }
}

// ---------- hero ----------

export type Attack = 'slash' | 'spin' | 'thrust' | 'cast'
// Heroes are posed with pose(walk phase, gait, now) and play attacks with attack(kind, now).
// `tip` is where attacks start: the staff tip or the katana point.
export type HeroRig = {
  root: THREE.Group
  mats: THREE.MeshStandardMaterial[]
  tip: THREE.Object3D
  pose: (walk: number, gait: number, now: number) => void
  attack: (kind: Attack, now: number) => void
}
const ATTACK_DUR: Record<Attack, number> = { slash: 0.2, spin: 0.5, thrust: 0.25, cast: 0.3 }

// Shared humanoid: legs, arms on shoulder pivots, walk cycle. Callers dress it.
function humanoid(k: ReturnType<typeof kit>, legMat: THREE.Material, armMat: THREE.Material, handMat: THREE.Material) {
  const { mesh, pivot } = k
  const root = new THREE.Group()
  const body = pivot(root, 0, 0, 0) // bobs while walking, spins for whirlwind attacks
  const legGeo = new THREE.CapsuleGeometry(0.13, 0.55, 4, 8).translate(0, -0.42, 0)
  const hips = [-0.16, 0.16].map((x) => {
    const p = pivot(body, x, 0.92, 0)
    mesh(legGeo, legMat, p)
    return p
  })
  const armGeo = new THREE.CapsuleGeometry(0.085, 0.45, 4, 8).translate(0, -0.3, 0)
  const handGeo = new THREE.SphereGeometry(0.08, 8, 6).translate(0, -0.6, 0)
  const [armL, armR] = [-0.38, 0.38].map((x) => {
    const p = pivot(body, x, 1.56, 0)
    mesh(armGeo, armMat, p)
    mesh(handGeo, handMat, p)
    return p
  })
  let atk: Attack | null = null
  let atkT0 = 0
  return {
    root,
    body,
    hips,
    armL,
    armR,
    attack: (kind: Attack, now: number) => {
      atk = kind
      atkT0 = now
    },
    // Walk cycle; returns the current attack and its progress (0..1), or null.
    walkPose: (walk: number, gait: number, now: number) => {
      const sw = Math.sin(walk) * Math.min(1, gait * 1.5)
      body.position.y = gait > 0 ? Math.abs(Math.cos(walk)) * 0.06 : 0
      hips[0].rotation.x = sw * 0.7
      hips[1].rotation.x = -sw * 0.7
      armL.rotation.set(-sw * 0.6, 0, 0)
      body.rotation.y = 0
      if (atk && now - atkT0 > ATTACK_DUR[atk]) atk = null
      return { atk, k: atk ? (now - atkT0) / ATTACK_DUR[atk] : 0, sw }
    },
  }
}

// Mage: hooded red cloak and a staff with a glowing tip.
export function makeMage(): HeroRig {
  const k = kit()
  const { mats, mat, mesh, pivot, shadows } = k
  const armor = mat(0x3a3d4a)
  const cloth = mat(0x9a2a24)
  const skin = mat(0xe8bc94)
  const h = humanoid(k, armor, armor, skin)
  const { root, body, hips, armR } = h
  const bootGeo = new THREE.BoxGeometry(0.22, 0.16, 0.34).translate(0, -0.86, 0.05)
  for (const hip of hips) mesh(bootGeo, mat(0x1e1812), hip)
  mesh(new THREE.CapsuleGeometry(0.28, 0.42, 4, 10), armor, body, 0, 1.3, 0)
  mesh(new THREE.BoxGeometry(0.9, 0.14, 0.36), cloth, body, 0, 1.62, 0) // shoulder mantle
  const cape = mesh(new THREE.ConeGeometry(0.52, 1.15, 12, 1, true), mat(0x9a2a24, { side: THREE.DoubleSide }), body, 0, 1.08, -0.12)
  cape.scale.set(1, 1, 0.7)
  mesh(new THREE.SphereGeometry(0.2, 14, 10), skin, body, 0, 1.85, 0.02)
  const hood = mesh(new THREE.SphereGeometry(0.25, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), cloth, body, 0, 1.87, -0.03)
  hood.rotation.x = -0.65 // tipped back so the face shows

  const staff = pivot(armR, 0, -0.6, 0)
  staff.rotation.x = Math.PI / 2
  mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.6, 6).translate(0, 0.3, 0), mat(0x5a4028), staff)
  const tip = mesh(new THREE.SphereGeometry(0.09, 10, 8), new THREE.MeshBasicMaterial({ color: 0xbfc8ff }), staff, 0, 1.12, 0)
  shadows(root)
  return {
    root,
    mats,
    tip,
    attack: h.attack,
    pose: (walk, gait, now) => {
      const { atk, sw } = h.walkPose(walk, gait, now)
      armR.rotation.set(atk ? -1.5 : -0.35 + sw * 0.2, 0, 0) // thrust the staff forward when casting
    },
  }
}

// Samurai, after the "dokkaebi" look: pale glowing white durumagi robe with wide sleeves, a gat hat
// whose wide brim is ringed with light, bead chin strings, a topknot, and a red-glowing katana.
export function makeSamurai(): HeroRig {
  const k = kit()
  const { mats, mat, mesh, pivot, shadows } = k
  const WHITE = 0xa8aec2 // light grey, not pure white, so moonlit folds keep a range of glyphs
  const GLOW = 0xc8d0e8 // self-glow so the figure reads as a pale ghost at night
  const robe = mat(WHITE, { emissive: GLOW, side: THREE.DoubleSide, roughness: 0.6, flatShading: true })
  const pants = mat(0x9ca2b4, { emissive: GLOW })
  const skin = mat(0xf2dccc, { emissive: 0x403028 })
  const dark = mat(0x16171c)
  const crimson = mat(0xc0182a, { emissive: 0x400008 })
  const glows = [robe, pants, skin, crimson]
  const h = humanoid(k, pants, robe, skin)
  const { root, body, hips, armL, armR } = h

  // Boots under the robe.
  const bootGeo = new THREE.BoxGeometry(0.2, 0.12, 0.3).translate(0, -0.88, 0.04)
  for (const hip of hips) mesh(bootGeo, dark, hip)

  // Robe: lathe profile from the collar down to a flared hem; a dark collar band; crimson sash
  // with a hanging tie in front.
  const profile = [
    [0.12, 1.66],
    [0.22, 1.62],
    [0.29, 1.52],
    [0.28, 1.3],
    [0.25, 1.12],
    [0.3, 0.86],
    [0.38, 0.55],
    [0.46, 0.22],
    [0.48, 0.16],
  ].map(([r, y]) => new THREE.Vector2(r, y))
  // Pleats: ripple the lathe radius around the skirt so folds catch light and break into varied glyphs.
  const robeGeo = new THREE.LatheGeometry(profile, 32)
  const rp = robeGeo.attributes.position
  for (let i = 0; i < rp.count; i++) {
    const y = rp.getY(i)
    if (y > 1.15) continue
    const a = Math.atan2(rp.getZ(i), rp.getX(i))
    const f = 1 + 0.07 * Math.sin(a * 9) * Math.min(1, (1.15 - y) * 2)
    rp.setX(i, rp.getX(i) * f)
    rp.setZ(i, rp.getZ(i) * f)
  }
  robeGeo.computeVertexNormals()
  mesh(robeGeo, robe, body)
  mesh(new THREE.TorusGeometry(0.15, 0.035, 6, 16).rotateX(Math.PI / 2), dark, body, 0, 1.64, 0)
  mesh(new THREE.TorusGeometry(0.26, 0.05, 6, 20).rotateX(Math.PI / 2), crimson, body, 0, 1.12, 0)
  mesh(new THREE.BoxGeometry(0.07, 0.42, 0.03), crimson, body, 0.06, 0.92, 0.27)
  mesh(new THREE.BoxGeometry(0.07, 0.34, 0.03), crimson, body, -0.03, 0.95, 0.27)

  // Wide hanbok sleeves over the plain arms, open at the cuff.
  const sleeve = new THREE.CylinderGeometry(0.11, 0.21, 0.56, 12, 1, true).translate(0, -0.3, 0)
  mesh(sleeve, robe, armL)
  mesh(sleeve, robe, armR)

  // Head with a topknot.
  mesh(new THREE.SphereGeometry(0.16, 16, 12), skin, body, 0, 1.8, 0.01)
  mesh(new THREE.SphereGeometry(0.07, 8, 6), dark, body, 0, 1.94, -0.04)

  // Gat: translucent dark crown and brim, a bright ring on the brim edge and a faint inner ring,
  // plus two bead strings hanging from the brim to the chest.
  const hat = pivot(body, 0, 1.95, 0)
  const veil = mat(0x101016, { transparent: true, opacity: 0.4 }) // see-through, so the robe shows from above
  mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.26, 16), veil, hat, 0, 0.13, 0)
  mesh(new THREE.CylinderGeometry(0.64, 0.64, 0.02, 40), veil, hat)
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xf6f8ff })
  mesh(new THREE.TorusGeometry(0.64, 0.04, 8, 56).rotateX(Math.PI / 2), ringMat, hat)
  mesh(
    new THREE.TorusGeometry(0.4, 0.015, 6, 40).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x9aa4c8, transparent: true, opacity: 0.6 }),
    hat,
    0,
    0.012,
    0,
  )
  mesh(new THREE.TorusGeometry(0.14, 0.02, 6, 20).rotateX(Math.PI / 2), ringMat, hat, 0, 0.26, 0)
  const bead = new THREE.SphereGeometry(0.025, 6, 4)
  for (const side of [-1, 1])
    for (let i = 0; i < 7; i++) {
      const u = i / 6
      mesh(bead, dark, body, side * 0.17 * (1 - u), 1.93 - u * 0.42, 0.04 + u * 0.18)
    }

  // Katana in the right hand: wrapped hilt, gold guard, glowing red blade with an additive halo.
  const sword = pivot(armR, 0, -0.62, 0.02)
  mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 6).translate(0, 0.08, 0), dark, sword)
  mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.025, 12), mat(0x8a7a4a), sword, 0, 0.24, 0)
  mesh(new THREE.BoxGeometry(0.05, 1.05, 0.02).translate(0, 0.78, 0), new THREE.MeshBasicMaterial({ color: 0xff4040 }), sword)
  mesh(
    new THREE.BoxGeometry(0.18, 1.12, 0.12).translate(0, 0.78, 0),
    new THREE.MeshBasicMaterial({ color: 0xff2030, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }),
    sword,
  )
  const tip = pivot(sword, 0, 1.32, 0)
  shadows(root)
  return {
    root,
    mats,
    tip,
    attack: h.attack,
    pose: (walk, gait, now) => {
      const { atk, k: p, sw } = h.walkPose(walk, gait, now)
      for (const m of glows) m.emissiveIntensity = Math.max(m.emissiveIntensity, 0.22) // faint ghostly glow
      // Idle: blade held low and forward. Slash sweeps right-to-left; thrust stabs; spin turns the body.
      if (atk === 'slash') {
        armR.rotation.set(-1.4, 0, 1.2 - p * 2.6)
        sword.rotation.set(0.3, 0, 0)
      } else if (atk === 'thrust') {
        armR.rotation.set(-1.55 - Math.sin(p * Math.PI) * 0.1, 0, 0)
        sword.rotation.set(1.5, 0, 0)
      } else if (atk === 'spin') {
        body.rotation.y = p * Math.PI * 2
        armR.rotation.set(-1.4, 0, 1.4)
        sword.rotation.set(0.2, 0, 0)
      } else {
        armR.rotation.set(-0.5 + sw * 0.15, 0, 0.15)
        sword.rotation.set(1.1, 0, 0)
      }
    },
  }
}

// ---------- animals ----------

// Four-legged animal: capsule body, head on a neck pivot, legs that trot diagonally.
function quadruped(o: {
  body: number
  belly?: number
  len: number
  girth: number
  legLen: number
  head: (neck: THREE.Group, m: ReturnType<typeof kit>) => void
  tail?: boolean
}): Rig {
  const k = kit()
  const { mat, mesh, pivot } = k
  const root = new THREE.Group()
  const hide = mat(o.body)
  const torso = pivot(root, 0, o.legLen + o.girth * 0.6, 0)
  const b = mesh(new THREE.CapsuleGeometry(o.girth, o.len, 4, 10).rotateX(Math.PI / 2), hide, torso)
  b.scale.set(1, 0.9, 1)
  if (o.belly) mesh(new THREE.CapsuleGeometry(o.girth * 0.75, o.len * 0.8, 4, 8).rotateX(Math.PI / 2), mat(o.belly), torso, 0, -o.girth * 0.3, 0)
  const neck = pivot(torso, 0, o.girth * 0.3, o.len / 2 + o.girth * 0.5)
  o.head(neck, k)
  const legGeo = new THREE.CapsuleGeometry(o.girth * 0.28, o.legLen, 4, 6).translate(0, -o.legLen / 2, 0)
  const legs = [
    [-1, 1],
    [1, 1],
    [-1, -1],
    [1, -1],
  ].map(([sx, sz]) => {
    const p = pivot(torso, sx * o.girth * 0.6, -o.girth * 0.3, sz * o.len * 0.42)
    mesh(legGeo, hide, p)
    return p
  })
  let tail: THREE.Group | null = null
  if (o.tail) {
    tail = pivot(torso, 0, o.girth * 0.3, -o.len / 2 - o.girth * 0.6)
    mesh(new THREE.CapsuleGeometry(o.girth * 0.22, o.len * 0.45, 4, 6).translate(0, 0, -o.len * 0.25).rotateX(-0.5), hide, tail)
  }
  k.shadows(root)
  return {
    root,
    mats: k.mats,
    animate: (t, gait) => {
      const ph = t * (6 + gait * 8)
      const sw = Math.sin(ph) * 0.8 * gait
      legs[0].rotation.x = legs[3].rotation.x = sw
      legs[1].rotation.x = legs[2].rotation.x = -sw
      torso.position.y = o.legLen + o.girth * 0.6 + Math.abs(Math.cos(ph)) * 0.05 * gait
      neck.rotation.x = Math.sin(t * 1.3) * 0.08 + (gait < 0.1 ? 0.25 : 0) // grazes when idle
      if (tail) tail.rotation.y = Math.sin(t * 5) * 0.4
    },
  }
}

export function makeWolf() {
  return quadruped({
    body: 0x6b6f7a,
    belly: 0x9a9ca6,
    len: 0.75,
    girth: 0.26,
    legLen: 0.5,
    tail: true,
    head: (neck, { mat, mesh }) => {
      const fur = mat(0x6b6f7a)
      mesh(new THREE.BoxGeometry(0.3, 0.28, 0.36), fur, neck, 0, 0.12, 0.1)
      mesh(new THREE.BoxGeometry(0.16, 0.14, 0.24), fur, neck, 0, 0.05, 0.38)
      const ear = new THREE.ConeGeometry(0.06, 0.16, 4)
      mesh(ear, fur, neck, -0.09, 0.33, 0.02)
      mesh(ear, fur, neck, 0.09, 0.33, 0.02)
      const eye = new THREE.MeshBasicMaterial({ color: 0xffe066 })
      mesh(new THREE.SphereGeometry(0.03, 6, 4), eye, neck, -0.08, 0.18, 0.28)
      mesh(new THREE.SphereGeometry(0.03, 6, 4), eye, neck, 0.08, 0.18, 0.28)
    },
  })
}

export function makeBoar() {
  return quadruped({
    body: 0x4a3326,
    len: 0.7,
    girth: 0.36,
    legLen: 0.32,
    tail: true,
    head: (neck, { mat, mesh }) => {
      const hide = mat(0x4a3326)
      mesh(new THREE.BoxGeometry(0.4, 0.36, 0.4), hide, neck, 0, -0.05, 0.05)
      mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.16, 8).rotateX(Math.PI / 2), mat(0x8a5a4a), neck, 0, -0.1, 0.32)
      const tusk = new THREE.ConeGeometry(0.03, 0.18, 5).rotateX(-0.6)
      const ivory = mat(0xe8e0c8)
      mesh(tusk, ivory, neck, -0.12, -0.05, 0.3)
      mesh(tusk, ivory, neck, 0.12, -0.05, 0.3)
    },
  })
}

export function makeDeer() {
  return quadruped({
    body: 0x9a6a3e,
    belly: 0xd8c0a0,
    len: 0.8,
    girth: 0.24,
    legLen: 0.85,
    head: (neck, { mat, mesh, pivot }) => {
      const hide = mat(0x9a6a3e)
      mesh(new THREE.CapsuleGeometry(0.09, 0.4, 4, 6).translate(0, 0.25, 0).rotateX(0.5), hide, neck)
      const head = pivot(neck, 0, 0.42, 0.22)
      mesh(new THREE.BoxGeometry(0.18, 0.18, 0.32), hide, head, 0, 0, 0.08)
      const antler = mat(0xd8ccb0)
      for (const s of [-1, 1]) {
        const a = pivot(head, s * 0.07, 0.1, 0)
        a.rotation.z = -s * 0.5
        mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.4, 4).translate(0, 0.2, 0), antler, a)
        const b = mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.2, 4).translate(0, 0.1, 0), antler, a, 0, 0.22, 0)
        b.rotation.x = 0.7
      }
    },
  })
}

// ---------- dragon ----------

export function makeDragon(): Rig {
  const k = kit()
  const { mat, mesh, pivot } = k
  const root = new THREE.Group()
  const scale = pivot(root, 0, 0, 0)
  scale.scale.setScalar(1.6)
  const scales = mat(0x7a1e1e, { flatShading: true })
  const belly = mat(0xc07a3a, { flatShading: true })
  const membrane = mat(0x4a1010, { side: THREE.DoubleSide, flatShading: true })
  const horn = mat(0xd8ccb0)
  const glow = new THREE.MeshBasicMaterial({ color: 0xffd040 })

  const torso = pivot(scale, 0, 1.2, 0)
  mesh(new THREE.CapsuleGeometry(0.55, 1.4, 4, 10).rotateX(Math.PI / 2), scales, torso)
  mesh(new THREE.CapsuleGeometry(0.4, 1.1, 4, 8).rotateX(Math.PI / 2), belly, torso, 0, -0.25, 0.05)

  // Neck and head reach forward and up.
  const neck = pivot(torso, 0, 0.25, 0.9)
  neck.rotation.x = -0.7
  mesh(new THREE.CapsuleGeometry(0.25, 0.8, 4, 8).translate(0, 0.5, 0), scales, neck)
  const head = pivot(neck, 0, 1.05, 0)
  head.rotation.x = 0.9
  mesh(new THREE.BoxGeometry(0.45, 0.35, 0.7), scales, head, 0, 0, 0.2)
  const jaw = pivot(head, 0, -0.15, 0)
  mesh(new THREE.BoxGeometry(0.38, 0.12, 0.6), belly, jaw, 0, -0.04, 0.25)
  for (const s of [-1, 1]) {
    const h = mesh(new THREE.ConeGeometry(0.06, 0.4, 5), horn, head, s * 0.15, 0.25, -0.1)
    h.rotation.x = -0.8
    mesh(new THREE.SphereGeometry(0.05, 6, 4), glow, head, s * 0.16, 0.08, 0.38)
  }

  // Tail: chain of tapering segments that sways.
  const tail: THREE.Group[] = []
  let parent: THREE.Object3D = torso
  let z = -0.95
  for (let i = 0; i < 5; i++) {
    const seg = pivot(parent, 0, i ? 0 : 0.05, z)
    const r = 0.3 * (1 - i * 0.17)
    mesh(new THREE.CapsuleGeometry(r, 0.45, 4, 6).rotateX(Math.PI / 2).translate(0, 0, -0.3), scales, seg)
    tail.push(seg)
    parent = seg
    z = -0.6
  }
  mesh(new THREE.ConeGeometry(0.18, 0.4, 4).rotateX(-Math.PI / 2), horn, tail[4], 0, 0, -0.75)

  // Wings: bony arm plus a membrane triangle fan, hinged at the shoulders.
  const wingShape = new THREE.Shape()
  wingShape.moveTo(0, 0)
  wingShape.lineTo(2.6, 0.4)
  wingShape.lineTo(2.2, -0.5)
  wingShape.lineTo(1.5, -0.9)
  wingShape.lineTo(0.8, -1.1)
  wingShape.lineTo(0, -0.7)
  const wingGeo = new THREE.ShapeGeometry(wingShape).rotateX(-Math.PI / 2)
  const wings = [-1, 1].map((s) => {
    const w = pivot(torso, s * 0.4, 0.35, 0.35)
    const m = mesh(wingGeo, membrane, w)
    m.scale.x = s
    mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 5).rotateZ(Math.PI / 2).translate(s * 1.3, 0, -0.2), scales, w)
    return w
  })

  const legGeo = new THREE.CapsuleGeometry(0.14, 0.55, 4, 6).translate(0, -0.35, 0)
  const legs = [
    [-1, 1],
    [1, 1],
    [-1, -1],
    [1, -1],
  ].map(([sx, sz]) => {
    const p = pivot(torso, sx * 0.4, -0.35, sz * 0.6)
    mesh(legGeo, scales, p)
    return p
  })

  k.shadows(root)
  return {
    root,
    mats: k.mats,
    animate: (t, gait) => {
      const flap = Math.sin(t * 5)
      wings[0].rotation.z = -0.25 + flap * 0.7
      wings[1].rotation.z = 0.25 - flap * 0.7
      torso.position.y = 1.2 + flap * 0.12
      tail.forEach((s, i) => (s.rotation.y = Math.sin(t * 2.2 - i * 0.6) * 0.25))
      jaw.rotation.x = Math.max(0, Math.sin(t * 1.7)) * 0.3
      for (const l of legs) l.rotation.x = 0.6 + gait * 0.3 // tucked while flying
    },
  }
}
