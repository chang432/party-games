'use strict';

const crypto = require('crypto');
const PROMPTS = require('./prompts');

// TIME_SCALE lets tests (or impatient hosts) speed up every timer.
const SCALE = Number(process.env.TIME_SCALE) > 0 ? Number(process.env.TIME_SCALE) : 1;
const dur = (n) => Math.max(30, Math.round(n * SCALE));

const DURATION = {
  intro: 5000,
  answer: 90000,
  vote: 25000,
  finalAnswer: 75000,
  finalVote: 35000,
  reveal: 8000,
  revealFinal: 12000,
  scores: 9000,
  writing: 60000,
  lobbyGrace: 45000
};

const MIN_PLAYERS = 3;
const MAX_PLAYERS = 12;
const ROUNDS = 3;
const MAX_ANSWER = 80;
const MAX_NAME = 12;
const MAX_PROMPT = 100;
const POINTS_PER_VOTE = 100;
const SWEEP_BONUS = 250;
const FORFEIT_POINTS = 250;
const COLORS = [
  '#ff5d73', '#ffb627', '#3ddc97', '#4cc9f0', '#b388ff', '#ff8fab',
  '#f9f871', '#7bf1a8', '#ff9f43', '#a0e7ff', '#e0aaff', '#c5f277'
];
const CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels → no accidental words

