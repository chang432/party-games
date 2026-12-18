'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room } = require('../server/games/bowfight/game');
const W = require('../public/bowfight/world');

/** Finds a power that hits the target from `x` at this angle, by trying them in order. */
function powerToHit(terrain, from, target, angle = 45) {
  const face = Math.sign(target.x - from.x);
  for (let p = 0.3; p <= 1; p += 0.002) {
    const r = W.simulate(terrain, [from, target], new Map([[from.id, { shoot: { angle, power: p, face } }]]));
    if (r.hits.length) return { power: p, result: r };
  }
  return null;
}

test('terrain: the same seed makes the same map, and there is always a mountain around the middle', () => {
  assert.deepEqual([...W.makeTerrain(42)], [...W.makeTerrain(42)]);
  for (let seed = 1; seed <= 200; seed++) {
    const t = W.makeTerrain(seed);
    let top = 0;
    for (let i = 1; i < W.N; i++) if (t[i] < t[top]) top = i;
    const x = top * W.SAMPLE;
    assert.ok(x > W.WORLD_W * 0.4 && x < W.WORLD_W * 0.6, `seed ${seed}: highest point at ${x}`);
    const spawnY = Math.max(W.groundY(t, W.spawnSpots('L', 1)[0]), W.groundY(t, W.spawnSpots('R', 1)[0]));
    assert.ok(spawnY - t[top] > 150, `seed ${seed}: the mountain stands well above the spawns`);
  }
});

test('spawns: each team at its own end, one step apart or more', () => {
  const l = W.spawnSpots('L', 6);
  const r = W.spawnSpots('R', 6);
  assert.ok(Math.max(...l) < W.WORLD_W * 0.3 && Math.min(...r) > W.WORLD_W * 0.7);
  for (let i = 1; i < 6; i++) assert.ok(Math.abs(l[i] - l[i - 1]) >= W.STEP_PX);
});

test('moving: up to 5 steps, never off the edge or up a cliff', () => {
  const flat = new Float64Array(W.N).fill(700);
  assert.equal(W.allowedSteps(flat, 1000, 5), 5);
  assert.equal(W.allowedSteps(flat, 1000, -3), -3);
  assert.equal(W.allowedSteps(flat, W.EDGE + W.STEP_PX * 2, -5), -2, 'stops at the edge');
  const cliff = new Float64Array(W.N).fill(700);
  for (let i = 0; i < W.N; i++) if (i * W.SAMPLE >= 1100) cliff[i] = 600; // a 100-high wall at x=1100
  assert.equal(W.allowedSteps(cliff, 1000, 5), 2, 'two steps to the foot of the wall, then too steep');
  assert.equal(W.allowedSteps(cliff, 1200, -5), -5, 'stepping down is fine');
  assert.deepEqual(W.sanitizePlan({ move: 9 }), { move: 5 });
  assert.deepEqual(W.sanitizePlan({ shoot: { angle: 200, power: 0.5, face: -3 } }), { shoot: { angle: 90, power: 0.5, face: -1 } });
  assert.equal(W.sanitizePlan({ shoot: { angle: 10, power: 0 } }), null, 'a bow that isn’t pulled back');
});

test('shooting: the preview arc is where the arrow really goes; body 25, head 50; teammates are safe', () => {
  const t = W.makeTerrain(7);
  const a = { id: 'a', team: 'L', x: 300, face: 1, hp: 100 };
  const b = { id: 'b', team: 'R', x: 2900, face: -1, hp: 100 };
  const found = powerToHit(t, a, b);
  assert.ok(found, 'some power hits');
  const hit = found.result.hits[0];
  assert.equal(hit.dmg, W.DAMAGE[hit.part]);
  assert.equal(found.result.archers.find((q) => q.id === 'b').hp, 100 - hit.dmg);
  // The arc the phone shows passes the spot the arrow hit.
  const arc = W.arc(t, a.x, { angle: 45, power: found.power, face: 1 });
  const near = Math.min(...arc.map(([x, y]) => Math.hypot(x - hit.x, y - hit.y)));
  assert.ok(near < 40, `arc passes the hit (${near.toFixed(1)} away)`);
  // The same shot at a teammate standing there goes straight through.
  const mate = { ...b, team: 'L' };
  const r = W.simulate(t, [a, mate], new Map([['a', { shoot: { angle: 45, power: found.power, face: 1 } }]]));
  assert.equal(r.hits.length, 0);
  assert.equal(r.arrows[0].end.kind, 'ground');
});

