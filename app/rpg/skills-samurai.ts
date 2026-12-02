import * as THREE from 'three'
import type { Game, Kit, EffectSpec, Target } from './types'
import { burstFx, fireballObj } from './skills'

// Samurai (dokkaebi ghost swordsman) kit: crimson katana energy with white cores, a green spirit
// mode. Everything is additive, bright and chunky so it survives the ASCII pass.

const CRIMSON = 0xff2a3a
const BLOOD = 0xc0101e
const EMBER = 0xff8a3a
const SPIRIT = 0x3aff6a
const PALE = 0xe8eeff

// ---------- helpers ----------

const additive = (color: THREE.ColorRepresentation, opacity = 1, side: THREE.Side = THREE.FrontSide) =>
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side })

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
const yawOf = (d: THREE.Vector3) => Math.atan2(d.x, d.z)

// Horizontal distance from p to the segment a-b.
function segDist(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const t = THREE.MathUtils.clamp(((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1)
  return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t)
}

// Stretch a unit box between two points.
function span(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3, w: number) {
  mesh.position.copy(a).add(b).multiplyScalar(0.5)
  mesh.scale.set(w, w, Math.max(0.01, a.distanceTo(b)))
  mesh.lookAt(b)
}

// Flat crescent in the x/z plane: outer radius r, `w` thick in the middle, tapering to points at
// +-half radians. The middle of the arc points along local +z.
function crescentGeo(r: number, w: number, half: number, seg = 24) {
  const pos: number[] = []
  const idx: number[] = []
  for (let i = 0; i <= seg; i++) {
    const t = i / seg
    const a = -half + 2 * half * t
    const inner = r - w * Math.sin(Math.PI * t)
    pos.push(Math.sin(a) * r, 0, Math.cos(a) * r, Math.sin(a) * inner, 0, Math.cos(a) * inner)
    if (i < seg) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setIndex(idx)
  return geo
}

// Sword crescent: white core band inside a wider crimson band.
function blade(r: number, w: number, half: number) {
  const edgeMat = additive(CRIMSON, 0.85, THREE.DoubleSide)
  const coreMat = additive(0xffffff, 1, THREE.DoubleSide)
  const edge = new THREE.Mesh(crescentGeo(r + w * 0.3, w * 1.9, half * 1.1), edgeMat)
  const core = new THREE.Mesh(crescentGeo(r, w, half), coreMat)
  core.position.y = 0.03
  const obj = new THREE.Group()
  obj.add(edge, core)
  return { obj, fade: (f: number) => { edgeMat.opacity = 0.85 * f; coreMat.opacity = f } }
}

// Pale ghost silhouette: capsule body under a wide-brimmed gat hat; parts share one material.
function ghost(color: number, opacity: number) {
  const mat = additive(color, opacity)
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 1, 4, 10), mat)
  body.position.y = 0.85
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.08, 20), mat)
  brim.position.y = 1.72
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.32, 12), mat)
  crown.position.y = 1.9
  const obj = new THREE.Group()
  obj.add(body, brim, crown)
  return { obj, mat }
}

// ---------- effects ----------

// Crescent that sweeps `sweep` radians around `yaw` while fading, with a crimson light.
function slashFx(at: THREE.Vector3, yaw: number, r: number, dur: number, sweep = 1.1): EffectSpec {
  const group = new THREE.Group()
  group.position.copy(at)
  const b = blade(r, Math.max(0.3, r * 0.17), 0.8)
  const light = new THREE.PointLight(CRIMSON, 0, r * 3 + 4, 1.3)
  light.position.set(0, 0.6, r * 0.7)
  group.add(b.obj, light)
  return {
    dur,
    objs: [group],
    update: (k) => {
      const s = 1 - (1 - k) ** 3
      group.rotation.y = yaw + sweep * (s - 0.5)
      b.obj.scale.setScalar(0.8 + 0.2 * s)
      const f = 1 - k * k
      b.fade(f)
      light.intensity = 35 * f
    },
  }
}

// White bar from a to b with a coloured glow that thins out; the light sits at b.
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

