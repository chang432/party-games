'use strict';

process.env.TIME_SCALE = '0.01'; // must be set before the game modules load

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server/index');
const { Room, BOOST_EVERY } = require('../server/games/soccer/game');
const { simulate, formation, launchSpeed, stoppingDistance, FIELD, PUCK_R, MAX_TRAVEL, BOOST, PUCK_DECEL } = require('../server/games/soccer/physics');
const { MAPS, MAP_BY_ID, moverAt } = require('../server/games/soccer/maps');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const rooms = [];
test.after(() => rooms.forEach((r) => r.destroy()));

function setup(names = ['a', 'b', 'c', 'd'], { goals = 1 } = {}) {
  const room = new Room('TEST', () => {});
  rooms.push(room);
  const players = names.map((n) => {
    const { player } = room.join(n);
    room.attach(player, `sock-${n}`);
    return player;
  });
  room.updateSettings({ goals });
  return { room, players };
}

function startPlanning(room) {
  assert.ok(room.start());
  assert.equal(room.phase, 'kickoff');
  room.clearTimer();
  room.beginPlanning();
  assert.equal(room.phase, 'planning');
}

test('physics: power maps to how far a puck travels on its own', () => {
  const d = stoppingDistance(launchSpeed(1), PUCK_DECEL);
  assert.ok(Math.abs(d - MAX_TRAVEL) < 8, `full power goes ~${MAX_TRAVEL} (got ${d})`);
  const r = simulate([{ id: 'a', team: 'L', x: 200, y: 100, angle: 0, power: 0.5 }], { x: 500, y: 500 });
  assert.ok(Math.abs(r.pucks[0].x - (200 + MAX_TRAVEL / 2)) < 10);
  assert.equal(r.goal, null);
  assert.equal(r.frames.at(-1).length, 4);
});

test('physics: hitting the ball into the goal scores and credits the shooter', () => {
  const r = simulate([{ id: 'a', team: 'L', x: 760, y: 300, angle: 0, power: 1 }], { x: 820, y: 300 });
  assert.deepEqual({ team: r.goal.team, scorerId: r.goal.scorerId, ownGoal: r.goal.ownGoal }, { team: 'L', scorerId: 'a', ownGoal: false });
  assert.ok(r.goal.frame > 0 && r.goal.frame < r.frames.length);

  const own = simulate([{ id: 'b', team: 'R', x: 860, y: 300, angle: 0, power: 1 }], { x: 920, y: 300 });
  assert.equal(own.goal.team, 'L');
  assert.equal(own.goal.ownGoal, true);
});

test('physics: the ball bounces off the side walls, pucks never go into the goal', () => {
  const wide = simulate([{ id: 'a', team: 'L', x: 760, y: 80, angle: 0, power: 1 }], { x: 820, y: 80 });
  assert.equal(wide.goal, null, 'a shot outside the goal mouth bounces back');
  assert.ok(wide.ball.x <= FIELD.w);
  const keeper = simulate([{ id: 'a', team: 'R', x: 900, y: 300, angle: 0, power: 1 }], { x: 100, y: 100 });
  assert.ok(keeper.pucks[0].x <= FIELD.w - PUCK_R + 0.01);
});

test('physics: per-turn stats count distance, hits and ball touches once per contact', () => {
  // a runs into b (standing still), which is right next to the ball.
  const r = simulate([
    { id: 'a', team: 'L', x: 200, y: 300, angle: 0, power: 0.6 },
    { id: 'b', team: 'R', x: 400, y: 300, angle: 0, power: 0 }
  ], { x: 441, y: 300 });
  assert.equal(r.stats.a.hits, 1);
  assert.equal(r.stats.b.hitsTaken, 1);
  assert.equal(r.stats.a.hitsTaken, 0);
  assert.equal(r.stats.b.touches, 1, 'b knocks the ball on');
  assert.ok(r.stats.a.distance > 150);
  assert.ok(r.stats.b.distance > 0, 'b got shoved');

  // Two pucks parked against each other don't rack up hits.
  const still = simulate([
    { id: 'a', team: 'L', x: 300, y: 300, angle: 0, power: 0 },
    { id: 'b', team: 'R', x: 300 + PUCK_R * 2, y: 300, angle: 0, power: 0 }
  ], { x: 800, y: 100 });
  assert.equal(still.stats.a.hits + still.stats.b.hits, 0);
});

