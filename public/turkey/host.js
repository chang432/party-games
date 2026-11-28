/* Turkey Hunt — big-screen host view: a top-down map of the farm. The turkey only shows up
   while a pilgrim can actually see it (or when it gobbles), since everyone can see the TV. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'turkey-host';
  const TILE = 24; // map pixels per tile (then scaled up crisp)
  let state = null;
  let lastKey = null;
  let qrImg = null;
  let mapCanvas = null;
  let baseMap = null;
  let loopOn = false;
  const shown = new Map(); // id → { x, y, a, tx, ty }
  const tracers = []; // { from, to, hit, at }
  let gobble = null; // { x, y, at }
  let boostAlert = 0; // until when to show "speed boost used"
  let spotted = false;
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'turkey' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'turkey' }, (res) => {
        if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
      });
    } else create();
  });

  socket.on('state', (s) => { state = s; render(s); });
  socket.on('snap', (m) => {
    spotted = m.spotted;
    const seen = new Set();
    for (const [id, x, y, a] of m.p) {
      seen.add(id);
      const o = shown.get(id);
      if (!o) shown.set(id, { x, y, a, tx: x, ty: y });
      else { o.tx = x; o.ty = y; o.a = a; }
    }
    for (const id of shown.keys()) if (!seen.has(id)) shown.delete(id);
  });
  socket.on('shot', (s) => {
    tracers.push({ ...s, at: performance.now() });
    if (s.damage) flashHearts();
  });
  socket.on('gobble', (g) => { gobble = { ...g, at: performance.now() }; });
  socket.on('boost', (b) => { boostAlert = Date.now() + b.ms; });

  const joinHost = () => `${location.host}/play`;
  function qrFor(code) {
    if (!qrImg || qrImg.dataset.code !== code) {
      qrImg = h('img', { src: `/api/qr/${code}`, alt: `QR code to join room ${code}` });
      qrImg.dataset.code = code;
    }
    return qrImg;
  }
  const hearts = (s) => '❤️'.repeat(Math.max(0, s.hp)) + '🤍'.repeat(Math.max(0, s.rules.turkeyHp - s.hp));
  function flashHearts() {
    const el = $('.tk-tv-hearts');
    if (!el) return;
    el.classList.remove('hurt'); void el.offsetWidth; el.classList.add('hurt');
  }

  // ---------- map drawing ----------

  function ensureMap() {
    if (!baseMap) {
      baseMap = document.createElement('canvas');
      baseMap.width = TurkeyWorld.W * TILE;
      baseMap.height = TurkeyWorld.H * TILE;
      TurkeyRender.drawMap(baseMap.getContext('2d'), TILE);
    }
    if (!mapCanvas) {
      mapCanvas = h('canvas', { class: 'tk-tv-map', width: baseMap.width, height: baseMap.height });
    }
    return mapCanvas;
  }

  function drawFrame(dt) {
    const s = state;
    const g = mapCanvas.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(baseMap, 0, 0);
    const k = 1 - Math.exp(-dt * 14);
    const now = performance.now();
    const byId = new Map(s.players.map((p) => [p.id, p]));
    // Shot tracers
    for (let i = tracers.length - 1; i >= 0; i--) {
      const t = tracers[i];
      const age = (now - t.at) / 1000;
      if (age > 0.5) { tracers.splice(i, 1); continue; }
      g.globalAlpha = 1 - age / 0.5;
      g.strokeStyle = t.hit ? '#ff3b3b' : '#fff3a0';
      g.lineWidth = t.hit ? 4 : 2;
      g.beginPath();
      g.moveTo(t.from[0] * TILE, t.from[1] * TILE);
      g.lineTo(t.to[0] * TILE, t.to[1] * TILE);
      g.stroke();
      if (t.damage) {
        g.fillStyle = '#ff3b3b';
        for (let j = 0; j < 8; j++) {
          const ang = (j / 8) * Math.PI * 2;
          g.fillRect(t.to[0] * TILE + Math.cos(ang) * age * 60 - 3, t.to[1] * TILE + Math.sin(ang) * age * 60 - 3, 6, 6);
        }
      }
    }
    g.globalAlpha = 1;
    // Gobble ping: rings where the turkey was
    if (gobble && now - gobble.at < 2500) {
      const age = (now - gobble.at) / 2500;
      g.strokeStyle = `rgba(255, 80, 80, ${1 - age})`;
      g.lineWidth = 4;
      for (const r of [age, (age + 0.33) % 1, (age + 0.66) % 1]) {
        g.beginPath(); g.arc(gobble.x * TILE, gobble.y * TILE, 8 + r * TILE * 3, 0, Math.PI * 2); g.stroke();
      }
    }
    // Players
    for (const [id, o] of shown) {
      o.x += (o.tx - o.x) * k;
      o.y += (o.ty - o.y) * k;
      const p = byId.get(id);
      const turkey = id === s.turkeyId;
      const img = TurkeyRender.SPRITES[turkey ? 'turkey' : 'pilgrim'];
      const hgt = turkey ? TILE * 1.3 : TILE * 1.4;
      const wid = hgt * (img.width / img.height);
      // View direction tick
      g.strokeStyle = turkey ? '#f0a030' : 'rgba(255,255,255,0.8)';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(o.x * TILE, o.y * TILE);
      g.lineTo((o.x + Math.cos(o.a) * 0.9) * TILE, (o.y + Math.sin(o.a) * 0.9) * TILE);
      g.stroke();
      g.drawImage(img, o.x * TILE - wid / 2, o.y * TILE - hgt / 2, wid, hgt);
      g.font = '900 13px ui-rounded, system-ui, sans-serif';
      g.textAlign = 'center';
      const label = p?.name ?? '';
      const tw = g.measureText(label).width + 8;
      g.fillStyle = turkey ? 'rgba(214,58,58,0.85)' : 'rgba(27,15,59,0.75)';
      g.fillRect(o.x * TILE - tw / 2, o.y * TILE + hgt / 2, tw, 16);
      g.fillStyle = '#fff8ec';
      g.fillText(label, o.x * TILE, o.y * TILE + hgt / 2 + 12);
    }
    const status = $('#tk-spotted');
    if (status) {
      const gobbling = gobble && now - gobble.at < 2500;
      const zooming = Date.now() < boostAlert;
      status.textContent = spotted ? '👀 Turkey spotted!' : gobbling ? '🔊 GOBBLE GOBBLE!' : zooming ? '💨 The turkey is boosting!' : 'The turkey is hiding…';
      status.classList.toggle('on', spotted || gobbling || zooming);
    }
    const hs = $('#tk-tv-headstart');
    if (hs) {
      const left = Math.ceil((headStartEnd - Date.now()) / 1000);
      hs.hidden = !(s.phase === 'playing' && left > 0);
      hs.textContent = `Turkey head start: ${left}`;
    }
  }

  let headStartEnd = 0;
  let lastT = performance.now();
  function loop() {
    if (!state || !['countdown', 'playing'].includes(state.phase) || !mapCanvas?.isConnected) { loopOn = false; return; }
    const now = performance.now();
    drawFrame(Math.min(0.1, (now - lastT) / 1000));
    lastT = now;
    requestAnimationFrame(loop);
  }

  // ---------- screens ----------

  function top(s) {
    const live = s.phase === 'countdown' || s.phase === 'playing';
    return h('header', { class: 'host-top' },
      h('h1', { class: 'logo small tk-logo', text: 'Turkey Hunt' }),
      live && h('div', { class: 'tk-tv-status' },
        h('span', { class: 'tk-tv-hearts', text: hearts(s) }),
        h('span', { class: 'timer', 'data-timer': '' })),
      s.phase !== 'lobby' && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
    );
  }

  function lobby(s) {
    const slots = [];
    for (let i = 0; i < s.maxPlayers; i++) {
      const p = s.players[i];
      slots.push(p
        ? h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': p.color } }, p.vip ? '★ ' : '', p.name)
        : h('div', { class: 'slot', text: 'waiting…' }));
    }
    const count = s.players.filter((p) => p.connected).length;
    return h('div', { class: 'lobby' },
      h('div', { class: 'join-box' },
        h('div', { class: 'url' }, 'Go to ', h('b', { text: joinHost() })),
        h('div', { class: 'muted', text: 'and enter the room code' }),
        h('div', { class: 'room-code' }, [...s.code].map((c) => h('span', { text: c }))),
        h('div', { class: 'muted', text: 'or scan to join' }),
        h('div', { class: 'qr' }, qrFor(s.code))
      ),
      h('div', null,
        h('div', { class: 'slots stagger' }, slots),
        h('div', { class: 'lobby-actions' },
          h('div', { class: 'sk-rounds' },
            h('span', { class: 'muted', text: 'Turkey must survive:' }),
            s.durationOptions.map((n) => h('button', {
              class: `btn ${n === s.settings.duration ? '' : 'ghost'} sk-round-btn`, text: `${n}s`,
              onclick: () => socket.emit('game:settings', { duration: n })
            }))),
          h('button', { class: 'btn', disabled: count < s.minPlayers, onclick: () => socket.emit('game:start'), text: count < s.minPlayers ? `Need ${s.minPlayers - count} more player${s.minPlayers - count === 1 ? '' : 's'}` : 'Start the hunt!' }),
          h('div', { class: 'muted', text: `One random player becomes a very fast turkey. Pilgrims need ${s.rules.turkeyHp} hits to win.` })
        )
      )
    );
  }

  function stage(s) {
    const turkey = s.players.find((p) => p.id === s.turkeyId);
    const pilgrims = s.players.filter((p) => p.id !== s.turkeyId).sort((a, b) => b.hits - a.hits);
    const overlay = s.phase === 'countdown' && h('div', { class: 'tk-tv-overlay' },
      h('div', { class: 'tk-reveal-emoji', text: '🦃' }),
      h('p', { class: 'headline', text: `${turkey?.name ?? '???'} is the turkey!` }),
      h('p', { class: 'subline', text: `Pilgrims: land ${s.rules.turkeyHp} hits. Turkey: survive ${s.settings.duration} seconds.` }),
      h('div', { class: 'tk-reveal-count', 'data-countdown': '' }));
    return h('div', { class: 'tk-tv-stage' },
      h('div', { class: 'tk-tv-map-wrap' }, ensureMap(), overlay,
        h('div', { id: 'tk-tv-headstart', class: 'tk-headstart', hidden: true })),
      h('aside', { class: 'tk-tv-side' },
        h('div', { id: 'tk-spotted', class: 'tk-spotted' }),
        h('div', { class: 'tk-tv-turkey' }, '🦃 ', h('b', { text: turkey?.name ?? '' }),
          h('div', { class: 'tk-tv-boosts', text: `💨 Boosts: ${'●'.repeat(s.boostsLeft)}${'○'.repeat(Math.max(0, s.rules.boosts - s.boostsLeft))}` })),
        h('div', { class: 'step', text: 'Pilgrims · hits' }),
        pilgrims.map((p) => h('div', { class: `tk-tv-row${p.connected ? '' : ' off'}` },
          h('span', { text: `🎩 ${p.name}` }), h('b', { text: '🎯'.repeat(p.hits) || '–' }))))
    );
  }

  function end(s) {
    const r = s.result || {};
    const turkey = s.players.find((p) => p.id === s.turkeyId);
    const killer = s.players.find((p) => p.id === r.killerId);
    const sorted = [...s.players].sort((a, b) => b.score - a.score);
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: r.winner === 'turkey' ? '🦃' : r.winner === 'pilgrims' ? '🍗' : '🪶' }),
      h('p', { class: 'headline', text: r.winner === 'turkey' ? `${turkey?.name} the turkey escaped!`
        : r.winner === 'pilgrims' ? `${killer?.name ?? 'The pilgrims'} bagged the turkey!` : 'The turkey flew the coop' }),
      h('p', { class: 'subline', text: r.winner === 'pilgrims' ? 'Turkey dinner for everyone (except the turkey).' : r.winner === 'turkey' ? 'Gobble gobble. Better luck next year, pilgrims.' : 'The turkey left the game.' }),
      h('div', { class: 'board stagger' },
        sorted.map((p, i) => {
          const max = Math.max(1, sorted[0]?.score ?? 1);
          return h('div', { class: 'board-row', style: { '--c': p.color } },
            h('span', { text: `${i + 1}.` }), h('span', { class: 'name', text: `${p.name}${p.id === s.turkeyId ? ' 🦃' : ''}` }),
            h('div', null, h('div', { class: 'bar', style: { width: `${(p.score / max) * 100}%` } })),
            h('span', { class: 'score', text: fmt(p.score) }));
        })),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again (new turkey)', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' }))
    );
  }

  const screens = { lobby, countdown: stage, playing: stage, end };

  setInterval(() => {
    const el = $('[data-countdown]');
    if (el && Timer.deadline) el.textContent = Math.max(1, Math.ceil((Timer.deadline - Date.now()) / 1000));
  }, 100);

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    const isStage = screens[s.phase] === stage;
    const key = `${s.code}:${isStage ? 'map' : s.phase}`;
    if (key !== lastKey && s.phase === 'countdown') { shown.clear(); tracers.length = 0; gobble = null; }
    const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}${isStage ? ' tk-tv-screen' : ''}` },
      (screens[s.phase] || (() => h('div')))(s));
    lastKey = key;
    app.replaceChildren(top(s), wrap);
    if (s.phase === 'playing') headStartEnd = Date.now() + s.headStart;
    Timer.set(s.remaining);
    if (isStage && !loopOn) { loopOn = true; lastT = performance.now(); requestAnimationFrame(loop); }
  }
})();
