/* Prop Hunt — phone controller. Hunters play first-person with a gun; props play third-person so
   they can see how well they blend in. Portrait only: the 3D view on top, controls underneath. */
import { THREE, createWorld, createRenderer, fit, makeProp, makeHunter, makeViewGun, makeLabel, Effects, bunnyHop } from './scene.js';

const World = window.PropWorld;
const { RULES, PROPS, PROP_BY_ID } = World;
const socket = io();
const app = $('#app');
const STORE_KEY = 'prophunt-player';
const NAME_KEY = 'party-name';
connectionBanner(socket);

const params = new URLSearchParams(location.search);
const urlCode = (params.get('code') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

let session = null;
try { session = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch {}
if (urlCode && session && session.code !== urlCode) session = null;

let state = null;
let lastKey = null;
let joinError = '';
let joining = false;

socket.on('connect', () => {
  if (session) join(session.code, session.name, session.token, true);
  else if (!state) renderJoin();
});
socket.on('state', (s) => { state = s; render(); });

function join(code, name, token, silent) {
  joining = true;
  socket.emit('player:join', { code, name, token, game: 'prophunt' }, (res) => {
    joining = false;
    if (res?.redirect) { location.href = res.redirect; return; }
    if (res?.ok) {
      session = { code: res.code, token: res.token, name: res.name };
      localStorage.setItem(STORE_KEY, JSON.stringify(session));
      localStorage.setItem(NAME_KEY, res.name);
      joinError = '';
      if (urlCode !== res.code) history.replaceState(null, '', `/prophunt/play?code=${res.code}`);
      return;
    }
    if (silent) {
      session = null;
      localStorage.removeItem(STORE_KEY);
      joinError = res?.error?.startsWith('No room') ? 'That game has ended. Join a new room!' : res?.error || '';
    } else {
      joinError = res?.error || 'Could not join.';
    }
    state = null;
    lastKey = null;
    renderJoin();
  });
}

function leave() {
  localStorage.removeItem(STORE_KEY);
  location.href = '/prophunt/play';
}

function renderJoin() {
  if ($('#join-form')) {
    $('#join-error').hidden = !joinError;
    $('#join-error').textContent = joinError;
    $('#join-btn').disabled = false;
    return;
  }
  lastKey = 'join';
  const codeInput = h('input', {
    class: 'code-input', id: 'code', maxLength: 4, autocomplete: 'off', autocapitalize: 'characters',
    spellcheck: 'false', placeholder: 'ABCD', value: urlCode || session?.code || ''
  });
  const nameInput = h('input', {
    class: 'name-input', id: 'name', maxLength: 12, autocomplete: 'nickname', autocapitalize: 'characters',
    placeholder: 'YOUR NAME', value: localStorage.getItem(NAME_KEY) || localStorage.getItem('zinger-name') || ''
  });
  codeInput.addEventListener('input', () => { codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z]/g, ''); });
  const flag = (input, msg) => {
    joinError = msg;
    renderJoin();
    input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
    input.focus();
  };
  app.replaceChildren(h('form', {
    id: 'join-form', class: 'screen',
    onsubmit: (e) => {
      e.preventDefault();
      if (joining) return;
      const code = codeInput.value.trim();
      const name = nameInput.value.trim();
      if (code.length !== 4) return flag(codeInput, 'Room codes are 4 letters.');
      if (!name) return flag(nameInput, 'Pick a name.');
      $('#join-btn').disabled = true;
      join(code, name, null, false);
    }
  },
    h('div', { class: 'center' }, h('h1', { class: 'logo ph-logo', text: 'Prop Hunt' })),
    h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
    h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
    h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
    h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
  ));
  (codeInput.value ? nameInput : codeInput).focus();
}

// ---------- 3D ----------

const SEND_MS = 50;
const LOOK_PER_PX = 0.0065;
const KEY_TURN = 2.4;
const me = { x: 0, y: 0, z: 0, vy: 0, onGround: true, yaw: 0, pitch: 0, propYaw: 0 };
const others = new Map(); // id → { model, kind, x, y, z, tx, ty, tz, yaw, pitch, propYaw }
const input = { fx: 0, fy: 0, dyaw: 0, dpitch: 0, jump: false };
const keys = new Set();
let locked = false;
let gfx = null;
let loopOn = false;
let roundKey = null;
let lastSent = 0;
let sentKey = '';
let lastFire = 0;
let morphReadyAt = 0;
let target = null; // decoy the prop is pointing at
let hurt = 0;
let recoil = 0;
let pickerOpen = false;
let watchId = null; // when you've been found: which hidden prop you're watching
const myHop = {}; // hop state when you're a bunny
let solidsKey = '';
let solids = World.STATIC_SOLIDS; // layout + dropped decoys

