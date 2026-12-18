/* Wheel of Truth or Dare — phone controller: write truths and dares, then spin on your turn. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'wheel-player';
  const NAME_KEY = 'party-name';
  const DRAFT_KEY = 'wheel-draft';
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
    socket.emit('player:join', { code, name, token, game: 'wheel' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/wheel/play?code=${res.code}`);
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
    location.href = '/wheel/play';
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
      h('div', { class: 'center' }, h('h1', { class: 'logo wh-logo', text: 'Wheel of Truth or Dare' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    ));
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- pieces ----------

  function header(s) {
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': s.me.color } }, s.me.vip ? '★ ' : '', s.me.name),
      s.left > 0 && ['turn', 'spinning', 'result'].includes(s.phase) && h('span', { class: 'muted', text: `${s.left} left on the wheel` })
    );
  }

  const screen = (...kids) => h('main', { class: 'screen enter' }, kids);
  const waiting = (emoji, title, sub) => screen(
    h('div', { class: 'big-emoji', text: emoji }),
    h('h2', { class: 'center', text: title }),
    sub && h('p', { class: 'center muted', text: sub })
  );

  // ---------- screens ----------

  function lobbyScreen(s) {
    const count = s.players.filter((p) => p.connected).length;
    const need = Math.max(0, s.minPlayers - count);
    const vip = s.players.find((p) => p.vip);
    return s.me.vip
      ? screen(
        h('div', { class: 'big-emoji', text: '★' }),
        h('h2', { class: 'center', text: 'You’re the VIP!' }),
        h('p', { class: 'center muted', text: `${count} player${count === 1 ? '' : 's'} in.` }),
        h('button', {
          class: 'btn block', disabled: need > 0, text: need > 0 ? `Need ${need} more` : 'Everybody’s in — start!',
          onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); }
        }),
        h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave }))
      : screen(
        h('div', { class: 'big-emoji', text: '🎡' }),
        h('h2', { class: 'center', text: `You’re in, ${s.me.name}!` }),
        h('p', { class: 'center muted', text: `Waiting for ${vip?.name ?? 'the VIP'} to start the game.` }),
        h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave }));
  }

  // Drafts survive a refresh or a screen lock mid-sentence.
  const draftKey = (s) => `${DRAFT_KEY}:${s.code}:${s.me.id}`;
  function loadDraft(s) {
    try { return JSON.parse(sessionStorage.getItem(draftKey(s)) || 'null') || {}; } catch { return {}; }
  }

  function writeScreen(s) {
    const draft = s.me.submitted ?? loadDraft(s);
    const error = h('div', { class: 'error', hidden: true });
    const box = (kind, i) => {
      const n = i + 1;
      const input = h('textarea', {
        maxLength: s.maxEntry, rows: 2, class: `wh-entry ${kind}`,
        placeholder: kind === 'truths' ? (n === 1 ? 'What’s your most embarrassing…' : 'Who here would you…') : (n === 1 ? 'Do your best impression of…' : 'Text your last contact…'),
        value: draft[kind]?.[i] ?? ''
      });
      const counter = h('div', { class: 'counter', text: `${input.value.length}/${s.maxEntry}` });
      input.addEventListener('input', () => {
        counter.textContent = `${input.value.length}/${s.maxEntry}`;
        sessionStorage.setItem(draftKey(s), JSON.stringify(collect()));
      });
      return { input, el: h('div', { class: 'field' }, h('label', { text: `${kind === 'truths' ? 'Truth' : 'Dare'} ${n}` }), input, counter) };
    };
    const truths = Array.from({ length: s.truthsEach }, (_, i) => box('truths', i));
    const dares = Array.from({ length: s.daresEach }, (_, i) => box('dares', i));
    const collect = () => ({ truths: truths.map((b) => b.input.value), dares: dares.map((b) => b.input.value) });
    const btn = h('button', { class: 'btn block', type: 'submit', text: 'Put them on the wheel' });
    return h('form', {
      class: 'screen enter wh-write',
      onsubmit: (e) => {
        e.preventDefault();
        const entry = collect();
        const empty = [...truths, ...dares].find((b) => !b.input.value.trim());
        if (empty) {
          error.hidden = false;
          error.textContent = 'Fill in every truth and dare.';
          empty.input.focus();
          return;
        }
        btn.disabled = true;
        socket.emit('player:submit', entry, (res) => {
          btn.disabled = false;
          if (!res?.ok) { error.hidden = false; error.textContent = res?.error || 'Could not send that.'; }
        });
      }
    },
      h('div', { class: 'step', text: 'No rush, there’s no timer' }),
      h('h2', { text: 'Write your truths and dares' }),
      h('p', { class: 'muted', text: 'They go on the wheel for anyone to land on. Nobody sees who wrote what.' }),
      error,
      h('div', { class: 'wh-group truth' }, h('div', { class: 'wh-group-title', text: '🤫 Truths' }), truths.map((b) => b.el)),
      h('div', { class: 'wh-group dare' }, h('div', { class: 'wh-group-title', text: '🔥 Dares' }), dares.map((b) => b.el)),
      btn
    );
  }

  function submittedScreen(s) {
    const writers = s.players.filter((p) => p.writing);
    const waitingOn = writers.filter((p) => !p.submitted);
    return screen(
      h('div', { class: 'big-emoji', text: '✅' }),
      h('h2', { class: 'center', text: 'On the wheel!' }),
      h('p', { class: 'center muted', id: 'wh-waiting', text: waitingLine(waitingOn) }),
      h('button', { class: 'btn ghost block', text: '✏️ Edit mine', onclick: () => socket.emit('player:edit') }),
      s.me.vip && waitingOn.length > 0 && s.submittedCount >= s.minPlayers && h('button', {
        class: 'btn ghost block', text: 'Start without them',
        onclick: () => socket.emit('game:action', { type: 'startWheel' })
      })
    );
  }
  const waitingLine = (waitingOn) => (waitingOn.length ? `Waiting for ${waitingOn.map((p) => p.name).join(', ')}…` : 'Starting…');

  function turnScreen(s, spinner) {
    if (!s.me.isSpinner) return waiting('🎡', `${spinner?.name ?? 'Someone'} is up!`, 'Watch the big screen.');
    const btn = h('button', {
      class: 'wh-spin-big', type: 'button', text: '🎡 SPIN',
      onclick: () => {
        if (btn.disabled) return;
        btn.disabled = true;
        socket.emit('player:spin', null, (res) => { if (!res?.ok) btn.disabled = false; });
      }
    });
    return screen(
      h('div', { class: 'step center', text: 'Your turn' }),
      h('h2', { class: 'center', text: 'Spin the wheel!' }),
      btn,
      h('p', { class: 'center muted', text: 'Truth or dare… the wheel decides.' })
    );
  }

  function resultScreen(s, spinner) {
    const c = s.chosen;
    return screen(
      h('div', { class: 'step center', text: s.me.isSpinner ? 'You got' : `${spinner?.name ?? 'Someone'} got` }),
      h('div', { class: `card wh-card ${c.kind}` },
        h('div', { class: 'wh-result-kind', text: c.kind === 'truth' ? 'Truth' : 'Dare' }),
        h('div', { class: 'wh-card-text', text: c.text })),
      s.me.isSpinner
        ? h('button', { class: 'btn block', text: 'Done — next player', onclick: (e) => { e.currentTarget.disabled = true; socket.emit('player:done'); } })
        : s.me.vip
          ? h('button', { class: 'btn ghost block', text: 'Skip to the next player', onclick: () => socket.emit('game:action', { type: 'next' }) })
          : h('p', { class: 'center muted', text: c.kind === 'truth' ? 'No lying!' : 'No chickening out!' })
    );
  }

  function endScreen(s) {
    return screen(
      h('div', { class: 'big-emoji', text: '🎉' }),
      h('h2', { class: 'center', text: 'The wheel is empty!' }),
      h('p', { class: 'center muted', text: `That’s all ${s.done} truths and dares.` }),
      s.me.vip && h('button', { class: 'btn block', text: 'Play again', onclick: () => socket.emit('game:again') }),
      !s.me.vip && h('p', { class: 'center muted', text: 'The VIP can start another game.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  // ---------- render ----------

  function render() {
    const s = state;
    if (!s || s.role !== 'player') return;
    let key;
    let build;
    const spinner = s.players.find((p) => p.id === s.spinnerId);

    switch (s.phase) {
      case 'lobby':
        key = `lobby:${s.players.filter((p) => p.connected).length}:${s.me.vip}`;
        build = () => lobbyScreen(s);
        break;
      case 'writing':
        if (s.me.submitted) {
          key = `writing:done:${s.me.vip && s.submittedCount >= s.minPlayers}`;
          build = () => submittedScreen(s);
        } else if (s.players.find((p) => p.id === s.me.id)?.writing) {
          key = 'writing:form';
          build = () => writeScreen(s);
        } else {
          key = 'writing:watch';
          build = () => waiting('✍️', 'Everyone is writing…', 'Hang tight.');
        }
        break;
      case 'turn':
        key = `turn:${s.spinnerId}:${s.done}:${s.me.isSpinner}`;
        build = () => turnScreen(s, spinner);
        break;
      case 'spinning':
        key = `spinning:${s.done}`;
        build = () => waiting('🌀', 'Spinning…', 'Eyes on the big screen!');
        break;
      case 'result':
        key = `result:${s.done}:${s.me.vip}`;
        build = () => resultScreen(s, spinner);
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
    } else {
      // Same screen: update the live bits in place so typing is never interrupted.
      app.querySelector('.phone-top')?.replaceWith(header(s));
      if (s.phase === 'writing' && s.me.submitted) {
        const el = $('#wh-waiting');
        if (el) el.textContent = waitingLine(s.players.filter((p) => p.writing && !p.submitted));
      }
    }
  }
})();
