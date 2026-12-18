/* Capture The Flag — phone controller: pick a team, then draw your path each turn. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'ctf-player';
  const NAME_KEY = 'party-name';
  const F = window.CTF;
  const field = CtfField.createField();
  const scroller = CtfPlanner.createScroller(field);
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
  let draftTurn = null;
  const planner = CtfPlanner.createPlanner(field, {
    getMe: () => {
      const s = state;
      if (!s || s.phase !== 'planning' || s.me.locked || s.me.jailed) return null;
      return me(s) ?? null;
    },
    onChange: () => { if (state) { updateField(state); refreshControls(state); } },
    onWarn: (text) => hint(text, true)
  });

  socket.on('connect', () => {
    if (session) join(session.code, session.name, session.token, true);
    else if (!state) renderJoin();
  });
  socket.on('state', (s) => { state = s; render(); });
  window.addEventListener('resize', () => state && fitField());

  function join(code, name, token, silent) {
    joining = true;
    socket.emit('player:join', { code, name, token, game: 'ctf' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/ctf/play?code=${res.code}`);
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
    location.href = '/ctf/play';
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
      h('div', { class: 'center' }, h('h1', { class: 'logo ctf-logo', text: 'Capture The Flag' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    ));
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- pieces ----------

  const myTeam = (s) => s.teams[s.me.team];

  function header(s) {
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': myTeam(s).color } }, s.me.vip ? '★ ' : '', s.me.name),
      s.phase === 'planning' && h('span', { class: 'timer', 'data-timer': '' }),
      s.phase !== 'lobby' && h('span', { class: 'muted', text: s.phase === 'end' ? '' : `Turn ${s.turn}` })
    );
  }

  const screen = (...kids) => h('main', { class: 'screen enter' }, kids);
  const waiting = (emoji, title, sub) => screen(
    h('div', { class: 'big-emoji', text: emoji }),
    h('h2', { class: 'center', text: title }),
    sub && h('p', { class: 'center muted', text: sub })
  );

  /** The field fills the height left between the header and the controls; it scrolls sideways. */
  function fitField() {
    const wrap = $('#ctf-phone-field');
    if (!wrap) return;
    const room = window.innerHeight - wrap.getBoundingClientRect().top - ($('#ctf-controls')?.offsetHeight ?? 0) - scroller.bar.offsetHeight - 28;
    // While a turn plays, zoom out so everyone's moves are visible at once.
    const whole = state?.phase === 'playing';
    scroller.fit(room, whole);
    // Whatever still spills past the bottom (wrapped hints, safe areas) comes off the field.
    const over = document.documentElement.scrollHeight - window.innerHeight;
    if (over > 0) scroller.fit(room - over - 4, whole);
  }

  function me(s) { return s.players.find((p) => p.id === s.me.id); }

  function updateField(s) {
    field.set({
      players: s.players,
      flags: s.flags,
      meId: s.me.id,
      paths: (s.teamPaths || []).filter((p) => s.me.locked || p.id !== s.me.id).map((p) => ({ ...p, style: { dashed: p.id !== s.me.id, alpha: 0.85 } })),
      arms: (s.teamPaths || []).filter((p) => p.arm && (s.me.locked || p.id !== s.me.id)).map((p) => ({ id: p.id, from: p.pts[0], to: p.arm, style: { alpha: 0.85, dashed: p.id !== s.me.id } })),
      draft: s.phase === 'planning' && !s.me.locked ? planner.draft : null,
      draftArm: s.phase === 'planning' && !s.me.locked ? planner.arm : null,
      orient: s.me.team,
      showLocks: false
    });
  }

  // ---------- controls ----------

  function hint(text, warn) {
    const el = $('#ctf-hint');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('warn', Boolean(warn));
  }

  function controls(s) {
    if (s.me.jailed) {
      return h('div', { id: 'ctf-controls', class: 'ctf-controls' },
        h('div', { class: 'ctf-hint warn', text: '🔒 You’re in jail! A teammate has to touch the jail to free you.' }));
    }
    if (s.me.locked) {
      const team = s.players.filter((p) => p.team === s.me.team && !p.jailed && p.connected);
      const ready = team.filter((p) => p.locked).length;
      return h('div', { id: 'ctf-controls', class: 'ctf-controls' },
        h('div', { id: 'ctf-hint', class: 'ctf-hint', text: `✓ Locked in · ${ready} of ${team.length} on your team ready` }),
        h('button', { class: 'btn ghost block', text: '✏️ Change my path', onclick: () => socket.emit('player:unpath') }));
    }
    return CtfPlanner.controls(planner, {
      color: myTeam(s).color,
      hint: 'Your half is at the bottom. Their flag is up top!',
      lock: (payload) => socket.emit('player:path', payload, (res) => { if (!res?.ok) hint(res?.error || 'Try again.', true); }),
      refresh: () => { updateField(state); refreshControls(state); }
    });
  }
  function refreshControls(s) {
    const old = $('#ctf-controls');
    if (old) { old.replaceWith(controls(s)); }
  }

  // ---------- screens ----------

  function lobbyScreen(s) {
    const count = s.players.filter((p) => p.connected).length;
    const teamBtn = (t) => h('button', {
      class: `ctf-team-btn${s.me.team === t ? ' on' : ''}`, style: { '--c': s.teams[t].color },
      onclick: () => socket.emit('player:team', { team: t })
    }, h('b', { text: s.teams[t].name }), h('span', { text: `${s.players.filter((p) => p.team === t).length} player${s.players.filter((p) => p.team === t).length === 1 ? '' : 's'}` }));
    return screen(
      h('h2', { class: 'center', text: `You’re in, ${s.me.name}!` }),
      h('p', { class: 'center muted', text: 'Pick a team:' }),
      h('div', { class: 'ctf-team-pick' }, teamBtn('L'), teamBtn('R')),
      s.me.vip
        ? h('button', {
          class: 'btn block', disabled: !s.canStart, text: s.canStart ? `Start! (${count} players)` : 'Both teams need a player',
          onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); }
        })
        : h('p', { class: 'center muted', text: `Waiting for ${s.players.find((p) => p.vip)?.name ?? 'the VIP'} to start.` }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  function fieldScreen(s) {
    let top;
    if (s.phase === 'playing') top = h('div', { class: 'ctf-hint', text: 'Here we go!' });
    else top = null;
    return h('main', { class: 'screen ctf-phone-screen' },
      top,
      h('div', { id: 'ctf-phone-field', class: 'ctf-phone-field' }, scroller.el),
      s.phase === 'planning' ? controls(s) : h('div', { id: 'ctf-controls', class: 'ctf-controls' })
    );
  }

  function endScreen(s) {
    const won = s.winner === s.me.team;
    const st = me(s)?.stats;
    return screen(
      h('div', { class: 'big-emoji', text: won ? '🏆' : '🚩' }),
      h('h2', { class: 'center', text: won ? 'Your team wins!' : `${s.teams[s.winner].name} wins` }),
      st && h('div', { class: 'mini-board' },
        h('div', null, h('span', { text: 'Tags' }), h('span', { text: st.tags })),
        h('div', null, h('span', { text: 'Rescues' }), h('span', { text: st.rescues })),
        h('div', null, h('span', { text: 'Flag grabs' }), h('span', { text: st.grabs })),
        h('div', null, h('span', { text: 'Times jailed' }), h('span', { text: st.jailed }))),
      s.me.vip && h('button', { class: 'btn block', text: 'Play again', onclick: () => socket.emit('game:again') }),
      !s.me.vip && h('p', { class: 'center muted', text: 'The VIP can start another game.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  // ---------- render ----------

  function render() {
    const s = state;
    if (!s || s.role !== 'player') return;
    const newTurn = s.phase === 'planning' && draftTurn !== s.turn;
    if (newTurn) { planner.reset(); draftTurn = s.turn; }
    let key;
    let build;
    switch (s.phase) {
      case 'lobby':
        key = `lobby:${s.players.map((p) => `${p.id}${p.team}${p.connected}`).join()}:${s.me.vip}:${s.canStart}`;
        build = () => lobbyScreen(s);
        break;
      case 'planning':
      case 'playing':
        if (!s.me.onField) { key = 'watch'; build = () => waiting('👀', 'Watch the big screen', 'You’ll be in the next game.'); break; }
        key = `field:${s.phase}:${s.turn}:${s.me.locked}:${s.me.jailed}`;
        build = () => fieldScreen(s);
        break;
      case 'end':
        key = `end:${s.me.vip}`;
        build = () => endScreen(s);
        break;
      default:
        if (reloadForUnknownPhase(s.phase)) return;
        key = `unknown:${s.phase}`;
        build = () => waiting('🤔', 'Hang tight…');
    }

    if (s.phase === 'planning' || s.phase === 'playing') {
      updateField(s);
      if (s.phase === 'playing') field.play(s.replay);
    }
    if (key !== lastKey) {
      lastKey = key;
      app.replaceChildren(header(s), build());
      fitField();
      const m = me(s);
      if (m && m.x != null && (newTurn || s.phase === 'planning')) scroller.centerOn(m.x, m.y);
    } else {
      // Same screen: update the live bits in place so a path being drawn is never interrupted.
      app.querySelector('.phone-top')?.replaceWith(header(s));
      if (s.phase === 'planning' && s.me.locked) refreshControls(s);
    }
    Timer.set(s.phase === 'planning' ? s.remaining : null);
  }
})();