const live = () => state && ['countdown', 'hide', 'hunt'].includes(state.phase);
const isHunter = () => state?.me.role === 'hunter';
const myProp = () => PROP_BY_ID[state?.me.prop] || PROP_BY_ID.crate;
const body = () => (isHunter() ? World.HUNTER_BODY : World.propBody(state.me.prop));
const canMove = () => state && state.me.alive && (state.phase === 'hunt' || (state.phase === 'hide' && !isHunter()));
const nameOf = (id) => state?.players.find((p) => p.id === id)?.name ?? '?';
const colorOf = (id) => state?.players.find((p) => p.id === id)?.color ?? '#ffffff';
let layout = World.makeLayout(0); // this round's furniture layout (the server sends it)
const allDecoys = () => (state?.drops?.length ? [...layout.decoys, ...state.drops] : layout.decoys);
socket.on('layout', (m) => {
  layout = World.unpackLayout(m);
  solidsKey = null;
  gfx?.world.setLayout(layout);
});

function ensureGfx() {
  if (gfx) return gfx;
  const canvas = h('canvas', { class: 'ph-view' });
  const renderer = createRenderer(canvas, { shadows: true, maxPixelRatio: 1.5 });
  const world = createWorld({ shadows: true, shadowSize: 1024 });
  if (layout.seed) world.setLayout(layout);
  const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 120);
  camera.rotation.order = 'YXZ';
  world.scene.add(camera);
  const gun = makeViewGun();
  gun.position.set(0.2, -0.2, -0.42);
  camera.add(gun);
  const effects = new Effects(world.scene);
  const highlight = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
    new THREE.LineBasicMaterial({ color: '#5dff9d', depthTest: false, transparent: true })
  );
  highlight.renderOrder = 9;
  highlight.visible = false;
  world.scene.add(highlight);
  gfx = { canvas, renderer, world, camera, gun, effects, highlight, myModel: null, myPropId: null };
  return gfx;
}

function clearOthers() {
  for (const o of others.values()) gfx?.world.scene.remove(o.model);
  others.clear();
}

function modelFor(id, pi) {
  if (pi < 0) {
    const m = makeHunter(colorOf(id));
    const label = makeLabel(nameOf(id), '#fff', 'rgba(214,58,58,0.85)');
    label.position.y = 2.1;
    m.add(label);
    return m;
  }
  const prop = PROPS[pi];
  const m = makeProp(prop.id);
  // Props can see who their teammates are; hunters never get a label on a prop.
  if (!isHunter()) {
    const label = makeLabel(nameOf(id), '#5dff9d');
    label.position.y = prop.size[1] + 0.35;
    label.scale.multiplyScalar(0.8);
    m.add(label);
  }
  return m;
}

socket.on('snap', (m) => {
  if (!state || !gfx) return;
  const seen = new Set();
  for (const [id, x, y, z, yaw, pitch, pi, pyaw] of m.p) {
    seen.add(id);
    if (id === state.me.id) continue;
    let o = others.get(id);
    if (o && o.pi !== pi) { gfx.world.scene.remove(o.model); o = null; }
    if (!o) {
      o = { model: modelFor(id, pi), pi, x, y, z, tx: x, ty: y, tz: z, yaw, pitch, propYaw: pyaw };
      gfx.world.scene.add(o.model);
      others.set(id, o);
    }
    Object.assign(o, { tx: x, ty: y, tz: z, yaw, pitch, propYaw: pyaw });
  }
  for (const [id, o] of others) if (!seen.has(id)) { gfx.world.scene.remove(o.model); others.delete(id); }
});

socket.on('fix', (p) => { me.x = p.x; me.y = p.y; me.z = p.z; me.vy = 0; });

socket.on('shot', (s) => {
  if (!state || !gfx) return;
  const victimModel = s.victim === state.me.id ? gfx.myModel : others.get(s.victim)?.model;
  const decoyModel = s.decoyId ? gfx.world.decoys.get(s.decoyId) : null;
  let from = s.from;
  if (s.by === state.me.id) {
    const v = new THREE.Vector3();
    gfx.gun.userData.flash.getWorldPosition(v);
    from = [v.x, v.y, v.z];
  }
  gfx.effects.tracer(from, s.to);
  gfx.effects.hit(s, victimModel, decoyModel);
  if (s.victim === state.me.id) {
    hurt = 1;
    if (s.killed) banner('You were found! 💀', 1600);
    else banner(`OUCH! ${'❤️'.repeat(s.hp)} left. Move!`, 1300);
  } else if (s.killed && !isHunter()) {
    banner(`${nameOf(s.victim)} was found! 😱`, 1400);
  } else if (s.killed && s.by !== state.me.id) {
    banner(`${nameOf(s.by)} found ${nameOf(s.victim)}! 🎯`, 1400);
  }
});

function fire() {
  if (!isHunter() || !canMove()) return;
  const now = Date.now();
  if (now - lastFire < RULES.fireCooldownMs) return;
  if (!(state.me.ammo > 0)) { banner('Out of ammo! 🫙', 900); return; }
  lastFire = now;
  recoil = 1;
  state.me.ammo -= 1;
  updateButtons();
  const flash = gfx.gun.userData.flash;
  flash.material.opacity = 1;
  socket.emit('player:shoot', { yaw: me.yaw, pitch: me.pitch }, (res) => {
    if (!res?.ok) { if (res?.error) banner(res.error, 700); return; }
    state.me.ammo = res.ammo;
    updateButtons();
    if (res.killed) banner(`FOUND ONE! 🎯 +${RULES.killAmmo} ammo`, 1300);
    else if (res.kind === 'blood') banner('HIT! 🩸 That one’s a player!', 1000);
    else if (res.kind === 'decoy') banner('Just furniture…', 600);
  });
}

