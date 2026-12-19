'use strict';

// Ping Pong: 1 v 1, live. Swing your phone to hit the ball. The TV shows the table from above;
// each phone shows the ball coming at its player. With one player, they play the CPU.
//
// lobby → playing (serve → flight → … → point → serve …) → end
//
// The ball's flight: it leaves one end at t0 and reaches the other end `dur` ms later, moving
// sideways from x0 to x1 (-1 … 1 across the table). The receiver has to swing in a window
// around that moment:
//   - how early or late they swing aims the return (early → one side, late → the other),
//   - how hard they swing sets its speed (a faster ball is harder to time),
//   - swinging before the window is "too early": your paddle is locked for a moment (so
//     flailing doesn't work), and not swinging at all lets the ball go past (point lost).

const { BaseRoom, dur } = require('../../room');

const MIN_PLAYERS = 1; // alone: vs the CPU
const MAX_PLAYERS = 2;
const WIN_AT = 7; // first to 7, win by 2
const EARLY = 380; // ms before the ball arrives that a swing still hits
const LATE = 260; // ms after
const EARLY_LOCK = 600; // ms your paddle is locked after swinging before the ball is there
const SERVE_MS = 1300; // a serve's flight
const SLOW = 1500; // flight at the softest return…
const FAST = 650; // …and the hardest
const FASTEST = 520; // rallies speed up, but never past this
const SPEEDUP = 0.025; // each hit in a rally makes the ball this much quicker
const POINT_PAUSE = 1600;
const AUTO_SERVE = 10000; // the server gets this long to swing, then it goes anyway
const CPU_SERVE = 1300;
const SWING_COOLDOWN = 350;
const MAX_POWER = 2;
const SIDES = ['A', 'B'];
const CPU_ID = 'cpu';

const other = (s) => (s === 'A' ? 'B' : 'A');
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

