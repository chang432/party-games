'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room } = require('../server/games/turkey/game');
const World = require('../public/turkey/world.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rooms = [];
test.after(() => rooms.forEach((r) => r.destroy()));

function setup(names = ['a', 'b', 'c']) {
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

/** Start and skip the countdown and the head start. */
function hunt(room) {
  assert.ok(room.start());
  assert.equal(room.phase, 'countdown');
  room.clearTimer();
  room.beginHunt();
  room.headStartUntil = 0;
  const turkey = room.turkey;
  const pilgrims = room.list.filter((p) => p !== turkey);
  return { turkey, pilgrims };
}

/** Put two players in an open corridor (row 9 has a long clear run) facing each other. */
function lineUp(shooter, target) {
  Object.assign(shooter, { x: 20.5, y: 9.5, a: 0 });
  Object.assign(target, { x: 25.5, y: 9.5 });
}

test('world: the map is closed, connected and full of obstacles', () => {
  assert.equal(World.MAP.length, World.H);
  for (const row of World.MAP) assert.equal(row.length, World.W);
  for (let x = 0; x < World.W; x++) assert.ok(World.isSolid(x, 0) && World.isSolid(x, World.H - 1));
  const obstacles = World.MAP.join('').replace(/[#.]/g, '').length;
  assert.ok(obstacles > 60, `lots of obstacles (${obstacles})`);
  // Every open tile can be reached from the pilgrims' spawn.
  const seen = new Set(['1,21']);
  const stack = [[1, 21]];
  while (stack.length) {
    const [x, y] = stack.pop();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = `${x + dx},${y + dy}`;
      if (!World.isSolid(x + dx, y + dy) && !seen.has(k)) { seen.add(k); stack.push([x + dx, y + dy]); }
    }
  }
  assert.equal(seen.size, World.MAP.join('').split('.').length - 1);
  for (const [x, y] of [...World.PILGRIM_SPAWNS, ...World.TURKEY_SPAWNS]) assert.equal(World.collides(x, y), false);
});

test('world: movement slides along walls, rays and sight lines stop at walls', () => {
  const [x, y] = World.move(1.5, 1.5, -5, 0); // straight into the left wall
  assert.ok(x >= 1 + World.RULES.radius - 1e-9 && y === 1.5);
  const [x2, y2] = World.move(1.5, 1.5, -1, 1); // diagonal into the wall: slides down
  assert.ok(y2 > 1.5 && x2 < 1.5);
  assert.equal(World.castRay(1.5, 21.5, 0).tile, 'W');
  assert.ok(Math.abs(World.castRay(1.5, 21.5, 0).dist - 10.5) < 1e-9);
  assert.ok(World.lineOfSight(20.5, 9.5, 25.5, 9.5));
  assert.equal(World.lineOfSight(1.5, 1.5, 1.5, 22.5), false);
  assert.ok(World.rayHitsCircle(0, 0, 0, 5, 0.3, 0.5) > 4);
  assert.equal(World.rayHitsCircle(0, 0, Math.PI, 5, 0, 0.5), null, 'behind you');
});

test('start: exactly one turkey, everyone placed, pilgrims held during the head start', () => {
  const { room, players } = setup();
  assert.ok(room.start());
  const roles = players.map((p) => room.roleOf(p));
  assert.equal(roles.filter((r) => r === 'turkey').length, 1);
  assert.equal(room.playerView(room.turkey).me.role, 'turkey');
  room.clearTimer();
  room.beginHunt();
  const pilgrim = players.find((p) => p !== room.turkey);
  const before = { x: pilgrim.x, y: pilgrim.y };
  room.movePlayer(pilgrim, { x: before.x + 0.1, y: before.y, a: 1 });
  assert.deepEqual({ x: pilgrim.x, y: pilgrim.y }, before, 'pilgrims wait for the head start');
  assert.equal(pilgrim.a, 1, 'but can look around');
  const t = room.turkey;
  t.lastMoveAt = Date.now() - 100;
  const startX = t.x;
  room.movePlayer(t, { x: t.x - 0.3, y: t.y, a: Math.PI });
  assert.ok(Math.abs(t.x - (startX - 0.3)) < 1e-9, 'the turkey runs');
  assert.equal(room.shoot(pilgrim, { a: 0 }).ok, false, 'no shooting during the head start');
});

test('moves: speed is limited, walls are solid, the turkey is much faster', () => {
  const { room } = setup();
  const { turkey, pilgrims } = hunt(room);
  const [p] = pilgrims;
  Object.assign(p, { x: 20.5, y: 9.5, lastMoveAt: Date.now() - 100 });
  room.movePlayer(p, { x: 26, y: 9.5, a: 0 }); // teleport attempt
  assert.ok(p.x - 20.5 < 0.6, `clamped (${p.x})`);
  Object.assign(p, { x: 1.5, y: 1.5, lastMoveAt: Date.now() - 1000 });
  room.movePlayer(p, { x: 0.2, y: 1.5, a: 0 }); // into the border wall
  assert.ok(p.x >= 1 + World.RULES.radius - 1e-9);
  assert.ok(World.RULES.turkeySpeed > World.RULES.pilgrimSpeed * 1.6);
  Object.assign(turkey, { x: 20.5, y: 9.5, lastMoveAt: Date.now() - 500 });
  room.movePlayer(turkey, { x: 22.8, y: 9.5, a: 0 });
  assert.ok(turkey.x > 22.5, 'the turkey covers ground fast');
});

test('shooting: hits through clear air, blocked by walls, cooldown and brief invulnerability', () => {
  const { room, sent } = setup();
  const { turkey, pilgrims } = hunt(room);
  const [p1, p2] = pilgrims;
  lineUp(p1, turkey);
  room.history = [];
  const r1 = room.shoot(p1, { a: 0 });
  assert.deepEqual([r1.hit, r1.damage], [true, true]);
  assert.equal(room.hp, World.RULES.turkeyHp - 1);
  assert.equal(room.shoot(p1, { a: 0 }).ok, false, 'reloading');
  lineUp(p2, turkey);
  p2.y = 9.6;
  const r2 = room.shoot(p2, { a: 0 });
  assert.equal(r2.hit, true);
  assert.equal(r2.damage, false, 'invulnerable for a moment after a hit');
  assert.ok(sent.some((m) => m.event === 'shot' && m.sid === 'host'));
  assert.equal(room.shoot(turkey, { a: 0 }).ok, false, 'turkeys can’t shoot');
  // A wall in the way
  Object.assign(p1, { x: 1.5, y: 21.5, lastFireAt: 0 });
  Object.assign(turkey, { x: 14.5, y: 21.5 });
  room.lastHitAt = 0;
  assert.equal(room.shoot(p1, { a: 0 }).hit, false);
});

test('three hits and the pilgrims win; the shooter gets the most points', () => {
  const { room } = setup();
  const { turkey, pilgrims } = hunt(room);
  const [p1, p2] = pilgrims;
  for (let i = 0; i < World.RULES.turkeyHp; i++) {
    lineUp(p1, turkey);
    p1.lastFireAt = 0;
    room.lastHitAt = 0;
    room.shoot(p1, { a: 0 });
  }
  assert.equal(room.phase, 'end');
  assert.deepEqual(room.result, { winner: 'pilgrims', killerId: p1.id });
  assert.deepEqual([p1.score, p2.score, turkey.score], [2, 1, 0]);
  assert.equal(p1.hits, 3);
});

test('the clock runs out and the turkey wins; next game picks a new turkey', () => {
  const { room } = setup();
  const { turkey } = hunt(room);
  room.endGame('turkey');
  assert.equal(room.result.winner, 'turkey');
  assert.equal(turkey.score, 3);
  assert.ok(room.backToLobby());
  room.start();
  assert.notEqual(room.turkeyId, turkey.id, 'someone who hasn’t been the turkey yet');
});

test('the TV only sees the turkey when a pilgrim does', () => {
  const { room, sent } = setup();
  const { turkey, pilgrims } = hunt(room);
  for (const p of pilgrims) Object.assign(p, { x: 1.5, y: 21.5 });
  Object.assign(turkey, { x: 29.5, y: 1.5 });
  sent.length = 0;
  room.sendSnapshot();
  const hostSnap = sent.find((m) => m.sid === 'host' && m.event === 'snap').payload;
  assert.equal(hostSnap.spotted, false);
  assert.ok(!hostSnap.p.some(([id]) => id === turkey.id));
  const phoneSnap = sent.find((m) => m.sid !== 'host' && m.event === 'snap').payload;
  assert.ok(phoneSnap.p.some(([id]) => id === turkey.id), 'phones need it to draw it when it’s in view');
  lineUp(pilgrims[0], turkey);
  sent.length = 0;
  room.sendSnapshot();
  assert.equal(sent.find((m) => m.sid === 'host').payload.spotted, true);
});

test('a turkey that leaves ends the round after a grace period', async () => {
  const { room } = setup();
  const { turkey } = hunt(room);
  room.detach(turkey, `sock-${turkey.name.toLowerCase()}`);
  await wait(250);
  assert.equal(room.phase, 'end');
  assert.equal(room.result.winner, null);
});

test('sockets: start, move, shoot and snapshots over the wire', async () => {
  const { server, io } = createServer();
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const call = (sock, event, payload) => new Promise((resolve) => sock.emit(event, payload, resolve));
  const host = connect(url);
  const created = await call(host, 'host:create', { game: 'turkey' });
  assert.ok(created.ok);
  let snaps = 0;
  host.on('snap', () => { snaps += 1; });
  const phones = [connect(url), connect(url)];
  const states = [null, null];
  phones.forEach((s, i) => s.on('state', (st) => { states[i] = st; }));
  for (const [i, s] of phones.entries()) assert.ok((await call(s, 'player:join', { code: created.code, name: `p${i}`, game: 'turkey' })).ok);
  assert.ok((await call(phones[0], 'game:start')).ok);
  for (let i = 0; i < 100 && states[0]?.phase !== 'playing'; i++) await wait(10);
  assert.equal(states[0].phase, 'playing');
  assert.equal(new Set(states.map((s) => s.me.role)).size, 2, 'one turkey, one pilgrim');
  await wait(200);
  assert.ok(snaps > 0);
  const pilgrimIdx = states.findIndex((s) => s.me.role === 'pilgrim');
  const res = await call(phones[pilgrimIdx], 'player:shoot', { a: 0 });
  assert.equal(res.ok, true);
  const html = await (await fetch(`${url}/turkey/play`)).text();
  assert.ok(html.includes('/turkey/world.js') && html.includes('/turkey/render.js'));
  for (const s of [host, ...phones]) s.close();
  io.close();
  server.close();
});

test('boosts: the turkey has 3, each makes it faster for a moment, pilgrims have none', () => {
  const { room, sent } = setup();
  const { turkey, pilgrims } = hunt(room);
  assert.equal(room.hostView().boostsLeft, 3);
  assert.equal(room.boost(pilgrims[0]).ok, false, 'pilgrims can’t boost');

  // Unboosted: a 2-tile hop in 200 ms is too far for the turkey.
  Object.assign(turkey, { x: 20.5, y: 9.5, lastMoveAt: Date.now() - 200 });
  room.movePlayer(turkey, { x: 22.5, y: 9.5, a: 0 });
  assert.ok(turkey.x < 22.1, `clamped without a boost (${turkey.x})`);

  const res = room.boost(turkey);
  assert.deepEqual([res.ok, res.left], [true, 2]);
  assert.ok(sent.some((m) => m.event === 'boost' && m.sid === 'host'));
  assert.ok(room.hostView().boosting > 0);
  assert.equal(room.boost(turkey).ok, false, 'one at a time');

  // Boosted: the same hop is fine.
  Object.assign(turkey, { x: 20.5, y: 9.5, lastMoveAt: Date.now() - 200 });
  room.movePlayer(turkey, { x: 22.5, y: 9.5, a: 0 });
  assert.ok(Math.abs(turkey.x - 22.5) < 1e-9, `accepted while boosting (${turkey.x})`);
  // …but not a teleport.
  Object.assign(turkey, { x: 20.5, y: 9.5, lastMoveAt: Date.now() - 100 });
  room.movePlayer(turkey, { x: 26, y: 9.5, a: 0 });
  assert.ok(turkey.x < 22.5);

  room.boostUntil = 0;
  assert.ok(room.boost(turkey).ok);
  room.boostUntil = 0;
  assert.ok(room.boost(turkey).ok);
  room.boostUntil = 0;
  assert.deepEqual(room.boost(turkey), { ok: false, error: 'No boosts left!' });
  assert.equal(room.playerView(turkey).boostsLeft, 0);

  room.endGame('turkey');
  room.backToLobby();
  room.start();
  assert.equal(room.boostsLeft, 3, 'fresh boosts every round');
});

test('up to 14 players: everyone gets their own colour and spawn spot', () => {
  const names = Array.from({ length: 14 }, (_, i) => `p${i}`);
  const { room, players } = setup(names);
  assert.equal(players.length, 14);
  assert.equal(room.join('one-too-many').error, 'That room is full.');
  assert.equal(new Set(players.map((p) => p.color)).size, 14);
  assert.ok(room.start());
  const spots = new Set(players.map((p) => `${p.x},${p.y}`));
  assert.equal(spots.size, 14, 'nobody spawns on top of anyone');
  for (const p of players) assert.equal(World.collides(p.x, p.y), false);
});
