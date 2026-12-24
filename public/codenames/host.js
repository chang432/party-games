/* Picture Codenames — big-screen host view: the board, the live drawing and earlier clues. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'codenames-host';
  const sketch = Sketchy.createSketch(); // one canvas element, kept across re-renders
  let state = null;
  let lastKey = null;
  let qrImg = null;
  let ink = 0;
  let history = [];
  const thumbs = new Map(); // clue's turn → its small canvas
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'codenames' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'codenames' }, (res) => {
        if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
      });
    } else create();
  });

  socket.on('state', (s) => { state = s; render(s); });
  socket.on('canvas', (m) => { ink = m.ink; sketch.set(m.turn, m.ops); updateInk(); });
  socket.on('draw', (m) => { ink = m.ink; sketch.add(m.turn, m.ops); updateInk(); });
  socket.on('history', (list) => {
    history = list;
    if (!list.length) thumbs.clear();
    $('#cn-history')?.replaceWith(historyList(state));
  });

  const joinHost = () => `${location.host}/play`;
  function qrFor(code) {
    if (!qrImg || qrImg.dataset.code !== code) {
      qrImg = h('img', { src: `/api/qr/${code}`, alt: `QR code to join room ${code}` });
      qrImg.dataset.code = code;
    }
    return qrImg;
  }

  // ---------- pieces ----------

  const other = (t) => (t === 'L' ? 'R' : 'L');
  const teamName = (s, t) => h('b', { style: { color: s.teams[t].color }, text: s.teams[t].name });
  const artistOf = (s, t) => s.players.find((p) => p.team === t && p.artist);

  function top(s) {
    const playing = s.phase !== 'lobby';
    return h('header', { class: 'host-top' },
      h('h1', { class: 'logo small cn-logo', text: 'Picture Codenames' }),
      s.testing && h('span', { class: 'cn-test-tag', text: '🧪 Testing' }),
      playing && h('div', { class: 'cn-left' },
        ['L', 'R'].map((t) => h('span', { class: `cn-left-team${s.team === t ? ' on' : ''}`, style: { '--c': s.teams[t].color } },
          s.teams[t].name, h('b', { text: s.left[t] }), 'left'))),
      playing && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
    );
  }

  /** A word sized so its longest part fits its card. */
  const wordEl = (word) => h('span', { class: 'cn-word', style: { 'font-size': `${Math.min(1, 7.5 / Math.max(...word.split(' ').map((w) => w.length)))}em` }, text: word });

  function board(s) {
    const teamPlayers = s.players.filter((p) => p.pick);
    return h('div', { class: 'cn-board' }, s.cards.map((c, i) => {
      const here = teamPlayers.filter((p) => p.pick.target === i);
      return h('div', { class: `cn-card${c.owner ? ` ${c.owner}` : ''}${c.found ? ' found' : ''}${c.found && s.last?.word === c.word ? ' new' : ''}` },
        wordEl(c.word),
        c.owner === 'bomb' && h('span', { class: 'cn-bomb', text: '💣' }),
        here.length > 0 && h('div', { class: 'cn-pointers' }, here.map(pointer)));
    }));
  }
  const pointer = (p) => h('span', { class: `cn-pointer${p.pick.locked ? ' locked' : ''}`, style: { '--c': state.teams[p.team].color }, text: `${p.pick.locked ? '✓ ' : ''}${p.name}` });

  const END_REASONS = {
    skip: 'Turn skipped.',
    limit: 'That’s all their guesses.',
    pass: 'They stopped there.'
  };

  function status(s) {
    const t = s.team;
    const artist = artistOf(s, t);
    if (s.phase === 'drawing') {
      return [h('div', { class: 'cn-status-main' }, `${artist.name} is drawing for `, teamName(s, t)),
        h('div', { class: 'muted', text: artist.connected ? 'No letters or numbers!' : `${artist.name} dropped out. A teammate can take over on their phone.` })];
    }
    if (s.phase === 'guessing') {
      const passing = s.players.filter((p) => p.pick?.target === 'pass');
      return [h('div', { class: 'cn-status-main' }, teamName(s, t), ': find ', h('b', { class: 'cn-number', text: s.number }), s.number === 1 ? ' word' : ' words'),
        h('div', { class: 'muted' }, s.last ? `✓ ${s.last.word.toUpperCase()} is theirs! ` : '',
          `${s.guessesLeft} ${s.guessesLeft === 1 ? 'guess' : 'guesses'} left · ${s.votesNeeded} ${s.votesNeeded === 1 ? 'vote' : 'votes'} to turn a card`),
        passing.length > 0 && h('div', { class: 'cn-passing' }, 'Stop here? ', passing.map(pointer))];
    }
    const wrong = s.endReason === 'wrong' && s.last;
    return [h('div', { class: 'cn-status-main' }, ...(wrong
      ? [`${s.last.word.toUpperCase()} is `, s.last.owner === 'none' ? 'nobody’s' : teamName(s, s.last.owner), s.last.owner === 'none' ? '!' : '’s word!']
      : [END_REASONS[s.endReason] ?? ''])),
    h('div', { class: 'muted' }, 'Next up: ', teamName(s, other(t)))];
  }

  function historyList(s) {
    // The clue still on the big canvas isn't an earlier one yet.
    const list = history.filter((c) => s && (c.turn < s.turn || s.phase === 'end')).slice(-6).reverse();
    return h('div', { class: 'cn-history', id: 'cn-history' }, list.map((c) => {
      if (!thumbs.has(c.turn)) {
        const t = Sketchy.createSketch();
        t.set(c.turn, c.ops.map((op) => ({ ...op, w: op.w * 3 }))); // thicker, to read at this size
        thumbs.set(c.turn, t.canvas);
      }
      return h('div', { class: 'cn-clue', style: { '--c': s.teams[c.team].color } }, thumbs.get(c.turn),
        h('span', { text: `${c.found.length}/${c.number}` }));
    }));
  }

  function updateInk() {
    const fill = $('#cn-ink-fill');
    if (fill && state) fill.style.width = `${Math.max(0, 1 - ink / state.inkMax) * 100}%`;
  }

  // ---------- screens ----------

  function lobby(s) {
    const col = (t) => {
      const members = s.players.filter((p) => p.team === t);
      return h('div', { class: 'sc-team-col', style: { '--c': s.teams[t].color } },
        h('div', { class: 'sc-team-head', text: s.teams[t].name }),
        h('div', { class: 'sc-team-list' },
          members.length === 0 && h('div', { class: 'muted', text: 'Nobody yet' }),
          members.map((p) => h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': s.teams[t].color } }, p.vip ? '★ ' : '', p.name, p.artist ? ' 🎨' : ''))));
    };
    const inkNames = { low: 'Low', normal: 'Normal', high: 'High' };
    return h('div', { class: 'lobby' },
      h('div', { class: 'join-box' },
        h('div', { class: 'url' }, 'Go to ', h('b', { text: joinHost() })),
        h('div', { class: 'muted', text: 'and enter the room code' }),
        h('div', { class: 'room-code' }, [...s.code].map((c) => h('span', { text: c }))),
        h('div', { class: 'muted', text: 'or scan to join' }),
        h('div', { class: 'qr' }, qrFor(s.code))
      ),
      h('div', null,
        h('div', { class: 'sc-teams' }, col('L'), col('R')),
        h('div', { class: 'lobby-actions' },
          h('div', { class: 'sk-rounds' }, h('span', { class: 'muted', text: 'Ink:' }),
            Object.keys(s.inkOptions).map((k) => h('button', {
              class: `btn sk-round-btn${s.settings.ink === k ? '' : ' ghost'}`, text: inkNames[k],
              onclick: () => socket.emit('game:settings', { ink: k })
            }))),
          h('button', { class: 'btn ghost', text: '🔀 Shuffle teams', onclick: () => socket.emit('game:settings', { shuffle: true }) }),
          h('button', { class: `btn${s.settings.test ? '' : ' ghost'}`, text: `🧪 Testing mode: ${s.settings.test ? 'on' : 'off'}`, onclick: () => socket.emit('game:settings', { test: !s.settings.test }) }),
          h('button', {
            class: 'btn', disabled: !s.canStart, onclick: () => socket.emit('game:start'),
            text: s.settings.test ? (s.canStart ? 'Start test game' : 'Join on one phone') : s.canStart ? 'Start!' : 'Each team needs 2 players'
          }),
          h('div', { class: 'muted', text: s.settings.test ? 'The ★ player plays every role, on both teams.' : '🎨 draws the clues. Pick your team and artist on your phone.' })
        )
      )
    );
  }

  function stage(s) {
    return h('div', { class: 'cn-stage' },
      board(s),
      h('aside', { class: 'cn-side' },
        h('div', { class: 'cn-status', style: { '--c': s.teams[s.team].color } }, status(s)),
        h('div', { class: 'sk-canvas-wrap' }, sketch.canvas),
        h('div', { class: 'cn-ink' }, h('span', { text: '🖋️' }), h('div', { class: 'cn-ink-tank' }, h('div', { id: 'cn-ink-fill', class: 'cn-ink-fill' }))),
        historyList(s),
        s.phase !== 'turnEnd' && h('button', { class: 'cn-skip', text: 'Skip turn', onclick: () => socket.emit('game:action', { type: 'skip' }) }))
    );
  }

  function end(s) {
    const lost = other(s.winner);
    return h('div', { class: 'cn-stage' },
      board(s),
      h('aside', { class: 'cn-side' },
        h('div', { class: 'crown', text: s.winReason === 'bomb' ? '💣' : '🏆' }),
        h('p', { class: 'headline', style: { color: s.teams[s.winner].color }, text: `${s.teams[s.winner].name} wins!` }),
        h('p', { class: 'subline', text: s.winReason === 'bomb' ? `${s.teams[lost].name} found the bomb: ${s.last.word.toUpperCase()}.` : `All of ${s.teams[s.winner].name}’s words are found.` }),
        historyList(s),
        h('div', { class: 'end-actions cn-end-actions' },
          h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
          h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
          h('a', { class: 'btn ghost', href: '/', text: 'All games' })))
    );
  }

  const screens = { lobby, drawing: stage, guessing: stage, turnEnd: stage, end };

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    const isStage = screens[s.phase] === stage;
    const key = isStage ? 'stage' : s.phase;
    app.replaceChildren(top(s), h('main', { class: `screen${key !== lastKey ? ' enter' : ''}` },
      (screens[s.phase] || (() => h('div')))(s)));
    lastKey = key;
    if (isStage) { sketch.fit(); updateInk(); }
  }
})();
