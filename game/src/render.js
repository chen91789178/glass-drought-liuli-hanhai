// 《琉璃旱海》Glass Drought — hand-written WebGL2 renderer.
// No libraries: terrain with a baked riverbed glow, instanced glass
// crystals, a sail-cart assembled from primitives, light pillars and a
// gradient sky. All colour work is vertex colour plus a few uniforms, so
// the whole frame stays bright, flat and readable like a storybook plate.

import {
  URNS, CLUSTERS, GATE, WORLD_HALF,
  heightAt, nearestRoute, buildCrystals, buildProps, clamp, lerp,
} from './world.js';

// ---------------------------------------------------------------------------
// Minimal 4x4 matrix helpers (column-major, matching WebGL uniform layout).
// ---------------------------------------------------------------------------
export function mat4Identity() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

export function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = s;
    }
  }
  return out;
}

export function mat4Perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

export function mat4LookAt(eye, center, up) {
  const zx = eye[0] - center[0];
  const zy = eye[1] - center[1];
  const zz = eye[2] - center[2];
  const zl = Math.hypot(zx, zy, zz) || 1;
  const z = [zx / zl, zy / zl, zz / zl];
  let x = [
    up[1] * z[2] - up[2] * z[1],
    up[2] * z[0] - up[0] * z[2],
    up[0] * z[1] - up[1] * z[0],
  ];
  const xl = Math.hypot(x[0], x[1], x[2]) || 1;
  x = [x[0] / xl, x[1] / xl, x[2] / xl];
  const y = [
    z[1] * x[2] - z[2] * x[1],
    z[2] * x[0] - z[0] * x[2],
    z[0] * x[1] - z[1] * x[0],
  ];
  const out = mat4Identity();
  out[0] = x[0]; out[1] = y[0]; out[2] = z[0];
  out[4] = x[1]; out[5] = y[1]; out[6] = z[1];
  out[8] = x[2]; out[9] = y[2]; out[10] = z[2];
  out[12] = -(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]);
  out[13] = -(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]);
  out[14] = -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]);
  return out;
}

export function mat4Compose(px, py, pz, rotY, scale, rotX = 0, rotZ = 0) {
  const cy = Math.cos(rotY);
  const sy = Math.sin(rotY);
  const cx = Math.cos(rotX);
  const sx = Math.sin(rotX);
  const cz = Math.cos(rotZ);
  const sz = Math.sin(rotZ);
  // R = Ry * Rx * Rz, uniform scale.
  const m = mat4Identity();
  m[0] = (cy * cz + sy * sx * sz) * scale;
  m[1] = (cx * sz) * scale;
  m[2] = (-sy * cz + cy * sx * sz) * scale;
  m[4] = (-cy * sz + sy * sx * cz) * scale;
  m[5] = (cx * cz) * scale;
  m[6] = (sy * sz + cy * sx * cz) * scale;
  m[8] = (sy * cx) * scale;
  m[9] = (-sx) * scale;
  m[10] = (cy * cx) * scale;
  m[12] = px;
  m[13] = py;
  m[14] = pz;
  return m;
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error('shader compile failed: ' + gl.getShaderInfoLog(shader));
  }
  return shader;
}

function makeProgram(gl, vertexSource, fragmentSource) {
  const program = gl.createProgram();
  gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, vertexSource));
  gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error('program link failed: ' + gl.getProgramInfoLog(program));
  }
  const uniforms = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    uniforms[info.name] = gl.getUniformLocation(program, info.name);
  }
  return { program, uniforms };
}

// ---------------------------------------------------------------------------
// Shaders.
// ---------------------------------------------------------------------------
const SKY_VERT = `#version 300 es
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.9999, 1.0);
}`;

