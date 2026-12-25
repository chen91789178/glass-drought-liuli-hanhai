// main.js — game loop, Cart/OnFoot controls, Atlas HUD, Storyboard cameras.
// 《琉璃旱海》Glass Drought — drive the sail-cart, carry rain seeds, wake the urns.
// Cart drives the glowing riverbed; OnFoot walks into the crystal clusters.
// Task order is fixed: 青瓮 → 赤峽 → 琥珀瓮 → 紫晶埠 → 月白瓮.
import { OASES, GEODES, GATE, START, groundHeight } from './world.js';
import {
  Renderer, MeshBuilder, buildTerrain, buildRiver, buildLandmarks,
  buildBasins, buildGate, perspective, lookAt, multiply,
} from './render.js';
import { chimePickup, chimeDeliver, chimeGate, startWind } from './audio.js';

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot'); // Storyboard mode: ?shot=1..4, fixed camera + state

const glCanvas = document.getElementById('gl');
const hudCanvas = document.getElementById('hud');
const hud = hudCanvas.getContext('2d');
let renderer = null;
try {
  renderer = new Renderer(glCanvas);
} catch {
  // No WebGL2: say so on the HUD instead of a silent blank page.
  hudCanvas.width = innerWidth; hudCanvas.height = innerHeight;
  hud.fillStyle = '#1b2430'; hud.fillRect(0, 0, innerWidth, innerHeight);
  hud.fillStyle = '#f7f4ee'; hud.textAlign = 'center';
  hud.font = '600 22px "Noto Sans TC", "PingFang TC", sans-serif';
  hud.fillText('《琉璃旱海》需要 WebGL2，請用桌面 Chrome 開啟', innerWidth / 2, innerHeight / 2);
}

// ---- state -----------------------------------------------------------------
const state = {
  mode: 'cart', // 'cart' | 'foot'
  cart: { x: START.x, z: START.z, heading: START.heading, speed: 0 },
  foot: { x: START.x + 6, z: START.z + 4, heading: START.heading },
  taskIndex: 0,          // which basin is next
  carrying: false,       // holding its rain seed
  awakened: [false, false, false, false, false],
  wakeProgress: [null, null, null, null, null],
  waking: -1, wakeTimer: 0,
  gateSink: 0,
  startedAt: performance.now(),
  finished: false,
  message: '',
  messageUntil: 0,
};
const keys = new Set();
let camYaw = 0, camPitch = 0.32, dragging = false, lastMouse = null;

