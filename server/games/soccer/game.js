'use strict';

// Turn-Based Soccer: two teams of pucks and a ball. Every turn each player secretly picks a
// direction and power on their phone; once everyone has locked in (or time runs out) all the
// moves play out at once on the big screen. First team to N goals wins.
//
// lobby → kickoff → planning ⇄ playing → (goal → planning) … → end
//
// Every BOOST_EVERY turns each player's ⚡ boost charges: one move that goes BOOST× as far.
// A goal is followed by a slow-motion replay of the build-up, and the end screen shows
// per-player stats (distance run, hits dealt and taken, ball touches, …).
//
// Uneven teams: the smaller side gets one extra puck, steered by one of its players (who then
// aims two pucks a turn). In the lobby the smaller team's captain (its top player) picks who on
// their phone, or the TV taps a name; otherwise someone is drawn at kickoff. The extra puck's
// stats and goals count for its driver.
//
// Maps (maps.js): the TV picks the pitch in the lobby. Some have bumpers or walls, some have
// obstacles that move while a turn plays out, and the two Mega maps take up to 12 v 12.

const { BaseRoom, shuffle, uid, dur } = require('../../room');
const { PUCK_R, BALL_R, MAX_TRAVEL, BOOST, simulate, formation } = require('./physics');
const { MAP_BY_ID, DEFAULT_MAP, MAX_MAP_PLAYERS, moverPositions, mapView, mapList } = require('./maps');

const MIN_PLAYERS = 2;
const MAX_PLAYERS = MAX_MAP_PLAYERS; // the biggest map's limit; each map has its own (see maxPlayers)
const GOAL_OPTIONS = [1, 3, 5];
const DEFAULT_GOALS = 3;
const KICKOFF_MS = 5000;
const PLAN_MS = 30000;
const GOAL_CELEBRATE_MS = 2200; // "GOAL!" on the TV before the replay countdown
const REPLAY_COUNTDOWN_MS = 3000; // 3… 2… 1… over the turn's starting positions + arrows
const GOAL_AFTER_MS = 1200; // hold after the replay ends
const REPLAY_SPEED = 0.35; // slow-mo playback rate…
const REPLAY_MAX_MS = 16000; // …sped up just enough that a very long turn still fits in this
const BOOST_EVERY = 5;
// Team whiteboard limits (drawings are relayed point by point, so keep them bounded).
const MAX_STROKES = 200;
const MAX_STROKE_POINTS = 600;
const MAX_POINTS_PER_MSG = 60;
const REPLAY_PAD_MS = 900;
const REVEAL_MS = 1200; // TV shows everyone's arrows before the pucks move (matches Pitch.REVEAL_MS)
const TEAMS = {
  L: { key: 'L', name: 'Red', color: '#ff5d73' },
  R: { key: 'R', name: 'Blue', color: '#4cc9f0' }
};