test('physics: a boosted move goes BOOST× as far', () => {
  const plain = simulate([{ id: 'a', team: 'L', x: 30, y: 100, angle: 0, power: 0.4 }], { x: 500, y: 500 });
  const boosted = simulate([{ id: 'a', team: 'L', x: 30, y: 100, angle: 0, power: 0.4, boost: true }], { x: 500, y: 500 });
  const d0 = plain.pucks[0].x - 30;
  const d1 = boosted.pucks[0].x - 30;
  assert.ok(Math.abs(d1 / d0 - BOOST) < 0.05, `ratio ${d1 / d0}`);
});

test('teammates see each other’s live aim before locking in; opponents never do', () => {
  const sent = [];
  const room = new Room('AIMS', (socketId, event, payload) => { if (event === 'aims') sent.push({ socketId, payload }); });
  rooms.push(room);
  const [a, b, c] = ['a', 'b', 'c'].map((n) => { const { player } = room.join(n); room.attach(player, `sock-${n}`); return player; });
  // a, c are L; b is R
  room.updateSettings({ extra: false }); // plain 2 v 1, no extra puck
  startPlanning(room);
  assert.equal(room.setAim(a, { angle: 1, power: 0.4 }), true);
  assert.deepEqual(sent.map((m) => m.socketId), ['sock-c'], 'only the teammate is told');
  assert.deepEqual(sent[0].payload, { turn: room.turn, moves: [{ id: a.id, angle: 1, power: 0.4, boost: false, locked: false }] });
  assert.deepEqual(room.playerView(c).teamMoves.map((m) => m.locked), [false]);
  assert.equal(room.playerView(b).teamMoves.length, 0);
  assert.ok(!('aims' in room.hostView()));
  assert.equal(room.setAim(a, { angle: 0, power: 5 }), false);
  // Locking in replaces the live aim with the real move.
  room.setMove(a, { angle: 2, power: 0.5 });
  assert.deepEqual(room.playerView(c).teamMoves, [{ id: a.id, angle: 2, power: 0.5, locked: true }]);
  // Next turn starts clean.
  room.setMove(b, { angle: 0, power: 0 });
  room.setMove(c, { angle: 0, power: 0 });
  room.clearTimer();
  room.afterReplay();
  assert.equal(room.playerView(c).teamMoves.length, 0);
  room.destroy();
});

test('drawings: teammates see each other’s sketches in their own colour; clear wipes the team board', () => {
  const sent = [];
  const room = new Room('DRAW', (socketId, event, payload) => { if (event === 'drawing') sent.push({ socketId, payload }); });
  rooms.push(room);
  const [a, b, c] = ['a', 'b', 'c'].map((n) => { const { player } = room.join(n); room.attach(player, `sock-${n}`); return player; });
  // a, c are L; b is R
  assert.equal(room.addDrawing(a, { id: 's1', pts: [[1, 2]] }), false, 'not in the lobby');
  startPlanning(room);
  assert.notEqual(a.color, c.color);
  assert.equal(room.addDrawing(a, { id: 's1', pts: [[100.4, 200.6], [110, 'x'], [5000, -500]] }), true);
  assert.deepEqual(sent, [{ socketId: 'sock-c', payload: { op: 'add', id: `${a.id}:s1`, color: a.color, pts: [[100, 201], [1060, -30]] } }]);
  room.addDrawing(a, { id: 's1', pts: [[120, 210]] });
  assert.deepEqual(room.handleAction('player:drawings', c).strokes.map((st) => st.pts.length), [3], 'points append to the same stroke');
  assert.deepEqual(room.handleAction('player:drawings', b).strokes, [], 'the other team’s board is separate');
  assert.equal(room.addDrawing(a, { id: '', pts: [[1, 1]] }), false);
  assert.ok(!('drawings' in room.hostView()));

  sent.length = 0;
  assert.equal(room.handleAction('player:drawclear', c), true);
  assert.deepEqual(sent, [{ socketId: 'sock-a', payload: { op: 'clear', by: c.id } }]);
  assert.deepEqual(room.handleAction('player:drawings', a).strokes, []);
  room.destroy();
});

