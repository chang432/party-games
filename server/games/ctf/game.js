'use strict';

// Capture The Flag: Red (left half) vs Blue (right half), top down. Every turn each player
// draws a path for their circle on their phone; once everyone has locked in (or time runs out)
// all the paths play out at once, at the same speed. Cross into the other half and an
// opponent can tag you into their jail; a teammate touching that jail (or
// the chain of prisoners out of it) frees everyone in it. Carry the other team's flag back into
// your half for a point, then everyone starts a new round. First to 3 points wins, or at once
// if the whole other team is in jail.
//
// lobby → planning ⇄ playing → … → end
// The rules and the field live in public/ctf/field.js (shared with the screens).

const { BaseRoom, shuffle, uid, dur } = require('../../room');
const F = require('../../../public/ctf/field');

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 12;
const PLAN_MS = 45000;
const REVEAL_MS = 1000; // screens show everyone's paths before they move
const AFTER_MS = 900;
// Team whiteboard limits (drawings are relayed point by point, so keep them bounded).
const MAX_STROKES = 200;
const MAX_STROKE_POINTS = 600;
const MAX_POINTS_PER_MSG = 60;
const TEAMS = {
  L: { key: 'L', name: 'Red', color: '#ff5d73' },
  R: { key: 'R', name: 'Blue', color: '#4cc9f0' }
};

