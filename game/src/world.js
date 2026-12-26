// 《琉璃旱海》Glass Drought — world data, terrain height field and route.
// Deterministic: every random choice flows from one seeded generator, so the
// canyon, crystal clusters and scatter are identical on every run.

export const SEED = 20261224;
export const WORLD_HALF = 1024; // metres; the playable square is 2048 x 2048

// Small fast deterministic generator (mulberry32). One stream per purpose so
// adding scatter later never reshuffles the landmarks.
export function rng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(a, b, v) {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

export function dist2(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

// ---------------------------------------------------------------------------
// The five urn lands, in delivery order. Each starts dry white; delivering a
// rain seed restores its glaze colour, lights its crystal pillars and joins
// its stretch of riverbed to the glowing network.
// ---------------------------------------------------------------------------
export const URNS = [
  { id: 'qing', name: '青瓮', x: -560, z: 460, radius: 150, color: [0.05, 0.72, 0.62], css: '#14b8a6' },
  { id: 'chi', name: '赤峡', x: 620, z: 320, radius: 135, color: [0.88, 0.16, 0.28], css: '#e11d48' },
  { id: 'hu', name: '琥珀', x: 190, z: -40, radius: 125, color: [0.96, 0.62, 0.08], css: '#f59e0b' },
  { id: 'zi', name: '紫晶埠', x: -60, z: -560, radius: 140, color: [0.48, 0.24, 0.92], css: '#7c3aed' },
  { id: 'yue', name: '月白', x: -730, z: -400, radius: 130, color: [0.58, 0.77, 0.99], css: '#93c5fd' },
];

// Crystal clusters hold the rain seeds. One cluster serves each urn, placed a
// short drive before it along the route so the loop reads: collect, deliver.
export const CLUSTERS = [
  { urn: 0, x: -800, z: 640, color: [0.10, 0.85, 0.75] },
  { urn: 1, x: 330, z: 520, color: [0.95, 0.25, 0.35] },
  { urn: 2, x: 470, z: 60, color: [1.00, 0.72, 0.20] },
  { urn: 3, x: 240, z: -420, color: [0.55, 0.35, 1.00] },
  { urn: 4, x: -430, z: -640, color: [0.70, 0.85, 1.00] },
];

// The glowing riverbed: a Catmull-Rom spline through the start camp, every
// cluster and every urn. Driving it is the main route; the dunes either side
// are open country.
const ROUTE_POINTS = [
  [-880, 760],
  [-800, 640], // 青 cluster
  [-680, 540],
  [-560, 460], // 青瓮
  [-300, 430],
  [40, 470],
  [330, 520], // 赤 cluster
  [500, 430],
  [620, 320], // 赤峡
  [590, 150],
  [470, 60], // 琥珀 cluster
  [320, -10],
  [190, -40], // 琥珀
  [210, -240],
  [240, -420], // 紫 cluster
  [90, -520],
  [-60, -560], // 紫晶埠
  [-260, -620],
  [-430, -640], // 月白 cluster
  [-600, -540],
  [-730, -400], // 月白
];

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

// Dense samples along the route with cumulative length and a 0..1 parameter.
// The parameter is baked into the terrain so the shader can light the
// riverbed stretch by stretch as urns awaken.
export const ROUTE = (() => {
  const pts = [];
  const n = ROUTE_POINTS.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = ROUTE_POINTS[Math.max(0, i - 1)];
    const p1 = ROUTE_POINTS[i];
    const p2 = ROUTE_POINTS[i + 1];
    const p3 = ROUTE_POINTS[Math.min(n - 1, i + 2)];
    const steps = 26;
    for (let s = 0; s < steps; s++) {
      const [x, z] = catmullRom(p0, p1, p2, p3, s / steps);
      pts.push({ x, z, len: 0, t: 0 });
    }
  }
  const last = ROUTE_POINTS[n - 1];
  pts.push({ x: last[0], z: last[1], len: 0, t: 1 });
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    pts[i].len = total;
  }
  for (const p of pts) p.t = total > 0 ? p.len / total : 0;
  return { points: pts, totalLength: total };
})();

// Coarse grid over route samples so height queries stay cheap.
const GRID_CELL = 128;
const routeGrid = new Map();
for (let i = 0; i < ROUTE.points.length; i++) {
  const p = ROUTE.points[i];
  const key = Math.floor(p.x / GRID_CELL) + ':' + Math.floor(p.z / GRID_CELL);
  if (!routeGrid.has(key)) routeGrid.set(key, []);
  routeGrid.get(key).push(i);
}

