'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room, PALETTE, SIZES, levenshtein, normGuess } = require('../server/games/sketchy/game');

function setup(names = ['a', 'b', 'c'], { rounds = 1 } = {}) {
  const sent = [];
  const room = new Room('TEST', (socketId, event, payload) => sent.push({ socketId, event, payload }));
  const players = names.map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  room.updateSettings({ rounds });
  assert.ok(room.start());
  writeAll(room, players);
  const drawer = room.drawer;
  const guessers = players.filter((p) => p !== drawer);
  return { room, players, drawer, guessers, sent };
}

function writeAll(room, players) {
  assert.equal(room.phase, 'writing');
  for (const p of players) assert.ok(room.submitPrompts(p, { prompts: [`${p.name} thing one`, `${p.name} thing two`] }).ok);
}

const stroke = (s, pts) => ({ s, c: PALETTE[0], w: SIZES[1], p: pts });

test('writing: everyone writes 2 prompts, then drawers pick from prompts they didn’t write', () => {
  const room = new Room('TEST', () => {});
  const players = ['a', 'b', 'c'].map((n) => { const { player } = room.join(n); room.attach(player, `sock-${n}`); return player; });
  assert.ok(room.start());
  assert.equal(room.phase, 'writing');
  const [a, b, c] = players;
  assert.equal(room.submitPrompts(a, { prompts: ['cat'] }).ok, false, 'needs 2');
  assert.equal(room.submitPrompts(a, { prompts: ['cat', '!!'] }).ok, false, 'needs letters');
  assert.equal(room.submitPrompts(a, { prompts: ['cat', 'CAT'] }).ok, false, 'must differ');
  assert.ok(room.submitPrompts(a, { prompts: ['Cat', 'robot dog'] }).ok);
  assert.ok(room.unsubmitPrompts(a), 'can edit');
  assert.ok(room.submitPrompts(a, { prompts: ['Cat', 'robot dog'] }).ok);
  assert.ok(room.submitPrompts(b, { prompts: ['cat', 'volcano'] }).ok, 'duplicates across players are merged');
  assert.equal(room.phase, 'writing', 'waits for everyone');
  assert.equal(room.hostView().submittedCount, 2);
  assert.ok(!JSON.stringify(room.hostView()).includes('volcano'), 'prompts are secret');
  assert.ok(room.submitPrompts(c, { prompts: ['pizza', 'rocket'] }).ok);
  assert.equal(room.phase, 'choosing');
  assert.equal(room.prompts.length, 5);
  assert.deepEqual(room.prompts.find((p) => p.text === 'Cat').authorIds, [a.id, b.id]);

  const drawer = room.drawer;
  const mine = new Set(room.submissions.get(drawer.id).map(normGuess));
  const choices = room.playerView(drawer).choices;
  assert.ok(choices.length >= 1 && choices.every((w) => !mine.has(normGuess(w))), 'never your own prompt');
  room.destroy();
});

test('the prompt’s author sees the word, can’t guess it and isn’t waited on', () => {
  const { room, drawer, guessers } = setup(['a', 'b', 'c']);
  const [author, other] = guessers;
  const i = room.turn.choices.findIndex((c) => c.authorIds.includes(author.id));
  assert.ok(i >= 0);
  room.chooseWord(drawer, i);
  const word = room.turn.word;
  assert.equal(room.playerView(author).me.isAuthor, true);
  assert.equal(room.playerView(author).word, word);
  assert.equal(room.playerView(other).word, null);
  assert.equal(room.guess(author, word).error, 'You wrote this one!');
  assert.equal(room.guess(other, word).result, 'correct');
  assert.equal(room.phase, 'turnEnd', 'ends once every non-author has it');
  assert.deepEqual(room.lastTurn.authorIds, [author.id]);
  room.destroy();
});

test('once the players’ prompts run out, built-in words fill in', () => {
  const { room } = setup(['a', 'b'], { rounds: 3 });
  let fallback = 0;
  while (room.phase !== 'end') {
    if (room.turn.choices.every((c) => c.authorIds.length === 0)) fallback++;
    room.chooseWord(room.drawer, 0);
    room.endTurn('time');
    room.nextTurn();
  }
  assert.ok(fallback >= 2, 'each player only has 2 prompts from the other to draw');
  room.destroy();
});

