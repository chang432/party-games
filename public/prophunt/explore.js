/* Prop Hunt — explore mode (for testing): walk or fly around the map on your own, no room needed.
   Uses the same world physics as the game, and can preview any prop disguise in third person. */
import { THREE, createWorld, createRenderer, fit, makeProp, makeLabel, Effects, bunnyHop } from './scene.js';

const World = window.PropWorld;
const { RULES, PROPS } = World;

const canvas = $('#ex-view');
const renderer = createRenderer(canvas, { shadows: true, maxPixelRatio: 2 });
const world = createWorld({ shadows: true, shadowSize: 2048 });
const camera = new THREE.PerspectiveCamera(78, 1, 0.05, 150);
camera.rotation.order = 'YXZ';
const effects = new Effects(world.scene);

const [sx, sy, sz] = World.HUNTER_SPAWNS[0];
const me = { x: sx, y: sy, z: sz, vy: 0, onGround: true, yaw: Math.PI / 4, pitch: 0, propYaw: 0 };
const keys = new Set();
let fly = false;
let propIndex = -1; // −1 = first-person hunter
let propModel = null;
let boxes = null;
let lastProp = PROPS.findIndex((p) => p.id === 'crate'); // what N places
const extras = []; // props you placed or the showroom: { id, prop, x, y, z, yaw, model, gallery }
let layout = World.makeLayout(0);
let solids = layout.solids;
let extraSeq = 0;

function refreshSolids() {
  solids = [...layout.solids, ...extras.map((d) => World.propAABB(d.prop, d.x, d.y, d.z, d.yaw))];
}
function addExtra(prop, x, y, z, yaw, gallery = false) {
  const d = { id: `e${++extraSeq}`, prop, x, y, z, yaw, gallery };
  d.model = makeProp(prop);
  d.model.position.set(x, y, z);
  d.model.rotation.y = yaw;
  if (gallery) {
    const p = World.PROP_BY_ID[prop];
    const label = makeLabel(`${p.emoji} ${p.name}`);
    label.position.y = p.size[1] + 0.35;
    label.scale.multiplyScalar(0.9);
    d.model.add(label);
  }
  world.scene.add(d.model);
  extras.push(d);
  return d;
}
function removeExtra(d) {
  world.scene.remove(d.model);
  extras.splice(extras.indexOf(d), 1);
}

/** G: every prop side by side on the warehouse floor, labelled. */
function toggleShowroom() {
  const shown = extras.filter((d) => d.gallery);
  if (shown.length) { shown.forEach(removeExtra); refreshSolids(); toast('Showroom put away'); return; }
  // Two rows along the street, skipping the parked cars and anything else in the way.
  const rows = [{ z: 2.4, x: 2 }, { z: 5.3, x: 2 }];
  let row = 0;
  for (const p of PROPS) {
    const yaw = p.size[2] > 2 ? Math.PI / 2 : 0;
    const [hx, hz] = World.turnedHalf(p.size, yaw);
    for (let tries = 0; tries < 400; tries++) {
      const r = rows[row % rows.length];
      const x = r.x + hx;
      if (x + hx > World.W - 2) { r.x = 1e9; row += 1; if (rows.every((q) => q.x > 1e8)) break; continue; }
      const box = World.propAABB(p.id, x, 0, r.z, yaw);
      const hit = solids.some((b) => [0, 1, 2].every((k) => box.min[k] < b.max[k] && box.max[k] > b.min[k]));
      if (hit) { r.x += 0.25; continue; }
      addExtra(p.id, x, 0, r.z, yaw, true);
      refreshSolids();
      r.x = x + hx + 0.5;
      row += 1;
      break;
    }
  }
  refreshSolids();
  toast(`Showroom: all ${PROPS.length} props along the street`);
}

/** L / 🎲: shuffle the furniture like a new round does. */
function newLayout() {
  layout = World.makeLayout(1 + Math.floor(Math.random() * 2147483646));
  world.setLayout(layout);
  refreshSolids();
  const spot = World.freeSpotNear(me.x, me.y, me.z, body(), solids);
  if (spot) Object.assign(me, spot);
  toast('New layout: the furniture has moved 🎲');
}
$('#ex-new').addEventListener('click', (e) => { e.stopPropagation(); newLayout(); e.currentTarget.blur(); });

