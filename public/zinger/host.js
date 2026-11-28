/* Big-screen host view. All game logic lives on the server; this just renders state. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'zinger-host';
  let lastKey = null;
  let qrImg = null;
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'zinger' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('div', { class: 'screen' }, h('p', { class: 'headline', text: res?.error || 'Could not create a room.' })));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) socket.emit('host:resume', { ...saved, game: 'zinger' }, (res) => { if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); } });
    else create();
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

  function top(s) {
    return h('header', { class: 'host-top' },
      h('h1', { class: 'logo small', text: 'Zinger!' }),
      s.phase !== 'lobby' && h('div', { class: 'muted', text: s.phase === 'writing' ? 'Final round up next' : s.round ? `Round ${s.round} of ${s.rounds}` : '' }),
      s.phase !== 'lobby' && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
    );
  }

  const nameChip = (p, extra) =>
    h('span', { class: `chip${p.connected === false ? ' off' : ''}`, style: { '--c': p.color } }, p.name, extra);

  // ---------- screens ----------

  const screens = {
    lobby(s) {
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
            h('button', {
              class: 'btn',
              disabled: need > 0,
              onclick: () => socket.emit('game:start'),
              text: need > 0 ? `Need ${need} more player${need === 1 ? '' : 's'}` : 'Everybody’s in — start!'
            }),
            h('div', { class: 'muted', text: 'The ★ player can also start from their phone.' })
          )
        )
      );
    },

    writing(s) {
      const w = s.writing;
      if (!w) return h('div');
      return h('div', { class: 'stagger', style: { display: 'flex', 'flex-direction': 'column', gap: '3vh', 'align-items': 'center' } },
        h('div', { class: 'crown', text: '✍️' }),
        h('p', { class: 'headline' }, h('span', { class: 'chip big', style: { '--c': w.color }, text: w.name }), ' is writing the final question…'),
        h('p', { class: 'subline', text: 'They’re in last place, so they get to create the prompt everyone answers in the final round!' }),
        h('span', { class: 'timer', 'data-timer': '' })
      );
    },

    intro(s) {
      const lines = {
        1: ['Answer two prompts. Make the room laugh.', 'Every vote is worth 100 points.'],
        2: ['Same deal — but now every vote is worth double.', 'Time to catch up.'],
        3: ['FINAL ROUND! Everyone answers the same prompt.', 'Votes are worth triple. Anything can happen.']
      }[s.round] || ['', ''];
      return h('div', { class: 'stagger' },
        h('p', { class: 'subline', text: s.final ? 'Final round' : 'Round' }),
        h('p', { class: 'round-num', text: s.round }),
        h('p', { class: 'headline', text: lines[0] }),
        h('p', { class: 'subline', text: lines[1] }),
        s.promptsBy && h('p', { class: 'subline' }, '✍️ Tonight’s final prompt is by ', h('span', { class: 'chip', style: { '--c': s.promptsBy.color }, text: s.promptsBy.name }))
      );
    },

    answering(s) {
      const done = new Map((s.progress || []).map((x) => [x.id, x.done]));
      return h('div', { class: 'stagger', style: { display: 'flex', 'flex-direction': 'column', gap: '3vh', 'align-items': 'center' } },
        h('p', { class: 'headline', text: 'Answer the prompts on your phone!' }),
        h('span', { class: 'timer', 'data-timer': '' }),
        h('div', { class: 'progress-row' },
          s.players.map((p) => nameChip(p, done.get(p.id) ? ' ✓' : ' …'))
        ),
        h('p', { class: 'subline', text: s.final ? 'Everyone gets the same prompt this time.' : 'Each prompt goes to two players. Be funnier than your rival.' })
      );
    },

    voting(s) {
      const m = s.matchup;
      const cards = m.options.map((o) => h('div', { class: 'card answer' }, h('div', { text: o.text })));
      return h('div', { style: { display: 'contents' } },
        h('div', { class: 'muted', text: s.final ? 'Vote for your favorite!' : `Matchup ${m.index + 1} of ${m.count}` }),
        promptCard(m),
        layoutAnswers(cards, s.final),
        h('div', { style: { display: 'flex', gap: '1em', 'align-items': 'center' } },
          h('span', { class: 'timer', 'data-timer': '' }),
          h('span', { class: 'votes-in', text: `${m.votesIn} / ${m.votersTotal} votes in — vote on your phone!` })
        )
      );
    },

    reveal(s) {
      const m = s.matchup;
      const r = m.result;
      const cards = r.entries.map((e) =>
        h('div', { class: `card answer ${r.forfeit || r.totalVotes === 0 ? '' : e.winner ? 'winner' : 'loser'}` },
          e.bonus > 0 && h('div', { class: 'stamp', text: 'ZINGER!' }),
          h('div', { text: e.text }),
          h('div', { class: 'who' },
            h('span', { class: 'chip', style: { '--c': e.color }, text: e.name }),
            h('span', { class: 'pts', text: `+${fmt(e.points + e.bonus)}` })
          ),
          !r.forfeit && h('div', { class: 'muted', style: { color: '#6b5a8c' }, text: `${e.votes} vote${e.votes === 1 ? '' : 's'}${e.bonus ? ` · +${fmt(e.bonus)} sweep bonus` : ''}` }),
          !r.forfeit && e.voters.length > 0 && h('div', { class: 'voters' }, e.voters.map((v) => h('span', { class: 'chip', style: { '--c': v.color }, text: v.name })))
        )
      );
      let caption = '';
      if (r.forfeit) caption = `${r.missing.join(' & ')} didn’t answer — ${r.entries[0].name} wins by default!`;
      else if (r.sweep) caption = `${r.sweep} took every single vote!`;
      else if (r.totalVotes === 0) caption = 'Nobody voted. Tough crowd.';
      return h('div', { style: { display: 'contents' } },
        promptCard(m),
        layoutAnswers(cards, s.final),
        caption && h('p', { class: 'subline', text: caption })
      );
    },

    scores(s) {
      return h('div', { style: { display: 'contents' } },
        h('p', { class: 'headline', text: `Scores after round ${s.round}` }),
        board(s.standings),
        h('p', { class: 'subline', text: s.round + 1 === s.rounds ? 'Last place gets to write the final prompt…' : `Round ${s.round + 1} coming up…` })
      );
    },

    end(s) {
      const [winner] = s.standings;
      const tied = s.standings.filter((p) => p.score === winner?.score);
      return h('div', { style: { display: 'contents' } },
        h('div', { class: 'crown', text: '👑' }),
        h('p', { class: 'headline', text: tied.length > 1 ? `${tied.map((p) => p.name).join(' & ')} tie!` : `${winner?.name ?? 'Nobody'} wins!` }),
        board(s.standings),
        h('div', { class: 'end-actions' },
          h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
          h('button', {
            class: 'btn ghost', text: 'New room',
            onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); }
          })
        )
      );
    }
  };

  function promptCard(m) {
    return h('div', { class: 'card prompt-card' },
      h('div', { text: m.prompt }),
      m.author && h('div', { class: 'prompt-author', text: `✍️ by ${m.author}` }));
  }

  function layoutAnswers(cards, final) {
    if (!final && cards.length === 2) {
      return h('div', { class: 'versus stagger' }, cards[0], h('div', { class: 'vs', text: 'VS' }), cards[1]);
    }
    return h('div', { class: 'answers-grid stagger' }, cards);
  }

  function board(standings) {
    const max = Math.max(1, ...standings.map((p) => p.score));
    return h('div', { class: 'board stagger' },
      standings.map((p, i) =>
        h('div', { class: 'board-row', style: { '--c': p.color } },
          h('span', { text: `${i + 1}.` }),
          h('span', { class: 'name', text: p.name }),
          h('div', null, h('div', { class: 'bar', style: { width: `${(p.score / max) * 100}%` } })),
          h('span', { class: 'score', text: fmt(p.score) })
        )
      )
    );
  }

  function render(s) {
    const key = [s.code, s.phase, s.round, s.matchup?.index ?? ''].join(':');
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    const screen = (screens[s.phase] || (() => h('div')))(s);
    const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}` }, screen);
    lastKey = key;
    app.replaceChildren(top(s), wrap);
    Timer.set(s.remaining);
  }
})();
