/* ===========================================================
   ARENA STRIKE 3D — lightweight multiplayer arena shooter
   Three.js (rendering) + PeerJS (peer-to-peer rooms)
   Host player acts as relay/authority. No backend needed.
   =========================================================== */
'use strict';

/* ---------------- constants ---------------- */
const GAME_VER     = 13;  // bump with index.html's game.js?v= on every release
const ROOM_PREFIX  = 'arena-strike-x7-';
let   mapSize      = 70;          // current map width/depth (per map)
const EYE          = 1.62;        // eye height
const PLAYER_R     = 0.4;         // body radius
const PLAYER_H     = 1.8;
const WALK         = 7.0;
const SPRINT       = 10.2;
const JUMP_V       = 9.2;
const GRAVITY      = -24;
const MAX_HIT_DMG  = 180;         // host-side sanity clamp per hit message
/* weapons: dmg body / head, fire interval, mag, reserve, reload, spread, auto?, pellets, range */
const WEAPONS = [
  { name:'RIFLE',   dmg:20, hdmg:50, fireMs:125, mag:30, reserve:90,  reloadMs:1500, spread:0.012, auto:true,  pellets:1, range:120, tracer:0xffe08a, sndF:880,  gunScale:[1,1,1] },
  { name:'PISTOL',  dmg:28, hdmg:70, fireMs:270, mag:12, reserve:48,  reloadMs:1100, spread:0.006, auto:false, pellets:1, range:100, tracer:0x9ad7ff, sndF:1050, gunScale:[0.9,0.8,0.55] },
  { name:'MG',      dmg:11, hdmg:22, fireMs:68,  mag:50, reserve:200, reloadMs:2300, spread:0.030, auto:true,  pellets:1, range:100, tracer:0xffb36b, sndF:760,  gunScale:[1.3,1.3,1.15] },
  { name:'SHOTGUN', dmg:9,  hdmg:16, fireMs:900, mag:6,  reserve:30,  reloadMs:2400, spread:0.055, auto:false, pellets:8, range:45,  tracer:0xff8a7a, sndF:420,  gunScale:[1.6,1.4,0.9] },
  { name:'SNIPER',  dmg:85, hdmg:170,fireMs:1200,mag:5,  reserve:20,  reloadMs:2600, spread:0.001, auto:false, pellets:1, range:200, tracer:0xb7f7ff, sndF:520,  gunScale:[1.1,1.1,1.6] },
  { name:'ROCKET',  dmg:95, hdmg:95, fireMs:1500,mag:4,  reserve:12,  reloadMs:3000, spread:0,     auto:false, pellets:1, range:100, tracer:0xffa36b, sndF:180,  gunScale:[1.9,1.9,1.7] },
];
const SNIPER = 4, ROCKET = 5;
const NET_MS       = 50;          // 20 Hz state send
const RESPAWN_MS   = 3000;
const COLORS       = ['#e74c3c','#3498db','#2ecc71','#f1c40f','#9b59b6','#e67e22','#1abc9c','#fd79a8'];

const SPAWNS = [
  [ 0, 0, -28], [ 0, 0, 28], [-28, 0, 0], [ 28, 0, 0],
  [-22, 0, -22], [ 22, 0, 22], [-22, 0, 22], [ 22, 0, -22],
];

/* ---------------- tiny DOM helpers ---------------- */
const $ = id => document.getElementById(id);
const menuEl=$('menu'), hudEl=$('hud'), msgEl=$('menuMsg');

/* ---------------- audio (synth, no assets) ---------------- */
let AC = null;
function audio() { if (!AC) AC = new (window.AudioContext||window.webkitAudioContext)(); return AC; }
function blip(freq, dur, type='square', vol=0.08, slide=0) {
  try {
    const ctx = audio(), o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30,freq+slide), ctx.currentTime+dur);
    g.gain.setValueAtTime(vol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime+dur);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime+dur);
  } catch(e){}
}
let _noiseBuf = null;
function noiseBurst(dur, vol, freq) {
  try {
    const ctx = audio();
    if (!_noiseBuf) {
      _noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.4 | 0, ctx.sampleRate);
      const d = _noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource(); src.buffer = _noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    src.connect(f); f.connect(g); g.connect(ctx.destination);
    src.start(); src.stop(ctx.currentTime + dur);
  } catch(e){}
}
const sfxShoot  = () => blip(880, .07, 'square', .05, -600);
const sfxHit    = () => blip(1400,.06, 'sine',   .09);
const sfxHurt   = () => blip(190, .18, 'sawtooth',.09, -80);
const sfxDie    = () => blip(120, .5,  'sawtooth',.12, -70);
const sfxReload = () => blip(500, .1,  'triangle',.06, 300);
const sfxSpawn  = () => blip(520, .25, 'triangle',.07, 400);

/* ---------------- three.js scene ---------------- */
let scene, camera, renderer;
const obstacles = [];      // meshes (for bullet raycast + LOS)
const colliders = [];      // {min:THREE.Vector3, max:THREE.Vector3}
const shootables = [];     // obstacles + player hit meshes

function initScene() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0e1420);
  scene.fog = new THREE.Fog(0x0e1420, 55, 140);

  camera = new THREE.PerspectiveCamera(78, innerWidth/innerHeight, 0.08, 300);

  renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1));
  renderer.setSize(innerWidth, innerHeight);

  scene.add(new THREE.HemisphereLight(0xbcd4ff, 0x30281e, 0.95));
  const sun = new THREE.DirectionalLight(0xfff2d8, 0.75);
  sun.position.set(30, 60, 20);
  scene.add(sun);

  // night sky: stars + moon (unaffected by fog)
  const starPos = [];
  for (let i = 0; i < 260; i++) {
    const a = Math.random()*Math.PI*2, e = Math.random()*Math.PI*0.48 + 0.04, r = 220;
    starPos.push(Math.cos(a)*Math.cos(e)*r, Math.sin(e)*r, Math.sin(a)*Math.cos(e)*r);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0x8fa8cc, size: 1.6, sizeAttenuation: false, fog: false })));
  const moon = new THREE.Mesh(new THREE.SphereGeometry(7, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0xe8eeff, fog: false }));
  moon.position.set(95, 85, -150); scene.add(moon);

  makeViewModel();
  loadMap(0);
  addEventListener('resize', () => {
    camera.aspect = innerWidth/innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });
}

let mapMeshes = [], mapIdx = -1, selectedMap = 0;
function mapSpawns() { return MAPS[mapIdx].spawns; }

function addBox(x,y,z, w,h,d, color, isMap=false) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w,h,d), new THREE.MeshLambertMaterial({color}));
  m.position.set(x, y + h/2, z);
  scene.add(m); obstacles.push(m); shootables.push(m);
  colliders.push({
    min: new THREE.Vector3(x-w/2, y, z-d/2),
    max: new THREE.Vector3(x+w/2, y+h, z+d/2)
  });
  if (isMap) mapMeshes.push(m);
  return m;
}

/* walkable staircase: n steps of 0.5 along +-x (dx) or +-z (dz) */
function addStairs(x, z, dx, dz, n, w, color) {
  for (let i = 1; i <= n; i++)
    addBox(x + dx*i, 0, z + dz*i, dx ? 1.05 : w, 0.5*i, dx ? w : 1.05, color, true);
}

/* decorative neon strip (no collider): y is the base, like addBox */
function addGlow(x, y, z, w, h, d, color) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
    new THREE.MeshLambertMaterial({ color: 0x0a0e14, emissive: color, emissiveIntensity: 1 }));
  m.position.set(x, y + h/2, z);
  scene.add(m); mapMeshes.push(m);
}

/* ---------------- basement layer ---------------- */
/* maps may declare base: {d, rects, holes}. Inside a rect the floor is at
   -d instead of 0; holes are the openings cut through the ground slab. */
let baseRects = [], baseHoles = [], baseD = 0;
function floorYAt(x, z) {   // the deepest floor here (ignores the ground slab)
  for (const r of baseRects)
    if (x > r[0] && x < r[1] && z > r[2] && z < r[3]) return -baseD;
  return 0;
}

/* descending staircase into a basement: n drops of 0.5 below ground */
function addStairsDown(x, z, dx, dz, n, w, color) {
  for (let i = 1; i <= n; i++)
    addBox(x + dx*i, -0.5*i, z + dz*i, dx ? 1.05 : w, 0.5, dx ? w : 1.05, color, true);
}

/* drivable ramp: a smooth neon-edged slope between two heights. Players and
   vehicles ride its analytic surface, so the meshes carry no colliders. */
const ramps = [];
function addRamp(x0, z0, y0, x1, z1, y1, w, color, glowC) {
  const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
  const run = alongX ? x1 - x0 : z1 - z0;
  const len = Math.hypot(run, y1 - y0) + 0.6;
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, mz = (z0 + z1) / 2;
  const make = (wx, h, wz, mat, dy, side, solid) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(wx, h, wz), mat);
    m.position.set(mx + (alongX ? 0 : side), my + dy, mz + (alongX ? side : 0));
    if (alongX) m.rotation.z = Math.atan2(y1 - y0, run);
    else        m.rotation.x = -Math.atan2(y1 - y0, run);
    scene.add(m); mapMeshes.push(m);
    if (solid) { obstacles.push(m); shootables.push(m); }
  };
  make(alongX ? len : w, 0.5, alongX ? w : len,
       new THREE.MeshLambertMaterial({ color }), -0.27, 0, true);
  const glow = new THREE.MeshLambertMaterial({ color: 0x0a0e14, emissive: glowC, emissiveIntensity: 1 });
  make(alongX ? len : 0.34, 0.24, alongX ? 0.34 : len, glow, 0.1,  w/2 - 0.1, false);
  make(alongX ? len : 0.34, 0.24, alongX ? 0.34 : len, glow, 0.1, -(w/2 - 0.1), false);
  ramps.push({ x0, z0, y0, x1, z1, y1, w, alongX });
}
function rampYAt(x, z) {
  let best = -Infinity;
  for (const r of ramps) {
    if (r.alongX) {
      if (Math.abs(z - r.z0) > r.w / 2) continue;
      const t = (x - r.x0) / (r.x1 - r.x0);
      if (t >= 0 && t <= 1) best = Math.max(best, r.y0 + (r.y1 - r.y0) * t);
    } else {
      if (Math.abs(x - r.x0) > r.w / 2) continue;
      const t = (z - r.z0) / (r.z1 - r.z0);
      if (t >= 0 && t <= 1) best = Math.max(best, r.y0 + (r.y1 - r.y0) * t);
    }
  }
  return best;
}
/* the surface you stand or drive on at height y: the ground slab when you are
   at ground level and not over a hole, the basement floor when you are below
   (or falling through a hole), or a ramp deck when you are at or above it */
function groundYAt(x, z, y) {
  let f = floorYAt(x, z);
  if (f < 0 && y > -0.31) {
    let hole = false;
    for (const h of baseHoles)
      if (x > h[0] && x < h[1] && z > h[2] && z < h[3]) { hole = true; break; }
    if (!hole) f = 0;   // the slab carries you
  }
  const r = rampYAt(x, z);
  return (r > f && y > r - 0.6) ? r : f;
}

/* ground slab (1 thick, top at y 0) covering [x0..x1]x[z0..z1] minus
   rectangular holes [[hx0,hx1,hz0,hz1],...] */
function addSlab(x0, x1, z0, z1, holes, color) {
  const zs = [z0, z1];
  holes.forEach(h => { zs.push(h[2], h[3]); });
  zs.sort((a, b) => a - b);
  for (let i = 0; i < zs.length - 1; i++) {
    const za = Math.max(z0, zs[i]), zb = Math.min(z1, zs[i+1]);
    if (zb - za < 0.01) continue;
    let segs = [[x0, x1]];
    for (const h of holes) {
      if (h[2] <= za + 0.005 && h[3] >= zb - 0.005) {
        const out = [];
        for (const s of segs) {
          if (h[1] <= s[0] || h[0] >= s[1]) { out.push(s); continue; }
          if (h[0] > s[0]) out.push([s[0], h[0]]);
          if (h[1] < s[1]) out.push([h[1], s[1]]);
        }
        segs = out;
      }
    }
    for (const s of segs)
      if (s[1] - s[0] > 0.01)
        addBox((s[0]+s[1])/2, -1, (za+zb)/2, s[1]-s[0], 1, zb-za, color, true);
  }
}

function buildShell(size, floorC, gridC, wallC, base) {
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(size+4, size+4),   // ends at the walls: beyond them is sky
    new THREE.MeshLambertMaterial({color:floorC}));
  floor.rotation.x = -Math.PI/2; scene.add(floor);
  if (base) floor.position.y = -base.d - 0.03;   // becomes the basement floor
  shootables.push(floor); obstacles.push(floor); mapMeshes.push(floor);
  const grid = new THREE.GridHelper(size, Math.round(size/2), gridC[0], gridC[1]);
  grid.position.y = 0.01; scene.add(grid); mapMeshes.push(grid);
  if (base) {
    const g2 = new THREE.GridHelper(size, Math.round(size/2), gridC[0], gridC[1]);
    g2.position.y = -base.d + 0.01; scene.add(g2); mapMeshes.push(g2);
  }
  const W = size/2;
  addBox(0,0,-W-1, size+2,5,2, wallC, true);
  addBox(0,0, W+1, size+2,5,2, wallC, true);
  addBox(-W-1,0,0, 2,5,size+2, wallC, true);
  addBox( W+1,0,0, 2,5,size+2, wallC, true);
}

const DARK = { floor: 0x1c2535, grid: [0x2c3b55, 0x25324a], wall: 0x2a3850 };

/* ---------------- moving platforms (elevators) ---------------- */
const movers = [];
function addMover(x, z, w, d, y0, y1, period, phase = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.5, d),
    new THREE.MeshLambertMaterial({ color: 0x8aa2c8, emissive: 0x24344f, emissiveIntensity: 0.6 }));
  scene.add(m); obstacles.push(m); shootables.push(m); mapMeshes.push(m);
  const col = { min: new THREE.Vector3(x - w/2, y0, z - d/2), max: new THREE.Vector3(x + w/2, y0 + 0.5, z + d/2) };
  colliders.push(col);
  movers.push({ mesh: m, col, x, z, y0, y1, period, phase });
}
function updateMovers() {
  const t = Date.now() / 1000;   // wall clock: all clients animate roughly in sync
  for (const mv of movers) {
    const k = 0.5 - 0.5 * Math.cos(((t + mv.phase) % mv.period) / mv.period * Math.PI * 2);
    const y = mv.y0 + (mv.y1 - mv.y0) * k;
    const prevTop = mv.col.max.y;
    mv.col.min.y = y; mv.col.max.y = y + 0.5;
    mv.mesh.position.set(mv.x, y + 0.25, mv.z);
    // carry the local player standing on it
    if (running && !me.dead && me.veh < 0 &&
        me.pos.x > mv.col.min.x - 0.3 && me.pos.x < mv.col.max.x + 0.3 &&
        me.pos.z > mv.col.min.z - 0.3 && me.pos.z < mv.col.max.z + 0.3 &&
        Math.abs(me.pos.y - prevTop) < 0.45) {
      me.pos.y = mv.col.max.y; me.vel.y = 0; me.onGround = true;
    }
  }
}

/* ---------------- map-teleport portal ---------------- */
let portalGroup = null, portalRing = null, portalPos = null, portalSent = 0, portalCd = 0;
function buildPortal() {
  if (portalGroup) {
    scene.remove(portalGroup);
    portalGroup.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.dispose) o.material.dispose(); });
    portalGroup = null; portalRing = null; portalPos = null;
  }
  const P = MAPS[mapIdx].portal;
  if (!P) return;
  const g = new THREE.Group();
  portalRing = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.13, 10, 24),
    new THREE.MeshLambertMaterial({ color: 0xb06cff, emissive: 0x7a2bd0, emissiveIntensity: 0.9 }));
  portalRing.position.y = 1.5; g.add(portalRing);
  const core = new THREE.Mesh(new THREE.CircleGeometry(0.95, 20),
    new THREE.MeshBasicMaterial({ color: 0x4a1b7e, transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
  core.position.y = 1.5; g.add(core);
  const pad = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 2.6),
    new THREE.MeshLambertMaterial({ color: 0x2b1842, emissive: 0x4a1b7e, emissiveIntensity: 0.5 }));
  pad.position.y = 0.06; g.add(pad);
  g.position.set(P[0], P[1], P[2]);
  scene.add(g);
  portalGroup = g;
  portalPos = new THREE.Vector3(P[0], P[1], P[2]);
}
function updatePortal(dt, now) {
  if (!portalGroup) return;
  portalRing.rotation.y += dt * 1.6;
  portalRing.position.y = 1.5 + Math.sin(now * 0.002) * 0.12;
  if (!running || me.dead || matchOver || !portalPos || now < portalSent) return;
  const dx = me.pos.x - portalPos.x, dz = me.pos.z - portalPos.z, dy = me.pos.y - portalPos.y;
  if (dx*dx + dz*dz < 1.7 && dy > -1 && dy < 2.4) {
    portalSent = now + 3000;
    sendToHost({ t: 'portal' });
  }
}
function hostSwapMap(i) {
  const SP = MAPS[i].spawns, spawns = {};
  let n = 0;
  spawns[myId] = SP[n++ % SP.length];
  for (const id in players) spawns[id] = SP[n++ % SP.length];
  hostBroadcast({ t: 'map', i, spawns });
  onMapSwap(i, spawns);
}
function onMapSwap(i, spawns) {
  for (const r of rockets) scene.remove(r.mesh);
  rockets.length = 0;
  for (const nd of nades) scene.remove(nd.mesh);
  nades.length = 0;
  for (const mt of meteors) { scene.remove(mt.mesh); scene.remove(mt.ring); }
  meteors.length = 0;
  loadMap(i);
  for (const id in players) players[id].veh = -1;
  for (const id in spawns) onSpawn(id, spawns[id]);
  centerMsg('🌀 Teleported to ' + MAPS[i].name + '!', 3200);
  blip(300, .45, 'sine', .1, 900);
  refreshBoard();
}

/* ---------------- swing ropes ---------------- */
const ropes = [];
let swingRope = -1, swingCd = 0, swingLatch = false, swingMsgT = 0, lastVX = 0, lastVZ = 0;

function addRope(x, y, z, len) {
  const mount = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.5),
    new THREE.MeshLambertMaterial({ color: 0x3a4455 }));
  mount.position.set(x, y, z); scene.add(mount); mapMeshes.push(mount);
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, y, z), new THREE.Vector3(x, y - len, z)]),
    new THREE.LineBasicMaterial({ color: 0xd8c9a3 }));
  scene.add(line); mapMeshes.push(line);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6),
    new THREE.MeshLambertMaterial({ color: 0xc9a86a, emissive: 0x6a5422, emissiveIntensity: 0.5 }));
  knob.position.set(x, y - len, z); scene.add(knob); mapMeshes.push(knob);
  ropes.push({ anchor: new THREE.Vector3(x, y, z), len, line, knob });
}
function buildRopes() {
  ropes.length = 0; swingRope = -1;
  (MAPS[mapIdx].ropes || []).forEach(r => addRope(r[0], r[1], r[2], r[3]));
}
/* is this body hanging on rope i's arc? (used for remote poses + visuals) */
function ropeNear(px, py, pz) {
  for (let i = 0; i < ropes.length; i++) {
    const rp = ropes[i];
    const hy = py + 1.5;
    if (py < 0.9 || hy > rp.anchor.y - 1) continue;
    const dx = px - rp.anchor.x, dy = hy - rp.anchor.y, dz = pz - rp.anchor.z;
    const d = Math.sqrt(dx*dx + dy*dy + dz*dz);
    if (d > rp.len - 1.2 && d < rp.len + 0.6) return i;
  }
  return -1;
}
function updateRopes() {
  if (!ropes.length) return;
  const ends = new Array(ropes.length).fill(null);
  if (swingRope >= 0 && ropes[swingRope])
    ends[swingRope] = new THREE.Vector3(me.pos.x, me.pos.y + 1.5, me.pos.z);
  for (const id in players) {
    const p = players[id];
    if (p.dead || p.veh >= 0) continue;
    const ri = ropeNear(p.cur.p.x, p.cur.p.y, p.cur.p.z);
    if (ri >= 0 && !ends[ri]) ends[ri] = new THREE.Vector3(p.cur.p.x, p.cur.p.y + 1.5, p.cur.p.z);
  }
  for (let i = 0; i < ropes.length; i++) {
    const rp = ropes[i];
    const end = ends[i] || new THREE.Vector3(rp.anchor.x, rp.anchor.y - rp.len, rp.anchor.z);
    rp.line.geometry.setFromPoints([rp.anchor, end]);
    rp.knob.position.copy(end);
  }
}

