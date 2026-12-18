'use strict';

// Wheel of Truth or Dare: everyone writes 2 truths and 2 dares on their phone (no time limit).
// Then players take turns spinning a wheel of every entry on the TV. Each spin picks one of the
// entries still on the wheel with equal chance, and the entry it lands on comes off the wheel.
// The game ends when the wheel is empty.

const crypto = require('crypto');
const { BaseRoom, clean, shuffle, dur } = require('../../room');

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 12;
const TRUTHS_EACH = 2;
const DARES_EACH = 2;
const MAX_ENTRY = 120;
const SPIN_MS = 6500; // how long the wheel takes to spin and slow to a stop
const SPIN_TURNS = [5, 6, 7]; // full turns before it settles

class Room extends BaseRoom {
  static GAME = 'wheel';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.resetGame();
  }

  resetGame() {
    this.submissions = new Map(); // playerId -> { truths: [..], dares: [..] }
    this.wheel = []; // entries still on the wheel: { id, kind: 'truth' | 'dare', text, authorId }
    this.seating = [];
    this.turnIndex = -1;
    this.spinnerId = null;
    this.spin = null; // { seq, id, index, offset, turns, duration, count }
    this.spinSeq = 0;
    this.chosen = null; // the entry from the last spin, shown in the result phase
    this.done = 0; // entries taken off the wheel so far
  }

  get spinner() { return this.spinnerId ? this.players.get(this.spinnerId) : null; }

  // ---------- flow ----------

  start() {
    if (!this.prepareStart()) return false;
    this.clearTimer();
    this.resetGame();
    this.seating = shuffle(this.list.map((p) => p.id));
    this.phase = 'writing';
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

  submit(player, payload) {
    if (this.phase !== 'writing' || !this.seating.includes(player.id)) return { ok: false };
    const list = (raw, n) => (Array.isArray(raw) ? raw : []).slice(0, n).map((t) => clean(t, MAX_ENTRY));
    const truths = list(payload?.truths, TRUTHS_EACH);
    const dares = list(payload?.dares, DARES_EACH);
    if (truths.length !== TRUTHS_EACH || dares.length !== DARES_EACH || [...truths, ...dares].some((t) => !t)) {
      return { ok: false, error: `Fill in all ${TRUTHS_EACH} truths and ${DARES_EACH} dares.` };
    }
    this.submissions.set(player.id, { truths, dares });
    this.touch();
    // No time limit: the wheel starts once every player has sent theirs.
    if (this.seating.every((id) => this.submissions.has(id))) this.buildWheel();
    else this.broadcast();
    return { ok: true };
  }

  /** Back to editing (only while others are still writing). */
  unsubmit(player) {
    if (this.phase !== 'writing' || !this.submissions.has(player.id)) return false;
    this.submissions.delete(player.id);
    this.broadcast();
    return true;
  }

  /** The host (or VIP) can start the wheel without players who are stuck or gone. */
  startWithoutWaiting() {
    if (this.phase !== 'writing' || this.submissions.size < MIN_PLAYERS) return false;
    this.buildWheel();
    return true;
  }

  buildWheel() {
    let n = 0;
    const entries = [];
    for (const [authorId, s] of this.submissions) {
      for (const text of s.truths) entries.push({ id: ++n, kind: 'truth', text, authorId });
      for (const text of s.dares) entries.push({ id: ++n, kind: 'dare', text, authorId });
    }
    this.wheel = shuffle(entries); // mix truths and dares round the wheel
    // Only players who wrote something take turns.
    this.seating = this.seating.filter((id) => this.submissions.has(id));
    this.nextTurn();
  }

  nextTurn() {
    this.clearTimer();
    if (this.chosen) {
      this.wheel = this.wheel.filter((e) => e.id !== this.chosen.id);
      this.done += 1;
      this.chosen = null;
    }
    this.spin = null;
    if (this.wheel.length === 0) return this.endGame();
    // Next player in seating order; skip anyone disconnected (if everyone is, keep going anyway:
    // the host can spin for them).
    for (let i = 0; i < this.seating.length; i++) {
      this.turnIndex += 1;
      const p = this.players.get(this.seating[this.turnIndex % this.seating.length]);
      if (p?.connected) break;
    }
    this.spinnerId = this.seating[this.turnIndex % this.seating.length] ?? null;
    this.phase = 'turn';
    this.broadcast();
  }

  /** Every entry still on the wheel has the same chance: a uniform pick over the slices. */
  spinWheel() {
    if (this.phase !== 'turn' || this.wheel.length === 0) return false;
    const index = crypto.randomInt(this.wheel.length);
    const entry = this.wheel[index];
    const duration = dur(SPIN_MS);
    this.spin = {
      seq: ++this.spinSeq,
      id: entry.id,
      index,
      count: this.wheel.length,
      // Where in the slice the pointer stops (cosmetic, kept away from the edges so it's clear).
      offset: 0.2 + crypto.randomInt(600) / 1000,
      turns: SPIN_TURNS[crypto.randomInt(SPIN_TURNS.length)],
      duration
    };
    this.chosen = entry;
    this.phase = 'spinning';
    this.touch();
    this.setTimer(duration, () => {
      this.phase = 'result';
      this.broadcast();
    });
    this.broadcast();
    return true;
  }

  endGame() {
    this.clearTimer();
    this.spinnerId = null;
    this.phase = 'end';
    this.broadcast();
  }

  // ---------- actions ----------

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:submit': return this.submit(player, payload);
      case 'player:edit': return this.unsubmit(player);
      case 'player:spin':
        return player.id === this.spinnerId ? this.spinWheel() : { ok: false, error: 'It’s not your turn.' };
      case 'player:done':
        if (this.phase !== 'result' || player.id !== this.spinnerId) return false;
        this.nextTurn();
        return true;
      default: return false;
    }
  }

  /** From the host screen, or the VIP's phone. The wheel is spun on the host device. */
  controlAction(payload, byHost) {
    switch (payload?.type) {
      case 'spin': return byHost ? this.spinWheel() : false;
      case 'next':
        if (this.phase !== 'result') return false;
        this.nextTurn();
        return true;
      case 'startWheel': return this.startWithoutWaiting();
      default: return false;
    }
  }

  // ---------- views ----------

  baseView() {
    const showChosen = this.phase === 'result' || this.phase === 'end';
    return {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: this.remaining,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      truthsEach: TRUTHS_EACH,
      daresEach: DARES_EACH,
      maxEntry: MAX_ENTRY,
      players: this.playersView().map((p) => ({
        ...p,
        writing: this.phase === 'writing' && this.seating.includes(p.id),
        submitted: this.submissions.has(p.id)
      })),
      spinnerId: this.spinnerId,
      submittedCount: this.submissions.size,
      // Authors stay anonymous: the wheel only shows the kind and the text.
      wheel: this.wheel.map(({ id, kind, text }) => ({ id, kind, text })),
      left: this.wheel.length - (this.chosen && this.phase === 'result' ? 1 : 0),
      done: this.done,
      spin: this.phase === 'spinning' || this.phase === 'result' ? this.spin : null,
      chosen: showChosen && this.chosen ? { id: this.chosen.id, kind: this.chosen.kind, text: this.chosen.text } : null
    };
  }

  hostView() {
    return { ...this.baseView(), role: 'host' };
  }

  playerView(p) {
    const v = this.baseView();
    // Phones don't need the whole wheel; the TV shows it.
    v.wheel = null;
    v.spin = null; // the spin result would give away the entry before the wheel stops
    v.role = 'player';
    v.me = {
      id: p.id, name: p.name, color: p.color, score: p.score, vip: this.vip === p,
      isSpinner: p.id === this.spinnerId,
      submitted: this.submissions.get(p.id) ?? null
    };
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, TRUTHS_EACH, DARES_EACH, MAX_ENTRY };