/** N: put the selected prop down in front of you. */
function placeProp() {
  const prop = PROPS[propIndex >= 0 ? propIndex : lastProp];
  const [hx, hz] = World.turnedHalf(prop.size, me.propYaw);
  const reach = body().r + Math.max(hx, hz) + 0.15;
  const [fx, , fz] = World.lookDir(me.yaw, 0);
  const x = me.x + fx * reach;
  const z = me.z + fz * reach;
  const yaw = propIndex >= 0 ? me.propYaw : me.yaw;
  const box = World.propAABB(prop.id, x, me.y, z, yaw);
  const clear = !solids.some((b) => [0, 1, 2].every((i) => box.min[i] < b.max[i] - 1e-3 && box.max[i] > b.min[i] + 1e-3));
  if (!clear || !World.inBounds(x, me.y, z)) { toast('No room there'); return; }
  addExtra(prop.id, x, me.y, z, yaw);
  refreshSolids();
  toast(`Placed ${prop.emoji} ${prop.name}`);
}

let toastTimer = null;
function toast(text) {
  const el = $('#ex-toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 1400);
}

// Wireframes of every collision box (toggle with B)
function toggleBoxes() {
  if (boxes) { world.scene.remove(boxes); boxes = null; return; }
  boxes = new THREE.Group();
  const mat = new THREE.LineBasicMaterial({ color: '#ff3df0', depthTest: false, transparent: true, opacity: 0.7 });
  for (const b of solids) {
    const size = [0, 1, 2].map((i) => b.max[i] - b.min[i]);
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(...size)), mat);
    l.position.set(...[0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2));
    boxes.add(l);
  }
  world.scene.add(boxes);
}

function setProp(i) {
  propIndex = i;
  if (i >= 0) lastProp = i;
  if (propModel) world.scene.remove(propModel);
  propModel = i >= 0 ? makeProp(PROPS[i].id) : null;
  if (propModel) world.scene.add(propModel);
  const spot = World.freeSpotNear(me.x, me.y, me.z, body(), solids);
  if (spot) Object.assign(me, spot);
  updateHud();
}
const body = () => (propIndex >= 0 ? World.propBody(PROPS[propIndex].id) : World.HUNTER_BODY);

function updateHud() {
  const placing = PROPS[propIndex >= 0 ? propIndex : lastProp];
  $('#ex-mode').textContent = `${fly ? '🕊️ Flying' : '🚶 Walking'} · ${propIndex >= 0 ? `${PROPS[propIndex].emoji} ${PROPS[propIndex].name}` : '🔫 Hunter view'} · N places ${placing.emoji}`;
}

// ---------- input ----------

addEventListener('keydown', (e) => {
  if (e.code === 'KeyF') { fly = !fly; me.vy = 0; updateHud(); return; }
  if (e.code === 'KeyB') { toggleBoxes(); return; }
  if (e.code === 'KeyG') { toggleShowroom(); return; }
  if (e.code === 'KeyL') { newLayout(); return; }
  if (e.code === 'KeyN') { placeProp(); return; }
  if (e.code === 'KeyZ') { const d = extras.filter((x) => !x.gallery).pop(); if (d) { removeExtra(d); refreshSolids(); toast('Removed the last prop'); } return; }
  if (e.code === 'KeyX') { extras.filter((x) => !x.gallery).forEach(removeExtra); refreshSolids(); toast('Cleared your props'); return; }
  if (e.code === 'KeyP') { setProp(propIndex + 1 >= PROPS.length ? -1 : propIndex + 1); return; }
  if (e.code === 'KeyO') { setProp(propIndex - 1 < -1 ? PROPS.length - 1 : propIndex - 1); return; }
  if (e.code === 'KeyR') { Object.assign(me, { x: sx, y: sy, z: sz, vy: 0 }); return; }
  if (e.code === 'KeyT') { // test shot: blood on whatever you're looking at
    const o = [camera.position.x, camera.position.y, camera.position.z];
    const d = World.lookDir(me.yaw, me.pitch);
    const hit = World.rayMap(o, d, 40);
    const dc = World.rayDecoys(o, d, [...layout.decoys, ...extras], hit.dist);
    const dist = dc ? dc.dist : hit.dist;
    const shot = { from: o, to: o.map((v, i) => v + d[i] * dist), kind: dc ? 'blood' : hit.mat ? 'wall' : 'miss' };
    effects.tracer(shot.from, shot.to);
    effects.hit(shot, dc ? dc.decoy.model || world.decoys.get(dc.decoy.id) : null);
    return;
  }
  keys.add(e.code);
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

// Mouse: click to capture the pointer (Esc releases it); dragging works too.
canvas.addEventListener('click', () => canvas.requestPointerLock?.());
let drag = null;
canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; });
addEventListener('pointerup', () => { drag = null; });
addEventListener('pointermove', (e) => {
  let dx = 0;
  let dy = 0;
  if (document.pointerLockElement === canvas) { dx = e.movementX; dy = e.movementY; }
  else if (drag) { dx = e.clientX - drag.x; dy = e.clientY - drag.y; drag = { x: e.clientX, y: e.clientY }; }
  me.yaw -= dx * 0.0035;
  me.pitch = Math.max(-1.5, Math.min(1.5, me.pitch - dy * 0.0035));
});

