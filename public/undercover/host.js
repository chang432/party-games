/* Undercover — big-screen host view. All game logic lives on the server; this renders state. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'undercover-host';
  let lastKey = null;
  let qrImg = null;
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'undercover' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'undercover' }, (res) => {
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

  // ---------- helpers ----------

  const playerMap = (s) => new Map(s.players.map((p) => [p.id, p]));
  const chip = (p, extra) => h('span', { class: `chip${p?.connected === false ? ' off' : ''}`, style: { '--c': p?.color ?? '#999' } }, p?.name ?? '???', extra);
  const roundNum = (s) => s.rounds.at(-1)?.number ?? 0;

  function top(s) {
    let status = '';
    if (['clues', 'voting', 'voteResult'].includes(s.phase)) status = `Round ${roundNum(s)} of ${s.maxRounds} max`;
    return h('header', { class: 'host-top' },
      h('h1', { class: 'logo small uc-logo', text: 'Undercover' }),
      s.phase !== 'lobby' && h('div', { class: 'muted', text: status }),
      s.phase !== 'lobby' && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
    );
  }

  /**
   * Every clue so far: one row per player (in seating order), one column per round.
   * opts.voted marks who has voted; opts.reveal shows everyone's role (end of game).
   */
  function clueBoard(s, opts = {}) {
    const players = playerMap(s);
    const outById = new Map(s.out.map((o) => [o.id, o]));
    const voted = new Set(opts.voted || []);
    const head = h('tr', null,
      h('th', { class: 'uc-name-col', text: 'Player' }),
      s.rounds.map((r) => h('th', { text: `Round ${r.number}` }))
    );
    const rows = s.seating.map((id) => {
      const p = players.get(id);
      const out = outById.get(id);
      const isUndercover = opts.reveal && opts.undercoverId === id;
      const cells = s.rounds.map((r) => {
        const isTurn = s.currentTurn === id && r === s.rounds.at(-1);
        if (isTurn) return h('td', { class: 'uc-cell uc-turn', text: 'typing…' });
        if (!(id in r.clues)) return h('td', { class: 'uc-cell uc-empty', text: r.order.includes(id) ? '' : '·' });
        const clue = r.clues[id];
        return h('td', { class: `uc-cell${clue == null ? ' uc-none' : ''}`, text: clue ?? '(no clue)' });
      });
      // At the end the undercover's row is highlighted rather than faded, even if they were voted out.
      return h('tr', { class: isUndercover ? 'uc-spy-row' : out ? 'uc-out' : '' },
        h('th', { class: 'uc-name-col' },
          chip(p),
          voted.has(id) && h('span', { class: 'uc-tag ok', text: '✓ voted' }),
          out && !opts.reveal && h('span', { class: 'uc-tag', text: `OUT · ${out.undercover ? 'undercover' : 'civilian'}` }),
          opts.reveal && h('span', { class: `uc-tag${isUndercover ? ' spy' : ''}`, text: isUndercover ? '🕵️ UNDERCOVER' : 'civilian' })
        ),
        cells
      );
    });
    return h('div', { class: 'uc-board-wrap' }, h('table', { class: 'uc-board' }, h('thead', null, head), h('tbody', null, rows)));
  }

  // ---------- screens ----------

  const screens = {
    lobby(s) {
      const need = Math.max(0, s.minPlayers - s.players.filter((p) => p.connected).length);
      const slots = [];
      for (let i = 0; i < s.maxPlayers; i++) {
        const p = s.players[i];
        slots.push(p
          ? h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': p.color } },
            p.vip ? '★ ' : '', p.name, p.score ? h('span', { class: 'uc-wins', text: ` ${p.score}` }) : null)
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
              text: need > 0 ? `Need ${need} more player${need === 1 ? '' : 's'}` : 'Everybody’s in — start!'
            }),
            h('div', { class: 'muted', text: 'The ★ player can also start from their phone. Numbers are points: civilians +1 for a win, the undercover +3.' })
          )
        )
      );
    },

    reveal() {
      return h('div', { class: 'stagger', style: { display: 'flex', 'flex-direction': 'column', gap: '3vh', 'align-items': 'center' } },
        h('div', { class: 'crown', text: '🤫' }),
        h('p', { class: 'headline', text: 'Check your phone for your secret word' }),
        h('p', { class: 'subline', text: 'Everyone has the same word… except one player, who has a slightly different one. They might not even know it’s them.' }),
        h('span', { class: 'timer', 'data-timer': '' })
      );
    },

    clues(s) {
      const players = playerMap(s);
      const turn = players.get(s.currentTurn);
      return h('div', { class: 'uc-stage' },
        h('div', { class: 'uc-turn-banner' },
          h('span', { class: 'headline' }, chip(turn), ' is giving a clue…'),
          h('span', { class: 'timer', 'data-timer': '' })
        ),
        clueBoard(s),
        h('p', { class: 'subline', text: 'One word each. Prove you know the word without giving it away.' })
      );
    },

    voting(s) {
      const alive = s.players.filter((p) => p.alive).length;
      const needed = Math.floor(alive / 2) + 1;
      return h('div', { class: 'uc-stage' },
        h('div', { class: 'uc-turn-banner' },
          h('span', { class: 'headline', text: 'Who’s undercover? Vote on your phone!' }),
          h('span', { class: 'timer', 'data-timer': '' })
        ),
        clueBoard(s, { voted: s.voted }),
        h('p', { class: 'subline', text: `${s.voted.length} / ${alive} voted · ${needed} votes needed to vote someone out · you can skip` })
      );
    },

    voteResult(s) {
      const r = s.voteResult;
      const players = playerMap(s);
      const total = Math.max(1, r.tally.reduce((n, t) => n + t.voters.length, 0) + r.skips.length);
      const row = (label, voters, highlight) =>
        h('div', { class: `uc-tally-row${highlight ? ' hit' : ''}` },
          h('div', { class: 'uc-tally-label' }, label),
          h('div', { class: 'uc-tally-bar' }, h('div', { style: { width: `${(voters.length / total) * 100}%` } })),
          h('div', { class: 'uc-tally-count', text: voters.length }),
          h('div', { class: 'uc-tally-voters' }, voters.map((v) => chip(players.get(v))))
        );
      let outcome;
      const p = players.get(r.votedOut);
      if (!r.votedOut) {
        outcome = [h('div', { class: 'crown', text: '🤷' }), h('p', { class: 'headline', text: 'Not enough votes!' }),
          h('p', { class: 'subline', text: `Needed ${r.needed}. Another round of clues…` })];
      } else if (r.undercover) {
        outcome = [h('div', { class: 'crown', text: '🕵️' }), h('p', { class: 'headline' }, chip(p), ' was the UNDERCOVER!')];
      } else {
        outcome = [h('div', { class: 'crown', text: '😬' }), h('p', { class: 'headline' }, chip(p), ' is out… and was a civilian.')];
      }
      return h('div', { class: 'uc-stage' },
        h('div', { class: 'uc-tally stagger' },
          r.tally.map((t) => row(chip(players.get(t.id)), t.voters, t.id === r.votedOut)),
          r.skips.length > 0 && row(h('span', { class: 'chip', style: { '--c': '#d9d0ea' }, text: 'SKIP' }), r.skips, false),
          r.notVoted.length > 0 && h('p', { class: 'muted', text: `Didn’t vote: ${r.notVoted.map((id) => players.get(id)?.name).join(', ')}` })
        ),
        h('div', { class: 'uc-outcome' }, outcome)
      );
    },

    end(s) {
      const e = s.end;
      const players = playerMap(s);
      const spy = players.get(e.undercoverId);
      const reason = {
        caught: 'The civilians found the undercover!',
        outnumbered: 'Only two players left — the undercover can’t be outvoted.',
        survived: `The undercover survived all ${s.maxRounds} rounds.`
      }[e.reason];
      const standings = [...s.players].sort((a, b) => b.score - a.score);
      return h('div', { class: 'uc-stage' },
        h('p', { class: 'headline', text: e.winner === 'civilians' ? '🎉 Civilians win!' : '🕵️ The undercover wins!' }),
        h('p', { class: 'subline', text: reason }),
        h('div', { class: 'uc-words stagger' },
          h('div', { class: 'card' }, h('div', { class: 'step', text: 'Civilians’ word' }), h('div', { class: 'uc-word', text: e.civilianWord })),
          h('div', { class: 'card uc-spy-card' },
            h('div', { class: 'step' }, 'Undercover’s word · ', spy?.name ?? '?'),
            h('div', { class: 'uc-word', text: e.undercoverWord }))
        ),
        clueBoard(s, { reveal: true, undercoverId: e.undercoverId }),
        h('div', { class: 'uc-standings' },
          standings.map((p) => h('span', { class: 'chip', style: { '--c': p.color } }, `${p.name} · ${p.score}`))),
        h('div', { class: 'end-actions' },
          h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
          h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
          h('a', { class: 'btn ghost', href: '/', text: 'All games' })
        )
      );
    }
  };

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    const key = [s.code, s.phase, roundNum(s), s.phase === 'clues' ? s.currentTurn : ''].join(':');
    const screen = (screens[s.phase] || (() => h('div')))(s);
    // Only animate when the screen actually changes, not on every vote/clue update.
    const fresh = [s.code, s.phase, roundNum(s)].join(':') !== (lastKey || '').split(':').slice(0, 3).join(':');
    const wrap = h('main', { class: `screen${fresh ? ' enter' : ''}` }, screen);
    lastKey = key;
    app.replaceChildren(top(s), wrap);
    Timer.set(s.remaining);
  }
})();