class Room extends BaseRoom {
  static GAME = 'soccer';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.settings = { goals: DEFAULT_GOALS, extra: true, map: DEFAULT_MAP };
    this.extraBy = null; // lobby pick: id of the player who'll drive the extra puck
    this.resetGame();
  }

  resetGame() {
    this.score = { L: 0, R: 0 };
    this.turn = 0;
    this.pos = new Map();
    this.ball = this.centreSpot;
    this.clock = 0; // seconds of play so far: where the moving obstacles are
    this.moves = new Map();
    this.aims = new Map(); // live, not-yet-locked aim per player (teammates see it as it moves)
    this.replay = null;
    this.lastTurn = null; // the previous turn, for phones' "replay last turn" button
    this.lastGoal = null;
    this.goalReplay = null;
    this.winner = null;
    this.stats = new Map();
    this.drawings = { L: [], R: [] }; // per-team sketches on the pitch: [{ id, by, color, pts: [[x, y], …] }]
    this.boostUsed = new Map(); // puck id → turn it last boosted (0 = never)
    this.extra = null; // { id, team, owner } while the smaller team has an extra puck
  }

  // ---------- map ----------

  get map() { return MAP_BY_ID[this.settings?.map] || MAP_BY_ID[DEFAULT_MAP]; }
  /** This room's player limit is the chosen map's. */
  get maxPlayers() { return this.map.maxPlayers; }
  get centreSpot() { return { x: this.map.w / 2, y: this.map.h / 2 }; }

  // ---------- pucks ----------
  // A puck's id is its player's id, except the extra puck, whose id is `<owner id>+`.

  /** Ids of every puck on the pitch, in a stable order. */
  get puckIds() {
    const ids = this.list.filter((p) => this.pos.has(p.id)).map((p) => p.id);
    if (this.extra && this.pos.has(this.extra.id)) ids.push(this.extra.id);
    return ids;
  }

  /** The player who controls a puck. */
  ownerOf(puckId) {
    return this.players.get(this.extra?.id === puckId ? this.extra.owner : puckId) || null;
  }

  teamOf(puckId) {
    return this.extra?.id === puckId ? this.extra.team : this.players.get(puckId)?.team;
  }

  /** The pucks `player` aims: their own, plus the extra one if they drive it. */
  pucksOf(player) {
    const ids = this.pos.has(player.id) ? [player.id] : [];
    if (this.extra?.owner === player.id && this.pos.has(this.extra.id)) ids.push(this.extra.id);
    return ids;
  }

  /** Every puck of this player's has a locked-in move. */
  isReady(player) {
    const ids = this.pucksOf(player);
    return ids.length > 0 && ids.every((id) => this.moves.has(id));
  }

  /** The team that gets an extra puck in the lobby as it stands now, or null if even (or turned off). */
  get extraTeam() {
    if (!this.settings.extra) return null;
    const l = this.teamCount('L');
    const r = this.teamCount('R');
    return l === r || !l || !r ? null : l < r ? 'L' : 'R';
  }

  /** Who'll drive the extra puck: the lobby pick if it's still valid, else null (drawn at kickoff). */
  get extraDriver() {
    const team = this.extraTeam;
    const p = team && this.players.get(this.extraBy);
    return p && p.team === team ? p : null;
  }

  /** The smaller team's captain: its top (first-joined, still connected) player, who picks the driver. */
  get extraCaptain() {
    const team = this.extraTeam;
    return team ? this.connected.find((p) => p.team === team) || null : null;
  }

  /** Set who drives the extra puck (null = draw at kickoff). Must be on the smaller team. */
  setExtraBy(id) {
    if (this.phase !== 'lobby' || !this.extraTeam) return false;
    if (id != null && this.players.get(id)?.team !== this.extraTeam) return false;
    this.extraBy = id ?? null;
    this.broadcast();
    return true;
  }

  /** The captain of the smaller team picks a teammate (or themselves) to control two pucks. */
  captainPicksExtra(player, id) {
    if (!player || player !== this.extraCaptain) return false;
    return this.setExtraBy(id);
  }

  statsFor(id) {
    if (!this.stats.has(id)) this.stats.set(id, { distance: 0, hits: 0, hitsTaken: 0, touches: 0, ownGoals: 0, boosts: 0 });
    return this.stats.get(id);
  }

  /** Turns until this puck's boost is ready (0 = ready now). */
  boostIn(puckId) {
    return Math.max(0, BOOST_EVERY - (this.turn - (this.boostUsed.get(puckId) || 0)));
  }

  teamCount(team) { return this.list.filter((p) => p.team === team).length; }
  smallerTeam() { return this.teamCount('L') <= this.teamCount('R') ? 'L' : 'R'; }

  join(name, token) {
    const res = super.join(name, token);
    if (res.player && !res.player.team) {
      res.player.team = this.smallerTeam();
      res.player.goals = 0;
    }
    return res;
  }

  get canStart() {
    const on = this.connected;
    return on.length >= this.minPlayers && on.some((p) => p.team === 'L') && on.some((p) => p.team === 'R');
  }

  updateSettings(settings) {
    if (this.phase !== 'lobby') return false;
    if (settings?.shuffle) {
      shuffle(this.list).forEach((p, i) => { p.team = i % 2 ? 'R' : 'L'; });
      this.broadcast();
      return true;
    }
    if (settings && 'map' in settings) {
      const map = MAP_BY_ID[settings.map];
      // Can't pick a map that's too small for everyone already here.
      if (!map || this.players.size > map.maxPlayers) return false;
      this.settings.map = map.id;
      this.ball = this.centreSpot;
      this.broadcast();
      return true;
    }
    if (settings && 'extra' in settings) {
      this.settings.extra = Boolean(settings.extra);
      this.broadcast();
      return true;
    }
    // The TV picks who drives the extra puck (null = draw someone at kickoff).
    if (settings && 'extraBy' in settings) {
      return this.setExtraBy(settings.extraBy);
    }
    const goals = Number(settings?.goals);
    if (!GOAL_OPTIONS.includes(goals)) return false;
    this.settings.goals = goals;
    this.broadcast();
    return true;
  }

  setTeam(player, team) {
    if (this.phase !== 'lobby' || !TEAMS[team]) return false;
    player.team = team;
    this.broadcast();
    return true;
  }

  // ---------- flow ----------

  start() {
    if (this.phase !== 'lobby' || !this.canStart) return false;
    if (!this.prepareStart()) return false;
    this.clearTimer();
    this.resetGame();
    for (const p of this.list) { p.score = 0; p.goals = 0; this.statsFor(p.id); }
    const team = this.extraTeam;
    if (team) {
      const owner = this.extraDriver || shuffle(this.list.filter((p) => p.team === team))[0];
      this.extra = { id: `${owner.id}+`, team, owner: owner.id };
    }
    this.placeForKickoff();
    this.phase = 'kickoff';
    this.setTimer(dur(KICKOFF_MS), () => this.beginPlanning());
    this.broadcast();
    return true;
  }

  backToLobby() {
    if (this.phase !== 'end') return false;
    this.clearTimer();
    this.resetGame();
    this.phase = 'lobby';
    for (const p of this.list) if (!p.connected) this.players.delete(p.id);
    this.broadcast();
    return true;
  }

  placeForKickoff() {
    this.ball = this.centreSpot;
    for (const team of ['L', 'R']) {
      const ids = this.list.filter((p) => p.team === team).map((p) => p.id);
      if (this.extra?.team === team) ids.push(this.extra.id);
      const spots = formation(ids.length, team, this.map, this.clock);
      ids.forEach((id, i) => this.pos.set(id, { ...spots[i] }));
    }
  }

  beginPlanning() {
    this.turn += 1;
    // The extra puck's driver has dropped out: hand it to a teammate who's still here.
    const driver = this.extra && this.players.get(this.extra.owner);
    if (driver && !driver.connected) {
      const next = this.connected.find((p) => p.team === this.extra.team);
      if (next) this.extra.owner = next.id;
    }
    this.moves = new Map();
    this.aims = new Map();
    this.replay = null;
    this.drawings = { L: [], R: [] }; // every turn starts with a clean whiteboard
    this.phase = 'planning';
    this.setTimer(dur(PLAN_MS), () => this.playTurn());
    this.broadcast();
  }

  /** The puck a phone's message is about: `payload.puck` if it's one of theirs, else their own. */
  puckFor(player, payload) {
    const id = payload?.puck == null ? player.id : String(payload.puck);
    return this.pucksOf(player).includes(id) ? id : null;
  }

  setMove(player, payload) {
    if (this.phase !== 'planning') return { ok: false, error: 'Not now.' };
    const puck = this.puckFor(player, payload);
    if (!puck) return { ok: false, error: 'You’re not on the pitch.' };
    const angle = Number(payload?.angle);
    const power = Number(payload?.power);
    if (!Number.isFinite(angle) || !Number.isFinite(power) || power < 0 || power > 1) return { ok: false, error: 'Bad move.' };
    // Boosting a "stay put" would just waste the charge, so it's ignored.
    const boost = Boolean(payload?.boost) && power > 0;
    if (boost && this.boostIn(puck) > 0) return { ok: false, error: 'Your boost isn’t charged yet.' };
    const move = { angle: Math.atan2(Math.sin(angle), Math.cos(angle)), power: Math.round(power * 1000) / 1000 };
    if (boost) move.boost = true;
    // "Anchor in": don't move, but be much heavier this turn (defence).
    if (payload?.anchor && move.power === 0) { move.angle = 0; move.anchor = true; }
    this.moves.set(puck, move);
    if (!this.checkAllReady()) this.broadcast();
    return { ok: true };
  }

  /**
   * Live aim while a player is still dragging. It's only sent to their teammates, as a small
   * 'aims' event rather than a full state broadcast, since it fires many times a second.
   */
  setAim(player, payload) {
    if (this.phase !== 'planning') return false;
    const puck = this.puckFor(player, payload);
    if (!puck) return false;
    if (payload == null || payload.clear) {
      this.aims.delete(puck);
    } else {
      const angle = Number(payload.angle);
      const power = Number(payload.power);
      if (!Number.isFinite(angle) || !Number.isFinite(power) || power < 0 || power > 1) return false;
      this.aims.set(puck, { angle, power: Math.round(power * 1000) / 1000, boost: Boolean(payload.boost) && power > 0 });
    }
    for (const q of this.list) {
      if (q !== player && q.team === player.team && q.socketId) this.emit(q.socketId, 'aims', { turn: this.turn, moves: this.teamMovesFor(q) });
    }
    return true;
  }

  /** What `player` sees of their teammates' plans: locked moves, else their live aim. */
  teamMovesFor(player) {
    if (this.phase !== 'planning') return [];
    const out = [];
    const mine = this.pucksOf(player);
    for (const id of this.puckIds) {
      if (mine.includes(id) || this.teamOf(id) !== player.team) continue;
      const locked = this.moves.get(id);
      const live = this.aims.get(id);
      if (locked) out.push({ id, ...locked, locked: true });
      else if (live) out.push({ id, ...live, locked: false });
    }
    return out;
  }

  // ---------- team drawings ----------
  // Players can sketch on the pitch for their teammates (never the other team or the TV).
  // Points are in field units, so they line up on every phone whatever its size.

  /** Send a drawing update to everyone else on `player`'s team. */
  relayDrawing(player, msg) {
    for (const q of this.list) {
      if (q !== player && q.team === player.team && q.socketId) this.emit(q.socketId, 'drawing', msg);
    }
  }

  addDrawing(player, payload) {
    if (this.phase === 'lobby' || !TEAMS[player.team]) return false;
    const key = String(payload?.id ?? '').slice(0, 24);
    const raw = Array.isArray(payload?.pts) ? payload.pts.slice(0, MAX_POINTS_PER_MSG) : [];
    const pts = [];
    for (const p of raw) {
      const x = Number(p?.[0]);
      const y = Number(p?.[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      pts.push([Math.round(Math.max(-60, Math.min(this.map.w + 60, x))), Math.round(Math.max(-30, Math.min(this.map.h + 30, y)))]);
    }
    if (!key || pts.length === 0) return false;
    const id = `${player.id}:${key}`;
    const team = this.drawings[player.team];
    let stroke = team.find((s) => s.id === id);
    if (!stroke) {
      if (team.length >= MAX_STROKES) return { ok: false, error: 'The board is full — clear it first.' };
      stroke = { id, by: player.id, color: player.color, pts: [] };
      team.push(stroke);
    }
    const room = MAX_STROKE_POINTS - stroke.pts.length;
    if (room <= 0) return false;
    const added = pts.slice(0, room);
    stroke.pts.push(...added);
    this.relayDrawing(player, { op: 'add', id, color: stroke.color, pts: added });
    return true;
  }

  clearDrawings(player) {
    if (!TEAMS[player.team]) return false;
    this.drawings[player.team] = [];
    this.relayDrawing(player, { op: 'clear', by: player.id });
    return true;
  }

  unsetMove(player, payload) {
    const puck = this.puckFor(player, payload);
    if (this.phase !== 'planning' || !puck || !this.moves.has(puck)) return false;
    this.moves.delete(puck);
    this.broadcast();
    return true;
  }

  /** Everyone still connected has locked in → play the turn now. */
  checkAllReady() {
    if (this.phase !== 'planning') return false;
    const on = this.connected.filter((p) => this.pucksOf(p).length);
    if (on.length === 0 || on.some((p) => !this.isReady(p))) return false;
    this.playTurn();
    return true;
  }

  attach(player, socketId) {
    super.attach(player, socketId);
    if (this.phase === 'planning' && !this.timer) {
      this.setTimer(dur(PLAN_MS), () => this.playTurn());
      this.broadcast();
    }
  }

  onPlayerLeft() {
    this.checkAllReady();
  }

  playTurn() {
    if (this.phase !== 'planning') return;
    this.clearTimer();
    // Nobody's here: pause on this turn instead of playing empty turns forever.
    if (this.connected.length === 0) return;
    const pucks = this.puckIds.map((id) => {
      const at = this.pos.get(id);
      // No move (timed out or disconnected) → anchored in: stays put and is heavy this turn.
      const move = this.moves.get(id) || { angle: 0, power: 0, anchor: true };
      return { id, team: this.teamOf(id), x: at.x, y: at.y, ...move };
    });
    const result = simulate(pucks, this.ball, { map: this.map, t0: this.clock });
    this.clock = result.t;
    for (const p of pucks) {
      // The extra puck's numbers go to whoever's driving it.
      const st = this.statsFor(this.ownerOf(p.id)?.id ?? p.id);
      const got = result.stats[p.id];
      st.distance += got.distance;
      st.hits += got.hits;
      st.hitsTaken += got.hitsTaken;
      st.touches += got.touches;
      if (p.boost) { st.boosts += 1; this.boostUsed.set(p.id, this.turn); }
    }
    this.replay = {
      id: uid(),
      fps: result.fps,
      ids: result.ids,
      frames: result.frames,
      goalFrame: result.goal ? result.goal.frame : null,
      moves: pucks.map((p) => ({ id: p.id, angle: p.angle, power: p.power, boost: Boolean(p.boost), anchor: Boolean(p.anchor) })),
      startedAt: Date.now()
    };
    this.replayResult = result;
    const { startedAt, ...turn } = this.replay;
    this.lastTurn = { ...turn, turn: this.turn };
    this.phase = 'playing';
    const ms = REVEAL_MS + ((result.frames.length - 1) / result.fps) * 1000 + REPLAY_PAD_MS;
    this.setTimer(dur(ms), () => this.afterReplay());
    this.broadcast();
  }

  afterReplay() {
    const result = this.replayResult;
    this.replayResult = null;
    if (!result) return;
    if (!result.goal) {
      for (const p of result.pucks) this.pos.set(p.id, { x: p.x, y: p.y });
      this.ball = { ...result.ball };
      this.beginPlanning();
      return;
    }
    const { team, ownGoal } = result.goal;
    const scorer = result.goal.scorerId == null ? null : this.ownerOf(result.goal.scorerId);
    const scorerId = scorer ? scorer.id : null;
    this.score[team] += 1;
    if (scorer && !ownGoal) { scorer.goals += 1; scorer.score += 1; }
    if (scorer && ownGoal) this.statsFor(scorer.id).ownGoals += 1;
    this.lastGoal = { team, scorerId, ownGoal, score: { ...this.score } };
    // Slow-motion replay of the whole goal turn. The TV celebrates, counts down over the turn's
    // starting positions and arrows, then plays it.
    const turnMs = ((this.replay.frames.length - 1) / result.fps) * 1000;
    const speed = Math.max(REPLAY_SPEED, turnMs / REPLAY_MAX_MS);
    const replayMs = turnMs / speed;
    this.goalReplay = {
      id: uid(),
      fps: result.fps,
      ids: result.ids,
      frames: this.replay.frames,
      moves: this.replay.moves,
      goalFrame: result.goal.frame,
      speed,
      celebrate: GOAL_CELEBRATE_MS,
      delay: GOAL_CELEBRATE_MS + REPLAY_COUNTDOWN_MS,
      duration: replayMs,
      startedAt: Date.now()
    };
    // Freeze the final frame on the TV for the celebration.
    for (const p of result.pucks) this.pos.set(p.id, { x: p.x, y: p.y });
    this.ball = { ...result.ball };
    this.phase = 'goal';
    this.setTimer(dur(this.goalReplay.delay + replayMs + GOAL_AFTER_MS), () => {
      this.goalReplay = null;
      if (this.score[team] >= this.settings.goals) return this.endGame(team);
      this.placeForKickoff();
      this.beginPlanning();
    });
    this.broadcast();
  }

  endGame(team) {
    this.clearTimer();
    this.winner = team;
    this.phase = 'end';
    // Everyone on the winning side gets the win; points persist across games for bragging.
    for (const p of this.list) if (p.team === team) p.score += 3;
    this.broadcast();
  }

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:move': return this.setMove(player, payload);
      case 'player:unmove': return this.unsetMove(player, payload);
      case 'player:extra': return this.captainPicksExtra(player, payload?.id ?? null);
      case 'player:aim': return this.setAim(player, payload);
      case 'player:draw': return this.addDrawing(player, payload);
      case 'player:drawclear': return this.clearDrawings(player);
      // The full team board, fetched when a phone (re)joins; live changes come as 'drawing' events.
      case 'player:drawings': return { ok: true, strokes: TEAMS[player.team] ? this.drawings[player.team] : [] };
      case 'player:lastturn':
        // Fetched on demand so the frames don't ride along on every state update.
        return this.lastTurn ? { ok: true, replay: this.lastTurn } : { ok: false, error: 'No turn to replay yet.' };
      case 'player:team': return this.setTeam(player, payload?.team);
      default: return false;
    }
  }

  // ---------- views ----------

  baseView() {
    const onPitch = this.phase !== 'lobby';
    const replay = this.phase === 'playing' && this.replay
      ? { ...this.replay, elapsed: Date.now() - this.replay.startedAt, startedAt: undefined }
      : null;
    const goalReplay = this.phase === 'goal' && this.goalReplay
      ? { ...this.goalReplay, elapsed: Date.now() - this.goalReplay.startedAt, startedAt: undefined }
      : null;
    const showStats = this.phase === 'end';
    return {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: this.remaining,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      settings: this.settings,
      goalOptions: GOAL_OPTIONS,
      canStart: this.canStart,
      // Lobby: which team would get an extra puck, and who's driving it (null = drawn at kickoff).
      extraTeam: this.phase === 'lobby' ? this.extraTeam : this.extra?.team ?? null,
      extraBy: this.phase === 'lobby' ? this.extraDriver?.id ?? null : this.extra?.owner ?? null,
      extraCaptain: this.phase === 'lobby' ? this.extraCaptain?.id ?? null : null,
      teams: TEAMS,
      field: { ...mapView(this.map), puckR: PUCK_R, ballR: BALL_R, maxTravel: MAX_TRAVEL, boost: BOOST },
      maps: this.phase === 'lobby' ? mapList() : undefined,
      movers: moverPositions(this.map, this.clock),
      boostEvery: BOOST_EVERY,
      score: this.score,
      turn: this.turn,
      players: this.playersView().map((p) => {
        const full = this.players.get(p.id);
        return {
          ...p,
          team: full.team,
          goals: full.goals || 0,
          ready: this.phase === 'planning' && this.isReady(full),
          boostIn: this.boostIn(full.id),
          stats: showStats ? this.statsView(p.id) : undefined
        };
      }),
      pucks: onPitch
        ? this.puckIds.map((id) => {
          const puck = { id, team: this.teamOf(id), ...this.pos.get(id), ready: this.phase === 'planning' && this.moves.has(id) };
          if (id === this.extra?.id) {
            puck.owner = this.extra.owner;
            puck.extra = true;
            puck.boostIn = this.boostIn(id);
          }
          return puck;
        })
        : [],
      ball: this.ball,
      replay,
      goalReplay,
      lastTurn: this.phase === 'planning' && this.lastTurn ? this.lastTurn.turn : null,
      lastGoal: this.phase === 'goal' || this.phase === 'end' ? this.lastGoal : null,
      winner: this.winner
    };
  }

  /** Stats for the end screen, rounded for display. Distance is in field units (10 = 1 m). */
  statsView(id) {
    const st = this.statsFor(id);
    return {
      distance: Math.round(st.distance),
      hits: st.hits,
      hitsTaken: st.hitsTaken,
      touches: st.touches,
      ownGoals: st.ownGoals,
      boosts: st.boosts
    };
  }

  hostView() {
    return { ...this.baseView(), role: 'host' };
  }

  playerView(p) {
    const v = this.baseView();
    v.role = 'player';
    v.me = {
      id: p.id, name: p.name, color: p.color, score: p.score, goals: p.goals || 0, team: p.team, vip: this.vip === p,
      boostIn: this.boostIn(p.id),
      stats: this.phase === 'end' ? this.statsView(p.id) : undefined
    };
    v.myMove = this.phase === 'planning' ? this.moves.get(p.id) || null : null;
    // Every puck this phone aims (two if they drive the extra one), with its boost and locked move.
    v.myPucks = this.pucksOf(p).map((id) => ({
      id,
      extra: id !== p.id,
      boostIn: this.boostIn(id),
      move: this.phase === 'planning' ? this.moves.get(id) || null : null
    }));
    // Teammates can see each other's planned moves, live as they aim (but not the other team's).
    v.teamMoves = this.teamMovesFor(p);
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, TEAMS, GOAL_OPTIONS, BOOST_EVERY };
