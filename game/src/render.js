// render.js — hand-written WebGL2 renderer: no library, no network, deterministic.
// Terrain / RiverRoad ribbons / landmarks / basins / gate / sky builders live here.
// One shader for everything — vertex colour, sun diffuse, a fresnel rim that
// makes steep glass cliffs glow cyan/warm at grazing angles, and warm fog.
import {
  GRID, OASES, GEODES, GATE, buildHeightGrid, groundHeight,
  sampleSpline, RIVER_MAIN, RIVER_CHI, RIVER_MOON, distanceToRiver, makeRng, fbm,
} from './world.js';

const VERT = `#version 300 es
layout(location=0) in vec3 pos;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 color;
uniform mat4 mvp;
uniform vec3 camPos;
out vec3 vNormal; out vec4 vColor; out vec3 vWorld;
void main() {
  vNormal = normal; vColor = color; vWorld = pos;
  gl_Position = mvp * vec4(pos, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec3 vNormal; in vec4 vColor; in vec3 vWorld;
uniform vec3 camPos;
uniform float glow; // 1 for emissive ribbons/crystals: skip diffuse shading
out vec4 outColor;
// Procedural detail (no texture files): value-noise grain, strata lines and
// glass glints, all faded out with distance so panoramas stay clean.
float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x),
             mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(camPos - vWorld);
  if (dot(N, V) < 0.0) N = -N;
  vec3 sun = normalize(vec3(-0.45, 0.8, 0.35));
  float diff = max(dot(N, sun), 0.0);
  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  float steep = 1.0 - clamp(N.y, 0.0, 1.0);
  vec3 col = vColor.rgb * (0.46 + 0.74 * diff);
  float camDist = length(camPos - vWorld);
  if (glow < 0.5) {
    // Continuous horizontal strata on sloping rock: a smooth sine blend by
    // height, warped only by low-frequency noise. No per-cell steps, no
    // high-frequency grain — those read as jagged patches in thumbnails.
    float warp = vnoise(vWorld.xz * 0.012) * 15.0 + vnoise(vWorld.xz * 0.045) * 3.5;
    float strata = 0.5 + 0.5 * sin((vWorld.y + warp) * 0.30);
    strata = smoothstep(0.25, 0.75, strata);
    col *= 1.0 + (strata - 0.5) * 0.07 * smoothstep(0.18, 0.55, steep);
    // Sand-field tint drift lives in the vertex colours already; a second
    // per-pixel noise here only cost fill rate on low-end GPUs.
  }
  // Glass cliffs: teal body, near-white fresnel edge (pow3).
  col = mix(col, vec3(0.42, 0.82, 0.84), fres * steep * 0.30);
  col = mix(col, vec3(0.75, 0.98, 1.0), fres * fres * steep * 0.68);
  col = mix(col, vColor.rgb * 1.10, glow * 0.85);
  col += fres * glow * 0.28;
  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(luma), col, 1.14);
  col = (col - 0.5) * 1.05 + 0.5;
  // Atmospheric perspective: distant ranges melt toward warm horizon haze,
  // in two stages so far mountains form paler silhouette layers.
  float fog1 = smoothstep(520.0, 1900.0, camDist);
  float fog2 = smoothstep(1500.0, 3400.0, camDist);
  col = mix(col, vec3(0.75, 0.66, 0.60), fog1 * 0.34);
  col = mix(col, vec3(0.84, 0.76, 0.66), fog2 * 0.42);
  outColor = vec4(clamp(col, 0.0, 1.0), vColor.a);
}`;

// ---- tiny matrix helpers ---------------------------------------------------
export function perspective(fovDeg, aspect, near, far) {
  const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0, 0, f, 0, 0,
    0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0,
  ]);
}
export function lookAt(eye, target, up = [0, 1, 0]) {
  const z = norm3(sub3(eye, target));
  const x = norm3(cross3(up, z));
  const y = cross3(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
    -dot3(x, eye), -dot3(y, eye), -dot3(z, eye), 1,
  ]);
}
export function multiply(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1]
      + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm3 = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// ---- geometry builder ------------------------------------------------------
