'use client'

import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { BG, createAsciiPass } from './ascii-pass'
import { makeBoar, makeDeer, makeDragon, makeMage, makeSamurai, makeWolf, type Rig } from './models'
import { BASE_ATTACK, SKILLS, burstFx, fireballObj } from './skills'
import { SAMURAI } from './skills-samurai'
import type { EffectSpec, Game, Kit, ProjectileSpec, Target } from './types'
import { buildVillage } from './village'
import { LAKES, buildWorld, canopyCut, collide, isOpen } from './world'

// ASCII forest RPG: walk with WASD, Mouse1 attacks, 1–0 cast skills that unlock as you level up.
// Animals and dragons roam the forest; kills give XP.

const SPEED = 6.5 // hero speed, units per second
const HERO_R = 0.35
// Camera: mouse wheel blends from the default nearly top-down view to a close, low cinematic view.
const CAM_FAR = new THREE.Vector3(0, 21, 7)
const CAM_NEAR = new THREE.Vector3(0, 4.8, 8.2)
const MOON_OFFSET = new THREE.Vector3(-26, 20, -20) // low moon from the upper left: long shadows
const FLIES = 40
const ANIMALS_NEAR = 12 // keep about this many animals within 70 units of the hero
const DRAGON_LEVEL = 3 // dragons start appearing at this hero level
const LIGHT_POOL = 16 // fixed number of point lights; see adoptLights
const SAVE_KEY = 'ascii-rpg-save-' // + hero id; level and XP persist in localStorage

type HeroId = 'samurai' | 'mage'
const KITS: Record<HeroId, Kit> = { samurai: SAMURAI, mage: { skills: SKILLS, base: BASE_ATTACK } }
const HEROES: { id: HeroId; name: string; note: string }[] = [
  { id: 'samurai', name: 'Самурай · Доккэби', note: 'Улаан сэлэмтэй сүнс дайчин. Ойрын тулаан, хурдан цавчилт, сүнсний горим.' },
  { id: 'mage', name: 'Шидтэн', note: 'Алсын шидэт довтолгоо, энергийн дэлбэрэлт, солир.' },
]
const MINI = 150 // minimap size (CSS px)
const MINI_R = 60 // minimap radius in world units
const MINI_COLORS: Record<Kind, string> = { wolf: '#a8acb8', boar: '#b07850', deer: '#e0c090', dragon: '#ff4a3a' }

// Movement keys by physical position (e.code), so WASD works on any keyboard layout.
const KEYS: Record<string, [number, number]> = {
  KeyW: [0, -1],
  KeyA: [-1, 0],
  KeyS: [0, 1],
  KeyD: [1, 0],
  ArrowUp: [0, -1],
  ArrowLeft: [-1, 0],
  ArrowDown: [0, 1],
  ArrowRight: [1, 0],
}
const SKILL_CODES = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0']

const xpToNext = (level: number) => Math.round(50 * level ** 1.5)
const maxHpAt = (level: number) => 100 + 20 * (level - 1)

type Kind = 'wolf' | 'boar' | 'deer' | 'dragon'
type KindDef = {
  make: () => Rig
  hp: number
  speed: number
  dmg: number
  range: number // melee reach
  aggro: number // notices the hero within this distance (deer: flees)
  atkCd: number
  xp: number
  radius: number
  barY: number
  passive?: boolean
  flying?: boolean
}
const KINDS: Record<Kind, KindDef> = {
  wolf: { make: makeWolf, hp: 45, speed: 5.2, dmg: 7, range: 1.5, aggro: 13, atkCd: 1, xp: 20, radius: 0.6, barY: 1.5 },
  boar: { make: makeBoar, hp: 80, speed: 4.4, dmg: 12, range: 1.6, aggro: 7, atkCd: 1.4, xp: 35, radius: 0.7, barY: 1.4 },
  deer: { make: makeDeer, hp: 30, speed: 7.5, dmg: 0, range: 0, aggro: 9, atkCd: 1, xp: 12, radius: 0.6, barY: 2.3, passive: true },
  dragon: { make: makeDragon, hp: 700, speed: 4.5, dmg: 30, range: 4, aggro: 26, atkCd: 2.2, xp: 450, radius: 2.4, barY: 5.5, flying: true },
}

type Enemy = Target & {
  kind: Kind
  def: KindDef
  rig: Rig
  maxHp: number
  yaw: number
  gait: number
  anim: number
  wander: THREE.Vector3
  wanderUntil: number
  atkReady: number
  biteReady: number
  slowUntil: number
  provokedUntil: number
  flash: number
  deathT: number
  dmgAcc: number // damage not yet shown as a floating number
  lastNum: number
  bar: THREE.Group
  fill: THREE.Mesh
}

