'use strict';

// Undercover: everyone gets the same secret word except one random player, who gets a similar
// one. Nobody is told their role. Players take turns giving a one-word clue, then vote on who
// the undercover is (or skip). A strict majority of the players still in votes someone out;
// otherwise there's another round of clues.

const { BaseRoom, clean, shuffle, pick, dur } = require('../../room');
const WORD_PAIRS = require('./words');

const DURATION = {
  reveal: 10000, // read your secret word
  clue: 45000, // per turn
  clueAway: 10000, // turn of a disconnected player
  vote: 60000,
  voteResult: 9000
};

const MIN_PLAYERS = 3;
const MAX_PLAYERS = 12;
const MAX_ROUNDS = 6; // survive this many clue rounds and the undercover wins
const MAX_CLUE = 24;
const CIVILIAN_WIN_POINTS = 1;
const UNDERCOVER_WIN_POINTS = 3;

const normWord = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');

class Room extends BaseRoom {
  static GAME = 'undercover';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.usedPairs = new Set();
    this.resetGame();
  }

  resetGame() {
    this.civilianWord = null;
    this.undercoverWord = null;
    this.undercoverId = null;
    this.seating = []; // fixed turn order for the whole game
    this.alive = new Set();
    this.rounds = []; // [{ number, order: [ids], clues: { id: text | null } }]
    this.turn = 0;
    this.votes = {}; // voterId -> targetId | 'skip'
    this.voteResult = null;
    this.out = []; // [{ id, round, undercover }]
    this.winner = null; // 'civilians' | 'undercover'
    this.endReason = null;
  }

  get round() { return this.rounds.at(-1) || null; }
  get currentTurnId() {
    return this.phase === 'clues' && this.round ? this.round.order[this.turn] ?? null : null;
  }
  isAlive(p) { return this.alive.has(p.id); }
  wordFor(p) { return p.id === this.undercoverId ? this.undercoverWord : this.civilianWord; }

  // ---------- flow ----------

  start() {
    if (!this.prepareStart()) return false;
    this.clearTimer();
    this.resetGame();

    let pool = WORD_PAIRS.filter((_, i) => !this.usedPairs.has(i));
    if (pool.length === 0) { this.usedPairs.clear(); pool = WORD_PAIRS; }
    const pair = pick(pool);
    this.usedPairs.add(WORD_PAIRS.indexOf(pair));
    [this.civilianWord, this.undercoverWord] = shuffle(pair);

    const ids = this.list.map((p) => p.id);
    this.undercoverId = pick(ids);
    this.seating = shuffle(ids);
    this.alive = new Set(ids);

    this.phase = 'reveal';
    this.setTimer(dur(DURATION.reveal), () => this.startClueRound());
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

  startClueRound() {
    if (this.rounds.length >= MAX_ROUNDS) return this.endGame('undercover', 'survived');
    // Same seating every round, but the first speaker moves one seat each round.
    const seated = this.seating.filter((id) => this.alive.has(id));
    const shift = this.rounds.length % seated.length;
    this.rounds.push({
      number: this.rounds.length + 1,
      order: [...seated.slice(shift), ...seated.slice(0, shift)],
      clues: {}
    });
    this.turn = 0;
    this.phase = 'clues';
    this.beginTurn();
  }

  beginTurn() {
    const id = this.currentTurnId;
    if (!id) return this.startVoting();
    const away = !this.players.get(id)?.connected;
    this.setTimer(dur(away ? DURATION.clueAway : DURATION.clue), () => this.recordClue(id, null));
    this.broadcast();
  }

  recordClue(id, text) {
    if (this.phase !== 'clues' || this.currentTurnId !== id) return;
    this.round.clues[id] = text; // null = ran out of time
    this.turn += 1;
    this.touch();
    this.beginTurn();
  }

  submitClue(player, raw) {
    if (this.phase !== 'clues' || this.currentTurnId !== player.id) return { ok: false, error: 'It’s not your turn.' };
    const text = clean(raw, MAX_CLUE + 10);
    if (!text) return { ok: false, error: 'Type a clue.' };
    if (/\s/.test(text)) return { ok: false, error: 'One word only!' };
    if (text.length > MAX_CLUE) return { ok: false, error: 'That word is too long.' };
    if (!/^[\p{L}\p{N}'’-]+$/u.test(text)) return { ok: false, error: 'Letters and numbers only.' };
    const said = normWord(text);
    if (!said) return { ok: false, error: 'Type a clue.' };
    // No saying the secret word (or any part of a two-word one, e.g. "cream" for "Ice cream",
    // or a word containing it, e.g. "cats" for "Cat").
    const word = this.wordFor(player);
    const parts = [normWord(word), ...String(word).split(/\s+/).map(normWord)].filter(Boolean);
    if (parts.some((w) => said === w || (w.length >= 3 && said.includes(w)))) {
      return { ok: false, error: 'You can’t use your secret word!' };
    }
    this.recordClue(player.id, text);
    return { ok: true };
  }

  startVoting() {
    this.phase = 'voting';
    this.votes = {};
    this.setTimer(dur(DURATION.vote), () => this.finishVoting());
    this.broadcast();
  }

  submitVote(player, target) {
    if (this.phase !== 'voting' || !this.isAlive(player) || this.votes[player.id]) return false;
    if (target !== 'skip' && (!this.alive.has(target) || target === player.id)) return false;
    this.votes[player.id] = target;
    this.touch();
    if (!this.checkVotes()) this.broadcast();
    return true;
  }

  /** Ends voting early once everyone still in (and connected) has voted. */
  checkVotes() {
    if (this.phase !== 'voting') return false;
    const pending = this.connected.filter((p) => this.isAlive(p) && !this.votes[p.id]);
    const anyoneHere = this.connected.some((p) => this.isAlive(p));
    if (anyoneHere && pending.length === 0) {
      this.finishVoting();
      return true;
    }
    return false;
  }

  onPlayerLeft(player) {
    if (this.phase === 'voting') this.checkVotes();
    // A player who drops on their turn gets the short "away" timer instead of the full one.
    if (this.phase === 'clues' && this.currentTurnId === player.id && this.remaining > dur(DURATION.clueAway)) {
      this.setTimer(dur(DURATION.clueAway), () => this.recordClue(player.id, null));
    }
  }

  finishVoting() {
    if (this.phase !== 'voting') return;
    this.clearTimer();
    const tally = new Map([...this.alive].map((id) => [id, []]));
    const skips = [];
    for (const [voter, target] of Object.entries(this.votes)) {
      if (target === 'skip') skips.push(voter);
      else tally.get(target)?.push(voter);
    }
    const needed = Math.floor(this.alive.size / 2) + 1;
    let votedOut = null;
    for (const [id, voters] of tally) if (voters.length >= needed) votedOut = id; // a strict majority is unique

    this.voteResult = {
      round: this.round.number,
      needed,
      tally: [...tally].map(([id, voters]) => ({ id, voters })).filter((t) => t.voters.length).sort((a, b) => b.voters.length - a.voters.length),
      skips,
      notVoted: [...this.alive].filter((id) => !this.votes[id]),
      votedOut,
      undercover: votedOut ? votedOut === this.undercoverId : null
    };

    if (votedOut) {
      this.alive.delete(votedOut);
      this.out.push({ id: votedOut, round: this.round.number, undercover: votedOut === this.undercoverId });
    }

    this.phase = 'voteResult';
    this.setTimer(dur(DURATION.voteResult), () => {
      if (votedOut === this.undercoverId) this.endGame('civilians', 'caught');
      else if (this.alive.size <= 2) this.endGame('undercover', 'outnumbered');
      else this.startClueRound();
    });
    this.broadcast();
  }

  endGame(winner, reason) {
    this.clearTimer();
    this.winner = winner;
    this.endReason = reason;
    for (const p of this.list) {
      const isUndercover = p.id === this.undercoverId;
      if (winner === 'undercover' && isUndercover) p.score += UNDERCOVER_WIN_POINTS;
      if (winner === 'civilians' && !isUndercover) p.score += CIVILIAN_WIN_POINTS;
    }
    this.phase = 'end';
    this.broadcast();
  }

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:clue': return this.submitClue(player, payload?.text);
      case 'player:vote': return this.submitVote(player, payload?.target);
      default: return false;
    }
  }

  // ---------- views ----------

  baseView() {
    const name = (id) => this.players.get(id)?.name ?? '???';
    const v = {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: this.remaining,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      maxClue: MAX_CLUE,
      maxRounds: MAX_ROUNDS,
      players: this.playersView().map((p) => ({ ...p, alive: this.phase === 'lobby' || this.alive.has(p.id) })),
      seating: this.seating,
      // Every clue so far, by round. Undefined = hasn't gone yet, null = ran out of time.
      rounds: this.rounds.map((r) => ({ number: r.number, order: r.order, clues: r.clues })),
      currentTurn: this.currentTurnId,
      // Roles are only public for players who've been voted out (and everyone at the end).
      out: this.out.map((o) => ({ id: o.id, name: name(o.id), round: o.round, undercover: o.undercover })),
      voted: this.phase === 'voting' ? Object.keys(this.votes) : [],
      voteResult: this.phase === 'voteResult' ? this.voteResult : null
    };
    if (this.phase === 'end') {
      v.end = {
        winner: this.winner,
        reason: this.endReason,
        undercoverId: this.undercoverId,
        civilianWord: this.civilianWord,
        undercoverWord: this.undercoverWord
      };
    }
    return v;
  }

  hostView() {
    return { ...this.baseView(), role: 'host' };
  }

  playerView(p) {
    const v = this.baseView();
    v.role = 'player';
    v.me = {
      id: p.id,
      name: p.name,
      color: p.color,
      score: p.score,
      vip: this.vip === p,
      alive: this.phase === 'lobby' || this.alive.has(p.id),
      word: this.phase === 'lobby' ? null : this.wordFor(p),
      vote: this.votes[p.id] ?? null
    };
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, MAX_ROUNDS };
