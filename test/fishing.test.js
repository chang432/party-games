'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room } = require('../server/games/fishing/game');
const S = require('../public/fishing/sea');

const DT = 0.05;

/** A room with players, stepped by hand (no real-time loop). */
function makeRoom(names = ['ANN', 'BOB']) {
  const sent = [];
  const room = new Room('TEST', (to, event, payload) => sent.push({ to, event, payload }));
  room.manual = true;
  const players = names.map((n, i) => {
    const { player } = room.join(n);
    room.attach(player, `s${i}`);
    return player;
  });
  return { room, players, sent };
}

test('the sea: same seed, same fish; rarer fish are smaller, faster, worth more and deeper', () => {
  assert.deepEqual(S.makeFish(99), S.makeFish(99));
  assert.notDeepEqual(S.makeFish(99), S.makeFish(100));
  for (let k = 1; k < S.TIERS.length; k++) {
    const [a, b] = [S.TIERS[k - 1], S.TIERS[k]];
    assert.ok(b.len < a.len && b.speed > a.speed && b.points > a.points && b.from >= a.from, `${b.name} vs ${a.name}`);
  }
  assert.deepEqual(S.TIERS.map((t) => t.name), ['Useless', 'Basic', 'Common', 'Uncommon', 'Rare', 'Super Rare', 'Epic', 'Legendary', 'Godlike']);
  // Average rarity climbs with depth, and nothing turns up shallower than its tier allows.
  const bands = [[], [], [], []];
  for (let seed = 1; seed <= 200; seed++) {
    for (const f of S.makeFish(seed)) {
      assert.ok(f.y / S.DEPTH >= S.TIERS[f.tier].from, `a ${S.TIERS[f.tier].name} fish at ${f.y}`);
      assert.ok(f.y >= S.FIRST_FISH && f.y <= S.LAST_FISH);
      bands[Math.min(3, Math.floor((f.y / S.DEPTH) * 4))].push(f.tier);
    }
  }
  const avg = bands.map((b) => b.reduce((s, x) => s + x, 0) / b.length);
  for (let i = 1; i < 4; i++) assert.ok(avg[i] > avg[i - 1] + 0.8, `band averages ${avg.map((a) => a.toFixed(2))}`);
  // Fish wrap around past the sides.
  const f = { x0: 10, dir: -1, v: 100, len: 50, h: 20, y: 500 };
  assert.equal(S.fishX(f, 0), 10 - S.MARGIN);
  assert.equal(S.fishX(f, 1), S.W, 'swam out on the left, back in from the right');
});

test('some Epic and rarer fish swim erratically: they double back and weave, and still get caught', () => {
  let erratic = 0;
  let straightRare = 0;
  for (let seed = 1; seed <= 300; seed++) {
    for (const f of S.makeFish(seed)) {
      if (!S.TIERS[f.tier].erratic) { assert.equal(f.wx, undefined, 'only Epic and up'); continue; }
      if (!f.wx) { straightRare++; continue; }
      erratic++;
      const dirs = new Set();
      let ys = [Infinity, -Infinity];
      for (let t = 0; t < 8; t += 0.05) {
        dirs.add(S.fishDir(f, t));
        const y = S.yAt(f, t);
        ys = [Math.min(ys[0], y), Math.max(ys[1], y)];
      }
      assert.equal(dirs.size, 2, 'it turns round now and then');
      assert.ok(ys[1] - ys[0] > 8 && ys[1] - ys[0] <= 2 * S.WIGGLE_Y, `weaves (${ys})`);
    }
  }
  assert.ok(erratic > 50 && straightRare > 10, `some erratic (${erratic}), some straight (${straightRare})`);
  // A hook held on an erratic fish's wavy lane still catches it, where the fish really is.
  const f = { ...S.makeFish(5).find((q) => q.wx), id: 0 };
  const k = { ...S.newHook('a', 300), state: 'sink', steer: 0 };
  let got = [];
  for (let t = S.CAST_S; t < S.CAST_S + 10 && !got.length; t += S.SUBSTEP) {
    k.y = S.yAt(f, t);
    got = S.step([f], [k], new Set(), t, S.SUBSTEP);
    k.state = 'sink';
  }
  assert.equal(got.length, 1, 'caught it');
  assert.ok(Math.abs(got[0].x - k.x) < f.len / 2 + S.HOOK_R + 1);
});