/* pickups: [x, y(base), z, type]  — H health, A ammo, G grenades, S speed, D shield */
const MAPS = [
  { name: 'ARENA', size: 70, spawns: SPAWNS, vehicles: [], cycles: [[-30, 0, 0], [30, 0, 3.14]], portal: [0, 3.8, 0],
    ropes: [[16, 9, 0, 5.5], [-16, 9, 0, 5.5]], ...DARK,
    pickups: [[0,0,-8,'H'],[0,0,8,'H'],[-28,1.1,-28,'A'],[28,1.1,28,'A'],[-28,1.1,28,'G'],[28,1.1,-28,'G'],[-14,1.2,-20,'S'],[14,1.2,20,'D'],[19.5,7.1,0,'S']],
    build() {
      addBox(0,0,0, 6,2.2,6, 0x3b4c6b, true);
      addBox(0,2.2,0, 3,1.6,3, 0x46597d, true);
      const crate = 0x6b5436, crate2 = 0x7d6440;
      addBox(-10,0,-10, 3,2.4,3, crate, true);  addBox(10,0,10, 3,2.4,3, crate, true);
      addBox(-10,0, 10, 3,2.4,3, crate2, true); addBox(10,0,-10, 3,2.4,3, crate2, true);
      addBox(-18,0, 0, 2.2,1.6,5, crate, true); addBox(18,0,0, 2.2,1.6,5, crate, true);
      addBox(0,0,-18, 5,1.6,2.2, crate2, true); addBox(0,0,18, 5,1.6,2.2, crate2, true);
      addBox(-25,0,-12, 2.4,3.2,2.4, 0x50607f, true); addBox(25,0,12, 2.4,3.2,2.4, 0x50607f, true);
      addBox(-25,0, 12, 2.4,2,2.4, crate, true);      addBox(25,0,-12, 2.4,2,2.4, crate, true);
      addBox(-6,0,-24, 4,2,2, crate2, true); addBox(6,0,24, 4,2,2, crate2, true);
      addBox(-14,0,-20, 2,1.2,2, crate, true); addBox(14,0,20, 2,1.2,2, crate, true);
      addBox(-14,0, 20, 2,1.2,2, crate, true); addBox(14,0,-20, 2,1.2,2, crate, true);
      addBox(-28,0,-28, 8,1.1,8, 0x33415d, true); addBox(28,0,28, 8,1.1,8, 0x33415d, true);
      addBox(-28,0, 28, 8,1.1,8, 0x33415d, true); addBox(28,0,-28, 8,1.1,8, 0x33415d, true);
      [[-20,-26],[20,26],[-26,20],[26,-20]].forEach(([x,z]) =>
        addBox(x,0,z, 1.4,4.5,1.4, 0x46597d, true));
      // parkour: bridges over the lanes, stairs up the centre
      addBox(0,2.15,-10, 17,0.25,1.2, 0x55606f, true);
      addBox(0,2.15, 10, 17,0.25,1.2, 0x55606f, true);
      addBox(0,0,4.75, 3,0.55,0.9, 0x46597d, true);
      addBox(0,0,4.0,  3,1.1,0.9,  0x46597d, true);
      addBox(0,0,3.25, 3,1.65,0.9, 0x46597d, true);
      // sky-ring obby: 32 floating pads circle the whole arena at wave heights
      for (let i = 0; i < 32; i++) {
        const a = i * Math.PI / 16;
        addBox(Math.cos(a)*25, 1.4 + 1.3*Math.sin(i*0.7), Math.sin(a)*25, 2.6, 0.5, 2.6,
               i % 2 ? 0x50607f : 0x3b4c6b, true);
      }
      // perch chain: hop east from the portal block to a reward perch
      addBox(5,3.9,0, 2.2,0.5,2.2, 0x46597d, true);
      addBox(8.5,4.7,0, 2.2,0.5,2.2, 0x50607f, true);
      addBox(12,5.5,0, 2.2,0.5,2.2, 0x46597d, true);
      addBox(19.5,6.5,0, 3,0.6,3, 0x50607f, true);
    }
  },
  { name: 'COMPOUND', size: 70, spawns: SPAWNS, vehicles: [], cycles: [[-30, -30, 0], [30, 30, 3.14]], portal: [0, 4, 0],
    ropes: [[0, 10, 0, 5], [0, 9, -12, 5.5], [0, 13, 18, 6]], ...DARK,
    pickups: [[0,0,0,'H'],[0,0,-24,'H'],[27,2.8,-12,'A'],[-27,2.8,12,'A'],[0,1.5,-12,'G'],[0,1.5,12,'G'],[24,1.4,-6,'S'],[-24,1.4,6,'D'],[0,10,26,'A']],
    build() {
      const w1 = 0x4a4258, w2 = 0x5d5370, cr = 0x6b5436;
      // central split building with a 2 m corridor + bridge above it
      addBox(-6.5,0,0, 11,4,3.2, w1, true); addBox(6.5,0,0, 11,4,3.2, w1, true);
      addBox(0,3,0, 4,1,3.2, w2, true);
      // L-shaped covers in each quadrant
      addBox(-14,0,-11, 7,2.4,1.4, w2, true); addBox(-17,0,-15, 1.4,2.4,7, w2, true);
      addBox( 14,0, 11, 7,2.4,1.4, w2, true); addBox( 17,0, 15, 1.4,2.4,7, w2, true);
      addBox(-14,0, 11, 7,2.4,1.4, cr, true); addBox(-17,0, 15, 1.4,2.4,7, cr, true);
      addBox( 14,0,-11, 7,2.4,1.4, cr, true); addBox( 17,0,-15, 1.4,2.4,7, cr, true);
      // side bunkers, climbable via crates
      addBox( 27,0,-12, 3,2.8,10, w1, true); addBox(-27,0, 12, 3,2.8,10, w1, true);
      addBox( 24,0,-6, 2,1.4,2, cr, true);   addBox(-24,0, 6, 2,1.4,2, cr, true);
      // mid cover blocks
      addBox(-8,0,-18, 3,2,3, cr, true); addBox(8,0,18, 3,2,3, cr, true);
      addBox(-8,0, 18, 2,1.2,2, cr, true); addBox(8,0,-18, 2,1.2,2, cr, true);
      addBox(0,0,-12, 4,1.5,2, w2, true); addBox(0,0,12, 4,1.5,2, w2, true);
      // corner pillars
      addBox(-24,0,-24, 1.6,5,1.6, w2, true); addBox(24,0,24, 1.6,5,1.6, w2, true);
      addBox(-24,0, 24, 1.6,5,1.6, w2, true); addBox(24,0,-24, 1.6,5,1.6, w2, true);
      // staircase onto the central building roof (walk across to the portal bridge)
      addStairs(14, 2.3, -1, 0, 8, 2.4, cr);
      // watchtower playground: 10 m tower ringed by a floating pad spiral,
      // with a leap-of-faith rope back toward the centre
      addBox(0,0,26, 6,10,6, w1, true);
      for (let i = 1; i <= 8; i++) {
        const a = i * 0.785;
        addBox(Math.cos(a)*6.5, i*1.15, 26 + Math.sin(a)*6.5, 2.2, 0.5, 2.2, i % 2 ? w2 : cr, true);
      }
    }
  },
  { name: 'TOWERS', size: 70, spawns: SPAWNS, vehicles: [], cycles: [[-30, 0, 0], [30, 0, 3.14]], portal: [0, 3.6, 0],
    ropes: [[0, 11, 0, 6]], ...DARK,
    pickups: [[0,3.6,0,'D'],[20,2.8,20,'S'],[-20,2.8,-20,'S'],[-20,2.8,20,'A'],[20,2.8,-20,'G'],[0,1.3,-16,'H'],[0,1.3,16,'H'],[0,12.6,0,'S']],
    build() {
      const t1 = 0x3f5a52, t2 = 0x4f7066, cr = 0x6b5436;
      // central 3-step ziggurat (each step is jumpable)
      addBox(0,0,0, 10,1.2,10, t1, true);
      addBox(0,1.2,0, 7,1.2,7, t2, true);
      addBox(0,2.4,0, 4.5,1.2,4.5, t1, true);
      // corner towers, two steps
      [[20,20],[-20,-20],[-20,20],[20,-20]].forEach(([x,z]) => {
        addBox(x,0,z, 5,1.4,5, t2, true);
        addBox(x,1.4,z, 3,1.4,3, t1, true);
      });
      // walkable low walls on the cardinals
      addBox(0,0,-16, 12,1.3,2.4, cr, true); addBox(0,0,16, 12,1.3,2.4, cr, true);
      addBox(-16,0,0, 2.4,1.3,12, cr, true); addBox(16,0,0, 2.4,1.3,12, cr, true);
      // scattered cover
      addBox(-9,0,-9, 2,2,2, cr, true); addBox(9,0,9, 2,2,2, cr, true);
      addBox(-9,0,9, 2,1.2,2, cr, true); addBox(9,0,-9, 2,1.2,2, cr, true);
      addBox(-26,0,-8, 2,2.6,2, t2, true); addBox(26,0,8, 2,2.6,2, t2, true);
      // tall pillars
      addBox(-26,0,26, 1.6,5.5,1.6, t1, true); addBox(26,0,-26, 1.6,5.5,1.6, t1, true);
      // skywalks linking the corner towers along each flank
      addBox( 20,2.55,0, 1.2,0.25,35, t2, true);
      addBox(-20,2.55,0, 1.2,0.25,35, t2, true);
      // hell-tower crown: pads spiral from the ziggurat top to a crown platform
      for (let i = 1; i <= 8; i++) {
        const a = i * 0.55;
        addBox(Math.cos(a)*7.5, 3.0 + i*1.1, Math.sin(a)*7.5, 2.4, 0.5, 2.4, i % 2 ? t1 : t2, true);
      }
      addBox(0, 12, 0, 5, 0.6, 5, t2, true);
    }
  },
  { name: 'DUST', size: 150, portal: [0, 4, 0],
    ropes: [[0, 11, 4, 6.5], [0, 11, -4, 6.5]],
    floor: 0x3b3425, grid: [0x4a4231, 0x443c2c], wall: 0x6e5f44,
    spawns: [[-60,0,-60],[60,0,60],[-60,0,60],[60,0,-60],[0,0,-68],[0,0,68],[-68,0,0],[68,0,0],[-30,0,-55],[30,0,55]],
    vehicles: [[-62,-20,0],[62,20,3.14],[-20,62,1.57],[20,-62,-1.57]],
    cycles: [[-5,-64,0],[5,64,3.14]],
    pickups: [[-52,1.2,-52,'A'],[52,1.2,52,'A'],[0,4,0,'D'],[-52,0,52,'S'],[52,0,-52,'S'],
              [0,0,-40,'H'],[0,0,40,'H'],[-40,0,0,'G'],[40,0,0,'G'],[0,0,-68,'H'],[0,0,68,'H'],
              [10,5.7,-30,'A'],[10,5.7,30,'G']],
    build() {
      const s1 = 0xa08457, s2 = 0x8a7049, s3 = 0x6e5a3c, st = 0x7d6e52;
      // four big buildings forming lanes
      addBox(-35,0,-12, 26,6,18, s2, true);
      addBox( 35,0, 12, 26,6,18, s2, true);
      addBox(-12,0, 36, 18,6,24, s3, true);
      addBox( 12,0,-36, 18,6,24, s3, true);
      // site A plaza (NW) and site B plaza (SE)
      addBox(-52,0,-52, 18,1.2,18, s1, true); addBox(-52,1.2,-52, 5,1.2,5, s2, true);
      addBox(-43,0,-61, 3,2.4,3, s3, true);   addBox(-61,0,-43, 3,2.4,3, s3, true);
      addBox( 52,0, 52, 18,1.2,18, s1, true); addBox( 52,1.2, 52, 5,1.2,5, s2, true);
      addBox( 43,0, 61, 3,2.4,3, s3, true);   addBox( 61,0, 43, 3,2.4,3, s3, true);
      // lane divider walls
      addBox(-22,0, 22, 2.5,5,24, st, true); addBox(22,0,-22, 2.5,5,24, st, true);
      addBox(-48,0, 10, 14,4,2.5, st, true); addBox(48,0,-10, 14,4,2.5, st, true);
      // mid overpass: deck + step access both sides (walk under or over)
      addBox(0,3.2,0, 14,0.8,6, st, true);
      addBox( 13,0,0, 4,1.6,5, s2, true); addBox( 9,0,0, 4,3.2,5, s2, true);
      addBox(-13,0,0, 4,1.6,5, s2, true); addBox(-9,0,0, 4,3.2,5, s2, true);
      // scattered cover crates
      addBox(0,0,-15, 3,2,3, s3, true);   addBox(0,0,15, 3,2,3, s3, true);
      addBox(-15,0,8, 2.5,1.4,2.5, s3, true); addBox(15,0,-8, 2.5,1.4,2.5, s3, true);
      addBox(-40,0,25, 3,2.4,3, s3, true);    addBox(40,0,-25, 3,2.4,3, s3, true);
      addBox(-25,0,-40, 2.5,2,2.5, s3, true); addBox(25,0,40, 2.5,2,2.5, s3, true);
      addBox(-60,0,20, 2,1.2,4, s3, true);    addBox(60,0,-20, 2,1.2,4, s3, true);
      addBox(-30,0,58, 4,2,2.5, s3, true);    addBox(30,0,-58, 4,2,2.5, s3, true);
      // corner watch pillars
      addBox(-68,0,-30, 2,6,2, s2, true); addBox(68,0,30, 2,6,2, s2, true);
      // staircase up the NW building: its roof becomes a sniper perch
      addStairs(-21.2, -22, 0, 1, 12, 3, st);
      // elevated highway: a 120 m run on pillars crossing the whole map,
      // stairs at both ends; it merges onto the east building's roof mid-way
      addBox(10, 5.2, 0, 4, 0.5, 120, st, true);
      for (const pz of [-45, -15, 15, 45]) addBox(10, 0, pz, 2, 5.2, 2, s3, true);
      addStairs(24, -58, -1, 0, 11, 3, s2);   // side-on stairs: climb west onto the deck
      addStairs(24,  58, -1, 0, 11, 3, s2);
    }
  },
  { name: 'SKYLINE', size: 110, portal: [0, 14, 0],
    ropes: [[-24, 13, -34, 5], [22, 13, -34, 5], [0, 12, 10, 8.6], [22, 19, -8, 9]],
    cycles: [[-16, 22, 0], [16, -22, 3.14]],
    floor: 0x20242e, grid: [0x303848, 0x2a3140], wall: 0x39455e,
    spawns: [[-28,0,-20],[24,0,22],[-24,0,24],[22,0,-20],[0,0,-26],[0,0,26],
             [-36,6,-34],[28,6,-34],[12,7,32],[30,8.5,-2]],
    vehicles: [],
    pickups: [[-36,6,-34,'A'],[30,10,14,'S'],[-4,9,-34,'D'],[12,7.5,-34,'H'],[12,7,32,'A'],
              [0,0,-20,'H'],[0,0,20,'H'],[-20,0,0,'G'],[20,0,0,'G'],[-36,8,2,'S'],[-38,18,34,'D']],
    build() {
      const b1 = 0x3a4a68, b2 = 0x2f3c58, b3 = 0x47587a, st = 0x586a8c, rp = 0x8a8f99;
      // rooftop ring: 4 m gaps, small height steps — made for jumping
      addBox(-36,0,-34, 12,6,12, b1, true);   addBox(-20,0,-34, 12,7.5,12, b2, true);
      addBox( -4,0,-34, 12,9,12, b3, true);   addBox( 12,0,-34, 12,7.5,12, b2, true);
      addBox( 28,0,-34, 12,6,12, b1, true);
      addBox( 30,0,-18, 12,7,12, b3, true);   addBox( 30,0, -2, 12,8.5,12, b1, true);
      addBox( 30,0, 14, 12,10,12, b2, true);  addBox( 28,0, 30, 12,8,12, b3, true);
      addBox( 12,0, 32, 12,7,12, b1, true);   addBox( -4,0, 32, 12,6,12, b2, true);
      addBox(-20,0, 34, 12,5,12, b3, true);
      addBox(-36,0, 18, 12,6.5,12, b1, true); addBox(-36,0, 2, 12,8,12, b2, true);
      addBox(-36,0,-16, 12,7,12, b3, true);
      // central tower with the portal on top; balcony reachable by tightrope
      addBox(0,0,0, 10,14,10, st, true);
      addBox(-4,8.6,-7, 4,0.5,4, st, true);                 // balcony (top 9.1)
      addBox(-4,8.85,-17.5, 0.6,0.25,21, rp, true);         // tightrope: north roof → balcony
      addBox(20,6.75,31, 4.5,0.25,0.6, rp, true);           // tightrope: S1 roof → E4 roof
      addBox(-30,5.9,-34, 8,0.25,0.6, rp, true);            // tightrope over the NW gap
      // staircase up the south-west block (walkable steps)
      for (let i = 1; i <= 10; i++) addBox(-20, 0, 17 + i, 3, 0.5*i, 1.05, st, true);
      // elevators: one up the NW block, one express to the tower top
      addMover(-36, -25, 3, 3, 0, 5.7, 7);
      addMover(7.5, 0, 3, 3, 0, 13.6, 9);
      // street clutter
      addBox(-12,0,-14, 3,2,3, 0x6b5436, true); addBox(12,0,14, 3,2,3, 0x6b5436, true);
      addBox(14,0,-12, 2.5,1.4,2.5, 0x7d6440, true); addBox(-14,0,12, 2.5,1.4,2.5, 0x7d6440, true);
      // construction crane over the east ring — a 9 m swing rope hangs off the jib
      addBox(42,0,-8, 2.5,20,2.5, st, true);           // mast
      addBox(32.5,19,-8, 25,0.8,2, b3, true);          // jib (tip clears the roof edge)
      addBox(46.5,19,-8, 5,1.4,2.4, b1, true);         // counterweight
      // supertower: tallest roof in the game, served by its own elevator
      addBox(-38,0,34, 8,18,8, b3, true);
      addMover(-32, 34, 3, 3, 0, 17.5, 10);
      // floating pad chain: west ring roof → central tower balcony
      addBox(-26,6.9,0, 2.6,0.5,2.6, b1, true);  addBox(-20,7.3,-2, 2.6,0.5,2.6, b2, true);
      addBox(-14,7.7,-4, 2.6,0.5,2.6, b1, true); addBox(-9,8.1,-6, 2.6,0.5,2.6, b2, true);
    }
  },
  { name: 'ASCENT', size: 90, portal: [0, 16, 0],
    ropes: [[10.5, 9.5, 9.5, 5], [-9.2, 16, 6.6, 6], [0, 21, -9, 5.5]],
    cycles: [[-22, 10, 0], [22, -10, 3.14]],
    floor: 0x241f33, grid: [0x37304d, 0x2e2840], wall: 0x453a63,
    spawns: [[-20,0,-20],[20,0,20],[-20,0,20],[20,0,-20],[0,0,-30],[0,0,30],[-30,0,0],[30,0,0]],
    vehicles: [],
    pickups: [[-9.2,8.4,6.6,'S'],[-8.5,12,-4.2,'D'],[0,0,-20,'H'],[0,0,20,'H'],
              [-20,0,0,'A'],[20,0,0,'A'],[28,6,28,'G'],[-28,5,-28,'G'],
              [0,25.4,0,'S'],[1.8,25.4,1.8,'H']],
    build() {
      const t1 = 0x4a3f63, t2 = 0x5d4f7c, st = 0x6e628f, rp = 0x8a8f99;
      // central spire — the portal crowns it
      addBox(0,0,0, 10,16,10, t1, true);
      // spiral of floating platforms winding up around it
      for (let i = 1; i <= 13; i++) {
        const a = i * 0.36, r = 15.5 - 0.6 * i;
        addBox(Math.cos(a)*r, i*1.2 - 0.5, Math.sin(a)*r, 3, 0.5, 3, i % 2 ? t2 : st, true);
      }
      // express elevator straight to the top (slow — the spiral is faster if you're good)
      addMover(10, 0, 3, 3, 0, 15.5, 11);
      addMover(-16, 8, 3, 3, 0, 7, 9);
      // corner towers with a long tightrope between two of them
      addBox( 28,0, 28, 10,6,10, t2, true);  addBox(-28,0, 28, 10,5,10, st, true);
      addBox( 28,0,-28, 10,6,10, t1, true);  addBox(-28,0,-28, 10,5,10, t2, true);
      addBox(28, 5.75, 0, 0.6,0.25,46, rp, true);   // tightrope spanning the east side
      addStairs(22.3, -34, 0, 1, 11, 3, st);        // stairs up the NE tower's west face
      // staircase up the SW tower
      for (let i = 1; i <= 10; i++) addBox(-28, 0, 12 + i, 3, 0.5*i, 1.05, st, true);
      // ground cover
      addBox(-14,0,-8, 3,2,3, 0x6b5436, true); addBox(14,0,8, 3,2,3, 0x6b5436, true);
      addBox(8,0,-16, 2.5,1.4,2.5, 0x7d6440, true); addBox(-8,0,16, 2.5,1.4,2.5, 0x7d6440, true);
      // heaven climb: the spiral keeps going past the spire, shrinking pads
      // winding up to a sky sanctuary — the "Only Up" finale
      for (let i = 1; i <= 8; i++) {
        const a = 4.68 + i * 0.55, r = 7.7 - 0.35 * i;
        addBox(Math.cos(a)*r, 15.1 + i*1.1, Math.sin(a)*r, 2.2, 0.5, 2.2, i % 2 ? t2 : st, true);
      }
      addBox(0, 24.6, 0, 7, 0.8, 7, t2, true);
    }
  },
  { name: 'THE GRID', size: 240, portal: [0, 1.8, 0],
    base: { d: 8, rects: [[-45,45,-45,45]],
            holes: [[-45,-28.9,-2.5,2.5],[28.9,45,-2.5,2.5],[-2.5,2.5,36,41],[-2.5,2.5,-41,-36],
                    [16,24,-45,-21],[-24,-16,21,45]] },
    cycles: [[-100,-100,0.79],[100,100,3.93],[-100,100,2.36],[100,-100,5.5],
             [-20,-110,0],[20,110,3.14],[-110,20,1.57],[110,-20,-1.57],
             [27,42,0],[-27,-42,3.14]],
    ropes: [[20, 12, 0, 8.5], [-20, 12, 0, 8.5], [0, 12, 85, 8.5], [0, 12, -85, 8.5]],
    floor: 0x04060c, grid: [0x1a7c8e, 0x0a3a46], wall: 0x0d1626,
    spawns: [[-110,0,-110],[110,0,110],[-110,0,110],[110,0,-110],[0,0,-114],[0,0,114],[-114,0,0],[114,0,0],
             [35,5.9,35],[-35,5.9,-35],[0,-8,20]],
    vehicles: [],
    pickups: [[0,1.8,0,'D'],[0,0,-60,'H'],[0,0,60,'H'],[-60,0,60,'G'],[60,0,-60,'G'],
              [-110,0,0,'S'],[110,0,0,'S'],[100,18,100,'D'],[35,5.9,20,'A'],[-35,5.9,-20,'A'],
              [27,0,27,'H'],[-27,0,-27,'H'],[60,0,42,'S'],[-60,0,-42,'A'],
              [0,-8,0,'D'],[28,-8,28,'H'],[-28,-8,-28,'H'],[28,-8,-28,'A'],[-28,-8,28,'G']],
    build() {
      const dk = 0x0b1322, dk2 = 0x101c30, cy = 0x35e0ff, og = 0xff9b35;
      // neon rim running along the arena walls
      addGlow(0, 4.55, -119.5, 239, 0.35, 0.3, cy); addGlow(0, 4.55, 119.5, 239, 0.35, 0.3, cy);
      addGlow(-119.5, 4.55, 0, 0.3, 0.35, 239, cy); addGlow(119.5, 4.55, 0, 0.3, 0.35, 239, cy);
      // disc-wars platform at the centre (portal crowns it)
      addBox(0,0,0, 30,1.2,30, dk, true);
      addBox(0,1.2,0, 22,0.55,22, dk2, true);
      addGlow(0, 1.78, -11.2, 22.6, 0.22, 0.25, cy); addGlow(0, 1.78, 11.2, 22.6, 0.22, 0.25, cy);
      addGlow(-11.2, 1.78, 0, 0.25, 0.22, 22.6, cy); addGlow(11.2, 1.78, 0, 0.25, 0.22, 22.6, cy);
      addBox(0,0,16.4, 6,0.6,1.1, dk, true); addBox(0,0,-16.4, 6,0.6,1.1, dk, true);
      // sub-grid: two raised deck districts — beneath them is the underground,
      // a dark pillar hall that light cycles race straight through
      for (const s of [1, -1]) {
        addBox(35*s, 5.2, 35*s, 50, 0.7, 50, dk2, true);          // deck plate (top 5.9)
        addGlow(35*s, 5.95, 10.4*s, 49, 0.18, 0.3, s > 0 ? cy : og);   // deck edge light
        addGlow(10.4*s, 5.95, 35*s, 0.3, 0.18, 49, s > 0 ? cy : og);
        [[20,20],[50,50],[20,50],[50,20],[35,35]].forEach(([px, pz]) => {
          addBox(px*s, 0, pz*s, 1.6, 5.2, 1.6, dk, true);         // support pillars
          addGlow(px*s + 0.85, 0, pz*s, 0.12, 5.2, 0.5, s > 0 ? cy : og);
        });
        addGlow(35*s, 4.85, 27*s, 46, 0.15, 0.4, s > 0 ? cy : og); // ceiling light lines
        addGlow(35*s, 4.85, 45*s, 46, 0.15, 0.4, s > 0 ? og : cy);
        addStairs(8.5*s, 14*s, 0, s, 11, 3, dk);                   // side-on stairs up
        addStairs(14*s, 8.5*s, s, 0, 11, 3, dk);
        addBox(25*s, 5.9, 45*s, 3, 1.6, 3, dk, true);              // deck-top cover
        addBox(45*s, 5.9, 25*s, 3, 1.6, 3, dk, true);
        addBox(52*s, 5.9, 38*s, 2.5, 1.2, 2.5, dk, true);
      }
      // light-cycle lane barriers in the open quadrants, movie-style right angles
      const bar = (x,z,w,d,c) => {
        addBox(x,0,z, w,2.6,d, dk, true);
        addGlow(x, 2.62, z, Math.max(0.5, w-0.9), 0.18, Math.max(0.5, d-0.9), c);
      };
      bar(-55,32, 40,2, og);  bar(-28,58, 2,40, cy);
      bar(55,-32, 40,2, cy);  bar(28,-58, 2,40, og);
      bar(0,-95, 60,2, og);   bar(0,95, 60,2, cy);
      bar(-95,0, 2,60, og);   bar(95,0, 2,60, cy);
      bar(-75,-70, 30,2, cy); bar(75,70, 30,2, og);
      // the sub-grid pit: a basement arena under the disc platform.
      // stairs descend from east and west, elevators rise at north and south,
      // and every opening is marked by a glowing lip that bikes bounce off
      addStairsDown(-45.5, 0, 1, 0, 16, 5, dk);
      addStairsDown(45.5, 0, -1, 0, 16, 5, dk);
      addMover(0, 38.5, 3, 3, -8.2, 0.25, 8);
      addMover(0, -38.5, 3, 3, -8.2, 0.25, 8, 4);
      addGlow(0, -1.45, 15, 70, 0.12, 0.4, cy);   // pit ceiling light lines
      addGlow(0, -1.45, -15, 70, 0.12, 0.4, og);
      addGlow(15, -1.45, 0, 0.4, 0.12, 70, og);
      addGlow(-15, -1.45, 0, 0.4, 0.12, 70, cy);
      const lip = (x,z,w,d) => { addBox(x,0,z, w,0.52,d, dk, true); addGlow(x,0.54,z, Math.max(0.4,w-0.4),0.12,Math.max(0.4,d-0.4), og); };
      lip(-37,-2.8, 16.2,0.6); lip(-37,2.8, 16.2,0.6);    // west stair shaft
      lip(37,-2.8, 16.2,0.6);  lip(37,2.8, 16.2,0.6);     // east stair shaft
      lip(0,35.7, 5.6,0.6); lip(0,41.3, 5.6,0.6); lip(-2.8,38.5, 0.6,5); lip(2.8,38.5, 0.6,5);
      lip(0,-35.7, 5.6,0.6); lip(0,-41.3, 5.6,0.6); lip(-2.8,-38.5, 0.6,5); lip(2.8,-38.5, 0.6,5);
      [[-15,-15],[15,15],[-15,15],[15,-15],[-32,-32],[32,32],[-32,32],[32,-32]].forEach(([px,pz],i) => {
        addBox(px, -8, pz, 2, 7, 2, dk2, true);                        // pit pillars
        addGlow(px+1.05, -8, pz, 0.12, 7, 0.6, i%2 ? og : cy);
      });
      addGlow(0, -7.96, 0, 30, 0.1, 0.5, cy); addGlow(0, -7.96, 0, 0.5, 0.1, 30, cy);
      addBox(0,-8,-8, 3,1.4,3, dk, true); addBox(0,-8,8, 3,1.4,3, dk, true);
      addBox(24,-8,8, 3,1.4,3, dk, true); addBox(-24,-8,-8, 3,1.4,3, dk, true);
      // glowing gates mark every way down into the pit
      const gate = (x, z, alongX, c) => {
        const ox = alongX ? 0 : 3.4, oz = alongX ? 3.4 : 0;
        addGlow(x-ox, 0, z-oz, 0.35, 3.4, 0.35, c); addGlow(x+ox, 0, z+oz, 0.35, 3.4, 0.35, c);
        addGlow(x, 3.4, z, alongX ? 0.45 : 7.5, 0.3, alongX ? 7.5 : 0.45, c);
      };
      gate(-46.5, 0, true, og); gate(46.5, 0, true, og);
      gate(0, 38.5, false, cy); gate(0, -38.5, false, cy);
      // bike ramps: ride a light cycle straight down into the pit (and back out)
      addRamp(20, -45, 0, 20, -21, -8, 8, dk2, og);
      addRamp(-20, 45, 0, -20, 21, -8, 8, dk2, cy);
      gate(20, -45.6, false, og); gate(-20, 45.6, false, cy);
      lip(15.7, -33, 0.6, 24.4); lip(24.3, -33, 0.6, 24.4);   // ramp guard rails
      lip(-15.7, 33, 0.6, 24.4); lip(-24.3, 33, 0.6, 24.4);
      // a recognizer looms over the south-west deck corner
      addBox(-56,0,-60, 3,16,3, dk, true); addBox(-44,0,-60, 3,16,3, dk, true);
      addBox(-50,14,-60, 17,3.5,4, dk, true);
      addGlow(-50, 14.2, -57.85, 16, 0.28, 0.3, og);
      addGlow(-50, 16.9, -57.85, 16, 0.28, 0.3, og);
      // neon obelisk towers; the NE one has an elevator to a sniper roof
      [[100,100,cy],[-100,100,og],[100,-100,og]].forEach(([x,z,c]) => {
        addBox(x,0,z, 9,18,9, 0x0e1830, true);
        addGlow(x-4.6,0,z-4.6, 0.25,18,0.25, c); addGlow(x+4.6,0,z-4.6, 0.25,18,0.25, c);
        addGlow(x-4.6,0,z+4.6, 0.25,18,0.25, c); addGlow(x+4.6,0,z+4.6, 0.25,18,0.25, c);
      });
      addMover(100, 90, 3, 3, 0, 17.6, 9);
    }
  },
  { name: 'END OF LINE', size: 180, portal: [0, 25.3, 0],
    base: { d: 8, rects: [[-40,40,-16,16]],
            holes: [[-40,-23.9,-2.5,2.5],[27.5,32.5,-2.5,2.5],[-2.5,2.5,8,13],[-2.5,2.5,-13,-8],
                    [14,38,6,14],[-38,-14,-14,-6]] },
    cycles: [[-60,0,0],[60,0,3.14],[0,-40,1.57],[0,40,-1.57],[-80,8,0],[80,-8,3.14]],
    ropes: [[0, 11, 14, 7.6], [0, 11, -14, 7.6]],
    floor: 0x060811, grid: [0x6a4a9e, 0x2a1c3e], wall: 0x140f24,
    spawns: [[-50,0,-4],[50,0,4],[-84,0,0],[84,0,0],[0,5.9,-40],[0,5.9,40],
             [-55,5.9,-55],[55,5.9,55],[-20,0,10],[20,0,-10],[0,-8,-6]],
    vehicles: [],
    pickups: [[0,25.3,0,'D'],[2.5,25.3,2.5,'S'],[0,0,-12,'H'],[0,0,12,'H'],
              [-34,0,0,'A'],[34,0,0,'A'],[-30,0,-40,'G'],[30,0,40,'G'],
              [20,5.9,-40,'S'],[-20,5.9,40,'S'],[0,0,-66,'H'],[0,0,66,'H'],
              [-60,0,-40,'A'],[60,0,40,'A'],
              [0,-8,0,'D'],[-20,-8,12,'H'],[20,-8,-12,'A'],[0,-8,-9,'G'],[34,-8,-8,'S']],
    build() {
      const dk = 0x120e20, dk2 = 0x1a1430, cy = 0x35e0ff, og = 0xff9b35, pu = 0xb06cff;
      // the End of Line club: tallest tower in the city, portal on its roof
      addBox(0,0,0, 12,25,12, dk, true);
      addGlow(-6.1,0,-6.1, 0.25,25,0.25, cy); addGlow(6.1,0,-6.1, 0.25,25,0.25, cy);
      addGlow(-6.1,0,6.1, 0.25,25,0.25, cy);  addGlow(6.1,0,6.1, 0.25,25,0.25, cy);
      addGlow(0, 25.05, -6.1, 12.5, 0.25, 0.3, pu); addGlow(0, 25.05, 6.1, 12.5, 0.25, 0.3, pu);
      addGlow(-6.1, 25.05, 0, 0.3, 0.25, 12.5, pu);  addGlow(6.1, 25.05, 0, 0.3, 0.25, 12.5, pu);
      addMover(10, 0, 3, 3, 0, 24.6, 12);     // club elevator
      // city plates: two raised districts, north and south of the boulevard —
      // beneath each is the underground, lit by ceiling lines and pillar strips
      for (const s of [1, -1]) {
        addBox(0, 5.2, 45*s, 170, 0.7, 54, dk2, true);            // plate (top 5.9)
        addGlow(0, 5.95, 18.4*s, 169, 0.18, 0.3, pu);             // plate edge light
        [[-60,40],[-20,40],[20,40],[60,40],[-40,56],[0,56],[40,56]].forEach(([px, pz]) => {
          addBox(px, 0, pz*s, 1.6, 5.2, 1.6, dk, true);           // support pillars
          addGlow(px + 0.85, 0, pz*s, 0.12, 5.2, 0.5, s > 0 ? pu : cy);
        });
        addGlow(0, 4.85, 30*s, 164, 0.15, 0.4, s > 0 ? cy : pu);  // ceiling light lines
        addGlow(0, 4.85, 55*s, 164, 0.15, 0.4, s > 0 ? og : og);
        addStairs(22, 16.5*s, 1, 0, 11, 3, dk);                   // boulevard stairs up
        addStairs(-22, 16.5*s, -1, 0, 11, 3, dk);
        addBox(50, 5.9, 34*s, 3, 1.6, 3, dk, true);               // plate-top cover
        addBox(-50, 5.9, 34*s, 3, 1.6, 3, dk, true);
        addBox(0, 5.9, 60*s, 3, 1.6, 3, dk, true);
      }
      // downtown: neon-edged towers (the z±24+ ones pierce the plates)
      const T = (x, z, w, h, ec) => {
        addBox(x,0,z, w,h,w, dk, true);
        const o = w/2 + 0.05;
        addGlow(x-o,0,z-o, 0.22,h,0.22, ec); addGlow(x+o,0,z-o, 0.22,h,0.22, ec);
        addGlow(x-o,0,z+o, 0.22,h,0.22, ec); addGlow(x+o,0,z+o, 0.22,h,0.22, ec);
      };
      T(-24,24,10,8,cy);  T(24,-24,10,10,og); T(24,24,8,14,pu); T(-24,-24,8,12,og);
      T(-38,8,7,16,cy);   T(38,-8,7,18,pu);   T(8,-38,7,9,og);  T(-8,38,7,11,cy);
      T(-68,-40,9,15,cy); T(68,40,9,13,og);   T(68,-56,8,17,pu); T(-68,56,8,15,og);
      // rooftop pad run: from the south plate up to the tall purple tower
      addBox(-30,5.9,24, 2.5,1.1,2.5, dk, true);                  // boost crate on the plate
      addBox(-14,7.0,24, 2.4,0.5,2.4, dk, true); addBox(-6,8.2,24, 2.4,0.5,2.4, dk, true);
      addBox(2,9.4,24, 2.4,0.5,2.4, dk, true);   addBox(10,10.6,24, 2.4,0.5,2.4, dk, true);
      addBox(17,11.8,24, 2.4,0.5,2.4, dk, true);
      // boulevard cover
      addBox(-12,0,-12, 3,2,3, dk, true);  addBox(12,0,12, 3,2,3, dk, true);
      addBox(12,0,-12, 2.5,1.3,2.5, dk, true); addBox(-12,0,12, 2.5,1.3,2.5, dk, true);
      // the club's sub-level: a neon dance floor right under the tower.
      // stairs from the west, an elevator east, a drop-in hatch north
      addStairsDown(-40.5, 0, 1, 0, 16, 5, dk);
      addMover(30, 0, 3, 3, -8.2, 0.25, 8, 4);
      addGlow(0, -1.45, 6, 64, 0.12, 0.4, pu);    // sub-level ceiling light lines
      addGlow(0, -1.45, -6, 64, 0.12, 0.4, cy);
      const lip = (x,z,w,d) => { addBox(x,0,z, w,0.52,d, dk, true); addGlow(x,0.54,z, Math.max(0.4,w-0.4),0.12,Math.max(0.4,d-0.4), pu); };
      lip(-32,-2.8, 16.2,0.6); lip(-32,2.8, 16.2,0.6);    // stair shaft
      lip(30,-2.8, 5.6,0.6); lip(30,2.8, 5.6,0.6); lip(27.2,0, 0.6,5); lip(32.8,0, 0.6,5);
      lip(0,7.7, 5.6,0.6); lip(0,13.3, 5.6,0.6); lip(-2.8,10.5, 0.6,5); lip(2.8,10.5, 0.6,5);
      lip(0,-7.7, 5.6,0.6); lip(0,-13.3, 5.6,0.6); lip(-2.8,-10.5, 0.6,5); lip(2.8,-10.5, 0.6,5);
      addGlow(0, -7.97, 0, 20, 0.06, 20, pu);             // the dance floor glows
      addGlow(0, -7.9, 0, 24, 0.08, 0.5, cy); addGlow(0, -7.9, 0, 0.5, 0.08, 24, cy);
      [[-16,8],[16,-8],[-28,8],[28,-8],[-10,12],[10,-12],[-22,-2],[22,2]].forEach(([px,pz],i) => {
        addBox(px, -8, pz, 2, 7, 2, dk, true);                       // club pillars
        addGlow(px+1.05, -8, pz, 0.12, 7, 0.6, i%2 ? og : pu);
      });
      addBox(34,-8,-6, 3,1.4,3, dk, true); addBox(-18,-8,8, 3,1.4,3, dk, true);  // bar crates
      // glowing gates mark the ways down to the club
      const gate = (x, z, alongX, c) => {
        const ox = alongX ? 0 : 3.4, oz = alongX ? 3.4 : 0;
        addGlow(x-ox, 0, z-oz, 0.35, 3.4, 0.35, c); addGlow(x+ox, 0, z+oz, 0.35, 3.4, 0.35, c);
        addGlow(x, 3.4, z, alongX ? 0.45 : 7.5, 0.3, alongX ? 7.5 : 0.45, c);
      };
      gate(-41.5, 0, true, pu); gate(30, 0, false, pu);
      gate(0, 10.5, false, cy); gate(0, -10.5, false, cy);
      // bike ramps into the club sub-level, east and west
      addRamp(38, 10, 0, 14, 10, -8, 8, dk2, pu);
      addRamp(-38, -10, 0, -14, -10, -8, 8, dk2, pu);
      gate(38.6, 10, true, pu); gate(-38.6, -10, true, pu);
      lip(26, 5.7, 24.4, 0.6); lip(26, 14.3, 24.4, 0.6);       // ramp guard rails
      lip(-26, -5.7, 24.4, 0.6); lip(-26, -14.3, 24.4, 0.6);
    }
  },
];