addEventListener('keydown', (e) => {
  startWind();
  keys.add(e.key.toLowerCase());
  // Key auto-repeat must not re-trigger toggles: holding F used to flip
  // cart/foot mode many times a second.
  if (!e.repeat) {
    if (e.key.toLowerCase() === 'f') toggleFoot();
    if (e.key.toLowerCase() === 'e') interact();
    if (e.key.toLowerCase() === 'r' && state.finished) restart();
  }
  if (['arrowup', 'arrowdown', ' '].includes(e.key.toLowerCase())) e.preventDefault();
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => { keys.clear(); dragging = false; });
hudCanvas.addEventListener('pointerdown', (e) => { startWind(); dragging = true; lastMouse = [e.clientX, e.clientY]; });
addEventListener('pointerup', () => { dragging = false; });
addEventListener('pointercancel', () => { dragging = false; });
addEventListener('pointermove', (e) => {
  if (!dragging || !lastMouse) return;
  camYaw -= (e.clientX - lastMouse[0]) * 0.005;
  camPitch = Math.min(1.1, Math.max(0.05, camPitch + (e.clientY - lastMouse[1]) * 0.004));
  lastMouse = [e.clientX, e.clientY];
});

function playerPos() { return state.mode === 'cart' ? state.cart : state.foot; }

// R on the settlement screen: full reset to a fresh run.
function restart() {
  state.mode = 'cart';
  state.cart = { x: START.x, z: START.z, heading: START.heading, speed: 0 };
  state.foot = { x: START.x + 6, z: START.z + 4, heading: START.heading };
  state.taskIndex = 0;
  state.carrying = false;
  state.awakened = [false, false, false, false, false];
  state.wakeProgress = [null, null, null, null, null];
  state.waking = -1; state.wakeTimer = 0;
  state.gateSink = 0;
  state.startedAt = performance.now();
  state.finished = false;
  refreshBasins();
  refreshGate();
  say('順發光河床走 · 先去青色晶簇取雨種', 6);
}
function say(text, seconds = 3.5) {
  state.message = text;
  state.messageUntil = performance.now() + seconds * 1000;
}

function toggleFoot() {
  if (state.finished || SHOT) return;
  if (state.mode === 'cart') {
    if (Math.abs(state.cart.speed) > 2) { say('先停車，再下車（F）'); return; }
    state.mode = 'foot';
    state.foot.x = state.cart.x + Math.cos(state.cart.heading + Math.PI / 2) * 5;
    state.foot.z = state.cart.z + Math.sin(state.cart.heading + Math.PI / 2) * 5;
    state.foot.heading = state.cart.heading;
    say('下車步行 · 走近晶簇按 E 取雨種 · F 回車上');
  } else {
    if (Math.hypot(state.foot.x - state.cart.x, state.foot.z - state.cart.z) > 16) {
      say('帆馱車不在附近，走回去再按 F');
      return;
    }
    state.mode = 'cart';
    say('上車 · 沿發光河床走');
  }
}

// E: pick a seed at the current geode, or deliver it at the basin heart.
function interact() {
  if (state.finished || state.waking >= 0 || SHOT) return;
  const i = state.taskIndex;
  if (i >= OASES.length) return;
  const p = playerPos();
  if (!state.carrying) {
    const g = GEODES[i];
    if (Math.hypot(p.x - g.x, p.z - g.z) < 30) {
      // Seeds are picked on foot, as the task plate and README say;
      // driving through the cluster used to bypass getting out.
      if (state.mode !== 'foot') { say('停車按 F 下車，走近晶簇再按 E 取雨種'); return; }
      state.carrying = true;
      chimePickup();
      say(`取到${OASES[i].name}的雨種 · 送到${OASES[i].name}瓮心按 E`);
    } else {
      say(`先去${OASES[i].name}的晶簇取雨種（看小地圖）`);
    }
  } else {
    const o = OASES[i];
    if (Math.hypot(p.x - o.x, p.z - o.z) < 34) {
      state.carrying = false;
      state.waking = i;
      state.wakeTimer = 0;
      chimeDeliver();
      say(`${o.name}正在返色……`, 4.5);
    } else {
      say(`把雨種送進${o.name}瓮心（看小地圖）`);
    }
  }
}

// ---- simulation ------------------------------------------------------------
let meshRefreshTimer = 0;
function step(dt) {
  // Basin/gate geometry rebuilds are throttled: rebuilding every frame
  // during the 4 s wake was pure waste on low-end GPUs.
  meshRefreshTimer += dt;
  const refreshDue = meshRefreshTimer >= 0.15;
  if (refreshDue) meshRefreshTimer = 0;
  if (state.waking >= 0) {
    state.wakeTimer += dt;
    const i = state.waking;
    const from = OASES[i].startGlaze;
    state.wakeProgress[i] = Math.min(1, from + (1 - from) * (state.wakeTimer / 4));
    if (refreshDue) refreshBasins();
    if (state.wakeTimer >= 4) {
      state.awakened[i] = true;
      state.waking = -1;
      state.taskIndex++;
      if (i === 0) { chimeGate(); say('青瓮已醒 · 玻璃峽口正在沉下，前路開了', 5); }
      else if (state.taskIndex >= OASES.length) { state.finished = true; }
      else say(`${OASES[i].name}已醒 · 下一站：${OASES[state.taskIndex].name}（先取雨種）`, 5);
      refreshBasins();
    }
  }
  if (state.awakened[0] && state.gateSink < 1) {
    state.gateSink = Math.min(1, state.gateSink + dt / 4);
    if (refreshDue || state.gateSink >= 1) refreshGate();
  }
  const fwd = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0);
  const turn = (keys.has('a') || keys.has('arrowleft') ? 1 : 0) - (keys.has('d') || keys.has('arrowright') ? 1 : 0);
  if (state.mode === 'cart') {
    const cart = state.cart;
    cart.heading += turn * 1.15 * dt * (cart.speed < -0.5 ? -1 : 1);
    const target = fwd * 24;
    cart.speed += (target - cart.speed) * Math.min(1, dt * (fwd ? 0.9 : 1.8));
    const nx = cart.x + Math.cos(cart.heading) * cart.speed * dt;
    const nz = cart.z + Math.sin(cart.heading) * cart.speed * dt;
    // Too steep in the travel direction (forward or reverse): the cart
    // refuses the cliff face instead of climbing it.
    const dir = cart.speed < 0 ? -1 : 1;
    const rise = groundHeight(nx + Math.cos(cart.heading) * 5 * dir, nz + Math.sin(cart.heading) * 5 * dir)
      - groundHeight(cart.x, cart.z);
    if (rise > 4.2 && cart.speed !== 0) { cart.speed = 0; say('崖太陡，帆馱車爬不上去 · 回到河床'); }
    else if (!state.awakened[0] && state.gateSink < 0.6
      && Math.hypot(nx - GATE.x, nz - GATE.z) < 20) {
      cart.speed = 0; say('玻璃峽口還關著 · 先讓青瓮返色');
    } else {
      cart.x = Math.min(1880, Math.max(-90, nx));
      cart.z = Math.min(1880, Math.max(-90, nz));
    }
  } else {
    const foot = state.foot;
    foot.heading += turn * 2.2 * dt;
    const speed = fwd * 8;
    const nx = foot.x + Math.cos(foot.heading) * speed * dt;
    const nz = foot.z + Math.sin(foot.heading) * speed * dt;
    // Slope judged 3 m ahead, not per frame: a per-frame rise is always
    // tiny, which let the picker walk straight up cliff faces.
    const ahead = groundHeight(foot.x + Math.cos(foot.heading) * 3 * Math.sign(fwd || 1),
      foot.z + Math.sin(foot.heading) * 3 * Math.sign(fwd || 1));
    if (fwd === 0 || ahead - groundHeight(foot.x, foot.z) < 2.4) {
      foot.x = Math.min(1880, Math.max(-90, nx));
      foot.z = Math.min(1880, Math.max(-90, nz));
    }
  }
}

