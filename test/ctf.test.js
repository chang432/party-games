'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room } = require('../server/games/ctf/game');
const F = require('../public/ctf/field');

/** A path from (x, y) through the given points (already in field units). */
const path = (from, ...pts) => F.sanitizePath([[from.x, from.y], ...pts], from, from.team);
const noFlags = () => ({ L: { carrier: null }, R: { carrier: null } });
/** Run a room's pending timer now (and cancel the real one, so it can't fire again later). */
const fireTimer = (room) => { const t = room.timer; const fn = t._onTimeout; clearTimeout(t); fn.call(t); };

test('field: split down the middle; flags at the back of each half, centred; jails in a back corner', () => {
  assert.equal(F.H, 1032, 'the long side (scrolled across on phones): 0.8 × 1290');
  assert.equal(F.MID, F.W / 2);
  for (const t of F.TEAMS) {
    assert.equal(F.sideOf(F.FLAG_HOME[t].x), t);
    assert.equal(F.FLAG_HOME[t].y, F.H / 2, 'flag centred along the half');
    assert.ok(Math.abs(F.FLAG_HOME[t].x - F.MID) > F.MID * 0.8, 'flag near the back line');
    assert.equal(F.JAILS[t].length, 1, 'one jail per team');
    for (const j of F.JAILS[t]) {
      assert.equal(F.sideOf(j.x + j.w / 2), t, 'jail on its own half');
      assert.equal(j.w, j.h, 'jail is square');
      assert.ok(F.circleTouchesRect(F.jailSpot(t, 0), 1, j), 'the first prisoner stands inside');
    }
    assert.equal(F.JAILS[t][0].y, 0, 'against the side line');
    assert.equal(F.JAILS[t][0].x, t === 'L' ? 0 : F.W - F.JAIL, 'and the back line');
    for (const spot of F.spawnSpots(t, 6)) {
      assert.equal(F.sideOf(spot.x), t);
      assert.ok(F.JAILS[t].every((j) => !F.circleTouchesRect(spot, F.R * 2, j)), 'nobody starts in or next to a jail');
      assert.ok(Math.hypot(spot.x - F.FLAG_HOME[t].x, spot.y - F.FLAG_HOME[t].y) > F.R * 4, 'nor on the flag');
    }
  }
});

test('paths: start on your circle, stay on the field, capped at the same length for everyone', () => {
  const from = { x: 100, y: 400 };
  assert.equal(F.sanitizePath([[300, 300], [310, 310]], from), null, 'must start near your circle');
  const long = path(from, [100, 100], [700, 100], [700, 800]);
  assert.ok(Math.abs(F.pathLength(long) - F.MAX_PATH) < 0.5, 'cut at MAX_PATH');
  const off = path({ x: 30, y: 30 }, [-50, -50]);
  assert.ok(off.every((p) => p.x >= F.R && p.y >= F.R), 'clamped to the field');
  const curvy = path(from, [130, 380], [160, 400], [190, 380]);
  assert.equal(curvy.length, 4, 'non-straight paths keep their bends');
});

test('everyone moves at the same speed, at the same time', () => {
  const a = { id: 'a', team: 'L', x: 100, y: 100 };
  const b = { id: 'b', team: 'L', x: 100, y: 300 };
  a.path = path(a, [100 + 200, 100]);
  b.path = path(b, [100 + 60, 300], [100 + 60, 300 + 60], [100, 300 + 60]);
  const r = F.simulate([a, b], noFlags());
  const step = F.SPEED / F.FPS;
  const f5 = r.frames[5].p;
  assert.ok(Math.abs(f5[0][0] - (100 + 5 * step)) <= 1, 'a moved 5 steps');
  // b turned a corner but still covered the same distance along its path.
  const bAt = F.pointAt(b.path, 5 * step);
  assert.ok(Math.abs(f5[1][0] - bAt.x) <= 1 && Math.abs(f5[1][1] - bAt.y) <= 1);
});

