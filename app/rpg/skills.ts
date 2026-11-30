import * as THREE from 'three'
import type { Game, Skill, EffectSpec, ProjectileSpec, Target } from './types'

// Hero skills and the effects they spawn. Everything is additive, bright and chunky so it survives
// the ASCII pass, and most effects carry a PointLight that floods the ground with their colour.

// ---------- helpers ----------

const additive = (color: THREE.ColorRepresentation, opacity = 1) =>
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })

// Unit horizontal direction from the hero to the aim point.
function aimDir(g: Game) {
  const d = new THREE.Vector3(g.aim.x - g.heroPos.x, 0, g.aim.z - g.heroPos.z)
  return d.lengthSq() < 1e-6 ? d.set(0, 0, 1) : d.normalize()
}

// Aim point on the ground, pulled in to at most `max` units from the hero.
function clampAim(g: Game, max: number) {
  const d = new THREE.Vector3(g.aim.x - g.heroPos.x, 0, g.aim.z - g.heroPos.z)
  if (d.length() > max) d.setLength(max)
  return d.add(g.heroPos).setY(0)
}

const flatDist = (a: THREE.Vector3, b: THREE.Vector3) => Math.hypot(a.x - b.x, a.z - b.z)

// Horizontal distance from p to the segment a-b.
function segDist(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const t = THREE.MathUtils.clamp(((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1)
  return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t)
}

// Stretch a unit box between two points (used for beams, bolts and streaks).
function span(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3, w: number) {
  mesh.position.copy(a).add(b).multiplyScalar(0.5)
  mesh.scale.set(w, w, Math.max(0.01, a.distanceTo(b)))
  mesh.lookAt(b)
}

// Fire a hero projectile horizontally from the staff tip toward the aim point.
function shoot(g: Game, obj: THREE.Object3D, speed: number, life: number, radius: number, onHit: ProjectileSpec['onHit']) {
  const pos = g.tip.clone()
  obj.position.copy(pos)
  g.addProjectile({ obj, pos, vel: aimDir(g).multiplyScalar(speed), life, radius, hostile: false, onHit })
}

// ---------- shared effects ----------

// Energy burst: white core, expanding ring scaled to `radius`, bouncing sparks, a ground flash and
// a strong light. Used by skills, creature deaths and dragon fire explosions.
export function burstFx(at: THREE.Vector3, color: number, radius: number, intensity = 1): EffectSpec {
  const group = new THREE.Group()
  group.position.copy(at)
  const lift = Math.min(1, 0.3 + radius * 0.2)
  const core = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), additive(0xffffff))
  core.position.y = lift
  const coreSize = Math.min(1.4, 0.3 + radius * 0.2)
  // Tube is sized so the ring ends ~0.3 units thick whatever the radius.
  const ringMat = additive(color, 0.9)
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1, Math.max(0.05, 0.3 / radius), 8, 48).rotateX(Math.PI / 2), ringMat)
  ring.position.y = 0.3
  const flashMat = additive(color, 0.35)
  const flash = new THREE.Mesh(new THREE.CircleGeometry(radius, 40).rotateX(-Math.PI / 2), flashMat)
  flash.position.y = 0.05 - at.y // always on the ground, even under a flying target
  const light = new THREE.PointLight(color, 0, radius * 3 + 6, 1.3)
  light.position.y = lift + 0.5
  group.add(core, ring, flash, light)

  const sparkGeo = new THREE.SphereGeometry(Math.min(0.2, 0.07 + radius * 0.025), 6, 4)
  const sparkMat = additive(new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.6))
  const n = Math.round(10 + radius * 5)
  const sparks = Array.from({ length: n }, (_, i) => {
    const s = new THREE.Mesh(sparkGeo, sparkMat)
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.4
    const v = radius * (1.2 + Math.random() * 1.6)
    s.userData.v = new THREE.Vector3(Math.cos(a) * v, 1.5 + Math.random() * 3, Math.sin(a) * v)
    s.position.y = lift
    group.add(s)
    return s
  })
  const floor = -at.y + 0.05
  return {
    dur: 0.6 + radius * 0.12,
    objs: [group],
    update: (k, dt) => {
      const fade = 1 - k
      core.scale.setScalar(Math.max(0.01, (k < 0.1 ? k / 0.1 : fade ** 1.5) * coreSize))
      ring.scale.setScalar(radius * (0.15 + 0.85 * (1 - (1 - k) ** 3)))
      ringMat.opacity = 0.9 * fade
      flashMat.opacity = 0.35 * fade ** 2
      light.intensity = 25 * intensity * (1 + radius) * (k < 0.06 ? k / 0.06 : fade ** 1.5)
      for (const s of sparks) {
        const v = s.userData.v as THREE.Vector3
        v.y -= 9 * dt
        s.position.addScaledVector(v, dt)
        if (s.position.y < floor) v.y = Math.abs(v.y) * 0.3
        s.scale.setScalar(Math.max(0.01, fade))
      }
    },
  }
}