// ---- characters ------------------------------------------------------------
// The picker: star-disc head, slate cloak cone. Rides the cart or walks.
function buildPicker(mb, x, y, z, heading, holdingColor) {
  const c = Math.cos(heading), s = Math.sin(heading);
  const at = (dx, dy, dz) => [x + dx * c - dz * s, y + dy, z + dx * s + dz * c];
  mb.cone(x, y, z, 0.85, 1.9, [0.10, 0.13, 0.22], 9); // cloak: near-black slate silhouette
  // Star disc: a flat brass ring with a dark face, tilted toward travel.
  const discC = at(0.1, 2.15, 0);
  for (let i = 0; i < 12; i++) {
    const a0 = (i / 12) * Math.PI * 2, a1 = ((i + 1) / 12) * Math.PI * 2;
    const rim = (a, r) => at(0.1 + Math.cos(a) * r * 0.35, 2.15 + Math.sin(a) * r, Math.cos(a) * r * 0.94);
    mb.quad(rim(a0, 0.50), rim(a0, 0.72), rim(a1, 0.72), rim(a1, 0.50), [0.98, 0.66, 0.10]);
    mb.tri(discC, rim(a1, 0.50), rim(a0, 0.50), [0.05, 0.07, 0.10]);
  }
  // Scarf in basin teal and two arms: the silhouette reads as a person,
  // not a cone with a disc, when the contact sheet shrinks it.
  // Slim scarf ring tight to the neck, not a floating teal bar.
  mb.box(...at(0.05, 1.82, 0), 0.42, 0.15, 0.70, [0.0, 0.55, 0.48], -heading);
  // Arms hug the cloak cone (start dz 0.16, hands dz 0.42) so no detached
  // dark slab floats beside the body at screenshot scale.
  mb.quad(at(0.12, 1.52, 0.16), at(0.26, 1.52, 0.34), at(0.68, 1.04, 0.42), at(0.52, 1.04, 0.28),
    [0.10, 0.13, 0.22]);
  mb.quad(at(0.26, 1.52, -0.34), at(0.12, 1.52, -0.16), at(0.52, 1.04, -0.28), at(0.68, 1.04, -0.42),
    [0.10, 0.13, 0.22]);
  if (holdingColor) {
    const hand = at(0.85, 1.55, 0);
    mb.crystal(hand[0], hand[1], hand[2], 0.22, 0.85, holdingColor);
  }
}

