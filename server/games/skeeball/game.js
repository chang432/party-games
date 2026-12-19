'use strict';

// Skee-Ball: everyone rolls at the same lane on the TV, all at once. Each player has 9 balls.
// Throw with an underhand bowling swing of your phone (or a swipe): the swing's speed is the
// power, and the aim slider on your phone picks where across the lane it goes. Scores count
// when the ball drops into a hole. Most points when everyone's out of balls (or time) wins.
//
// lobby → countdown → playing → end

const { BaseRoom, uid, dur } = require('../../room');
const S = require('../../../public/skeeball/physics');

const MIN_PLAYERS = 1;
const MAX_PLAYERS = 12;
const COUNTDOWN_MS = 3500;
const PLAY_MS = 120000; // a shot clock for the whole game
const RELOAD_MS = 1100; // between one player's throws
const AFTER_MS = 1800; // after the last ball drops, before the results

class Room extends BaseRoom {
  static GAME = 'skeeball';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit, opts = {}) {
    super(code, emit);
    this.now = opts.now || (() => Date.now());
    this.resetGame();
  }

  resetGame() {
    for (const t of this.landTimers ?? []) clearTimeout(t);
    this.landTimers = [];
    this.throws = []; // { id, by, aim, power, spin, t0, duration, points, landed }
    this.balls = new Map(); // id → balls left
    this.scores = new Map(); // id → points (counted once each ball drops)
    this.nextAt = new Map(); // id → when they can throw again
    this.winnerIds = [];
    this.ending = false;
  }

  destroy() {
    super.destroy();
    for (const t of this.landTimers) clearTimeout(t);
  }

  // ---------- flow ----------

  start() {
    if (!this.prepareStart()) return false;
    this.clearTimer();
    this.resetGame();
    for (const p of this.list) { this.balls.set(p.id, S.BALLS); this.scores.set(p.id, 0); }
    this.phase = 'countdown';
    this.setTimer(dur(COUNTDOWN_MS), () => {
      this.phase = 'playing';
      this.setTimer(dur(PLAY_MS), () => this.timeUp());
      this.broadcast();
    });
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

  throwBall(player, payload) {
    if (this.phase !== 'playing' || this.ending) return { ok: false, error: 'Not now.' };
    const left = this.balls.get(player.id) ?? 0;
    if (left <= 0) return { ok: false, error: 'Out of balls!' };
    const now = this.now();
    if (now < (this.nextAt.get(player.id) ?? 0)) return { ok: false, error: 'Next ball’s coming…' };
    const th = S.sanitize(payload);
    if (!th) return { ok: false, error: 'Bad throw.' };
    const sim = S.simulate(th);
    const t = { id: uid(), by: player.id, ...th, t0: now, duration: sim.duration, points: sim.points, landed: false };
    this.throws.push(t);
    this.balls.set(player.id, left - 1);
    this.nextAt.set(player.id, now + RELOAD_MS);
    this.landTimers.push(setTimeout(() => this.land(t), dur(sim.duration * 1000)));
    this.touch();
    this.broadcast();
    return { ok: true, points: sim.points, duration: sim.duration, left: left - 1 };
  }

  /** A ball drops into its hole: its points count now. */
  land(t) {
    if (t.landed || !this.balls.has(t.by)) return;
    t.landed = true;
    this.scores.set(t.by, (this.scores.get(t.by) ?? 0) + t.points);
    this.broadcast();
    this.maybeFinish();
  }

  /** Everyone still here is out of balls and every ball has dropped → results. */
  maybeFinish() {
    if (this.phase !== 'playing' || this.ending) return;
    const throwing = this.connected.some((p) => (this.balls.get(p.id) ?? 0) > 0);
    if (throwing || this.throws.some((t) => !t.landed)) return;
    this.finish();
  }

  timeUp() {
    if (this.phase !== 'playing') return;
    for (const id of this.balls.keys()) this.balls.set(id, 0);
    this.ending = true;
    this.broadcast();
    // Balls still rolling still count.
    const wait = Math.max(0, ...this.throws.filter((t) => !t.landed).map((t) => t.t0 + t.duration * 1000 - this.now()));
    this.setTimer(dur(wait + 200), () => { for (const t of this.throws) this.land(t); this.finish(); });
  }

  finish() {
    if (this.phase !== 'playing') return;
    this.ending = true;
    this.setTimer(dur(AFTER_MS), () => {
      const best = Math.max(0, ...this.scores.values());
      this.winnerIds = [...this.scores].filter(([, s]) => s === best).map(([id]) => id);
      for (const p of this.list) p.score = this.scores.get(p.id) ?? 0;
      this.phase = 'end';
      this.broadcast();
    });
  }

  onPlayerLeft() {
    this.maybeFinish();
  }

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:throw': return this.throwBall(player, payload);
      default: return false;
    }
  }

  // ---------- views ----------

  baseView() {
    const now = this.now();
    const inGame = (p) => this.balls.has(p.id);
    return {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: this.phase === 'playing' && !this.ending ? this.remaining : this.phase === 'countdown' ? this.remaining : null,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      ballsEach: S.BALLS,
      players: this.playersView().map((p) => ({
        ...p,
        playing: inGame(p),
        balls: this.balls.get(p.id) ?? 0,
        total: this.scores.get(p.id) ?? 0,
        shots: this.throws.filter((t) => t.by === p.id && t.landed).map((t) => t.points)
      })),
      // Balls in play (and ones that just dropped, so screens can finish their animation).
      // `age` instead of a timestamp, so screens don't depend on their own clocks.
      balls: this.throws
        .filter((t) => now - t.t0 < t.duration * 1000 + 2500)
        .map((t) => ({ id: t.id, by: t.by, aim: t.aim, power: t.power, spin: t.spin, age: now - t.t0, points: t.points, landed: t.landed })),
      ending: this.ending,
      winnerIds: this.winnerIds
    };
  }

  hostView() { return { ...this.baseView(), role: 'host' }; }

  playerView(p) {
    const v = this.baseView();
    v.role = 'player';
    v.me = {
      id: p.id, name: p.name, color: p.color, vip: this.vip === p,
      playing: this.balls.has(p.id),
      balls: this.balls.get(p.id) ?? 0,
      total: this.scores.get(p.id) ?? 0,
      reloadIn: Math.max(0, (this.nextAt.get(p.id) ?? 0) - this.now())
    };
    return v;
  }
}

module.exports = { Room, RELOAD_MS, PLAY_MS };