function loadMap(i) {
  for (const m of mapMeshes) {
    scene.remove(m);
    const si = shootables.indexOf(m); if (si >= 0) shootables.splice(si, 1);
    const oi = obstacles.indexOf(m);  if (oi >= 0) obstacles.splice(oi, 1);
    m.geometry.dispose(); if (m.material.dispose) m.material.dispose();
  }
  mapMeshes = [];
  colliders.length = 0;
  movers.length = 0;
  ramps.length = 0;
  mapIdx = i;
  const M = MAPS[i];
  mapSize = M.size;
  scene.fog.near = M.size * 0.8;
  scene.fog.far  = M.size * 1.6 + 30;
  buildShell(M.size, M.floor, M.grid, M.wall, M.base);
  baseD = M.base ? M.base.d : 0;
  baseRects = M.base ? M.base.rects : [];
  baseHoles = M.base ? M.base.holes : [];
  if (M.base) {
    const s2 = M.size/2 + 2;
    addSlab(-s2, s2, -s2, s2, M.base.holes, M.floor);   // walkable ground over the basement
    for (const r of baseRects) {                        // containment walls, flush with ground
      addBox((r[0]+r[1])/2, -baseD, r[2]-0.6, r[1]-r[0]+2.4, baseD, 1.2, M.wall, true);
      addBox((r[0]+r[1])/2, -baseD, r[3]+0.6, r[1]-r[0]+2.4, baseD, 1.2, M.wall, true);
      addBox(r[0]-0.6, -baseD, (r[2]+r[3])/2, 1.2, baseD, r[3]-r[2], M.wall, true);
      addBox(r[1]+0.6, -baseD, (r[2]+r[3])/2, 1.2, baseD, r[3]-r[2], M.wall, true);
    }
  }
  M.build();
  buildPickups();
  clearTrails();
  buildVehicles();
  buildCannons();
  buildPortal();
  buildRopes();
}

/* ---------------- pickups ---------------- */
const PICKUP_TYPES = {
  H: { color: 0xe74c3c, label: '+50 HP' },
  A: { color: 0x3498db, label: 'AMMO REFILLED' },
  G: { color: 0xf1c40f, label: '+2 GRENADES' },
  S: { color: 0x2ecc71, label: '⚡ SPEED BOOST 10s' },
  D: { color: 0x9b59b6, label: '🛡 SHIELD 15s (half damage)' },
};
const SPEED_MS = 10000, SHIELD_MS = 15000;
const PICKUP_RESPAWN_MS = 15000;
let pickupMeshes = [], pickupState = [], pendingTake = {};

function buildPickups() {
  for (const m of pickupMeshes) scene.remove(m);
  pickupMeshes = []; pickupState = []; pendingTake = {};
  MAPS[mapIdx].pickups.forEach(pk => {
    const t = PICKUP_TYPES[pk[3]];
    const g = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.5, 0.5),
      new THREE.MeshLambertMaterial({ color: t.color, emissive: t.color, emissiveIntensity: 0.45 }));
    core.rotation.z = Math.PI / 4; core.rotation.x = Math.PI / 4;
    g.add(core);
    g.position.set(pk[0], pk[1] + 0.8, pk[2]);
    scene.add(g); pickupMeshes.push(g);
    pickupState.push({ active: true, respawnAt: 0 });
  });
}
function updatePickups(dt, now) {
  for (let i = 0; i < pickupMeshes.length; i++) {
    const m = pickupMeshes[i];
    m.visible = pickupState[i].active;
    if (m.visible) { m.rotation.y += dt * 2.2; m.children[0].position.y = Math.sin(now * 0.0028 + i * 2) * 0.12; }
  }
}
function checkPickups(now) {
  if (me.dead) return;
  for (let i = 0; i < pickupState.length; i++) {
    const st = pickupState[i];
    if (!st.active || (pendingTake[i] && now - pendingTake[i] < 1500)) continue;
    const pm = pickupMeshes[i].position;
    const dx = pm.x - me.pos.x, dz = pm.z - me.pos.z, dy = pm.y - (me.pos.y + 0.9);
    if (dx*dx + dz*dz < 1.4 && Math.abs(dy) < 1.6) { pendingTake[i] = now; sendToHost({ t:'take', idx: i }); }
  }
}
function onPick(idx, by) {
  const st = pickupState[idx]; if (!st) return;
  st.active = false; pendingTake[idx] = 0;
  const type = MAPS[mapIdx].pickups[idx][3];
  const now = performance.now();
  if (type === 'D') { // everyone tracks shields, so bubbles show on all screens
    if (by === myId) me.shieldUntil = now + SHIELD_MS;
    else if (players[by]) players[by].shieldUntil = now + SHIELD_MS;
  }
  if (by === myId) {
    if (type === 'A') { me.mags.forEach((m, i) => m.r = WEAPONS[i].reserve); updateAmmoHUD(); }
    if (type === 'G') { me.nades = Math.min(6, me.nades + 2); updateNadeHUD(); }
    if (type === 'S') me.speedUntil = now + SPEED_MS;
    blip(900, .12, 'sine', .08, 500);
    centerMsg(PICKUP_TYPES[type].label, 1400);
  }
}

/* ---------------- avatars ---------------- */
function nameSprite(text, color) {
  const cv = document.createElement('canvas'); cv.width=256; cv.height=64;
  const g = cv.getContext('2d');
  g.font = 'bold 34px Segoe UI, sans-serif'; g.textAlign='center'; g.textBaseline='middle';
  g.fillStyle='rgba(10,14,22,.55)';
  const w = Math.min(248, g.measureText(text).width + 26);
  g.beginPath(); g.roundRect ? g.roundRect(128-w/2, 8, w, 48, 10) : g.rect(128-w/2,8,w,48); g.fill();
  g.fillStyle = color; g.fillText(text, 128, 34);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map:new THREE.CanvasTexture(cv), depthTest:false }));
  sp.scale.set(2.2, 0.55, 1); sp.position.y = 2.25;
  return sp;
}

