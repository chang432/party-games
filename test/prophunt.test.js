'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room, hunterCount } = require('../server/games/prophunt/game');
const World = require('../public/prophunt/world.js');

const { RULES } = World;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rooms = [];
test.after(() => rooms.forEach((r) => r.destroy()));

function setup(names = ['a', 'b', 'c', 'd']) {
  const sent = [];
  const room = new Room('TEST', (sid, event, payload) => sent.push({ sid, event, payload }));
  rooms.push(room);
  room.hostSocketId = 'host';
  const players = names.map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  return { room, players, sent };
}

/** Start and skip straight to the hunt (or the hide phase). */
function begin(room, phase = 'hunt') {
  assert.ok(room.start());
  assert.equal(room.phase, 'countdown');
  room.useLayout(0); // these tests aim at furniture where the map puts it
  room.clearTimer();
  room.beginHide();
  if (phase === 'hunt') { room.clearTimer(); room.beginHunt(); }
  const hunters = room.list.filter((p) => room.isHunter(p));
  const props = room.list.filter((p) => !room.isHunter(p));
  return { hunters, hunter: hunters[0], props, prop: props[0] };
}

// An open strip of workshop floor (z = 35.5, x 25…35) with nothing in the way.
const AIM_PITCH = (propHeight, dist) => Math.atan2(propHeight / 2 - RULES.eyeHeight, dist);
function lineUp(hunter, prop, propId = 'crate', dist = 6) {
  Object.assign(hunter, { x: 26, y: 0, z: 35.5, yaw: -Math.PI / 2, pitch: 0, lastFireAt: 0 });
  Object.assign(prop, { x: 26 + dist, y: 0, z: 35.5, prop: propId, propYaw: 0, hp: World.PROP_BY_ID[propId].hp, history: [] });
  return { yaw: -Math.PI / 2, pitch: AIM_PITCH(World.PROP_BY_ID[propId].size[1], dist) };
}
const park = (...ps) => ps.forEach((p, i) => Object.assign(p, { x: 6 + i, y: 3, z: 38, history: [] }));

test('world: 41 props, furniture fits the map, spawns are free, stairs lead upstairs', () => {
  assert.equal(World.PROPS.length, 41);
  for (const id of ['car', 'sofa', 'bunny']) assert.ok(World.PROP_BY_ID[id], id);
  const sizes = World.PROPS.map((p) => p.size[0] * p.size[1] * p.size[2]);
  assert.ok(Math.max(...sizes) / Math.min(...sizes) > 100, 'props range a lot in size');
  assert.ok(World.DECOYS.length >= 60, 'plenty of decoys');
  for (const id of new Set(World.DECOYS.map((d) => d.prop))) assert.ok(World.PROP_BY_ID[id], id);
  const overlap = (a, b) => [0, 1, 2].every((i) => a.min[i] < b.max[i] - 1e-3 && a.max[i] > b.min[i] + 1e-3);
  for (const d of World.DECOYS) {
    const box = World.propAABB(d.prop, d.x, d.y, d.z, d.yaw);
    for (const m of World.BOXES) assert.ok(!overlap(box, m), `${d.id} (${d.prop}) is inside the map`);
  }
  for (const s of World.PROP_SPAWNS) assert.equal(World.collides(...s, World.propBody('crate'), World.STATIC_SOLIDS), null);
  for (const d of World.DECOYS) assert.ok(!World.DOORWAYS.some((dw) => overlap(World.propAABB(d.prop, d.x, d.y, d.z, d.yaw), dw)), `${d.id} (${d.prop}) blocks an entrance`);
  for (const s of World.HUNTER_SPAWNS) assert.equal(World.collides(...s, World.HUNTER_BODY, World.STATIC_SOLIDS), null);
  // Walk up both staircases.
  for (const [x, z] of [[5.8, 21.5], [38.3, 26.5]]) {
    const st = { x, y: 0, z, vy: 0, onGround: true };
    for (let i = 0; i < 300; i++) World.step(st, 0, RULES.hunterSpeed / 60, false, 1 / 60, World.HUNTER_BODY);
    assert.ok(Math.abs(st.y - 3) < 1e-6, `reached the upper floor from ${x},${z} (y=${st.y})`);
  }
});

