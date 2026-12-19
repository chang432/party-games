/* Ping Pong — phone controller: swing your phone like a paddle when the ball reaches you.
   Your phone shows the table with your end at the bottom and a hit zone where you should swing. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'pingpong-player';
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
    socket.emit('player:join', { code, name, token, game: 'pingpong' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/pingpong/play?code=${res.code}`);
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
    location.href = '/pingpong/play';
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
      h('div', { class: 'center' }, h('h1', { class: 'logo pp-logo', text: 'Ping Pong' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    ));
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- swinging ----------

  let table = null; // created once we know which end we're at
  let tableSide = null;
  let feedback = null; // { text, kind, at }
  let buzzFor = null; // the flight we've already buzzed for

  function swing(p, how) {
    PingSound.unlock();
    const s = state;
    if (!s || s.phase !== 'playing') return;
    navigator.vibrate?.(25);
    socket.emit('player:swing', { p }, (res) => {
      if (!res?.ok) return;
      const pct = `${Math.round(p * 100)}%`;
      const msg = {
        hit: [`${res.timing === 'perfect' ? 'Perfect!' : res.timing === 'early' ? 'A bit early' : 'A bit late'} · power ${pct}`, res.timing === 'perfect' ? 'good' : 'ok'],
        serve: [`Served! · power ${pct}`, 'good'],
        early: ['Too early! Paddle locked for a moment…', 'bad'],
        late: ['Too late!', 'bad']
      }[res.result];
      if (msg) showFeedback(msg[0], msg[1]);
      else if (how === 'motion' && res.result === 'wait') showFeedback(`Swing felt (${pct}) · not your ball yet`, 'meh');
    });
  }
  PingSwing.setHandler((m) => swing(m.p, 'motion'));
  PingSwing.onLive(() => render(true));

  function showFeedback(text, kind) {
    feedback = { text, kind, at: Date.now() };
    const el = $('#pp-feedback');
    if (el) { el.textContent = text; el.className = `pp-feedback ${kind}`; }
  }

  // Desktop testing: the space bar swings too.
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && state?.phase === 'playing' && !e.repeat && document.activeElement?.tagName !== 'INPUT') { e.preventDefault(); swing(1, 'key'); }
  });

  /** A buzz when the ball bounces on my side, so you can time it without looking. */
  function buzzOnBounce(s) {
    const r = s.rally;
    if (r?.state !== 'flight' || r.to !== s.me.side) return;
    const id = `${r.from}${r.dur}${r.x0}${r.x1}`;
    if (buzzFor === id) return;
    buzzFor = id;
    const wait = r.dur * PingTable.BOUNCE_AT - r.age;
    if (wait > 0) setTimeout(() => navigator.vibrate?.(35), wait);
  }

  // ---------- pieces ----------

  function header(s) {
    const mine = s.me.side, theirs = mine === 'A' ? 'B' : 'A';
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': s.me.color } }, s.me.vip ? '★ ' : '', s.me.name),
      s.phase === 'playing' && mine && h('span', { class: 'pp-mini-score' },
        h('b', { text: s.score[mine] }), ' – ', h('b', { text: s.score[theirs] }), ` ${s.sides[theirs]?.name ?? ''}`)
    );
  }

  const screen = (...kids) => h('main', { class: 'screen enter' }, kids);
  const waiting = (emoji, title, sub) => screen(
    h('div', { class: 'big-emoji', text: emoji }),
    h('h2', { class: 'center', text: title }),
    sub && h('p', { class: 'center muted', text: sub })
  );

  function motionBox() {
    if (!PingSwing.available) {
      return h('p', { class: 'center muted pp-note', text: 'Motion swings need the https site. Tap SWING (or press space) instead.' });
    }
    if (PingSwing.needsPermission) {
      const btn = h('button', {
        class: 'btn block', type: 'button', text: '📱 Turn on motion swings',
        onclick: async () => {
          PingSound.unlock();
          const ok = await PingSwing.request();
          if (!ok) btn.replaceWith(h('p', { class: 'center muted pp-note', text: 'Motion not allowed: tap SWING instead.' }));
          render(true);
        }
      });
      return btn;
    }
    if (!PingSwing.live) return h('p', { class: 'center muted pp-note', text: 'Waiting for the motion sensor… (tap SWING if it never comes)' });
    return h('p', { class: 'center muted pp-note', text: '📱 Motion on: swing your phone like a paddle!' });
  }

  // ---------- screens ----------

  function lobbyScreen(s) {
    const on = s.players.filter((p) => p.connected);
    const vip = s.players.find((p) => p.vip);
    return screen(
      h('div', { class: 'big-emoji', text: '🏓' }),
      h('h2', { class: 'center', text: `You’re in, ${s.me.name}!` }),
      h('p', { class: 'center muted', text: on.length === 1 ? 'Just you so far: start now to play the CPU, or wait for a friend.' : `${on.map((p) => p.name).join(' vs ')}` }),
      motionBox(),
      s.me.vip
        ? h('button', {
          class: 'btn block', text: on.length === 1 ? 'Play the CPU' : 'Start the match!',
          onclick: (e) => { PingSound.unlock(); e.currentTarget.disabled = true; socket.emit('game:start'); }
        })
        : h('p', { class: 'center muted', text: `Waiting for ${vip?.name ?? 'the VIP'} to start.` }),
      h('p', { class: 'center muted pp-note', text: 'Hold your phone like a paddle. Swing when the ball reaches the green zone. Early swings aim one way, late swings the other; swing harder for a faster ball.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  function statusLine(s) {
    const r = s.rally;
    let status = '';
    if (r?.state === 'serve') status = r.by === s.me.side ? 'Your serve: swing!' : `${s.sides[r.by].name} is serving…`;
    else if (r?.state === 'flight') status = r.to === s.me.side ? 'Coming at you…' : r.hits > 2 ? `Rally: ${r.hits}` : '';
    else if (r?.state === 'point') status = s.winner ? (s.winner === s.me.side ? 'You win! 🏆' : `${s.sides[s.winner].name} wins`) : r.winner === s.me.side ? `Your point! ${r.message ?? ''}` : `Their point. ${r.message ?? ''}`;
    return h('div', { id: 'pp-status', class: `pp-status${r?.state === 'point' ? (r.winner === s.me.side ? ' good' : ' bad') : ''}`, text: status });
  }

  function playScreen(s) {
    if (!table || tableSide !== s.me.side) { table = PingTable.create(s.me.side); tableSide = s.me.side; }
    return h('main', { class: 'screen pp-phone' },
      statusLine(s),
      h('div', { id: 'pp-table', class: 'pp-table-wrap' }, table.canvas),
      h('div', { id: 'pp-feedback', class: `pp-feedback ${feedback && Date.now() - feedback.at < 4000 ? feedback.kind : ''}`, text: feedback && Date.now() - feedback.at < 4000 ? feedback.text : '' }),
      h('button', { class: `btn block pp-swing${PingSwing.live ? ' small' : ''}`, type: 'button', text: '🏓 SWING', onpointerdown: (e) => { e.preventDefault(); swing(1, 'tap'); } }),
      motionBox()
    );
  }

  function endScreen(s) {
    const won = s.winner === s.me.side;
    const theirs = s.me.side === 'A' ? 'B' : 'A';
    return screen(
      h('div', { class: 'big-emoji', text: won ? '🏆' : '🥈' }),
      h('h2', { class: 'center', text: won ? 'You win!' : `${s.sides[s.winner].name} wins` }),
      h('p', { class: 'center muted', text: `${s.score[s.me.side]}–${s.score[theirs]} · your best rally: ${s.stats[s.me.side].best} hits` }),
      s.me.vip && h('button', { class: 'btn block', text: 'Play again', onclick: () => socket.emit('game:again') }),
      !s.me.vip && h('p', { class: 'center muted', text: 'The VIP can start another game.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  function fitTable() {
    const wrap = $('#pp-table');
    if (!wrap || !table) return;
    const below = ($('#pp-feedback')?.offsetHeight ?? 0) + ($('.pp-swing')?.offsetHeight ?? 0) + ($('.pp-phone .pp-note, .pp-phone > .btn:last-child')?.offsetHeight ?? 0) + 60;
    const room = window.innerHeight - wrap.getBoundingClientRect().top - below;
    table.fit(wrap.clientWidth || window.innerWidth - 24, Math.max(220, room));
  }
  window.addEventListener('resize', () => fitTable());

  // ---------- render ----------

  function render(force) {
    const s = state;
    if (!s || s.role !== 'player') return;
    let key;
    let build;
    switch (s.phase) {
      case 'lobby':
        key = `lobby:${s.players.map((p) => p.id + p.connected).join()}:${s.me.vip}:${PingSwing.live}:${PingSwing.needsPermission}`;
        build = () => lobbyScreen(s);
        break;
      case 'playing':
        if (!s.me.side) { key = 'watch'; build = () => waiting('👀', 'Watch the big screen', 'Two players at a time: you’re next game.'); break; }
        key = `playing:${s.me.side}:${PingSwing.live}:${PingSwing.needsPermission}`;
        build = () => playScreen(s);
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
    if (key !== lastKey || force === true) {
      lastKey = key;
      app.replaceChildren(header(s), build());
      if (s.phase === 'playing' && s.me.side) fitTable();
    } else {
      app.querySelector('.phone-top')?.replaceWith(header(s));
      if (s.phase === 'playing' && s.me.side) $('#pp-status')?.replaceWith(statusLine(s));
    }
    if (s.phase === 'playing' && s.me.side && table) { table.setState(s); buzzOnBounce(s); }
    Timer.set(null);
  }
})();
