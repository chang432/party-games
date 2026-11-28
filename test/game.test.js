'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game module loads

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');

function startServer() {
  const ctx = createServer();
  return new Promise((resolve) => {
    ctx.server.listen(0, () => resolve({ ...ctx, url: `http://localhost:${ctx.server.address().port}` }));
  });
}

const call = (sock, event, payload) => new Promise((resolve) => sock.emit(event, payload, resolve));

function makeBot(url, { answer = true, vote = true } = {}) {
  const sock = connect(url, { transports: ['websocket'], forceNew: true });
  sock.on('state', (s) => {
    sock.lastState = s;
    if (answer && s.phase === 'answering') {
      for (const p of s.prompts) {
        if (!p.answered && !sock.sent?.has(p.id)) {
          (sock.sent ??= new Set()).add(p.id);
          sock.emit('player:answer', { matchupId: p.id, text: `answer from ${sock.id}` });
        }
      }
    }
    if (vote && s.phase === 'voting' && s.vote?.canVote && !s.vote.voted && sock.votedFor !== s.vote.matchupId) {
      sock.votedFor = s.vote.matchupId;
      const option = s.vote.options.find((o) => !o.mine);
      sock.emit('player:vote', { matchupId: s.vote.matchupId, option: option.index });
    }
  });
  return sock;
}

const waitFor = (sock, pred, ms = 8000) =>
  new Promise((resolve, reject) => {
    if (sock.lastState && pred(sock.lastState)) return resolve(sock.lastState);
    const t = setTimeout(() => reject(new Error(`timed out; last phase ${sock.lastState?.phase}`)), ms);
    const on = (s) => { if (pred(s)) { clearTimeout(t); sock.off('state', on); resolve(s); } };
    sock.on('state', on);
  });

test('a full game runs from lobby to end and back', async (t) => {
  const { server, io, url } = await startServer();
  const sockets = [];
  t.after(() => { sockets.forEach((s) => s.close()); io.close(); server.close(); });

  const host = connect(url, { transports: ['websocket'], forceNew: true });
  sockets.push(host);
  host.on('state', (s) => { host.lastState = s; });
  const created = await call(host, 'host:create');
  assert.ok(created.ok);
  assert.match(created.code, /^[A-Z]{4}$/);

  // QR endpoint
  const qr = await fetch(`${url}/api/qr/${created.code}`);
  assert.equal(qr.status, 200);
  assert.match(await qr.text(), /<svg/);

  // Not enough players yet
  const bots = [];
  for (const name of ['ann', 'bob']) {
    const b = makeBot(url);
    sockets.push(b);
    const r = await call(b, 'player:join', { code: created.code, name });
    assert.ok(r.ok, r.error);
    b.token = r.token;
    bots.push(b);
  }
  assert.equal((await call(host, 'game:start')).ok, false);

  // Duplicate names are rejected, bad codes are rejected
  const dup = makeBot(url);
  sockets.push(dup);
  assert.equal((await call(dup, 'player:join', { code: created.code, name: 'ANN' })).ok, false);
  assert.equal((await call(dup, 'player:join', { code: 'ZZZZ', name: 'x' })).ok, false);

  for (const name of ['cat', 'dan']) {
    const b = makeBot(url);
    sockets.push(b);
    const r = await call(b, 'player:join', { code: created.code, name });
    assert.ok(r.ok, r.error);
    bots.push(b);
  }

  // A non-VIP can't start; the VIP (first player) can.
  assert.equal((await call(bots[1], 'game:start')).ok, false);
  assert.equal((await call(bots[0], 'game:start')).ok, true);

  // Late joiners are blocked
  const late = makeBot(url);
  sockets.push(late);
  assert.equal((await call(late, 'player:join', { code: created.code, name: 'eve' })).ok, false);

  // Each player gets exactly two prompts in round 1
  const answering = await waitFor(bots[2], (s) => s.phase === 'answering' && s.round === 1);
  assert.equal(answering.prompts.length, 2);

  // Reconnect mid-game with the stored token
  bots[0].close();
  const again = makeBot(url);
  sockets.push(again);
  const rejoin = await call(again, 'player:join', { code: created.code, token: bots[0].token });
  assert.ok(rejoin.ok);
  assert.equal(rejoin.name, 'ANN');

  const end = await waitFor(host, (s) => s.phase === 'end', 20000);
  assert.equal(end.standings.length, 4);
  const total = end.standings.reduce((sum, p) => sum + p.score, 0);
  assert.ok(total > 0, 'somebody scored');

  assert.equal((await call(host, 'game:again')).ok, true);
  const lobby = await waitFor(host, (s) => s.phase === 'lobby');
  assert.ok(lobby.players.every((p) => p.score === 0));
});

test('a player who does not answer forfeits the matchup', async (t) => {
  const { server, io, url } = await startServer();
  const sockets = [];
  t.after(() => { sockets.forEach((s) => s.close()); io.close(); server.close(); });

  const host = connect(url, { transports: ['websocket'], forceNew: true });
  sockets.push(host);
  host.on('state', (s) => { host.lastState = s; });
  const { code } = await call(host, 'host:create');

  const bots = [];
  for (const [i, name] of ['a', 'b', 'c'].entries()) {
    const b = makeBot(url, { answer: i !== 2 });
    sockets.push(b);
    await call(b, 'player:join', { code, name });
    bots.push(b);
  }
  await call(host, 'game:start');
  const reveal = await waitFor(host, (s) => s.phase === 'reveal' && s.matchup?.result?.forfeit, 20000);
  assert.deepEqual(reveal.matchup.result.missing, ['C']);
  assert.equal(reveal.matchup.result.entries.length, 1);
});