// Glowing projectile: hot core, additive halo and a small light.
export function fireballObj(color: number, size: number): THREE.Object3D {
  const group = new THREE.Group()
  const hot = new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.6)
  group.add(
    new THREE.Mesh(new THREE.SphereGeometry(size, 12, 8), additive(hot)),
    new THREE.Mesh(new THREE.SphereGeometry(size * 2, 12, 8), additive(color, 0.45)),
    new THREE.PointLight(color, 12 + size * 30, size * 14 + 4, 1.4),
  )
  return group
}

// Bright bar from a to b that thins out; the light sits at b (blink landing, star impact).
function streakFx(a: THREE.Vector3, b: THREE.Vector3, color: number, width: number, dur: number): EffectSpec {
  const geo = new THREE.BoxGeometry(1, 1, 1)
  const core = new THREE.Mesh(geo, additive(0xffffff))
  const glowMat = additive(color, 0.6)
  const glow = new THREE.Mesh(geo, glowMat)
  const light = new THREE.PointLight(color, 0, 10, 1.3)
  light.position.copy(b).setY(b.y + 0.5)
  return {
    dur,
    objs: [core, glow, light],
    update: (k) => {
      const w = 1 - k
      span(core, a, b, width * 0.35 * w + 0.02)
      span(glow, a, b, width * w + 0.02)
      glowMat.opacity = 0.6 * w
      light.intensity = 40 * w
    },
  }
}

// ---------- skill effects ----------

// Long white-blue beam with lights along it and a faint glowing strip on the ground under it.
function beamFx(from: THREE.Vector3, dir: THREE.Vector3, len: number, halfWidth: number): EffectSpec {
  const group = new THREE.Group()
  group.position.copy(from)
  group.rotation.y = Math.atan2(dir.x, dir.z)
  const geo = new THREE.CylinderGeometry(1, 1, 1, 8).rotateX(Math.PI / 2).translate(0, 0, 0.5)
  const core = new THREE.Mesh(geo, additive(0xffffff))
  const sheathMat = additive(0x6f7cff, 0.6)
  const sheath = new THREE.Mesh(geo, sheathMat)
  const stripMat = additive(0x5a6cff, 0.3)
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5), stripMat)
  strip.position.y = 0.05 - from.y
  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), additive(0xdde4ff))
  group.add(core, sheath, strip, muzzle)
  const lights = [3, 9, 15, 22].map((z) => {
    const l = new THREE.PointLight(0x8b9cff, 0, 12, 1.2)
    l.position.set(0, 0.5, z)
    group.add(l)
    return l
  })
  return {
    dur: 0.7,
    objs: [group],
    update: (k) => {
      const grow = Math.min(1, k / 0.12)
      const w = 1 - k
      core.scale.set(0.2 * w + 0.03, 0.2 * w + 0.03, len * grow)
      sheath.scale.set(0.6 * w + 0.02, 0.6 * w + 0.02, len * grow)
      sheathMat.opacity = 0.6 * w
      strip.scale.set(halfWidth * 2 * w + 0.01, 1, len * grow)
      stripMat.opacity = 0.15 * w
      muzzle.scale.setScalar(0.6 * w + 0.01)
      for (const l of lights) l.intensity = 12 * w * grow
    },
  }
}

