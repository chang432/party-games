'use strict';

// Turn-Based Soccer: two teams of pucks and a ball. Every turn each player secretly picks a
// direction and power on their phone; once everyone has locked in (or time runs out) all the
// moves play out at once on the big screen. First team to N goals wins.
//
// lobby → kickoff → planning ⇄ playing → (goal → planning) … → end

const { BaseRoom, shuffle, uid, dur } = require('../../room');
const { FIELD, PUCK_R, BALL_R, MAX_TRAVEL, simulate, formation } = require('./physics');

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 12;
const GOAL_OPTIONS = [1, 3, 5];
const DEFAULT_GOALS = 3;
const KICKOFF_MS = 5000;
const PLAN_MS = 30000;
const GOAL_MS = 5000;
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
    this.settings = { goals: DEFAULT_GOALS };
    this.resetGame();
  }

  resetGame() {
    this.score = { L: 0, R: 0 };
    this.turn = 0;
    this.pos = new Map();
    this.ball = { x: FIELD.w / 2, y: FIELD.h / 2 };
    this.moves = new Map();
    this.replay = null;
    this.lastGoal = null;
    this.winner = null;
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
    for (const p of this.list) { p.score = 0; p.goals = 0; }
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
    this.ball = { x: FIELD.w / 2, y: FIELD.h / 2 };
    for (const team of ['L', 'R']) {
      const members = this.list.filter((p) => p.team === team);
      const spots = formation(members.length, team);
      members.forEach((p, i) => this.pos.set(p.id, { ...spots[i] }));
    }
  }

  beginPlanning() {
    this.turn += 1;
    this.moves = new Map();
    this.replay = null;
    this.phase = 'planning';
    this.setTimer(dur(PLAN_MS), () => this.playTurn());
    this.broadcast();
  }

  setMove(player, payload) {
    if (this.phase !== 'planning') return { ok: false, error: 'Not now.' };
    if (!this.pos.has(player.id)) return { ok: false, error: 'You’re not on the pitch.' };
    const angle = Number(payload?.angle);
    const power = Number(payload?.power);
    if (!Number.isFinite(angle) || !Number.isFinite(power) || power < 0 || power > 1) return { ok: false, error: 'Bad move.' };
    this.moves.set(player.id, { angle: Math.atan2(Math.sin(angle), Math.cos(angle)), power: Math.round(power * 1000) / 1000 });
    if (!this.checkAllReady()) this.broadcast();
    return { ok: true };
  }

  unsetMove(player) {
    if (this.phase !== 'planning' || !this.moves.has(player.id)) return false;
    this.moves.delete(player.id);
    this.broadcast();
    return true;
  }

  /** Everyone still connected has locked in → play the turn now. */
  checkAllReady() {
    if (this.phase !== 'planning') return false;
    const on = this.connected.filter((p) => this.pos.has(p.id));
    if (on.length === 0 || on.some((p) => !this.moves.has(p.id))) return false;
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
    const pucks = this.list.filter((p) => this.pos.has(p.id)).map((p) => {
      const at = this.pos.get(p.id);
      const move = this.moves.get(p.id) || { angle: 0, power: 0 }; // no move → stay put
      return { id: p.id, team: p.team, x: at.x, y: at.y, ...move };
    });
    const result = simulate(pucks, this.ball);
    this.replay = {
      id: uid(),
      fps: result.fps,
      ids: result.ids,
      frames: result.frames,
      goalFrame: result.goal ? result.goal.frame : null,
      moves: pucks.map((p) => ({ id: p.id, angle: p.angle, power: p.power })),
      startedAt: Date.now()
    };
    this.replayResult = result;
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
    const { team, scorerId, ownGoal } = result.goal;
    this.score[team] += 1;
    const scorer = this.players.get(scorerId);
    if (scorer && !ownGoal) { scorer.goals += 1; scorer.score += 1; }
    this.lastGoal = { team, scorerId, ownGoal, score: { ...this.score } };
    // Freeze the final frame on the TV for the celebration.
    for (const p of result.pucks) this.pos.set(p.id, { x: p.x, y: p.y });
    this.ball = { ...result.ball };
    this.phase = 'goal';
    this.setTimer(dur(GOAL_MS), () => {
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
      case 'player:unmove': return this.unsetMove(player);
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
      teams: TEAMS,
      field: { ...FIELD, puckR: PUCK_R, ballR: BALL_R, maxTravel: MAX_TRAVEL },
      score: this.score,
      turn: this.turn,
      players: this.playersView().map((p) => {
        const full = this.players.get(p.id);
        return { ...p, team: full.team, goals: full.goals || 0, ready: this.phase === 'planning' && this.moves.has(p.id) };
      }),
      pucks: onPitch
        ? this.list.filter((p) => this.pos.has(p.id)).map((p) => ({ id: p.id, team: p.team, ...this.pos.get(p.id) }))
        : [],
      ball: this.ball,
      replay,
      lastGoal: this.phase === 'goal' || this.phase === 'end' ? this.lastGoal : null,
      winner: this.winner
    };
  }

  hostView() {
    return { ...this.baseView(), role: 'host' };
  }

  playerView(p) {
    const v = this.baseView();
    v.role = 'player';
    v.me = { id: p.id, name: p.name, color: p.color, score: p.score, goals: p.goals || 0, team: p.team, vip: this.vip === p };
    v.myMove = this.phase === 'planning' ? this.moves.get(p.id) || null : null;
    // Teammates can see each other's planned moves (but not the other team's).
    v.teamMoves = this.phase === 'planning'
      ? this.list.filter((q) => q !== p && q.team === p.team && this.moves.has(q.id)).map((q) => ({ id: q.id, ...this.moves.get(q.id) }))
      : [];
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, TEAMS, GOAL_OPTIONS };
