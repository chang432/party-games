/* First and Last — big-screen host view. The prompts themselves only appear on the reader's phone. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'firstlast-host';
  let lastKey = null;
  let qrImg = null;
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'firstlast' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'firstlast' }, (res) => {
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

  const chip = (p) => h('span', { class: `chip${p?.connected === false ? ' off' : ''}`, style: { '--c': p?.color ?? '#999' } }, p?.name ?? '???');

  function top(s) {
    return h('header', { class: 'host-top' },
      h('h1', { class: 'logo small fl-logo', text: 'First and Last' }),
      s.phase === 'reading' && h('div', { class: 'muted', text: `Prompt ${s.number} of ${s.total}` }),
      s.phase !== 'lobby' && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
    );
  }

  // ---------- screens ----------

  function lobby(s) {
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
            class: 'btn', disabled: need > 0, onclick: () => socket.emit('game:start'),
            text: need > 0 ? `Need ${need} more player${need === 1 ? '' : 's'}` : 'Everybody’s in — start!'
          }),
          h('div', { class: 'muted', text: 'Everyone fills in one “first person to…” and one “last person to…”. The ★ player can also start from their phone.' })
        )
      )
    );
  }

  function writing(s) {
    const writers = s.players.filter((p) => p.writing);
    const waitingOn = writers.filter((p) => !p.submitted);
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '✍️' }),
      h('p', { class: 'headline', text: 'Fill in the blanks on your phone' }),
      h('div', { class: 'fl-examples' },
        h('div', { class: 'fl-example first' }, 'First person to ', h('span', { class: 'fl-blank' }), ' gets to give out a drink'),
        h('div', { class: 'fl-example last' }, 'Last person to ', h('span', { class: 'fl-blank' }), ' has to take a drink')),
      h('div', { class: 'progress-row stagger' },
        writers.map((p) => h('span', { class: `chip fl-writer${p.submitted ? ' done' : ''}${p.connected ? '' : ' off'}`, style: { '--c': p.color } },
          p.name, p.submitted ? ' ✓' : ' …'))),
      h('div', { class: 'muted', text: `${s.submittedCount} of ${writers.length} done` }),
      waitingOn.length > 0 && s.submittedCount >= s.minPlayers && h('button', {
        class: 'btn ghost', text: `Start without ${waitingOn.map((p) => p.name).join(', ')}`,
        onclick: () => socket.emit('game:action', { type: 'startReading' })
      })
    );
  }

  function reading(s) {
    const reader = s.players.find((p) => p.id === s.readerId);
    return h('div', { style: { display: 'contents' } },
      h('div', { class: `fl-kind-badge ${s.kind}`, text: s.kind === 'first' ? 'First' : 'Last' }),
      h('p', { class: 'headline' }, chip(reader), ' has the prompt'),
      h('p', { class: 'subline', text: s.kind === 'first' ? 'Listen up: the first one to do it hands out a drink.' : 'Listen up: whoever is last takes a drink.' }),
      h('div', { class: 'fl-progress' }, h('span', { style: { width: `${((s.number - 1) / Math.max(1, s.total)) * 100}%` } })),
      h('div', { class: 'muted', text: `${s.total - s.number} more after this one` }),
      h('button', { class: 'btn ghost', text: 'Next prompt →', onclick: () => socket.emit('game:action', { type: 'next' }) })
    );
  }

  function end(s) {
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '🎉' }),
      h('p', { class: 'headline', text: 'That’s every prompt!' }),
      h('p', { class: 'subline', text: `${s.total} firsts and lasts later… go get some water.` }),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' })
      )
    );
  }

  const screens = { lobby, writing, reading, end };

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    const key = [s.code, s.phase, s.number].join(':');
    const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}` }, (screens[s.phase] || (() => h('div')))(s));
    lastKey = key;
    app.replaceChildren(top(s), wrap);
    Timer.set(null);
  }
})();
