'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room, MAX_ROUNDS } = require('../server/games/undercover/game');

// ---------- unit tests on the room itself ----------

function setup(names = ['a', 'b', 'c', 'd']) {
  const room = new Room('TEST', () => {});
  const players = names.map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  assert.ok(room.start());
  room.clearTimer();
  room.startClueRound(); // skip the word-reveal countdown
  const undercover = players.find((p) => p.id === room.undercoverId);
  const civilians = players.filter((p) => p !== undercover);
  return { room, players, undercover, civilians };
}

const byId = (room, id) => room.players.get(id);

/** Every alive player gives a valid clue, in turn order. */
function playClues(room, prefix = 'clue') {
  let n = 0;
  while (room.phase === 'clues') {
    const p = byId(room, room.currentTurnId);
    assert.deepEqual(room.submitClue(p, `${prefix}${n++}`), { ok: true });
  }
}

test('one player gets a different word; nobody is told their role', () => {
  const { room, undercover, civilians } = setup();
  assert.notEqual(room.civilianWord, room.undercoverWord);
  for (const c of civilians) assert.equal(room.playerView(c).me.word, room.civilianWord);
  const uv = room.playerView(undercover);
  assert.equal(uv.me.word, room.undercoverWord);
  assert.equal(JSON.stringify(uv).includes('"undercover":true'), false, 'role is not leaked');
  assert.equal(uv.end, undefined);
  room.destroy();
});

test('clues: one word, in turn, never the secret word', () => {
  const { room, players } = setup();
  const first = byId(room, room.currentTurnId);
  const other = players.find((p) => p !== first);

  assert.equal(room.submitClue(other, 'hello').ok, false, 'out of turn');
  assert.equal(room.submitClue(first, 'two words').error, 'One word only!');
  assert.equal(room.submitClue(first, '').ok, false);
  assert.equal(room.submitClue(first, room.wordFor(first).split(' ')[0]).error, 'You can’t use your secret word!');
  assert.equal(room.submitClue(first, `${room.wordFor(first).split(' ')[0]}s`).ok, false, 'plural of the secret word');
  assert.deepEqual(room.submitClue(first, 'Sparkly'), { ok: true });
  assert.equal(room.rounds[0].clues[first.id], 'Sparkly');
  assert.notEqual(room.currentTurnId, first.id);

  // The host sees every clue with who said it.
  const hv = room.hostView();
  assert.equal(hv.rounds[0].clues[first.id], 'Sparkly');
  assert.equal(hv.currentTurn, room.currentTurnId);
  room.destroy();
});

test('a turn that times out is recorded as no clue and play moves on', () => {
  const { room } = setup();
  const first = room.currentTurnId;
  room.recordClue(first, null); // what the turn timer does
  assert.equal(room.rounds[0].clues[first], null);
  assert.notEqual(room.currentTurnId, first);
  room.destroy();
});

test('not enough votes → another round of clues, starting with the next player', () => {
  const { room, players } = setup();
  const firstSpeaker = room.rounds[0].order[0];
  playClues(room);
  assert.equal(room.phase, 'voting');

  // 4 alive → 3 votes needed. Two skip, two split.
  assert.ok(room.submitVote(players[0], 'skip'));
  assert.equal(room.submitVote(players[0], 'skip'), false, 'one vote each');
  assert.equal(room.submitVote(players[1], players[1].id), false, 'no voting for yourself');
  assert.ok(room.submitVote(players[1], 'skip'));
  assert.ok(room.submitVote(players[2], players[3].id));
  assert.ok(room.submitVote(players[3], players[2].id));
  assert.equal(room.phase, 'voteResult', 'voting ends as soon as everyone has voted');
  assert.equal(room.voteResult.votedOut, null);
  assert.equal(room.voteResult.needed, 3);
  assert.equal(room.voteResult.skips.length, 2);

  room.clearTimer();
  room.startClueRound();
  assert.equal(room.phase, 'clues');
  assert.equal(room.rounds.length, 2);
  assert.notEqual(room.rounds[1].order[0], firstSpeaker);
  assert.equal(room.rounds[1].order[0], room.rounds[0].order[1]);
  // Round 1's clues are still there for the host to show.
  assert.equal(Object.keys(room.hostView().rounds[0].clues).length, 4);
  room.destroy();
});

test('a majority on the undercover → civilians win and score', () => {
  const { room, players, undercover, civilians } = setup();
  playClues(room);
  for (const p of players) room.submitVote(p, p === undercover ? civilians[0].id : undercover.id);
  assert.equal(room.voteResult.votedOut, undercover.id);
  assert.equal(room.voteResult.undercover, true);
  room.clearTimer();
  room.endGame('civilians', 'caught');
  const v = room.hostView();
  assert.equal(v.end.winner, 'civilians');
  assert.equal(v.end.undercoverId, undercover.id);
  assert.ok(civilians.every((c) => c.score === 1));
  assert.equal(undercover.score, 0);
  room.destroy();
});

