'use strict';

// Sketchy: everyone first writes 2 things to draw, then players take turns drawing one of
// those prompts on their phone while everyone else guesses. The drawing streams live to the TV
// and to every phone. Faster guesses score more, and the drawer scores for every player who
// gets it. Letters are revealed as time runs low. Whoever wrote the prompt can't guess it.
// The built-in word list is only a fallback, once the players' prompts run out.

const { BaseRoom, clean, shuffle, pick, dur } = require('../../room');
const WORDS = [...new Set(require('./words'))];

const DURATION = {
  choose: 15000,
  draw: 80000,
  turnEnd: 6000,
  hintTick: 1000,
  drawerGrace: 10000 // a drawer who drops (screen lock, refresh) gets this long to come back
};

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 12;
const ROUND_OPTIONS = [1, 2, 3];
const DEFAULT_ROUNDS = 2;
const WORD_CHOICES = 3;
const PROMPTS_EACH = 2;
const MAX_PROMPT = 30;
const MAX_GUESS = 40;
const GUESS_COOLDOWN_MS = 350;
const FEED_LIMIT = 40;

// Drawing: coordinates are integers on a 1000 × 750 (4:3) grid; widths in the same units.
const CANVAS_W = 1000;
const CANVAS_H = 750;
const PALETTE = [
  '#1b1b1b', '#ffffff', '#8a8a8a', '#e53935', '#fb8c00', '#fdd835',
  '#43a047', '#1e88e5', '#8e24aa', '#6d4c41', '#f48fb1', '#80deea'
];
const SIZES = [6, 14, 32];
const MAX_OPS = 8000; // per turn
const MAX_POINTS_PER_OP = 200;

const normGuess = (s) =>
  String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