test('tags: only in the other half, by an opponent standing in their own half', () => {
  // Red runner crosses into Blue's half and meets a Blue defender.
  const red = { id: 'r', team: 'L', x: F.MID - 60, y: 300 };
  red.path = path(red, [F.MID + 120, 300]);
  const blue = { id: 'b', team: 'R', x: F.MID + 80, y: 300, path: null };
  const r = F.simulate([red, blue], noFlags());
  const tag = r.events.find((e) => e.type === 'tag');
  assert.deepEqual([tag.who, tag.by], ['r', 'b']);
  const out = r.players.find((p) => p.id === 'r');
  assert.ok(out.jailed);
  assert.ok(F.JAILS.R.some((j) => F.circleTouchesRect(out, 1, j)), 'sent to Blue’s jail');
  assert.ok(!r.players.find((p) => p.id === 'b').jailed);

  // On your own half you're safe, even touching an opponent.
  const red2 = { id: 'r', team: 'L', x: 100, y: 300 };
  red2.path = path(red2, [250, 300]);
  const blue2 = { id: 'b', team: 'R', x: 200, y: 300, path: null };
  // Here it's Blue who is across the line, so Blue is the one who gets tagged.
  const r2 = F.simulate([red2, blue2], noFlags());
  assert.deepEqual(r2.events.map((e) => [e.type, e.who, e.by]), [['tag', 'b', 'r'], ['wipeout', undefined, undefined]]);
  assert.ok(!r2.players.find((p) => p.id === 'r').jailed, 'Red is safe on its own half');
});

test('jail: a teammate touching the jail frees everyone in it; they respawn on their side', () => {
  const jail = F.JAILS.R[0];
  const prisoner = { id: 'p', team: 'L', ...F.jailSpot('R', 0), jailed: true };
  const prisoner2 = { id: 'q', team: 'L', ...F.jailSpot('R', 1), jailed: true, path: [{ x: 1, y: 1 }, { x: 2, y: 2 }] };
  const rescuer = { id: 'x', team: 'L', x: jail.x + 40, y: jail.y + jail.h + 100 };
  rescuer.path = path(rescuer, [jail.x + 40, jail.y + jail.h]);
  const r = F.simulate([prisoner, prisoner2, rescuer], noFlags());
  const ev = r.events.find((e) => e.type === 'rescue');
  assert.deepEqual(ev.freed.sort(), ['p', 'q']);
  for (const id of ['p', 'q']) {
    const p = r.players.find((pl) => pl.id === id);
    assert.equal(p.jailed, false);
    assert.equal(F.sideOf(p.x), 'L', 'back on their own side');
  }
});

test('jail: prisoners link in a chain towards their side; touching any of them frees them all', () => {
  for (const t of F.TEAMS) {
    for (let k = 1; k < 11; k++) {
      const a = F.jailSpot(t, k - 1);
      const b = F.jailSpot(t, k);
      if (k < 10) assert.equal(Math.hypot(a.x - b.x, a.y - b.y), F.R * 2, 'body to body');
      assert.ok(Math.abs(b.x - F.MID) < Math.abs(a.x - F.MID), 'closer to the middle');
      assert.equal(F.sideOf(b.x), t, 'never over the middle line');
    }
  }
  const prisoners = [0, 1, 2, 3].map((k) => ({ id: `p${k}`, team: 'L', ...F.jailSpot('R', k), jailed: true }));
  const last = prisoners[3];
  const rescuer = { id: 'x', team: 'L', x: last.x - 100, y: last.y };
  rescuer.path = path(rescuer, [last.x - 20, last.y]);
  const r = F.simulate([...prisoners, rescuer], noFlags());
  assert.equal(r.events[0].type, 'rescue');
  assert.equal(r.events[0].freed.length, 4);
  assert.equal(F.simulate([prisoners[0], rescuer], noFlags()).events.length, 0, 'a shorter chain doesn’t reach');

  // A newly tagged player links on to the end.
  const red = { id: 'r', team: 'L', x: 600, y: 400 };
  red.path = path(red, [700, 400]);
  const r2 = F.simulate([...prisoners, red, { id: 's', team: 'L', x: 100, y: 200 }, { id: 'b', team: 'R', x: 650, y: 400 }], noFlags());
  const at = r2.players.find((p) => p.id === 'r');
  assert.deepEqual([at.x, at.y, at.jailed], [F.jailSpot('R', 4).x, F.jailSpot('R', 4).y, true]);
  assert.equal(r2.winner, null, 'one of them is still free');
});

test('wipeout: a whole team in jail means the other team wins', () => {
  const red = { id: 'r', team: 'L', x: 600, y: 400 };
  red.path = path(red, [700, 400]);
  const r = F.simulate([{ id: 'p', team: 'L', ...F.jailSpot('R', 0), jailed: true }, red, { id: 'b', team: 'R', x: 650, y: 400 }], noFlags());
  assert.equal(r.winner, 'R');
  assert.equal(r.wipeout, true);
  assert.deepEqual(r.events.map((e) => e.type), ['tag', 'wipeout']);
});