// ---------- loop ----------

let last = performance.now();
function frame() {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  let f = 0;
  let s = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) f += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) f -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) s += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) s -= 1;
  const len = Math.hypot(f, s) || 1;
  const base = propIndex >= 0 ? RULES.propSpeed * PROPS[propIndex].speed : RULES.hunterSpeed;
  const speed = base * (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.5 : 1);
  const vx = ((-Math.sin(me.yaw) * f + Math.cos(me.yaw) * s) / len) * speed;
  const vz = ((-Math.cos(me.yaw) * f - Math.sin(me.yaw) * s) / len) * speed;
  if ((f || s) && propIndex >= 0) me.propYaw = Math.atan2(-vx, -vz);

  if (fly) {
    // Free flight, straight through everything
    me.x += vx * dt;
    me.z += vz * dt;
    if (keys.has('Space') || keys.has('KeyE')) me.y += speed * dt;
    if (keys.has('KeyQ') || keys.has('KeyC')) me.y -= speed * dt;
    me.y = Math.max(0, me.y);
  } else {
    const steps = Math.max(1, Math.ceil(dt * 60));
    for (let i = 0; i < steps; i++) {
      const h = dt / steps;
      World.step(me, vx * h, vz * h, keys.has('Space') && i === 0, h, body(), solids);
    }
  }

  // Camera: first person as a hunter, behind the prop otherwise
  const dir = World.lookDir(me.yaw, me.pitch);
  if (propIndex >= 0) {
    const p = PROPS[propIndex];
    const tgt = [me.x, me.y + Math.max(0.35, p.size[1] * 0.75), me.z];
    const want = 1.5 + Math.max(...p.size) * 1.3;
    const back = dir.map((v) => -v);
    const dist = Math.max(0.3, Math.min(want, World.rayMap(tgt, back, want).dist - 0.2));
    camera.position.set(tgt[0] + back[0] * dist, tgt[1] + back[1] * dist, tgt[2] + back[2] * dist);
    propModel.position.set(me.x, me.y, me.z);
    propModel.rotation.y = me.propYaw;
    if (PROPS[propIndex].id === 'bunny') propModel.position.y += bunnyHop(me, me.x, me.z);
  } else {
    camera.position.set(me.x, me.y + RULES.eyeHeight, me.z);
  }
  camera.rotation.set(me.pitch, me.yaw, 0);

  fit(renderer, camera);
  effects.update(dt);
  world.update(dt);
  renderer.render(world.scene, camera);
  $('#ex-pos').textContent = `x ${me.x.toFixed(1)}  y ${me.y.toFixed(1)}  z ${me.z.toFixed(1)}`;
  requestAnimationFrame(frame);
}
// ?at=x,y,z,yaw,pitch starts you there, flying (handy for checking a spot)
const at = new URLSearchParams(location.search).get('at')?.split(',').map(Number);
if (at?.length >= 3 && at.every(Number.isFinite)) {
  Object.assign(me, { x: at[0], y: at[1], z: at[2], yaw: at[3] ?? me.yaw, pitch: at[4] ?? 0 });
  fly = true;
}
updateHud();
requestAnimationFrame(frame);
