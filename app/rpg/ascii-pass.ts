import * as THREE from 'three'

// ASCII post-process: the scene renders into a small target (2x2 texels per screen cell), then a
// fullscreen shader picks, for every cell, a glyph whose density matches the cell's brightness and
// tints it with the cell's color. A blurry mip adds soft bloom around bright effects.

const FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
const RAMP = ' .,:;i+*xoaO#%@'
export const BG = new THREE.Color('#03040a')

const VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`
const FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tGlyphs;
uniform vec2 cell;   // cell size, device px
uniform vec2 grid;   // columns, rows
uniform vec2 offset; // grid origin, device px
uniform float nGlyphs;
uniform vec3 bg;
void main() {
  vec2 p = gl_FragCoord.xy - offset;
  vec2 id = floor(p / cell);
  if (id.x < 0.0 || id.y < 0.0 || id.x >= grid.x || id.y >= grid.y) { gl_FragColor = vec4(bg, 1.0); return; }
  // Average four taps inside the cell, add bloom from a blurry mip, then gamma-encode.
  vec2 uv = (id + 0.5) / grid;
  vec2 d = 0.25 / grid;
  vec3 c = 0.25 * (texture2D(tScene, uv + vec2(-d.x, -d.y)).rgb + texture2D(tScene, uv + vec2(d.x, -d.y)).rgb
                 + texture2D(tScene, uv + vec2(-d.x, d.y)).rgb + texture2D(tScene, uv + vec2(d.x, d.y)).rgb);
  vec3 blur = texture2D(tScene, uv, 3.5).rgb;
  c += max(blur - 0.25, 0.0) * 1.2;
  c = pow(c, vec3(1.0 / 2.2));
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  float lm = clamp(pow(l, 0.85) * 1.45, 0.0, 1.0);
  float gi = floor(lm * (nGlyphs - 1.0) + 0.5);
  vec2 f = fract(p / cell);
  float m = texture2D(tGlyphs, vec2((gi + f.x) / nGlyphs, f.y)).r;
  // Keep the hue, set brightness from the mapped luminance; very bright cells go white.
  vec3 tint = c / max(l, 0.03) * lm * 1.1;
  tint = mix(tint, vec3(1.0), clamp((l - 0.75) * 2.0, 0.0, 1.0));
  gl_FragColor = vec4(mix(bg, min(tint, vec3(1.0)), m), 1.0);
}
`

function glyphAtlas(cellW: number, cellH: number, fontPx: number) {
  const cv = document.createElement('canvas')
  cv.width = Math.ceil(cellW * RAMP.length)
  cv.height = Math.ceil(cellH)
  const g = cv.getContext('2d')!
  g.fillStyle = '#000'
  g.fillRect(0, 0, cv.width, cv.height)
  g.fillStyle = '#fff'
  g.font = `${fontPx}px ${FONT}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (let i = 0; i < RAMP.length; i++) g.fillText(RAMP[i], (i + 0.5) * cellW, cellH / 2)
  const tex = new THREE.CanvasTexture(cv)
  tex.minFilter = tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  return tex
}

export function createAsciiPass(renderer: THREE.WebGLRenderer) {
  const rt = new THREE.WebGLRenderTarget(1, 1, {
    depthBuffer: true,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    type: THREE.HalfFloatType,
  })
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      tScene: { value: rt.texture },
      tGlyphs: { value: null },
      cell: { value: new THREE.Vector2() },
      grid: { value: new THREE.Vector2() },
      offset: { value: new THREE.Vector2() },
      nGlyphs: { value: RAMP.length },
      bg: { value: new THREE.Vector3(BG.r, BG.g, BG.b) },
    },
    depthTest: false,
    depthWrite: false,
  })
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat)
  const post = new THREE.Scene()
  post.add(quad)
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const measure = document.createElement('canvas').getContext('2d')!

  return {
    // Sizes the canvas and the cell grid; returns the aspect ratio the camera should use.
    resize(w: number, h: number) {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      renderer.setPixelRatio(dpr)
      renderer.setSize(w, h, false)
      // Tiny cells, like the reference: ~120 rows on a typical screen.
      const fs = Math.max(5, Math.min(8, Math.round(Math.min(w, h) / 140)))
      measure.font = `${fs}px ${FONT}`
      const cw = measure.measureText('M').width
      const ch = Math.round(fs * 1.15)
      const cols = Math.floor(w / cw)
      const rows = Math.floor(h / ch)
      const u = mat.uniforms
      u.cell.value.set(cw * dpr, ch * dpr)
      u.grid.value.set(cols, rows)
      u.offset.value.set(((w - cols * cw) / 2) * dpr, ((h - rows * ch) / 2) * dpr)
      u.tGlyphs.value?.dispose()
      u.tGlyphs.value = glyphAtlas(cw * dpr, ch * dpr, fs * dpr)
      rt.setSize(cols * 2, rows * 2)
      return (cols * cw) / (rows * ch)
    },
    render(scene: THREE.Scene, camera: THREE.Camera) {
      renderer.setRenderTarget(rt)
      renderer.render(scene, camera)
      renderer.setRenderTarget(null)
      renderer.render(post, postCam)
    },
    dispose() {
      mat.uniforms.tGlyphs.value?.dispose()
      mat.dispose()
      quad.geometry.dispose()
      rt.dispose()
    },
  }
}