function jump() {
  if (!canMove()) return;
  input.jump = true;
}

/** Become what you're pointing at (or, while hiding, anything from the list). */
function morph(propId = null) {
  if (isHunter() || !canMove()) return;
  const payload = propId ? { prop: propId } : target ? { decoy: target.id } : null;
  if (!payload) { banner('Point at a prop first', 800); return; }
  if (Date.now() < morphReadyAt) { banner('Power recharging…', 700); return; }
  if (state.phase === 'hunt' && !(state.me.switchesLeft > 0)) { banner('No switches left this round!', 900); return; }
  if (state.phase === 'hide' && !(state.me.hideSwapsLeft > 0)) { banner('No swaps left until the hunt starts!', 1000); return; }
  socket.emit('player:morph', payload, (res) => {
    if (!res?.ok) { banner(res?.error || 'Can’t do that', 900); return; }
    me.x = res.x; me.y = res.y; me.z = res.z; me.vy = 0;
    me.propYaw = res.yaw;
    state.me.prop = res.prop;
    state.me.switchesLeft = res.switchesLeft;
    state.me.hideSwapsLeft = res.hideSwapsLeft;
    if (state.phase === 'hunt') morphReadyAt = Date.now() + RULES.morphCooldownMs;
    pickerOpen = false;
    banner(`You’re a ${PROP_BY_ID[res.prop].name.toLowerCase()} ${PROP_BY_ID[res.prop].emoji}`, 1000);
    lastKey = null;
    render();
  });
}

function dropDecoy() {
  if (isHunter() || !canMove()) return;
  socket.emit('player:decoy', null, (res) => {
    if (!res?.ok) { banner(res?.error || 'Can’t do that', 900); return; }
    banner('Decoy dropped 👥', 900);
  });
}

const toDeg = (rad) => Math.round((World.normAngle(rad) * 180) / Math.PI);

function toggleLock() {
  locked = !locked;
  const slider = $('#ph-rotate-input');
  if (slider) slider.value = toDeg(me.propYaw);
  updateButtons();
  banner(locked ? 'Rotation locked 🔒' : 'Rotation unlocked', 700);
}

let bannerTimer = null;
function banner(text, ms) {
  const el = $('#ph-banner');
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => { el.hidden = true; }, ms);
}

function updateButtons() {
  if (!state) return;
  const fireBtn = $('#ph-fire');
  if (fireBtn) {
    const ready = Math.min(1, (Date.now() - lastFire) / RULES.fireCooldownMs);
    fireBtn.style.setProperty('--ready', ready);
    fireBtn.classList.toggle('cooling', ready < 1);
    $('#ph-ammo').textContent = state.me.ammo ?? 0;
    fireBtn.disabled = !(state.me.ammo > 0);
  }
  const ammo = $('#ph-hud-ammo');
  if (ammo) ammo.textContent = `🔫 ${state.me.ammo ?? 0}`;
  const become = $('#ph-become');
  if (become) {
    const wait = Math.max(0, morphReadyAt - Date.now());
    const hunting = state.phase === 'hunt';
    const left = (hunting ? state.me.switchesLeft : state.me.hideSwapsLeft) ?? 0;
    const count = ` (${left})`;
    become.disabled = !target || wait > 0 || left <= 0;
    become.textContent = left <= 0 ? (hunting ? '✨ No switches left' : '✨ No swaps left')
      : wait > 0 ? `✨ ${Math.ceil(wait / 1000)}s${count}` : target ? `✨ Become ${PROP_BY_ID[target.prop].emoji}${count}` : `✨ Become${count}`;
  }
  const lock = $('#ph-lock');
  if (lock) { lock.classList.toggle('on', locked); lock.textContent = locked ? '🔒 Locked' : '🔓 Lock'; }
  const rotate = $('#ph-rotate');
  if (rotate) rotate.hidden = !locked || !canMove();
  const decoy = $('#ph-decoy');
  if (decoy) { decoy.textContent = `👥 ×${state.me.decoysLeft ?? 0}`; decoy.disabled = !(state.me.decoysLeft > 0); }
}

