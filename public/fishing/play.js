/* Fishing — the phone: your view of the sea follows your hook; hold ◀ ▶ to steer it. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'fishing-player';
  const NAME_KEY = 'party-name';
  const S = window.FishSea;
  const view = FishView.create();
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
  socket.on('tick', (msg) => view.onTick(msg));

  function join(code, name, token, silent) {
    joining = true;
    socket.emit('player:join', { code, name, token, game: 'fishing' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/fishing/play?code=${res.code}`);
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
    location.href = '/fishing/play';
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
      h('div', { class: 'center' }, h('h1', { class: 'logo fi-logo', text: 'Fishing' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    ));
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- helpers ----------

  const meP = (s) => s.players.find((p) => p.id === s.me.id);
  const ranked = (s) => s.players.filter((p) => p.inGame).sort((a, b) => (b.points - a.points) || (b.best - a.best) || (b.fish - a.fish));
  const place = (s) => ranked(s).findIndex((p) => p.id === s.me.id) + 1;
  const ordinal = (n) => {
    const v = n % 100;
    return `${n}${['th', 'st', 'nd', 'rd'][(v - 20) % 10] || ['th', 'st', 'nd', 'rd'][v] || 'th'}`;
  };
  const tierChip = (tier) => h('span', { class: `fi-chip${tier === S.GOD ? ' god' : ''}`, style: { '--c': S.TIERS[tier].color }, text: S.TIERS[tier].name });

  function header(s) {
    const m = meP(s);
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': s.me.color } }, s.me.vip ? '★ ' : '', s.me.name),
      s.phase !== 'lobby' && s.phase !== 'end' && h('span', { class: 'muted fi-top-line', text: `Round ${s.round}/${s.rounds}` }),
      m?.inGame && s.phase !== 'lobby' && h('span', { class: 'fi-top-pts', text: `⭐ ${m.points}` }));
  }

  const screen = (...kids) => h('main', { class: 'screen enter' }, kids);
  const waiting = (emoji, title, sub) => screen(
    h('div', { class: 'big-emoji', text: emoji }),
    h('h2', { class: 'center', text: title }),
    sub && h('p', { class: 'center muted', text: sub })
  );

  // ---------- steering ----------
  // Hold a button to steer; the server keeps moving the hook until you let go.

  const held = { L: false, R: false };
  let sentDir = 0;
  function sendSteer() {
    const dir = (held.R ? 1 : 0) - (held.L ? 1 : 0);
    if (dir === sentDir) return;
    sentDir = dir;
    socket.emit('player:steer', { dir });
    $('#fi-left')?.classList.toggle('on', held.L);
    $('#fi-right')?.classList.toggle('on', held.R);
  }
  function releaseAll() {
    held.L = false;
    held.R = false;
    sendSteer();
  }
  socket.on('connect', () => { sentDir = 0; });
  addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });

  function steerButton(side) {
    const btn = h('button', { id: side === 'L' ? 'fi-left' : 'fi-right', class: 'fi-steer', 'aria-label': side === 'L' ? 'Steer left' : 'Steer right', text: side === 'L' ? '◀' : '▶' });
    const down = (e) => { e.preventDefault(); btn.setPointerCapture?.(e.pointerId); held[side] = true; sendSteer(); };
    const up = () => { held[side] = false; sendSteer(); };
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('lostpointercapture', up);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    return btn;
  }

  addEventListener('keydown', (e) => {
    if (e.repeat || e.target.tagName === 'INPUT') return;
    if (e.key === 'ArrowLeft') { held.L = true; sendSteer(); } else if (e.key === 'ArrowRight') { held.R = true; sendSteer(); }
  });
  addEventListener('keyup', (e) => {
    if (e.key === 'ArrowLeft') { held.L = false; sendSteer(); } else if (e.key === 'ArrowRight') { held.R = false; sendSteer(); }
  });

  // The line under the sea: what your hook is doing right now.
  (function hintLoop() {
    requestAnimationFrame(hintLoop);
    const el = $('#fi-hint');
    if (!el || !state) return;
    const k = view.hookOf(state.me.id);
    const n = state.caught.filter((c) => c.by === state.me.id && c.t <= view.seaT()).length;
    let text = 'Waiting for your line…';
    if (k) {
      const m = Math.round(k.y / 10);
      if (k.state === 'wait') text = 'Line up your drop with ◀ ▶';
      else if (k.state === 'snap') text = '🦈 A shark bit your line! Waiting for the others…';
      else if (k.stun) text = `⚡ Stung by a jellyfish! ${m} m`;
      else if (k.state === 'sink' && k.shield) text = `🛡 ${m} m · shielded: your next bite won't stop you`;
      else if (k.state === 'sink') text = `⬇ ${m} m · dodge the small fry and the sharks`;
      else if (k.state === 'reel' && k.shield) text = `🛡 ${m} m · shielded from one shark`;
      else if (k.state === 'reel' && state.pickups.some((p) => p.kind === 'chest' && p.by === state.me.id && p.t <= view.seaT())) text = `💰 Treasure! ${m} m · get it home safe`;
      else if (k.state === 'reel') text = n ? `🎣 Fish on! ${m} m · grab more on the way up` : `⬆ ${m} m · hit the bottom, reeling in`;
      else text = n ? `Landed ${n} fish! Waiting for the others…` : 'Nothing this time. Waiting for the others…';
    }
    if (el.textContent !== text) el.textContent = text;
  })();

  // ---------- screens ----------

  function lobbyScreen(s) {
    const count = s.players.filter((p) => p.connected).length;
    return screen(
      h('div', { class: 'big-emoji', text: '🎣' }),
      h('h2', { class: 'center', text: `You’re in, ${s.me.name}!` }),
      h('p', { class: 'center muted', text: `${count} ${count === 1 ? 'player' : 'players'} so far. Everyone drops at once. Steer your hook with ◀ ▶, dodge the small fry and go deep for the rare ones. Sharks snap your line; jellyfish sting you still for a second; starfish give a one-hit shield; a treasure chest on the sea floor is worth +${S.CHEST_POINTS}.` }),
      s.me.vip && h('div', { class: 'sk-rounds fi-phone-rounds' },
        h('span', { class: 'muted', text: 'Rounds:' }),
        s.roundOptions.map((n) => h('button', {
          class: `btn ${n === s.settings.rounds ? '' : 'ghost'} sk-round-btn`, text: n,
          onclick: () => socket.emit('game:settings', { rounds: n })
        }))),
      s.me.vip
        ? h('button', {
          class: 'btn block', disabled: !s.canStart, text: `Start! (${s.settings.rounds} round${s.settings.rounds === 1 ? '' : 's'})`,
          onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); }
        })
        : h('p', { class: 'center muted', text: `Waiting for ${s.players.find((p) => p.vip)?.name ?? 'the VIP'} to start.` }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  function seaScreen() {
    const wrap = h('div', { id: 'fi-view', class: 'fi-view' }, view.canvas);
    const main = h('main', { class: 'screen fi-phone-screen' },
      wrap,
      h('div', { id: 'fi-hint', class: 'fi-hint' }),
      h('div', { class: 'fi-controls' }, steerButton('L'), steerButton('R')));
    ro.disconnect();
    ro.observe(wrap);
    return main;
  }

  function resultsScreen(s) {
    const mine = s.lastRound?.find((r) => r.id === s.me.id);
    const fish = mine ? [...mine.fish].sort((a, b) => b - a) : [];
    const m = meP(s);
    return screen(
      h('div', { class: 'big-emoji', text: mine?.snapped ? '🦈' : mine?.treasure ? '💰' : fish.length ? (fish[0] >= S.GOD - 1 ? '🤩' : '🐟') : '🫧' }),
      h('h2', { class: 'center', text: mine?.snapped ? 'Snapped!' : mine?.points || fish.length ? `+${mine.points} points` : 'Empty hook' }),
      h('div', { class: 'fi-chips center-chips' },
        mine?.treasure && h('span', { class: 'fi-chip', style: { '--c': '#ffd23f' }, text: `💰 Treasure +${S.CHEST_POINTS}` }),
        fish.length ? fish.map(tierChip) : !mine?.treasure && h('span', { class: 'muted', text: mine?.snapped ? 'A shark bit through your line. Everything on it is gone.' : mine?.bottomed ? 'You touched the bottom without a bite.' : 'Nothing bit this time.' })),
      m && h('div', { class: 'mini-board' },
        h('div', null, h('span', { text: 'Total' }), h('span', { text: `${m.points} points` })),
        h('div', null, h('span', { text: 'Place' }), h('span', { text: `${ordinal(place(s))} of ${ranked(s).length}` }))),
      h('p', { class: 'center muted', text: s.lastRoundOfGame ? 'Final scores coming up…' : 'Next round coming up. Get ready to drop!' })
    );
  }

  function endScreen(s) {
    const m = meP(s);
    const n = place(s);
    const tie = ranked(s).filter((p) => p.points === m?.points).length > 1;
    return screen(
      h('div', { class: 'big-emoji', text: n === 1 ? '🏆' : '🎣' }),
      h('h2', { class: 'center', text: !m ? 'Game over' : n === 1 ? (tie ? 'Tied for first!' : 'You win!') : `${ordinal(n)} place` }),
      m && h('div', { class: 'mini-board' },
        h('div', null, h('span', { text: 'Points' }), h('span', { text: m.points })),
        h('div', null, h('span', { text: 'Fish caught' }), h('span', { text: m.fish })),
        h('div', null, h('span', { text: 'Best catch' }), m.best >= 0 ? tierChip(m.best) : h('span', { text: '—' }))),
      m && h('div', { class: 'fi-collection' },
        [...S.TIERS].map((t, i) => ({ t, i })).reverse().map(({ t, i }) => h('div', { class: `fi-coll${m.tiers[i] ? '' : ' none'}`, style: { '--c': t.color } },
          h('span', { text: t.name }), h('b', { text: m.tiers[i] || '·' })))),
      s.me.vip && h('button', { class: 'btn block', text: 'Play again', onclick: () => socket.emit('game:again') }),
      !s.me.vip && h('p', { class: 'center muted', text: 'The VIP can start another game.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  // ---------- render ----------

  function fitView() {
    const wrap = $('#fi-view');
    if (wrap) view.fit(wrap.clientWidth, wrap.clientHeight);
  }
  const ro = new ResizeObserver(() => fitView());

  function render() {
    const s = state;
    if (!s || s.role !== 'player') return;
    const atSea = s.phase === 'cast' || s.phase === 'fishing';
    if (atSea || s.phase === 'results') {
      view.setRound(s.round, s.seed);
      view.setPlayers(s.players, s.me.id);
      view.setCaught(s.caught);
      view.setPickups(s.pickups);
      if (s.tick) view.onTick(s.tick);
    }
    if (!atSea) releaseAll();

    let key;
    let build;
    switch (s.phase) {
      case 'lobby':
        key = `lobby:${s.players.filter((p) => p.connected).length}:${s.me.vip}:${s.canStart}:${s.settings.rounds}`;
        build = () => lobbyScreen(s);
        break;
      case 'cast':
      case 'fishing':
        if (!s.me.inGame) { key = 'watch'; build = () => waiting('👀', 'Watch the big screen', 'You’ll be in the next game.'); break; }
        key = 'sea';
        build = seaScreen;
        break;
      case 'results':
        key = `results:${s.round}`;
        build = () => resultsScreen(s);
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

    if (key !== lastKey) {
      lastKey = key;
      app.replaceChildren(header(s), build());
      fitView();
    } else {
      app.querySelector('.phone-top')?.replaceWith(header(s));
    }
  }
})();
