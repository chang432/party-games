'use strict';

// Fishing: everyone fishes the same sea at once. Each round, hooks line up at the surface, then
// all drop together and sink on their own. Players steer theirs left and right from their phone.
// The first fish a hook touches bites, and the line reels straight back up, keeping anything
// else it touches on the way. Smaller fish are rarer and worth more, and the deeper you go,
// the rarer they get. Sharks bite through the line (the hook and its catch are lost), and
// jellyfish sting the hook still for a second. A starfish gives a shield that takes one hit,
// and a treasure chest on the sea floor is worth CHEST_POINTS. Most points after the last round wins.
//
// lobby → cast (line up) → fishing → results → cast … → end
// `cast` and `fishing` are one running sea: the server steps it TICK_MS at a time and sends the
// hooks out as small 'tick' events; the fish themselves are worked out on each screen from the seed.

const crypto = require('crypto');
const { BaseRoom, uid, dur } = require('../../room');
const S = require('../../../public/fishing/sea');

const MIN_PLAYERS = 1;
const MAX_PLAYERS = 12;
const ROUND_OPTIONS = [1, 3, 5];
const DEFAULT_ROUNDS = 3;
const TICK_MS = 50;
const RESULTS_MS = 6500;
const round3 = (t) => Math.round(t * 1000) / 1000;