test('flag: grab it, a tag sends it home, carrying it into your half wins', () => {
  const home = F.FLAG_HOME.R;
  const runner = { id: 'r', team: 'L', x: home.x - 30, y: home.y };
  runner.path = path(runner, [home.x, home.y], [home.x - 150, home.y]);
  const r = F.simulate([runner], noFlags());
  assert.ok(r.events.some((e) => e.type === 'grab' && e.who === 'r' && e.flag === 'R'));
  assert.equal(r.winner, null, 'the flag is at the back: one turn isn’t enough to bring it home');
  assert.equal(r.flags.R.carrier, 'r');

  // Next turn: carry it over the middle line.
  const back = { id: 'r', team: 'L', ...r.players[0] };
  back.path = path(back, [F.MID - 20, back.y]);
  const rWin = F.simulate([back], r.flags);
  assert.equal(rWin.winner, 'L');
  assert.equal(rWin.events.at(-1).type, 'win');

  // Grabbed, then tagged on the way back: the flag goes home.
  const runner2 = { id: 'r', team: 'L', x: home.x - 60, y: home.y };
  runner2.path = path(runner2, [home.x, home.y], [home.x - 200, home.y]);
  const guard = { id: 'g', team: 'R', x: home.x - 120, y: home.y - 10, path: null };
  const r2 = F.simulate([runner2, guard], noFlags());
  assert.deepEqual(r2.events.map((e) => e.type), ['grab', 'drop', 'tag', 'wipeout']);
  assert.equal(r2.flags.R.carrier, null);
  assert.equal(r2.winner, 'R', 'their only player is in jail');
});

// ---------- room ----------

function setup() {
  const room = new Room('TEST', () => {});
  const players = ['ann', 'bob'].map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  assert.equal(players[0].team, 'L');
  assert.equal(players[1].team, 'R');
  assert.ok(room.start());
  return { room, players };
}

test('safe zones: a rectangle around each flag where nobody can be tagged', () => {
  for (const t of F.TEAMS) {
    assert.ok(F.isSafe(F.FLAG_HOME[t]), 'the flag is inside its safe zone');
    assert.equal(F.sideOf(F.SAFE[t].x + F.SAFE[t].w / 2), t);
  }
  const z = F.SAFE.R;
  // A Blue defender waits just outside the zone; a Red runner walks past them into the zone.
  const guard = { id: 'b', team: 'R', x: z.x - 20, y: F.H / 2, path: null };
  const inside = { id: 'r', team: 'L', x: z.x + 10, y: F.H / 2 + 20 };
  inside.path = path(inside, [z.x + 60, F.H / 2 + 20]);
  assert.equal(F.simulate([inside, guard], noFlags()).events.filter((e) => e.type === 'tag').length, 0, 'safe inside, even touching');
  // The same touch just outside the zone is a tag.
  const outside = { id: 'r', team: 'L', x: z.x - 90, y: F.H / 2 + 20 };
  outside.path = path(outside, [z.x - 30, F.H / 2 + 20]);
  assert.equal(F.simulate([outside, guard], noFlags()).events.filter((e) => e.type === 'tag').length, 1);
});

test('safe zones: only the other team can go into a team’s safe zone', () => {
  const z = F.SAFE.L;
  // A Red defender tries to walk into Red's own zone: the path stops at the edge.
  const red = { id: 'r', team: 'L', x: z.x + z.w + 60, y: F.H / 2, path: null };
  const p = path(red, [z.x + 20, F.H / 2]);
  assert.ok(p.blocked);
  assert.ok(!F.inRect(p.at(-1), z), 'ends outside the zone');
  assert.ok(p.at(-1).x > z.x + z.w - 1 && p.at(-1).x < z.x + z.w + 4, 'right at the edge');
  // Even a path that skips the drawing check can't get in during the turn.
  red.path = [{ x: red.x, y: red.y }, { x: z.x + 20, y: F.H / 2 }];
  const r = F.simulate([red], noFlags());
  assert.ok(!F.inRect(r.players[0], z));
  // Blue can walk right in.
  const blue = { id: 'b', team: 'R', x: z.x + z.w + 60, y: F.H / 2 + 40 };
  const bp = path(blue, [z.x + 40, F.H / 2 + 40]);
  assert.ok(!bp.blocked);
  blue.path = bp;
  assert.ok(F.inRect(F.simulate([blue], noFlags()).players[0], z));
});

