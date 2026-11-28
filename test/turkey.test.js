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
  const turkeys = room.aliveTurkeys;
  const pilgrims = room.list.filter((p) => !room.isTurkey(p));
  return { turkeys, turkey: turkeys[0], pilgrims };
}

/** Put a shooter in an open corridor (row 9 has a long clear run) facing a target. */
function lineUp(shooter, target) {
  Object.assign(shooter, { x: 20.5, y: 9.5, a: 0, lastFireAt: 0 });
  Object.assign(target, { x: 25.5, y: 9.5 });
}
/** Park other turkeys well out of the way. */
const park = (...ps) => ps.forEach((p, i) => Object.assign(p, { x: 1.5 + i, y: 1.5 }));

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

test('two turkeys with 4+ players, one with 2–3; pilgrims held during the head start', () => {
  for (const [n, expected] of [[2, 1], [3, 1], [4, 2], [14, 2]]) {
    const { room } = setup(Array.from({ length: n }, (_, i) => `p${i}`));
    room.start();
    assert.equal(room.turkeys.size, expected, `${n} players`);
    room.destroy();
  }
  const { room, players } = setup(['a', 'b', 'c', 'd', 'e']);
  room.start();
  const roles = players.map((p) => room.playerView(p).me.role);
  assert.equal(roles.filter((r) => r === 'turkey').length, 2);
  room.clearTimer();
  room.beginHunt();
  const pilgrim = players.find((p) => !room.isTurkey(p));
  const before = { x: pilgrim.x, y: pilgrim.y };
  room.movePlayer(pilgrim, { x: before.x + 0.1, y: before.y, a: 1 });
  assert.deepEqual({ x: pilgrim.x, y: pilgrim.y }, before, 'pilgrims wait for the head start');
  assert.equal(pilgrim.a, 1, 'but can look around');
  const t = room.aliveTurkeys[0];
  t.lastMoveAt = Date.now() - 100;
  const startX = t.x;
  room.movePlayer(t, { x: t.x - 0.3, y: t.y, a: Math.PI });
  assert.ok(Math.abs(t.x - (startX - 0.3)) < 1e-9, 'turkeys run straight away');
  assert.equal(room.shoot(pilgrim, { a: 0 }).ok, false, 'no shooting during the head start');
});

