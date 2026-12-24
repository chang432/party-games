'use strict';

// Picture Codenames: Red vs Blue and a 5 × 5 board of words. Each word secretly belongs to Red,
// Blue, nobody, or the bomb, and only the two artists see which. On a team's turn its artist draws
// one clue with a limited tank of ink and says how many words it's for; their teammates then vote
// on words. First team to have all its words found wins; finding the bomb loses on the spot.
//
// lobby → drawing → guessing → turnEnd → drawing (other team) → … → end

const { BaseRoom, shuffle, dur } = require('../../room');
const WORDS = require('./words');

// Drawing and guessing have no time limit; this is just the pause between turns.
const TURN_END_MS = 5000;

const MIN_PLAYERS = 4; // an artist and at least one guesser on each team
const MAX_PLAYERS = 12;
const BOARD = 25;
const FIRST_TEAM_WORDS = 9; // the team that goes first has one more to find
const SECOND_TEAM_WORDS = 8;
const MAX_NUMBER = 9;
const TEAMS = {
  L: { key: 'L', name: 'Red', color: '#ff5d73' },
  R: { key: 'R', name: 'Blue', color: '#4cc9f0' }
};
const other = (team) => (team === 'L' ? 'R' : 'L');

// Drawing uses Sketchy's canvas: integer points on a 1000 × 750 grid. Ink is the length of line
// drawn, in the same units (straight across the canvas is 1000), and every stroke costs a little
// to start, so dots aren't free. Used ink never comes back, not even with Undo.
const CANVAS_W = 1000;
const CANVAS_H = 750;
const INK_COLOR = '#1b1b1b';
const INK_WIDTH = 10;
const STROKE_COST = 15;
const INK_OPTIONS = { low: 1500, normal: 2500, high: 4000 };
const MAX_POINTS_PER_OP = 200;

/** A clean drawing op ({ s: stroke id, c, w, p: [x0, y0, …] }), or null. */
function validOp(op) {
  const s = op?.s;
  const p = op?.p;
  if (!Number.isInteger(s) || s < 0 || s > 1e9) return null;
  if (!Array.isArray(p) || p.length < 2 || p.length % 2 || p.length > MAX_POINTS_PER_OP * 2) return null;
  if (!p.every(Number.isFinite)) return null;
  return { s, c: INK_COLOR, w: INK_WIDTH, p: p.map((v, i) => Math.max(0, Math.min(i % 2 ? CANVAS_H : CANVAS_W, Math.round(v)))) };
}

/** Cut a line off once it has used `ink`. Returns { p, used }. */
function cutToInk(p, ink) {
  const out = p.slice(0, 2);
  let used = 0;
  for (let i = 2; i < p.length; i += 2) {
    const [x0, y0] = out.slice(-2);
    const d = Math.hypot(p[i] - x0, p[i + 1] - y0);
    if (used + d > ink) {
      const t = d ? (ink - used) / d : 0;
      out.push(Math.round(x0 + (p[i] - x0) * t), Math.round(y0 + (p[i + 1] - y0) * t));
      return { p: out, used: ink };
    }
    out.push(p[i], p[i + 1]);
    used += d;
  }
  return { p: out, used };
}