test('arms: a defender can reach out and tag, standing still or moving, only on their own half', () => {
  // Red runner passes 50 units above a Blue defender: too far to touch, but not for an arm.
  const run = () => {
    const red = { id: 'r', team: 'L', x: F.MID + 20, y: 250 };
    red.path = path(red, [F.MID + 220, 250]);
    return red;
  };
  const blue = { id: 'b', team: 'R', x: F.MID + 120, y: 300, path: null };
  assert.equal(F.simulate([run(), blue], noFlags()).events.length, 0, 'no arm: no tag');

  const arm = F.sanitizeArm({ x: blue.x, y: 0 }, blue); // straight up, towards the runner's line
  assert.ok(Math.abs(Math.hypot(arm.x - blue.x, arm.y - blue.y) - F.ARM_LEN) < 0.2, 'arm is ARM_LEN long');
  const r = F.simulate([run(), { ...blue, arm }], noFlags());
  assert.deepEqual(r.events.slice(0, 1).map((e) => [e.type, e.who, e.by]), [['tag', 'r', 'b']]);

  // Arms pointing the wrong way don't help.
  const down = F.sanitizeArm({ x: blue.x, y: 800 }, blue);
  assert.equal(F.simulate([run(), { ...blue, arm: down }], noFlags()).events.length, 0);

  // Arms travel with a moving player: from further back the arm can't reach the runner's line,
  // but walking up towards it carries the arm into the runner.
  const far = { ...blue, y: 400 };
  const farArm = F.sanitizeArm({ x: far.x, y: 0 }, far);
  assert.equal(F.simulate([run(), { ...far, arm: farArm }], noFlags()).events.length, 0, 'standing back: out of reach');
  const walker = { ...far, arm: farArm };
  walker.path = path(walker, [walker.x, 300]);
  assert.equal(F.simulate([run(), { ...far, path: walker.path }], noFlags()).events.length, 0, 'walking without arms: no tag');
  assert.deepEqual(F.simulate([run(), walker], noFlags()).events.map((e) => e.type), ['tag', 'wipeout']);

  // Arms out on the other team's half do nothing: Blue is in Red's half here.
  const red = { id: 'r', team: 'L', x: 200, y: 250, path: null };
  const blueAway = { id: 'b', team: 'R', x: 260, y: 300, path: null, arm: F.sanitizeArm({ x: 200, y: 250 }, { x: 260, y: 300 }) };
  const r2 = F.simulate([red, blueAway], noFlags());
  assert.ok(!r2.events.some((e) => e.type === 'tag' && e.who === 'r'));
});

test('room: staying put with arms out; teammates see the arm, the replay shows it', () => {
  const { room, players } = setup();
  const [ann, bob] = players;
  const at = room.pos.get(bob.id);
  assert.ok(room.setPath(bob, { stay: true, arm: [at.x, at.y - 100] }).ok);
  assert.ok(room.arms.has(bob.id));
  const arm = room.playerView(bob).teamPaths[0].arm;
  assert.ok(Math.abs(at.y - arm[1] - F.ARM_LEN) < 0.2, 'arm points up, ARM_LEN long');
  assert.ok(room.unsetPath(bob));
  assert.ok(!room.arms.has(bob.id), 'changing your mind takes the arm back');
  room.setPath(bob, { stay: true, arm: [at.x, at.y - 100] });
  // Arms can go with a path too.
  const annAt = room.pos.get(ann.id);
  assert.ok(room.setPath(ann, { path: [[annAt.x, annAt.y], [annAt.x, annAt.y + 60]], arm: [annAt.x + 100, annAt.y] }).ok);
  assert.ok(room.arms.has(ann.id), 'a moving player keeps their arm');
  assert.equal(room.phase, 'playing');
  assert.deepEqual(room.hostView().replay.arms.map((a) => a.id).sort(), [ann.id, bob.id].sort());
  room.destroy();
});