// Accumulates triangles as pos(3) normal(3) colour(4); flat shading by design,
// which keeps the big clean colour blocks the screenshots are judged on.
export class MeshBuilder {
  // Preallocated Float32Array (growable): the 4 m terrain is ~1.6M vertices,
  // which as a plain JS number array would spike memory and build time.
  constructor(capacityFloats = 8192) {
    this.buf = new Float32Array(capacityFloats);
    this.len = 0;
    this.transform = null;
  }
  get data() { return this.buf.subarray(0, this.len); }
  clear() { this.len = 0; }
  raw(x, y, z, nx, ny, nz, r, g, b, a) {
    if (this.len + 10 > this.buf.length) {
      const next = new Float32Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    const d = this.buf, i = this.len;
    d[i] = x; d[i + 1] = y; d[i + 2] = z;
    d[i + 3] = nx; d[i + 4] = ny; d[i + 5] = nz;
    d[i + 6] = r; d[i + 7] = g; d[i + 8] = b; d[i + 9] = a;
    this.len += 10;
  }
  tri(a, b, c, color, alpha = 1) {
    if (this.transform) {
      const { x, y, z, scale } = this.transform;
      const map = (p) => [x + (p[0] - x) * scale, y + (p[1] - y) * scale, z + (p[2] - z) * scale];
      a = map(a); b = map(b); c = map(c);
    }
    const n = norm3(cross3(sub3(c, a), sub3(b, a))); // winding here is CW from above
    for (const p of [a, b, c]) this.raw(p[0], p[1], p[2], n[0], n[1], n[2], color[0], color[1], color[2], alpha);
  }
  quad(a, b, c, d, color, alpha = 1) { this.tri(a, b, c, color, alpha); this.tri(a, c, d, color, alpha); }
  // Triangle with per-vertex normals/colours: interpolation across the face
  // is what removes the jagged colour patches flat per-cell shading caused.
  triSmooth(verts) { // verts: [[pos, normal, color, alpha], x3]
    for (const [p, n, col, a] of verts) this.raw(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2], a ?? 1);
  }
  quadSmooth(a, b, c, d) { this.triSmooth([a, b, c]); this.triSmooth([a, c, d]); }
  // Soft-edged ellipse (contact shadow): concentric fans, alpha fading out.
  ellipse(x, y, z, rx, rz, yaw, color, alpha = 0.4, segments = 28) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const pt = (a, r) => [x + (Math.cos(a) * rx * r) * c - (Math.sin(a) * rz * r) * s,
      y, z + (Math.cos(a) * rx * r) * s + (Math.sin(a) * rz * r) * c];
    const rings = [[0, alpha], [0.55, alpha * 0.82], [0.82, alpha * 0.42], [1, 0]];
    for (let k = 0; k < rings.length - 1; k++) {
      const [r0, a0] = rings[k], [r1, a1] = rings[k + 1];
      for (let i = 0; i < segments; i++) {
        const t0 = (i / segments) * Math.PI * 2, t1 = ((i + 1) / segments) * Math.PI * 2;
        const v = (t, r, a) => [pt(t, r), [0, 1, 0], color, a];
        if (r0 === 0) this.triSmooth([v(t0, 0, a0), v(t1, r1, a1), v(t0, r1, a1)]);
        else this.quadSmooth(v(t0, r0, a0), v(t1, r0, a0), v(t1, r1, a1), v(t0, r1, a1));
      }
    }
  }
  // Axis-aligned box centred at (x,y,z), rotated by yaw around Y.
  box(x, y, z, sx, sy, sz, color, yaw = 0, alpha = 1) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const corner = (dx, dy, dz) => [x + dx * c + dz * s, y + dy, z - dx * s + dz * c];
    const [x0, x1, y0, y1, z0, z1] = [-sx / 2, sx / 2, -sy / 2, sy / 2, -sz / 2, sz / 2];
    const v = {
      a: corner(x0, y0, z0), b: corner(x1, y0, z0), c: corner(x1, y1, z0), d: corner(x0, y1, z0),
      e: corner(x0, y0, z1), f: corner(x1, y0, z1), g: corner(x1, y1, z1), h: corner(x0, y1, z1),
    };
    const shade = (k) => [color[0] * k, color[1] * k, color[2] * k];
    this.quad(v.d, v.c, v.g, v.h, shade(1.08), alpha); // top
    this.quad(v.a, v.e, v.f, v.b, shade(0.55), alpha); // bottom
    this.quad(v.e, v.h, v.g, v.f, shade(0.92), alpha);
    this.quad(v.b, v.c, v.d, v.a, shade(0.8), alpha);
    this.quad(v.f, v.g, v.c, v.b, shade(0.86), alpha);
    this.quad(v.a, v.d, v.h, v.e, shade(0.74), alpha);
  }
  cone(x, y, z, radius, height, color, sides = 7, alpha = 1, leanX = 0, leanZ = 0, scaleX = 1, rot = 0) {
    const apex = [x + leanX, y + height, z + leanZ];
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const basePt = (a) => {
      const ex = Math.cos(a) * radius * scaleX, ez = Math.sin(a) * radius;
      return [x + ex * cr - ez * sr, y, z + ex * sr + ez * cr];
    };
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2, a1 = ((i + 1) / sides) * Math.PI * 2;
      const p0 = basePt(a0);
      const p1 = basePt(a1);
      const k = 0.82 + 0.3 * ((i % 2) ? 1 : 0.35);
      this.tri(p0, p1, apex, [color[0] * k, color[1] * k, color[2] * k], alpha);
    }
  }
  // Elongated octahedron: the crystal shape. Leans by (tiltX, tiltZ).
  crystal(x, y, z, radius, height, color, tiltX = 0, tiltZ = 0, alpha = 1) {
    const top = [x + tiltX * height, y + height, z + tiltZ * height];
    const bottom = [x, y - height * 0.22, z];
    const ring = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.4;
      ring.push([x + Math.cos(a) * radius, y + height * 0.32, z + Math.sin(a) * radius]);
    }
    for (let i = 0; i < 6; i++) {
      const p0 = ring[i], p1 = ring[(i + 1) % 6];
      // Hard facet alternation: adjacent crystal faces must read as cut glass,
      // not one soft blob. Little whitening — hue stays saturated.
      const k = i % 2 ? 1.28 : 0.58;
      const col = [Math.min(1, color[0] * k + 0.03), Math.min(1, color[1] * k + 0.03), Math.min(1, color[2] * k + 0.03)];
      this.tri(p0, p1, top, col, alpha);
      this.tri(p1, p0, bottom, [color[0] * 0.45, color[1] * 0.45, color[2] * 0.45], alpha);
    }
  }
  // Smooth light pillar: 16-segment tapered cylinder, per-vertex alpha
  // fading upward to zero — no hard crystal棱线, no waist fold, no flat
  // cut where it leaves the frame.
  pillar(x, y, z, rBottom, rTop, height, color, alphaBottom = 0.34) {
    const seg = 16, rows = [[0, rBottom, alphaBottom], [0.45, rBottom * 0.72 + rTop * 0.28, alphaBottom * 0.42],
      [0.78, rBottom * 0.3 + rTop * 0.7, alphaBottom * 0.14], [1, rTop, 0]];
    const vert = (a, [t, r, alpha]) => {
      const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      return [[px, y + height * t, pz], [Math.cos(a), 0.25, Math.sin(a)], color, alpha];
    };
    for (let k = 0; k < rows.length - 1; k++) {
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        this.quadSmooth(vert(a0, rows[k]), vert(a1, rows[k]), vert(a1, rows[k + 1]), vert(a0, rows[k + 1]));
      }
    }
  }
  disc(x, y, z, radius, colorFn, segments = 40, alpha = 1) {
    const centre = [x, y, z];
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2, a1 = ((i + 1) / segments) * Math.PI * 2;
      const p0 = [x + Math.cos(a0) * radius, y, z + Math.sin(a0) * radius];
      const p1 = [x + Math.cos(a1) * radius, y, z + Math.sin(a1) * radius];
      this.tri(centre, p1, p0, colorFn((a0 + a1) / 2, 1), alpha);
    }
  }
  ring(x, y, z, rInner, rOuter, color, segments = 40, alpha = 1) {
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2, a1 = ((i + 1) / segments) * Math.PI * 2;
      const p = (a, r) => [x + Math.cos(a) * r, y, z + Math.sin(a) * r];
      this.quad(p(a0, rInner), p(a0, rOuter), p(a1, rOuter), p(a1, rInner), color, alpha);
    }
  }
  get count() { return this.len / 10; }
  // Indexed path for the terrain grid: each grid vertex stored once
  // (263k vertices + indices instead of 1.57M duplicated corners).
  vertex(p, n, col, a = 1) {
    const index = this.count;
    this.raw(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2], a);
    return index;
  }
  triIndexed(a, b, c) {
    if (!this.index) this.index = [];
    this.index.push(a, b, c);
  }
}

