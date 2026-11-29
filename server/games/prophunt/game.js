'use strict';

// Prop Hunt: a 3D first-person hide-and-seek. The room splits in two: props disguise themselves
// as furniture (20 kinds, from a mug to a couch) and hide among ~85 identical decoys, then the
// hunters come in with a limited supply of bullets. Hitting a player draws blood; hitting a
// decoy just splinters it and wastes the bullet. Props can turn into whatever they're looking at
// and drop a fake copy of themselves. Hunters win by finding every prop; props win if anyone is
// still hidden at the buzzer, or the hunters run dry.
//
// Phones simulate their own movement (the shared world rules) and report positions; the server
// checks every move, decides every shot, and streams position snapshots.
//
// lobby → countdown (roles) → hide (hunters blindfolded) → hunt → end

const crypto = require('crypto');
const { BaseRoom, shuffle, pick, dur } = require('../../room');
const World = require('../../../public/prophunt/world.js');

const { RULES, PROP_BY_ID } = World;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 12;
const HUNT_OPTIONS = [120, 180, 240];
const HIDE_OPTIONS = [20, 30, 45];
const COUNTDOWN_MS = 4000;
const SNAPSHOT_MS = 66; // ~15 a second
const AWAY_MS = 15000; // a disconnected prop is out after this long
const HISTORY_MS = 400;
const REWIND_MS = 150; // shots also test where a prop was this long ago (what the hunter saw)
const PROP_INDEX = Object.fromEntries(World.PROPS.map((p, i) => [p.id, i]));
// Everyone starts as a random prop (anything but the two huge ones, which barely fit indoors).
const START_PROPS = World.PROPS.map((p) => p.id).filter((id) => id !== 'car' && id !== 'sofa');

/** Half the room hunts (rounded down), the rest hide. */
const hunterCount = (players) => Math.max(1, Math.floor(players / 2));

const r2 = (n) => Math.round(n * 100) / 100;