// Crimson ghost afterimages left along a dash path, appearing as the hero passes.
function afterimageFx(from: THREE.Vector3, to: THREE.Vector3): EffectSpec {
  const ghosts = [0.15, 0.4, 0.65, 0.9].map((t) => {
    const gh = ghost(CRIMSON, 0)
    gh.obj.position.copy(from).lerp(to, t).setY(0)
    return { ...gh, t }
  })
  return {
    dur: 0.5,
    objs: ghosts.map((gh) => gh.obj),
    update: (k) => {
      for (const gh of ghosts) gh.mat.opacity = k < gh.t * 0.3 ? 0 : 0.55 * (1 - k)
    },
  }
}

// Dark violet-black smoke puff (normal blending so it darkens) with a faint violet glow.
function smokeFx(at: THREE.Vector3): EffectSpec {
  const group = new THREE.Group()
  group.position.copy(at).setY(0)
  const mat = new THREE.MeshBasicMaterial({ color: 0x241032, transparent: true, opacity: 0.85, depthWrite: false, fog: false })
  const glowMat = additive(0x7a2aff, 0.5)
  const puffs = Array.from({ length: 10 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.5 + Math.random() * 0.3, 10, 6), i % 3 ? mat : glowMat)
    const a = Math.random() * Math.PI * 2
    m.userData.v = new THREE.Vector3(Math.cos(a) * 1.8, 1 + Math.random() * 1.5, Math.sin(a) * 1.8)
    m.position.y = 0.7
    group.add(m)
    return m
  })
  const light = new THREE.PointLight(0x8a3aff, 0, 8, 1.4)
  light.position.y = 1
  group.add(light)
  return {
    dur: 0.7,
    objs: [group],
    update: (k, dt) => {
      const f = 1 - k
      mat.opacity = 0.85 * f
      glowMat.opacity = 0.5 * f
      light.intensity = 20 * f
      for (const m of puffs) {
        m.position.addScaledVector(m.userData.v as THREE.Vector3, dt)
        m.scale.setScalar(1 + k * 1.2)
      }
    },
  }
}

// Warning ring, then a crimson pillar slams down from the sky with a white cross flare at its top
// and a cross burned into the ground (the top flare is usually above the camera's view).
function pillarFx(g: Game, at: THREE.Vector3, r: number): EffectSpec {
  const WARN = 0.35
  const H = 25
  const dur = 1.3
  const group = new THREE.Group()
  group.position.copy(at).setY(0)
  const ringMat = additive(CRIMSON, 0.9)
  const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.14, 8, 56).rotateX(Math.PI / 2), ringMat)
  ring.position.y = 0.15
  const markMat = additive(BLOOD, 0.1)
  const mark = new THREE.Mesh(new THREE.CircleGeometry(r, 48).rotateX(-Math.PI / 2), markMat)
  mark.position.y = 0.05
  // Pillar hangs down from H, so growing scale.y from 0 makes it fall.
  const pillar = new THREE.Group()
  pillar.position.y = H
  const shellMat = additive(CRIMSON, 0.55, THREE.DoubleSide)
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, H, 24, 1, true).translate(0, -H / 2, 0), shellMat)
  const coreMat = additive(0xffffff)
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, H, 12).translate(0, -H / 2, 0), coreMat)
  pillar.add(shell, core)
  const flareMat = additive(0xffffff)
  const flare = new THREE.Group()
  flare.position.y = 7 // low enough to stay in the third-person view
  flare.add(
    new THREE.Mesh(new THREE.BoxGeometry(9, 0.6, 0.6), flareMat),
    new THREE.Mesh(new THREE.BoxGeometry(0.6, 9, 0.6), flareMat),
    new THREE.Mesh(new THREE.SphereGeometry(1.4, 12, 8), additive(CRIMSON, 0.6)),
  )
  const scarMat = additive(0xffffff)
  const scar = new THREE.Group()
  scar.position.y = 0.08
  scar.add(
    new THREE.Mesh(new THREE.BoxGeometry(r * 2.6, 0.05, 0.45), scarMat),
    new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.05, r * 2.6), scarMat),
  )
  pillar.visible = flare.visible = scar.visible = false
  const light = new THREE.PointLight(CRIMSON, 0, r * 5 + 10, 1.1)
  light.position.y = 2
  group.add(ring, mark, pillar, flare, scar, light)
  let fired = false
  return {
    dur,
    objs: [group],
    update: (k) => {
      const e = k * dur
      if (e < WARN) {
        ringMat.opacity = 0.9 * (0.6 + 0.4 * Math.sin(e * 40))
        markMat.opacity = 0.1 + 0.25 * (e / WARN)
        light.intensity = 10 * (e / WARN)
        return
      }
      if (!fired) {
        fired = true
        ring.visible = false
        pillar.visible = flare.visible = scar.visible = true
        g.hitArea(at.x, at.z, r, 60 * g.power)
        g.addEffect(burstFx(at, CRIMSON, r, 1.6))
      }
      const p = (e - WARN) / (dur - WARN)
      const drop = Math.min(1, p / 0.08)
      const fade = 1 - p
      const w = r * 0.8 * (0.15 + 0.85 * fade)
      pillar.scale.set(w, Math.max(0.01, drop), w)
      shellMat.opacity = 0.55 * fade
      coreMat.opacity = fade
      flare.scale.setScalar(Math.max(0.01, drop * (0.3 + fade)))
      flareMat.opacity = fade
      scar.scale.setScalar(0.6 + 0.4 * drop)
      scarMat.opacity = fade ** 2
      markMat.opacity = 0.35 * fade
      light.intensity = 140 * drop * fade ** 1.5
    },
  }
}

