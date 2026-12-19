/* Ping Pong — big-screen host view: the table from above, A on the left, B on the right. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'pingpong-host';
  let lastKey = null;
  let qrImg = null;
  let state = null;
  const table = PingTable.create('tv');
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'pingpong' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'pingpong' }, (res) => {
        if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
      });
    } else create();
  });

  socket.on('state', (s) => { state = s; render(s); });
  window.addEventListener('resize', () => fitTable());
  // Sound needs a tap on the page once.
  document.addEventListener('pointerdown', () => PingSound.unlock());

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
      h('h1', { class: 'logo small pp-logo', text: 'Ping Pong' }),
      s.phase !== 'lobby' && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
    );
  }

  // ---------- screens ----------

  function lobby(s) {
    const on = s.players.filter((p) => p.connected);
    const slots = [0, 1].map((i) => {
      const p = s.players[i];
      return p
        ? h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': p.color } }, p.vip ? '★ ' : '', p.name)
        : h('div', { class: 'slot', text: i === 1 ? 'waiting… (or play the CPU)' : 'waiting…' });
    });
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
            class: 'btn', disabled: on.length < 1, onclick: () => { PingSound.unlock(); socket.emit('game:start'); },
            text: on.length < 1 ? 'Need a player' : on.length === 1 ? `Start: ${on[0].name} vs the CPU` : 'Start the match!'
          }),
          h('div', { class: 'muted', text: 'Hold your phone like a paddle and swing it when the ball reaches you. Timing aims it, swing speed powers it. First to 7, win by 2.' })
        )
      )
    );
  }

  function scoreboard(s) {
    const side = (k) => {
      const info = s.sides[k];
      return h('div', { class: `pp-score-side${s.server === k ? ' serving' : ''}`, style: { '--c': info?.color ?? '#999' } },
        h('span', { class: 'pp-score-name', text: `${info?.name ?? '?'}${info?.connected === false ? ' (away)' : ''}` }),
        h('span', { class: 'pp-score-n', text: s.score[k] }),
        s.server === k && s.phase === 'playing' && h('span', { class: 'pp-serve-dot', title: 'Serving', text: '●' }));
    };
    return h('div', { class: 'pp-scoreboard' }, side('A'), h('span', { class: 'pp-score-dash', text: '–' }), side('B'));
  }

  function banner(s) {
    const r = s.rally;
    let text = '';
    if (!r) text = '';
    else if (r.state === 'serve') text = `${s.sides[r.by].name} to serve: swing!`;
    else if (r.state === 'flight') text = r.hits > 2 ? `Rally: ${r.hits} 🔥` : '';
    else if (r.state === 'point') text = s.winner ? `${s.sides[s.winner].name} wins the match!` : `${r.message ?? ''} Point ${s.sides[r.winner].name}.`;
    return h('div', { id: 'pp-banner', class: `pp-banner${r?.state === 'point' ? ' point' : ''}`, text });
  }

  function playing(s) {
    return h('div', { class: 'pp-tv' },
      scoreboard(s),
      h('div', { id: 'pp-table', class: 'pp-table-wrap' }, table.canvas),
      banner(s));
  }

  function end(s) {
    const w = s.sides[s.winner];
    const l = s.sides[s.winner === 'A' ? 'B' : 'A'];
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '🏆' }),
      h('p', { class: 'headline' }, h('span', { class: 'chip', style: { '--c': w.color } }, w.name), ' wins!'),
      h('p', { class: 'subline', text: `${s.score[s.winner]}–${s.score[s.winner === 'A' ? 'B' : 'A']} against ${l.name}. Longest rally: ${Math.max(s.stats.A.best, s.stats.B.best)} hits.` }),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' })
      )
    );
  }

  function fitTable() {
    const wrap = $('#pp-table');
    if (!wrap) return;
    const r = wrap.getBoundingClientRect();
    table.fit(r.width, Math.max(240, window.innerHeight - r.top - 90));
  }

  const screens = { lobby, playing, end };

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    const key = [s.code, s.phase, s.phase === 'lobby' ? s.players.map((p) => p.id + p.connected).join() : ''].join(':');
    if (s.phase === 'playing' && key === lastKey) {
      // Same screen: just the live bits, so the table keeps animating.
      $('.pp-scoreboard')?.replaceWith(scoreboard(s));
      $('#pp-banner')?.replaceWith(banner(s));
    } else {
      const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}` }, (screens[s.phase] || (() => h('div')))(s));
      app.replaceChildren(top(s), wrap);
      if (s.phase === 'playing') fitTable();
    }
    lastKey = key;
    if (s.phase === 'playing') table.setState(s);
    Timer.set(null);
  }
})();