class Room extends BaseRoom {
  static GAME = 'fishing';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.settings = { rounds: DEFAULT_ROUNDS };
    this.loop = null;
    this.manual = false; // tests step the sea by hand
    this.resetGame();
  }

  resetGame() {
    this.stopLoop();
    this.round = 0;
    this.seed = null;
    this.fish = [];
    this.critters = [];
    this.taken = new Set();
    this.hooks = new Map(); // playerId → hook (see sea.js)
    this.caught = []; // this round: [{ fid, tier, by, t, lostT? }]
    this.pickups = []; // this round's starfish and treasure picked up: [{ cid, kind: 'star' | 'chest', by, t }]
    this.t = 0; // sea time this round, in seconds
    this.totals = new Map(); // playerId → { points, fish, tiers: [n per tier], best }
    this.lastRound = null;
  }

  destroy() {
    super.destroy();
    this.stopLoop();
  }

  totalsFor(id) {
    if (!this.totals.has(id)) this.totals.set(id, { points: 0, fish: 0, tiers: S.TIERS.map(() => 0), best: -1 });
    return this.totals.get(id);
  }

  updateSettings(settings) {
    if (this.phase !== 'lobby') return false;
    const rounds = Number(settings?.rounds);
    if (!ROUND_OPTIONS.includes(rounds)) return false;
    this.settings.rounds = rounds;
    this.broadcast();
    return true;
  }

  // ---------- flow ----------

  start() {
    if (!this.prepareStart()) return false;
    this.clearTimer();
    this.resetGame();
    for (const p of this.list) this.totalsFor(p.id);
    this.startRound();
    return true;
  }

  startRound() {
    this.clearTimer();
    this.round += 1;
    this.seed = crypto.randomInt(1, 2 ** 31 - 1);
    this.fish = S.makeFish(this.seed);
    this.critters = S.makeCritters(this.seed);
    this.taken = new Set();
    this.caught = [];
    this.pickups = [];
    this.t = 0;
    this.lastRound = null;
    this.hooks = new Map();
    const fishers = this.list.filter((p) => this.totals.has(p.id));
    fishers.forEach((p, i) => {
      p.steer = 0;
      this.hooks.set(p.id, S.newHook(p.id, S.startX(i, fishers.length)));
    });
    this.phase = 'cast';
    this.startLoop();
    this.broadcast();
  }

  startLoop() {
    this.stopLoop();
    if (this.manual) return;
    let last = Date.now();
    this.loop = setInterval(() => {
      const now = Date.now();
      // Follow the real clock (screens draw the fish from it), but never jump more than a moment.
      this.step(Math.min(0.25, Math.max(0, (now - last) / 1000)));
      last = now;
    }, TICK_MS);
  }

  stopLoop() {
    if (this.loop) clearInterval(this.loop);
    this.loop = null;
  }

  /** Moves the sea on by dt seconds, then tells every screen where the hooks are. */
  step(dt) {
    if (this.phase !== 'cast' && this.phase !== 'fishing') return;
    const hooks = [...this.hooks.values()];
    for (const k of hooks) k.steer = this.players.get(k.id)?.steer || 0;
    const events = [];
    const caught = S.step(this.fish, hooks, this.taken, this.t, dt, this.critters, events);
    this.t += dt;
    for (const c of caught) {
      const tier = this.fish[c.fid].tier;
      this.caught.push({ fid: c.fid, tier, by: c.by, t: round3(c.t) });
      const tot = this.totalsFor(c.by);
      tot.points += S.TIERS[tier].points;
      tot.fish += 1;
      tot.tiers[tier] += 1;
      tot.best = Math.max(tot.best, tier);
    }
    for (const e of events) {
      if (e.type === 'star' || e.type === 'chest') this.pickups.push({ cid: e.cid, kind: e.type, by: e.by, t: round3(e.t) });
      if (e.type === 'chest') this.totalsFor(e.by).points += S.CHEST_POINTS;
      if (e.type !== 'snap') continue; // stings and shields show in the hooks' ticks
      // A shark took the line: everything on it is gone, points and all.
      const tot = this.totalsFor(e.by);
      if (e.chest) tot.points -= S.CHEST_POINTS;
      for (const fid of e.lost) {
        const tier = this.fish[fid].tier;
        tot.points -= S.TIERS[tier].points;
        tot.fish -= 1;
        tot.tiers[tier] -= 1;
        const c = this.caught.find((q) => q.fid === fid);
        if (c) c.lostT = round3(e.t);
      }
      tot.best = tot.tiers.reduce((b, n, i) => (n > 0 ? i : b), -1);
    }
    const allUp = hooks.every(S.done);
    if (this.phase === 'cast' && this.t >= S.CAST_S) {
      this.phase = 'fishing';
      this.broadcast();
    } else if (caught.length || events.length) this.broadcast(); // catches and snaps change the scores; screens need them now
    this.sendTick();
    if (this.phase === 'fishing' && (allUp || this.t >= S.CAST_S + S.ROUND_MAX_S)) this.endRound();
  }

  tickPayload() {
    return {
      round: this.round,
      t: Math.round(this.t * 1000) / 1000,
      hooks: [...this.hooks.values()].map((k) => [k.id, Math.round(k.x * 10) / 10, Math.round(k.y * 10) / 10, k.state, Math.round(k.castX), S.stunned(k, this.t) ? 1 : 0, k.shield ? 1 : 0])
    };
  }

  sendTick() {
    const msg = this.tickPayload();
    if (this.hostSocketId) this.emit(this.hostSocketId, 'tick', msg);
    for (const p of this.players.values()) if (p.socketId) this.emit(p.socketId, 'tick', msg);
  }

  endRound() {
    this.stopLoop();
    for (const p of this.list) p.steer = 0;
    this.lastRound = [...this.hooks.values()].map((k) => ({
      id: k.id,
      fish: k.catches.map((fid) => this.fish[fid].tier),
      points: S.pointsFor(this.fish, k.catches) + (k.chest ? S.CHEST_POINTS : 0),
      treasure: k.chest,
      bottomed: k.bottomed,
      snapped: k.snapped
    }));
    this.phase = 'results';
    const last = this.round >= this.settings.rounds;
    this.setTimer(dur(RESULTS_MS), () => (last ? this.endGame() : this.startRound()));
    this.broadcast();
  }

  endGame() {
    this.clearTimer();
    this.stopLoop();
    this.phase = 'end';
    const best = Math.max(0, ...[...this.totals.values()].map((t) => t.points));
    if (best > 0) for (const [id, t] of this.totals) if (t.points === best && this.players.has(id)) this.players.get(id).score += 1;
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

  onPlayerLeft(player) {
    player.steer = 0;
  }

  /** dir: -1 (left), 0 (let go) or 1 (right). Works while lining up and all the way down and up. */
  setSteer(player, payload) {
    const dir = Number(payload?.dir);
    if (![-1, 0, 1].includes(dir)) return false;
    player.steer = dir;
    return this.hooks.has(player.id) && (this.phase === 'cast' || this.phase === 'fishing');
  }

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:steer': return this.setSteer(player, payload);
      default: return false;
    }
  }

  // ---------- views ----------

  baseView() {
    const live = this.phase === 'cast' || this.phase === 'fishing';
    return {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: this.remaining,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      settings: this.settings,
      roundOptions: ROUND_OPTIONS,
      canStart: this.connected.length >= this.minPlayers,
      round: this.round,
      rounds: this.settings.rounds,
      seed: this.seed,
      castS: S.CAST_S,
      tick: live || this.phase === 'results' ? this.tickPayload() : null,
      caught: this.phase === 'lobby' || this.phase === 'end' ? [] : this.caught,
      pickups: this.phase === 'lobby' || this.phase === 'end' ? [] : this.pickups,
      lastRound: this.phase === 'results' || this.phase === 'end' ? this.lastRound : null,
      lastRoundOfGame: this.round >= this.settings.rounds,
      players: this.playersView().map((p) => {
        const tot = this.totals.get(p.id);
        return { ...p, inGame: Boolean(tot), points: tot?.points ?? 0, fish: tot?.fish ?? 0, tiers: tot?.tiers ?? null, best: tot?.best ?? -1 };
      })
    };
  }

  hostView() {
    return { ...this.baseView(), role: 'host' };
  }

  playerView(p) {
    const v = this.baseView();
    v.role = 'player';
    v.me = { id: p.id, name: p.name, color: p.color, score: p.score, vip: this.vip === p, inGame: this.totals.has(p.id) };
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, ROUND_OPTIONS, TICK_MS };
