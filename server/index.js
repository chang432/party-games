'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const { makeCode } = require('./room');

// Every game: its Room class lives in server/games/<slug>/game.js, its pages in public/<slug>/.
const GAMES = {
  sketchy: require('./games/sketchy/game').Room,
  soccer: require('./games/soccer/game').Room,
  pong: require('./games/pong/game').Room,
  wheel: require('./games/wheel/game').Room,
  firstlast: require('./games/firstlast/game').Room,
  ctf: require('./games/ctf/game').Room,
  flipcup: require('./games/flipcup/game').Room,
  bowfight: require('./games/bowfight/game').Room,
  pingpong: require('./games/pingpong/game').Room,
  skeeball: require('./games/skeeball/game').Room,
  fishing: require('./games/fishing/game').Room
};

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

/** A fingerprint of the client files. Pages reload themselves when it changes (after a deploy or
    restart with new code) so phones never keep running stale JavaScript. */
function clientVersion(dir = PUBLIC_DIR) {
  const hash = crypto.createHash('sha1');
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else hash.update(path.relative(dir, full)).update(fs.readFileSync(full));
    }
  };
  walk(dir);
  return hash.digest('hex').slice(0, 12);
}
const MAX_ROOMS = Number(process.env.MAX_ROOMS) || 500;
const ROOM_IDLE_MS = 3 * 60 * 60 * 1000; // any room untouched for 3h
const ROOM_ABANDONED_MS = 15 * 60 * 1000; // nobody connected for 15 min

