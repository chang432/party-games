/* Turkey Hunt — big-screen host view: a top-down map of the farm showing the pilgrims.
   Turkeys are hidden (everyone can see the TV) except during the one gobble a third of the
   way through, and shots only flash at the shooter. */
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
  const flashes = []; // muzzle flashes { from, at }
  const feed = []; // recent events { text, at }
  let boostAlert = 0; // until when to show "speed boost used"
  let gobble = null; // { spots, at, ms }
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
    const seen = new Set();
    for (const [id, x, y, a] of m.p) {
      seen.add(id);
      const o = shown.get(id);
      if (!o) shown.set(id, { x, y, a, tx: x, ty: y });
      else { o.tx = x; o.ty = y; o.a = a; }
    }
    for (const id of shown.keys()) if (!seen.has(id)) shown.delete(id);
  });
  const nameOf = (id) => state?.players.find((p) => p.id === id)?.name ?? '?';
  function addFeed(text) {
    feed.unshift({ text, at: Date.now() });
    feed.length = Math.min(feed.length, 5);
    renderFeed();
  }
  socket.on('shot', (s) => {
    flashes.push({ from: s.from, at: performance.now() });
    if (s.killed) addFeed(`🍗 ${nameOf(s.by)} bagged ${nameOf(s.turkeyId)}!`);
    else if (s.damage) { addFeed(`🎯 ${nameOf(s.by)} hit a turkey!`); flashHearts(); }
  });
  socket.on('gobble', (g) => { gobble = { ...g, at: performance.now() }; addFeed('🔊 GOBBLE GOBBLE! The turkeys gave themselves away!'); });
  socket.on('boost', (b) => { boostAlert = Date.now() + b.ms; addFeed('💨 A turkey is boosting!'); });

  const joinHost = () => `${location.host}/play`;
  function qrFor(code) {
    if (!qrImg || qrImg.dataset.code !== code) {
      qrImg = h('img', { src: `/api/qr/${code}`, alt: `QR code to join room ${code}` });
      qrImg.dataset.code = code;
    }
    return qrImg;
  }
  const heartRow = (hp, max) => '❤️'.repeat(Math.max(0, hp)) + '🤍'.repeat(Math.max(0, max - hp));
  const hearts = (s) => s.turkeys.map((t) => (t.alive ? `🦃${heartRow(t.hp, s.rules.turkeyHp)}` : '🍗')).join('   ');
  function renderFeed() {
    const el = $('#tk-feed');
    if (el) el.replaceChildren(...feed.map((f) => h('div', { class: 'tk-feed-row', text: f.text })));
  }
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
    // Muzzle flashes at the shooter (never a tracer: it could point at a turkey)
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i];
      const age = (now - f.at) / 1000;
      if (age > 0.4) { flashes.splice(i, 1); continue; }
      g.globalAlpha = 1 - age / 0.4;
      g.fillStyle = '#fff3a0';
      g.beginPath(); g.arc(f.from[0] * TILE, f.from[1] * TILE, 6 + age * 40, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
    // The gobble: rings where each turkey was
    if (gobble && now - gobble.at < gobble.ms) {
      const age = (now - gobble.at) / gobble.ms;
      g.lineWidth = 5;
      for (const spot of gobble.spots) {
        g.strokeStyle = `rgba(255, 70, 70, ${1 - age})`;
        for (const r of [age, (age + 0.33) % 1, (age + 0.66) % 1]) {
          g.beginPath(); g.arc(spot.x * TILE, spot.y * TILE, 8 + r * TILE * 3, 0, Math.PI * 2); g.stroke();
        }
        const img = TurkeyRender.SPRITES.turkey;
        g.globalAlpha = 1 - age;
        g.drawImage(img, spot.x * TILE - 16, spot.y * TILE - 14, 32, 28);
        g.globalAlpha = 1;
      }
    }
    // Players
    for (const [id, o] of shown) {
      o.x += (o.tx - o.x) * k;
      o.y += (o.ty - o.y) * k;
      const p = byId.get(id);
      const turkey = false; // the TV never receives turkeys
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
      const zooming = Date.now() < boostAlert;
      const gobbling = gobble && now - gobble.at < gobble.ms;
      const alive = s.turkeys.filter((t) => t.alive).length;
      status.textContent = gobbling ? '🔊 GOBBLE GOBBLE!' : zooming ? '💨 A turkey is boosting!' : `${alive} turkey${alive === 1 ? '' : 's'} hiding somewhere…`;
      status.classList.toggle('on', zooming || gobbling);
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

  // ---------- explore mode: walk the farm in first person ----------
  // Local to the host page only (nothing is sent to the server).
  // Keyboard: WASD/arrows to move, Q/E to turn, Shift to run, Esc to leave.
  // Mouse: drag or click-to-lock to look. Touch: left half is a move stick, right half drags to look.

  let explore = null;

  function openExplore() {
    if (explore) return;
    const touch = matchMedia('(any-pointer: coarse)').matches || navigator.maxTouchPoints > 0;
    const view = TurkeyRender.createView();
    ensureMap();
    const mini = h('canvas', { class: 'tk-minimap tk-explore-mini', width: baseMap.width, height: baseMap.height });
    const close = h('button', { class: 'btn ghost tk-explore-close', type: 'button', text: 'Close ✕', onclick: () => closeExplore() });
    const stickArea = h('div', { class: 'tk-explore-stick' }, h('div', { class: 'tk-ring' }), h('div', { class: 'tk-knob' }),
      h('span', { class: 'tk-explore-tip', text: 'drag to move' }));
    const lookArea = h('div', { class: 'tk-explore-look' }, touch && h('span', { class: 'tk-explore-tip', text: 'drag to look' }));
    let running = false;
    const runBtn = touch && h('button', { class: 'tk-fire tk-explore-run', type: 'button', text: '💨', 'aria-label': 'Run',
      onpointerdown: (e) => { e.preventDefault(); e.stopPropagation(); running = !running; runBtn.classList.toggle('on', running); } });
    const pad = h('div', { class: `tk-explore-pad${touch ? ' touch' : ''}` }, touch && stickArea, lookArea, runBtn);
    const root = h('div', { class: 'tk-explore' }, view.canvas, pad, mini,
      !touch && h('div', { class: 'tk-explore-hint', text: 'WASD / arrows to move · drag or click to look · Shift to run · Esc to exit' }),
      close);
    const [sx, sy] = TurkeyWorld.PILGRIM_SPAWNS[0];
    const cam = { x: sx, y: sy, a: -Math.PI / 4 };
    const keys = new Set();
    const stick = { fx: 0, fy: 0 }; // touch stick: strafe / forward, −1…1
    // A few props so the farm doesn't feel empty: turkeys at their spawns
    const props = TurkeyWorld.TURKEY_SPAWNS.map(([x, y]) => ({ x, y, kind: 'turkey' }));

    const onKey = (e) => {
      if (e.key === 'Escape') { closeExplore(); return; }
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (e.type === 'keydown') keys.add(k); else keys.delete(k);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
    };
    const onLockedMove = (e) => { if (document.pointerLockElement === lookArea) cam.a += e.movementX * 0.004; };
    const onBlur = () => { keys.clear(); stick.fx = stick.fy = 0; };

    // Look: any pointer dragging on the look area. A mouse click also grabs pointer lock.
    let lookId = null;
    let lastX = 0;
    lookArea.addEventListener('pointerdown', (e) => {
      if (lookId != null) return;
      e.preventDefault();
      if (e.pointerType === 'mouse' && !touch) { lookArea.requestPointerLock?.(); }
      lookId = e.pointerId;
      lastX = e.clientX;
      try { lookArea.setPointerCapture(e.pointerId); } catch {}
    });
    lookArea.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lookId || document.pointerLockElement === lookArea) return;
      e.preventDefault();
      cam.a += (e.clientX - lastX) * (e.pointerType === 'mouse' ? 0.006 : 0.008);
      lastX = e.clientX;
    });
    const endLook = (e) => { if (e.pointerId === lookId) lookId = null; };
    lookArea.addEventListener('pointerup', endLook);
    lookArea.addEventListener('pointercancel', endLook);

    // Move: a floating stick wherever the left thumb lands
    if (touch) {
      const ring = stickArea.querySelector('.tk-ring');
      const knob = stickArea.querySelector('.tk-knob');
      const R = 48;
      let stickId = null;
      let origin = null;
      const place = (el, x, y) => { const r = stickArea.getBoundingClientRect(); Object.assign(el.style, { display: 'block', left: `${x - r.left}px`, top: `${y - r.top}px` }); };
      stickArea.addEventListener('pointerdown', (e) => {
        if (stickId != null) return;
        e.preventDefault();
        stickId = e.pointerId;
        origin = { x: e.clientX, y: e.clientY };
        try { stickArea.setPointerCapture(e.pointerId); } catch {}
        place(ring, e.clientX, e.clientY);
        place(knob, e.clientX, e.clientY);
      });
      stickArea.addEventListener('pointermove', (e) => {
        if (e.pointerId !== stickId) return;
        e.preventDefault();
        let dx = e.clientX - origin.x;
        let dy = e.clientY - origin.y;
        const d = Math.hypot(dx, dy);
        if (d > R) { dx *= R / d; dy *= R / d; }
        stick.fx = dx / R;
        stick.fy = -dy / R;
        place(knob, origin.x + dx, origin.y + dy);
      });
      const endStick = (e) => {
        if (e.pointerId !== stickId) return;
        stickId = null;
        stick.fx = stick.fy = 0;
        ring.style.display = knob.style.display = 'none';
      };
      stickArea.addEventListener('pointerup', endStick);
      stickArea.addEventListener('pointercancel', endStick);
    }

    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('mousemove', onLockedMove);
    window.addEventListener('blur', onBlur);
    document.body.classList.add('tk-exploring');
    document.body.append(root);

    let last = performance.now();
    let raf = 0;
    const step = () => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const has = (...ks) => ks.some((k) => keys.has(k));
      if (has('ArrowLeft', 'q')) cam.a -= 2.4 * dt;
      if (has('ArrowRight', 'e')) cam.a += 2.4 * dt;
      let fwd = (has('w', 'ArrowUp') ? 1 : 0) - (has('s', 'ArrowDown') ? 1 : 0) + stick.fy;
      let side = (has('d') ? 1 : 0) - (has('a') ? 1 : 0) + stick.fx;
      const mag = Math.hypot(fwd, side);
      if (mag > 1) { fwd /= mag; side /= mag; } // the stick is analog; keys are full speed
      if (mag > 0.05) {
        const speed = (keys.has('Shift') || running ? TurkeyWorld.RULES.turkeySpeed : TurkeyWorld.RULES.pilgrimSpeed) * dt;
        const c = Math.cos(cam.a), s = Math.sin(cam.a);
        [cam.x, cam.y] = TurkeyWorld.move(cam.x, cam.y, (c * fwd - s * side) * speed, (s * fwd + c * side) * speed);
      }
      view.render({ ...cam, role: 'explore' }, props);
      // Minimap with a "you are here" marker
      const g = mini.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(baseMap, 0, 0);
      g.strokeStyle = '#fff'; g.lineWidth = 4;
      g.beginPath(); g.moveTo(cam.x * TILE, cam.y * TILE);
      g.lineTo((cam.x + Math.cos(cam.a) * 1.4) * TILE, (cam.y + Math.sin(cam.a) * 1.4) * TILE); g.stroke();
      g.fillStyle = '#f2c14e';
      g.beginPath(); g.arc(cam.x * TILE, cam.y * TILE, TILE * 0.4, 0, Math.PI * 2); g.fill();
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);

    explore = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('mousemove', onLockedMove);
      window.removeEventListener('blur', onBlur);
      if (document.pointerLockElement) document.exitPointerLock();
      document.body.classList.remove('tk-exploring');
      root.remove();
    };
  }

  function closeExplore() {
    if (!explore) return;
    explore();
    explore = null;
  }

  const exploreBtn = () => h('button', { class: 'btn ghost', text: '🗺️ Explore the map', onclick: openExplore });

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
          exploreBtn(),
          h('button', { class: 'btn', disabled: count < s.minPlayers, onclick: () => socket.emit('game:start'), text: count < s.minPlayers ? `Need ${s.minPlayers - count} more player${s.minPlayers - count === 1 ? '' : 's'}` : 'Start the hunt!' }),
          h('div', { class: 'muted', text: `${count >= 4 ? 'Two players become' : 'One player becomes'} very fast turkeys that can jump and boost. Pilgrims need ${s.rules.turkeyHp} hits on each.` })
        )
      )
    );
  }

  function stage(s) {
    const tIds = new Set(s.turkeys.map((t) => t.id));
    const names = s.turkeys.map((t) => s.players.find((p) => p.id === t.id)?.name ?? '???');
    const pilgrims = s.players.filter((p) => !tIds.has(p.id)).sort((a, b) => b.hits - a.hits);
    const many = s.turkeys.length > 1;
    const overlay = s.phase === 'countdown' && h('div', { class: 'tk-tv-overlay' },
      h('div', { class: 'tk-reveal-emoji', text: many ? '🦃🦃' : '🦃' }),
      h('p', { class: 'headline', text: `${names.join(' & ')} ${many ? 'are the turkeys' : 'is the turkey'}!` }),
      h('p', { class: 'subline', text: `Pilgrims: land ${s.rules.turkeyHp} hits on ${many ? 'each turkey' : 'the turkey'}. Turkeys: survive ${s.settings.duration} seconds.` }),
      h('p', { class: 'muted', text: 'Turkeys stay hidden on this screen, except for one GOBBLE a third of the way through!' }),
      h('div', { class: 'tk-reveal-count', 'data-countdown': '' }));
    return h('div', { class: 'tk-tv-stage' },
      h('div', { class: 'tk-tv-map-wrap' }, ensureMap(), overlay,
        h('div', { id: 'tk-tv-headstart', class: 'tk-headstart', hidden: true })),
      h('aside', { class: 'tk-tv-side' },
        h('div', { id: 'tk-spotted', class: 'tk-spotted' }),
        h('div', { class: 'step', text: many ? 'Turkeys' : 'Turkey' }),
        s.turkeys.map((t, i) => h('div', { class: `tk-tv-row turkey${t.alive ? '' : ' down'}` },
          h('span', { text: `${t.alive ? '🦃' : '🍗'} ${names[i]}` }),
          h('span', { class: 'tk-tv-turkey-stats', text: t.alive ? `${heartRow(t.hp, s.rules.turkeyHp)}  💨${'●'.repeat(t.boostsLeft)}${'○'.repeat(Math.max(0, s.rules.boosts - t.boostsLeft))}` : t.fled ? 'fled' : 'bagged' }))),
        h('div', { class: 'step', text: 'Pilgrims · hits' }),
        pilgrims.map((p) => h('div', { class: `tk-tv-row${p.connected ? '' : ' off'}` },
          h('span', { text: `🎩 ${p.name}` }), h('b', { text: '🎯'.repeat(p.hits) || '–' }))),
        h('div', { id: 'tk-feed', class: 'tk-feed' }))
    );
  }

  function end(s) {
    const r = s.result || {};
    const tIds = new Set(s.turkeys.map((t) => t.id));
    const nameOfId = (id) => s.players.find((p) => p.id === id)?.name ?? '?';
    const many = s.turkeys.length > 1;
    const survivors = s.turkeys.filter((t) => t.alive).map((t) => nameOfId(t.id));
    const sorted = [...s.players].sort((a, b) => b.score - a.score);
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: r.winner === 'turkeys' ? '🦃' : r.winner === 'pilgrims' ? '🍗' : '🪶' }),
      h('p', { class: 'headline', text: r.winner === 'turkeys' ? `${survivors.join(' & ')} escaped!`
        : r.winner === 'pilgrims' ? (many ? 'Both turkeys bagged!' : 'The turkey is bagged!') : 'The turkeys flew the coop' }),
      h('p', { class: 'subline', text: (r.kills || []).map((k) => `${nameOfId(k.by)} bagged ${nameOfId(k.turkeyId)}`).join(' · ')
        || (r.winner === 'turkeys' ? 'Gobble gobble. Better luck next year, pilgrims.' : '') }),
      h('div', { class: 'board stagger' },
        sorted.map((p, i) => {
          const max = Math.max(1, sorted[0]?.score ?? 1);
          return h('div', { class: 'board-row', style: { '--c': p.color } },
            h('span', { text: `${i + 1}.` }), h('span', { class: 'name', text: `${p.name}${tIds.has(p.id) ? ' 🦃' : ''}` }),
            h('div', null, h('div', { class: 'bar', style: { width: `${(p.score / max) * 100}%` } })),
            h('span', { class: 'score', text: fmt(p.score) }));
        })),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again (new turkeys)', onclick: () => socket.emit('game:again') }),
        exploreBtn(),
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
    if (s.phase === 'countdown' || s.phase === 'playing') closeExplore(); // the hunt needs the TV
    const isStage = screens[s.phase] === stage;
    const key = `${s.code}:${isStage ? 'map' : s.phase}`;
    if (key !== lastKey && s.phase === 'countdown') { shown.clear(); flashes.length = 0; feed.length = 0; gobble = null; }
    const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}${isStage ? ' tk-tv-screen' : ''}` },
      (screens[s.phase] || (() => h('div')))(s));
    lastKey = key;
    app.replaceChildren(top(s), wrap);
    renderFeed();
    if (s.phase === 'playing') headStartEnd = Date.now() + s.headStart;
    Timer.set(s.remaining);
    if (isStage && !loopOn) { loopOn = true; lastT = performance.now(); requestAnimationFrame(loop); }
  }
})();