class Room extends BaseRoom {
  static GAME = 'prophunt';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.settings = { hunt: 180, hide: 30 };
    this.snapTimer = null;
    this.hunters = new Set();
    this.resetGame();
  }

  resetGame() {
    this.stopLoops();
    this.hunters = new Set();
    this.drops = []; // decoys dropped by props: { id, prop, x, y, z, yaw, by }
    this.dropSeq = 0;
    if (!this.layout) this.useLayout(0);
    this.kills = []; // { victim, by, prop }
    this.result = null;
  }

  stopLoops() {
    clearInterval(this.snapTimer);
    this.snapTimer = null;
    for (const p of this.players.values()) clearTimeout(p.awayTimer);
  }

  destroy() {
    super.destroy();
    this.stopLoops();
  }

  /** Use a shuffled furniture layout (seed 0 = the map as designed) and tell every screen. */
  useLayout(seed) {
    this.layout = World.makeLayout(seed);
    this.packedLayout = World.packLayout(this.layout);
    this.solids = this.drops?.length ? [...this.layout.solids, ...this.drops.map((d) => World.propAABB(d.prop, d.x, d.y, d.z, d.yaw))] : this.layout.solids;
    this.emitAll('layout', this.packedLayout);
  }

  isHunter(p) { return this.hunters.has(p.id); }
  roleOf(p) { return this.isHunter(p) ? 'hunter' : 'prop'; }
  get propPlayers() { return this.list.filter((p) => !this.isHunter(p)); }
  get aliveProps() { return this.propPlayers.filter((p) => p.alive); }
  get live() { return ['countdown', 'hide', 'hunt'].includes(this.phase); }
  bodyOf(p) { return this.isHunter(p) ? World.HUNTER_BODY : World.propBody(p.prop); }
  maxHp(propId) { return PROP_BY_ID[propId]?.hp ?? 3; }

  join(name, token) {
    const res = super.join(name, token);
    if (res.player && res.player.timesHunter == null) {
      Object.assign(res.player, {
        timesHunter: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, prop: 'crate', propYaw: 0, hp: 3, alive: true,
        fled: false, ammo: 0, kills: 0, shots: 0, decoysLeft: 0, lastMoveAt: 0, lastFireAt: 0, lastMorphAt: 0,
        history: [], awayTimer: null
      });
    }
    return res;
  }

  updateSettings(settings) {
    if (this.phase !== 'lobby') return false;
    const hunt = Number(settings?.hunt ?? this.settings.hunt);
    const hide = Number(settings?.hide ?? this.settings.hide);
    if (!HUNT_OPTIONS.includes(hunt) || !HIDE_OPTIONS.includes(hide)) return false;
    this.settings = { hunt, hide };
    this.broadcast();
    return true;
  }

  // ---------- flow ----------

  start() {
    if (!this.prepareStart()) return false;
    this.clearTimer();
    this.resetGame();
    // Whoever has hunted least often hunts this time (random among ties).
    const chosen = shuffle(this.list).sort((a, b) => a.timesHunter - b.timesHunter).slice(0, hunterCount(this.list.length));
    for (const p of chosen) { this.hunters.add(p.id); p.timesHunter += 1; }
    this.useLayout(1 + crypto.randomInt(2 ** 31 - 2)); // a fresh furniture layout every round

    const hunterSpots = shuffle(World.HUNTER_SPAWNS);
    const propSpots = shuffle(World.PROP_SPAWNS);
    let hi = 0;
    let pi = 0;
    for (const p of shuffle(this.list)) {
      const hunter = this.isHunter(p);
      const [x, y, z] = hunter ? hunterSpots[hi++ % hunterSpots.length] : propSpots[pi++ % propSpots.length];
      Object.assign(p, {
        x, y, z, yaw: hunter ? Math.PI / 4 : 0, pitch: 0, alive: true, fled: false, kills: 0, shots: 0,
        prop: hunter ? null : pick(START_PROPS), propYaw: 0, ammo: hunter ? RULES.ammo : 0,
        decoysLeft: hunter ? 0 : RULES.decoys, switchesLeft: hunter ? 0 : RULES.switches, hideSwapsLeft: hunter ? 0 : RULES.hideSwaps, lastMoveAt: Date.now(), lastFireAt: 0, lastMorphAt: 0, history: []
      });
      if (!hunter) {
        p.hp = this.maxHp(p.prop);
        const spot = World.freeSpotNear(p.x, p.y, p.z, this.bodyOf(p), this.solids);
        if (spot) Object.assign(p, spot);
      }
    }

    this.phase = 'countdown';
    this.setTimer(dur(COUNTDOWN_MS), () => this.beginHide());
    this.snapTimer = setInterval(() => this.sendSnapshot(), SNAPSHOT_MS);
    this.broadcast();
    return true;
  }

  beginHide() {
    this.phase = 'hide';
    for (const p of this.list) p.lastMoveAt = Date.now();
    this.setTimer(dur(this.settings.hide * 1000), () => this.beginHunt());
    this.broadcast();
  }

  beginHunt() {
    this.phase = 'hunt';
    for (const p of this.list) p.lastMoveAt = Date.now();
    this.setTimer(dur(this.settings.hunt * 1000), () => this.endGame('props'));
    this.broadcast();
    this.checkOver();
  }

  /** winner: 'props' | 'hunters' | null (everyone left). */
  endGame(winner, reason = null) {
    if (this.phase === 'end') return;
    this.clearTimer();
    this.stopLoops();
    this.phase = 'end';
    this.result = { winner, reason, kills: this.kills };
    for (const p of this.list) {
      const hunter = this.isHunter(p);
      if (!hunter && p.alive) p.score += 3;
      if ((winner === 'props' && !hunter) || (winner === 'hunters' && hunter)) p.score += 1;
    }
    this.broadcast();
  }

  checkOver() {
    if (this.phase !== 'hide' && this.phase !== 'hunt') return;
    if (this.aliveProps.length === 0) return this.endGame(this.kills.length ? 'hunters' : null, this.kills.length ? 'found' : 'left');
    if (this.phase !== 'hunt') return;
    const hunters = this.list.filter((p) => this.isHunter(p) && !p.fled);
    if (hunters.length === 0) return this.endGame('props', 'left');
    if (hunters.every((p) => p.ammo <= 0)) this.endGame('props', 'ammo');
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

  /** Can this player move right now? Props hide while hunters are blindfolded. */
  canMove(p) {
    if (!p.alive) return false;
    if (this.phase === 'hunt') return true;
    return this.phase === 'hide' && !this.isHunter(p);
  }

  speedOf(p) {
    return this.isHunter(p) ? RULES.hunterSpeed : RULES.propSpeed * (PROP_BY_ID[p.prop]?.speed ?? 1);
  }

  fix(p) {
    if (p.socketId) this.emit(p.socketId, 'fix', { x: p.x, y: p.y, z: p.z });
  }

  /** A phone reports where it moved to. Accept it if it's physically possible, else correct it. */
  movePlayer(p, m) {
    const x = Number(m?.x);
    const y = Number(m?.y);
    const z = Number(m?.z);
    const yaw = Number(m?.yaw);
    const pitch = Number(m?.pitch);
    if (![x, y, z, yaw, pitch].every(Number.isFinite) || !this.live) return false;
    p.yaw = World.normAngle(yaw);
    p.pitch = Math.max(-1.45, Math.min(1.45, pitch));
    if (!this.isHunter(p) && Number.isFinite(Number(m?.ry))) p.propYaw = World.normAngle(Number(m.ry));
    const now = Date.now();
    const dt = Math.min(1000, Math.max(16, now - p.lastMoveAt)) / 1000;
    p.lastMoveAt = now;
    if (!this.canMove(p)) {
      if (Math.hypot(x - p.x, z - p.z) > 0.05 || Math.abs(y - p.y) > 0.05) this.fix(p);
      return true;
    }
    let dx = x - p.x;
    let dz = z - p.z;
    const flat = Math.hypot(dx, dz);
    const allowed = this.speedOf(p) * dt * 1.35 + 0.2; // slack for network jitter
    if (flat > allowed) { dx *= allowed / flat; dz *= allowed / flat; }
    const maxRise = RULES.jumpSpeed * dt * 1.4 + RULES.stepHeight + 0.2;
    const maxFall = 20 * dt + 0.5;
    const ny = Math.max(p.y - maxFall, Math.min(p.y + maxRise, y));
    const nx = p.x + dx;
    const nz = p.z + dz;
    const ok = World.inBounds(nx, ny, nz) && this.pathClear(p, nx, ny, nz);
    if (ok) { p.x = nx; p.y = ny; p.z = nz; }
    if (!ok || Math.hypot(p.x - x, p.z - z) > 0.3 || Math.abs(p.y - y) > 0.4) this.fix(p);
    if (!this.isHunter(p)) {
      p.history.push({ t: now, x: p.x, y: p.y, z: p.z, yaw: p.propYaw });
      while (p.history.length && now - p.history[0].t > HISTORY_MS) p.history.shift();
    }
    return true;
  }

  /** Can this body get from where it is to (x, y, z) without passing through anything? */
  pathClear(p, x, y, z) {
    const body = this.bodyOf(p);
    const steps = Math.max(1, Math.ceil(Math.hypot(x - p.x, z - p.z) / 0.15));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      // Mid-path, allow the higher of the two heights (stepping up a stair or landing on a box).
      const py = i === steps ? y : Math.max(p.y, y);
      if (World.collides(p.x + (x - p.x) * t, py, p.z + (z - p.z) * t, body, this.solids)) return false;
    }
    return true;
  }

  /** Where a prop was `ms` ago. */
  propAt(p, msAgo) {
    const when = Date.now() - msAgo;
    let best = { x: p.x, y: p.y, z: p.z, yaw: p.propYaw };
    for (const h of p.history) if (h.t <= when) best = h;
    return best;
  }

  get allDecoys() { return this.drops.length ? [...this.layout.decoys, ...this.drops] : this.layout.decoys; }

  shoot(p, m) {
    if (!this.isHunter(p)) return { ok: false, error: 'Props can’t shoot!' };
    if (this.phase !== 'hunt') return { ok: false, error: 'Not yet!' };
    const now = Date.now();
    if (now - p.lastFireAt < RULES.fireCooldownMs) return { ok: false, error: 'Too fast!' };
    if (p.ammo <= 0) return { ok: false, error: 'Out of ammo!' };
    const yaw = Number(m?.yaw);
    const pitch = Number(m?.pitch);
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return { ok: false };
    p.lastFireAt = now;
    p.ammo -= 1;
    p.shots += 1;
    p.yaw = World.normAngle(yaw);
    p.pitch = Math.max(-1.45, Math.min(1.45, pitch));

    const o = [p.x, p.y + RULES.eyeHeight, p.z];
    const d = World.lookDir(p.yaw, p.pitch);
    const wall = World.rayMap(o, d, RULES.shotRange);
    let best = { dist: wall.dist, kind: wall.mat ? 'wall' : 'miss', mat: wall.mat };
    const decoy = World.rayDecoys(o, d, this.allDecoys, best.dist);
    if (decoy) best = { dist: decoy.dist, kind: 'decoy', decoyId: decoy.decoy.id };
    let victim = null;
    for (const q of this.aliveProps) {
      for (const pos of [{ x: q.x, y: q.y, z: q.z, yaw: q.propYaw }, this.propAt(q, REWIND_MS)]) {
        const t = World.rayProp(o, d, q.prop, pos.x, pos.y, pos.z, pos.yaw, best.dist);
        if (t != null && t < best.dist) { best = { dist: t, kind: 'blood' }; victim = q; }
      }
    }
    let killed = false;
    if (victim) {
      victim.hp -= 1;
      if (victim.hp <= 0) {
        victim.alive = false;
        killed = true;
        p.kills += 1;
        p.score += 3;
        p.ammo += RULES.killAmmo;
        this.kills.push({ victim: victim.id, by: p.id, prop: victim.prop });
      }
    }
    const at = o.map((v, i) => r2(v + d[i] * Math.min(best.dist, RULES.shotRange)));
    const msg = {
      by: p.id, from: o.map(r2), to: at, kind: best.kind, mat: best.mat || null, decoyId: best.decoyId || null,
      victim: victim ? victim.id : null, hp: victim ? Math.max(0, victim.hp) : null, killed
    };
    this.emitAll('shot', msg);
    if (victim || p.ammo <= 0) this.broadcast();
    this.checkOver();
    return { ok: true, kind: best.kind, killed, ammo: p.ammo };
  }

  /** Turn into another prop: any from the catalogue while hiding, or (any time) one you're looking at. */
  morph(p, m) {
    if (this.isHunter(p)) return { ok: false, error: 'Hunters can’t disguise!' };
    if (!p.alive || (this.phase !== 'hide' && this.phase !== 'hunt')) return { ok: false, error: 'Not now!' };
    let propId = null;
    let yaw = p.propYaw;
    if (m?.decoy != null) {
      const dc = this.allDecoys.find((d) => d.id === m.decoy);
      if (!dc) return { ok: false, error: 'Nothing there.' };
      const near = Math.hypot(dc.x - p.x, dc.z - p.z) <= RULES.morphRange && Math.abs(dc.y - p.y) <= 4;
      if (!near) return { ok: false, error: 'Too far away!' };
      propId = dc.prop;
      yaw = dc.yaw;
    } else if (this.phase === 'hide' && PROP_BY_ID[m?.prop]) {
      propId = m.prop;
    } else {
      return { ok: false, error: 'Point at a prop to become it.' };
    }
    const now = Date.now();
    const hunting = this.phase === 'hunt';
    if (hunting && !(p.switchesLeft > 0)) return { ok: false, error: 'No switches left this round!' };
    if (!hunting && !(p.hideSwapsLeft > 0)) return { ok: false, error: 'No swaps left until the hunt starts!' };
    if (hunting && now - p.lastMorphAt < RULES.morphCooldownMs) return { ok: false, error: 'Power recharging…' };
    const body = World.propBody(propId);
    const spot = World.freeSpotNear(p.x, p.y, p.z, body, this.solids);
    if (!spot) return { ok: false, error: 'No room to become that here!' };
    const frac = p.hp / this.maxHp(p.prop);
    p.prop = propId;
    p.propYaw = World.normAngle(yaw);
    p.hp = Math.max(1, Math.ceil(frac * this.maxHp(propId) - 1e-9));
    if (hunting) { p.lastMorphAt = now; p.switchesLeft -= 1; } else p.hideSwapsLeft -= 1;
    Object.assign(p, spot);
    p.history = [];
    this.broadcast();
    return { ok: true, prop: propId, yaw: p.propYaw, x: p.x, y: p.y, z: p.z, switchesLeft: p.switchesLeft, hideSwapsLeft: p.hideSwapsLeft };
  }

  /** A prop leaves a perfect copy of itself behind (a decoy that doesn't bleed). */
  dropDecoy(p) {
    if (this.isHunter(p)) return { ok: false, error: 'Only props can do that!' };
    if (!p.alive || (this.phase !== 'hide' && this.phase !== 'hunt')) return { ok: false, error: 'Not now!' };
    if (p.decoysLeft <= 0) return { ok: false, error: 'No decoys left!' };
    const size = PROP_BY_ID[p.prop].size;
    const [hx, hz] = World.turnedHalf(size, p.propYaw);
    const me = this.bodyOf(p);
    const reach = me.r + Math.max(hx, hz) + 0.12;
    // In front of you if there's room, else beside or behind.
    for (const turn of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
      const [fx, , fz] = World.lookDir(p.yaw + turn, 0);
      const x = p.x + fx * reach;
      const z = p.z + fz * reach;
      const box = World.propAABB(p.prop, x, p.y, z, p.propYaw);
      const fits = World.inBounds(x, p.y, z)
        && !World.collides(x, p.y, z, { r: Math.max(hx, hz) - 0.01, h: size[1] }, this.solids)
        && World.highestTop(x, z, 0.05, p.y - 0.05, p.y + 0.05, this.solids) > -Infinity;
      if (!fits) continue;
      // Don't drop it on top of anyone.
      const blocked = this.list.some((q) => q.alive && q !== p
        && q.x > box.min[0] - 0.3 && q.x < box.max[0] + 0.3 && q.z > box.min[2] - 0.3 && q.z < box.max[2] + 0.3
        && Math.abs(q.y - p.y) < 1.5);
      if (blocked) continue;
      const drop = { id: `x${++this.dropSeq}`, prop: p.prop, x: r2(x), y: r2(p.y), z: r2(z), yaw: r2(p.propYaw), by: p.id };
      this.drops.push(drop);
      this.solids = [...this.layout.solids, ...this.drops.map((d) => World.propAABB(d.prop, d.x, d.y, d.z, d.yaw))];
      p.decoysLeft -= 1;
      this.broadcast();
      return { ok: true, left: p.decoysLeft };
    }
    return { ok: false, error: 'No room for a decoy here.' };
  }

  emitAll(event, payload) {
    if (this.hostSocketId) this.emit(this.hostSocketId, event, payload);
    for (const p of this.players.values()) if (p.socketId) this.emit(p.socketId, event, payload);
  }

  sendSnapshot() {
    const entry = (p) => [p.id, r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), r2(p.pitch), this.isHunter(p) ? -1 : PROP_INDEX[p.prop], r2(p.propYaw)];
    const hunters = this.list.filter((p) => this.isHunter(p) && !p.fled).map(entry);
    const props = this.aliveProps.map(entry);
    // Nobody gets props' positions while they hide except the props. During the hunt the TV gets
    // them too, but only draws them in its chase cam (what that hunter could see anyway).
    const forHunters = this.phase === 'hunt' ? [...hunters, ...props] : hunters;
    if (this.hostSocketId) this.emit(this.hostSocketId, 'snap', { p: forHunters });
    const forProps = [...hunters, ...props];
    for (const p of this.players.values()) {
      if (p.socketId) this.emit(p.socketId, 'snap', { p: this.isHunter(p) ? forHunters : forProps });
    }
  }

  onPlayerLeft(player) {
    if (!this.live) return;
    clearTimeout(player.awayTimer);
    player.awayTimer = setTimeout(() => {
      if (player.connected || !this.live) return;
      player.fled = true;
      if (!this.isHunter(player)) player.alive = false;
      this.broadcast();
      this.checkOver();
    }, dur(AWAY_MS));
  }

  attach(player, socketId) {
    super.attach(player, socketId);
    clearTimeout(player.awayTimer);
    this.emit(socketId, 'layout', this.packedLayout);
  }

  onHostAttached() {
    if (this.hostSocketId) this.emit(this.hostSocketId, 'layout', this.packedLayout);
  }

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:move': return this.movePlayer(player, payload);
      case 'player:shoot': return this.shoot(player, payload);
      case 'player:morph': return this.morph(player, payload);
      case 'player:decoy': return this.dropDecoy(player);
      default: return false;
    }
  }

  // ---------- views ----------

  baseView() {
    const lobby = this.phase === 'lobby';
    return {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: this.remaining,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      settings: this.settings,
      huntOptions: HUNT_OPTIONS,
      hideOptions: HIDE_OPTIONS,
      rules: RULES,
      drops: this.drops.map(({ by, ...d }) => d),
      layoutSeed: this.layout.seed,
      result: this.result,
      players: this.playersView().map((p) => {
        const full = this.players.get(p.id);
        const hunter = this.isHunter(full);
        return {
          ...p,
          role: lobby ? null : this.roleOf(full),
          alive: full.alive,
          fled: full.fled,
          // Props' health is public (like hearts on a scoreboard); what they are isn't, until the end.
          hp: hunter || lobby ? null : Math.max(0, full.hp),
          maxHp: hunter || lobby ? null : this.maxHp(full.prop),
          prop: this.phase === 'end' && !hunter ? full.prop : null,
          ammo: hunter ? full.ammo : null,
          kills: full.kills || 0,
          shots: full.shots || 0
        };
      })
    };
  }

  hostView() {
    return { ...this.baseView(), role: 'host' };
  }

  playerView(p) {
    const v = this.baseView();
    v.role = 'player';
    const hunter = this.isHunter(p);
    v.me = {
      id: p.id, name: p.name, color: p.color, score: p.score, vip: this.vip === p,
      role: this.phase === 'lobby' ? null : this.roleOf(p),
      x: p.x, y: p.y, z: p.z, yaw: p.yaw,
      alive: p.alive,
      prop: hunter ? null : p.prop,
      propYaw: p.propYaw,
      hp: hunter ? null : p.hp,
      maxHp: hunter ? null : this.maxHp(p.prop),
      ammo: hunter ? p.ammo : null,
      decoysLeft: p.decoysLeft,
      switchesLeft: hunter ? 0 : p.switchesLeft,
      hideSwapsLeft: hunter ? 0 : p.hideSwapsLeft,
      morphIn: !hunter && this.phase === 'hunt' ? Math.max(0, RULES.morphCooldownMs - (Date.now() - p.lastMorphAt)) : 0
    };
    // Props know who their teammates are disguised as.
    if (!hunter && this.phase !== 'lobby') {
      v.team = this.propPlayers.filter((q) => q !== p).map((q) => ({ id: q.id, prop: q.prop, alive: q.alive }));
    }
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, HUNT_OPTIONS, HIDE_OPTIONS, hunterCount };