// ---- static world geometry -------------------------------------------------
// Review palette (2026-12-24): sand #DFC295-#E6CEA4 matte, rock strata
// #9A563C-#6E3A2D, dry urn warm bone #F0E9DC. Terrain colour is a continuous
// function of position/height/slope evaluated per VERTEX and interpolated,
// so boundaries blend instead of stair-stepping triangle by triangle.
const hex = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const SAND = hex('#DFC295'), SAND_LIGHT = hex('#E6CEA4');
const ROCK = hex('#9A563C'), ROCK_DEEP = hex('#6E3A2D'), ROCK_MID = hex('#8F4F36');
const BONE = hex('#F0E9DC');
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const sstep = (a, b, t) => { const u = Math.min(1, Math.max(0, (t - a) / (b - a))); return u * u * (3 - 2 * u); };

export function buildTerrain() {
  const heights = buildHeightGrid();
  const n = GRID.n, step = GRID.step, min = GRID.min;
  const mb = new MeshBuilder(2_800_000);
  const at = (ix, iz) => heights[Math.min(n - 1, Math.max(0, iz)) * n + Math.min(n - 1, Math.max(0, ix))];
  // Per-vertex colour + smooth normal, computed once per grid vertex.
  const vcol = new Float32Array(n * n * 3);
  const vnrm = new Float32Array(n * n * 3);
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const x = min + ix * step, z = min + iz * step, h = at(ix, iz);
      const gx = (at(ix + 1, iz) - at(ix - 1, iz)) / (2 * step);
      const gz = (at(ix, iz + 1) - at(ix, iz - 1)) / (2 * step);
      const slope = Math.hypot(gx, gz);
      const inv = 1 / Math.hypot(gx, 1, gz);
      const vi = (iz * n + ix) * 3;
      vnrm[vi] = -gx * inv; vnrm[vi + 1] = inv; vnrm[vi + 2] = -gz * inv;
      // Sand field with low-frequency drift, blending to rock by slope.
      const drift = fbm(x / 420 + 71, z / 420 + 5);
      let col = mix3(SAND, SAND_LIGHT, drift);
      // Gentler slope blend: steep thresholding painted big brown stains
      // across the violet-geode flats in the picking frame.
      const rockT = sstep(0.32, 0.80, slope);
      // Horizontal strata: smooth sine by height, low-freq warped.
      const strata = 0.5 + 0.5 * Math.sin((h + fbm(x / 160, z / 160) * 9) * 0.42);
      const rock = mix3(ROCK_DEEP, ROCK, 0.45 + strata * 0.40);
      col = mix3(col, mix3(ROCK_MID, rock, rockT), rockT);
      // High ground pales toward the sky haze; low river flats stay warm.
      // Warm desert tint, not pale grey: the north rim read as a washed-out
      // polygon wall against the sand in the real-GPU panorama check.
      col = mix3(col, [0.76, 0.59, 0.45], sstep(95, 190, h) * 0.30);
      // Dry urn basins: bone colour feathered by distance to urn centre.
      for (const o of OASES) {
        const d = Math.hypot(x - o.x, z - o.z);
        const t = 1 - sstep(o.radius * 0.82, o.radius * 1.12, d);
        if (t > 0) col = mix3(col, BONE, t * 0.92);
      }
      vcol[vi] = col[0]; vcol[vi + 1] = col[1]; vcol[vi + 2] = col[2];
    }
  }
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const vi = (iz * n + ix) * 3;
      mb.vertex([min + ix * step, at(ix, iz), min + iz * step],
        [vnrm[vi], vnrm[vi + 1], vnrm[vi + 2]], [vcol[vi], vcol[vi + 1], vcol[vi + 2]]);
    }
  }
  for (let iz = 0; iz < n - 1; iz++) {
    for (let ix = 0; ix < n - 1; ix++) {
      const a = iz * n + ix, b = a + 1, c = a + n + 1, d = a + n;
      mb.triIndexed(a, b, c);
      mb.triIndexed(a, c, d);
    }
  }
  return mb;
}

