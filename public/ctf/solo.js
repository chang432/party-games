/* Capture The Flag — solo practice on one phone: 2 vs 2, you plan every player's move.
   Runs entirely in the browser with the same rules as the real game (field.js simulate).
   Each turn: Red 1, Red 2, Blue 1, Blue 2 (skipping anyone in jail), then everyone moves.
   Like a real phone, the field turns so the team you're planning for is at the bottom, and
   you only see your own team's locked-in moves. */
(() => {
  const app = $('#app');
  const F = window.CTF;
  const field = CtfField.createField();
  const scroller = CtfPlanner.createScroller(field);
  const TEAMS = { L: { name: 'Red', color: '#ff5d73' }, R: { name: 'Blue', color: '#4cc9f0' } };
  const PER_TEAM = 2;
  const REVEAL_MS = 1000;
  const AFTER_MS = 900;

  let g; // game state
  let replaySeq = 0;
  let after = null; // timeout that ends the turn's playback

  const planner = CtfPlanner.createPlanner(field, {
    getMe: () => (g?.phase === 'planning' && g.step ? player(g.step) : null),
    onChange: () => { updateField(); refreshControls(); },
    onWarn: (text) => hint(text, true)
  });

  /** Everyone on their starting spot (a new game, or a new round after a capture). */
  function freshPlayers() {
    const players = [];
    for (const team of F.TEAMS) {
      F.spawnSpots(team, PER_TEAM).forEach((spot, i) => {
        players.push({
          id: `${team}${i + 1}`, name: `${TEAMS[team].name.toUpperCase()} ${i + 1}`, label: String(i + 1),
          team, x: spot.x, y: spot.y, jailed: false, boost: false, connected: true
        });
      });
    }
    return players;
  }
  const freshBoosts = () => ({ L: true, R: true });
  const freshFlags = () => ({ L: { carrier: null }, R: { carrier: null } });

  function newGame() {
    clearTimeout(after);
    g = { turn: 1, score: { L: 0, R: 0 }, wipeout: false, players: freshPlayers(), flags: freshFlags(), boosts: freshBoosts(), moves: {}, step: null, phase: 'planning', winner: null, replay: null };
    nextStep();
  }

  const player = (id) => g.players.find((p) => p.id === id);
  const flagView = () => ({ L: g.flags.L.carrier, R: g.flags.R.carrier });

  /** The next player to plan this turn (skipping anyone in jail); plays the turn once all are in. */
  function nextStep() {
    planner.reset();
    const next = g.players.find((p) => !(p.id in g.moves) && !p.jailed);
    g.step = next?.id ?? null;
    if (!g.step) return playTurn();
    render();
    scroller.centerOn(next.x, next.y);
  }

  function lockIn(payload) {
    const p = player(g.step);
    const arm = payload.arm ? F.sanitizeArm(payload.arm, p) : null;
    let move = { path: null, arm };
    if (!payload.stay) {
      const path = F.sanitizePath(payload.path, p, p.team, F.maxPath(payload.boost && p.boost));
      if (!path || path.length < 2) return hint('Draw a longer path.', true);
      move = { path, arm, boosting: Boolean(payload.boost && p.boost) };
    }
    g.moves[p.id] = move;
    nextStep();
  }

  function playTurn() {
    const ps = g.players.map((p) => ({ ...p, path: g.moves[p.id]?.path ?? null, arm: g.moves[p.id]?.arm ?? null, boosting: Boolean(g.moves[p.id]?.boosting), boost: p.boost && !g.moves[p.id]?.boosting }));
    const result = F.simulate(ps, g.flags, g.boosts);
    for (const r of result.players) Object.assign(player(r.id), { x: Math.round(r.x), y: Math.round(r.y), jailed: r.jailed, boost: r.boost });
    g.flags = result.flags;
    g.boosts = result.boosts;
    g.replay = {
      id: `solo-${++replaySeq}`,
      fps: result.fps,
      ids: result.ids,
      frames: result.frames,
      events: result.events,
      paths: ps.filter((p) => p.path && p.path.length > 1).map((p) => ({ id: p.id, pts: p.path.map((q) => [q.x, q.y]) })),
      arms: ps.filter((p) => p.arm && !p.jailed).map((p) => ({ id: p.id, from: [p.x, p.y], to: [p.arm.x, p.arm.y] })),
      boosting: ps.filter((p) => p.boosting).map((p) => p.id),
      reveal: REVEAL_MS
    };
    g.phase = 'playing';
    render();
    const ms = REVEAL_MS + ((result.frames.length - 1) / result.fps) * 1000 + AFTER_MS;
    after = setTimeout(() => {
      g.replay = null;
      const w = result.winner;
      if (w && !result.wipeout) g.score[w] += 1;
      if (w && (result.wipeout || g.score[w] >= F.WIN_POINTS)) {
        g.wipeout = result.wipeout;
        g.winner = result.winner;
        g.phase = 'end';
        render();
      } else {
        if (w) { g.players = freshPlayers(); g.flags = freshFlags(); g.boosts = freshBoosts(); }
        g.turn += 1;
        g.moves = {};
        g.phase = 'planning';
        nextStep();
      }
    }, ms);
  }

  function hint(text, warn) {
    const el = $('#ctf-hint');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('warn', Boolean(warn));
  }

  // ---------- screens ----------

  // The team being planned for is at the bottom; during playback keep whoever planned last.
  let viewTeam = 'L';

  function updateField() {
    const cur = g.phase === 'planning' && g.step ? player(g.step) : null;
    if (cur) viewTeam = cur.team;
    // Teammates' locked-in moves, dashed, like on a real phone.
    const mates = Object.entries(g.moves).filter(([id]) => player(id).team === viewTeam);
    field.set({
      players: g.players,
      flags: flagView(),
      boosts: g.boosts,
      boosting: cur && planner.boost ? [cur.id] : [],
      meId: cur?.id ?? null,
      paths: cur ? mates.filter(([, m]) => m.path).map(([id, m]) => ({ id, pts: m.path.map((q) => [q.x, q.y]), style: { dashed: true, alpha: 0.75 } })) : [],
      arms: cur ? mates.filter(([, m]) => m.arm).map(([id, m]) => ({ id, from: [player(id).x, player(id).y], to: [m.arm.x, m.arm.y], style: { dashed: true, alpha: 0.75 } })) : [],
      draft: cur ? planner.draft : null,
      draftArm: cur ? planner.arm : null,
      orient: viewTeam,
      showLocks: false
    });
  }

  function controls() {
    if (g.phase !== 'planning') {
      return h('div', { id: 'ctf-controls', class: 'ctf-controls' }, h('div', { class: 'ctf-hint', text: 'Here we go!' }));
    }
    const cur = player(g.step);
    const jailed = g.players.filter((p) => p.jailed).map((p) => p.name);
    return CtfPlanner.controls(planner, {
      color: TEAMS[cur.team].color,
      hint: jailed.length ? `In jail: ${jailed.join(', ')}` : `${cur.name}: your half is at the bottom. Their flag is up top!`,
      lock: lockIn,
      refresh: () => { updateField(); refreshControls(); }
    });
  }
  function refreshControls() {
    $('#ctf-controls')?.replaceWith(controls());
    fitField();
  }

  function header() {
    const cur = g.phase === 'planning' && g.step ? player(g.step) : null;
    return h('header', { class: 'phone-top' },
      h('span', { class: 'chip', style: { '--c': cur ? TEAMS[cur.team].color : '#7bf1a8' } }, cur ? `${cur.name}’s move` : 'Solo practice'),
      h('span', { class: 'muted', text: `${g.score.L} – ${g.score.R}${g.phase === 'end' ? '' : ` · Turn ${g.turn}`}` }),
      h('button', { class: 'btn ghost ctf-solo-restart', text: 'Restart', onclick: newGame })
    );
  }

  function fitField() {
    const wrap = $('#ctf-phone-field');
    if (!wrap) return;
    const room = window.innerHeight - wrap.getBoundingClientRect().top - ($('#ctf-controls')?.offsetHeight ?? 0) - scroller.bar.offsetHeight - 28;
    // While a turn plays, zoom out so everyone's moves are visible at once.
    const whole = g?.phase === 'playing';
    scroller.fit(room, whole);
    // Whatever still spills past the bottom (wrapped hints, safe areas) comes off the field.
    const over = document.documentElement.scrollHeight - window.innerHeight;
    if (over > 0) scroller.fit(room - over - 4, whole);
  }

  function endScreen() {
    const t = TEAMS[g.winner];
    return h('main', { class: 'screen enter' },
      h('div', { class: 'big-emoji', text: '🏆' }),
      h('h2', { class: 'center', text: `${t.name} wins ${g.score.L} – ${g.score.R}!` }),
      h('p', { class: 'center muted', text: g.wipeout ? 'The whole other team was in jail.' : `First to ${F.WIN_POINTS}, in ${g.turn} turns.` }),
      h('button', { class: 'btn block', text: 'Play again', onclick: newGame }),
      h('a', { class: 'btn ghost block', href: '/ctf', text: 'Back to Capture The Flag' })
    );
  }

  function render() {
    if (g.phase === 'end') {
      field.stop();
      app.replaceChildren(header(), endScreen());
      return;
    }
    updateField();
    app.replaceChildren(header(), h('main', { class: 'screen ctf-phone-screen' },
      h('div', { id: 'ctf-phone-field', class: 'ctf-phone-field' }, scroller.el),
      controls()));
    fitField();
    if (g.phase === 'playing') field.play(g.replay);
  }

  window.addEventListener('resize', fitField);
  newGame();
})();
