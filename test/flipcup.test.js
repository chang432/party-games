'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room, FLIPS_EACH } = require('../server/games/flipcup/game');
const F = require('../public/flipcup/physics');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 3000) => {
  const t0 = Date.now();
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await wait(5); }
};
const rooms = [];
test.after(() => rooms.forEach((r) => r.destroy()));

/** The softest flick that flips the cup in this wind (searching like a player would). */
function goodFlick(wind) {
  for (let p = 0.3; p <= 3; p += 0.005) if (F.simulate({ p, dir: 1, vx: 0 }, wind).result === 'flip') return { p: p + 0.03, dir: 1, vx: 0 };
  throw new Error('no flip found');
}
const badFlick = { p: 0.4, dir: 1, vx: 0 };

function setup(red, blue) {
  const room = new Room('TEST', () => {});
  rooms.push(room);
  const players = {};
  for (const [team, names] of [['L', red], ['R', blue]]) {
    for (const n of names) {
      const { player } = room.join(n);
      room.attach(player, `sock-${n}`);
      room.setTeam(player, team);
      players[n] = player;
    }
  }
  return { room, players };
}

function startPlaying(room) {
  assert.ok(room.start());
  assert.equal(room.phase, 'countdown');
  room.clearTimer();
  room.phase = 'playing';
}

const current = (room, team) => room.players.get(room.currentId(team));
const settle = (room, team) => until(() => !room.progress[team].busy || room.phase !== 'playing');

test('physics: a p = 1 flick with no wind flips; too soft lands face up; wind shifts the sweet spot', () => {
  assert.equal(F.simulate({ p: 1, dir: 1, vx: 0 }, 0).result, 'flip');
  const soft = F.simulate({ p: 0.5, dir: 1, vx: 0 }, 0);
  assert.notEqual(soft.result, 'flip');
  assert.ok(soft.soft);
  assert.notEqual(F.simulate({ p: 1.8, dir: 1, vx: 0 }, 0).result, 'flip', 'too hard');
  // Wind blowing right adds spin: you need a softer flick.
  assert.ok(goodFlick(F.WIND_MAX).p < goodFlick(0).p);
  assert.ok(goodFlick(-F.WIND_MAX).p > goodFlick(0).p);
  for (let i = 0; i < 200; i++) assert.ok(Math.abs(F.randomWind()) <= F.WIND_MAX);
  assert.equal(F.sanitize({ p: 'x' }), null);
  assert.equal(F.sanitize({ p: 99 }), null);
  assert.deepEqual(F.sanitize({ p: 1, dir: 7, vx: 9 }), { p: 1, dir: 1, vx: 1 });
});

test('start: random order per team, one wind per spot shared by both teams; a team of one just goes every time', () => {
  const { room, players } = setup(['a', 'b', 'c'], ['x']);
  startPlaying(room);
  assert.equal(room.winds.length, 3);
  assert.deepEqual([...room.order.L].sort(), [players.a.id, players.b.id, players.c.id].sort());
  assert.deepEqual(room.order.R, [players.x.id, players.x.id, players.x.id], 'solo player goes 3 times, no pick needed');
  const v = room.hostView();
  assert.equal(v.winds.length, 3);
  assert.equal(v.flipsEach, 3);
});

test('uneven teams: the short team’s captain picks who goes twice; it goes at the end of the order', () => {
  const { room, players } = setup(['a', 'b', 'c'], ['x', 'y']);
  assert.ok(room.start());
  assert.equal(room.phase, 'picking');
  assert.deepEqual(room.hostView().pick, { team: 'R', need: 1, captainId: players.x.id });
  assert.equal(room.handleAction('player:pick', players.y, { ids: [players.y.id] }).ok, false, 'only the captain');
  assert.equal(room.handleAction('player:pick', players.a, { ids: [players.a.id] }).ok, false, 'not the other team');
  assert.equal(room.handleAction('player:pick', players.x, { ids: [players.a.id] }).ok, false, 'own teammates only');
  assert.equal(room.handleAction('player:pick', players.x, { ids: [] }).ok, false, 'must pick 1');
  assert.ok(room.handleAction('player:pick', players.x, { ids: [players.y.id] }).ok);
  assert.equal(room.phase, 'countdown');
  assert.equal(room.order.L.length, 3);
  assert.equal(room.order.R.length, 3);
  assert.equal(room.order.R[2], players.y.id, 'the extra turn is last');
  assert.deepEqual([...room.order.R.slice(0, 2)].sort(), [players.x.id, players.y.id].sort());
});