// Icy ring that sweeps out to `radius`, pushing a wall of ice shards with it.
function frostFx(at: THREE.Vector3, radius: number): EffectSpec {
  const group = new THREE.Group()
  group.position.copy(at).setY(0)
  const ringMat = additive(0x9ff4ff, 0.95)
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.07, 8, 64).rotateX(Math.PI / 2), ringMat)
  ring.position.y = 0.3
  const fillMat = additive(0x2fb8ff, 0.3)
  const fill = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), fillMat)
  fill.position.y = 0.05
  const light = new THREE.PointLight(0x7fe8ff, 0, radius * 3 + 4, 1.2)
  light.position.y = 1.5
  group.add(ring, fill, light)
  const shardGeo = new THREE.ConeGeometry(0.22, 1.2, 5).translate(0, 0.6, 0)
  const shardMat = additive(0xe0fbff, 0.9)
  const shards = Array.from({ length: 18 }, (_, i) => {
    const s = new THREE.Mesh(shardGeo, shardMat)
    s.userData.a = (i / 18) * Math.PI * 2
    s.rotation.z = (Math.random() - 0.5) * 0.5
    group.add(s)
    return s
  })
  return {
    dur: 0.9,
    objs: [group],
    update: (k) => {
      const r = radius * (0.15 + 0.85 * Math.min(1, k / 0.5) ** 0.7)
      const fade = k < 0.5 ? 1 : 1 - (k - 0.5) / 0.5
      ring.scale.setScalar(r)
      ringMat.opacity = 0.95 * fade
      fill.scale.setScalar(r)
      fillMat.opacity = 0.3 * fade
      light.intensity = 70 * fade
      for (const s of shards) {
        const a = s.userData.a as number
        s.position.set(Math.cos(a) * r, 0, Math.sin(a) * r)
        s.scale.setScalar(Math.max(0.01, fade))
      }
    },
  }
}

// Jagged lightning through `points` (re-read every flicker so bolts follow moving targets).
function lightningFx(points: () => THREE.Vector3[], dur: number): EffectSpec {
  const SEG = 6
  const links = points().length - 1
  const geo = new THREE.BoxGeometry(1, 1, 1)
  const coreMat = additive(0xffffff)
  const glowMat = additive(0x8fb4ff, 0.55)
  const cores: THREE.Mesh[] = []
  const glows: THREE.Mesh[] = []
  for (let i = 0; i < links * SEG; i++) {
    cores.push(new THREE.Mesh(geo, coreMat))
    glows.push(new THREE.Mesh(geo, glowMat))
  }
  const lights = Array.from({ length: links }, () => new THREE.PointLight(0xa8c4ff, 0, 10, 1.3))
  let next = 0
  const rejig = () => {
    const pts = points()
    for (let i = 0; i < links; i++) {
      const a = pts[i]
      const b = pts[i + 1]
      const amp = Math.min(0.7, a.distanceTo(b) * 0.09)
      let prev = a
      for (let s = 1; s <= SEG; s++) {
        const p = a.clone().lerp(b, s / SEG)
        if (s < SEG) p.add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(amp * 2))
        const j = i * SEG + s - 1
        span(cores[j], prev, p, 0.14)
        span(glows[j], prev, p, 0.45)
        prev = p
      }
      lights[i].position.copy(b)
    }
  }
  return {
    dur,
    objs: [...cores, ...glows, ...lights],
    update: (k) => {
      const e = k * dur
      if (e >= next) {
        rejig()
        next = e + 0.05
      }
      const flick = (1 - k) * (0.5 + Math.random() * 0.5)
      coreMat.opacity = flick
      glowMat.opacity = 0.55 * flick
      for (const l of lights) l.intensity = 45 * flick
    },
  }
}

