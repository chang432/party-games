/* Beer Pong — phone controller: pick a team, then pull back and release to throw. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'pong-player';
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
  let scene = null;
  let sceneTeam = null;
  let aim = null; // { angle, power } while pulling back
  let throwing = false;

  socket.on('connect', () => {
    if (session) join(session.code, session.name, session.token, true);
    else if (!state) renderJoin();
  });
  socket.on('state', (s) => { state = s; render(); });

  function join(code, name, token, silent) {
    joining = true;
    socket.emit('player:join', { code, name, token, game: 'pong' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/pong/play?code=${res.code}`);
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
    location.href = '/pong/play';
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
      h('div', { class: 'center' }, h('h1', { class: 'logo pg-logo', text: 'Beer Pong' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    ));
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- throwing ----------

  const PULL_FRACTION = 0.42; // a pull this fraction of the pad's width = full power

  function ensureScene(s) {
    if (scene && sceneTeam === s.me.team) return scene;
    sceneTeam = s.me.team;
    const view = s.me.team === 'L'
      ? { x0: 20, x1: 600, y0: 150, y1: 600 }
      : { x0: 400, x1: 980, y0: 150, y1: 600, flip: true };
    scene = Pong.createScene({ world: s.world, teams: s.teams, view });
    return scene;
  }

  function attachPad(pad) {
    let start = null;
    const aimFrom = (e) => {
      const px = start.x - e.clientX; // pull back → throw forward
      const py = start.y - e.clientY;
      const full = pad.clientWidth * PULL_FRACTION;
      const power = Math.min(1, Math.hypot(px, py) / full);
      const angle = Math.max(-Math.PI / 2, Math.min(0, Math.atan2(py, px)));
      return { angle, power };
    };
    pad.addEventListener('pointerdown', (e) => {
      if (state?.phase !== 'playing' || state.me.inFlight || throwing) return;
      e.preventDefault();
      pad.setPointerCapture(e.pointerId);
      start = { x: e.clientX, y: e.clientY };
      showPull(start, start);
    });
    pad.addEventListener('pointermove', (e) => {
      if (!start) return;
      e.preventDefault();
      aim = aimFrom(e);
      scene.setAim(aim);
      showPull(start, { x: e.clientX, y: e.clientY });
      updateStatus();
    });
    const release = (e) => {
      if (!start) return;
      const a = aimFrom(e);
      start = null;
      hidePull();
      aim = null;
      scene.setAim(null);
      if (a.power < 0.05) { updateStatus(); return; }
      throwing = true;
      socket.emit('player:throw', a, (res) => {
        throwing = false;
        if (!res?.ok) flash(res?.error || 'Try again');
        updateStatus();
      });
      updateStatus();
    };
    pad.addEventListener('pointerup', release);
    pad.addEventListener('pointercancel', () => { start = null; hidePull(); aim = null; scene.setAim(null); updateStatus(); });
  }

  // The rubber band from where you touched to where your finger is now.
  function showPull(a, b) {
    const line = $('#pg-pull');
    if (!line) return;
    const pad = line.parentElement.getBoundingClientRect();
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    Object.assign(line.style, {
      display: 'block', left: `${a.x - pad.left}px`, top: `${a.y - pad.top}px`, width: `${len}px`,
      transform: `rotate(${Math.atan2(b.y - a.y, b.x - a.x)}rad)`
    });
  }
  const hidePull = () => { const line = $('#pg-pull'); if (line) line.style.display = 'none'; };

  function flash(text) {
    const el = $('#pg-flash');
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.hidden = true; }, 1600);
  }

  function windText(w) {
    if (Math.abs(w) < 0.5) return 'Calm';
    const arrows = Math.abs(w) >= 7 ? '⟶⟶⟶' : Math.abs(w) >= 3.5 ? '⟶⟶' : '⟶';
    return `${w > 0 ? arrows : [...arrows].map(() => '⟵').join('')} ${Math.abs(w).toFixed(1)} ${w > 0 ? 'tailwind' : 'headwind'}`;
  }

  function updateStatus() {
    const s = state;
    const st = $('#pg-status');
    if (!st || !s) return;
    st.textContent = aim
      ? `Power ${Math.round(aim.power * 100)}% · ${Math.round(-aim.angle * 180 / Math.PI)}°`
      : s.me.inFlight || throwing ? 'In the air…' : 'Pull back anywhere and let go to throw';
    const w = $('#pg-wind');
    if (w) {
      w.textContent = `Wind: ${windText(s.me.wind)}`;
      w.classList.toggle('head', s.me.wind < -0.5);
      w.classList.toggle('tail', s.me.wind > 0.5);
    }
    const mine = $('#pg-mine');
    if (mine) mine.textContent = `${s.me.makes} in · ${s.me.throws} thrown`;
  }

  // ---------- pieces ----------

  function header(s) {
    const team = s.teams[s.me.team];
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': team?.color ?? s.me.color } }, s.me.vip ? '★ ' : '', s.me.name),
      s.phase !== 'lobby' && h('span', { class: 'sc-mini-score' },
        h('b', { style: { color: s.teams.L.color }, text: s.score.L }), ' – ', h('b', { style: { color: s.teams.R.color }, text: s.score.R })),
      h('span', { class: 'timer', 'data-timer': '' })
    );
  }

  const screen = (...kids) => h('main', { class: 'screen enter' }, kids);

  function lobbyScreen(s) {
    const team = s.teams[s.me.team];
    const other = s.teams[s.me.team === 'L' ? 'R' : 'L'];
    const count = s.players.filter((p) => p.connected).length;
    const mates = s.players.filter((p) => p.team === s.me.team && p.id !== s.me.id).map((p) => p.name);
    return screen(
      h('div', { class: 'big-emoji', text: '🏓' }),
      h('h2', { class: 'center' }, 'You’re on ', h('span', { style: { color: team.color }, text: team.name })),
      h('p', { class: 'center muted', text: mates.length ? `With ${mates.join(', ')}` : 'Just you so far.' }),
      h('button', { class: 'btn ghost block', text: `Switch to ${other.name}`, onclick: () => socket.emit('player:team', { team: other.key }) }),
      s.me.vip
        ? h('button', {
          class: 'btn block', disabled: !s.canStart,
          text: count < s.minPlayers ? `Need ${s.minPlayers - count} more` : !s.canStart ? 'Both teams need a player' : 'Start throwing!',
          onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); }
        })
        : h('p', { class: 'center muted', text: 'Waiting for the ★ player to start.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  function playScreen(s) {
    const pad = h('div', { class: 'pg-pad' },
      scene.canvas,
      h('div', { id: 'pg-pull', class: 'pg-pull' }),
      h('div', { id: 'pg-flash', class: 'pg-flash', hidden: true }),
      s.phase === 'countdown' && h('div', { class: 'pg-phone-count', 'data-countdown': '' }),
      h('div', { class: 'pg-pad-hint', text: 'Pull back ↙ and release' }));
    attachPad(pad);
    return h('main', { class: 'screen pg-phone-screen' },
      h('div', { id: 'pg-wind', class: 'pg-wind' }),
      pad,
      h('div', { id: 'pg-status', class: 'pg-status' }),
      h('div', { id: 'pg-mine', class: 'center muted' })
    );
  }

  function buzzerScreen() {
    return screen(h('div', { class: 'big-emoji', text: '⏱' }), h('h2', { class: 'center', text: 'Time!' }), h('p', { class: 'center muted', text: 'Watching the last balls land…' }));
  }

  function endScreen(s) {
    const won = s.winner === s.me.team;
    return screen(
      h('div', { class: 'big-emoji', text: !s.winner ? '🤝' : won ? '🏆' : '🥈' }),
      h('h2', { class: 'center', text: !s.winner ? 'It’s a tie!' : won ? 'Your team wins!' : `${s.teams[s.winner].name} wins` }),
      h('div', { class: 'sc-big-score center' }, `${s.score.L} – ${s.score.R}`),
      h('p', { class: 'center muted', text: `You made ${s.me.makes} of ${s.me.throws} throws.` }),
      s.me.vip && h('button', { class: 'btn block', text: 'Play again', onclick: () => socket.emit('game:again') }),
      !s.me.vip && h('p', { class: 'center muted', text: 'The ★ player can start another game.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  socket.on('throw', (msg) => scene?.addThrow(msg, { mine: msg.playerId === state?.me.id }));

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
        key = `lobby:${s.me.team}:${s.me.vip}:${s.canStart}:${s.players.map((p) => p.team + p.name).join()}`;
        build = () => lobbyScreen(s);
        break;
      case 'countdown':
      case 'playing':
        ensureScene(s);
        key = `play:${s.phase}`;
        build = () => playScreen(s);
        break;
      case 'buzzer':
        key = 'buzzer';
        build = () => buzzerScreen(s);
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
    if (key !== lastKey) {
      if (s.phase === 'countdown') scene?.clear();
      lastKey = key;
      app.replaceChildren(header(s), build());
      scene?.fit();
    } else {
      $('.phone-top')?.replaceWith(header(s));
    }
    if (scene) scene.setWind(s.phase === 'playing' || s.phase === 'countdown' ? s.me.wind : null);
    updateStatus();
    Timer.set(s.phase === 'buzzer' ? null : s.remaining);
  }
})();