test('voting out a civilian: they are out, and when two remain the undercover wins', async () => {
  const { room, undercover, civilians } = setup(['a', 'b', 'c']);
  playClues(room);
  // Everyone votes for the same civilian (the victim votes for someone else).
  const victim = civilians[0];
  for (const p of room.list) room.submitVote(p, p === victim ? undercover.id : victim.id);
  assert.equal(room.voteResult.votedOut, victim.id);
  assert.equal(room.voteResult.undercover, false);
  assert.equal(room.alive.has(victim.id), false);
  assert.equal(room.playerView(victim).me.alive, false);

  await new Promise((r) => setTimeout(r, 200)); // voteResult timer → end (only 2 left)
  assert.equal(room.phase, 'end');
  assert.equal(room.winner, 'undercover');
  assert.equal(undercover.score, 3);
  room.destroy();
});

test(`the undercover wins by surviving ${MAX_ROUNDS} rounds`, () => {
  const { room, players } = setup();
  for (let r = 0; r < MAX_ROUNDS; r++) {
    playClues(room, `r${r}x`);
    for (const p of players) room.submitVote(p, 'skip');
    room.clearTimer();
    room.startClueRound();
  }
  assert.equal(room.phase, 'end');
  assert.equal(room.endReason, 'survived');
  room.destroy();
});

// ---------- end to end over sockets ----------

const call = (sock, event, payload) => new Promise((resolve) => sock.emit(event, payload, resolve));
const waitFor = (sock, pred, ms = 8000) =>
  new Promise((resolve, reject) => {
    if (sock.lastState && pred(sock.lastState)) return resolve(sock.lastState);
    const t = setTimeout(() => reject(new Error(`timed out; last phase ${sock.lastState?.phase}`)), ms);
    const on = (s) => { if (pred(s)) { clearTimeout(t); sock.off('state', on); resolve(s); } };
    sock.on('state', on);
  });

test('a full game over sockets: clues are shown with names, the room catches the undercover', async (t) => {
  const ctx = createServer();
  await new Promise((r) => ctx.server.listen(0, r));
  const url = `http://localhost:${ctx.server.address().port}`;
  const sockets = [];
  t.after(() => { sockets.forEach((s) => s.close()); ctx.io.close(); ctx.server.close(); });

  const host = connect(url, { transports: ['websocket'], forceNew: true });
  sockets.push(host);
  host.on('state', (s) => { host.lastState = s; });
  const created = await call(host, 'host:create', { game: 'undercover' });
  assert.ok(created.ok);
  const room = ctx.rooms.get(created.code);
  assert.equal(room.game, 'undercover');

  // /play and the QR code send phones to the Undercover join page.
  const play = await fetch(`${url}/play?code=${created.code}`, { redirect: 'manual' });
  assert.equal(play.headers.get('location'), `/undercover/play?code=${created.code}`);

  const bots = [];
  for (const name of ['ann', 'bob', 'cat', 'dan']) {
    const b = connect(url, { transports: ['websocket'], forceNew: true });
    sockets.push(b);
    b.on('state', (s) => { b.lastState = s; });
    const r = await call(b, 'player:join', { code: created.code, name, game: 'undercover' });
    assert.ok(r.ok, r.error);
    bots.push(b);
  }
  // Joining from the wrong game's page gets pointed at the right one.
  const lost = connect(url, { transports: ['websocket'], forceNew: true });
  sockets.push(lost);
  const wrong = await call(lost, 'player:join', { code: created.code, name: 'eve', game: 'zinger' });
  assert.equal(wrong.redirect, `/undercover/play?code=${created.code}`);

  assert.ok((await call(bots[0], 'game:start')).ok);
  const reveal = await waitFor(bots[1], (s) => s.phase === 'reveal');
  assert.ok(reveal.me.word);

  // Each bot gives a clue when it's their turn (the first try is invalid, to check errors come back).
  let tried = false;
  for (let i = 0; i < 4; i++) {
    const s = await waitFor(host, (st) => st.phase === 'clues' && st.rounds[0] && Object.keys(st.rounds[0].clues).length === i);
    const turnBot = bots.find((b) => b.lastState?.me?.id === s.currentTurn);
    if (!tried) {
      tried = true;
      const bad = await call(turnBot, 'player:clue', { text: 'two words' });
      assert.deepEqual(bad, { ok: false, error: 'One word only!' });
    }
    const ok = await call(turnBot, 'player:clue', { text: `hint${i}` });
    assert.deepEqual(ok, { ok: true });
  }

  const voting = await waitFor(host, (s) => s.phase === 'voting');
  // The host can show every clue next to the player who gave it.
  const names = Object.fromEntries(voting.players.map((p) => [p.id, p.name]));
  const board = voting.rounds[0].order.map((id) => `${names[id]}:${voting.rounds[0].clues[id]}`);
  assert.equal(board.length, 4);
  assert.ok(board.every((x) => /^[A-Z]+:hint\d$/.test(x)), board.join(' '));

  for (const b of bots) {
    const me = b.lastState.me.id;
    const target = me === room.undercoverId ? voting.players.find((p) => p.id !== me).id : room.undercoverId;
    assert.ok((await call(b, 'player:vote', { target })).ok);
  }
  const end = await waitFor(host, (s) => s.phase === 'end');
  assert.equal(end.end.winner, 'civilians');
  assert.equal(end.end.undercoverId, room.undercoverId);

  assert.ok((await call(host, 'game:again')).ok);
  const lobby = await waitFor(host, (s) => s.phase === 'lobby');
  assert.equal(lobby.rounds.length, 0);
  assert.equal(lobby.players.reduce((n, p) => n + p.score, 0), 3, 'wins carry over between games');
});