class Room extends BaseRoom {
  static GAME = 'ctf';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.resetGame();
  }

  resetGame() {
    this.turn = 0;
    this.score = { L: 0, R: 0 }; // captures
    this.pos = new Map(); // id → { x, y, jailed, boost }: boost = holding a speed boost
    this.flags = { L: { carrier: null }, R: { carrier: null } };
    this.boosts = { L: true, R: true }; // speed boosts still lying on each half
    this.boosting = new Set(); // who is using their boost this turn (kept from the other team until it plays)
    this.paths = new Map(); // locked-in paths this turn
    this.arms = new Map(); // id → arm end point (planned from the start of the turn); moves with the player
    this.drafts = new Map(); // id → { pts, arm }: a plan still being drawn (teammates see it live)
    this.drawings = { L: [], R: [] }; // per-team sketches on the field: [{ id, by, color, pts: [[x, y], …] }]
    this.replay = null;
    this.events = []; // the last turn's events, for the TV ticker
    this.winner = null;
    this.stats = new Map();
  }

  statsFor(id) {
    if (!this.stats.has(id)) this.stats.set(id, { tags: 0, jailed: 0, rescues: 0, grabs: 0 });
    return this.stats.get(id);
  }

  teamCount(team) { return this.list.filter((p) => p.team === team).length; }

  join(name, token) {
    const res = super.join(name, token);
    if (res.player && !res.player.team) res.player.team = this.teamCount('L') <= this.teamCount('R') ? 'L' : 'R';
    return res;
  }

  get canStart() {
    const on = this.connected;
    return on.length >= this.minPlayers && on.some((p) => p.team === 'L') && on.some((p) => p.team === 'R');
  }

  updateSettings(settings) {
    if (this.phase !== 'lobby' || !settings?.shuffle) return false;
    shuffle(this.list).forEach((p, i) => { p.team = i % 2 ? 'R' : 'L'; });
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
    this.resetField();
    this.beginPlanning();
    return true;
  }

  /** Start of a round: everyone out of jail and on their starting spot, both flags home, speed boosts back. */
  resetField() {
    this.boosts = { L: true, R: true };
    this.flags = { L: { carrier: null }, R: { carrier: null } };
    for (const team of F.TEAMS) {
      const ids = this.list.filter((p) => p.team === team).map((p) => p.id);
      const spots = F.spawnSpots(team, ids.length);
      ids.forEach((id, i) => { this.pos.set(id, { ...spots[i], jailed: false, boost: false }); this.statsFor(id); });
    }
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

  beginPlanning() {
    this.turn += 1;
    this.paths = new Map();
    this.arms = new Map();
    this.boosting = new Set();
    this.drafts = new Map();
    this.drawings = { L: [], R: [] }; // every turn starts with a clean whiteboard
    this.replay = null;
    this.phase = 'planning';
    this.setTimer(dur(PLAN_MS), () => this.playTurn());
    this.broadcast();
  }

  /** Players who have to plan this turn: on the field and not in jail. */
  canMove(player) {
    const at = this.pos.get(player.id);
    return Boolean(at && !at.jailed);
  }

  setPath(player, payload) {
    if (this.phase !== 'planning') return { ok: false, error: 'Not now.' };
    if (!this.canMove(player)) return { ok: false, error: 'You’re in jail.' };
    const at = this.pos.get(player.id);
    let path;
    this.arms.delete(player.id);
    this.boosting.delete(player.id);
    const boosting = Boolean(payload?.boost && at.boost && !payload.stay);
    if (payload?.stay) {
      path = [{ x: at.x, y: at.y }];
    } else {
      path = F.sanitizePath(payload?.path, at, player.team, F.maxPath(boosting));
      if (!path) return { ok: false, error: 'Start your path on your circle.' };
      if (path.length < 2) return { ok: false, error: 'Draw a longer path.' };
    }
    const arm = payload?.arm != null ? F.sanitizeArm(payload.arm, at) : null;
    if (arm) this.arms.set(player.id, arm);
    if (boosting) this.boosting.add(player.id);
    this.paths.set(player.id, path);
    this.drafts.delete(player.id);
    if (!this.checkAllReady()) this.broadcast();
    return { ok: true };
  }

  /**
   * A path or arm still being drawn. It only goes to the player's teammates, as a small
   * 'teamPaths' event rather than a full state broadcast, since it changes many times a second.
   */
  setDraft(player, payload) {
    if (this.phase !== 'planning' || !this.canMove(player) || this.paths.has(player.id)) return false;
    const at = this.pos.get(player.id);
    const path = payload && !payload.clear && payload.path ? F.sanitizePath(payload.path, at, player.team, F.maxPath(payload.boost && at.boost)) : null;
    const arm = payload && !payload.clear && payload.arm != null ? F.sanitizeArm(payload.arm, at) : null;
    if ((path && path.length > 1) || arm) {
      this.drafts.set(player.id, { pts: path && path.length > 1 ? path : [{ x: at.x, y: at.y }], arm });
    } else this.drafts.delete(player.id);
    for (const q of this.list) {
      if (q !== player && q.team === player.team && q.socketId) {
        this.emit(q.socketId, 'teamPaths', { turn: this.turn, teamPaths: this.teamPathsFor(q) });
      }
    }
    return true;
  }

  /** What `player` sees of their team's plans: locked-in paths, and teammates' drafts. */
  teamPathsFor(player) {
    if (this.phase !== 'planning') return [];
    const out = [];
    for (const q of this.list) {
      if (q.team !== player.team) continue;
      const locked = this.paths.get(q.id);
      const draft = q !== player && !locked ? this.drafts.get(q.id) : null;
      const plan = locked ? { pts: locked, arm: this.arms.get(q.id) } : draft;
      if (!plan) continue;
      out.push({ id: q.id, pts: plan.pts.map((p) => [p.x, p.y]), arm: plan.arm ? [plan.arm.x, plan.arm.y] : null, locked: Boolean(locked) });
    }
    return out;
  }

  // ---------- team drawings ----------
  // Players can sketch on the field for their teammates (never the other team or the TV).
  // Points are in field units, so they line up on every phone whatever its size.

  /** Send a drawing update to everyone else on `player`'s team. */
  relayDrawing(player, msg) {
    for (const q of this.list) {
      if (q !== player && q.team === player.team && q.socketId) this.emit(q.socketId, 'drawing', msg);
    }
  }

  addDrawing(player, payload) {
    if (this.phase !== 'planning' || !TEAMS[player.team]) return false;
    const key = String(payload?.id ?? '').slice(0, 24);
    const raw = Array.isArray(payload?.pts) ? payload.pts.slice(0, MAX_POINTS_PER_MSG) : [];
    const pts = [];
    for (const p of raw) {
      const x = Number(p?.[0]);
      const y = Number(p?.[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      pts.push([Math.round(Math.max(0, Math.min(F.W, x))), Math.round(Math.max(0, Math.min(F.H, y)))]);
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
    this.relayDrawing(player, { op: 'add', turn: this.turn, id, color: stroke.color, pts: added });
    return true;
  }

  clearDrawings(player) {
    if (!TEAMS[player.team]) return false;
    this.drawings[player.team] = [];
    this.relayDrawing(player, { op: 'clear', turn: this.turn, by: player.id });
    return true;
  }

  unsetPath(player) {
    if (this.phase !== 'planning' || !this.paths.has(player.id)) return false;
    this.paths.delete(player.id);
    this.boosting.delete(player.id);
    this.arms.delete(player.id);
    this.broadcast();
    return true;
  }

  /** Everyone still connected who can move has locked in → play the turn now. */
  checkAllReady() {
    if (this.phase !== 'planning') return false;
    const movers = this.connected.filter((p) => this.canMove(p));
    if (movers.length === 0 || movers.some((p) => !this.paths.has(p.id))) return false;
    this.playTurn();
    return true;
  }

  onPlayerLeft() {
    this.checkAllReady();
  }

  playTurn() {
    if (this.phase !== 'planning') return;
    this.clearTimer();
    if (this.connected.length === 0) return; // nobody's here: wait on this turn
    const players = this.list.filter((p) => this.pos.has(p.id)).map((p) => {
      const at = this.pos.get(p.id);
      return { id: p.id, team: p.team, x: at.x, y: at.y, jailed: at.jailed, boost: at.boost && !this.boosting.has(p.id), boosting: this.boosting.has(p.id), path: this.paths.get(p.id) || null, arm: this.arms.get(p.id) || null };
    });
    const result = F.simulate(players, this.flags, this.boosts);
    for (const p of result.players) this.pos.set(p.id, { x: p.x, y: p.y, jailed: p.jailed, boost: p.boost });
    this.flags = result.flags;
    this.boosts = result.boosts;
    for (const e of result.events) {
      if (e.type === 'tag') { this.statsFor(e.by).tags += 1; this.statsFor(e.who).jailed += 1; }
      if (e.type === 'rescue') this.statsFor(e.by).rescues += 1;
      if (e.type === 'grab') this.statsFor(e.who).grabs += 1;
    }
    this.events = result.events;
    this.replay = {
      id: uid(),
      turn: this.turn,
      fps: result.fps,
      ids: result.ids,
      frames: result.frames,
      events: result.events,
      paths: players.filter((p) => p.path && p.path.length > 1).map((p) => ({ id: p.id, pts: p.path.map((q) => [q.x, q.y]) })),
      arms: players.filter((p) => p.arm && !p.jailed).map((p) => ({ id: p.id, from: [p.x, p.y], to: [p.arm.x, p.arm.y] })),
      boosting: [...this.boosting],
      reveal: REVEAL_MS
    };
    this.phase = 'playing';
    const ms = REVEAL_MS + ((result.frames.length - 1) / result.fps) * 1000 + AFTER_MS;
    this.setTimer(dur(ms), () => this.finishTurn(result));
    this.broadcast();
  }

  /** Once the turn has played out on screen: score a capture, then a new round or the end. */
  finishTurn({ winner, wipeout }) {
    if (winner && !wipeout) this.score[winner] += 1;
    if (winner && (wipeout || this.score[winner] >= F.WIN_POINTS)) return this.endGame(winner);
    if (winner) this.resetField();
    this.beginPlanning();
  }

  endGame(team) {
    this.clearTimer();
    this.winner = team;
    this.phase = 'end';
    for (const p of this.list) if (p.team === team) p.score += 1;
    this.broadcast();
  }

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:team': return this.setTeam(player, payload?.team);
      case 'player:path': return this.setPath(player, payload);
      case 'player:unpath': return this.unsetPath(player);
      case 'player:draft': return this.setDraft(player, payload);
      case 'player:draw': return this.addDrawing(player, payload);
      case 'player:drawclear': return this.clearDrawings(player);
      // The full team board, fetched when a phone (re)joins; live changes come as 'drawing' events.
      case 'player:drawings': return { ok: true, turn: this.turn, strokes: TEAMS[player.team] ? this.drawings[player.team] : [] };
      default: return false;
    }
  }

  // ---------- views ----------

  baseView() {
    return {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: this.remaining,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      canStart: this.canStart,
      teams: TEAMS,
      turn: this.turn,
      score: this.score,
      winPoints: F.WIN_POINTS,
      players: this.playersView().map((p) => {
        const pl = this.players.get(p.id);
        const at = this.pos.get(p.id);
        return {
          ...p,
          team: pl.team,
          x: at ? Math.round(at.x) : null,
          y: at ? Math.round(at.y) : null,
          jailed: Boolean(at?.jailed),
          boost: Boolean(at?.boost),
          locked: this.phase === 'planning' && this.paths.has(p.id),
          stats: this.stats.get(p.id) ?? null
        };
      }),
      flags: { L: this.flags.L.carrier, R: this.flags.R.carrier },
      boosts: this.boosts,
      replay: this.phase === 'playing' ? this.replay : null,
      winner: this.winner,
      winEvent: this.phase === 'end' ? this.events.find((e) => e.type === 'win' || e.type === 'wipeout') ?? null : null
    };
  }

  hostView() {
    return { ...this.baseView(), role: 'host' };
  }

  playerView(p) {
    const v = this.baseView();
    v.role = 'player';
    v.me = {
      id: p.id, name: p.name, color: p.color, score: p.score, vip: this.vip === p,
      team: p.team,
      jailed: Boolean(this.pos.get(p.id)?.jailed),
      onField: this.pos.has(p.id),
      locked: this.paths.has(p.id) && this.phase === 'planning'
    };
    // Teammates see each other's paths and arms, live while drawing and once locked in;
    // the other team (and the TV) don't.
    v.teamPaths = this.teamPathsFor(p);
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS };
