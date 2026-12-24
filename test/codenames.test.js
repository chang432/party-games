'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room, INK_OPTIONS, STROKE_COST, WORDS } = require('../server/games/codenames/game');

const other = (t) => (t === 'L' ? 'R' : 'L');
const fireTimer = (room) => { const t = room.timer; const fn = t._onTimeout; clearTimeout(t); fn.call(t); };

function lobby(n = 6) {
  const sent = [];
  const room = new Room('TEST', (socketId, event, payload) => sent.push({ socketId, event, payload }));
  room.hostSocketId = 'host';
  const players = Array.from({ length: n }, (_, i) => {
    const { player } = room.join(`p${i}`);
    room.attach(player, `sock-${i}`);
    return player;
  });
  return { room, players, sent };
}
/** A started game: the team drawing, its artist and its guessers. */
function setup(n) {
  const g = lobby(n);
  assert.ok(g.room.start());
  return g;
}
const artist = (room) => room.artistOf(room.team);
const stroke = (s, ...p) => ({ s, p });
const clue = (room, number = 2) => {
  assert.ok(room.draw(artist(room), { ops: [stroke(1, 100, 100, 300, 100)] }));
  assert.ok(room.submitClue(artist(room), { number }).valueOf());
  assert.equal(room.phase, 'guessing');
};
const cardOf = (room, owner) => room.cards.findIndex((c) => c.owner === owner && !c.found);
const vote = (room, target) => { for (const p of room.guessers(room.team)) if (room.phase === 'guessing') room.pick(p, { target, locked: true }); };

test('words: enough of them, no repeats, short enough for a phone', () => {
  assert.ok(WORDS.length >= 200);
  assert.equal(new Set(WORDS).size, WORDS.length);
  assert.ok(WORDS.every((w) => w.length <= 11));
});

test('lobby: two teams of at least 2, up to 12 players, one artist each', () => {
  const { room, players } = lobby(3);
  assert.equal(room.start(), false, 'Blue has nobody to guess');
  for (let i = 3; i < 12; i++) assert.ok(room.join(`p${i}`).player);
  assert.ok(room.join('late').error, '12 at most');
  const [a, , c] = players; // both Red
  assert.equal(room.artistOf('L'), a);
  assert.ok(room.volunteer(c));
  assert.equal(room.artistOf('L'), c);
  room.setTeam(c, 'R');
  assert.equal(room.artistOf('L'), a, 'an artist who switches teams is replaced');
  assert.ok(room.updateSettings({ ink: 'low' }));
  assert.equal(room.inkMax, INK_OPTIONS.low);
  assert.equal(room.updateSettings({ ink: 'toString' }), false);
  room.destroy();
});

test('board: 25 words split 9 / 8 / 7 / 1, and only artists see the key', () => {
  const { room, players } = setup();
  const count = (o) => room.cards.filter((c) => c.owner === o).length;
  assert.deepEqual([count(room.team), count(other(room.team)), count('none'), count('bomb')], [9, 8, 7, 1]);
  assert.equal(new Set(room.cards.map((c) => c.word)).size, 25);
  for (const p of players) {
    const seen = room.playerView(p).cards.filter((c) => c.owner).length;
    assert.equal(seen, room.isArtist(p) ? 25 : 0);
  }
  assert.ok(room.hostView().cards.every((c) => c.owner === null), 'never on the TV');
  room.destroy();
});

