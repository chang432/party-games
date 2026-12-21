/* Fishing — the TV: the shared sea with everyone's lines in it, live scores, and the rarity key. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'fishing-host';
  const S = window.FishSea;
  const view = FishView.create({ tv: true });
  let state = null;
  let lastKey = null;
  let qrImg = null;
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'fishing' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'fishing' }, (res) => {
        if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
      });
    } else create();
  });

  socket.on('state', (s) => { state = s; render(s); });
  socket.on('tick', (msg) => view.onTick(msg));
  const ro = new ResizeObserver(() => fitView());

  const joinHost = () => `${location.host}/play`;
  function qrFor(code) {
    if (!qrImg || qrImg.dataset.code !== code) {
      qrImg = h('img', { src: `/api/qr/${code}`, alt: `QR code to join room ${code}` });
      qrImg.dataset.code = code;
    }
    return qrImg;
  }

  const tierChip = (tier) => h('span', { class: `fi-chip${tier === S.GOD ? ' god' : ''}`, style: { '--c': S.TIERS[tier].color }, text: S.TIERS[tier].name });
  const treasureChip = () => h('span', { class: 'fi-chip', style: { '--c': '#ffd23f' }, text: `💰 Treasure +${S.CHEST_POINTS}` });
  const ranked = (s) => s.players.filter((p) => p.inGame).sort((a, b) => (b.points - a.points) || (b.best - a.best) || (b.fish - a.fish));

  function top(s) {
    return h('header', { class: 'host-top' },
      h('h1', { class: 'logo small fi-logo', text: 'Fishing' }),
      s.phase !== 'lobby' && s.phase !== 'end' && h('div', { class: 'muted fi-round-line', text: `Round ${s.round} of ${s.rounds}` }),
      s.phase !== 'lobby' && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
    );
  }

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
            text: need > 0 ? 'Waiting for players' : 'Everybody’s in. Start!'
          }),
          h('div', { class: 'muted', text: 'Everyone drops their hook at the same time and steers it with ◀ ▶ on their phone. Dodge the small fry to reach the rare fish deep down. A shark snaps your line and you lose your whole catch; a jellyfish stings you still for a second. Grab a starfish for a shield that takes one hit. The ★ player can also start.' })
        )
      )
    );
  }

  function board(s) {
    const rows = ranked(s);
    return h('div', { class: 'fi-board' },
      h('div', { class: 'fi-side-head', text: 'Scores' }),
      rows.map((p, i) => h('div', { class: `fi-board-row${p.connected ? '' : ' off'}`, style: { '--c': p.color } },
        h('span', { class: 'fi-rank', text: i + 1 }),
        h('span', { class: 'fi-name', text: p.name }),
        h('span', { class: 'fi-fish', text: p.fish ? `🐟${p.fish}` : '' }),
        h('b', { class: 'fi-pts', text: p.points }))));
  }

  function legend() {
    return h('div', { class: 'fi-legend' },
      h('div', { class: 'fi-side-head', text: 'Rarity' }),
      [...S.TIERS].reverse().map((t) => h('div', { class: 'fi-legend-row', style: { '--c': t.color } },
        h('span', { class: `fi-swatch${t.key === 'godlike' ? ' god' : ''}`, style: { width: `${t.len * 0.45}px` } }),
        h('span', { class: 'fi-legend-name', text: t.name }),
        h('b', { text: `${t.points}` }))),
      h('p', { class: 'muted fi-legend-note', text: 'Smaller fish are rarer. The deeper you go, the rarer they get.' }),
      h('div', { class: 'fi-side-head', text: 'Watch out' }),
      h('p', { class: 'muted fi-legend-note', text: '🦈 Sharks snap your line. You lose everything on it.' }),
      h('p', { class: 'muted fi-legend-note', text: '🪼 Jellyfish sting. Your hook freezes for 1 second.' }),
      h('p', { class: 'muted fi-legend-note', text: `💰 A treasure chest sits on the sea floor: +${S.CHEST_POINTS} to whoever grabs it.` }),
      h('p', { class: 'muted fi-legend-note', text: '⭐ Starfish give a shield for one hit: a shark, or a bite on the way down (keep the fish, keep sinking).' }));
  }

  function results(s) {
    if (s.phase !== 'results' || !s.lastRound) return null;
    const byId = new Map(s.players.map((p) => [p.id, p]));
    const rows = [...s.lastRound].sort((a, b) => b.points - a.points);
    return h('div', { class: 'fi-results' },
      h('h2', { text: `Round ${s.round} haul` }),
      h('div', { class: 'fi-results-list' },
        rows.map((r) => {
          const p = byId.get(r.id);
          return h('div', { class: 'fi-results-row', style: { '--c': p?.color || '#fff' } },
            h('span', { class: 'fi-name', text: p?.name || '?' }),
            h('span', { class: 'fi-chips' },
              r.treasure && treasureChip(),
              r.fish.length ? [...r.fish].sort((a, b) => b - a).map(tierChip) : !r.treasure && h('span', { class: 'muted', text: r.snapped ? '🦈 Line snapped by a shark' : r.bottomed ? 'Hit the bottom, empty hook' : 'Nothing' })),
            h('b', { class: 'fi-pts', text: `+${r.points}` }));
        })),
      h('p', { class: 'muted', text: s.lastRoundOfGame ? 'Final scores coming up…' : 'Next round coming up…' }));
  }

  function stage(s) {
    return h('div', { class: 'fi-stage' },
      board(s),
      h('div', { class: 'fi-tv-view', id: 'fi-tv-view' }, view.canvas, results(s)),
      legend());
  }

  function end(s) {
    const rows = ranked(s);
    const top = rows[0];
    const tie = rows.length > 1 && rows[1].points === top?.points;
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '🎣' }),
      h('p', { class: 'headline', style: { color: tie ? undefined : top?.color }, text: !top ? 'Gone fishing.' : tie ? 'It’s a tie!' : `${top.name} wins!` }),
      h('p', { class: 'subline', text: `After ${s.rounds} round${s.rounds === 1 ? '' : 's'}.` }),
      h('table', { class: 'ctf-stats fi-stats' },
        h('tr', null, ['', 'Points', 'Fish', 'Best catch', ...[...S.TIERS].reverse().map((t) => t.name)].map((t) => h('th', { text: t }))),
        rows.map((p) => h('tr', { style: { '--c': p.color } },
          h('td', { class: 'name', text: p.name }),
          h('td', { text: p.points }),
          h('td', { text: p.fish }),
          h('td', null, p.best >= 0 ? tierChip(p.best) : '—'),
          [...p.tiers].reverse().map((n) => h('td', { class: n ? '' : 'muted', text: n || '·' }))))),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' })
      )
    );
  }

  const screens = { lobby, cast: stage, fishing: stage, results: stage, end };

  function fitView() {
    const wrap = $('#fi-tv-view');
    if (wrap) view.fit(wrap.clientWidth, wrap.clientHeight);
  }

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    const isStage = screens[s.phase] === stage;
    if (isStage) {
      view.setRound(s.round, s.seed);
      view.setPlayers(s.players, null);
      view.setCaught(s.caught);
      view.setPickups(s.pickups);
      if (s.tick) view.onTick(s.tick);
    }
    const key = [s.code, s.phase === 'lobby' ? 'lobby' : isStage ? 'stage' : s.phase].join(':');
    const fresh = key !== lastKey;
    if (fresh || !isStage) {
      const wrap = h('main', { class: `screen${fresh ? ' enter' : ''}${isStage ? ' fi-screen' : ''}` },
        (screens[s.phase] || (() => h('div')))(s));
      app.replaceChildren(top(s), wrap);
      if (isStage) { ro.disconnect(); ro.observe($('#fi-tv-view')); fitView(); }
    } else {
      // Same stage: refresh the header, scores and results card, and keep the canvas running.
      app.querySelector('.host-top')?.replaceWith(top(s));
      app.querySelector('.fi-board')?.replaceWith(board(s));
      app.querySelector('.fi-results')?.remove();
      const card = results(s);
      if (card) $('#fi-tv-view').append(card);
    }
    lastKey = key;
  }
})();