// The glowing riverbed: a feathered ribbon (alpha + colour gradient across
// its width) so edges melt into the sand instead of a hard yellow band,
// with a dashed bright centre line flowing toward the next urn.
export function buildRiver() {
  const core = new MeshBuilder();
  const halo = new MeshBuilder();
  // Cross-section stops: [offset fraction, colour, alpha]
  const section = [
    [-1, [1, 0.55, 0.12], 0], [-0.62, [0.92, 0.42, 0.05], 0.55],
    [-0.30, [0.90, 0.36, 0.02], 0.95], [0, [1, 0.58, 0.08], 1],
    [0.30, [0.90, 0.36, 0.02], 0.95], [0.62, [0.92, 0.42, 0.05], 0.55],
    [1, [1, 0.55, 0.12], 0],
  ];
  const ribbon = (mb, points, width, lift) => {
    const samples = sampleSpline(points, 10);
    const rows = samples.map(([x, z], i) => {
      const [nx, nz] = samples[Math.min(samples.length - 1, i + 1)];
      const [px0, pz0] = samples[Math.max(0, i - 1)];
      let dx = nx - px0, dz = nz - pz0;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len; dz /= len;
      return section.map(([f, col, a]) => {
        const ox = -dz * f * width / 2, oz = dx * f * width / 2;
        return [[x + ox, groundHeight(x + ox, z + oz) + lift, z + oz], [0, 1, 0], col, a];
      });
    });
    for (let i = 0; i < rows.length - 1; i++) {
      for (let k = 0; k < section.length - 1; k++) {
        mb.quadSmooth(rows[i][k], rows[i][k + 1], rows[i + 1][k + 1], rows[i + 1][k]);
      }
      // Dashed flowing centre light + light-chain beads.
      const [x0, z0] = samples[i], [x1, z1] = samples[i + 1];
      const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
      const my = groundHeight(mx, mz);
      if (i % 3 !== 2) {
        let dx = x1 - x0, dz = z1 - z0;
        const len = Math.hypot(dx, dz) || 1; dx /= len; dz /= len;
        const px = -dz * 1.1, pz = dx * 1.1;
        const v = (x, z) => [[x, groundHeight(x, z) + lift + 0.16, z], [0, 1, 0], [1, 0.82, 0.30], 0.95];
        mb.quadSmooth(v(x0 - px, z0 - pz), v(x0 + px, z0 + pz), v(x1 + px, z1 + pz), v(x1 - px, z1 - pz));
      }
      // Flat glaze light-spots along the flow, not yellow crystal spikes.
      if (i % 5 === 2) mb.crystal(mx, my + 0.42, mz, 0.9, 0.62, [1, 0.72, 0.25], 0, 0, 0.85);
    }
  };
  for (const branch of [RIVER_MAIN, RIVER_CHI, RIVER_MOON]) {
    ribbon(halo, branch, 30, 0.38); // wide faint feather into the sand
    ribbon(core, branch, 13, 0.60);
  }
  return { core, halo };
}