// The sail-cart: sled hull, mast, three-stripe triangular glass sail.
function buildCart(mb, cart, pickerAboard, holdingColor) {
  // Skid bottom sits at dy=0 and the actor transform scales 1.9x about
  // the ground, so any base lift here is nearly doubled on screen:
  // +0.55 floated the skids ~1.05 m over the sand (real-GPU report).
  const y = groundHeight(cart.x, cart.z) + 0.03;
  const c = Math.cos(cart.heading), s = Math.sin(cart.heading);
  // Slope fit: the cart used to stay level on a side slope, burying the
  // uphill skid in the sand (crossing frame, Gemini v6 review: ground
  // under the left skid ran +0.28..+0.68 m over the cart centre).
  // Sample the ground plane in the cart frame and tilt every vertex by
  // it. Local dy maps through the same 1.9x actor scale as dx/dz, so
  // the offset is simply world slope x local offset. Clamped so cliff
  // edges tilt the cart, never flip it.
  const clampSlope = (v) => Math.max(-0.25, Math.min(0.25, v));
  const slopeAlong = clampSlope(
    (groundHeight(cart.x + c * 5, cart.z + s * 5) - groundHeight(cart.x - c * 5, cart.z - s * 5)) / 10);
  const slopeAcross = clampSlope(
    (groundHeight(cart.x - s * 2.5, cart.z + c * 2.5) - groundHeight(cart.x + s * 2.5, cart.z - c * 2.5)) / 5);
  const at = (dx, dy, dz) => [cart.x + dx * c - dz * s,
    y + dy + slopeAlong * dx + slopeAcross * dz, cart.z + dx * s + dz * c];
  // Streamlined wooden boat hull on glaze skids — tapered bow and stern,
  // teal glaze strake along the side; never a brown rectangular box.
  const wood = [0.36, 0.22, 0.12], woodDark = [0.24, 0.15, 0.08], glazeSide = [0.05, 0.55, 0.50];
  const deckY = 1.35, keelY = 0.35;
  const bow = at(3.6, deckY - 0.15, 0), sternL = at(-2.9, deckY, -1.05), sternR = at(-2.9, deckY, 1.05);
  const midL = at(0.4, deckY, -1.35), midR = at(0.4, deckY, 1.35);
  const keelF = at(2.2, keelY, 0), keelB = at(-2.4, keelY + 0.15, 0);
  mb.quad(sternL, midL, bow, at(-0.6, deckY + 0.05, 0), wood); // deck port half
  mb.quad(at(-0.6, deckY + 0.05, 0), bow, midR, sternR, wood);
  mb.quad(midL, sternL, keelB, keelF, glazeSide); // port strake
  mb.quad(sternR, midR, keelF, keelB, glazeSide.map((v) => v * 0.82));
  mb.tri(bow, midL, keelF, woodDark);
  mb.tri(midR, bow, keelF, woodDark);
  mb.quad(sternR, sternL, keelB, keelB, woodDark);
  mb.box(...at(-2.35, 1.55, 0), 1.15, 0.85, 2.0, [0.44, 0.28, 0.14], -cart.heading); // cargo bin
  // Pale-wood rim trim on the bin's top edge so it reads as built craft.
  for (const dz of [-0.97, 0.97]) {
    mb.box(...at(-2.35, 2.0, dz), 1.25, 0.12, 0.12, [0.74, 0.54, 0.31], -cart.heading);
  }
  for (const dx of [-2.92, -1.78]) {
    mb.box(...at(dx, 2.0, 0), 0.12, 0.12, 2.06, [0.74, 0.54, 0.31], -cart.heading);
  }
  mb.box(...at(0.4, deckY + 0.12, 0), 3.6, 0.16, 1.7, [0.52, 0.35, 0.18], -cart.heading); // deck plank
  for (const side of [-1, 1]) {
    // Glaze skids, tips curving up at the bow. Three segments so each
    // section sits at its own slope height (a box cannot pitch); the
    // steps are centimetres at screenshot scale.
    for (const segX of [-2.27, -0.4, 1.47]) {
      mb.box(...at(segX, 0.10, side * 1.18), 1.88, 0.20, 0.30, [0.08, 0.62, 0.56], -cart.heading);
    }
    mb.quad(at(2.3, 0.02, side * 1.18), at(2.3, 0.22, side * 1.18),
      at(3.5, 0.85, side * 1.05), at(3.5, 0.62, side * 1.05), [0.08, 0.62, 0.56]);
    mb.quad(at(0.9, 0.2, side * 1.18), at(1.15, 0.2, side * 1.18),
      at(0.65, 1.0, side * 1.05), at(0.4, 1.0, side * 1.05), woodDark);
    mb.quad(at(-2.0, 0.2, side * 1.18), at(-1.75, 0.2, side * 1.18),
      at(-2.1, 1.0, side * 0.95), at(-2.35, 1.0, side * 0.95), woodDark);
  }
  mb.box(...at(0.4, 3.1, 0), 0.24, 4.6, 0.24, [0.16, 0.10, 0.05], -cart.heading); // mast
  // Triangular sail in three vertical stripes: red, gold, teal — deepened
  // so the cart silhouette pops against pale sand at thumbnail size.
  const stripes = [[0.78, 0.02, 0.06], [0.94, 0.52, 0.02], [0.0, 0.48, 0.42]];
  // Sail as a subdivided surface bulging forward with the wind, so its
  // curve reads in a still frame; three stripes across its width.
  const sailPt = (u, v) => { // u across (-1..1), v base->apex (0..1)
    const bulge = Math.sin(v * Math.PI) * (1 - u * u) * 0.85;
    return at(-1.5 + (0.4 + 1.5) * v + bulge, 1.7 + (5.6 - 1.7) * v, u * 1.9 * (1 - v * 0.93));
  };
  for (let i = 0; i < 3; i++) {
    const u0 = -1 + i * (2 / 3), u1 = -1 + (i + 1) * (2 / 3);
    const rows = 5, cols = 3;
    for (let r = 0; r < rows; r++) {
      for (let q = 0; q < cols; q++) {
        const ua = u0 + (u1 - u0) * q / cols, ub = u0 + (u1 - u0) * (q + 1) / cols;
        const va = r / rows, vb = (r + 1) / rows;
        mb.quad(sailPt(ua, va), sailPt(ub, va), sailPt(ub, vb), sailPt(ua, vb), stripes[i]);
        mb.quad(sailPt(ub, va), sailPt(ua, va), sailPt(ua, vb), sailPt(ub, vb), stripes[i].map((v) => v * 0.8));
      }
    }
  }
  // Hull trim, sail battens and rigging struts: close-up craft detail.
  for (const side of [-1, 1]) {
    mb.box(...at(0, 1.18, side * 1.28), 5.7, 0.20, 0.10, [0.95, 0.62, 0.10], -cart.heading);
    mb.quad(at(2.6, 0.35, side * 1.15), at(2.85, 0.35, side * 1.15),
      at(0.55, 2.6, side * 0.18), at(0.30, 2.6, side * 0.18), [0.16, 0.10, 0.05]);
  }
  for (const t of [0.30, 0.55, 0.78]) {
    // Battens thinned ~45%, ends inside the sail edge, warm ochre wood.
    const yB = 1.7 + (5.6 - 1.7) * t, half = 1.9 * (1 - t * 0.93) * 0.92;
    mb.box(...at(-1.5 + (0.4 + 1.5) * t, yB, 0), 0.08, 0.08, half * 2, [0.353, 0.243, 0.169], -cart.heading);
  }
  const mastTop = at(0.4, 5.85, 0);
  mb.crystal(mastTop[0], mastTop[1], mastTop[2], 0.20, 0.8, holdingColor ?? [1, 0.82, 0.45]);
  // Rain seeds already harvested ride visible in the cargo bin.
  if (holdingColor) {
    for (const dz of [-0.6, 0, 0.6]) {
      const seed = at(-2.4, 2.15, dz);
      mb.crystal(seed[0], seed[1], seed[2], 0.30, 1.0, holdingColor);
    }
  }
  // Task lantern on the prow, coloured for the current basin.
  const lantern = at(3.6, 1.9, 0);
  mb.crystal(lantern[0], lantern[1], lantern[2], 0.3, 1.1, holdingColor ?? [1, 0.82, 0.45]);
  if (pickerAboard) {
    const seat = at(2.05, 1.50, 0.55);
    buildPicker(mb, seat[0], seat[1], seat[2], cart.heading, holdingColor);
  }
}

// ---- meshes ----------------------------------------------------------------
let terrainMesh, riverCore, riverHalo, landmarkSolid, landmarkGlow, basinSolid, basinGlow, gateMesh;
function refreshBasins() {
  renderer.dispose(basinSolid); renderer.dispose(basinGlow);
  const built = buildBasins(state.awakened, state.wakeProgress);
  basinSolid = renderer.upload(built.solid);
  basinGlow = renderer.upload(built.glow);
}
function refreshGate() {
  renderer.dispose(gateMesh);
  gateMesh = renderer.upload(buildGate(state.gateSink));
}
function buildStatic() {
  terrainMesh = renderer.upload(buildTerrain());
  const river = buildRiver();
  riverCore = renderer.upload(river.core);
  riverHalo = renderer.upload(river.halo);
  const landmarks = buildLandmarks();
  landmarkSolid = renderer.upload(landmarks.solid);
  landmarkGlow = renderer.upload(landmarks.glow);
  refreshBasins();
  refreshGate();
}

