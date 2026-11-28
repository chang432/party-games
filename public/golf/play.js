/* Mini Golf — phone controller: aim and putt when it's your turn, watch the others otherwise. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'golf-player';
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
  let course = null;
  let aim = null; // { angle, power } being lined up on this phone
  let aimTurn = null;
  let shooting = false;
  let playingId = null;

  socket.on('connect', () => {
    if (session) join(session.code, session.name, session.token, true);
    else if (!state) renderJoin();
  });
  socket.on('state', (s) => { state = s; render(); });

  function join(code, name, token, silent) {
    joining = true;
    socket.emit('player:join', { code, name, token, game: 'golf' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/golf/play?code=${res.code}`);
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
    location.href = '/golf/play';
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
      h('div', { class: 'center' }, h('h1', { class: 'logo gf-logo', text: 'Mini Golf' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    ));
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- course + aiming ----------

  function ensureCourse(s) {
    if (!course) {
      course = Golf.createCourse({ physics: s.physics });
      course.setOrient('up');
      let dragging = false;
      let lastSent = 0;
      const aimAt = (e) => {
        const ball = myBall();
        if (!ball) return;
        const [x, y] = course.toField(e.clientX, e.clientY);
        const dx = x - ball.x;
        const dy = y - ball.y;
        const dist = Math.hypot(dx, dy);
        aim = dist < state.physics.ballR * 1.5 ? null : { angle: Math.atan2(dy, dx), power: Math.min(1, dist / course.AIM_SCALE) };
        course.aim(aim && { x: ball.x, y: ball.y, ...aim });
        updateControls();
        const now = Date.now();
        if (aim && now - lastSent > 60) { lastSent = now; socket.emit('player:aim', aim); }
      };
      course.canvas.addEventListener('pointerdown', (e) => {
        if (!state?.me.myTurn || shooting) return;
        e.preventDefault();
        course.canvas.setPointerCapture(e.pointerId);
        dragging = true;
        aimAt(e);
      });
      course.canvas.addEventListener('pointermove', (e) => { if (dragging) { e.preventDefault(); aimAt(e); } });
      const stopDrag = () => {
        // The server throttles aim updates, so send the final one just after the window.
        if (dragging && aim) { const last = aim; setTimeout(() => socket.emit('player:aim', last), 80); }
        dragging = false;
      };
      course.canvas.addEventListener('pointerup', stopDrag);
      course.canvas.addEventListener('pointercancel', stopDrag);
    }
    course.setCourse(s.course);
    return course;
  }

  const myBall = () => state?.balls.find((b) => b.id === state.me.id);

  function updateControls() {
    const power = $('#gf-power');
    if (!power) return;
    power.textContent = aim ? `Power ${Math.round(aim.power * 100)}%` : 'Drag to aim';
    const btn = $('#gf-putt');
    btn.disabled = !aim || shooting;
    btn.textContent = shooting ? 'Here it goes…' : 'Putt!';
  }

  function putt() {
    if (!aim || shooting) return;
    shooting = true;
    updateControls();
    socket.emit('player:shoot', aim, (res) => {
      if (!res?.ok) { shooting = false; updateControls(); }
    });
  }

  // ---------- pieces ----------

  function header(s) {
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': s.me.color } }, s.me.vip ? '★ ' : '', s.me.name),
      s.course && s.phase !== 'end' && h('span', { class: 'gf-phone-hole', text: `Hole ${s.course.number} · Par ${s.course.par}` }),
      h('span', { class: 'timer', 'data-timer': '' })
    );
  }

  const screen = (...kids) => h('main', { class: 'screen enter' }, kids);
  const courseScreen = (...kids) => h('main', { class: 'screen gf-phone-screen' }, kids);
  const meIn = (s) => s.players.find((p) => p.id === s.me.id);

  function statusLine(s) {
    const cur = s.players.find((p) => p.id === s.currentId);
    if (s.me.holed) return `You’re in! ⛳ ${s.me.strokes} stroke${s.me.strokes === 1 ? '' : 's'}`;
    if (s.me.pickedUp) return 'Picked up — 7 on this hole';
    if (s.phase === 'rolling') return `${cur?.name ?? 'Someone'} putts…`;
    const pos = s.upNext.indexOf(s.me.id);
    return `${cur?.name ?? 'Someone'} is up${pos === 0 ? ' — you’re next!' : pos > 0 ? ` — you’re ${pos + 1} away` : ''}`;
  }

  function lobbyScreen(s) {
    const count = s.players.filter((p) => p.connected).length;
    const vip = s.players.find((p) => p.vip);
    return screen(
      h('div', { class: 'big-emoji', text: '⛳' }),
      h('h2', { class: 'center', text: `You’re in, ${s.me.name}!` }),
      h('p', { class: 'center muted', text: `${count} player${count === 1 ? '' : 's'} · ${s.holes.length} holes` }),
      s.me.vip
        ? h('button', { class: 'btn block', text: 'Tee off!', onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); } })
        : h('p', { class: 'center muted', text: `Waiting for ${vip?.name ?? 'the ★ player'} to start.` }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  function introScreen(s) {
    return courseScreen(
      h('div', { class: 'gf-phone-line' }, h('b', { text: s.course.name }), ` · Par ${s.course.par}`),
      h('div', { class: 'gf-phone-course' }, course.canvas),
      h('p', { class: 'center muted', text: 'Everyone tees off first, then whoever is furthest from the cup goes next.' })
    );
  }

  function myTurnScreen(s) {
    return courseScreen(
      h('div', { class: 'gf-phone-line' }, `Your shot · stroke ${s.me.strokes + 1} · `, h('span', { id: 'gf-power' })),
      h('div', { class: 'gf-phone-course' }, course.canvas),
      h('button', { id: 'gf-putt', class: 'btn block', text: 'Putt!', onclick: putt }),
      h('p', { class: 'center muted small', text: 'Drag towards where you want to hit: further = harder. The dotted line shows the path.' })
    );
  }

  function watchScreen(s) {
    return courseScreen(
      h('div', { class: 'gf-phone-line', id: 'gf-status', text: statusLine(s) }),
      h('div', { class: 'gf-phone-course' }, course.canvas)
    );
  }

  function holeEndScreen(s) {
    const me = meIn(s);
    const strokes = me?.card[s.course.number - 1];
    const par = s.course.par;
    const word = strokes === 1 ? 'Hole in one!' : strokes <= par - 2 ? 'Eagle!' : strokes === par - 1 ? 'Birdie!' : strokes === par ? 'Par' : strokes === par + 1 ? 'Bogey' : strokes >= 7 ? 'Picked up' : 'Double bogey+';
    const sorted = [...s.players].sort((a, b) => a.total - b.total);
    return screen(
      h('div', { class: 'big-emoji', text: strokes <= par ? '🎉' : '⛳' }),
      h('h2', { class: 'center', text: word }),
      h('p', { class: 'center', text: `${strokes} on hole ${s.course.number} · ${me?.total} total (${Golf.toParText(me?.toPar ?? 0)})` }),
      h('div', { class: 'mini-board' },
        sorted.map((p, i) => h('div', { class: p.id === s.me.id ? 'me' : '', style: { '--c': p.color } },
          h('span', { text: `${i + 1}. ${p.name}` }), h('span', { text: `${p.total} (${Golf.toParText(p.toPar)})` }))))
    );
  }

  function endScreen(s) {
    const sorted = [...s.players].sort((a, b) => a.total - b.total);
    const me = meIn(s);
    const rank = sorted.filter((p) => p.total < me.total).length + 1;
    return screen(
      h('div', { class: 'big-emoji', text: rank === 1 ? '🏆' : '⛳' }),
      h('h2', { class: 'center', text: rank === 1 ? 'You win!' : `You finished #${rank}` }),
      h('p', { class: 'center muted', text: `${me.total} strokes (${Golf.toParText(me.toPar)})` }),
      h('div', { class: 'mini-board' },
        sorted.map((p, i) => h('div', { class: p.id === s.me.id ? 'me' : '', style: { '--c': p.color } },
          h('span', { text: `${i + 1}. ${p.name}` }), h('span', { text: `${p.total} (${Golf.toParText(p.toPar)})` })))),
      s.me.vip && h('button', { class: 'btn block', text: 'Play again', onclick: () => socket.emit('game:again') }),
      !s.me.vip && h('p', { class: 'center muted', text: 'The ★ player can start another round.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  socket.on('aim', (a) => {
    if (!course || state?.phase !== 'aiming' || a.id !== state.currentId || state.me.myTurn) return;
    const ball = state.balls.find((b) => b.id === a.id);
    if (ball) course.aim({ x: ball.x, y: ball.y, angle: a.angle, power: a.power });
  });

  // ---------- render ----------

  function render() {
    const s = state;
    if (!s || s.role !== 'player') return;
    let key;
    let build;
    const onCourse = ['holeIntro', 'aiming', 'rolling'].includes(s.phase);
    if (onCourse) ensureCourse(s);

    // A fresh aim for each new turn.
    const turnKey = `${s.holeNumber}:${s.currentId}:${s.me.strokes}`;
    if (turnKey !== aimTurn) { aimTurn = turnKey; aim = null; shooting = false; }

    switch (s.phase) {
      case 'lobby':
        key = `lobby:${s.me.vip}:${s.players.length}`;
        build = () => lobbyScreen(s);
        break;
      case 'holeIntro':
        key = `intro:${s.holeNumber}`;
        build = () => introScreen(s);
        break;
      case 'aiming':
        key = s.me.myTurn ? `aim:${turnKey}` : `watch:${s.holeNumber}`;
        build = () => (s.me.myTurn ? myTurnScreen(s) : watchScreen(s));
        break;
      case 'rolling':
        key = `watch:${s.holeNumber}`;
        build = () => watchScreen(s);
        break;
      case 'holeEnd':
        key = `holeEnd:${s.holeNumber}`;
        build = () => holeEndScreen(s);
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
      lastKey = key;
      app.replaceChildren(header(s), build());
      course?.fit();
    } else {
      $('.phone-top')?.replaceWith(header(s));
      const st = $('#gf-status');
      if (st) st.textContent = statusLine(s);
    }
    Timer.set(s.phase === 'rolling' ? null : s.remaining);

    if (!onCourse) { course?.stop(); playingId = null; return; }
    const base = { balls: Golf.ballScene(s, s.me.id), aim: null };
    if (s.phase === 'rolling' && s.replay) {
      if (playingId !== s.replay.id) {
        playingId = s.replay.id;
        course.play(s.replay, base, Golf.REVEAL_MS);
      }
      return;
    }
    playingId = null;
    const ball = myBall();
    course.show({ ...base, aim: s.me.myTurn && aim && ball ? { x: ball.x, y: ball.y, ...aim } : null });
    updateControls();
  }
})();