// Crystals, gate, distant mesas: everything that never moves.
export function buildLandmarks() {
  const solid = new MeshBuilder();
  const glow = new MeshBuilder();
  const rng = makeRng(987654);
  GEODES.forEach((g, gi) => {
    const oasis = OASES[gi];
    const baseY = groundHeight(g.x, g.z);
    // 12 crystals: one 15 m spire, the rest shrinking outward.
    for (let i = 0; i < 12; i++) {
      const a = rng() * Math.PI * 2;
      const r = i === 0 ? 0 : 3 + rng() * 11;
      const x = g.x + Math.cos(a) * r, z = g.z + Math.sin(a) * r;
      const h = i === 0 ? 17 : 3.5 + rng() * 8.5 * (1 - r / 18);
      glow.crystal(x, groundHeight(x, z) - 0.35, z, 0.8 + h * 0.14, h, oasis.glaze,
        (rng() - 0.5) * 0.16, (rng() - 0.5) * 0.16);
    }
    glow.ring(g.x, baseY + 0.5, g.z, 13.5, 15.5, oasis.glaze, 36, 0.85);
    void baseY;
  });
  // Scattered glass shards on the cliffs for sparkle and scale.
  for (let i = 0; i < 750; i++) {
    const x = -60 + rng() * 1900, z = -60 + rng() * 1900;
    if (distanceToRiver(x, z) < 42) continue;
    // No shards on steep slopes: centre-sampled height left their tips
    // floating over the downhill side.
    const sgx = (groundHeight(x + 3, z) - groundHeight(x - 3, z)) / 6;
    const sgz = (groundHeight(x, z + 3) - groundHeight(x, z - 3)) / 6;
    if (Math.hypot(sgx, sgz) > 0.55) continue;
    const h = 1.1 + rng() * 3.6;
    // Sink proportional to height: centre-only ground sampling left shard
    // tips floating on the downhill side of slopes (crossing frame).
    glow.crystal(x, groundHeight(x, z) - (0.55 + h * 0.30), z, 0.4 + rng() * 0.9, h,
      [0.55, 0.82, 0.88], (rng() - 0.5) * 0.3, (rng() - 0.5) * 0.3, 0.9);
  }
  // Glass cliff slabs: tall translucent teal blades flanking the 赤峽
  // crossing (and two by the cover road) so the 琉璃 title is literal in
  // at least two frames — fresnel shader rims them cyan at grazing angles.
  {
    const cliff = (x, z, h, r, lean) => {
      glow.crystal(x, groundHeight(x, z) - h * 0.20, z, r, h, [0.30, 0.72, 0.76], lean, lean * 0.6, 0.52);
      glow.crystal(x + r * 0.7, groundHeight(x, z) - h * 0.14, z + r * 0.4, r * 0.55, h * 0.66,
        [0.42, 0.82, 0.84], -lean, lean, 0.45);
    };
    // Crossing segment (680,520)->(500,760): slabs offset +-26..34m.
    const seg = [[620, 592], [582, 645], [548, 695], [522, 735]];
    seg.forEach(([x, z], i) => {
      const dx = -0.6, dz = 0.8; // road dir approx; perp (dz,-dx)
      cliff(x + dz * 36, z - dx * 36, 50 + i * 7, 7.0, 0.05);
      cliff(x - dz * 38, z + dx * 38, 44 + i * 6, 6.4, -0.05);
    });
  }
  // Weathered rocks strewn off-road: mid-ground detail at driving height.
  for (let i = 0; i < 460; i++) {
    const x = -60 + rng() * 1900, z = -60 + rng() * 1900;
    if (distanceToRiver(x, z) < 24) continue;
    const r = 0.8 + rng() * 1.8;
    const shade = 0.42 + rng() * 0.22;
    solid.cone(x, groundHeight(x, z) - r * 0.52, z, r, r * (0.65 + rng() * 0.6),
      [shade + 0.10, shade * 0.82, shade * 0.66], 5 + Math.floor(rng() * 3));
  }
  // Ruined glass arches beside the road: somebody travelled this river before.
  // (The violet-geode arch read as a floating broken L behind the picking
  // frame and was removed; the remaining arches sit clear of storyboards.)
  const archAt = [[1248, 664, 1.4],
    [1496, 206, 0.1], [306, 112, 0.2], [1152, 902, 1.9]];
  for (const [x, z, yaw] of archAt) {
    const gy = groundHeight(x, z);
    const stone = [0.66, 0.57, 0.47];
    const dx = Math.cos(yaw) * 7, dz = Math.sin(yaw) * 7;
    solid.box(x - dx, gy + 5.5, z - dz, 2.7, 11, 2.7, stone, yaw);
    solid.box(x + dx, gy + 4.1, z + dz, 2.7, 8.2, 2.7, stone, yaw); // broken side
    solid.box(x - dx * 0.35, gy + 11.6, z - dz * 0.35, 11, 2.2, 3.2, [0.72, 0.62, 0.51], yaw);
    glow.crystal(x, gy + 12.7, z, 0.7, 3.2, [0.45, 0.85, 0.90], 0.1, 0, 0.9);
  }
  // Signposts where the road bends, boards painted for the next basin.
  const signAt = [[300, 96], [520, 78], [760, 128], [700, 470],
    [1300, 700], [1220, 900], [1080, 1080], [1330, 272], [1560, 300]];
  signAt.forEach(([x, z], i) => {
    const gy = groundHeight(x, z);
    solid.box(x, gy + 2.6, z, 0.42, 5.2, 0.42, [0.30, 0.20, 0.12], i * 0.7);
    const o = OASES[Math.min(4, Math.floor(i / 2.4))];
    solid.box(x, gy + 4.6, z, 3.4, 1.15, 0.28, o.glaze, i * 0.7);
    solid.box(x, gy + 3.5, z, 2.4, 0.8, 0.28, [0.92, 0.86, 0.74], i * 0.7 + 0.5);
  });
  // Cairns marking each geode approach.
  for (const g of GEODES) {
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + 0.4;
      const x = g.x + Math.cos(a) * 21, z = g.z + Math.sin(a) * 21;
      const gy = groundHeight(x, z);
      solid.cone(x, gy, z, 1.7, 2.6, [0.50, 0.42, 0.34], 6);
      solid.cone(x, gy + 2.2, z, 1.05, 1.9, [0.58, 0.49, 0.40], 6);
      glow.crystal(x, gy + 4.0, z, 0.3, 1.3, [1, 0.80, 0.35], 0, 0, 0.95);
    }
    // Contact shadow pool under the cluster.
    // Small, faint warm pool only: the old 18 m dark disc read as a big
    // brown stain around the violet geode in the picking frame.
    solid.disc(g.x, groundHeight(g.x, g.z) + 0.30, g.z, 12.5, () => [0.38, 0.28, 0.19], 36, 0.16);
  }
  // Drifting seed-dust motes above the riverbed, frozen mid-glint.
  const moteSamples = [RIVER_MAIN, RIVER_CHI, RIVER_MOON].map((b) => sampleSpline(b, 30));
  for (let i = 0; i < 380; i++) {
    const samples = moteSamples[i % 3];
    const [sx, sz] = samples[Math.floor(rng() * samples.length)];
    const x = sx + (rng() - 0.5) * 36, z = sz + (rng() - 0.5) * 36;
    glow.crystal(x, groundHeight(x, z) + 1.4 + rng() * 5.5, z, 0.12, 0.6,
      rng() > 0.5 ? [1, 0.85, 0.45] : [0.55, 0.90, 0.92], 0, 0, 0.75);
  }
  // Clouds: flat-shaded puffs high over the canyon, and a low sun disc east.
  for (let i = 0; i < 12; i++) {
    const x = -200 + rng() * 2400, z = -200 + rng() * 2400, y = 580 + rng() * 170; // never below horizon in panorama
    const puffs = 3 + Math.floor(rng() * 3);
    for (let k = 0; k < puffs; k++) {
      glow.ellipse(x + (k - puffs / 2) * 30 + rng() * 10, y + rng() * 7, z + (rng() - 0.5) * 24,
        34 + rng() * 30, 15 + rng() * 10, rng() * 0.8, [0.99, 0.97, 0.93], 0.34, 24);
    }
  }
  {
    // Raised so no sun-disc arc peeks into the panorama's top edge.
    const sunC = [2350, 980, 620], sunR = 150;
    const toSun = norm3(sub3(sunC, [900, 0, 600]));
    const side = norm3(cross3([0, 1, 0], toSun));
    const up = cross3(toSun, side);
    const rim = (a, r) => [
      sunC[0] + (side[0] * Math.cos(a) + up[0] * Math.sin(a)) * r,
      sunC[1] + (side[1] * Math.cos(a) + up[1] * Math.sin(a)) * r,
      sunC[2] + (side[2] * Math.cos(a) + up[2] * Math.sin(a)) * r,
    ];
    for (let i = 0; i < 28; i++) {
      const a0 = (i / 28) * Math.PI * 2, a1 = ((i + 1) / 28) * Math.PI * 2;
      glow.tri(sunC, rim(a1, sunR), rim(a0, sunR), [1, 0.86, 0.48], 0.96);
      glow.quad(rim(a0, sunR * 1.04), rim(a0, sunR * 1.45), rim(a1, sunR * 1.45), rim(a1, sunR * 1.04),
        [1, 0.78, 0.40], 0.20);
    }
  }
  // Desert apron beyond the finite world: an undulating dune ring, not a
  // flat disc — a flat skirt at panorama height read as a square baking
  // tray on a tablecloth. Low-frequency swell rises toward the world rim
  // (smoothstep join, apron crest above the map edge) so the boundary is
  // buried under dunes from every oblique angle, and falls away to a
  // hazy plain. Colours stay sand-family so it never reads as a prop.
  {
    const cx = 896, cz = 896, seg = 168;
    const rings = [0, 650, 1050, 1350, 1550, 1750, 2000, 2350, 2850, 3550, 4500];
    const sstep2 = (a, b, t) => { const u = Math.min(1, Math.max(0, (t - a) / (b - a))); return u * u * (3 - 2 * u); };
    const apronY = (x, z, r) => {
      if (r < 1300) return 1; // under the terrain, never pokes through pads
      const swell = fbm(x / 540 + 9, z / 540 + 4);
      const crest = Math.exp(-(((r - 1820) / 430) ** 2)) * (58 + swell * 74);
      const plain = 4 + swell * 30 * sstep2(1500, 2600, r);
      // Raise the north-west ridge so it masks the flat sand seam that
      // showed under the panorama's top-left minimap.
      const nw = Math.min(1, Math.max(0, (896 - x) / 1500)) * Math.min(1, Math.max(0, (z - 896) / 1500));
      const nwRidge = nw * 64 * Math.exp(-(((r - 1900) / 620) ** 2));
      return plain + crest * sstep2(1350, 1750, r) + nwRidge;
    };
    const vert = (a, r) => {
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      const y = apronY(x, z, r);
      const k = Math.min(1, Math.max(0, y / 130));
      // Low-frequency tint drift breaks the flat plain band / ring seam
      // visible at the panorama's left edge.
      const drift = fbm(x / 620 + 23, z / 620 + 11);
      const col = mix3(mix3(SAND, SAND_LIGHT, 0.2 + drift * 0.6), hex('#C8A37E'), k * 0.55);
      return [[x, y, z], [0, 1, 0], col, 1];
    };
    for (let k = 0; k < rings.length - 1; k++) {
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        if (rings[k] === 0) solid.triSmooth([vert(a0, 0), vert(a1, rings[k + 1]), vert(a0, rings[k + 1])]);
        else solid.quadSmooth(vert(a0, rings[k]), vert(a1, rings[k]), vert(a1, rings[k + 1]), vert(a0, rings[k + 1]));
      }
    }
  }
  // Ring of distant ranges masking the horizon in every direction:
  // low-saturation blue-grey to warm haze, overlapping silhouettes.
  // (Two lone grey cones on a flat skirt read as glued-on props.)
  {
    const rngM = makeRng(777001);
    // Irregular spacing/heights/leaning apexes: an even ring of symmetric
    // cones read as equidistant pyramids in the panorama review.
    let angle = rngM() * 0.4;
    for (let i = 0; i < 15; i++) {
      angle += 0.26 + rngM() * 0.34;
      const a = angle;
      const r = 2900 + rngM() * 1050;
      const x = 896 + Math.cos(a) * r, z = 896 + Math.sin(a) * r;
      const h = 170 + rngM() * 380, rad = 620 + rngM() * 860;
      // +~18% haze mix: distant ranges melt into the horizon band.
      // Warm desert ranges, not blue-grey: the pale polygon wall behind
      // the panorama clashed with the sand palette on real GPU.
      const col = mix3(mix3(hex('#A58A76'), hex('#C2A189'), rngM() * 0.75), hex('#D8C2A8'), 0.20);
      const lean = () => (rngM() - 0.5) * rad * 0.55;
      solid.cone(x, -14, z, rad, h, col, 13 + Math.floor(rngM() * 9), 1, lean(), lean(), 1.35 + rngM() * 0.95, rngM() * Math.PI);
      solid.cone(x + rad * (0.2 + rngM() * 0.4), -14, z + rad * (rngM() - 0.3) * 0.5,
        rad * (0.42 + rngM() * 0.34), h * (0.45 + rngM() * 0.4),
        mix3(col, hex('#E8CFAF'), 0.30), 11 + Math.floor(rngM() * 8), 1, lean(), lean(), 1.3 + rngM() * 0.9, rngM() * Math.PI);
      if (rngM() > 0.45) { // a third shoulder breaks the single-peak read
        solid.cone(x - rad * (0.25 + rngM() * 0.45), -14, z + rad * (rngM() - 0.5) * 0.6,
          rad * (0.36 + rngM() * 0.3), h * (0.34 + rngM() * 0.36),
          mix3(col, hex('#B49B86'), 0.35), 11 + Math.floor(rngM() * 7), 1, lean(), lean(), 1.3 + rngM() * 0.9, rngM() * Math.PI);
      }
    }
  }
  return { solid, glow };
}