// ---- HUD: Atlas minimap + task plate ---------------------------------------
function drawAtlas(cx, cy, radius) {
  const map = (x, z) => [
    cx + ((x + 128) / 2048 - 0.5) * radius * 1.72,
    cy - ((z + 128) / 2048 - 0.5) * radius * 1.72,
  ];
  hud.save();
  hud.beginPath(); hud.arc(cx, cy, radius, 0, Math.PI * 2);
  hud.fillStyle = 'rgba(27,36,48,0.82)'; hud.fill();
  hud.lineWidth = 3; hud.strokeStyle = 'rgba(247,244,238,0.9)'; hud.stroke();
  hud.clip();
  // River network on the map.
  hud.strokeStyle = 'rgba(255,196,92,0.95)'; hud.lineWidth = 3; hud.lineCap = 'round';
  const routes = [
    [[120, 80], [460, 40], [820, 150], [980, 260], [1260, 580], [1180, 960], [1060, 1140]],
    [[980, 260], [600, 600], [500, 760]],
    [[980, 260], [1460, 250], [1660, 280]],
  ];
  for (const route of routes) {
    hud.beginPath();
    route.forEach(([x, z], i) => { const [mx, my] = map(x, z); i ? hud.lineTo(mx, my) : hud.moveTo(mx, my); });
    hud.stroke();
  }
  // Five urns: hollow = asleep, solid glaze = awake, ring = current task.
  OASES.forEach((o, i) => {
    const [mx, my] = map(o.x, o.z);
    hud.beginPath(); hud.arc(mx, my, 9, 0, Math.PI * 2);
    if (state.awakened[i]) { hud.fillStyle = o.css; hud.fill(); }
    else { hud.fillStyle = '#39414c'; hud.fill(); hud.lineWidth = 3; hud.strokeStyle = o.css; hud.stroke(); }
    if (i === state.taskIndex && !state.finished) {
      hud.beginPath(); hud.arc(mx, my, 15, 0, Math.PI * 2);
      hud.lineWidth = 3; hud.strokeStyle = '#ffd873'; hud.stroke();
    }
  });
  // Current geode sparkles until its seed is picked.
  if (!state.carrying && state.taskIndex < GEODES.length && !state.finished) {
    const g = GEODES[state.taskIndex];
    const [mx, my] = map(g.x, g.z);
    hud.fillStyle = '#ffffff';
    hud.beginPath();
    hud.moveTo(mx, my - 11); hud.lineTo(mx + 4, my); hud.lineTo(mx, my + 11); hud.lineTo(mx - 4, my);
    hud.closePath(); hud.fill();
  }
  // Player arrow.
  const p = playerPos();
  const [px, py] = map(p.x, p.z);
  hud.save(); hud.translate(px, py); hud.rotate(-p.heading);
  hud.fillStyle = '#ffffff';
  hud.beginPath(); hud.moveTo(10, 0); hud.lineTo(-7, -6); hud.lineTo(-7, 6); hud.closePath(); hud.fill();
  hud.restore();
  hud.restore();
}

function taskText() {
  if (state.finished) return ['旱海已醒', '五瓮已復色'];
  const o = OASES[state.taskIndex];
  const p = playerPos();
  const target = state.carrying ? o : GEODES[state.taskIndex];
  const dist = Math.hypot(p.x - target.x, p.z - target.z);
  if (state.waking >= 0) return [`${o.name} · 返色中`, '植物與光環正在醒來'];
  // "Arrived" must match interact()'s real radii (30 geode / 34 basin);
  // under 100 m count metres so the plate never reads "0.0 里外".
  if (dist < (state.carrying ? 34 : 30)) {
    return state.carrying
      ? [`${o.name} · 送雨種`, '已抵達瓮心 · 按 E 送雨種']
      : [`${o.name} · 取雨種`, state.mode === 'foot' ? '已抵達晶簇 · 按 E 採集' : '已抵達晶簇 · 按 F 下車採集'];
  }
  const away = dist < 100 ? `${Math.round(dist)} 米` : `${(dist / 1000).toFixed(1)} 里`;
  return state.carrying
    ? [`${o.name} · 送雨種`, `前路 ${away} · 到瓮心按 E`]
    : [`${o.name} · 取雨種`, `晶簇在 ${away}外 · 下車走近按 E`];
}