test('helpers: guesses ignore case, spaces and accents; close = one letter off', () => {
  assert.equal(normGuess('  Hot-Dog '), 'hotdog');
  assert.equal(normGuess('Crème'), 'creme');
  assert.equal(levenshtein('banana', 'banan'), 1);
  assert.equal(levenshtein('banana', 'bananas'), 1);
  assert.equal(levenshtein('banana', 'cabana'), 2);
});

test('the drawer chooses from 3 prompts; only they see the choices and the word', () => {
  const { room, drawer, guessers } = setup();
  assert.equal(room.phase, 'choosing');
  const dv = room.playerView(drawer);
  assert.equal(dv.choices.length, 3);
  assert.equal(room.playerView(guessers[0]).choices, null);
  assert.equal(room.chooseWord(guessers[0], 0), false, 'only the drawer chooses');
  assert.ok(room.chooseWord(drawer, 1));
  assert.equal(room.phase, 'drawing');
  assert.equal(room.turn.word, dv.choices[1]);
  assert.equal(room.playerView(drawer).word, room.turn.word);
  const nonAuthor = guessers.find((g) => !room.turn.authorIds.includes(g.id));
  assert.equal(room.playerView(nonAuthor).word, null);
  assert.equal(room.hostView().word, undefined);
  assert.equal(room.hostView().mask.join('').replace(/[^_]/g, '').length > 0, true, 'host sees blanks');
  assert.ok(!JSON.stringify(room.hostView()).includes(`"${room.turn.word}"`), 'word not leaked to the TV');
  room.destroy();
});

test('guessing: wrong guesses go to the feed, close ones stay private, right ones score by speed', () => {
  const { room, drawer, guessers } = setup(['a', 'b', 'c', 'd']);
  room.chooseWord(drawer, 0);
  room.turn.word = 'pineapple'; // fixed word for the test
  room.turn.authorIds = []; // …that none of the guessers wrote
  const [g1, g2, g3] = guessers;

  assert.deepEqual(room.guess(drawer, 'pineapple'), { ok: false, error: 'You’re the one drawing!' });
  assert.equal(room.guess(g1, 'apple').result, 'wrong');
  assert.equal(room.turn.feed.at(-1).text, 'apple');
  g2.lastGuessAt = 0;
  assert.equal(room.guess(g2, 'pineaple').result, 'close');
  assert.ok(!room.turn.feed.some((f) => f.text === 'pineaple'), 'close guesses are not shown to others');

  g1.lastGuessAt = 0;
  const first = room.guess(g1, 'Pine Apple');
  assert.equal(first.result, 'correct');
  assert.ok(first.points > 50 && first.points <= 300);
  assert.equal(room.turn.feed.at(-1).kind, 'correct');
  assert.ok(!JSON.stringify(room.turn.feed).includes('pineapple'));
  assert.equal(room.playerView(g1).word, 'pineapple', 'you see the word once you get it');
  assert.equal(room.guess(g1, 'pineapple').ok, false, 'no double scoring');

  // Later guesses score less.
  room.turn.startedAt -= room.turn.duration / 2;
  room.deadline -= room.turn.duration / 2;
  g2.lastGuessAt = 0;
  const second = room.guess(g2, 'pineapple');
  assert.ok(second.points < first.points);

  // Everyone has it → the turn ends; drawer gets 50 per correct guesser.
  g3.lastGuessAt = 0;
  room.guess(g3, 'pineapple');
  assert.equal(room.phase, 'turnEnd');
  assert.equal(room.lastTurn.word, 'pineapple');
  assert.equal(room.lastTurn.drawerPoints, 150);
  assert.equal(drawer.score, 150);
  assert.equal(room.lastTurn.guessers.map((x) => x.id).join(), [g1.id, g2.id, g3.id].join());
  room.destroy();
});

test('hints reveal letters at 50% and 75% of the time', () => {
  const { room, drawer } = setup();
  room.chooseWord(drawer, 0);
  room.turn.word = 'watermelon';
  room.tickHints();
  assert.equal(room.mask().filter((c) => c !== '_').length, 0);
  room.turn.startedAt -= room.turn.duration * 0.55;
  room.tickHints();
  assert.equal(room.mask().filter((c) => c !== '_').length, 1);
  room.turn.startedAt -= room.turn.duration * 0.25;
  room.tickHints();
  assert.equal(room.mask().filter((c) => c !== '_').length, 2);
  room.turn.word = 'hot dog';
  room.turn.revealed.clear();
  assert.deepEqual(room.mask(), ['_', '_', '_', ' ', '_', '_', '_'], 'spaces are shown');
  room.destroy();
});

