/* Picture Codenames — phone controller: pick a team, then draw clues (artist) or vote on words. */
(() => {
  const socket = io();
  const app = $('#app');
  const STORE_KEY = 'codenames-player';
  const NAME_KEY = 'party-name';
  const STROKE_COST = 15; // as in server/games/codenames/game.js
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
  let ink = 0; // used this turn
  let inkTurn = null;
  let number = 1; // how many words my clue is for
  let selected = null; // the card I'm pointing at (or 'pass')

  socket.on('connect', () => {
    if (session) join(session.code, session.name, session.token, true);
    else if (!state) renderJoin();
  });
  socket.on('state', (s) => { state = s; render(); });
  socket.on('canvas', (m) => {
    // Ink never comes back within a turn, and my phone may be ahead of the server.
    ink = m.turn === inkTurn ? Math.max(ink, m.ink) : m.ink;
    inkTurn = m.turn;
    sketch.set(m.turn, m.ops);
    updateInk();
  });
  socket.on('draw', (m) => { ink = m.ink; sketch.add(m.turn, m.ops); updateInk(); });

  const canDraw = () => state?.phase === 'drawing' && state.me.artist && state.me.myTurn;
  Sketchy.enableDrawing(sketch, {
    getTool: () => ({ c: '#1b1b1b', w: 10 }),
    send: (ops) => socket.emit('player:draw', { ops }),
    isEnabled: canDraw,
    // The server counts ink the same way and has the final say.
    spend: (length) => {
      if (!canDraw()) return 0;
      const room = state.inkMax - ink;
      if (length === 0) {
        if (room <= STROKE_COST) { hint('You’re out of ink!'); return 0; }
        ink += STROKE_COST;
        updateInk();
        return 1;
      }
      const part = Math.min(1, room / length);
      ink += length * part;
      updateInk();
      return part;
    }
  });

  function join(code, name, token, silent) {
    joining = true;
    socket.emit('player:join', { code, name, token, game: 'codenames' }, (res) => {
      joining = false;
      if (res?.redirect) { location.href = res.redirect; return; }
      if (res?.ok) {
        session = { code: res.code, token: res.token, name: res.name };
        localStorage.setItem(STORE_KEY, JSON.stringify(session));
        localStorage.setItem(NAME_KEY, res.name);
        joinError = '';
        if (urlCode !== res.code) window.history.replaceState(null, '', `/codenames/play?code=${res.code}`);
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
    location.href = '/codenames/play';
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
      h('div', { class: 'center' }, h('h1', { class: 'logo cn-logo', text: 'Picture Codenames' })),
      h('div', { id: 'join-error', class: 'error', hidden: !joinError, text: joinError }),
      h('div', { class: 'field' }, h('label', { for: 'code', text: 'Room code' }), codeInput),
      h('div', { class: 'field' }, h('label', { for: 'name', text: 'Name' }), nameInput),
      h('button', { id: 'join-btn', class: 'btn block', type: 'submit', text: 'Play' })
    ));
    (codeInput.value ? nameInput : codeInput).focus();
  }

  // ---------- pieces ----------

  const other = (t) => (t === 'L' ? 'R' : 'L');
  const artistName = (s, t) => s.players.find((p) => p.team === t && p.artist)?.name ?? 'The artist';
  const screen = (...kids) => h('main', { class: 'screen enter' }, kids);

  function header(s) {
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': s.teams[s.me.team].color } }, s.me.vip ? '★ ' : '', s.testing && s.me.myTurn ? `🧪 ${s.teams[s.team].name} ${s.phase === 'drawing' ? 'artist' : 'guesser'}` : [s.me.name, s.me.artist ? ' 🎨' : '']),
      s.phase !== 'lobby' && h('span', { class: 'score' },
        h('span', { style: { color: s.teams.L.color }, text: s.left.L }), ' – ', h('span', { style: { color: s.teams.R.color }, text: s.left.R }), ' left')
    );
  }

  function hint(text) {
    const el = $('#cn-hint');
    if (el) el.textContent = text;
  }

  function updateInk() {
    const fill = $('#cn-ink-fill');
    if (!fill || !state) return;
    const left = Math.max(0, 1 - ink / state.inkMax);
    fill.style.width = `${left * 100}%`;
    fill.classList.toggle('low', left < 0.2);
  }
  const inkBar = () => h('div', { class: 'cn-ink' }, h('span', { text: '🖋️' }), h('div', { class: 'cn-ink-tank' }, h('div', { id: 'cn-ink-fill', class: 'cn-ink-fill' })));

  const canGuess = (s) => s.phase === 'guessing' && s.me.myTurn && !s.me.artist;

  /** A word sized so its longest part fits its card. */
  const wordEl = (word) => h('span', { class: 'cn-word', style: { 'font-size': `${Math.min(1, 7.5 / Math.max(...word.split(' ').map((w) => w.length)))}em` }, text: word });

  function board(s) {
    const guessing = canGuess(s);
    return h('div', { id: 'cn-board', class: `cn-board${s.me.artist && s.phase !== 'end' ? ' key' : ''}` }, s.cards.map((c, i) => {
      const n = s.players.filter((p) => p.pick?.target === i).length;
      return h('button', {
        class: `cn-card${c.owner ? ` ${c.owner}` : ''}${c.found ? ' found' : ''}${guessing && selected === i ? ' mine' : ''}`,
        type: 'button', disabled: !guessing || c.found,
        onclick: () => point(i)
      }, wordEl(c.word),
      c.owner === 'bomb' && h('span', { class: 'cn-bomb', text: '💣' }),
      n > 0 && h('span', { class: 'cn-count', style: { '--c': s.teams[s.team].color }, text: n }));
    }));
  }

  function point(target) {
    selected = selected === target ? null : target;
    socket.emit('player:pick', { target: selected });
    refresh();
  }

  // ---------- what goes under the board ----------

  function drawControls(s) {
    const max = Math.min(9, s.left[s.me.team]);
    number = Math.min(number, max);
    const change = (d) => {
      number = Math.max(1, Math.min(max, number + d));
      socket.emit('player:number', { number });
      refresh();
    };
    return [
      h('div', { class: 'cn-draw-row' },
        h('span', { class: 'cn-draw-label', text: 'Clue for' }),
        h('button', { class: 'cn-step', type: 'button', text: '−', disabled: number <= 1, 'aria-label': 'Fewer words', onclick: () => change(-1) }),
        h('b', { class: 'cn-number', text: number }),
        h('button', { class: 'cn-step', type: 'button', text: '+', disabled: number >= max, 'aria-label': 'More words', onclick: () => change(1) }),
        h('span', { class: 'cn-draw-label', text: number === 1 ? 'word' : 'words' }),
        h('button', { class: 'sk-tool', type: 'button', text: 'Undo', onclick: () => socket.emit('player:draw', { action: 'undo' }) })),
      h('div', { id: 'cn-hint', class: 'cn-hint', text: 'No letters or numbers. Undo won’t refund ink.' }),
      h('button', {
        class: 'btn block', text: 'Done, let them guess',
        onclick: () => socket.emit('player:clue', { number }, (res) => { if (!res?.ok) hint(res?.error || 'Try again.'); })
      })
    ];
  }

  function guessControls(s) {
    const mine = s.players.find((p) => p.id === s.me.id)?.pick;
    const word = selected === 'pass' ? 'Stop guessing' : selected != null ? s.cards[selected].word.toUpperCase() : null;
    const votes = selected == null ? 0 : s.players.filter((p) => p.pick?.locked && p.pick.target === selected).length;
    return [
      h('div', { id: 'cn-hint', class: 'cn-hint', text: s.last ? `✓ ${s.last.word.toUpperCase()} is yours! ${s.guessesLeft} ${s.guessesLeft === 1 ? 'guess' : 'guesses'} left.`
        : `Find ${s.number} ${s.number === 1 ? 'word' : 'words'}. ${s.votesNeeded === 1 ? 'Your vote turns the card.' : `${s.votesNeeded} votes turn a card.`}` }),
      h('div', { class: 'cn-guess-row' },
        h('button', { class: `btn ghost${selected === 'pass' ? ' cn-pass-on' : ''}`, type: 'button', text: 'Stop here', onclick: () => point('pass') }),
        h('button', {
          class: 'btn', type: 'button', disabled: !word || Boolean(mine?.locked),
          text: !word ? 'Tap a word' : mine?.locked ? `✓ Locked in (${votes}/${s.votesNeeded})` : `Lock in: ${word}`,
          onclick: () => socket.emit('player:pick', { target: selected, locked: true })
        }))
    ];
  }

  const END_REASONS = { skip: 'Turn skipped.', limit: 'That’s all the guesses.', pass: 'Stopped there.' };

  function footer(s) {
    let kids;
    const hintLine = (text) => [h('div', { id: 'cn-hint', class: 'cn-hint', text })];
    const team = s.team && s.teams[s.team].name;
    if (s.phase === 'drawing') {
      if (canDraw()) kids = drawControls(s);
      else {
        kids = hintLine(s.me.myTurn ? `${artistName(s, s.team)} is drawing your clue…` : `${artistName(s, s.team)} is drawing for ${team}…`);
        if (s.me.canTakeOver) {
          kids.push(h('p', { class: 'center muted', text: `${artistName(s, s.team)} dropped out. If you take over, you’ll see the key and draw for the rest of the game.` }),
            h('button', { class: 'btn block', text: '🎨 I’ll draw instead', onclick: () => socket.emit('player:artist') }));
        }
      }
    } else if (s.phase === 'guessing') {
      if (canGuess(s)) kids = guessControls(s);
      else kids = hintLine(s.me.myTurn ? 'They’re guessing. Keep a straight face!' : `${team} is looking for ${s.number} ${s.number === 1 ? 'word' : 'words'}.`);
    } else {
      const l = s.last;
      kids = hintLine(`${s.endReason === 'wrong' && l ? `${l.word.toUpperCase()} is ${l.owner === 'none' ? 'nobody’s' : `${s.teams[l.owner].name}’s`}.` : END_REASONS[s.endReason] ?? ''} ${s.teams[other(s.team)].name} is next.`);
    }
    return h('div', { id: 'cn-footer', class: 'cn-footer' }, kids);
  }

  /** Update the board and controls in place; the canvas stays put, so drawing isn't interrupted. */
  function refresh() {
    $('#cn-board')?.replaceWith(board(state));
    $('#cn-footer')?.replaceWith(footer(state));
  }

  // ---------- screens ----------

  function lobbyScreen(s) {
    const teamBtn = (t) => {
      const n = s.players.filter((p) => p.team === t).length;
      return h('button', {
        class: `ctf-team-btn${s.me.team === t ? ' on' : ''}`, style: { '--c': s.teams[t].color },
        onclick: () => socket.emit('player:team', { team: t })
      }, h('b', { text: s.teams[t].name }), h('span', { text: `${n} player${n === 1 ? '' : 's'}` }));
    };
    const testBtn = s.me.vip && h('button', {
      class: 'btn ghost block', text: `🧪 Testing mode: ${s.settings.test ? 'on' : 'off'}`,
      onclick: () => socket.emit('game:settings', { test: !s.settings.test })
    });
    if (s.settings.test) {
      return screen(
        h('div', { class: 'big-emoji', text: '🧪' }),
        h('h2', { class: 'center', text: 'Testing mode' }),
        h('p', { class: 'center muted', text: s.me.vip
          ? 'You play everyone: draw for Red, guess for Red, then the same for Blue, and so on.'
          : `${s.players.find((p) => p.vip)?.name ?? 'The VIP'} plays every role. You can watch.` }),
        s.me.vip && h('button', { class: 'btn block', text: 'Start test game', onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); } }),
        testBtn,
        h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave }));
    }
    return screen(
      h('h2', { class: 'center', text: `You’re in, ${s.me.name}!` }),
      h('div', { class: 'ctf-team-pick' }, teamBtn('L'), teamBtn('R')),
      s.me.artist
        ? h('p', { class: 'center', text: '🎨 You’re your team’s artist: you’ll see the key and draw the clues.' })
        : h('p', { class: 'center muted', text: `${artistName(s, s.me.team)} is drawing for your team.` }),
      !s.me.artist && h('button', { class: 'btn ghost block', text: '🎨 I’ll draw', onclick: () => socket.emit('player:artist') }),
      s.me.vip
        ? h('button', {
          class: 'btn block', disabled: !s.canStart, text: s.canStart ? 'Everybody’s in — start!' : 'Each team needs 2 players',
          onclick: (e) => { e.currentTarget.disabled = true; socket.emit('game:start'); }
        })
        : h('p', { class: 'center muted', text: `Waiting for ${s.players.find((p) => p.vip)?.name ?? 'the VIP'} to start.` }),
      testBtn,
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  function gameScreen(s) {
    sketch.canvas.classList.toggle('drawable', canDraw());
    return h('main', { class: 'screen cn-phone-screen' },
      h('div', { class: 'cn-canvas-box' }, h('div', { class: 'sk-canvas-wrap sk-mini' }, sketch.canvas), inkBar()),
      board(s),
      footer(s));
  }

  function endScreen(s) {
    const won = !s.testing && s.winner === s.me.team; // a tester is on both teams
    return screen(
      h('div', { class: 'big-emoji', text: won ? '🏆' : s.winReason === 'bomb' ? '💣' : '🕵️' }),
      h('h2', { class: 'center', text: won ? 'Your team wins!' : `${s.teams[s.winner].name} wins` }),
      s.winReason === 'bomb' && h('p', { class: 'center muted', text: won ? 'They found the bomb.' : `${s.last.word.toUpperCase()} was the bomb!` }),
      board(s),
      s.me.vip ? h('button', { class: 'btn block', text: 'Play again', onclick: () => socket.emit('game:again') })
        : h('p', { class: 'center muted', text: 'The VIP can start another game.' }),
      h('button', { class: 'btn ghost block', text: 'Leave room', onclick: leave })
    );
  }

  // ---------- render ----------

  let numberTurn = null;
  function render() {
    const s = state;
    if (!s || s.role !== 'player') return;
    const inGame = ['drawing', 'guessing', 'turnEnd'].includes(s.phase);
    if (!inGame && s.phase !== 'lobby' && s.phase !== 'end' && reloadForUnknownPhase(s.phase)) return;
    if (s.me.number != null && numberTurn !== s.turn) { numberTurn = s.turn; number = s.me.number; }
    // My choice as the server has it (cleared when a card is turned over).
    selected = s.players.find((p) => p.id === s.me.id)?.pick?.target ?? null;

    let key;
    let build;
    if (s.phase === 'lobby') {
      key = `lobby:${s.settings.test}:${JSON.stringify(s.players.map((p) => [p.id, p.team, p.connected, p.artist, p.vip]))}`;
      build = lobbyScreen;
    } else if (s.phase === 'end') {
      key = `end:${s.me.vip}`;
      build = endScreen;
    } else {
      key = `game:${s.turn}:${canDraw()}`;
      build = gameScreen;
    }
    if (key !== lastKey) {
      lastKey = key;
      app.replaceChildren(header(s), build(s));
      sketch.fit();
      updateInk();
    } else {
      app.querySelector('.phone-top')?.replaceWith(header(s));
      if (inGame) refresh();
    }
  }
})();