function drawHud(w, h, shotMode) {
  // HUD is authored in CSS/design pixels; scale into the backing store.
  hud.setTransform(renderScale, 0, 0, renderScale, 0, 0);
  hud.clearRect(0, 0, w, h);
  drawAtlas(78, 78, 58);
  // Task plate, top right.
  const [title, sub] = taskText();
  const plateW = 262, plateX = w - plateW - 20, plateY = 20;
  hud.fillStyle = 'rgba(27,36,48,0.88)';
  hud.beginPath(); hud.roundRect(plateX, plateY, plateW, 66, 12); hud.fill();
  const accent = state.finished ? '#ffd873' : OASES[state.taskIndex].css;
  hud.fillStyle = accent; hud.fillRect(plateX, plateY + 9, 7, 48);
  hud.fillStyle = '#f7f4ee';
  hud.font = '700 25px "Noto Sans TC", "PingFang TC", sans-serif';
  hud.fillText(title, plateX + 22, plateY + 33);
  hud.font = '400 16px "Noto Sans TC", "PingFang TC", sans-serif';
  hud.fillStyle = 'rgba(247,244,238,0.85)';
  hud.fillText(sub, plateX + 22, plateY + 56);
  // Progress pips under the atlas.
  OASES.forEach((o, i) => {
    hud.beginPath(); hud.arc(34 + i * 26, 154, 8.5, 0, Math.PI * 2);
    hud.fillStyle = state.awakened[i] ? o.css : 'rgba(27,36,48,0.55)';
    hud.fill();
    hud.lineWidth = 2.5; hud.strokeStyle = o.css; hud.stroke();
  });
  if (shotMode === '1') {
    // Pale halo behind the title so it stays legible over bright sand.
    hud.save();
    // Faint warm backing so title/subtitle survive bright sand at 768px.
    hud.fillStyle = 'rgba(14,22,30,0.52)';
    // Tight to the left edge and clear of the cart's skid/stern.
    hud.beginPath(); hud.roundRect(8, h - 82, 240, 72, 12); hud.fill();
    hud.shadowColor = 'rgba(14,22,30,0.65)';
    hud.shadowBlur = 7;
    hud.font = '700 34px "Noto Sans TC", "PingFang TC", sans-serif';
    hud.fillStyle = '#f7f4ee';
    hud.fillText('《琉璃旱海》', 20, h - 52);
    hud.fillText('《琉璃旱海》', 20, h - 52);
    hud.font = '600 15px "Noto Sans TC", "PingFang TC", sans-serif';
    hud.fillText('駕帆馱車 · 送雨種 · 喚醒五瓮', 22, h - 24);
    hud.fillText('駕帆馱車 · 送雨種 · 喚醒五瓮', 22, h - 24);
    hud.restore();
  }
  if (!shotMode) {
    const elapsed = (performance.now() - state.startedAt) / 1000;
    if (elapsed < 50 && !state.finished) {
      hud.fillStyle = 'rgba(27,36,48,0.78)';
      hud.beginPath(); hud.roundRect(24, h - 118, 470, 94, 12); hud.fill();
      hud.fillStyle = '#f7f4ee';
      hud.font = '600 19px "Noto Sans TC", "PingFang TC", sans-serif';
      hud.fillText('你是拾色人，駕帆馱車順發光河床走', 44, h - 86);
      hud.font = '400 17px "Noto Sans TC", "PingFang TC", sans-serif';
      hud.fillText('W A S D 駕駛 · 滑鼠拖曳看四周 · F 上下車', 44, h - 58);
      hud.fillText('下車走近同色晶簇按 E 取雨種，再送進同色瓮', 44, h - 34);
    }
    if (state.message && performance.now() < state.messageUntil) {
      hud.font = '600 21px "Noto Sans TC", "PingFang TC", sans-serif';
      const tw = hud.measureText(state.message).width;
      hud.fillStyle = 'rgba(27,36,48,0.85)';
      hud.beginPath(); hud.roundRect((w - tw) / 2 - 22, h - 76, tw + 44, 46, 23); hud.fill();
      hud.fillStyle = '#f7f4ee';
      hud.fillText(state.message, (w - tw) / 2, h - 45);
    }
    if (state.finished) {
      hud.fillStyle = 'rgba(27,36,48,0.72)';
      hud.fillRect(0, 0, w, h);
      hud.textAlign = 'center';
      hud.fillStyle = '#f7f4ee';
      hud.font = '700 54px "Noto Sans TC", "PingFang TC", sans-serif';
      hud.fillText('旱海已醒', w / 2, h / 2 - 30);
      hud.font = '400 22px "Noto Sans TC", "PingFang TC", sans-serif';
      hud.fillText('五座瓮各自回到了自己的顏色。發光的河床會留給後面的人。', w / 2, h / 2 + 18);
      hud.font = '600 18px "Noto Sans TC", "PingFang TC", sans-serif';
      hud.fillText('按 R 重新開始', w / 2, h / 2 + 56);
      hud.font = '400 16px "Noto Sans TC", "PingFang TC", sans-serif';
      hud.fillStyle = 'rgba(247,244,238,0.75)';
      hud.fillText('概念原案：Grok（xAI）', w / 2, h - 36);
      hud.textAlign = 'left';
    }
  }
}