function stepSim(dt) {
  // Looking: drags + arrow keys
  me.yaw += input.dyaw;
  me.pitch = Math.max(-1.35, Math.min(1.35, me.pitch + input.dpitch));
  input.dyaw = 0;
  input.dpitch = 0;
  if (keys.has('ArrowLeft')) me.yaw += KEY_TURN * dt;
  if (keys.has('ArrowRight')) me.yaw -= KEY_TURN * dt;
  if (keys.has('ArrowUp')) me.pitch = Math.min(1.35, me.pitch + KEY_TURN * dt * 0.6);
  if (keys.has('ArrowDown')) me.pitch = Math.max(-1.35, me.pitch - KEY_TURN * dt * 0.6);
  me.yaw = World.normAngle(me.yaw);

  let f = input.fy;
  let s = input.fx;
  if (keys.has('KeyW')) f += 1;
  if (keys.has('KeyS')) f -= 1;
  if (keys.has('KeyD')) s += 1;
  if (keys.has('KeyA')) s -= 1;
  const len = Math.hypot(f, s);
  if (len > 1) { f /= len; s /= len; }
  if (canMove()) {
    const speed = isHunter() ? RULES.hunterSpeed : RULES.propSpeed * myProp().speed;
    const fwd = [-Math.sin(me.yaw), -Math.cos(me.yaw)];
    const right = [Math.cos(me.yaw), -Math.sin(me.yaw)];
    const vx = (fwd[0] * f + right[0] * s) * speed;
    const vz = (fwd[1] * f + right[1] * s) * speed;
    const moving = len > 0.05;
    // A prop turns to face where it's going (unless locked); standing still it holds its pose.
    if (!isHunter() && moving && !locked) {
      const want = Math.atan2(-vx, -vz);
      me.propYaw = World.normAngle(me.propYaw + World.normAngle(want - me.propYaw) * Math.min(1, dt * 10));
    }
    const key = `${layout.seed}:${state.drops.map((d) => d.id).join()}`;
    if (key !== solidsKey) {
      solidsKey = key;
      solids = [...layout.solids, ...state.drops.map((d) => World.propAABB(d.prop, d.x, d.y, d.z, d.yaw))];
    }
    const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
    for (let i = 0; i < steps; i++) {
      const h = dt / steps;
      World.step(me, moving ? vx * h : 0, moving ? vz * h : 0, input.jump && i === 0, h, body(), solids);
    }
  }
  input.jump = false;

  // Others glide to their latest reported spot
  const k = 1 - Math.exp(-dt * 14);
  for (const o of others.values()) {
    o.x += (o.tx - o.x) * k; o.y += (o.ty - o.y) * k; o.z += (o.tz - o.z) * k;
    o.model.position.set(o.x, o.y, o.z);
    if (o.pi < 0) {
      o.model.rotation.y = o.yaw;
      o.model.userData.arms.rotation.x = o.pitch * 0.8;
    } else {
      o.model.rotation.y = o.propYaw;
      if (PROPS[o.pi]?.id === 'bunny') o.model.position.y += bunnyHop(o, o.x, o.z);
    }
  }

  const now = Date.now();
  const sendKey = `${me.x.toFixed(2)},${me.y.toFixed(2)},${me.z.toFixed(2)},${me.yaw.toFixed(2)},${me.pitch.toFixed(2)},${me.propYaw.toFixed(2)}`;
  if (live() && now - lastSent > SEND_MS && (sendKey !== sentKey || now - lastSent > 500)) {
    lastSent = now;
    sentKey = sendKey;
    socket.emit('player:move', { x: me.x, y: me.y, z: me.z, yaw: me.yaw, pitch: me.pitch, ry: me.propYaw });
  }
}

/** Hidden props you can watch once you've been found (alive props in the latest snapshot). */
function watchable() {
  return [...others].filter(([, o]) => o.pi >= 0).map(([id]) => id).sort();
}
function cycleWatch(dir) {
  const ids = watchable();
  if (!ids.length) { watchId = null; return; }
  const i = ids.indexOf(watchId);
  watchId = ids[(i < 0 ? 0 : i + dir + ids.length) % ids.length];
  updateWatch();
}
function updateWatch() {
  const el = $('#ph-watch-name');
  if (!el) return;
  const ids = watchable();
  if (!ids.includes(watchId)) watchId = ids[0] ?? null;
  const o = watchId && others.get(watchId);
  el.textContent = o ? `${nameOf(watchId)} · ${PROPS[o.pi].emoji} ${PROPS[o.pi].name}` : 'Nobody left to watch';
}

