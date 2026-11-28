/* Turkey Hunt — phone controller: a pixelated first-person view with touch controls. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'turkey-player';
  const NAME_KEY = 'party-name';
  connectionBanner(socket);

  const params = new URLSearchParams(location.search);
  const urlCode = (params.get('code') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

  let session = null;
  try { session = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch {}
  if (urlCode && session && session.code !== urlCode) session = null;

  let state = null;
  let lastKey = null;
  let joinError = '';
  let joining = false;

  socket.on('connect', () => {
    if (session) join(session.code, session.name, session.token, true);
    else if (!state) renderJoin();
  });
  socket.on('state', (s) => { state = s; render(); });

  function join(code, name, token, silent) {
    joining = true;
    socket.emit('player:join', { code, name, token, game: 'turkey' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/turkey/play?code=${res.code}`);
        return;
      }
      if (silent) {
        session = null;
        localStorage.removeItem(STORE_KEY);
        joinError = res?.error?.startsWith('No room') ? 'That game has ended. Join a new room!' : res?.error || '';
      } else {
        joinError = res?.error || 'Could not join.';
      }
      state = null;
      lastKey = null;
      renderJoin();
    });
  }

  function leave() {
    localStorage.removeItem(STORE_KEY);
    location.href = '/turkey/play';
  }

  function renderJoin() {
    if ($('#join-form')) {
      $('#join-error').hidden = !joinError;
      $('#join-error').textContent = joinError;
      $('#join-btn').disabled = false;
      return;
    }
    lastKey = 'join';
    const codeInput = h('input', {
      class: 'code-input', id: 'code', maxLength: 4, autocomplete: 'off', autocapitalize: 'characters',
      spellcheck: 'false', placeholder: 'ABCD', value: urlCode || session?.code || ''
    });
    const nameInput = h('input', {
      class: 'name-input', id: 'name', maxLength: 12, autocomplete: 'nickname', autocapitalize: 'characters',
      placeholder: 'YOUR NAME', value: localStorage.getItem(NAME_KEY) || localStorage.getItem('zinger-name') || ''
    });
    codeInput.addEventListener('input', () => { codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z]/g, ''); });
    const flag = (input, msg) => {
      joinError = msg;
      renderJoin();
      input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
      input.focus();
    };
    app.replaceChildren(h('form', {
      id: 'join-form', class: 'screen',
      onsubmit: (e) => {
        e.preventDefault();
        if (joining) return;
        const code = codeInput.value.trim();
        const name = nameInput.value.trim();
        if (code.length !== 4) return flag(codeInput, 'Room codes are 4 letters.');
        if (!name) return flag(nameInput, 'Pick a name.');
        $('#join-btn').disabled = true;
        join(code, name, null, false);
      }
    },
      h('div', { class: 'center' }, h('h1', { class: 'logo tk-logo', text: 'Turkey Hunt' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    ));
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- live game ----------

  const SEND_MS = 50;
  const TURN_PER_PX = 0.009;
  const KEY_TURN = 2.6; // rad / s
  const me = { x: 0, y: 0, a: 0 };
  const others = new Map(); // id → { x, y, a, tx, ty, moving }
  const input = { fx: 0, fy: 0, turn: 0 }; // stick forward/strafe (−1…1), pending turn (rad)
  const keys = new Set();
  const fx = { kick: 0, flash: 0, hurt: 0, hit: 0, boost: 0 };
  let boostEnd = 0;
  let headStartEnd = 0;
  let lastSent = 0;
  let sentKey = '';
  let lastFire = 0;
  let gobbleUntil = 0;
  let gobbleAt = null;
  let view = null;
  let minimap = null;
  let loopOn = false;
  let roundKey = null;

  const live = () => state && (state.phase === 'countdown' || state.phase === 'playing');
  const frozen = () => !state || state.phase !== 'playing' || (state.me.role === 'pilgrim' && Date.now() < headStartEnd);

  socket.on('snap', (m) => {
    if (!state) return;
    const seen = new Set();
    for (const [id, x, y, a] of m.p) {
      seen.add(id);
      if (id === state.me.id) continue;
      const o = others.get(id);
      if (!o) others.set(id, { x, y, a, tx: x, ty: y, moving: false });
      else { o.moving = Math.hypot(x - o.tx, y - o.ty) > 0.01; o.tx = x; o.ty = y; o.a = a; }
    }
    for (const id of others.keys()) if (!seen.has(id)) others.delete(id);
  });
  socket.on('fix', (p) => { me.x = p.x; me.y = p.y; });
  socket.on('gobble', (g) => { gobbleUntil = Date.now() + 2500; gobbleAt = g; banner('GOBBLE GOBBLE! 🦃', 1500); });
  socket.on('shot', (s) => {
    if (s.damage && state?.me.role === 'turkey') { fx.hurt = 1; banner(s.hp > 0 ? `You’re hit! ${'❤️'.repeat(s.hp)} left` : 'You’re hit!', 1200); }
  });

  function boost() {
    if (state?.me.role !== 'turkey' || frozen()) return;
    if (Date.now() < boostEnd) return;
    if (!(state.boostsLeft > 0)) { banner('No boosts left!', 900); return; }
    boostEnd = Date.now() + state.rules.boostMs; // start right away; the server confirms
    state.boostsLeft -= 1;
    updateBoostButton();
    banner('ZOOM! 💨', 900);
    socket.emit('player:boost', null, (res) => {
      if (!res?.ok) { boostEnd = 0; banner(res?.error || 'Can’t boost', 900); }
    });
  }

  function updateBoostButton() {
    const btn = $('#tk-boost');
    if (!btn || !state) return;
    const left = state.boostsLeft ?? 0;
    $('#tk-boost-count').textContent = '●'.repeat(left) + '○'.repeat(Math.max(0, state.rules.boosts - left));
    btn.disabled = left <= 0;
    btn.classList.toggle('on', Date.now() < boostEnd);
  }

  function fire() {
    if (state?.me.role !== 'pilgrim' || frozen()) return;
    const now = Date.now();
    if (now - lastFire < state.rules.fireCooldownMs) return;
    lastFire = now;
    fx.kick = 1;
    fx.flash = 1;
    socket.emit('player:shoot', { a: me.a }, (res) => {
      if (res?.damage) { fx.hit = 1; banner('HIT! 🎯', 700); }
      else if (res?.hit) banner('Grazed it!', 600);
    });
  }

  let bannerTimer = null;
  function banner(text, ms) {
    const el = $('#tk-banner');
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  function step(dt) {
    // Turning: drags + arrow keys
    let turn = input.turn;
    input.turn = 0;
    if (keys.has('ArrowLeft') || keys.has('KeyQ')) turn -= KEY_TURN * dt;
    if (keys.has('ArrowRight') || keys.has('KeyE')) turn += KEY_TURN * dt;
    me.a = TurkeyWorld.normAngle(me.a + turn);
    // Moving: stick + WASD
    let f = input.fy;
    let s = input.fx;
    if (keys.has('KeyW') || keys.has('ArrowUp')) f += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) f -= 1;
    if (keys.has('KeyD')) s += 1;
    if (keys.has('KeyA')) s -= 1;
    const len = Math.hypot(f, s);
    if (len > 1) { f /= len; s /= len; }
    if (!frozen() && len > 0.05) {
      const boosted = Date.now() < boostEnd ? state.rules.boostMultiplier : 1;
      const speed = state.me.role === 'turkey' ? state.rules.turkeySpeed * boosted : state.rules.pilgrimSpeed;
      const dx = (Math.cos(me.a) * f + Math.cos(me.a + Math.PI / 2) * s) * speed * dt;
      const dy = (Math.sin(me.a) * f + Math.sin(me.a + Math.PI / 2) * s) * speed * dt;
      [me.x, me.y] = TurkeyWorld.move(me.x, me.y, dx, dy);
    }
    // Others glide towards their latest reported spot
    const k = 1 - Math.exp(-dt * 14);
    for (const o of others.values()) { o.x += (o.tx - o.x) * k; o.y += (o.ty - o.y) * k; }
    // Tell the server (often while moving, now and then when still)
    const now = Date.now();
    const key = `${me.x.toFixed(2)},${me.y.toFixed(2)},${me.a.toFixed(2)}`;
    if (now - lastSent > SEND_MS && (key !== sentKey || now - lastSent > 500)) {
      lastSent = now;
      sentKey = key;
      socket.emit('player:move', { x: me.x, y: me.y, a: me.a });
    }
    fx.boost = Date.now() < boostEnd ? Math.min(1, (boostEnd - Date.now()) / 400) : 0;
    for (const n of ['kick', 'flash', 'hurt', 'hit']) fx[n] = Math.max(0, fx[n] - dt * (n === 'flash' ? 12 : n === 'kick' ? 5 : 2));
  }

  function drawMinimap() {
    if (!minimap) return;
    const g = minimap.getContext('2d');
    const size = 4;
    if (!minimap._base) {
      const base = document.createElement('canvas');
      base.width = TurkeyWorld.W * size;
      base.height = TurkeyWorld.H * size;
      TurkeyRender.drawMap(base.getContext('2d'), size);
      minimap._base = base;
    }
    g.drawImage(minimap._base, 0, 0);
    const dot = (x, y, col, r = 2) => { g.fillStyle = col; g.fillRect(Math.round(x * size) - r, Math.round(y * size) - r, r * 2, r * 2); };
    if (state.me.role === 'pilgrim') {
      for (const [id, o] of others) if (id !== state.turkeyId) dot(o.x, o.y, '#9ad1ff');
      if (gobbleAt && Date.now() < gobbleUntil && Math.floor(Date.now() / 200) % 2) dot(gobbleAt.x, gobbleAt.y, '#ff3b3b', 3);
    }
    dot(me.x, me.y, '#fff');
    g.strokeStyle = '#fff';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(me.x * size, me.y * size);
    g.lineTo((me.x + Math.cos(me.a) * 2) * size, (me.y + Math.sin(me.a) * 2) * size);
    g.stroke();
  }

  let lastFrame = performance.now();
  function loop() {
    if (!live()) { loopOn = false; return; }
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    step(dt);
    if (state.me.role === 'turkey') updateBoostButton();
    if (view) {
      const list = [...others].map(([id, o]) => ({ x: o.x, y: o.y, moving: o.moving, kind: id === state.turkeyId ? 'turkey' : 'pilgrim' }));
      view.render({ ...me, role: state.me.role }, list, fx);
    }
    drawMinimap();
    const hs = $('#tk-headstart');
    if (hs) {
      const left = Math.ceil((headStartEnd - Date.now()) / 1000);
      const show = state.phase === 'playing' && left > 0;
      hs.hidden = !show;
      if (show) hs.textContent = state.me.role === 'pilgrim' ? `Head start for the turkey… ${left}` : `RUN! Pilgrims released in ${left}`;
    }
    requestAnimationFrame(loop);
  }
  function startLoop() {
    if (loopOn) return;
    loopOn = true;
    lastFrame = performance.now();
    requestAnimationFrame(loop);
  }

  // Touch controls: left half = movement stick, right half = look. Pointer events give each finger its own id.
  function attachControls(stickArea, lookArea) {
    const knob = stickArea.querySelector('.tk-knob');
    const ring = stickArea.querySelector('.tk-ring');
    let stickId = null;
    let origin = null;
    const R = 48;
    stickArea.addEventListener('pointerdown', (e) => {
      if (stickId != null) return;
      e.preventDefault();
      stickId = e.pointerId;
      stickArea.setPointerCapture(e.pointerId);
      const r = stickArea.getBoundingClientRect();
      origin = { x: e.clientX, y: e.clientY };
      Object.assign(ring.style, { display: 'block', left: `${e.clientX - r.left}px`, top: `${e.clientY - r.top}px` });
      Object.assign(knob.style, { display: 'block', left: `${e.clientX - r.left}px`, top: `${e.clientY - r.top}px` });
    });
    stickArea.addEventListener('pointermove', (e) => {
      if (e.pointerId !== stickId) return;
      e.preventDefault();
      let dx = e.clientX - origin.x;
      let dy = e.clientY - origin.y;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      input.fx = dx / R;
      input.fy = -dy / R;
      const r = stickArea.getBoundingClientRect();
      Object.assign(knob.style, { left: `${origin.x + dx - r.left}px`, top: `${origin.y + dy - r.top}px` });
    });
    const endStick = (e) => {
      if (e.pointerId !== stickId) return;
      stickId = null;
      input.fx = 0;
      input.fy = 0;
      ring.style.display = 'none';
      knob.style.display = 'none';
    };
    stickArea.addEventListener('pointerup', endStick);
    stickArea.addEventListener('pointercancel', endStick);

    let lookId = null;
    let lastX = 0;
    lookArea.addEventListener('pointerdown', (e) => {
      if (lookId != null || e.target.closest('.tk-fire')) return;
      e.preventDefault();
      lookId = e.pointerId;
      lookArea.setPointerCapture(e.pointerId);
      lastX = e.clientX;
    });
    lookArea.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lookId) return;
      e.preventDefault();
      input.turn += (e.clientX - lastX) * TURN_PER_PX;
      lastX = e.clientX;
    });
    const endLook = (e) => { if (e.pointerId === lookId) lookId = null; };
    lookArea.addEventListener('pointerup', endLook);
    lookArea.addEventListener('pointercancel', endLook);
  }

  window.addEventListener('keydown', (e) => {
    if (!live() || e.target.closest?.('input')) return;
    if (e.code === 'Space') { e.preventDefault(); fire(); return; }
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') { boost(); return; }
    keys.add(e.code);
    if (e.code.startsWith('Arrow')) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  // ---------- screens ----------

  const screen = (...kids) => h('main', { class: 'screen enter' }, kids);

  function lobbyScreen(s) {
    const count = s.players.filter((p) => p.connected).length;
    const vip = s.players.find((p) => p.vip);
    return screen(
      h('div', { class: 'big-emoji', text: '🦃' }),
      h('h2', { class: 'center', text: `You’re in, ${s.me.name}!` }),
      h('p', { class: 'center muted', text: `${count} player${count === 1 ? '' : 's'} · one of you will be the turkey…` }),
      h('p', { class: 'center muted small', text: 'Tip: turn your phone sideways for the best view.' }),
      s.me.vip
        ? h('button', {
          class: 'btn block', disabled: count < s.minPlayers, text: count < s.minPlayers ? `Need ${s.minPlayers - count} more` : 'Start the hunt!',
          onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); }
        })
        : h('p', { class: 'center muted', text: `Waiting for ${vip?.name ?? 'the ★ player'} to start.` }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  function hearts(hp, max) {
    return '❤️'.repeat(Math.max(0, hp)) + '🤍'.repeat(Math.max(0, max - hp));
  }

  function gameScreen(s) {
    view = TurkeyRender.createView();
    minimap = h('canvas', { class: 'tk-minimap', width: TurkeyWorld.W * 4, height: TurkeyWorld.H * 4 });
    const turkey = s.me.role === 'turkey';
    const stick = h('div', { class: 'tk-stick' }, h('div', { class: 'tk-ring' }), h('div', { class: 'tk-knob' }), h('span', { class: 'tk-hint', text: 'move' }));
    const look = h('div', { class: 'tk-look' },
      h('span', { class: 'tk-hint', text: 'drag to look' }),
      !turkey && h('button', { class: 'tk-fire', type: 'button', text: '🔥', 'aria-label': 'Fire', onpointerdown: (e) => { e.preventDefault(); fire(); } }),
      turkey && h('button', { class: 'tk-fire tk-boost', id: 'tk-boost', type: 'button', 'aria-label': 'Speed boost', onpointerdown: (e) => { e.preventDefault(); boost(); } },
        h('span', { text: '💨' }), h('span', { id: 'tk-boost-count', class: 'tk-boost-count' })));
    attachControls(stick, look);
    const reveal = s.phase === 'countdown' && h('div', { class: 'tk-reveal' },
      h('div', { class: 'tk-reveal-emoji', text: turkey ? '🦃' : '🎩' }),
      h('h2', { text: turkey ? 'You’re the TURKEY!' : 'You’re a PILGRIM' }),
      h('p', { text: turkey
        ? `You’re fast. Run, hide and survive ${s.settings.duration} seconds. ${s.rules.turkeyHp} hits and you’re dinner.`
        : `Find the turkey and blast it ${s.rules.turkeyHp} times before time runs out. It gets a head start!` }),
      h('div', { class: 'tk-reveal-count', 'data-countdown': '' }));
    return h('main', { class: `tk-game ${turkey ? 'is-turkey' : 'is-pilgrim'}` },
      view.canvas,
      h('div', { class: 'tk-hud' },
        h('span', { class: 'tk-role', text: turkey ? '🦃 TURKEY' : '🎩 PILGRIM' }),
        h('span', { class: 'tk-hp', id: 'tk-hp', text: hearts(s.hp, s.rules.turkeyHp) }),
        h('span', { class: 'timer', 'data-timer': '' })),
      minimap,
      h('div', { id: 'tk-headstart', class: 'tk-headstart', hidden: true }),
      h('div', { id: 'tk-banner', class: 'tk-banner', hidden: true }),
      h('div', { class: 'tk-controls' }, stick, look),
      reveal
    );
  }

  function endScreen(s) {
    const r = s.result || {};
    const iWasTurkey = s.me.role === 'turkey';
    const killer = s.players.find((p) => p.id === r.killerId);
    const won = (r.winner === 'turkey' && iWasTurkey) || (r.winner === 'pilgrims' && !iWasTurkey);
    const title = r.winner === 'turkey' ? 'The turkey escaped!' : r.winner === 'pilgrims' ? 'Turkey dinner! 🍗' : 'The turkey flew the coop';
    const sorted = [...s.players].sort((a, b) => b.score - a.score);
    return screen(
      h('div', { class: 'big-emoji', text: r.winner === 'turkey' ? '🦃' : r.winner === 'pilgrims' ? '🍗' : '🪶' }),
      h('h2', { class: 'center', text: title }),
      h('p', { class: 'center', text: r.winner ? (won ? 'You win!' : 'You lose!') : '' }),
      killer && h('p', { class: 'center muted', text: `${killer.name} landed the final shot.` }),
      h('div', { class: 'mini-board' },
        sorted.map((p, i) => h('div', { class: p.id === s.me.id ? 'me' : '', style: { '--c': p.color } },
          h('span', { text: `${i + 1}. ${p.name}${p.id === s.turkeyId ? ' 🦃' : ''}` }), h('span', { text: `${p.score} pt${p.score === 1 ? '' : 's'}` })))),
      s.me.vip && h('button', { class: 'btn block', text: 'Play again (new turkey)', onclick: () => socket.emit('game:again') }),
      !s.me.vip && h('p', { class: 'center muted', text: 'The ★ player can start another hunt.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  setInterval(() => {
    const el = $('[data-countdown]');
    if (el && Timer.deadline) el.textContent = Math.max(1, Math.ceil((Timer.deadline - Date.now()) / 1000));
  }, 100);

  // ---------- render ----------

  function render() {
    const s = state;
    if (!s || s.role !== 'player') return;
    let key;
    let build;
    switch (s.phase) {
      case 'lobby':
        key = `lobby:${s.me.vip}:${s.players.filter((p) => p.connected).length}`;
        build = () => lobbyScreen(s);
        break;
      case 'countdown':
      case 'playing':
        key = `game:${s.phase}`;
        build = () => gameScreen(s);
        break;
      case 'end':
        key = `end:${s.me.vip}`;
        build = () => endScreen(s);
        break;
      default:
        if (reloadForUnknownPhase(s.phase)) return;
        key = `unknown:${s.phase}`;
        build = () => screen(h('h2', { class: 'center', text: 'Hang tight…' }));
    }
    // New round: start from where the server put us.
    const rk = `${s.turkeyId}:${s.phase === 'lobby' || s.phase === 'end' ? s.phase : 'live'}`;
    if (rk !== roundKey) {
      roundKey = rk;
      if (live()) { me.x = s.me.x; me.y = s.me.y; me.a = s.me.a; others.clear(); }
    }
    if (s.phase === 'playing') headStartEnd = Date.now() + s.headStart;
    if (key !== lastKey) {
      lastKey = key;
      document.body.classList.toggle('tk-playing', live());
      app.replaceChildren(build());
    }
    const hp = $('#tk-hp');
    if (hp) hp.textContent = hearts(s.hp, s.rules.turkeyHp);
    if (s.phase === 'countdown') boostEnd = 0;
    if (s.boosting > 0) boostEnd = Math.max(boostEnd, Date.now() + s.boosting); // e.g. after a reconnect
    updateBoostButton();
    Timer.set(s.remaining);
    if (live()) startLoop();
  }
})();