function createServer() {
  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');

  const server = http.createServer(app);
  const io = new Server(server, {
    maxHttpBufferSize: 1e4,
    pingInterval: 10000,
    pingTimeout: 20000
  });

  /** @type {Map<string, import('./room').BaseRoom>} */
  const rooms = new Map();
  const emit = (socketId, event, payload) => io.to(socketId).emit(event, payload);

  // ---------- HTTP ----------

  app.get('/healthz', (_req, res) => res.json({ ok: true, rooms: rooms.size }));

  const normCode = (value) => String(value ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  const playPath = (room) => `/${room.game}/play?code=${room.code}`;

  // Which game a room code belongs to (used by the menu's "Got a room code?" box).
  app.get('/api/rooms/:code', (req, res) => {
    const room = rooms.get(normCode(req.params.code));
    if (!room) return res.status(404).json({ ok: false });
    res.json({ ok: true, game: room.game, play: playPath(room) });
  });

  app.get('/api/qr/:code', async (req, res) => {
    const code = normCode(req.params.code);
    const room = rooms.get(code);
    const base = (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    try {
      const svg = await QRCode.toString(`${base}${room ? playPath(room) : `/play?code=${code}`}`, {
        type: 'svg',
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#1b0f3b', light: '#ffffff' }
      });
      res.type('image/svg+xml').set('Cache-Control', 'public, max-age=3600').send(svg);
    } catch {
      res.status(500).end();
    }
  });

  // Always revalidate pages and scripts (cheap 304s via ETag). With a long max-age, phones and
  // the TV keep running old JS after a deploy and don't recognise new game phases.
  const noCache = (res) => res.setHeader('Cache-Control', 'no-cache');
  // The one short, typeable join link the TV shows for every game: sends the phone to the
  // game that owns the code, or back to the menu's code box if there's no such room.
  app.get('/play', (req, res) => {
    const code = normCode(req.query.code);
    const room = rooms.get(code);
    if (room) return res.redirect(302, playPath(room));
    res.redirect(302, code ? `/?missing=${code}` : '/#join');
  });
  app.get('/host', (_req, res) => res.redirect(302, '/'));

  // / is the games menu (public/index.html); each game lives in its own folder (public/sketchy/…).
  app.use(express.static(PUBLIC_DIR, { extensions: ['html'], setHeaders: noCache }));

  // ---------- sockets ----------

  const version = clientVersion();
  io.on('connection', (socket) => {
    socket.emit('version', version);
    const reply = (cb, payload) => typeof cb === 'function' && cb(payload);
    const roomOf = () => rooms.get(socket.data.code);
    const playerOf = () => roomOf()?.players.get(socket.data.playerId);

    socket.on('host:create', (payload, cb) => {
      if (socket.data.role) return reply(cb, { ok: false, error: 'Already in a room.' });
      if (rooms.size >= MAX_ROOMS) return reply(cb, { ok: false, error: 'Server is busy, try again soon.' });
      const RoomClass = GAMES[payload?.game];
      if (!RoomClass) return reply(cb, { ok: false, error: 'Unknown game.' });
      const room = new RoomClass(makeCode(rooms), emit);
      rooms.set(room.code, room);
      room.hostSocketId = socket.id;
      socket.data = { role: 'host', code: room.code };
      reply(cb, { ok: true, code: room.code, hostToken: room.hostToken });
      room.broadcast();
      room.onHostAttached();
    });

    socket.on('host:resume', (payload, cb) => {
      const room = rooms.get(String(payload?.code || '').toUpperCase());
      if (!room || room.hostToken !== payload?.hostToken) return reply(cb, { ok: false });
      if (room.game !== payload?.game) return reply(cb, { ok: false });
      room.hostSocketId = socket.id;
      socket.data = { role: 'host', code: room.code };
      room.touch();
      reply(cb, { ok: true, code: room.code, hostToken: room.hostToken });
      room.broadcast();
      room.onHostAttached();
    });

    socket.on('player:join', (payload, cb) => {
      const code = String(payload?.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) return reply(cb, { ok: false, error: `No room with code ${code || '?'}.` });
      if (socket.data.role === 'host') return reply(cb, { ok: false, error: 'This screen is the host.' });
      // A code for a different game: tell the page where that room lives.
      if (payload?.game && payload.game !== room.game) {
        return reply(cb, { ok: false, error: 'That code is for a different game.', redirect: playPath(room) });
      }
      const { player, error } = room.join(payload?.name, typeof payload?.token === 'string' ? payload.token : null);
      if (error) return reply(cb, { ok: false, error });
      socket.data = { role: 'player', code: room.code, playerId: player.id };
      reply(cb, { ok: true, code: room.code, token: player.token, name: player.name, playerId: player.id });
      room.attach(player, socket.id);
    });

    // Either the host screen or the VIP (first connected player) can drive start / play again.
    const canControl = () => {
      const room = roomOf();
      if (!room) return null;
      if (socket.data.role === 'host' && room.hostSocketId === socket.id) return room;
      if (socket.data.role === 'player' && room.vip?.id === socket.data.playerId) return room;
      return null;
    };

    socket.on('game:start', (_p, cb) => {
      const room = canControl();
      reply(cb, { ok: Boolean(room?.start()) });
    });

    socket.on('game:settings', (payload, cb) => {
      const room = canControl();
      reply(cb, { ok: Boolean(room?.updateSettings(payload)) });
    });

    // Game-specific controls from the host screen or the VIP (e.g. spinning the wheel on the TV).
    socket.on('game:action', (payload, cb) => {
      const room = canControl();
      const result = room?.controlAction(payload, socket.data.role === 'host');
      reply(cb, result && typeof result === 'object' ? result : { ok: Boolean(result) });
    });

    socket.on('game:again', (_p, cb) => {
      const room = canControl();
      reply(cb, { ok: Boolean(room?.backToLobby()) });
    });

    // Every other player:* event is game-specific (player:answer, player:clue, player:vote, …)
    // and goes to the room's handleAction. Handlers return a bool or { ok, error }.
    socket.onAny((event, ...args) => {
      if (!event.startsWith('player:') || event === 'player:join') return;
      const cb = typeof args.at(-1) === 'function' ? args.at(-1) : null;
      const payload = typeof args[0] === 'function' ? undefined : args[0];
      const room = roomOf();
      const player = playerOf();
      if (!room || !player) return reply(cb, { ok: false });
      const result = room.handleAction(event, player, payload);
      reply(cb, result && typeof result === 'object' ? result : { ok: Boolean(result) });
    });

    socket.on('disconnect', () => {
      const room = roomOf();
      if (!room) return;
      if (socket.data.role === 'host' && room.hostSocketId === socket.id) room.hostSocketId = null;
      const player = playerOf();
      if (player) room.detach(player, socket.id);
    });
  });

  // ---------- housekeeping ----------

  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) {
      const nobodyHere = !room.hostSocketId && room.connected.length === 0;
      const idle = now - room.lastActivity;
      if (idle > ROOM_IDLE_MS || (nobodyHere && idle > ROOM_ABANDONED_MS)) {
        room.destroy();
        rooms.delete(code);
      }
    }
  }, 60 * 1000);
  sweeper.unref();

  server.on('close', () => {
    clearInterval(sweeper);
    for (const room of rooms.values()) room.destroy();
  });

  return { app, server, io, rooms };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const { server, io } = createServer();
  server.listen(port, () => console.log(`Party games listening on http://localhost:${port}`));
  const shutdown = () => {
    io.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = { createServer };