// Basin overlays rebuilt when a basin wakes: glaze disc (partial for 青瓮 at
// the start), then plants, glass reeds and a light ring — waking is not a tint.
export function buildBasins(awakened, wakeProgress) {
  const solid = new MeshBuilder();
  const glow = new MeshBuilder();
  OASES.forEach((o, i) => {
    const progress = awakened[i] ? 1 : (wakeProgress[i] ?? o.startGlaze);
    if (progress <= 0) {
      // Eight pale stone shards mark a sleeping basin.
      const rng = makeRng(4000 + i * 131);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + rng() * 0.4;
        const x = o.x + Math.cos(a) * o.radius * 0.55;
        const z = o.z + Math.sin(a) * o.radius * 0.55;
        solid.crystal(x, groundHeight(x, z), z, 1.6, 4.5 + rng() * 3, [0.77, 0.745, 0.698],
          (rng() - 0.5) * 0.2, (rng() - 0.5) * 0.2);
      }
      return;
    }
    // Glaze disc as smooth radial rings following the terrain: colour blends
    // continuously by westness (wake progress) and feathers out at the rim,
    // so no hard triangular boundary or floating flat plate.
    const y = o.y + 0.55;
    {
      const seg = 64, rings = [0, 0.18, 0.38, 0.58, 0.76, 0.90, 1.0];
      const glazeBright = mix3(o.glaze, [1, 1, 1], 0.12);
      const vertAt = (angle, rf) => {
        const x = o.x + Math.cos(angle) * o.radius * rf;
        const z = o.z + Math.sin(angle) * o.radius * rf;
        const westness = (Math.cos(angle) + 1) / 2;
        const edge = 1 - progress + Math.sin(angle * 7.0) * 0.035; // radial wobble, half-awake not a ruler line
        const wake = sstep(edge - 0.24, edge + 0.24, westness);
        let col = mix3(mix3(BONE, SAND, 0.38), glazeBright, wake);
        const sheen = 0.5 + 0.5 * Math.sin(rf * 19.0);
        col = mix3(col, mix3(col, [1, 1, 1], 0.35), wake * sheen * 0.35);
        const wet = Math.exp(-(((westness - edge) ** 2) / 0.012)) * (progress < 0.99 ? 1 : 0);
        col = mix3(col, [0.75, 0.98, 0.95], wet * 0.22); // wet sheen band at the waking front
        const alpha = 1 - sstep(0.90, 1.0, rf) * 0.85;
        return [[x, groundHeight(x, z) + 0.42, z], [0, 1, 0], col, alpha];
      };
      for (let k = 0; k < rings.length - 1; k++) {
        for (let i = 0; i < seg; i++) {
          const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
          if (rings[k] === 0) solid.triSmooth([vertAt(a0, 0), vertAt(a1, rings[k + 1]), vertAt(a0, rings[k + 1])]);
          else solid.quadSmooth(vertAt(a0, rings[k]), vertAt(a1, rings[k]), vertAt(a1, rings[k + 1]), vertAt(a0, rings[k + 1]));
        }
      }
    }
    if (progress > 0.25) {
      const rng = makeRng(7000 + i * 977);
      const plantCount = Math.round(110 * progress);
      for (let k = 0; k < plantCount; k++) {
        const a = rng() * Math.PI * 2, r = 8 + rng() * o.radius * 0.8;
        const x = o.x + Math.cos(a) * r, z = o.z + Math.sin(a) * r;
        if ((Math.cos(a) + 1) / 2 <= 1 - progress) continue;
        const gy = groundHeight(x, z);
        solid.cone(x, gy + 0.4, z, 1.1 + rng() * 1.3, 1.6 + rng() * 2.2,
          [o.glaze[0] * 0.55, Math.min(1, o.glaze[1] * 0.9 + 0.18), o.glaze[2] * 0.55], 6);
      }
      // Glass reeds in silhouette clusters of 3-5 along the basin banks.
      const clusters = Math.round(13 * progress);
      for (let k = 0; k < clusters; k++) {
        const a = rng() * Math.PI * 2, r = o.radius * (0.42 + rng() * 0.48);
        const cx = o.x + Math.cos(a) * r, cz = o.z + Math.sin(a) * r;
        if ((Math.cos(a) + 1) / 2 <= 1 - progress) continue;
        const blades = 3 + Math.floor(rng() * 3);
        for (let b = 0; b < blades; b++) {
          const x = cx + (rng() - 0.5) * 3.2, z = cz + (rng() - 0.5) * 3.2;
          glow.crystal(x, groundHeight(x, z) + 0.4, z, 0.30, 3.6 + rng() * 3.2, o.glaze,
            (rng() - 0.5) * 0.24, (rng() - 0.5) * 0.24, 0.92);
        }
      }
      glow.ring(o.x, y + 0.35, o.z, o.radius * 0.30, o.radius * 0.345,
        [Math.min(1, o.glaze[0] + 0.35), Math.min(1, o.glaze[1] + 0.35), Math.min(1, o.glaze[2] + 0.35)], 48, 0.9);
      // Countable light pillar: thin, restrained — in the panorama you
      // can count 1-2-3-4-5 awakened urns.
      const pillarH = 60 + 110 * progress; // 170m at full wake: countable at 256px
      // Moon-white pillar runs colder and slightly thicker (#93C5FD) so
      // the fifth urn counts at thumbnail size against warm sand.
      const moon = o.id === 'moon';
      const pillarCol = moon ? hex('#93C5FD') : mix3(o.glaze, [1, 1, 1], 0.25);
      const pillarCore = moon ? hex('#E6F3FF') : mix3(o.glaze, [1, 1, 1], 0.45);
      glow.pillar(o.x, y, o.z, moon ? 7.5 : 6.0, 1.1, pillarH, pillarCol, 0.30);
      glow.pillar(o.x, y, o.z, moon ? 3.2 : 2.6, 0.55, pillarH * 0.92, pillarCore, 0.5);
    }
  });
  return { solid, glow };
}