const uid = () => crypto.randomBytes(12).toString('base64url');

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function clean(value, max) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f​-‏‪-‮]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function makeCode(taken) {
  for (let tries = 0; tries < 1000; tries++) {
    let code = '';
    for (let i = 0; i < 4; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (!taken.has(code)) return code;
  }
  throw new Error('No room codes available');
}

class Room {
  constructor(code, emit) {
    this.code = code;
    this.emit = emit; // (socketId, event, payload) => void
    this.hostToken = uid();
    this.hostSocketId = null;
    this.players = new Map();
    this.phase = 'lobby';
    this.round = 0;
    this.matchups = [];
    this.current = -1;
    this.timer = null;
    this.deadline = 0;
    this.usedPrompts = new Set();
    this.writing = null; // { writerId, prompt } — last place's custom prompt for the final round
    this.touch();
  }

  touch() { this.lastActivity = Date.now(); }

  get list() { return [...this.players.values()]; }
  get connected() { return this.list.filter((p) => p.connected); }
  get vip() { return this.list.find((p) => p.connected) || null; }
  get isFinal() { return this.round === ROUNDS; }
  get multiplier() { return Math.max(1, this.round); }
  get matchup() { return this.matchups[this.current] || null; }

  // ---------- timers ----------

  setTimer(ms, fn) {
    this.clearTimer();
    this.deadline = Date.now() + ms;
    this.timer = setTimeout(() => {
      this.timer = null;
      fn();
    }, ms);
  }

  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.deadline = 0;
  }

  destroy() {
    this.clearTimer();
    for (const p of this.players.values()) clearTimeout(p.graceTimer);
  }

  // ---------- membership ----------

  join(rawName, token) {
    if (token) {
      const existing = this.list.find((p) => p.token === token);
      if (existing) return { player: existing };
    }
    const name = clean(rawName, MAX_NAME).toUpperCase();
    if (!name) return { error: 'Enter a name.' };
    if (this.phase !== 'lobby') return { error: 'That game has already started.' };
    if (this.players.size >= MAX_PLAYERS) return { error: 'That room is full.' };
    if (this.list.some((p) => p.name === name)) return { error: 'Someone already has that name.' };

    const used = new Set(this.list.map((p) => p.color));
    const player = {
      id: uid(),
      token: uid(),
      name,
      color: COLORS.find((c) => !used.has(c)) || COLORS[0],
      score: 0,
      socketId: null,
      connected: false,
      graceTimer: null
    };
    this.players.set(player.id, player);
    return { player };
  }

  attach(player, socketId) {
    clearTimeout(player.graceTimer);
    player.socketId = socketId;
    player.connected = true;
    this.touch();
    this.broadcast();
  }

  detach(player, socketId) {
    if (player.socketId !== socketId) return; // a newer tab took over
    player.socketId = null;
    player.connected = false;
    if (this.phase === 'lobby') {
      // Give phones a moment to reconnect (screen lock, wifi blip) before dropping them.
      player.graceTimer = setTimeout(() => {
        if (!player.connected && this.phase === 'lobby') {
          this.players.delete(player.id);
          this.broadcast();
        }
      }, dur(DURATION.lobbyGrace));
    } else {
      this.checkProgress();
    }
    this.broadcast();
  }

  // ---------- flow ----------

  start() {
    if (this.phase !== 'lobby') return false;
    for (const p of this.list) if (!p.connected) this.players.delete(p.id);
    if (this.players.size < MIN_PLAYERS) return false;
    for (const p of this.list) p.score = 0;
    this.round = 0;
    this.writing = null;
    this.touch();
    this.nextRound();
    return true;
  }

  backToLobby() {
    if (this.phase !== 'end') return false;
    this.clearTimer();
    this.phase = 'lobby';
    this.round = 0;
    this.writing = null;
    this.matchups = [];
    this.current = -1;
    for (const p of this.list) {
      p.score = 0;
      if (!p.connected) this.players.delete(p.id);
    }
    this.broadcast();
    return true;
  }

  nextRound() {
    this.round += 1;
    this.phase = 'intro';
    this.matchups = [];
    this.current = -1;
    this.setTimer(dur(DURATION.intro), () => this.beginAnswering());
    this.broadcast();
  }

  /** Last place writes the final prompt; earlier rounds go straight on. */
  afterScores() {
    if (this.round + 1 === ROUNDS) this.beginWriting();
    else this.nextRound();
  }

  /** Before the final round: whoever is in last place may write the final prompt. */
  beginWriting() {
    const candidates = this.connected;
    if (candidates.length === 0) return this.nextRound();
    const lowest = Math.min(...candidates.map((p) => p.score));
    const tied = candidates.filter((p) => p.score === lowest);
    const writer = tied[crypto.randomInt(tied.length)];
    this.writing = { writerId: writer.id, prompt: null };
    this.phase = 'writing';
    this.setTimer(dur(DURATION.writing), () => this.finishWriting());
    this.broadcast();
  }

  /** An empty prompt means "use a regular one". */
  submitPrompt(player, text) {
    if (this.phase !== 'writing' || !this.writing || player.id !== this.writing.writerId) return false;
    this.writing.prompt = clean(text, MAX_PROMPT) || null;
    this.touch();
    this.finishWriting();
    return true;
  }

  finishWriting() {
    if (this.phase !== 'writing') return;
    this.clearTimer();
    this.nextRound();
  }

  pickPrompts(n) {
    if (n <= 0) return [];
    let pool = PROMPTS.filter((p) => !this.usedPrompts.has(p));
    if (pool.length < n) {
      this.usedPrompts.clear();
      pool = [...PROMPTS];
    }
    const picked = shuffle(pool).slice(0, n);
    for (const p of picked) this.usedPrompts.add(p);
    return picked;
  }

  beginAnswering() {
    const ids = shuffle(this.list.map((p) => p.id));
    const custom = this.writing?.prompt ? this.writing : null;
    this.writing = null;
    const newMatchup = (prompt, playerIds, authorId = null) =>
      ({ id: uid(), prompt, authorId, playerIds, answers: {}, votes: {}, order: [], result: null });

    if (this.isFinal) {
      this.matchups = custom
        ? [newMatchup(custom.prompt, ids, custom.writerId)]
        : [newMatchup(this.pickPrompts(1)[0], ids)];
    } else {
      // Ring pairing: prompt i goes to players i and i+1, so everybody gets exactly two prompts
      // and faces two different opponents.
      const prompts = this.pickPrompts(ids.length);
      this.matchups = ids.map((id, i) => newMatchup(prompts[i], [id, ids[(i + 1) % ids.length]]));
    }
    this.phase = 'answering';
    this.setTimer(dur(this.isFinal ? DURATION.finalAnswer : DURATION.answer), () => this.endAnswering());
    this.broadcast();
  }

  submitAnswer(player, matchupId, rawText) {
    if (this.phase !== 'answering') return false;
    const m = this.matchups.find((x) => x.id === matchupId);
    if (!m || !m.playerIds.includes(player.id) || m.answers[player.id]) return false;
    const text = clean(rawText, MAX_ANSWER);
    if (!text) return false;
    m.answers[player.id] = text;
    this.touch();
    if (!this.checkProgress()) this.broadcast();
    return true;
  }

  playerFinishedAnswering(p) {
    return this.matchups.every((m) => !m.playerIds.includes(p.id) || m.answers[p.id]);
  }

  /** Ends the current phase early once everyone still connected is done. Returns true if it advanced. */
  checkProgress() {
    const active = this.connected;
    if (active.length === 0) return false;
    if (this.phase === 'answering' && active.every((p) => this.playerFinishedAnswering(p))) {
      this.endAnswering();
      return true;
    }
    if (this.phase === 'voting') {
      const m = this.matchup;
      const pending = active.filter((p) => this.canVote(p, m) && !m.votes[p.id]);
      if (pending.length === 0) {
        this.reveal();
        return true;
      }
    }
    return false;
  }

  endAnswering() {
    if (this.phase !== 'answering') return;
    this.clearTimer();
    this.current = -1;
    this.nextMatchup();
  }

  nextMatchup() {
    this.current += 1;
    const m = this.matchup;
    if (!m) return this.showScores();

    const answered = m.playerIds.filter((id) => m.answers[id]);
    if (answered.length === 0) return this.nextMatchup(); // nobody answered: skip silently
    m.order = shuffle(answered);
    if (answered.length === 1) return this.reveal(); // forfeit, no vote needed

    this.phase = 'voting';
    this.setTimer(dur(this.isFinal ? DURATION.finalVote : DURATION.vote), () => this.reveal());
    this.broadcast();
  }

  canVote(player, m) {
    if (!m || m.order.length < 2) return false;
    if (this.isFinal) return m.order.some((id) => id !== player.id);
    return !m.playerIds.includes(player.id);
  }

  submitVote(player, matchupId, optionIndex) {
    const m = this.matchup;
    if (this.phase !== 'voting' || !m || m.id !== matchupId) return false;
    if (!this.canVote(player, m) || m.votes[player.id]) return false;
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= m.order.length) return false;
    const choice = m.order[optionIndex];
    if (choice === player.id) return false;
    m.votes[player.id] = choice;
    this.touch();
    if (!this.checkProgress()) this.broadcast();
    return true;
  }

  reveal() {
    const m = this.matchup;
    if (!m) return;
    this.clearTimer();
    const mult = this.multiplier;
    const voters = Object.fromEntries(m.order.map((id) => [id, []]));
    for (const [voter, choice] of Object.entries(m.votes)) voters[choice]?.push(voter);
    const totalVotes = Object.keys(m.votes).length;

    const entries = m.order.map((id) => ({ playerId: id, voters: voters[id], points: 0, bonus: 0 }));
    let sweep = null;
    let forfeit = false;

    if (entries.length === 1) {
      forfeit = true;
      entries[0].points = FORFEIT_POINTS * mult;
    } else {
      for (const e of entries) e.points = e.voters.length * POINTS_PER_VOTE * mult;
      // A "Zinger" = one answer takes every vote (needs at least two voters to count).
      if (!this.isFinal && totalVotes >= 2) {
        const top = entries.find((e) => e.voters.length === totalVotes);
        if (top) {
          top.bonus = SWEEP_BONUS * mult;
          sweep = top.playerId;
        }
      }
    }

    for (const e of entries) {
      const p = this.players.get(e.playerId);
      if (p) p.score += e.points + e.bonus;
    }
    const maxVotes = Math.max(...entries.map((e) => e.voters.length));
    m.result = {
      entries,
      totalVotes,
      sweep,
      forfeit,
      winners: entries.filter((e) => forfeit || (maxVotes > 0 && e.voters.length === maxVotes)).map((e) => e.playerId),
      missing: m.playerIds.filter((id) => !m.answers[id])
    };

    this.phase = 'reveal';
    this.setTimer(dur(this.isFinal ? DURATION.revealFinal : DURATION.reveal), () => this.nextMatchup());
    this.broadcast();
  }

  showScores() {
    this.clearTimer();
    if (this.round >= ROUNDS) {
      this.phase = 'end';
    } else {
      this.phase = 'scores';
      this.setTimer(dur(DURATION.scores), () => this.afterScores());
    }
    this.broadcast();
  }

  // ---------- views ----------

  standings() {
    return this.list
      .map((p) => ({ id: p.id, name: p.name, color: p.color, score: p.score }))
      .sort((a, b) => b.score - a.score);
  }

  authorName(id) {
    return id ? this.players.get(id)?.name ?? null : null;
  }

  baseView() {
    const vip = this.vip;
    const w = this.writing;
    const writer = w && this.players.get(w.writerId);
    return {
      // Who is writing the final prompt (during 'writing'), and credit for it (during the final 'intro').
      writing: this.phase === 'writing' && writer
        ? { writerId: writer.id, name: writer.name, color: writer.color, maxLength: MAX_PROMPT }
        : null,
      promptsBy: this.phase === 'intro' && writer && w.prompt ? { name: writer.name, color: writer.color } : null,
      code: this.code,
      phase: this.phase,
      round: this.round,
      rounds: ROUNDS,
      final: this.isFinal,
      multiplier: this.multiplier,
      remaining: this.timer ? Math.max(0, this.deadline - Date.now()) : null,
      minPlayers: MIN_PLAYERS,
      maxPlayers: MAX_PLAYERS,
      maxAnswer: MAX_ANSWER,
      players: this.list.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        score: p.score,
        connected: p.connected,
        vip: p === vip
      }))
    };
  }

  matchupPublic(m, withResult) {
    const base = {
      id: m.id,
      index: this.current,
      count: this.matchups.length,
      prompt: m.prompt,
      author: this.authorName(m.authorId),
      options: m.order.map((id) => ({ text: m.answers[id] })),
      votesIn: Object.keys(m.votes).length,
      votersTotal: this.list.filter((p) => this.canVote(p, m)).length
    };
    if (withResult && m.result) {
      const name = (id) => this.players.get(id)?.name ?? '???';
      const color = (id) => this.players.get(id)?.color ?? '#999';
      base.result = {
        forfeit: m.result.forfeit,
        totalVotes: m.result.totalVotes,
        sweep: m.result.sweep ? name(m.result.sweep) : null,
        missing: m.result.missing.map(name),
        entries: m.result.entries.map((e) => ({
          text: m.answers[e.playerId],
          name: name(e.playerId),
          color: color(e.playerId),
          votes: e.voters.length,
          voters: e.voters.map((v) => ({ name: name(v), color: color(v) })),
          points: e.points,
          bonus: e.bonus,
          winner: m.result.winners.includes(e.playerId)
        }))
      };
    }
    return base;
  }

  hostView() {
    const v = this.baseView();
    v.role = 'host';
    if (this.phase === 'answering') {
      v.progress = this.list.map((p) => ({ id: p.id, done: this.playerFinishedAnswering(p) }));
    }
    if ((this.phase === 'voting' || this.phase === 'reveal') && this.matchup) {
      v.matchup = this.matchupPublic(this.matchup, this.phase === 'reveal');
    }
    if (this.phase === 'scores' || this.phase === 'end') v.standings = this.standings();
    return v;
  }

  playerView(p) {
    const v = this.baseView();
    v.role = 'player';
    v.me = { id: p.id, name: p.name, color: p.color, score: p.score, vip: this.vip === p };
    if (this.phase === 'answering') {
      v.prompts = this.matchups
        .filter((m) => m.playerIds.includes(p.id))
        .map((m) => ({ id: m.id, prompt: m.prompt, author: this.authorName(m.authorId), answered: Boolean(m.answers[p.id]) }));
    }
    const m = this.matchup;
    if (this.phase === 'voting' && m) {
      v.vote = {
        matchupId: m.id,
        prompt: m.prompt,
        author: this.authorName(m.authorId),
        options: m.order.map((id, index) => ({ index, text: m.answers[id], mine: id === p.id })),
        canVote: this.canVote(p, m),
        voted: Boolean(m.votes[p.id]),
        isAuthor: m.playerIds.includes(p.id) && m.order.includes(p.id)
      };
    }
    if (this.phase === 'reveal' && m?.result) {
      const mine = m.result.entries.find((e) => e.playerId === p.id);
      v.lastPoints = mine ? mine.points + mine.bonus : null;
    }
    if (this.phase === 'scores' || this.phase === 'end') {
      const s = this.standings();
      v.rank = s.findIndex((x) => x.id === p.id) + 1;
      v.standings = s;
    }
    return v;
  }

  broadcast() {
    if (this.hostSocketId) this.emit(this.hostSocketId, 'state', this.hostView());
    for (const p of this.players.values()) {
      if (p.socketId) this.emit(p.socketId, 'state', this.playerView(p));
    }
  }
}

module.exports = { Room, makeCode, clean, MIN_PLAYERS, MAX_PLAYERS, ROUNDS };
