'use strict';

// Turkey Hunt: a pixelated first-person chase. Two players are (very fast) turkeys (one with
// 2–3 players); everyone else is a pilgrim with a slow-loading blunderbuss. Pilgrims win by
// bagging every turkey (3 hits each); the turkeys win if any of them survives the clock.
// Turkeys can boost and jump (shots pass under a jumping turkey). The turkeys' locations are
// hidden: the TV only shows pilgrims, except for one GOBBLE a third of the way through the
// round, when every turkey still alive gives away where it is for a few seconds.
//
// Phones simulate their own movement (with the shared world rules) and report positions;
// the server checks every move against speed limits and walls, decides every shot, and
// streams position snapshots.
//
// lobby → countdown (roles revealed) → playing (pilgrims held for a head start) → end

const { BaseRoom, shuffle, pick, dur } = require('../../room');
const World = require('../../../public/turkey/world.js');

const { RULES } = World;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 14;
const DURATION_OPTIONS = [60, 90, 120];
const DEFAULT_DURATION = 90;
const COUNTDOWN_MS = 5000;
const HEAD_START_MS = 3000;
const SNAPSHOT_MS = 66; // ~15 updates a second
const INVULNERABLE_MS = 800; // after a hit, so one volley can't do all the damage
const TURKEY_AWAY_MS = 15000;
const HISTORY_MS = 400; // turkey positions kept for lag-forgiving hit checks
const REWIND_MS = 150;
const GOBBLE_SHOW_MS = 3500; // how long the one gobble shows where the turkeys are

/** Two turkeys once there are enough pilgrims to hunt them; one in small games. */
const turkeyCount = (players) => (players >= 4 ? 2 : 1);