function placeCamera() {
  const { camera } = gfx;
  // Found props watch a hidden teammate from behind, seeing what they see.
  const watched = !isHunter() && state.me.alive === false && watchId ? others.get(watchId) : null;
  if (watched) {
    const p = PROPS[watched.pi];
    const dir = World.lookDir(watched.yaw, watched.pitch);
    const tgt = [watched.x, watched.y + Math.max(0.35, p.size[1] * 0.75), watched.z];
    const want = 1.5 + Math.max(...p.size) * 1.3;
    const back = [-dir[0], -dir[1], -dir[2]];
    const dist = Math.max(0.3, Math.min(want, World.rayMap(tgt, back, want).dist - 0.2));
    camera.fov = 72;
    camera.position.set(tgt[0] + back[0] * dist, tgt[1] + back[1] * dist, tgt[2] + back[2] * dist);
    camera.rotation.set(watched.pitch, watched.yaw, 0);
    camera.updateProjectionMatrix();
    return;
  }
  const dir = World.lookDir(me.yaw, me.pitch);
  if (isHunter()) {
    camera.fov = 78;
    camera.position.set(me.x, me.y + RULES.eyeHeight + (me.onGround ? Math.sin(performance.now() / 110) * 0.015 * Math.min(1, Math.hypot(input.fx, input.fy)) : 0), me.z);
  } else {
    // Third person: behind and above the prop, pulled in so walls don't block the view.
    camera.fov = 72;
    const p = myProp();
    const tgt = [me.x, me.y + Math.max(0.35, p.size[1] * 0.75), me.z];
    const want = 1.5 + Math.max(...p.size) * 1.3;
    const back = [-dir[0], -dir[1], -dir[2]];
    const hit = World.rayMap(tgt, back, want);
    const dist = Math.max(0.3, Math.min(want, hit.dist - 0.2));
    camera.position.set(tgt[0] + back[0] * dist, tgt[1] + back[1] * dist, tgt[2] + back[2] * dist);
  }
  camera.rotation.set(me.pitch, me.yaw, 0);
  camera.updateProjectionMatrix();
}

/** Which decoy is in the prop's crosshair (and close enough to copy)? */
function findTarget() {
  target = null;
  if (isHunter() || !state.me.alive || !canMove()) return;
  const cam = gfx.camera.position;
  const o = [cam.x, cam.y, cam.z];
  const dir = World.lookDir(me.yaw, me.pitch);
  const wall = World.rayMap(o, dir, 30);
  const hit = World.rayDecoys(o, dir, allDecoys(), wall.dist);
  if (!hit) return;
  const d = hit.decoy;
  if (Math.hypot(d.x - me.x, d.z - me.z) > RULES.morphRange || Math.abs(d.y - me.y) > 4) return;
  target = d;
}

function drawFrame(dt) {
  const { renderer, camera, world, gun, effects, highlight } = gfx;
  fit(renderer, camera);
  world.setDrops(state.drops || []);
  // My own prop model (props see themselves in third person)
  const wantProp = !isHunter() && state.me.alive ? state.me.prop : null;
  if (gfx.myPropId !== wantProp) {
    if (gfx.myModel) world.scene.remove(gfx.myModel);
    gfx.myModel = wantProp ? makeProp(wantProp) : null;
    if (gfx.myModel) world.scene.add(gfx.myModel);
    gfx.myPropId = wantProp;
  }
  if (gfx.myModel) {
    gfx.myModel.position.set(me.x, me.y, me.z);
    gfx.myModel.rotation.y = me.propYaw;
    if (gfx.myPropId === 'bunny') gfx.myModel.position.y += bunnyHop(myHop, me.x, me.z);
  }
  gun.visible = isHunter();
  recoil = Math.max(0, recoil - dt * 6);
  gun.position.set(0.2, -0.2 + recoil * 0.02, -0.42 + recoil * 0.08);
  gun.rotation.x = recoil * 0.25;
  const flash = gun.userData.flash;
  flash.material.opacity = Math.max(0, flash.material.opacity - dt * 14);
  placeCamera();
  findTarget();
  if (target) {
    const p = PROP_BY_ID[target.prop];
    highlight.visible = true;
    highlight.position.set(target.x, target.y + p.size[1] / 2, target.z);
    highlight.rotation.set(0, target.yaw, 0);
    highlight.scale.set(p.size[0] + 0.04, p.size[1] + 0.04, p.size[2] + 0.04);
  } else highlight.visible = false;
  effects.update(dt);
  world.update(dt);
  renderer.render(world.scene, camera);
  hurt = Math.max(0, hurt - dt * 1.5);
  const hurtEl = $('#ph-hurt');
  if (hurtEl) hurtEl.style.opacity = hurt;
}

let lastFrame = performance.now();
function loop() {
  if (!live() || !gfx?.canvas.isConnected) { loopOn = false; return; }
  const now = performance.now();
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  stepSim(dt);
  if (state.me.alive === false && !isHunter()) updateWatch();
  drawFrame(dt);
  updateButtons();
  requestAnimationFrame(loop);
}
function startLoop() {
  if (loopOn) return;
  loopOn = true;
  lastFrame = performance.now();
  requestAnimationFrame(loop);
}

// ---------- touch controls ----------

function attachStick(area) {
  const knob = area.querySelector('.tk-knob');
  const ring = area.querySelector('.tk-ring');
  let id = null;
  let origin = null;
  const R = 48;
  area.addEventListener('pointerdown', (e) => {
    if (id != null) return;
    e.preventDefault();
    id = e.pointerId;
    area.setPointerCapture(e.pointerId);
    const r = area.getBoundingClientRect();
    origin = { x: e.clientX, y: e.clientY };
    for (const el of [ring, knob]) Object.assign(el.style, { display: 'block', left: `${e.clientX - r.left}px`, top: `${e.clientY - r.top}px` });
  });
  area.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    e.preventDefault();
    let dx = e.clientX - origin.x;
    let dy = e.clientY - origin.y;
    const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    input.fx = dx / R;
    input.fy = -dy / R;
    const r = area.getBoundingClientRect();
    Object.assign(knob.style, { left: `${origin.x + dx - r.left}px`, top: `${origin.y + dy - r.top}px` });
  });
  const end = (e) => {
    if (e.pointerId !== id) return;
    id = null;
    input.fx = input.fy = 0;
    ring.style.display = knob.style.display = 'none';
  };
  area.addEventListener('pointerup', end);
  area.addEventListener('pointercancel', end);
}

