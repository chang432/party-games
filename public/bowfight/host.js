/* Bow Fight — big-screen host view: the whole map, both teams, and every turn played out. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'bowfight-host';
  const view = BowView.create({ tv: true });
  let state = null;
  let lastKey = null;
  let qrImg = null;
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'bowfight' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'bowfight' }, (res) => {
        if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
      });
    } else create();
  });

  socket.on('state', (s) => { state = s; render(s); });
  const ro = new ResizeObserver(() => fitView());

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
      h('h1', { class: 'logo small bf-logo', text: 'Bow Fight' }),
      (s.phase === 'planning' || s.phase === 'playing') && h('div', { class: 'ctf-turn-line' },
        h('span', { class: 'muted', text: `Turn ${s.turn}` }),
        s.phase === 'planning' && h('span', { class: 'timer', 'data-timer': '' })),
      s.phase !== 'lobby' && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
    );
  }

  // ---------- screens ----------

  function lobby(s) {
    const col = (t) => {
      const members = s.players.filter((p) => p.team === t);
      return h('div', { class: 'sc-team-col', style: { '--c': s.teams[t].color } },
        h('div', { class: 'sc-team-head', text: `${s.teams[t].name} · ${t === 'L' ? 'left' : 'right'} side` }),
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

  // While a turn plays, the rosters show how things stood before it, so they don't give away
  // hits before the arrows land.
  let before = null;

  function roster(s, t) {
    const view = s.phase === 'playing' && before ? before : s;
    const members = view.players.filter((p) => p.team === t && p.inGame);
    const standing = members.filter((p) => p.hp > 0).length;
    return h('div', { class: 'bf-roster', style: { '--c': s.teams[t].color } },
      h('div', { class: 'bf-roster-head' }, h('b', { text: s.teams[t].name }), h('span', { class: 'muted', text: `${standing} standing` })),
      h('div', { class: 'bf-roster-list' },
        members.map((p) => h('div', { class: `bf-roster-row${p.connected ? '' : ' off'}${p.hp > 0 ? '' : ' out'}` },
          h('span', { class: 'bf-roster-name', text: p.name }),
          h('span', {
            class: 'bf-roster-status',
            text: p.hp <= 0 ? '💀' : s.phase === 'planning' ? (p.locked ? '✓' : '…') : `❤️ ${p.hp}`
          })))));
  }

  function stage(s) {
    return h('div', { class: 'bf-stage' },
      h('div', { class: 'bf-rosters' }, roster(s, 'L'), roster(s, 'R')),
      h('div', { class: 'bf-tv-view', id: 'bf-tv-view' }, view.canvas));
  }

  function end(s) {
    const draw = s.winner === 'draw';
    const team = s.teams[s.winner];
    const ranked = s.players.filter((p) => p.stats)
      .sort((a, b) => (b.stats.damage - a.stats.damage) || (b.stats.kills - a.stats.kills));
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: draw ? '🤝' : '🏹' }),
      h('p', { class: 'headline', style: { color: draw ? undefined : team.color }, text: draw ? 'Nobody left standing. It’s a draw!' : `${team.name} wins!` }),
      h('p', { class: 'subline', text: `After ${s.turn} turn${s.turn === 1 ? '' : 's'}.` }),
      h('table', { class: 'ctf-stats' },
        h('tr', null, ['', 'Hits', 'Headshots', 'Knockouts', 'Damage', 'Steps'].map((t) => h('th', { text: t }))),
        ranked.map((p) => h('tr', { style: { '--c': s.teams[p.team].color } },
          h('td', { class: 'name', text: `${p.hp > 0 ? '' : '💀 '}${p.name}` }),
          h('td', { text: `${p.stats.hits}/${p.stats.shots}` }), h('td', { text: p.stats.headshots }),
          h('td', { text: p.stats.kills }), h('td', { text: p.stats.damage }), h('td', { text: p.stats.steps })))),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' })
      )
    );
  }

  const screens = { lobby, planning: stage, playing: stage, end };

  function fitView() {
    const wrap = $('#bf-tv-view');
    if (wrap) view.fit(wrap.clientWidth, wrap.clientHeight);
  }

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    const isStage = screens[s.phase] === stage;
    if (s.phase === 'planning') before = { players: s.players };
    if (isStage) {
      // The TV never sees anyone's plans until the reveal.
      view.set({
        seed: s.seed,
        meId: null,
        archers: s.players.filter((p) => p.inGame).map((p) => ({ id: p.id, name: p.name, team: p.team, x: p.x, face: p.face, hp: p.hp })),
        stuck: s.stuck,
        plans: []
      });
      if (s.phase === 'playing') view.play(s.replay);
    }
    const key = [s.code, s.phase === 'lobby' ? 'lobby' : isStage ? 'stage' : s.phase].join(':');
    const fresh = key !== lastKey;
    if (fresh || !isStage) {
      const wrap = h('main', { class: `screen${fresh ? ' enter' : ''}${isStage ? ' bf-screen' : ''}` },
        (screens[s.phase] || (() => h('div')))(s));
      app.replaceChildren(top(s), wrap);
      if (isStage) { ro.disconnect(); ro.observe($('#bf-tv-view')); fitView(); }
    } else {
      // Same stage: just refresh the header and rosters, so the canvas keeps running.
      app.querySelector('.host-top')?.replaceWith(top(s));
      app.querySelector('.bf-rosters')?.replaceWith(h('div', { class: 'bf-rosters' }, roster(s, 'L'), roster(s, 'R')));
    }
    lastKey = key;
    Timer.set(s.phase === 'planning' ? s.remaining : null);
  }
})();