test('drawing: only the drawer draws; strokes are validated, relayed, undone and cleared', () => {
  const { room, drawer, guessers, sent } = setup();
  assert.equal(room.draw(drawer, { ops: [stroke(1, [0, 0, 10, 10])] }), false, 'not before choosing');
  room.chooseWord(drawer, 0);
  sent.length = 0;

  assert.equal(room.draw(guessers[0], { ops: [stroke(1, [0, 0, 10, 10])] }), false);
  assert.ok(room.draw(drawer, { ops: [stroke(1, [0, 0, 10, 10, 20, 20]), stroke(1, [20, 20, 30, 30])] }));
  assert.ok(room.draw(drawer, { ops: [stroke(2, [5, 5, 9999, -40])] }));
  assert.deepEqual(room.turn.ops.at(-1).p, [5, 5, 1000, 0], 'points are clamped to the canvas');
  assert.equal(room.draw(drawer, { ops: [{ s: 3, c: 'red', w: 14, p: [0, 0] }] }), false, 'bad colour rejected');
  assert.equal(room.draw(drawer, { ops: [{ s: 3, c: PALETTE[0], w: 999, p: [0, 0] }] }), false, 'bad size rejected');

  const relayed = sent.filter((m) => m.event === 'draw');
  assert.ok(relayed.length > 0);
  assert.ok(relayed.every((m) => m.socketId !== drawer.socketId), 'not echoed back to the drawer');

  assert.ok(room.draw(drawer, { action: 'undo' }));
  assert.equal(room.turn.ops.length, 2, 'undo removes the whole last stroke');
  assert.ok(sent.some((m) => m.event === 'canvas' && m.payload.ops.length === 2));
  assert.ok(room.draw(drawer, { action: 'clear' }));
  assert.equal(room.turn.ops.length, 0);
  room.destroy();
});

test('everyone draws once per round; drawers who left are skipped; then the game ends', () => {
  const { room, players } = setup(['a', 'b', 'c'], { rounds: 2 });
  assert.equal(room.totalTurns, 6);
  const drawers = [];
  while (room.phase !== 'end') {
    drawers.push(room.turn.drawerId);
    room.chooseWord(room.drawer, 0);
    room.endTurn('time');
    room.nextTurn();
  }
  assert.equal(drawers.length, 6);
  assert.deepEqual(drawers.slice(0, 3), drawers.slice(3), 'same order each round');
  assert.equal(new Set(drawers).size, 3);

  // Skip a drawer who disconnected.
  room.backToLobby();
  room.start();
  writeAll(room, players);
  const order = room.seating;
  room.detach(players.find((p) => p.id === order[1]), `sock-${players.find((p) => p.id === order[1]).name.toLowerCase()}`);
  room.chooseWord(room.drawer, 0);
  room.endTurn('time');
  room.nextTurn();
  assert.equal(room.turn.drawerId, order[2]);
  room.destroy();
});

test('a drawer who drops gets a grace period before their turn is skipped', async () => {
  const { room, drawer } = setup();
  room.chooseWord(drawer, 0);
  room.turn.duration = 60000;
  room.setTimer(60000, () => room.endTurn('time'));
  const sock = drawer.socketId;

  room.detach(drawer, sock);
  assert.equal(room.phase, 'drawing', 'not ended immediately');
  room.attach(drawer, 'sock-new'); // came back (e.g. after a refresh)
  await new Promise((r) => setTimeout(r, 150)); // longer than the scaled grace period
  assert.equal(room.phase, 'drawing', 'still their turn');

  room.nextTurn = () => {}; // stay on turnEnd: at test speed it's over in 60 ms, before a slow machine gets to look
  room.detach(drawer, 'sock-new');
  for (let i = 0; i < 200 && room.phase === 'drawing'; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(room.phase, 'turnEnd');
  assert.equal(room.lastTurn.reason, 'drawer-left');
  room.destroy();
});

test('rounds setting only changes in the lobby and only to 1–3', () => {
  const room = new Room('TEST', () => {});
  assert.equal(room.updateSettings({ rounds: 3 }), true);
  assert.equal(room.settings.rounds, 3);
  assert.equal(room.updateSettings({ rounds: 9 }), false);
  room.destroy();
});

// ---------- end to end over sockets ----------

const call = (sock, event, payload) => new Promise((resolve) => sock.emit(event, payload, resolve));
const waitFor = (sock, pred, event = 'state', ms = 5000) =>
  new Promise((resolve, reject) => {
    // The state we want may already have arrived before we started listening.
    if (event === 'state' && sock.lastState && pred(sock.lastState)) return resolve(sock.lastState);
    const t = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), ms);
    const on = (s) => { if (pred(s)) { clearTimeout(t); sock.off(event, on); resolve(s); } };
    sock.on(event, on);
  });