test('boost charges every few turns and can only be used when ready', () => {
  const { room, players } = setup(['a', 'b']);
  const [a, b] = players;
  startPlanning(room);
  assert.equal(room.playerView(a).me.boostIn, BOOST_EVERY - 1);
  assert.equal(room.setMove(a, { angle: 0, power: 0.5, boost: true }).ok, false, 'not charged on turn 1');
  const playOut = () => {
    room.clearTimer();
    room.afterReplay();
  };
  while (room.turn < BOOST_EVERY) {
    room.setMove(a, { angle: 0, power: 0 });
    room.setMove(b, { angle: 0, power: 0 });
    playOut();
  }
  assert.equal(room.playerView(a).me.boostIn, 0);
  assert.equal(room.hostView().players.find((p) => p.id === a.id).boostIn, 0);
  // Boosting "stay put" is ignored, so the charge isn't wasted.
  assert.ok(room.setMove(a, { angle: 0, power: 0, boost: true }).ok);
  assert.equal(room.moves.get(a.id).boost, undefined);
  assert.ok(room.setMove(a, { angle: Math.PI / 2, power: 0.2, boost: true }).ok);
  assert.equal(room.playerView(b).myMove, null);
  room.setMove(b, { angle: 0, power: 0 });
  assert.equal(room.phase, 'playing');
  assert.equal(room.hostView().replay.moves.find((m) => m.id === a.id).boost, true);
  playOut();
  assert.equal(room.playerView(a).me.boostIn, BOOST_EVERY - 1, 'recharging');
  assert.equal(room.statsFor(a.id).boosts, 1);
  room.destroy();
});

test('physics: an anchored puck is much harder to shove', () => {
  const shove = (anchor) => simulate([
    { id: 'a', team: 'L', x: 200, y: 300, angle: 0, power: 0.8 },
    { id: 'b', team: 'R', x: 400, y: 300, angle: 1, power: anchor ? 0.9 : 0, anchor }
  ], { x: 800, y: 100 });
  const loose = shove(false);
  const heavy = shove(true);
  const moved = (r) => Math.hypot(r.pucks[1].x - 400, r.pucks[1].y - 300);
  assert.ok(moved(loose) > 100, `a plain puck gets knocked away (${moved(loose)})`);
  assert.ok(moved(heavy) < moved(loose) / 3, `an anchored one barely moves (${moved(heavy)})`);
  assert.equal(heavy.stats.a.hits, 1);
});

test('anchor in: anchors only when not moving, and shows in the replay', () => {
  const { room, players } = setup(['a', 'b']);
  const [a, b] = players;
  startPlanning(room);
  assert.deepEqual(room.handleAction('player:lastturn', a), { ok: false, error: 'No turn to replay yet.' });
  assert.equal(room.hostView().lastTurn, null);
  assert.ok(room.setMove(a, { angle: 1, power: 0.5, anchor: true }).ok);
  assert.equal(room.moves.get(a.id).anchor, undefined, 'a moving puck can’t anchor');
  assert.ok(room.setMove(a, { angle: 1, power: 0, anchor: true }).ok);
  assert.deepEqual(room.moves.get(a.id), { angle: 0, power: 0, anchor: true });
  room.setMove(b, { angle: Math.PI, power: 0.6 });
  assert.equal(room.phase, 'playing');
  assert.equal(room.hostView().replay.moves.find((m) => m.id === a.id).anchor, true);
  room.clearTimer();
  room.afterReplay();

  // Next turn: anyone can fetch the previous turn to watch it again.
  assert.equal(room.phase, 'planning');
  assert.equal(room.playerView(b).lastTurn, 1);
  const res = room.handleAction('player:lastturn', b);
  assert.ok(res.ok);
  assert.equal(res.replay.turn, 1);
  assert.ok(res.replay.frames.length > 1);
  assert.deepEqual(res.replay.moves.map((m) => [m.id, m.anchor]), [[a.id, true], [b.id, false]]);
  assert.ok(!('startedAt' in res.replay));
  assert.equal(typeof room.playerView(b).lastTurn, 'number', 'only the turn number rides along with every state, not the frames');
  room.destroy();
});

