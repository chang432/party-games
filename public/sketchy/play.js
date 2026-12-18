/* Sketchy — phone controller: write prompts, pick one and draw it, or watch and guess. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'sketchy-player';
  const NAME_KEY = 'party-name';
  const DRAFT_KEY = 'sketchy-draft';
  const sketch = Sketchy.createSketch(); // one canvas element, kept across re-renders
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
  const tool = { c: '#1b1b1b', w: 14, eraser: false };
  let drawingEnabled = false;

  socket.on('connect', () => {
    if (session) join(session.code, session.name, session.token, true);
    else if (!state) renderJoin();
  });
  socket.on('state', (s) => { state = s; render(); });
  socket.on('canvas', (m) => sketch.set(m.turn, m.ops));
  socket.on('draw', (m) => sketch.add(m.turn, m.ops));

  function join(code, name, token, silent) {
    joining = true;
    socket.emit('player:join', { code, name, token, game: 'sketchy' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/sketchy/play?code=${res.code}`);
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
    location.href = '/sketchy/play';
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
      h('div', { class: 'center' }, h('h1', { class: 'logo sk-logo', text: 'Sketchy' })),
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
      h('span', { class: 'timer', 'data-timer': '' }),
      h('span', { class: 'score', text: `${fmt(s.me.score)} pts` })
    );
  }

  const screen = (...kids) => h('main', { class: 'screen enter' }, kids);
  const waiting = (emoji, title, sub) => screen(
    h('div', { class: 'big-emoji', text: emoji }),
    h('h2', { class: 'center', text: title }),
    sub && h('p', { class: 'center muted', text: sub })
  );
  const maskText = (mask) => mask.map((c) => (c === ' ' ? '  ' : c === '_' ? '_' : c.toUpperCase())).join(' ');

  function toolbar(s) {
    const swatches = s.palette.map((c) => h('button', {
      class: `sk-swatch${!tool.eraser && tool.c === c ? ' on' : ''}`, type: 'button', style: { '--c': c }, 'aria-label': `Colour ${c}`,
      onclick: () => { tool.c = c; tool.eraser = false; refreshToolbar(); }
    }));
    const sizes = s.sizes.map((w) => h('button', {
      class: `sk-size${tool.w === w ? ' on' : ''}`, type: 'button', 'aria-label': `Brush size ${w}`,
      onclick: () => { tool.w = w; refreshToolbar(); }
    }, h('span', { style: { width: `${Math.max(6, w * 0.7)}px`, height: `${Math.max(6, w * 0.7)}px` } })));
    return h('div', { class: 'sk-toolbar', id: 'sk-toolbar' },
      h('div', { class: 'sk-swatches' }, swatches),
      h('div', { class: 'sk-tools' },
        sizes,
        h('button', { class: `sk-tool${tool.eraser ? ' on' : ''}`, type: 'button', text: 'Eraser', onclick: () => { tool.eraser = !tool.eraser; refreshToolbar(); } }),
        h('button', { class: 'sk-tool', type: 'button', text: 'Undo', onclick: () => socket.emit('player:draw', { action: 'undo' }) }),
        h('button', { class: 'sk-tool danger', type: 'button', text: 'Clear', onclick: () => socket.emit('player:draw', { action: 'clear' }) })
      )
    );
  }
  function refreshToolbar() {
    const old = $('#sk-toolbar');
    if (old && state) old.replaceWith(toolbar(state));
  }

  function feedList(s, limit = 4) {
    return h('div', { class: 'sk-phone-feed', id: 'sk-feed' },
      s.feed.slice(-limit).map((f) => f.kind === 'correct'
        ? h('div', { class: 'correct' }, h('b', { style: { color: f.color }, text: f.name }), ' got it!')
        : h('div', null, h('b', { style: { color: f.color }, text: `${f.name}: ` }), f.text)));
  }

  // ---------- screens ----------

  function lobbyScreen(s) {
    const count = s.players.filter((p) => p.connected).length;
    const need = Math.max(0, s.minPlayers - count);
    const vip = s.players.find((p) => p.vip);
    return s.me.vip
      ? screen(
        h('div', { class: 'big-emoji', text: '★' }),
        h('h2', { class: 'center', text: 'You’re the VIP!' }),
        h('p', { class: 'center muted', text: `${count} player${count === 1 ? '' : 's'} in · ${s.settings.rounds} round${s.settings.rounds === 1 ? '' : 's'} (change on the big screen).` }),
        h('button', {
          class: 'btn block', disabled: need > 0, text: need > 0 ? `Need ${need} more` : 'Everybody’s in — start!',
          onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); }
        }),
        h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave }))
      : screen(
        h('div', { class: 'big-emoji', text: '🎨' }),
        h('h2', { class: 'center', text: `You’re in, ${s.me.name}!` }),
        h('p', { class: 'center muted', text: `Waiting for ${vip?.name ?? 'the VIP'} to start the game.` }),
        h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave }));
  }

  // Drafts survive a refresh or a screen lock mid-word.
  const draftKey = (s) => `${DRAFT_KEY}:${s.code}:${s.me.id}`;
  function loadDraft(s) {
    try { return JSON.parse(sessionStorage.getItem(draftKey(s)) || 'null') || []; } catch { return []; }
  }

  const PLACEHOLDERS = ['e.g. a cat on a skateboard', 'e.g. haunted house'];
  function writeScreen(s) {
    const draft = s.me.submitted ?? loadDraft(s);
    const error = h('div', { class: 'error', hidden: true });
    const inputs = Array.from({ length: s.promptsEach }, (_, i) => h('input', {
      maxLength: s.maxPrompt, autocomplete: 'off', spellcheck: 'false', enterkeyhint: i === s.promptsEach - 1 ? 'send' : 'next',
      placeholder: PLACEHOLDERS[i % PLACEHOLDERS.length], value: draft[i] ?? '',
      oninput: () => sessionStorage.setItem(draftKey(s), JSON.stringify(inputs.map((x) => x.value)))
    }));
    const btn = h('button', { class: 'btn block', type: 'submit', text: 'Send them in' });
    return h('form', {
      class: 'screen enter sk-write',
      onsubmit: (e) => {
        e.preventDefault();
        const empty = inputs.find((x) => !x.value.trim());
        if (empty) {
          error.hidden = false;
          error.textContent = `Fill in all ${s.promptsEach}.`;
          empty.focus();
          return;
        }
        btn.disabled = true;
        socket.emit('player:prompts', { prompts: inputs.map((x) => x.value) }, (res) => {
          btn.disabled = false;
          if (!res?.ok) { error.hidden = false; error.textContent = res?.error || 'Could not send that.'; }
        });
      }
    },
      h('div', { class: 'step', text: 'Before we draw' }),
      h('h2', { text: `Write ${s.promptsEach} things to draw` }),
      h('p', { class: 'muted', text: 'Other players will have to draw them. You can’t guess your own!' }),
      error,
      inputs.map((input, i) => h('div', { class: 'field' }, h('label', { text: `Prompt ${i + 1}` }), input)),
      btn
    );
  }

  const waitingLine = (waitingOn) => (waitingOn.length ? `Waiting for ${waitingOn.map((p) => p.name).join(', ')}…` : 'Starting…');
  function submittedScreen(s) {
    const waitingOn = s.players.filter((p) => p.writing && !p.submitted);
    return screen(
      h('div', { class: 'big-emoji', text: '✅' }),
      h('h2', { class: 'center', text: 'Got them!' }),
      h('p', { class: 'center muted', id: 'sk-waiting', text: waitingLine(waitingOn) }),
      h('button', { class: 'btn ghost block', text: '✏️ Edit mine', onclick: () => socket.emit('player:edit') }),
      s.me.vip && waitingOn.length > 0 && s.submittedCount >= s.minPlayers && h('button', {
        class: 'btn ghost block', text: 'Start without them',
        onclick: () => socket.emit('game:action', { type: 'startDrawing' })
      })
    );
  }

  function chooseScreen(s) {
    let sent = false;
    const buttons = s.choices.map((w, i) => h('button', {
      class: 'vote-btn sk-choice', text: w,
      onclick: () => {
        if (sent) return;
        sent = true;
        buttons.forEach((b) => { b.disabled = true; });
        socket.emit('player:choose', { index: i });
      }
    }));
    return screen(
      h('div', { class: 'step', text: 'Your turn to draw!' }),
      h('h2', { text: 'Pick something to draw' }),
      h('div', { class: 'stagger', style: { display: 'flex', 'flex-direction': 'column', gap: '0.8rem' } }, buttons),
      h('p', { class: 'muted', text: 'If you don’t pick, one is chosen for you.' })
    );
  }

  function drawScreen(s) {
    if (!drawingEnabled) {
      Sketchy.enableDrawing(sketch, {
        getTool: () => ({ c: tool.eraser ? '#ffffff' : tool.c, w: tool.eraser ? Math.max(...(state?.sizes || [32])) : tool.w }),
        send: (ops) => socket.emit('player:draw', { ops }),
        isEnabled: () => state?.phase === 'drawing' && state.me.isDrawer
      });
      drawingEnabled = true;
    }
    sketch.canvas.classList.add('drawable');
    return h('main', { class: 'screen sk-draw-screen' },
      h('div', { class: 'sk-word-line' }, 'Draw: ', h('b', { text: s.word })),
      h('div', { class: 'sk-canvas-wrap sk-mini' }, sketch.canvas),
      toolbar(s),
      h('div', { id: 'sk-guessed', class: 'muted center', text: guessedLine(s) })
    );
  }
  const guessedLine = (s) => {
    const n = s.players.filter((p) => p.guessed).length;
    const total = s.players.filter((p) => !p.drawing && p.connected).length;
    return `${n} of ${total} guessed it`;
  };

  function guessScreen(s) {
    sketch.canvas.classList.remove('drawable');
    const status = h('div', { class: 'sk-guess-status', id: 'sk-status', hidden: true });
    const input = h('input', {
      class: 'name-input sk-guess-input', maxLength: s.maxGuess, autocomplete: 'off', autocapitalize: 'none',
      spellcheck: 'false', placeholder: 'Type your guess', enterkeyhint: 'send'
    });
    const form = h('form', {
      class: 'sk-guess-form',
      onsubmit: (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        socket.emit('player:guess', { text }, (res) => {
          if (res?.result === 'close') flash(status, `“${text}” is so close!`, 'close');
          else if (res?.error) flash(status, res.error, 'close');
        });
        input.value = '';
      }
    }, input, h('button', { class: 'btn', type: 'submit', text: 'Guess' }));
    return h('main', { class: 'screen sk-draw-screen' },
      h('div', { class: 'sk-word-line', id: 'sk-mask' }, maskText(s.mask)),
      h('div', { class: 'sk-canvas-wrap sk-mini' }, sketch.canvas),
      status,
      form,
      feedList(s)
    );
  }

  function gotItScreen(s) {
    sketch.canvas.classList.remove('drawable');
    return h('main', { class: 'screen sk-draw-screen' },
      h('div', { class: 'sk-word-line got' }, `✓ ${s.word}  ·  +${fmt(s.me.turnPoints)}`),
      h('div', { class: 'sk-canvas-wrap sk-mini' }, sketch.canvas),
      h('p', { class: 'center muted', text: 'You got it! Waiting for the others…' }),
      feedList(s)
    );
  }

  function authorScreen(s) {
    sketch.canvas.classList.remove('drawable');
    return h('main', { class: 'screen sk-draw-screen' },
      h('div', { class: 'sk-word-line' }, 'Your prompt: ', h('b', { text: s.word })),
      h('div', { class: 'sk-canvas-wrap sk-mini' }, sketch.canvas),
      h('p', { class: 'center muted', text: 'You wrote this one, so sit back and watch them draw it!' }),
      feedList(s)
    );
  }

  function flash(el, text, kind) {
    el.hidden = false;
    el.className = `sk-guess-status ${kind}`;
    el.textContent = text;
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.hidden = true; }, 2500);
  }

  function turnEndScreen(s) {
    const t = s.lastTurn;
    const mine = t.drawerId === s.me.id ? t.drawerPoints : t.guessers.find((g) => g.id === s.me.id)?.points;
    return screen(
      h('div', { class: 'step center', text: t.word ? 'The word was' : 'Turn skipped' }),
      t.word && h('div', { class: 'card uc-word-card' }, h('div', { class: 'uc-word', text: t.word })),
      t.word && t.authorIds?.length > 0 && h('p', { class: 'center muted', text: t.authorIds.includes(s.me.id)
        ? 'That was your prompt!'
        : `Written by ${t.authorIds.map((id) => s.players.find((p) => p.id === id)?.name ?? '???').join(' & ')}` }),
      h('div', { class: 'points-pop', text: mine ? `+${fmt(mine)}` : '' }),
      !mine && h('p', { class: 'center muted', text: t.drawerId === s.me.id ? 'Nobody got it this time.' : 'Better luck next turn!' })
    );
  }

  function endScreen(s) {
    const rank = s.standings.findIndex((p) => p.id === s.me.id) + 1;
    return screen(
      h('div', { class: 'big-emoji', text: rank === 1 ? '👑' : '🎨' }),
      h('h2', { class: 'center', text: rank === 1 ? 'You win!' : `You finished #${rank}` }),
      h('div', { class: 'mini-board' },
        s.standings.map((p, i) => h('div', { class: p.id === s.me.id ? 'me' : '', style: { '--c': p.color } },
          h('span', { text: `${i + 1}. ${p.name}` }), h('span', { text: fmt(p.score) })))),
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
    const drawer = s.players.find((p) => p.id === s.drawerId);

    switch (s.phase) {
      case 'lobby':
        key = `lobby:${s.players.filter((p) => p.connected).length}:${s.me.vip}:${s.settings.rounds}`;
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
          build = () => waiting('✍️', 'Everyone is writing prompts…', 'Hang tight.');
        }
        break;
      case 'choosing':
        key = `choose:${s.turnNumber}:${s.me.isDrawer}`;
        build = () => (s.me.isDrawer ? chooseScreen(s) : waiting('🤔', `${drawer?.name ?? 'Someone'} is choosing a word…`, 'Get ready to guess!'));
        break;
      case 'drawing':
        if (s.me.isDrawer) { key = `draw:${s.turnNumber}:me`; build = () => drawScreen(s); }
        else if (s.me.isAuthor) { key = `draw:${s.turnNumber}:author`; build = () => authorScreen(s); }
        else if (s.me.guessed) { key = `draw:${s.turnNumber}:got`; build = () => gotItScreen(s); }
        else { key = `draw:${s.turnNumber}:guess`; build = () => guessScreen(s); }
        break;
      case 'turnEnd':
        key = `turnEnd:${s.turnNumber}`;
        build = () => turnEndScreen(s);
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
      sketch.fit();
    } else {
      // Same screen: update the live bits in place so typing and drawing are never interrupted.
      app.querySelector('.phone-top')?.replaceWith(header(s));
      if (s.phase === 'writing' && s.me.submitted) {
        const el = $('#sk-waiting');
        if (el) el.textContent = waitingLine(s.players.filter((p) => p.writing && !p.submitted));
      }
      if (s.phase === 'drawing') {
        if (s.mask) $('#sk-mask')?.replaceChildren(maskText(s.mask));
        $('#sk-feed')?.replaceWith(feedList(s));
        const g = $('#sk-guessed');
        if (g) g.textContent = guessedLine(s);
      }
    }
    Timer.set(s.remaining);
  }
})();