test('ink: runs out, costs extra per stroke, and undo doesn’t give it back', () => {
  const { room, players, sent } = setup();
  const me = artist(room);
  for (const p of players) if (p !== me) assert.equal(room.draw(p, { ops: [stroke(1, 0, 0, 100, 0)] }), false, 'only the artist draws');

  sent.length = 0;
  assert.ok(room.draw(me, { ops: [stroke(1, 0, 0, 1000, 0)] }));
  assert.equal(room.clue.ink, 1000 + STROKE_COST);
  assert.equal(sent.filter((m) => m.event === 'draw').length, 6, 'live to the TV and the 5 others');
  room.draw(me, { ops: [stroke(1, 1000, 0, 1000, 100)] });
  assert.equal(room.clue.ink, 1100 + STROKE_COST, 'more of the same stroke has no start cost');

  assert.ok(room.draw(me, { action: 'undo' }));
  assert.equal(room.clue.ops.length, 0);
  assert.equal(room.clue.ink, 1100 + STROKE_COST);

  // The line stops where the tank runs dry.
  room.draw(me, { ops: [stroke(2, 0, 0, 1000, 0, 0, 0)] });
  assert.equal(room.clue.ink, room.inkMax);
  assert.deepEqual(room.clue.ops[0].p, [0, 0, 1000, 0, 1000 - (2500 - 1100 - 2 * STROKE_COST - 1000), 0]);
  assert.equal(room.draw(me, { ops: [stroke(3, 5, 5)] }), false, 'not even a dot');
  assert.equal(room.draw(me, { ops: [stroke(2, 0, 0, 50, 50)] }), false);
  room.destroy();
});

test('ink: bad input is ignored', () => {
  const { room } = setup();
  const me = artist(room);
  for (const ops of [null, 'x', [null], [{ s: 1 }], [{ s: 1, p: [1] }], [{ s: 1, p: ['a', 2] }], [{ s: -1, p: [1, 2] }], [{ s: 1, p: [NaN, 2] }]]) {
    assert.equal(room.draw(me, { ops }), false);
  }
  assert.equal(room.draw(me, undefined), false);
  assert.equal(room.clue.ink, 0);
  room.destroy();
});

test('clue: needs a drawing; there’s no time limit, but a stuck turn can be skipped', () => {
  const { room } = setup();
  const team = room.team;
  assert.equal(room.submitClue(artist(room), { number: 2 }).ok, false);
  assert.equal(room.timer, null, 'no clock while drawing');
  assert.equal(room.hostView().remaining, null);
  assert.ok(room.controlAction({ type: 'skip' }));
  assert.equal(room.endReason, 'skip');
  assert.equal(room.controlAction({ type: 'skip' }), false, 'already over');
  fireTimer(room);
  assert.equal(room.team, other(team));

  assert.ok(room.setNumber(artist(room), { number: 3 }));
  assert.equal(room.setNumber(room.guessers(room.team)[0], { number: 5 }), false);
  assert.equal(room.playerView(artist(room)).me.number, 3);
  clue(room, 3);
  assert.equal(room.timer, null, 'nor while guessing');
  vote(room, cardOf(room, room.team));
  assert.equal(room.timer, null, 'nor after a right guess');
  assert.ok(room.controlAction({ type: 'skip' }));
  assert.equal(room.phase, 'turnEnd');
  room.destroy();
});

test('guessing: more than half the guessers have to lock in the same word', () => {
  const { room, players } = setup(8); // 3 guessers a team
  clue(room);
  const [a, b, c] = room.guessers(room.team);
  const mine = cardOf(room, room.team);
  const wrong = cardOf(room, 'none');
  assert.equal(room.pick(artist(room), { target: mine, locked: true }), false, 'the artist can’t vote');
  assert.equal(room.pick(players.find((p) => p.team !== room.team), { target: mine, locked: true }), false);
  assert.equal(room.pick(a, { target: 99 }), false);
  room.pick(a, { target: mine });
  room.pick(b, { target: mine });
  room.pick(c, { target: mine });
  assert.equal(room.cards[mine].found, false, 'pointing isn’t voting');
  room.pick(a, { target: mine, locked: true });
  room.pick(b, { target: wrong, locked: true });
  assert.equal(room.phase, 'guessing');
  assert.equal(room.cards[mine].found, false);
  room.detach(b, b.socketId); // 1 of 2 left isn't more than half
  assert.equal(room.cards[mine].found, false);
  room.pick(c, { target: mine, locked: true });
  assert.equal(room.cards[mine].found, true);
  assert.equal(room.phase, 'guessing', 'right: keep going');
  assert.equal(room.picks.size, 0);
  assert.equal(room.hostView().cards[mine].owner, room.team, 'now everyone sees whose it was');
  room.destroy();
});

