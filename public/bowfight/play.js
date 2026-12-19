/* Bow Fight — phone controller: pick a team, then each turn plan a move or a shot and lock it in. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'bowfight-player';
  const NAME_KEY = 'party-name';
  const W = window.BowWorld;
  const view = BowView.create();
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

  // This turn's plan, as it's being set. The aim carries over from turn to turn.
  let mode = 'shoot';
  let aim = { angle: 45, power: 0.6, face: 1 };
  let steps = 0;
  let planTurn = null;
  let teamPlans = []; // teammates' plans (locked, or live while they set them)
  let flash = ''; // a short warning under the map (e.g. "Too steep")
  let flashTimer = 0;

  socket.on('connect', () => {
    if (session) join(session.code, session.name, session.token, true);
    else if (!state) renderJoin();
  });
  socket.on('state', (s) => { state = s; render(); });
  // Teammates' plans as they change, between full states.
  socket.on('plans', ({ turn, plans }) => {
    if (state?.phase !== 'planning' || turn !== state.turn) return;
    teamPlans = plans;
    updateView();
  });

  function join(code, name, token, silent) {
    joining = true;
    socket.emit('player:join', { code, name, token, game: 'bowfight' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/bowfight/play?code=${res.code}`);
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
    location.href = '/bowfight/play';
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
      h('div', { class: 'center' }, h('h1', { class: 'logo bf-logo', text: 'Bow Fight' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    ));
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- helpers ----------

  const myTeam = (s) => s.teams[s.me.team];
  const meP = (s) => s.players.find((p) => p.id === s.me.id);
  const canPlan = (s) => s.phase === 'planning' && s.me.alive && !s.me.locked;
  const myPlan = () => (mode === 'shoot' ? { shoot: { ...aim } } : { move: steps });

  function header(s) {
    const m = meP(s);
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': myTeam(s).color } }, s.me.vip ? '★ ' : '', s.me.name),
      s.phase === 'planning' && h('span', { class: 'timer', 'data-timer': '' }),
      s.phase !== 'lobby' && s.phase !== 'end' && h('span', { class: 'muted bf-top-line' },
        `Turn ${s.turn}`, m?.inGame ? ` · ${m.hp > 0 ? `❤️ ${m.hp}` : '💀'}` : ''));
  }

  const screen = (...kids) => h('main', { class: 'screen enter' }, kids);
  const waiting = (emoji, title, sub) => screen(
    h('div', { class: 'big-emoji', text: emoji }),
    h('h2', { class: 'center', text: title }),
    sub && h('p', { class: 'center muted', text: sub })
  );

  function say(text) {
    flash = text;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { flash = ''; refreshHint(); }, 1800);
    refreshHint();
  }

  // ---------- the map ----------

  function updateView() {
    const s = state;
    if (!s || !s.seed) return;
    const colorOf = (id) => s.players.find((p) => p.id === id)?.color;
    let plans = [];
    if (s.phase === 'planning') {
      plans = teamPlans.map((p) => ({ ...p, color: colorOf(p.id), style: p.locked ? 'locked' : 'draft' }));
      if (s.me.alive) {
        const mine = s.me.locked ? s.me.plan : myPlan();
        if (mine) plans.push({ id: s.me.id, ...mine, style: 'mine' });
      }
    }
    view.set({
      seed: s.seed,
      meId: s.me.id,
      archers: s.players.filter((p) => p.inGame).map((p) => ({ id: p.id, name: p.name, team: p.team, x: p.x, face: p.face, hp: p.hp })),
      stuck: s.stuck,
      plans
    });
  }

  function fitView() {
    const wrap = $('#bf-view');
    if (wrap) view.fit(wrap.clientWidth, wrap.clientHeight);
    const mini = $('#bf-mini');
    if (mini) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      mini.width = mini.clientWidth * dpr;
      mini.height = mini.clientHeight * dpr;
    }
  }
  const ro = new ResizeObserver(() => fitView());

  // The slider follows the view (it moves on its own during a replay), and the minimap redraws.
  (function syncSlider() {
    requestAnimationFrame(syncSlider);
    const input = $('#bf-cam');
    const mini = $('#bf-mini');
    if (!input || !mini) return;
    const c = view.cam();
    input.disabled = !c.scrollable;
    input.style.setProperty('--tw', `${Math.max(28, mini.clientWidth * c.view)}px`);
    if (document.activeElement !== input || !input.matches(':active')) input.value = Math.round(c.frac * 1000);
    view.drawMini(mini);
  })();

  function centerOnMe(now) {
    const m = state && meP(state);
    if (m?.inGame) view.centerOn(m.x, m.face > 0 ? 0.3 : 0.7, now);
  }

  // ---------- planning ----------

  let draftTimer = 0;
  let draftSent = 0;
  /** Tell teammates what I'm planning (throttled, it changes many times a second while dragging). */
  function sendDraft() {
    clearTimeout(draftTimer);
    const go = () => {
      draftSent = Date.now();
      const p = myPlan();
      socket.emit('player:draft', p.shoot && p.shoot.power < W.MIN_POWER ? { clear: true } : p);
    };
    const wait = 120 - (Date.now() - draftSent);
    if (wait <= 0) go(); else draftTimer = setTimeout(go, wait);
  }

  function changed() {
    updateView();
    refreshReadouts();
    sendDraft();
  }

  function setMode(m) {
    if (!canPlan(state) || mode === m) return;
    mode = m;
    if (m === 'move' && steps) aim.face = Math.sign(steps);
    refreshControls();
    changed();
  }

  /** Plan `want` steps (negative = left). If the way is blocked, stop at the last step that can be walked. */
  function setSteps(want) {
    const s = state;
    if (!canPlan(s) || mode !== 'move') return;
    const m = meP(s);
    want = Math.max(-W.STEPS_PER_TURN, Math.min(W.STEPS_PER_TURN, Math.round(want)));
    const ok = W.allowedSteps(view.terrain, m.x, want);
    if (ok !== want) say(`🚫 ${W.blocked(view.terrain, m.x + ok * W.STEP_PX, Math.sign(want))}`);
    if (ok === steps) { refreshReadouts(); return; } // snap the slider back
    steps = ok;
    view.centerOn(m.x + steps * W.STEP_PX, 0.5);
    changed();
  }

  /** How far the slider can go each way from where I stand (the rest of it is shaded). */
  function reach() {
    const m = state && meP(state);
    if (!m?.inGame || !view.terrain) return { lo: -W.STEPS_PER_TURN, hi: W.STEPS_PER_TURN };
    return { lo: W.allowedSteps(view.terrain, m.x, -W.STEPS_PER_TURN), hi: W.allowedSteps(view.terrain, m.x, W.STEPS_PER_TURN) };
  }

  function nudge(what, d) {
    if (!canPlan(state) || mode !== 'shoot') return;
    if (what === 'angle') {
      let a = aim.angle + d;
      if (a > W.MAX_ANGLE) { aim.face = -aim.face; a = 180 - a; } // past straight up: turn around
      aim.angle = Math.max(W.MIN_ANGLE, Math.min(W.MAX_ANGLE, a));
    } else aim.power = Math.max(0, Math.min(1, Math.round((aim.power + d) * 100) / 100));
    changed();
  }

  function lockIn() {
    const s = state;
    if (!canPlan(s)) return;
    if (mode === 'shoot' && aim.power < W.MIN_POWER) return say('Pull back the bow first');
    socket.emit('player:plan', myPlan(), (res) => { if (!res?.ok) say(res?.error || 'Try again.'); });
  }

  // Drag anywhere on the map to pull back the bow: the shot goes the opposite way of the drag.
  const DRAG_FULL = 150; // screen px of pull for 100% power
  let drag = null;
  view.canvas.addEventListener('pointerdown', (e) => {
    if (!canPlan(state) || mode !== 'shoot') return;
    drag = { x: e.clientX, y: e.clientY };
    view.canvas.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  view.canvas.addEventListener('pointermove', (e) => {
    if (!drag || !canPlan(state)) return;
    const dx = drag.x - e.clientX;
    const dy = drag.y - e.clientY;
    const len = Math.hypot(dx, dy);
    if (len < 8) return;
    if (Math.abs(dx) > 2) aim.face = dx > 0 ? 1 : -1;
    aim.angle = Math.round(Math.max(W.MIN_ANGLE, Math.min(W.MAX_ANGLE, (Math.atan2(-dy, Math.abs(dx)) * 180) / Math.PI)));
    aim.power = Math.round(Math.min(1, len / DRAG_FULL) * 100) / 100;
    changed();
  });
  const endDrag = () => { drag = null; };
  view.canvas.addEventListener('pointerup', endDrag);
  view.canvas.addEventListener('pointercancel', endDrag);

  // ---------- controls ----------

  function stepper(id, label, onMinus, onPlus) {
    return h('div', { class: 'bf-stepper' },
      h('button', { class: 'bf-nudge', text: '−', 'aria-label': `Less ${label}`, onclick: onMinus }),
      h('div', { class: 'bf-read' }, h('small', { text: label.toUpperCase() }), h('span', { id })),
      h('button', { class: 'bf-nudge', text: '+', 'aria-label': `More ${label}`, onclick: onPlus }));
  }

  // Drag left or right to plan up to 5 steps that way; the middle is "stay put".
  function moveSlider() {
    const n = W.STEPS_PER_TURN;
    const input = h('input', {
      type: 'range', id: 'bf-move', class: 'bf-move-range', min: -n, max: n, step: 1, value: steps,
      'aria-label': 'Steps to walk: left is negative, right is positive'
    });
    input.addEventListener('input', () => setSteps(Number(input.value)));
    const { lo, hi } = reach();
    const pct = (v) => `${((v + n) / (2 * n)) * 100}%`;
    input.style.setProperty('--lo', pct(lo));
    input.style.setProperty('--hi', pct(hi));
    return h('div', { class: 'bf-move' },
      h('div', { class: 'bf-steps' }, h('b', { id: 'bf-steps' }), h('small', { id: 'bf-steps-label' })),
      input,
      h('div', { class: 'bf-move-ticks' }, Array.from({ length: 2 * n + 1 }, (_, i) => h('span', { text: i === 0 ? '◀' : i === 2 * n ? '▶' : i === n ? '0' : '' }))));
  }

  function controls(s) {
    if (s.phase === 'playing') return h('div', { id: 'bf-controls', class: 'bf-controls' });
    if (!s.me.alive) {
      return h('div', { id: 'bf-controls', class: 'bf-controls' },
        h('div', { class: 'bf-note', text: '💀 You’re out. You can still watch your team’s plans.' }));
    }
    if (s.me.locked) {
      const team = s.players.filter((p) => p.team === s.me.team && p.inGame && p.hp > 0 && p.connected);
      const ready = team.filter((p) => p.locked).length;
      return h('div', { id: 'bf-controls', class: 'bf-controls' },
        h('div', { class: 'bf-note', text: `✓ Locked in · ${ready} of ${team.length} on your team ready` }),
        h('button', { class: 'btn ghost block', text: '✏️ Change my plan', onclick: () => socket.emit('player:unplan') }));
    }
    const tab = (m, text) => h('button', { class: `bf-tab${mode === m ? ' on' : ''}`, text, onclick: () => setMode(m) });
    return h('div', { id: 'bf-controls', class: 'bf-controls' },
      h('div', { class: 'bf-tabs' }, tab('move', '🚶 Move'), tab('shoot', '🏹 Shoot')),
      mode === 'shoot'
        ? h('div', { class: 'bf-row' },
          stepper('bf-ang', 'Angle', () => nudge('angle', -1), () => nudge('angle', 1)),
          stepper('bf-pow', 'Power', () => nudge('power', -0.01), () => nudge('power', 0.01)))
        : moveSlider(),
      h('button', { class: 'btn block bf-lock', text: '🔒 Lock in', onclick: lockIn }));
  }

  // Rebuilt only when what they show changes, so a state update (a teammate locking in, say)
  // never swaps the slider out from under a finger that's dragging it.
  let controlsSig = '';
  function refreshControls(force) {
    const old = $('#bf-controls');
    if (!old || !state) return;
    const s = state;
    const team = s.players.filter((p) => p.team === s.me.team && p.inGame && p.hp > 0 && p.connected);
    const m = meP(s);
    const sig = [s.phase, s.turn, s.me.alive, s.me.locked, mode, m?.x, team.length, team.filter((p) => p.locked).length].join('|');
    if (!force && sig === controlsSig && old.isConnected) { refreshReadouts(); refreshHint(); return; }
    controlsSig = sig;
    old.replaceWith(controls(s));
    refreshReadouts();
    refreshHint();
  }

  function refreshReadouts() {
    const ang = $('#bf-ang');
    if (ang) ang.textContent = `${aim.face < 0 ? '◀ ' : ''}${Math.round(aim.angle)}°${aim.face > 0 ? ' ▶' : ''}`;
    const pow = $('#bf-pow');
    if (pow) pow.textContent = `${Math.round(aim.power * 100)}%`;
    const st = $('#bf-steps');
    if (st) st.textContent = steps > 0 ? `${steps} ▶` : steps < 0 ? `◀ ${-steps}` : '0';
    const range = $('#bf-move');
    if (range && Number(range.value) !== steps) range.value = steps;
    const sl = $('#bf-steps-label');
    if (sl) sl.textContent = steps ? `step${Math.abs(steps) > 1 ? 's' : ''} ${steps > 0 ? 'right' : 'left'}` : 'stay put';
  }

  function refreshHint() {
    const el = $('#bf-hint');
    if (!el || !state) return;
    const s = state;
    el.classList.toggle('warn', Boolean(flash));
    el.textContent = flash
      || (s.phase === 'playing' ? 'Here we go!'
        : !s.me.alive || s.me.locked ? ''
          : mode === 'move' ? `Drag the slider to plan up to ${W.STEPS_PER_TURN} steps`
            : 'Drag on the map to pull back the bow');
  }

  // ---------- screens ----------

  function lobbyScreen(s) {
    const count = s.players.filter((p) => p.connected).length;
    const teamBtn = (t) => h('button', {
      class: `ctf-team-btn${s.me.team === t ? ' on' : ''}`, style: { '--c': s.teams[t].color },
      onclick: () => socket.emit('player:team', { team: t })
    }, h('b', { text: s.teams[t].name }), h('span', { text: `${s.players.filter((p) => p.team === t).length} players · ${t === 'L' ? 'left' : 'right'} side` }));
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

  function gameScreen(s) {
    const input = h('input', { type: 'range', id: 'bf-cam', min: 0, max: 1000, step: 1, value: 0, 'aria-label': 'Scroll the map' });
    input.addEventListener('input', () => view.setCamFrac(input.value / 1000));
    const wrap = h('div', { id: 'bf-view', class: 'bf-view' }, view.canvas);
    const main = h('main', { class: 'screen bf-phone-screen' },
      wrap,
      h('div', { class: 'bf-scroll' }, h('canvas', { id: 'bf-mini' }), input),
      h('div', { id: 'bf-hint', class: 'bf-hint' }),
      controls(s));
    controlsSig = '';
    ro.disconnect();
    ro.observe(wrap);
    return main;
  }

  function endScreen(s) {
    const draw = s.winner === 'draw';
    const won = s.winner === s.me.team;
    const st = meP(s)?.stats;
    return screen(
      h('div', { class: 'big-emoji', text: draw ? '🤝' : won ? '🏆' : '🏹' }),
      h('h2', { class: 'center', text: draw ? 'Nobody left standing!' : won ? 'Your team wins!' : `${s.teams[s.winner].name} wins` }),
      st && h('div', { class: 'mini-board' },
        h('div', null, h('span', { text: 'Hits' }), h('span', { text: `${st.hits} of ${st.shots}` })),
        h('div', null, h('span', { text: 'Headshots' }), h('span', { text: st.headshots })),
        h('div', null, h('span', { text: 'Knockouts' }), h('span', { text: st.kills })),
        h('div', null, h('span', { text: 'Damage dealt' }), h('span', { text: st.damage })),
        h('div', null, h('span', { text: 'Steps walked' }), h('span', { text: st.steps }))),
      s.me.vip && h('button', { class: 'btn block', text: 'Play again', onclick: () => socket.emit('game:again') }),
      !s.me.vip && h('p', { class: 'center muted', text: 'The VIP can start another game.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  // ---------- render ----------

  function render() {
    const s = state;
    if (!s || s.role !== 'player') return;
    const inPlay = s.phase === 'planning' || s.phase === 'playing';

    // A new turn: fresh move plan, my team's plans from the state, and the view back on me.
    if (s.phase === 'planning' && planTurn !== s.turn) {
      const first = planTurn === null;
      planTurn = s.turn;
      steps = 0;
      if (first) aim.face = meP(s)?.face ?? (s.me.team === 'L' ? 1 : -1); // start facing the other team
    }
    if (s.phase === 'planning') teamPlans = s.teamPlans || [];
    if (s.phase !== 'planning' && s.phase !== 'playing') planTurn = null;

    let key;
    let build;
    switch (s.phase) {
      case 'lobby':
        key = `lobby:${s.players.map((p) => `${p.id}${p.team}${p.connected}`).join()}:${s.me.vip}:${s.canStart}`;
        build = () => lobbyScreen(s);
        break;
      case 'planning':
      case 'playing':
        if (!s.me.inGame) { key = 'watch'; build = () => waiting('👀', 'Watch the big screen', 'You’ll be in the next game.'); break; }
        key = 'game';
        build = () => gameScreen(s);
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

    const fresh = key !== lastKey;
    if (fresh) {
      lastKey = key;
      app.replaceChildren(header(s), build());
      fitView();
    } else {
      app.querySelector('.phone-top')?.replaceWith(header(s));
      refreshControls();
    }
    if (inPlay && s.me.inGame) {
      updateView();
      if (s.phase === 'playing') view.play(s.replay);
      else if (fresh || controlsTurn !== s.turn) centerOnMe(fresh);
      controlsTurn = s.phase === 'planning' ? s.turn : controlsTurn;
      refreshReadouts();
      refreshHint();
      if (s.phase === 'planning' && canPlan(s) && sentTurn !== s.turn) { sentTurn = s.turn; sendDraft(); }
    }
    Timer.set(s.phase === 'planning' ? s.remaining : null);
  }
  let controlsTurn = null;
  let sentTurn = null;

  // Keyboard, for testing on a laptop: M/S switch, arrows adjust, Enter locks in.
  addEventListener('keydown', (e) => {
    if (!state || !canPlan(state) || e.target.tagName === 'INPUT') return;
    const big = e.shiftKey ? 5 : 1;
    if (e.key === 'm') setMode('move');
    else if (e.key === 's') setMode('shoot');
    else if (e.key === 'Enter') lockIn();
    else if (mode === 'move' && e.key === 'ArrowLeft') setSteps(steps - 1);
    else if (mode === 'move' && e.key === 'ArrowRight') setSteps(steps + 1);
    else if (mode === 'shoot' && e.key === 'ArrowLeft') nudge('angle', big * aim.face);
    else if (mode === 'shoot' && e.key === 'ArrowRight') nudge('angle', -big * aim.face);
    else if (mode === 'shoot' && e.key === 'ArrowUp') nudge('power', 0.01 * big);
    else if (mode === 'shoot' && e.key === 'ArrowDown') nudge('power', -0.01 * big);
    else return;
    e.preventDefault();
  });
})();