test('a hook lines up, sinks, bites the first fish it touches and reels up with it', () => {
  const fish = [{ id: 0, tier: 3, y: 600, x0: 300 + S.MARGIN, dir: 1, v: 0, len: 56, h: 26 }]; // a still fish at x = 300
  const k = { ...S.newHook('a', 100), steer: 1 };
  const taken = new Set();
  let t = 0;
  // Steer right while lining up: the hook moves but stays at the surface.
  while (t < S.CAST_S - 0.4) { S.step(fish, [k], taken, t, DT); t += DT; }
  assert.equal(k.state, 'wait');
  assert.equal(k.y, 0);
  assert.ok(k.x > 100);
  k.x = 300;
  k.steer = 0;
  let bite = null;
  while (!bite && t < 20) { const got = S.step(fish, [k], taken, t, DT); t += DT; if (got.length) bite = got[0]; }
  assert.ok(bite, 'it bit');
  assert.equal(bite.fid, 0);
  assert.equal(k.state, 'reel');
  assert.ok(k.y < 600 - 13 - S.HOOK_R + 2 && k.y > 600 - 13 - S.HOOK_R - 40, `bit at the top of the fish, now heading up (${k.y})`);
  assert.equal(k.castX, 300, 'the boat stays where the hook dropped');
  while (k.state !== 'up') { S.step(fish, [k], taken, t, DT); t += DT; }
  assert.equal(k.y, 0);
  assert.deepEqual(k.catches, [0]);
});

test('on the way up, every fish the hook touches comes too; fish already taken are gone for everyone', () => {
  const still = (id, tier, x, y) => ({ id, tier, y, x0: x + S.MARGIN, dir: 1, v: 0, len: S.TIERS[tier].len, h: S.TIERS[tier].len * 0.46 });
  const fish = [still(0, 4, 400, 900), still(1, 1, 200, 500), still(2, 2, 200, 300)];
  const a = { ...S.newHook('a', 400), steer: 0 };
  const b = { ...S.newHook('b', 200), steer: 0 };
  const taken = new Set();
  let t = 0;
  const log = [];
  while ((a.state !== 'up' || b.state !== 'up') && t < 30) {
    log.push(...S.step(fish, [a, b], taken, t, DT));
    t += DT;
    // Once A has its bite, swing it under B's column on the way up.
    if (a.state === 'reel') a.x = 200;
  }
  // B bites fish 2 first (shallowest in its column); A bites fish 0 deep, then collects fish 1 coming up.
  assert.deepEqual(b.catches, [2]);
  assert.deepEqual(a.catches, [0, 1]);
  assert.deepEqual(log.map((c) => c.fid), [2, 0, 1]);
  assert.equal(S.pointsFor(fish, a.catches), S.TIERS[4].points + S.TIERS[1].points);
});

test('a hook that touches the sea floor comes back up empty', () => {
  const k = { ...S.newHook('a', 360), steer: 0 };
  const taken = new Set();
  let t = 0;
  while (k.state !== 'up' && t < 60) { S.step([], [k], taken, t, DT); t += DT; }
  assert.equal(k.bottomed, true);
  assert.deepEqual(k.catches, []);
  assert.ok(t < S.CAST_S + S.DEPTH / S.SINK_V + S.DEPTH / S.REEL_V + 1);
});

const stillCritter = (id, kind, x, y) => {
  const size = kind === 'chest' ? S.CHEST : S.CRITTERS[kind];
  return { id, kind, y, x0: x + S.MARGIN, dir: 1, v: 0, len: size.len, h: size.h, bob: 0, ph: 0 };
};

