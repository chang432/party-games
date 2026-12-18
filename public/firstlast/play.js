/* First and Last — phone controller: fill in two blanks, then read prompts out on your turn. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'firstlast-player';
  const NAME_KEY = 'party-name';
  const DRAFT_KEY = 'firstlast-draft';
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
    socket.emit('player:join', { code, name, token, game: 'firstlast' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/firstlast/play?code=${res.code}`);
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
    location.href = '/firstlast/play';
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
      h('div', { class: 'center' }, h('h1', { class: 'logo fl-logo', text: 'First and Last' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    ));
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- pieces ----------

  const PHRASE = {
    first: { lead: 'First person to', tail: 'gets to give out a drink 🍻' },
    last: { lead: 'Last person to', tail: 'has to take a drink 🍺' }
  };

  function header(s) {
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': s.me.color } }, s.me.vip ? '★ ' : '', s.me.name),
      s.phase === 'reading' && h('span', { class: 'muted', text: `${s.number} of ${s.total}` })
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
        h('div', { class: 'big-emoji', text: '🍻' }),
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
    const box = (kind, placeholder) => {
      const input = h('textarea', {
        maxLength: s.maxEntry, rows: 2, class: 'fl-entry', placeholder, value: draft[kind] ?? '',
        oninput: () => sessionStorage.setItem(draftKey(s), JSON.stringify(collect()))
      });
      const el = h('div', { class: `fl-group ${kind}` },
        h('div', { class: 'fl-lead', text: PHRASE[kind].lead }),
        input,
        h('div', { class: 'fl-tail', text: PHRASE[kind].tail }));
      return { input, el };
    };
    const first = box('first', 'touch their nose');
    const last = box('last', 'say “cheers” in another language');
    const collect = () => ({ first: first.input.value, last: last.input.value });
    const btn = h('button', { class: 'btn block', type: 'submit', text: 'Send them in' });
    return h('form', {
      class: 'screen enter fl-write',
      onsubmit: (e) => {
        e.preventDefault();
        const empty = [first, last].find((b) => !b.input.value.trim());
        if (empty) {
          error.hidden = false;
          error.textContent = 'Fill in both blanks.';
          empty.input.focus();
          return;
        }
        btn.disabled = true;
        socket.emit('player:submit', collect(), (res) => {
          btn.disabled = false;
          if (!res?.ok) { error.hidden = false; error.textContent = res?.error || 'Could not send that.'; }
        });
      }
    },
      h('div', { class: 'step', text: 'No rush, there’s no timer' }),
      h('h2', { text: 'Fill in the blanks' }),
      h('p', { class: 'muted', text: 'They get shuffled and read out one at a time. Nobody sees who wrote what.' }),
      error,
      first.el,
      last.el,
      btn
    );
  }

  const waitingLine = (waitingOn) => (waitingOn.length ? `Waiting for ${waitingOn.map((p) => p.name).join(', ')}…` : 'Starting…');
  function submittedScreen(s) {
    const waitingOn = s.players.filter((p) => p.writing && !p.submitted);
    return screen(
      h('div', { class: 'big-emoji', text: '✅' }),
      h('h2', { class: 'center', text: 'Got them!' }),
      h('p', { class: 'center muted', id: 'fl-waiting', text: waitingLine(waitingOn) }),
      h('button', { class: 'btn ghost block', text: '✏️ Edit mine', onclick: () => socket.emit('player:edit') }),
      s.me.vip && waitingOn.length > 0 && s.submittedCount >= s.minPlayers && h('button', {
        class: 'btn ghost block', text: 'Start without them',
        onclick: () => socket.emit('game:action', { type: 'startReading' })
      })
    );
  }

  function readerScreen(s) {
    const pr = s.prompt;
    return screen(
      h('div', { class: 'step center', text: 'Your turn: read it out loud!' }),
      h('div', { class: `card fl-card ${pr.kind}` },
        h('div', { class: 'fl-card-kind', text: pr.kind === 'first' ? 'First' : 'Last' }),
        h('div', { class: 'fl-card-text' }, `${PHRASE[pr.kind].lead} `, h('b', { text: pr.text }), ` ${PHRASE[pr.kind].tail}`)),
      h('button', {
        class: 'btn block', text: s.number < s.total ? 'Next →' : 'Finish',
        onclick: (e) => { e.currentTarget.disabled = true; socket.emit('player:next'); }
      }),
      h('p', { class: 'center muted', text: 'Tap Next once it’s settled and the drinks are sorted.' })
    );
  }

  function watchScreen(s, reader) {
    return screen(
      h('div', { class: 'big-emoji', text: s.kind === 'first' ? '🏃' : '🐢' }),
      h('h2', { class: 'center', text: `${reader?.name ?? 'Someone'} has a prompt` }),
      h('p', { class: 'center muted', text: s.kind === 'first' ? 'Get ready to be first…' : 'Whatever you do, don’t be last…' }),
      s.me.vip && h('button', { class: 'btn ghost block', text: 'Skip to the next prompt', onclick: () => socket.emit('game:action', { type: 'next' }) })
    );
  }

  function endScreen(s) {
    return screen(
      h('div', { class: 'big-emoji', text: '🎉' }),
      h('h2', { class: 'center', text: 'That’s every prompt!' }),
      h('p', { class: 'center muted', text: `${s.total} prompts down. Drink water!` }),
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
    const reader = s.players.find((p) => p.id === s.readerId);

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
      case 'reading':
        key = `reading:${s.number}:${s.readerId}:${s.me.isReader}:${s.me.vip}`;
        build = () => (s.me.isReader ? readerScreen(s) : watchScreen(s, reader));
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
        const el = $('#fl-waiting');
        if (el) el.textContent = waitingLine(s.players.filter((p) => p.writing && !p.submitted));
      }
    }
  }
})();