test('room: everyone locks in a path, then the turn plays; paths stay secret from the other team', () => {
  const { room, players } = setup();
  const [ann, bob] = players;
  assert.equal(room.phase, 'planning');
  const at = room.pos.get(ann.id);
  assert.equal(room.setPath(ann, { path: [[at.x + 300, at.y]] }).ok, false, 'must start on your circle');
  assert.ok(room.setPath(ann, { path: [[at.x, at.y], [at.x + 40, at.y - 40], [at.x + 80, at.y]] }).ok);
  assert.equal(room.playerView(ann).teamPaths.length, 1, 'you see your team’s paths');
  assert.equal(room.playerView(bob).teamPaths.length, 0, 'the other team doesn’t');
  assert.equal(JSON.stringify(room.hostView()).includes('teamPaths'), false);
  assert.ok(room.setPath(bob, { stay: true }).ok);
  assert.equal(room.phase, 'playing');
  assert.ok(room.hostView().replay.frames.length > 1);
  assert.ok(room.pos.get(ann.id).x > at.x + 70, 'moved along the path');
  room.destroy();
});

test('room: a capture is a point and starts a new round; first to 3 wins', () => {
  const { room, players } = setup();
  const [ann, bob] = players;
  const start = { ...room.pos.get(bob.id) };
  for (let point = 1; point <= 3; point++) {
    room.pos.set(bob.id, { x: F.MID - 40, y: 700, jailed: false });
    room.flags.L.carrier = bob.id;
    assert.ok(room.setPath(ann, { stay: true }).ok);
    assert.ok(room.setPath(bob, { path: [[F.MID - 40, 700], [F.MID + 40, 700]] }).ok);
    assert.equal(room.phase, 'playing');
    assert.equal(room.score.R, point - 1, 'no spoilers while the turn plays');
    fireTimer(room);
    assert.deepEqual(room.hostView().score, { L: 0, R: point });
    if (point < 3) {
      assert.equal(room.phase, 'planning');
      assert.deepEqual(room.pos.get(bob.id), start, 'back to the starting spots');
      assert.equal(room.flags.L.carrier, null, 'flag back home');
    }
  }
  assert.equal(room.phase, 'end');
  assert.equal(room.winner, 'R');
  assert.equal(room.hostView().winEvent.who, bob.id);
  assert.ok(room.backToLobby());
  assert.deepEqual(room.score, { L: 0, R: 0 });
  room.destroy();
});

test('room: jailed players can’t draw; a whole team in jail ends the game at once', () => {
  const room = new Room('TEST', () => {});
  const [ann, bob, cat] = ['ann', 'bob', 'cat'].map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  assert.ok(room.start());
  room.pos.set(ann.id, { ...F.jailSpot('R', 0), jailed: true });
  assert.equal(room.setPath(ann, { stay: true }).ok, false);
  room.pos.set(cat.id, { x: 600, y: 700, jailed: false });
  room.pos.set(bob.id, { x: 660, y: 700, jailed: false });
  assert.ok(room.setPath(bob, { stay: true }).ok);
  assert.ok(room.setPath(cat, { path: [[600, 700], [700, 700]] }).ok);
  fireTimer(room);
  assert.equal(room.phase, 'end');
  assert.equal(room.winner, 'R');
  assert.equal(room.hostView().winEvent.type, 'wipeout');
  assert.deepEqual(room.score, { L: 0, R: 0 });
  room.destroy();
});