function makeAvatar(id, name, colorHex) {
  const col = new THREE.Color(colorHex);
  const dark = col.clone().multiplyScalar(0.55);
  const g = new THREE.Group();
  const mat  = new THREE.MeshLambertMaterial({ color: col });
  const matD = new THREE.MeshLambertMaterial({ color: dark });
  const matG = new THREE.MeshLambertMaterial({ color: 0x222831 });

  const mk = (geo, m, x,y,z, head=false) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x,y,z);
    mesh.userData.pid = id; if (head) mesh.userData.head = true;
    g.add(mesh); shootables.push(mesh);
    return mesh;
  };
  mk(new THREE.BoxGeometry(0.62,0.72,0.36), mat, 0,1.03,0);            // torso
  const head = mk(new THREE.BoxGeometry(0.4,0.38,0.4), mat, 0,1.58,0, true);
  const visor = mk(new THREE.BoxGeometry(0.3,0.08,0.42), matG, 0,1.6,-0.06);
  if (features.heads) {   // bobblehead mode: a huge head is an easy headshot
    head.scale.setScalar(2.2); head.position.y = 1.7;
    visor.scale.set(2.2, 2, 1); visor.position.set(0, 1.76, -0.36);
  }
  // limbs pivot at hip/shoulder (geometry shifted down) so rotation.x swings them
  const legGeo = new THREE.BoxGeometry(0.24,0.67,0.3); legGeo.translate(0,-0.335,0);
  const legL = mk(legGeo, matD, -0.17,0.67,0);
  const legR = mk(legGeo, matD,  0.17,0.67,0);
  const armGeo = new THREE.BoxGeometry(0.16,0.55,0.26); armGeo.translate(0,-0.275,0);
  const armL = mk(armGeo, matD, -0.4,1.33,0);
  const armR = mk(armGeo, matD,  0.4,1.33,0);
  const gun = mk(new THREE.BoxGeometry(0.1,0.13,0.72), matG, 0.3,1.25,-0.38); // gun fwd (-Z is facing dir)
  // shield bubble (not in shootables: bullets pass through)
  const bubble = new THREE.Mesh(new THREE.SphereGeometry(1.05, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0x9b59b6, transparent: true, opacity: 0.22, side: THREE.DoubleSide }));
  bubble.position.y = 1.0; bubble.visible = false; g.add(bubble);
  const sp = nameSprite(name, colorHex); g.add(sp);
  scene.add(g);
  return { group:g, head, gun, sprite:sp, bubble, legL, legR, armL, armR };
}

/* swing legs/arms by walk phase; pose 'seat' = in a vehicle, 'fly' = airborne */
function animatePose(av, phase, amp, pose) {
  if (!av.legL) return;
  if (pose === 'seat') {
    av.legL.rotation.x = av.legR.rotation.x = -1.25;
    av.armL.rotation.x = av.armR.rotation.x = -0.55;
    return;
  }
  if (pose === 'fly') {   // superman: legs trailing, arms forward
    av.legL.rotation.x = av.legR.rotation.x = 0.4;
    av.armL.rotation.x = av.armR.rotation.x = -2.4;
    return;
  }
  if (pose === 'hang') {  // hanging from a rope: arms up, legs tucked
    av.legL.rotation.x = av.legR.rotation.x = 0.35;
    av.armL.rotation.x = av.armR.rotation.x = -2.95;
    return;
  }
  const s = Math.sin(phase) * amp;
  av.legL.rotation.x =  s;       av.legR.rotation.x = -s;
  av.armL.rotation.x = -s * 0.7; av.armR.rotation.x =  s * 0.7;
}

function removeAvatar(av) {
  av.group.traverse(o => { const i = shootables.indexOf(o); if (i>=0) shootables.splice(i,1); });
  scene.remove(av.group);
}

/* ---------------- tracers / fx ---------------- */
const tracers = [];
function tracer(from, to, color=0xffe08a) {
  const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent:true, opacity:0.9 }));
  scene.add(line); tracers.push({ line, t: 0.1 });
}
function updateTracers(dt) {
  for (let i=tracers.length-1;i>=0;i--) {
    const t = tracers[i]; t.t -= dt;
    t.line.material.opacity = Math.max(0, t.t/0.1);
    if (t.t<=0){ scene.remove(t.line); t.line.geometry.dispose(); t.line.material.dispose(); tracers.splice(i,1); }
  }
}

/* ---------------- vehicles ---------------- */
const vehicles = [];
let vehSpeed = 0, engAcc = 0, wasThird = false;
const ramCd = {};

function updVehCollider(v) {
  const hw = v.hw || 1.8;
  v.col.min.set(v.pos.x - hw, v.pos.y, v.pos.z - hw);
  v.col.max.set(v.pos.x + hw, v.pos.y + 1.8, v.pos.z + hw);
}

function buildVehicles() {
  for (const v of vehicles) {
    scene.remove(v.group);
    for (const m of v.meshes) {
      const si = shootables.indexOf(m); if (si >= 0) shootables.splice(si, 1);
      const oi = obstacles.indexOf(m);  if (oi >= 0) obstacles.splice(oi, 1);
    }
    const ci = colliders.indexOf(v.col); if (ci >= 0) colliders.splice(ci, 1);
  }
  vehicles.length = 0;
  const M = MAPS[mapIdx];
  const list = [
    ...(M.vehicles || []).map(e => ({ e, kind: 'car' })),
    ...(M.cycles   || []).map(e => ({ e, kind: 'bike' })),
  ];
  list.forEach(({ e: [x, z, yaw], kind }, i) => {
    const g = new THREE.Group();
    const meshes = [], wheels = [];
    const add = (geo, mat, px, py, pz) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz); m.userData.vidx = i;
      g.add(m); meshes.push(m); obstacles.push(m); shootables.push(m);
      return m;
    };
    let neon = 0;
    if (kind === 'car') {
      const matB = new THREE.MeshLambertMaterial({ color: 0x5f7050 });
      const matD = new THREE.MeshLambertMaterial({ color: 0x2c3340 });
      add(new THREE.BoxGeometry(2.2, 0.7, 3.9),  matB, 0, 0.85, 0);     // body (front = -Z)
      add(new THREE.BoxGeometry(1.8, 0.55, 1.7), matB, 0, 1.45, 0.5);   // cabin
      add(new THREE.BoxGeometry(2.0, 0.45, 0.3), matD, 0, 0.7, -2.0);   // bullbar
      [[-1.05,-1.3],[1.05,-1.3],[-1.05,1.3],[1.05,1.3]].forEach(([wx, wz]) => {
        const w = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.8, 0.8), matD);
        w.position.set(wx, 0.4, wz); g.add(w); wheels.push(w);
      });
    } else {
      // tron light cycle: sleek dark body, neon trim, two glowing hoop wheels
      neon = i % 2 ? 0xff9b35 : 0x35e0ff;
      const dark = new THREE.MeshLambertMaterial({ color: 0x10141c });
      const glow = new THREE.MeshLambertMaterial({ color: 0x10141c, emissive: neon, emissiveIntensity: 1 });
      add(new THREE.BoxGeometry(0.6, 0.5, 3.2),  dark, 0, 0.8, 0.1);    // body
      add(new THREE.BoxGeometry(0.5, 0.35, 0.8), dark, 0, 0.7, -1.75);  // nose cowl
      add(new THREE.BoxGeometry(0.5, 0.26, 1.1), dark, 0, 1.1, -0.55);  // canopy
      add(new THREE.BoxGeometry(0.08, 0.07, 3.1), glow, 0, 1.09, 0.1);  // spine light
      add(new THREE.BoxGeometry(0.04, 0.3, 2.7),  glow, 0.33, 0.78, 0.1);  // side strips
      add(new THREE.BoxGeometry(0.04, 0.3, 2.7),  glow, -0.33, 0.78, 0.1);
      const wheel = (r, pz) => {
        const grp = new THREE.Group(); grp.position.set(0, r, pz);
        const disc = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.26, 14), dark);
        disc.rotation.z = Math.PI / 2; disc.userData.vidx = i;
        const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.07, 6, 18), glow);
        ring.rotation.y = Math.PI / 2;
        grp.add(disc); grp.add(ring);
        g.add(grp); wheels.push(grp);
        meshes.push(disc); obstacles.push(disc); shootables.push(disc);
      };
      wheel(0.58, -1.45);
      wheel(0.7, 1.3);
    }
    scene.add(g);
    const col = { min: new THREE.Vector3(), max: new THREE.Vector3(), vidx: i };
    colliders.push(col);
    const v = { pos: new THREE.Vector3(x, 0, z), yaw, driver: null, kind, neon, vy: 0,
                hw: kind === 'bike' ? 0.9 : 1.8, lean: 0,
                group: g, meshes, wheels, col, prev: new THREE.Vector3(x, 0, z) };
    vehicles.push(v);
    updVehCollider(v);
  });
}

function tryVehicle() {
  if (!running || me.dead || matchOver || !vehicles.length) return;
  if (me.veh >= 0) {
    const v = vehicles[me.veh];
    sendToHost({ t: 'vexit', v: me.veh,
      p:  [+(v.pos.x + Math.cos(v.yaw)*2.5).toFixed(2), +v.pos.y.toFixed(2), +(v.pos.z - Math.sin(v.yaw)*2.5).toFixed(2)],
      vp: [+v.pos.x.toFixed(2), +v.pos.z.toFixed(2), +v.yaw.toFixed(3), +v.pos.y.toFixed(2)] });
  } else {
    let best = -1, bd = 4.2;
    vehicles.forEach((v, i) => {
      if (v.driver) return;
      const d = Math.hypot(v.pos.x - me.pos.x, v.pos.z - me.pos.z);
      if (d < bd) { bd = d; best = i; }
    });
    if (best >= 0) sendToHost({ t: 'venter', v: best });
    else centerMsg('No free vehicle nearby', 1100);
  }
}

function onVDrv(vi, id) {
  const v = vehicles[vi]; if (!v) return;
  v.driver = id;
  if (id === myId) {
    me.veh = vi; vehSpeed = 0;
    me.pos.set(v.pos.x, v.pos.y, v.pos.z); me.vel.set(0, 0, 0);
    zoomed = false;
    wasThird = me.thirdPerson; me.thirdPerson = true;
    centerMsg(v.kind === 'bike'
      ? '🏍 Light cycle — WASD to ride, your light wall is lethal, E to exit'
      : '🚙 Driving — WASD to drive, mouse to aim, E to exit', 2600);
  } else if (players[id]) players[id].veh = vi;
}

function onVExit(vi, id, p, vp) {
  const v = vehicles[vi]; if (!v) return;
  v.driver = null;
  v.pos.set(vp[0], vp[3] || 0, vp[1]); v.yaw = vp[2];
  if (id === myId) {
    me.veh = -1;
    me.pos.set(p[0], p[1], p[2]);
    me.thirdPerson = wasThird;
  } else if (players[id]) players[id].veh = -1;
}

function driveVehicle(dt) {
  const v = vehicles[me.veh];
  if (!v) { me.veh = -1; return; }
  let thr = keys['KeyW'] ? 1 : keys['KeyS'] ? -0.55 : 0;
  let steer = (keys['KeyA'] ? 1 : 0) - (keys['KeyD'] ? 1 : 0);
  if (!thr && !steer && (joyX || joyY)) {    // touch joystick drives too
    thr = Math.max(-0.55, Math.min(1, -joyY));
    steer = Math.max(-1, Math.min(1, -joyX));
  }
  const bike = v.kind === 'bike';
  vehSpeed += thr * (bike ? 22 * opts.bikeSpeed : 16) * dt;
  if (!thr) vehSpeed *= Math.pow(0.3, dt);
  vehSpeed = Math.max(bike ? -7 : -8, Math.min(bike ? 26 * opts.bikeSpeed : 18, vehSpeed));
  v.yaw += steer * (bike ? 2.7 : 2.0) * dt * Math.max(-1, Math.min(1, vehSpeed / 10));
  v.lean = bike ? steer * 0.3 * Math.max(-1, Math.min(1, vehSpeed / 14)) : 0;
  let px = v.pos.x - Math.sin(v.yaw) * vehSpeed * dt;
  let pz = v.pos.z - Math.cos(v.yaw) * vehSpeed * dt;
  // push out of obstacles (approx circle)
  let hitWall = false;
  const R = bike ? 1.0 : 1.6;
  for (const c of colliders) {
    if (c === v.col) continue;
    if (c.max.y < v.pos.y + 0.5) continue;  // under the wheels: slabs, treads, low lips
    if (c.min.y > v.pos.y + 2.0) continue;  // overhead: bridges, decks, the ground above a basement
    if (px > c.min.x - R && px < c.max.x + R && pz > c.min.z - R && pz < c.max.z + R) {
      const pens = [
        { d: px - (c.min.x - R), ax: 'x', s: -1 }, { d: (c.max.x + R) - px, ax: 'x', s: 1 },
        { d: pz - (c.min.z - R), ax: 'z', s: -1 }, { d: (c.max.z + R) - pz, ax: 'z', s: 1 },
      ].sort((a, b) => a.d - b.d)[0];
      if (pens.ax === 'x') px += pens.d * pens.s; else pz += pens.d * pens.s;
      hitWall = true;
    }
  }
  if (hitWall) {
    if (Math.abs(vehSpeed) > 6) { noiseBurst(0.12, 0.1, 500); shake = Math.max(shake, 0.18); }
    vehSpeed *= -0.2;
  }
  const L = mapSize / 2 - 2.2;
  if (px < -L || px > L) { px = Math.max(-L, Math.min(L, px)); vehSpeed *= -0.2; }
  if (pz < -L || pz > L) { pz = Math.max(-L, Math.min(L, pz)); vehSpeed *= -0.2; }
  // follow the ground: ramps carry you into the basements, open hatches drop you
  const g = groundYAt(px, pz, v.pos.y);
  let py = v.pos.y;
  if (py - g < 1.0) { py = g; v.vy = 0; }            // hug slopes, down and up
  else {                                             // airborne: fall, landing on any box top
    v.vy -= 28 * dt;
    const oldY = py; py += v.vy * dt;
    if (py <= g) { py = g; v.vy = 0; }
    else for (const c of colliders) {
      if (c === v.col || c.max.y > oldY + 0.01 || c.max.y < py) continue;
      if (px > c.min.x - 0.5 && px < c.max.x + 0.5 && pz > c.min.z - 0.5 && pz < c.max.z + 0.5) {
        py = c.max.y; v.vy = 0; break;
      }
    }
  }
  v.pos.set(px, py, pz);
  me.pos.set(px, py, pz);
  me.vel.set(0, 0, 0); me.onGround = true;
  // ram damage: fast vehicle clips a nearby enemy on foot
  if (Math.abs(vehSpeed) > 8) {
    const now = performance.now();
    for (const id in players) {
      const pl = players[id];
      if (pl.dead || pl.veh >= 0 || sameTeam(myId, id)) continue;
      const d = Math.hypot(pl.cur.p.x - px, pl.cur.p.z - pz);
      if (d < 3.2 && now > (ramCd[id] || 0)) {
        ramCd[id] = now + 1500;
        sendToHost({ t: 'hit', target: id, dmg: 55 });
        noiseBurst(0.15, 0.14, 300); shake = Math.max(shake, 0.2);
        vehSpeed *= 0.75;
      }
    }
  }
  engAcc += dt;
  if (engAcc > 0.1) {
    engAcc = 0;
    if (bike) blip(120 + Math.abs(vehSpeed) * 6, 0.1, 'square', 0.012);
    else blip(50 + Math.abs(vehSpeed) * 4, 0.1, 'sawtooth', 0.016);
  }
}

function updateVehicles(dt) {
  for (const v of vehicles) {
    v.group.position.set(v.pos.x, v.pos.y, v.pos.z);
    v.group.rotation.y = v.yaw;
    if (v.kind === 'bike') {
      const tgt = v.driver === myId ? v.lean : 0;
      v.group.rotation.z += (tgt - v.group.rotation.z) * Math.min(1, dt * 8);
    }
    const dist = v.pos.distanceTo(v.prev); v.prev.copy(v.pos);
    for (const w of v.wheels) w.rotation.x -= dist / 0.4;
    updVehCollider(v);
  }
}

/* ---------------- tron light trails ---------------- */
const trails = new Map();          // vehicle idx -> { pts:[{x,z,t}], owner, mesh, geo }
const TRAIL_MAX = 150;
let trailSafeUntil = 0, lastZap = 0;

function trailFor(vi, neon) {
  let tr = trails.get(vi);
  if (tr) return tr;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_MAX * 6), 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    color: neon || 0x35e0ff,
    transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
  mesh.frustumCulled = false;
  scene.add(mesh);
  tr = { pts: [], owner: null, mesh, geo, idx: 0 };
  trails.set(vi, tr);
  return tr;
}
function dropTrail(vi, tr) {
  scene.remove(tr.mesh); tr.geo.dispose(); tr.mesh.material.dispose();
  trails.delete(vi);
}
function clearTrails() {
  for (const [vi, tr] of [...trails]) dropTrail(vi, tr);
}
function updateTrails(now) {
  // every client derives the walls locally from bike positions — no extra net traffic
  vehicles.forEach((v, vi) => {
    if (v.kind !== 'bike' || !v.driver) return;
    const tr = trailFor(vi, v.neon);
    tr.owner = v.driver;
    const last = tr.pts[tr.pts.length - 1];
    if (!last || Math.hypot(v.pos.x - last.x, v.pos.z - last.z) > 2.0) {
      tr.pts.push({ x: v.pos.x, y: v.pos.y, z: v.pos.z, t: now });
      if (tr.pts.length > TRAIL_MAX) tr.pts.shift();
    }
  });
  const life = opts.trailLife * 1000;
  for (const [vi, tr] of trails) {
    while (tr.pts.length && now - tr.pts[0].t > life) tr.pts.shift();
    if (tr.pts.length < 2 && !(vehicles[vi] && vehicles[vi].driver)) { dropTrail(vi, tr); continue; }
    const pos = tr.geo.attributes.position;
    const n = tr.pts.length;
    for (let i = 0; i < n; i++) {
      const p = tr.pts[i];
      pos.setXYZ(i*2,   p.x, (p.y || 0) + 0.12, p.z);
      pos.setXYZ(i*2+1, p.x, (p.y || 0) + 1.75, p.z);
    }
    if (tr.idx !== n) {
      const idx = [];
      for (let i = 0; i < n - 1; i++)
        idx.push(i*2, i*2+1, i*2+2, i*2+1, i*2+3, i*2+2);
      tr.geo.setIndex(idx); tr.idx = n;
    }
    tr.geo.setDrawRange(0, Math.max(0, (n - 1) * 6));
    pos.needsUpdate = true;
  }
  // the walls are lethal: local player checks itself and reports to the host
  if (!running || me.dead || matchOver || now < trailSafeUntil || now < lastZap) return;
  const riding = me.veh >= 0 && vehicles[me.veh];
  const px = riding ? vehicles[me.veh].pos.x : me.pos.x;
  const pz = riding ? vehicles[me.veh].pos.z : me.pos.z;
  const py = riding ? vehicles[me.veh].pos.y : me.pos.y;
  const rr2 = riding ? 1.2 : 0.3;
  for (const [vi, tr] of trails) {
    const pts = tr.pts;
    const skipFrom = (riding && vi === me.veh) ? pts.length - 4 : Infinity;
    for (let i = 0; i < pts.length - 1 && i < skipFrom; i++) {
      const a = pts[i], b = pts[i+1];
      if (Math.abs(py - (a.y || 0)) > 1.7) continue;  // the wall is above or below you
      const dx = b.x - a.x, dz = b.z - a.z;
      const L2 = dx*dx + dz*dz || 1e-6;
      let t = ((px - a.x)*dx + (pz - a.z)*dz) / L2;
      t = Math.max(0, Math.min(1, t));
      const ex = a.x + dx*t - px, ez = a.z + dz*t - pz;
      if (ex*ex + ez*ez < rr2) {
        lastZap = now + 1200;
        sendToHost({ t: 'zap', by: tr.owner === myId ? '$TRAIL' : tr.owner });
        burst(new THREE.Vector3(px, 1.1, pz), 0x7ae8ff, 16, 5, 0.4, 1);
        noiseBurst(0.2, 0.18, 900);
        return;
      }
    }
  }
}

/* ---------------- wall cannons (feature) ---------------- */
const cannons = [];
const CANNON_MS = 850, CANNON_DMG = 14, CANNON_RANGE = 80;

function buildCannons() {
  for (const c of cannons) scene.remove(c.group);
  cannons.length = 0;
  if (!features.cannon) return;
  const W = mapSize / 2;
  const spots = [[0,-W],[0,W],[-W,0],[W,0],[-W,-W],[W,W],[-W,W],[W,-W]];
  for (const [x, z] of spots) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.0, 1.5),
      new THREE.MeshLambertMaterial({ color: 0x45566f }));
    base.position.y = 0.5; g.add(base);
    const pivot = new THREE.Group(); pivot.position.y = 1.1; g.add(pivot);
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 2.0),
      new THREE.MeshLambertMaterial({ color: 0x1d242e }));
    barrel.position.z = 0.85; pivot.add(barrel);   // +Z: lookAt points it at the target
    g.position.set(x, 5, z);
    scene.add(g);
    cannons.push({ group: g, pivot, pos: new THREE.Vector3(x, 6.1, z), next: 0 });
  }
}

/* is this position trying to escape over the walls? */
function escaping(p) {
  const W = mapSize / 2;
  if (Math.abs(p.x) > W + 1 || Math.abs(p.z) > W + 1) return true;          // already outside
  // high up near a wall — only a threat when flying is on (parkour roofs are safe)
  return features.fly && p.y > 4.3 && (Math.abs(p.x) > W - 10 || Math.abs(p.z) > W - 10);
}

function cannonShot(ci, e) {
  const c = cannons[ci]; if (!c) return;
  const end = new THREE.Vector3(e[0], e[1], e[2]);
  c.pivot.lookAt(end);
  const dir = end.clone().sub(c.pos).normalize();
  tracer(c.pos.clone().addScaledVector(dir, 1.9), end, 0xff7a5a);
  burst(end, 0xff8a5a, 4, 3, 0.3, 1);
  const d = c.pos.distanceTo(me.pos);
  if (d < 70) blip(150, .12, 'square', Math.max(0.01, 0.06 - d * 0.0007), -70);
}