test('world: two houses, a yard with a shed and treehouse, fixtures you can’t become', () => {
  assert.ok(World.W >= 70 && World.D >= 55, 'the map has an outside');
  const overlap = (a, b) => [0, 1, 2].every((i) => a.min[i] < b.max[i] - 1e-3 && a.max[i] > b.min[i] + 1e-3);
  const kinds = new Set(World.FIXTURES.map((f) => f.kind));
  for (const k of ['bed', 'desk', 'dresser', 'poster', 'coffeeTable', 'sideTable', 'workbench', 'oak']) assert.ok(kinds.has(k), k);
  for (const f of World.FIXTURES) assert.ok(!World.PROP_BY_ID[f.kind], `${f.kind} is not a prop`);
  // Decoys never sit inside a wall or a fixture.
  for (const d of World.DECOYS) {
    const b = World.propAABB(d.prop, d.x, d.y, d.z, d.yaw);
    for (const m of World.MAP_SOLIDS) assert.ok(!overlap(b, m), `${d.id} (${d.prop}) overlaps ${m.mat}`);
  }
  // Fixtures block shots like walls do.
  const bed = World.FIXTURES.find((f) => f.kind === 'bed');
  const hit = World.rayMap([bed.x, bed.y + 2, bed.z], [0, -1, 0], 5);
  assert.equal(hit.mat, 'fixture');
  // Climb to the treehouse deck and onto house B's roof.
  const walk = (s, moves) => { for (const [dx, dz, n] of moves) for (let i = 0; i < n; i++) World.step(s, dx / 60, dz / 60, false, 1 / 60, World.HUNTER_BODY); return s; };
  assert.ok(Math.abs(walk({ x: 24.4, y: 0, z: 50.5, vy: 0, onGround: true }, [[4.3, 0, 120]]).y - 3.4) < 1e-6, 'treehouse');
  const roof = walk({ x: 69.1, y: 0, z: 39.5, vy: 0, onGround: true }, [[0, -4.3, 140], [-4.3, 0, 60]]);
  assert.ok(Math.abs(roof.y - 3.25) < 1e-6 && roof.x < 67, `house B roof (${roof.x}, ${roof.y})`);
});

test('world: jumping, walls and turned props', () => {
  const s = { x: 25, y: 0, z: 17.5, vy: 0, onGround: true };
  World.step(s, 0, 0, true, 1 / 60, World.HUNTER_BODY);
  let peak = 0;
  for (let i = 0; i < 120; i++) { World.step(s, 0, 0, false, 1 / 60, World.HUNTER_BODY); peak = Math.max(peak, s.y); }
  assert.ok(peak > 1.1 && peak < 1.5, `jump height ${peak}`);
  assert.equal(s.y, 0);
  // A wall stops you
  const w = { x: 1.5, y: 0, z: 30, vy: 0, onGround: true };
  for (let i = 0; i < 30; i++) World.step(w, -0.07, 0, false, 1 / 60, World.HUNTER_BODY);
  assert.ok(w.x >= 0.6 + RULES.hunterRadius - 1e-9, 'the hedge stops you');
  // A couch turned 90° is long along z, not x
  const o = [20, 0.4, 17.5];
  assert.equal(World.rayProp(o, [1, 0, 0], 'couch', 21.2, 0, 17.5, 0, 50) != null, true);
  assert.equal(World.rayProp(o, [1, 0, 0], 'couch', 21, 0, 18.3, 0, 50), null, 'unturned: too short to reach z=17.5');
  assert.ok(World.rayProp(o, [1, 0, 0], 'couch', 21, 0, 18.3, Math.PI / 2, 50) > 0.4, 'turned: long along z');
});

