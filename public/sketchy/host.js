/* Sketchy — big-screen host view. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'sketchy-host';
  const sketch = Sketchy.createSketch(); // one canvas element, kept across re-renders
  let lastKey = null;
  let qrImg = null;
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'sketchy' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'sketchy' }, (res) => {
        if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
      });
    } else create();
  });

  socket.on('state', render);
  socket.on('canvas', (m) => sketch.set(m.turn, m.ops));
  socket.on('draw', (m) => sketch.add(m.turn, m.ops));

  const joinHost = () => `${location.host}/play`;
  function qrFor(code) {
    if (!qrImg || qrImg.dataset.code !== code) {
      qrImg = h('img', { src: `/api/qr/${code}`, alt: `QR code to join room ${code}` });
      qrImg.dataset.code = code;
    }
    return qrImg;
  }

  const byId = (s) => new Map(s.players.map((p) => [p.id, p]));
  const chip = (p, extra) => h('span', { class: `chip${p?.connected === false ? ' off' : ''}`, style: { '--c': p?.color ?? '#999' } }, p?.name ?? '???', extra);

  function top(s) {
    const status = ['choosing', 'drawing', 'turnEnd'].includes(s.phase)
      ? `Round ${s.round} of ${s.rounds} · Turn ${s.turnNumber} of ${s.totalTurns}` : '';
    return h('header', { class: 'host-top' },
      h('h1', { class: 'logo small sk-logo', text: 'Sketchy' }),
      s.phase !== 'lobby' && h('div', { class: 'muted', text: status }),
      s.phase !== 'lobby' && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
    );
  }

  function scoreboard(s) {
    const sorted = [...s.players].sort((a, b) => b.score - a.score);
    return h('div', { class: 'sk-scores' },
      sorted.map((p) => h('div', { class: `sk-score-row${p.guessed ? ' got' : ''}${p.drawing ? ' drawing' : ''}${p.connected ? '' : ' off'}`, style: { '--c': p.color } },
        h('span', { class: 'sk-dot' }),
        h('span', { class: 'sk-name', text: p.name }),
        h('span', { class: 'sk-status', text: p.drawing ? '✏️' : p.guessed ? '✓' : '' }),
        h('span', { class: 'sk-pts', text: fmt(p.score) })
      ))
    );
  }

  function feed(s) {
    const box = h('div', { class: 'sk-feed' },
      s.feed.length === 0 && h('div', { class: 'muted', text: 'Guesses show up here…' }),
      s.feed.map((f) => f.kind === 'correct'
        ? h('div', { class: 'sk-feed-row correct' }, h('b', { style: { color: f.color }, text: f.name }), ' guessed the word!')
        : h('div', { class: 'sk-feed-row' }, h('b', { style: { color: f.color }, text: `${f.name}: ` }), f.text))
    );
    requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
    return box;
  }

  const maskView = (mask) => h('div', { class: 'sk-mask' },
    mask.map((ch) => h('span', { class: ch === ' ' ? 'gap' : ch === '_' ? 'blank' : 'shown', text: ch === '_' ? '' : ch })),
    h('span', { class: 'sk-mask-len', text: `${mask.filter((c) => c !== ' ').length}` }));

  // ---------- screens ----------

  function lobby(s) {
    const need = Math.max(0, s.minPlayers - s.players.filter((p) => p.connected).length);
    const slots = [];
    for (let i = 0; i < s.maxPlayers; i++) {
      const p = s.players[i];
      slots.push(p
        ? h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': p.color } }, p.vip ? '★ ' : '', p.name)
        : h('div', { class: 'slot', text: 'waiting…' }));
    }
    return h('div', { class: 'lobby' },
      h('div', { class: 'join-box' },
        h('div', { class: 'url' }, 'Go to ', h('b', { text: joinHost() })),
        h('div', { class: 'muted', text: 'and enter the room code' }),
        h('div', { class: 'room-code' }, [...s.code].map((c) => h('span', { text: c }))),
        h('div', { class: 'muted', text: 'or scan to join' }),
        h('div', { class: 'qr' }, qrFor(s.code))
      ),
      h('div', null,
        h('div', { class: 'slots stagger' }, slots),
        h('div', { class: 'lobby-actions' },
          h('div', { class: 'sk-rounds' },
            h('span', { class: 'muted', text: 'Rounds:' }),
            s.roundOptions.map((n) => h('button', {
              class: `btn ${n === s.settings.rounds ? '' : 'ghost'} sk-round-btn`, text: n,
              onclick: () => socket.emit('game:settings', { rounds: n })
            }))
          ),
          h('button', {
            class: 'btn', disabled: need > 0, onclick: () => socket.emit('game:start'),
            text: need > 0 ? `Need ${need} more player${need === 1 ? '' : 's'}` : 'Everybody’s in — start!'
          }),
          h('div', { class: 'muted', text: `Everyone writes ${s.promptsEach} things to draw, then draws ${s.settings.rounds === 1 ? 'once' : `${s.settings.rounds} times`}. The ★ player can also start from their phone.` })
        )
      )
    );
  }

  function writing(s) {
    const writers = s.players.filter((p) => p.writing);
    const waitingOn = writers.filter((p) => !p.submitted);
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '✍️' }),
      h('p', { class: 'headline', text: `Write ${s.promptsEach} things to draw` }),
      h('p', { class: 'subline', text: 'On your phone. Someone else will have to draw them!' }),
      h('div', { class: 'progress-row stagger' },
        writers.map((p) => h('span', { class: `chip sk-writer${p.submitted ? ' done' : ''}${p.connected ? '' : ' off'}`, style: { '--c': p.color } },
          p.name, p.submitted ? ' ✓' : ' …'))),
      h('div', { class: 'muted', text: `${s.submittedCount} of ${writers.length} done` }),
      waitingOn.length > 0 && s.submittedCount >= s.minPlayers && h('button', {
        class: 'btn ghost', text: `Start without ${waitingOn.map((p) => p.name).join(', ')}`,
        onclick: () => socket.emit('game:action', { type: 'startDrawing' })
      })
    );
  }

  function stage(s) {
    const players = byId(s);
    const drawer = players.get(s.drawerId);
    let overlay = null;
    let banner;

    if (s.phase === 'choosing') {
      banner = h('div', { class: 'sk-banner' }, h('span', { class: 'sk-banner-text' }, chip(drawer), ' is choosing a prompt…'), h('span', { class: 'timer', 'data-timer': '' }));
      overlay = h('div', { class: 'sk-overlay' }, h('div', { class: 'crown', text: '🤔' }), h('p', { class: 'headline' }, chip(drawer), ' is picking a prompt'));
    } else if (s.phase === 'drawing') {
      banner = h('div', { class: 'sk-banner' }, maskView(s.mask), h('span', { class: 'timer', 'data-timer': '' }));
    } else {
      const t = s.lastTurn;
      banner = h('div', { class: 'sk-banner' }, h('span', { class: 'sk-banner-text', text: t.word ? 'Time’s up!' : 'Turn skipped' }));
      overlay = h('div', { class: 'sk-overlay reveal' },
        t.word
          ? [h('div', { class: 'step', text: 'The word was' }), h('div', { class: 'sk-reveal-word', text: t.word }),
            t.authorIds?.length > 0 && h('div', { class: 'sk-reveal-author' }, 'written by ', t.authorIds.map((id) => chip(players.get(id))))]
          : h('p', { class: 'headline' }, chip(players.get(t.drawerId)), ' left — skipping their turn'),
        t.word && h('div', { class: 'sk-reveal-list stagger' },
          t.guessers.length === 0 && h('div', { class: 'muted', text: 'Nobody got it!' }),
          t.guessers.map((g) => h('div', null, chip(players.get(g.id)), h('b', { text: ` +${fmt(g.points)}` }))),
          h('div', null, chip(players.get(t.drawerId), ' ✏️'), h('b', { text: ` +${fmt(t.drawerPoints)}` }))
        )
      );
    }

    return h('div', { class: 'sk-stage' },
      h('div', { class: 'sk-main' },
        banner,
        h('div', { class: 'sk-canvas-wrap' }, sketch.canvas, overlay),
        s.phase === 'drawing' && h('div', { class: 'sk-drawer-line' }, chip(drawer), ' is drawing — guess on your phone!')
      ),
      h('aside', { class: 'sk-side' }, scoreboard(s), feed(s))
    );
  }

  function end(s) {
    const [first] = s.standings;
    const tied = s.standings.filter((p) => p.score === first?.score);
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '🎨' }),
      h('p', { class: 'headline', text: tied.length > 1 ? `${tied.map((p) => p.name).join(' & ')} tie!` : `${first?.name ?? 'Nobody'} wins!` }),
      h('div', { class: 'board stagger' },
        s.standings.map((p, i) => {
          const max = Math.max(1, first?.score ?? 1);
          return h('div', { class: 'board-row', style: { '--c': p.color } },
            h('span', { text: `${i + 1}.` }), h('span', { class: 'name', text: p.name }),
            h('div', null, h('div', { class: 'bar', style: { width: `${(p.score / max) * 100}%` } })),
            h('span', { class: 'score', text: fmt(p.score) }));
        })
      ),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' })
      )
    );
  }

  const screens = { lobby, writing, choosing: stage, drawing: stage, turnEnd: stage, end };

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    const key = [s.code, s.phase, s.turnNumber].join(':');
    const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}${screens[s.phase] === stage ? ' sk-screen' : ''}` },
      (screens[s.phase] || (() => h('div')))(s));
    lastKey = key;
    app.replaceChildren(top(s), wrap);
    sketch.fit();
    Timer.set(s.remaining);
  }
})();