test('critters: same seed, same sharks and jellyfish, and the fish are unchanged by them', () => {
  assert.deepEqual(S.makeCritters(7), S.makeCritters(7));
  const c = S.makeCritters(7);
  assert.ok(c.some((q) => q.kind === 'shark') && c.some((q) => q.kind === 'jelly'));
  for (const q of c) if (q.kind !== 'chest') assert.ok(q.y >= S.FIRST_FISH && q.y <= S.LAST_FISH);
});

test('a shark snaps the line: the hook and everything on it are lost', () => {
  const still = (id, tier, x, y) => ({ id, tier, y, x0: x + S.MARGIN, dir: 1, v: 0, len: S.TIERS[tier].len, h: S.TIERS[tier].len * 0.46 });
  const fish = [still(0, 4, 300, 1200)];
  const critters = [stillCritter(0, 'shark', 300, 600)];
  const k = { ...S.newHook('a', 300), steer: 0 };
  const taken = new Set();
  const events = [];
  let t = 0;
  // Steer around the shark on the way down, bite the fish, then reel straight into the shark.
  while (!S.done(k) && t < 40) {
    k.x = k.state === 'sink' && k.y < 700 ? 500 : 300;
    S.step(fish, [k], taken, t, DT, critters, events);
    t += DT;
  }
  assert.equal(k.state, 'snap');
  assert.equal(k.snapped, true);
  assert.deepEqual(k.catches, []);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].lost, [0]);
  assert.ok(Math.abs(k.y - 600) < 60, `snapped at the shark (${k.y})`);
});

test('a jellyfish stings: the hook freezes for a second, then carries on; it only stings once', () => {
  const critters = [stillCritter(0, 'jelly', 300, 500)];
  const k = { ...S.newHook('a', 300), steer: 0 };
  const taken = new Set();
  const events = [];
  let t = 0;
  while (!events.length && t < 20) { S.step([], [k], taken, t, DT, critters, events); t += DT; }
  assert.equal(events[0].type, 'sting');
  const [x, y] = [k.x, k.y];
  k.steer = 1;
  while (t < events[0].t + S.STING_S - DT) { S.step([], [k], taken, t, DT, critters, events); t += DT; }
  assert.equal(k.x, x, 'no steering while stung');
  assert.equal(k.y, y, 'no sinking while stung');
  for (let i = 0; i < 4; i++) { S.step([], [k], taken, t, DT, critters, events); t += DT; }
  assert.ok(k.y > y && k.x > x, 'moving again');
  while (!S.done(k) && t < 60) { S.step([], [k], taken, t, DT, critters, events); t += DT; }
  assert.equal(k.state, 'up');
  assert.equal(events.length, 1, 'stung once, not again on the way back up');
});

test('a starfish shield: the next bite on the way down keeps the fish and keeps sinking', () => {
  const still = (id, tier, x, y) => ({ id, tier, y, x0: x + S.MARGIN, dir: 1, v: 0, len: S.TIERS[tier].len, h: S.TIERS[tier].len * 0.46 });
  const fish = [still(0, 2, 300, 700), still(1, 3, 300, 1000)];
  const critters = [stillCritter(0, 'star', 300, 400)];
  const k = { ...S.newHook('a', 300), steer: 0 };
  const other = { ...S.newHook('b', 300), steer: 0 };
  const taken = new Set();
  const events = [];
  let t = 0;
  while (k.state !== 'reel' && t < 40) { S.step(fish, [k], taken, t, DT, critters, events); t += DT; }
  assert.deepEqual(events.map((e) => e.type), ['star', 'block']);
  assert.equal(critters[0].gone, true, 'the starfish is used up');
  assert.deepEqual(k.catches, [0, 1], 'kept the first fish, then the second one bit');
  assert.ok(k.y > 950, `sank past the first fish (${k.y})`);
  assert.equal(k.shield, false);
  // Nobody else can have that starfish now.
  let t2 = 0;
  while (other.y < 600 && t2 < 40) { S.step([], [other], new Set(), t2, DT, critters, events); t2 += DT; }
  assert.equal(other.shield, false);
});