export default function AsciiRpg() {
  const ref = useRef<HTMLCanvasElement>(null)
  const coolRefs = useRef<(HTMLDivElement | null)[]>([])
  const hpRef = useRef<HTMLDivElement>(null)
  const hpText = useRef<HTMLSpanElement>(null)
  const xpRef = useRef<HTMLDivElement>(null)
  const floatRef = useRef<HTMLDivElement>(null)
  const miniRef = useRef<HTMLCanvasElement>(null)
  const [level, setLevel] = useState(1)
  const [toast, setToast] = useState<string | null>(null)
  const [dead, setDead] = useState(false)
  const [heroId, setHeroId] = useState<HeroId | null>(null)
  const kit = KITS[heroId ?? 'samurai']

  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !heroId) return
    const { skills, base } = KITS[heroId]
    const saveKey = SAVE_KEY + heroId

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false })
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    const ascii = createAsciiPass(renderer)

    // ----- scene -----
    const scene = new THREE.Scene()
    scene.background = BG.clone()
    scene.fog = new THREE.FogExp2(0x05060c, 0.012)
    scene.add(new THREE.HemisphereLight(0x3c4466, 0x0a0a0a, 1.5))
    const moon = new THREE.DirectionalLight(0xdfe5ff, 3.2)
    moon.castShadow = true
    moon.shadow.mapSize.set(2048, 2048)
    Object.assign(moon.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 100 })
    moon.shadow.bias = -0.0006
    moon.shadow.normalBias = 0.03
    scene.add(moon, moon.target)
    const obstacles = buildWorld(scene)
    buildVillage(scene, obstacles)
    const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 200)

    // ----- toast -----
    let toastTimer = 0
    const say = (msg: string, ms = 3000) => {
      setToast(msg)
      window.clearTimeout(toastTimer)
      toastTimer = window.setTimeout(() => setToast(null), ms)
    }

    // ----- floating numbers (DOM spans projected from world positions) -----
    const floats: { el: HTMLSpanElement; pos: THREE.Vector3; t0: number }[] = []
    const floatText = (at: THREE.Vector3, text: string, color: string) => {
      const layer = floatRef.current
      if (!layer) return
      if (floats.length > 50) floats.shift()!.el.remove()
      const el = document.createElement('span')
      el.textContent = text
      el.style.color = color
      el.className = 'absolute left-0 top-0 font-mono text-[11px] font-bold drop-shadow'
      layer.appendChild(el)
      floats.push({ el, pos: at.clone(), t0: g.t })
    }

    // ----- hero -----
    const hero = heroId === 'samurai' ? makeSamurai() : makeMage()
    scene.add(hero.root)
    const pos = new THREE.Vector3()
    const tipPos = new THREE.Vector3()
    const aim = new THREE.Vector3(0, 0, 6)
    let yaw = 0
    let walk = 0
    let faceAimUntil = 0
    let lvl = 1
    let xp = 0
    let maxHp = maxHpAt(1)
    let hp = maxHp
    let heroFlash = 0
    let lastHurt = -Infinity
    let deadUntil = 0
    const isDead = () => deadUntil > 0

    // ----- effects & projectiles -----
    // Changing the number of lights in the scene makes three.js recompile every material (a visible
    // hitch on each cast). So effect lights are hidden from rendering (layer 31) and a fixed pool of
    // real point lights copies the brightest of them each frame.
    const pool = Array.from({ length: LIGHT_POOL }, () => {
      const l = new THREE.PointLight(0xffffff, 0, 10, 1.5)
      scene.add(l)
      return l
    })
    let virtualLights: THREE.PointLight[] = []
    const adoptLights = (o: THREE.Object3D) =>
      o.traverse((c) => {
        if (!(c as THREE.PointLight).isPointLight) return
        c.layers.set(31)
        virtualLights.push(c as THREE.PointLight)
      })
    const syncLights = () => {
      virtualLights.sort((a, b) => b.intensity - a.intensity)
      pool.forEach((p, i) => {
        const v = virtualLights[i]
        p.intensity = v ? Math.min(v.intensity, 40) : 0 // cap so big effects don't wash the screen out
        if (!v) return
        p.position.setFromMatrixPosition(v.matrixWorld)
        p.color.copy(v.color)
        p.distance = v.distance
        p.decay = v.decay
      })
    }
    const effects: { spec: EffectSpec; t0: number }[] = []
    const projectiles: ProjectileSpec[] = []
    const disposeObj = (o: THREE.Object3D) => {
      scene.remove(o)
      o.traverse((c) => {
        if ((c as THREE.PointLight).isPointLight) virtualLights = virtualLights.filter((v) => v !== c)
        const m = c as THREE.Mesh
        if (!m.isMesh) return
        m.geometry.dispose()
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.dispose()
      })
    }

    // ----- enemies -----
    const enemies: Enemy[] = []
    const barGeo = new THREE.PlaneGeometry(1, 0.16).rotateX(-Math.PI / 2)
    const fillGeo = new THREE.PlaneGeometry(1, 0.16).translate(0.5, 0, 0).rotateX(-Math.PI / 2)
    const barBack = new THREE.MeshBasicMaterial({ color: 0x2a0a0a, fog: false })
    const barFill = new THREE.MeshBasicMaterial({ color: 0xff3a30, fog: false })
    let dragonNext = 0

    const spawn = (kind: Kind, x: number, z: number) => {
      const def = KINDS[kind]
      const rig = def.make()
      const bar = new THREE.Group()
      const w = kind === 'dragon' ? 3.2 : 1.3
      const back = new THREE.Mesh(barGeo, barBack)
      back.scale.x = w
      const fill = new THREE.Mesh(fillGeo, barFill)
      fill.position.set(-w / 2, 0.01, 0)
      bar.add(back, fill)
      bar.visible = false
      bar.userData.w = w
      // Enemies get tougher as the hero levels up.
      const hpMax = def.hp * (1 + 0.15 * (lvl - 1))
      const e: Enemy = {
        kind,
        def,
        rig,
        pos: new THREE.Vector3(x, def.flying ? 3 : 0, z),
        hp: hpMax,
        maxHp: hpMax,
        radius: def.radius,
        flying: !!def.flying,
        dead: false,
        yaw: Math.random() * Math.PI * 2,
        gait: 0,
        anim: Math.random() * 10,
        wander: new THREE.Vector3(x, 0, z),
        wanderUntil: 0,
        atkReady: 0,
        biteReady: 0,
        slowUntil: 0,
        provokedUntil: 0,
        flash: 0,
        deathT: 0,
        dmgAcc: 0,
        lastNum: 0,
        bar,
        fill,
      }
      scene.add(rig.root, bar)
      enemies.push(e)
    }

    // Find an open spot on a ring around the hero.
    const spotAround = (minD: number, maxD: number) => {
      for (let k = 0; k < 10; k++) {
        const a = Math.random() * Math.PI * 2
        const d = minD + Math.random() * (maxD - minD)
        const x = pos.x + Math.cos(a) * d
        const z = pos.z + Math.sin(a) * d
        if (isOpen(x, z, obstacles)) return [x, z] as const
      }
      return null
    }
    const spawnAnimals = (minD: number, maxD: number) => {
      const spot = spotAround(minD, maxD)
      if (!spot) return
      const r = Math.random()
      if (r < 0.35) {
        const n = 2 + Math.floor(Math.random() * 2) // wolves hunt in packs
        for (let k = 0; k < n; k++) {
          const x = spot[0] + (Math.random() - 0.5) * 4
          const z = spot[1] + (Math.random() - 0.5) * 4
          if (isOpen(x, z, obstacles)) spawn('wolf', x, z)
        }
      } else spawn(r < 0.6 ? 'boar' : 'deer', spot[0], spot[1])
    }
    for (let k = 0; k < 8; k++) spawnAnimals(18, 45)

    const removeEnemy = (i: number) => {
      const e = enemies[i]
      disposeObj(e.rig.root)
      scene.remove(e.bar)
      enemies.splice(i, 1)
    }

    const save = () => {
      try {
        localStorage.setItem(saveKey, JSON.stringify({ lvl, xp }))
      } catch {}
    }
    const gainXp = (n: number) => {
      xp += n
      let leveled = false
      while (xp >= xpToNext(lvl)) {
        xp -= xpToNext(lvl)
        lvl++
        leveled = true
      }
      if (!leveled) return save()
      maxHp = maxHpAt(lvl)
      hp = maxHp
      setLevel(lvl)
      save()
      floatText(pos.clone().setY(2.6), 'LEVEL UP', '#ffd76a')
      addEffect(burstFx(pos.clone().setY(0.5), 0xffd76a, 3, 10))
      const si = skills.findIndex((s) => s.level === lvl)
      const unlock = si >= 0 ? ` Шинэ ур чадвар: ${skills[si].name} [${(si + 1) % 10}]` : ''
      say(`Түвшин ${lvl}!${unlock}${lvl === DRAGON_LEVEL ? ' Ойд луу сэрлээ…' : ''}`, 4000)
    }

    const kill = (e: Enemy) => {
      e.dead = true
      e.deathT = 0
      e.bar.visible = false
      addEffect(burstFx(e.pos.clone().setY(e.flying ? 2 : 0.5), e.kind === 'dragon' ? 0xff8a3a : 0xffe08a, e.radius * 2, e.kind === 'dragon' ? 80 : 20))
      if (e.dmgAcc >= 0.5) floatText(e.pos.clone().setY(e.pos.y + 1.6), `${Math.round(e.dmgAcc)}`, '#ffe9a8')
      const gain = Math.round(e.def.xp * (1 + 0.1 * (lvl - 1)))
      floatText(e.pos.clone().setY(e.pos.y + 2.4), `+${gain} XP`, '#b9a8ff')
      gainXp(gain)
      if (e.kind === 'dragon') {
        dragonNext = g.t + 45
        say('Лууг дийллээ!')
        for (let k = 0; k < 3; k++) dropOrb(e.pos.x + Math.cos(k * 2.1) * 2, e.pos.z + Math.sin(k * 2.1) * 2)
      } else if (Math.random() < 0.25) dropOrb(e.pos.x, e.pos.z)
    }

    const hurtHero = (dmg: number) => {
      if (isDead() || dash) return
      hp -= dmg
      heroFlash = 0.15
      lastHurt = g.t
      floatText(pos.clone().setY(2.2), `-${Math.round(dmg)}`, '#ff6b6b')
      if (hp > 0) return
      hp = 0
      deadUntil = g.t + 3
      setDead(true)
    }

    const addEffect = (spec: EffectSpec) => {
      spec.objs.forEach((o) => {
        adoptLights(o)
        scene.add(o)
      })
      effects.push({ spec, t0: g.t })
    }

    // Dash (hero glides to a point, can't be hurt) and timed buffs.
    let dash: { from: THREE.Vector3; to: THREE.Vector3; t0: number; dur: number } | null = null
    const buffs: { power: number; speed: number; until: number; spirit: boolean }[] = []
    let speedMul = 1
    let spiritLv = 0
    const facing = new THREE.Vector3(0, 0, 1)

    // The interface skills use to act on the world.
    const g: Game = {
      t: performance.now() / 1000,
      heroPos: pos,
      tip: tipPos,
      aim,
      power: 1,
      targets: () => enemies.filter((e) => !e.dead),
      hit: (target, dmg, slowSec) => {
        const e = target as Enemy
        if (e.dead) return
        e.hp -= dmg
        e.dmgAcc += dmg
        e.flash = 0.12
        e.provokedUntil = g.t + 8
        if (slowSec) e.slowUntil = g.t + slowSec
        if (e.hp <= 0) kill(e)
      },
      hitArea: (x, z, r, dmg, slowSec) => {
        let n = 0
        for (const e of enemies)
          if (!e.dead && Math.hypot(e.pos.x - x, e.pos.z - z) < r + e.radius) {
            g.hit(e, dmg, slowSec)
            n++
          }
        return n
      },
      heal: (frac) => {
        const before = hp
        hp = Math.min(maxHp, hp + maxHp * frac)
        floatText(pos.clone().setY(2.2), `+${Math.round(hp - before)}`, '#7dff8a')
      },
      blink: (to) => {
        pos.set(to.x, 0, to.z)
        collide(pos, HERO_R, obstacles)
      },
      hurtHero,
      addEffect,
      facing,
      dash: (to, dur) => {
        dash = { from: pos.clone(), to: to.clone().setY(0), t0: g.t, dur: Math.max(0.01, dur) }
      },
      buff: (o) => {
        buffs.push({ power: o.power ?? 1, speed: o.speed ?? 1, until: g.t + o.dur, spirit: !!o.spirit })
        if (o.spirit) say('Сүнсний горим!', 1500)
      },
      swing: (kind) => hero.attack(kind, g.t),
      addProjectile: (p) => {
        adoptLights(p.obj)
        scene.add(p.obj)
        p.obj.position.copy(p.pos)
        projectiles.push(p)
      },
    }

    // Health orbs dropped by kills: walk over one to heal 25%.
    const orbs: { obj: THREE.Object3D; t0: number }[] = []
    function dropOrb(x: number, z: number) {
      const obj = fireballObj(0x5dff7a, 0.22)
      obj.position.set(x, 0.6, z)
      adoptLights(obj)
      scene.add(obj)
      orbs.push({ obj, t0: g.t })
    }

    // Load saved progress.
    try {
      const saved = JSON.parse(localStorage.getItem(saveKey) ?? 'null') as { lvl: number; xp: number } | null
      if (saved && saved.lvl >= 1) {
        lvl = saved.lvl
        xp = saved.xp
        maxHp = hp = maxHpAt(lvl)
      }
    } catch {}
    let levelSynced = false

    // Turn toward the cursor and refresh the staff tip position before an attack.
    const faceAim = () => {
      yaw = Math.atan2(aim.x - pos.x, aim.z - pos.z)
      faceAimUntil = g.t + 0.5
      facing.set(Math.sin(yaw), 0, Math.cos(yaw))
      if (heroId === 'mage') hero.attack('cast', g.t)
      hero.root.rotation.y = yaw
      hero.pose(walk, 0, g.t)
      hero.root.updateMatrixWorld(true)
      hero.tip.getWorldPosition(tipPos)
    }
    const ready = skills.map(() => 0)
    let baseReady = 0
    const castSkill = (i: number) => {
      const s = skills[i]
      if (isDead()) return
      if (lvl < s.level) return say(`${s.name} — ${s.level}-р түвшинд нээгдэнэ`, 1500)
      if (g.t < ready[i]) return
      ready[i] = g.t + s.cd
      faceAim()
      s.cast(g)
    }

    // Fireflies: unlit specks that drift around the hero.
    const flyMat = new THREE.MeshBasicMaterial({ color: 0xd8ff70, fog: false })
    const flyGeo = new THREE.SphereGeometry(0.06, 6, 4)
    const flies = Array.from({ length: FLIES }, () => {
      const m = new THREE.Mesh(flyGeo, flyMat)
      scene.add(m)
      return { m, home: new THREE.Vector3(), phase: Math.random() * 100 }
    })
    const respawnFly = (f: (typeof flies)[number]) =>
      f.home.set(pos.x + (Math.random() - 0.5) * 40, 0.6 + Math.random() * 2.5, pos.z + (Math.random() - 0.5) * 30)
    flies.forEach(respawnFly)

    // ----- input -----
    const keys = new Set<string>()
    const mouse = new THREE.Vector2()
    let mouseSeen = false
    let mouseDown = false
    const onDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const si = SKILL_CODES.indexOf(e.code)
      if (si >= 0) {
        e.preventDefault()
        if (!e.repeat) castSkill(si)
        return
      }
      // Dev-only cheat: L levels up instantly, to try every skill and the dragons.
      if (e.code === 'KeyL' && process.env.NODE_ENV === 'development') return gainXp(xpToNext(lvl) - xp)
      if (!KEYS[e.code]) return
      e.preventDefault()
      keys.add(e.code)
    }
    const onUp = (e: KeyboardEvent) => keys.delete(e.code)
    const onBlur = () => {
      keys.clear()
      mouseDown = false
    }
    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect()
      mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
      mouseSeen = true
    }
    const onPointerDown = (e: PointerEvent) => {
      onMove(e)
      if (e.button === 0) mouseDown = true
    }
    const onPointerUp = (e: PointerEvent) => {
      if (e.button === 0) mouseDown = false
    }
    let zoom = 1 // 1 = far (top-down), 0 = near (cinematic)
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      zoom = Math.max(0, Math.min(1, zoom + e.deltaY * 0.0012))
    }
    const ray = new THREE.Raycaster()
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)

    const resize = () => {
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (!w || !h) return
      camera.aspect = ascii.resize(w, h)
      camera.updateProjectionMatrix()
    }

    // ----- minimap: lakes, creatures, orbs, and the hero's facing -----
    const mini = miniRef.current
    const mctx = mini?.getContext('2d') ?? null
    if (mini) {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      mini.width = mini.height = MINI * dpr
      mctx?.scale(dpr, dpr)
    }
    const drawMinimap = () => {
      if (!mctx) return
      const c = MINI / 2
      const k = c / MINI_R
      mctx.clearRect(0, 0, MINI, MINI)
      mctx.save()
      mctx.beginPath()
      mctx.arc(c, c, c - 1, 0, Math.PI * 2)
      mctx.clip()
      mctx.fillStyle = 'rgba(6, 8, 20, 0.8)'
      mctx.fillRect(0, 0, MINI, MINI)
      mctx.fillStyle = '#1b2d66'
      for (const l of LAKES) {
        mctx.beginPath()
        mctx.arc(c + (l.x - pos.x) * k, c + (l.z - pos.z) * k, l.r * k, 0, Math.PI * 2)
        mctx.fill()
      }
      mctx.fillStyle = '#5dff7a'
      for (const o of orbs) mctx.fillRect(c + (o.obj.position.x - pos.x) * k - 1.5, c + (o.obj.position.z - pos.z) * k - 1.5, 3, 3)
      for (const e of enemies) {
        if (e.dead) continue
        let dx = (e.pos.x - pos.x) * k
        let dz = (e.pos.z - pos.z) * k
        // Dragons beyond the map's range stay pinned to its rim as a direction hint.
        const dl = Math.hypot(dx, dz)
        if (e.kind === 'dragon' && dl > c - 6) {
          dx *= (c - 6) / dl
          dz *= (c - 6) / dl
        }
        mctx.fillStyle = MINI_COLORS[e.kind]
        mctx.beginPath()
        mctx.arc(c + dx, c + dz, e.kind === 'dragon' ? 4 : 2, 0, Math.PI * 2)
        mctx.fill()
      }
      mctx.translate(c, c)
      mctx.rotate(-yaw)
      mctx.fillStyle = '#fff'
      mctx.beginPath()
      mctx.moveTo(0, 5)
      mctx.lineTo(-3.5, -3.5)
      mctx.lineTo(3.5, -3.5)
      mctx.fill()
      mctx.restore()
      mctx.strokeStyle = 'rgba(160, 170, 230, 0.35)'
      mctx.beginPath()
      mctx.arc(c, c, c - 1, 0, Math.PI * 2)
      mctx.stroke()
    }

    // ----- frame -----
    let raf = 0
    let last = performance.now()
    let spawnTimer = 0
    const tmp = new THREE.Vector3()
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const t = (g.t = now / 1000)

      // Death and respawn.
      if (isDead() && t >= deadUntil) {
        deadUntil = 0
        hp = maxHp
        pos.set(0, 0, 0)
        for (const e of enemies) e.provokedUntil = 0
        setDead(false)
      }
      const alive = !isDead()

      // Movement.
      let ix = 0,
        iz = 0
      if (alive)
        for (const k of keys) {
          ix += KEYS[k][0]
          iz += KEYS[k][1]
        }
      // Buffs: multiply damage and speed while active; spirit mode fades the screen in and out.
      for (let i = buffs.length - 1; i >= 0; i--) if (t > buffs[i].until) buffs.splice(i, 1)
      g.power = (1 + 0.12 * (lvl - 1)) * buffs.reduce((m, b) => m * b.power, 1)
      speedMul = buffs.reduce((m, b) => m * b.speed, 1)
      spiritLv += ((buffs.some((b) => b.spirit) ? 1 : 0) - spiritLv) * Math.min(1, dt * 4)

      const moving = !!(ix || iz) && !dash
      if (dash) {
        const k = Math.min(1, (t - dash.t0) / dash.dur)
        pos.lerpVectors(dash.from, dash.to, k)
        collide(pos, HERO_R, obstacles)
        if (k >= 1) dash = null
      } else if (moving) {
        const l = Math.hypot(ix, iz)
        pos.x += (ix / l) * SPEED * speedMul * dt
        pos.z += (iz / l) * SPEED * speedMul * dt
        collide(pos, HERO_R, obstacles)
        walk += dt * 9 * speedMul
      } else walk += (Math.round(walk / Math.PI) * Math.PI - walk) * Math.min(1, dt * 10) // settle legs

      // Aim: ground point under the cursor.
      if (mouseSeen) {
        ray.setFromCamera(mouse, camera)
        ray.ray.intersectPlane(groundPlane, aim)
      } else aim.set(pos.x + Math.sin(yaw) * 6, 0, pos.z + Math.cos(yaw) * 6)

      // Face the walking direction, or the cursor right after attacking.
      const targetYaw = t < faceAimUntil ? Math.atan2(aim.x - pos.x, aim.z - pos.z) : moving ? Math.atan2(ix, iz) : yaw
      let dy = targetYaw - yaw
      dy = Math.atan2(Math.sin(dy), Math.cos(dy))
      yaw += dy * Math.min(1, dt * 14)
      if (t >= faceAimUntil) facing.set(Math.sin(yaw), 0, Math.cos(yaw))

      hero.root.position.copy(pos)
      hero.root.rotation.set(alive ? 0 : -Math.PI / 2, yaw, 0) // lies down when defeated
      heroFlash = Math.max(0, heroFlash - dt)
      for (const m of hero.mats) m.emissiveIntensity = heroFlash > 0 ? 1.2 : 0
      hero.pose(walk, moving ? 1 : 0, t)
      hero.root.updateMatrixWorld(true)
      hero.tip.getWorldPosition(tipPos)
      if (alive && t - lastHurt > 4) hp = Math.min(maxHp, hp + maxHp * 0.02 * dt) // regen out of combat

      // Hold Mouse1 to keep attacking.
      if (alive && mouseDown && t >= baseReady) {
        baseReady = t + base.cd
        faceAim()
        base.cast(g)
      }

      // Spawning / despawning.
      spawnTimer -= dt
      if (spawnTimer <= 0) {
        spawnTimer = 1
        const near = enemies.filter((e) => !e.dead && e.kind !== 'dragon' && e.pos.distanceTo(pos) < 70).length
        if (near < ANIMALS_NEAR) spawnAnimals(32, 52)
        if (lvl >= DRAGON_LEVEL && t > dragonNext && !enemies.some((e) => e.kind === 'dragon' && !e.dead)) {
          const a = Math.random() * Math.PI * 2
          spawn('dragon', pos.x + Math.cos(a) * 60, pos.z + Math.sin(a) * 60)
        }
        for (let i = enemies.length - 1; i >= 0; i--)
          if (Math.hypot(enemies[i].pos.x - pos.x, enemies[i].pos.z - pos.z) > (enemies[i].kind === 'dragon' ? 150 : 100)) removeEnemy(i)
      }

      // Enemy AI.
      for (let i = enemies.length - 1; i >= 0; i--) {
        const e = enemies[i]
        const def = e.def
        if (e.dead) {
          e.deathT += dt
          e.rig.root.scale.setScalar(Math.max(0.01, 1 - e.deathT / 0.6))
          if (e.deathT > 0.6) removeEnemy(i)
          continue
        }
        const dx = pos.x - e.pos.x
        const dz = pos.z - e.pos.z
        const d = Math.hypot(dx, dz) || 1e-6
        const slow = t < e.slowUntil ? 0.45 : 1
        const engaged = alive && (d < def.aggro || t < e.provokedUntil)
        let mx = 0,
          mz = 0,
          sp = 0,
          face: number | null = null
        if (def.passive) {
          if (engaged) {
            mx = -dx / d
            mz = -dz / d
            sp = def.speed
          }
        } else if (engaged && e.kind === 'dragon') {
          // Circle at range, breathe fireballs, bite when the hero comes close.
          face = Math.atan2(dx, dz)
          const dir = d > 12 ? 1 : d < 7 ? -1 : 0
          mx = (dx / d) * dir + (-dz / d) * 0.6
          mz = (dz / d) * dir + (dx / d) * 0.6
          sp = def.speed
          if (t >= e.atkReady) {
            e.atkReady = t + def.atkCd
            const from = e.pos.clone().add(tmp.set(Math.sin(e.yaw) * 2.6, 2.2, Math.cos(e.yaw) * 2.6))
            const vel = pos.clone().setY(0.8).sub(from).normalize().multiplyScalar(13)
            g.addProjectile({
              obj: fireballObj(0xff7a20, 0.45),
              pos: from,
              vel,
              life: 3,
              radius: 0.5,
              hostile: true,
              onHit: (at) => {
                addEffect(burstFx(at.clone().setY(0.3), 0xff6a20, 2.5, 40))
                if (Math.hypot(pos.x - at.x, pos.z - at.z) < 2.5) hurtHero(22)
              },
            })
          }
          if (d < def.range && t >= e.biteReady) {
            e.biteReady = t + 1.5
            hurtHero(def.dmg)
          }
        } else if (engaged) {
          face = Math.atan2(dx, dz)
          if (d > def.range) {
            mx = dx / d
            mz = dz / d
            sp = def.speed * (e.kind === 'boar' && d < 6 ? 1.7 : 1) // boars charge
          } else if (t >= e.atkReady) {
            e.atkReady = t + def.atkCd
            hurtHero(def.dmg)
          }
        } else {
          // Wander between random nearby points, pausing in between.
          if (t > e.wanderUntil) {
            e.wander.set(e.pos.x + (Math.random() - 0.5) * 16, 0, e.pos.z + (Math.random() - 0.5) * 16)
            e.wanderUntil = t + 3 + Math.random() * 4
          }
          const wx = e.wander.x - e.pos.x
          const wz = e.wander.z - e.pos.z
          const wd = Math.hypot(wx, wz)
          if (wd > 0.6) {
            mx = wx / wd
            mz = wz / wd
            sp = def.speed * (e.flying ? 0.6 : 0.3)
          }
        }
        const ml = Math.hypot(mx, mz)
        if (ml > 0) {
          e.pos.x += (mx / ml) * sp * slow * dt
          e.pos.z += (mz / ml) * sp * slow * dt
          if (!e.flying) collide(e.pos, def.radius * 0.6, obstacles)
        }
        if (e.flying) e.pos.y = 3 + Math.sin(t * 0.8 + e.anim) * 0.4
        const want = face ?? (ml > 0 ? Math.atan2(mx, mz) : e.yaw)
        let dyaw = want - e.yaw
        dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw))
        e.yaw += dyaw * Math.min(1, dt * 8)
        e.gait += ((ml > 0 ? (sp * slow) / def.speed : 0) - e.gait) * Math.min(1, dt * 6)
        e.anim += dt
        e.rig.root.position.copy(e.pos)
        e.rig.root.rotation.y = e.yaw
        e.rig.animate(e.anim, e.gait)
        e.flash = Math.max(0, e.flash - dt)
        for (const m of e.rig.mats) m.emissiveIntensity = e.flash > 0 ? 1.5 : 0
        // Damage numbers, batched so damage-over-time skills don't spam them.
        if (e.dmgAcc >= 1 && t - e.lastNum > 0.2) {
          floatText(e.pos.clone().setY(e.pos.y + 1.6), `${Math.round(e.dmgAcc)}`, '#ffe9a8')
          e.dmgAcc = 0
          e.lastNum = t
        }
        // Health bar floats above (screen-up = -z) once damaged.
        e.bar.visible = e.hp < e.maxHp
        if (e.bar.visible) {
          e.bar.position.set(e.pos.x, e.pos.y + def.barY, e.pos.z - def.radius - 0.4)
          e.fill.scale.x = (e.bar.userData.w as number) * Math.max(0, e.hp / e.maxHp)
        }
      }

      // Projectiles.
      for (let i = projectiles.length - 1; i >= 0; i--) {
        const p = projectiles[i]
        p.life -= dt
        p.pos.addScaledVector(p.vel, dt)
        p.obj.position.copy(p.pos)
        let hitTarget: Target | null = null
        let done = false
        if (p.hostile) done = alive && tmp.copy(pos).setY(1).distanceTo(p.pos) < p.radius + 0.6
        else
          for (const e of enemies)
            if (!e.dead && Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) < p.radius + e.radius) {
              hitTarget = e
              done = true
              break
            }
        if (done || p.pos.y <= 0 || p.life <= 0) {
          p.onHit(p.pos, hitTarget)
          disposeObj(p.obj)
          projectiles.splice(i, 1)
        }
      }

      // Effects.
      for (let i = effects.length - 1; i >= 0; i--) {
        const { spec, t0 } = effects[i]
        const k = (t - t0) / spec.dur
        if (k >= 1) {
          spec.objs.forEach(disposeObj)
          effects.splice(i, 1)
        } else spec.update(Math.max(0, k), dt)
      }

      for (const f of flies) {
        if (Math.abs(f.home.x - pos.x) > 25 || Math.abs(f.home.z - pos.z) > 20) respawnFly(f)
        f.m.position.set(
          f.home.x + Math.sin(t * 0.7 + f.phase) * 1.5,
          f.home.y + Math.sin(t * 1.3 + f.phase * 2) * 0.4,
          f.home.z + Math.cos(t * 0.6 + f.phase) * 1.5,
        )
        f.m.visible = Math.sin(t * 2 + f.phase) > -0.3
      }

      // Health orbs bob, get picked up, or fade away after 30 s.
      for (let i = orbs.length - 1; i >= 0; i--) {
        const o = orbs[i]
        o.obj.position.y = 0.6 + Math.sin((t - o.t0) * 3) * 0.15
        const picked = alive && Math.hypot(o.obj.position.x - pos.x, o.obj.position.z - pos.z) < 1.3
        if (picked) {
          g.heal(0.25)
          addEffect(burstFx(o.obj.position.clone().setY(0.4), 0x5dff7a, 1.2, 15))
        }
        if (picked || t - o.t0 > 30) {
          disposeObj(o.obj)
          orbs.splice(i, 1)
        }
      }

      // Floating numbers rise and fade.
      const cw = canvas.clientWidth
      const chh = canvas.clientHeight
      for (let i = floats.length - 1; i >= 0; i--) {
        const f = floats[i]
        const age = t - f.t0
        if (age > 0.9) {
          f.el.remove()
          floats.splice(i, 1)
          continue
        }
        tmp.copy(f.pos).setY(f.pos.y + age * 1.5).project(camera)
        f.el.style.transform = `translate(${((tmp.x + 1) / 2) * cw}px, ${((1 - tmp.y) / 2) * chh}px) translate(-50%, -50%)`
        f.el.style.opacity = String(1 - (age / 0.9) ** 2)
      }

      drawMinimap()
      if (!levelSynced) {
        levelSynced = true
        setLevel(lvl)
      }

      // HUD bars and cooldowns (direct DOM writes; React only re-renders on level/toast/death).
      if (hpRef.current) hpRef.current.style.width = `${(hp / maxHp) * 100}%`
      if (hpText.current) hpText.current.textContent = `${Math.ceil(hp)} / ${maxHp}`
      if (xpRef.current) xpRef.current.style.width = `${(xp / xpToNext(lvl)) * 100}%`
      skills.forEach((s, i) => {
        const el = coolRefs.current[i]
        if (el) el.style.height = `${Math.max(0, (ready[i] - t) / s.cd) * 100}%`
      })

      // Camera and moon follow the hero; the moon's shadow box moves with it.
      camera.position.copy(pos).add(tmp.lerpVectors(CAM_NEAR, CAM_FAR, zoom))
      camera.lookAt(pos.x, 1.1 * (1 - zoom), pos.z)
      moon.position.copy(pos).add(MOON_OFFSET)
      moon.target.position.copy(pos)
      canopyCut.value.copy(pos)
      scene.updateMatrixWorld()
      syncLights()
      ascii.render(scene, camera, t, spiritLv)
      raf = requestAnimationFrame(frame)
    }

    resize()
    say('Амьтдыг агнаж XP цуглуул. Түвшин ахих бүрт шинэ ур чадвар нээгдэнэ.', 5000)
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    window.addEventListener('blur', onBlur)
    window.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('pointermove', onMove)
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(toastTimer)
      for (const f of floats) f.el.remove()
      ro.disconnect()
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('wheel', onWheel)
      scene.traverse((o) => {
        const m = o as THREE.Mesh
        if (!m.isMesh) return
        m.geometry.dispose()
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
          ;(mat as THREE.MeshStandardMaterial).map?.dispose()
          mat.dispose()
        }
      })
      ascii.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      setDead(false)
    }
  }, [heroId])

  return (
    <>
      <canvas
        key={heroId ?? 'menu'}
        ref={ref}
        className="absolute inset-0 h-full w-full cursor-crosshair"
        aria-label="ASCII ойн RPG"
        role="img"
        onContextMenu={(e) => e.preventDefault()}
      />
      <div ref={floatRef} className="pointer-events-none absolute inset-0 overflow-hidden" />
      <div className="absolute right-4 top-4 flex flex-col items-end gap-1.5">
        <canvas ref={miniRef} style={{ width: MINI, height: MINI }} aria-label="Мини газрын зураг" />
        <button
          type="button"
          className="font-mono text-[10px] text-zinc-500 hover:text-zinc-200"
          onClick={() => {
            try {
              localStorage.removeItem(SAVE_KEY + heroId)
            } catch {}
            location.reload()
          }}
        >
          ↺ шинээр эхлэх
        </button>
        <button type="button" className="font-mono text-[10px] text-zinc-500 hover:text-zinc-200" onClick={() => setHeroId(null)}>
          ⇄ баатар солих
        </button>
      </div>
      {toast && (
        <div className="pointer-events-none absolute left-1/2 top-14 -translate-x-1/2 border border-indigo-400/40 bg-black/75 px-4 py-2 font-mono text-sm text-indigo-100">
          {toast}
        </div>
      )}
      {dead && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono text-lg text-red-300">
          Та ялагдлаа… удахгүй дахин сэргэнэ
        </div>
      )}
      <div className="pointer-events-none absolute bottom-4 left-1/2 flex -translate-x-1/2 flex-col items-center gap-1.5 font-mono">
        <div className="flex w-[470px] max-w-[92vw] items-center gap-2">
          <span className="text-xs text-indigo-200">Lv {level}</span>
          <div className="flex-1 space-y-1">
            <div className="relative h-3 bg-red-950/80">
              <div ref={hpRef} className="h-full bg-red-600" />
              <span ref={hpText} className="absolute inset-0 text-center text-[9px] leading-3 text-white" />
            </div>
            <div className="h-1.5 bg-indigo-950/80">
              <div ref={xpRef} className="h-full bg-indigo-400" />
            </div>
          </div>
        </div>
        <div className="flex gap-1">
          {kit.skills.map((s, i) => {
            const locked = level < s.level
            return (
              <div
                key={s.name}
                className={`relative h-11 w-11 overflow-hidden border ${locked ? 'border-zinc-800 bg-black/60' : 'border-zinc-600 bg-black/75'}`}
              >
                <div
                  ref={(el) => {
                    coolRefs.current[i] = el
                  }}
                  className="absolute inset-x-0 bottom-0 bg-indigo-300/25"
                />
                <span className="absolute left-1 top-0.5 text-[9px] text-zinc-500">{(i + 1) % 10}</span>
                <span className={`absolute inset-0 flex items-center justify-center text-base ${locked ? 'text-zinc-700' : 'text-indigo-200'}`}>
                  {locked ? <span className="text-[9px]">Lv{s.level}</span> : s.icon}
                </span>
                <span className="absolute inset-x-0 bottom-0.5 truncate px-0.5 text-center text-[7px] text-zinc-400">{s.name}</span>
              </div>
            )
          })}
        </div>
      </div>
      {!heroId && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-6 bg-[#03040a] font-mono">
          <h2 className="text-sm tracking-[0.3em] text-zinc-400">БААТРАА СОНГО</h2>
          <div className="flex flex-wrap justify-center gap-3 px-4">
            {HEROES.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => setHeroId(h.id)}
                className="w-64 border border-zinc-700 bg-black/60 p-4 text-left transition-colors hover:border-zinc-300"
              >
                <div className="text-zinc-100">{h.name}</div>
                <div className="mt-1 text-xs leading-relaxed text-zinc-500">{h.note}</div>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
