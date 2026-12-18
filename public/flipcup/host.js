/* Flip Cup — big-screen host view: one table lane per team, side by side. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'flipcup-host';
  let lastKey = null;
  let qrImg = null;
  let state = null;
  connectionBanner(socket);

  // Kept across re-renders so a flip in the air isn't cut short.
  const table = FlipCupTable.create();

  const create = () =>
    socket.emit('host:create', { game: 'flipcup' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'flipcup' }, (res) => {
        if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
      });
    } else create();
  });

  socket.on('state', (s) => { state = s; render(s); });

  socket.on('flip', (msg) => table.playFlip(msg));

  const joinHost = () => `${location.host}/play`;
  function qrFor(code) {
    if (!qrImg || qrImg.dataset.code !== code) {
      qrImg = h('img', { src: `/api/qr/${code}`, alt: `QR code to join room ${code}` });
      qrImg.dataset.code = code;
    }
    return qrImg;
  }

  const teamName = (s, t) => h('b', { style: { color: s.teams[t].color }, text: s.teams[t].name });
  const byId = (s, id) => s.players.find((p) => p.id === id);

  function top(s) {
    return h('header', { class: 'host-top' },
      h('h1', { class: 'logo small fc-logo', text: 'Flip Cup' }),
      s.phase !== 'lobby' && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
    );
  }

  // ---------- screens ----------

  function lobby(s) {
    const col = (t) => {
      const members = s.players.filter((p) => p.team === t);
      return h('div', { class: 'sc-team-col', style: { '--c': s.teams[t].color } },
        h('div', { class: 'sc-team-head', text: `${s.teams[t].name} · ${members.length}` }),
        members.length === 0 && h('div', { class: 'slot', text: 'nobody yet' }),
        members.map((p) => h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': s.teams[t].color } },
          p.vip ? '★ ' : '', p.name, s.captains[t] === p.id ? ' 👑' : '')));
    };
    const count = s.players.filter((p) => p.connected).length;
    const reason = count < s.minPlayers ? `Need ${s.minPlayers - count} more player${s.minPlayers - count === 1 ? '' : 's'}`
      : !s.canStart ? 'Both teams need a player' : 'Start the race!';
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
          h('button', { class: 'btn ghost sk-round-btn', text: '🔀 Shuffle teams', onclick: () => socket.emit('game:settings', { shuffle: true }) }),
          h('button', { class: 'btn', disabled: !s.canStart, onclick: () => socket.emit('game:start'), text: reason }),
          h('div', { class: 'muted', text: `Each player flips ${s.flipsEach} cups, then the next teammate goes. Players in the same spot on both teams get the same wind. First team through its order wins. Uneven teams? The smaller team’s captain 👑 picks who goes twice.` })
        )
      )
    );
  }

  function stage(s) {
    const legs = s.winds.length;
    const status = (t) => {
      const prog = s.progress[t];
      if (prog.leg >= legs) return h('span', { text: 'Finished! 🏁' });
      const up = s.players.find((p) => p.id === prog.current);
      return h('span', null, h('b', { text: up?.name ?? '?' }), ` is flipping · player ${prog.leg + 1} of ${legs}`);
    };
    const overlay = s.phase === 'countdown' && h('div', { class: 'fc-overlay' },
      h('p', { class: 'headline' }, teamName(s, 'L'), ' vs ', teamName(s, 'R')),
      h('p', { class: 'subline', text: `Find your seat. ${s.flipsEach} flips each, then the next seat goes. Same spot, same wind.` }),
      h('div', { class: 'pg-count', 'data-countdown': '' }));
    return h('div', { class: 'fc-stage' },
      h('div', { class: 'fc-team-line', style: { '--c': s.teams.L.color } }, h('span', { class: 'fc-team-tag', text: s.teams.L.name }), status('L')),
      h('div', { class: 'fc-table-wrap' }, table.canvas, overlay),
      h('div', { class: 'fc-team-line', style: { '--c': s.teams.R.color } }, h('span', { class: 'fc-team-tag', text: s.teams.R.name }), status('R')));
  }

  function picking(s) {
    const t = s.pick.team;
    const captain = byId(s, s.pick.captainId);
    const n = s.pick.need;
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '👑' }),
      h('p', { class: 'headline' }, teamName(s, t), ` is short ${n === 1 ? 'a player' : `${n} players`}`),
      h('p', { class: 'subline' }, 'Captain ', h('b', { text: captain?.name ?? '?' }), ` is picking who goes ${n === 1 ? 'twice' : 'again'}…`),
      h('div', { class: 'fc-pick-team' },
        s.players.filter((p) => p.team === t).map((p) =>
          h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': s.teams[t].color } }, p.name, p.id === s.pick.captainId ? ' 👑' : ''))),
      h('span', { class: 'timer', 'data-timer': '' }),
      h('p', { class: 'muted', text: 'If nobody picks in time, it’s picked at random.' }));
  }

  function end(s) {
    const w = s.winner;
    const best = [...s.players].filter((p) => p.attempts).sort((a, b) => b.flips / b.attempts - a.flips / a.attempts)[0];
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '🏆' }),
      h('p', { class: 'headline' }, teamName(s, w), ' wins the race!'),
      best && h('p', { class: 'subline', text: `Steadiest hand: ${best.name}, ${best.flips} flips in ${best.attempts} tries` }),
      h('div', { class: 'sc-teams end' },
        ['L', 'R'].map((t) => h('div', { class: 'sc-team-col', style: { '--c': s.teams[t].color } },
          h('div', { class: 'sc-team-head', text: `${s.teams[t].name}${t === w ? ' 🏆' : ''}` }),
          s.players.filter((p) => p.team === t).map((p) =>
            h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': s.teams[t].color } },
              `${p.name} · ${p.flips} flip${p.flips === 1 ? '' : 's'} / ${p.attempts} tries`))))),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' })
      )
    );
  }

  const screens = { lobby, picking, countdown: stage, playing: stage, end };

  setInterval(() => {
    const el = $('[data-countdown]');
    if (el && Timer.deadline) el.textContent = Math.max(1, Math.ceil((Timer.deadline - Date.now()) / 1000));
  }, 100);

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    const isStage = screens[s.phase] === stage;
    const key = `${s.code}:${isStage ? 'race' : s.phase}`;
    if (key !== lastKey && s.phase === 'countdown') {
      table.reset();
    }
    const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}${isStage ? ' fc-screen' : ''}` },
      (screens[s.phase] || (() => h('div')))(s));
    lastKey = key;
    table.setState(s);
    app.replaceChildren(top(s), wrap);
    Timer.set(s.phase === 'countdown' || s.phase === 'picking' ? s.remaining : null);
  }
})();