// Green column with sparkles spiralling up around the hero; follows the hero.
function healFx(g: Game): EffectSpec {
  const group = new THREE.Group()
  const colMat = additive(0x4dff7a, 0.25)
  colMat.side = THREE.DoubleSide
  const column = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 3.5, 24, 1, true), colMat)
  column.position.y = 1.75
  const ringMat = additive(0x7dffa0, 0.85)
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.13, 8, 40).rotateX(Math.PI / 2), ringMat)
  ring.position.y = 0.1
  const light = new THREE.PointLight(0x5dff8a, 0, 10, 1.3)
  light.position.y = 1.5
  group.add(column, ring, light)
  const sparkGeo = new THREE.BoxGeometry(0.17, 0.17, 0.17)
  const sparkMat = additive(0xd8ffe0)
  const sparks = Array.from({ length: 26 }, () => {
    const s = new THREE.Mesh(sparkGeo, sparkMat)
    s.userData = { a: Math.random() * Math.PI * 2, r: 0.4 + Math.random() * 0.9, h: Math.random() * 3.5, v: 2 + Math.random() * 2 }
    group.add(s)
    return s
  })
  return {
    dur: 1.6,
    objs: [group],
    update: (k, dt) => {
      group.position.copy(g.heroPos)
      const fade = k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85
      colMat.opacity = 0.25 * fade
      ringMat.opacity = 0.85 * fade
      ring.scale.setScalar(1 + k * 0.6)
      light.intensity = 50 * fade
      for (const s of sparks) {
        const d = s.userData as { a: number; r: number; h: number; v: number }
        d.a += dt * 2.5
        d.h = (d.h + d.v * dt) % 3.5
        s.position.set(Math.cos(d.a) * d.r, d.h, Math.sin(d.a) * d.r)
        s.scale.setScalar(Math.max(0.01, fade))
      }
    },
  }
}

// ---------- skills ----------

