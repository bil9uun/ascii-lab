import type * as THREE from 'three'

// Contract between the game loop (ascii-rpg.tsx) and the skills module (skills.ts).

// Anything that can be damaged by the hero (animals, dragons). Positions are feet/root positions;
// flying creatures have pos.y > 0. Hit tests use horizontal (x/z) distance only.
export interface Target {
  pos: THREE.Vector3
  hp: number
  radius: number
  flying: boolean
  dead: boolean
}

// Timed visual (and optionally damaging) effect. The game adds `objs` to the scene, calls
// update(k, dt) every frame with k going 0 -> 1 over `dur` seconds, then removes the objects and
// disposes their geometries and materials. Create fresh geometries/materials per effect.
export type EffectSpec = {
  dur: number
  objs: THREE.Object3D[]
  update: (k: number, dt: number) => void
}

// Moving projectile. The game adds `obj` to the scene, moves pos by vel each frame, copies pos to
// obj.position, and calls onHit once: with a target when it touches one (hostile: false), with
// null when it touches the hero (hostile: true), hits the ground (pos.y <= 0) or runs out of life.
// Then it removes and disposes `obj`.
export type ProjectileSpec = {
  obj: THREE.Object3D
  pos: THREE.Vector3
  vel: THREE.Vector3
  life: number // seconds
  radius: number
  hostile: boolean // true: flies at the hero (dragon fire); false: hero's attack, hits targets
  onHit: (at: THREE.Vector3, target: Target | null) => void
}

export interface Game {
  t: number // current time, seconds
  heroPos: THREE.Vector3 // hero feet position (y = 0)
  tip: THREE.Vector3 // world position of the glowing staff tip, where attacks start
  aim: THREE.Vector3 // ground point under the mouse cursor (y = 0)
  power: number // damage multiplier from the hero's level (1 at level 1)
  targets: () => Target[] // living enemies
  hit: (target: Target, dmg: number, slowSec?: number) => void
  hitArea: (x: number, z: number, r: number, dmg: number, slowSec?: number) => number // returns number hit
  heal: (frac: number) => void // restore this fraction of max HP
  blink: (to: THREE.Vector3) => void // teleport hero (game handles collision)
  hurtHero: (dmg: number) => void
  addEffect: (e: EffectSpec) => void
  addProjectile: (p: ProjectileSpec) => void
  facing: THREE.Vector3 // unit x/z direction the hero faces (toward the cursor while attacking)
  // Move the hero quickly to `to` over `dur` seconds (game handles collision); the hero cannot be
  // hurt while dashing.
  dash: (to: THREE.Vector3, dur: number) => void
  // Temporary multipliers on damage (g.power is scaled while active) and move speed. `spirit`
  // also switches the screen to the green "spirit" ASCII mode for the duration.
  buff: (o: { power?: number; speed?: number; dur: number; spirit?: boolean }) => void
  swing: (kind: 'slash' | 'spin' | 'thrust') => void // play a sword animation (samurai only)
}

// A playable hero: its skill bar and its Mouse1 attack.
export type Kit = {
  skills: Skill[]
  base: { cd: number; cast: (g: Game) => void }
}

export type Skill = {
  name: string // Mongolian display name
  icon: string // single ASCII glyph for the skill bar
  level: number // hero level that unlocks it (1..10)
  cd: number // cooldown, seconds
  cast: (g: Game) => void
}