test('a starfish shield: a shark touches the hook and the line holds, once', () => {
  const critters = [stillCritter(0, 'star', 300, 400), stillCritter(1, 'shark', 300, 800), stillCritter(2, 'shark', 300, 1400)];
  const k = { ...S.newHook('a', 300), steer: 0 };
  const events = [];
  let t = 0;
  while (!S.done(k) && t < 60) { S.step([], [k], new Set(), t, DT, critters, events); t += DT; }
  assert.deepEqual(events.map((e) => [e.type, e.cid]), [['star', 0], ['block', 1], ['snap', 2]]);
  assert.equal(k.state, 'snap', 'the second shark gets it: the shield only takes one hit');
});

test('the room tells the screens which starfish are gone, and ticks carry the shield', () => {
  const { room, players: [ann] } = makeRoom(['ANN']);
  room.start();
  const k = room.hooks.get(ann.id);
  room.fish = [];
  room.critters = [stillCritter(0, 'star', k.x, 300)];
  let guard = 0;
  while (!k.shield && guard++ < 2000) room.step(DT);
  assert.equal(room.hostView().pickups.length, 1);
  assert.equal(room.hostView().pickups[0].by, ann.id);
  assert.equal(room.tickPayload().hooks[0][6], 1);
  room.destroy();
});

test('the treasure chest: one on the sea floor, +50 to the first hook that touches it, lost if the line snaps', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const chests = S.makeCritters(seed).filter((c) => c.kind === 'chest');
    assert.equal(chests.length, 1);
    const x = S.fishX(chests[0], 0);
    assert.ok(x > 40 && x < S.W - 40 && chests[0].y > S.DEPTH - 40, 'on the floor, inside the sea');
  }
  const { room, players: [ann, bob] } = makeRoom();
  room.start();
  const a = room.hooks.get(ann.id);
  const b = room.hooks.get(bob.id);
  room.fish = [];
  room.critters = [stillCritter(0, 'chest', 0, S.DEPTH - 15)];
  let guard = 0;
  while (room.phase !== 'results' && guard++ < 6000) {
    a.x = b.x = room.critters[0].x0 - S.MARGIN; // both go for it; ANN is a little ahead
    if (b.state === 'sink' && a.state === 'sink') b.y = Math.min(b.y, a.y - 50);
    room.step(DT);
  }
  assert.equal(room.phase, 'results');
  assert.equal(room.totals.get(ann.id).points, S.CHEST_POINTS);
  assert.equal(room.totals.get(bob.id).points, 0, 'only one chest, and it was gone');
  const r = room.lastRound.find((q) => q.id === ann.id);
  assert.equal(r.treasure, true);
  assert.equal(r.points, S.CHEST_POINTS);
  assert.equal(S.CHEST_POINTS, 50);
  assert.equal(r.bottomed, false, 'it grabbed the chest before touching the floor');
  assert.deepEqual(room.hostView().pickups.map((p) => [p.kind, p.by]), [['chest', ann.id]]);
  room.destroy();

  // A shark on the way up takes the treasure with the line.
  const chest = stillCritter(0, 'chest', 300, S.DEPTH - 15);
  const k = { ...S.newHook('a', 300), steer: 0 };
  const events = [];
  let t = 0;
  const critters = [chest, stillCritter(1, 'shark', 500, 1500)];
  while (!S.done(k) && t < 80) {
    k.x = k.state === 'reel' ? 500 : 300;
    S.step([], [k], new Set(), t, DT, critters, events);
    t += DT;
  }
  assert.deepEqual(events.map((e) => e.type), ['chest', 'snap']);
  assert.equal(events[1].chest, true);
  assert.equal(k.chest, false);
});