const SKY_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform vec3 uCamDir;
void main() {
  float h = clamp(vUv.y, 0.0, 1.0);
  // Dusk over the drought sea: indigo zenith, teal mid-sky, a molten
  // orange band at the horizon. The drama is the point — flat noon blue
  // made the canyon read as empty desert.
  vec3 horizon = vec3(1.00, 0.62, 0.30);
  vec3 mid = vec3(0.25, 0.65, 0.69);
  vec3 zenith = vec3(0.23, 0.35, 0.63);
  vec3 col = mix(horizon, mid, smoothstep(0.36, 0.58, h));
  col = mix(col, zenith, smoothstep(0.56, 0.88, h));
  // Low sun disc with a wide halo, sitting in the orange band.
  vec2 sun = vec2(0.74, 0.45);
  float d = distance(vUv * vec2(2.67, 1.0), sun * vec2(2.67, 1.0));
  col += vec3(1.0, 0.72, 0.38) * exp(-d * d * 7.0) * 0.55;
  col += vec3(1.0, 0.88, 0.62) * smoothstep(0.085, 0.062, d) * 0.95;
  // Streak clouds catching the sunset, darker against the glow.
  float streak = sin(vUv.y * 46.0 + sin(vUv.x * 9.0) * 1.6) * 0.5 + 0.5;
  float cloudBand = smoothstep(0.40, 0.52, h) * (1.0 - smoothstep(0.66, 0.86, h));
  col = mix(col, vec3(0.32, 0.22, 0.38), streak * cloudBand * 0.28);
  col += vec3(1.0, 0.55, 0.30) * (1.0 - streak) * cloudBand * 0.16;
  // Early stars in the indigo.
  vec2 grid = floor(vUv * vec2(460.0, 180.0));
  float star = fract(sin(dot(grid, vec2(127.1, 311.7))) * 43758.5453);
  float starOn = step(0.996, star) * smoothstep(0.70, 0.94, h);
  col += vec3(0.9, 0.95, 1.0) * starOn * 0.55;
  fragColor = vec4(col, 1.0);
}`;

const TERRAIN_VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aColor;
layout(location=3) in vec2 aRoute; // x: distance to riverbed, y: route t
uniform mat4 uViewProj;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vColor;
out vec2 vRoute;
void main() {
  vWorld = aPos;
  vNormal = aNormal;
  vColor = aColor;
  vRoute = aRoute;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const TERRAIN_FRAG = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vColor;
in vec2 vRoute;
out vec4 fragColor;
uniform vec3 uCamPos;
uniform float uGlowT;
uniform float uTime;
uniform vec4 uUrns[5];      // xz centre, radius, fill 0..1
uniform vec3 uUrnColors[5];

void main() {
  vec3 n = normalize(vNormal);
  vec3 sunDir = normalize(vec3(0.55, 0.85, 0.35));
  float diff = clamp(dot(n, sunDir), 0.0, 1.0);
  vec3 col = vColor * (0.52 + 0.62 * diff);

  // Urn basins: dry warm white until the glaze returns. The fill front
  // sweeps outward from the centre, so a half-awakened urn reads at once.
  for (int i = 0; i < 5; i++) {
    float d = distance(vWorld.xz, uUrns[i].xy);
    float radius = uUrns[i].z;
    float fill = uUrns[i].w;
    if (d < radius * 1.15) {
      float inside = 1.0 - smoothstep(radius * 0.68, radius * 1.02, d);
      vec3 dry = vec3(0.94, 0.88, 0.76);
      float front = (0.22 + fill * 0.88) * radius;
      float glazed = (1.0 - smoothstep(front - 14.0, front + 6.0, d)) * step(0.001, fill);
      vec3 glaze = uUrnColors[i] * (0.75 + 0.45 * diff);
      // Wet sheen near the centre once awake.
      vec3 viewDir = normalize(uCamPos - vWorld);
      vec3 halfDir = normalize(sunDir + viewDir);
      float spec = pow(clamp(dot(n, halfDir), 0.0, 1.0), 42.0) * glazed;
      vec3 basin = mix(dry * (0.55 + 0.55 * diff), glaze, glazed);
      basin += vec3(1.0) * spec * 0.55;
      // Concentric ripple rings in the glaze.
      float ripple = sin(d * 0.55 - uTime * 1.6) * 0.5 + 0.5;
      basin += uUrnColors[i] * ripple * glazed * 0.10;
      col = mix(col, basin, inside);
    }
  }

  // The riverbed: a molten orange band with light flowing along it toward
  // the next urn. Stretches behind the glow frontier burn brightest; the
  // road ahead still glows enough to read as the way on.
  float road = 1.0 - smoothstep(7.0, 13.5, vRoute.x);
  float awake = step(vRoute.y, uGlowT);
  float flow = 0.72 + 0.28 * sin(vRoute.y * 1400.0 - uTime * 7.0);
  vec3 roadCol = mix(vec3(0.96, 0.48, 0.10), vec3(1.05, 0.58, 0.08), awake);
  col = mix(col, roadCol * (0.78 + 0.34 * diff) * flow, road * 0.95);
  float dash = step(0.42, fract(vRoute.y * 430.0 - uTime * 0.3));
  float centre = (1.0 - smoothstep(1.8, 3.8, vRoute.x)) * dash;
  col += vec3(1.0, 0.82, 0.30) * centre * (0.32 + 0.65 * awake);
  float edge = smoothstep(11.0, 13.5, vRoute.x) * (1.0 - smoothstep(13.5, 17.0, vRoute.x));
  col += vec3(0.20, 0.90, 0.85) * edge * (0.35 + 0.45 * awake);

  // Warm dusk haze toward the rim, matching the sky's orange band.
  float dist = distance(uCamPos, vWorld);
  float fog = smoothstep(650.0, 2300.0, dist);
  col = mix(col, vec3(0.92, 0.66, 0.48), fog * 0.5);
  fragColor = vec4(col, 1.0);
}`;

const MESH_VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aColor;
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vColor;
void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  vWorld = world.xyz;
  vNormal = mat3(uModel) * aNormal;
  vColor = aColor;
  gl_Position = uViewProj * world;
}`;

const MESH_FRAG = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vColor;
out vec4 fragColor;
uniform vec3 uCamPos;
uniform float uEmissive;
uniform float uAlpha;
uniform float uFresnel;
uniform vec3 uTint;
void main() {
  vec3 n = normalize(vNormal);
  vec3 sunDir = normalize(vec3(0.55, 0.85, 0.35));
  float diff = clamp(dot(n, sunDir), 0.0, 1.0);
  vec3 col = vColor * uTint * (0.50 + 0.66 * diff);
  col += vColor * uTint * uEmissive;
  if (uFresnel > 0.001) {
    vec3 viewDir = normalize(uCamPos - vWorld);
    float rim = pow(1.0 - abs(dot(n, viewDir)), 2.4);
    col += vec3(0.45, 0.95, 1.0) * rim * uFresnel;
  }
  float dist = distance(uCamPos, vWorld);
  float fog = smoothstep(650.0, 2300.0, dist);
  col = mix(col, vec3(0.92, 0.66, 0.48), fog * 0.5);
  fragColor = vec4(col, uAlpha);
}`;

const CRYSTAL_VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in mat4 aInstance;
layout(location=6) in vec3 aColor;
layout(location=7) in float aGlow;
uniform mat4 uViewProj;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vColor;
out float vGlow;
void main() {
  vec4 world = aInstance * vec4(aPos, 1.0);
  vWorld = world.xyz;
  vNormal = mat3(aInstance) * aNormal;
  vColor = aColor;
  vGlow = aGlow;
  gl_Position = uViewProj * world;
}`;

const CRYSTAL_FRAG = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vColor;
in float vGlow;
out vec4 fragColor;
uniform vec3 uCamPos;
uniform float uTime;
void main() {
  vec3 n = normalize(vNormal);
  vec3 sunDir = normalize(vec3(0.55, 0.85, 0.35));
  float diff = clamp(dot(n, sunDir), 0.0, 1.0);
  vec3 viewDir = normalize(uCamPos - vWorld);
  float rim = pow(1.0 - abs(dot(n, viewDir)), 2.0);
  vec3 col = vColor * (0.48 + 0.72 * diff);
  col += vec3(0.55, 0.95, 1.0) * rim * 0.8;
  float pulse = 0.85 + 0.15 * sin(uTime * 2.2 + vWorld.x * 0.05);
  col += vColor * (0.10 + vGlow * pulse * 0.75);
  float dist = distance(uCamPos, vWorld);
  float fog = smoothstep(650.0, 2300.0, dist);
  col = mix(col, vec3(0.92, 0.66, 0.48), fog * 0.5);
  fragColor = vec4(col, 0.97);
}`;

