// world.js — world data and terrain (Atlas places, RiverRoad, height field).
// 《琉璃旱海》Glass Drought — world data and terrain.
// One finite glass canyon, about 2 km across. A glowing dry riverbed (RiverRoad)
// threads five urn basins (Oasis); crystal clusters (Geode) grow the rain seeds.
// Everything is derived from one fixed seed, so every run builds the same world.

export const WORLD_SEED = 20261224;

// mulberry32: tiny deterministic PRNG, the only source of randomness in the game.
export function makeRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Value noise over a seeded permutation lattice; smooth, no spikes.
const perm = new Uint8Array(512);
{
  const rng = makeRng(WORLD_SEED);
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
}
function lattice(ix, iz) {
  return perm[(perm[ix & 255] + iz) & 255] / 255;
}
export function valueNoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = lattice(ix, iz), b = lattice(ix + 1, iz);
  const c = lattice(ix, iz + 1), d = lattice(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}
export function fbm(x, z) {
  return valueNoise(x, z) * 0.6 + valueNoise(x * 2.1 + 7, z * 2.1 + 3) * 0.28
    + valueNoise(x * 4.3 + 13, z * 4.3 + 9) * 0.12;
}

// ---- Places ---------------------------------------------------------------
// Coordinates: +X east, +Z north, +Y up, metres. World spans [-128, 1920]^2.
export const START = { x: 120, z: 80, heading: 0 }; // 起棧, facing east

// The five urn basins in task order. `glaze` is the colour the basin returns to;
// before that it sits bone-white and dry. 青瓮 keeps 30% of its glaze at the start.
export const OASES = [
  { id: 'qing', name: '青瓮', x: 860, z: 140, y: 22, radius: 92, glaze: [0.08, 0.72, 0.65], css: '#14B8A6', startGlaze: 0.3 },
  { id: 'chi', name: '赤峽', x: 500, z: 760, y: 36, radius: 54, glaze: [0.68, 0.05, 0.10], css: '#d6455d', startGlaze: 0 },
  { id: 'amber', name: '琥珀瓮', x: 1280, z: 620, y: 30, radius: 82, glaze: [0.75, 0.26, 0.02], css: '#e0892e', startGlaze: 0 },
  { id: 'violet', name: '紫晶埠', x: 1040, z: 1180, y: 84, radius: 72, glaze: [0.42, 0.34, 0.96], css: '#7C6CFF', startGlaze: 0 },
  { id: 'moon', name: '月白瓮', x: 1680, z: 280, y: 12, radius: 122, glaze: [0.60, 0.75, 0.92], css: '#9FC3E8', startGlaze: 0 } // cold pearl-blue moon glaze, saturated not just bright: warm white merged with sand,
];

// Crystal clusters where rain seeds are picked, one per basin, same order.
export const GEODES = [
  { oasis: 'qing', x: 560, z: -40, y: 40, css: '#14a892' },
  { oasis: 'chi', x: 640, z: 700, y: 48, css: '#d6455d' },
  { oasis: 'amber', x: 1180, z: 360, y: 44, css: '#e0892e' },
  { oasis: 'violet', x: 900, z: 1040, y: 96, css: '#6e5bff' },
  { oasis: 'moon', x: 1500, z: 120, y: 28, css: '#9FC3E8' },
];

// The one glass gate: it sinks into the ground once 青瓮 wakes.
export const GATE = { x: 930, z: 220, width: 36, height: 15, heading: 0.72 };

// ---- RiverRoad: the glowing dry riverbed ----------------------------------
// Control points of the main road and its two branches (赤峽, 月白).
export const RIVER_MAIN = [
  [120, 80], [280, 60], [460, 40], [640, 90], [820, 150], [980, 260],
  [1120, 420], [1260, 580], [1320, 760], [1180, 960], [1060, 1140],
];
export const RIVER_CHI = [[980, 260], [760, 420], [600, 600], [500, 760]];
export const RIVER_MOON = [[980, 260], [1200, 240], [1460, 250], [1660, 280]];

