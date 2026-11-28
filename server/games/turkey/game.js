'use strict';

// Turkey Hunt: a pixelated first-person chase. One random player is the (very fast) turkey;
// everyone else is a pilgrim with a blunderbuss. Pilgrims win by landing 3 hits on the
// turkey; the turkey wins by surviving until the clock runs out.
//
// Phones simulate their own movement (with the shared world rules) and report positions;
// the server checks every move against speed limits and walls, decides every shot, and
// streams position snapshots to everyone.
//
// lobby → countdown (roles revealed) → playing (pilgrims held for a head start) → end

const { BaseRoom, shuffle, pick, dur } = require('../../room');
const World = require('../../../public/turkey/world.js');

const { RULES } = World;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 12;
const DURATION_OPTIONS = [60, 90, 120];
const DEFAULT_DURATION = 90;
const COUNTDOWN_MS = 5000;
const HEAD_START_MS = 3000;
const SNAPSHOT_MS = 66; // ~15 updates a second
const GOBBLE_EVERY_MS = 15000; // the turkey gives itself away now and then
const INVULNERABLE_MS = 800; // after a hit, so one volley can't do all the damage
const TURKEY_AWAY_MS = 15000;
const HISTORY_MS = 400; // turkey positions kept for lag-forgiving hit checks
const REWIND_MS = 150;

