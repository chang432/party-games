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

function makeBot(url, { answer = true, vote = true, write = 'custom' } = {}) {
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
    if (s.phase === 'writing' && s.writing?.writerId === s.me.id && sock.wroteRound !== s.round) {
      sock.wroteRound = s.round;
      sock.emit('player:prompt', { prompt: write === 'custom' ? `custom ${s.me.name} r${s.round}` : '' });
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
  const seen = { writers: [], prompts: [] };
  host.on('state', (s) => {
    host.lastState = s;
    if (s.phase === 'writing' && seen.writers.at(-1)?.round !== s.round) {
      const lowest = Math.min(...s.players.map((p) => p.score));
      seen.writers.push({ round: s.round, id: s.writing.writerId, wasLowest: s.players.find((p) => p.id === s.writing.writerId).score === lowest });
    }
    if (s.phase === 'voting' && !seen.prompts.some((p) => p.round === s.round && p.prompt === s.matchup.prompt)) {
      seen.prompts.push({ round: s.round, prompt: s.matchup.prompt, author: s.matchup.author });
    }
  });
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

  // Last place wrote only the final prompt (after round 2), and it was used with credit.
  assert.deepEqual(seen.writers.map((w) => w.round), [2]);
  assert.ok(seen.writers[0].wasLowest, 'writer was in last place');
  assert.ok(seen.prompts.filter((p) => p.round < 3).every((p) => !p.author), 'rounds 1-2 use stock prompts');
  const final = seen.prompts.find((p) => p.round === 3);
  assert.match(final.prompt, /^custom .* r2$/);
  assert.ok(final.author);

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

test('last place writes the final prompt only; an empty prompt falls back to a stock one', () => {
  const { Room } = require('../server/games/zinger/game');
  const setup = () => {
    const room = new Room('TEST', () => {});
    const players = ['a', 'b', 'c', 'd'].map((n) => {
      const { player } = room.join(n);
      room.attach(player, `sock-${n}`);
      return player;
    });
    room.start();
    room.clearTimer();
    return { room, players };
  };

  // After round 1 there is no writing phase.
  let { room, players } = setup();
  room.round = 1;
  room.showScores();
  room.afterScores(); // what the scoreboard timer does when it fires
  assert.equal(room.phase, 'intro');
  assert.equal(room.round, 2);
  room.destroy();

  // After round 2, the lowest scorer writes the single final prompt.
  ({ room, players } = setup());
  room.round = 2;
  players.forEach((p, i) => { p.score = 1000 - i * 100; }); // 'd' is last
  room.showScores();
  room.afterScores();
  assert.equal(room.phase, 'writing');
  assert.equal(room.writing.writerId, players[3].id);
  assert.equal(room.submitPrompt(players[0], 'nope'), false, 'only the writer can submit');
  assert.ok(room.submitPrompt(players[3], '  The worst thing to find in a sock  '));
  assert.equal(room.phase, 'intro');
  room.clearTimer();
  room.beginAnswering();
  room.clearTimer();
  assert.equal(room.matchups.length, 1);
  assert.equal(room.matchups[0].prompt, 'The worst thing to find in a sock');
  assert.equal(room.matchups[0].authorId, players[3].id);
  room.destroy();

  // "Just use a regular prompt"
  ({ room, players } = setup());
  room.round = 2;
  room.beginWriting();
  assert.ok(room.submitPrompt(players.find((p) => p.id === room.writing.writerId), ''));
  room.clearTimer();
  room.beginAnswering();
  room.clearTimer();
  assert.equal(room.matchups[0].authorId, null);
  assert.ok(room.matchups[0].prompt);
  room.destroy();
});

test('rooms hold up to 12 players and a full 12-player round pairs everyone twice', () => {
  const { Room, MAX_PLAYERS } = require('../server/games/zinger/game');
  assert.equal(MAX_PLAYERS, 12);
  const room = new Room('TEST', () => {});
  const players = [];
  for (let i = 0; i < 12; i++) {
    const { player, error } = room.join(`p${i}`);
    assert.ok(player, error);
    room.attach(player, `sock-${i}`);
    players.push(player);
  }
  assert.equal(room.join('one-too-many').error, 'That room is full.');
  assert.equal(new Set(players.map((p) => p.color)).size, 12, 'every player gets a distinct color');

  room.start();
  room.clearTimer();
  room.beginAnswering();
  room.clearTimer();
  assert.equal(room.matchups.length, 12);
  for (const p of players) assert.equal(room.matchups.filter((m) => m.playerIds.includes(p.id)).length, 2);
  room.destroy();
});

test('menu, game pages and short links are served', async (t) => {
  const { server, io, url } = await startServer();
  t.after(() => { io.close(); server.close(); });

  const menu = await fetch(`${url}/`);
  assert.equal(menu.status, 200);
  assert.match(await menu.text(), /Party Games/);
  for (const p of ['/zinger', '/zinger/', '/zinger/host', '/zinger/play', '/zinger/host.js', '/zinger/play.js', '/undercover', '/undercover/host', '/undercover/play', '/undercover/host.js', '/undercover/play.js', '/sketchy', '/sketchy/host', '/sketchy/play', '/sketchy/canvas.js', '/sketchy/host.js', '/sketchy/play.js', '/js/menu.js', '/js/common.js']) {
    const res = await fetch(url + p);
    assert.equal(res.status, 200, p);
  }
  // /play sends a code to whichever game owns it, or back to the menu if there's no such room.
  const missing = await fetch(`${url}/play?code=ABCD`, { redirect: 'manual' });
  assert.equal(missing.status, 302);
  assert.equal(missing.headers.get('location'), '/?missing=ABCD');
  const host = connect(url, { transports: ['websocket'], forceNew: true });
  t.after(() => host.close());
  const { code } = await call(host, 'host:create', { game: 'zinger' });
  const play = await fetch(`${url}/play?code=${code.toLowerCase()}`, { redirect: 'manual' });
  assert.equal(play.headers.get('location'), `/zinger/play?code=${code}`);
  const lookup = await (await fetch(`${url}/api/rooms/${code}`)).json();
  assert.equal(lookup.game, 'zinger');
  assert.equal((await fetch(`${url}/host`, { redirect: 'manual' })).headers.get('location'), '/');
});
