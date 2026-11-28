/* Undercover — phone controller. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'undercover-player';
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
  let wordHidden = false;

  // ---------- connection ----------

  socket.on('connect', () => {
    if (session) join(session.code, session.name, session.token, true);
    else if (!state) renderJoin();
  });

  socket.on('state', (s) => { state = s; render(); });

  function join(code, name, token, silent) {
    joining = true;
    socket.emit('player:join', { code, name, token, game: 'undercover' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) history.replaceState(null, '', `/undercover/play?code=${res.code}`);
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
    location.href = '/undercover/play';
  }

  // ---------- join form ----------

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
    const form = h('form', {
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
      h('div', { class: 'center' }, h('h1', { class: 'logo uc-logo', text: 'Undercover' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    );
    app.replaceChildren(form);
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- pieces ----------

  const playersById = (s) => new Map(s.players.map((p) => [p.id, p]));
  const currentRound = (s) => s.rounds.at(-1);

  function header(s) {
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': s.me.color } }, s.me.vip ? '★ ' : '', s.me.name),
      h('span', { class: 'timer', 'data-timer': '' }),
      h('span', { class: 'score', text: `${fmt(s.me.score)} pts` })
    );
  }

  /** Your secret word, always one tap away (hide it from shoulder-surfers). */
  function wordPill(s) {
    if (!s.me.word || ['lobby', 'reveal', 'end'].includes(s.phase)) return null; // reveal shows it big
    const pill = h('button', {
      class: `uc-word-pill${wordHidden ? ' hidden-word' : ''}`, type: 'button',
      onclick: () => {
        wordHidden = !wordHidden;
        pill.classList.toggle('hidden-word', wordHidden);
        pill.querySelector('b').textContent = wordHidden ? 'tap to show' : s.me.word;
      }
    }, 'Your word: ', h('b', { text: wordHidden ? 'tap to show' : s.me.word }));
    return pill;
  }

  const screen = (...kids) => h('main', { class: 'screen enter' }, kids);
  const waiting = (emoji, title, sub) => screen(
    h('div', { class: 'big-emoji', text: emoji }),
    h('h2', { class: 'center', text: title }),
    sub && h('p', { class: 'center muted', text: sub })
  );

  /** The clues each player has given so far, e.g. "bitter · hot". */
  function cluesOf(s, id) {
    return s.rounds.map((r) => r.clues[id]).filter((c) => c != null);
  }

  // ---------- screens ----------

  function lobbyScreen(s) {
    const count = s.players.filter((p) => p.connected).length;
    const need = Math.max(0, s.minPlayers - count);
    const vip = s.players.find((p) => p.vip);
    if (s.me.vip) {
      return screen(
        h('div', { class: 'big-emoji', text: '★' }),
        h('h2', { class: 'center', text: 'You’re the VIP!' }),
        h('p', { class: 'center muted', text: `${count} player${count === 1 ? '' : 's'} in the room. Start whenever everyone’s here.` }),
        h('button', {
          class: 'btn block', disabled: need > 0, text: need > 0 ? `Need ${need} more` : 'Everybody’s in — start!',
          onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); }
        }),
        h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
      );
    }
    return screen(
      h('div', { class: 'big-emoji', text: '🕵️' }),
      h('h2', { class: 'center', text: `You’re in, ${s.me.name}!` }),
      h('p', { class: 'center muted', text: `Waiting for ${vip?.name ?? 'the VIP'} to start the game.` }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  function revealScreen(s) {
    return screen(
      h('div', { class: 'step center', text: 'Your secret word' }),
      h('div', { class: 'card uc-word-card' }, h('div', { class: 'uc-word', text: s.me.word })),
      h('p', { class: 'center', text: 'Everyone else has this word… except one player, who has a slightly different one.' }),
      h('p', { class: 'center muted', text: 'That player could be you. Listen to the clues!' })
    );
  }

  function clueInputScreen(s) {
    const error = h('div', { class: 'error', hidden: true });
    const input = h('input', {
      class: 'name-input uc-clue-input', maxLength: s.maxClue, autocomplete: 'off', autocapitalize: 'none',
      spellcheck: 'false', placeholder: 'one word', enterkeyhint: 'send'
    });
    const submit = h('button', { class: 'btn block', type: 'submit', text: 'Give clue' });
    input.addEventListener('input', () => { input.value = input.value.replace(/\s+/g, ''); });
    const form = h('form', {
      class: 'screen enter',
      onsubmit: (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) { input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake'); return input.focus(); }
        submit.disabled = true;
        socket.emit('player:clue', { text }, (res) => {
          if (res?.ok) return;
          submit.disabled = false;
          error.hidden = false;
          error.textContent = res?.error || 'Try again.';
          input.focus();
        });
      }
    },
      h('div', { class: 'step', text: `Round ${currentRound(s).number} · your turn!` }),
      h('h2', { text: 'Give a one-word clue' }),
      h('p', { class: 'muted', text: 'Hint at your word without saying it. Too obvious and the undercover catches on; too vague and you look suspicious.' }),
      error,
      h('div', { class: 'field' }, input),
      submit
    );
    setTimeout(() => input.focus(), 50);
    return form;
  }

  function roundCluesList(s) {
    const r = currentRound(s);
    const players = playersById(s);
    return h('div', { class: 'mini-board' },
      r.order.map((id) => {
        const p = players.get(id);
        const said = id in r.clues ? (r.clues[id] ?? '(no clue)') : id === s.currentTurn ? 'typing…' : '';
        return h('div', { class: id === s.me.id ? 'me' : '', style: { '--c': p?.color } },
          h('span', { text: p?.name }), h('span', { text: said }));
      })
    );
  }

  function voteScreen(s) {
    let sent = false;
    const others = s.players.filter((p) => p.alive && p.id !== s.me.id);
    const buttons = [];
    const send = (target) => {
      if (sent) return;
      sent = true;
      buttons.forEach((b) => { b.disabled = true; });
      socket.emit('player:vote', { target }, (res) => {
        if (!res?.ok) { sent = false; buttons.forEach((b) => { b.disabled = false; }); }
      });
    };
    for (const p of others) {
      const clues = cluesOf(s, p.id);
      buttons.push(h('button', { class: 'vote-btn uc-vote', style: { '--c': p.color }, onclick: () => send(p.id) },
        h('span', { class: 'uc-vote-name', text: p.name }),
        h('span', { class: 'tag', text: clues.length ? clues.join(' · ') : 'no clues' })));
    }
    buttons.push(h('button', { class: 'btn ghost block', text: 'Skip — not sure yet', onclick: () => send('skip') }));
    const alive = s.players.filter((p) => p.alive).length;
    return screen(
      h('div', { class: 'step', text: `Round ${currentRound(s).number} · vote` }),
      h('h2', { text: 'Who’s undercover?' }),
      h('p', { class: 'muted', text: `${Math.floor(alive / 2) + 1} votes are needed to vote someone out.` }),
      h('div', { class: 'stagger', style: { display: 'flex', 'flex-direction': 'column', gap: '0.8rem' } }, buttons)
    );
  }

  function endScreen(s) {
    const e = s.end;
    const iWasSpy = e.undercoverId === s.me.id;
    const iWon = (e.winner === 'undercover') === iWasSpy;
    const spy = s.players.find((p) => p.id === e.undercoverId);
    return screen(
      h('div', { class: 'big-emoji', text: iWon ? '🎉' : '💀' }),
      h('h2', { class: 'center', text: iWon ? 'You win!' : 'You lose!' }),
      h('p', { class: 'center', text: iWasSpy ? 'You were the undercover!' : `You were a civilian. ${spy?.name ?? '?'} was undercover.` }),
      h('div', { class: 'mini-board' },
        h('div', null, h('span', { text: 'Civilians' }), h('span', { text: e.civilianWord })),
        h('div', null, h('span', { text: 'Undercover' }), h('span', { text: e.undercoverWord }))
      ),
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
    const r = s.rounds.at(-1);
    const out = !s.me.alive;

    switch (s.phase) {
      case 'lobby': {
        const count = s.players.filter((p) => p.connected).length;
        key = `lobby:${count}:${s.me.vip}`;
        build = () => lobbyScreen(s);
        break;
      }
      case 'reveal':
        key = 'reveal';
        build = () => revealScreen(s);
        break;
      case 'clues':
        if (out) { key = 'out'; build = () => waiting('👻', 'You’re out', 'Watch the screen and enjoy the chaos.'); break; }
        if (s.currentTurn === s.me.id) { key = `clue:${r.number}:mine`; build = () => clueInputScreen(s); break; }
        key = `clue:${r.number}:${Object.keys(r.clues).length}:${s.currentTurn}`;
        build = () => screen(
          h('div', { class: 'step', text: `Round ${r.number} · clues` }),
          h('h2', { text: `Waiting for ${s.players.find((p) => p.id === s.currentTurn)?.name ?? '…'}` }),
          roundCluesList(s)
        );
        break;
      case 'voting':
        if (out) { key = 'out'; build = () => waiting('👻', 'You’re out', 'The others are voting.'); break; }
        if (s.me.vote) { key = `vote:${r.number}:done`; build = () => waiting('🗳️', 'Vote locked in!', 'Waiting for the others…'); break; }
        key = `vote:${r.number}:open`;
        build = () => voteScreen(s);
        break;
      case 'voteResult': {
        const v = s.voteResult;
        key = `result:${v.round}`;
        if (v.votedOut === s.me.id) build = () => waiting('😵', 'You’ve been voted out!', 'Look at the big screen.');
        else build = () => waiting('👀', 'Eyes on the big screen', v.votedOut ? 'Someone’s been voted out…' : 'Not enough votes — another round!');
        break;
      }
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
      app.replaceChildren(header(s), wordPill(s) || '', build());
    } else {
      // Same screen: refresh only the header so in-progress typing is never lost.
      app.querySelector('.phone-top')?.replaceWith(header(s));
    }
    Timer.set(s.remaining);
  }
})();