test('physics: formations stay in their own half without overlapping', () => {
  for (let n = 1; n <= 11; n++) {
    for (const team of ['L', 'R']) {
      const spots = formation(n, team);
      assert.equal(spots.length, n);
      for (const s of spots) assert.ok(team === 'L' ? s.x < FIELD.w / 2 : s.x > FIELD.w / 2);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        assert.ok(Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y) > PUCK_R * 2, `n=${n}`);
      }
    }
  }
});

test('lobby: players are balanced across teams, can switch, and both teams need someone', () => {
  const { room, players } = setup(['a', 'b', 'c']);
  assert.deepEqual(players.map((p) => p.team), ['L', 'R', 'L']);
  assert.ok(room.setTeam(players[1], 'L'));
  assert.equal(room.canStart, false);
  assert.equal(room.start(), false, 'cannot start with an empty team');
  assert.equal(room.setTeam(players[1], 'X'), false);
  assert.ok(room.updateSettings({ shuffle: true }));
  const teams = players.map((p) => p.team).sort().join('');
  assert.equal(teams, 'LLR');
  assert.ok(room.canStart);
  room.destroy();
});

test('uneven teams: the smaller side gets an extra puck, driven by whoever its captain picks', () => {
  const { room, players } = setup(['a', 'b', 'c', 'd', 'e']);
  const [a, b, c, d, e] = players; // a, c, e are L; b, d are R
  assert.equal(room.hostView().extraTeam, 'R');
  assert.equal(room.hostView().extraBy, null, 'nobody picked yet');
  assert.equal(room.playerView(d).extraCaptain, b.id, 'the top player on the smaller team is captain');
  assert.equal(room.handleAction('player:extra', a, { id: a.id }), false, 'the bigger team can’t pick');
  assert.equal(room.handleAction('player:extra', d, { id: d.id }), false, 'only the captain picks');
  assert.equal(room.handleAction('player:extra', b, { id: a.id }), false, 'must be on the smaller team');
  assert.ok(room.handleAction('player:extra', b, { id: d.id }));
  assert.equal(room.playerView(b).extraBy, d.id);
  assert.ok(room.handleAction('player:extra', b, { id: null }), 'captain can undo the pick');
  assert.equal(room.hostView().extraBy, null);
  assert.ok(room.updateSettings({ extraBy: d.id }), 'the TV can pick too');
  assert.ok(room.handleAction('player:extra', b, { id: b.id }), 'captain can pick themselves');
  assert.equal(room.hostView().extraBy, b.id);
  startPlanning(room);

  const v = room.hostView();
  assert.equal(v.pucks.length, 6);
  const extra = v.pucks.find((p) => p.extra);
  assert.deepEqual({ team: extra.team, owner: extra.owner }, { team: 'R', owner: b.id });
  assert.deepEqual(room.playerView(b).myPucks.map((p) => p.extra), [false, true]);
  assert.equal(room.playerView(d).myPucks.length, 1);
  assert.equal(room.setMove(d, { puck: extra.id, angle: 0, power: 0.5 }).ok, false, 'only the driver aims it');

  // Teammates see the extra puck's plan like anyone else's; the driver isn't ready until both are in.
  for (const p of [a, c, d, e]) room.setMove(p, { angle: 0, power: 0 });
  assert.ok(room.setMove(b, { angle: Math.PI, power: 0.4 }).ok);
  assert.equal(room.hostView().players.find((p) => p.id === b.id).ready, false);
  assert.equal(room.phase, 'planning');
  assert.ok(room.setAim(b, { puck: extra.id, angle: 1, power: 0.3 }));
  assert.deepEqual(room.playerView(d).teamMoves.map((m) => m.id).sort(), [b.id, extra.id].sort());
  assert.ok(room.setMove(b, { puck: extra.id, angle: Math.PI, power: 0.6 }).ok);
  assert.equal(room.phase, 'playing');
  assert.equal(room.hostView().replay.ids.length, 6);

  // Stats from the extra puck go to its driver.
  const ran = room.replayResult.stats;
  assert.ok(ran[extra.id].distance > 0);
  assert.equal(room.statsFor(b.id).distance, ran[b.id].distance + ran[extra.id].distance, 'both pucks’ running counted');
  room.clearTimer();
  room.afterReplay();
  assert.ok(!room.stats.has(extra.id));

  // If the driver drops out, a teammate takes over the extra puck next turn.
  room.detach(b, 'sock-b');
  for (const p of [a, c, d, e]) room.setMove(p, { angle: 0, power: 0 });
  room.clearTimer();
  room.afterReplay();
  assert.equal(room.hostView().pucks.find((p) => p.extra).owner, d.id);
  assert.equal(room.playerView(d).myPucks.length, 2);
  room.destroy();
});

