'use strict';

// First and Last: everyone fills in two blanks on their phone (no time limit):
//   "First person to ___ gets to give out a drink."
//   "Last person to ___ has to take a drink."
// Then the prompts are dealt out one at a time. Each one shows up on one player's phone (no
// timer). They read it out, everyone races, and when it's settled they tap Next: the next prompt
// goes to the next player. The game ends when every prompt has been read.

const { BaseRoom, clean, shuffle, dur } = require('../../room');

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 12;
const MAX_ENTRY = 80;
const KINDS = ['first', 'last'];
const READER_GRACE = 10000; // a reader who drops (screen lock, refresh) gets this long to come back

class Room extends BaseRoom {
  static GAME = 'firstlast';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.resetGame();
  }

  resetGame() {
    clearTimeout(this.readerGrace);
    this.submissions = new Map(); // playerId -> { first, last }
    this.deck = []; // prompts not read yet: { id, kind, text, authorId }
    this.current = null; // the prompt on the reader's phone
    this.seating = [];
    this.turnIndex = -1;
    this.readerId = null;
    this.done = 0;
    this.total = 0;
  }

  get reader() { return this.readerId ? this.players.get(this.readerId) : null; }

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
    // Players type only the blank; drop a "first/last person to" they typed anyway.
    const blank = (t) => clean(t, MAX_ENTRY).replace(/^(the\s+)?(first|last)\s+(person|one)\s+to\s+/i, '').replace(/[.!\s]+$/, '');
    const first = blank(payload?.first);
    const last = blank(payload?.last);
    if (!first || !last) return { ok: false, error: 'Fill in both blanks.' };
    this.submissions.set(player.id, { first, last });
    this.touch();
    if (this.seating.every((id) => this.submissions.has(id))) this.deal();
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

  /** The host (or VIP) can go ahead without players who are stuck or gone. */
  startWithoutWaiting() {
    if (this.phase !== 'writing' || this.submissions.size < MIN_PLAYERS) return false;
    this.deal();
    return true;
  }

  deal() {
    let n = 0;
    const prompts = [];
    for (const [authorId, s] of this.submissions) {
      for (const kind of KINDS) prompts.push({ id: ++n, kind, text: s[kind], authorId });
    }
    this.deck = shuffle(prompts);
    this.total = prompts.length;
    // Only players who wrote something take turns reading.
    this.seating = this.seating.filter((id) => this.submissions.has(id));
    this.nextPrompt();
  }

  destroy() {
    super.destroy();
    clearTimeout(this.readerGrace);
  }

  nextPrompt() {
    clearTimeout(this.readerGrace);
    if (this.current) {
      this.done += 1;
      this.current = null;
    }
    if (this.deck.length === 0) return this.endGame();
    // Next connected player in seating order (if nobody is, keep going: the TV can press Next).
    for (let i = 0; i < this.seating.length; i++) {
      this.turnIndex += 1;
      if (this.players.get(this.seating[this.turnIndex % this.seating.length])?.connected) break;
    }
    this.readerId = this.seating[this.turnIndex % this.seating.length] ?? null;
    // Prefer a prompt the reader didn't write, so it's a surprise to them too.
    let i = this.deck.findIndex((p) => p.authorId !== this.readerId);
    if (i < 0) i = 0;
    [this.current] = this.deck.splice(i, 1);
    this.phase = 'reading';
    this.touch();
    this.broadcast();
  }

  /** If the reader is gone for good, hand their prompt to the next player rather than stall. */
  onPlayerLeft(player) {
    if (this.phase !== 'reading' || player.id !== this.readerId) return;
    clearTimeout(this.readerGrace);
    const prompt = this.current;
    this.readerGrace = setTimeout(() => {
      if (this.phase !== 'reading' || this.current !== prompt || player.connected || !this.connected.length) return;
      this.deck.unshift(prompt);
      this.current = null;
      this.nextPrompt();
    }, dur(READER_GRACE));
  }

  endGame() {
    this.readerId = null;
    this.phase = 'end';
    this.broadcast();
  }

  // ---------- actions ----------

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:submit': return this.submit(player, payload);
      case 'player:edit': return this.unsubmit(player);
      case 'player:next':
        if (this.phase !== 'reading' || player.id !== this.readerId) return { ok: false, error: 'It’s not your turn.' };
        this.nextPrompt();
        return true;
      default: return false;
    }
  }

  /** From the host screen, or the VIP's phone. */
  controlAction(payload) {
    switch (payload?.type) {
      case 'next':
        if (this.phase !== 'reading') return false;
        this.nextPrompt();
        return true;
      case 'startReading': return this.startWithoutWaiting();
      default: return false;
    }
  }

  // ---------- views ----------

  baseView() {
    return {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: null,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      maxEntry: MAX_ENTRY,
      players: this.playersView().map((p) => ({
        ...p,
        writing: this.phase === 'writing' && this.seating.includes(p.id),
        submitted: this.submissions.has(p.id)
      })),
      submittedCount: this.submissions.size,
      readerId: this.readerId,
      // Which prompt number this is, counting from 1, and how many there are in total.
      number: this.phase === 'reading' ? this.done + 1 : this.done,
      total: this.total,
      kind: this.phase === 'reading' ? this.current?.kind ?? null : null
    };
  }

  hostView() {
    // The prompt itself is only on the reader's phone: they get to read it out.
    return { ...this.baseView(), role: 'host' };
  }

  playerView(p) {
    const v = this.baseView();
    const isReader = this.phase === 'reading' && p.id === this.readerId;
    v.role = 'player';
    v.me = {
      id: p.id, name: p.name, color: p.color, score: p.score, vip: this.vip === p,
      isReader,
      submitted: this.submissions.get(p.id) ?? null
    };
    v.prompt = isReader && this.current ? { kind: this.current.kind, text: this.current.text } : null;
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, MAX_ENTRY };