class Room extends BaseRoom {
  static GAME = 'pingpong';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit, opts = {}) {
    super(code, emit);
    this.now = opts.now || (() => Date.now()); // tests can drive the clock
    this.rand = opts.rand || Math.random;
    this.resetGame();
  }

  resetGame() {
    clearTimeout(this.cpuTimer);
    this.sides = { A: null, B: null }; // player id, or CPU_ID
    this.score = { A: 0, B: 0 };
    this.server = 'A';
    this.servesLeft = 2;
    this.rally = null; // { state: 'serve' | 'flight' | 'point', … }
    this.lockedUntil = new Map(); // side → time its next swing counts from
    this.winner = null;
    this.stats = { A: { hits: 0, best: 0 }, B: { hits: 0, best: 0 } };
  }

  destroy() {
    super.destroy();
    clearTimeout(this.cpuTimer);
  }

  get vsCpu() { return this.sides.B === CPU_ID; }
  sideOf(player) { return SIDES.find((s) => this.sides[s] === player.id) ?? null; }
  nameOf(side) {
    const id = this.sides[side];
    if (id === CPU_ID) return 'CPU';
    return this.players.get(id)?.name ?? '???';
  }

  // ---------- flow ----------

  start() {
    if (!this.prepareStart()) return false;
    this.clearTimer();
    this.resetGame();
    const [a, b] = this.list;
    this.sides = { A: a.id, B: b ? b.id : CPU_ID };
    this.server = 'A';
    this.servesLeft = 2;
    this.phase = 'playing';
    this.beginServe();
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

  beginServe() {
    clearTimeout(this.cpuTimer);
    this.rally = { state: 'serve', by: this.server, hits: 0, message: this.rally?.message ?? null };
    if (this.sides[this.server] === CPU_ID) this.cpuTimer = setTimeout(() => this.serve(), dur(CPU_SERVE));
    else this.setTimer(dur(AUTO_SERVE), () => this.serve(1));
    this.broadcast();
  }

  /** Put the ball in play from the server's end. */
  serve(power = 1) {
    if (this.phase !== 'playing' || this.rally?.state !== 'serve') return false;
    const from = this.rally.by;
    const x0 = (this.rand() - 0.5) * 0.6;
    const x1 = (this.rand() - 0.5) * 1.2;
    this.launch(from, x0, x1, Math.round(SERVE_MS / clamp(0.8 + power * 0.2, 0.9, 1.2)), { serve: true, power });
    return true;
  }

  /** The ball leaves `from`'s end. */
  launch(from, x0, x1, ms, hit) {
    this.clearTimer();
    clearTimeout(this.cpuTimer);
    const hits = (this.rally?.state === 'flight' ? this.rally.hits : 0) + 1;
    this.rally = { state: 'flight', from, to: other(from), t0: this.now(), dur: ms, x0, x1, hits, hit, message: null };
    const st = this.stats[from];
    st.hits += 1;
    st.best = Math.max(st.best, hits);
    if (this.sides[this.rally.to] === CPU_ID) this.planCpu();
    // Nobody hits it back → it goes past the receiver.
    this.setTimer(dur(ms + LATE), () => this.pointTo(from, this.vsCpu && this.rally.to === 'B' ? 'The CPU missed!' : `${this.nameOf(other(from))} missed it!`));
    this.broadcast();
  }

  /** A swing from a phone (or the CPU). */
  swing(side, rawPower) {
    if (this.phase !== 'playing' || !side) return { ok: false };
    const now = this.now();
    if (now < (this.lockedUntil.get(side) ?? -Infinity)) return { ok: true, result: 'locked' };
    this.lockedUntil.set(side, now + SWING_COOLDOWN);
    const p = clamp(Number(rawPower) || 1, 0.2, MAX_POWER);
    const r = this.rally;
    if (r?.state === 'serve') {
      if (r.by !== side) return { ok: true, result: 'wait' };
      this.serve(p);
      return { ok: true, result: 'serve' };
    }
    if (r?.state !== 'flight' || r.to !== side) return { ok: true, result: 'wait' };

    const arrive = r.t0 + r.dur;
    const dt = now - arrive; // negative = early
    if (dt < -EARLY) {
      // Too early: the paddle is locked for a moment, so swinging over and over doesn't work.
      this.lockedUntil.set(side, now + EARLY_LOCK);
      return { ok: true, result: 'early', dt };
    }
    if (dt > LATE) return { ok: true, result: 'late', dt }; // already past (the miss timer settles it)

    // Hit! Timing aims it: early → left, late → right (from the hitter's point of view),
    // with a little wobble. Power sets the speed.
    const timing = dt < 0 ? dt / EARLY : dt / LATE; // -1 … 1
    const x0 = r.x1;
    const x1 = clamp(timing * 0.9 + (this.rand() - 0.5) * 0.3, -1, 1) * (side === 'A' ? 1 : -1);
    const speed = clamp((p - 0.3) / 1.2, 0, 1);
    const ms = Math.max(FASTEST, Math.round((SLOW - (SLOW - FAST) * speed) * (1 - SPEEDUP * Math.min(r.hits, 12))));
    const label = Math.abs(timing) < 0.35 ? 'perfect' : timing < 0 ? 'early' : 'late';
    this.launch(side, x0, x1, ms, { power: Math.round(p * 100) / 100, timing: label });
    return { ok: true, result: 'hit', timing: label, dt };
  }

  /** The CPU swings near the right moment, and misses now and then (more on fast balls). */
  planCpu() {
    const r = this.rally;
    const fast = clamp((FAST + 200 - r.dur) / 400, 0, 1);
    const miss = this.rand() < 0.12 + 0.25 * fast;
    if (miss) return; // it just doesn't get there
    const when = r.dur - 120 + this.rand() * 200;
    const power = 0.7 + this.rand() * 0.6;
    this.cpuTimer = setTimeout(() => this.swing('B', power), dur(Math.max(0, when)));
  }

  pointTo(side, message) {
    if (this.phase !== 'playing') return;
    this.clearTimer();
    clearTimeout(this.cpuTimer);
    this.score[side] += 1;
    const { A, B } = this.score;
    const lead = Math.abs(A - B);
    this.rally = { state: 'point', winner: side, message, hits: this.rally?.hits ?? 0 };
    if (Math.max(A, B) >= WIN_AT && lead >= 2) {
      this.winner = side;
      this.broadcast();
      this.setTimer(dur(POINT_PAUSE), () => { this.phase = 'end'; this.broadcast(); });
      return;
    }
    // Serve changes every 2 points (every point at deuce).
    this.servesLeft -= 1;
    const deuce = A >= WIN_AT - 1 && B >= WIN_AT - 1;
    if (this.servesLeft <= 0 || deuce) { this.server = other(this.server); this.servesLeft = 2; }
    this.broadcast();
    this.setTimer(dur(POINT_PAUSE), () => this.beginServe());
  }

  onPlayerLeft() { this.broadcast(); }

  // ---------- actions ----------

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:swing': return this.swing(this.sideOf(player), payload?.p);
      default: return false;
    }
  }

  // ---------- views ----------

  baseView() {
    const r = this.rally;
    const now = this.now();
    let rally = null;
    if (r) {
      rally = { state: r.state, hits: r.hits, message: r.message ?? null };
      if (r.state === 'serve') rally.by = r.by;
      if (r.state === 'flight') Object.assign(rally, { from: r.from, to: r.to, dur: r.dur, age: now - r.t0, x0: r.x0, x1: r.x1, hit: r.hit });
      if (r.state === 'point') rally.winner = r.winner;
    }
    const side = (s) => {
      const id = this.sides[s];
      const p = id && id !== CPU_ID ? this.players.get(id) : null;
      return id ? { id, name: this.nameOf(s), color: p?.color ?? '#b8b8d1', cpu: id === CPU_ID, connected: id === CPU_ID || Boolean(p?.connected) } : null;
    };
    return {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: null,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      players: this.playersView(),
      winAt: WIN_AT,
      window: { early: EARLY, late: LATE },
      sides: { A: side('A'), B: side('B') },
      score: this.score,
      server: this.server,
      rally,
      winner: this.winner,
      stats: this.stats
    };
  }

  hostView() { return { ...this.baseView(), role: 'host' }; }

  playerView(p) {
    const v = this.baseView();
    v.role = 'player';
    v.me = { id: p.id, name: p.name, color: p.color, vip: this.vip === p, side: this.sideOf(p) };
    return v;
  }
}

module.exports = { Room, WIN_AT, EARLY, LATE, EARLY_LOCK, CPU_ID };