test('uneven teams: someone is drawn if nobody volunteers; even teams or the setting off mean no extra', () => {
  const { room, players } = setup(['a', 'b', 'c']);
  startPlanning(room);
  const extra = room.hostView().pucks.find((p) => p.extra);
  assert.equal(extra.owner, players[1].id, 'the only player on the smaller team');

  const even = setup(['a', 'b', 'c', 'd']).room;
  assert.equal(even.hostView().extraTeam, null);
  startPlanning(even);
  assert.ok(!even.hostView().pucks.some((p) => p.extra));

  const off = setup(['a', 'b', 'c']).room;
  assert.ok(off.updateSettings({ extra: false }));
  assert.equal(off.hostView().extraTeam, null);
  startPlanning(off);
  assert.equal(off.hostView().pucks.length, 3);
});

test('uneven teams: a goal by the extra puck counts for its driver', () => {
  const { room, players } = setup(['a', 'b', 'c']);
  const [a, b, c] = players;
  startPlanning(room);
  const extra = room.hostView().pucks.find((p) => p.extra);
  room.pos.set(extra.id, { x: 240, y: 300 });
  room.pos.set(b.id, { x: 900, y: 100 });
  room.ball = { x: 180, y: 300 };
  room.setMove(a, { angle: 0, power: 0 });
  room.setMove(c, { angle: 0, power: 0 });
  room.setMove(b, { angle: 0, power: 0 });
  room.setMove(b, { puck: extra.id, angle: Math.PI, power: 1 });
  assert.equal(room.phase, 'playing');
  room.clearTimer();
  room.afterReplay();
  assert.equal(room.phase, 'goal');
  assert.equal(room.lastGoal.scorerId, b.id);
  assert.equal(b.goals, 1);
  room.destroy();
});

test('a turn: moves are validated, teammates see each other’s plans, opponents don’t', () => {
  const { room, players } = setup();
  const [a, b, c] = players; // a, c are L; b is R
  startPlanning(room);
  assert.equal(room.hostView().pucks.length, 4);
  assert.equal(room.setMove(a, { angle: 0, power: 2 }).ok, false);
  assert.equal(room.setMove(a, { angle: 'x', power: 0.5 }).ok, false);
  assert.ok(room.setMove(a, { angle: 0.5, power: 0.5 }).ok);
  assert.equal(room.playerView(c).teamMoves.length, 1, 'teammate sees the plan');
  assert.equal(room.playerView(b).teamMoves.length, 0, 'opponent does not');
  assert.ok(!('moves' in room.hostView()));
  assert.equal(room.hostView().players.find((p) => p.id === a.id).ready, true);
  room.destroy();
});

test('a turn plays out once everyone connected has locked in; a no-show stays put', () => {
  const { room, players } = setup();
  const [a, b, c, d] = players;
  startPlanning(room);
  const before = { ...room.pos.get(d.id) };
  room.detach(d, 'sock-d');
  room.setMove(a, { angle: 0, power: 0.3 });
  room.setMove(b, { angle: Math.PI, power: 0.3 });
  assert.equal(room.phase, 'planning');
  room.setMove(c, { angle: 0, power: 0 });
  assert.equal(room.phase, 'playing');
  const v = room.hostView();
  assert.equal(v.replay.ids.length, 4);
  assert.equal(v.replay.moves.find((m) => m.id === d.id).anchor, true, 'a no-show is anchored in');
  assert.equal(v.replay.moves.find((m) => m.id === c.id).anchor, false, 'a plain power-0 move isn’t');
  assert.ok(v.replay.frames.length > 1);
  room.clearTimer();
  room.afterReplay();
  assert.equal(room.phase, 'planning');
  assert.equal(room.turn, 2);
  assert.deepEqual(room.pos.get(d.id), before);

  // Everyone gone: the turn timer runs out but the game waits instead of looping.
  for (const p of [a, b, c]) room.detach(p, `sock-${p.name.toLowerCase()}`);
  room.playTurn();
  assert.equal(room.phase, 'planning');
  assert.equal(room.remaining, null, 'paused');
  room.attach(a, 'sock-a2');
  assert.ok(room.remaining > 0, 'resumes when someone is back');
  room.destroy();
});

