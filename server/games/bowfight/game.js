'use strict';

// Bow Fight: Red vs Blue archers on a 2D side-view map with a mountain in the middle.
// Every turn each player picks, on their phone, either a move (up to 5 steps left or right) or a
// shot (angle + power, with the full arc shown). Teammates see each other's plans live as they
// set them; the other team and the TV don't. Once everyone has locked in (or time runs out),
// all the walking and all the arrows happen at once. A body hit does 25, a headshot 50, and an
// archer at 0 HP is out. The last team standing wins.
//
// lobby → planning ⇄ playing → … → end
// The terrain, physics and turn simulation live in public/bowfight/world.js (shared with the screens).

const crypto = require('crypto');
const { BaseRoom, shuffle, uid, dur } = require('../../room');
const W = require('../../../public/bowfight/world');

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 12;
const PLAN_MS = 45000;
const REVEAL_MS = 1200; // screens show everyone's plans before the turn plays
const AFTER_MS = 1200;
const MAX_STUCK = 80; // arrows left lying in the ground
const MAX_STUCK_PER_ARCHER = 8;
const TEAMS = {
  L: { key: 'L', name: 'Red', color: '#ff5d73' },
  R: { key: 'R', name: 'Blue', color: '#4cc9f0' }
};

class Room extends BaseRoom {
  static GAME = 'bowfight';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.resetGame();
  }

  resetGame() {
    this.turn = 0;
    this.seed = null;
    this.terrain = null;
    this.archers = new Map(); // id → { x, face, hp }
    this.plans = new Map(); // locked-in plans this turn
    this.drafts = new Map(); // live, not-yet-locked plans (teammates see them as they change)
    this.stuck = []; // arrows left in the ground or in archers: { x, y, a } | { on, dx, dy, a }
    this.replay = null;
    this.winner = null;
    this.stats = new Map();
  }

  statsFor(id) {
    if (!this.stats.has(id)) {
      this.stats.set(id, { shots: 0, hits: 0, headshots: 0, kills: 0, damage: 0, taken: 0, steps: 0, survived: 0 });
    }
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
    this.seed = crypto.randomInt(1, 2 ** 31);
    this.terrain = W.makeTerrain(this.seed);
    for (const team of W.TEAMS) {
      const ids = shuffle(this.list.filter((p) => p.team === team).map((p) => p.id));
      const spots = W.spawnSpots(team, ids.length);
      ids.forEach((id, i) => {
        this.archers.set(id, { x: spots[i], face: team === 'L' ? 1 : -1, hp: W.HP_MAX });
        this.statsFor(id);
      });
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
    this.plans = new Map();
    this.drafts = new Map();
    this.replay = null;
    this.phase = 'planning';
    this.setTimer(dur(PLAN_MS), () => this.playTurn());
    this.broadcast();
  }

  /** Players who plan this turn: in the game and still standing. */
  isAlive(player) {
    return (this.archers.get(player.id)?.hp ?? 0) > 0;
  }

  setPlan(player, payload) {
    if (this.phase !== 'planning') return { ok: false, error: 'Not now.' };
    if (!this.isAlive(player)) return { ok: false, error: 'You’re out this game.' };
    const plan = W.sanitizePlan(payload);
    if (!plan) return { ok: false, error: 'Pick a move or a shot first.' };
    this.plans.set(player.id, plan);
    this.drafts.delete(player.id);
    if (!this.checkAllReady()) this.broadcast(); // the state carries teammates' plans
    return { ok: true };
  }

  unsetPlan(player) {
    if (this.phase !== 'planning' || !this.plans.has(player.id)) return false;
    this.drafts.set(player.id, this.plans.get(player.id));
    this.plans.delete(player.id);
    this.broadcast();
    return true;
  }

  /**
   * A plan that's still being set (dragging the bow, tapping ◀ ▶). It only goes to the player's
   * teammates, as a small 'plans' event rather than a full state broadcast, since it changes
   * many times a second.
   */
  setDraft(player, payload) {
    if (this.phase !== 'planning' || !this.isAlive(player) || this.plans.has(player.id)) return false;
    const plan = payload && !payload.clear ? W.sanitizePlan(payload) : null;
    if (plan) this.drafts.set(player.id, plan);
    else this.drafts.delete(player.id); // cleared, or a bow that isn't pulled back yet
    this.relayPlans(player);
    return true;
  }

  relayPlans(player) {
    for (const q of this.list) {
      if (q !== player && q.team === player.team && q.socketId) {
        this.emit(q.socketId, 'plans', { turn: this.turn, plans: this.teamPlansFor(q) });
      }
    }
  }

  /** What `player` sees of their teammates' plans this turn: locked ones, else what they're setting. */
  teamPlansFor(player) {
    if (this.phase !== 'planning') return [];
    const out = [];
    for (const q of this.list) {
      if (q === player || q.team !== player.team) continue;
      const locked = this.plans.get(q.id);
      const draft = this.drafts.get(q.id);
      if (locked) out.push({ id: q.id, ...locked, locked: true });
      else if (draft) out.push({ id: q.id, ...draft, locked: false });
    }
    return out;
  }

  /** Everyone still connected and standing has locked in → play the turn now. */
  checkAllReady() {
    if (this.phase !== 'planning') return false;
    const planners = this.connected.filter((p) => this.isAlive(p));
    if (planners.length === 0 || planners.some((p) => !this.plans.has(p.id))) return false;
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
    const archers = [...this.archers].filter(([, a]) => a.hp > 0).map(([id, a]) => ({
      id, team: this.players.get(id)?.team, x: a.x, face: a.face, hp: a.hp
    }));
    const result = W.simulate(this.terrain, archers, this.plans);

    for (const a of result.archers) Object.assign(this.archers.get(a.id), { x: a.x, face: a.face, hp: a.hp });
    for (const [id, plan] of this.plans) if (plan.shoot) this.statsFor(id).shots += 1;
    for (const a of result.archers) this.statsFor(a.id).steps += a.steps;
    for (const hit of result.hits) {
      const by = this.statsFor(hit.by);
      by.hits += 1;
      by.damage += hit.dmg;
      if (hit.part === 'head') by.headshots += 1;
      this.statsFor(hit.who).taken += hit.dmg;
    }
    for (const d of result.deaths) this.statsFor(d.by).kills += 1;
    for (const a of result.archers) if (a.alive) this.statsFor(a.id).survived = this.turn;

    // Arrows stay where they landed (the oldest ground ones go first).
    for (const s of result.stuck) this.stuck.push({ ...s, turn: this.turn });
    const ground = this.stuck.filter((s) => !s.on);
    if (ground.length > MAX_STUCK) {
      const drop = new Set(ground.slice(0, ground.length - MAX_STUCK));
      this.stuck = this.stuck.filter((s) => !drop.has(s));
    }
    for (const id of this.archers.keys()) {
      const mine = this.stuck.filter((s) => s.on === id);
      if (mine.length > MAX_STUCK_PER_ARCHER) {
        const drop = new Set(mine.slice(0, mine.length - MAX_STUCK_PER_ARCHER));
        this.stuck = this.stuck.filter((s) => !drop.has(s));
      }
    }

    this.replay = {
      id: uid(),
      turn: this.turn,
      reveal: REVEAL_MS,
      // How things stood before the turn, and what everyone locked in.
      start: archers.map((a) => ({ id: a.id, x: a.x, face: a.face, hp: a.hp })),
      plans: [...this.plans].filter(([id]) => this.archers.get(id)).map(([id, plan]) => ({ id, ...plan })),
      fps: result.fps,
      duration: result.duration,
      walks: result.walks,
      arrows: result.arrows,
      hits: result.hits,
      deaths: result.deaths
    };
    this.phase = 'playing';
    const winner = W.winnerOf([...this.archers].map(([id, a]) => ({ team: this.players.get(id)?.team, hp: a.hp })));
    const ms = REVEAL_MS + result.duration * 1000 + AFTER_MS;
    this.setTimer(dur(ms), () => (winner ? this.endGame(winner) : this.beginPlanning()));
    this.broadcast();
  }

  endGame(winner) {
    this.clearTimer();
    this.winner = winner;
    this.phase = 'end';
    for (const p of this.list) if (p.team === winner) p.score += 1;
    this.broadcast();
  }

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:team': return this.setTeam(player, payload?.team);
      case 'player:plan': return this.setPlan(player, payload);
      case 'player:unplan': return this.unsetPlan(player);
      case 'player:draft': return this.setDraft(player, payload);
      // Everything a phone needs about its team's plans, e.g. after reconnecting.
      case 'player:plans': return { ok: true, turn: this.turn, plans: this.teamPlansFor(player) };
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
      seed: this.seed,
      players: this.playersView().map((p) => {
        const pl = this.players.get(p.id);
        const a = this.archers.get(p.id);
        return {
          ...p,
          team: pl.team,
          inGame: Boolean(a),
          x: a ? a.x : null,
          face: a ? a.face : 1,
          hp: a ? a.hp : 0,
          locked: this.phase === 'planning' && this.plans.has(p.id),
          stats: this.stats.get(p.id) ?? null
        };
      }),
      stuck: this.stuck,
      replay: this.phase === 'playing' ? this.replay : null,
      winner: this.winner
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
      inGame: this.archers.has(p.id),
      alive: this.isAlive(p),
      locked: this.phase === 'planning' && this.plans.has(p.id),
      plan: this.phase === 'planning' ? this.plans.get(p.id) ?? null : null
    };
    // Teammates see each other's plans (locked or still being set); the other team and the TV don't.
    v.teamPlans = this.teamPlansFor(p);
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, TEAMS };