function updateCannons(now) {
  if (!cannons.length || !isHost || matchOver) return;
  for (let ci = 0; ci < cannons.length; ci++) {
    const c = cannons[ci];
    if (now < c.next) continue;
    let tid = null, tp = null, bd = CANNON_RANGE;
    if (!me.dead && me.veh < 0 && escaping(me.pos)) { tid = myId; tp = me.pos; bd = c.pos.distanceTo(me.pos); }
    for (const id in players) {
      const pl = players[id];
      if (pl.dead || pl.veh >= 0 || !escaping(pl.cur.p)) continue;
      const d = c.pos.distanceTo(pl.cur.p);
      if (d < bd) { bd = d; tid = id; tp = pl.cur.p; }
    }
    if (!tid || bd > CANNON_RANGE) { c.next = now + 220; continue; }
    c.next = now + CANNON_MS;
    const hit = Math.random() < 0.8;
    const sp2 = hit ? 0.5 : 3.5;   // miss = visibly wide
    const e = [ +(tp.x + (Math.random()-0.5)*sp2).toFixed(2),
                +(tp.y + 1.1 + (Math.random()-0.5)*sp2*0.6).toFixed(2),
                +(tp.z + (Math.random()-0.5)*sp2).toFixed(2) ];
    hostBroadcast({ t: 'cshot', c: ci, e });
    cannonShot(ci, e);
    if (hit) applyHit('$CANNON', tid, CANNON_DMG);
  }
}

/* ---------------- meteors (feature) ---------------- */
const meteors = [];
const METEOR_SPEED = 32, METEOR_R = 3.4;
let nextMeteor = 0;

function spawnMeteor(x, z) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(1.1, 10, 8),
    new THREE.MeshLambertMaterial({ color: 0xff7b4a, emissive: 0x7a2200 }));
  m.position.set(x, 78, z);
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.4, 3.4, 24),
    new THREE.MeshBasicMaterial({ color: 0xff5533, transparent: true, opacity: 0.5, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.05, z);
  scene.add(m); scene.add(ring);
  meteors.push({ mesh: m, ring, x, z });
  blip(55, .5, 'sawtooth', .05);   // incoming rumble
}

function updateMeteors(dt, now) {
  if (isHost && features.meteor && running && !matchOver && now > nextMeteor) {
    nextMeteor = now + 5000 + Math.random() * 6000;
    const W = mapSize / 2 - 6;
    const x = +((Math.random() - 0.5) * 2 * W).toFixed(1);
    const z = +((Math.random() - 0.5) * 2 * W).toFixed(1);
    hostBroadcast({ t: 'met', x, z });
    spawnMeteor(x, z);
  }
  for (let i = meteors.length - 1; i >= 0; i--) {
    const mt = meteors[i];
    mt.mesh.position.y -= METEOR_SPEED * dt;
    mt.mesh.rotation.x += dt * 3; mt.mesh.rotation.z += dt * 2.2;
    mt.ring.material.opacity = 0.35 + 0.25 * Math.sin(now * 0.012);
    if (mt.mesh.position.y > 0.9) continue;
    // impact
    burst(new THREE.Vector3(mt.x, 1, mt.z), 0xff7b4a, 16, 8, 0.9, 6);
    noiseBurst(0.45, 0.2, 280);
    const dMe = Math.hypot(me.pos.x - mt.x, me.pos.z - mt.z);
    if (dMe < 24) shake = Math.max(shake, 0.55 - dMe * 0.02);
    if (isHost && !matchOver) {
      if (!me.dead && dMe < METEOR_R && me.pos.y < 4 && me.pos.y > -1) hostKill(myId, '$METEOR');
      for (const id in players) {
        const pl = players[id];
        if (!pl.dead && pl.cur.p.y < 4 && pl.cur.p.y > -1 && Math.hypot(pl.cur.p.x - mt.x, pl.cur.p.z - mt.z) < METEOR_R)
          hostKill(id, '$METEOR');
      }
    }
    scene.remove(mt.mesh); scene.remove(mt.ring);
    mt.mesh.geometry.dispose(); mt.mesh.material.dispose();
    mt.ring.geometry.dispose(); mt.ring.material.dispose();
    meteors.splice(i, 1);
  }
}

/* ---------------- particles ---------------- */
const parts = [];
const partGeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
const partMats = {};
function partMat(color) {
  if (!partMats[color]) partMats[color] = new THREE.MeshBasicMaterial({ color });
  return partMats[color];
}
function burst(pos, color, n, speed, life = 0.6, up = 3) {
  for (let i = 0; i < n; i++) {
    if (parts.length > 90) return;
    const m = new THREE.Mesh(partGeo, partMat(color));
    m.position.copy(pos);
    parts.push({ m, v: new THREE.Vector3((Math.random()-0.5)*speed, Math.random()*up, (Math.random()-0.5)*speed),
                 t: life * (0.5 + Math.random()*0.7) });
    scene.add(m);
  }
}
function updateParts(dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]; p.t -= dt;
    p.v.y += GRAVITY * 0.45 * dt;
    p.m.position.addScaledVector(p.v, dt);
    const pfy = groundYAt(p.m.position.x, p.m.position.z, p.m.position.y) + 0.04;
    if (p.m.position.y < pfy) { p.m.position.y = pfy; p.v.y = Math.abs(p.v.y) * 0.4; p.v.x *= 0.8; p.v.z *= 0.8; }
    if (p.t <= 0) { scene.remove(p.m); parts.splice(i, 1); }
  }
}

/* ---------------- first-person viewmodel ---------------- */
let viewModel = null, vmFlash = null, vmKick = 0, vmMove = 0, bobPhase = 0, flashUntil = 0;
function makeViewModel() {
  viewModel = new THREE.Group();
  const matA = new THREE.MeshLambertMaterial({ color: 0x2a313d });
  const matB = new THREE.MeshLambertMaterial({ color: 0x404b61 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.11, 0.4), matA);
  const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.045, 0.32), matB);
  barrel.position.set(0, 0.025, -0.32);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.13, 0.08), matB);
  grip.position.set(0, -0.1, 0.1); grip.rotation.x = 0.35;
  vmFlash = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.12),
    new THREE.MeshBasicMaterial({ color: 0xffd98a }));
  vmFlash.position.set(0, 0.025, -0.52); vmFlash.visible = false; vmFlash.rotation.z = Math.PI/4;
  viewModel.add(body, barrel, grip, vmFlash);
  viewModel.position.set(0.27, -0.23, -0.46);
  camera.add(viewModel);
  scene.add(camera);
}
function setVMWeapon() {
  if (!viewModel) return;
  const gs = WEAPONS[me.weapon].gunScale;
  viewModel.scale.set(1 + (gs[0]-1)*0.35, 1 + (gs[1]-1)*0.35, 1 + (gs[2]-1)*0.5);
}
function updateViewModel(dt, now) {
  if (!viewModel) return;
  viewModel.visible = running && !me.thirdPerson && !me.dead && !zoomActive();
  if (!viewModel.visible) return;
  bobPhase += dt * 9.5 * vmMove;
  vmKick *= Math.pow(0.0004, dt);
  viewModel.position.set(
    0.27 + Math.sin(bobPhase) * 0.011 * vmMove,
    -0.23 + Math.abs(Math.sin(bobPhase)) * 0.012 * vmMove,
    -0.46 + vmKick);
  vmFlash.visible = now < flashUntil;
}

/* ---------------- game state ---------------- */
let myId = null, myName = 'Player', myColor = COLORS[0];
let isHost = false, peer = null, hostConn = null;
let gameMode = 'ffa', killLimit = 20, matchOver = false;
let selectedMode = 'ffa', selectedLimit = 20;
/* gun game: 2 kills per weapon, first through the list wins */
const GUN_ORDER = [1, 2, 3, 0, 4, 5];   // pistol→MG→shotgun→rifle→sniper→rocket
function gunLevelOf(kills) { return Math.min(GUN_ORDER.length - 1, Math.floor(kills / 2)); }
function setGunLevel() {
  if (gameMode !== 'gun') return;
  const lvl = gunLevelOf(me.kills), w = GUN_ORDER[lvl];
  if (me.weapon === w) return;
  cancelReload();
  me.weapon = w; zoomed = false;
  me.mags[w] = { a: WEAPONS[w].mag, r: WEAPONS[w].reserve };
  if (myAvatar) { const gs = WEAPONS[w].gunScale; myAvatar.gun.scale.set(gs[0], gs[1], gs[2]); }
  setVMWeapon(); updateAmmoHUD();
  centerMsg(`🔫 WEAPON ${lvl+1}/${GUN_ORDER.length} — ${WEAPONS[w].name}` +
            (lvl === GUN_ORDER.length - 1 ? '  (FINAL!)' : ''), 2300);
  blip(600, .1, 'triangle', .08, 350); setTimeout(() => blip(820, .12, 'triangle', .08, 350), 110);
}
const TEAM_COLORS = { R: '#e74c3c', B: '#3498db' };
const TEAM_NAMES  = { R: 'RED TEAM', B: 'BLUE TEAM' };
function teamOf(id) { return id === myId ? me.team : (players[id] && players[id].team) || null; }
function sameTeam(a, b) { return gameMode === 'team' && a !== b && teamOf(a) && teamOf(a) === teamOf(b); }
const conns = {};              // host: peerId -> DataConnection
const players = {};            // id -> remote/bot player record
let roomCode = '';
let running = false;

/* per-room game features (host picks on the menu, synced to joiners) */
let features = { fly: 0, cannon: 0, meteor: 0, lowg: 0, ammo: 0, heads: 0 };
/* room options set from the in-game P menu (host-controlled, synced) */
let opts = { bikeSpeed: 1, trailLife: 9 };
const SPECIAL_NAMES = { '$VOID': 'THE VOID', '$CANNON': 'WALL CANNON', '$METEOR': '☄ METEOR', '$TRAIL': '⚡ LIGHT WALL' };

const me = {
  pos: new THREE.Vector3(0, 0, -28),
  vel: new THREE.Vector3(),
  yaw: 0, pitch: 0, onGround: true,
  hp: 100, dead: false,
  nades: 3, team: null, veh: -1,
  shieldUntil: 0, speedUntil: 0,
  weapon: 0,
  mags: WEAPONS.map(w => ({ a: w.mag, r: w.reserve })),
  reloading: false, reloadTimer: null,
  lastShot: 0, kills: 0, deaths: 0, streak: 0,
  thirdPerson: false,
};

/* ---------------- input ---------------- */
const keys = {};
let mouseDown = false, mouseClicked = false, locked = false;
let fallbackLook = false, lastLockTry = 0;   // mouse-look without pointer lock (e.g. embedded browsers)