test('the room takes back the points for fish lost to a shark', () => {
  const { room, players: [ann] } = makeRoom(['ANN']);
  room.start();
  const k = room.hooks.get(ann.id);
  room.fish = [{ id: 0, tier: S.GOD, y: 400, x0: k.x + S.MARGIN, dir: 1, v: 0, len: 26, h: 12 }];
  room.critters = [stillCritter(0, 'shark', k.x, 250)];
  // Duck past the shark going down, then come back under it.
  let guard = 0;
  while (room.phase !== 'results' && guard++ < 3000) {
    const sx = room.critters[0].x0 - S.MARGIN;
    k.x = k.state === 'sink' && k.y < 330 ? sx + 200 : sx;
    room.step(DT);
  }
  assert.equal(room.phase, 'results');
  const r = room.lastRound.find((q) => q.id === ann.id);
  assert.equal(r.snapped, true);
  assert.deepEqual(r.fish, []);
  const tot = room.totals.get(ann.id);
  assert.equal(tot.points, 0);
  assert.equal(tot.fish, 0);
  assert.equal(tot.best, -1);
  assert.ok(room.caught[0].lostT > room.caught[0].t, 'screens learn the catch was lost');
  room.destroy();
});

test('steering: held buttons move the hook, never out of the sea', () => {
  const { room, players: [ann] } = makeRoom(['ANN']);
  assert.ok(room.start());
  assert.equal(room.phase, 'cast');
  assert.equal(room.handleAction('player:steer', ann, { dir: -1 }), true);
  assert.equal(room.handleAction('player:steer', ann, { dir: 7 }), false);
  for (let i = 0; i < 40; i++) room.step(DT);
  assert.equal(room.hooks.get(ann.id).x, S.HOOK_EDGE);
  room.handleAction('player:steer', ann, { dir: 0 });
  room.step(DT);
  assert.equal(room.hooks.get(ann.id).x, S.HOOK_EDGE);
});

test('a room plays its rounds: cast → fishing → results → … → end, with points for the catches', async () => {
  const { room, players: [ann, bob], sent } = makeRoom();
  assert.equal(room.updateSettings({ rounds: 2 }), false, 'only 1, 3 or 5');
  assert.ok(room.updateSettings({ rounds: 3 }));
  assert.ok(room.start());
  assert.equal(room.round, 1);
  assert.equal(room.phase, 'cast');
  const hooks = room.hooks;
  assert.equal(hooks.size, 2);
  assert.ok([...hooks.values()].every((k) => k.state === 'wait' && k.y === 0));

  // A sea with just one Godlike fish, sitting right under ANN's hook, so the round has a known catch.
  const fid = 0;
  room.fish = [{ id: fid, tier: S.GOD, y: 400, x0: hooks.get(ann.id).x + S.MARGIN, dir: 1, v: 0, len: 26, h: 12 }];
  room.critters = [];

  while (room.phase === 'cast') room.step(DT);
  assert.equal(room.phase, 'fishing');
  let guard = 0;
  while (room.phase === 'fishing' && guard++ < 2000) room.step(DT);
  assert.equal(room.phase, 'results');
  assert.ok(room.caught.some((c) => c.fid === fid && c.by === ann.id), 'ANN caught the Godlike fish');
  const annRound = room.lastRound.find((r) => r.id === ann.id);
  assert.ok(annRound.fish.includes(S.GOD));
  assert.ok(room.totals.get(ann.id).points >= S.TIERS[S.GOD].points);
  assert.equal(room.totals.get(ann.id).best, S.GOD);
  assert.ok(sent.some((m) => m.event === 'tick'), 'hooks went out as ticks');

  // The views: everyone sees the scores; ticks carry the hooks.
  const v = room.playerView(bob);
  assert.equal(v.phase, 'results');
  assert.equal(v.players.find((p) => p.id === ann.id).points, room.totals.get(ann.id).points);
  assert.equal(v.tick.hooks.length, 2);

  await new Promise((r) => setTimeout(r, 120)); // results → round 2 (timers are scaled down)
  assert.equal(room.round, 2);
  assert.equal(room.phase, 'cast');
  assert.equal(room.caught.length, 0, 'a fresh sea');
  for (const round of [2, 3]) {
    assert.equal(room.round, round);
    guard = 0;
    while (room.phase !== 'results' && guard++ < 3000) room.step(DT);
    await new Promise((r) => setTimeout(r, 120));
  }
  assert.equal(room.phase, 'end');
  const best = Math.max(...[...room.totals.values()].map((t) => t.points));
  const winners = [ann, bob].filter((p) => room.totals.get(p.id).points === best);
  for (const p of winners) assert.equal(p.score, 1);

  assert.ok(room.backToLobby());
  assert.equal(room.phase, 'lobby');
  assert.equal(room.round, 0);
});