// ---- Storyboard: four fixed frames -----------------------------------------
// Each stages a real game state (same simulation objects, same renderer) so a
// screenshot is the game itself, never a mock-up.
function stageStoryboard(shot) {
  if (shot === '1') {
    // Cover: cart left foreground, river centre, half-glazed 青瓮 right.
    state.cart = { x: 668, z: 98, heading: 0.34, speed: 0 };
    state.taskIndex = 0; state.carrying = true;
    // Left-rear oblique (~32 deg off the stern, slightly high): sail curve,
    // hull strake and star-disc driver all read; cart sits left foreground.
    const back = [-Math.cos(0.34), -Math.sin(0.34)];
    const left = [-back[1], back[0]];
    const eye = [668 + back[0] * 34 - left[0] * 20, 0, 98 + back[1] * 34 - left[1] * 20];
    eye[1] = groundHeight(eye[0], eye[2]) + 13;
    return { eye, target: [852, 18, 180], fov: 42 };
  }
  if (shot === '2') {
    // Crossing: low behind the cart in the red slot canyon, seed aboard.
    state.awakened[0] = true; state.gateSink = 1;
    state.taskIndex = 1; state.carrying = true;
    state.cart = { x: 668, z: 538, heading: Math.atan2(760 - 538, 500 - 668), speed: 0 };
    const h = state.cart.heading;
    // Low behind the stern, pulled back to 15 m (v4's 13 m put the mast
    // crystal tip on the top edge) and pitched down slightly: cart large,
    // glass cliffs flank the slot canyon, red basin at the vanishing point.
    const back = [state.cart.x - Math.cos(h) * 17.5 - Math.sin(h) * 8,
      state.cart.z - Math.sin(h) * 17.5 + Math.cos(h) * 8];
    return {
      eye: [back[0], groundHeight(back[0], back[1]) + 6.5, back[1]],
      target: [state.cart.x + Math.cos(h) * 34, groundHeight(state.cart.x, state.cart.z) + 3.5,
        state.cart.z + Math.sin(h) * 34], fov: 56,
    };
  }
  if (shot === '3') {
    // Picking: on foot before the violet geode, cart parked behind.
    state.awakened[0] = state.awakened[1] = state.awakened[2] = true;
    state.gateSink = 1; state.taskIndex = 3; state.carrying = false;
    state.mode = 'foot';
    state.cart = { x: 844, z: 970, heading: 0.7, speed: 0 };
    state.foot = { x: 891, z: 1027, heading: Math.atan2(1040 - 1027, 900 - 891) };
    // Low eye looking slightly up (v4's +19 m read flat/top-down): the
    // horizon and sky enter the top of frame, picker silhouetted against
    // the geode — oblique tension, still readable at thumbnail size.
    return { eye: [862, groundHeight(862, 998) + 5, 998], target: [902, 106, 1042], fov: 48 };
  }
  // 4: panorama — all five urns awake, river network lit, from 拍照台.
  state.awakened = [true, true, true, true, true];
  state.gateSink = 1; state.taskIndex = 5; state.finished = true;
  state.cart = { x: 1620, z: 210, heading: -0.5, speed: 0 };
  return { eye: [340, 395, 30], target: [1060, -10, 690], fov: 57 };
}

// ---- frame -----------------------------------------------------------------
let shotCamera = null;
// Render scale: storyboard frames render at 2x (2560x960 backing store) and
// are downscaled to the contest's 1280x480 — true supersampling, so edges
// and HUD text stay crisp instead of aliasing. Live play follows the display
// pixel ratio (capped at 2) for the same reason.
let renderScale = 1;
function resize() {
  const w = SHOT ? 1280 : innerWidth;
  const h = SHOT ? 480 : innerHeight;
  renderScale = SHOT ? 2 : Math.min(1.5, Math.max(1, devicePixelRatio || 1));
  for (const canvas of [glCanvas, hudCanvas]) {
    canvas.width = Math.round(w * renderScale);
    canvas.height = Math.round(h * renderScale);
    canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
  }
}
addEventListener('resize', resize);

function camera() {
  if (shotCamera) return shotCamera;
  const p = playerPos();
  const dist = state.mode === 'cart' ? 42 : 24;
  const yaw = p.heading + Math.PI + camYaw;
  const eye = [
    p.x + Math.cos(yaw) * dist * Math.cos(camPitch),
    groundHeight(p.x, p.z) + 6 + dist * Math.sin(camPitch),
    p.z + Math.sin(yaw) * dist * Math.cos(camPitch),
  ];
  eye[1] = Math.max(eye[1], groundHeight(eye[0], eye[2]) + 4);
  return { eye, target: [p.x + Math.cos(p.heading) * 14, groundHeight(p.x, p.z) + 5, p.z + Math.sin(p.heading) * 14], fov: 55 };
}