test('start: half hunt, half hide; hunters are blindfolded while props hide', () => {
  assert.equal(hunterCount(2), 1);
  assert.equal(hunterCount(5), 2);
  assert.equal(hunterCount(12), 6);
  const { room, players, sent } = setup(['a', 'b', 'c', 'd', 'e']);
  const { hunters, props } = begin(room, 'hide');
  assert.equal(hunters.length, 2);
  assert.equal(props.length, 3);
  for (const p of props) assert.ok(World.PROP_BY_ID[p.prop]);
  assert.equal(room.phase, 'hide');
  // a prop can move, a hunter can't
  const prop = props[0];
  Object.assign(prop, { x: 20, y: 0, z: 13, prop: 'crate' }); // open front lawn
  prop.lastMoveAt = Date.now() - 100;
  const start = { x: prop.x, z: prop.z };
  assert.ok(room.movePlayer(prop, { x: prop.x + 0.2, y: prop.y, z: prop.z, yaw: 0, pitch: 0 }));
  assert.ok(Math.abs(prop.x - start.x - 0.2) < 1e-9);
  const h = hunters[0];
  const hx = h.x;
  sent.length = 0;
  room.movePlayer(h, { x: h.x + 0.3, y: 0, z: h.z, yaw: 0, pitch: 0 });
  assert.equal(h.x, hx);
  assert.ok(sent.some((m) => m.event === 'fix' && m.sid === h.socketId));
  assert.equal(room.shoot(h, { yaw: 0, pitch: 0 }).ok, false, 'no shooting while blindfolded');
  // Hunters' phones don't get props' positions while blindfolded; the TV never does.
  sent.length = 0;
  room.sendSnapshot();
  const snapFor = (sid) => sent.find((m) => m.sid === sid && m.event === 'snap').payload.p.map((e) => e[0]);
  const propIds = props.map((p) => p.id);
  assert.ok(!snapFor('host').some((id) => propIds.includes(id)));
  assert.ok(!snapFor(h.socketId).some((id) => propIds.includes(id)));
  assert.ok(propIds.every((id) => snapFor(prop.socketId).includes(id)));
  room.clearTimer();
  room.beginHunt();
  sent.length = 0;
  room.sendSnapshot();
  assert.ok(propIds.every((id) => snapFor(h.socketId).includes(id)), 'hunters see props once the hunt starts');
  assert.ok(propIds.every((id) => snapFor('host').includes(id)), 'the TV gets them for its chase cam once the hunt is on');
  void players;
});

test('shooting a prop draws blood; enough hits find them and give ammo back', () => {
  const { room, sent } = setup(['a', 'b']);
  const { hunter, prop } = begin(room);
  const aim = lineUp(hunter, prop, 'barrel');
  const ammo = hunter.ammo;
  sent.length = 0;
  const res = room.shoot(hunter, aim);
  assert.equal(res.ok, true);
  assert.equal(res.kind, 'blood');
  assert.equal(prop.hp, World.PROP_BY_ID.barrel.hp - 1);
  assert.equal(hunter.ammo, ammo - 1);
  const shot = sent.find((m) => m.event === 'shot' && m.sid === 'host').payload;
  assert.equal(shot.kind, 'blood');
  assert.equal(shot.victim, prop.id);
  assert.ok(Math.abs(shot.to[0] - (32 - 0.325)) < 0.05, `blood at the barrel's surface (${shot.to})`);
  assert.equal(room.shoot(hunter, aim).ok, false, 'fire rate is limited');
  for (let i = 1; i < World.PROP_BY_ID.barrel.hp; i++) { hunter.lastFireAt = 0; room.shoot(hunter, aim); }
  assert.equal(prop.alive, false);
  assert.equal(hunter.kills, 1);
  assert.equal(hunter.ammo, ammo - World.PROP_BY_ID.barrel.hp + RULES.killAmmo);
  assert.equal(room.phase, 'end');
  assert.equal(room.result.winner, 'hunters');
  assert.equal(hunter.score, 3 + 1);
});

test('shooting furniture just wastes a bullet; running dry hands the props the win', () => {
  const { room, sent } = setup(['a', 'b']);
  const { hunter, prop } = begin(room);
  park(prop);
  // Aim at a known decoy: the barrels by the warehouse door.
  const d = World.DECOYS.find((x) => x.prop === 'barrel' && x.x === 35 && x.z === 33);
  Object.assign(hunter, { x: 35, y: 0, z: 36.5, lastFireAt: 0 });
  const aim = { yaw: 0, pitch: Math.atan2(0.5 - RULES.eyeHeight, 3.5) };
  sent.length = 0;
  const res = room.shoot(hunter, aim);
  assert.equal(res.kind, 'decoy');
  assert.equal(sent.find((m) => m.event === 'shot').payload.decoyId, d.id);
  assert.equal(prop.hp, World.PROP_BY_ID[prop.prop].hp);
  // A wall shot
  hunter.lastFireAt = 0;
  assert.equal(room.shoot(hunter, { yaw: Math.PI, pitch: 0 }).kind, 'wall');
  hunter.ammo = 1;
  hunter.lastFireAt = 0;
  room.shoot(hunter, { yaw: Math.PI, pitch: 0 });
  assert.equal(room.phase, 'end');
  assert.equal(room.result.winner, 'props');
  assert.equal(room.result.reason, 'ammo');
  assert.equal(prop.score, 3 + 1);
});