// Three crescents spinning around the hero; ticks damage at 0, 0.2 and 0.4 s.
function whirlFx(g: Game, r: number): EffectSpec {
  const dur = 0.5
  const group = new THREE.Group()
  const blades = [0, 1, 2].map((i) => {
    const b = blade(r - 0.4, 0.45, 0.75)
    b.obj.rotation.y = (i * Math.PI * 2) / 3
    b.obj.position.y = 0.6 + i * 0.35
    group.add(b.obj)
    return b
  })
  const ringMat = additive(BLOOD, 0.7)
  const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.14, 8, 56).rotateX(Math.PI / 2), ringMat)
  ring.position.y = 0.12
  const light = new THREE.PointLight(CRIMSON, 0, r * 3 + 6, 1.2)
  light.position.y = 1.2
  group.add(ring, light)
  let ticks = 0
  return {
    dur,
    objs: [group],
    update: (k) => {
      const e = k * dur
      group.position.copy(g.heroPos)
      group.rotation.y = -e * 26
      const f = Math.max(0, Math.min(1, e / 0.05, (dur - e) / 0.12))
      for (const b of blades) b.fade(f)
      ringMat.opacity = 0.7 * f
      light.intensity = 25 * f
      while (ticks < 3 && e >= ticks * 0.2) {
        ticks++
        g.hitArea(g.heroPos.x, g.heroPos.z, r, 15 * g.power)
      }
    },
  }
}

// Green glyph-like streaks rising around the hero and an expanding green ring.
function spiritFx(g: Game): EffectSpec {
  const group = new THREE.Group()
  const ringMat = additive(SPIRIT, 0.9)
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.12, 8, 40).rotateX(Math.PI / 2), ringMat)
  ring.position.y = 0.1
  const light = new THREE.PointLight(SPIRIT, 0, 12, 1.2)
  light.position.y = 1.5
  group.add(ring, light)
  const geo = new THREE.BoxGeometry(0.16, 0.42, 0.16)
  const mat = additive(0xb8ffc8)
  const motes = Array.from({ length: 34 }, () => {
    const m = new THREE.Mesh(geo, mat)
    const a = Math.random() * Math.PI * 2
    const r = 0.5 + Math.random() * 1.6
    m.position.set(Math.cos(a) * r, Math.random() * 0.6, Math.sin(a) * r)
    m.userData.v = 2.5 + Math.random() * 3
    group.add(m)
    return m
  })
  return {
    dur: 1,
    objs: [group],
    update: (k, dt) => {
      group.position.copy(g.heroPos)
      const f = 1 - k
      ringMat.opacity = 0.9 * f
      ring.scale.setScalar(1 + k * 2.5)
      mat.opacity = Math.min(1, f * 1.5)
      light.intensity = 60 * f
      for (const m of motes) m.position.y += (m.userData.v as number) * dt
    },
  }
}