test('guessing: number + 1 guesses, wrong words end the turn, and you can stop', () => {
  const { room } = setup();
  const first = room.team;
  clue(room, 2);
  for (let i = 0; i < 3; i++) { assert.equal(room.phase, 'guessing'); vote(room, cardOf(room, first)); }
  assert.equal(room.endReason, 'limit');
  assert.equal(room.left(first), 6);
  assert.equal(room.history[0].found.length, 3);
  fireTimer(room);

  const second = room.team;
  assert.equal(second, other(first));
  clue(room);
  vote(room, cardOf(room, first)); // the other team's word counts for them
  assert.equal(room.endReason, 'wrong');
  assert.equal(room.left(first), 5);
  fireTimer(room);

  clue(room);
  vote(room, 'pass');
  assert.equal(room.endReason, 'pass');
  fireTimer(room);
  clue(room);
  vote(room, cardOf(room, 'none'));
  assert.equal(room.endReason, 'wrong');
  room.destroy();
});

test('winning: the bomb loses at once; finding all your words wins; the artist rotates', () => {
  const { room } = setup();
  const team = room.team;
  const was = artist(room);
  clue(room);
  vote(room, cardOf(room, 'bomb'));
  assert.equal(room.phase, 'end');
  assert.equal(room.winner, other(team));
  assert.equal(room.hostView().winReason, 'bomb');
  assert.ok(room.hostView().cards.every((c) => c.owner), 'the whole key is shown at the end');
  const words = new Set(room.cards.map((c) => c.word));
  assert.ok(room.backToLobby());
  assert.notEqual(room.artistOf(team), was);

  assert.ok(room.start());
  assert.ok(room.cards.every((c) => !words.has(c.word)), 'new words');
  const t = room.team;
  clue(room, 9);
  while (room.phase === 'guessing') vote(room, cardOf(room, t));
  assert.equal(room.phase, 'end');
  assert.equal(room.winner, t);
  assert.equal(room.winReason, 'words');
  room.destroy();
});

test('winning: turning over the other team’s last word wins it for them', () => {
  const { room } = setup();
  const them = other(room.team);
  room.cards.filter((c) => c.owner === them).slice(1).forEach((c) => { c.found = true; });
  clue(room);
  vote(room, cardOf(room, them));
  assert.equal(room.winner, them);
  room.destroy();
});

test('an artist who drops out can be replaced by a teammate, if someone’s left to guess', () => {
  const { room } = setup();
  const gone = artist(room);
  const [a, b] = room.guessers(room.team);
  assert.equal(room.handleAction('player:artist', a), false, 'not while the artist is here');
  room.detach(gone, gone.socketId);
  assert.ok(room.playerView(a).me.canTakeOver);
  assert.ok(room.handleAction('player:artist', a));
  assert.equal(artist(room), a);
  assert.deepEqual(room.guessers(room.team), [b]);
  room.detach(a, a.socketId);
  assert.equal(room.playerView(b).me.canTakeOver, false, 'nobody would be left to guess');
  room.destroy();
});

