'use strict';

const http = require('http');
const path = require('path');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const { Room, makeCode } = require('./game');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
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

  /** @type {Map<string, Room>} */
  const rooms = new Map();
  const emit = (socketId, event, payload) => io.to(socketId).emit(event, payload);

  // ---------- HTTP ----------

  app.get('/healthz', (_req, res) => res.json({ ok: true, rooms: rooms.size }));

  app.get('/api/qr/:code', async (req, res) => {
    const code = String(req.params.code).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    const base = (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    try {
      const svg = await QRCode.toString(`${base}/play?code=${code}`, {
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

  app.get('/host', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'host.html')));
  app.get('/play', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'play.html')));
  app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: '1h' }));

  // ---------- sockets ----------

  io.on('connection', (socket) => {
    const reply = (cb, payload) => typeof cb === 'function' && cb(payload);
    const roomOf = () => rooms.get(socket.data.code);
    const playerOf = () => roomOf()?.players.get(socket.data.playerId);

    socket.on('host:create', (_payload, cb) => {
      if (socket.data.role) return reply(cb, { ok: false, error: 'Already in a room.' });
      if (rooms.size >= MAX_ROOMS) return reply(cb, { ok: false, error: 'Server is busy, try again soon.' });
      const room = new Room(makeCode(rooms), emit);
      rooms.set(room.code, room);
      room.hostSocketId = socket.id;
      socket.data = { role: 'host', code: room.code };
      reply(cb, { ok: true, code: room.code, hostToken: room.hostToken });
      room.broadcast();
    });

    socket.on('host:resume', (payload, cb) => {
      const room = rooms.get(String(payload?.code || '').toUpperCase());
      if (!room || room.hostToken !== payload?.hostToken) return reply(cb, { ok: false });
      room.hostSocketId = socket.id;
      socket.data = { role: 'host', code: room.code };
      room.touch();
      reply(cb, { ok: true, code: room.code, hostToken: room.hostToken });
      room.broadcast();
    });

    socket.on('player:join', (payload, cb) => {
      const code = String(payload?.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) return reply(cb, { ok: false, error: `No room with code ${code || '?'}.` });
      if (socket.data.role === 'host') return reply(cb, { ok: false, error: 'This screen is the host.' });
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

    socket.on('game:again', (_p, cb) => {
      const room = canControl();
      reply(cb, { ok: Boolean(room?.backToLobby()) });
    });

    socket.on('player:answer', (payload, cb) => {
      const room = roomOf();
      const player = playerOf();
      reply(cb, { ok: Boolean(room && player && room.submitAnswer(player, payload?.matchupId, payload?.text)) });
    });

    // Last-place player writes the final round's prompt. An empty prompt means "use a regular one".
    socket.on('player:prompt', (payload, cb) => {
      const room = roomOf();
      const player = playerOf();
      reply(cb, { ok: Boolean(room && player && room.submitPrompt(player, payload?.prompt)) });
    });

    socket.on('player:vote', (payload, cb) => {
      const room = roomOf();
      const player = playerOf();
      reply(cb, { ok: Boolean(room && player && room.submitVote(player, payload?.matchupId, payload?.option)) });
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
  server.listen(port, () => console.log(`Zinger listening on http://localhost:${port}`));
  const shutdown = () => {
    io.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = { createServer };
