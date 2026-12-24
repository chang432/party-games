/* Capture The Flag — big-screen host view. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'ctf-host';
  const field = CtfField.createField();
  let state = null;
  let lastKey = null;
  let qrImg = null;
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'ctf' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'ctf' }, (res) => {
        if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
      });
    } else create();
  });

  socket.on('state', (s) => { state = s; render(s); });
  window.addEventListener('resize', () => state && fitField());

  const joinHost = () => `${location.host}/play`;
  function qrFor(code) {
    if (!qrImg || qrImg.dataset.code !== code) {
      qrImg = h('img', { src: `/api/qr/${code}`, alt: `QR code to join room ${code}` });
      qrImg.dataset.code = code;
    }
    return qrImg;
  }

  function top(s) {
    return h('header', { class: 'host-top' },
      h('h1', { class: 'logo small ctf-logo', text: 'Capture The Flag' }),
      (s.phase === 'planning' || s.phase === 'playing') && h('div', { class: 'ctf-turn-line' },
        h('div', { class: 'sc-scorebar' },
          h('span', { style: { color: s.teams.L.color }, text: s.teams.L.name }),
          h('span', { class: 'sc-score', text: `${s.score.L} – ${s.score.R}` }),
          h('span', { style: { color: s.teams.R.color }, text: s.teams.R.name })),
        h('span', { class: 'muted', text: `First to ${s.winPoints} · Turn ${s.turn}` }),
        s.phase === 'planning' && h('span', { class: 'timer', 'data-timer': '' })),
      s.phase !== 'lobby' && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
    );
  }

  // ---------- screens ----------

  function lobby(s) {
    const col = (t) => {
      const members = s.players.filter((p) => p.team === t);
      return h('div', { class: 'sc-team-col', style: { '--c': s.teams[t].color } },
        h('div', { class: 'sc-team-head', text: `${s.teams[t].name} · ${t === 'L' ? 'bottom' : 'top'} half on the TV` }),
        h('div', { class: 'sc-team-list' },
          members.length === 0 && h('div', { class: 'muted', text: 'Nobody yet' }),
          members.map((p) => h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': s.teams[t].color } }, p.vip ? '★ ' : '', p.name))));
    };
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
          h('button', { class: 'btn ghost', text: '🔀 Shuffle teams', onclick: () => socket.emit('game:settings', { shuffle: true }) }),
          h('button', {
            class: 'btn', disabled: !s.canStart, onclick: () => socket.emit('game:start'),
            text: !s.canStart ? 'Both teams need a player' : 'Start!'
          }),
          h('div', { class: 'muted', text: 'Players pick a team on their phone. The ★ player can also start.' })
        )
      )
    );
  }

  // While a turn plays, the roster shows how things stood before it, so it doesn't give away
  // tags and grabs before the animation gets to them.
  let before = null;

  function roster(s, t) {
    const view = s.phase === 'playing' && before ? before : s;
    const members = view.players.filter((p) => p.team === t);
    const flagTaken = view.flags[t === 'L' ? 'R' : 'L'];
    return h('aside', { class: 'ctf-roster', style: { '--c': s.teams[t].color } },
      h('div', { class: 'ctf-roster-head', text: s.teams[t].name }),
      members.map((p) => h('div', { class: `ctf-roster-row${p.connected ? '' : ' off'}${p.jailed ? ' jailed' : ''}` },
        h('span', { class: 'ctf-roster-name', text: p.name }),
        h('span', {
          class: 'ctf-roster-status',
          text: `${p.boost ? '⚡ ' : ''}${flagTaken === p.id ? '🚩' : p.jailed ? '🔒' : s.phase === 'planning' ? (p.locked ? '✓' : '…') : ''}`
        }))),
      h('div', { class: 'ctf-roster-foot muted', text: `${members.filter((p) => p.jailed).length} in jail` })
    );
  }

  function stage(s) {
    return h('div', { class: 'ctf-stage' },
      roster(s, 'L'),
      h('div', { class: 'ctf-field-wrap', id: 'ctf-field-wrap' }, field.canvas),
      roster(s, 'R')
    );
  }

  function end(s) {
    const team = s.teams[s.winner];
    const who = s.players.find((p) => p.id === s.winEvent?.who);
    const ranked = [...s.players].sort((a, b) => (b.stats?.tags ?? 0) + (b.stats?.rescues ?? 0) - (a.stats?.tags ?? 0) - (a.stats?.rescues ?? 0));
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '🚩' }),
      h('p', { class: 'headline', style: { color: team.color }, text: `${team.name} wins!` }),
      h('p', { class: 'sc-scorebar' },
        h('span', { style: { color: s.teams.L.color }, text: s.teams.L.name }),
        h('span', { class: 'sc-score', text: `${s.score.L} – ${s.score.R}` }),
        h('span', { style: { color: s.teams.R.color }, text: s.teams.R.name })),
      s.winEvent?.type === 'wipeout'
        ? h('p', { class: 'subline', text: `The whole ${s.teams[s.winner === 'L' ? 'R' : 'L'].name} team was in jail on turn ${s.turn}.` })
        : who && h('p', { class: 'subline', text: `${who.name} carried the last flag home on turn ${s.turn}.` }),
      h('table', { class: 'ctf-stats' },
        h('tr', null, ['', 'Tags', 'Rescues', 'Flag grabs', 'Times jailed'].map((t) => h('th', { text: t }))),
        ranked.map((p) => h('tr', { style: { '--c': s.teams[p.team].color } },
          h('td', { class: 'name', text: p.name }),
          h('td', { text: p.stats?.tags ?? 0 }), h('td', { text: p.stats?.rescues ?? 0 }),
          h('td', { text: p.stats?.grabs ?? 0 }), h('td', { text: p.stats?.jailed ?? 0 })))),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' })
      )
    );
  }

  const screens = { lobby, planning: stage, playing: stage, end };

  function fitField() {
    const wrap = $('#ctf-field-wrap');
    if (wrap) field.fit(wrap.clientWidth, wrap.clientHeight);
  }

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    const isStage = screens[s.phase] === stage;
    if (s.phase === 'planning') before = { players: s.players, flags: s.flags };
    if (isStage) {
      // Landscape TV: the map's long side runs across the screen, Red's half at the bottom.
      field.set({ players: s.players, flags: s.flags, boosts: s.boosts, meId: null, paths: [], showLocks: s.phase === 'planning', orient: 'L' });
      if (s.phase === 'playing') field.play(s.replay);
    }
    const key = [s.code, s.phase === 'lobby' ? 'lobby' : isStage ? 'stage' : s.phase].join(':');
    const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}${isStage ? ' ctf-screen' : ''}` },
      (screens[s.phase] || (() => h('div')))(s));
    lastKey = key;
    app.replaceChildren(top(s), wrap);
    if (isStage) fitField();
    Timer.set(s.phase === 'planning' ? s.remaining : null);
  }
})();
