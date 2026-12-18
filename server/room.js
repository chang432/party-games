'use strict';

// Shared plumbing for every game: room codes, players joining/reconnecting, the VIP,
// timers and broadcasting views. Each game extends BaseRoom with its own phases.

const crypto = require('crypto');

// TIME_SCALE lets tests (or impatient hosts) speed up every timer.
const SCALE = Number(process.env.TIME_SCALE) > 0 ? Number(process.env.TIME_SCALE) : 1;
const dur = (n) => Math.max(30, Math.round(n * SCALE));

const LOBBY_GRACE = 45000;
const MAX_NAME = 12;
const COLORS = [
  '#ff5d73', '#ffb627', '#3ddc97', '#4cc9f0', '#b388ff', '#ff8fab',
  '#f9f871', '#7bf1a8', '#ff9f43', '#a0e7ff', '#e0aaff', '#c5f277',
  '#ffffff', '#90a4ff' // extra colours for games that allow more than 12 players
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

const pick = (arr) => arr[crypto.randomInt(arr.length)];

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

class BaseRoom {
  /** Subclasses set these. */
  static GAME = 'base';
  static MIN_PLAYERS = 3;
  static MAX_PLAYERS = 12;

  constructor(code, emit) {
    this.code = code;
    this.game = this.constructor.GAME;
    this.emit = emit; // (socketId, event, payload) => void
    this.hostToken = uid();
    this.hostSocketId = null;
    this.players = new Map();
    this.phase = 'lobby';
    this.timer = null;
    this.deadline = 0;
    this.touch();
  }

  touch() { this.lastActivity = Date.now(); }

  get list() { return [...this.players.values()]; }
  get connected() { return this.list.filter((p) => p.connected); }
  get vip() { return this.list.find((p) => p.connected) || null; }
  get minPlayers() { return this.constructor.MIN_PLAYERS; }
  get maxPlayers() { return this.constructor.MAX_PLAYERS; }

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

  get remaining() {
    return this.timer ? Math.max(0, this.deadline - Date.now()) : null;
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
    if (this.players.size >= this.maxPlayers) return { error: 'That room is full.' };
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
      }, dur(LOBBY_GRACE));
    } else {
      this.onPlayerLeft(player);
    }
    this.broadcast();
  }

  /** Mid-game disconnect hook (e.g. end a phase early if everyone left is done). */
  onPlayerLeft(_player) {}

  /** Drops disconnected players and checks the head count. Returns false if the game can't start. */
  prepareStart() {
    if (this.phase !== 'lobby') return false;
    for (const p of this.list) if (!p.connected) this.players.delete(p.id);
    if (this.players.size < this.minPlayers) return false;
    this.touch();
    return true;
  }

  /** Called after the host screen connects or reconnects (e.g. to send it a canvas). */
  onHostAttached() {}

  /** Lobby settings from the host/VIP (e.g. number of rounds). Return true if accepted. */
  updateSettings(_settings) {
    return false;
  }

  /** Game-specific controls from the host screen or the VIP (`game:action`). Return bool or { ok, error }. */
  controlAction(_payload, _byHost) {
    return false;
  }

  /** Game-specific socket events (anything `player:*` other than join). Return bool or { ok, error }. */
  handleAction(_event, _player, _payload) {
    return false;
  }

  // ---------- views ----------

  playersView() {
    const vip = this.vip;
    return this.list.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      score: p.score,
      connected: p.connected,
      vip: p === vip
    }));
  }

  hostView() { return {}; }
  playerView(_player) { return {}; }

  broadcast() {
    if (this.hostSocketId) this.emit(this.hostSocketId, 'state', this.hostView());
    for (const p of this.players.values()) {
      if (p.socketId) this.emit(p.socketId, 'state', this.playerView(p));
    }
  }
}

module.exports = { BaseRoom, makeCode, clean, shuffle, pick, uid, dur, COLORS };
