/**
 * The wallpaper's reactor, on the phone.
 *
 * The four shaders below are the wallpaper's own, word for word, from
 * src/scene/Core.tsx and Particles.tsx, and so are the colours, speeds and
 * easing (src/scene/Scene.tsx, src/lib/wallpaper.ts, src/store.ts).
 * test/phone-orb.test.mjs fails if either side changes without the other.
 *
 * Only the plumbing is written afresh: plain WebGL in place of three.js, and
 * one short glow chain in place of the wallpaper's effect passes, so there is
 * little to download and little for the battery to do.
 */

// --- the wallpaper's shaders ------------------------------------------------
const CORE_V = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const CORE_F = /* glsl */ `
  uniform vec3  uColor;
  uniform vec3  uHot;
  uniform float uLevel;
  uniform float uPhase;
  uniform float uOpen;
  uniform float uZoom;
  uniform float uIntensity;
  uniform float uStyle;
  uniform float uRipple;
  uniform float uTime;

  varying vec2 vUv;

  // -- value noise + fbm ----------------------------------------------------
  vec2 hash(vec2 p) {
    p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
    return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(dot(hash(i + vec2(0.0, 0.0)), f - vec2(0.0, 0.0)),
          dot(hash(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
      mix(dot(hash(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)),
          dot(hash(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x),
      u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * noise(p);
      p *= 2.02;
      a *= 0.5;
    }
    return v;
  }

  // A soft complete circle at radius r0, w wide.
  float band(float r, float r0, float w) {
    return exp(-pow((r - r0) / w, 2.0));
  }

  #define TAU 6.28318530718

  void main() {
    // The shader field is scaled up so the ring sits in the middle of the
    // frame with dark margin around it — the reference disc, not something that
    // fills the screen edge to edge. Angle is scale-invariant, so the erosion
    // pattern is untouched.
    vec2 p = (vUv * 2.0 - 1.0) * uZoom;
    float r = length(p);
    float a = atan(p.y, p.x);

    // Sampling the turbulence on the unit circle rather than on p keeps it
    // continuous across the -pi/pi seam, which a plain atan lookup is not.
    vec2 ring = vec2(cos(a), sin(a));

    // -- the main ring ------------------------------------------------------
    // Its radius wanders on two scales, so the outline is never a clean
    // geometric circle — this dusty, breathing edge is the whole character of
    // the thing. The slow term drifts; the fine term shivers.
    float wob   = fbm(ring * 2.6 + vec2(uPhase * 0.22, 0.0)) * 0.055;
    float grain = fbm(ring * 9.0 - vec2(uPhase * 0.4, 0.0)) * 0.020;
    float R = 0.74 + wob + grain + uLevel * 0.03;

    // Erosion: the outer boundary is eaten away in patches, so the ring reads
    // as something luminous and unstable rather than as a drawn stroke.
    float erode = smoothstep(-0.25, 0.35, fbm(ring * 5.0 + vec2(uPhase * 0.5, 3.0)));

    // -- style ---------------------------------------------------------------
    // Weights on the terms that already exist rather than three shaders or
    // three meshes. Every k below is exactly 1.0 and the body fill is exactly
    // 0.0 at uStyle 0, so 'ring' is the authored look untouched, term for term.
    //
    // 'sphere' fills the interior and lets the outline go soft, which is the
    // whole difference between a body and a drawn circle. 'wire' does the
    // opposite: it keeps only the things that are genuinely lines — the
    // concentric hairlines and the polar weave — and drops the washes and the
    // glow that were filling the space between them.
    float wSphere = clamp(1.0 - abs(uStyle - 1.0), 0.0, 1.0);
    float wWire   = clamp(1.0 - abs(uStyle - 2.0), 0.0, 1.0);

    float kOutline = mix(1.0, 0.45, wSphere) * mix(1.0, 0.70, wWire);
    float kDust    = mix(1.0, 0.30, wSphere) * mix(1.0, 0.80, wWire);
    float kLines   = mix(1.0, 0.35, wSphere) * mix(1.0, 3.00, wWire);
    float kMesh    = mix(1.0, 0.60, wSphere) * mix(1.0, 2.60, wWire);
    float kWash    = mix(1.0, 1.60, wSphere) * mix(1.0, 0.00, wWire);
    float kGlow    = mix(1.0, 2.20, wSphere) * mix(1.0, 0.30, wWire);

    float outer = band(r, R, 0.030) * (0.45 + erode * 0.6);
    // A second, tighter pass just inside gives the ring an inner wall, which is
    // what makes it read as a tube seen slightly from the front.
    float wall  = band(r, R - 0.055, 0.020) * 0.5;
    // A fine bright filament riding the outer edge.
    float edge  = band(r, R + 0.004, 0.007) * (0.5 + uLevel * 0.45);

    // Dust: a scatter of bright motes clinging to the outer edge, densest right
    // at the rim and thinning outward, so the ring dissolves into grains rather
    // than ending at a line. This is the single most reference-accurate detail.
    float speck = fbm(ring * 46.0 + vec2(uPhase * 0.15, 11.0));
    speck = pow(max(speck, 0.0), 3.0);
    float dust = speck * band(r, R + 0.028, 0.055) * (1.4 + uLevel);

    // -- radar sweep --------------------------------------------------------
    // A soft luminous wedge travelling around the ring, leaving a fading wake
    // behind it — the one moving element the eye locks onto. Its wake also
    // rekindles the dust it passes, so the edge glitters in its path.
    float sweepA = mod(uPhase * 0.55, TAU);
    float dA = mod(a - sweepA + TAU + 3.14159, TAU) - 3.14159; // signed, wrapped
    // Both edges eased. A hard step on the leading edge cuts the wake off with
    // a visible radial seam, which reads as a rendering fault rather than as a
    // sweep — it was the one artefact in the whole ring.
    float wake = smoothstep(-2.6, -0.15, dA) * (1.0 - smoothstep(0.0, 0.22, dA));
    float radar = wake * band(r, R - 0.02, 0.075) * (0.55 + uLevel * 0.45);

    // -- concentric hairlines inside ---------------------------------------
    float lines =
        band(r, 0.615, 0.0035) * 0.45
      + band(r, 0.560, 0.0030) * 0.28
      + band(r, 0.470, 0.0035) * 0.36;

    // -- the textured core disc --------------------------------------------
    // Two counter-rotating polar meshes, dense enough to read as a woven
    // membrane rather than as stripes. The counter-rotation keeps it alive
    // without ever resolving into a direction the eye can follow.
    float m1 = (sin(a * 96.0 + uPhase * 0.6) * 0.5 + 0.5)
             * (sin(r * 210.0) * 0.5 + 0.5);
    float m2 = (sin(a * 60.0 - uPhase * 0.4) * 0.5 + 0.5)
             * (sin(r * 150.0 - uPhase) * 0.5 + 0.5);
    float mesh = mix(m1, m2, 0.5);
    float core = smoothstep(0.40, 0.36, r);
    float coreTex = core * (0.04 * kWash + mesh * 0.12 * kMesh) * (0.55 + uLevel * 0.9);
    // The disc's own soft rim.
    float coreEdge = band(r, 0.385, 0.010) * (0.55 + uLevel * 0.5);

    // A slow pulse rippling out through the core, the reactor's heartbeat.
    float pulse = band(r, fract(uPhase * 0.08) * 0.40, 0.020) * core * 0.45;

    // -- inner glow ---------------------------------------------------------
    float bloom = exp(-r * 3.4) * (0.16 + uLevel * 0.34);

    // The one term with no counterpart in the ring: a solid interior out to the
    // wandering rim, so the sphere is lit all the way across instead of being a
    // hoop with a textured disc floating in the middle of it.
    float bodyFill = wSphere * smoothstep(R + 0.02, R - 0.32, r)
                   * (0.10 + uLevel * 0.10);

    float v = (outer + wall + edge + coreEdge) * kOutline
            + dust * kDust
            + radar
            + lines * kLines
            + coreTex + pulse
            + bloom * kGlow
            + bodyFill;

    // The moving highlights run hot; the body of the ring keeps its hue.
    vec3 col = mix(uColor, uHot,
      clamp(edge * 1.3 + radar * 0.7 + pulse * 0.5 + dust * 0.4, 0.0, 1.0));

    // Rings running outward with the voice. Wallpaper only: uRipple is 0 elsewhere.
    float wave = pow(0.5 + 0.5 * sin(r * 44.0 - uTime * 11.0), 5.0);
    float ripple = uRipple * wave * smoothstep(0.42, 0.62, r) * smoothstep(1.18, 0.80, r);
    v += ripple * 0.55;
    col = mix(col, uHot, clamp(ripple * 0.8, 0.0, 1.0));

    // Radial reveal on power-up: the ring assembles from the centre outward.
    v *= smoothstep(0.0, 0.35, uOpen - r * 0.45);

    // Brightness authority for the whole orb, applied last so it scales the
    // finished image rather than any one term. 1.0 is the authored look.
    v *= uIntensity;

    gl_FragColor = vec4(col * v, v);
  }
`