test('morphing: pick anything while hiding, copy what you point at during the hunt', () => {
  const { room } = setup(['a', 'b']);
  const { prop } = begin(room, 'hide');
  assert.equal(prop.hideSwapsLeft, RULES.hideSwaps);
  assert.equal(room.morph(prop, { prop: 'fridge' }).ok, true);
  assert.equal(prop.prop, 'fridge');
  assert.equal(prop.hp, World.PROP_BY_ID.fridge.hp);
  assert.equal(room.morph(prop, { prop: 'nope' }).ok, false);
  // a few swaps while hiding, then no more until the hunt
  for (let i = 1; i < RULES.hideSwaps; i++) assert.equal(room.morph(prop, { prop: i % 2 ? 'barrel' : 'fridge' }).ok, true);
  assert.equal(room.morph(prop, { prop: 'mug' }).error, 'No swaps left until the hunt starts!');
  assert.equal(room.playerView(prop).me.hideSwapsLeft, 0);
  room.clearTimer();
  room.beginHunt();
  assert.equal(room.morph(prop, { prop: 'mug' }).ok, false, 'no free picks once the hunt starts');
  const d = World.DECOYS.find((x) => x.prop === 'tire' && x.y === 0 && x.x === 32);
  Object.assign(prop, { x: 30, y: 0, z: 35.5 });
  const res = room.morph(prop, { decoy: d.id });
  assert.equal(res.ok, true);
  assert.equal(prop.prop, 'tire');
  assert.equal(prop.propYaw, d.yaw);
  assert.equal(room.morph(prop, { decoy: d.id }).ok, false, 'power recharges');
  prop.lastMorphAt = 0;
  Object.assign(prop, { x: 2, y: 3, z: 20 });
  assert.equal(room.morph(prop, { decoy: d.id }).error, 'Too far away!');
  // Damage carries over in proportion
  prop.lastMorphAt = 0;
  const cone = World.DECOYS.find((x) => x.prop === 'cone' && x.y === 0);
  Object.assign(prop, { x: cone.x + 2, y: 0, z: cone.z, prop: 'couch', hp: 2 }); // 2 of 4
  assert.equal(room.morph(prop, { decoy: cone.id }).ok, true);
  assert.equal(prop.hp, 1); // half of a cone's 2
  // Only two switches once the hunt is on (picking while hiding was free).
  assert.equal(prop.switchesLeft, 0);
  prop.lastMorphAt = 0;
  assert.equal(room.morph(prop, { decoy: cone.id }).error, 'No switches left this round!');
  assert.equal(room.playerView(prop).me.switchesLeft, 0);
});

test('morphing into something bigger pushes you out of the wall', () => {
  const { room } = setup(['a', 'b']);
  const { prop } = begin(room, 'hide');
  room.morph(prop, { prop: 'mug' });
  Object.assign(prop, { x: 4.4 + 0.15, y: 0, z: 35.5 }); // hugging house A's west wall as a mug
  const res = room.morph(prop, { prop: 'crate' });
  assert.equal(res.ok, true);
  assert.equal(World.collides(prop.x, prop.y, prop.z, World.propBody('crate'), World.STATIC_SOLIDS), null);
});