function attachLook(area) {
  let id = null;
  let lx = 0;
  let ly = 0;
  area.addEventListener('pointerdown', (e) => {
    if (id != null || e.target.closest('button')) return;
    e.preventDefault();
    id = e.pointerId;
    area.setPointerCapture(e.pointerId);
    lx = e.clientX; ly = e.clientY;
  });
  area.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    e.preventDefault();
    input.dyaw -= (e.clientX - lx) * LOOK_PER_PX;
    input.dpitch -= (e.clientY - ly) * LOOK_PER_PX;
    lx = e.clientX; ly = e.clientY;
  });
  const end = (e) => { if (e.pointerId === id) id = null; };
  area.addEventListener('pointerup', end);
  area.addEventListener('pointercancel', end);
}

window.addEventListener('keydown', (e) => {
  if (!live() || e.target.closest?.('input')) return;
  if (e.code === 'Space') { e.preventDefault(); jump(); return; }
  if (e.code === 'KeyF' || e.code === 'Enter') { fire(); return; }
  if (e.code === 'KeyE') { morph(); return; }
  if (e.code === 'KeyQ') { dropDecoy(); return; }
  if (e.code === 'KeyL') { toggleLock(); return; }
  keys.add(e.code);
  if (e.code.startsWith('Arrow')) e.preventDefault();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

/** Undo an accidental zoom: back to 1×, scrolled to the top, no stuck touches, screen rebuilt. */
function resetView() {
  const meta = document.querySelector('meta[name="viewport"]');
  const normal = 'width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover';
  if (meta) {
    meta.setAttribute('content', `${normal}, user-scalable=no`);
    setTimeout(() => meta.setAttribute('content', normal), 300);
  }
  document.activeElement?.blur?.();
  window.scrollTo(0, 0);
  keys.clear();
  Object.assign(input, { fx: 0, fy: 0, dyaw: 0, dpitch: 0, jump: false });
  lastKey = null;
  render();
  banner('View reset', 700);
}

// ---------- screens ----------

const screen = (...kids) => h('main', { class: 'screen enter' }, kids);
const hearts = (hp, max) => '❤️'.repeat(Math.max(0, hp)) + '🤍'.repeat(Math.max(0, max - hp));

function lobbyScreen(s) {
  const count = s.players.filter((p) => p.connected).length;
  const vip = s.players.find((p) => p.vip);
  return screen(
    h('div', { class: 'big-emoji', text: '🪑' }),
    h('h2', { class: 'center', text: `You’re in, ${s.me.name}!` }),
    h('p', { class: 'center muted', text: `${count} player${count === 1 ? '' : 's'} · half of you will hide as props, half will hunt.` }),
    h('p', { class: 'center muted small', text: 'Hold your phone upright (portrait) to play.' }),
    s.me.vip
      ? h('button', {
        class: 'btn block', disabled: count < s.minPlayers, text: count < s.minPlayers ? `Need ${s.minPlayers - count} more` : 'Start Prop Hunt!',
        onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); }
      })
      : h('p', { class: 'center muted', text: `Waiting for ${vip?.name ?? 'the ★ player'} to start.` }),
    h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
  );
}

function hudStatus(s) {
  const left = s.players.filter((p) => p.role === 'prop' && p.alive).length;
  if (isHunter()) return `🎭 ${left} hidden`;
  return hearts(s.me.hp, s.me.maxHp);
}

function picker(s) {
  return h('div', { class: 'ph-picker', id: 'ph-picker', hidden: !pickerOpen },
    h('div', { class: 'ph-picker-head' },
      h('b', { id: 'ph-picker-title', text: `Become a prop · ${s.me.hideSwapsLeft ?? 0} swap${s.me.hideSwapsLeft === 1 ? '' : 's'} left` }),
      h('button', { class: 'ph-x', type: 'button', text: '✕', onclick: () => { pickerOpen = false; $('#ph-picker').hidden = true; } })),
    h('div', { class: 'ph-picker-grid' },
      PROPS.map((p) => h('button', {
        type: 'button', class: `ph-pick${p.id === s.me.prop ? ' on' : ''}`, disabled: !(s.me.hideSwapsLeft > 0) && p.id !== s.me.prop,
        onclick: () => morph(p.id)
      },
        h('span', { class: 'ph-pick-emoji', text: p.emoji }),
        h('span', { class: 'ph-pick-name', text: p.name }),
        h('span', { class: 'ph-pick-hp', text: `${'❤️'.repeat(p.hp)} ${p.speed > 1 ? '⚡' : p.speed < 1 ? '🐢' : ''}` })))));
}