test('a goal scores for the team, resets to kickoff, and first to N wins', () => {
  const { room, players } = setup(['a', 'b'], { goals: 2 });
  const [a, b] = players;
  startPlanning(room);
  const shoot = () => {
    room.pos.set(a.id, { x: 760, y: 300 });
    room.ball = { x: 820, y: 300 };
    room.setMove(a, { angle: 0, power: 1 });
    room.setMove(b, { angle: 0, power: 0 });
    assert.equal(room.phase, 'playing');
    room.clearTimer();
    room.afterReplay();
  };
  shoot();
  assert.equal(room.phase, 'goal');
  assert.deepEqual(room.score, { L: 1, R: 0 });
  const gr = room.hostView().goalReplay;
  assert.ok(gr && gr.frames.length > 1 && gr.speed < 1, 'slow-mo goal replay');
  assert.deepEqual(gr.frames, room.replay.frames, 'replays the whole goal turn');
  assert.equal(gr.moves.length, 2, 'with the turn’s arrows for the countdown');
  assert.ok(gr.delay > gr.celebrate, 'countdown between the celebration and the replay');
  assert.ok(gr.goalFrame > 0 && gr.goalFrame < gr.frames.length);
  assert.ok(room.remaining > gr.duration * 0.01, 'goal phase lasts through the replay');
  assert.equal(room.hostView().lastGoal.scorerId, a.id);
  assert.equal(a.goals, 1);
  room.clearTimer();
  room.placeForKickoff();
  room.beginPlanning();
  assert.deepEqual(room.ball, { x: FIELD.w / 2, y: FIELD.h / 2 });
  shoot();
  assert.equal(room.score.L, 2);
  room.clearTimer();
  room.endGame('L');
  assert.equal(room.phase, 'end');
  assert.equal(room.hostView().winner, 'L');
  const stats = room.hostView().players.find((p) => p.id === a.id).stats;
  assert.ok(stats.touches >= 2 && stats.distance > 0, 'full-time stats');
  assert.deepEqual(room.playerView(a).me.stats, stats);
  assert.ok(room.backToLobby());
  assert.deepEqual(room.score, { L: 0, R: 0 });
  room.destroy();
});

test('sockets: full game over the wire with the timers running', async () => {
  const { server, io } = createServer();
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const call = (sock, event, payload) => new Promise((resolve) => sock.emit(event, payload, resolve));
  const host = connect(url);
  const created = await call(host, 'host:create', { game: 'soccer' });
  assert.ok(created.ok);
  const phones = [connect(url), connect(url)];
  const states = phones.map(() => null);
  phones.forEach((s, i) => s.on('state', (st) => { states[i] = st; }));
  const joined = [];
  for (const [i, s] of phones.entries()) joined.push(await call(s, 'player:join', { code: created.code, name: `p${i}`, game: 'soccer' }));
  assert.ok(joined.every((j) => j.ok));
  const stray = connect(url);
  const wrong = await call(stray, 'player:join', { code: created.code, name: 'x', game: 'sketchy' });
  assert.equal(wrong.redirect, `/soccer/play?code=${created.code}`);

  assert.ok((await call(phones[0], 'game:settings', { goals: 1 })).ok);
  assert.ok((await call(phones[0], 'game:start')).ok);
  for (let i = 0; i < 100 && states[0]?.phase !== 'planning'; i++) await wait(20);
  assert.equal(states[0].phase, 'planning');
  assert.equal(states[0].me.team, 'L');
  const res = await call(phones[0], 'player:move', { angle: 0, power: 0.4 });
  assert.ok(res.ok);
  assert.ok((await call(phones[1], 'player:move', { angle: Math.PI, power: 0.4 })).ok);
  for (let i = 0; i < 100 && states[0]?.phase === 'planning'; i++) await wait(10);
  assert.ok(['playing', 'planning'].includes(states[0].phase));

  const html = await (await fetch(`${url}/soccer/play`)).text();
  assert.ok(html.includes('/soccer/pitch.js'));
  const menu = await (await fetch(`${url}/js/menu.js`)).text();
  assert.ok(menu.includes("slug: 'soccer'"));

  for (const s of [host, stray, ...phones]) s.close();
  io.close();
  server.close();
});