const DUST_V = /* glsl */ `
  uniform float uTime;
  uniform float uLevel;
  uniform float uSize;

  attribute float aSeed;
  attribute float aRadius;

  varying float vAlpha;

  void main() {
    float t = uTime * (0.06 + aSeed * 0.05);

    // Rotate each point about Y at its own rate — cheap parallax.
    float c = cos(t), s = sin(t);
    vec3 p = vec3(position.x * c - position.z * s, position.y, position.x * s + position.z * c);

    // Loudness pushes the shell out and adds a little jitter.
    float push = 1.0 + uLevel * 0.35 + sin(uTime * 2.0 + aSeed * 12.0) * 0.02;
    p *= push;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    // Fade the far side so the cloud reads as volumetric, and thin it out
    // toward the outer edge of the shell.
    //
    // The range is the actual geometry: the camera sits 6.2 out and the shell
    // spans 1.9 to 4.5, so view depth runs from about -1.7 at the front to
    // -10.7 at the back. The old window closed at -3.5, which put nine tenths
    // of the cloud at alpha zero while still shading and rasterising every one
    // of those points.
    vAlpha = smoothstep(-11.5, -2.5, mv.z)
           * (0.30 + uLevel * 0.35)
           * (1.0 - aRadius * 0.55);

    // Perspective-correct sizing. The constant is tuned for the default 6-unit
    // camera distance — bigger values make the cloud read as fog, not points.
    gl_PointSize = uSize * (1.0 + uLevel * 0.7) * (13.0 / -mv.z);
  }
`

