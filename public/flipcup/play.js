/* Flip Cup — phone controller: pick a team, wait for your spot in the order, then flick the cup. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'flipcup-player';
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
  let flipping = false; // our cup is in the air or showing its result
  let wasMyTurn = false;
  let chosen = []; // the captain's picks so far
  let sending = false;
  let pickError = '';
  const flash = h('div', { class: 'fc-flash', hidden: true });

  socket.on('connect', () => {
    if (session) join(session.code, session.name, session.token, true);
    else if (!state) renderJoin();
  });
  socket.on('state', (s) => { state = s; render(); });

  function join(code, name, token, silent) {
    joining = true;
    socket.emit('player:join', { code, name, token, game: 'flipcup' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/flipcup/play?code=${res.code}`);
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
    location.href = '/flipcup/play';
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
      h('div', { class: 'center' }, h('h1', { class: 'logo fc-logo', text: 'Flip Cup' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    ));
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- helpers ----------

  const byId = (s, id) => s.players.find((p) => p.id === id);
  const myProg = (s) => s.progress[s.me.team];
  const myWind = (s) => s.winds[myProg(s).leg] ?? 0;
  /** My spots in my team's order (0-based). */
  const mySpots = (s) => s.order[s.me.team].map((id, i) => (id === s.me.id ? i : -1)).filter((i) => i >= 0);

  function windLine(w) {
    const info = FlipCup.windInfo(w);
    return h('div', { class: `fc-phone-wind ${info.mph < 6 ? 'calm' : info.mph < 12 ? 'windy' : 'gusty'}` },
      info.dir ? h('span', { class: 'fc-arrow', style: { transform: `scaleX(${info.dir})` }, text: '➜' }) : '💨 ',
      info.dir ? ` ${info.mph} mph · ${info.label}` : 'Calm',
      h('small', { text: info.dir ? `blowing ${info.dir > 0 ? 'right' : 'left'}` : 'no wind' }));
  }

  const dots = (n, total) => h('span', { class: 'fc-dots' },
    Array.from({ length: total }, (_, i) => h('span', { class: `fc-dot${i < n ? ' on' : ''}` })));

  function ensureScene() {
    if (!scene) scene = FlipCupScene.create({});
    return scene;
  }

  // ---------- flicking ----------

  function attachPad(pad) {
    let track = null;
    const push = (e) => {
      const now = performance.now();
      track.push({ x: e.clientX, y: e.clientY, t: now });
      while (track.length > 2 && now - track[0].t > 90) track.shift();
    };
    pad.addEventListener('pointerdown', (e) => {
      if (!state?.me.myTurn || flipping || myProg(state).busy) return;
      e.preventDefault();
      pad.setPointerCapture(e.pointerId);
      track = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
    });
    pad.addEventListener('pointermove', (e) => { if (track) { e.preventDefault(); push(e); } });
    pad.addEventListener('pointerup', (e) => {
      if (!track) return;
      push(e);
      const a = track[0], b = track[track.length - 1];
      track = null;
      const dt = Math.max(b.t - a.t, 8);
      const flick = FlipCup.flickFrom((a.y - b.y) / dt, (b.x - a.x) / dt);
      if (flick) doFlick(flick);
    });
    pad.addEventListener('pointercancel', () => { track = null; });
  }

  // Motion flips: jerk the phone straight up (see motion.js). Swiping still works too.
  const canFlick = () => Boolean(state?.me.myTurn) && !flipping && !myProg(state).busy;
  FlipMotion.setHandler((m) => {
    if (!canFlick()) return;
    navigator.vibrate?.(30);
    doFlick({ p: m.p, dir: 1, vx: m.vx });
  });
  FlipMotion.onLive(() => updateStatus());

  /** iPhone needs a tap to allow motion; shows nothing once it's allowed (or impossible). */
  function motionButton() {
    if (!FlipMotion.needsPermission) return null;
    const btn = h('button', {
      class: 'btn block fc-motion-btn', type: 'button', text: '📱 Turn on motion flips',
      onclick: async () => {
        const ok = await FlipMotion.request();
        btn.replaceWith(ok ? h('p', { class: 'center muted', text: 'Motion flips on ✓' }) : h('p', { class: 'center muted', text: 'Motion not allowed: swipe up to flip instead.' }));
        updateStatus();
      }
    });
    return btn;
  }

  function doFlick(flick) {
    const s = state;
    flipping = true;
    flash.hidden = true;
    const sim = FlipCup.simulate(flick, myWind(s));
    let server = null;
    const sc = ensureScene();
    sc.play(sim.frames, sim.fps, () => {
      const v = FlipCup.verdict(server || sim);
      flash.replaceChildren(v.title, h('small', { text: v.sub }), h('small', { text: `Power ${Math.round(flick.p * 100)}% (100% is perfect)` }));
      flash.classList.toggle('good', (server || sim).result === 'flip');
      flash.hidden = false;
      if ((server || sim).result === 'flip') navigator.vibrate?.(60);
      setTimeout(() => {
        flash.hidden = true;
        sc.reset();
        flipping = false;
        render();
      }, 900);
    });
    updateStatus();
    socket.emit('player:flick', flick, (res) => {
      if (res?.ok) { server = { ...sim, result: res.result, turned: res.turned }; return; }
      // Rejected (not our turn any more, or a flick still landing): undo the local animation.
      sc.reset();
      flipping = false;
      flash.replaceChildren(res?.error || 'Try again');
      flash.classList.remove('good');
      flash.hidden = false;
      setTimeout(() => { flash.hidden = true; }, 1300);
      render();
    });
  }

  function updateStatus() {
    const s = state;
    const st = $('#fc-status');
    if (!st || !s) return;
    const prog = myProg(s);
    st.replaceChildren(`Flip ${Math.min(prog.flips + 1, s.flipsEach)} of ${s.flipsEach} `, dots(prog.flips, s.flipsEach));
    const hint = $('#fc-hint');
    if (hint) {
      hint.textContent = flipping || prog.busy ? ''
        : FlipMotion.live ? 'Jerk your phone straight up, fast, to flip! (or swipe up) Hold on tight!'
        : 'Flick up to flip the cup face down';
    }
  }

  // ---------- pieces ----------

  function header(s) {
    const team = s.teams[s.me.team];
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': team?.color ?? s.me.color } }, s.me.vip ? '★ ' : '', s.me.name),
      s.phase === 'playing' && h('span', { class: 'fc-mini-race' },
        ['L', 'R'].map((t) => h('b', { style: { color: s.teams[t].color }, text: `${Math.min(s.progress[t].leg, s.winds.length)}/${s.winds.length}` }))),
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
      h('div', { class: 'big-emoji', text: '🥤' }),
      h('h2', { class: 'center' }, 'You’re on ', h('span', { style: { color: team.color }, text: team.name })),
      h('p', { class: 'center muted', text: mates.length ? `With ${mates.join(', ')}` : 'Just you so far.' }),
      h('button', { class: 'btn ghost block', text: `Switch to ${other.name}`, onclick: () => socket.emit('player:team', { team: other.key }) }),
      s.me.vip
        ? h('button', {
          class: 'btn block', disabled: !s.canStart,
          text: count < s.minPlayers ? `Need ${s.minPlayers - count} more` : !s.canStart ? 'Both teams need a player' : 'Start the race!',
          onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); }
        })
        : h('p', { class: 'center muted', text: 'Waiting for the ★ player to start.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  function pickScreen(s) {
    const t = s.pick.team;
    const team = s.teams[t];
    const n = s.pick.need;
    if (s.me.team !== t || s.pick.captainId !== s.me.id) {
      const captain = byId(s, s.pick.captainId);
      return screen(
        h('div', { class: 'big-emoji', text: '👑' }),
        h('h2', { class: 'center' }, h('span', { style: { color: team.color }, text: team.name }), ` is short ${n === 1 ? 'a player' : `${n} players`}`),
        h('p', { class: 'center muted', text: s.me.team === t
          ? `Your captain ${captain?.name ?? ''} is picking who goes ${n === 1 ? 'twice' : 'again'}.`
          : `Their captain ${captain?.name ?? ''} is picking who goes ${n === 1 ? 'twice' : 'again'}.` }));
    }
    const members = s.players.filter((p) => p.team === t);
    const cap = Math.ceil(n / members.length);
    chosen = chosen.filter((id) => members.some((p) => p.id === id));
    const count = (id) => chosen.filter((c) => c === id).length;
    const tap = (id) => {
      if (n === 1) chosen = [id];
      else if (count(id) >= cap || chosen.length >= n) chosen = chosen.filter((c) => c !== id);
      else chosen.push(id);
      lastKey = null; render();
    };
    return screen(
      h('div', { class: 'big-emoji', text: '👑' }),
      h('h2', { class: 'center', text: 'You’re the captain' }),
      h('p', { class: 'center muted', text: n === 1
        ? `Your team is a player short. Pick who goes twice: they flip again at the end.`
        : `Your team is ${n} players short. Pick ${n} extra turns: they go at the end.` }),
      h('div', { class: 'fc-pick' },
        members.map((p) => h('button', {
          class: `btn ${count(p.id) ? '' : 'ghost'} block fc-pick-btn`, onclick: () => tap(p.id)
        }, p.name, p.id === s.me.id ? ' (you)' : '', count(p.id) ? ` ✓${count(p.id) > 1 ? `×${count(p.id)}` : ''}` : ''))),
      pickError && h('div', { class: 'error', text: pickError }),
      h('button', {
        class: 'btn hot block', disabled: chosen.length !== n || sending,
        text: chosen.length === n ? 'Lock it in' : `Pick ${n - chosen.length} more`,
        onclick: () => {
          sending = true; lastKey = null; render();
          socket.emit('player:pick', { ids: chosen }, (res) => {
            sending = false;
            pickError = res?.ok ? '' : res?.error || 'Try again';
            lastKey = null; render();
          });
        }
      }),
      h('p', { class: 'center muted' }, 'Picked at random in ', h('span', { 'data-timer': '' }), 's')
    );
  }

  function countdownScreen(s) {
    const spots = mySpots(s);
    const team = s.teams[s.me.team];
    return screen(
      h('div', { class: 'fc-big-spot', style: { color: team.color }, text: spots.map((i) => `#${i + 1}`).join(' & ') }),
      h('h2', { class: 'center' }, 'You go ', spots[0] === 0 ? 'first!' : `${ordinal(spots[0] + 1)} for `, spots[0] === 0 ? '' : h('span', { style: { color: team.color }, text: team.name })),
      spots.length > 1 && h('p', { class: 'center muted', text: 'Your team is short, so you go more than once.' }),
      h('p', { class: 'center muted', text: `Flip ${s.flipsEach} cups, then your next teammate goes. Your wind:` }),
      windLine(s.winds[spots[0]]),
      h('div', { class: 'pg-count fc-phone-count', 'data-countdown': '' })
    );
  }

  function flipScreen(s) {
    const sc = ensureScene();
    sc.setWind(myWind(s));
    const pad = h('div', { class: 'fc-pad' }, sc.canvas, flash, h('div', { id: 'fc-hint', class: 'fc-pad-hint' }));
    attachPad(pad);
    return h('main', { class: 'screen fc-phone-screen' },
      h('div', { class: 'fc-turn', text: s.me.subbing ? `Flipping for ${byId(s, myProg(s).current)?.name ?? 'your teammate'}!` : 'Your turn!' }),
      windLine(myWind(s)),
      pad,
      h('div', { id: 'fc-status', class: 'fc-status' }),
      motionButton()
    );
  }

  function waitScreen(s) {
    const prog = myProg(s);
    const team = s.teams[s.me.team];
    const legs = s.winds.length;
    const teamDone = prog.leg >= legs;
    const next = mySpots(s).find((i) => i >= prog.leg);
    const up = byId(s, prog.current);
    let title, sub = null;
    if (teamDone) title = 'Your team is done! 🎉';
    else if (next == null) title = 'You’re done ✓';
    else if (next === prog.leg + 1) title = 'You’re up next!';
    else title = `You’re up in ${next - prog.leg} turns`;
    if (next != null && !teamDone) sub = h('div', null, h('p', { class: 'center muted', text: 'Your wind will be:' }), windLine(s.winds[next]));
    return screen(
      h('div', { class: 'big-emoji', text: teamDone ? '🏁' : next == null ? '✅' : '⏳' }),
      h('h2', { class: 'center', text: title }),
      !teamDone && h('p', { class: 'center fc-now' }, 'Now flipping: ', h('b', { style: { color: team.color }, text: up?.name ?? '?' }), ' ', dots(prog.flips, s.flipsEach)),
      sub,
      motionButton(),
      h('div', { class: 'fc-race' },
        ['L', 'R'].map((t) => {
          const done = Math.min(s.progress[t].leg, legs);
          return h('div', { class: 'fc-race-row', style: { '--c': s.teams[t].color } },
            h('span', { class: 'fc-race-name', text: s.teams[t].name }),
            h('span', { class: 'fc-race-bar' }, h('span', { style: { width: `${(100 * (done + s.progress[t].flips / s.flipsEach)) / legs}%` } })),
            h('span', { class: 'fc-race-n', text: `${done}/${legs}` }));
        }))
    );
  }

  function endScreen(s) {
    const won = s.winner === s.me.team;
    return screen(
      h('div', { class: 'big-emoji', text: won ? '🏆' : '🥈' }),
      h('h2', { class: 'center', text: won ? 'Your team wins!' : `${s.teams[s.winner].name} wins` }),
      h('p', { class: 'center muted', text: `You flipped ${s.me.flips} cup${s.me.flips === 1 ? '' : 's'} in ${s.me.attempts} tries.` }),
      s.me.vip && h('button', { class: 'btn block', text: 'Play again', onclick: () => socket.emit('game:again') }),
      !s.me.vip && h('p', { class: 'center muted', text: 'The ★ player can start another game.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');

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
      case 'picking':
        key = `pick:${s.pick.captainId}`;
        build = () => pickScreen(s);
        break;
      case 'countdown':
        chosen = [];
        key = 'countdown';
        build = () => countdownScreen(s);
        break;
      case 'playing': {
        // Keep the flick screen up until our own cup has finished landing.
        const flick = s.me.myTurn || flipping;
        if (flick && !wasMyTurn) navigator.vibrate?.([120, 60, 120]);
        wasMyTurn = flick;
        const prog = myProg(s);
        key = flick ? `flip:${prog.leg}:${s.me.subbing}` : `wait:${['L', 'R'].map((t) => `${s.progress[t].leg}.${s.progress[t].flips}`).join()}:${prog.current}`;
        build = () => (flick ? flipScreen(s) : waitScreen(s));
        break;
      }
      case 'end':
        key = `end:${s.me.vip}`;
        build = () => endScreen(s);
        break;
      default:
        if (reloadForUnknownPhase(s.phase)) return;
        key = `unknown:${s.phase}`;
        build = () => screen(h('h2', { class: 'center', text: 'Hang tight…' }));
    }
    if (s.phase !== 'playing') { wasMyTurn = false; if (!flipping) scene?.reset(); }
    if (key !== lastKey && !(flipping && key.startsWith('flip'))) {
      lastKey = key;
      app.replaceChildren(header(s), build());
    } else {
      $('.phone-top')?.replaceWith(header(s));
    }
    if (s.phase === 'playing' && scene && !flipping) scene.setWind(myWind(s));
    updateStatus();
    Timer.set(s.phase === 'countdown' || s.phase === 'picking' ? s.remaining : null);
  }
})();