test('uneven teams: if the captain drops out, the next player on the team becomes captain', () => {
  const { room, players } = setup(['a', 'b', 'c', 'd', 'e']);
  const [, b, , d] = players; // b, d are R
  room.detach(b, 'sock-b');
  assert.equal(room.hostView().extraCaptain, d.id);
  assert.ok(room.handleAction('player:extra', d, { id: d.id }));
  room.destroy();
});

test('maps: kickoff spots are clear of obstacles, movers and each other on every map', () => {
  for (const map of MAPS) {
    for (const t of [0, 1.3, 2.7, 5.1]) {
      for (let n = 1; n < map.maxPlayers; n++) {
        for (const team of ['L', 'R']) {
          const spots = formation(n, team, map, t);
          assert.equal(spots.length, n);
          for (const s of spots) {
            assert.ok(team === 'L' ? s.x < map.w / 2 : s.x > map.w / 2, `${map.id} n=${n} in own half`);
            assert.ok(s.y >= PUCK_R && s.y <= map.h - PUCK_R && s.x >= PUCK_R && s.x <= map.w - PUCK_R);
            for (const o of map.obstacles) {
              const d = o.kind === 'box'
                ? Math.hypot(s.x - Math.max(o.x, Math.min(o.x + o.w, s.x)), s.y - Math.max(o.y, Math.min(o.y + o.h, s.y)))
                : Math.hypot(s.x - o.x, s.y - o.y) - o.r;
              assert.ok(d > PUCK_R, `${map.id} n=${n} ${team}: spot on an obstacle`);
            }
            for (const m of map.movers) {
              const at = moverAt(m, t);
              assert.ok(Math.hypot(s.x - at.x, s.y - at.y) > PUCK_R + m.r, `${map.id} n=${n} t=${t}: spot on a mover`);
            }
          }
          for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
            assert.ok(Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y) > PUCK_R * 2, `${map.id} n=${n} overlap`);
          }
        }
      }
    }
    // The ball's kickoff spot is clear too.
    const c = { x: map.w / 2, y: map.h / 2 };
    for (const o of map.obstacles.filter((q) => q.kind === 'circle')) assert.ok(Math.hypot(c.x - o.x, c.y - o.y) > o.r + 40, map.id);
    for (const m of map.movers) for (let t = 0; t < m.period; t += 0.1) {
      const at = moverAt(m, t);
      assert.ok(Math.hypot(c.x - at.x, c.y - at.y) > m.r + 40, `${map.id}: a mover runs over the centre spot`);
    }
  }
});

test('maps: six, all 5:3 and mirror-symmetric; two take 12 v 12, one of them without obstacles', () => {
  assert.equal(MAPS.length, 6);
  assert.ok(MAPS.some((m) => m.maxPlayers === 24 && m.obstacles.length + m.movers.length > 0));
  assert.ok(MAPS.some((m) => m.maxPlayers === 24 && m.obstacles.length + m.movers.length === 0));
  assert.ok(MAPS.some((m) => m.obstacles.length > 0));
  assert.ok(MAPS.some((m) => m.movers.length > 0));
  for (const m of MAPS) {
    assert.equal(m.w * 3, m.h * 5, m.id);
    for (const o of m.obstacles) {
      const mirror = m.obstacles.some((q) => q.kind === o.kind
        && (o.kind === 'box' ? q.x === m.w - o.x - o.w && q.y === o.y : q.x === m.w - o.x && q.y === o.y && q.r === o.r));
      assert.ok(mirror, `${m.id}: obstacle without a mirror twin`);
    }
  }
});

