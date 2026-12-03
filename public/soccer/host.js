/* Turn-Based Soccer — big-screen host view. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'soccer-host';
  let pitch = null; // created on the first state (needs the field size), kept across re-renders
  let preview = null; // small pitch in the lobby showing the chosen map
  let lastKey = null;
  let playingId = null;
  let qrImg = null;
  connectionBanner(socket);
  let current = null;
  // Edges flash in the last 5 s of aiming while anyone connected is still aiming.
  Pitch.hurryFlash(() => current?.phase === 'planning' && current.players.some((p) => p.connected && !p.ready));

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
      // Uneven teams: the smaller side gets an extra puck. Tap a player here to pick its driver.
      const extra = s.extraTeam === t;
      const driver = extra && members.find((p) => p.id === s.extraBy);
      return h('div', { class: 'sc-team-col', style: { '--c': s.teams[t].color } },
        h('div', { class: 'sc-team-head', text: `${s.teams[t].name} · ${members.length}${extra ? ' + 1' : ''}` }),
        members.length === 0 && h('div', { class: 'slot', text: 'nobody yet' }),
        members.map((p) => h(extra ? 'button' : 'div', {
          class: `slot filled${p.connected ? '' : ' off'}${extra ? ' sc-pick' : ''}${p === driver ? ' sc-driver' : ''}`,
          style: { '--c': s.teams[t].color },
          title: extra ? (p === driver ? 'Tap to draw someone at random instead' : `Tap so ${p.name} controls the extra puck`) : null,
          onclick: extra ? () => socket.emit('game:settings', { extraBy: p === driver ? null : p.id }) : null
        }, p.vip ? '★ ' : '', p.name, p === driver ? ' ×2' : '')),
        extra && h('div', { class: 'slot sc-extra-slot' },
          '➕ Extra puck · ', driver ? h('b', { text: driver.name }) : 'drawn at kickoff',
          h('small', { class: 'muted', text: driver ? ' controls two' : ' (their captain picks, or tap a name)' })));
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
        mapPicker(s),
        h('div', { class: 'lobby-actions' },
          h('div', { class: 'sk-rounds' },
            h('span', { class: 'muted', text: 'First to:' }),
            s.goalOptions.map((n) => h('button', {
              class: `btn ${n === s.settings.goals ? '' : 'ghost'} sk-round-btn`, text: n,
              onclick: () => socket.emit('game:settings', { goals: n })
            })),
            h('button', { class: 'btn ghost sk-round-btn', text: '🔀 Shuffle teams', onclick: () => socket.emit('game:settings', { shuffle: true }) }),
            h('button', {
              class: `btn ${s.settings.extra ? '' : 'ghost'} sk-round-btn`,
              text: `⚖️ Even out teams: ${s.settings.extra ? 'on' : 'off'}`,
              title: 'If teams are uneven, one player on the smaller team controls an extra puck',
              onclick: () => socket.emit('game:settings', { extra: !s.settings.extra })
            })
          ),
          h('button', { class: 'btn', disabled: !s.canStart, onclick: () => socket.emit('game:start'), text: reason }),
          h('div', { class: 'muted', text: 'Players can switch teams on their phones. The ★ player can also start.' }),
          s.extraTeam && h('div', { class: 'muted', text: `Teams are uneven, so ${s.teams[s.extraTeam].name} gets an extra puck. One of them aims two pucks each turn.` })
        )
      )
    );
  }

  // Map choice: a button per map (too-small maps are greyed out) and a preview of the chosen one.
  function mapPicker(s) {
    const here = s.players.length;
    const chosen = s.maps.find((m) => m.id === s.settings.map);
    if (!preview) preview = Pitch.createPitch({ field: s.field, teams: s.teams });
    preview.setMap(s);
    preview.show({ pucks: [], ball: s.ball, arrows: [] });
    return h('div', { class: 'sc-maps' },
      h('div', { class: 'sc-map-btns' }, s.maps.map((m) => h('button', {
        class: `btn ${m.id === s.settings.map ? '' : 'ghost'} sc-map-btn`,
        disabled: here > m.maxPlayers,
        title: here > m.maxPlayers ? `Up to ${m.maxPlayers} players` : m.desc,
        onclick: () => socket.emit('game:settings', { map: m.id })
      }, h('span', { class: 'sc-map-icon', text: m.icon }), h('span', { text: m.name }), h('small', { text: `up to ${m.maxPlayers / 2} v ${m.maxPlayers / 2}` })))),
      h('div', { class: 'sc-map-preview' },
        h('div', { class: 'sc-map-canvas' }, preview.canvas),
        h('div', { class: 'muted', text: chosen ? `${chosen.icon} ${chosen.name}: ${chosen.desc}` : '' })));
  }

  function stage(s) {
    let overlay = null;
    let line;
    if (s.phase === 'kickoff') {
      overlay = h('div', { class: 'sc-overlay' },
        h('p', { class: 'headline' }, teamName(s, 'L'), ' vs ', teamName(s, 'R')),
        h('p', { class: 'subline', text: `First to ${s.settings.goals} goal${s.settings.goals === 1 ? '' : 's'} wins` }),
        h('p', { class: 'muted', text: 'Each turn, aim your puck on your phone. When everyone’s locked in, all moves play at once.' }),
        h('p', { class: 'muted', text: `⚡ Every ${s.boostEvery} turns your boost charges — one move that goes super far.` }),
        h('p', { class: 'muted', text: '⚓ Or anchor in: you don’t move, but you’re much heavier that turn — great for defending.' }));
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
      const credit = g.ownGoal && scorer ? ['Own goal by ', chip(scorer), ' — point to ', teamName(s, g.team)]
        : scorer ? [chip(scorer), ' scores for ', teamName(s, g.team)]
          : ['Point to ', teamName(s, g.team)];
      // GOAL! → 3, 2, 1 over the turn's opening arrows → slow-mo replay. Everything is timed off
      // the server clock (negative animation delays), so a re-render mid-goal doesn't restart it.
      const r = s.goalReplay;
      const at = (ms) => (r ? ms - r.elapsed : 0);
      const tick = r ? (r.delay - r.celebrate) / 3 : 0;
      overlay = [
        h('div', { class: 'sc-overlay goal', style: r ? { animation: `sc-fade-out 0.45s ease ${at(r.celebrate)}ms both` } : null },
          h('div', { class: 'sc-goal-word', style: { color: s.teams[g.team].color }, text: 'GOAL!' }),
          h('p', { class: 'subline' }, credit),
          h('div', { class: 'sc-big-score' }, `${s.score.L} – ${s.score.R}`)),
        r && h('div', { class: 'sc-countdown', style: { animation: `sc-show ${r.delay - r.celebrate}ms linear ${at(r.celebrate)}ms` } },
          h('div', { class: 'sc-countdown-label', text: '⏪ Slow-mo replay in' }),
          [3, 2, 1].map((n, i) => h('div', {
            class: 'sc-countdown-num',
            text: n,
            style: { animation: `sc-count ${tick}ms ease-out ${at(r.celebrate + i * tick)}ms both` }
          }))),
        r && h('div', { class: 'sc-replay-badge', style: { animation: `sc-fade-in 0.45s ease ${at(r.delay)}ms both` } },
          h('span', { class: 'sc-rec' }), 'REPLAY', h('small', { text: r.speed < 1 ? `${Math.round(r.speed * 100) / 100}× slow-mo` : '' }))
      ];
      line = h('div', { class: 'sc-line' }, ...credit, h('span', { class: 'muted', text: `  ·  ${s.score.L} – ${s.score.R}` }));
    }
    return h('div', { class: 'sc-stage' },
      h('div', { class: `sc-pitch-wrap${s.phase === 'goal' && s.goalReplay ? ' replaying' : ''}` }, pitch.canvas, overlay),
      line);
  }

  function statsTable(s) {
    const order = { [s.winner]: 0 };
    const rows = s.players.filter((p) => p.stats)
      .sort((a, b) => (order[a.team] ?? 1) - (order[b.team] ?? 1) || b.goals - a.goals || b.stats.touches - a.stats.touches);
    // Highlight the best value in each column.
    const best = Object.fromEntries(Pitch.STATS.map((st) => [st.key, Math.max(0, ...rows.map(st.get))]));
    return h('table', { class: 'sc-stats' },
      h('thead', null, h('tr', null,
        h('th', { class: 'name', text: 'Player' }),
        Pitch.STATS.map((st) => h('th', null, h('span', { class: 'sc-stat-icon', text: st.icon }), st.label)))),
      h('tbody', null, rows.map((p) => h('tr', { class: p.connected ? '' : 'off', style: { '--c': s.teams[p.team].color } },
        h('td', { class: 'name' }, h('span', { class: 'gf-dot' }), p.name, p.team === s.winner ? ' 🏆' : ''),
        Pitch.STATS.map((st) => {
          const v = st.get(p);
          return h('td', { class: v && v === best[st.key] ? 'top' : '', text: st.fmt ? st.fmt(v) : v });
        })))));
  }

  function awardCards(s) {
    const list = Pitch.awards(s.players);
    if (!list.length) return null;
    return h('div', { class: 'sc-awards' }, list.map((a) => h('div', { class: 'sc-award' },
      h('div', { class: 'sc-award-icon', text: a.icon }),
      h('div', { class: 'sc-award-title', text: a.title }),
      h('div', { class: 'sc-award-who' }, a.winners.map((p) => chip(p))),
      h('div', { class: 'sc-award-val muted', text: a.value }))));
  }

  function end(s) {
    const w = s.winner;
    return h('div', { style: { display: 'contents' } },
      h('p', { class: 'headline' }, '🏆 ', teamName(s, w), ' wins!  ', h('span', { class: 'sc-end-score', text: `${s.score.L} – ${s.score.R}` })),
      awardCards(s),
      statsTable(s),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' })
      )
    );
  }

  const screens = { lobby, kickoff: stage, planning: stage, playing: stage, goal: stage, end };

  function render(s) {
    current = s;
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    for (const p of s.players) p.color = s.teams[p.team]?.color ?? p.color; // team colours, not personal ones
    if (!pitch) pitch = Pitch.createPitch({ field: s.field, teams: s.teams, names: true });
    pitch.setMap(s);
    const isStage = screens[s.phase] === stage;
    // The pitch stays put between turns; only animate in when switching lobby / pitch / results.
    const key = `${s.code}:${isStage ? 'pitch' : s.phase}`;
    const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}${isStage ? ' sc-screen' : ''}` },
      (screens[s.phase] || (() => h('div')))(s));
    lastKey = key;
    app.replaceChildren(top(s), wrap);
    pitch.fit();
    preview?.fit();
    Timer.set(s.phase === 'playing' ? null : s.remaining); // the replay timer isn't a countdown anyone needs

    if (!isStage) { pitch.stop(); playingId = null; return; }
    const base = { pucks: Pitch.puckScene(s), ball: s.ball, arrows: [] };
    if (s.phase === 'playing' && s.replay) {
      if (playingId !== s.replay.id) {
        playingId = s.replay.id;
        pitch.play(s.replay, base, Pitch.REVEAL_MS);
      }
    } else if (s.phase === 'goal' && s.goalReplay) {
      if (playingId !== s.goalReplay.id) {
        playingId = s.goalReplay.id;
        const r = s.goalReplay;
        pitch.play(r, base, r.delay, { speed: r.speed, trail: true, flash: true });
      }
    } else {
      playingId = null;
      pitch.show(base);
    }
  }
})();