test('over sockets: strokes reach the TV live, a late TV gets the whole canvas, guesses score', async (t) => {
  const ctx = createServer();
  await new Promise((r) => ctx.server.listen(0, r));
  const url = `http://localhost:${ctx.server.address().port}`;
  const sockets = [];
  const open = () => { const s = connect(url, { transports: ['websocket'], forceNew: true }); sockets.push(s); return s; };
  t.after(() => { sockets.forEach((s) => s.close()); ctx.io.close(); ctx.server.close(); });

  const host = open();
  host.on('state', (s) => { host.lastState = s; });
  const created = await call(host, 'host:create', { game: 'sketchy' });
  assert.ok((await call(host, 'game:settings', { rounds: 1 })).ok);

  const bots = [];
  for (const name of ['ann', 'bob', 'cat', 'dan']) {
    const b = open();
    b.on('state', (s) => { b.lastState = s; });
    assert.ok((await call(b, 'player:join', { code: created.code, name, game: 'sketchy' })).ok);
    bots.push(b);
  }
  const writing = waitFor(host, (s) => s.phase === 'writing');
  assert.ok((await call(host, 'game:start')).ok);
  await writing;
  const choosing = waitFor(host, (s) => s.phase === 'choosing');
  for (const [i, b] of bots.entries()) assert.ok((await call(b, 'player:prompts', { prompts: [`giraffe ${i}`, `castle ${i}`] })).ok);
  const st = await choosing;
  const drawerBot = bots.find((b) => b.lastState.me.id === st.drawerId);
  let guessBots = bots.filter((b) => b !== drawerBot);
  // At 1% timer speed the word may get auto-picked before we choose; either way we end up drawing.
  await waitFor(drawerBot, (s) => s.choices?.length === 3 || s.phase === 'drawing');
  if (drawerBot.lastState.phase === 'choosing') await call(drawerBot, 'player:choose', { index: 0 });
  await waitFor(drawerBot, (s) => s.phase === 'drawing' && s.word);
  const word = drawerBot.lastState.word;
  // Timers run at 1% speed in tests; give this turn a real-length clock so it can't expire mid-test.
  const room = ctx.rooms.get(created.code);
  room.turn.duration = 60000;
  room.setTimer(60000, () => room.endTurn('time'));
  // Whoever wrote the prompt can't guess it.
  const author = guessBots.find((b) => room.turn.authorIds.includes(b.lastState.me.id));
  assert.equal((await call(author, 'player:guess', { text: word })).error, 'You wrote this one!');
  guessBots = guessBots.filter((b) => b !== author);

  const live = waitFor(host, (m) => m.ops.length === 1, 'draw');
  drawerBot.emit('player:draw', { ops: [stroke(1, [100, 100, 200, 200])] });
  assert.deepEqual((await live).ops[0].p, [100, 100, 200, 200]);

  // A TV that refreshes mid-turn gets the full drawing back.
  const tv2 = open();
  const full = waitFor(tv2, (m) => m.ops.length === 1, 'canvas');
  assert.ok((await call(tv2, 'host:resume', { code: created.code, hostToken: created.hostToken, game: 'sketchy' })).ok);
  await full;

  assert.equal((await call(guessBots[0], 'player:guess', { text: 'definitely wrong' })).result, 'wrong');
  assert.equal((await call(guessBots[0], 'player:guess', { text: word })).error, 'Slow down!', 'guess spam is throttled');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal((await call(guessBots[0], 'player:guess', { text: word.toUpperCase() })).result, 'correct');
  const ended = waitFor(tv2, (s) => s.phase === 'turnEnd');
  assert.equal((await call(guessBots[1], 'player:guess', { text: word })).result, 'correct');
  const turnEnd = await ended;
  assert.equal(turnEnd.lastTurn.word, word);
  assert.equal(turnEnd.lastTurn.guessers.length, 2);
});