// Expanding crimson ring and a red moon rising slowly above the hero.
function bloodMoonFx(g: Game): EffectSpec {
  const group = new THREE.Group()
  const ringMat = additive(CRIMSON, 0.9)
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.15, 8, 48).rotateX(Math.PI / 2), ringMat)
  ring.position.y = 0.12
  const coreMat = additive(new THREE.Color(CRIMSON).lerp(new THREE.Color(0xffffff), 0.35))
  const glowMat = additive(CRIMSON, 0.4)
  const light = new THREE.PointLight(CRIMSON, 0, 12, 1.2)
  const moon = new THREE.Group()
  moon.add(new THREE.Mesh(new THREE.SphereGeometry(0.6, 16, 12), coreMat), new THREE.Mesh(new THREE.SphereGeometry(1.1, 16, 12), glowMat), light)
  moon.position.z = 1.2 // nudged toward the camera so it stays in frame above the hero
  group.add(ring, moon)
  return {
    dur: 2,
    objs: [group],
    update: (k) => {
      group.position.copy(g.heroPos)
      const f = k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85
      ring.scale.setScalar(1 + 2.5 * (1 - (1 - k) ** 3))
      ringMat.opacity = 0.9 * (1 - k)
      moon.position.y = 2.4 + k
      moon.scale.setScalar(Math.max(0.01, 0.6 + 0.4 * f))
      coreMat.opacity = f
      glowMat.opacity = 0.4 * f
      light.intensity = 50 * f
    },
  }
}

// 0.4 s charge glowing at the katana, then a colossal vertical crimson slash along the aim.
function heavenSplitFx(g: Game): EffectSpec {
  const CHARGE = 0.4
  const LEN = 30
  const dur = 1.5
  const orb = fireballObj(CRIMSON, 0.3)
  const chargeLight = new THREE.PointLight(EMBER, 0, 10, 1.3)
  const slash = new THREE.Group()
  slash.visible = false
  const box = () => new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0.5) // scaled: width, height, length
  const sheetMat = additive(CRIMSON, 0.7)
  const sheet = new THREE.Mesh(box(), sheetMat)
  const coreMat = additive(0xffffff)
  const core = new THREE.Mesh(box(), coreMat)
  const stripMat = additive(BLOOD, 0.45)
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5), stripMat)
  strip.position.y = 0.04
  slash.add(sheet, core, strip)
  const lights = [2, 8, 14, 20, 27].map((z) => {
    const l = new THREE.PointLight(CRIMSON, 0, 16, 1)
    l.position.set(0, 1.5, z)
    slash.add(l)
    return l
  })
  const flood = new THREE.PointLight(0xff3040, 0, 60, 0.6)
  let fired = false
  return {
    dur,
    objs: [orb, chargeLight, slash, flood],
    update: (k) => {
      const e = k * dur
      if (e < CHARGE) {
        const c = e / CHARGE
        orb.position.copy(g.tip)
        orb.scale.setScalar(0.3 + 1.4 * c * (0.85 + 0.15 * Math.random()))
        chargeLight.position.copy(g.tip)
        chargeLight.intensity = 50 * c
        return
      }
      if (!fired) {
        fired = true
        orb.visible = chargeLight.visible = false
        slash.visible = true
        g.swing('slash')
        const from = g.heroPos.clone().setY(0)
        const dir = aimDir(g)
        const to = from.clone().addScaledVector(dir, LEN)
        slash.position.copy(from)
        slash.rotation.y = yawOf(dir)
        flood.position.copy(from).setY(8)
        for (const t of g.targets())
          if (segDist(t.pos, from, to) < 2 + t.radius) {
            g.hit(t, 160 * g.power)
            g.addEffect(burstFx(t.pos, CRIMSON, 1.6, 1))
          }
        g.addEffect(burstFx(from, 0xffffff, 1.5, 1))
      }
      const p = (e - CHARGE) / (dur - CHARGE)
      const grow = Math.min(1, p / 0.06)
      const f = 1 - p
      sheet.scale.set(0.9 * f + 0.15, 7 * (0.4 + 0.6 * f), LEN * grow)
      sheetMat.opacity = 0.7 * f
      core.scale.set(0.35 * f + 0.08, 1.4 * f + 0.2, LEN * grow)
      coreMat.opacity = f
      strip.scale.set(4 * f + 0.2, 1, LEN * grow)
      stripMat.opacity = 0.45 * f
      for (const l of lights) l.intensity = 40 * f * grow
      flood.intensity = 160 * f ** 2
    },
  }
}

// ---------- kit ----------