/* ---------------- in-game menu (P) ---------------- */
let gmOpen = false;
function toggleGameMenu(force) {
  gmOpen = force !== undefined ? force : !gmOpen;
  $('gameMenu').style.display = gmOpen ? 'flex' : 'none';
  if (gmOpen) { if (document.exitPointerLock) document.exitPointerLock(); updateMenuSel(); }
  else if (!IS_TOUCH && running) {
    try { const p = $('c').requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
  }
}
function updateMenuSel() {
  $('gmHostNote').textContent = isHost
    ? 'You are the host — changes apply to the whole room.'
    : 'Only the host can change these.';
  document.querySelectorAll('#gmMaps button').forEach(b => {
    b.classList.toggle('sel', +b.dataset.m === mapIdx); b.disabled = !isHost;
  });
  document.querySelectorAll('#gmSpeed button').forEach(b => {
    b.classList.toggle('sel', +b.dataset.bs === opts.bikeSpeed); b.disabled = !isHost;
  });
  document.querySelectorAll('#gmTrail button').forEach(b => {
    b.classList.toggle('sel', +b.dataset.tl === opts.trailLife); b.disabled = !isHost;
  });
}
function setupGameMenu() {
  document.querySelectorAll('#gmMaps button').forEach(b => b.onclick = () => {
    if (!isHost || matchOver) return;
    const i = +b.dataset.m;
    if (i !== mapIdx) hostSwapMap(i);
    toggleGameMenu(false);
  });
  const sendOpts = () => {
    hostBroadcast({ t: 'opts', o: [opts.bikeSpeed, opts.trailLife] });
    updateMenuSel();
  };
  document.querySelectorAll('#gmSpeed button').forEach(b => b.onclick = () => {
    if (!isHost) return; opts.bikeSpeed = +b.dataset.bs; sendOpts();
  });
  document.querySelectorAll('#gmTrail button').forEach(b => b.onclick = () => {
    if (!isHost) return; opts.trailLife = +b.dataset.tl; sendOpts();
  });
  $('gmResume').onclick = () => toggleGameMenu(false);
  const bm = $('btnMenu');
  if (bm) bm.addEventListener('touchstart', e => { e.preventDefault(); toggleGameMenu(); });
}

function setupInput() {
  const cv = $('c');
  addEventListener('keydown', e => {
    if (!running) return;
    keys[e.code] = true;
    if (e.code === 'Tab') { e.preventDefault(); $('board').style.display='block'; refreshBoard(); }
    if (e.code === 'KeyV') me.thirdPerson = !me.thirdPerson;
    if (e.code === 'KeyR') startReload();
    if (e.code === 'KeyB' && isHost) addBot();
    if (e.code === 'KeyM') toggleMic();
    if (e.code === 'KeyG') throwNade();
    if (e.code === 'KeyE') tryVehicle();
    if (e.code === 'KeyP') { e.preventDefault(); toggleGameMenu(); }
    if (/^Digit[1-6]$/.test(e.code)) switchWeapon(+e.code.slice(5) - 1);
  });
  addEventListener('keyup', e => {
    keys[e.code] = false;
    if (e.code === 'Tab') $('board').style.display='none';
  });
  cv.addEventListener('mousedown', e => {
    if (!running) return;
    if (!locked && !fallbackLook) {
      const now = performance.now();
      if (now - lastLockTry > 1200) {
        lastLockTry = now;
        try {
          const p = cv.requestPointerLock();
          if (p && p.catch) p.catch(() => enableFallbackLook());
        } catch(err) { enableFallbackLook(); }
      }
      return;
    }
    if (e.button === 0) { mouseDown = true; mouseClicked = true; }
    if (e.button === 2) zoomed = true;
  });
  addEventListener('mouseup', e => {
    if (e.button === 0) mouseDown = false;
    if (e.button === 2) zoomed = false;
  });
  cv.addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('pointerlockchange', () => {
    locked = document.pointerLockElement === cv;
    $('lockHint').style.display = (running && !locked && !fallbackLook) ? 'block' : 'none';
    if (!locked) mouseDown = false;
  });
  addEventListener('mousemove', e => {
    if ((!locked && !fallbackLook) || me.dead) return;
    const sens = 0.0022 * (zoomActive() ? 0.38 : 1);
    me.yaw   -= e.movementX * sens;
    me.pitch -= e.movementY * sens;
    me.pitch = Math.max(-1.45, Math.min(1.45, me.pitch));
  });
  addEventListener('beforeunload', () => { try { peer && peer.destroy(); } catch(e){} });
}

/* ---------------- movement & collision ---------------- */
function collideAxis(pos, axis) {
  // player AABB (feet origin)
  const minX = pos.x-PLAYER_R, maxX = pos.x+PLAYER_R;
  const minZ = pos.z-PLAYER_R, maxZ = pos.z+PLAYER_R;
  const minY = pos.y, maxY = pos.y+PLAYER_H;
  for (const c of colliders) {
    if (maxX<=c.min.x || minX>=c.max.x || maxZ<=c.min.z || minZ>=c.max.z || maxY<=c.min.y || minY>=c.max.y) continue;
    // auto step-up: low ledges (stairs) are walked onto instead of blocking
    if ((axis==='x' || axis==='z') && me.vel.y <= 0.01 &&
        c.max.y > pos.y && c.max.y - pos.y <= 0.56) {
      pos.y = c.max.y; me.vel.y = 0; me.onGround = true; continue;
    }
    if (axis==='x') pos.x = (pos.x < (c.min.x+c.max.x)/2) ? c.min.x-PLAYER_R : c.max.x+PLAYER_R;
    if (axis==='z') pos.z = (pos.z < (c.min.z+c.max.z)/2) ? c.min.z-PLAYER_R : c.max.z+PLAYER_R;
    if (axis==='y') {
      if (me.vel.y <= 0 && minY < c.max.y && maxY > c.max.y) { pos.y = c.max.y; me.vel.y = 0; me.onGround = true; }
      else if (me.vel.y > 0) { pos.y = c.min.y - PLAYER_H; me.vel.y = 0; }
      else { pos.y = c.max.y; me.vel.y = 0; me.onGround = true; }
    }
  }
}

function updateLocal(dt) {
  if (me.dead || matchOver) return;
  if (me.veh >= 0) {           // driving: car physics replaces walking
    driveVehicle(dt);
    vmMove = 0;
    if ((locked || fallbackLook || IS_TOUCH) && ((mouseDown && WEAPONS[me.weapon].auto) || mouseClicked)) tryShoot();
    mouseClicked = false;
    checkPickups(performance.now());
    return;
  }
  if (swingRope >= 0) {        // hanging on a rope: pendulum physics
    const rp = ropes[swingRope];
    if (!rp) { swingRope = -1; return; }
    if (!keys['Space']) swingLatch = false;
    let fx = 0, fz = 0;        // pump the swing with move keys
    if (keys['KeyW']) fz += 1; if (keys['KeyS']) fz -= 1;
    if (keys['KeyA']) fx -= 1; if (keys['KeyD']) fx += 1;
    fx += joyX; fz -= joyY;
    const sin = Math.sin(me.yaw), cos = Math.cos(me.yaw);
    me.vel.x += (fx*cos - fz*sin) * 9 * dt;
    me.vel.z += (-fx*sin - fz*cos) * 9 * dt;
    me.vel.y += (features.lowg ? -8 : GRAVITY) * dt;
    me.onGround = false;
    me.pos.x += me.vel.x * dt; collideAxis(me.pos, 'x');
    me.pos.z += me.vel.z * dt; collideAxis(me.pos, 'z');
    me.pos.y += me.vel.y * dt;
    const rfy = groundYAt(me.pos.x, me.pos.z, me.pos.y);
    if (me.pos.y <= rfy) { me.pos.y = rfy; me.vel.y = 0; me.onGround = true; }
    else collideAxis(me.pos, 'y');
    // keep the hands on the rope: pull back inside the sphere, kill outward speed
    const dvx = me.pos.x - rp.anchor.x, dvy = me.pos.y + 1.5 - rp.anchor.y, dvz = me.pos.z - rp.anchor.z;
    const dist = Math.sqrt(dvx*dvx + dvy*dvy + dvz*dvz);
    if (dist > rp.len) {
      const k = rp.len / dist;
      me.pos.x = rp.anchor.x + dvx * k;
      me.pos.y = rp.anchor.y + dvy * k - 1.5;
      me.pos.z = rp.anchor.z + dvz * k;
      const nx = dvx / dist, ny = dvy / dist, nz = dvz / dist;
      const vr = me.vel.x*nx + me.vel.y*ny + me.vel.z*nz;
      if (vr > 0) { me.vel.x -= nx*vr; me.vel.y -= ny*vr; me.vel.z -= nz*vr; }
    }
    // let go on a fresh SPACE press (or when feet touch down)
    if ((keys['Space'] && !swingLatch) || me.onGround) {
      if (!me.onGround) me.vel.y += 2.5;
      swingRope = -1; swingCd = performance.now() + 600;
      blip(640, .08, 'triangle', .06, 300);
    }
    vmMove = 0;
    if ((locked || fallbackLook || IS_TOUCH) && ((mouseDown && WEAPONS[me.weapon].auto) || mouseClicked)) tryShoot();
    mouseClicked = false;
    checkPickups(performance.now());
    return;
  }
  let sp = keys['ShiftLeft']||keys['ShiftRight'] ? SPRINT : WALK;
  if (me.speedUntil > performance.now()) sp *= 1.45;
  let fx = 0, fz = 0;
  if (keys['KeyW']) fz += 1; if (keys['KeyS']) fz -= 1;
  if (keys['KeyA']) fx -= 1; if (keys['KeyD']) fx += 1;
  fx += joyX; fz -= joyY;  // touch joystick (screen-up = forward)
  const len = Math.hypot(fx,fz) || 1;
  const sin = Math.sin(me.yaw), cos = Math.cos(me.yaw);
  const vx = (fx*cos - fz*sin) * sp/len;
  const vz = (-fx*sin - fz*cos) * sp/len;

  if ((keys['Space']) && me.onGround) { me.vel.y = JUMP_V; me.onGround = false; }
  else if (features.fly && keys['Space'] && !me.onGround)
    me.vel.y = Math.min(me.vel.y + 60*dt, 9);   // jetpack thrust while held
  me.vel.y += (features.lowg ? -8 : GRAVITY) * dt;

  // viewmodel bob + footsteps
  vmMove = (Math.abs(fx) + Math.abs(fz)) > 0.05 && me.onGround ? Math.min(1, sp / SPRINT + 0.3) : 0;
  if (vmMove > 0) {
    me.stepAcc = (me.stepAcc || 0) + dt * (sp === SPRINT ? 1.45 : 1);
    if (me.stepAcc > 0.38) { me.stepAcc = 0; blip(80 + Math.random()*28, .05, 'triangle', .03); }
  } else me.stepAcc = 0.3;

  me.onGround = false;
  me.pos.x += (vx + me.vel.x)*dt; collideAxis(me.pos,'x');   // vel.x/z = carried swing momentum
  me.pos.z += (vz + me.vel.z)*dt; collideAxis(me.pos,'z');
  me.pos.y += me.vel.y*dt;
  const outside = features.fly &&
    (Math.abs(me.pos.x) > mapSize/2 + 1.2 || Math.abs(me.pos.z) > mapSize/2 + 1.2);
  const fy = groundYAt(me.pos.x, me.pos.z, me.pos.y);
  if (me.pos.y <= fy && !outside) { me.pos.y = fy; me.vel.y = 0; me.onGround = true; }
  else collideAxis(me.pos,'y');

  // swing-momentum decay + rope grab
  const mdk = Math.pow(me.onGround ? 0.0001 : 0.5, dt);
  me.vel.x *= mdk; me.vel.z *= mdk;
  lastVX = vx + me.vel.x; lastVZ = vz + me.vel.z;
  if (!me.onGround && ropes.length && performance.now() > swingCd) {
    const hy = me.pos.y + 1.5;
    for (let i = 0; i < ropes.length; i++) {
      const rp = ropes[i];
      if (Math.hypot(me.pos.x - rp.anchor.x, me.pos.z - rp.anchor.z) < 1.35 &&
          hy < rp.anchor.y - rp.len * 0.3 && hy > rp.anchor.y - rp.len - 0.6) {
        swingRope = i; swingLatch = !!keys['Space'];
        me.vel.x = lastVX; me.vel.z = lastVZ;
        blip(520, .09, 'triangle', .07, 250);
        if (performance.now() > swingMsgT) {
          swingMsgT = performance.now() + 6000;
          centerMsg('🪢 Swinging — press SPACE to let go', 1500);
        }
        break;
      }
    }
  }

  if (features.fly) {
    // beyond the walls there is no ground: fall too far and you're gone
    if (outside && me.pos.y < -14 && !me.fellSent) {
      me.fellSent = true;
      sendToHost({ t: 'fell' });
    }
  } else {
    // keep inside arena just in case
    const L = mapSize/2 - 0.5;
    me.pos.x = Math.max(-L, Math.min(L, me.pos.x));
    me.pos.z = Math.max(-L, Math.min(L, me.pos.z));
  }

  // shooting (semi-auto weapons need a fresh click)
  if ((locked || fallbackLook || IS_TOUCH) && ((mouseDown && WEAPONS[me.weapon].auto) || mouseClicked)) tryShoot();
  mouseClicked = false;
  checkPickups(performance.now());
}

function enableFallbackLook() {
  fallbackLook = true;
  $('lockHint').style.display = 'none';
  centerMsg('Mouse-look active (no pointer lock here) — move the mouse to aim, click to shoot', 4500);
}

/* ---------------- camera & scope zoom ---------------- */
let zoomed = false, curFov = 78, scopeShown = false;
function zoomActive() { return zoomed && me.weapon === SNIPER && !me.dead && running && !matchOver; }
function updateZoom(dt) {
  const za = zoomActive();
  const target = za ? 26 : 78;
  if (Math.abs(curFov - target) > 0.2) {
    curFov += (target - curFov) * Math.min(1, dt * 13);
    camera.fov = curFov; camera.updateProjectionMatrix();
  }
  if (za !== scopeShown) {
    scopeShown = za;
    $('scope').style.display = za ? 'block' : 'none';
    $('xhair').style.display = za ? 'none' : 'block';
    if (za) blip(1200, .05, 'sine', .04, 300);
  }
}

const _dir = new THREE.Vector3(), _camRay = new THREE.Raycaster();
let myAnimPh = 0, myAnimAmp = 0, myLastPX = 0, myLastPZ = 0;
function updateCamera(dt) {
  const driving = me.veh >= 0;
  const eye = new THREE.Vector3(me.pos.x, me.pos.y + EYE + (driving ? 0.6 : 0), me.pos.z);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = me.yaw; camera.rotation.x = me.pitch; camera.rotation.z = 0;
  if (!me.thirdPerson) { camera.position.copy(eye); }
  else {
    camera.getWorldDirection(_dir); // after rotation set? ensure matrix
    _dir.set(-Math.sin(me.yaw)*Math.cos(me.pitch), Math.sin(me.pitch), -Math.cos(me.yaw)*Math.cos(me.pitch));
    let dist = driving ? 7.0 : 4.4;
    _camRay.set(eye, _dir.clone().negate());
    const hits = _camRay.intersectObjects(obstacles, false);
    if (hits.length && hits[0].distance < dist) dist = Math.max(0.5, hits[0].distance-0.3);
    camera.position.copy(eye).addScaledVector(_dir, -dist).add(new THREE.Vector3(0,0.35,0));
  }
  if (shake > 0.004) {
    camera.position.x += (Math.random()-0.5) * shake;
    camera.position.y += (Math.random()-0.5) * shake;
    shake *= 0.88;
  } else shake = 0;
  if (myAvatar) {
    myAvatar.group.visible = me.thirdPerson && !me.dead;
    if (driving && vehicles[me.veh]) {
      myAvatar.group.position.set(me.pos.x, me.pos.y + (vehicles[me.veh].kind === 'bike' ? 0.95 : 0.62), me.pos.z);
      myAvatar.group.rotation.y = vehicles[me.veh].yaw;
      animatePose(myAvatar, 0, 0, 'seat');
    } else if (swingRope >= 0) {
      myAvatar.group.position.copy(me.pos);
      myAvatar.group.rotation.y = me.yaw;
      animatePose(myAvatar, 0, 0, 'hang');
    } else if (features.fly && me.pos.y > 2.6 && !me.onGround) {
      myAvatar.group.position.copy(me.pos);
      myAvatar.group.rotation.y = me.yaw;
      animatePose(myAvatar, 0, 0, 'fly');
    } else {
      myAvatar.group.position.copy(me.pos);
      myAvatar.group.rotation.y = me.yaw;
      const spd = Math.hypot(me.pos.x - myLastPX, me.pos.z - myLastPZ) / Math.max(dt || 0.016, 0.001);
      myAnimAmp += (Math.min(0.62, spd * 0.085) - myAnimAmp) * Math.min(1, (dt||0.016)*8);
      myAnimPh  += (dt||0.016) * Math.min(11, 2 + spd * 1.1);
      animatePose(myAvatar, myAnimPh, myAnimAmp);
    }
    myLastPX = me.pos.x; myLastPZ = me.pos.z;
    myAvatar.bubble.visible = me.shieldUntil > performance.now();
  }
}

/* ---------------- shooting ---------------- */
const _ray = new THREE.Raycaster();
function viewDir() {
  return new THREE.Vector3(
    -Math.sin(me.yaw)*Math.cos(me.pitch),
     Math.sin(me.pitch),
    -Math.cos(me.yaw)*Math.cos(me.pitch));
}

function tryShoot() {
  if (gmOpen) return;            // game menu open: clicks are for the menu
  const now = performance.now();
  const W = WEAPONS[me.weapon], mag = me.mags[me.weapon];
  if (me.dead || me.reloading || now - me.lastShot < W.fireMs) return;
  if (!features.ammo && mag.a <= 0) { startReload(); return; }
  me.lastShot = now;
  if (!features.ammo) mag.a--;
  updateAmmoHUD();
  blip(W.sndF, W.pellets > 1 ? 0.16 : 0.07, 'square', 0.06, -W.sndF*0.7);
  noiseBurst(W.pellets > 1 ? 0.28 : 0.06, 0.07, W.pellets > 1 ? 900 : 2800);
  vmKick = 0.055; flashUntil = now + 45;

  const origin = new THREE.Vector3(me.pos.x, me.pos.y+EYE + (me.veh >= 0 ? 0.6 : 0), me.pos.z);
  if (me.weapon === ROCKET) {   // projectile, not hitscan
    const dir = viewDir();
    const o = origin.clone().addScaledVector(dir, 0.8);
    const v = dir.multiplyScalar(ROCKET_SPEED);
    spawnRocket(o, v, true, myId);
    sendToHost({ t:'rok', o:[+o.x.toFixed(2),+o.y.toFixed(2),+o.z.toFixed(2)],
                          v:[+v.x.toFixed(2),+v.y.toFixed(2),+v.z.toFixed(2)] });
    vmKick = 0.13;
    return;
  }
  const dmgMap = {}, ends = [];
  const spread = (me.weapon === SNIPER && !zoomActive()) ? 0.035 : W.spread; // sniper hip-fire penalty
  for (let p = 0; p < W.pellets; p++) {
    const dir = viewDir();
    dir.x += (Math.random()-0.5)*spread*2;
    dir.y += (Math.random()-0.5)*spread*2;
    dir.z += (Math.random()-0.5)*spread*2;
    dir.normalize();
    _ray.set(origin, dir); _ray.far = W.range;
    const hits = _ray.intersectObjects(shootables, false)
      .filter(h => h.object.userData.pid !== myId &&
                   !(me.veh >= 0 && h.object.userData.vidx === me.veh));
    let end = origin.clone().addScaledVector(dir, W.range);
    if (hits.length) {
      end = hits[0].point;
      const pid = hits[0].object.userData.pid;
      if (pid !== undefined && players[pid] && !players[pid].dead && !sameTeam(myId, pid))
        dmgMap[pid] = (dmgMap[pid]||0) + (hits[0].object.userData.head ? W.hdmg : W.dmg);
      else if (hits[0].object.userData.pid === undefined) burst(end, 0xffd27b, 3, 3, 0.35, 1.5);
    }
    tracer(origin.clone().addScaledVector(dir,0.6).add(new THREE.Vector3(0,-0.12,0)), end, W.tracer);
    ends.push([+end.x.toFixed(2), +end.y.toFixed(2), +end.z.toFixed(2)]);
  }
  let hitAny = false;
  for (const pid in dmgMap) { hitAny = true; sendToHost({ t:'hit', target: pid, dmg: dmgMap[pid] }); }
  if (hitAny) { showHitmark(); sfxHit(); }
  sendToHost({ t:'shoot', o:[+origin.x.toFixed(2),+origin.y.toFixed(2),+origin.z.toFixed(2)], e: ends, w: me.weapon });
}

function startReload() {
  if (features.ammo) return;   // nothing to reload
  const W = WEAPONS[me.weapon], mag = me.mags[me.weapon];
  if (me.reloading || mag.a === W.mag || mag.r <= 0 || me.dead) return;
  me.reloading = true; sfxReload();
  $('ammo').style.opacity = 0.45;
  me.reloadTimer = setTimeout(() => {
    const need = W.mag - mag.a, take = Math.min(need, mag.r);
    mag.a += take; mag.r -= take; me.reloading = false;
    $('ammo').style.opacity = 1; updateAmmoHUD();
  }, W.reloadMs);
}

function cancelReload() {
  if (!me.reloading) return;
  clearTimeout(me.reloadTimer); me.reloading = false; $('ammo').style.opacity = 1;
}

function switchWeapon(i) {
  if (gameMode === 'gun' && running) return;   // gun game: your kills pick your weapon
  if (i === me.weapon || !WEAPONS[i] || me.dead) return;
  cancelReload();
  me.weapon = i; zoomed = false;
  blip(650, .06, 'triangle', .05, 200);
  if (myAvatar) { const gs = WEAPONS[i].gunScale; myAvatar.gun.scale.set(gs[0], gs[1], gs[2]); }
  setVMWeapon();
  updateAmmoHUD();
}

/* ---------------- grenades ---------------- */
const NADE_FUSE = 2000, NADE_RADIUS = 6.5, NADE_DMG = 95;
const nadeGeo = new THREE.SphereGeometry(0.14, 8, 6);
const nadeMat = new THREE.MeshLambertMaterial({ color: 0x3d4a3d });
const nades = [], booms = [];
let shake = 0;

function throwNade() {
  if (me.dead || me.nades <= 0 || !running || matchOver) return;
  me.nades--; updateNadeHUD();
  const o = new THREE.Vector3(me.pos.x, me.pos.y + EYE - 0.1, me.pos.z);
  const v = viewDir().multiplyScalar(16).add(new THREE.Vector3(0, 3.5, 0));
  spawnNade(o, v, true);
  sendToHost({ t:'nade', o:[+o.x.toFixed(2),+o.y.toFixed(2),+o.z.toFixed(2)],
                          v:[+v.x.toFixed(2),+v.y.toFixed(2),+v.z.toFixed(2)] });
  blip(320, .09, 'triangle', .05, 150);
}
function spawnNade(o, v, mine) {
  const mesh = new THREE.Mesh(nadeGeo, nadeMat);
  mesh.position.copy(o); scene.add(mesh);
  nades.push({ p: o.clone(), v: v.clone(), t: performance.now() + NADE_FUSE, mesh, mine });
}
function updateNades(dt, now) {
  for (let i = nades.length - 1; i >= 0; i--) {
    const n = nades[i];
    n.v.y += (features.lowg ? -8 : GRAVITY) * 0.65 * dt;
    n.p.addScaledVector(n.v, dt);
    const nfy = groundYAt(n.p.x, n.p.z, n.p.y) + 0.14;
    if (n.p.y < nfy) {
      n.p.y = nfy;
      n.v.y = Math.abs(n.v.y) > 1.2 ? -n.v.y * 0.45 : 0;
      n.v.x *= 0.78; n.v.z *= 0.78;
    }
    for (const c of colliders) {
      if (n.p.x > c.min.x-0.14 && n.p.x < c.max.x+0.14 && n.p.z > c.min.z-0.14 && n.p.z < c.max.z+0.14 &&
          n.p.y > c.min.y-0.14 && n.p.y < c.max.y+0.14) {
        const pen = [
          { d: n.p.x - (c.min.x-0.14), ax:'x', s:-1 }, { d: (c.max.x+0.14) - n.p.x, ax:'x', s:1 },
          { d: n.p.y - (c.min.y-0.14), ax:'y', s:-1 }, { d: (c.max.y+0.14) - n.p.y, ax:'y', s:1 },
          { d: n.p.z - (c.min.z-0.14), ax:'z', s:-1 }, { d: (c.max.z+0.14) - n.p.z, ax:'z', s:1 },
        ].sort((a,b) => a.d - b.d)[0];
        n.p[pen.ax] += pen.d * pen.s;
        n.v[pen.ax] = -n.v[pen.ax] * 0.45;
      }
    }
    n.mesh.position.copy(n.p);
    if (now >= n.t) { explode(n); nades.splice(i, 1); }
  }
  for (let i = booms.length - 1; i >= 0; i--) {
    const b = booms[i]; b.t -= dt;
    const k = 1 - b.t / 0.4;
    b.mesh.scale.setScalar(0.5 + k * NADE_RADIUS * 0.9);
    b.mesh.material.opacity = Math.max(0, 0.8 * (1 - k));
    if (b.t <= 0) { scene.remove(b.mesh); b.mesh.material.dispose(); booms.splice(i, 1); }
  }
}
const _losRay = new THREE.Raycaster();
function blastLOS(from, to) {
  const d = to.clone().sub(from), dist = d.length() || 0.001;
  _losRay.set(from, d.normalize()); _losRay.far = dist;
  return _losRay.intersectObjects(obstacles, false).length === 0;
}
function explode(n) {
  scene.remove(n.mesh);
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xffb36b, transparent: true, opacity: 0.8 }));
  mesh.position.copy(n.p); scene.add(mesh);
  booms.push({ mesh, t: 0.4 });
  burst(n.p.clone().add(new THREE.Vector3(0, 0.3, 0)), 0xff9a5a, 14, 8, 0.8, 6);
  blip(70, .5, 'sawtooth', .22, -40); noiseBurst(0.55, 0.26, 500);
  const dCam = camera.position.distanceTo(n.p);
  if (dCam < 14) shake = Math.max(shake, 0.5 * (1 - dCam / 14));
  if (!n.mine) return;
  // thrower computes blast damage (same trust model as bullets)
  const cands = [{ id: myId, p: me.pos, dead: me.dead }];
  for (const id in players) cands.push({ id, p: players[id].cur.p, dead: players[id].dead });
  for (const c of cands) {
    if (c.dead || sameTeam(myId, c.id)) continue;
    const chest = c.p.clone().add(new THREE.Vector3(0, 1.0, 0));
    const d = chest.distanceTo(n.p);
    if (d < NADE_RADIUS && blastLOS(n.p, chest)) {
      const dmg = Math.round(NADE_DMG * (1 - d / NADE_RADIUS));
      if (dmg > 0) sendToHost({ t:'hit', target: c.id, dmg });
    }
  }
}
function updateNadeHUD() { $('nadeTag').textContent = '💣 ' + me.nades; }

/* ---------------- rockets ---------------- */
const ROCKET_SPEED = 30, ROCKET_RADIUS = 5.5, ROCKET_DMG = 105;
const rockets = [];
const rokGeo = new THREE.BoxGeometry(0.18, 0.18, 0.55);
const rokMat = new THREE.MeshLambertMaterial({ color: 0x565d68, emissive: 0x8a3311, emissiveIntensity: 0.55 });
function spawnRocket(o, v, mine, owner) {
  const mesh = new THREE.Mesh(rokGeo, rokMat);
  mesh.position.copy(o); mesh.lookAt(o.clone().add(v));
  scene.add(mesh);
  rockets.push({ p: o.clone(), v: v.clone(), mesh, mine, owner, life: 4, trailAcc: 0 });
  blip(230, .3, 'sawtooth', .09, 160);
}
function rocketBoom(r) {
  scene.remove(r.mesh);
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xffa36b, transparent: true, opacity: 0.85 }));
  mesh.position.copy(r.p); scene.add(mesh);
  booms.push({ mesh, t: 0.4 });
  burst(r.p.clone(), 0xff9a5a, 14, 8, 0.8, 6);
  blip(65, .5, 'sawtooth', .22, -40); noiseBurst(0.5, 0.24, 450);
  const dCam = camera.position.distanceTo(r.p);
  if (dCam < 16) shake = Math.max(shake, 0.5 * (1 - dCam / 16));
  if (!r.mine) return;
  // shooter computes splash damage (same trust model as grenades); can rocket-jump yourself
  const cands = [{ id: myId, p: me.pos, dead: me.dead }];
  for (const id in players) cands.push({ id, p: players[id].cur.p, dead: players[id].dead });
  for (const c of cands) {
    if (c.dead || sameTeam(myId, c.id)) continue;
    const chest = c.p.clone().add(new THREE.Vector3(0, 1.0, 0));
    const d = chest.distanceTo(r.p);
    if (d < ROCKET_RADIUS && blastLOS(r.p, chest)) {
      const dmg = Math.round(ROCKET_DMG * (1 - (d / ROCKET_RADIUS) * 0.75));
      if (dmg > 0) sendToHost({ t:'hit', target: c.id, dmg });
    }
  }
}
function updateRockets(dt) {
  for (let i = rockets.length - 1; i >= 0; i--) {
    const r = rockets[i];
    r.life -= dt;
    r.p.addScaledVector(r.v, dt);
    r.mesh.position.copy(r.p);
    r.trailAcc += dt;
    if (r.trailAcc > 0.045 && parts.length < 70) { r.trailAcc = 0; burst(r.p, 0xffc07b, 1, 0.6, 0.3, 0.5); }
    let hit = r.life <= 0 || r.p.y <= groundYAt(r.p.x, r.p.z, r.p.y) + 0.12;
    if (!hit) for (const c of colliders) {
      if (r.p.x > c.min.x && r.p.x < c.max.x && r.p.y > c.min.y && r.p.y < c.max.y &&
          r.p.z > c.min.z && r.p.z < c.max.z) { hit = true; break; }
    }
    if (!hit) {   // direct body hit (never the shooter)
      if (r.owner !== myId && !me.dead &&
          me.pos.distanceTo(r.p) < 1.1) hit = true;
      if (!hit) for (const id in players) {
        const pl = players[id];
        if (id === r.owner || pl.dead) continue;
        if (pl.cur.p.clone().add(new THREE.Vector3(0,1,0)).distanceTo(r.p) < 1.1) { hit = true; break; }
      }
    }
    if (hit) { rocketBoom(r); rockets.splice(i, 1); }
  }
}

/* ---------------- active-effect HUD ---------------- */
let fxTagAcc = 0;
function updateFxTag(dt) {
  fxTagAcc += dt; if (fxTagAcc < 0.25) return;
  fxTagAcc = 0;
  const now = performance.now(), bits = [];
  if (me.shieldUntil > now) bits.push('🛡 ' + Math.ceil((me.shieldUntil - now)/1000) + 's');
  if (me.speedUntil  > now) bits.push('⚡ ' + Math.ceil((me.speedUntil  - now)/1000) + 's');
  $('fxTag').textContent = bits.join('   ');
}

let hitmarkT = null;
function showHitmark() {
  $('hitmark').style.opacity = 1;
  clearTimeout(hitmarkT);
  hitmarkT = setTimeout(() => $('hitmark').style.opacity = 0, 120);
}

/* ---------------- HUD ---------------- */
function updateAmmoHUD() {
  const mag = me.mags[me.weapon];
  $('ammo').innerHTML = features.ammo ? '∞' : `${mag.a} <small>/ ${mag.r}</small>`;
  $('wpnBar').innerHTML = WEAPONS.map((w,i) =>
    `<div class="wslot${i===me.weapon?' act':''}">${i+1}&nbsp;${w.name}</div>`).join('');
}
function updateHpHUD() {
  $('hpFill').style.width = Math.max(0,me.hp) + '%';
  $('hpFill').style.background = me.hp > 50 ? 'linear-gradient(90deg,#27ae60,#6fd36f)'
                        : me.hp > 25 ? 'linear-gradient(90deg,#e67e22,#f1c40f)'
                                     : 'linear-gradient(90deg,#c0392b,#e74c3c)';
  $('hpTxt').textContent = 'HP ' + Math.max(0,me.hp);
}
function flashDamage() {
  const v = $('dmgVignette');
  v.style.boxShadow = 'inset 0 0 120px 40px #ff0000aa';
  setTimeout(() => v.style.boxShadow = 'inset 0 0 120px 40px #ff000000', 220);
  sfxHurt();
}
function feed(killer, victim) {
  const d = document.createElement('div');
  d.className = 'feedItem';
  d.innerHTML = `<span class="k">${esc(killer)}</span> ☠ <span class="d">${esc(victim)}</span>`;
  $('feed').prepend(d);
  setTimeout(() => d.remove(), 5500);
}
function centerMsg(txt, ms=2500) {
  $('msgCenter').textContent = txt;
  if (ms) setTimeout(() => { if ($('msgCenter').textContent===txt) $('msgCenter').textContent=''; }, ms);
}
function esc(s){ const d=document.createElement('div'); d.textContent=s; return d.innerHTML; }

/* ---------------- kill streaks ---------------- */
let streakT = null;
function showStreak(txt) {
  const el = $('streakTag');
  el.textContent = txt; el.style.opacity = 1;
  clearTimeout(streakT);
  streakT = setTimeout(() => el.style.opacity = 0, 2600);
}
function onStreak(id, n) {
  const names = { 3:'KILLING SPREE', 5:'RAMPAGE', 7:'UNSTOPPABLE' };
  showStreak(`⚡ ${nameOf(id)} — ${names[n] || 'GODLIKE'} (${n})`);
  if (id === myId) {
    blip(700,.12,'triangle',.09,300); setTimeout(() => blip(950,.18,'triangle',.09,350), 130);
    centerMsg('+25 HP streak bonus', 1600);
  } else blip(500,.15,'triangle',.06,200);
}
function onEnded(id, by) {
  showStreak(`✖ ${nameOf(by)} ended ${nameOf(id)}'s streak`);
  blip(260,.25,'sawtooth',.07,-120);
}

