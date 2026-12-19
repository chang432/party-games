'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../public/skeeball/physics');
const { Room, RELOAD_MS } = require('../server/games/skeeball/game');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fireTimer = (room) => { const t = room.timer; const fn = t._onTimeout; clearTimeout(t); fn.call(t); };

function setup(names = ['ann', 'bob']) {
  let t = 1000;
  const clock = { now: () => t, advance: (ms) => { t += ms; } };
  const room = new Room('TEST', () => {}, { now: clock.now });
  const players = names.map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  return { room, players, clock };
}

test('skeeball physics: power picks the ring, aim picks the side; a 100 is possible', () => {
  const at = (power, aim = 0) => S.simulate({ power, aim, spin: 0 });
  assert.equal(at(1).points, 50, 'a solid throw up the middle is a 50');
  assert.ok(at(0.4).points <= 20, 'a soft one drops low');
  assert.ok(at(1.3).points < 50 && at(0.8).points < 50, 'too hard or too soft misses the 50');
  assert.ok(at(1, -1).land.u < -0.15 && at(1, 1).land.u > 0.15, 'aim moves it across');
  let hundred = false;
  for (let p = 1.3; p <= 1.9 && !hundred; p += 0.02) for (const a of [-0.85, 0.85]) if (at(p, a).points === 100) hundred = true;
  assert.ok(hundred, 'the corner pockets can be hit');
  // Overthrowing never pays: off the net it drops low.
  for (let p = 1.9; p <= 2.5; p += 0.05) for (const a of [-1, -0.85, 0, 0.85, 1]) assert.ok(at(p, a).points <= 20, `power ${p.toFixed(2)} aim ${a}`);
  // The path starts at the foul line and ends in the hole it scored.
  const r = at(1);
  assert.deepEqual([r.at(0).z, r.at(0).sink], [0, 0]);
  assert.equal(r.at(r.duration).sink, 1);
  // Bad input is cleaned up; same throw, same result.
  assert.equal(S.sanitize({ power: 'x' }), null);
  assert.equal(S.simulate({ power: 1, aim: 0.3, spin: 0.2 }).points, S.simulate({ power: 1, aim: 0.3, spin: 0.2 }).points);
});

test('skeeball: everyone throws at once; points count when the ball drops; 9 balls each', async () => {
  const { room, players: [ann, bob], clock } = setup();
  assert.ok(room.start());
  assert.equal(room.phase, 'countdown');
  assert.equal(room.handleAction('player:throw', ann, { power: 1 }).ok, false, 'not during the countdown');
  fireTimer(room);
  assert.equal(room.phase, 'playing');

  const a = room.handleAction('player:throw', ann, { power: 1, aim: 0 });
  const b = room.handleAction('player:throw', bob, { power: 0.4, aim: 0.5 });
  assert.ok(a.ok && b.ok, 'both at the same time');
  assert.equal(a.points, 50);
  assert.equal(room.hostView().players.find((p) => p.id === ann.id).total, 0, 'not counted until it drops');
  assert.equal(room.hostView().balls.length, 2);
  assert.equal(room.handleAction('player:throw', ann, { power: 1 }).ok, false, 'one ball at a time each');

  await wait(Math.ceil(a.duration * 10) + 40); // timers run at 1/100 speed in tests
  assert.equal(room.hostView().players.find((p) => p.id === ann.id).total, 50);
  assert.equal(room.playerView(ann).me.balls, S.BALLS - 1);

  // Throw out the rest: the game ends once every ball has dropped.
  for (let i = 0; i < S.BALLS; i++) {
    clock.advance(RELOAD_MS);
    room.handleAction('player:throw', ann, { power: 1 });
    room.handleAction('player:throw', bob, { power: 1 });
  }
  assert.equal(room.playerView(ann).me.balls, 0);
  assert.equal(room.handleAction('player:throw', ann, { power: 1 }).error, 'Out of balls!');
  await wait(60);
  assert.ok(room.ending);
  fireTimer(room);
  assert.equal(room.phase, 'end');
  assert.equal(ann.score, 50 * S.BALLS);
  assert.deepEqual(room.winnerIds, [ann.id]);
  room.destroy();
});

test('skeeball: time up takes the remaining balls, but ones still rolling count', async () => {
  const { room, players: [ann] } = setup(['ann']);
  room.start();
  fireTimer(room); // countdown over
  const r = room.handleAction('player:throw', ann, { power: 1 });
  fireTimer(room); // the shot clock runs out while the ball rolls
  assert.equal(room.playerView(ann).me.balls, 0);
  assert.equal(room.hostView().remaining, null);
  fireTimer(room); // after the last ball lands
  assert.equal(room.hostView().players[0].total, r.points);
  fireTimer(room);
  assert.equal(room.phase, 'end');
  room.destroy();
});