export const SAMURAI: Kit = {
  // Mouse1: crescent slash hitting everything within 2.8 units and ~75 degrees of the aim.
  base: {
    cd: 0.35,
    cast: (g) => {
      g.swing('slash')
      const dir = aimDir(g)
      const cosMax = Math.cos(THREE.MathUtils.degToRad(75))
      for (const t of g.targets()) {
        const dx = t.pos.x - g.heroPos.x
        const dz = t.pos.z - g.heroPos.z
        const d = Math.hypot(dx, dz)
        if (d <= 2.8 + t.radius && (d < 0.01 || (dx * dir.x + dz * dir.z) / d >= cosMax)) g.hit(t, 18 * g.power)
      }
      g.addEffect(slashFx(g.heroPos.clone().setY(1), yawOf(dir), 2.2, 0.18))
    },
  },
  skills: [
    {
      name: 'Гялбах цавчилт',
      icon: '/',
      level: 1,
      cd: 3,
      cast: (g) => {
        g.swing('thrust')
        const from = g.heroPos.clone()
        const to = clampAim(g, 7)
        g.dash(to, 0.15)
        for (const t of g.targets())
          if (segDist(t.pos, from, to) < 1.3 + t.radius) {
            g.hit(t, 40 * g.power)
            g.addEffect(burstFx(t.pos, CRIMSON, 1, 0.6))
          }
        g.addEffect(streakFx(from.clone().setY(1), to.clone().setY(1), CRIMSON, 0.7, 0.35))
        g.addEffect(afterimageFx(from, to))
      },
    },
    {
      name: 'Улаан багана',
      icon: '|',
      level: 2,
      cd: 4,
      cast: (g) => g.addEffect(pillarFx(g, clampAim(g, 12), 2.8)),
    },
    {
      name: 'Хуй салхи',
      icon: 'O',
      level: 3,
      cd: 5,
      cast: (g) => {
        g.swing('spin')
        g.addEffect(whirlFx(g, 3.2))
      },
    },
    {
      name: 'Сэлэмний долгион',
      icon: ')',
      level: 4,
      cd: 3,
      cast: (g) => {
        const dir = aimDir(g)
        const b = blade(1.7, 0.45, 0.9)
        b.obj.position.z = -1.5 // centre the arc on the projectile position
        const obj = new THREE.Group()
        obj.add(b.obj, new THREE.PointLight(CRIMSON, 30, 9, 1.3))
        obj.rotation.y = yawOf(dir)
        const pos = g.tip.clone()
        obj.position.copy(pos)
        g.addProjectile({
          obj,
          pos,
          vel: dir.multiplyScalar(18),
          life: 1,
          radius: 1.2,
          hostile: false,
          onHit: (at, target) => {
            if (target) g.hit(target, 50 * g.power)
            g.hitArea(at.x, at.z, 1.5, 25 * g.power)
            g.addEffect(burstFx(at, CRIMSON, 1.5, 0.9))
          },
        })
      },
    },
    {
      name: 'Сүүдэр алхам',
      icon: '~',
      level: 5,
      cd: 6,
      cast: (g) => {
        const from = g.heroPos.clone()
        let target: Target | undefined
        let best = Infinity
        for (const t of g.targets())
          if (flatDist(t.pos, from) <= 12 && flatDist(t.pos, g.aim) < best) {
            best = flatDist(t.pos, g.aim)
            target = t
          }
        g.addEffect(smokeFx(from))
        if (!target) {
          const to = from.clone().addScaledVector(aimDir(g), 6)
          g.dash(to, 0.08)
          g.addEffect(streakFx(from.clone().setY(1), to.setY(1), 0x7a2aff, 0.5, 0.25))
          return
        }
        const tgt = target
        const away = new THREE.Vector3(tgt.pos.x - from.x, 0, tgt.pos.z - from.z)
        if (away.lengthSq() < 1e-6) away.copy(aimDir(g))
        away.normalize()
        const behind = tgt.pos.clone().setY(0).addScaledVector(away, tgt.radius + 0.9)
        g.dash(behind, 0.08)
        g.addEffect(streakFx(from.clone().setY(1), behind.clone().setY(1), 0x7a2aff, 0.5, 0.25))
        // Heavy strike once the dash has landed.
        let struck = false
        g.addEffect({
          dur: 0.25,
          objs: [],
          update: (k) => {
            if (struck || k * 0.25 < 0.1) return
            struck = true
            g.swing('slash')
            if (!tgt.dead) g.hit(tgt, 70 * g.power)
            g.addEffect(slashFx(tgt.pos.clone().setY(1), yawOf(away) + Math.PI, 2.2, 0.25, 1.4))
            g.addEffect(burstFx(tgt.pos, CRIMSON, 1.6, 1.2))
          },
        })
      },
    },
    {
      name: 'Мянган цавчилт',
      icon: 'X',
      level: 6,
      cd: 8,
      cast: (g) => {
        const at = clampAim(g, 6)
        const R = 2.5
        const dur = 0.6
        const ringMat = additive(CRIMSON, 0.7)
        const ring = new THREE.Mesh(new THREE.TorusGeometry(R, 0.12, 8, 48).rotateX(Math.PI / 2), ringMat)
        ring.position.copy(at).setY(0.12)
        const light = new THREE.PointLight(CRIMSON, 0, 14, 1.2)
        light.position.copy(at).setY(1.5)
        let n = 0
        g.addEffect({
          dur,
          objs: [ring, light],
          update: (k) => {
            const e = k * dur
            while (n < 12 && e >= n * 0.05) {
              n++
              const a = Math.random() * Math.PI * 2
              const r = R * 0.6 * Math.sqrt(Math.random())
              const mid = new THREE.Vector3(at.x + Math.cos(a) * r, 1 + (Math.random() - 0.5) * 0.6, at.z + Math.sin(a) * r)
              const c = Math.random() * Math.PI
              const half = new THREE.Vector3(Math.cos(c), (Math.random() - 0.5) * 0.6, Math.sin(c)).multiplyScalar(1.8 + Math.random())
              g.addEffect(streakFx(mid.clone().sub(half), mid.clone().add(half), CRIMSON, 0.4, 0.16))
              g.hitArea(at.x, at.z, R, 9 * g.power)
            }
            const f = 1 - k
            ringMat.opacity = 0.7 * f
            light.intensity = 45 * f * (0.6 + 0.4 * Math.random())
          },
        })
      },
    },
    {
      name: 'Сүнсний горим',
      icon: '&',
      level: 7,
      cd: 20,
      cast: (g) => {
        g.buff({ power: 1.5, speed: 1.35, dur: 8, spirit: true })
        g.addEffect(spiritFx(g))
      },
    },
    {
      name: 'Цусан сар',
      icon: 'C',
      level: 8,
      cd: 15,
      cast: (g) => {
        g.heal(0.3)
        g.addEffect(bloodMoonFx(g))
      },
    },
    {
      name: 'Сүнсний хуулбар',
      icon: 'M',
      level: 9,
      cd: 14,
      cast: (g) => {
        const c = clampAim(g, 10)
        const dur = 1.1
        const a0 = Math.random() * Math.PI * 2
        const clones = [0, 1, 2].map((i) => {
          const a = a0 + (i * Math.PI * 2) / 3
          const gh = ghost(PALE, 0)
          gh.obj.position.set(c.x + Math.cos(a) * 1.8, 0, c.z + Math.sin(a) * 1.8)
          return { ...gh, at: 0.2 + i * 0.2, done: false, yaw: Math.atan2(-Math.cos(a), -Math.sin(a)) } // faces the centre
        })
        g.addEffect({
          dur,
          objs: clones.map((cl) => cl.obj),
          update: (k) => {
            const e = k * dur
            for (const cl of clones) {
              // Fade in over the 0.2 s before its slash, out over 0.3 s after.
              const fadeIn = THREE.MathUtils.clamp((e - cl.at + 0.2) / 0.12, 0, 1)
              const fadeOut = THREE.MathUtils.clamp(1 - (e - cl.at - 0.15) / 0.3, 0, 1)
              cl.mat.opacity = 0.5 * fadeIn * fadeOut
              if (cl.done || e < cl.at) continue
              cl.done = true
              const p = cl.obj.position
              g.hitArea(p.x, p.z, 3, 35 * g.power)
              g.addEffect(slashFx(p.clone().setY(1), cl.yaw, 2.6, 0.25, 1.6))
            }
          },
        })
      },
    },
    {
      name: 'Тэнгэр хуваах',
      icon: '!',
      level: 10,
      cd: 22,
      cast: (g) => g.addEffect(heavenSplitFx(g)),
    },
  ],
}