test('everything happens at once: an archer who walks away can dodge, and the dead stop walking', () => {
  const t = new Float64Array(W.N).fill(700);
  const a = { id: 'a', team: 'L', x: 400, face: 1, hp: 100 };
  const b = { id: 'b', team: 'R', x: 2000, face: -1, hp: 100 };
  const { power } = powerToHit(t, a, b);
  const shot = ['a', { shoot: { angle: 45, power, face: 1 } }];
  const dodge = W.simulate(t, [a, b], new Map([shot, ['b', { move: 5 }]]));
  assert.equal(dodge.hits.length, 0, 'b walked out of the way while the arrow flew');
  assert.equal(dodge.archers.find((q) => q.id === 'b').x, 2000 + 5 * W.STEP_PX);

  // Two archers shoot each other at the same time: both arrows fly, both land.
  const low = { ...b, hp: 25 };
  const both = W.simulate(t, [{ ...a, hp: 25 }, low], new Map([shot, ['b', { shoot: { angle: 45, power, face: -1 } }]]));
  assert.equal(both.deaths.length, 2);
  assert.equal(W.winnerOf(both.archers.map((q) => ({ team: q.id === 'a' ? 'L' : 'R', hp: q.hp }))), 'draw');

  // Knocked out mid-walk by a fast, flat shot: they stop where they fell.
  assert.equal(W.walkX({ from: 0, dir: 1, n: 5, dieAt: W.STEP_TIME * 1.5 }, 99), W.STEP_PX * 1.5);
  const walker = { id: 'c', team: 'R', x: 700, face: -1, hp: 25 };
  const r = W.simulate(t, [a, walker], new Map([['a', { shoot: { angle: 0, power: 1, face: 1 } }], ['c', { move: 5 }]]));
  assert.equal(r.deaths.length, 1);
  assert.ok(r.deaths[0].t < 5 * W.STEP_TIME, 'hit while still walking');
  const c = r.archers.find((q) => q.id === 'c');
  assert.ok(c.x > 700 && c.x < 700 + 5 * W.STEP_PX, `stopped part way (${c.x})`);
  assert.equal(c.alive, false);
});

// ---------- room ----------

function setup(names = ['ann', 'bob']) {
  const room = new Room('TEST', () => {});
  const players = names.map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  assert.ok(room.start());
  return { room, players };
}

test('room: teams start at opposite ends; a turn plays once everyone standing has locked in', () => {
  const { room, players } = setup();
  const [ann, bob] = players;
  assert.equal(ann.team, 'L');
  assert.equal(bob.team, 'R');
  assert.equal(room.phase, 'planning');
  assert.ok(room.archers.get(ann.id).x < room.archers.get(bob.id).x);
  assert.equal(room.setPlan(ann, { shoot: { angle: 30, power: 0 } }).ok, false);
  assert.ok(room.setPlan(ann, { move: 3 }).ok);
  assert.equal(room.phase, 'planning', 'waits for Bob');
  assert.ok(room.unsetPlan(ann));
  assert.ok(room.setPlan(ann, { move: 3 }).ok);
  const x0 = room.archers.get(ann.id).x;
  assert.ok(room.setPlan(bob, { shoot: { angle: 45, power: 0.5, face: -1 } }).ok);
  assert.equal(room.phase, 'playing');
  const replay = room.hostView().replay;
  assert.equal(replay.plans.length, 2);
  assert.equal(replay.arrows.length, 1);
  assert.ok(room.archers.get(ann.id).x > x0, 'Ann walked');
  assert.equal(room.stats.get(bob.id).shots, 1);
  room.destroy();
});

test('room: teammates see each other’s plans live; the other team and the TV never do', () => {
  const sent = [];
  const room = new Room('TEST', (sock, ev, payload) => sent.push({ sock, ev, payload }));
  const [ann, cat, bob] = ['ann', 'cat', 'bob'].map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  room.setTeam(cat, 'L');
  room.setTeam(bob, 'R');
  assert.ok(room.start());
  sent.length = 0;
  assert.ok(room.setDraft(ann, { shoot: { angle: 40, power: 0.7, face: 1 } }));
  const relayed = sent.filter((m) => m.ev === 'plans');
  assert.deepEqual(relayed.map((m) => m.sock), ['sock-cat'], 'only to Ann’s teammate');
  assert.equal(relayed[0].payload.plans[0].shoot.angle, 40);
  assert.equal(relayed[0].payload.plans[0].locked, false);
  assert.equal(room.playerView(bob).teamPlans.length, 0);
  assert.equal(JSON.stringify(room.hostView()).includes('teamPlans'), false);
  assert.ok(room.setPlan(ann, { shoot: { angle: 41, power: 0.7, face: 1 } }).ok);
  const seen = room.playerView(cat).teamPlans;
  assert.equal(seen.length, 1);
  assert.equal(seen[0].locked, true);
  room.destroy();
});