export const SKILLS: Skill[] = [
  {
    name: 'Туяа',
    icon: '|',
    level: 1,
    cd: 1.2,
    cast: (g) => {
      const from = g.tip.clone()
      const dir = aimDir(g)
      const len = 26
      const to = from.clone().addScaledVector(dir, len)
      for (const t of g.targets()) if (segDist(t.pos, from, to) < 1.2 + t.radius) g.hit(t, 30 * g.power)
      g.addEffect(beamFx(from, dir, len, 1.2))
    },
  },
  {
    name: 'Дэлбэрэлт',
    icon: '*',
    level: 2,
    cd: 2.5,
    cast: (g) => {
      const at = clampAim(g, 12)
      g.hitArea(at.x, at.z, 3.5, 45 * g.power)
      g.addEffect(burstFx(at, 0x9a86ff, 3.5, 1.2))
    },
  },
  {
    name: 'Хүйтэн цагираг',
    icon: 'O',
    level: 3,
    cd: 6,
    cast: (g) => {
      g.hitArea(g.heroPos.x, g.heroPos.z, 5, 25 * g.power, 3)
      g.addEffect(frostFx(g.heroPos, 5))
    },
  },
  {
    name: 'Галт бөмбөг',
    icon: '@',
    level: 4,
    cd: 3,
    cast: (g) => {
      shoot(g, fireballObj(0xff7a2a, 0.35), 16, 1.3, 0.5, (at) => {
        g.hitArea(at.x, at.z, 3, 60 * g.power)
        g.addEffect(burstFx(at, 0xff7a2a, 3, 1.4))
      })
    },
  },
  {
    name: 'Аянга',
    icon: 'Z',
    level: 5,
    cd: 4,
    cast: (g) => {
      const alive = g.targets().filter((t) => !t.dead)
      const chain: Target[] = []
      let cur: Target | undefined
      let best = Infinity
      for (const t of alive)
        if (flatDist(t.pos, g.heroPos) <= 14 && flatDist(t.pos, g.aim) < best) {
          best = flatDist(t.pos, g.aim)
          cur = t
        }
      while (cur && chain.length < 5) {
        chain.push(cur)
        const from: Target = cur
        cur = undefined
        best = 6
        for (const t of alive)
          if (!chain.includes(t) && flatDist(t.pos, from.pos) <= best) {
            best = flatDist(t.pos, from.pos)
            cur = t
          }
      }
      if (!chain.length) {
        g.addEffect(burstFx(g.tip, 0xa8c4ff, 0.8, 0.4))
        return
      }
      for (const t of chain) {
        g.hit(t, 40 * g.power)
        g.addEffect(burstFx(t.pos, 0xa8c4ff, 1.2, 0.5))
      }
      const aimAt = (t: Target) => t.pos.clone().setY(t.pos.y + 0.9)
      g.addEffect(lightningFx(() => [g.tip.clone(), ...chain.map(aimAt)], 0.35))
    },
  },
  {
    name: 'Үсрэлт',
    icon: '>',
    level: 6,
    cd: 5,
    cast: (g) => {
      const from = g.heroPos.clone()
      g.blink(clampAim(g, 10))
      const to = g.heroPos.clone() // where the game actually put the hero after collision
      g.addEffect(burstFx(from, 0x9a86ff, 2, 0.8))
      g.addEffect(burstFx(to, 0xd0c4ff, 2, 1))
      g.addEffect(streakFx(from.clone().setY(1), to.clone().setY(1), 0xa48bff, 0.6, 0.35))
    },
  },
  {
    name: 'Эдгээлт',
    icon: '+',
    level: 7,
    cd: 15,
    cast: (g) => {
      g.heal(0.4)
      g.addEffect(healFx(g))
    },
  },
  {
    name: 'Сүнсний бөмбөлөг',
    icon: 'o',
    level: 8,
    cd: 12,
    cast: (g) => {
      const dur = 6
      const orbs = [0, 1, 2].map(() => fireballObj(0xb9a6ff, 0.3))
      g.addEffect({
        dur,
        objs: orbs,
        update: (k, dt) => {
          const e = k * dur
          const s = Math.max(0.01, Math.min(1, e / 0.3, (dur - e) / 0.3))
          orbs.forEach((o, i) => {
            const a = e * 2.6 + (i * Math.PI * 2) / 3
            o.position.set(g.heroPos.x + Math.cos(a) * 2.2, 1.1 + Math.sin(e * 5 + i) * 0.2, g.heroPos.z + Math.sin(a) * 2.2)
            o.scale.setScalar(s * (1 + Math.sin(e * 12 + i) * 0.12))
            g.hitArea(o.position.x, o.position.z, 0.9, 35 * g.power * dt)
          })
        },
      })
    },
  },
  {
    name: 'Солир',
    icon: '#',
    level: 9,
    cd: 10,
    cast: (g) => {
      const at = clampAim(g, 14)
      const dur = 1.5
      const impact = 0.8
      const group = new THREE.Group()
      group.position.copy(at)
      const ringMat = additive(0xff3020, 0.8)
      const ring = new THREE.Mesh(new THREE.TorusGeometry(5, 0.2, 8, 64).rotateX(Math.PI / 2), ringMat)
      ring.position.y = 0.15
      const markMat = additive(0xff2010, 0.15)
      const mark = new THREE.Mesh(new THREE.CircleGeometry(5, 48).rotateX(-Math.PI / 2), markMat)
      mark.position.y = 0.05
      const embersMat = additive(0xff6a20, 0)
      const embers = new THREE.Mesh(new THREE.CircleGeometry(3, 40).rotateX(-Math.PI / 2), embersMat)
      embers.position.y = 0.06
      group.add(ring, mark, embers)
      // Meteor comes in at an angle so the fall reads from a top-down camera; trail spheres lag behind.
      const start = new THREE.Vector3(-6, 15, -8).add(at)
      const end = at.clone().setY(0.5)
      const meteor = fireballObj(0xff4a1a, 0.9)
      const trail = [0.07, 0.14, 0.22, 0.3].map((lag, i) => {
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.7 - i * 0.13, 10, 6), additive(0xff8a3a, 0.6 - i * 0.12))
        m.userData.lag = lag
        return m
      })
      const fallAt = (e: number) => start.clone().lerp(end, Math.max(0, (e - 0.3) / (impact - 0.3)) ** 2)
      let hit = false
      g.addEffect({
        dur,
        objs: [group, meteor, ...trail],
        update: (k) => {
          const e = k * dur
          if (e < impact) {
            const pulse = 0.6 + 0.4 * Math.sin(e * 30)
            ringMat.opacity = 0.8 * pulse
            markMat.opacity = 0.1 + 0.15 * (e / impact)
            meteor.visible = e > 0.3
            meteor.position.copy(fallAt(e))
            for (const m of trail) {
              m.visible = e - (m.userData.lag as number) > 0.3
              m.position.copy(fallAt(e - (m.userData.lag as number)))
            }
          } else {
            if (!hit) {
              hit = true
              meteor.visible = false
              ring.visible = false
              mark.visible = false
              for (const m of trail) m.visible = false
              g.hitArea(at.x, at.z, 5, 150 * g.power)
              g.addEffect(burstFx(at, 0xff6a2a, 5, 2.5))
              g.addEffect(burstFx(at, 0xffffff, 2, 1.5))
            }
            embersMat.opacity = 0.5 * (1 - (e - impact) / (dur - impact))
          }
        },
      })
    },
  },
  {
    name: 'Одон бороо',
    icon: '%',
    level: 10,
    cd: 18,
    cast: (g) => {
      const center = clampAim(g, 14)
      const dur = 2.3
      const strikes = Array.from({ length: 14 }, (_, i) => {
        const a = Math.random() * Math.PI * 2
        const r = 6 * Math.sqrt(Math.random())
        return {
          time: 0.1 + (i / 14) * 2 + Math.random() * 0.08,
          at: new THREE.Vector3(center.x + Math.cos(a) * r, 0, center.z + Math.sin(a) * r),
        }
      })
      // Faint area marker so the player sees where the stars will land.
      const areaMat = additive(0x8a9cff, 0.5)
      const area = new THREE.Mesh(new THREE.TorusGeometry(6, 0.15, 8, 64).rotateX(Math.PI / 2), areaMat)
      area.position.copy(center).setY(0.15)
      let next = 0
      g.addEffect({
        dur,
        objs: [area],
        update: (k) => {
          const e = k * dur
          areaMat.opacity = 0.5 * Math.min(1, (dur - e) / 0.3)
          while (next < strikes.length && strikes[next].time <= e) {
            const { at } = strikes[next++]
            g.hitArea(at.x, at.z, 2, 30 * g.power)
            g.addEffect(streakFx(at.clone().setY(12), at, 0xaab8ff, 0.5, 0.3))
            g.addEffect(burstFx(at, 0xcfd6ff, 2, 0.8))
          }
        },
      })
    },
  },
]

// Left-mouse attack: small bright bolt from the staff tip.
export const BASE_ATTACK: { cd: number; cast: (g: Game) => void } = {
  cd: 0.4,
  cast: (g) => {
    shoot(g, fireballObj(0xd8ccff, 0.18), 24, 0.7, 0.4, (at, target) => {
      if (target) g.hit(target, 12 * g.power)
      g.addEffect(burstFx(at, 0xb9a6ff, 0.8, 0.35))
    })
  },
}
