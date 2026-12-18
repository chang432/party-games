'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room } = require('../server/games/firstlast/game');

const entry = (name) => ({ first: `${name} first`, last: `${name} last` });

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

function setupReading(names) {
  const ctx = setup(names);
  for (const p of ctx.players) assert.ok(ctx.room.submit(p, entry(p.name)).ok);
  return ctx;
}

test('writing: no timer, one first and one last each, reading starts once everyone is in', () => {
  const { room, players } = setup();
  const [a, b, c] = players;
  assert.equal(room.phase, 'writing');
  assert.equal(room.remaining, null);
  assert.equal(room.submit(a, { first: 'jump', last: '  ' }).ok, false, 'both blanks needed');
  assert.ok(room.submit(a, { first: 'First person to touch the floor.', last: 'stand up!' }).ok);
  assert.deepEqual(room.submissions.get(a.id), { first: 'touch the floor', last: 'stand up' }, 'the template words are trimmed off');
  assert.ok(room.submit(b, entry('b')).ok);
  assert.ok(room.unsubmit(b), 'can go back and edit');
  assert.ok(room.submit(b, entry('b2')).ok);
  assert.equal(room.phase, 'writing');
  assert.ok(room.submit(c, entry('c')).ok);
  assert.equal(room.phase, 'reading');
  assert.equal(room.total, 6);
  assert.ok([...room.deck, room.current].some((p) => p.text === 'b2 first'), 'edited version used');
  room.destroy();
});

test('each prompt shows only on the reader’s phone; Next passes to the next player until all are used', () => {
  const { room, players } = setupReading();
  const seen = [];
  const readers = [];
  while (room.phase === 'reading') {
    const reader = room.reader;
    readers.push(reader.id);
    const v = room.playerView(reader);
    assert.ok(v.me.isReader && v.prompt);
    assert.ok(room.current.authorId !== reader.id || room.deck.every((p) => p.authorId === reader.id),
      'you only read your own prompt when nothing else is left');
    for (const p of players.filter((x) => x !== reader)) {
      assert.equal(room.playerView(p).prompt, null);
      assert.equal(room.handleAction('player:next', p).ok, false, 'only the reader taps Next');
    }
    assert.ok(!JSON.stringify(room.hostView()).includes(v.prompt.text), 'TV doesn’t show the prompt');
    seen.push(v.prompt.text);
    assert.ok(room.handleAction('player:next', reader));
  }
  assert.equal(room.phase, 'end');
  assert.equal(new Set(seen).size, 6, 'every prompt exactly once');
  assert.equal(readers.length, 6);
  assert.deepEqual(readers.slice(0, 3), readers.slice(3), 'takes turns in a fixed order');
  assert.equal(new Set(readers).size, 3);
  room.destroy();
});

test('host and VIP can skip; disconnected players are skipped; a dropped reader gets a grace period', async () => {
  const { room, players } = setupReading();
  const first = room.current;
  assert.ok(room.controlAction({ type: 'next' }));
  assert.notEqual(room.current, first);

  // The reader's phone locks and comes back: they keep the prompt.
  const reader = room.reader;
  const prompt = room.current;
  room.detach(reader, reader.socketId);
  room.attach(reader, 'sock-back');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(room.current, prompt);

  // Gone for good: the prompt passes to someone else, and they're skipped after that.
  room.detach(reader, 'sock-back');
  await new Promise((r) => setTimeout(r, 150));
  assert.notEqual(room.readerId, reader.id, 'new reader');
  assert.ok(room.current === prompt || room.deck.includes(prompt), 'the prompt isn’t lost (it goes back in the pile)');
  for (let i = 0; i < 3 && room.phase === 'reading'; i++) {
    assert.notEqual(room.readerId, reader.id);
    room.controlAction({ type: 'next' });
  }
  assert.equal(players.length, 3);
  room.destroy();
});

test('start without waiting needs at least 2 players done, and only they take turns', () => {
  const { room, players } = setup();
  const [a, b, c] = players;
  room.submit(a, entry('a'));
  assert.equal(room.controlAction({ type: 'startReading' }), false);
  room.submit(b, entry('b'));
  assert.ok(room.controlAction({ type: 'startReading' }));
  assert.equal(room.total, 4);
  assert.ok(!room.seating.includes(c.id));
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

test('over sockets: write, read, next, end', async (t) => {
  const ctx = createServer();
  await new Promise((r) => ctx.server.listen(0, r));
  const url = `http://localhost:${ctx.server.address().port}`;
  const sockets = [];
  const open = () => { const s = connect(url, { transports: ['websocket'], forceNew: true }); sockets.push(s); s.on('state', (st) => { s.lastState = st; }); return s; };
  t.after(() => { sockets.forEach((s) => s.close()); ctx.io.close(); ctx.server.close(); });

  const host = open();
  const created = await call(host, 'host:create', { game: 'firstlast' });
  const bots = [];
  for (const name of ['ann', 'bob']) {
    const b = open();
    assert.ok((await call(b, 'player:join', { code: created.code, name, game: 'firstlast' })).ok);
    bots.push(b);
  }
  assert.ok((await call(host, 'game:start')).ok);
  await waitFor(bots[0], (s) => s.phase === 'writing');
  for (const b of bots) assert.ok((await call(b, 'player:submit', { first: 'clap', last: 'sit down' })).ok);
  for (let i = 1; i <= 4; i++) {
    const st = await waitFor(host, (s) => s.phase === 'reading' && s.number === i);
    const reader = bots.find((b) => b.lastState.me.id === st.readerId) ?? bots.find((b) => b.lastState.me.isReader);
    const rs = await waitFor(reader, (s) => s.number === i && s.me.isReader);
    assert.ok(rs.prompt.text);
    assert.ok((await call(reader, 'player:next')).ok);
  }
  await waitFor(host, (s) => s.phase === 'end');
});