/* ---------------- radar ---------------- */
let radarCtx = null, radarAcc = 1;
function updateRadar(dt) {
  radarAcc += dt; if (radarAcc < 0.12) return;
  radarAcc = 0;
  const cv = $('radar');
  if (!radarCtx) radarCtx = cv.getContext('2d');
  const g = radarCtx, S = cv.width, C = S / 2, RNG = Math.max(40, mapSize * 0.45);
  g.clearRect(0, 0, S, S);
  g.globalAlpha = 0.72; g.fillStyle = '#0a101a';
  g.beginPath(); g.arc(C, C, C - 1, 0, 7); g.fill();
  g.globalAlpha = 1;
  g.strokeStyle = '#31425e'; g.lineWidth = 1.5;
  g.beginPath(); g.arc(C, C, C - 1, 0, 7); g.stroke();
  g.strokeStyle = '#1e2a40'; g.lineWidth = 1;
  g.beginPath(); g.arc(C, C, (C - 1) * 0.5, 0, 7); g.stroke();
  const sin = Math.sin(me.yaw), cos = Math.cos(me.yaw), mx = C - 5;
  const put = (wx, wz, color, r, square) => {
    const dx = wx - me.pos.x, dz = wz - me.pos.z;
    let sx = C + (dx * cos - dz * sin) / RNG * mx;   // right component
    let sy = C + (dx * sin + dz * cos) / RNG * mx;   // -forward component
    const ox = sx - C, oy = sy - C, d = Math.hypot(ox, oy);
    if (d > mx) { sx = C + ox / d * mx; sy = C + oy / d * mx; }
    g.fillStyle = color;
    if (square) g.fillRect(sx - r, sy - r, r * 2, r * 2);
    else { g.beginPath(); g.arc(sx, sy, r, 0, 7); g.fill(); }
  };
  for (const v of vehicles) put(v.pos.x, v.pos.z, '#6f7d93', 2.6, true);
  for (const mt of meteors) put(mt.x, mt.z, '#ff8a4a', 3.4);
  for (const id in players) {
    const pl = players[id];
    if (pl.dead) continue;
    put(pl.cur.p.x, pl.cur.p.z, sameTeam(myId, id) ? '#6fd3ff' : '#ff5f4f', 3);
  }
  g.fillStyle = '#eaf2ff';   // self: arrow pointing the way I face
  g.beginPath(); g.moveTo(C, C - 5.5); g.lineTo(C - 3.8, C + 4); g.lineTo(C + 3.8, C + 4); g.closePath(); g.fill();
}

function nameOf(id) { return SPECIAL_NAMES[id] || (id===myId ? myName : (players[id] ? players[id].name : '???')); }
function refreshBoard() {
  const rows = [];
  rows.push({ n:myName+' (you)', k:me.kills, d:me.deaths, c: me.team ? TEAM_COLORS[me.team] : myColor });
  for (const id in players) rows.push({ n:players[id].name, k:players[id].kills, d:players[id].deaths, c:players[id].color });
  rows.sort((a,b)=>b.k-a.k);
  $('boardBody').innerHTML = rows.map(r =>
    `<tr><td style="color:${r.c}">${esc(r.n)}</td><td>${r.k}</td><td>${r.d}</td></tr>`).join('');
  $('pCount').textContent = rows.length;
  if (!running) return;
  if (gameMode === 'team') {
    $('matchTag').innerHTML =
      `<span style="color:#ff8a8a">RED ${teamKillsTotal('R')}</span>&nbsp;·&nbsp;` +
      `<span style="color:#7db8ff">${teamKillsTotal('B')} BLUE</span>&nbsp; first to ${killLimit}`;
  } else if (gameMode === 'gun') {
    setGunLevel();
    const top = rows[0];
    $('matchTag').textContent = `GUN GAME — your weapon ${gunLevelOf(me.kills)+1}/${GUN_ORDER.length}` +
      (top && top.k > 0 ? ` · ${top.n.replace(' (you)','')} is on ${gunLevelOf(top.k)+1}` : '');
  } else {
    const top = rows[0];
    $('matchTag').textContent = `first to ${killLimit} kills` + (top && top.k > 0 ? ` — ${top.n.replace(' (you)','')} leads with ${top.k}` : '');
  }
}

/* ---------------- remote players ---------------- */
let myAvatar = null;

function addPlayer(id, name, color, p, team) {
  if (players[id]) return;
  if (team) color = TEAM_COLORS[team];
  players[id] = {
    name, color, team: team || null, hp: 100, kills: 0, deaths: 0, streak: 0, dead: false,
    av: makeAvatar(id, name, color),
    cur: { p: new THREE.Vector3(...(p||[0,0,0])), ry: 0 },
    tgt: { p: new THREE.Vector3(...(p||[0,0,0])), ry: 0 },
    w: 0, lastW: -1, veh: -1, vyaw: 0,
    bot: id.startsWith('BOT'),
  };
  players[id].av.group.position.copy(players[id].cur.p);
  refreshBoard();
}
function removePlayer(id) {
  const pl = players[id]; if (!pl) return;
  for (const v of vehicles) if (v.driver === id) v.driver = null; // free their ride
  removeAvatar(pl.av); delete players[id]; refreshBoard();
}
function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI*2;
  while (d < -Math.PI) d += Math.PI*2;
  return a + d*t;
}
function updateRemotes(dt) {
  const t = 1 - Math.exp(-dt*13);
  const now = performance.now();
  for (const id in players) {
    const pl = players[id];
    pl.av.bubble.visible = (pl.shieldUntil || 0) > now;
    pl.cur.p.lerp(pl.tgt.p, t);
    pl.cur.ry = lerpAngle(pl.cur.ry, pl.tgt.ry, t);
    if (pl.veh >= 0 && vehicles[pl.veh]) {
      // riding: vehicle follows the driver's synced position; avatar sits in it
      const v = vehicles[pl.veh];
      v.driver = id;
      v.pos.set(pl.cur.p.x, pl.cur.p.y, pl.cur.p.z);
      v.yaw = lerpAngle(v.yaw, pl.vyaw || 0, t);
      pl.av.group.position.set(pl.cur.p.x, pl.cur.p.y + (v.kind === 'bike' ? 0.95 : 0.62), pl.cur.p.z);
      pl.av.group.rotation.y = v.yaw;
      animatePose(pl.av, 0, 0, 'seat');
    } else {
      pl.av.group.position.copy(pl.cur.p);
      pl.av.group.rotation.y = pl.cur.ry;
      if (ropes.length && ropeNear(pl.cur.p.x, pl.cur.p.y, pl.cur.p.z) >= 0) {
        animatePose(pl.av, 0, 0, 'hang');
      } else if (features.fly && pl.cur.p.y > 2.6) {
        animatePose(pl.av, 0, 0, 'fly');
      } else {
        // walk cycle from horizontal speed
        const dx = pl.cur.p.x - (pl.lastPX ?? pl.cur.p.x);
        const dz = pl.cur.p.z - (pl.lastPZ ?? pl.cur.p.z);
        const spd = Math.hypot(dx, dz) / Math.max(dt, 0.001);
        pl.animAmp = (pl.animAmp || 0) + (Math.min(0.62, spd * 0.085) - (pl.animAmp || 0)) * Math.min(1, dt*8);
        pl.animPh = (pl.animPh || 0) + dt * Math.min(11, 2 + spd * 1.1);
        animatePose(pl.av, pl.animPh, pl.animAmp);
      }
    }
    pl.lastPX = pl.cur.p.x; pl.lastPZ = pl.cur.p.z;
    pl.av.group.visible = !pl.dead;
    if (pl.w !== pl.lastW) {
      const gs = (WEAPONS[pl.w] || WEAPONS[0]).gunScale;
      pl.av.gun.scale.set(gs[0], gs[1], gs[2]); pl.lastW = pl.w;
    }
  }
}

/* ===========================================================
   VOICE CHAT  (PeerJS media calls, full mesh)
   The newcomer initiates calls to everyone already in the room.
   A player without a mic answers listen-only, and announces
   'vnone' so mic-owners call them instead.
   =========================================================== */
let localStream = null, micOn = true;
const vOut = {};   // calls I initiated: peerId -> {call, el}
const vIn  = {};   // calls I answered:  peerId -> {call, el}

function setMicHUD(state) {
  const el = $('micTag');
  if (state === 'on')          { el.textContent = '🎤 voice on — M to mute';        el.style.color = '#8fd3a0'; }
  else if (state === 'muted')  { el.textContent = '🎤 muted — M to unmute';         el.style.color = '#ffb454'; }
  else if (state === 'blocked'){ el.textContent = '🎤 no mic — listening only';     el.style.color = '#ff8a7a'; }
  else                         { el.textContent = '🔇 voice chat off';              el.style.color = '#64748d'; }
}
function toggleMic() {
  if (!localStream) return;
  micOn = !micOn;
  localStream.getAudioTracks().forEach(t => t.enabled = micOn);
  setMicHUD(micOn ? 'on' : 'muted');
}
function vAttach(store, pid, call) {
  if (store[pid]) { try { store[pid].call.close(); } catch(e){} if (store[pid].el) store[pid].el.remove(); }
  const rec = { call, el: null };
  store[pid] = rec;
  call.on('stream', s => {
    const a = document.createElement('audio');
    a.srcObject = s; a.autoplay = true; document.body.appendChild(a);
    rec.el = a;
  });
  const bye = () => { if (rec.el) rec.el.remove(); if (store[pid] === rec) delete store[pid]; };
  call.on('close', bye); call.on('error', bye);
}
function voiceCall(pid) {
  if (!peer || !localStream || !pid || pid.startsWith('BOT') || pid === myId || vOut[pid] || vIn[pid]) return;
  try { vAttach(vOut, pid, peer.call(pid, localStream)); } catch(e){}
}
function voiceIncoming(call) {
  const pid = call.peer;
  if (vOut[pid] && myId < pid) { try { call.close(); } catch(e){} return; } // dedupe: lower id keeps its own call
  if (vOut[pid]) { try { vOut[pid].call.close(); } catch(e){} if (vOut[pid].el) vOut[pid].el.remove(); delete vOut[pid]; }
  call.answer(localStream || undefined);
  vAttach(vIn, pid, call);
}
function voiceDrop(pid) {
  for (const store of [vOut, vIn])
    if (store[pid]) { try { store[pid].call.close(); } catch(e){} if (store[pid].el) store[pid].el.remove(); delete store[pid]; }
}
async function initVoice() {
  if (!$('voiceChk').checked) { setMicHUD('off'); return; }
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    localStream.getAudioTracks().forEach(t => t.enabled = micOn);
    setMicHUD(micOn ? 'on' : 'muted');
  } catch(e) { localStream = null; setMicHUD('blocked'); }
  if (localStream) { for (const id in players) voiceCall(id); }  // call everyone already here
  else sendToHost({ t:'vnone' });                                 // ask mic-owners to call me
}

/* ===========================================================
   NETWORKING  (PeerJS)
   Host = authority: relays states, applies damage, respawns.
   =========================================================== */
function sendToHost(msg) {
  if (isHost) hostHandle(myId, msg);
  else if (hostConn && hostConn.open) hostConn.send(msg);
}
function hostBroadcast(msg, exceptId=null) {
  for (const pid in conns) if (pid !== exceptId && conns[pid].open) conns[pid].send(msg);
}

/* ------- host side ------- */
function hostHandle(fromId, m) {
  switch (m.t) {
    case 'st': {
      const pl = players[fromId]; if (!pl) return;
      pl.tgt.p.set(m.p[0], m.p[1], m.p[2]); pl.tgt.ry = m.ry; pl.w = m.w || 0;
      pl.veh = (m.v === undefined) ? -1 : m.v; pl.vyaw = m.vy || 0;
      break;
    }
    case 'venter': {
      const v = vehicles[m.v];
      if (!v || v.driver != null || me.veh === m.v) return;
      hostBroadcast({ t:'vdrv', v: m.v, id: fromId });
      onVDrv(m.v, fromId);
      break;
    }
    case 'vexit':
      hostBroadcast({ t:'vex', v: m.v, id: fromId, p: m.p, vp: m.vp });
      onVExit(m.v, fromId, m.p, m.vp);
      break;
    case 'fell': {
      const rec = fromId === myId ? me : players[fromId];
      if (rec && !rec.dead) hostKill(fromId, '$VOID');
      break;
    }
    case 'zap': {   // rode into a light wall
      const rec = fromId === myId ? me : players[fromId];
      if (rec && !rec.dead)
        hostKill(fromId, (m.by && (m.by === myId || players[m.by])) ? m.by : '$TRAIL');
      break;
    }
    case 'portal': {
      const now = performance.now();
      if (now < portalCd || matchOver) return;
      portalCd = now + 12000;   // settle time after arriving on the new map
      let next = Math.floor(Math.random() * MAPS.length);
      if (next === mapIdx) next = (next + 1) % MAPS.length;
      hostSwapMap(next);
      break;
    }
    case 'shoot':
      if (fromId !== myId) drawRemoteShot(m);
      hostBroadcast({ ...m, id: fromId }, fromId);
      break;
    case 'hit': applyHit(fromId, m.target, m.dmg); break;
    case 'nade':
      if (fromId !== myId) spawnNade(new THREE.Vector3(...m.o), new THREE.Vector3(...m.v), false);
      hostBroadcast({ ...m, id: fromId }, fromId);
      break;
    case 'rok':
      if (fromId !== myId) spawnRocket(new THREE.Vector3(...m.o), new THREE.Vector3(...m.v), false, fromId);
      hostBroadcast({ ...m, id: fromId }, fromId);
      break;
    case 'take': {
      const st = pickupState[m.idx]; if (!st || !st.active) return;
      st.respawnAt = performance.now() + PICKUP_RESPAWN_MS;
      const type = MAPS[mapIdx].pickups[m.idx][3];
      if (type === 'H') {
        const rec = fromId === myId ? me : players[fromId];
        if (rec && !rec.dead) {
          rec.hp = Math.min(100, rec.hp + 50);
          hostBroadcast({ t:'hp', id: fromId, hp: rec.hp, by: 0 });
          if (fromId === myId) updateHpHUD();
        }
      }
      hostBroadcast({ t:'pick', idx: m.idx, by: fromId });
      onPick(m.idx, fromId);
      break;
    }
    case 'vnone':
      hostBroadcast({ t:'vnone', id: fromId }, fromId);
      if (fromId !== myId) voiceCall(fromId);
      break;
  }
}

function applyHit(byId, targetId, dmg) {
  dmg = Math.min(Math.max(dmg|0, 0), MAX_HIT_DMG);
  if (sameTeam(byId, targetId)) return;
  const shUntil = targetId === myId ? me.shieldUntil : (players[targetId] && players[targetId].shieldUntil) || 0;
  if (shUntil > performance.now()) dmg = Math.ceil(dmg * 0.5);
  const isMe = targetId === myId;
  const rec = isMe ? me : players[targetId];
  if (!rec || rec.dead) return;
  rec.hp -= dmg;
  hostBroadcast({ t:'hp', id: targetId, hp: rec.hp, by: byId });
  if (isMe) { flashDamage(); updateHpHUD(); }
  if (rec.hp <= 0) hostKill(targetId, byId);
}

function hostKill(victimId, killerId) {
  const vRec = victimId === myId ? me : players[victimId];
  const kRec = killerId === myId ? me : players[killerId];
  vRec.dead = true; vRec.deaths++;
  if (kRec && kRec !== vRec) {
    kRec.kills++;
    kRec.streak = (kRec.streak || 0) + 1;
    const n = kRec.streak;
    if (n === 3 || n === 5 || n === 7 || (n >= 10 && n % 5 === 0)) {
      hostBroadcast({ t:'strk', id: killerId, n });
      onStreak(killerId, n);
      if (!kRec.dead) {   // streak bonus: +25 HP
        kRec.hp = Math.min(100, kRec.hp + 25);
        hostBroadcast({ t:'hp', id: killerId, hp: kRec.hp, by: 0 });
        if (killerId === myId) updateHpHUD();
      }
    }
  }
  if ((vRec.streak || 0) >= 3) {
    hostBroadcast({ t:'ended', id: victimId, by: killerId });
    onEnded(victimId, killerId);
  }
  vRec.streak = 0;
  hostBroadcast({ t:'die', id: victimId, by: killerId });
  onDie(victimId, killerId);
  broadcastScores();
  checkWin();
  setTimeout(() => {
    const p = mapSpawns()[Math.floor(Math.random()*mapSpawns().length)];
    hostBroadcast({ t:'spawn', id: victimId, p });
    onSpawn(victimId, p);
  }, RESPAWN_MS);
}

function assignTeam() {
  let r = me.team === 'R' ? 1 : 0, b = me.team === 'B' ? 1 : 0;
  for (const id in players) { if (players[id].team === 'R') r++; if (players[id].team === 'B') b++; }
  return r <= b ? 'R' : 'B';
}
function teamKillsTotal(t) {
  let k = me.team === t ? me.kills : 0;
  for (const id in players) if (players[id].team === t) k += players[id].kills;
  return k;
}
function checkWin() {
  if (!isHost || matchOver) return;
  let label = null;
  if (gameMode === 'team') {
    if (teamKillsTotal('R') >= killLimit) label = TEAM_NAMES.R;
    else if (teamKillsTotal('B') >= killLimit) label = TEAM_NAMES.B;
  } else {
    if (me.kills >= killLimit) label = myName;
    for (const id in players) if (players[id].kills >= killLimit) label = players[id].name;
  }
  if (label) {
    hostBroadcast({ t:'win', label });
    onWin(label);
    setTimeout(hostResetMatch, 6500);
  }
}
function hostResetMatch() {
  const spawns = {}; let i = 0;
  const SP = mapSpawns();
  spawns[myId] = SP[i++ % SP.length];
  for (const id in players) spawns[id] = SP[i++ % SP.length];
  hostBroadcast({ t:'reset', spawns });
  onReset(spawns);
  broadcastScores();
}
const stats = Object.assign({ games: 0, wins: 0, kills: 0, deaths: 0 },
  (() => { try { return JSON.parse(localStorage.getItem('as3d_stats')) || {}; } catch(e) { return {}; } })());
function saveStats() {
  try { localStorage.setItem('as3d_stats', JSON.stringify(stats)); } catch(e){}
  $('statLine').textContent = stats.games
    ? `career: ${stats.games} match${stats.games===1?'':'es'} · ${stats.wins} won · ${stats.kills} kills / ${stats.deaths} deaths`
    : '';
}
function onWin(label) {
  matchOver = true; mouseDown = false; zoomed = false;
  stats.games++; stats.kills += me.kills; stats.deaths += me.deaths;
  if (label === myName || (me.team && label === TEAM_NAMES[me.team])) stats.wins++;
  saveStats();
  $('winTxt').textContent = label + ' WINS!';
  $('winScreen').style.display = 'flex';
  $('deadScreen').style.display = 'none';
  blip(660,.18,'triangle',.1,200); setTimeout(()=>blip(880,.25,'triangle',.1,300), 180);
}
function onReset(spawns) {
  matchOver = false;
  $('winScreen').style.display = 'none';
  me.kills = 0; me.deaths = 0; me.streak = 0;
  for (const v of vehicles) v.driver = null;
  for (const id in players) { players[id].kills = 0; players[id].deaths = 0; players[id].streak = 0; players[id].veh = -1; }
  for (const id in spawns) onSpawn(id, spawns[id]);
  refreshBoard();
  centerMsg('New match — first to ' + killLimit + ' kills!', 3000);
}

function broadcastScores() {
  const sc = { [myId]: [me.kills, me.deaths] };
  for (const id in players) sc[id] = [players[id].kills, players[id].deaths];
  hostBroadcast({ t:'score', sc });
  refreshBoard();
}

function hostStart() {
  isHost = true;
  gameMode = selectedMode;
  killLimit = gameMode === 'gun' ? GUN_ORDER.length * 2 : selectedLimit;
  me.team = gameMode === 'team' ? 'R' : null;
  tryHostWithCode(0);
}
function genCode() { return String(Math.floor(10000 + Math.random()*90000)); }
function tryHostWithCode(attempt) {
  if (attempt > 3) { menuFail('Could not reserve a room. Check your internet and retry.'); return; }
  roomCode = genCode();
  peer = new Peer(ROOM_PREFIX + roomCode, { debug: 1 });
  peer.on('open', id => {
    myId = id; loadMap(selectedMap);
    me.pos.set(...MAPS[selectedMap].spawns[0]);
    enterGame();
  });
  peer.on('error', err => {
    if (err.type === 'unavailable-id') { peer.destroy(); tryHostWithCode(attempt+1); }
    else if (!running) menuFail('Network error: ' + err.type);
  });
  peer.on('call', voiceIncoming);
  peer.on('connection', conn => {
    conn.on('open', () => {
      conn.on('data', m => {
        if (m && m.t === 'join') {
          conns[conn.peer] = conn;
          const spawn = mapSpawns()[(Object.keys(players).length+1) % mapSpawns().length];
          const team = gameMode === 'team' ? assignTeam() : null;
          addPlayer(conn.peer, String(m.name).slice(0,12) || 'Player', m.color, spawn, team);
          players[conn.peer].tgt.p.set(...spawn);
          // current world snapshot for the newcomer
          const snapshot = { [myId]: { name: myName, color: myColor, team: me.team, p: [me.pos.x,me.pos.y,me.pos.z] } };
          for (const id in players) if (id !== conn.peer)
            snapshot[id] = { name: players[id].name, color: players[id].color, team: players[id].team,
                             p: [players[id].cur.p.x, players[id].cur.p.y, players[id].cur.p.z] };
          conn.send({ t:'welcome', gv: GAME_VER, you: conn.peer, spawn, players: snapshot,
                      map: mapIdx, mode: gameMode, limit: killLimit, team,
                      pk: pickupState.map(s => s.active ? 1 : 0),
                      vh: vehicles.map(v => [+v.pos.x.toFixed(1), +v.pos.z.toFixed(1), +v.yaw.toFixed(2), v.driver, +v.pos.y.toFixed(1)]),
                      ft: [features.fly, features.cannon, features.meteor, features.lowg, features.ammo, features.heads],
                      op: [opts.bikeSpeed, opts.trailLife] });
          hostBroadcast({ t:'padd', id: conn.peer, name: players[conn.peer].name, color: m.color, p: spawn, team }, conn.peer);
          broadcastScores(); centerMsg(players[conn.peer].name + ' joined');
        } else hostHandle(conn.peer, m);
      });
      conn.on('close', () => {
        delete conns[conn.peer]; voiceDrop(conn.peer);
        if (players[conn.peer]) { centerMsg(players[conn.peer].name + ' left'); removePlayer(conn.peer); }
        hostBroadcast({ t:'prem', id: conn.peer });
      });
    });
  });
}