test('moves: speed is limited, walls are solid, turkeys are much faster', () => {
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

test('shooting: 3-second reload, walls block, brief invulnerability after a hit', () => {
  assert.equal(World.RULES.fireCooldownMs, 3000);
  const { room } = setup(['a', 'b', 'c', 'd']);
  const { turkeys, pilgrims } = hunt(room);
  const [t1, t2] = turkeys;
  const [p1, p2] = pilgrims;
  park(t2);
  lineUp(p1, t1);
  const r1 = room.shoot(p1, { a: 0 });
  assert.deepEqual([r1.hit, r1.damage], [true, true]);
  assert.equal(room.turkeyState(t1).hp, World.RULES.turkeyHp - 1);
  p1.lastFireAt = Date.now() - 2900;
  assert.deepEqual(room.shoot(p1, { a: 0 }), { ok: false, error: 'Reloading…' }, 'still reloading at 2.9s');
  p1.lastFireAt = Date.now() - 3000;
  assert.equal(room.shoot(p1, { a: 0 }).damage, false, 'reloaded at 3s, but the turkey is briefly untouchable');
  lineUp(p2, t1);
  room.turkeyState(t1).lastHitAt = 0;
  assert.equal(room.shoot(p2, { a: 0 }).damage, true);
  assert.equal(room.shoot(t1, { a: 0 }).ok, false, 'turkeys can’t shoot');
  // A wall in the way
  Object.assign(p1, { x: 1.5, y: 21.5, lastFireAt: 0 });
  Object.assign(t1, { x: 14.5, y: 21.5 });
  room.turkeyState(t1).lastHitAt = 0;
  assert.equal(room.shoot(p1, { a: 0 }).hit, false);
});

test('jumping: shots pass under a turkey in the air; jumps have a cooldown', () => {
  const { room } = setup(['a', 'b', 'c', 'd']);
  const { turkeys, pilgrims } = hunt(room);
  const [t1, t2] = turkeys;
  const [p1] = pilgrims;
  park(t2);
  assert.equal(room.jump(p1).ok, false, 'pilgrims can’t jump');
  assert.ok(room.jump(t1).ok);
  assert.equal(room.jump(t1).ok, false, 'cooldown');
  lineUp(p1, t1);
  const res = room.shoot(p1, { a: 0 });
  assert.deepEqual([res.hit, res.damage, res.dodged], [false, false, true]);
  assert.equal(room.turkeyState(t1).hp, World.RULES.turkeyHp);
  // Landed again: now it can be hit.
  room.turkeyState(t1).jumpAt = Date.now() - World.RULES.jumpMs - 1;
  t1.lastFireAt = 0;
  lineUp(p1, t1);
  assert.equal(room.shoot(p1, { a: 0 }).damage, true);
  // A jump only just over (within the rewind window) still counts as a dodge.
  room.turkeyState(t1).lastHitAt = 0;
  room.turkeyState(t1).jumpAt = Date.now() - World.RULES.jumpMs + 50;
  lineUp(p1, t1);
  assert.equal(room.shoot(p1, { a: 0 }).dodged, true);
});

test('both turkeys must be bagged; kills score for the shooter, the win for every pilgrim', () => {
  const { room } = setup(['a', 'b', 'c', 'd']);
  const { turkeys, pilgrims } = hunt(room);
  const [t1, t2] = turkeys;
  const [p1, p2] = pilgrims;
  const bag = (shooter, t, other) => {
    park(other);
    for (let i = 0; i < World.RULES.turkeyHp; i++) {
      lineUp(shooter, t);
      room.turkeyState(t).lastHitAt = 0;
      room.shoot(shooter, { a: 0 });
    }
  };
  bag(p1, t1, t2);
  assert.equal(room.turkeyState(t1).alive, false);
  assert.equal(room.phase, 'playing', 'one turkey left');
  bag(p2, t2, t1);
  assert.equal(room.phase, 'end');
  assert.equal(room.result.winner, 'pilgrims');
  assert.deepEqual(room.result.kills.map((k) => [k.turkeyId, k.by]), [[t1.id, p1.id], [t2.id, p2.id]]);
  assert.deepEqual([p1.score, p2.score, t1.score, t2.score], [3, 3, 0, 0]);
});

test('the clock runs out with a turkey alive: turkeys win; next game rotates the turkeys', () => {
  const { room } = setup(['a', 'b', 'c', 'd']);
  const { turkeys, pilgrims } = hunt(room);
  const [t1, t2] = turkeys;
  room.turkeyState(t1).alive = false; // one got bagged
  room.endGame('turkeys');
  assert.equal(room.result.winner, 'turkeys');
  assert.deepEqual([t1.score, t2.score], [1, 3], 'the survivor scores most');
  assert.ok(room.backToLobby());
  room.start();
  for (const p of pilgrims) assert.ok(room.isTurkey(p), 'the previous pilgrims are the turkeys now');
});

test('the TV never sees a turkey, even when a pilgrim does or a shot hits', () => {
  const { room, sent } = setup(['a', 'b', 'c', 'd']);
  const { turkeys, pilgrims } = hunt(room);
  lineUp(pilgrims[0], turkeys[0]);
  sent.length = 0;
  room.sendSnapshot();
  const hostSnap = sent.find((m) => m.sid === 'host' && m.event === 'snap').payload;
  assert.ok(!hostSnap.p.some(([id]) => room.isTurkey({ id })), 'no turkeys in the TV snapshot');
  const phoneSnap = sent.find((m) => m.sid !== 'host' && m.event === 'snap').payload;
  assert.equal(phoneSnap.p.length, 4, 'phones need everyone to draw what they can see');
  sent.length = 0;
  room.shoot(pilgrims[0], { a: 0 });
  const hostShot = sent.find((m) => m.sid === 'host' && m.event === 'shot').payload;
  assert.equal(hostShot.damage, true);
  assert.equal(hostShot.to, undefined, 'no tracer end point');
  const json = JSON.stringify(room.hostView());
  for (const t of turkeys) assert.ok(!json.includes(`"x":${t.x}`), 'no turkey coordinates in the TV state');
  assert.equal(sent.some((m) => m.event === 'gobble'), false);
  room.jump(turkeys[0]);
  assert.equal(sent.some((m) => m.event === 'jump' && m.sid === 'host'), false, 'jumps aren’t sent to the TV');
});

test('a turkey that leaves flies the coop; if every turkey leaves the round ends', async () => {
  const { room } = setup(['a', 'b']);
  const { turkey } = hunt(room);
  room.detach(turkey, `sock-${turkey.name.toLowerCase()}`);
  await wait(250);
  assert.equal(room.phase, 'end');
  assert.equal(room.result.winner, null);
});

test('boosts: each turkey has 3; boosted moves are accepted, teleports are not', () => {
  const { room, sent } = setup(['a', 'b', 'c', 'd']);
  const { turkeys, pilgrims } = hunt(room);
  const [turkey, other] = turkeys;
  assert.equal(room.boost(pilgrims[0]).ok, false, 'pilgrims can’t boost');
  Object.assign(turkey, { x: 20.5, y: 9.5, lastMoveAt: Date.now() - 200 });
  room.movePlayer(turkey, { x: 22.5, y: 9.5, a: 0 });
  assert.ok(turkey.x < 22.1, `clamped without a boost (${turkey.x})`);
  const res = room.boost(turkey);
  assert.deepEqual([res.ok, res.left], [true, 2]);
  assert.ok(sent.some((m) => m.event === 'boost' && m.sid === 'host'));
  assert.equal(room.boost(turkey).ok, false, 'one at a time');
  Object.assign(turkey, { x: 20.5, y: 9.5, lastMoveAt: Date.now() - 200 });
  room.movePlayer(turkey, { x: 22.5, y: 9.5, a: 0 });
  assert.ok(Math.abs(turkey.x - 22.5) < 1e-9, `accepted while boosting (${turkey.x})`);
  Object.assign(turkey, { x: 20.5, y: 9.5, lastMoveAt: Date.now() - 100 });
  room.movePlayer(turkey, { x: 26, y: 9.5, a: 0 });
  assert.ok(turkey.x < 22.5);
  assert.equal(room.playerView(other).me.boostsLeft, 3, 'each turkey has its own boosts');
  room.turkeyState(turkey).boostUntil = 0;
  room.boost(turkey);
  room.turkeyState(turkey).boostUntil = 0;
  room.boost(turkey);
  room.turkeyState(turkey).boostUntil = 0;
  assert.deepEqual(room.boost(turkey), { ok: false, error: 'No boosts left!' });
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

test('sockets: start, move, jump, shoot and snapshots over the wire', async () => {
  const { server, io } = createServer();
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const call = (sock, event, payload) => new Promise((resolve) => sock.emit(event, payload, resolve));
  const host = connect(url);
  const created = await call(host, 'host:create', { game: 'turkey' });
  assert.ok(created.ok);
  let snaps = 0;
  host.on('snap', () => { snaps += 1; });
  const phones = [connect(url), connect(url), connect(url), connect(url)];
  const states = phones.map(() => null);
  phones.forEach((s, i) => s.on('state', (st) => { states[i] = st; }));
  for (const [i, s] of phones.entries()) assert.ok((await call(s, 'player:join', { code: created.code, name: `p${i}`, game: 'turkey' })).ok);
  assert.ok((await call(phones[0], 'game:start')).ok);
  for (let i = 0; i < 100 && states[0]?.phase !== 'playing'; i++) await wait(10);
  assert.equal(states[0].phase, 'playing');
  assert.equal(states.filter((s) => s.me.role === 'turkey').length, 2);
  await wait(200);
  assert.ok(snaps > 0);
  const turkeyIdx = states.findIndex((s) => s.me.role === 'turkey');
  assert.ok((await call(phones[turkeyIdx], 'player:jump')).ok);
  const pilgrimIdx = states.findIndex((s) => s.me.role === 'pilgrim');
  assert.equal((await call(phones[pilgrimIdx], 'player:shoot', { a: 0 })).ok, true);
  const html = await (await fetch(`${url}/turkey/play`)).text();
  assert.ok(html.includes('/turkey/world.js') && html.includes('/turkey/render.js'));
  for (const s of [host, ...phones]) s.close();
  io.close();
  server.close();
});

test('one gobble a third of the way through reveals the turkeys still alive, once', async () => {
  const { room, sent } = setup(['a', 'b', 'c', 'd']);
  room.updateSettings({ duration: 60 }); // 600 ms at test speed → gobble at ~200 ms
  assert.ok(room.start());
  room.clearTimer();
  room.beginHunt();
  const [t1, t2] = room.aliveTurkeys;
  const v = room.hostView();
  assert.ok(v.gobbleIn > 150 && v.gobbleIn <= 200, `gobble due a third of the way in (${v.gobbleIn})`);
  room.turkeyState(t2).alive = false; // one already bagged
  sent.length = 0;
  await wait(260);
  const gobbles = sent.filter((m) => m.event === 'gobble');
  const toHost = gobbles.find((m) => m.sid === 'host');
  assert.ok(toHost, 'the TV hears it');
  assert.deepEqual(toHost.payload.spots.map((s) => s.id), [t1.id], 'only turkeys still alive');
  assert.equal(toHost.payload.spots[0].x, +t1.x.toFixed(2));
  assert.ok(gobbles.length >= 4, 'every phone hears it too');
  assert.equal(room.hostView().gobbleIn, null, 'done');
  sent.length = 0;
  await wait(250);
  assert.equal(sent.filter((m) => m.event === 'gobble').length, 0, 'only once');
  room.destroy();
});
