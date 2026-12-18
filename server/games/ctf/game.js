'use strict';

// Capture The Flag: Red (left half) vs Blue (right half), top down. Every turn each player
// draws a path for their circle on their phone; once everyone has locked in (or time runs out)
// all the paths play out at once, at the same speed. Cross into the other half and an
// opponent can tag you into their jail; a teammate touching that jail frees everyone in it.
// Grab the other team's flag and carry it back into your half to win.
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
    this.pos = new Map(); // id → { x, y, jailed }
    this.flags = { L: { carrier: null }, R: { carrier: null } };
    this.paths = new Map(); // locked-in paths this turn
    this.arms = new Map(); // id → arm end point (planned from the start of the turn); moves with the player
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
    for (const team of F.TEAMS) {
      const ids = this.list.filter((p) => p.team === team).map((p) => p.id);
      const spots = F.spawnSpots(team, ids.length);
      ids.forEach((id, i) => { this.pos.set(id, { ...spots[i], jailed: false }); this.statsFor(id); });
    }
    this.beginPlanning();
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

  beginPlanning() {
    this.turn += 1;
    this.paths = new Map();
    this.arms = new Map();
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
    if (payload?.stay) {
      path = [{ x: at.x, y: at.y }];
    } else {
      path = F.sanitizePath(payload?.path, at, player.team);
      if (!path) return { ok: false, error: 'Start your path on your circle.' };
      if (path.length < 2) return { ok: false, error: 'Draw a longer path.' };
    }
    const arm = payload?.arm != null ? F.sanitizeArm(payload.arm, at) : null;
    if (arm) this.arms.set(player.id, arm);
    this.paths.set(player.id, path);
    if (!this.checkAllReady()) this.broadcast();
    return { ok: true };
  }

  unsetPath(player) {
    if (this.phase !== 'planning' || !this.paths.has(player.id)) return false;
    this.paths.delete(player.id);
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
      return { id: p.id, team: p.team, x: at.x, y: at.y, jailed: at.jailed, path: this.paths.get(p.id) || null, arm: this.arms.get(p.id) || null };
    });
    const result = F.simulate(players, this.flags);
    for (const p of result.players) this.pos.set(p.id, { x: p.x, y: p.y, jailed: p.jailed });
    this.flags = result.flags;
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
      reveal: REVEAL_MS
    };
    this.phase = 'playing';
    const ms = REVEAL_MS + ((result.frames.length - 1) / result.fps) * 1000 + AFTER_MS;
    this.setTimer(dur(ms), () => (result.winner ? this.endGame(result.winner) : this.beginPlanning()));
    this.broadcast();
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
      players: this.playersView().map((p) => {
        const pl = this.players.get(p.id);
        const at = this.pos.get(p.id);
        return {
          ...p,
          team: pl.team,
          x: at ? Math.round(at.x) : null,
          y: at ? Math.round(at.y) : null,
          jailed: Boolean(at?.jailed),
          locked: this.phase === 'planning' && this.paths.has(p.id),
          stats: this.stats.get(p.id) ?? null
        };
      }),
      flags: { L: this.flags.L.carrier, R: this.flags.R.carrier },
      replay: this.phase === 'playing' ? this.replay : null,
      winner: this.winner,
      winEvent: this.phase === 'end' ? this.events.find((e) => e.type === 'win') ?? null : null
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
    // Teammates see each other's locked-in paths; the other team (and the TV) don't.
    v.teamPaths = this.phase === 'planning'
      ? [...this.paths].filter(([id]) => this.players.get(id)?.team === p.team).map(([id, pts]) => {
        const arm = this.arms.get(id);
        return { id, pts: pts.map((q) => [q.x, q.y]), arm: arm ? [arm.x, arm.y] : null };
      })
      : [];
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS };
