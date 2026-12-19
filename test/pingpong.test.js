'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, WIN_AT, EARLY, LATE, EARLY_LOCK, CPU_ID } = require('../server/games/pingpong/game');

/** A room on a fake clock (timers still use TIME_SCALE, so tests drive them with fireTimer). */
function setup(names = ['ann', 'bob']) {
  let t = 1000;
  const clock = { now: () => t, advance: (ms) => { t += ms; } };
  const room = new Room('TEST', () => {}, { now: clock.now, rand: () => 0.5 });
  const players = names.map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  return { room, players, clock };
}
/** Run a room's pending timer now (and cancel the real one). */
const fireTimer = (room) => { const t = room.timer; const fn = t._onTimeout; clearTimeout(t); fn.call(t); };
const flightOf = (room) => room.rally.state === 'flight' ? room.rally : null;

test('pingpong: 1 v 1; a third player can’t join; alone you play the CPU', () => {
  const { room } = setup(['ann', 'bob']);
  assert.ok(room.join('cat').error, 'room is full at 2');
  assert.ok(room.start());
  assert.deepEqual(Object.keys(room.sides), ['A', 'B']);
  assert.notEqual(room.sides.B, CPU_ID);
  room.destroy();

  const solo = setup(['ann']);
  assert.ok(solo.room.start());
  assert.equal(solo.room.sides.B, CPU_ID);
  assert.equal(solo.room.hostView().sides.B.name, 'CPU');
  solo.room.destroy();
});

test('pingpong: serve, return in the window, and timing aims the shot', () => {
  const { room, players: [ann, bob], clock } = setup();
  room.start();
  assert.equal(room.rally.state, 'serve');
  assert.equal(room.rally.by, 'A');
  assert.equal(room.swing('B', 1).result, 'wait', 'only the server can serve');
  assert.equal(room.handleAction('player:swing', ann, { p: 1 }).result, 'serve');
  const f = flightOf(room);
  assert.equal(f.from, 'A');
  assert.equal(f.to, 'B');

  // Bob swings right on time: a hit, aimed straight.
  clock.advance(f.dur);
  const r = room.handleAction('player:swing', bob, { p: 1 });
  assert.equal(r.result, 'hit');
  assert.equal(r.timing, 'perfect');
  const back = flightOf(room);
  assert.equal(back.from, 'B');
  assert.equal(back.hits, 2);

  // Ann swings early (inside the window): it goes to one side; late: the other.
  clock.advance(back.dur - EARLY + 20);
  assert.equal(room.handleAction('player:swing', ann, { p: 1 }).timing, 'early');
  const early = flightOf(room);
  clock.advance(early.dur + LATE - 20);
  assert.equal(room.handleAction('player:swing', bob, { p: 1 }).timing, 'late');
  const late = flightOf(room);
  assert.ok(early.x1 < -0.3, 'early from A goes left');
  assert.ok(late.x1 < -0.3, 'late from B goes to B’s right, which is A’s left');
  room.destroy();
});

test('pingpong: harder swings are faster balls, and rallies speed up', () => {
  const { room, clock } = setup();
  room.start();
  room.swing('A', 1);
  const durs = [];
  for (const [side, p] of [['B', 0.4], ['A', 1.5], ['B', 0.4]]) {
    clock.advance(flightOf(room).dur);
    assert.equal(room.swing(side, p).result, 'hit');
    durs.push(flightOf(room).dur);
  }
  assert.ok(durs[1] < durs[0], 'a hard swing is quicker');
  assert.ok(durs[2] < durs[0], 'same power, later in the rally: quicker');
  room.destroy();
});

test('pingpong: swinging too early locks your paddle for a moment, so flailing misses; not swinging lets it past', () => {
  const { room, clock } = setup();
  room.start();
  room.swing('A', 1);
  let f = flightOf(room);
  const t0 = 1000;
  // Swing just before the window: "early", and the paddle is locked…
  const early = EARLY + 100;
  clock.advance(f.dur - early);
  assert.equal(room.swing('B', 1).result, 'early');
  assert.equal(room.rally.state, 'flight', 'no point lost for it');
  // …so a swing right on time doesn't count…
  clock.advance(early);
  assert.equal(room.swing('B', 1).result, 'locked');
  // …but once the lock is over (still inside the window), it hits.
  clock.advance(EARLY_LOCK - early + 10);
  assert.ok(clock.now() - t0 - f.dur <= LATE, 'still inside the window');
  assert.equal(room.swing('B', 1).result, 'hit');
  // Now nobody swings back at B's ball: it goes past A.
  fireTimer(room);
  assert.deepEqual(room.score, { A: 0, B: 1 });
  assert.match(room.rally.message, /missed/);

  fireTimer(room); // next serve (A still serves: 2 each)
  assert.equal(room.rally.state, 'serve');
  assert.equal(room.rally.by, 'A');
  clock.advance(1000);
  room.swing('A', 1);
  fireTimer(room); // nobody swings: it goes past B
  assert.deepEqual(room.score, { A: 1, B: 1 });
  fireTimer(room);
  assert.equal(room.rally.by, 'B', 'serve changes every 2 points');
  room.destroy();
});

test('pingpong: first to 7, win by 2, then back to the lobby', () => {
  const { room } = setup();
  room.start();
  room.score = { A: WIN_AT - 1, B: WIN_AT - 1 };
  room.pointTo('A', 'test');
  assert.equal(room.winner, null, 'no 2-point lead yet');
  fireTimer(room);
  room.pointTo('A', 'test');
  assert.equal(room.winner, 'A');
  fireTimer(room);
  assert.equal(room.phase, 'end');
  assert.ok(room.backToLobby());
  assert.equal(room.phase, 'lobby');
  room.destroy();
});

test('pingpong: the CPU returns balls by itself', async () => {
  const { room, clock } = setup(['ann']);
  room.start();
  room.swing('A', 1);
  assert.equal(room.rally.to, 'B');
  // rand() = 0.5 → the CPU doesn't miss; its swing lands near the arrival time.
  clock.advance(room.rally.dur);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(room.stats.B.hits, 1, 'the CPU hit it back');
  room.destroy();
});

test('pingpong: views give the flight’s age, not server clock times', () => {
  const { room, clock } = setup();
  room.start();
  room.swing('A', 1);
  clock.advance(200);
  const v = room.playerView(room.players.get(room.sides.B));
  assert.equal(v.rally.age, 200);
  assert.equal(v.me.side, 'B');
  assert.ok(!('t0' in v.rally));
  room.destroy();
});