test('props can drop two decoys that hunters can’t tell apart (and that block movement)', () => {
  const { room } = setup(['a', 'b']);
  const { prop, hunter } = begin(room);
  Object.assign(prop, { x: 30, y: 0, z: 35.5, yaw: -Math.PI / 2, prop: 'crate', propYaw: 0 });
  park(hunter);
  assert.equal(room.dropDecoy(prop).ok, true);
  assert.equal(room.dropDecoy(prop).ok, true);
  assert.equal(room.dropDecoy(prop).ok, false);
  assert.equal(room.drops.length, 2);
  const view = room.playerView(hunter);
  assert.equal(view.drops.length, 2);
  assert.ok(!('by' in view.drops[0]), 'drops don’t say whose they are');
  const d = room.drops[0];
  assert.ok(World.collides(d.x, 0, d.z, World.HUNTER_BODY, room.solids));
  // and shooting one is a miss
  park(prop);
  Object.assign(hunter, { x: d.x - 4, y: 0, z: d.z, lastFireAt: 0 });
  assert.equal(room.shoot(hunter, { yaw: -Math.PI / 2, pitch: Math.atan2(0.45 - RULES.eyeHeight, 4 - 0.45) }).kind, 'decoy');
});

test('moves are checked: no teleporting, no walking through walls', () => {
  const { room, sent } = setup(['a', 'b']);
  const { hunter, prop } = begin(room);
  park(prop);
  Object.assign(hunter, { x: 29, y: 0, z: 35.5 });
  hunter.lastMoveAt = Date.now() - 50;
  room.movePlayer(hunter, { x: 37, y: 0, z: 35.5, yaw: 0, pitch: 0 });
  assert.ok(hunter.x - 29 < 1, `clamped (moved ${hunter.x - 29})`);
  assert.ok(sent.some((m) => m.event === 'fix'));
  // into the container
  Object.assign(hunter, { x: 31, y: 0, z: 31 });
  hunter.lastMoveAt = Date.now() - 100;
  room.movePlayer(hunter, { x: 31, y: 0, z: 30.2, yaw: 0, pitch: 0 });
  assert.equal(hunter.z, 31);
  // through a thin wall in one (laggy) jump: the house/warehouse wall at x 16–16.4
  Object.assign(hunter, { x: 20.8, y: 0, z: 28 });
  hunter.lastMoveAt = Date.now() - 1000;
  room.movePlayer(hunter, { x: 19.4, y: 0, z: 28, yaw: 0, pitch: 0 });
  assert.equal(hunter.x, 20.8);
  // but up a stair step is fine
  Object.assign(hunter, { x: 38.3, y: 0, z: 26.5 });
  hunter.lastMoveAt = Date.now() - 200;
  room.movePlayer(hunter, { x: 38.3, y: 0.3, z: 27.3, yaw: 0, pitch: 0 });
  assert.equal(hunter.y, 0.3);
});

test('the clock running out means the props win; survivors score', () => {
  const { room } = setup(['a', 'b', 'c', 'd']);
  const { hunters, props } = begin(room);
  room.endGame('props');
  for (const p of props) assert.equal(p.score, 4);
  for (const p of hunters) assert.equal(p.score, 0);
  const end = room.hostView();
  assert.ok(end.players.filter((p) => p.role === 'prop').every((p) => World.PROP_BY_ID[p.prop]), 'end screen reveals the disguises');
  assert.ok(room.backToLobby());
  assert.equal(room.phase, 'lobby');
  // next round: the props hunt
  room.start();
  for (const p of props) assert.ok(room.isHunter(p));
});