function frame(now) {
  const dt = Math.min(0.05, (now - (frame.last ?? now)) / 1000);
  frame.last = now;
  if (!SHOT) step(dt);
  const w = glCanvas.width, h = glCanvas.height;
  const cam = camera();
  renderer.lastCam = cam.eye;
  renderer.lastTarget = cam.target;
  renderer.drawSky(w, h);
  const mvp = multiply(perspective(cam.fov, w / h, 0.5, 9500), lookAt(cam.eye, cam.target));
  renderer.draw(terrainMesh, mvp, cam.eye, 0);
  renderer.draw(landmarkSolid, mvp, cam.eye, 0);
  renderer.draw(basinSolid, mvp, cam.eye, 0.12);
  renderer.draw(riverHalo, mvp, cam.eye, 0.9);
  renderer.draw(riverCore, mvp, cam.eye, 0.55);
  renderer.draw(landmarkGlow, mvp, cam.eye, 0.75);
  renderer.draw(basinGlow, mvp, cam.eye, 0.8);
  renderer.draw(gateMesh, mvp, cam.eye, 0.35);
  // Dynamic actors, rebuilt each frame (a few hundred triangles).
  const actors = new MeshBuilder();
  const holding = (state.carrying || SHOT === '3') && state.taskIndex < OASES.length
    ? OASES[state.taskIndex].glaze : null;
  actors.transform = { x: state.cart.x, y: groundHeight(state.cart.x, state.cart.z), z: state.cart.z, scale: 1.9 };
  buildCart(actors, state.cart, state.mode === 'cart', holding);
  actors.transform = null;
  if (state.mode === 'foot') {
    actors.transform = { x: state.foot.x, y: groundHeight(state.foot.x, state.foot.z), z: state.foot.z, scale: 1.5 };
    buildPicker(actors, state.foot.x, groundHeight(state.foot.x, state.foot.z) + 0.02,
      state.foot.z, state.foot.heading, holding);
    actors.transform = null;
  }
  // Contact shadows, sail light-stream and rain-seed resonance rings.
  // Storyboard frames use a fixed phase so screenshots stay reproducible;
  // live play animates them.
  const phase = SHOT ? 0.35 : now / 1000;
  const fx = new MeshBuilder();
  const cartGroundY = groundHeight(state.cart.x, state.cart.z);
  fx.ellipse(state.cart.x, cartGroundY + 0.16, state.cart.z, 9.4, 5.0, -state.cart.heading, [0.26, 0.17, 0.11], 0.62);
  if (state.mode === 'foot') {
    fx.ellipse(state.foot.x, groundHeight(state.foot.x, state.foot.z) + 0.14, state.foot.z,
      2.6, 1.9, -state.foot.heading, [0.26, 0.17, 0.11], 0.52);
  }
  const fxMesh = renderer.upload(fx);
  renderer.draw(fxMesh, mvp, cam.eye, 0);
  renderer.dispose(fxMesh);
  const stream = new MeshBuilder();
  {
    // Wind-sail light stream: three coloured ribbons trailing the sail.
    const back = [-Math.cos(state.cart.heading), -Math.sin(state.cart.heading)];
    const side = [-back[1], back[0]];
    const stripes = [[0.90, 0.10, 0.14], [1, 0.62, 0.08], [0.05, 0.75, 0.62]];
    stripes.forEach((col, si) => {
      const off = (si - 1) * 1.7;
      let prev = null;
      for (let i = 0; i <= 14; i++) {
        const t = i / 14;
        const along = 2.5 + t * 21;
        const wave = Math.sin(phase * 2.4 + t * 7 + si * 1.7) * (0.35 + t * 1.5);
        const cx = state.cart.x + back[0] * along + side[0] * (off * (1 - t * 0.6) + wave);
        const cz = state.cart.z + back[1] * along + side[1] * (off * (1 - t * 0.6) + wave);
        const cy = cartGroundY + 11.2 - t * 4.2 + Math.sin(phase * 3 + t * 9 + si) * 0.55;
        const half = 0.45 * (1 - t) + 0.06;
        const a = [cx - side[0] * half, cy, cz - side[1] * half];
        const b = [cx + side[0] * half, cy, cz + side[1] * half];
        if (prev) stream.quad(prev[0], prev[1], b, a, col, 0.22 * (1 - t) + 0.02);
        prev = [a, b];
      }
    });
    // Short sand trails kicked up behind the skids.
    for (const sideOff of [-2.2, 2.2]) {
      let prevT = null;
      for (let i = 0; i <= 8; i++) {
        const t = i / 8, along = 5 + t * 13;
        const cx = state.cart.x + back[0] * along + side[0] * sideOff * (1 + t * 0.5);
        const cz = state.cart.z + back[1] * along + side[1] * sideOff * (1 + t * 0.5);
        const cy = groundHeight(cx, cz) + 0.8 + Math.sin(t * Math.PI) * 1.6;
        const half = 0.5 + t * 1.5;
        const a = [cx - side[0] * half, cy, cz - side[1] * half];
        const b = [cx + side[0] * half, cy, cz + side[1] * half];
        if (prevT) stream.quad(prevT[0], prevT[1], b, a, [0.92, 0.80, 0.58], 0.20 * (1 - t));
        prevT = [a, b];
      }
    }
    // Resonance: rings breathing around the current target, and around the
    // cart while it carries a seed — the seed lights its destination.
    if (!state.finished && state.taskIndex < OASES.length) {
      const o = OASES[state.taskIndex];
      const target = state.carrying ? o : GEODES[state.taskIndex];
      const ty = groundHeight(target.x, target.z) + 1.3;
      for (let k = 0; k < 3; k++) {
        // Radii keep clear of the cairn ring at 21 m: no ring slicing
        // through the little stone trees in the picking frame.
        const r = 8 + k * 4 + Math.sin(phase * 1.8 - k * 0.9) * 1.1;
        stream.ring(target.x, ty + k * 0.4, target.z, r, r + 1.4, o.glaze, 48, 0.55 - k * 0.15);
      }
      if (state.carrying) {
        const r = 8.0 + Math.sin(phase * 2.2) * 1.1;
        stream.ring(state.cart.x, cartGroundY + 0.95, state.cart.z, r, r + 1.1, o.glaze, 40, 0.38);
      }
    }
  }
  const streamMesh = renderer.upload(stream);
  renderer.draw(streamMesh, mvp, cam.eye, 0.9);
  renderer.dispose(streamMesh);
  const actorMesh = renderer.upload(actors);
  renderer.draw(actorMesh, mvp, cam.eye, 0.08);
  renderer.dispose(actorMesh);
  drawHud(w / renderScale, h / renderScale, SHOT);
  if (!SHOT) requestAnimationFrame(frame);
  else document.title = 'shot-ready';
}

if (renderer) { buildStatic(); resize(); }
if (!renderer) {
  // message already drawn above; nothing else can run
} else if (SHOT) {
  shotCamera = stageStoryboard(SHOT);
  refreshBasins();
  refreshGate();
  frame(performance.now());
} else {
  say('順發光河床走 · 先去青色晶簇取雨種', 6);
  requestAnimationFrame(frame);
}