test('room: the last team standing wins; the dead don’t plan', () => {
  const { room, players } = setup();
  const [ann, bob] = players;
  room.archers.get(bob.id).hp = 25;
  // Put them close on flat-ish ground and find a shot that lands.
  const t = room.terrain;
  const a = { id: ann.id, team: 'L', ...room.archers.get(ann.id) };
  const b = { id: bob.id, team: 'R', ...room.archers.get(bob.id) };
  const found = powerToHit(t, a, b, 40);
  assert.ok(found);
  assert.ok(room.setPlan(ann, { shoot: { angle: 40, power: found.power, face: 1 } }).ok);
  assert.ok(room.setPlan(bob, { move: 0 }).ok);
  assert.equal(room.phase, 'playing');
  assert.equal(room.archers.get(bob.id).hp, 0);
  assert.equal(room.setPlan(bob, { move: 1 }).ok, false);
  room.timer._onTimeout(); room.clearTimer();
  assert.equal(room.phase, 'end');
  assert.equal(room.winner, 'L');
  assert.equal(room.stats.get(ann.id).kills, 1);
  assert.ok(room.backToLobby());
  assert.equal(room.phase, 'lobby');
  room.destroy();
});

// ---------- end to end over sockets ----------

const call = (sock, event, payload) => new Promise((resolve) => sock.emit(event, payload, resolve));
const waitFor = (sock, pred, ms = 5000) =>
  new Promise((resolve, reject) => {
    if (sock.lastState && pred(sock.lastState)) return resolve(sock.lastState);
    const t = setTimeout(() => reject(new Error('timed out waiting for state')), ms);
    const on = (s) => { if (pred(s)) { clearTimeout(t); sock.off('state', on); resolve(s); } };
    sock.on('state', on);
  });

test('over sockets: join, pick teams, plan, play turns', async (t) => {
  const ctx = createServer();
  await new Promise((r) => ctx.server.listen(0, r));
  const url = `http://localhost:${ctx.server.address().port}`;
  const sockets = [];
  const open = () => { const s = connect(url, { transports: ['websocket'], forceNew: true }); sockets.push(s); return s; };
  t.after(() => { sockets.forEach((s) => s.close()); ctx.io.close(); ctx.server.close(); });

  const host = open();
  host.on('state', (s) => { host.lastState = s; });
  const created = await call(host, 'host:create', { game: 'bowfight' });
  assert.ok(created.ok);
  const bots = [];
  for (const name of ['ann', 'bob', 'cat']) {
    const b = open();
    b.on('state', (s) => { b.lastState = s; });
    assert.ok((await call(b, 'player:join', { code: created.code, name, game: 'bowfight' })).ok);
    bots.push(b);
  }
  // A teammate's live aim arrives as a 'plans' event.
  const live = new Promise((resolve) => bots[2].on('plans', resolve));
  assert.ok((await call(bots[2], 'player:team', { team: 'L' })).ok);
  await waitFor(host, (s) => s.players.filter((p) => p.team === 'L').length === 2);
  assert.ok((await call(host, 'game:start')).ok);
  await waitFor(bots[0], (s) => s.phase === 'planning' && s.turn === 1);
  assert.ok((await call(bots[0], 'player:draft', { shoot: { angle: 50, power: 0.4, face: 1 } })).ok);
  assert.equal((await live).plans[0].shoot.angle, 50);

  for (let turn = 1; turn <= 2; turn++) {
    await Promise.all(bots.map((b) => waitFor(b, (s) => s.phase === 'planning' && s.turn === turn)));
    for (const [i, b] of bots.entries()) {
      const plan = i === 1 ? { move: -2 } : { shoot: { angle: 45, power: 0.3, face: b.lastState.me.team === 'L' ? 1 : -1 } };
      assert.ok((await call(b, 'player:plan', plan)).ok);
    }
    const played = await waitFor(host, (s) => s.phase === 'playing' && s.replay?.turn === turn);
    assert.equal(played.replay.plans.length, 3);
    assert.equal(played.replay.arrows.length, 2);
  }
});
