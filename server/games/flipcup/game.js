'use strict';

// Flip Cup: a relay race, Red vs Blue. Each team gets a random order. The player up on each team
// flicks on their phone to flip a cup from face up to face down; after 3 flips the next player in
// the order goes. First team through its whole order wins.
//
// Wind is per spot in the order, not per person: the 2nd player on Red and the 2nd player on Blue
// get exactly the same wind, so both teams face the same conditions.
//
// If the teams are uneven, the smaller team's captain (its first player still connected) picks who
// goes again to fill the missing spots; those extra turns go at the end of the order. A team of
// one has no choice to make, and if the captain doesn't pick in time it's picked at random.
//
// lobby → [picking] → countdown (shows the order) → playing → end

const { BaseRoom, shuffle, uid, dur } = require('../../room');
const F = require('../../../public/flipcup/physics');

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 12;
const FLIPS_EACH = 3;
const COUNTDOWN_MS = 6000;
const PICK_MS = 45000;
const LAND_PAUSE_MS = 350; // after the cup settles, before the next flick is allowed
const TEAMS = {
  L: { key: 'L', name: 'Red', color: '#ff5d73' },
  R: { key: 'R', name: 'Blue', color: '#4cc9f0' }
};

class Room extends BaseRoom {
  static GAME = 'flipcup';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.resetGame();
  }

  resetGame() {
    for (const t of Object.values(this.progress ?? {})) clearTimeout(t.timer);
    this.order = { L: [], R: [] };
    this.winds = [];
    this.progress = { L: this.freshProgress(), R: this.freshProgress() };
    this.winner = null;
    this.pick = null; // { team, need } while the short team's captain picks who goes twice
  }

  freshProgress() { return { leg: 0, flips: 0, attempts: 0, busy: false, timer: null, last: null }; }

  destroy() {
    super.destroy();
    for (const t of Object.values(this.progress)) clearTimeout(t.timer);
  }

  // ---------- teams ----------

  teamCount(team) { return this.list.filter((p) => p.team === team).length; }

  join(name, token) {
    const res = super.join(name, token);
    if (res.player && !res.player.team) {
      res.player.team = this.teamCount('L') <= this.teamCount('R') ? 'L' : 'R';
      res.player.flips = 0;
      res.player.attempts = 0;
    }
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

  get legs() { return this.winds.length; }

  start() {
    if (this.phase !== 'lobby' || !this.canStart) return false;
    if (!this.prepareStart()) return false;
    this.clearTimer();
    this.resetGame();
    for (const p of this.list) { p.flips = 0; p.attempts = 0; }
    const sizes = { L: this.teamCount('L'), R: this.teamCount('R') };
    const short = sizes.L < sizes.R ? 'L' : sizes.R < sizes.L ? 'R' : null;
    if (short && sizes[short] > 1) {
      this.pick = { team: short, need: Math.abs(sizes.L - sizes.R) };
      this.phase = 'picking';
      this.setTimer(dur(PICK_MS), () => this.beginRace(this.randomPicks()));
      this.broadcast();
      return true;
    }
    // Even teams, or a team of one (who simply goes every time).
    return this.beginRace(short ? Array(Math.abs(sizes.L - sizes.R)).fill(this.list.find((p) => p.team === short).id) : []);
  }

  /** The player who makes the team's choices: its first player who's still connected. */
  captain(team) {
    return this.list.find((p) => p.team === team && p.connected) || null;
  }

  randomPicks() {
    const members = this.list.filter((p) => p.team === this.pick.team);
    return shuffle(members).concat(shuffle(members)).slice(0, this.pick.need).map((p) => p.id);
  }

  /** The captain's choice: one teammate per missing spot (the same one twice only if it has to be). */
  choose(player, payload) {
    if (this.phase !== 'picking') return { ok: false, error: 'Not now.' };
    if (player.team !== this.pick.team || this.captain(this.pick.team) !== player) return { ok: false, error: 'Only your captain picks.' };
    const ids = Array.isArray(payload?.ids) ? payload.ids.map(String) : [];
    if (ids.length !== this.pick.need) return { ok: false, error: `Pick ${this.pick.need}.` };
    if (!ids.every((id) => this.players.get(id)?.team === this.pick.team)) return { ok: false, error: 'Pick your own teammates.' };
    const members = this.teamCount(this.pick.team);
    const counts = new Map();
    for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
    if ([...counts.values()].some((n) => n > Math.ceil(ids.length / members))) return { ok: false, error: 'Spread the extra turns out.' };
    this.beginRace(ids);
    return { ok: true };
  }

  /** Shuffle each team's order, add the extra turns to the short team, and count down. */
  beginRace(extraIds) {
    this.clearTimer();
    const short = this.pick?.team ?? (this.teamCount('L') < this.teamCount('R') ? 'L' : 'R');
    for (const t of ['L', 'R']) {
      this.order[t] = shuffle(this.list.filter((p) => p.team === t)).map((p) => p.id);
      if (t === short) this.order[t].push(...extraIds);
    }
    this.pick = null;
    this.winds = Array.from({ length: this.order.L.length }, () => F.randomWind());
    this.phase = 'countdown';
    this.setTimer(dur(COUNTDOWN_MS), () => {
      this.phase = 'playing';
      this.broadcast();
    });
    this.broadcast();
    return true;
  }

  /** Who is up for a team right now (null once they're done). */
  currentId(team) {
    return this.order[team][this.progress[team].leg] ?? null;
  }

  /** The player up, or, if they've dropped out, any connected teammate can flip for them. */
  canFlip(player) {
    if (this.phase !== 'playing') return false;
    const id = this.currentId(player.team);
    if (!id) return false;
    if (id === player.id) return true;
    const up = this.players.get(id);
    return !up?.connected;
  }

  flick(player, payload) {
    if (this.phase !== 'playing') return { ok: false, error: 'Not now.' };
    if (!this.canFlip(player)) return { ok: false, error: 'Not your turn.' };
    const prog = this.progress[player.team];
    if (prog.busy) return { ok: false, error: 'Wait for the cup to land.' };
    const flick = F.sanitize(payload);
    if (!flick) return { ok: false, error: 'Bad flick.' };

    const team = player.team;
    const leg = prog.leg;
    const sim = F.simulate(flick, this.winds[leg]);
    prog.attempts += 1;
    player.attempts += 1;
    prog.busy = true;
    const msg = {
      id: uid(), team, leg, playerId: player.id, name: player.name,
      frames: sim.frames, fps: sim.fps, result: sim.result, turned: sim.turned, soft: sim.soft
    };
    if (this.hostSocketId) this.emit(this.hostSocketId, 'flip', msg);

    // The flip counts once the cup has settled on screen.
    const animMs = ((sim.frames.length - 1) / sim.fps) * 1000;
    prog.timer = setTimeout(() => {
      prog.timer = null;
      if (this.phase !== 'playing') return;
      prog.busy = false;
      prog.last = { result: sim.result, turned: sim.turned, soft: sim.soft, name: player.name };
      if (sim.result === 'flip') {
        prog.flips += 1;
        player.flips += 1;
        if (prog.flips >= FLIPS_EACH) {
          prog.leg += 1;
          prog.flips = 0;
          if (prog.leg >= this.legs) return this.endGame(team);
        }
      }
      this.broadcast();
    }, dur(animMs + LAND_PAUSE_MS));
    this.broadcast();
    return { ok: true, result: sim.result, turned: sim.turned };
  }

  endGame(winner) {
    this.clearTimer();
    for (const t of Object.values(this.progress)) { clearTimeout(t.timer); t.timer = null; t.busy = false; }
    this.phase = 'end';
    this.winner = winner;
    for (const p of this.list) if (p.team === winner) p.score += 1;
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

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:flick': return this.flick(player, payload);
      case 'player:pick': return this.choose(player, payload);
      case 'player:team': return this.setTeam(player, payload?.team);
      default: return false;
    }
  }

  // ---------- views ----------

  baseView() {
    const progress = {};
    for (const t of ['L', 'R']) {
      const p = this.progress[t];
      progress[t] = { leg: p.leg, flips: p.flips, attempts: p.attempts, busy: p.busy, last: p.last, current: this.currentId(t) };
    }
    return {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: this.remaining,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      canStart: this.canStart,
      teams: TEAMS,
      flipsEach: FLIPS_EACH,
      order: this.order,
      winds: this.winds,
      progress,
      winner: this.winner,
      pick: this.pick && { ...this.pick, captainId: this.captain(this.pick.team)?.id ?? null },
      captains: { L: this.captain('L')?.id ?? null, R: this.captain('R')?.id ?? null },
      players: this.playersView().map((p) => {
        const full = this.players.get(p.id);
        return { ...p, team: full.team, flips: full.flips || 0, attempts: full.attempts || 0 };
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
      id: p.id, name: p.name, color: p.color, score: p.score, vip: this.vip === p, team: p.team,
      flips: p.flips || 0, attempts: p.attempts || 0,
      myTurn: this.canFlip(p),
      subbing: this.canFlip(p) && this.currentId(p.team) !== p.id
    };
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, TEAMS, FLIPS_EACH };