/* ------- client side ------- */
function clientStart(code) {
  isHost = false;
  peer = new Peer({ debug: 1 });
  let joined = false;
  peer.on('call', voiceIncoming);
  peer.on('open', () => {
    hostConn = peer.connect(ROOM_PREFIX + code, { reliable: true });
    const failT = setTimeout(() => { if (!joined) menuFail('Room ' + code + ' not found.'); }, 8000);
    hostConn.on('open', () => hostConn.send({ t:'join', name: myName, color: myColor }));
    hostConn.on('data', m => {
      if (m.t === 'welcome' && !joined) {
        if (m.gv !== undefined && m.gv !== GAME_VER) {
          clearTimeout(failT);
          menuFail('Game version mismatch — press Ctrl+F5 to update, then rejoin.');
          return;
        }
        joined = true; clearTimeout(failT);
        myId = m.you; roomCode = code;
        gameMode = m.mode || 'ffa'; killLimit = m.limit || 20; me.team = m.team || null;
        if (m.ft) features = { fly: m.ft[0]||0, cannon: m.ft[1]||0, meteor: m.ft[2]||0,
                               lowg: m.ft[3]||0, ammo: m.ft[4]||0, heads: m.ft[5]||0 };
        if (m.op) { opts.bikeSpeed = m.op[0] || 1; opts.trailLife = m.op[1] || 9; }
        loadMap(m.map || 0);
        if (m.pk) m.pk.forEach((a, i) => { if (pickupState[i]) pickupState[i].active = !!a; });
        me.pos.set(...m.spawn);
        for (const id in m.players) addPlayer(id, m.players[id].name, m.players[id].color, m.players[id].p, m.players[id].team);
        if (m.vh) m.vh.forEach((d, i) => {
          const v = vehicles[i]; if (!v) return;
          v.pos.set(d[0], d[4] || 0, d[1]); v.yaw = d[2]; v.driver = d[3] || null;
          if (v.driver && players[v.driver]) players[v.driver].veh = i;
        });
        enterGame();
      } else clientHandle(m);
    });
    hostConn.on('close', () => {
      if (running) { centerMsg('Host left — room closed. Press F5 for menu.', 0); running = false; document.exitPointerLock(); }
      else menuFail('Could not join room ' + code + '.');
    });
  });
  peer.on('error', err => {
    if (err.type === 'peer-unavailable') menuFail('Room ' + code + ' not found.');
    else if (!running) menuFail('Network error: ' + err.type);
  });
}

function clientHandle(m) {
  switch (m.t) {
    case 'snap':
      for (const id in m.s) {
        if (id === myId) continue;
        const pl = players[id]; if (!pl) continue;
        pl.tgt.p.set(m.s[id][0], m.s[id][1], m.s[id][2]); pl.tgt.ry = m.s[id][3]; pl.w = m.s[id][4] || 0;
        pl.veh = (m.s[id][5] === undefined) ? -1 : m.s[id][5]; pl.vyaw = m.s[id][6] || 0;
      }
      break;
    case 'vdrv': onVDrv(m.v, m.id); break;
    case 'vex':  onVExit(m.v, m.id, m.p, m.vp); break;
    case 'cshot': cannonShot(m.c, m.e); break;
    case 'met':   spawnMeteor(m.x, m.z); break;
    case 'strk':  onStreak(m.id, m.n); break;
    case 'ended': onEnded(m.id, m.by); break;
    case 'map':   onMapSwap(m.i, m.spawns); break;
    case 'opts':  opts.bikeSpeed = m.o[0]; opts.trailLife = m.o[1];
                  centerMsg('⚙ Host set bike speed ' + m.o[0] + 'x, trail ' + m.o[1] + 's', 1800);
                  if (gmOpen) updateMenuSel(); break;
    case 'padd': addPlayer(m.id, m.name, m.color, m.p, m.team); centerMsg(m.name + ' joined'); break;
    case 'win': onWin(m.label); break;
    case 'reset': onReset(m.spawns); break;
    case 'prem': if (players[m.id]) { centerMsg(players[m.id].name + ' left'); voiceDrop(m.id); removePlayer(m.id); } break;
    case 'vnone': voiceCall(m.id); break;
    case 'shoot': drawRemoteShot(m); break;
    case 'nade': spawnNade(new THREE.Vector3(...m.o), new THREE.Vector3(...m.v), false); break;
    case 'rok':  spawnRocket(new THREE.Vector3(...m.o), new THREE.Vector3(...m.v), false, m.id); break;
    case 'pick': onPick(m.idx, m.by); break;
    case 'pup': if (pickupState[m.idx]) pickupState[m.idx].active = true; break;
    case 'hp':
      if (m.id === myId) { const old = me.hp; me.hp = m.hp; if (m.hp < old) flashDamage(); updateHpHUD(); }
      else if (players[m.id]) players[m.id].hp = m.hp;
      break;
    case 'die': onDie(m.id, m.by); break;
    case 'spawn': onSpawn(m.id, m.p); break;
    case 'score':
      for (const id in m.sc) {
        if (id === myId) { me.kills = m.sc[id][0]; me.deaths = m.sc[id][1]; }
        else if (players[id]) { players[id].kills = m.sc[id][0]; players[id].deaths = m.sc[id][1]; }
      }
      refreshBoard();
      break;
  }
}

function drawRemoteShot(m) {
  const W = WEAPONS[m.w] || WEAPONS[0];
  const o = new THREE.Vector3(...m.o);
  for (const e of m.e) {
    const end = new THREE.Vector3(...e);
    tracer(o, end, W.tracer);
    if (parts.length < 60) burst(end, 0xffd27b, 2, 2.5, 0.3, 1.2);
  }
  blip(W.sndF * 0.8, .05, 'square', .02, -400); // distant shot
}

/* ------- shared death/spawn ------- */
function onDie(id, by) {
  feed(nameOf(by), nameOf(id));
  const pos = (id === myId ? me.pos : players[id] && players[id].cur.p);
  if (pos) {
    const col = id === myId ? (me.team ? TEAM_COLORS[me.team] : myColor) : players[id].color;
    burst(pos.clone().add(new THREE.Vector3(0, 1.1, 0)), new THREE.Color(col).getHex(), 13, 6, 0.9, 5);
  }
  if (id === myId) {
    if (me.veh >= 0 && vehicles[me.veh]) {   // killed at the wheel: leave the car where it stopped
      const v = vehicles[me.veh];
      sendToHost({ t:'vexit', v: me.veh,
        p: [+me.pos.x.toFixed(2), +me.pos.y.toFixed(2), +me.pos.z.toFixed(2)],
        vp: [+v.pos.x.toFixed(2), +v.pos.z.toFixed(2), +v.yaw.toFixed(3), +v.pos.y.toFixed(2)] });
      me.veh = -1; me.thirdPerson = wasThird;
    }
    me.dead = true; me.hp = 0; zoomed = false; swingRope = -1; updateHpHUD(); sfxDie();
    $('deadScreen').style.display = 'flex';
    $('deadTxt').textContent = 'Eliminated by ' + nameOf(by) + ' — respawning…';
  } else if (players[id]) {
    players[id].dead = true; sfxDie();
  }
}
function onSpawn(id, p) {
  if (id === myId) {
    me.dead = false; me.hp = 100;
    cancelReload();
    me.mags = WEAPONS.map(w => ({ a: w.mag, r: w.reserve }));
    me.nades = 3; updateNadeHUD();
    me.shieldUntil = 0; me.speedUntil = 0; me.veh = -1; me.fellSent = false; swingRope = -1;
    trailSafeUntil = performance.now() + 2500;
    me.pos.set(p[0], p[1], p[2]); me.vel.set(0,0,0);
    me.yaw = Math.atan2(me.pos.x, me.pos.z); me.pitch = 0; // face arena centre
    updateHpHUD(); updateAmmoHUD();
    $('deadScreen').style.display = 'none'; sfxSpawn();
  } else if (players[id]) {
    players[id].dead = false; players[id].hp = 100; players[id].shieldUntil = 0;
    players[id].cur.p.set(p[0],p[1],p[2]); players[id].tgt.p.copy(players[id].cur.p);
  }
}

/* ---------------- bots (host only) ---------------- */
let botN = 0;
const _botRay = new THREE.Raycaster();
function addBot() {
  if (!isHost) return;
  botN++;
  const id = 'BOT' + botN;
  const color = COLORS[(botN+3) % COLORS.length];
  const p = mapSpawns()[(botN*3) % mapSpawns().length];
  const team = gameMode === 'team' ? assignTeam() : null;
  addPlayer(id, 'Bot ' + botN, color, p, team);
  const b = players[id];
  b.wp = randWaypoint(); b.nextShot = 0; b.nextThink = 0;
  b.w = gameMode === 'gun' ? GUN_ORDER[0] : botN % 5;   // each bot favours a different gun
  hostBroadcast({ t:'padd', id, name: b.name, color, p, team });
  broadcastScores(); centerMsg('Bot ' + botN + ' joined');
}
function randWaypoint() {
  for (let i=0;i<20;i++) {
    const x = (Math.random()-0.5)*(mapSize-10), z = (Math.random()-0.5)*(mapSize-10);
    if (!pointInCollider(x, z)) return new THREE.Vector3(x, 0, z);
  }
  return new THREE.Vector3(0,0,-20);
}
function pointInCollider(x, z) {
  for (const c of colliders)
    if (x > c.min.x-0.6 && x < c.max.x+0.6 && z > c.min.z-0.6 && z < c.max.z+0.6 && c.min.y < 1) return true;
  return false;
}
function botLOS(from, to) {
  const d = to.clone().sub(from), dist = d.length();
  _botRay.set(from, d.normalize()); _botRay.far = dist;
  return _botRay.intersectObjects(obstacles, false).length === 0;
}
function updateBots(dt, now) {
  if (!isHost || matchOver) return;
  for (const id in players) {
    const b = players[id]; if (!b.bot || b.dead) continue;
    if (gameMode === 'gun') b.w = GUN_ORDER[gunLevelOf(b.kills)];   // bots level up too
    // nearest living target (host player or other players)
    let best = null, bestD = 45;
    const cand = [{ id: myId, p: me.pos, dead: me.dead }];
    for (const pid in players) if (pid!==id && !players[pid].bot)
      cand.push({ id: pid, p: players[pid].cur.p, dead: players[pid].dead });
    for (const pid in players) if (pid!==id && players[pid].bot)
      cand.push({ id: pid, p: players[pid].cur.p, dead: players[pid].dead });
    for (const c of cand) {
      if (c.dead || sameTeam(id, c.id)) continue;
      const d = c.p.distanceTo(b.cur.p);
      if (d < bestD) { bestD = d; best = c; }
    }
    const eye = b.cur.p.clone().add(new THREE.Vector3(0, 1.5, 0));
    let engaged = false;
    if (best) {
      const tEye = best.p.clone().add(new THREE.Vector3(0, 1.3, 0));
      if (botLOS(eye, tEye)) {
        engaged = true;
        b.tgt.ry = Math.atan2(-(tEye.x-eye.x), -(tEye.z-eye.z));
        if (now > b.nextShot) {
          const BW = WEAPONS[b.w] || WEAPONS[0];
          b.nextShot = now + Math.max(320, BW.fireMs * 1.6) + Math.random()*300;
          // aim with error
          const aim = tEye.clone();
          aim.x += (Math.random()-0.5)*1.5; aim.y += (Math.random()-0.5)*1.2; aim.z += (Math.random()-0.5)*1.5;
          const dir = aim.sub(eye).normalize();
          _botRay.set(eye, dir); _botRay.far = 60;
          const hits = _botRay.intersectObjects(shootables, false).filter(h => h.object.userData.pid !== id);
          let end = eye.clone().addScaledVector(dir, 60);
          const shotMsg = { t:'shoot', id, o:[eye.x,eye.y,eye.z], e:null, w: b.w || 0 };
          if (hits.length) {
            end = hits[0].point;
            const pid = hits[0].object.userData.pid;
            if (pid !== undefined) applyHit(id, pid, hits[0].object.userData.head ? BW.hdmg : BW.dmg);
          }
          shotMsg.e = [[end.x, end.y, end.z]];
          hostBroadcast(shotMsg);
          drawRemoteShot(shotMsg);
        }
      }
    }
    // movement: strafe when engaged, else wander
    let dest = b.wp;
    if (engaged && bestD < 10) dest = null; // hold ground close up
    else if (engaged) dest = best.p;
    if (!engaged && (now > b.nextThink || b.cur.p.distanceTo(b.wp) < 2)) {
      b.wp = randWaypoint(); b.nextThink = now + 6000; dest = b.wp;
    }
    if (dest) {
      const d = dest.clone().sub(b.cur.p); d.y = 0;
      if (d.length() > 1.5) {
        d.normalize();
        const step = d.multiplyScalar(4.2*dt);
        const nx = b.cur.p.x + step.x, nz = b.cur.p.z + step.z;
        if (!pointInCollider(nx, nz)) { b.cur.p.x = nx; b.cur.p.z = nz; }
        else b.wp = randWaypoint();
        if (!engaged) b.tgt.ry = Math.atan2(-step.x, -step.z);
      }
      b.tgt.p.copy(b.cur.p);
    }
  }
}

/* ---------------- net tick ---------------- */
setInterval(() => {
  if (!running || !myId) return;
  if (isHost) {
    const now = performance.now();
    for (let i = 0; i < pickupState.length; i++) {
      const st = pickupState[i];
      if (!st.active && now > st.respawnAt) { st.active = true; hostBroadcast({ t:'pup', idx: i }); }
    }
    const myVy = me.veh >= 0 && vehicles[me.veh] ? +vehicles[me.veh].yaw.toFixed(3) : 0;
    const s = { [myId]: [+me.pos.x.toFixed(2), +me.pos.y.toFixed(2), +me.pos.z.toFixed(2), +me.yaw.toFixed(3), me.weapon, me.veh, myVy] };
    for (const id in players) {
      const pl = players[id];
      s[id] = [+pl.cur.p.x.toFixed(2), +pl.cur.p.y.toFixed(2), +pl.cur.p.z.toFixed(2), +pl.tgt.ry.toFixed(3), pl.w,
               (pl.veh === undefined) ? -1 : pl.veh, +(pl.vyaw || 0).toFixed(3)];
    }
    hostBroadcast({ t:'snap', s });
  } else if (hostConn && hostConn.open) {
    const vy = me.veh >= 0 && vehicles[me.veh] ? +vehicles[me.veh].yaw.toFixed(3) : 0;
    hostConn.send({ t:'st', p:[+me.pos.x.toFixed(2), +me.pos.y.toFixed(2), +me.pos.z.toFixed(2)], ry:+me.yaw.toFixed(3), w: me.weapon, v: me.veh, vy });
  }
}, NET_MS);

/* ---------------- menu / flow ---------------- */
function menuFail(txt) {
  msgEl.textContent = txt;
  $('btnHost').disabled = false; $('btnJoin').disabled = false; $('btnGo').disabled = false;
  if (peer) { try { peer.destroy(); } catch(e){} peer = null; }
}

function enterGame() {
  running = true;
  menuEl.style.display = 'none';
  hudEl.style.display = 'block';
  $('roomCode').textContent = roomCode;
  $('lockHint').style.display = 'block';
  myAvatar = makeAvatar('__me__', myName, me.team ? TEAM_COLORS[me.team] : myColor);
  // own meshes must not catch own bullets
  myAvatar.group.traverse(o => { if (o.userData) o.userData.pid = myId; });
  myAvatar.group.visible = false;
  myAvatar.sprite.visible = false; // don't show own name tag
  me.yaw = Math.atan2(me.pos.x, me.pos.z); // face arena centre
  const fi = [];
  if (features.fly)    fi.push('🕊 FLY — hold SPACE');
  if (features.cannon) fi.push('💥 WALL CANNONS');
  if (features.meteor) fi.push('☄ METEORS');
  if (features.lowg)   fi.push('🌙 LOW GRAVITY');
  if (features.ammo)   fi.push('∞ INFINITE AMMO');
  if (features.heads)  fi.push('🎈 BIG HEADS');
  $('featTag').textContent = fi.join('  ·  ');
  updateHpHUD(); updateAmmoHUD(); updateNadeHUD(); setVMWeapon(); refreshBoard();
  if (IS_TOUCH) { $('touchUI').style.display = 'block'; $('lockHint').style.display = 'none'; }
  centerMsg(isHost ? 'Room ' + roomCode + ' created — share the code!' : 'Joined room ' + roomCode, 3500);
  try { audio().resume(); } catch(e){}
  initVoice();
}

function setupMenu() {
  // colour swatches
  COLORS.forEach((c, i) => {
    const d = document.createElement('div');
    d.className = 'swatch' + (i===0 ? ' sel' : '');
    d.style.background = c;
    d.onclick = () => {
      document.querySelectorAll('.swatch').forEach(s => s.classList.remove('sel'));
      d.classList.add('sel'); myColor = c;
    };
    $('colors').appendChild(d);
  });
  // map / mode / kill-limit choices (used when hosting)
  const bindGroup = (sel, fn) => document.querySelectorAll(sel).forEach(b => {
    b.onclick = () => {
      document.querySelectorAll(sel).forEach(x => x.classList.remove('sel'));
      b.classList.add('sel'); fn(b);
    };
  });
  bindGroup('.mapBtn:not(.modeBtn):not(.limBtn)', b => selectedMap = +b.dataset.m);
  bindGroup('.modeBtn', b => selectedMode = b.dataset.mode);
  bindGroup('.limBtn',  b => selectedLimit = +b.dataset.l);
  // feature toggles (multi-select)
  document.querySelectorAll('.ftBtn').forEach(b => b.onclick = () => {
    b.classList.toggle('sel');
    features[b.dataset.f] = b.classList.contains('sel') ? 1 : 0;
  });
  const savedName = localStorage.getItem('as3d_name');
  if (savedName) $('nameInput').value = savedName;
  saveStats(); // also renders the career line

  const readName = () => {
    myName = ($('nameInput').value.trim() || 'Player').slice(0,12);
    try { localStorage.setItem('as3d_name', myName); } catch(e){}
  };
  $('btnHost').onclick = () => {
    readName(); msgEl.textContent = 'Creating room…';
    $('btnHost').disabled = true; $('btnJoin').disabled = true;
    hostStart();
  };
  $('btnJoin').onclick = () => {
    $('joinRow').style.display = 'flex'; $('codeInput').focus();
  };
  const go = () => {
    const code = $('codeInput').value.trim();
    if (!/^\d{5}$/.test(code)) { msgEl.textContent = 'Enter the 5-digit room code.'; return; }
    readName(); msgEl.textContent = 'Joining room ' + code + '…';
    $('btnHost').disabled = true; $('btnJoin').disabled = true; $('btnGo').disabled = true;
    clientStart(code);
  };
  $('btnGo').onclick = go;
  $('codeInput').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
}

/* ---------------- touch controls (phones / tablets) ---------------- */
const IS_TOUCH = matchMedia('(pointer: coarse)').matches;
let joyX = 0, joyY = 0, joyId = null, joyOrigin = null, lookId = null, lookLast = null;

function setupTouch() {
  if (!IS_TOUCH) return;
  const cv = $('c'), base = $('joyBase'), knob = $('joyKnob');
  const moveKnob = t => {
    let dx = t.clientX - joyOrigin.x, dy = t.clientY - joyOrigin.y;
    const len = Math.hypot(dx, dy), max = 46;
    if (len > max) { dx *= max/len; dy *= max/len; }
    knob.style.transform = `translate(${dx}px,${dy}px)`;
    joyX = dx / max; joyY = dy / max;
  };
  cv.addEventListener('touchstart', e => {
    if (!running) return;
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.clientX < innerWidth * 0.45 && joyId === null) {
        joyId = t.identifier; joyOrigin = { x: t.clientX, y: t.clientY };
        base.style.left = (t.clientX - 55) + 'px'; base.style.top = (t.clientY - 55) + 'px';
        base.style.display = 'block'; moveKnob(t);
      } else if (lookId === null) {
        lookId = t.identifier; lookLast = { x: t.clientX, y: t.clientY };
      }
    }
  }, { passive: false });
  cv.addEventListener('touchmove', e => {
    if (!running) return;
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) moveKnob(t);
      else if (t.identifier === lookId && lookLast && !me.dead) {
        me.yaw   -= (t.clientX - lookLast.x) * 0.0045;
        me.pitch -= (t.clientY - lookLast.y) * 0.0045;
        me.pitch = Math.max(-1.45, Math.min(1.45, me.pitch));
        lookLast = { x: t.clientX, y: t.clientY };
      }
    }
  }, { passive: false });
  const endT = e => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) {
        joyId = null; joyX = joyY = 0;
        knob.style.transform = 'translate(0px,0px)'; base.style.display = 'none';
      }
      if (t.identifier === lookId) { lookId = null; lookLast = null; }
    }
  };
  cv.addEventListener('touchend', endT); cv.addEventListener('touchcancel', endT);
  const bind = (id, down, up) => {
    const el = $(id);
    el.addEventListener('touchstart', e => { e.preventDefault(); e.stopPropagation(); down(); }, { passive: false });
    el.addEventListener('touchend', e => { e.preventDefault(); if (up) up(); }, { passive: false });
  };
  bind('btnFire', () => { mouseDown = true; mouseClicked = true; }, () => { mouseDown = false; });
  bind('btnJump',
    () => {
      if (!running || me.dead) return;
      if (me.onGround) { me.vel.y = JUMP_V; me.onGround = false; }
      if (features.fly) keys['Space'] = true;   // hold to fly
    },
    () => { keys['Space'] = false; });
  bind('btnNade', () => throwNade());
  bind('btnRel',  () => startReload());
  bind('btnWpn',  () => { switchWeapon((me.weapon + 1) % WEAPONS.length); $('btnWpn').textContent = WEAPONS[me.weapon].name; });
  bind('btnView', () => me.thirdPerson = !me.thirdPerson);
  bind('btnZoom', () => { if (me.weapon === SNIPER) zoomed = !zoomed; });
  bind('btnVeh',  () => tryVehicle());
}

/* ---------------- main loop ---------------- */
let lastT = performance.now();
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  const dt = Math.min((now - lastT)/1000, 0.05);
  lastT = now;
  if (running) {
    updateLocal(dt);
    updateRemotes(dt);
    updateBots(dt, now);
    updateNades(dt, now);
    updateRockets(dt);
    updateZoom(dt);
    updateVehicles(dt);
    updateCannons(now);
    updateMeteors(dt, now);
    updateMovers();
    updatePortal(dt, now);
    updateRopes();
    updateTrails(now);
    updateCamera(dt);
    updateViewModel(dt, now);
    updateTracers(dt);
    updateRadar(dt);
  } else {
    // idle menu spin
    camera.position.set(Math.sin(now*0.0001)*30, 14, Math.cos(now*0.0001)*30);
    camera.lookAt(0, 1, 0);
  }
  updatePickups(dt, now);
  updateParts(dt);
  if (running) updateFxTag(dt);
  renderer.render(scene, camera);
}

/* ---------------- boot ---------------- */
initScene();
setupInput();
setupTouch();
setupMenu();
setupGameMenu();
loop();