const DUST_F = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  varying float vAlpha;

  void main() {
    // Round, soft-edged points.
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d);
    if (r > 0.5) discard;
    float falloff = 1.0 - smoothstep(0.0, 0.5, r);
    // The dust belongs to the orb: turning the reactor down and leaving its own
    // atmosphere at full brightness reads as a bug, not as a dimmer.
    gl_FragColor = vec4(uColor, vAlpha * falloff * uIntensity);
  }
`

// --- the wallpaper's numbers ------------------------------------------------
const phaseColor = {
  dormant: '#1474a1',
  waking: '#5cc2f2',
  listening: '#199cd8',
  thinking: '#f0a93c',
  speaking: '#3ef2a8',
}
const OFF_COLOR = '#c79a12'
const HOT = '#c9eeff'
const HOT_OFF = '#ffd34d'
const SPIN = { dormant: 1, waking: 3, listening: 1, thinking: 4, speaking: 1.4 }
const COUNT = 4000
const HALF = 2.7
const RING_R = 0.74
const FIT = 0.6
const CAMERA_Z = 6.2
const FOV = 45

/** What each state of the call screen is called on the wallpaper. */
const AS = {
  loading: ['dormant', 'on'],
  code: ['dormant', 'on'],
  ready: ['dormant', 'on'],
  dialling: ['waking', 'on'],
  listening: ['listening', 'on'],
  asking: ['listening', 'on'],
  thinking: ['thinking', 'on'],
  speaking: ['speaking', 'on'],
  paused: ['dormant', 'standby'],
  away: ['dormant', 'standby'],
  asleep: ['dormant', 'off'],
}

// --- the phone's own --------------------------------------------------------
/** How far down the screen his middle is. style.css has it too, as --mid. */
const MID = 0.42
const MAX_DPR = 2.5
/** The height of the wallpaper's picture in pixels. Glow and dust are sized against it. */
const DRAWN_AT = 1349
/** The wallpaper's seven smaller blurs. Its first is about the size of this whole picture. */
const BLURS = [1, 2, 3, 4, 5, 6, 7].map((i) => DRAWN_AT / 2 ** (i + 1))

/** Frames a second: every one while a voice is moving him, fewer when little is. */
const framesFor = (phase, power, level) => (power !== 'on' ? 12 : phase === 'dormant' ? 20 : level > 0.15 || phase === 'waking' ? 60 : 30)

// --- the glow: the same sums as the wallpaper's effects ---------------------
const SCREEN_V = `
  in vec2 position;
  out vec2 vUv;
  void main() { vUv = position * 0.5 + 0.5; gl_Position = vec4(position, 0.0, 1.0); }