function gameScreen(s) {
  const g = ensureGfx();
  const hunter = isHunter();
  const found = !hunter && s.me.alive === false;
  const stick = h('div', { class: 'tk-stick' }, h('div', { class: 'tk-ring' }), h('div', { class: 'tk-knob' }), !found && h('span', { class: 'tk-hint', text: 'move' }));
  const look = h('div', { class: 'tk-look' },
    !found && h('span', { class: 'tk-hint', text: 'drag to look' }),
    hunter && h('button', { class: 'tk-fire ph-fire', id: 'ph-fire', type: 'button', 'aria-label': 'Fire', onpointerdown: (e) => { e.preventDefault(); fire(); } },
      h('span', { text: '🔫' }), h('span', { id: 'ph-ammo', class: 'tk-boost-count' })),
    !found && h('button', { class: `tk-fire ph-jump${hunter ? ' small' : ''}`, type: 'button', 'aria-label': 'Jump', onpointerdown: (e) => { e.preventDefault(); jump(); } },
      h('span', { text: '⤒' }), h('span', { class: 'tk-boost-count', text: 'JUMP' })));
  attachStick(stick);
  attachLook(look);
  if (!g.lookAttached) { attachLook(g.canvas); g.lookAttached = true; }
  const toolbar = !hunter && !found && h('div', { class: 'ph-tools' },
    s.phase === 'hide' && h('button', { class: 'ph-tool', type: 'button', text: '🎭 Pick', onclick: () => { pickerOpen = !pickerOpen; $('#ph-picker').hidden = !pickerOpen; } }),
    h('button', { class: 'ph-tool hot', id: 'ph-become', type: 'button', onclick: () => morph() }),
    h('button', { class: 'ph-tool', id: 'ph-lock', type: 'button', onclick: toggleLock }),
    h('button', { class: 'ph-tool', id: 'ph-decoy', type: 'button', onclick: dropDecoy }));
  const prop = myProp();
  const reveal = s.phase === 'countdown' && h('div', { class: 'tk-reveal' },
    h('div', { class: 'tk-reveal-emoji', text: hunter ? '🔫' : prop.emoji }),
    h('h2', { text: hunter ? 'You’re a HUNTER' : 'You’re a PROP!' }),
    h('p', { text: hunter
      ? `You’ll be blindfolded for ${s.settings.hide}s while the props hide. Then find them! You have ${RULES.ammo} bullets, and shooting furniture wastes them. Blood means you hit a player.`
      : `You start as a ${prop.name.toLowerCase()} ${prop.emoji}. You have ${s.settings.hide}s to hide before the hunters come in, and can swap disguise ${RULES.hideSwaps} times while hiding (🎭 Pick, or aim at a prop and tap ✨ Become), then ${RULES.switches} more times once the hunt starts.` }),
    h('div', { class: 'tk-reveal-count', 'data-countdown': '' }));
  const blind = hunter && s.phase === 'hide' && h('div', { class: 'tk-reveal ph-blind' },
    h('div', { class: 'tk-reveal-emoji', text: '🙈' }),
    h('h2', { text: 'Blindfolded!' }),
    h('p', { text: 'The props are hiding. Get ready…' }),
    h('div', { class: 'tk-reveal-count', 'data-countdown': '' }));
  return h('main', { class: `tk-game ph-game ${hunter ? 'is-hunter' : 'is-prop'}` },
    g.canvas,
    h('div', { id: 'ph-hurt', class: 'ph-hurt' }),
    hunter && h('div', { class: 'ph-cross' }),
    !hunter && h('div', { class: 'ph-cross ph-cross-prop' }),
    h('div', { class: 'tk-hud' },
      h('span', { class: 'tk-role', text: hunter ? '🔫 HUNTER' : found ? '💀 FOUND' : `${prop.emoji} ${prop.name.toUpperCase()}` }),
      h('span', { class: 'tk-hp', id: 'ph-hp', text: hudStatus(s) }),
      hunter && h('span', { class: 'tk-role', id: 'ph-hud-ammo' }),
      h('span', { class: 'timer', 'data-timer': '' })),
    h('div', { id: 'ph-phase', class: 'tk-headstart ph-phase', hidden: s.phase !== 'hide' || hunter, text: 'Hide! Hunters are blindfolded' }),
    h('div', { id: 'ph-banner', class: 'tk-banner', hidden: true }),
    h('div', { class: 'tk-controls' }, stick, look),
    toolbar,
    !hunter && h('div', { class: 'ph-rotate', id: 'ph-rotate', hidden: !locked },
      h('span', { text: '⟲' }),
      h('input', {
        type: 'range', id: 'ph-rotate-input', min: -180, max: 180, step: 1, value: toDeg(me.propYaw), 'aria-label': 'Rotate your prop',
        oninput: (e) => { me.propYaw = World.normAngle((Number(e.target.value) * Math.PI) / 180); }
      }),
      h('span', { text: '⟳' })),
    !hunter && picker(s),
    h('button', { class: 'tk-reset', type: 'button', text: '⟲ Reset view', onpointerdown: (e) => e.stopPropagation(), onclick: resetView }),
    h('div', { class: 'tk-rotate' }, h('div', { class: 'tk-reveal-emoji', text: '📱' }), h('h2', { text: 'Turn your phone upright' }), h('p', { text: 'Prop Hunt is played in portrait.' })),
    found && h('div', { class: 'ph-watch' },
      h('div', { class: 'ph-watch-title', text: '💀 You were found! Watching the props still hidden:' }),
      h('div', { class: 'ph-watch-row' },
        h('button', { class: 'btn ghost ph-watch-btn', type: 'button', text: '◀', onclick: () => cycleWatch(-1) }),
        h('b', { id: 'ph-watch-name', class: 'ph-watch-name' }),
        h('button', { class: 'btn ghost ph-watch-btn', type: 'button', text: '▶', onclick: () => cycleWatch(1) }))),
    reveal,
    blind
  );
}