class Room extends BaseRoom {
  static GAME = 'codenames';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.settings = { ink: 'normal', test: false };
    this.testerId = null; // testing mode: the one player who plays every role
    this.artists = { L: null, R: null }; // player ids
    this.usedWords = new Set(); // so "Play again" gets fresh words
    this.resetGame();
  }

  resetGame() {
    this.cards = []; // { word, owner: 'L' | 'R' | 'none' | 'bomb', found: bool }
    this.turn = 0;
    this.team = null; // whose turn
    this.clue = null; // this turn's { ops, ink (used), number, guesses, strokes (ids charged for) }
    this.history = []; // earlier clues: { turn, team, number, ops, found: [words] }
    this.picks = new Map(); // guesser id → { target: card index | 'pass', locked }
    this.last = null; // the latest card turned over: { seq, word, owner, team }
    this.endReason = null; // why the last turn ended
    this.winner = null;
    this.winReason = null; // 'words' | 'bomb'
  }

  // ---------- lobby ----------

  teamList(team) { return this.list.filter((p) => p.team === team); }

  join(name, token) {
    const res = super.join(name, token);
    if (res.player && !res.player.team) {
      res.player.team = this.teamList('L').length <= this.teamList('R').length ? 'L' : 'R';
    }
    return res;
  }

  // Testing mode (a lobby setting): one player is everybody. They're on whichever team's turn it
  // is, as its artist while drawing and as its only guesser after that. Anyone else just watches.
  get testing() { return this.settings.test && this.phase !== 'lobby'; }
  get minPlayers() { return this.settings.test ? 1 : MIN_PLAYERS; }

  /** The team's artist: whoever volunteered, or else its first connected player. */
  artistOf(team) {
    if (this.testing) return this.phase === 'drawing' && team === this.team ? this.players.get(this.testerId) : null;
    const chosen = this.players.get(this.artists[team]);
    if (chosen?.team === team && (this.phase !== 'lobby' || chosen.connected)) return chosen;
    const members = this.teamList(team);
    return members.find((p) => p.connected) ?? members[0] ?? null;
  }

  isArtist(player) { return this.artistOf(player.team) === player; }
  guessers(team) {
    if (this.testing) return this.connected.filter((p) => p.id === this.testerId && p.team === team && !this.isArtist(p));
    return this.connected.filter((p) => p.team === team && !this.isArtist(p));
  }

  get canStart() {
    if (this.settings.test) return this.connected.length > 0;
    return Object.keys(TEAMS).every((t) => this.connected.filter((p) => p.team === t).length >= 2);
  }

  updateSettings(settings) {
    if (this.phase !== 'lobby') return false;
    if (settings?.shuffle) {
      shuffle(this.list).forEach((p, i) => { p.team = i % 2 ? 'R' : 'L'; });
      this.artists = { L: null, R: null };
    } else if (Object.hasOwn(INK_OPTIONS, String(settings?.ink))) {
      this.settings.ink = settings.ink;
    } else if (typeof settings?.test === 'boolean') {
      this.settings.test = settings.test;
    } else return false;
    this.broadcast();
    return true;
  }

  setTeam(player, team) {
    if (this.phase !== 'lobby' || !Object.hasOwn(TEAMS, String(team))) return false;
    player.team = team;
    this.broadcast();
    return true;
  }

  volunteer(player) {
    if (this.phase === 'lobby') {
      this.artists[player.team] = player.id;
      this.broadcast();
      return true;
    }
    return this.takeOver(player);
  }

  /** Mid-game, a teammate can step in for an artist who has dropped (if that leaves a guesser). */
  canTakeOver(player) {
    return !this.testing && this.phase === 'drawing' && player.team === this.team && !this.artistOf(this.team).connected &&
      this.guessers(this.team).some((p) => p !== player);
  }

  takeOver(player) {
    if (!this.canTakeOver(player)) return false;
    this.artists[player.team] = player.id;
    this.broadcast();
    return true;
  }

  // ---------- flow ----------

  start() {
    if (this.phase !== 'lobby' || !this.canStart) return false;
    if (!this.prepareStart()) return false;
    this.clearTimer();
    this.resetGame();
    if (this.settings.test) this.testerId = this.vip.id;
    else this.artists = { L: this.artistOf('L').id, R: this.artistOf('R').id };
    const first = shuffle(Object.keys(TEAMS))[0];
    this.cards = this.dealCards(first);
    this.beginTurn(first);
    return true;
  }

  dealCards(first) {
    let pool = WORDS.filter((w) => !this.usedWords.has(w));
    if (pool.length < BOARD) { this.usedWords.clear(); pool = WORDS; }
    const words = shuffle(pool).slice(0, BOARD);
    words.forEach((w) => this.usedWords.add(w));
    const owners = shuffle([
      ...Array(FIRST_TEAM_WORDS).fill(first),
      ...Array(SECOND_TEAM_WORDS).fill(other(first)),
      'bomb',
      ...Array(BOARD - FIRST_TEAM_WORDS - SECOND_TEAM_WORDS - 1).fill('none')
    ]);
    return words.map((word, i) => ({ word, owner: owners[i], found: false }));
  }

  left(team) { return this.cards.filter((c) => c.owner === team && !c.found).length; }
  get inkMax() { return INK_OPTIONS[this.settings.ink]; }

  beginTurn(team) {
    this.turn += 1;
    this.team = team;
    if (this.settings.test) this.players.get(this.testerId).team = team;
    this.clue = { ops: [], ink: 0, number: 1, guesses: 0, found: [], strokes: new Set() };
    this.picks = new Map();
    this.last = null;
    this.endReason = null;
    this.phase = 'drawing';
    this.sendCanvas();
    this.broadcast();
  }

  /** The artist is done: their team guesses. */
  submitClue(player, payload) {
    if (this.phase !== 'drawing' || player.team !== this.team || !this.isArtist(player)) return false;
    this.setNumber(player, payload);
    if (!this.clue.ops.length) return { ok: false, error: 'Draw something first.' };
    this.clue.number = Math.min(this.clue.number, this.left(this.team));
    this.phase = 'guessing';
    this.broadcast();
    return true;
  }

  /** The TV or the VIP can move on when a turn is stuck (e.g. everyone who could play it has left). */
  controlAction(payload) {
    if (payload?.type !== 'skip' || (this.phase !== 'drawing' && this.phase !== 'guessing')) return false;
    this.endTurn('skip');
    return true;
  }

  /** Remembered as it's changed, so the artist's phone still has it after a refresh. */
  setNumber(player, payload) {
    if (this.phase !== 'drawing' || player.team !== this.team || !this.isArtist(player)) return false;
    const n = payload?.number;
    if (!Number.isInteger(n) || n < 1 || n > MAX_NUMBER) return false;
    this.clue.number = n;
    return true;
  }

  get guessesLeft() { return this.clue ? this.clue.number + 1 - this.clue.guesses : 0; }

  /** Point at a card (or 'pass' to stop guessing); `locked` makes it a vote. */
  pick(player, payload) {
    if (this.phase !== 'guessing' || player.team !== this.team || this.isArtist(player)) return false;
    const target = payload?.target;
    if (target == null) this.picks.delete(player.id);
    else if (target === 'pass' || (Number.isInteger(target) && this.cards[target] && !this.cards[target].found)) {
      this.picks.set(player.id, { target, locked: Boolean(payload.locked) });
    } else return false;
    this.touch();
    if (!this.checkVotes()) this.broadcast();
    return true;
  }

  get votesNeeded() { return Math.floor(this.guessers(this.team).length / 2) + 1; }

  /** Once more than half the team's guessers have locked in the same thing, do it. */
  checkVotes() {
    if (this.phase !== 'guessing') return false;
    const votes = new Map();
    for (const p of this.guessers(this.team)) {
      const pick = this.picks.get(p.id);
      if (pick?.locked) votes.set(pick.target, (votes.get(pick.target) ?? 0) + 1);
    }
    for (const [target, n] of votes) {
      if (n < this.votesNeeded) continue;
      if (target === 'pass') this.endTurn('pass');
      else this.reveal(target);
      return true;
    }
    return false;
  }

  reveal(index) {
    const card = this.cards[index];
    card.found = true;
    this.picks = new Map();
    this.clue.guesses += 1;
    this.last = { seq: (this.last?.seq ?? 0) + 1, word: card.word, owner: card.owner, team: this.team };
    if (card.owner === this.team) this.clue.found.push(card.word);
    if (card.owner === 'bomb') return this.endGame(other(this.team), 'bomb');
    for (const t of [this.team, other(this.team)]) if (this.left(t) === 0) return this.endGame(t, 'words');
    if (card.owner !== this.team) return this.endTurn('wrong');
    if (this.guessesLeft <= 0) return this.endTurn('limit');
    this.broadcast();
  }

  saveClue() {
    if (!this.clue?.ops.length) return;
    const { number, ops, found } = this.clue;
    this.history.push({ turn: this.turn, team: this.team, number, ops, found });
    this.sendHistory();
  }

  endTurn(reason) {
    if (this.phase !== 'drawing' && this.phase !== 'guessing') return;
    this.saveClue();
    this.picks = new Map();
    this.endReason = reason;
    this.phase = 'turnEnd';
    this.setTimer(dur(TURN_END_MS), () => this.beginTurn(other(this.team)));
    this.broadcast();
  }

  endGame(team, reason) {
    this.clearTimer();
    this.saveClue();
    this.winner = team;
    this.winReason = reason;
    this.phase = 'end';
    if (!this.testing) for (const p of this.teamList(team)) p.score += 1;
    this.broadcast();
  }

  backToLobby() {
    if (this.phase !== 'end') return false;
    const wasTest = this.testing;
    this.clearTimer();
    this.resetGame();
    this.phase = 'lobby';
    for (const p of this.list) if (!p.connected) this.players.delete(p.id);
    // Someone else draws next time (they can still swap in the lobby).
    if (!wasTest) for (const t of Object.keys(TEAMS)) {
      const members = this.teamList(t);
      const i = members.findIndex((p) => p.id === this.artists[t]);
      this.artists[t] = members.length ? members[(i + 1) % members.length].id : null;
    }
    this.broadcast();
    this.sendCanvas();
    this.sendHistory();
    return true;
  }

  onPlayerLeft() {
    this.checkVotes(); // the votes already in may now be enough
  }

  // ---------- drawing ----------

  draw(player, payload) {
    if (this.phase !== 'drawing' || player.team !== this.team || !this.isArtist(player)) return false;
    const clue = this.clue;
    if (payload?.action === 'undo') {
      const last = clue.ops.at(-1)?.s;
      if (last != null) clue.ops = clue.ops.filter((op) => op.s !== last);
      this.sendCanvas();
      return true;
    }
    const added = [];
    for (const raw of (Array.isArray(payload?.ops) ? payload.ops : []).slice(0, 20)) {
      const op = validOp(raw);
      if (!op) continue;
      if (!clue.strokes.has(op.s)) {
        if (clue.ink + STROKE_COST > this.inkMax) continue;
        clue.strokes.add(op.s);
        clue.ink += STROKE_COST;
      }
      if (op.p.length > 2 && clue.ink >= this.inkMax) continue;
      const { p, used } = cutToInk(op.p, this.inkMax - clue.ink);
      op.p = p;
      clue.ink = Math.min(this.inkMax, clue.ink + used);
      added.push(op);
    }
    if (!added.length) return false;
    clue.ops.push(...added);
    this.touch();
    // Relay to everyone but the artist (their phone already drew it).
    const msg = { turn: this.turn, ops: added, ink: clue.ink };
    if (this.hostSocketId) this.emit(this.hostSocketId, 'draw', msg);
    for (const p of this.list) if (p.socketId && p !== player) this.emit(p.socketId, 'draw', msg);
    return true;
  }

  /** The whole current drawing, for everyone or for one socket that just (re)connected. */
  sendCanvas(socketId) {
    const msg = { turn: this.turn, ops: this.clue?.ops ?? [], ink: this.clue?.ink ?? 0 };
    const to = socketId ? [socketId] : [this.hostSocketId, ...this.list.map((p) => p.socketId)];
    for (const id of to) if (id) this.emit(id, 'canvas', msg);
  }

  /** Earlier clues stay up on the TV (big, so not part of the state sent on every change). */
  sendHistory() {
    if (this.hostSocketId) this.emit(this.hostSocketId, 'history', this.history);
  }

  attach(player, socketId) {
    super.attach(player, socketId);
    this.sendCanvas(socketId);
  }

  onHostAttached() {
    this.sendCanvas(this.hostSocketId);
    this.sendHistory();
  }

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:team': return this.setTeam(player, payload?.team);
      case 'player:artist': return this.volunteer(player);
      case 'player:draw': return this.draw(player, payload);
      case 'player:number': return this.setNumber(player, payload);
      case 'player:clue': return this.submitClue(player, payload);
      case 'player:pick': return this.pick(player, payload);
      default: return false;
    }
  }

  // ---------- views ----------

  /** `key`: include who every word belongs to (artists only, until the game is over). */
  baseView(key = false) {
    const showKey = key || this.phase === 'end';
    const inTurn = ['drawing', 'guessing', 'turnEnd'].includes(this.phase);
    return {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: this.remaining,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      canStart: this.canStart,
      settings: this.settings,
      testing: this.testing,
      inkOptions: INK_OPTIONS,
      teams: TEAMS,
      players: this.playersView().map((p) => {
        const pl = this.players.get(p.id);
        return { ...p, team: pl.team, artist: this.isArtist(pl), pick: this.picks.get(p.id) ?? null };
      }),
      turn: this.turn,
      team: inTurn ? this.team : null,
      cards: this.cards.map((c) => ({ word: c.word, found: c.found, owner: showKey || c.found ? c.owner : null })),
      left: { L: this.left('L'), R: this.left('R') },
      inkMax: this.inkMax,
      number: this.phase === 'guessing' || this.phase === 'turnEnd' ? this.clue.number : null,
      guessesLeft: this.phase === 'guessing' ? this.guessesLeft : null,
      votesNeeded: this.phase === 'guessing' ? this.votesNeeded : null,
      last: this.last,
      endReason: this.endReason,
      winner: this.winner,
      winReason: this.winReason
    };
  }

  hostView() {
    return { ...this.baseView(), role: 'host' };
  }

  playerView(p) {
    const artist = this.isArtist(p);
    const v = this.baseView(artist && this.phase !== 'lobby');
    v.role = 'player';
    v.me = {
      id: p.id, name: p.name, color: p.color, score: p.score, vip: this.vip === p,
      team: p.team,
      artist,
      myTurn: v.team === p.team && (!this.testing || p.id === this.testerId),
      canTakeOver: this.canTakeOver(p),
      number: artist && this.phase === 'drawing' && this.team === p.team ? this.clue.number : null
    };
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, TEAMS, INK_OPTIONS, STROKE_COST, WORDS };
