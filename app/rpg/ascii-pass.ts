import * as THREE from 'three'

// ASCII post-process: the scene renders into a small target (2x2 texels per screen cell), then a
// fullscreen shader picks, for every cell, a glyph whose density matches the cell's brightness and
// tints it with the cell's color. A blurry mip adds soft bloom around bright effects.

const FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
const RAMP = ' .,:;i+*xoaO#%@'
const EDGES = '-|/\\' // edge glyphs, after the ramp in the atlas
export const BG = new THREE.Color('#020205')

const VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`
const FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tGlyphs;
uniform vec2 cell;   // cell size, device px
uniform vec2 grid;   // columns, rows
uniform vec2 offset; // grid origin, device px
uniform float nRamp; // brightness glyphs; the 4 edge glyphs follow them in the atlas
uniform vec3 bg;
uniform float time;
uniform float spirit; // 0..1: green "spirit" mode with glitch and falling glyph rain
float hash1(float x) { return fract(sin(x * 127.1) * 43758.5453); }
float lumAt(vec2 uv) { return dot(pow(texture2D(tScene, uv).rgb, vec3(1.0 / 2.2)), vec3(0.299, 0.587, 0.114)); }
void main() {
  vec2 p = gl_FragCoord.xy - offset;
  vec2 id = floor(p / cell);
  if (id.x < 0.0 || id.y < 0.0 || id.x >= grid.x || id.y >= grid.y) { gl_FragColor = vec4(bg, 1.0); return; }
  float nTotal = nRamp + 4.0;
  vec2 uv = (id + 0.5) / grid;
  // Spirit mode: occasional horizontal band tears.
  if (spirit > 0.0) {
    float band = floor(id.y / 6.0);
    uv.x += step(0.93, hash1(band + floor(time * 8.0))) * (hash1(band * 3.1 + time) - 0.5) * 0.06 * spirit;
  }
  // Average four taps inside the cell, add bloom from a blurry mip, then gamma-encode.
  vec2 d = 0.25 / grid;
  vec3 c = 0.25 * (texture2D(tScene, uv + vec2(-d.x, -d.y)).rgb + texture2D(tScene, uv + vec2(d.x, -d.y)).rgb
                 + texture2D(tScene, uv + vec2(-d.x, d.y)).rgb + texture2D(tScene, uv + vec2(d.x, d.y)).rgb);
  if (spirit > 0.0) { // chromatic split
    c.r = mix(c.r, texture2D(tScene, uv + vec2(2.0 / grid.x, 0.0)).r, spirit);
    c.b = mix(c.b, texture2D(tScene, uv - vec2(2.0 / grid.x, 0.0)).b, spirit);
  }
  vec3 blur = texture2D(tScene, uv, 3.5).rgb;
  c += max(blur - 0.25, 0.0) * 1.2;
  c = pow(c, vec3(1.0 / 2.2));
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  // Contrast curve: dark stays dark (sparse glyphs), lit surfaces climb fast to dense glyphs.
  float lm = clamp(pow(l, 1.05) * 1.7, 0.0, 1.0);
  // Strong brightness edges between neighbouring cells get line glyphs (- | / \) along the edge,
  // which outlines roofs, figures and effects; flat areas use the brightness ramp.
  vec2 px = 1.0 / grid;
  float gx = lumAt(uv + vec2(px.x, 0.0)) - lumAt(uv - vec2(px.x, 0.0));
  float gy = lumAt(uv + vec2(0.0, px.y)) - lumAt(uv - vec2(0.0, px.y));
  float gi;
  if (length(vec2(gx, gy)) > 0.22 && lm > 0.12) {
    float ax = abs(gx);
    float ay = abs(gy);
    gi = nRamp + (ax > 2.0 * ay ? 1.0 : ay > 2.0 * ax ? 0.0 : gx * gy > 0.0 ? 3.0 : 2.0);
  } else gi = floor(lm * (nRamp - 1.0) + 0.5);
  vec2 f = fract(p / cell);
  float m = texture2D(tGlyphs, vec2((gi + f.x) / nTotal, f.y)).r;
  // Keep some hue but pull toward grey for the cinematic, near-monochrome look; warm/red lights survive.
  vec3 hue = c / max(l, 0.03);
  vec3 tint = mix(vec3(1.0), hue, 0.7) * lm * 1.05;
  tint = mix(tint, vec3(1.0), clamp((l - 0.75) * 2.0, 0.0, 1.0));
  if (spirit > 0.0) {
    // Everything turns matrix green, with bright streaks falling down each column.
    float rain = fract(id.y / grid.y * 1.3 + time * (0.25 + hash1(id.x) * 0.5) + hash1(id.x * 7.0));
    float streak = smoothstep(0.92, 1.0, rain);
    tint = mix(tint, vec3(0.2, 1.0, 0.4) * (lm * 1.15 + streak * 0.6), spirit);
    float rg = floor(hash1(id.x + id.y * 0.37 + floor(time * 10.0)) * (nRamp - 1.0)) + 1.0;
    m = max(m, streak * spirit * texture2D(tGlyphs, vec2((rg + f.x) / nTotal, f.y)).r);
  }
  // Soft vignette.
  vec2 v = uv - 0.5;
  tint *= 1.0 - 0.45 * dot(v, v);
  gl_FragColor = vec4(mix(bg, min(tint, vec3(1.0)), m), 1.0);
}
`

function glyphAtlas(cellW: number, cellH: number, fontPx: number) {
  const cv = document.createElement('canvas')
  const glyphs = RAMP + EDGES
  cv.width = Math.ceil(cellW * glyphs.length)
  cv.height = Math.ceil(cellH)
  const g = cv.getContext('2d')!
  g.fillStyle = '#000'
  g.fillRect(0, 0, cv.width, cv.height)
  g.fillStyle = '#fff'
  g.font = `${fontPx}px ${FONT}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (let i = 0; i < glyphs.length; i++) g.fillText(glyphs[i], (i + 0.5) * cellW, cellH / 2)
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
      nRamp: { value: RAMP.length },
      bg: { value: new THREE.Vector3(BG.r, BG.g, BG.b) },
      time: { value: 0 },
      spirit: { value: 0 },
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
    render(scene: THREE.Scene, camera: THREE.Camera, time: number, spirit: number) {
      mat.uniforms.time.value = time
      mat.uniforms.spirit.value = spirit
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
