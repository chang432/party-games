'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room, PICKUP_SCORE, MAX_STROKES } = require('../server/games/golf/game');
const { COURSES, onCourse } = require('../server/games/golf/courses');
const { simulate, launchSpeed, stoppingDistance, MAX_TRAVEL } = require('../server/games/golf/physics');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rooms = [];
test.after(() => rooms.forEach((r) => r.destroy()));

function setup(names = ['a', 'b', 'c']) {
  const room = new Room('TEST', () => {});
  rooms.push(room);
  const players = names.map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  assert.ok(room.start());
  assert.equal(room.phase, 'holeIntro');
  room.clearTimer();
  room.nextTurn();
  return { room, players };
}

/** Play the current shot and finish the roll straight away. */
function shoot(room, player, angle, power) {
  const res = room.shoot(player, { angle, power });
  assert.ok(res.ok, res.error);
  room.clearTimer();
  room.afterRoll();
}

const perfectPutt = (course, from) => ({
  angle: Math.atan2(course.hole.y - from.y, course.hole.x - from.x),
  power: Math.hypot(course.hole.x - from.x, course.hole.y - from.y) / MAX_TRAVEL
});

test('courses: five holes, tee and cup on open turf', () => {
  assert.equal(COURSES.length, 5);
  for (const c of COURSES) {
    assert.ok(onCourse(c, c.tee.x, c.tee.y), `${c.name} tee`);
    assert.ok(onCourse(c, c.hole.x, c.hole.y), `${c.name} cup`);
    assert.ok(c.par >= 2 && c.par <= 5);
  }
});

test('physics: power sets distance; a good putt drops, a fast one skips the cup', () => {
  assert.ok(Math.abs(stoppingDistance(launchSpeed(1)) - MAX_TRAVEL) < 10);
  const c = COURSES[0];
  const good = simulate(c, [{ id: 'a', ...c.tee }], { id: 'a', ...perfectPutt(c, c.tee) });
  assert.equal(good.balls[0].sunk, true);
  assert.ok(good.sunk.a > 0);
  const short = simulate(c, [{ id: 'a', ...c.tee }], { id: 'a', angle: 0, power: 0.3 });
  assert.equal(short.balls[0].sunk, false);
});

test('physics: balls knock each other and never leave the course', () => {
  const c = COURSES[0];
  const r = simulate(c, [{ id: 'a', x: 200, y: 300 }, { id: 'b', x: 400, y: 300 }], { id: 'a', angle: 0, power: 0.5 });
  const [a, b] = r.balls;
  assert.ok(b.x > 450, 'b was knocked forward');
  assert.ok(a.x < 400, 'a stopped behind');
  for (const course of COURSES) {
    for (let k = 0; k < 60; k++) {
      const res = simulate(course, [{ id: 'x', ...course.tee }, { id: 'y', x: course.hole.x - 60, y: course.hole.y }], { id: 'x', angle: (k / 60) * Math.PI * 2, power: ((k * 7) % 10) / 10 + 0.1 });
      for (const ball of res.balls) assert.ok(ball.sunk || onCourse(course, ball.x, ball.y), `${course.name}: ball escaped`);
    }
  }
});

test('turn order: everyone tees off first, then furthest from the cup plays', () => {
  const { room, players } = setup();
  const teeOrder = [...room.teeOrder];
  assert.equal(room.currentId, teeOrder[0]);
  const byId = (id) => players.find((p) => p.id === id);
  assert.equal(room.shoot(byId(teeOrder[1]), { angle: 0, power: 0.2 }).ok, false, 'not your turn');

  // Tee shots of different lengths, aimed straight at the cup on hole 1.
  shoot(room, byId(teeOrder[0]), 0, 0.15);
  assert.equal(room.currentId, teeOrder[1], 'the next player still has to tee off');
  shoot(room, byId(teeOrder[1]), 0.6, 0.35); // angled into the side wall
  shoot(room, byId(teeOrder[2]), 0, 0.45);
  const far = [...room.balls.keys()].sort((x, y) => room.distanceToCup(y) - room.distanceToCup(x))[0];
  assert.equal(room.currentId, far, 'furthest ball plays next');
  assert.ok(room.hostView().upNext.length === 2);
});

test('holing out and the 6-stroke pick-up', () => {
  const { room, players } = setup(['a', 'b']);
  const c = COURSES[0];
  const [first, second] = room.teeOrder.map((id) => players.find((p) => p.id === id));
  shoot(room, first, 0, 0.05);
  shoot(room, second, -0.3, 0.05);
  // Fixed spots: the first ball is further away, with a clear line to the cup.
  room.balls.set(first.id, { x: 300, y: 350 });
  room.balls.set(second.id, { x: 600, y: 250 });
  room.nextTurn();
  assert.equal(room.currentId, first.id, 'furthest plays');
  shoot(room, first, ...Object.values(perfectPutt(c, room.balls.get(first.id))));
  assert.equal(room.status.get(first.id).holed, true);
  assert.equal(room.status.get(first.id).strokes, 2);
  assert.equal(room.balls.has(first.id), false);

  // The other one dribbles until they're picked up.
  while (room.phase === 'aiming') {
    const b = room.balls.get(second.id);
    const away = Math.atan2(c.hole.y - b.y, c.hole.x - b.x) + Math.PI; // wrong way, softly
    shoot(room, second, away, 0.02);
  }
  assert.equal(room.status.get(second.id).pickedUp, true);
  assert.equal(room.phase, 'holeEnd');
  assert.deepEqual([room.card.get(first.id)[0], room.card.get(second.id)[0]], [2, PICKUP_SCORE]);
  assert.equal(second.score, PICKUP_SCORE);
  assert.equal(MAX_STROKES, 6);
});

test('another ball can be knocked into the cup and counts as holed', () => {
  const { room, players } = setup(['a', 'b']);
  const c = COURSES[0];
  const [first, second] = room.teeOrder.map((id) => players.find((p) => p.id === id));
  shoot(room, first, 0, 0.1);
  // Park the first ball on the lip, then hit straight through it.
  room.balls.set(first.id, { x: c.hole.x - 25, y: c.hole.y });
  shoot(room, second, 0, 0.62);
  assert.equal(room.status.get(first.id).holed, true);
  assert.deepEqual(room.lastShot.sunk.includes(first.id), true);
});

test('timeouts: an idle player gets a penalty stroke; a missing one is picked up', () => {
  const { room, players } = setup(['a', 'b']);
  const cur = players.find((p) => p.id === room.currentId);
  room.turnTimedOut();
  assert.equal(room.status.get(cur.id).strokes, 1);
  assert.equal(room.lastShot.kind, 'timeout');
  const now = players.find((p) => p.id === room.currentId);
  room.detach(now, `sock-${now.name.toLowerCase()}`);
  room.turnTimedOut();
  assert.equal(room.status.get(now.id).pickedUp, true);
});

test('five holes then the final scorecard, lowest total first', () => {
  const { room, players } = setup(['a']);
  const [p] = players;
  for (let hole = 0; hole < 5; hole++) {
    assert.equal(room.holeIndex, hole);
    for (let i = 0; i < 7 && room.phase === 'aiming'; i++) room.turnTimedOut();
    assert.equal(room.phase, 'holeEnd');
    room.clearTimer();
    if (hole < 4) { room.beginHole(hole + 1); room.clearTimer(); room.nextTurn(); } else room.endGame();
  }
  assert.equal(room.phase, 'end');
  assert.equal(room.hostView().players[0].total, 5 * PICKUP_SCORE);
  assert.equal(p.score, 5 * PICKUP_SCORE);
  assert.ok(room.backToLobby());
});

test('views: the player about to tee off appears on the tee; aim is relayed live', () => {
  const sent = [];
  const room = new Room('TEST', (sid, ev, payload) => sent.push({ sid, ev, payload }));
  rooms.push(room);
  const ps = ['a', 'b'].map((n) => { const { player } = room.join(n); room.attach(player, `s-${n}`); return player; });
  room.hostSocketId = 'host';
  room.start(); room.clearTimer(); room.nextTurn();
  const v = room.hostView();
  assert.deepEqual(v.balls.map((b) => b.id), [room.currentId]);
  const cur = ps.find((p) => p.id === room.currentId);
  const other = ps.find((p) => p !== cur);
  assert.ok(room.relayAim(cur, { angle: 1, power: 0.5 }));
  assert.equal(room.relayAim(other, { angle: 1, power: 0.5 }), false);
  const aims = sent.filter((m) => m.ev === 'aim');
  assert.deepEqual(aims.map((m) => m.sid).sort(), ['host', `s-${other.name.toLowerCase()}`].sort());
  assert.ok(room.playerView(cur).me.myTurn);
});

test('sockets: a shot over the wire with timers running', async () => {
  const { server, io } = createServer();
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const call = (sock, event, payload) => new Promise((resolve) => sock.emit(event, payload, resolve));
  const host = connect(url);
  const created = await call(host, 'host:create', { game: 'golf' });
  assert.ok(created.ok);
  const phone = connect(url);
  let st = null;
  phone.on('state', (s) => { st = s; });
  assert.ok((await call(phone, 'player:join', { code: created.code, name: 'solo', game: 'golf' })).ok);
  assert.ok((await call(phone, 'game:start')).ok);
  for (let i = 0; i < 100 && st?.phase !== 'aiming'; i++) await wait(10);
  assert.equal(st.phase, 'aiming');
  assert.ok(st.me.myTurn);
  const res = await call(phone, 'player:shoot', perfectPutt(st.course, st.course.tee));
  assert.ok(res.ok);
  for (let i = 0; i < 200 && st.phase !== 'holeEnd' && st.holeNumber === 1; i++) await wait(10);
  assert.ok(st.holeNumber > 1 || st.phase === 'holeEnd');
  assert.equal(st.players[0].card[0], 1, 'hole in one');

  const html = await (await fetch(`${url}/golf/play`)).text();
  assert.ok(html.includes('/golf/course.js'));
  for (const s of [host, phone]) s.close();
  io.close();
  server.close();
});