export function buildGate(sink) {
  // Intentional glass arch landmark (not a stray translucent plate):
  // two stone posts, gold lintel, framed teal glass panel between.
  const mb = new MeshBuilder();
  const baseY = groundHeight(GATE.x, GATE.z) - sink * (GATE.height + 2);
  const c = Math.cos(GATE.heading), sn = Math.sin(GATE.heading);
  const at = (dx, dy, dz) => [GATE.x + dx * c - dz * sn, baseY + dy, GATE.z + dx * sn + dz * c];
  const stone = [0.58, 0.46, 0.36];
  for (const side of [-1, 1]) {
    mb.box(...at(side * GATE.width / 2, GATE.height / 2, 0), 3.2, GATE.height, 3.2, stone, -GATE.heading);
    mb.box(...at(side * GATE.width / 2, GATE.height + 0.8, 0), 4.4, 1.6, 4.4, [0.98, 0.76, 0.42], -GATE.heading);
    const cap = at(side * GATE.width / 2, GATE.height + 1.6, 0);
    mb.crystal(cap[0], cap[1], cap[2], 0.8, 3.6, [0.42, 0.85, 0.88], 0, 0, 0.9);
  }
  mb.box(...at(0, GATE.height + 0.4, 0), GATE.width + 5, 2.0, 3.6, [0.98, 0.76, 0.42], -GATE.heading);
  mb.box(GATE.x, baseY + GATE.height / 2, GATE.z, GATE.width, GATE.height, 0.9, [0.30, 0.72, 0.78], -GATE.heading, 0.30);
  for (let i = -2; i <= 2; i++) {
    mb.box(...at(i * GATE.width / 5, GATE.height / 2, 0.65), 0.55, GATE.height, 0.35, [0.75, 0.95, 0.97], -GATE.heading, 0.75);
  }
  return mb;
}