test('speed boost: one on each half; pick it up, then use it for one faster turn', () => {
  for (const t of F.TEAMS) assert.equal(F.sideOf(F.BOOST_SPOT[t].x), t);
  const { room, players } = setup();
  const [ann, bob] = players;
  const spot = F.BOOST_SPOT.L;
  const go = (extra) => {
    const at = room.pos.get(ann.id);
    return room.setPath(ann, { path: [[at.x, at.y], [at.x, 20], [at.x - 100, 20]], ...extra });
  };
  room.pos.set(ann.id, { x: spot.x, y: spot.y - 60, jailed: false, boost: false });
  // Claiming a boost you don't have changes nothing.
  assert.ok(go({ boost: true }).ok);
  assert.ok(F.pathLength(room.paths.get(ann.id)) <= F.MAX_PATH + 0.5);
  assert.equal(room.boosting.size, 0);
  room.setPath(ann, { path: [[spot.x, spot.y - 60], [spot.x, spot.y]] });
  room.setPath(bob, { stay: true });
  assert.ok(room.replay.events.some((e) => e.type === 'boost' && e.who === ann.id));
  fireTimer(room);
  assert.deepEqual(room.hostView().boosts, { L: false, R: true });
  assert.equal(room.hostView().players.find((p) => p.id === ann.id).boost, true);

  // Not using it keeps it, and so does changing your mind.
  assert.ok(go({ boost: true }).ok);
  assert.ok(Math.abs(F.pathLength(room.paths.get(ann.id)) - F.MAX_PATH) < 1, 'no further than anyone else');
  assert.ok(!JSON.stringify(room.playerView(bob)).includes('boosting'), 'secret until the turn plays');
  room.unsetPath(ann);
  room.setPath(ann, { stay: true, boost: true });
  room.setPath(bob, { stay: true });
  fireTimer(room);
  assert.equal(room.pos.get(ann.id).boost, true);

  const from = { ...room.pos.get(ann.id) };
  go({ boost: true });
  room.setPath(bob, { stay: true });
  assert.deepEqual(room.replay.boosting, [ann.id]);
  const k = room.replay.ids.indexOf(ann.id);
  assert.ok(Math.abs(from.y - room.replay.frames[10].p[k][1] - (10 * F.SPEED * F.BOOST) / F.FPS) <= 1, 'faster');
  assert.equal(room.replay.frames.length - 1, Math.ceil(F.MAX_PATH / ((F.SPEED * F.BOOST) / F.FPS)), 'the same distance, sooner');
  assert.equal(room.pos.get(ann.id).boost, false, 'used up');
  room.resetField();
  assert.deepEqual(room.boosts, { L: true, R: true }, 'back for a new round');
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

test('over sockets: pick teams, draw paths, play turns', async (t) => {
  const ctx = createServer();
  await new Promise((r) => ctx.server.listen(0, r));
  const url = `http://localhost:${ctx.server.address().port}`;
  const sockets = [];
  const open = () => { const s = connect(url, { transports: ['websocket'], forceNew: true }); sockets.push(s); return s; };
  t.after(() => { sockets.forEach((s) => s.close()); ctx.io.close(); ctx.server.close(); });

  const host = open();
  host.on('state', (s) => { host.lastState = s; });
  const created = await call(host, 'host:create', { game: 'ctf' });
  const bots = [];
  for (const name of ['ann', 'bob', 'cat']) {
    const b = open();
    b.on('state', (s) => { b.lastState = s; });
    assert.ok((await call(b, 'player:join', { code: created.code, name, game: 'ctf' })).ok);
    bots.push(b);
  }
  assert.ok((await call(bots[2], 'player:team', { team: 'L' })).ok);
  await waitFor(host, (s) => s.players.filter((p) => p.team === 'L').length === 2);
  assert.ok((await call(host, 'game:start')).ok);

  for (let turn = 1; turn <= 2; turn++) {
    await Promise.all(bots.map((b) => waitFor(b, (s) => s.phase === 'planning' && s.turn === turn)));
    for (const b of bots) {
      const s = b.lastState;
      const me = s.players.find((p) => p.id === s.me.id);
      const dir = s.me.team === 'L' ? 1 : -1;
      assert.ok((await call(b, 'player:path', { path: [[me.x, me.y], [me.x + 30 * dir, me.y - 30], [me.x + 60 * dir, me.y]] })).ok);
    }
    const played = await waitFor(host, (s) => s.phase === 'playing' && s.replay?.turn === turn);
    assert.equal(played.replay.paths.length, 3);
  }
});

test('room: teammates see paths and arms live while they are drawn, not just once locked', () => {
  const sent = [];
  const room = new Room('TEST', (socketId, event, data) => sent.push({ socketId, event, data }));
  const players = ['ann', 'bob', 'cat', 'dan'].map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  const [ann, bob, cat] = players; // ann & cat are Red, bob & dan Blue
  assert.equal(cat.team, ann.team);
  assert.ok(room.start());
  const at = room.pos.get(ann.id);
  const dir = ann.team === 'L' ? 1 : -1;

  sent.length = 0;
  assert.ok(room.setDraft(ann, { path: [[at.x, at.y], [at.x + dir * 60, at.y]], arm: [at.x, at.y - 100] }));
  // Only the teammate gets it, as a small event.
  assert.deepEqual(sent.map((m) => [m.socketId, m.event]), [['sock-cat', 'teamPaths']]);
  const seen = sent[0].data.teamPaths.find((p) => p.id === ann.id);
  assert.equal(seen.locked, false);
  assert.equal(seen.pts.length > 1, true);
  assert.ok(seen.arm);
  assert.ok(room.playerView(cat).teamPaths.some((p) => p.id === ann.id && !p.locked), 'in the full state too');
  assert.ok(!room.playerView(bob).teamPaths.some((p) => p.id === ann.id), 'the other team never sees it');
  assert.ok(!JSON.stringify(room.hostView()).includes('"teamPaths":[{'), 'nor the TV');
  assert.ok(!room.playerView(ann).teamPaths.some((p) => p.id === ann.id), 'your own draft stays on your phone');

  // Just arms, no path: still shown, from where they stand.
  room.setDraft(ann, { arm: [at.x, at.y - 100] });
  assert.deepEqual(room.playerView(cat).teamPaths.find((p) => p.id === ann.id).pts, [[at.x, at.y]]);

  // Clearing takes it away; locking in replaces it with the locked plan.
  room.setDraft(ann, { clear: true });
  assert.ok(!room.playerView(cat).teamPaths.some((p) => p.id === ann.id));
  room.setDraft(ann, { path: [[at.x, at.y], [at.x + dir * 60, at.y]] });
  assert.ok(room.setPath(ann, { path: [[at.x, at.y], [at.x + dir * 80, at.y]] }).ok);
  const locked = room.playerView(cat).teamPaths.find((p) => p.id === ann.id);
  assert.equal(locked.locked, true);
  assert.equal(room.setDraft(ann, { path: [[at.x, at.y], [at.x + dir * 30, at.y]] }), false, 'no drafts once locked in');

  // A new turn starts with no drafts.
  room.setDraft(cat, { arm: [0, 0] });
  for (const p of players) room.setPath(p, { stay: true });
  assert.equal(room.phase, 'playing');
  assert.equal(room.drafts.size, 0);
  room.destroy();
});

test('room: ✏️ team drawings go to teammates only, and every turn starts with a clean board', () => {
  const sent = [];
  const room = new Room('TEST', (socketId, event, data) => sent.push({ socketId, event, data }));
  const players = ['ann', 'bob', 'cat', 'dan'].map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  const [ann, bob, cat] = players; // ann & cat are Red, bob & dan Blue
  assert.equal(room.handleAction('player:draw', ann, { id: 'a', pts: [[10, 10]] }), false, 'not in the lobby');
  assert.ok(room.start());

  sent.length = 0;
  assert.ok(room.handleAction('player:draw', ann, { id: 's1', pts: [[100, 200], [120, 210], ['x', 5], [99999, -5]] }));
  assert.deepEqual(sent.map((m) => [m.socketId, m.event]), [['sock-cat', 'drawing']], 'only the teammate');
  assert.deepEqual(sent[0].data.pts, [[100, 200], [120, 210], [F.W, 0]], 'bad points dropped, kept on the field');
  assert.equal(sent[0].data.color, ann.color, 'in the drawer’s colour');
  room.handleAction('player:draw', ann, { id: 's1', pts: [[130, 220]] }); // more of the same stroke

  // A phone that (re)joins fetches the whole board; the other team's board is separate.
  const board = room.handleAction('player:drawings', cat);
  assert.equal(board.strokes.length, 1);
  assert.equal(board.strokes[0].pts.length, 4);
  assert.equal(room.handleAction('player:drawings', bob).strokes.length, 0);

  // Locked in or not, you can still draw.
  room.setPath(ann, { stay: true });
  assert.ok(room.handleAction('player:draw', ann, { id: 's2', pts: [[5, 5]] }));

  sent.length = 0;
  assert.ok(room.handleAction('player:drawclear', cat));
  assert.deepEqual(sent.map((m) => [m.socketId, m.event, m.data.op]), [['sock-ann', 'drawing', 'clear']]);
  assert.equal(room.handleAction('player:drawings', ann).strokes.length, 0);

  room.handleAction('player:draw', ann, { id: 's3', pts: [[50, 50]] });
  for (const p of players) room.setPath(p, { stay: true });
  assert.equal(room.phase, 'playing');
  assert.equal(room.handleAction('player:draw', ann, { id: 's4', pts: [[50, 50]] }), false, 'not while the turn plays');
  fireTimer(room);
  assert.equal(room.phase, 'planning');
  assert.equal(room.handleAction('player:drawings', ann).strokes.length, 0, 'a new turn wipes the board');
  room.destroy();
});