`
/** Only what is bright glows. */
const BRIGHT = `
  vec4 bright(vec4 c) { return c * smoothstep(0.22, 0.22 + 0.85, dot(c.rgb, vec3(0.2126729, 0.7151522, 0.0721750))); }
`
const NINE = `
  vec4 nine(sampler2D t, vec2 uv, vec2 s) {
    return texture(t, uv) * 0.25
      + (texture(t, uv + s * vec2(-1, 0)) + texture(t, uv + s * vec2(1, 0)) + texture(t, uv + s * vec2(0, -1)) + texture(t, uv + s * vec2(0, 1))) * 0.125
      + (texture(t, uv + s * vec2(-1, 1)) + texture(t, uv + s) + texture(t, uv - s) + texture(t, uv + s * vec2(1, -1))) * 0.0625;
  }
`
const DOWN_F = `
  uniform sampler2D from;
  uniform vec2 texel;
  uniform bool first;
  in vec2 vUv;
  ${BRIGHT}
  vec4 at(float x, float y) {
    vec2 uv = vUv + texel * vec2(x, y);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
    vec4 c = texture(from, uv);
    return first ? bright(c) : c;
  }
  void main() {
    outColor = 0.125 * (at(-1.0, 1.0) + at(1.0, 1.0) + at(-1.0, -1.0) + at(1.0, -1.0))
      + 0.05556 * (at(-2.0, 2.0) + at(0.0, 2.0) + at(2.0, 2.0) + at(-2.0, 0.0) + at(0.0, 0.0) + at(2.0, 0.0) + at(-2.0, -2.0) + at(0.0, -2.0) + at(2.0, -2.0));
  }
`
const UP_F = `
  uniform sampler2D from;
  uniform sampler2D under;
  uniform vec2 texel;
  in vec2 vUv;
  ${NINE}
  void main() { outColor = mix(texture(under, vUv), nine(from, vUv, texel), 0.72); }
`
/** Glow, colour fringe, grain, dark corners and the page behind, in one go. */
const FINISH_F = `
  uniform sampler2D scene;
  uniform sampler2D glow;
  uniform vec2 texel;
  uniform vec2 fringe;
  uniform float mid;
  uniform float time;
  in vec2 vUv;
  ${BRIGHT}
  ${NINE}
  vec4 lit(vec2 uv, vec4 wide) {
    vec4 a = texture(scene, uv);
    vec4 b = mix(bright(a), wide, 0.72) * 1.15;
    return vec4(a.rgb + b.rgb - min(a.rgb * b.rgb, 1.0), max(a.a, b.a));
  }
  void main() {
    vec4 wide = nine(glow, vUv, texel);
    vec4 g = lit(vUv, wide);
    vec4 r = lit(vUv + fringe, wide);
    vec4 b = lit(vUv - fringe, wide);
    vec3 c = vec3(r.r, g.g, b.b);
    float alpha = max(max(r.a, b.a), g.a);
    float n = fract(sin(mod(dot(vUv * (1.0 + time), vec2(12.9898, 78.233)), 3.14159265)) * 43758.5453);
    c = mix(c, mix(2.0 * n * c, 1.0 - 2.0 * (1.0 - n) * (1.0 - c), step(0.5, c)), 0.035);
    float d = distance(vUv, vec2(0.5, mid));
    c *= smoothstep(0.8, 0.22 * 0.799, d * (0.95 + 0.22));
    c = clamp(c, 0.0, 1.0);
    c = mix(1.055 * pow(c, vec3(0.41666)) - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
    // The wallpaper's page, #01060c, behind it.
    outColor = vec4(c + (1.0 - min(alpha, 1.0)) * vec3(1.0, 6.0, 12.0) / 255.0, 1.0);
  }
`

const FRAGMENT = `#version 300 es
  precision highp float;
  precision highp sampler2D;
  out vec4 outColor;
`
/** The wallpaper's are written in the older style, which three.js translates too. */
const OLD_F = `${FRAGMENT}
  #define varying in
  #define gl_FragColor outColor
`
const OLD_V = `#version 300 es
  precision highp float;
  #define varying out
  #define attribute in
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  in vec3 position;
  in vec2 uv;
`

/** A colour as light, which is how the wallpaper mixes them. */
const light = (hex) =>
  [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
const toward = (from, to, k) => from.forEach((v, i) => (from[i] = v + (to[i] - v) * k))

/** Everything on the graphics chip. Made again if the iPhone takes it away. */
function build(gl) {
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('cannot draw light')
  const program = (vertex, fragment) => {
    const p = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(type)
      gl.shaderSource(s, source)
      gl.compileShader(s)
      gl.attachShader(p, s)
    }
    ;['position', 'uv', 'aSeed', 'aRadius'].forEach((name, i) => gl.bindAttribLocation(p, i, name))
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'a shader failed')
    const at = {}
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(p, i)
      at[name] = gl.getUniformLocation(p, name)
    }
    return { p, at }
  }
  const shape = (parts) => {
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    for (const [slot, size, data] of parts) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW)
      gl.enableVertexAttribArray(slot)
      gl.vertexAttribPointer(slot, size, gl.FLOAT, false, 0, 0)
    }
    return vao
  }

  const positions = []
  const seeds = []
  const radii = []
  for (let i = 0; i < COUNT; i++) {
    const u = Math.random() * 2 - 1
    const theta = Math.random() * Math.PI * 2
    const r = Math.sqrt(1 - u * u)
    const radius = 1.9 + Math.pow(Math.random(), 2) * 2.6
    positions.push(Math.cos(theta) * r * radius, u * radius, Math.sin(theta) * r * radius)
    seeds.push(Math.random())
    radii.push((radius - 1.9) / 2.6)
  }

  return {
    core: program(OLD_V + CORE_V, OLD_F + CORE_F),
    dust: program(OLD_V + DUST_V, OLD_F + DUST_F),
    down: program(`#version 300 es\n${SCREEN_V}`, FRAGMENT + DOWN_F),
    up: program(`#version 300 es\n${SCREEN_V}`, FRAGMENT + UP_F),
    finish: program(`#version 300 es\n${SCREEN_V}`, FRAGMENT + FINISH_F),
    square: shape([[0, 3, [-HALF, -HALF, 0, HALF, -HALF, 0, -HALF, HALF, 0, HALF, HALF, 0]], [1, 2, [0, 0, 1, 0, 0, 1, 1, 1]]]),
    points: shape([[0, 3, positions], [2, 1, seeds], [3, 1, radii]]),
    screen: shape([[0, 2, [-1, -1, 3, -1, -1, 3]]]),
    /** The picture, then the blurs down and up. Made for the size of the screen. */
    pictures: null,
  }
}

function pictures(gl, w, h) {
  const make = (width, height) => {
    const tex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, height)
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
    const buffer = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    return { tex, buffer, w: width, h: height }
  }
  const short = Math.min(w, h)
  const small = (px) => make(Math.max(2, Math.round((w / short) * px)), Math.max(2, Math.round((h / short) * px)))
  return { scene: make(w, h), down: BLURS.map(small), up: BLURS.slice(0, -1).map(small) }
}

/**
 * Draws him on `canvas` from now on. `state` says what the call screen is doing
 * and `loudness` how loud the voice is, 0 to 1; both are asked each frame.
 * Throws if this phone cannot.
 */
