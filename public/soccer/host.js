/* Turn-Based Soccer — big-screen host view. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'soccer-host';
  let pitch = null; // created on the first state (needs the field size), kept across re-renders
  let lastKey = null;
  let playingId = null;
  let qrImg = null;
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'soccer' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'soccer' }, (res) => {
        if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
      });
    } else create();
  });

  socket.on('state', render);

  const joinHost = () => `${location.host}/play`;
  function qrFor(code) {
    if (!qrImg || qrImg.dataset.code !== code) {
      qrImg = h('img', { src: `/api/qr/${code}`, alt: `QR code to join room ${code}` });
      qrImg.dataset.code = code;
    }
    return qrImg;
  }

  const chip = (p, extra) => h('span', { class: `chip${p?.connected === false ? ' off' : ''}`, style: { '--c': p?.color ?? '#999' } }, p?.name ?? '???', extra);
  const teamName = (s, t) => h('b', { style: { color: s.teams[t].color }, text: s.teams[t].name });

  function scoreBar(s) {
    return h('div', { class: 'sc-scorebar' },
      h('span', { class: 'sc-team-name', style: { color: s.teams.L.color }, text: s.teams.L.name }),
      h('span', { class: 'sc-score', text: `${s.score.L} – ${s.score.R}` }),
      h('span', { class: 'sc-team-name', style: { color: s.teams.R.color }, text: s.teams.R.name })
    );
  }

  function top(s) {
    return h('header', { class: 'host-top' },
      h('h1', { class: 'logo small sc-logo', text: 'Turn-Based Soccer' }),
      s.phase !== 'lobby' && s.phase !== 'end' && scoreBar(s),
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
      : !s.canStart ? 'Both teams need a player' : 'Kick off!';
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
            h('span', { class: 'muted', text: 'First to:' }),
            s.goalOptions.map((n) => h('button', {
              class: `btn ${n === s.settings.goals ? '' : 'ghost'} sk-round-btn`, text: n,
              onclick: () => socket.emit('game:settings', { goals: n })
            })),
            h('button', { class: 'btn ghost sk-round-btn', text: '🔀 Shuffle teams', onclick: () => socket.emit('game:settings', { shuffle: true }) })
          ),
          h('button', { class: 'btn', disabled: !s.canStart, onclick: () => socket.emit('game:start'), text: reason }),
          h('div', { class: 'muted', text: 'Players can switch teams on their phones. The ★ player can also start.' })
        )
      )
    );
  }

  function stage(s) {
    let overlay = null;
    let line;
    if (s.phase === 'kickoff') {
      overlay = h('div', { class: 'sc-overlay' },
        h('p', { class: 'headline' }, teamName(s, 'L'), ' vs ', teamName(s, 'R')),
        h('p', { class: 'subline', text: `First to ${s.settings.goals} goal${s.settings.goals === 1 ? '' : 's'} wins` }),
        h('p', { class: 'muted', text: 'Each turn, aim your puck on your phone. When everyone’s locked in, all moves play at once.' }));
      line = h('div', { class: 'sc-line', text: 'Get ready…' });
    } else if (s.phase === 'planning') {
      const on = s.players.filter((p) => p.connected);
      const waiting = on.filter((p) => !p.ready);
      line = h('div', { class: 'sc-line' },
        h('span', { text: `Turn ${s.turn} · Aim on your phone!  ` }),
        waiting.length
          ? h('span', { class: 'muted' }, 'Waiting for ', waiting.map((p) => chip(p)))
          : h('span', { text: 'Everyone’s in!' }),
        h('span', { class: 'timer', 'data-timer': '' }));
    } else if (s.phase === 'playing') {
      line = h('div', { class: 'sc-line', text: `Turn ${s.turn}` });
    } else if (s.phase === 'goal') {
      const g = s.lastGoal;
      const scorer = s.players.find((p) => p.id === g.scorerId);
      overlay = h('div', { class: 'sc-overlay goal' },
        h('div', { class: 'sc-goal-word', style: { color: s.teams[g.team].color }, text: 'GOAL!' }),
        h('p', { class: 'subline' },
          g.ownGoal && scorer ? ['Own goal by ', chip(scorer), ' — point to ', teamName(s, g.team)]
            : scorer ? [chip(scorer), ' scores for ', teamName(s, g.team)]
              : ['Point to ', teamName(s, g.team)]),
        h('div', { class: 'sc-big-score' }, `${s.score.L} – ${s.score.R}`));
      line = h('div', { class: 'sc-line', text: ' ' });
    }
    return h('div', { class: 'sc-stage' },
      h('div', { class: 'sc-pitch-wrap' }, pitch.canvas, overlay),
      line);
  }

  function end(s) {
    const w = s.winner;
    const roster = (t) => h('div', { class: 'sc-team-col', style: { '--c': s.teams[t].color } },
      h('div', { class: 'sc-team-head', text: `${s.teams[t].name}${t === w ? ' 🏆' : ''}` }),
      s.players.filter((p) => p.team === t).sort((a, b) => b.goals - a.goals).map((p) =>
        h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': s.teams[t].color } },
          p.name, p.goals ? ` · ${'⚽'.repeat(Math.min(p.goals, 5))}` : '')));
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '🏆' }),
      h('p', { class: 'headline' }, teamName(s, w), ' wins!'),
      h('div', { class: 'sc-big-score' }, `${s.score.L} – ${s.score.R}`),
      h('div', { class: 'sc-teams end' }, roster('L'), roster('R')),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' })
      )
    );
  }

  const screens = { lobby, kickoff: stage, planning: stage, playing: stage, goal: stage, end };

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    for (const p of s.players) p.color = s.teams[p.team]?.color ?? p.color; // team colours, not personal ones
    if (!pitch) pitch = Pitch.createPitch({ field: s.field, teams: s.teams, names: true });
    const isStage = screens[s.phase] === stage;
    // The pitch stays put between turns; only animate in when switching lobby / pitch / results.
    const key = `${s.code}:${isStage ? 'pitch' : s.phase}`;
    const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}${isStage ? ' sc-screen' : ''}` },
      (screens[s.phase] || (() => h('div')))(s));
    lastKey = key;
    app.replaceChildren(top(s), wrap);
    pitch.fit();
    Timer.set(s.phase === 'playing' ? null : s.remaining); // the replay timer isn't a countdown anyone needs

    if (!isStage) { pitch.stop(); playingId = null; return; }
    const base = { pucks: Pitch.puckScene(s), ball: s.ball, arrows: [] };
    if (s.phase === 'playing' && s.replay) {
      if (playingId !== s.replay.id) {
        playingId = s.replay.id;
        pitch.play(s.replay, base, Pitch.REVEAL_MS);
      }
    } else {
      playingId = null;
      pitch.show(base);
    }
  }
})();