test('nobody fishes forever: a round ends at the time limit', () => {
  const { room } = makeRoom(['ANN']);
  room.start();
  room.fish = [];
  const k = [...room.hooks.values()][0];
  // Keep the hook from ever reaching the bottom.
  let guard = 0;
  while (room.phase !== 'results' && guard++ < 5000) { k.y = Math.min(k.y, 100); room.step(DT); }
  assert.equal(room.phase, 'results');
  assert.ok(room.t >= S.CAST_S + S.ROUND_MAX_S - DT);
  room.destroy();
});

test('sockets: join, start, steer and receive ticks', async () => {
  const { server, rooms } = createServer();
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const host = connect(url, { transports: ['websocket'] });
  const phone = connect(url, { transports: ['websocket'] });
  const call = (sock, ev, payload) => new Promise((r) => sock.emit(ev, payload, r));
  try {
    const created = await call(host, 'host:create', { game: 'fishing' });
    assert.ok(created.ok);
    const joined = await call(phone, 'player:join', { code: created.code, name: 'ann', game: 'fishing' });
    assert.ok(joined.ok);
    const ticks = [];
    phone.on('tick', (m) => ticks.push(m));
    const started = await call(phone, 'game:start');
    assert.ok(started.ok, 'the VIP can start');
    const room = rooms.get(created.code);
    assert.equal(room.phase, 'cast');
    assert.deepEqual(await call(phone, 'player:steer', { dir: 1 }), { ok: true });
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(ticks.length >= 3, `got ${ticks.length} ticks`);
    const last = ticks.at(-1);
    assert.equal(last.round, 1);
    const [, x0] = ticks[0].hooks[0];
    const [, x1] = last.hooks[0];
    assert.ok(x1 > x0, 'the hook moved right');
  } finally {
    host.close();
    phone.close();
    for (const room of rooms.values()) room.destroy();
    server.close();
  }
});

test('player count: one player can play alone; the room holds up to 12', () => {
  const { room, players: [solo] } = makeRoom(['SOLO']);
  assert.equal(room.hostView().canStart, true, 'one player can start');
  assert.ok(room.start());
  assert.equal(room.hooks.size, 1);
  let guard = 0;
  while (room.phase !== 'results' && guard++ < 3000) room.step(DT);
  assert.equal(room.phase, 'results');
  assert.ok(room.lastRound.some((r) => r.id === solo.id));
  room.destroy();

  const big = makeRoom(Array.from({ length: 12 }, (_, i) => `P${i}`));
  assert.equal(big.room.players.size, 12);
  assert.equal(big.room.join('ONEMORE').error, 'That room is full.');
  assert.ok(big.room.start());
  assert.equal(big.room.hooks.size, 12);
  const xs = [...big.room.hooks.values()].map((k) => k.x);
  assert.equal(new Set(xs).size, 12, 'every hook starts in its own spot');
  big.room.destroy();
});
