'use strict';

// Mini Golf: five holes, everyone has a ball. Players take turns: on each hole everybody tees
// off first, then whoever is furthest from the cup plays next. Balls on the course can knock
// each other around (and even into the cup). Lowest total strokes wins.
//
// lobby → holeIntro → aiming ⇄ rolling … → holeEnd → (next hole) … → end

const { BaseRoom, shuffle, uid, dur } = require('../../room');
const { COURSES, courseView } = require('./courses');
const { BALL_R, CUP_R, MAX_TRAVEL, WALL_BOUNCE, simulate } = require('./physics');

const MIN_PLAYERS = 1;
const MAX_PLAYERS = 12;
const MAX_STROKES = 6; // not in after 6 shots → pick up and score 7
const PICKUP_SCORE = MAX_STROKES + 1;
const INTRO_MS = 4000;
const AIM_MS = 30000;
const AWAY_MS = 10000; // current player disconnected: wait this long, then pick their ball up
const REVEAL_MS = 700; // the TV holds the final aim briefly before the ball rolls
const ROLL_PAD_MS = 700;
const HOLE_END_MS = 8000;
const AIM_RELAY_MS = 50;

class Room extends BaseRoom {
  static GAME = 'golf';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.resetGame();
  }

  resetGame() {
    this.holeIndex = -1;
    this.card = new Map(); // id → [strokes per hole]
    this.status = new Map(); // id → { strokes, teed, done, holed, pickedUp }
    this.balls = new Map(); // id → { x, y } for balls on the course
    this.teeOrder = [];
    this.currentId = null;
    this.replay = null;
    this.rollResult = null;
    this.lastShot = null;
  }

  get course() { return COURSES[this.holeIndex] || null; }

  // ---------- flow ----------

  start() {
    if (!this.prepareStart()) return false;
    this.clearTimer();
    this.resetGame();
    for (const p of this.list) { p.score = 0; this.card.set(p.id, []); }
    this.teeOrder = shuffle(this.list.map((p) => p.id));
    this.beginHole(0);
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

  beginHole(index) {
    this.holeIndex = index;
    this.balls = new Map();
    this.status = new Map(this.list.map((p) => [p.id, { strokes: 0, teed: false, done: false, holed: false, pickedUp: false }]));
    if (index > 0) {
      // Honours: best score on the last hole tees off first.
      const last = (id) => this.card.get(id)?.[index - 1] ?? PICKUP_SCORE;
      this.teeOrder = this.teeOrder
        .map((id, i) => ({ id, i }))
        .sort((a, b) => last(a.id) - last(b.id) || a.i - b.i)
        .map((e) => e.id);
    }
    this.currentId = null;
    this.replay = null;
    this.lastShot = null;
    this.phase = 'holeIntro';
    this.setTimer(dur(INTRO_MS), () => this.nextTurn());
    this.broadcast();
  }

  distanceToCup(id) {
    const b = this.balls.get(id);
    const cup = this.course.hole;
    return b ? Math.hypot(b.x - cup.x, b.y - cup.y) : Infinity;
  }

  /** Everyone tees off first (in honour order), then whoever is furthest from the cup. */
  upNext() {
    const playing = this.teeOrder.filter((id) => this.players.has(id) && this.status.get(id) && !this.status.get(id).done);
    const toTee = playing.filter((id) => !this.status.get(id).teed);
    const onCourse = playing
      .filter((id) => this.status.get(id).teed)
      .sort((a, b) => this.distanceToCup(b) - this.distanceToCup(a));
    return [...toTee, ...onCourse];
  }

  nextTurn() {
    const [next] = this.upNext();
    if (!next) return this.endHole();
    this.currentId = next;
    this.lastAimAt = 0;
    this.phase = 'aiming';
    const player = this.players.get(next);
    this.setTimer(dur(player?.connected ? AIM_MS : AWAY_MS), () => this.turnTimedOut());
    this.broadcast();
  }

  turnTimedOut() {
    if (this.phase !== 'aiming') return;
    const id = this.currentId;
    const st = this.status.get(id);
    const player = this.players.get(id);
    if (!player?.connected) {
      // Gone: pick their ball up for this hole so the game doesn't stall.
      this.pickUp(id);
      this.lastShot = { id, kind: 'away' };
    } else {
      // Dawdled: a penalty stroke, and they're still up if they're furthest away.
      st.strokes += 1;
      this.lastShot = { id, kind: 'timeout' };
      if (st.strokes >= MAX_STROKES) this.pickUp(id);
    }
    this.nextTurn();
  }

  pickUp(id) {
    const st = this.status.get(id);
    if (!st) return;
    st.done = true;
    st.pickedUp = true;
    st.strokes = PICKUP_SCORE;
    this.balls.delete(id);
  }

  shoot(player, payload) {
    if (this.phase !== 'aiming' || player.id !== this.currentId) return { ok: false, error: 'It’s not your turn.' };
    const angle = Number(payload?.angle);
    const power = Number(payload?.power);
    if (!Number.isFinite(angle) || !Number.isFinite(power) || power <= 0 || power > 1) return { ok: false, error: 'Bad shot.' };
    this.clearTimer();
    const st = this.status.get(player.id);
    if (!st.teed) {
      st.teed = true;
      this.balls.set(player.id, { ...this.course.tee });
    }
    st.strokes += 1;
    const balls = [...this.balls].map(([id, b]) => ({ id, x: b.x, y: b.y }));
    const shot = { id: player.id, angle: Math.atan2(Math.sin(angle), Math.cos(angle)), power: Math.round(power * 1000) / 1000 };
    const result = simulate(this.course, balls, shot);
    this.rollResult = result;
    this.replay = {
      id: uid(),
      fps: result.fps,
      ids: result.ids,
      frames: result.frames,
      sunk: result.sunk,
      shot,
      startedAt: Date.now()
    };
    this.phase = 'rolling';
    const ms = REVEAL_MS + ((result.frames.length - 1) / result.fps) * 1000 + ROLL_PAD_MS;
    this.setTimer(dur(ms), () => this.afterRoll());
    this.broadcast();
    return { ok: true };
  }

  afterRoll() {
    const result = this.rollResult;
    this.rollResult = null;
    if (!result) return;
    const shooter = this.currentId;
    const sunk = [];
    for (const b of result.balls) {
      if (!this.balls.has(b.id)) continue;
      if (b.sunk) {
        const st = this.status.get(b.id);
        st.done = true;
        st.holed = true;
        this.balls.delete(b.id);
        sunk.push(b.id);
      } else {
        this.balls.set(b.id, { x: b.x, y: b.y });
      }
    }
    const st = this.status.get(shooter);
    let pickedUp = false;
    if (st && !st.done && st.strokes >= MAX_STROKES) { this.pickUp(shooter); pickedUp = true; }
    this.lastShot = { id: shooter, kind: 'shot', sunk, pickedUp, strokes: st?.strokes ?? 0 };
    this.nextTurn();
  }

  endHole() {
    this.clearTimer();
    this.currentId = null;
    for (const p of this.list) {
      const st = this.status.get(p.id);
      const card = this.card.get(p.id) || [];
      card[this.holeIndex] = st ? (st.holed ? st.strokes : PICKUP_SCORE) : PICKUP_SCORE;
      this.card.set(p.id, card);
      p.score = card.reduce((a, b) => a + (b || 0), 0);
    }
    this.phase = 'holeEnd';
    this.setTimer(dur(HOLE_END_MS), () => {
      if (this.holeIndex + 1 < COURSES.length) this.beginHole(this.holeIndex + 1);
      else this.endGame();
    });
    this.broadcast();
  }

  endGame() {
    this.clearTimer();
    this.phase = 'end';
    this.broadcast();
  }

  // ---------- connections ----------

  attach(player, socketId) {
    super.attach(player, socketId);
    // Back in time for their own turn: give them the full aiming time again.
    if (this.phase === 'aiming' && this.currentId === player.id) {
      this.setTimer(dur(AIM_MS), () => this.turnTimedOut());
      this.broadcast();
    }
  }

  onPlayerLeft(player) {
    if (this.phase === 'aiming' && this.currentId === player.id) {
      this.setTimer(dur(AWAY_MS), () => this.turnTimedOut());
    }
  }

  /** Live aim from the player whose turn it is, relayed so everyone can watch them line up. */
  relayAim(player, payload) {
    if (this.phase !== 'aiming' || player.id !== this.currentId) return false;
    const now = Date.now();
    if (now - (this.lastAimAt || 0) < AIM_RELAY_MS) return false;
    this.lastAimAt = now;
    const angle = Number(payload?.angle);
    const power = Number(payload?.power);
    if (!Number.isFinite(angle) || !Number.isFinite(power)) return false;
    const msg = { id: player.id, angle, power: Math.max(0, Math.min(1, power)) };
    if (this.hostSocketId) this.emit(this.hostSocketId, 'aim', msg);
    for (const p of this.players.values()) if (p.socketId && p !== player) this.emit(p.socketId, 'aim', msg);
    return true;
  }

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:shoot': return this.shoot(player, payload);
      case 'player:aim': return this.relayAim(player, payload);
      default: return false;
    }
  }

  // ---------- views ----------

  baseView() {
    const course = this.course;
    const pars = COURSES.map((c) => c.par);
    const balls = [...this.balls].map(([id, b]) => ({ id, x: b.x, y: b.y }));
    // The player about to tee off is shown standing on the tee.
    if (this.phase === 'aiming' && course && !this.balls.has(this.currentId)) {
      balls.push({ id: this.currentId, x: course.tee.x, y: course.tee.y });
    }
    const parSoFar = (n) => pars.slice(0, n).reduce((a, b) => a + b, 0);
    return {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: this.remaining,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      holes: COURSES.map((c) => ({ name: c.name, par: c.par })),
      holeNumber: this.holeIndex + 1,
      course: course ? courseView(course, this.holeIndex) : null,
      physics: { ballR: BALL_R, cupR: CUP_R, maxTravel: MAX_TRAVEL, wallBounce: WALL_BOUNCE, maxStrokes: MAX_STROKES },
      players: this.playersView().map((p) => {
        const st = this.status.get(p.id);
        const card = this.card.get(p.id) || [];
        const played = card.filter((s) => s != null).length;
        return {
          ...p,
          strokes: st?.strokes ?? 0,
          done: Boolean(st?.done),
          holed: Boolean(st?.holed),
          pickedUp: Boolean(st?.pickedUp),
          card,
          total: card.reduce((a, b) => a + (b || 0), 0),
          toPar: card.reduce((a, b) => a + (b || 0), 0) - parSoFar(played)
        };
      }),
      balls,
      currentId: this.phase === 'aiming' || this.phase === 'rolling' ? this.currentId : null,
      upNext: this.phase === 'aiming' || this.phase === 'rolling' ? this.upNext().filter((id) => id !== this.currentId) : [],
      replay: this.phase === 'rolling' && this.replay
        ? { ...this.replay, elapsed: Date.now() - this.replay.startedAt, startedAt: undefined }
        : null,
      lastShot: this.lastShot
    };
  }

  hostView() {
    return { ...this.baseView(), role: 'host' };
  }

  playerView(p) {
    const v = this.baseView();
    v.role = 'player';
    const st = this.status.get(p.id);
    v.me = {
      id: p.id, name: p.name, color: p.color, score: p.score, vip: this.vip === p,
      myTurn: this.phase === 'aiming' && this.currentId === p.id,
      strokes: st?.strokes ?? 0,
      done: Boolean(st?.done),
      holed: Boolean(st?.holed),
      pickedUp: Boolean(st?.pickedUp)
    };
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, MAX_STROKES, PICKUP_SCORE };