class Room extends BaseRoom {
  static GAME = 'turkey';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.settings = { duration: DEFAULT_DURATION };
    this.snapTimer = null;
    this.gobbleTimer = null;
    this.awayTimer = null;
    this.resetGame();
  }

  resetGame() {
    this.stopLoops();
    this.turkeyId = null;
    this.hp = RULES.turkeyHp;
    this.history = [];
    this.boostsLeft = RULES.boosts;
    this.boostUntil = 0;
    this.lastHitAt = 0;
    this.headStartUntil = 0;
    this.result = null;
  }

  stopLoops() {
    clearInterval(this.snapTimer);
    clearInterval(this.gobbleTimer);
    clearTimeout(this.awayTimer);
    this.snapTimer = this.gobbleTimer = this.awayTimer = null;
  }

  destroy() {
    super.destroy();
    this.stopLoops();
  }

  get turkey() { return this.players.get(this.turkeyId) || null; }
  roleOf(p) { return p.id === this.turkeyId ? 'turkey' : 'pilgrim'; }
  speedOf(p) {
    if (this.roleOf(p) !== 'turkey') return RULES.pilgrimSpeed;
    // A little grace after a boost ends, for moves still in flight.
    return RULES.turkeySpeed * (Date.now() < this.boostUntil + 300 ? RULES.boostMultiplier : 1);
  }
  get boosting() { return Date.now() < this.boostUntil; }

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
    // Whoever has been the turkey least often gets a turn (random among ties).
    const fewest = Math.min(...this.list.map((p) => p.timesTurkey));
    const turkey = pick(this.list.filter((p) => p.timesTurkey === fewest));
    this.turkeyId = turkey.id;
    turkey.timesTurkey += 1;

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
    const [tx, ty] = pick(World.TURKEY_SPAWNS);
    Object.assign(turkey, { x: tx, y: ty, a: openWay(tx, ty) });
    shuffle(this.list.filter((p) => p !== turkey)).forEach((p, i) => {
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
    this.setTimer(dur(this.settings.duration * 1000), () => this.endGame('turkey'));
    this.gobbleTimer = setInterval(() => this.gobble(), dur(GOBBLE_EVERY_MS));
    this.broadcast();
  }

  endGame(winner, killerId = null) {
    if (this.phase === 'end') return;
    this.clearTimer();
    this.stopLoops();
    this.phase = 'end';
    this.result = { winner, killerId };
    if (winner === 'turkey' && this.turkey) this.turkey.score += 3;
    if (winner === 'pilgrims') {
      for (const p of this.list) if (p.id !== this.turkeyId) p.score += p.id === killerId ? 2 : 1;
    }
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

  // ---------- live play ----------

  frozen(p) {
    if (this.phase !== 'playing') return true;
    return this.roleOf(p) === 'pilgrim' && Date.now() < this.headStartUntil;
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
    if (p.id === this.turkeyId) {
      this.history.push({ t: now, x: p.x, y: p.y });
      while (this.history.length && now - this.history[0].t > HISTORY_MS) this.history.shift();
    }
    return true;
  }

  /** Where the turkey was `ms` ago (for shots aimed at what the shooter saw). */
  turkeyAt(msAgo) {
    const t = Date.now() - msAgo;
    let best = this.turkey;
    for (const h of this.history) if (h.t <= t) best = h;
    return best;
  }

  shoot(p, payload) {
    if (this.roleOf(p) !== 'pilgrim') return { ok: false, error: 'Turkeys can’t shoot!' };
    if (this.frozen(p)) return { ok: false, error: 'Not yet!' };
    const now = Date.now();
    if (now - p.lastFireAt < RULES.fireCooldownMs) return { ok: false, error: 'Reloading…' };
    const a = Number(payload?.a);
    if (!Number.isFinite(a)) return { ok: false };
    p.lastFireAt = now;
    p.a = World.normAngle(a);

    const wall = World.castRay(p.x, p.y, p.a, RULES.shotRange);
    const turkey = this.turkey;
    let hitAt = null;
    if (turkey) {
      for (const at of [turkey, this.turkeyAt(REWIND_MS)]) {
        const t = World.rayHitsCircle(p.x, p.y, p.a, at.x, at.y, RULES.hitRadius);
        if (t != null && t < wall.dist && (hitAt == null || t < hitAt)) hitAt = t;
      }
    }
    const reach = hitAt ?? wall.dist;
    const shot = {
      by: p.id,
      from: [p.x, p.y],
      to: [p.x + Math.cos(p.a) * reach, p.y + Math.sin(p.a) * reach],
      hit: hitAt != null
    };
    const damaging = shot.hit && now - this.lastHitAt >= INVULNERABLE_MS;
    if (damaging) {
      this.hp -= 1;
      this.lastHitAt = now;
      p.hits += 1;
    }
    this.emitAll('shot', { ...shot, damage: damaging, hp: this.hp });
    if (damaging && this.hp <= 0) this.endGame('pilgrims', p.id);
    else if (damaging) this.broadcast();
    return { ok: true, hit: shot.hit, damage: damaging };
  }

  /** The turkey spends one of its speed boosts. */
  boost(p) {
    if (this.roleOf(p) !== 'turkey') return { ok: false, error: 'Only the turkey can boost!' };
    if (this.phase !== 'playing') return { ok: false, error: 'Not yet!' };
    if (this.boosting) return { ok: false, error: 'Already boosting!' };
    if (this.boostsLeft <= 0) return { ok: false, error: 'No boosts left!' };
    this.boostsLeft -= 1;
    this.boostUntil = Date.now() + RULES.boostMs;
    this.emitAll('boost', { left: this.boostsLeft, ms: RULES.boostMs });
    this.broadcast();
    return { ok: true, left: this.boostsLeft, ms: RULES.boostMs };
  }

  gobble() {
    const t = this.turkey;
    if (this.phase !== 'playing' || !t) return;
    this.emitAll('gobble', { x: t.x, y: t.y });
  }

  emitAll(event, payload) {
    if (this.hostSocketId) this.emit(this.hostSocketId, event, payload);
    for (const p of this.players.values()) if (p.socketId) this.emit(p.socketId, event, payload);
  }

  /** Is any pilgrim close enough, with a clear line, to see the turkey? (For the TV.) */
  turkeySpotted() {
    const t = this.turkey;
    if (!t) return false;
    return this.list.some((p) => p.id !== t.id && p.connected
      && Math.hypot(p.x - t.x, p.y - t.y) <= RULES.seeRange
      && World.lineOfSight(p.x, p.y, t.x, t.y));
  }

  sendSnapshot() {
    const all = this.list.map((p) => [p.id, +p.x.toFixed(2), +p.y.toFixed(2), +p.a.toFixed(2)]);
    const spotted = this.turkeySpotted();
    // The TV only shows the turkey while a pilgrim can see it (everyone in the room watches the TV).
    if (this.hostSocketId) {
      this.emit(this.hostSocketId, 'snap', { p: spotted ? all : all.filter((e) => e[0] !== this.turkeyId), spotted });
    }
    for (const p of this.players.values()) if (p.socketId) this.emit(p.socketId, 'snap', { p: all, spotted });
  }

  onPlayerLeft(player) {
    if (player.id === this.turkeyId && this.phase === 'playing') {
      clearTimeout(this.awayTimer);
      this.awayTimer = setTimeout(() => {
        if (!this.turkey?.connected && this.phase === 'playing') this.endGame(null);
      }, dur(TURKEY_AWAY_MS));
    }
  }

  attach(player, socketId) {
    super.attach(player, socketId);
    if (player.id === this.turkeyId) clearTimeout(this.awayTimer);
  }

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:move': return this.movePlayer(player, payload);
      case 'player:shoot': return this.shoot(player, payload);
      case 'player:boost': return this.boost(player);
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
      turkeyId: this.phase === 'lobby' ? null : this.turkeyId,
      hp: this.hp,
      boostsLeft: this.boostsLeft,
      boosting: this.boosting ? this.boostUntil - Date.now() : 0,
      headStart: this.phase === 'playing' ? Math.max(0, this.headStartUntil - Date.now()) : live ? dur(HEAD_START_MS) : 0,
      gobbleEvery: dur(GOBBLE_EVERY_MS),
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
    v.me = {
      id: p.id, name: p.name, color: p.color, score: p.score, vip: this.vip === p,
      role: this.phase === 'lobby' ? null : this.roleOf(p),
      x: p.x, y: p.y, a: p.a, hits: p.hits || 0
    };
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, DURATION_OPTIONS, HEAD_START_MS, INVULNERABLE_MS };
