'use strict';

// Beer Pong: two teams, one waste basket in the middle. Everyone throws at the same time,
// as often as they like (one ball in the air each) until the clock runs out. Every player
// gets fresh random wind for every throw. Each ball in is a point for your team.
//
// lobby → countdown → playing → buzzer (balls still in the air can count) → end

const { BaseRoom, shuffle, uid, dur } = require('../../room');
const { WORLD, BASKET, BALL_R, THROW_FROM, WIND_MAX, simulateThrow } = require('./physics');

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 12;
const DURATION_OPTIONS = [60, 90, 120]; // seconds
const DEFAULT_DURATION = 90;
const COUNTDOWN_MS = 3500;
const TEAMS = {
  L: { key: 'L', name: 'Red', color: '#ff5d73' },
  R: { key: 'R', name: 'Blue', color: '#4cc9f0' }
};

const randomWind = () => Math.round((Math.random() * 2 - 1) * WIND_MAX * 10) / 10;

class Room extends BaseRoom {
  static GAME = 'pong';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.settings = { duration: DEFAULT_DURATION };
    this.flights = new Map(); // throwId → { playerId, timer }
    this.resetGame();
  }

  resetGame() {
    this.clearFlights();
    this.score = { L: 0, R: 0 };
    this.feed = []; // recent makes, newest last
    this.winner = null;
  }

  clearFlights() {
    for (const f of this.flights?.values() ?? []) clearTimeout(f.timer);
    this.flights = new Map();
  }

  destroy() {
    super.destroy();
    this.clearFlights();
  }

  // ---------- teams + settings (same lobby as Turn-Based Soccer) ----------

  teamCount(team) { return this.list.filter((p) => p.team === team).length; }

  join(name, token) {
    const res = super.join(name, token);
    if (res.player && !res.player.team) {
      res.player.team = this.teamCount('L') <= this.teamCount('R') ? 'L' : 'R';
      res.player.makes = 0;
      res.player.throws = 0;
      res.player.wind = randomWind();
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
    const duration = Number(settings?.duration);
    if (!DURATION_OPTIONS.includes(duration)) return false;
    this.settings.duration = duration;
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
    for (const p of this.list) { p.makes = 0; p.throws = 0; p.wind = randomWind(); }
    this.phase = 'countdown';
    this.setTimer(dur(COUNTDOWN_MS), () => {
      this.phase = 'playing';
      this.setTimer(dur(this.settings.duration * 1000), () => this.buzzer());
      this.broadcast();
    });
    this.broadcast();
    return true;
  }

  /** Time's up: no new throws, but balls already in the air still count. */
  buzzer() {
    this.phase = 'buzzer';
    this.clearTimer();
    if (this.flights.size === 0) return this.endGame();
    this.broadcast();
  }

  endGame() {
    this.clearTimer();
    this.clearFlights();
    this.phase = 'end';
    this.winner = this.score.L === this.score.R ? null : this.score.L > this.score.R ? 'L' : 'R';
    for (const p of this.list) if (p.team === this.winner) p.score += 1;
    this.broadcast();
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

  inFlight(player) {
    for (const f of this.flights.values()) if (f.playerId === player.id) return true;
    return false;
  }

  throwBall(player, payload) {
    if (this.phase !== 'playing') return { ok: false, error: 'Not now.' };
    if (this.inFlight(player)) return { ok: false, error: 'Wait for your ball to land!' };
    const angle = Number(payload?.angle);
    const power = Number(payload?.power);
    if (!Number.isFinite(angle) || !Number.isFinite(power) || power < 0.05 || power > 1) return { ok: false, error: 'Bad throw.' };
    // Throws go up and forward: clamp to between flat and straight up.
    const a = Math.max(-Math.PI / 2, Math.min(0, angle));
    const wind = player.wind;
    const result = simulateThrow(player.team, a, power, wind);
    const id = uid();
    player.throws += 1;
    player.wind = randomWind(); // new wind for the next throw

    const msg = {
      id, playerId: player.id, team: player.team, color: player.color, name: player.name,
      frames: result.frames, fps: result.fps, made: result.made, madeFrame: result.madeFrame, wind
    };
    if (this.hostSocketId) this.emit(this.hostSocketId, 'throw', msg);
    for (const p of this.players.values()) if (p.socketId) this.emit(p.socketId, 'throw', msg);

    // Credit the point when the ball actually drops in on screen; free the thrower when it lands.
    const flightMs = ((result.frames.length - 1) / result.fps) * 1000;
    const scoreMs = result.made ? (result.madeFrame / result.fps) * 1000 : flightMs;
    const flight = { playerId: player.id, timer: null };
    this.flights.set(id, flight);
    flight.timer = setTimeout(() => {
      if (result.made && (this.phase === 'playing' || this.phase === 'buzzer')) {
        this.score[player.team] += 1;
        player.makes += 1;
        this.feed.push({ id, playerId: player.id, name: player.name, team: player.team });
        this.feed = this.feed.slice(-6);
      }
      const rest = Math.max(0, flightMs - scoreMs);
      flight.timer = setTimeout(() => this.landed(id), dur(rest));
      this.broadcast();
    }, dur(scoreMs));
    this.broadcast();
    return { ok: true, made: result.made };
  }

  landed(id) {
    this.flights.delete(id);
    if (this.phase === 'buzzer' && this.flights.size === 0) return this.endGame();
    if (this.phase === 'playing') this.broadcast();
  }

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:throw': return this.throwBall(player, payload);
      case 'player:team': return this.setTeam(player, payload?.team);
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
      settings: this.settings,
      durationOptions: DURATION_OPTIONS,
      canStart: this.canStart,
      teams: TEAMS,
      world: { ...WORLD, basket: BASKET, ballR: BALL_R, from: THROW_FROM, windMax: WIND_MAX },
      score: this.score,
      feed: this.feed,
      winner: this.winner,
      players: this.playersView().map((p) => {
        const full = this.players.get(p.id);
        return { ...p, team: full.team, makes: full.makes || 0, throws: full.throws || 0 };
      })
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
      team: p.team, wind: p.wind, makes: p.makes || 0, throws: p.throws || 0, inFlight: this.inFlight(p)
    };
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, TEAMS, DURATION_OPTIONS };