export function start(canvas, state, loudness) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' })
  if (!gl) throw new Error('no WebGL')
  let kit = build(gl)
  let lost = false
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    lost = true
  })
  canvas.addEventListener('webglcontextrestored', () => {
    kit = build(gl)
    lost = false
  })

  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const drive = { color: light(phaseColor.dormant), level: 0, ripple: 0, swell: 0, open: 0, intensity: 1, spin: 1 }
  const core = { color: light('#198ec4'), hot: light(HOT), level: 0, phase: 0, open: 0, ripple: 0 }
  const dust = { color: light('#00aeff'), level: 0 }
  let clock = 0
  let level = 0

  /** Rig, Core and Particles, one step on. */
  function step(dt, phase, power) {
    clock += dt
    const accent = light(power === 'off' ? OFF_COLOR : phaseColor[phase])
    toward(drive.color, accent, Math.min(1, dt * 2.5))
    const lit = power !== 'on' ? (power === 'off' ? 0.5 : 0.4) : 1
    drive.intensity += (lit - drive.intensity) * Math.min(1, dt * 1.8)
    drive.spin += (SPIN[phase] * (power === 'on' ? 1 : 0.35) - drive.spin) * Math.min(1, dt * 5)
    const heard = phase === 'listening' || phase === 'waking'
    drive.ripple = heard && !still.matches ? Math.min(1, level * 1.6) : 0
    drive.swell += ((phase === 'speaking' && !still.matches ? level : 0) - drive.swell) * Math.min(1, dt * 10)
    drive.open = 1.6
    const breathe = (Math.sin(clock * 0.9) * 0.5 + 0.5) * (phase === 'dormant' ? 0.05 : 0.12)
    drive.level += (Math.max(level, breathe) - drive.level) * Math.min(1, dt * 9)

    core.level += (drive.level - core.level) * Math.min(1, dt * 8)
    core.phase += dt * (0.5 + core.level * 0.7) * drive.spin
    core.open += (drive.open - core.open) * Math.min(1, dt * 1.6)
    core.ripple += (drive.ripple - core.ripple) * Math.min(1, dt * 7)
    toward(core.hot, light(power === 'off' ? HOT_OFF : HOT), Math.min(1, dt * 2.5))
    toward(core.color, drive.color, Math.min(1, dt * 2.5))
    dust.level += (drive.level - dust.level) * Math.min(1, dt * 6)
    toward(dust.color, drive.color, Math.min(1, dt * 3))
  }

  /** The wallpaper's camera, adrift in the same way and always looking at the middle. */
  function view(size) {
    const t = still.matches ? 0 : clock
    const eye = [Math.sin(t * 0.13) * 0.35, Math.cos(t * 0.17) * 0.22, CAMERA_Z]
    const long = Math.hypot(...eye)
    const z = eye.map((v) => v / long)
    const flat = Math.hypot(z[2], z[0])
    const x = [z[2] / flat, 0, -z[0] / flat]
    const y = [z[1] * x[2], z[2] * x[0] - z[0] * x[2], -z[1] * x[0]]
    return [x[0] * size, y[0] * size, z[0] * size, 0, x[1] * size, y[1] * size, z[1] * size, 0, x[2] * size, y[2] * size, z[2] * size, 0, 0, 0, -long, 1]
  }

  function draw() {
    const w = canvas.width
    const h = canvas.height
    if (kit.pictures?.scene.w !== w || kit.pictures.scene.h !== h) {
      const old = kit.pictures
      for (const p of old ? [old.scene, ...old.down, ...old.up] : []) {
        gl.deleteTexture(p.tex)
        gl.deleteFramebuffer(p.buffer)
      }
      kit.pictures = pictures(gl, w, h)
    }
    const { scene, down, up } = kit.pictures
    const short = Math.min(w, h)
    const aim = ({ p, at }, onto) => {
      gl.useProgram(p)
      gl.bindFramebuffer(gl.FRAMEBUFFER, onto?.buffer ?? null)
      gl.viewport(0, 0, onto?.w ?? w, onto?.h ?? h)
      return at
    }
    const show = (slot, where, { tex }) => {
      gl.activeTexture(gl.TEXTURE0 + slot)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.uniform1i(where, slot)
    }

    // Him and his dust. The wallpaper fits him to the height of a wide screen;
    // fitting everything to the short side keeps ring and dust in proportion.
    const f = 1 / Math.tan((FOV * Math.PI) / 360)
    const near = 0.1
    const far = 1000
    const lens = [(f * short) / w, 0, 0, 0, 0, (f * short) / h, 0, 0, 0, 2 * MID - 1, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]
    const fit = (2 * CAMERA_Z) / f
    let at = aim(kit.core, scene)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE)
    gl.uniformMatrix4fv(at.projectionMatrix, false, lens)
    gl.uniformMatrix4fv(at.modelViewMatrix, false, view(1 + drive.swell * 0.07))
    gl.uniform3fv(at.uColor, core.color)
    gl.uniform3fv(at.uHot, core.hot)
    gl.uniform1f(at.uLevel, core.level)
    gl.uniform1f(at.uPhase, core.phase)
    gl.uniform1f(at.uOpen, core.open)
    gl.uniform1f(at.uZoom, (RING_R * HALF) / (FIT * 0.5 * fit))
    gl.uniform1f(at.uIntensity, drive.intensity)
    gl.uniform1f(at.uStyle, 0)
    gl.uniform1f(at.uRipple, core.ripple)
    gl.uniform1f(at.uTime, clock)
    gl.bindVertexArray(kit.square)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    at = aim(kit.dust, scene)
    gl.uniformMatrix4fv(at.projectionMatrix, false, lens)
    gl.uniformMatrix4fv(at.modelViewMatrix, false, view(1))
    gl.uniform1f(at.uTime, clock)
    gl.uniform1f(at.uLevel, dust.level)
    gl.uniform1f(at.uSize, (3.4 * short) / DRAWN_AT)
    gl.uniform3fv(at.uColor, dust.color)
    gl.uniform1f(at.uIntensity, drive.intensity)
    gl.bindVertexArray(kit.points)
    gl.drawArrays(gl.POINTS, 0, COUNT)
    gl.disable(gl.BLEND)

    // The glow: smaller and smaller, then back up, keeping some of each.
    gl.bindVertexArray(kit.screen)
    const pass = () => gl.drawArrays(gl.TRIANGLES, 0, 3)
    let last = scene
    for (const next of down) {
      at = aim(kit.down, next)
      show(0, at.from, last)
      gl.uniform2f(at.texel, 0.5 / next.w, 0.5 / next.h)
      gl.uniform1i(at.first, last === scene ? 1 : 0)
      pass()
      last = next
    }
    for (let i = up.length - 1; i >= 0; i--) {
      at = aim(kit.up, up[i])
      show(0, at.from, last)
      show(1, at.under, down[i])
      gl.uniform2f(at.texel, 1 / last.w, 1 / last.h)
      pass()
      last = up[i]
    }
    at = aim(kit.finish, null)
    show(0, at.scene, scene)
    show(1, at.glow, last)
    gl.uniform2f(at.texel, 1 / last.w, 1 / last.h)
    gl.uniform2f(at.fringe, (0.00138 * short) / w, (0.00185 * short) / h)
    gl.uniform1f(at.mid, 1 - MID)
    gl.uniform1f(at.time, clock % 100)
    pass()
  }

  let wide = canvas.clientWidth
  let high = canvas.clientHeight
  new ResizeObserver(() => {
    wide = canvas.clientWidth
    high = canvas.clientHeight
  }).observe(canvas)

  let due = 0
  let before = 0
  // The browser stops asking while the page is out of sight.
  const loop = (now) => {
    requestAnimationFrame(loop)
    // Nor is he drawn while a question or a lesson has the screen.
    if (lost || !wide || !high || now < due - 4) return
    const [phase, power] = AS[state()] ?? AS.ready
    level = loudness(phase)
    const gap = 1000 / framesFor(phase, power, Math.max(level, drive.level))
    // Keep to the beat, but never try to catch up.
    due = Math.max(due + gap, now + gap / 2)
    step(Math.min((now - before) / 1000, 0.1), phase, power)
    before = now
    const dpr = Math.min(devicePixelRatio || 1, MAX_DPR)
    const w = Math.round(wide * dpr)
    const h = Math.round(high * dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    draw()
  }
  requestAnimationFrame(loop)
}
