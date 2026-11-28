/* Mini Golf — big-screen host view. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'golf-host';
  let course = null; // created on the first state, kept across re-renders
  let lastKey = null;
  let playingId = null;
  let qrImg = null;
  let state = null;
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'golf' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'golf' }, (res) => {
        if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
      });
    } else create();
  });

  socket.on('state', (s) => { state = s; render(s); });
  socket.on('aim', (a) => {
    if (!course || state?.phase !== 'aiming' || a.id !== state.currentId) return;
    const ball = state.balls.find((b) => b.id === a.id);
    if (ball) course.aim({ x: ball.x, y: ball.y, angle: a.angle, power: a.power });
  });

  const joinHost = () => `${location.host}/play`;
  function qrFor(code) {
    if (!qrImg || qrImg.dataset.code !== code) {
      qrImg = h('img', { src: `/api/qr/${code}`, alt: `QR code to join room ${code}` });
      qrImg.dataset.code = code;
    }
    return qrImg;
  }

  const chip = (p, extra) => h('span', { class: `chip${p?.connected === false ? ' off' : ''}`, style: { '--c': p?.color ?? '#999' } }, p?.name ?? '???', extra);
  const byId = (s) => new Map(s.players.map((p) => [p.id, p]));

  function top(s) {
    const c = s.course;
    return h('header', { class: 'host-top' },
      h('h1', { class: 'logo small gf-logo', text: 'Mini Golf' }),
      c && s.phase !== 'end' && h('div', { class: 'gf-hole-title' },
        h('b', { text: `Hole ${c.number} of ${s.holes.length}` }), ` · ${c.name} · Par ${c.par}`),
      s.phase !== 'lobby' && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
    );
  }

  function scorecard(s, { highlight } = {}) {
    const rows = [...s.players].sort((a, b) => a.total - b.total || a.name.localeCompare(b.name));
    return h('table', { class: 'gf-card' },
      h('thead', null,
        h('tr', null, h('th', { text: 'Hole' }), s.holes.map((_, i) => h('th', { class: i + 1 === highlight ? 'now' : '', text: i + 1 })), h('th', { text: 'Total' }), h('th', { text: '±' })),
        h('tr', { class: 'par' }, h('th', { text: 'Par' }), s.holes.map((hole, i) => h('th', { class: i + 1 === highlight ? 'now' : '', text: hole.par })), h('th', { text: s.holes.reduce((a, b) => a + b.par, 0) }), h('th'))
      ),
      h('tbody', null, rows.map((p) => h('tr', { class: p.connected ? '' : 'off' },
        h('td', { class: 'name' }, h('span', { class: 'gf-dot', style: { '--c': p.color } }), p.name),
        s.holes.map((hole, i) => {
          const v = p.card[i];
          const cls = v == null ? '' : v === 1 ? 'ace' : v < hole.par ? 'under' : v > hole.par ? 'over' : 'even';
          return h('td', { class: `${cls}${i + 1 === highlight ? ' now' : ''}`, text: v ?? '' });
        }),
        h('td', { class: 'total', text: p.total || '' }),
        h('td', { class: 'topar', text: p.card.some((v) => v != null) ? Golf.toParText(p.toPar) : '' })
      )))
    );
  }

  function holeBoard(s) {
    const order = [s.currentId, ...s.upNext].filter(Boolean);
    const rank = (p) => (p.done ? 1000 : order.indexOf(p.id) === -1 ? 999 : order.indexOf(p.id));
    const rows = [...s.players].sort((a, b) => rank(a) - rank(b));
    return h('div', { class: 'gf-board' },
      h('div', { class: 'gf-board-head' }, h('span', { text: 'This hole' }), h('span', { text: 'Strokes' }), h('span', { text: 'Total' })),
      rows.map((p) => h('div', { class: `gf-board-row${p.id === s.currentId ? ' current' : ''}${p.done ? ' done' : ''}${p.connected ? '' : ' off'}` },
        h('span', { class: 'gf-board-name' }, h('span', { class: 'gf-dot', style: { '--c': p.color } }), p.name),
        h('span', { text: p.holed ? `⛳ ${p.strokes}` : p.pickedUp ? `✋ ${p.strokes}` : p.strokes }),
        h('span', { class: 'muted', text: p.card.some((v) => v != null) ? Golf.toParText(p.toPar) : '–' })
      ))
    );
  }

  function lastShotLine(s) {
    const ls = s.lastShot;
    if (!ls) return null;
    const players = byId(s);
    const who = players.get(ls.id);
    if (ls.kind === 'away') return h('span', null, chip(who), ' wasn’t here — picked up');
    if (ls.kind === 'timeout') return h('span', null, chip(who), ' ran out of time (+1 stroke)');
    const parts = [];
    for (const id of ls.sunk || []) {
      const p = players.get(id);
      if (id === ls.id) parts.push(h('span', null, chip(p), p.strokes === 1 ? ' — HOLE IN ONE! 🎉' : ` sank it in ${p.strokes}! ⛳`));
      else parts.push(h('span', null, chip(who), ' knocked ', chip(p), ' in! 😂'));
    }
    if (ls.pickedUp) parts.push(h('span', null, chip(who), ' picks up after 6'));
    return parts.length ? h('span', null, parts) : null;
  }

  // ---------- screens ----------

  function lobby(s) {
    const slots = [];
    for (let i = 0; i < s.maxPlayers; i++) {
      const p = s.players[i];
      slots.push(p
        ? h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': p.color } }, p.vip ? '★ ' : '', p.name)
        : h('div', { class: 'slot', text: 'waiting…' }));
    }
    const count = s.players.filter((p) => p.connected).length;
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
          h('button', { class: 'btn', disabled: count < s.minPlayers, onclick: () => socket.emit('game:start'), text: count ? 'Tee off!' : 'Waiting for players' }),
          h('div', { class: 'muted', text: `${s.holes.length} holes, par ${s.holes.reduce((a, b) => a + b.par, 0)}. The ★ player can also start from their phone.` })
        )
      )
    );
  }

  function stage(s) {
    const players = byId(s);
    const cur = players.get(s.currentId);
    let overlay = null;
    let line = null;
    if (s.phase === 'holeIntro') {
      overlay = h('div', { class: 'gf-overlay' },
        h('div', { class: 'step', text: `Hole ${s.course.number} of ${s.holes.length}` }),
        h('p', { class: 'headline', text: s.course.name }),
        h('p', { class: 'subline', text: `Par ${s.course.par}` }),
        h('p', { class: 'muted', text: 'Everyone tees off first, then whoever is furthest from the cup goes next.' }));
    } else if (s.phase === 'aiming') {
      line = h('div', { class: 'gf-line' },
        h('span', null, chip(cur), ` is up — stroke ${(cur?.strokes ?? 0) + 1}`),
        h('span', { class: 'timer', 'data-timer': '' }));
    } else if (s.phase === 'rolling') {
      line = h('div', { class: 'gf-line' }, h('span', null, chip(cur), ' putts…'));
    }
    const note = lastShotLine(s);
    return h('div', { class: 'gf-stage' },
      h('div', { class: 'gf-main' },
        h('div', { class: 'gf-course-wrap' }, course.canvas, overlay),
        line,
        s.phase === 'aiming' && note && h('div', { class: 'gf-note' }, note)
      ),
      h('aside', { class: 'gf-side' }, holeBoard(s))
    );
  }

  function holeEnd(s) {
    const best = Math.min(...s.players.map((p) => p.card[s.course.number - 1] ?? 99));
    const stars = s.players.filter((p) => p.card[s.course.number - 1] === best);
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'step', text: `Hole ${s.course.number} of ${s.holes.length} · ${s.course.name}` }),
      h('p', { class: 'headline', text: best === 1 ? 'Hole in one!' : `Best: ${best} — ${stars.map((p) => p.name).join(', ')}` }),
      scorecard(s, { highlight: s.course.number }),
      h('p', { class: 'subline', text: s.course.number < s.holes.length ? `Next up: ${s.holes[s.course.number].name} (par ${s.holes[s.course.number].par})` : 'Final scores coming up…' })
    );
  }

  function end(s) {
    const sorted = [...s.players].sort((a, b) => a.total - b.total);
    const best = sorted[0];
    const winners = sorted.filter((p) => p.total === best?.total);
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '🏆' }),
      h('p', { class: 'headline', text: winners.length > 1 ? `${winners.map((p) => p.name).join(' & ')} tie!` : `${best?.name ?? 'Nobody'} wins!` }),
      h('p', { class: 'subline', text: best ? `${best.total} strokes (${Golf.toParText(best.toPar)})` : '' }),
      scorecard(s),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' })
      )
    );
  }

  const screens = { lobby, holeIntro: stage, aiming: stage, rolling: stage, holeEnd, end };

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    if (!course) course = Golf.createCourse({ physics: s.physics, names: true });
    const isStage = screens[s.phase] === stage;
    const key = `${s.code}:${isStage ? `hole${s.holeNumber}` : `${s.phase}${s.holeNumber}`}`;
    const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}${isStage ? ' gf-screen' : ''}` },
      (screens[s.phase] || (() => h('div')))(s));
    lastKey = key;
    app.replaceChildren(top(s), wrap);
    course.fit();
    // Overlays cover just the course, which is centred and can be narrower than its column.
    const overlay = $('.gf-overlay');
    if (overlay) {
      const w = course.canvas.offsetWidth;
      Object.assign(overlay.style, { width: `${w}px`, left: `calc(50% - ${w / 2}px)`, right: 'auto' });
    }
    Timer.set(s.phase === 'rolling' ? null : s.remaining);

    if (!isStage) { course.stop(); playingId = null; return; }
    course.setCourse(s.course);
    const base = { balls: Golf.ballScene(s), aim: null };
    if (s.phase === 'rolling' && s.replay) {
      if (playingId !== s.replay.id) {
        playingId = s.replay.id;
        course.play(s.replay, base, Golf.REVEAL_MS);
      }
    } else {
      playingId = null;
      course.show(base);
    }
  }
})();