test('physics: a bumper fires the ball away; a wall block stops it', () => {
  const pinball = MAP_BY_ID.pinball;
  const b = pinball.obstacles[0]; // (500, 110), r 42
  // Roll a puck into the bumper from below and compare to a plain post.
  const puck = [{ id: 'a', team: 'L', x: b.x, y: b.y + 160, angle: -Math.PI / 2, power: 0.35 }];
  const hit = simulate(puck, { x: 100, y: 500 }, { map: pinball });
  assert.ok(hit.pucks[0].y > b.y + b.r + PUCK_R - 1, 'never goes through the bumper');
  const dull = { ...pinball, obstacles: [{ ...b, bounce: 0.75 }] };
  const soft = simulate(puck, { x: 100, y: 500 }, { map: dull });
  assert.ok(hit.pucks[0].y > soft.pucks[0].y + 20, 'the bumper sends it back further than a plain post');

  const fortress = MAP_BY_ID.fortress;
  // Shot straight at the left goal: the shield wall blocks it.
  const shot = simulate([{ id: 'a', team: 'R', x: 400, y: 300, angle: Math.PI, power: 1 }], { x: 360, y: 300 }, { map: fortress });
  assert.equal(shot.goal, null, 'the wall in front of goal blocks a straight shot');
  assert.ok(shot.ball.x > 134, 'ball stays in front of the wall');
  const open = simulate([{ id: 'a', team: 'R', x: 400, y: 300, angle: Math.PI, power: 1 }], { x: 360, y: 300 });
  assert.equal(open.goal?.team, 'R', 'same shot scores on the plain pitch');
});

test('physics: movers move with the play clock, shove things, and are recorded in the frames', () => {
  const map = MAP_BY_ID.rushhour;
  const car = map.movers[0];
  // A puck parked in the car's lane, and another puck moving so the turn lasts a while.
  const pucks = [
    { id: 'parked', team: 'L', x: 500, y: car.cy, angle: 0, power: 0 },
    { id: 'runner', team: 'R', x: 900, y: 560, angle: Math.PI, power: 1 }
  ];
  const r = simulate(pucks, { x: 500, y: 300 }, { map, t0: 0 });
  assert.ok(r.t > 1, 'clock advanced');
  assert.equal(r.frames[0].length, 2 + 2 * 2 + 2 * map.movers.length);
  const last = r.frames.at(-1);
  const at = moverAt(car, r.t);
  assert.ok(Math.abs(last[6] - at.x) <= 1 && Math.abs(last[7] - at.y) <= 1, 'frames end where the car is');
  assert.ok(Math.hypot(r.pucks[0].x - 500, r.pucks[0].y - car.cy) > 20, 'the parked puck got shoved');
  assert.ok(r.stats.parked.distance > 20);
  // Deterministic for the same start time.
  assert.deepEqual(simulate(pucks, { x: 500, y: 300 }, { map, t0: 0 }).frames, r.frames);
});

test('maps: the TV picks a map; its size sets the room limit and the mega stadium takes 24', () => {
  const { room } = setup(['a', 'b']);
  assert.equal(room.hostView().settings.map, 'classic');
  assert.equal(room.hostView().maps.length, 6);
  assert.equal(room.updateSettings({ map: 'nope' }), false);
  assert.ok(room.updateSettings({ map: 'rushhour' }));
  const v = room.hostView();
  assert.equal(v.field.id, 'rushhour');
  assert.equal(v.movers.length, 4);
  for (let i = 0; i < 10; i++) assert.ok(room.join(`p${i}`).player);
  assert.equal(room.join('full').error, 'That room is full.', '12 is the limit on a normal map');

  assert.ok(room.updateSettings({ map: 'mega' }));
  for (let i = 0; i < 12; i++) assert.ok(room.join(`q${i}`).player, `player ${13 + i}`);
  assert.ok(room.join('toomany').error);
  assert.equal(room.updateSettings({ map: 'classic' }), false, 'too many players for a small map');
  for (const p of room.list) room.attach(p, `sock-${p.name}`);
  assert.equal(room.list.filter((p) => p.team === 'L').length, 12);

  startPlanning(room);
  assert.equal(room.hostView().field.w, 1500);
  assert.equal(room.hostView().pucks.length, 24);
  assert.equal(room.hostView().maps, undefined, 'the map list is only sent in the lobby');
  for (const p of room.list) room.setMove(p, { angle: 0, power: 0.5 });
  assert.equal(room.phase, 'playing');
  assert.ok(room.clock > 0, 'movers moved');
  assert.equal(room.hostView().replay.frames[0].length, 2 + 24 * 2 + 2 * 2);
  room.destroy();
});