function levenshtein(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

function validOp(op) {
  if (!op || typeof op !== 'object') return null;
  const { s, c, w, p } = op;
  if (!Number.isInteger(s) || s < 0 || s > 1e9) return null;
  if (!PALETTE.includes(c) || !SIZES.includes(w)) return null;
  if (!Array.isArray(p) || p.length < 2 || p.length % 2 || p.length > MAX_POINTS_PER_OP * 2) return null;
  const pts = new Array(p.length);
  for (let i = 0; i < p.length; i++) {
    const v = p[i];
    if (!Number.isFinite(v)) return null;
    pts[i] = Math.max(0, Math.min(i % 2 ? CANVAS_H : CANVAS_W, Math.round(v)));
  }
  return { s, c, w, p: pts };
}

class Room extends BaseRoom {
  static GAME = 'sketchy';
  static MIN_PLAYERS = MIN_PLAYERS;
  static MAX_PLAYERS = MAX_PLAYERS;

  constructor(code, emit) {
    super(code, emit);
    this.settings = { rounds: DEFAULT_ROUNDS };
    this.usedWords = new Set();
    this.ticker = null;
    this.drawerGrace = null;
    this.resetGame();
  }

  resetGame() {
    this.stopTicker();
    this.seating = [];
    this.turnIndex = -1;
    this.turn = null;
    this.lastTurn = null;
    this.submissions = new Map(); // playerId -> [prompt, prompt]
    this.prompts = []; // { text, authorIds, used }
  }

  get totalTurns() { return this.settings.rounds * this.seating.length; }
  get roundNumber() {
    return this.seating.length && this.turnIndex >= 0 ? Math.floor(this.turnIndex / this.seating.length) + 1 : 0;
  }
  get drawer() { return this.turn ? this.players.get(this.turn.drawerId) : null; }

  destroy() {
    super.destroy();
    this.stopTicker();
    clearTimeout(this.drawerGrace);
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
    for (const p of this.list) p.score = 0;
    this.seating = shuffle(this.list.map((p) => p.id));
    this.phase = 'writing';
    this.broadcast();
    return true;
  }

  // ---------- writing prompts ----------

  submitPrompts(player, payload) {
    if (this.phase !== 'writing' || !this.seating.includes(player.id)) return { ok: false };
    const raw = Array.isArray(payload?.prompts) ? payload.prompts.slice(0, PROMPTS_EACH) : [];
    const prompts = raw.map((t) => clean(t, MAX_PROMPT));
    if (prompts.length !== PROMPTS_EACH || prompts.some((t) => normGuess(t).length < 2)) {
      return { ok: false, error: `Write ${PROMPTS_EACH} things to draw (at least 2 letters each).` };
    }
    if (new Set(prompts.map(normGuess)).size !== prompts.length) return { ok: false, error: 'Write two different things.' };
    this.submissions.set(player.id, prompts);
    this.touch();
    if (this.seating.every((id) => this.submissions.has(id))) this.beginDrawing();
    else this.broadcast();
    return { ok: true };
  }

  /** Back to editing (only while others are still writing). */
  unsubmitPrompts(player) {
    if (this.phase !== 'writing' || !this.submissions.has(player.id)) return false;
    this.submissions.delete(player.id);
    this.broadcast();
    return true;
  }

  /** Host (or VIP) can go ahead without players who are stuck or gone. */
  startWithoutWaiting() {
    if (this.phase !== 'writing' || this.submissions.size < MIN_PLAYERS) return false;
    this.beginDrawing();
    return true;
  }

  controlAction(payload) {
    if (payload?.type === 'startDrawing') return this.startWithoutWaiting();
    return false;
  }

  beginDrawing() {
    const byText = new Map();
    for (const [authorId, list] of this.submissions) {
      for (const text of list) {
        const key = normGuess(text);
        const existing = byText.get(key);
        if (existing) existing.authorIds.push(authorId); // two people wrote the same thing
        else byText.set(key, { text, authorIds: [authorId], used: false });
      }
    }
    this.prompts = shuffle([...byText.values()]);
    this.nextTurn();
  }

  backToLobby() {
    if (this.phase !== 'end') return false;
    this.clearTimer();
    this.resetGame();
    this.phase = 'lobby';
    for (const p of this.list) if (!p.connected) this.players.delete(p.id);
    this.broadcast();
    this.sendCanvas();
    return true;
  }

  /** Up to n unused player prompts the drawer didn't write; built-in words only once those run out. */
  pickChoices(drawerId, n) {
    const mine = this.prompts.filter((pr) => !pr.used && !pr.authorIds.includes(drawerId));
    if (mine.length) return shuffle(mine).slice(0, n);
    let pool = WORDS.filter((w) => !this.usedWords.has(w));
    if (pool.length < n) { this.usedWords.clear(); pool = WORDS; }
    return shuffle(pool).slice(0, n).map((text) => ({ text, authorIds: [], used: false }));
  }

  nextTurn() {
    this.stopTicker();
    this.clearTimer();
    this.turnIndex += 1;
    if (this.turnIndex >= this.totalTurns) return this.endGame();
    const drawerId = this.seating[this.turnIndex % this.seating.length];
    if (!this.players.get(drawerId)?.connected) return this.nextTurn(); // skip players who left

    this.turn = {
      drawerId,
      choices: this.pickChoices(drawerId, WORD_CHOICES),
      word: null,
      authorIds: [],
      ops: [],
      guessed: new Map(), // playerId -> points, in the order they guessed
      revealed: new Set(), // letter indexes shown as hints
      feed: [],
      feedSeq: 0,
      startedAt: 0,
      duration: 0
    };
    this.phase = 'choosing';
    this.setTimer(dur(DURATION.choose), () => this.chooseWord(this.drawer, null));
    this.sendCanvas();
    this.broadcast();
  }

  chooseWord(player, index) {
    if (this.phase !== 'choosing' || !player || player.id !== this.turn.drawerId) return false;
    const t = this.turn;
    const i = Number.isInteger(index) && index >= 0 && index < t.choices.length ? index : pick([...t.choices.keys()]);
    const choice = t.choices[i];
    choice.used = true;
    t.word = choice.text;
    t.authorIds = choice.authorIds;
    if (!choice.authorIds.length) this.usedWords.add(t.word);
    t.startedAt = Date.now();
    t.duration = dur(DURATION.draw);
    this.phase = 'drawing';
    this.setTimer(t.duration, () => this.endTurn('time'));
    this.ticker = setInterval(() => this.tickHints(), dur(DURATION.hintTick));
    this.ticker.unref?.();
    this.touch();
    this.broadcast();
    return true;
  }

  stopTicker() {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
  }

  /** Reveal a letter at 50% of the time and another at 75% (only for longer words). */
  tickHints() {
    const t = this.turn;
    if (this.phase !== 'drawing' || !t?.word) return;
    const letters = [...t.word].map((ch, i) => (/[a-z0-9]/i.test(ch) ? i : -1)).filter((i) => i >= 0);
    const maxHints = letters.length <= 3 ? 0 : letters.length <= 5 ? 1 : 2;
    const elapsed = (Date.now() - t.startedAt) / t.duration;
    const wanted = Math.min(maxHints, elapsed >= 0.75 ? 2 : elapsed >= 0.5 ? 1 : 0);
    let changed = false;
    while (t.revealed.size < wanted) {
      const hidden = letters.filter((i) => !t.revealed.has(i));
      if (!hidden.length) break;
      t.revealed.add(pick(hidden));
      changed = true;
    }
    if (changed) this.broadcast();
  }

  mask() {
    const t = this.turn;
    if (!t?.word) return null;
    return [...t.word].map((ch, i) => (/[a-z0-9]/i.test(ch) ? (t.revealed.has(i) ? ch : '_') : ch));
  }

  addFeed(entry) {
    const t = this.turn;
    t.feed.push({ id: ++t.feedSeq, ...entry });
    if (t.feed.length > FEED_LIMIT) t.feed.shift();
  }

  guess(player, raw) {
    const t = this.turn;
    if (this.phase !== 'drawing' || !t?.word) return { ok: false };
    if (player.id === t.drawerId) return { ok: false, error: 'You’re the one drawing!' };
    if (t.guessed.has(player.id)) return { ok: false, error: 'You already got it!' };
    if (t.authorIds.includes(player.id)) return { ok: false, error: 'You wrote this one!' };
    const now = Date.now();
    if (now - (player.lastGuessAt || 0) < GUESS_COOLDOWN_MS) return { ok: false, error: 'Slow down!' };
    player.lastGuessAt = now;
    const text = clean(raw, MAX_GUESS);
    const g = normGuess(text);
    if (!g) return { ok: false };
    const w = normGuess(t.word);
    this.touch();

    if (g === w) {
      const frac = Math.max(0, Math.min(1, this.remaining / t.duration));
      const points = Math.round(50 + 250 * frac);
      t.guessed.set(player.id, points);
      player.score += points;
      this.addFeed({ kind: 'correct', name: player.name, color: player.color });
      if (!this.checkAllGuessed()) this.broadcast();
      return { ok: true, result: 'correct', points };
    }
    // Close guesses stay private: showing "bananas" in the feed would give it away.
    if (w.length >= 4 && levenshtein(g, w) === 1) return { ok: true, result: 'close' };
    this.addFeed({ kind: 'guess', name: player.name, color: player.color, text });
    this.broadcast();
    return { ok: true, result: 'wrong' };
  }

  checkAllGuessed() {
    if (this.phase !== 'drawing') return false;
    const guessers = this.connected.filter((p) => p.id !== this.turn.drawerId && !this.turn.authorIds.includes(p.id));
    if (guessers.length > 0 && guessers.every((p) => this.turn.guessed.has(p.id))) {
      this.endTurn('all');
      return true;
    }
    return false;
  }

  onPlayerLeft(player) {
    if (!this.turn) return;
    if (player.id === this.turn.drawerId && (this.phase === 'choosing' || this.phase === 'drawing')) {
      // Don't end the turn on a blip: only if they're still gone after the grace period.
      clearTimeout(this.drawerGrace);
      const turnIndex = this.turnIndex;
      this.drawerGrace = setTimeout(() => {
        if (this.turnIndex === turnIndex && !player.connected) this.endTurn('drawer-left');
      }, dur(DURATION.drawerGrace));
    } else {
      this.checkAllGuessed();
    }
  }

  endTurn(reason) {
    if (this.phase !== 'drawing' && this.phase !== 'choosing') return;
    clearTimeout(this.drawerGrace);
    this.clearTimer();
    this.stopTicker();
    const t = this.turn;
    const drawer = this.drawer;
    const drawerPoints = t.word ? 50 * t.guessed.size : 0;
    if (drawer) drawer.score += drawerPoints;
    this.lastTurn = {
      word: t.word, // null if the drawer left before choosing
      drawerId: t.drawerId,
      drawerPoints,
      authorIds: t.authorIds,
      reason,
      guessers: [...t.guessed].map(([id, points]) => ({ id, points }))
    };
    this.phase = 'turnEnd';
    this.setTimer(dur(DURATION.turnEnd), () => this.nextTurn());
    this.broadcast();
  }

  endGame() {
    this.stopTicker();
    this.clearTimer();
    this.phase = 'end';
    this.broadcast();
  }

  // ---------- drawing ----------

  draw(player, payload) {
    const t = this.turn;
    if (this.phase !== 'drawing' || player.id !== t?.drawerId) return false;
    if (payload?.action === 'clear') {
      t.ops = [];
      this.sendCanvas();
      return true;
    }
    if (payload?.action === 'undo') {
      const last = t.ops.at(-1)?.s;
      if (last != null) t.ops = t.ops.filter((op) => op.s !== last);
      this.sendCanvas();
      return true;
    }
    const ops = (Array.isArray(payload?.ops) ? payload.ops : []).slice(0, 20).map(validOp).filter(Boolean);
    if (!ops.length || t.ops.length + ops.length > MAX_OPS) return false;
    t.ops.push(...ops);
    this.touch();
    // Relay to everyone but the drawer (their phone already drew it).
    const msg = { turn: this.turnIndex, ops };
    if (this.hostSocketId) this.emit(this.hostSocketId, 'draw', msg);
    for (const p of this.players.values()) if (p.socketId && p.id !== player.id) this.emit(p.socketId, 'draw', msg);
    return true;
  }

  canvasMsg() {
    return { turn: this.turnIndex, ops: this.turn?.ops ?? [] };
  }

  /** Full redraw (new turn, undo, clear) for everyone, or for one socket that just (re)connected. */
  sendCanvas(socketId) {
    const msg = this.canvasMsg();
    if (socketId) return this.emit(socketId, 'canvas', msg);
    if (this.hostSocketId) this.emit(this.hostSocketId, 'canvas', msg);
    for (const p of this.players.values()) if (p.socketId) this.emit(p.socketId, 'canvas', msg);
  }

  attach(player, socketId) {
    super.attach(player, socketId);
    this.sendCanvas(socketId);
  }

  onHostAttached() {
    if (this.hostSocketId) this.sendCanvas(this.hostSocketId);
  }

  handleAction(event, player, payload) {
    switch (event) {
      case 'player:prompts': return this.submitPrompts(player, payload);
      case 'player:edit': return this.unsubmitPrompts(player);
      case 'player:choose': return this.chooseWord(player, payload?.index);
      case 'player:guess': return this.guess(player, payload?.text);
      case 'player:draw': return this.draw(player, payload);
      default: return false;
    }
  }

  // ---------- views ----------

  baseView() {
    const t = this.turn;
    const inTurn = this.phase === 'choosing' || this.phase === 'drawing' || this.phase === 'turnEnd';
    return {
      code: this.code,
      game: this.game,
      phase: this.phase,
      remaining: this.remaining,
      minPlayers: this.minPlayers,
      maxPlayers: this.maxPlayers,
      settings: this.settings,
      roundOptions: ROUND_OPTIONS,
      promptsEach: PROMPTS_EACH,
      maxPrompt: MAX_PROMPT,
      submittedCount: this.submissions.size,
      round: this.roundNumber,
      rounds: this.settings.rounds,
      turnNumber: this.turnIndex + 1,
      totalTurns: this.totalTurns,
      maxGuess: MAX_GUESS,
      palette: PALETTE,
      sizes: SIZES,
      canvas: { w: CANVAS_W, h: CANVAS_H },
      players: this.playersView().map((p) => ({
        ...p,
        writing: this.phase === 'writing' && this.seating.includes(p.id),
        submitted: this.submissions.has(p.id),
        drawing: inTurn && t?.drawerId === p.id,
        guessed: inTurn && Boolean(t?.guessed.has(p.id))
      })),
      drawerId: inTurn ? t?.drawerId ?? null : null,
      mask: this.phase === 'drawing' ? this.mask() : null,
      feed: inTurn ? t?.feed ?? [] : [],
      lastTurn: this.phase === 'turnEnd' || this.phase === 'end' ? this.lastTurn : null,
      standings: this.phase === 'end' ? [...this.list].sort((a, b) => b.score - a.score).map((p) => ({ id: p.id, name: p.name, color: p.color, score: p.score })) : null
    };
  }

  hostView() {
    return { ...this.baseView(), role: 'host' };
  }

  playerView(p) {
    const v = this.baseView();
    const t = this.turn;
    const isDrawer = Boolean(t && t.drawerId === p.id && (this.phase === 'choosing' || this.phase === 'drawing'));
    const guessed = Boolean(t?.guessed.has(p.id));
    const isAuthor = Boolean(this.phase === 'drawing' && t?.authorIds.includes(p.id));
    v.role = 'player';
    v.me = {
      id: p.id, name: p.name, color: p.color, score: p.score, vip: this.vip === p,
      isDrawer,
      isAuthor,
      submitted: this.submissions.get(p.id) ?? null,
      guessed: this.phase === 'drawing' && guessed,
      turnPoints: guessed ? t.guessed.get(p.id) : null
    };
    v.choices = isDrawer && this.phase === 'choosing' ? t.choices.map((c) => c.text) : null;
    // The drawer and the prompt's author always see the word; guessers see it once they've got it.
    v.word = this.phase === 'drawing' && (isDrawer || isAuthor || guessed) ? t.word : null;
    return v;
  }
}

module.exports = { Room, MIN_PLAYERS, MAX_PLAYERS, PALETTE, SIZES, normGuess, levenshtein };