const GLOW_VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aColor;
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec3 vColor;
out vec3 vLocal;
void main() {
  vColor = aColor;
  vLocal = aPos;
  gl_Position = uViewProj * uModel * vec4(aPos, 1.0);
}`;

const GLOW_FRAG = `#version 300 es
precision highp float;
in vec3 vColor;
in vec3 vLocal;
out vec4 fragColor;
uniform float uAlpha;
uniform float uFadeTop;
uniform vec3 uTint;
void main() {
  float a = uAlpha;
  if (uFadeTop > 0.5) a *= clamp(1.0 - vLocal.y, 0.0, 1.0);
  fragColor = vec4(vColor * uTint, a);
}`;

// ---------------------------------------------------------------------------
// Geometry building. A tiny immediate-mode builder: push transformed
// primitives with flat colours, then upload once. Normals are per-face so
// every facet catches the sun separately — the storybook look.
// ---------------------------------------------------------------------------
class MeshBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.colors = [];
  }

  tri(a, b, c, color) {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    for (const p of [a, b, c]) {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(nx, ny, nz);
      this.colors.push(color[0], color[1], color[2]);
    }
  }

  quad(a, b, c, d, color) {
    this.tri(a, b, c, color);
    this.tri(a, c, d, color);
  }

  // Axis-aligned box centred at (x,y,z) with full extents (w,h,d).
  box(x, y, z, w, h, d, color) {
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const y0 = y - h / 2;
    const y1 = y + h / 2;
    const z0 = z - d / 2;
    const z1 = z + d / 2;
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], color); // top
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0], color); // bottom
    this.quad([x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [x1, y0, z1], color); // front
    this.quad([x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z0], color); // back
    this.quad([x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [x1, y0, z0], color); // right
    this.quad([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], color); // left
  }

  // Triangular prism: ridge along z, apex up. The sail and roof shapes.
  prism(x, y, z, w, h, d, color) {
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const z0 = z - d / 2;
    const z1 = z + d / 2;
    const apexF = [x, y + h, z1];
    const apexB = [x, y + h, z0];
    this.quad([x0, y, z1], apexF, apexB, [x0, y, z0], color);
    this.quad(apexF, [x1, y, z1], [x1, y, z0], apexB, color);
    this.tri([x0, y, z1], [x1, y, z1], apexF, color);
    this.tri([x1, y, z0], [x0, y, z0], apexB, color);
    this.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], color);
  }

  // Vertical cone, apex up, base radius r at height y.
  cone(x, y, z, r, h, color, sides = 9) {
    const apex = [x, y + h, z];
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      const p0 = [x + Math.cos(a0) * r, y, z + Math.sin(a0) * r];
      const p1 = [x + Math.cos(a1) * r, y, z + Math.sin(a1) * r];
      this.tri(p0, p1, apex, color);
      this.tri([x, y, z], p1, p0, color);
    }
  }

  // Flat disc facing up (hat brims, basin centres, contact shadows).
  disc(x, y, z, r, color, sides = 20) {
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      this.tri(
        [x, y, z],
        [x + Math.cos(a1) * r, y, z + Math.sin(a1) * r],
        [x + Math.cos(a0) * r, y, z + Math.sin(a0) * r],
        color,
      );
    }
  }

  // Short cylinder with caps; used for masts, posts and the star-disc head.
  cylinder(x, y, z, r, h, color, sides = 12) {
    const y0 = y - h / 2;
    const y1 = y + h / 2;
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      const c0 = Math.cos(a0) * r;
      const s0 = Math.sin(a0) * r;
      const c1 = Math.cos(a1) * r;
      const s1 = Math.sin(a1) * r;
      this.quad([x + c0, y0, z + s0], [x + c1, y0, z + s1], [x + c1, y1, z + s1], [x + c0, y1, z + s0], color);
      this.tri([x, y1, z], [x + c0, y1, z + s0], [x + c1, y1, z + s1], color);
      this.tri([x, y0, z], [x + c1, y0, z + s1], [x + c0, y0, z + s0], color);
    }
  }

  // Octahedron stretched vertically — a loose rain-seed crystal.
  gem(x, y, z, r, h, color) {
    const top = [x, y + h, z];
    const bot = [x, y - h * 0.55, z];
    const ring = [
      [x + r, y, z], [x, y, z + r], [x - r, y, z], [x, y, z - r],
    ];
    for (let i = 0; i < 4; i++) {
      const p0 = ring[i];
      const p1 = ring[(i + 1) % 4];
      this.tri(p0, p1, top, color);
      this.tri(p1, p0, bot, color);
    }
  }

  build(gl) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const upload = (data, location, size) => {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
    };
    upload(this.positions, 0, 3);
    upload(this.normals, 1, 3);
    upload(this.colors, 2, 3);
    gl.bindVertexArray(null);
    return { vao, count: this.positions.length / 3 };
  }
}

// Crystal instance geometry: a six-sided shard, base buried, tip up.
function crystalGeometry() {
  const b = new MeshBuilder();
  const sides = 6;
  const apex = [0, 1, 0];
  const waistY = 0.32;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const r = i % 2 === 0 ? 0.30 : 0.24;
    const p0 = [Math.cos(a0) * r, waistY, Math.sin(a0) * r];
    const p1 = [Math.cos(a1) * 0.27, waistY, Math.sin(a1) * 0.27];
    const q0 = [Math.cos(a0) * 0.20, -0.25, Math.sin(a0) * 0.20];
    const q1 = [Math.cos(a1) * 0.20, -0.25, Math.sin(a1) * 0.20];
    b.tri(p0, p1, apex, [1, 1, 1]);
    b.quad(q0, q1, p1, p0, [1, 1, 1]);
  }
  return b;
}

// ---------------------------------------------------------------------------
// The sail-cart （帆驮车）: twin teal sleds, a timber crate carrying rain-seed
// crystals, a tall triangular glass sail in sunset bands, and the driver in
// a dark robe with a round gold star-disc hat. Built facing +z.
// ---------------------------------------------------------------------------
function buildCart(seedColor) {
  const b = new MeshBuilder();
  const teal = [0.02, 0.62, 0.60];
  const timber = [0.36, 0.20, 0.10];
  const timberDark = [0.25, 0.14, 0.07];
  const gold = [0.85, 0.62, 0.16];
  const robe = [0.08, 0.10, 0.24];

  // Sled runners, tips curving up at the front.
  for (const side of [-1, 1]) {
    b.box(side * 1.05, 0.22, 0, 0.34, 0.30, 5.6, teal);
    b.box(side * 1.05, 0.52, 2.95, 0.34, 0.30, 1.1, teal);
    b.box(side * 1.05, 0.95, 3.45, 0.30, 0.26, 0.7, teal);
    // Struts up to the deck.
    b.box(side * 1.05, 0.85, 1.7, 0.20, 1.0, 0.20, timberDark);
    b.box(side * 1.05, 0.85, -1.7, 0.20, 1.0, 0.20, timberDark);
  }
  // Deck and crate.
  b.box(0, 1.38, 0, 2.7, 0.22, 5.0, timber);
  b.box(0, 2.05, -1.55, 2.5, 1.15, 2.1, timber);
  b.box(0, 2.68, -1.55, 2.66, 0.16, 2.26, timberDark);
  for (const sx of [-1.18, 1.18]) {
    b.box(sx, 2.05, -1.55, 0.14, 1.2, 2.14, timberDark);
  }
  // Rain-seed crystals riding in the crate, tinted by the current task.
  const seed = seedColor || [0.10, 0.85, 0.75];
  b.gem(-0.7, 3.15, -1.9, 0.42, 0.95, seed);
  b.gem(0.15, 3.35, -1.35, 0.5, 1.2, seed);
  b.gem(0.85, 3.1, -1.95, 0.38, 0.85, seed);
  b.gem(-0.25, 3.05, -2.15, 0.3, 0.7, seed);

  // Mast with a crystal finial.
  b.cylinder(0, 4.6, 0.55, 0.13, 6.6, timberDark, 8);
  b.gem(0, 8.25, 0.55, 0.34, 0.85, [0.05, 0.75, 0.68]);
  // Boom along the sail foot.
  b.box(0, 1.95, -0.6, 0.16, 0.16, 4.6, timberDark);

  // Triangular glass sail in three sunset bands, built as stacked prisms
  // clipped by hand: each band is a thin quad leaning with the mast.
  const sailBands = [
    { y0: 2.0, y1: 4.1, color: [0.92, 0.16, 0.14] },
    { y0: 4.1, y1: 6.0, color: [1.00, 0.52, 0.06] },
    { y0: 6.0, y1: 7.85, color: [0.04, 0.68, 0.62] },
  ];
  // Triangle corners: mast foot, mast head, clew at the stern. Each band is
  // a horizontal slice; the leech runs straight from clew to mast head.
  const sailBack = (y) => -2.6 + ((y - 2.0) / 5.85) * 3.15;
  for (const band of sailBands) {
    const t = 0.09;
    const a = [-t, band.y0, 0.55];
    const c = [-t, band.y1, 0.55];
    const d = [-t, band.y0, sailBack(band.y0)];
    const e = [-t, band.y1, sailBack(band.y1)];
    b.quad(a, d, e, c, band.color);
    const a2 = [t, band.y0, 0.55];
    const c2 = [t, band.y1, 0.55];
    const d2 = [t, band.y0, d[2]];
    const e2 = [t, band.y1, e[2]];
    b.quad(d2, a2, c2, e2, band.color);
    b.quad(d, d2, e2, e, band.color);
  }
  // Sail battens following the shrinking chord.
  for (const y of [3.1, 4.1, 5.05, 6.0, 6.95]) {
    const back = sailBack(y);
    const len = 0.55 - back;
    b.box(0, y, (0.55 + back) / 2, 0.24, 0.09, len, timberDark);
  }

  // Driver: dark robe cone, gold star-disc hat, teal scarf knot.
  b.cone(0.95, 1.5, 1.55, 0.78, 2.5, robe, 10);
  b.cylinder(0.95, 4.35, 1.55, 0.30, 0.55, [0.92, 0.72, 0.55], 10);
  b.disc(0.95, 4.72, 1.55, 0.85, gold, 18);
  b.cylinder(0.95, 4.82, 1.55, 0.42, 0.22, [0.10, 0.08, 0.08], 12);
  b.gem(0.95, 3.55, 2.05, 0.16, 0.34, teal);
  // Tiller arm reaching to the boom.
  b.box(0.55, 2.9, 1.15, 0.14, 0.14, 1.3, timberDark);

  // Pennant string from mast head to the stern post: five glaze-colour
  // flags, the cart's signature at a glance.
  const flagColors = [
    [0.05, 0.72, 0.62], [0.88, 0.16, 0.28], [0.96, 0.62, 0.08],
    [0.48, 0.24, 0.92], [0.58, 0.77, 0.99],
  ];
  b.cylinder(0, 2.2, -2.75, 0.09, 2.6, timberDark, 6);
  for (let i = 0; i < 5; i++) {
    const t = (i + 0.5) / 5;
    const fy = 7.9 + (3.45 - 7.9) * t - Math.sin(t * Math.PI) * 0.55;
    const fz = 0.55 + (-2.75 - 0.55) * t;
    b.tri([0, fy, fz], [0, fy - 0.62, fz - 0.18], [0, fy - 0.1, fz - 0.78], flagColors[i]);
    b.tri([0, fy, fz], [0, fy - 0.1, fz - 0.78], [0, fy - 0.62, fz - 0.18], flagColors[i]);
  }
  // Glowing lanterns on the sled tips, lit like the riverbed.
  b.gem(-1.05, 1.45, 3.45, 0.22, 0.5, [1.0, 0.72, 0.18]);
  b.gem(1.05, 1.45, 3.45, 0.22, 0.5, [1.0, 0.72, 0.18]);

  return b;
}

// The glass gate: two stone posts and a translucent slab that sinks away.
function buildGate() {
  const b = new MeshBuilder();
  const stone = [0.42, 0.34, 0.30];
  const trim = [0.85, 0.62, 0.16];
  for (const side of [-1, 1]) {
    b.box(side * 11, 7, 0, 2.2, 14, 2.2, stone);
    b.box(side * 11, 14.6, 0, 3.0, 1.2, 3.0, trim);
    b.gem(side * 11, 16.2, 0, 0.8, 1.8, [0.10, 0.85, 0.75]);
  }
  b.box(0, 14.2, 0, 24.5, 1.4, 1.6, stone);
  return b;
}

function buildGateSlab() {
  const b = new MeshBuilder();
  b.box(0, 6.4, 0, 19.6, 12.8, 0.5, [0.55, 0.90, 0.95]);
  return b;
}

// Shrubs and stones merged into one static mesh.
function buildPropMesh() {
  const b = new MeshBuilder();
  const shrub = [0.58, 0.52, 0.30];
  const shrubTip = [0.85, 0.70, 0.34];
  const stone = [0.70, 0.55, 0.44];
  for (const p of buildProps()) {
    if (p.kind === 'shrub') {
      b.cone(p.x, p.y - 0.2, p.z, p.scale * 0.85, p.scale * 1.7, shrub, 7);
      b.gem(p.x, p.y + p.scale * 1.75, p.z, p.scale * 0.16, p.scale * 0.4, shrubTip);
    } else {
      b.gem(p.x, p.y + p.scale * 0.3, p.z, p.scale * 0.8, p.scale * 0.55, stone);
    }
  }
  return b;
}

// Flat ring geometry for collection / delivery markers (additive).
function ringGeometry(segments = 48) {
  const positions = [];
  const colors = [];
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const inner = 0.86;
    const quad = [
      [Math.cos(a0) * inner, 0, Math.sin(a0) * inner],
      [Math.cos(a1) * inner, 0, Math.sin(a1) * inner],
      [Math.cos(a1), 0, Math.sin(a1)],
      [Math.cos(a0), 0, Math.sin(a0)],
    ];
    for (const idx of [0, 1, 2, 0, 2, 3]) {
      positions.push(quad[idx][0], quad[idx][1], quad[idx][2]);
      colors.push(1, 1, 1);
    }
  }
  return { positions, colors };
}

// Unit cylinder open at both ends, height 1 centred on origin: light pillars.
function pillarGeometry(segments = 20) {
  const positions = [];
  const colors = [];
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const quad = [
      [Math.cos(a0), 0, Math.sin(a0)],
      [Math.cos(a1), 0, Math.sin(a1)],
      [Math.cos(a1), 1, Math.sin(a1)],
      [Math.cos(a0), 1, Math.sin(a0)],
    ];
    for (const idx of [0, 1, 2, 0, 2, 3]) {
      positions.push(quad[idx][0], quad[idx][1], quad[idx][2]);
      colors.push(1, 1, 1);
    }
  }
  return { positions, colors };
}

// ---------------------------------------------------------------------------
// Terrain mesh. Vertex colours carry the sand/rock painting; the shader adds
// urn glaze and riverbed glow. Route distance/parameter are baked per vertex.
// ---------------------------------------------------------------------------
function buildTerrain(gl) {
  const cells = 220;
  const step = (WORLD_HALF * 2) / cells;
  const vertsPerSide = cells + 1;
  const positions = new Float32Array(vertsPerSide * vertsPerSide * 3);
  const normals = new Float32Array(vertsPerSide * vertsPerSide * 3);
  const colors = new Float32Array(vertsPerSide * vertsPerSide * 3);
  const route = new Float32Array(vertsPerSide * vertsPerSide * 2);
  const heights = new Float32Array(vertsPerSide * vertsPerSide);

  for (let j = 0; j < vertsPerSide; j++) {
    for (let i = 0; i < vertsPerSide; i++) {
      const x = -WORLD_HALF + i * step;
      const z = -WORLD_HALF + j * step;
      heights[j * vertsPerSide + i] = heightAt(x, z);
    }
  }

  const sandLight = [0.98, 0.76, 0.44];
  const sandMid = [0.92, 0.58, 0.28];
  const sandShadow = [0.72, 0.42, 0.24];
  const rock = [0.72, 0.32, 0.20];
  const rockDark = [0.46, 0.22, 0.18];
  const strataCream = [0.96, 0.82, 0.60];
  const strataTeal = [0.16, 0.58, 0.56];

  for (let j = 0; j < vertsPerSide; j++) {
    for (let i = 0; i < vertsPerSide; i++) {
      const idx = j * vertsPerSide + i;
      const x = -WORLD_HALF + i * step;
      const z = -WORLD_HALF + j * step;
      const h = heights[idx];
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = h;
      positions[idx * 3 + 2] = z;

      const hx = heights[j * vertsPerSide + Math.min(cells, i + 1)] - heights[j * vertsPerSide + Math.max(0, i - 1)];
      const hz = heights[Math.min(cells, j + 1) * vertsPerSide + i] - heights[Math.max(0, j - 1) * vertsPerSide + i];
      let nx = -hx / (2 * step);
      let nz = -hz / (2 * step);
      const nl = Math.hypot(nx, 1, nz);
      normals[idx * 3] = nx / nl;
      normals[idx * 3 + 1] = 1 / nl;
      normals[idx * 3 + 2] = nz / nl;
      const slope = Math.hypot(nx, nz);

      // Paint: pale crests, warm mid sand, red rock on steep faces, with a
      // soft large-scale mottling so the dunes never read as one flat fill.
      const mottle = 0.5 + 0.5 * Math.sin(x * 0.006 + Math.sin(z * 0.004) * 2.2);
      let col = [
        lerp(sandMid[0], sandLight[0], mottle),
        lerp(sandMid[1], sandLight[1], mottle),
        lerp(sandMid[2], sandLight[2], mottle),
      ];
      const low = clamp((6 - h) / 30, 0, 1);
      col = col.map((c, k) => lerp(c, sandShadow[k], low * 0.45));
      const rockK = clamp((slope - 0.18) / 0.5, 0, 1);
      col = col.map((c, k) => lerp(c, rock[k], rockK * 0.9));
      // Canyon strata: alternating cream and red bands by height on the
      // steep faces, with a glassy teal seam every few bands — the
      // "glazed cliff" read that sells the canyon.
      if (rockK > 0.25) {
        const band = Math.floor((h + 200) / 20) % 4;
        const bandCol = band === 0 ? strataCream : band === 2 ? strataTeal : rock;
        const bandK = rockK * (band === 2 ? 0.26 : 0.38);
        col = col.map((c, k) => lerp(c, bandCol[k], bandK));
      }
      const highK = clamp((h - 85) / 90, 0, 1);
      col = col.map((c, k) => lerp(c, rockDark[k], highK * 0.45));
      colors[idx * 3] = col[0];
      colors[idx * 3 + 1] = col[1];
      colors[idx * 3 + 2] = col[2];

      const near = nearestRoute(x, z);
      route[idx * 2] = near.dist;
      route[idx * 2 + 1] = near.t;
    }
  }

  const indices = new Uint32Array(cells * cells * 6);
  let w = 0;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * vertsPerSide + i;
      const b = a + 1;
      const c = a + vertsPerSide;
      const d = c + 1;
      indices[w++] = a; indices[w++] = c; indices[w++] = b;
      indices[w++] = b; indices[w++] = c; indices[w++] = d;
    }
  }

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const upload = (data, location, size) => {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
  };
  upload(positions, 0, 3);
  upload(normals, 1, 3);
  upload(colors, 2, 3);
  upload(route, 3, 2);
  const indexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { vao, count: indices.length };
}

function uploadGlowGeometry(gl, geometry) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const upload = (data, location, size) => {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
  };
  upload(geometry.positions, 0, 3);
  upload(geometry.colors, 1, 3);
  gl.bindVertexArray(null);
  return { vao, count: geometry.positions.length / 3 };
}

// ---------------------------------------------------------------------------
// Renderer. Owns every GPU resource; main.js feeds it a plain state object.
// ---------------------------------------------------------------------------
export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true });
    if (!gl) throw new Error('WebGL2 is not available in this browser');
    this.gl = gl;
    this.canvas = canvas;

    this.skyProgram = makeProgram(gl, SKY_VERT, SKY_FRAG);
    this.terrainProgram = makeProgram(gl, TERRAIN_VERT, TERRAIN_FRAG);
    this.meshProgram = makeProgram(gl, MESH_VERT, MESH_FRAG);
    this.crystalProgram = makeProgram(gl, CRYSTAL_VERT, CRYSTAL_FRAG);
    this.glowProgram = makeProgram(gl, GLOW_VERT, GLOW_FRAG);

    // Fullscreen triangle for the sky.
    const skyVao = gl.createVertexArray();
    gl.bindVertexArray(skyVao);
    const skyBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, skyBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.skyVao = skyVao;

    this.terrain = buildTerrain(gl);
    this.props = buildPropMesh().build(gl);
    this.gate = buildGate().build(gl);
    this.gateSlab = buildGateSlab().build(gl);
    this.ring = uploadGlowGeometry(gl, ringGeometry());
    this.pillar = uploadGlowGeometry(gl, pillarGeometry());

    // Contact shadow disc, drawn under the cart with plain alpha.
    const shadowBuilder = new MeshBuilder();
    shadowBuilder.disc(0, 0, 0, 1, [0.16, 0.10, 0.05], 24);
    this.shadow = shadowBuilder.build(gl);

    // One small gem reused for every sparkle mote (ambient drift around the
    // objective, collect/deliver bursts, speed dust behind the sleds).
    const moteBuilder = new MeshBuilder();
    moteBuilder.gem(0, 0, 0, 0.5, 1.0, [1, 1, 1]);
    this.mote = moteBuilder.build(gl);

    this.cartMeshes = new Map();
    this.crystals = buildCrystals();
    this.setupCrystalInstances();

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  cartMesh(seedColor) {
    const key = seedColor ? seedColor.map((v) => v.toFixed(2)).join(',') : 'none';
    if (!this.cartMeshes.has(key)) {
      this.cartMeshes.set(key, buildCart(seedColor).build(this.gl));
    }
    return this.cartMeshes.get(key);
  }

  setupCrystalInstances() {
    const gl = this.gl;
    const geometry = crystalGeometry();
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const upload = (data, location, size) => {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
    };
    upload(geometry.positions, 0, 3);
    upload(geometry.normals, 1, 3);

    const count = this.crystals.length;
    const matrices = new Float32Array(count * 16);
    const colors = new Float32Array(count * 3);
    this.crystalGlow = new Float32Array(count);
    this.crystals.forEach((c, i) => {
      const m = mat4Compose(c.x, c.y, c.z, c.rot, c.scale, c.tilt, c.tilt * 0.6);
      matrices.set(m, i * 16);
      colors[i * 3] = c.color[0];
      colors[i * 3 + 1] = c.color[1];
      colors[i * 3 + 2] = c.color[2];
    });
    const matrixBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, matrixBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, matrices, gl.STATIC_DRAW);
    for (let col = 0; col < 4; col++) {
      gl.enableVertexAttribArray(2 + col);
      gl.vertexAttribPointer(2 + col, 4, gl.FLOAT, false, 64, col * 16);
      gl.vertexAttribDivisor(2 + col, 1);
    }
    const colorBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, colors, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(6, 1);

    this.glowBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.crystalGlow, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(7);
    gl.vertexAttribPointer(7, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(7, 1);

    gl.bindVertexArray(null);
    this.crystalVao = vao;
    this.crystalVertexCount = geometry.positions.length / 3;
    this.crystalCount = count;
  }

  // Glow levels follow game state: the active cluster breathes, awakened
  // urn pillars burn steady, everything else stays quiet glass.
  updateCrystalGlow(state) {
    let changed = false;
    this.crystals.forEach((c, i) => {
      let glow = 0.06;
      if (c.cluster >= 0 && state.phase === 'collect' && c.cluster === state.urnIndex) glow = 0.85;
      if (c.cluster >= 0 && state.collected[c.cluster]) glow = 0.25;
      if (c.urn !== undefined && state.urnFill[c.urn] > 0.9) glow = 0.8;
      if (Math.abs(glow - this.crystalGlow[i]) > 0.001) {
        this.crystalGlow[i] = glow;
        changed = true;
      }
    });
    if (changed) {
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.crystalGlow);
    }
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(this.canvas.clientWidth * dpr);
    const h = Math.floor(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    return this.canvas.width / Math.max(1, this.canvas.height);
  }

  drawMesh(mesh, model, viewProj, camPos, options = {}) {
    const gl = this.gl;
    const { program, uniforms } = this.meshProgram;
    gl.useProgram(program);
    gl.uniformMatrix4fv(uniforms.uViewProj, false, viewProj);
    gl.uniformMatrix4fv(uniforms.uModel, false, model);
    gl.uniform3fv(uniforms.uCamPos, camPos);
    gl.uniform1f(uniforms.uEmissive, options.emissive || 0);
    gl.uniform1f(uniforms.uAlpha, options.alpha === undefined ? 1 : options.alpha);
    gl.uniform1f(uniforms.uFresnel, options.fresnel || 0);
    gl.uniform3fv(uniforms.uTint, options.tint || [1, 1, 1]);
    gl.bindVertexArray(mesh.vao);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    gl.bindVertexArray(null);
  }

  render(state) {
    const gl = this.gl;
    const aspect = this.resize();
    const cam = state.camera;
    const view = mat4LookAt(cam.eye, cam.target, [0, 1, 0]);
    const proj = mat4Perspective(cam.fov, aspect, 0.5, 4200);
    const viewProj = mat4Multiply(proj, view);

    gl.clearColor(0.62, 0.78, 0.88, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // Sky first, depth write off.
    gl.depthMask(false);
    gl.useProgram(this.skyProgram.program);
    gl.bindVertexArray(this.skyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.depthMask(true);

    // Terrain.
    {
      const { program, uniforms } = this.terrainProgram;
      gl.useProgram(program);
      gl.uniformMatrix4fv(uniforms.uViewProj, false, viewProj);
      gl.uniform3fv(uniforms.uCamPos, cam.eye);
      gl.uniform1f(uniforms.uGlowT, state.glowT);
      gl.uniform1f(uniforms.uTime, state.time);
      const urnData = new Float32Array(20);
      const urnColors = new Float32Array(15);
      URNS.forEach((u, i) => {
        urnData[i * 4] = u.x;
        urnData[i * 4 + 1] = u.z;
        urnData[i * 4 + 2] = u.radius;
        urnData[i * 4 + 3] = state.urnFill[i];
        urnColors[i * 3] = u.color[0];
        urnColors[i * 3 + 1] = u.color[1];
        urnColors[i * 3 + 2] = u.color[2];
      });
      gl.uniform4fv(uniforms['uUrns[0]'], urnData);
      gl.uniform3fv(uniforms['uUrnColors[0]'], urnColors);
      gl.bindVertexArray(this.terrain.vao);
      gl.drawElements(gl.TRIANGLES, this.terrain.count, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);
    }

    // Props and gate frame.
    this.drawMesh(this.props, mat4Identity(), viewProj, cam.eye);
    const gateY = heightAt(GATE.x, GATE.z);
    this.drawMesh(
      this.gate,
      mat4Compose(GATE.x, gateY - 0.5, GATE.z, GATE.heading, 1.4),
      viewProj, cam.eye,
    );
    if (state.gateSink < 0.98) {
      gl.depthMask(false);
      this.drawMesh(
        this.gateSlab,
        mat4Compose(GATE.x, gateY - 0.5 - state.gateSink * 18, GATE.z, GATE.heading, 1.4),
        viewProj, cam.eye, { alpha: 0.34, emissive: 0.25, fresnel: 1.1 },
      );
      gl.depthMask(true);
    }

    // Crystals, instanced.
    this.updateCrystalGlow(state);
    {
      const { program, uniforms } = this.crystalProgram;
      gl.useProgram(program);
      gl.uniformMatrix4fv(uniforms.uViewProj, false, viewProj);
      gl.uniform3fv(uniforms.uCamPos, cam.eye);
      gl.uniform1f(uniforms.uTime, state.time);
      gl.bindVertexArray(this.crystalVao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, this.crystalVertexCount, this.crystalCount);
      gl.bindVertexArray(null);
    }

    // Cart with a soft contact shadow so it never floats.
    const cart = state.cart;
    gl.depthMask(false);
    this.drawMesh(
      this.shadow,
      mat4Compose(cart.x, heightAt(cart.x, cart.z) + 0.18, cart.z, cart.heading, 6.2),
      viewProj, cam.eye, { alpha: 0.34 },
    );
    gl.depthMask(true);
    const seedColor = state.carrying ? URNS[state.urnIndex].color : null;
    this.drawMesh(
      this.cartMesh(seedColor),
      mat4Compose(cart.x, cart.y, cart.z, cart.heading, 1.95, cart.pitch, cart.roll),
      viewProj, cam.eye, { emissive: 0.24 },
    );

    // Additive light pillars and marker rings. The current objective always
    // carries a fat pillar, so the goal reads from anywhere in the canyon.
    gl.depthMask(false);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    URNS.forEach((u, i) => {
      const fill = state.urnFill[i];
      const isTarget = state.phase === 'deliver' && state.urnIndex === i;
      if (fill <= 0.02 && !isTarget) return;
      const baseY = heightAt(u.x, u.z);
      const height = 130 + fill * 190;
      const radius = 6 + fill * 7.5 + (isTarget ? 3.5 : 0);
      const alpha = 0.13 + fill * 0.22 + (isTarget ? 0.14 : 0);
      this.drawPillar(u.x, baseY, u.z, radius, height, u.color, alpha, viewProj);
      this.drawPillar(u.x, baseY, u.z, radius * 0.38, height, [1, 1, 1], alpha * 0.45, viewProj);
    });
    CLUSTERS.forEach((c, i) => {
      if (state.collected[i]) return;
      const active = state.phase === 'collect' && state.urnIndex === i;
      const baseY = heightAt(c.x, c.z);
      this.drawPillar(c.x, baseY, c.z, active ? 3.6 : 2.2, active ? 120 : 60, c.color, active ? 0.30 : 0.12, viewProj);
      if (active) {
        this.drawPillar(c.x, baseY, c.z, 1.6, 120, [1, 1, 1], 0.20, viewProj);
        const pulse = 1 + Math.sin(state.time * 2.4) * 0.08;
        this.drawRing(c.x, baseY + 0.6, c.z, 32 * pulse, c.color, 0.55, viewProj);
        this.drawRing(c.x, baseY + 0.7, c.z, 22 * pulse, c.color, 0.42, viewProj);
      }
    });
    if (state.phase === 'deliver') {
      const u = URNS[state.urnIndex];
      const baseY = heightAt(u.x, u.z);
      const pulse = 1 + Math.sin(state.time * 2.4) * 0.06;
      this.drawRing(u.x, baseY + 0.8, u.z, 50 * pulse, u.color, 0.9, viewProj);
      this.drawRing(u.x, baseY + 0.9, u.z, 37 * pulse, u.color, 0.7, viewProj);
    }

    // Sparkle motes: a slow orbit around the objective, a burst when a seed
    // is collected or delivered, and dust kicked up behind the sleds.
    const objective = state.phase === 'collect'
      ? CLUSTERS[state.urnIndex]
      : URNS[state.urnIndex];
    if (!state.settled && objective) {
      const oy = heightAt(objective.x, objective.z);
      const tint = state.phase === 'collect'
        ? CLUSTERS[state.urnIndex].color
        : URNS[state.urnIndex].color;
      for (let i = 0; i < 34; i++) {
        const seedA = i * 2.39996;
        const orbitR = 9 + (i % 7) * 3.4;
        const ang = seedA + state.time * (0.35 + (i % 5) * 0.07);
        const rise = ((state.time * 2.6 + i * 1.37) % 17);
        const mx = objective.x + Math.cos(ang) * orbitR;
        const mz = objective.z + Math.sin(ang) * orbitR;
        const scale = 0.55 + (i % 4) * 0.3;
        this.drawMote(mx, oy + 1.5 + rise, mz, scale, tint, 0.75, viewProj, cam.eye);
      }
    }
    if (state.burst) {
      const age = state.time - state.burst.t0;
      if (age >= 0 && age < 2.6) {
        const b = state.burst;
        const by = heightAt(b.x, b.z);
        const fade = 1 - age / 2.6;
        this.drawRing(b.x, by + 1 + age * 3, b.z, 8 + age * 30, b.color, 0.9 * fade, viewProj);
        this.drawRing(b.x, by + 1.4 + age * 3, b.z, 5 + age * 20, [1, 1, 1], 0.7 * fade, viewProj);
        for (let i = 0; i < 42; i++) {
          const ang = i * 2.39996;
          const speed = 7 + (i % 9) * 2.1;
          const mx = b.x + Math.cos(ang) * speed * age;
          const mz = b.z + Math.sin(ang) * speed * age;
          const my = by + 2 + age * (9 + (i % 6) * 2.4) - age * age * 4.5;
          this.drawMote(mx, my, mz, 0.8 + (i % 3) * 0.35, b.color, fade, viewProj, cam.eye);
        }
      }
    }
    if (Math.abs(cart.speed) > 5) {
      const dust = clamp((Math.abs(cart.speed) - 5) / 17, 0, 1);
      for (let i = 0; i < 22; i++) {
        const back = 4 + ((state.time * 9 + i * 1.93) % 15);
        const spread = Math.sin(i * 12.9898) * back * 0.22;
        const mx = cart.x - Math.sin(cart.heading) * back + Math.cos(cart.heading) * spread;
        const mz = cart.z - Math.cos(cart.heading) * back - Math.sin(cart.heading) * spread;
        const my = heightAt(mx, mz) + 0.7 + back * 0.16;
        this.drawMote(mx, my, mz, 0.45 + back * 0.05, [0.98, 0.72, 0.38], 0.22 * dust, viewProj, cam.eye);
      }
    }
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(true);
  }

  drawPillar(x, y, z, radius, height, color, alpha, viewProj) {
    const gl = this.gl;
    const { program, uniforms } = this.glowProgram;
    gl.useProgram(program);
    gl.uniformMatrix4fv(uniforms.uViewProj, false, viewProj);
    const model = mat4Compose(x, y, z, 0, 1);
    model[0] = radius;
    model[5] = height;
    model[10] = radius;
    gl.uniformMatrix4fv(uniforms.uModel, false, model);
    gl.uniform1f(uniforms.uAlpha, alpha);
    gl.uniform1f(uniforms.uFadeTop, 1);
    gl.uniform3fv(uniforms.uTint, color);
    gl.bindVertexArray(this.pillar.vao);
    gl.drawArrays(gl.TRIANGLES, 0, this.pillar.count);
    gl.bindVertexArray(null);
  }

  drawRing(x, y, z, radius, color, alpha, viewProj) {
    const gl = this.gl;
    const { program, uniforms } = this.glowProgram;
    gl.useProgram(program);
    gl.uniformMatrix4fv(uniforms.uViewProj, false, viewProj);
    gl.uniformMatrix4fv(uniforms.uModel, false, mat4Compose(x, y, z, 0, radius));
    gl.uniform1f(uniforms.uAlpha, alpha);
    gl.uniform1f(uniforms.uFadeTop, 0);
    gl.uniform3fv(uniforms.uTint, color);
    gl.bindVertexArray(this.ring.vao);
    gl.drawArrays(gl.TRIANGLES, 0, this.ring.count);
    gl.bindVertexArray(null);
  }

  drawMote(x, y, z, scale, color, alpha, viewProj, camPos) {
    this.drawMesh(
      this.mote,
      mat4Compose(x, y, z, x * 0.37 + z * 0.21, scale),
      viewProj, camPos, { alpha, emissive: 0.9, tint: color },
    );
  }
}