// ---- GL plumbing -----------------------------------------------------------
export class Renderer {
  constructor(canvas) {
    this.gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true });
    if (!this.gl) throw new Error('WebGL2 unavailable');
    const gl = this.gl;
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    };
    this.program = gl.createProgram();
    gl.attachShader(this.program, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(this.program, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(this.program);
    this.uMvp = gl.getUniformLocation(this.program, 'mvp');
    this.uCam = gl.getUniformLocation(this.program, 'camPos');
    this.uGlow = gl.getUniformLocation(this.program, 'glow');
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }
  upload(builder) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, builder.data, gl.STATIC_DRAW);
    const stride = 10 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 24);
    let indexBuf = null, count = builder.count;
    if (builder.index) {
      indexBuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(builder.index), gl.STATIC_DRAW);
      count = builder.index.length;
    }
    return { vao, count, buf, indexBuf };
  }
  dispose(mesh) {
    if (!mesh) return;
    this.gl.deleteBuffer(mesh.buf);
    if (mesh.indexBuf) this.gl.deleteBuffer(mesh.indexBuf);
    this.gl.deleteVertexArray(mesh.vao);
  }
  draw(mesh, mvp, camPos, glow = 0) {
    if (!mesh || mesh.count === 0) return;
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.uMvp, false, mvp);
    gl.uniform3fv(this.uCam, camPos);
    gl.uniform1f(this.uGlow, glow);
    gl.bindVertexArray(mesh.vao);
    // Emissive/transparent passes must not write depth, or overlapping
    // glow (pillars, river halo, crystals) occludes itself in draw order.
    if (glow > 0.5) gl.depthMask(false);
    if (mesh.indexBuf) gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, 0);
    else gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    if (glow > 0.5) gl.depthMask(true);
  }
  // Sky: two-stop warm gradient drawn as a fullscreen quad behind everything.
  drawSky(width, height) {
    const gl = this.gl;
    gl.viewport(0, 0, width, height);
    gl.clearColor(0.31, 0.49, 0.60, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    // Fullscreen gradient in clip space: azure zenith to a warm horizon.
    // v1's all-cream sky merged with the sand — the single biggest "糊" cause.
    // Built once and cached; rebuilding + uploading it every frame was waste.
    if (!this.skyMesh) {
      const mb = new MeshBuilder();
      const top = hex('#4E7E98'), mid = hex('#A8C4C8'), low = hex('#E8CFAF');
      const strip = (y0, y1, c0, c1) => {
        const push = (x, y, c) => mb.raw(x, y, 0, 0, 0, 1, c[0], c[1], c[2], 1);
        push(-1, y0, c0); push(1, y0, c0); push(1, y1, c1);
        push(-1, y0, c0); push(1, y1, c1); push(-1, y1, c1);
      };
      strip(-1, 0.05, low, mid);
      strip(0.05, 1, mid, top);
      this.skyMesh = this.upload(mb);
    }
    gl.depthMask(false);
    gl.disable(gl.DEPTH_TEST);
    this.draw(this.skyMesh, new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]), [0, 0, 1], 1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
  }
}