// Catmull-Rom through the control points, sampled about every `step` metres.
export function sampleSpline(points, step = 14) {
  const pts = [points[0], ...points, points[points.length - 1]];
  const out = [];
  for (let i = 1; i < pts.length - 2; i++) {
    const [p0, p1, p2, p3] = [pts[i - 1], pts[i], pts[i + 1], pts[i + 2]];
    const segLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const n = Math.max(2, Math.round(segLen / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const cr = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t
        + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

export const RIVER_SAMPLES = [
  ...sampleSpline(RIVER_MAIN), ...sampleSpline(RIVER_CHI), ...sampleSpline(RIVER_MOON),
];

// River samples bucketed into 128 m cells so the 4 m height grid (513x513)
// builds fast: search cell rings outward until no unexplored cell can win.
const RIVER_CELL = 128;
const riverBuckets = new Map();
for (const [rx, rz] of RIVER_SAMPLES) {
  const key = (Math.floor(rx / RIVER_CELL) + 4) * 64 + Math.floor(rz / RIVER_CELL) + 4;
  if (!riverBuckets.has(key)) riverBuckets.set(key, []);
  riverBuckets.get(key).push([rx, rz]);
}
export function distanceToRiver(x, z) {
  const cx = Math.floor(x / RIVER_CELL), cz = Math.floor(z / RIVER_CELL);
  let best = Infinity;
  for (let ring = 0; ring < 24; ring++) {
    for (let ix = cx - ring; ix <= cx + ring; ix++) {
      for (let iz = cz - ring; iz <= cz + ring; iz++) {
        if (ring > 0 && Math.abs(ix - cx) < ring && Math.abs(iz - cz) < ring) continue;
        const bucket = riverBuckets.get((ix + 4) * 64 + iz + 4);
        if (!bucket) continue;
        for (const [rx, rz] of bucket) {
          const dx = x - rx, dz = z - rz;
          const d = dx * dx + dz * dz;
          if (d < best) best = d;
        }
      }
    }
    if (best <= (ring * RIVER_CELL) ** 2) break;
  }
  return Math.sqrt(best);
}

// ---- Height field ----------------------------------------------------------
// Order matters (anti-spike): smooth noise base, hand-placed flat pads for the
// start / basins / geodes, then the riverbed is carved last so the road is
// always drivable, and canyon walls rise away from the road.
const PADS = [
  { x: START.x, z: START.z, y: 64, r: 74 },
  ...OASES.map((o) => ({ x: o.x, z: o.z, y: o.y, r: o.radius * 1.15 })),
  ...GEODES.map((g) => ({ x: g.x, z: g.z, y: g.y, r: 34 })),
  { x: 1760, z: -40, y: 130, r: 60 }, // 拍照台, the panorama shelf
  { x: 980, z: 260, y: 24, r: 70 },   // the crossroads below the gate
];

const smoothstep = (a, b, t) => {
  const s = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return s * s * (3 - 2 * s);
};

export function terrainHeight(x, z) {
  // Gentle clay plain.
  let h = 30 + fbm(x / 340, z / 340) * 34 + fbm(x / 90 + 31, z / 90 + 17) * 7;
  // Canyon walls: the further from the riverbed, the higher the glass cliffs.
  const dRiver = distanceToRiver(x, z);
  const wall = smoothstep(55, 300, dRiver);
  h += wall * (46 + fbm(x / 210 + 53, z / 210 + 41) * 62);
  // World rim: a glass wall closes the finite world. Its line and height
  // wobble with low-frequency noise so no side reads as a straight wall
  // (the north rim especially showed a ruler edge in the panorama).
  // Superellipse distance (4th-power norm) rounds the four corners into
  // canyon bays instead of 90-degree wall junctions; noise wobbles the line.
  const rdx = (x - 896) / 1024, rdz = (z - 896) / 1024;
  const rimDist = (rdx ** 4 + rdz ** 4) ** 0.25
    + (fbm(x / 300 + 17, z / 300 + 43) - 0.5) * 0.085;
  const rim = smoothstep(0.845, 1.0, rimDist);
  h += rim * (104 + fbm(x / 240 + 61, z / 240 + 29) * 58);
  // Flat pads for every named place, blended at their rims.
  for (const pad of PADS) {
    const dx = x - pad.x, dz = z - pad.z;
    const reach = pad.r * 1.7;
    if (dx * dx + dz * dz < reach * reach) {
      const t = smoothstep(reach, pad.r * 0.72, Math.sqrt(dx * dx + dz * dz));
      h = h * (1 - t) + pad.y * t;
    }
  }
  // Carve the riverbed last: a smooth trough the cart can always follow.
  if (dRiver < 90) {
    const t = smoothstep(90, 10, dRiver);
    // Road height eases between the pads it connects; approximate with a
    // lowered blend of the surrounding height so it never cliffs.
    const roadY = h - 9 * smoothstep(46, 8, dRiver);
    h = h * (1 - t * 0.55) + roadY * (t * 0.55);
  }
  return h;
}

// Cached grid so rendering and driving share exactly the same ground.
// 4 m grid (513x513) as the original brief specified: finer canyon facets
// than v1/v2's 8 m, paid for with compute, not file size.
export const GRID = { min: -128, max: 1920, step: 4 };
GRID.n = Math.round((GRID.max - GRID.min) / GRID.step) + 1;
const heightCache = new Float32Array(GRID.n * GRID.n);
let heightReady = false;
export function buildHeightGrid() {
  if (heightReady) return heightCache;
  for (let iz = 0; iz < GRID.n; iz++) {
    for (let ix = 0; ix < GRID.n; ix++) {
      heightCache[iz * GRID.n + ix] = terrainHeight(
        GRID.min + ix * GRID.step, GRID.min + iz * GRID.step);
    }
  }
  heightReady = true;
  return heightCache;
}

export function groundHeight(x, z) {
  buildHeightGrid();
  const fx = Math.min(GRID.n - 1.001, Math.max(0, (x - GRID.min) / GRID.step));
  const fz = Math.min(GRID.n - 1.001, Math.max(0, (z - GRID.min) / GRID.step));
  const ix = Math.floor(fx), iz = Math.floor(fz);
  const tx = fx - ix, tz = fz - iz;
  const at = (a, b) => heightCache[b * GRID.n + a];
  return at(ix, iz) * (1 - tx) * (1 - tz) + at(ix + 1, iz) * tx * (1 - tz)
    + at(ix, iz + 1) * (1 - tx) * tz + at(ix + 1, iz + 1) * tx * tz;
}