test('every round shuffles the furniture into a fresh, valid layout that every screen gets', () => {
  const overlap = (a, b) => [0, 1, 2].every((i) => a.min[i] < b.max[i] - 1e-3 && a.max[i] > b.min[i] + 1e-3);
  for (const seed of [1, 7, 99, 123456789]) {
    const L = World.makeLayout(seed);
    assert.equal(L.decoys.length, World.DECOYS.length);
    const changed = L.decoys.filter((d, i) => d.prop !== World.DECOYS[i].prop || d.x !== World.DECOYS[i].x || d.z !== World.DECOYS[i].z).length;
    assert.ok(changed > L.decoys.length / 3, `seed ${seed}: ${changed} decoys changed`);
    const boxes = L.decoys.map((d) => World.propAABB(d.prop, d.x, d.y, d.z, d.yaw));
    boxes.forEach((b, i) => {
      assert.ok(!World.MAP_SOLIDS.some((m) => overlap(b, m)), `seed ${seed}: ${L.decoys[i].prop} inside the map`);
      for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlap(b, boxes[j]), `seed ${seed}: decoys ${i} and ${j} overlap`);
    });
    for (const sp of World.PROP_SPAWNS) assert.equal(World.collides(...sp, World.propBody('crate'), L.solids), null);
    // No decoy ever sits in a doorway, stairway or other entrance.
    boxes.forEach((b, i) => assert.ok(!World.DOORWAYS.some((dw) => overlap(b, dw)), `seed ${seed}: ${L.decoys[i].prop} blocks an entrance`));
    for (const sp of World.HUNTER_SPAWNS) assert.equal(World.collides(...sp, World.HUNTER_BODY, L.solids), null);
    // The big furniture stays put.
    L.decoys.forEach((d, i) => { if (['couch', 'sofa', 'tv', 'fridge', 'piano', 'car'].includes(World.DECOYS[i].prop)) assert.deepEqual(d, World.DECOYS[i]); });
    // Same seed, same layout; and it survives packing for the wire.
    assert.deepEqual(World.makeLayout(seed).decoys, L.decoys);
    assert.deepEqual(World.unpackLayout(World.packLayout(L)).decoys, L.decoys);
  }
  // The room picks a new one each round and sends it to phones and the TV.
  const { room, sent } = setup(['a', 'b']);
  room.start();
  const first = room.layout.seed;
  assert.ok(first > 0);
  const msgs = sent.filter((m) => m.event === 'layout');
  assert.ok(msgs.some((m) => m.sid === 'host') && msgs.some((m) => m.sid === 'sock-a') && msgs.some((m) => m.sid === 'sock-b'));
  assert.equal(room.hostView().layoutSeed, first);
  room.endGame('props');
  room.backToLobby();
  room.start();
  assert.notEqual(room.layout.seed, first);
  // A phone that reconnects gets the layout again.
  sent.length = 0;
  room.attach(room.list[0], 'sock-again');
  assert.ok(sent.some((m) => m.sid === 'sock-again' && m.event === 'layout'));
});

test('props start as a random prop', () => {
  const seen = new Set();
  for (let i = 0; i < 12; i++) {
    const { room } = setup(['a', 'b']);
    const { prop } = begin(room, 'hide');
    seen.add(prop.prop);
    assert.ok(World.PROP_BY_ID[prop.prop] && !['car', 'sofa'].includes(prop.prop));
  }
  assert.ok(seen.size >= 4, `varied starting props (${[...seen]})`);
});

test('hunters carry plenty of ammo', () => {
  assert.ok(RULES.ammo >= 100);
  const { room } = setup(['a', 'b']);
  const { hunter } = begin(room);
  assert.equal(hunter.ammo, RULES.ammo);
});

test('views never tell anyone what a prop is during the game', () => {
  const { room } = setup(['a', 'b', 'c']);
  const { hunter, prop } = begin(room);
  for (const v of [room.hostView(), room.playerView(hunter)]) {
    for (const p of v.players) assert.equal(p.prop, null);
    assert.equal(v.team, undefined);
  }
  assert.equal(room.playerView(prop).me.prop, prop.prop);
});

test('socket flow: host + phones play a round', async () => {
  const { server } = createServer();
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const socks = [];
  const open = () => { const s = connect(url, { transports: ['websocket'] }); socks.push(s); return s; };
  const ask = (s, ev, p) => new Promise((r) => s.emit(ev, p, r));
  try {
    const host = open();
    const made = await ask(host, 'host:create', { game: 'prophunt' });
    assert.ok(made.ok);
    const phones = [open(), open()];
    for (const [i, s] of phones.entries()) {
      s.on('state', (st) => { s.lastState = st; });
      assert.ok((await ask(s, 'player:join', { code: made.code, name: `p${i}`, game: 'prophunt' })).ok);
    }
    assert.ok((await ask(host, 'game:start')).ok);
    await wait(150); // countdown → hide at TIME_SCALE 0.01
    const st = phones[0].lastState;
    assert.ok(['hide', 'hunt'].includes(st.phase), st.phase);
    const propPhone = phones.find((s) => s.lastState.me.role === 'prop');
    const r = await ask(propPhone, 'player:morph', { prop: 'duck' });
    assert.ok(r.ok || st.phase === 'hunt');
  } finally {
    socks.forEach((s) => s.close());
    await new Promise((r) => server.close(r));
  }
});
