/* Skee-Ball — big-screen host view: one lane in 3D, everyone's balls rolling at once,
   and the scoreboard beside it. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'skeeball-host';
  let lastKey = null;
  let qrImg = null;
  const scene = SkeeScene.create();
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'skeeball' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'skeeball' }, (res) => {
        if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
      });
    } else create();
  });

  socket.on('state', render);
  window.addEventListener('resize', () => fitScene());
  // The lane's box settles after layout (the scoreboard column): fit whenever it changes size.
  const sizer = new ResizeObserver(() => fitScene());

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
      h('h1', { class: 'logo small skee-logo', text: 'Skee-Ball' }),
      (s.phase === 'playing' || s.phase === 'countdown') && h('span', { class: 'timer', 'data-timer': '' }),
      s.phase !== 'lobby' && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
    );
  }

  const dots = (n, total) => h('span', { class: 'skee-dots' },
    Array.from({ length: total }, (_, i) => h('span', { class: `skee-dot${i < n ? ' on' : ''}` })));

  // ---------- screens ----------

  function lobby(s) {
    const need = Math.max(0, s.minPlayers - s.players.filter((p) => p.connected).length);
    const slots = [];
    for (let i = 0; i < Math.max(4, s.players.length + 1) && i < s.maxPlayers; i++) {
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
          h('button', {
            class: 'btn', disabled: need > 0, onclick: () => socket.emit('game:start'),
            text: need > 0 ? 'Need a player' : 'Everybody’s in: roll!'
          }),
          h('div', { class: 'muted', text: `Everyone rolls at the same lane, all at once: ${s.ballsEach} balls each. Swing your phone underhand like a bowling ball. Most points wins.` })
        )
      )
    );
  }

  function board(s) {
    const ranked = s.players.filter((p) => p.playing).sort((a, b) => b.total - a.total);
    return h('div', { class: 'skee-board' },
      ranked.map((p, i) => h('div', { class: `skee-row${p.connected ? '' : ' off'}`, style: { '--c': p.color } },
        h('span', { class: 'skee-rank', text: i + 1 }),
        h('span', { class: 'skee-name', text: p.name }),
        h('span', { class: 'skee-total', text: p.total }),
        dots(p.balls, s.ballsEach),
        h('span', { class: 'skee-last', text: p.shots.length ? `last: ${p.shots[p.shots.length - 1]}` : '' }))));
  }

  function game(s) {
    const banner = s.phase === 'countdown'
      ? h('div', { class: 'skee-banner big' }, 'Get ready… ', h('span', { 'data-timer': '' }))
      : s.ending ? h('div', { class: 'skee-banner', text: 'Last balls rolling…' })
        : h('div', { class: 'skee-banner', text: 'Swing your phone like a bowling ball!' });
    return h('div', { class: 'skee-tv' },
      h('div', { id: 'skee-lane', class: 'skee-lane' }, scene.canvas, banner),
      board(s));
  }

  function end(s) {
    const ranked = s.players.filter((p) => p.playing).sort((a, b) => b.total - a.total);
    const winners = ranked.filter((p) => s.winnerIds.includes(p.id));
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '🏆' }),
      h('p', { class: 'headline' }, winners.map((w, i) => [i ? ' & ' : '', h('span', { class: 'chip', style: { '--c': w.color } }, w.name)]), winners.length > 1 ? ' tie!' : ' wins!'),
      h('div', { class: 'skee-final' }, ranked.map((p, i) => h('div', { class: 'skee-row', style: { '--c': p.color } },
        h('span', { class: 'skee-rank', text: i + 1 }),
        h('span', { class: 'skee-name', text: p.name }),
        h('span', { class: 'skee-total', text: p.total }),
        h('span', { class: 'skee-last', text: p.shots.join(' · ') })))),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' })
      )
    );
  }

  function fitScene() {
    const wrap = $('#skee-lane');
    if (!wrap) return;
    const r = wrap.getBoundingClientRect();
    const hgt = Math.max(260, Math.min(window.innerHeight - r.top - 24, r.width * 0.75));
    if (Math.abs(r.width - (scene.canvas.width / (window.devicePixelRatio || 1))) < 1 && Math.abs(hgt - scene.canvas.height / (window.devicePixelRatio || 1)) < 1) return;
    scene.fit(r.width, hgt);
  }

  const screens = { lobby, countdown: game, playing: game, end };

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    const inGame = s.phase === 'countdown' || s.phase === 'playing';
    const key = inGame ? `${s.code}:game:${s.phase}:${s.ending}` : [s.code, s.phase, s.players.map((p) => p.id + p.connected).join()].join(':');
    if (inGame && key === lastKey) {
      // Same screen: refresh the scoreboard only, so the lane keeps animating.
      $('.skee-board')?.replaceWith(board(s));
    } else {
      const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}` }, (screens[s.phase] || (() => h('div')))(s));
      app.replaceChildren(top(s), wrap);
      if (inGame) { const w = $('#skee-lane'); if (w) sizer.observe(w); fitScene(); }
    }
    lastKey = key;
    if (inGame) scene.setState(s);
    Timer.set(s.remaining);
  }
})();