function endScreen(s) {
  const r = s.result || {};
  const hunter = isHunter();
  const won = (r.winner === 'hunters' && hunter) || (r.winner === 'props' && !hunter);
  const title = r.winner === 'hunters' ? 'Every prop was found!' : r.winner === 'props'
    ? (r.reason === 'ammo' ? 'The hunters ran out of ammo!' : 'The props survived!') : 'Everyone left';
  const sorted = [...s.players].sort((a, b) => b.score - a.score);
  return screen(
    h('div', { class: 'big-emoji', text: r.winner === 'hunters' ? '🎯' : '🎭' }),
    h('h2', { class: 'center', text: title }),
    h('p', { class: 'center', text: r.winner ? (won ? 'You win!' : 'You lose!') : '' }),
    (r.kills || []).map((k) => h('p', { class: 'center muted', text: `${nameOf(k.by)} found ${nameOf(k.victim)} (${PROP_BY_ID[k.prop]?.emoji ?? ''} ${PROP_BY_ID[k.prop]?.name.toLowerCase() ?? ''})` })),
    h('div', { class: 'mini-board' },
      sorted.map((p, i) => h('div', { class: p.id === s.me.id ? 'me' : '', style: { '--c': p.color } },
        h('span', { text: `${i + 1}. ${p.name} ${p.role === 'hunter' ? '🔫' : PROP_BY_ID[p.prop]?.emoji ?? '🎭'}` }),
        h('span', { text: `${p.score} pt${p.score === 1 ? '' : 's'}` })))),
    s.me.vip && h('button', { class: 'btn block', text: 'Play again (swap sides)', onclick: () => socket.emit('game:again') }),
    !s.me.vip && h('p', { class: 'center muted', text: 'The ★ player can start another round.' }),
    h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
  );
}

setInterval(() => {
  const el = $('[data-countdown]');
  if (el && Timer.deadline) el.textContent = Math.max(1, Math.ceil((Timer.deadline - Date.now()) / 1000));
}, 100);

// ---------- render ----------

function render() {
  const s = state;
  if (!s || s.role !== 'player') return;
  let key;
  let build;
  switch (s.phase) {
    case 'lobby':
      key = `lobby:${s.me.vip}:${s.players.filter((p) => p.connected).length}`;
      build = () => lobbyScreen(s);
      break;
    case 'countdown':
    case 'hide':
    case 'hunt':
      key = `game:${s.phase}:${s.me.prop}:${s.me.alive}`;
      build = () => gameScreen(s);
      break;
    case 'end':
      key = `end:${s.me.vip}`;
      build = () => endScreen(s);
      break;
    default:
      if (reloadForUnknownPhase(s.phase)) return;
      key = `unknown:${s.phase}`;
      build = () => screen(h('h2', { class: 'center', text: 'Hang tight…' }));
  }
  // New round: start from where the server put us.
  const rk = `${s.players.map((p) => `${p.id}:${p.role}`).join()}:${live() ? 'live' : s.phase}`;
  if (rk !== roundKey) {
    roundKey = rk;
    if (live()) {
      Object.assign(me, { x: s.me.x, y: s.me.y, z: s.me.z, vy: 0, onGround: true, yaw: s.me.yaw, pitch: 0, propYaw: s.me.propYaw });
      if (gfx) clearOthers();
      lastFire = 0;
      morphReadyAt = 0;
      locked = false;
      pickerOpen = s.phase !== 'hunt' && s.me.role === 'prop';
    }
  }
  if (s.me.morphIn > 0) morphReadyAt = Math.max(morphReadyAt, Date.now() + s.me.morphIn);
  if (s.phase === 'hunt' && pickerOpen) pickerOpen = false;
  if (key !== lastKey) {
    lastKey = key;
    document.body.classList.toggle('tk-playing', live());
    app.replaceChildren(build());
  }
  const hp = $('#ph-hp');
  if (hp) hp.textContent = hudStatus(s);
  updateButtons();
  Timer.set(s.remaining);
  if (live()) startLoop();
}

