'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room } = require('../server/games/wheel/game');

const entry = (name) => ({ truths: [`${name} truth 1`, `${name} truth 2`], dares: [`${name} dare 1`, `${name} dare 2`] });

function setup(names = ['a', 'b', 'c']) {
  const room = new Room('TEST', () => {});
  const players = names.map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  assert.ok(room.start());
  return { room, players };
}

function setupWheel(names) {
  const ctx = setup(names);
  for (const p of ctx.players) assert.ok(ctx.room.submit(p, entry(p.name)).ok);
  return ctx;
}

test('writing: no timer, 2 truths and 2 dares each, the wheel starts once everyone is in', () => {
  const { room, players } = setup();
  assert.equal(room.phase, 'writing');
  assert.equal(room.remaining, null, 'no time limit');
  const [a, b, c] = players;
  assert.equal(room.submit(a, { truths: ['x'], dares: ['y', 'z'] }).ok, false, 'needs 2 truths');
  assert.equal(room.submit(a, { truths: ['x', '  '], dares: ['y', 'z'] }).ok, false, 'no blanks');
  assert.ok(room.submit(a, entry('a')).ok);
  assert.ok(room.submit(b, entry('b')).ok);
  assert.equal(room.phase, 'writing');
  assert.ok(room.unsubmit(b), 'you can go back and edit');
  assert.ok(room.submit(b, { truths: ['new 1', 'new 2'], dares: ['new 3', 'new 4'] }).ok);
  assert.ok(room.submit(c, entry('c')).ok);
  assert.equal(room.phase, 'turn');
  assert.equal(room.wheel.length, 12);
  assert.equal(room.wheel.filter((e) => e.kind === 'truth').length, 6);
  assert.ok(room.wheel.some((e) => e.text === 'new 1'), 'the edited version is used');
  assert.ok(!room.hostView().wheel.some((e) => 'authorId' in e), 'authors stay anonymous');
  room.destroy();
});

test('a player who disconnects while writing is waited for, unless the host starts without them', () => {
  const { room, players } = setup();
  const [a, b, c] = players;
  room.submit(a, entry('a'));
  room.detach(c, 'sock-c');
  assert.equal(room.phase, 'writing');
  assert.equal(room.controlAction({ type: 'startWheel' }, true), false, 'needs at least 2 players done');
  room.submit(b, entry('b'));
  assert.equal(room.phase, 'writing', 'still waiting for c');
  assert.ok(room.controlAction({ type: 'startWheel' }, true));
  assert.equal(room.phase, 'turn');
  assert.equal(room.wheel.length, 8);
  assert.ok(!room.seating.includes(c.id), 'only writers take turns');
  room.destroy();
});

test('turns: only the spinner (or the TV) spins; the entry comes off the wheel; ends when empty', () => {
  const { room, players } = setupWheel(['a', 'b']);
  const order = [];
  let spins = 0;
  while (room.phase !== 'end') {
    assert.equal(room.phase, 'turn');
    const spinner = room.spinner;
    order.push(spinner.name);
    const other = players.find((p) => p !== spinner);
    assert.equal(room.handleAction('player:spin', other).ok, false, 'not your turn');
    const before = room.wheel.length;
    assert.ok(spins % 2 ? room.controlAction({ type: 'spin' }, true) : room.handleAction('player:spin', spinner));
    spins += 1;
    assert.equal(room.phase, 'spinning');
    const chosen = room.chosen;
    assert.equal(room.hostView().chosen, null, 'not revealed until it stops');
    assert.equal(room.playerView(spinner).spin, null, 'phones can’t peek at the result');
    assert.equal(room.hostView().spin.index, room.wheel.findIndex((e) => e.id === chosen.id), 'the TV lands on the picked slice');
    assert.equal(room.controlAction({ type: 'spin' }, true), false, 'no double spin');
    // Let the spin finish.
    room.clearTimer();
    room.phase = 'result';
    assert.equal(room.hostView().chosen.text, chosen.text);
    assert.equal(room.handleAction('player:done', other), false, 'only the spinner says done');
    assert.ok(room.handleAction('player:done', spinner));
    assert.equal(room.wheel.length, before - 1);
    assert.ok(!room.wheel.some((e) => e.id === chosen.id), 'removed from the wheel');
  }
  assert.equal(spins, 8);
  assert.equal(room.done, 8);
  assert.deepEqual(order.slice(0, 4), [order[0], order[1], order[0], order[1]], 'players alternate');
  assert.ok(room.backToLobby());
  assert.equal(room.phase, 'lobby');
  room.destroy();
});

test('every entry on the wheel has an equal chance', () => {
  const { room } = setupWheel(['a', 'b', 'c']); // 12 entries
  const n = room.wheel.length;
  const counts = new Array(n).fill(0);
  const trials = 24000;
  for (let i = 0; i < trials; i++) {
    room.phase = 'turn';
    room.chosen = null;
    assert.ok(room.spinWheel());
    counts[room.spin.index] += 1;
    assert.equal(room.chosen, room.wheel[room.spin.index]);
    assert.ok(room.spin.offset > 0 && room.spin.offset < 1);
  }
  room.clearTimer();
  // Chi-squared with 11 degrees of freedom: 31.3 is the 0.1% critical value.
  const expected = trials / n;
  const chi2 = counts.reduce((sum, c) => sum + (c - expected) ** 2 / expected, 0);
  assert.ok(chi2 < 31.3, `slices look uneven: ${counts.join(', ')} (chi² ${chi2.toFixed(1)})`);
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

test('over sockets: write, spin until the wheel is empty, play again', async (t) => {
  const ctx = createServer();
  await new Promise((r) => ctx.server.listen(0, r));
  const url = `http://localhost:${ctx.server.address().port}`;
  const sockets = [];
  const open = () => { const s = connect(url, { transports: ['websocket'], forceNew: true }); sockets.push(s); return s; };
  t.after(() => { sockets.forEach((s) => s.close()); ctx.io.close(); ctx.server.close(); });

  const host = open();
  host.on('state', (s) => { host.lastState = s; });
  const created = await call(host, 'host:create', { game: 'wheel' });
  assert.ok(created.ok);

  const bots = [];
  for (const name of ['ann', 'bob']) {
    const b = open();
    b.on('state', (s) => { b.lastState = s; });
    assert.ok((await call(b, 'player:join', { code: created.code, name, game: 'wheel' })).ok);
    bots.push(b);
  }
  assert.ok((await call(host, 'game:start')).ok);
  await waitFor(host, (s) => s.phase === 'writing');
  for (const [i, b] of bots.entries()) assert.ok((await call(b, 'player:submit', entry(`p${i}`))).ok);
  let s = await waitFor(host, (st) => st.phase === 'turn');
  assert.equal(s.wheel.length, 8);

  for (let turn = 0; turn < 8; turn++) {
    const isUp = (st) => st.phase === 'turn' && st.done === turn && st.me.isSpinner;
    const spinnerBot = await Promise.any(bots.map((b) => waitFor(b, isUp).then(() => b)));
    assert.ok((await call(spinnerBot, 'player:spin')).ok);
    const result = await waitFor(spinnerBot, (st) => st.phase === 'result');
    assert.ok(result.chosen.text);
    assert.ok((await call(spinnerBot, 'player:done')).ok);
  }
  s = await waitFor(host, (st) => st.phase === 'end');
  assert.equal(s.done, 8);
  assert.ok((await call(host, 'game:again')).ok);
  await waitFor(host, (st) => st.phase === 'lobby');
});
