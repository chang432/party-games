/* Skee-Ball — phone controller: set your aim, then throw with an underhand bowling swing of
   the phone (or a swipe up). Watch your ball on the TV. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'skeeball-player';
  const NAME_KEY = 'party-name';
  const AIM_KEY = 'skeeball-aim';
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
    socket.emit('player:join', { code, name, token, game: 'skeeball' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/skeeball/play?code=${res.code}`);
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
    location.href = '/skeeball/play';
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
      h('div', { class: 'center' }, h('h1', { class: 'logo skee-logo', text: 'Skee-Ball' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    ));
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- throwing ----------

  let aim = Math.max(-1, Math.min(1, Number(localStorage.getItem(AIM_KEY)) || 0));
  let feedback = null; // { text, kind }
  let sending = false;

  function canThrow() {
    const s = state;
    return Boolean(s && s.phase === 'playing' && !s.ending && s.me.playing && s.me.balls > 0 && !sending);
  }

  function doThrow(power, spin, how) {
    if (!canThrow()) return;
    sending = true;
    navigator.vibrate?.(40);
    const pct = Math.round(power * 100);
    setFeedback(`Rolling… power ${pct}%`, 'meh');
    socket.emit('player:throw', { aim, power, spin }, (res) => {
      sending = false;
      if (!res?.ok) { setFeedback(res?.error || 'Try again', 'bad'); return; }
      // Tell them the score when it drops on the TV, not before.
      setTimeout(() => {
        setFeedback(`+${res.points}! · power ${pct}%${res.points >= 50 ? ' 🎯' : ''}`, res.points >= 40 ? 'good' : 'ok');
        if (res.points >= 50) navigator.vibrate?.([60, 40, 60]);
      }, res.duration * 1000);
      updateLive();
    });
    updateLive();
  }
  SkeeThrow.setHandler((m) => doThrow(m.power, m.spin, 'motion'));
  SkeeThrow.onLive(() => render(true));

  function setFeedback(text, kind) {
    feedback = { text, kind };
    const el = $('#skee-feedback');
    if (el) { el.textContent = text; el.className = `skee-feedback ${kind}`; }
  }

  /** Swipe up on the pad to throw: speed is power, sideways is wobble. */
  function attachPad(pad) {
    let track = null;
    const push = (e) => {
      const now = performance.now();
      track.push({ x: e.clientX, y: e.clientY, t: now });
      while (track.length > 2 && now - track[0].t > 100) track.shift();
    };
    pad.addEventListener('pointerdown', (e) => {
      if (!canThrow()) return;
      e.preventDefault();
      pad.setPointerCapture?.(e.pointerId);
      track = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
    });
    pad.addEventListener('pointermove', (e) => { if (track) { e.preventDefault(); push(e); } });
    pad.addEventListener('pointerup', (e) => {
      if (!track) return;
      push(e);
      const a = track[0], b = track[track.length - 1];
      track = null;
      const dt = Math.max(b.t - a.t, 8);
      const up = (a.y - b.y) / dt; // px per ms
      if (up < 0.3) return;
      doThrow(Math.min(2.5, up / 1.5), Math.max(-1, Math.min(1, ((b.x - a.x) / dt) * 0.4)), 'swipe');
    });
    pad.addEventListener('pointercancel', () => { track = null; });
  }

  /** The aim slider: a little lane; drag the ball marker left or right. */
  function aimControl() {
    const knob = h('div', { class: 'skee-aim-knob', style: { '--c': state?.me.color ?? '#fff' } });
    const track = h('div', { class: 'skee-aim-track' }, h('div', { class: 'skee-aim-mid' }), knob);
    const label = h('div', { class: 'skee-aim-label' });
    const place = () => {
      knob.style.left = `${((aim + 1) / 2) * 100}%`;
      label.textContent = Math.abs(aim) < 0.08 ? 'Aim: straight up the middle' : `Aim: ${Math.round(Math.abs(aim) * 100)}% ${aim < 0 ? 'left' : 'right'}`;
    };
    const set = (e) => {
      const r = track.getBoundingClientRect();
      aim = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
      if (Math.abs(aim) < 0.06) aim = 0;
      localStorage.setItem(AIM_KEY, String(aim));
      place();
    };
    let drag = false;
    track.addEventListener('pointerdown', (e) => { drag = true; track.setPointerCapture?.(e.pointerId); set(e); e.preventDefault(); });
    track.addEventListener('pointermove', (e) => { if (drag) set(e); });
    for (const ev of ['pointerup', 'pointercancel']) track.addEventListener(ev, () => { drag = false; });
    place();
    return h('div', { class: 'skee-aim' }, label, track,
      h('div', { class: 'skee-aim-hint', text: 'The 100s are in the top corners: aim far left or right and throw hard.' }));
  }

  // ---------- pieces ----------

  function header(s) {
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': s.me.color } }, s.me.vip ? '★ ' : '', s.me.name),
      (s.phase === 'playing' || s.phase === 'end') && s.me.playing && h('span', { class: 'skee-mini', text: `${s.me.total} pts` }),
      h('span', { class: 'timer', 'data-timer': '' })
    );
  }

  const screen = (...kids) => h('main', { class: 'screen enter' }, kids);
  const waiting = (emoji, title, sub) => screen(
    h('div', { class: 'big-emoji', text: emoji }),
    h('h2', { class: 'center', text: title }),
    sub && h('p', { class: 'center muted', text: sub })
  );
  const dots = (n, total) => h('span', { class: 'skee-dots big' },
    Array.from({ length: total }, (_, i) => h('span', { class: `skee-dot${i < n ? ' on' : ''}`, style: { '--c': state?.me.color } })));

  function motionBox() {
    if (!SkeeThrow.available) return h('p', { class: 'center muted skee-note', text: 'Motion throws need the https site. Swipe up on the pad instead.' });
    if (SkeeThrow.needsPermission) {
      return h('button', {
        class: 'btn block', type: 'button', text: '📱 Turn on motion throws',
        onclick: async (e) => {
          const ok = await SkeeThrow.request();
          if (!ok) e.target.replaceWith(h('p', { class: 'center muted skee-note', text: 'Motion not allowed: swipe up on the pad instead.' }));
          render(true);
        }
      });
    }
    if (!SkeeThrow.live) return h('p', { class: 'center muted skee-note', text: 'Waiting for the motion sensor… (or swipe up on the pad)' });
    return null;
  }

  // ---------- screens ----------

  function lobbyScreen(s) {
    const on = s.players.filter((p) => p.connected);
    const vip = s.players.find((p) => p.vip);
    return screen(
      h('div', { class: 'big-emoji', text: '🎳' }),
      h('h2', { class: 'center', text: `You’re in, ${s.me.name}!` }),
      h('p', { class: 'center muted', text: `${on.length} player${on.length === 1 ? '' : 's'} in.` }),
      motionBox(),
      s.me.vip
        ? h('button', { class: 'btn block', text: 'Everybody’s in: roll!', onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); } })
        : h('p', { class: 'center muted', text: `Waiting for ${vip?.name ?? 'the VIP'} to start.` }),
      h('p', { class: 'center muted skee-note', text: 'How to throw: hold the phone flat in your palm, screen up. Swing your arm back, then forward like bowling (keep hold of the phone!). A faster swing rolls harder. Watch the TV.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  function playScreen(s) {
    const pad = h('div', { class: 'skee-pad' }, h('div', { class: 'skee-pad-text' },
      h('b', { text: SkeeThrow.live ? '🎳 Swing your phone to roll!' : 'Swipe up to roll' }),
      h('span', { text: SkeeThrow.live ? 'or swipe up here' : 'faster swipe = harder roll' })));
    attachPad(pad);
    return h('main', { class: 'screen skee-phone' },
      h('div', { id: 'skee-balls', class: 'center' }, dots(s.me.balls, s.ballsEach)),
      h('div', { id: 'skee-status', class: 'skee-status' }),
      aimControl(),
      pad,
      h('div', { id: 'skee-feedback', class: `skee-feedback ${feedback?.kind ?? ''}`, text: feedback?.text ?? '' }),
      motionBox()
    );
  }

  /** The bits that change while you play, updated in place. */
  function updateLive() {
    const s = state;
    if (!s || s.phase !== 'playing') return;
    $('#skee-balls')?.replaceChildren(dots(s.me.balls, s.ballsEach));
    const st = $('#skee-status');
    if (st) {
      st.textContent = !s.me.playing ? 'You’re watching this one.'
        : s.ending || s.me.balls === 0 ? `Out of balls! ${s.me.total} points so far.`
          : sending ? 'Rolling…'
            : `${s.me.balls} ball${s.me.balls === 1 ? '' : 's'} left`;
    }
  }

  function endScreen(s) {
    const ranked = s.players.filter((p) => p.playing).sort((a, b) => b.total - a.total);
    const place = ranked.findIndex((p) => p.id === s.me.id) + 1;
    const won = s.winnerIds.includes(s.me.id);
    const mine = s.players.find((p) => p.id === s.me.id);
    return screen(
      h('div', { class: 'big-emoji', text: won ? '🏆' : place ? '🎟️' : '👀' }),
      h('h2', { class: 'center', text: won ? 'You win!' : place ? `#${place} of ${ranked.length}` : 'Game over' }),
      mine?.playing && h('p', { class: 'center muted', text: `${s.me.total} points: ${mine.shots.join(' · ')}` }),
      s.me.vip && h('button', { class: 'btn block', text: 'Play again', onclick: () => socket.emit('game:again') }),
      !s.me.vip && h('p', { class: 'center muted', text: 'The VIP can start another game.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  // ---------- render ----------

  function render(force) {
    const s = state;
    if (!s || s.role !== 'player') return;
    let key;
    let build;
    switch (s.phase) {
      case 'lobby':
        key = `lobby:${s.players.map((p) => p.id + p.connected).join()}:${s.me.vip}:${SkeeThrow.live}:${SkeeThrow.needsPermission}`;
        build = () => lobbyScreen(s);
        break;
      case 'countdown':
        key = 'countdown';
        feedback = null;
        build = () => screen(h('h2', { class: 'center', text: 'Get ready to roll!' }), h('div', { class: 'pg-count', 'data-timer': '' }), motionBox());
        break;
      case 'playing':
        if (!s.me.playing) { key = 'watch'; build = () => waiting('👀', 'Watch the big screen', 'You’ll be in the next game.'); break; }
        key = `playing:${SkeeThrow.live}:${SkeeThrow.needsPermission}`;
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
    } else {
      app.querySelector('.phone-top')?.replaceWith(header(s));
    }
    updateLive();
    Timer.set(s.remaining);
  }
})();