export function nearestRoute(x, z) {
  let best = null;
  let bestD = Infinity;
  const cx = Math.floor(x / GRID_CELL);
  const cz = Math.floor(z / GRID_CELL);
  for (let ring = 0; ring <= 3 && bestD === Infinity; ring++) {
    for (let gx = cx - ring; gx <= cx + ring; gx++) {
      for (let gz = cz - ring; gz <= cz + ring; gz++) {
        if (ring > 0 && Math.abs(gx - cx) < ring && Math.abs(gz - cz) < ring) continue;
        const cell = routeGrid.get(gx + ':' + gz);
        if (!cell) continue;
        for (const i of cell) {
          const p = ROUTE.points[i];
          const d = dist2(x, z, p.x, p.z);
          if (d < bestD) {
            bestD = d;
            best = p;
          }
        }
      }
    }
    // One extra ring past the first hit keeps the answer honest near cells.
    if (best && ring >= 1) break;
  }
  if (!best) {
    for (const p of ROUTE.points) {
      const d = dist2(x, z, p.x, p.z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
  }
  return { x: best.x, z: best.z, t: best.t, len: best.len, dist: Math.sqrt(bestD) };
}

// Route parameter at each urn, used for the glow frontier and task distances.
export const URN_ROUTE_T = URNS.map((u) => nearestRoute(u.x, u.z).t);
export const CLUSTER_ROUTE_T = CLUSTERS.map((c) => nearestRoute(c.x, c.z).t);

// The glass gate stands on the route just past 青瓮. It sinks into the sand
// once the first seed is delivered, opening the canyon east.
export const GATE = (() => {
  const target = URN_ROUTE_T[0] + 0.035;
  let best = ROUTE.points[0];
  for (const p of ROUTE.points) {
    if (Math.abs(p.t - target) < Math.abs(best.t - target)) best = p;
  }
  const idx = ROUTE.points.indexOf(best);
  const next = ROUTE.points[Math.min(ROUTE.points.length - 1, idx + 4)];
  return { x: best.x, z: best.z, t: best.t, heading: Math.atan2(next.x - best.x, next.z - best.z) };
})();

// ---------------------------------------------------------------------------
// Height field. Layered analytic dunes, raised canyon rims at the bounds,
// flattened riverbed along the route and shallow basins at the urns.
// ---------------------------------------------------------------------------
function duneHeight(x, z) {
  let h = 0;
  h += Math.sin(x * 0.0042 + 1.7) * Math.cos(z * 0.0036 - 0.6) * 38;
  h += Math.sin(x * 0.011 + z * 0.006) * 16;
  h += Math.cos(z * 0.013 - x * 0.004) * 12;
  h += Math.sin((x + z) * 0.021) * 3.2;
  h += Math.sin(x * 0.045) * Math.cos(z * 0.038) * 1.1;
  // Ridged crests so the dunes cut sharp silhouettes against the sky
  // instead of reading as smooth pillows.
  h += (1 - Math.abs(Math.sin(x * 0.0075 + z * 0.0052 + 1.3))) * 17;
  h += (1 - Math.abs(Math.sin(z * 0.0091 - x * 0.0038))) * 11;
  return h;
}

// Canyon walls: the land rears up into terraced mesas a short way from the
// riverbed, so driving the route feels like threading a glass canyon.
// Terracing (quantised bands) gives the cliffs their strata steps.
function canyonWall(x, z, routeDist) {
  const k = smoothstep(58, 205, routeDist);
  if (k <= 0) return 0;
  const swell = 0.72
    + 0.28 * Math.sin(x * 0.0031 + 2.0) * Math.cos(z * 0.0027 - 0.9)
    + 0.18 * Math.sin((x - z) * 0.0062);
  let wall = k * k * 118 * swell;
  const terrace = Math.floor(wall / 16) * 16 + smoothstep(0.72, 1.0, (wall % 16) / 16) * 16;
  wall = lerp(wall, terrace, 0.38);
  return wall;
}

function rimHeight(x, z) {
  const edge = Math.max(Math.abs(x), Math.abs(z));
  const rim = smoothstep(760, 1024, edge);
  const ridge = 0.75 + 0.25 * Math.sin(Math.atan2(z, x) * 7 + 2.1);
  return rim * rim * 150 * ridge;
}

// A long red ridge across the north keeps the horizon interesting and gives
// shot 4 its warm far wall.
function northRidge(x, z) {
  const band = Math.exp(-Math.pow((z - 880) / 190, 2));
  return band * (46 + 18 * Math.sin(x * 0.004 + 0.8));
}

export function baseHeight(x, z) {
  return duneHeight(x, z) + rimHeight(x, z) + northRidge(x, z);
}

export function heightAt(x, z) {
  let h = baseHeight(x, z);

  // Flatten toward the riverbed so the route drives like a road.
  const near = nearestRoute(x, z);
  const roadHalf = 17;
  if (near.dist < roadHalf + 46) {
    const roadH = baseHeight(near.x, near.z) * 0.55 - 2;
    const k = 1 - smoothstep(roadHalf, roadHalf + 46, near.dist);
    h = lerp(h, roadH, k * 0.92);
  }

  // Terraced canyon walls rise either side of the riverbed corridor.
  // Urn basins and cluster pads below carve their clearings back out.
  h += canyonWall(x, z, near.dist);

  // Urn basins: shallow glazed bowls, rim slightly raised.
  for (const u of URNS) {
    const d = Math.hypot(x - u.x, z - u.z);
    if (d < u.radius + 70) {
      const bowl = baseHeight(u.x, u.z) * 0.35 - 6;
      const k = 1 - smoothstep(u.radius * 0.72, u.radius + 70, d);
      h = lerp(h, bowl, k * 0.95);
      const lip = Math.exp(-Math.pow((d - u.radius) / 16, 2)) * 3.2;
      h += lip * (1 - k * 0.4);
    }
  }

  // Cluster pads sit in small clearings.
  for (const c of CLUSTERS) {
    const d = Math.hypot(x - c.x, z - c.z);
    if (d < 78) {
      const pad = baseHeight(c.x, c.z) * 0.5 - 2;
      const k = 1 - smoothstep(30, 78, d);
      h = lerp(h, pad, k * 0.9);
    }
  }
  return h;
}

export function slopeAt(x, z) {
  const e = 6;
  const dx = heightAt(x + e, z) - heightAt(x - e, z);
  const dz = heightAt(x, z + e) - heightAt(x, z - e);
  return Math.hypot(dx, dz) / (2 * e);
}

// ---------------------------------------------------------------------------
// Crystal placements: five seed clusters plus scattered glass shards across
// the dunes. Returned as plain data; the renderer instances them.
// ---------------------------------------------------------------------------
export function buildCrystals() {
  const rand = rng(SEED ^ 0x9e3779b9);
  const out = [];
  CLUSTERS.forEach((c, ci) => {
    const count = 21;
    for (let i = 0; i < count; i++) {
      const ring = i === 0 ? 0 : 10 + rand() * 34;
      const ang = rand() * Math.PI * 2;
      const x = c.x + Math.cos(ang) * ring;
      const z = c.z + Math.sin(ang) * ring;
      const scale = i === 0 ? 30 + rand() * 6 : 7.0 + rand() * 14.5;
      out.push({
        x, z, y: heightAt(x, z) - scale * 0.22,
        scale, rot: rand() * Math.PI * 2, tilt: (rand() - 0.5) * 0.24,
        color: c.color, cluster: ci, hero: i === 0,
      });
    }
  });
  // Urn pillars: a ring of tall crystals that light up on delivery.
  URNS.forEach((u, ui) => {
    const count = 13;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + ui * 0.7;
      const r = u.radius * 0.62;
      const x = u.x + Math.cos(ang) * r;
      const z = u.z + Math.sin(ang) * r;
      const scale = 11 + rand() * 9;
      out.push({
        x, z, y: heightAt(x, z) - scale * 0.2,
        scale, rot: rand() * Math.PI * 2, tilt: (rand() - 0.5) * 0.16,
        color: u.color, cluster: -1, urn: ui, hero: false,
      });
    }
  });
  // Scattered shards, kept off the riverbed. Half of them line the canyon
  // corridor so the drive always has glass glinting at the roadside; the
  // rest stud the mesas. Colours cycle through the five glaze tints.
  const shardPalette = [
    [0.10, 0.85, 0.75], [0.95, 0.30, 0.38], [1.00, 0.72, 0.20],
    [0.58, 0.38, 1.00], [0.45, 0.80, 1.00], [0.62, 0.92, 0.95],
  ];
  let placed = 0;
  let guard = 0;
  while (placed < 760 && guard++ < 9000) {
    let x;
    let z;
    if (placed % 2 === 0) {
      const p = ROUTE.points[Math.floor(rand() * ROUTE.points.length)];
      const side = rand() < 0.5 ? -1 : 1;
      const off = 24 + rand() * 110;
      const ang = rand() * Math.PI * 2;
      x = p.x + Math.cos(ang) * off * side;
      z = p.z + Math.sin(ang) * off;
    } else {
      x = (rand() * 2 - 1) * 940;
      z = (rand() * 2 - 1) * 940;
    }
    if (Math.abs(x) > 970 || Math.abs(z) > 970) continue;
    if (nearestRoute(x, z).dist < 19) continue;
    let inBasin = false;
    for (const u of URNS) {
      if (dist2(x, z, u.x, u.z) < u.radius * u.radius * 0.8) { inBasin = true; break; }
    }
    if (inBasin) continue;
    const scale = 2.6 + rand() * 7.5;
    out.push({
      x, z, y: heightAt(x, z) - scale * 0.3,
      scale, rot: rand() * Math.PI * 2, tilt: (rand() - 0.5) * 0.5,
      color: shardPalette[Math.floor(rand() * shardPalette.length)],
      cluster: -2, hero: false,
    });
    placed++;
  }
  return out;
}

// Dry shrubs and marker stones for scale in the empty sand.
export function buildProps() {
  const rand = rng(SEED ^ 0x51ed27);
  const out = [];
  let guard = 0;
  while (out.length < 320 && guard++ < 5000) {
    const x = (rand() * 2 - 1) * 930;
    const z = (rand() * 2 - 1) * 930;
    if (nearestRoute(x, z).dist < 24) continue;
    out.push({
      x, z, y: heightAt(x, z),
      scale: 1.9 + rand() * 3.0,
      rot: rand() * Math.PI * 2,
      kind: rand() < 0.72 ? 'shrub' : 'stone',
    });
  }
  return out;
}

export const START = { x: -880, z: 760, heading: Math.atan2(-800 + 880, 640 - 760) };