test('testing mode: one player plays every role on both teams', () => {
  const { room, players: [me] } = lobby(1);
  assert.equal(room.start(), false);
  assert.ok(room.updateSettings({ test: true }));
  assert.ok(room.start());
  const first = room.team;
  for (let turn = 0; turn < 2; turn++) {
    const team = turn ? other(first) : first;
    assert.equal(room.team, team);
    let v = room.playerView(me);
    assert.deepEqual([v.me.team, v.me.artist, v.me.myTurn, v.testing], [team, true, true, true]);
    assert.equal(v.cards.filter((c) => c.owner).length >= 25, true, 'sees the key while drawing');
    clue(room, 1);
    v = room.playerView(me);
    assert.equal(v.me.artist, false);
    assert.ok(v.cards.every((c) => !c.owner || c.found), 'and a guesser’s board while guessing');
    assert.equal(room.votesNeeded, 1);
    vote(room, cardOf(room, team));
    assert.equal(room.phase, 'guessing');
    vote(room, 'pass');
    assert.equal(room.phase, 'turnEnd');
    fireTimer(room);
  }
  room.draw(me, { ops: [stroke(1, 0, 0, 50, 0)] });
  room.submitClue(me, { number: 1 });
  vote(room, cardOf(room, 'bomb'));
  assert.equal(room.phase, 'end');
  assert.equal(me.score, 0, 'wins don’t count');
  assert.ok(room.backToLobby());
  assert.ok(room.updateSettings({ test: false }));
  assert.equal(room.start(), false, 'back to needing two full teams');
  room.destroy();
});

test('testing mode: others can watch but not play', () => {
  const { room, players } = lobby(4);
  room.updateSettings({ test: true });
  assert.ok(room.start());
  const [me, ...rest] = players;
  for (const p of rest) {
    assert.equal(room.draw(p, { ops: [stroke(1, 0, 0, 50, 0)] }), false);
    assert.ok(room.playerView(p).cards.every((c) => !c.owner));
    assert.equal(room.playerView(p).me.myTurn, false);
  }
  clue(room);
  for (const p of rest) room.pick(p, { target: 0, locked: true });
  assert.equal(room.cards[0].found, false);
  assert.ok(room.pick(me, { target: 'pass', locked: true }));
  assert.equal(room.phase, 'turnEnd');
  room.destroy();
});

test('over sockets: draw a clue, guess a word, and a late TV gets the drawing', async (t) => {
  const ctx = createServer();
  await new Promise((r) => ctx.server.listen(0, r));
  const url = `http://localhost:${ctx.server.address().port}`;
  const sockets = [];
  const open = () => {
    const s = connect(url, { transports: ['websocket'], forceNew: true });
    s.on('state', (st) => { s.lastState = st; });
    s.on('canvas', (m) => { s.lastCanvas = m; });
    sockets.push(s);
    return s;
  };
  const call = (sock, event, payload) => new Promise((resolve) => sock.emit(event, payload, resolve));
  t.after(() => { sockets.forEach((s) => s.close()); ctx.io.close(); ctx.server.close(); });

  const host = open();
  const created = await call(host, 'host:create', { game: 'codenames' });
  const bots = [];
  for (const name of ['ann', 'bob', 'cat', 'dan']) {
    const b = open();
    assert.ok((await call(b, 'player:join', { code: created.code, name, game: 'codenames' })).ok);
    bots.push(b);
  }
  assert.ok((await call(host, 'game:start')).ok);
  const room = ctx.rooms.get(created.code);
  const mine = (b) => b.lastState.me;
  await Promise.all(bots.map((b) => call(b, 'player:pick', {}))); // round trip: everyone has the new state
  const drawer = bots.find((b) => mine(b).artist && mine(b).myTurn);
  const guesser = bots.find((b) => !mine(b).artist && mine(b).myTurn);
  const got = new Promise((r) => host.once('draw', r));
  assert.ok((await call(drawer, 'player:draw', { ops: [stroke(7, 10, 10, 200, 200)] })).ok);
  assert.equal((await got).ops.length, 1);

  const tv = open();
  assert.ok((await call(tv, 'host:resume', { code: created.code, hostToken: created.hostToken, game: 'codenames' })).ok);
  await call(tv, 'game:settings', {});
  assert.equal(tv.lastCanvas.ops.length, 1);

  assert.ok((await call(drawer, 'player:clue', { number: 1 })).ok);
  const target = drawer.lastState.cards.findIndex((c) => c.owner === mine(drawer).team);
  assert.ok((await call(guesser, 'player:pick', { target, locked: true })).ok);
  assert.ok(room.cards[target].found);
});