class Room extends BaseRoom {
  static GAME = 'turkey';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.settings = { duration: DEFAULT_DURATION };
    this.snapTimer = null;
    this.gobbleTimer = null;
    this.turkeys = new Map();
    this.resetGame();
  }

  resetGame() {
    this.stopLoops();
    this.turkeys = new Map(); // id → { hp, alive, fled, boostsLeft, boostUntil, jumpAt, lastHitAt, history, awayTimer }
    this.kills = []; // { turkeyId, by }
    this.headStartUntil = 0;
    this.gobbleAt = 0; // when the one gobble happens (0 = not scheduled / already done)
    this.result = null;
  }

  stopLoops() {
    clearInterval(this.snapTimer);
    clearTimeout(this.gobbleTimer);
    this.snapTimer = this.gobbleTimer = null;
    for (const t of this.turkeys?.values() ?? []) clearTimeout(t.awayTimer);
  }

  destroy() {
    super.destroy();
    this.stopLoops();
  }

  isTurkey(p) { return this.turkeys.has(p.id); }
  roleOf(p) { return this.isTurkey(p) ? 'turkey' : 'pilgrim'; }
  turkeyState(p) { return this.turkeys.get(p.id) || null; }
  get aliveTurkeys() { return [...this.turkeys].filter(([, t]) => t.alive).map(([id]) => this.players.get(id)).filter(Boolean); }

  speedOf(p) {
    const t = this.turkeyState(p);
    if (!t) return RULES.pilgrimSpeed;
    // A little grace after a boost ends, for moves still in flight.
    return RULES.turkeySpeed * (Date.now() < t.boostUntil + 300 ? RULES.boostMultiplier : 1);
  }

  /** Was this turkey in the air at time `at`? */
  airborne(t, at = Date.now()) {
    return at >= t.jumpAt && at - t.jumpAt < RULES.jumpMs;
  }

  join(name, token) {
    const res = super.join(name, token);
    if (res.player && res.player.timesTurkey == null) {
      Object.assign(res.player, { timesTurkey: 0, hits: 0, x: 0, y: 0, a: 0, lastMoveAt: 0, lastFireAt: 0 });
    }
    return res;
  }

  updateSettings(settings) {
    if (this.phase !== 'lobby') return false;
    const duration = Number(settings?.duration);
    if (!DURATION_OPTIONS.includes(duration)) return false;
    this.settings.duration = duration;
    this.broadcast();
    return true;
  }

  // ---------- flow ----------

  start() {
    if (!this.prepareStart()) return false;
    this.clearTimer();
    this.resetGame();
    // Whoever has been a turkey least often gets a turn (random among ties).
    const chosen = shuffle(this.list)
      .sort((a, b) => a.timesTurkey - b.timesTurkey)
      .slice(0, turkeyCount(this.list.length));
    for (const p of chosen) {
      p.timesTurkey += 1;
      this.turkeys.set(p.id, {
        hp: RULES.turkeyHp, alive: true, fled: false, boostsLeft: RULES.boosts, boostUntil: 0,
        jumpAt: -Infinity, lastHitAt: 0, history: [], awayTimer: null
      });
    }

    // Everyone starts facing the most open direction rather than a wall.
    const openWay = (x, y) => {
      let best = 0;
      let bestDist = -1;
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const d = World.castRay(x, y, a, 30).dist;
        if (d > bestDist) { bestDist = d; best = a; }
      }
      return World.normAngle(best);
    };
    const turkeySpots = shuffle(World.TURKEY_SPAWNS);
    chosen.forEach((p, i) => {
      const [x, y] = turkeySpots[i % turkeySpots.length];
      Object.assign(p, { x, y, a: openWay(x, y) });
    });
    shuffle(this.list.filter((p) => !this.isTurkey(p))).forEach((p, i) => {
      const [x, y] = World.PILGRIM_SPAWNS[i % World.PILGRIM_SPAWNS.length];
      Object.assign(p, { x, y, a: openWay(x, y) });
    });
    for (const p of this.list) { p.hits = 0; p.lastMoveAt = Date.now(); p.lastFireAt = 0; }

    this.phase = 'countdown';
    this.setTimer(dur(COUNTDOWN_MS), () => this.beginHunt());
    this.snapTimer = setInterval(() => this.sendSnapshot(), SNAPSHOT_MS);
    this.broadcast();
    return true;
  }

  beginHunt() {
    this.phase = 'playing';
    this.headStartUntil = Date.now() + dur(HEAD_START_MS);
    for (const p of this.list) p.lastMoveAt = Date.now();
    this.setTimer(dur(this.settings.duration * 1000), () => this.endGame('turkeys'));
    const gobbleIn = dur((this.settings.duration * 1000) / 3);
    this.gobbleAt = Date.now() + gobbleIn;
    this.gobbleTimer = setTimeout(() => this.gobble(), gobbleIn);
    this.broadcast();
  }

  /** A third of the way in, every turkey still alive gobbles: the one time they're revealed. */
  gobble() {
    this.gobbleAt = 0;
    if (this.phase !== 'playing') return;
    const spots = this.aliveTurkeys.map((p) => ({ id: p.id, x: +p.x.toFixed(2), y: +p.y.toFixed(2) }));
    this.emitAll('gobble', { spots, ms: GOBBLE_SHOW_MS });
    this.broadcast();
  }

  /** winner: 'turkeys' | 'pilgrims' | null (the turkeys left). */
  endGame(winner) {
    if (this.phase === 'end') return;
    this.clearTimer();
    this.stopLoops();
    this.phase = 'end';
    this.result = { winner, kills: this.kills };
    for (const p of this.list) {
      const t = this.turkeyState(p);
      if (winner === 'turkeys' && t) p.score += t.alive ? 3 : 1;
      if (winner === 'pilgrims' && !t) p.score += 1;
    }
    this.broadcast();
  }

  /** Every turkey down (or gone)? Then the hunt is over. */
  checkHuntOver() {
    if (this.phase !== 'playing' || this.aliveTurkeys.length > 0) return;
    this.endGame(this.kills.length ? 'pilgrims' : null);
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

  // ---------- live play ----------

  frozen(p) {
    if (this.phase !== 'playing') return true;
    const t = this.turkeyState(p);
    if (t) return !t.alive;
    return Date.now() < this.headStartUntil;
  }

  /** A phone reports where it moved to. Accept it if it's physically possible, else correct it. */
  movePlayer(p, payload) {
    const x = Number(payload?.x);
    const y = Number(payload?.y);
    const a = Number(payload?.a);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(a)) return false;
    if (this.phase !== 'countdown' && this.phase !== 'playing') return false;
    p.a = World.normAngle(a);
    const now = Date.now();
    const dt = Math.min(1000, Math.max(16, now - p.lastMoveAt));
    p.lastMoveAt = now;
    if (this.frozen(p)) {
      if (Math.hypot(x - p.x, y - p.y) > 0.05) this.emit(p.socketId, 'fix', { x: p.x, y: p.y });
      return true;
    }
    let dx = x - p.x;
    let dy = y - p.y;
    const dist = Math.hypot(dx, dy);
    const allowed = this.speedOf(p) * (dt / 1000) * 1.35 + 0.15; // slack for network jitter
    if (dist > allowed) { dx *= allowed / dist; dy *= allowed / dist; }
    [p.x, p.y] = World.move(p.x, p.y, dx, dy);
    if (Math.hypot(p.x - x, p.y - y) > 0.3) this.emit(p.socketId, 'fix', { x: p.x, y: p.y });
    const t = this.turkeyState(p);
    if (t) {
      t.history.push({ t: now, x: p.x, y: p.y });
      while (t.history.length && now - t.history[0].t > HISTORY_MS) t.history.shift();
    }
    return true;
  }

  /** Where a turkey was `ms` ago (for shots aimed at what the shooter saw). */
  turkeyAt(p, msAgo) {
    const t = this.turkeyState(p);
    const when = Date.now() - msAgo;
    let best = { t: Date.now(), x: p.x, y: p.y };
    for (const h of t.history) if (h.t <= when) best = h;
    return best;
  }

  shoot(p, payload) {
    if (this.isTurkey(p)) return { ok: false, error: 'Turkeys can’t shoot!' };
    if (this.frozen(p)) return { ok: false, error: 'Not yet!' };
    const now = Date.now();
    if (now - p.lastFireAt < RULES.fireCooldownMs) return { ok: false, error: 'Reloading…' };
    const a = Number(payload?.a);
    if (!Number.isFinite(a)) return { ok: false };
    p.lastFireAt = now;
    p.a = World.normAngle(a);

    const wall = World.castRay(p.x, p.y, p.a, RULES.shotRange);
    // Nearest turkey in the line of fire. A turkey in the air (now, or when the shooter saw it)
    // lets the shot pass underneath.
    let target = null;
    let hitAt = Infinity;
    let dodged = false;
    for (const turkey of this.aliveTurkeys) {
      const t = this.turkeyState(turkey);
      for (const [pos, when] of [[{ x: turkey.x, y: turkey.y }, now], [this.turkeyAt(turkey, REWIND_MS), now - REWIND_MS]]) {
        const d = World.rayHitsCircle(p.x, p.y, p.a, pos.x, pos.y, RULES.hitRadius);
        if (d == null || d >= wall.dist) continue;
        if (this.airborne(t, now) || this.airborne(t, when)) { dodged = true; continue; }
        if (d < hitAt) { hitAt = d; target = turkey; }
      }
    }
    const t = target && this.turkeyState(target);
    const damage = Boolean(t && now - t.lastHitAt >= INVULNERABLE_MS);
    if (damage) {
      t.hp -= 1;
      t.lastHitAt = now;
      p.hits += 1;
      if (t.hp <= 0) {
        t.alive = false;
        this.kills.push({ turkeyId: target.id, by: p.id });
        p.score += 2;
      }
    }
    // Phones get the full shot (for effects); the TV only learns that someone fired and whether
    // it hit, never where, so it can't give a turkey away.
    const msg = { by: p.id, hit: Boolean(target), damage, dodged: dodged && !target, turkeyId: damage ? target.id : null, hp: t ? t.hp : null, killed: Boolean(t && !t.alive) };
    if (this.hostSocketId) this.emit(this.hostSocketId, 'shot', { ...msg, from: [p.x, p.y] });
    for (const q of this.players.values()) if (q.socketId) this.emit(q.socketId, 'shot', msg);
    if (damage) { this.broadcast(); this.checkHuntOver(); }
    return { ok: true, hit: Boolean(target), damage, dodged: msg.dodged, killed: msg.killed };
  }

  /** A turkey spends one of its speed boosts. */
  boost(p) {
    const t = this.turkeyState(p);
    if (!t) return { ok: false, error: 'Only turkeys can boost!' };
    if (this.frozen(p)) return { ok: false, error: 'Not now!' };
    if (Date.now() < t.boostUntil) return { ok: false, error: 'Already boosting!' };
    if (t.boostsLeft <= 0) return { ok: false, error: 'No boosts left!' };
    t.boostsLeft -= 1;
    t.boostUntil = Date.now() + RULES.boostMs;
    this.emitAll('boost', { ms: RULES.boostMs });
    this.broadcast();
    return { ok: true, left: t.boostsLeft, ms: RULES.boostMs };
  }

  /** A turkey hops: shots pass underneath while it's in the air. */
  jump(p) {
    const t = this.turkeyState(p);
    if (!t) return { ok: false, error: 'Only turkeys can jump!' };
    if (this.frozen(p)) return { ok: false, error: 'Not now!' };
    const now = Date.now();
    if (now - t.jumpAt < RULES.jumpCooldownMs) return { ok: false, error: 'Catch your breath!' };
    t.jumpAt = now;
    // Only phones need this (to draw the hop); the TV never sees turkeys.
    for (const q of this.players.values()) if (q.socketId && q !== p) this.emit(q.socketId, 'jump', { id: p.id });
    return { ok: true };
  }

  emitAll(event, payload) {
    if (this.hostSocketId) this.emit(this.hostSocketId, event, payload);
    for (const p of this.players.values()) if (p.socketId) this.emit(p.socketId, event, payload);
  }

  sendSnapshot() {
    // Bagged turkeys leave the field.
    const onField = this.list.filter((p) => !this.isTurkey(p) || this.turkeyState(p).alive);
    const all = onField.map((p) => [p.id, +p.x.toFixed(2), +p.y.toFixed(2), +p.a.toFixed(2)]);
    // The TV never shows turkeys: everyone in the room can see it.
    if (this.hostSocketId) this.emit(this.hostSocketId, 'snap', { p: all.filter((e) => !this.turkeys.has(e[0])) });
    for (const p of this.players.values()) if (p.socketId) this.emit(p.socketId, 'snap', { p: all });
  }

  onPlayerLeft(player) {
    const t = this.turkeyState(player);
    if (!t || !t.alive || this.phase !== 'playing') return;
    clearTimeout(t.awayTimer);
    t.awayTimer = setTimeout(() => {
      if (player.connected || this.phase !== 'playing' || !t.alive) return;
      t.alive = false; // flew the coop
      t.fled = true;
      this.broadcast();
      this.checkHuntOver();
    }, dur(TURKEY_AWAY_MS));
  }

  attach(player, socketId) {
    super.attach(player, socketId);
    const t = this.turkeyState(player);
    if (t) clearTimeout(t.awayTimer);
  }

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:move': return this.movePlayer(player, payload);
      case 'player:shoot': return this.shoot(player, payload);
      case 'player:boost': return this.boost(player);
      case 'player:jump': return this.jump(player);
      default: return false;
    }
  }

  // ---------- views ----------

  baseView() {
    const live = this.phase === 'countdown' || this.phase === 'playing';
    return {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: this.remaining,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      settings: this.settings,
      durationOptions: DURATION_OPTIONS,
      rules: RULES,
      // Health and boosts only, never positions.
      turkeys: this.phase === 'lobby' ? [] : [...this.turkeys].map(([id, t]) => ({ id, hp: t.hp, alive: t.alive, fled: t.fled, boostsLeft: t.boostsLeft })),
      headStart: this.phase === 'playing' ? Math.max(0, this.headStartUntil - Date.now()) : live ? dur(HEAD_START_MS) : 0,
      gobbleIn: this.phase === 'playing' && this.gobbleAt ? Math.max(0, this.gobbleAt - Date.now()) : null,
      result: this.result,
      players: this.playersView().map((p) => {
        const full = this.players.get(p.id);
        return { ...p, role: this.phase === 'lobby' ? null : this.roleOf(full), hits: full.hits || 0, timesTurkey: full.timesTurkey || 0 };
      })
    };
  }

  hostView() {
    return { ...this.baseView(), role: 'host' };
  }

  playerView(p) {
    const v = this.baseView();
    v.role = 'player';
    const t = this.turkeyState(p);
    v.me = {
      id: p.id, name: p.name, color: p.color, score: p.score, vip: this.vip === p,
      role: this.phase === 'lobby' ? null : this.roleOf(p),
      x: p.x, y: p.y, a: p.a, hits: p.hits || 0,
      alive: t ? t.alive : true,
      boostsLeft: t ? t.boostsLeft : 0,
      boosting: t && Date.now() < t.boostUntil ? t.boostUntil - Date.now() : 0
    };
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, DURATION_OPTIONS, HEAD_START_MS, INVULNERABLE_MS, turkeyCount };
