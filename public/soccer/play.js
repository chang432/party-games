/* Turn-Based Soccer — phone controller: pick a team, then aim your puck each turn. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'soccer-player';
  const NAME_KEY = 'party-name';
  connectionBanner(socket);
  // Edges flash in the last 5 s of aiming if I still haven't locked in.
  Pitch.hurryFlash(() => state?.phase === 'planning' && !allLocked());

  const params = new URLSearchParams(location.search);
  const urlCode = (params.get('code') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

  let session = null;
  try { session = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch {}
  if (urlCode && session && session.code !== urlCode) session = null;

  let state = null;
  let lastKey = null;
  let joinError = '';
  let joining = false;
  let pitch = null;
  // aim / locked / boostOn / lastAngle are for the puck being aimed right now (`cur`). A player
  // with clones aims several pucks: the others' state waits in `parked` until switched to.
  let aim = null; // { angle, power } being set on this phone
  let aimTurn = -1;
  let locked = false;
  let boostOn = false; // ⚡ armed for this turn's move
  let lastAngle = null; // direction of my last real aim, kept when the power bar takes power to 0
  let cur = null; // id of the puck I'm aiming
  const parked = new Map(); // my other pucks: id → { aim, locked, boostOn, lastAngle }
  let watching = 0; // non-zero while replaying the last turn on this phone (a token, so stale callbacks are ignored)
  let drawMode = false; // ✏️ on: dragging the pitch draws for teammates instead of aiming
  let drawings = []; // my team's sketches: [{ id, color, pts: [[x, y], …] }] in field units
  let playingId = null;

  socket.on('connect', () => {
    if (session) join(session.code, session.name, session.token, true);
    else if (!state) renderJoin();
  });
  socket.on('state', (s) => { state = s; render(); });
  // Teammates' live aims arrive between full states.
  socket.on('aims', ({ turn, moves }) => {
    if (state?.phase !== 'planning' || state.turn !== turn) return;
    state.teamMoves = moves;
    drawPlanning();
  });

  // Teammates' sketches, a few points at a time.
  socket.on('drawing', (msg) => {
    if (msg.op === 'clear') drawings = [];
    else if (msg.op === 'add') {
      const stroke = drawings.find((d) => d.id === msg.id);
      if (stroke) stroke.pts.push(...msg.pts);
      else drawings.push({ id: msg.id, color: msg.color, pts: [...msg.pts] });
    }
    drawPlanning();
  });
  function fetchDrawings() {
    socket.emit('player:drawings', null, (res) => {
      if (!res?.ok) return;
      drawings = res.strokes.map((d) => ({ ...d, pts: [...d.pts] }));
      drawPlanning();
    });
  }

  // ---------- my pucks (more than one with clones) ----------

  const myPucks = () => state?.myPucks ?? [];
  const hasMany = () => myPucks().length > 1;
  const curInfo = () => myPucks().find((p) => p.id === cur) || { id: cur, boostIn: state?.me.boostIn ?? 0 };
  const allLocked = () => locked && [...parked.values()].every((p) => p.locked);
  // Your own puck is 1; clones are 2, 3, … (matching the A2, A3 labels on the pitch).
  const puckLabel = (id) => `puck ${(myPucks().find((p) => p.id === id)?.clone ?? 0) + 1}`;

  /** Fresh per-puck state for a new turn (or a reconnect mid-turn), from what the server has locked. */
  function resetPucks(s) {
    parked.clear();
    const list = s.myPucks?.length ? s.myPucks : [{ id: s.me.id, move: s.myMove }];
    list.forEach((pk, i) => {
      const m = pk.move;
      const st = { aim: m, locked: Boolean(m), boostOn: Boolean(m?.boost), lastAngle: m?.power > 0 ? m.angle : null };
      if (i === 0) { cur = pk.id; ({ aim, locked, boostOn, lastAngle } = st); } else parked.set(pk.id, st);
    });
  }

  function switchPuck(id) {
    if (id === cur || !parked.has(id)) return;
    if (watching) stopWatching();
    if (drawMode) setDrawMode(false);
    if (!locked) shareAim(true); // flush this puck's live aim before moving on
    parked.set(cur, { aim, locked, boostOn, lastAngle });
    ({ aim, locked, boostOn, lastAngle } = parked.get(id));
    parked.delete(id);
    cur = id;
    drawPlanning();
    updateControls();
  }
  /** The puck ⇄ goes to: the next one after this in order, preferring one not locked yet. */
  function nextPuck() {
    const order = myPucks().map((p) => p.id).filter((id) => id === cur || parked.has(id));
    const i = order.indexOf(cur);
    const after = [...order.slice(i + 1), ...order.slice(0, i)];
    return after.find((id) => !parked.get(id)?.locked) ?? after[0];
  }

  // ---------- drawing ----------
  // My stroke is drawn locally right away and sent in small batches (~20 a second).
  let strokeSeq = 0;
  let stroke = null; // { key, local } while my finger is down
  let unsent = [];
  let drawTimer = 0;
  function flushStroke() {
    clearTimeout(drawTimer);
    drawTimer = 0;
    if (!stroke || !unsent.length) return;
    socket.emit('player:draw', { id: stroke.key, pts: unsent });
    unsent = [];
  }
  function drawPoint(x, y, first) {
    const pts = stroke.local.pts;
    const last = pts[pts.length - 1];
    if (!first && last && Math.hypot(x - last[0], y - last[1]) < 5) return;
    const p = [Math.round(x), Math.round(y)];
    pts.push(p);
    unsent.push(p);
    if (!drawTimer) drawTimer = setTimeout(flushStroke, 50);
    drawPlanning();
  }
  function startStroke(x, y) {
    const key = `${Date.now().toString(36)}${(strokeSeq++).toString(36)}`;
    stroke = { key, local: { id: `${state.me.id}:${key}`, color: state.me.color, pts: [] } };
    drawings.push(stroke.local);
    drawPoint(x, y, true);
  }
  function endStroke() {
    flushStroke();
    stroke = null;
  }
  function setDrawMode(on) {
    if (on === drawMode) return;
    if (watching) stopWatching();
    endStroke();
    drawMode = on;
    drawPlanning();
    updateControls();
  }
  function clearDrawings() {
    endStroke();
    drawings = [];
    socket.emit('player:drawclear');
    drawPlanning();
  }

  // Stream my aim to teammates while dragging, at most ~12 times a second.
  let aimSent = 0;
  let aimTimer = 0;
  function shareAim(now = false) {
    clearTimeout(aimTimer);
    const send = () => {
      aimSent = Date.now();
      socket.emit('player:aim', aim ? { puck: cur, angle: aim.angle, power: aim.power, boost: boostOn } : { puck: cur, clear: true });
    };
    const wait = 80 - (Date.now() - aimSent);
    if (now || wait <= 0) send();
    else aimTimer = setTimeout(send, wait);
  }

  function join(code, name, token, silent) {
    joining = true;
    socket.emit('player:join', { code, name, token, game: 'soccer' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/soccer/play?code=${res.code}`);
        fetchDrawings();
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
    location.href = '/soccer/play';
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
      h('div', { class: 'center' }, h('h1', { class: 'logo sc-logo', text: 'Turn-Based Soccer' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    ));
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- pitch + aiming ----------

  function ensurePitch(s) {
    if (!pitch) {
      pitch = Pitch.createPitch({ field: s.field, teams: s.teams });
      let dragging = false;
      const aimAt = (e) => {
        const me = state?.pucks.find((p) => p.id === cur);
        if (!me) return;
        const [x, y] = pitch.toField(e.clientX, e.clientY);
        const dx = x - me.x;
        const dy = y - me.y;
        const dist = Math.hypot(dx, dy);
        aim = dist < state.field.puckR * 0.6 ? { angle: 0, power: 0 } : { angle: Math.atan2(dy, dx), power: Math.min(1, dist / state.field.maxTravel) };
        if (aim.power > 0) lastAngle = aim.angle;
        aimChanged();
      };
      pitch.canvas.addEventListener('pointerdown', (e) => {
        if (state?.phase !== 'planning') return;
        e.preventDefault();
        if (watching) stopWatching(); // touching the pitch goes straight back to aiming
        // Driving two pucks: touching the other one switches to aiming it.
        if (!drawMode && parked.size) {
          const [x, y] = pitch.toField(e.clientX, e.clientY);
          const hit = state.pucks.find((p) => parked.has(p.id) && Math.hypot(p.x - x, p.y - y) < state.field.puckR * 1.2);
          if (hit) { switchPuck(hit.id); return; }
        }
        pitch.canvas.setPointerCapture(e.pointerId);
        dragging = drawMode ? 'draw' : 'aim';
        if (dragging === 'draw') startStroke(...pitch.toField(e.clientX, e.clientY));
        else aimAt(e);
      });
      pitch.canvas.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        e.preventDefault();
        if (dragging === 'draw') { if (stroke) drawPoint(...pitch.toField(e.clientX, e.clientY)); } else aimAt(e);
      });
      const stopDrag = () => {
        if (dragging === 'draw') endStroke();
        else if (dragging) shareAim(true);
        dragging = false;
      };
      pitch.canvas.addEventListener('pointerup', stopDrag);
      pitch.canvas.addEventListener('pointercancel', stopDrag);
    }
    pitch.setOrient(s.me.team === 'L' ? 'upL' : 'upR');
    return pitch;
  }

  function planningScene(s) {
    const pucks = Pitch.puckScene(s, s.me.id);
    const arrows = [];
    const team = s.teams[s.me.team];
    for (const m of s.teamMoves) {
      const p = pucks.find((q) => q.id === m.id);
      // Locked-in plans are solid; teammates still aiming show as a fainter dashed arrow.
      if (p && m.power > 0) {
        arrows.push({ x: p.x, y: p.y, angle: m.angle, power: m.power, boost: m.boost, color: team.color, dashed: !m.locked, ghost: true, alpha: m.locked ? 0.9 : 0.6 });
      }
    }
    for (const m of s.teamMoves) {
      const p = pucks.find((q) => q.id === m.id);
      if (p && m.locked && m.anchor) p.anchor = true;
    }
    // My other puck (if I drive two): its plan in white, fainter, dashed until locked.
    for (const [id, st] of parked) {
      const p = pucks.find((q) => q.id === id);
      if (!p) continue;
      if (st.locked && st.aim?.power === 0) p.anchor = true;
      if (st.aim?.power > 0) arrows.push({ x: p.x, y: p.y, angle: st.aim.angle, power: st.aim.power, boost: st.boostOn, color: '#fff8ec', ghost: true, dashed: !st.locked, alpha: 0.6 });
    }
    const me = pucks.find((p) => p.id === cur);
    if (me) me.active = !locked;
    if (me && locked && aim?.power === 0) me.anchor = true;
    if (me && aim && aim.power > 0) arrows.push({ x: me.x, y: me.y, angle: aim.angle, power: aim.power, boost: boostOn, color: '#fff8ec', mine: true, ghost: true });
    return { pucks, ball: s.ball, arrows, drawings };
  }
  function aimChanged(now = false) {
    if (locked) { locked = false; socket.emit('player:unmove', { puck: cur }); }
    shareAim(now);
    drawPlanning();
    updateControls();
  }

  // ---------- power bar ----------
  // A vertical 0–100 slider beside the pitch. It sets the power of the current direction
  // (straight up the pitch, i.e. at the other team's goal, if you haven't aimed yet).

  const attackAngle = () => (state?.me.team === 'R' ? Math.PI : 0);
  function setPower(pct, now = false) {
    if (state?.phase !== 'planning') return;
    if (watching) stopWatching();
    if (drawMode) setDrawMode(false); // touching the power bar means you're aiming again
    const power = Math.max(0, Math.min(100, Math.round(pct))) / 100;
    if (aim?.power === power && !locked) return;
    const angle = aim && aim.power > 0 ? aim.angle : lastAngle ?? attackAngle();
    aim = { angle: power > 0 ? angle : 0, power };
    if (power > 0) lastAngle = angle;
    aimChanged(now);
  }
  function powerBar() {
    const fill = h('div', { class: 'sc-power-fill' });
    const thumb = h('div', { class: 'sc-power-thumb' });
    const value = h('div', { class: 'sc-power-value' });
    const track = h('div', { class: 'sc-power-track' }, fill, thumb);
    const bar = h('div', {
      id: 'sc-powerbar', class: 'sc-power', role: 'slider', tabindex: 0,
      'aria-label': 'Power', 'aria-valuemin': 0, 'aria-valuemax': 100
    }, h('div', { class: 'sc-power-max', text: '100' }), track, h('div', { class: 'sc-power-min', text: '0' }), value);
    const fromPointer = (e) => {
      const r = track.getBoundingClientRect();
      return (1 - (e.clientY - r.top) / r.height) * 100;
    };
    let sliding = false;
    bar.addEventListener('pointerdown', (e) => {
      if (state?.phase !== 'planning') return;
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      sliding = true;
      setPower(fromPointer(e));
    });
    bar.addEventListener('pointermove', (e) => { if (sliding) { e.preventDefault(); setPower(fromPointer(e)); } });
    const end = () => { if (sliding) shareAim(true); sliding = false; };
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
    bar.addEventListener('keydown', (e) => {
      const now = Math.round((aim?.power ?? 0) * 100);
      const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[e.key];
      if (step) { e.preventDefault(); setPower(now + step, true); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); setPower(e.key === 'End' ? 100 : 0, true); }
    });
    return bar;
  }
  function updatePowerBar() {
    const bar = $('#sc-powerbar');
    if (!bar) return;
    const pct = Math.round((aim?.power ?? 0) * 100);
    bar.style.setProperty('--p', `${pct}%`);
    bar.setAttribute('aria-valuenow', pct);
    bar.classList.toggle('boost', boostOn && pct > 0);
    bar.classList.toggle('locked', locked);
    bar.querySelector('.sc-power-value').textContent = `${pct}`;
  }

  const drawPlanning = () => { if (state?.phase === 'planning' && !watching) pitch.show(planningScene(state)); };

  // ---------- replay the previous turn ----------

  function watchLastTurn() {
    if (watching) { stopWatching(); return; }
    const token = Date.now();
    watching = token;
    updateControls();
    socket.emit('player:lastturn', null, (res) => {
      if (watching !== token || state?.phase !== 'planning') return;
      if (!res?.ok) { stopWatching(); return; }
      // Everyone's arrows (and ⚓ anchors) from the start of that turn, then the turn itself.
      const base = { pucks: Pitch.puckScene(state, state.me.id), ball: state.ball, arrows: [] };
      pitch.play(res.replay, base, LAST_TURN_REVEAL_MS, {
        onDone: () => setTimeout(() => { if (watching === token) stopWatching(); }, 1200)
      });
    });
  }
  const LAST_TURN_REVEAL_MS = 2500;

  function stopWatching() {
    watching = 0;
    pitch.stop();
    drawPlanning();
    updateControls();
  }

  function updateControls() {
    const s = state;
    const power = $('#sc-power');
    if (!power || !s) return;
    const sw = $('#sc-switch');
    if (sw) {
      const other = nextPuck();
      sw.hidden = !other || drawMode;
      sw.textContent = `⇄ ${other ? puckLabel(other) : ''}${other && parked.get(other).locked ? ' ✓' : ''}`;
      sw.classList.toggle('done', Boolean(other && parked.get(other).locked));
    }
    const which = hasMany() ? `${puckLabel(cur)[0].toUpperCase()}${puckLabel(cur).slice(1)}: ` : '';
    power.textContent = drawMode ? '✏️ Drawing for your team'
      : watching ? `Replaying turn ${s.lastTurn}…`
      : which + (!aim ? 'Drag on the pitch to aim'
        : aim.power === 0 ? (locked ? '⚓ Anchored in — heavier this turn' : 'Not moving')
          : `Power ${Math.round(aim.power * 100)}%${boostOn ? ` ⚡×${s.field.boost}` : ''}`);
    updatePowerBar();
    const replay = $('#sc-replay');
    replay.hidden = !s.lastTurn || drawMode;
    replay.textContent = watching ? '✕ Stop' : '⏪ Last turn';
    // The pencil turns into an exit button while drawing, with Clear beside it.
    const pen = $('#sc-pen');
    pen.textContent = drawMode ? '✕' : '✏️';
    pen.title = drawMode ? 'Stop drawing' : 'Draw on the pitch for your team';
    pen.setAttribute('aria-label', pen.title);
    pen.setAttribute('aria-pressed', String(drawMode));
    pen.classList.toggle('on', drawMode);
    $('#sc-clear').hidden = !drawMode;
    const boost = $('#sc-boost');
    const wait = curInfo().boostIn;
    boost.disabled = wait > 0;
    boost.classList.toggle('on', boostOn);
    boost.textContent = wait > 0 ? `⚡ Boost charging · ready in ${wait} turn${wait === 1 ? '' : 's'}`
      : boostOn ? `⚡ BOOST ON — ${s.field.boost}× distance (tap to cancel)` : '⚡ Boost ready! Tap to go super far';
    const lock = $('#sc-lock');
    lock.disabled = !aim || locked;
    lock.textContent = locked ? 'Locked in ✓' : hasMany() ? `Lock in ${puckLabel(cur)}` : 'Lock in move';
    const stay = $('#sc-stay');
    stay.hidden = locked;
    const others = s.players.filter((p) => p.connected && !p.ready && p.id !== s.me.id).length;
    $('#sc-wait').textContent = drawMode ? 'Your teammates see your drawing in your colour. Tap ✕ to go back to aiming.'
      : watching ? 'Arrows show where everyone aimed. Tap the pitch to go back to aiming.'
      : locked && !allLocked() ? 'Now aim your next puck: tap it or ⇄.'
      : locked
      ? others ? `Waiting for ${others} more… (drag again to change)` : 'Here we go!'
      : hasMany() ? `You control ${myPucks().length} pucks (all with white rings). Tap one to aim it.`
      : s.players.some((p) => p.team === s.me.team && p.id !== s.me.id)
        ? 'Teammates: solid arrow = locked in, dashed = still aiming.'
        : 'Dashed circle = where you’ll stop if nothing’s in the way.';
  }

  function toggleBoost() {
    if (curInfo().boostIn > 0) return;
    boostOn = !boostOn;
    if (locked) { locked = false; socket.emit('player:unmove', { puck: cur }); }
    if (aim) shareAim(true);
    drawPlanning();
    updateControls();
  }

  function lockIn(move) {
    if (watching) stopWatching();
    if (drawMode) setDrawMode(false);
    aim = move;
    locked = true;
    const boost = boostOn && move.power > 0;
    if (move.power === 0) boostOn = false; // staying put never spends the boost
    // Not moving = anchored in: heavier this turn, so you're hard to knock off the ball.
    const id = cur;
    socket.emit('player:move', { puck: id, angle: move.angle, power: move.power, boost, anchor: move.power === 0 }, (res) => {
      if (res?.ok) return;
      if (cur === id) locked = false;
      else if (parked.has(id)) parked.get(id).locked = false;
      updateControls();
    });
    // Aiming several pucks: go straight on to the next one that isn't locked yet.
    const next = nextPuck();
    if (next && !parked.get(next)?.locked) { switchPuck(next); return; }
    drawPlanning();
    updateControls();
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

  // The pitch fills whatever room is left between the header and the buttons, keeping its shape.
  const boxObserver = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (!target.isConnected) { boxObserver.unobserve(target); continue; }
      const canvas = target.querySelector('canvas');
      if (!canvas) continue;
      // Leave room for the power bar beside the pitch while aiming.
      const bar = target.querySelector('.sc-power');
      const side = bar ? bar.offsetWidth + parseFloat(getComputedStyle(target).columnGap || 0) : 0;
      const ratio = pitch.aspect; // width / height of the portrait pitch
      const height = Math.floor(Math.min(target.clientHeight, (target.clientWidth - side) / ratio));
      if (bar) bar.style.height = `${height}px`;
      canvas.style.height = `${height}px`;
      canvas.style.width = `${Math.floor(height * ratio)}px`;
    }
  });
  function pitchBox(extra) {
    const box = h('div', { class: 'sc-phone-pitch' }, pitch.canvas, extra);
    boxObserver.observe(box);
    return box;
  }

  const screen = (...kids) => h('main', { class: 'screen enter' }, kids);
  const pitchScreen = (...kids) => h('main', { class: 'screen sc-phone-screen' }, kids);

  // Clones: extra pucks on my team that I aim myself. Shows how the teams stack up so people can
  // even them out.
  function clonePanel(s) {
    const mine = s.players.find((p) => p.id === s.me.id)?.clones ?? 0;
    const full = s.teamPucks.L + s.teamPucks.R >= s.maxPucks;
    const set = (n) => socket.emit('player:clones', { count: n });
    return h('div', { class: 'sc-clones' },
      h('p', { class: 'center' },
        h('b', { style: { color: s.teams.L.color }, text: `${s.teams.L.name} ${s.teamPucks.L}` }), ' pucks vs ',
        h('b', { style: { color: s.teams.R.color }, text: `${s.teamPucks.R} ${s.teams.R.name}` })),
      h('div', { class: 'sc-clone-row' },
        h('button', { class: 'btn ghost sc-clone-btn', text: '−', 'aria-label': 'Remove a clone', disabled: mine === 0, onclick: () => set(mine - 1) }),
        h('div', { class: 'sc-clone-count' }, h('b', { text: `👯 ${mine}` }), h('small', { text: mine === 1 ? ' clone' : ' clones' })),
        h('button', { class: 'btn ghost sc-clone-btn', text: '+', 'aria-label': 'Add a clone', disabled: full, onclick: () => set(mine + 1) })),
      h('p', { class: 'center muted', text: mine ? `You’ll aim ${mine + 1} pucks each turn.`
        : full ? 'The pitch is full.' : 'Add clones to your team: extra pucks you aim yourself.' }));
  }

  // Which pitch the TV has picked.
  function mapLine(s) {
    const map = s.maps?.find((m) => m.id === s.settings.map);
    return map && h('p', { class: 'center sc-map-line' }, `${map.icon} Map: `, h('b', { text: map.name }), h('br'), h('small', { class: 'muted', text: map.desc }));
  }

  function lobbyScreen(s) {
    const team = s.teams[s.me.team];
    const other = s.teams[s.me.team === 'L' ? 'R' : 'L'];
    const count = s.players.filter((p) => p.connected).length;
    const mates = s.players.filter((p) => p.team === s.me.team && p.id !== s.me.id).map((p) => p.name);
    return screen(
      h('div', { class: 'big-emoji', text: '⚽' }),
      h('h2', { class: 'center' }, 'You’re on ', h('span', { style: { color: team.color }, text: team.name })),
      h('p', { class: 'center muted', text: mates.length ? `With ${mates.join(', ')}` : 'Just you so far.' }),
      mapLine(s),
      clonePanel(s),
      h('button', { class: 'btn ghost block', text: `Switch to ${other.name}`, onclick: () => socket.emit('player:team', { team: other.key }) }),
      s.me.vip
        ? h('button', {
          class: 'btn block', disabled: !s.canStart,
          text: count < s.minPlayers ? `Need ${s.minPlayers - count} more` : !s.canStart ? 'Both teams need a player' : 'Kick off!',
          onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); }
        })
        : h('p', { class: 'center muted', text: 'Waiting for the ★ player to kick off.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  function kickoffScreen(s) {
    const team = s.teams[s.me.team];
    return pitchScreen(
      h('div', { class: 'sc-phone-line' }, 'You’re ', h('b', { style: { color: team.color }, text: team.name }), ' — attack ⬆ up the screen'),
      pitchBox(),
      h('p', { class: 'center muted', text: s.myPucks?.length > 1 ? `You control ${s.myPucks.length} pucks: they all have white rings.` : 'Your puck has the white ring.' })
    );
  }

  function planningScreen(s) {
    return pitchScreen(
      h('div', { class: 'sc-phone-line sc-plan-line' },
        h('span', null, `Turn ${s.turn} · `, h('span', { id: 'sc-power' })),
        h('button', { id: 'sc-switch', class: 'btn ghost sc-replay-btn sc-switch-btn', type: 'button', hidden: true, title: 'Aim your next puck', onclick: () => switchPuck(nextPuck()) }),
        h('button', { id: 'sc-replay', class: 'btn ghost sc-replay-btn', type: 'button', onclick: watchLastTurn }),
        h('button', { id: 'sc-clear', class: 'btn ghost sc-replay-btn sc-clear-btn', type: 'button', text: '🧽 Clear', hidden: true, onclick: clearDrawings }),
        h('button', { id: 'sc-pen', class: 'btn ghost sc-replay-btn sc-pen-btn', type: 'button', style: { '--me': s.me.color }, onclick: () => setDrawMode(!drawMode) })),
      pitchBox(powerBar()),
      h('div', { class: 'sc-controls' },
        h('button', { id: 'sc-boost', class: 'btn ghost sc-boost', onclick: toggleBoost }),
        h('button', { id: 'sc-stay', class: 'btn ghost', text: '⚓ Anchor in', onclick: () => lockIn({ angle: 0, power: 0 }) }),
        h('button', { id: 'sc-lock', class: 'btn', text: 'Lock in move', onclick: () => aim && lockIn(aim) })),
      h('p', { id: 'sc-wait', class: 'center muted' })
    );
  }

  function playingScreen() {
    return pitchScreen(
      h('div', { class: 'sc-phone-line', text: 'Watch the big screen! 👀' }),
      pitchBox()
    );
  }

  function goalScreen(s) {
    const g = s.lastGoal;
    const ours = g.team === s.me.team;
    const scorer = s.players.find((p) => p.id === g.scorerId);
    const mine = g.scorerId === s.me.id;
    return screen(
      h('div', { class: 'big-emoji', text: ours ? '🎉' : '😩' }),
      h('h2', { class: 'center', style: { color: s.teams[g.team].color }, text: 'GOAL!' }),
      h('p', { class: 'center', text: mine && g.ownGoal ? 'Oops — own goal!' : mine ? 'You scored!' : scorer ? `${g.ownGoal ? 'Own goal by' : 'Scored by'} ${scorer.name}` : '' }),
      h('div', { class: 'sc-big-score center' }, `${s.score.L} – ${s.score.R}`),
      h('p', { class: 'center muted', text: '⏪ Slow-mo replay on the big screen!' })
    );
  }

  function myStats(s) {
    const me = s.me;
    if (!me.stats) return null;
    const mine = Pitch.awards(s.players).filter((a) => a.winners.some((p) => p.id === s.me.id));
    return [
      mine.length > 0 && h('div', { class: 'sc-my-awards' }, mine.map((a) => h('span', { class: 'sc-my-award', text: `${a.icon} ${a.title}` }))),
      h('div', { class: 'sc-my-stats' }, Pitch.STATS.map((st) => {
        const v = st.get(me);
        return h('div', { class: 'sc-my-stat' },
          h('div', { class: 'sc-my-stat-val', text: st.fmt ? st.fmt(v) : v }),
          h('div', { class: 'sc-my-stat-label', text: `${st.icon} ${st.label}` }));
      }))
    ];
  }

  function endScreen(s) {
    const won = s.winner === s.me.team;
    return screen(
      h('div', { class: 'big-emoji', text: won ? '🏆' : '🥈' }),
      h('h2', { class: 'center', text: won ? 'Your team wins!' : `${s.teams[s.winner].name} wins` }),
      h('div', { class: 'sc-big-score center' }, `${s.score.L} – ${s.score.R}`),
      myStats(s),
      s.me.vip && h('button', { class: 'btn block', text: 'Play again', onclick: () => socket.emit('game:again') }),
      !s.me.vip && h('p', { class: 'center muted', text: 'The ★ player can start another game.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  // ---------- render ----------

  function render() {
    const s = state;
    if (!s || s.role !== 'player') return;
    let key;
    let build;
    if (s.phase !== 'lobby' && s.phase !== 'end') { ensurePitch(s); pitch.setMap(s); }

    switch (s.phase) {
      case 'lobby':
        key = `lobby:${s.me.team}:${s.me.vip}:${s.canStart}:${s.maxPucks}:${s.settings.map}:${s.players.map((p) => p.team + p.name + p.connected + p.clones).join()}`;
        build = () => lobbyScreen(s);
        break;
      case 'kickoff':
        key = 'kickoff';
        build = () => kickoffScreen(s);
        break;
      case 'planning':
        if (aimTurn !== s.turn) { aimTurn = s.turn; watching = 0; drawings = []; stroke = null; unsent = []; resetPucks(s); }
        // The server has a locked move this phone doesn't know about (e.g. after a reconnect).
        for (const pk of s.myPucks || []) {
          if (!pk.move) continue;
          if (pk.id === cur && !locked) { locked = true; aim = pk.move; boostOn = Boolean(pk.move.boost); }
          const st = parked.get(pk.id);
          if (st && !st.locked) Object.assign(st, { locked: true, aim: pk.move, boostOn: Boolean(pk.move.boost) });
        }
        if (curInfo().boostIn > 0) boostOn = false;
        for (const [id, st] of parked) if (myPucks().find((p) => p.id === id)?.boostIn > 0) st.boostOn = false;
        key = `plan:${s.turn}`;
        build = () => planningScreen(s);
        break;
      case 'playing':
        key = `play:${s.turn}`;
        build = () => playingScreen(s);
        break;
      case 'goal':
        key = `goal:${s.turn}`;
        build = () => goalScreen(s);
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
      pitch?.fit();
    } else {
      $('.phone-top')?.replaceWith(header(s));
    }
    Timer.set(s.phase === 'playing' ? null : s.remaining); // the replay timer isn't a countdown anyone needs

    if (s.phase === 'kickoff') pitch.show({ pucks: Pitch.puckScene(s, s.me.id), ball: s.ball });
    else if (s.phase === 'planning') { drawPlanning(); updateControls(); }
    else if (s.phase === 'playing' && s.replay && playingId !== s.replay.id) {
      playingId = s.replay.id;
      pitch.play(s.replay, { pucks: Pitch.puckScene(s, s.me.id), ball: s.ball }, Pitch.REVEAL_MS);
    }
    if (s.phase !== 'playing') playingId = null;
    if (s.phase !== 'planning') { watching = 0; drawMode = false; stroke = null; }
    if (s.phase === 'lobby') drawings = []; // a new game starts with a clean board
  }
})();
