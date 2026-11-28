/* Beer Pong — big-screen host view. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'pong-host';
  let scene = null; // created on the first state, kept across re-renders
  let lastKey = null;
  let qrImg = null;
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'pong' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'pong' }, (res) => {
        if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
      });
    } else create();
  });

  socket.on('state', render);
  socket.on('throw', (msg) => scene?.addThrow(msg));

  const joinHost = () => `${location.host}/play`;
  function qrFor(code) {
    if (!qrImg || qrImg.dataset.code !== code) {
      qrImg = h('img', { src: `/api/qr/${code}`, alt: `QR code to join room ${code}` });
      qrImg.dataset.code = code;
    }
    return qrImg;
  }

  const teamName = (s, t) => h('b', { style: { color: s.teams[t].color }, text: s.teams[t].name });

  function top(s) {
    const live = ['countdown', 'playing', 'buzzer'].includes(s.phase);
    return h('header', { class: 'host-top' },
      h('h1', { class: 'logo small pg-logo', text: 'Beer Pong' }),
      live && h('div', { class: 'sc-scorebar' },
        h('span', { class: 'sc-team-name', style: { color: s.teams.L.color }, text: s.teams.L.name }),
        h('span', { class: 'sc-score', text: `${s.score.L} – ${s.score.R}` }),
        h('span', { class: 'sc-team-name', style: { color: s.teams.R.color }, text: s.teams.R.name })),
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
        members.map((p) => h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': s.teams[t].color } }, p.vip ? '★ ' : '', p.name)));
    };
    const count = s.players.filter((p) => p.connected).length;
    const reason = count < s.minPlayers ? `Need ${s.minPlayers - count} more player${s.minPlayers - count === 1 ? '' : 's'}`
      : !s.canStart ? 'Both teams need a player' : 'Start throwing!';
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
          h('div', { class: 'sk-rounds' },
            h('span', { class: 'muted', text: 'Round:' }),
            s.durationOptions.map((n) => h('button', {
              class: `btn ${n === s.settings.duration ? '' : 'ghost'} sk-round-btn`, text: `${n}s`,
              onclick: () => socket.emit('game:settings', { duration: n })
            })),
            h('button', { class: 'btn ghost sk-round-btn', text: '🔀 Shuffle teams', onclick: () => socket.emit('game:settings', { shuffle: true }) })
          ),
          h('button', { class: 'btn', disabled: !s.canStart, onclick: () => socket.emit('game:start'), text: reason }),
          h('div', { class: 'muted', text: 'Everyone throws at once, as fast as they like. Players can switch teams on their phones.' })
        )
      )
    );
  }

  function roster(s, t) {
    const members = s.players.filter((p) => p.team === t).sort((a, b) => b.makes - a.makes);
    return h('div', { class: 'pg-roster', style: { '--c': s.teams[t].color } },
      members.map((p) => h('div', { class: `pg-roster-row${p.connected ? '' : ' off'}` },
        h('span', { class: 'pg-roster-name', text: p.name }),
        h('span', { class: 'pg-roster-makes', text: `${p.makes} / ${p.throws}` }))));
  }

  function stage(s) {
    let overlay = null;
    if (s.phase === 'countdown') {
      overlay = h('div', { class: 'pg-overlay' },
        h('p', { class: 'headline' }, teamName(s, 'L'), ' vs ', teamName(s, 'R')),
        h('p', { class: 'subline', text: `${s.settings.duration} seconds. Most balls in the basket wins.` }),
        h('div', { class: 'pg-count', 'data-countdown': '' }));
    } else if (s.phase === 'buzzer') {
      overlay = h('div', { class: 'pg-overlay light' }, h('p', { class: 'headline', text: 'TIME! ⏱' }), h('p', { class: 'subline', text: 'Balls in the air still count…' }));
    }
    return h('div', { class: 'pg-stage' },
      h('div', { class: 'pg-scene-wrap' }, scene.canvas, overlay),
      h('div', { class: 'pg-under' },
        roster(s, 'L'),
        h('div', { class: 'pg-clock' }, s.phase === 'playing' && h('span', { class: 'timer pg-timer', 'data-timer': '' })),
        roster(s, 'R'))
    );
  }

  function end(s) {
    const w = s.winner;
    const shooters = [...s.players].sort((a, b) => b.makes - a.makes || a.throws - b.throws);
    const best = shooters[0];
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: w ? '🏆' : '🤝' }),
      h('p', { class: 'headline' }, w ? [teamName(s, w), ' wins!'] : 'It’s a tie!'),
      h('div', { class: 'sc-big-score' }, h('span', { style: { color: s.teams.L.color }, text: s.score.L }), ' – ', h('span', { style: { color: s.teams.R.color }, text: s.score.R })),
      best?.makes ? h('p', { class: 'subline', text: `Sharpshooter: ${best.name} with ${best.makes} of ${best.throws}` }) : null,
      h('div', { class: 'sc-teams end' },
        ['L', 'R'].map((t) => h('div', { class: 'sc-team-col', style: { '--c': s.teams[t].color } },
          h('div', { class: 'sc-team-head', text: `${s.teams[t].name}${t === w ? ' 🏆' : ''}` }),
          s.players.filter((p) => p.team === t).sort((a, b) => b.makes - a.makes).map((p) =>
            h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': s.teams[t].color } }, `${p.name} · ${p.makes}/${p.throws}`))))),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' })
      )
    );
  }

  const screens = { lobby, countdown: stage, playing: stage, buzzer: stage, end };

  // Countdown digits come from the shared timer.
  setInterval(() => {
    const el = $('[data-countdown]');
    if (el && Timer.deadline) el.textContent = Math.max(1, Math.ceil((Timer.deadline - Date.now()) / 1000));
  }, 100);

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    for (const p of s.players) p.color = s.teams[p.team]?.color ?? p.color;
    if (!scene) scene = Pong.createScene({ world: s.world, teams: s.teams, names: true });
    const isStage = screens[s.phase] === stage;
    const key = `${s.code}:${isStage ? 'room' : s.phase}`;
    const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}${isStage ? ' pg-screen' : ''}` },
      (screens[s.phase] || (() => h('div')))(s));
    if (key !== lastKey && s.phase === 'countdown') scene.clear();
    lastKey = key;
    app.replaceChildren(top(s), wrap);
    scene.fit();
    scene.setThrowers({
      L: s.players.filter((p) => p.team === 'L').map((p) => p.name),
      R: s.players.filter((p) => p.team === 'R').map((p) => p.name)
    });
    Timer.set(s.phase === 'buzzer' ? null : s.remaining);
  }
})();
