/* Phone controller view. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'zinger-player';
  const NAME_KEY = 'zinger-name';
  connectionBanner(socket);

  const SAFETY = [
    'My lawyer advised me not to answer',
    'A suspiciously large goose',
    'Three raccoons in a trench coat',
    'Grandma’s secret spreadsheet',
    'A strongly worded haiku',
    'Whatever is in the back of the fridge',
    'Exactly 47 rubber ducks',
    'An interpretive dance',
    'Free parking',
    'A very confident pigeon'
  ];

  const params = new URLSearchParams(location.search);
  const urlCode = (params.get('code') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

  let session = null;
  try { session = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch {}
  if (urlCode && session && session.code !== urlCode) session = null;

  let state = null;
  let lastKey = null;
  let joinError = '';
  let joining = false;

  // ---------- connection ----------

  socket.on('connect', () => {
    if (session) join(session.code, session.name, session.token, true);
    else if (!state) renderJoin();
  });

  socket.on('state', (s) => { state = s; render(); });

  function join(code, name, token, silent) {
    joining = true;
    socket.emit('player:join', { code, name, token, game: 'zinger' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/zinger/play?code=${res.code}`);
      } else {
        if (silent) {
          session = null;
          localStorage.removeItem(STORE_KEY);
          if (res?.error?.startsWith('No room')) joinError = 'That game has ended. Join a new room!';
          else joinError = res?.error || '';
        } else {
          joinError = res?.error || 'Could not join.';
        }
        state = null;
        lastKey = null;
        renderJoin();
      }
    });
  }

  function leave() {
    session = null;
    state = null;
    localStorage.removeItem(STORE_KEY);
    location.href = '/zinger/play';
  }

  // ---------- rendering ----------

  function mount(key, build) {
    if (key === lastKey) return false;
    lastKey = key;
    app.replaceChildren(...[].concat(build()));
    return true;
  }

  function renderJoin() {
    const existing = $('#join-form');
    if (existing) {
      // Keep whatever the user typed; just refresh the error.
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
      placeholder: 'YOUR NAME', value: localStorage.getItem(NAME_KEY) || ''
    });
    codeInput.addEventListener('input', () => { codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z]/g, ''); });
    const form = h('form', {
      id: 'join-form', class: 'screen',
      onsubmit: (e) => {
        e.preventDefault();
        if (joining) return;
        const code = codeInput.value.trim();
        const name = nameInput.value.trim();
        if (code.length !== 4) return flagError(codeInput, 'Room codes are 4 letters.');
        if (!name) return flagError(nameInput, 'Pick a name.');
        $('#join-btn').disabled = true;
        join(code, name, null, false);
      }
    },
      h('div', { class: 'center' }, h('h1', { class: 'logo', text: 'Zinger!' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    );
    app.replaceChildren(form);
    (codeInput.value ? nameInput : codeInput).focus();
  }

  function flagError(input, msg) {
    joinError = msg;
    renderJoin();
    input.classList.remove('shake');
    void input.offsetWidth;
    input.classList.add('shake');
    input.focus();
  }

  function header(s) {
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': s.me.color } }, s.me.vip ? '★ ' : '', s.me.name),
      h('span', { class: 'timer', 'data-timer': '' }),
      h('span', { class: 'score', text: `${fmt(s.me.score)} pts` })
    );
  }

  function screen(...kids) {
    return h('main', { class: 'screen enter' }, kids);
  }

  function waiting(emoji, title, sub) {
    return screen(
      h('div', { class: 'big-emoji', text: emoji }),
      h('h2', { class: 'center', text: title }),
      sub && h('p', { class: 'center muted', text: sub })
    );
  }

  function render() {
    const s = state;
    if (!s || s.role !== 'player') return;
    let key;
    let build;

    switch (s.phase) {
      case 'lobby': {
        const count = s.players.filter((p) => p.connected).length;
        const need = Math.max(0, s.minPlayers - count);
        const vip = s.players.find((p) => p.vip);
        key = `lobby:${count}:${s.me.vip}:${vip?.id}`;
        build = () => s.me.vip
          ? screen(
            h('div', { class: 'big-emoji', text: '★' }),
            h('h2', { class: 'center', text: 'You’re the VIP!' }),
            h('p', { class: 'center muted', text: `${count} player${count === 1 ? '' : 's'} in the room. Start whenever everyone’s here.` }),
            h('button', {
              class: 'btn block', disabled: need > 0, text: need > 0 ? `Need ${need} more` : 'Everybody’s in — start!',
              onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); }
            }),
            h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
          )
          : screen(
            h('div', { class: 'big-emoji', text: '🎉' }),
            h('h2', { class: 'center', text: `You’re in, ${s.me.name}!` }),
            h('p', { class: 'center muted', text: `Waiting for ${vip?.name ?? 'the VIP'} to start the game.` }),
            h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
          );
        break;
      }

      case 'writing': {
        const w = s.writing;
        const mine = w?.writerId === s.me.id;
        key = `writing:${s.round}:${mine}`;
        build = () => mine
          ? writeScreen(w)
          : waiting('✍️', `${w?.name ?? 'Someone'} is writing the final prompt`, 'Last place gets a little revenge…');
        break;
      }

      case 'intro':
        key = `intro:${s.round}`;
        build = () => waiting(s.final ? '🔥' : '✏️', s.final ? 'Final round!' : `Round ${s.round}`, 'Get ready to write…');
        break;

      case 'answering': {
        const next = s.prompts?.find((p) => !p.answered);
        if (!next) {
          key = `answering:done:${s.round}`;
          build = () => waiting('✅', 'All done!', 'Waiting for everyone else to finish.');
          break;
        }
        const idx = s.prompts.indexOf(next);
        key = `answering:${next.id}`;
        build = () => answerScreen(s, next, idx, s.prompts.length);
        break;
      }

      case 'voting': {
        const v = s.vote;
        if (!v) { key = 'voting:none'; build = () => waiting('👀', 'Look at the big screen'); break; }
        if (!v.canVote) {
          key = `voting:${v.matchupId}:spectate`;
          build = () => v.isAuthor
            ? waiting('🤞', 'That’s your prompt!', 'Sit back while everyone votes.')
            : waiting('👀', 'Look at the big screen');
          break;
        }
        if (v.voted) {
          key = `voting:${v.matchupId}:voted`;
          build = () => waiting('🗳️', 'Vote locked in!', 'Waiting for the others…');
          break;
        }
        key = `voting:${v.matchupId}:open`;
        build = () => voteScreen(v);
        break;
      }

      case 'reveal':
        key = `reveal:${s.round}:${state.me.score}`;
        build = () => screen(
          s.lastPoints != null
            ? h('div', { class: 'points-pop', text: `+${fmt(s.lastPoints)}` })
            : h('div', { class: 'big-emoji', text: '👀' }),
          h('h2', { class: 'center', text: 'Eyes on the big screen' })
        );
        break;

      case 'scores':
      case 'end': {
        const ended = s.phase === 'end';
        key = `${s.phase}:${s.round}:${s.me.vip}`;
        build = () => screen(
          h('div', { class: 'big-emoji', text: ended ? (s.rank === 1 ? '👑' : '🎭') : '📊' }),
          h('h2', { class: 'center', text: ended ? (s.rank === 1 ? 'You win!' : `You finished #${s.rank}`) : `You’re in #${s.rank}` }),
          h('div', { class: 'mini-board' },
            s.standings.map((p, i) =>
              h('div', { class: p.id === s.me.id ? 'me' : '', style: { '--c': p.color } },
                h('span', { text: `${i + 1}. ${p.name}` }), h('span', { text: fmt(p.score) })))
          ),
          ended && s.me.vip && h('button', { class: 'btn block', text: 'Play again', onclick: () => socket.emit('game:again') }),
          ended && !s.me.vip && h('p', { class: 'center muted', text: 'The VIP can start another game.' }),
          ended && h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
        );
        break;
      }

      default:
        if (reloadForUnknownPhase(s.phase)) return;
        key = `unknown:${s.phase}`;
        build = () => waiting('🤔', 'Hang tight…');
    }

    const changed = mount(key, () => [header(s), build()]);
    if (!changed) {
      // Same screen: refresh only the header so in-progress typing is never lost.
      const old = app.querySelector('.phone-top');
      if (old) old.replaceWith(header(s));
    }
    Timer.set(s.remaining);
  }

  function answerScreen(s, prompt, idx, total) {
    const max = s.maxAnswer || 80;
    const counter = h('span', { class: 'counter', text: `0 / ${max}` });
    const input = h('textarea', { id: 'answer', maxLength: max, placeholder: 'Type something funny…', autocomplete: 'off', rows: 3 });
    const submit = h('button', { class: 'btn block', type: 'submit', text: 'Send it' });
    const updateCounter = () => { counter.textContent = `${input.value.length} / ${max}`; };
    input.addEventListener('input', updateCounter);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
    });

    const form = h('form', {
      class: 'screen enter',
      onsubmit: (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) {
          input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
          return input.focus();
        }
        submit.disabled = true;
        socket.emit('player:answer', { matchupId: prompt.id, text }, (res) => {
          if (!res?.ok) submit.disabled = false;
        });
      }
    },
      h('div', { class: 'step', text: total > 1 ? `Prompt ${idx + 1} of ${total}` : 'The final prompt' }),
      promptCard(prompt.prompt, prompt.author),
      h('div', { class: 'field' }, input, counter),
      submit,
      h('button', {
        class: 'btn ghost block', type: 'button', text: 'I’m stuck — give me something',
        onclick: () => {
          input.value = SAFETY[Math.floor(Math.random() * SAFETY.length)];
          updateCounter();
          input.focus();
        }
      })
    );
    setTimeout(() => input.focus(), 50);
    return form;
  }

  function promptCard(text, author) {
    return h('div', { class: 'card prompt-card' },
      h('div', { text }),
      author && h('div', { class: 'prompt-author', style: { 'font-size': '0.9rem' }, text: `✍️ by ${author}` }));
  }

  function writeScreen(w) {
    const input = h('textarea', { maxLength: w.maxLength, rows: 3, placeholder: 'The final prompt…', autocomplete: 'off' });
    const mineBtn = h('button', { class: 'btn block', type: 'submit', text: 'Use my prompt' });
    const stockBtn = h('button', { class: 'btn ghost block', type: 'button', text: 'Just use a regular prompt', onclick: () => send('') });
    let sent = false;
    function send(prompt) {
      if (sent) return;
      sent = true;
      mineBtn.disabled = stockBtn.disabled = true;
      socket.emit('player:prompt', { prompt }, (res) => {
        if (!res?.ok) { sent = false; mineBtn.disabled = stockBtn.disabled = false; }
      });
    }
    const form = h('form', {
      class: 'screen enter',
      onsubmit: (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) {
          input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
          return input.focus();
        }
        send(text);
      }
    },
      h('div', { class: 'step', text: 'You’re in last place — revenge time!' }),
      h('h2', { text: 'Write the final prompt' }),
      h('p', { class: 'muted', text: 'Everyone (you too) will answer it, and votes are worth triple.' }),
      h('div', { class: 'field' }, input),
      mineBtn,
      stockBtn
    );
    setTimeout(() => input.focus(), 50);
    return form;
  }

  function voteScreen(v) {
    let sent = false;
    const buttons = v.options.map((o) =>
      h('button', {
        class: 'vote-btn',
        disabled: o.mine,
        onclick: () => {
          if (sent) return;
          sent = true;
          buttons.forEach((b) => { b.disabled = true; });
          socket.emit('player:vote', { matchupId: v.matchupId, option: o.index }, (res) => {
            if (!res?.ok) { sent = false; buttons.forEach((b, i) => { b.disabled = v.options[i].mine; }); }
          });
        }
      }, o.mine && h('span', { class: 'tag', text: 'Your answer' }), o.text)
    );
    return screen(
      h('div', { class: 'step', text: 'Which is funnier?' }),
      promptCard(v.prompt, v.author),
      h('div', { class: 'stagger', style: { display: 'flex', 'flex-direction': 'column', gap: '0.9rem' } }, buttons)
    );
  }
})();