test('uneven by more than one: extra turns are spread out; a captain who drops is replaced; time out picks at random', async () => {
  const { room, players } = setup(['a', 'b', 'c', 'd', 'e'], ['x', 'y']);
  assert.ok(room.start());
  assert.equal(room.pick.need, 3);
  assert.equal(room.handleAction('player:pick', players.x, { ids: [players.x.id, players.x.id, players.x.id] }).ok, false, 'max 2 each');
  room.detach(players.x, 'sock-x');
  assert.equal(room.hostView().pick.captainId, players.y.id, 'y takes over as captain');
  assert.ok(room.handleAction('player:pick', players.y, { ids: [players.x.id, players.y.id, players.y.id] }).ok);
  assert.equal(room.order.R.length, 5);

  const again = setup(['a2', 'b2', 'c2'], ['x2', 'y2']);
  assert.ok(again.room.start());
  await until(() => again.room.phase === 'countdown');
  assert.equal(again.room.order.R.length, 3, 'random pick filled the spot');
});

test('3 flips each, only the player up can flick, misses do not count, first team through wins', async () => {
  const { room, players } = setup(['a', 'b'], ['x', 'y']);
  startPlaying(room);
  const redOrder = [...room.order.L];

  // Not your turn.
  const waiting = room.players.get(redOrder[1]);
  assert.equal(room.flick(waiting, goodFlick(room.winds[0])).ok, false);

  // A miss: attempts go up, flips don't.
  const first = current(room, 'L');
  const miss = room.flick(first, badFlick);
  assert.ok(miss.ok);
  assert.notEqual(miss.result, 'flip');
  assert.equal(room.flick(first, goodFlick(room.winds[0])).ok, false, 'wait for the cup to land');
  await settle(room, 'L');
  assert.equal(room.progress.L.flips, 0);
  assert.equal(room.progress.L.attempts, 1);

  // Red flips all the way through; Blue never goes.
  for (let leg = 0; leg < 2; leg++) {
    const up = current(room, 'L');
    assert.equal(up.id, redOrder[leg]);
    for (let i = 0; i < FLIPS_EACH; i++) {
      assert.equal(room.progress.L.leg, leg);
      assert.equal(room.flick(up, goodFlick(room.winds[leg])).result, 'flip');
      await settle(room, 'L');
    }
  }
  assert.equal(room.phase, 'end');
  assert.equal(room.winner, 'L');
  assert.equal(players.a.flips + players.b.flips, 6);
  assert.equal(room.flick(players.x, goodFlick(0)).ok, false, 'game over');
  assert.ok(room.backToLobby());
  assert.equal(room.phase, 'lobby');
});

test('the same spot on both teams faces the same wind', async () => {
  const { room } = setup(['a'], ['x']);
  startPlaying(room);
  room.winds = [F.WIND_MAX]; // a strong wind blowing right
  const f = goodFlick(F.WIND_MAX);
  assert.equal(F.simulate(f, 0).result === 'flip', false, 'that flick only works with this wind');
  assert.equal(room.flick(current(room, 'L'), f).result, 'flip');
  assert.equal(room.flick(current(room, 'R'), f).result, 'flip');
});

test('if the player up disconnects, a teammate can flip for them', () => {
  const { room } = setup(['a', 'b'], ['x']);
  startPlaying(room);
  const up = current(room, 'L');
  const mate = room.list.find((p) => p.team === 'L' && p !== up);
  assert.equal(room.playerView(mate).me.myTurn, false);
  room.detach(up, `sock-${up.name.toLowerCase()}`);
  const me = room.playerView(mate).me;
  assert.ok(me.myTurn);
  assert.ok(me.subbing);
  assert.ok(room.flick(mate, badFlick).ok);
});

test('end to end over sockets: host sees the flip, phones see progress', async () => {
  const { server, rooms: live } = createServer();
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const sockets = [];
  const open = () => { const s = connect(url, { transports: ['websocket'], forceNew: true }); sockets.push(s); return s; };
  const ask = (s, ev, payload) => new Promise((r) => s.emit(ev, payload, r));
  try {
    const host = open();
    const flips = [];
    host.on('flip', (m) => flips.push(m));
    const { code } = await ask(host, 'host:create', { game: 'flipcup' });
    const a = open(), b = open();
    let stateA = null;
    a.on('state', (s) => { stateA = s; });
    assert.ok((await ask(a, 'player:join', { code, name: 'ann', game: 'flipcup' })).ok);
    assert.ok((await ask(b, 'player:join', { code, name: 'bob', game: 'flipcup' })).ok);
    await until(() => stateA?.players.length === 2);
    assert.notEqual(stateA.players[0].team, stateA.players[1].team, 'auto-balanced teams');
    assert.ok((await ask(host, 'game:start')).ok);
    await until(() => stateA?.phase === 'playing');
    assert.ok(stateA.me.myTurn);
    const res = await ask(a, 'player:flick', goodFlick(stateA.winds[0]));
    assert.equal(res.result, 'flip');
    await until(() => flips.length === 1);
    assert.equal(flips[0].name, 'ANN');
    assert.ok(flips[0].frames.length > 10);
    await until(() => stateA.progress[stateA.me.team].flips === 1);
    assert.equal(live.get(code).progress[stateA.me.team].flips, 1);
  } finally {
    sockets.forEach((s) => s.close());
    live.forEach((r) => r.destroy());
    await new Promise((r) => server.close(r));
  }
});
