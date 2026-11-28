'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room } = require('../server/games/pong/game');
const { simulateThrow, BASKET, WORLD, WIND_MAX } = require('../server/games/pong/physics');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rooms = [];
test.after(() => rooms.forEach((r) => r.destroy()));

const DEG = Math.PI / 180;
/** Find a power that sinks it at this angle and wind (searching like a player would). */
function makePower(team, angleDeg, wind) {
  for (let p = 0.3; p <= 1; p += 0.002) if (simulateThrow(team, angleDeg * DEG, p, wind).made) return p;
  return null;
}

function setup(names = ['a', 'b', 'c', 'd']) {
  const room = new Room('TEST', () => {});
  rooms.push(room);
  const players = names.map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  return { room, players };
}

function startPlaying(room) {
  assert.ok(room.start());
  assert.equal(room.phase, 'countdown');
  room.clearTimer();
  room.phase = 'playing';
  room.setTimer(60000, () => room.buzzer());
}

test('physics: a good throw goes in, too soft or too hard misses', () => {
  const p = makePower('L', -50, 0);
  assert.ok(p, 'there is a power that sinks it');
  assert.equal(simulateThrow('L', -50 * DEG, p + 0.02, 0).made, true);
  assert.equal(simulateThrow('L', -50 * DEG, p - 0.1, 0).made, false, 'short');
  assert.equal(simulateThrow('L', -50 * DEG, p + 0.15, 0).made, false, 'long');
  const r = simulateThrow('L', -50 * DEG, p + 0.02, 0);
  const [x, y] = r.frames.at(-1);
  assert.ok(x > BASKET.x0 && x < BASKET.x1 && y <= WORLD.floor, 'ball ends inside the basket');
});

test('physics: wind matters and both sides are mirror images', () => {
  const calm = makePower('L', -50, 0);
  const head = makePower('L', -50, -WIND_MAX);
  const tail = makePower('L', -50, WIND_MAX);
  assert.ok(head > calm + 0.03, 'a headwind needs a harder throw');
  assert.ok(tail < calm - 0.02, 'a tailwind needs a softer throw');
  assert.equal(simulateThrow('L', -50 * DEG, calm, -WIND_MAX).made, false, 'ignoring a strong headwind misses');
  const blue = simulateThrow('R', -50 * DEG, calm + 0.01, 0);
  const red = simulateThrow('L', -50 * DEG, calm + 0.01, 0);
  assert.equal(blue.made, red.made);
  assert.equal(blue.frames.at(-1)[0], WORLD.w - red.frames.at(-1)[0]);
});

test('lobby: teams balance, switching works, both teams need someone', () => {
  const { room, players } = setup(['a', 'b', 'c']);
  assert.deepEqual(players.map((p) => p.team), ['L', 'R', 'L']);
  room.setTeam(players[1], 'L');
  assert.equal(room.start(), false);
  room.setTeam(players[1], 'R');
  assert.ok(room.updateSettings({ duration: 60 }));
  assert.equal(room.updateSettings({ duration: 7 }), false);
  assert.ok(room.start());
});

test('throwing: one ball in the air each, fresh wind every throw, makes score for the team', async () => {
  const { room, players } = setup();
  const [a, b] = players; // a on Red, b on Blue
  startPlaying(room);
  const wind = a.wind;
  const p = makePower('L', -50, wind);
  const res = room.throwBall(a, { angle: -50 * DEG, power: p + 0.01 });
  assert.ok(res.ok);
  assert.equal(res.made, true);
  assert.notEqual(a.wind, wind, 'new wind after a throw (almost surely)');
  assert.equal(room.throwBall(a, { angle: -0.8, power: 0.6 }).ok, false, 'still in the air');
  assert.equal(room.playerView(a).me.inFlight, true);
  // Blue throws at the same time and misses.
  assert.ok(room.throwBall(b, { angle: -0.2, power: 0.1 }).ok);
  assert.equal(room.score.L, 0, 'point lands when the ball does');
  await wait(60);
  assert.deepEqual(room.score, { L: 1, R: 0 });
  assert.equal(a.makes, 1);
  assert.equal(a.throws, 1);
  assert.equal(b.makes, 0);
  await wait(80); // a made ball rattles around in the basket a moment before it settles
  assert.equal(room.playerView(a).me.inFlight, false);
  assert.equal(room.throwBall(a, { angle: 0, power: 2 }).ok, false, 'bad power');
});

test('buzzer: no new throws, balls in the air still count, then the winner', async () => {
  const { room, players } = setup(['a', 'b']);
  const [a, b] = players;
  startPlaying(room);
  room.throwBall(a, { angle: -50 * DEG, power: makePower('L', -50, a.wind) + 0.01 });
  room.buzzer();
  assert.equal(room.phase, 'buzzer');
  assert.equal(room.throwBall(b, { angle: -0.8, power: 0.6 }).ok, false);
  await wait(80);
  assert.equal(room.phase, 'end');
  assert.equal(room.score.L, 1);
  assert.equal(room.hostView().winner, 'L');
  assert.ok(room.backToLobby());
  assert.deepEqual(room.score, { L: 0, R: 0 });
});

test('a tie is a tie', () => {
  const { room } = setup(['a', 'b']);
  startPlaying(room);
  room.buzzer();
  assert.equal(room.phase, 'end');
  assert.equal(room.winner, null);
});

test('sockets: throws are broadcast to the TV and phones', async () => {
  const { server, io } = createServer();
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const call = (sock, event, payload) => new Promise((resolve) => sock.emit(event, payload, resolve));
  const host = connect(url);
  const created = await call(host, 'host:create', { game: 'pong' });
  assert.ok(created.ok);
  const thrown = [];
  host.on('throw', (m) => thrown.push(m));
  const phones = [connect(url), connect(url)];
  const states = [null, null];
  phones.forEach((s, i) => s.on('state', (st) => { states[i] = st; }));
  for (const [i, s] of phones.entries()) assert.ok((await call(s, 'player:join', { code: created.code, name: `p${i}`, game: 'pong' })).ok);
  assert.ok((await call(phones[0], 'game:start')).ok);
  for (let i = 0; i < 100 && states[0]?.phase !== 'playing'; i++) await wait(10);
  assert.equal(states[0].phase, 'playing');
  assert.ok(typeof states[0].me.wind === 'number');
  assert.ok((await call(phones[0], 'player:throw', { angle: -0.9, power: 0.66 })).ok);
  await wait(30);
  assert.equal(thrown.length, 1);
  assert.ok(thrown[0].frames.length > 5);
  const html = await (await fetch(`${url}/pong/play`)).text();
  assert.ok(html.includes('/pong/scene.js'));
  for (const s of [host, ...phones]) s.close();
  io.close();
  server.close();
});
