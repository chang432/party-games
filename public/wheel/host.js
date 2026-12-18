/* Wheel of Truth or Dare — big-screen host view. The wheel lives here. */
(() => {
  const socket = io();
  const app = $('#app');
  const SESSION_KEY = 'wheel-host';
  let state = null;
  let lastKey = null;
  let qrImg = null;
  const spin = () => socket.emit('game:action', { type: 'spin' });
  const wheel = TodWheel.createWheel({ onHubClick: spin, onStop: () => state && render(state) });
  connectionBanner(socket);

  const create = () =>
    socket.emit('host:create', { game: 'wheel' }, (res) => {
      if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
      else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
    });

  socket.on('connect', () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
    if (saved) {
      socket.emit('host:resume', { ...saved, game: 'wheel' }, (res) => {
        if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
      });
    } else create();
  });

  socket.on('state', (s) => { state = s; render(s); });

  const joinHost = () => `${location.host}/play`;
  function qrFor(code) {
    if (!qrImg || qrImg.dataset.code !== code) {
      qrImg = h('img', { src: `/api/qr/${code}`, alt: `QR code to join room ${code}` });
      qrImg.dataset.code = code;
    }
    return qrImg;
  }

  const chip = (p) => h('span', { class: `chip${p?.connected === false ? ' off' : ''}`, style: { '--c': p?.color ?? '#999' } }, p?.name ?? '???');
  const kindLabel = (kind) => (kind === 'truth' ? 'Truth' : 'Dare');

  function top(s) {
    return h('header', { class: 'host-top' },
      h('h1', { class: 'logo small wh-logo', text: 'Wheel of Truth or Dare' }),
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
          h('div', { class: 'muted', text: `Everyone writes ${s.truthsEach} truths and ${s.daresEach} dares. The ★ player can also start from their phone.` })
        )
      )
    );
  }

  function writing(s) {
    const writers = s.players.filter((p) => p.writing);
    const waitingOn = writers.filter((p) => !p.submitted);
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '✍️' }),
      h('p', { class: 'headline', text: `Write ${s.truthsEach} truths and ${s.daresEach} dares` }),
      h('p', { class: 'subline', text: 'On your phone. Take your time, they all go on the wheel.' }),
      h('div', { class: 'progress-row stagger' },
        writers.map((p) => h('span', { class: `chip wh-writer${p.submitted ? ' done' : ''}${p.connected ? '' : ' off'}`, style: { '--c': p.color } },
          p.name, p.submitted ? ' ✓' : ' …'))),
      h('div', { class: 'muted', text: `${s.submittedCount} of ${writers.length} done` }),
      waitingOn.length > 0 && s.submittedCount >= s.minPlayers && h('button', {
        class: 'btn ghost', text: `Start the wheel without ${waitingOn.map((p) => p.name).join(', ')}`,
        onclick: () => socket.emit('game:action', { type: 'startWheel' })
      })
    );
  }

  function stage(s) {
    const byId = new Map(s.players.map((p) => [p.id, p]));
    const spinner = byId.get(s.spinnerId);
    const showResult = s.phase === 'result' && s.chosen && !wheel.spinning;
    let side;
    if (s.phase === 'turn') {
      side = [
        h('div', { class: 'step', text: 'Your turn' }),
        h('p', { class: 'headline wh-turn' }, chip(spinner)),
        h('p', { class: 'subline', text: 'Spin from your phone, or tap the wheel.' }),
        h('button', { class: 'btn hot wh-spin-btn', text: '🎡 Spin!', onclick: spin })
      ];
    } else if (!showResult) {
      side = [
        h('div', { class: 'step', text: 'Spinning…' }),
        h('p', { class: 'headline wh-turn' }, chip(spinner)),
        h('p', { class: 'subline', text: 'Truth or dare?' })
      ];
    } else {
      side = [
        h('div', { class: 'step', text: 'For' }),
        h('p', { class: 'headline wh-turn' }, chip(spinner)),
        h('p', { class: 'subline', text: s.chosen.kind === 'truth' ? 'Answer honestly!' : 'Go on, do it!' }),
        h('button', { class: 'btn', text: 'Next player →', onclick: () => socket.emit('game:action', { type: 'next' }) })
      ];
    }
    const counts = { truth: 0, dare: 0 };
    for (const e of s.wheel) if (e.id !== s.chosen?.id) counts[e.kind] += 1;
    return h('div', { class: 'wh-stage' },
      h('div', { class: 'wh-wheel-wrap' },
        wheel.canvas,
        showResult && h('div', { class: `wh-result ${s.chosen.kind}` },
          h('div', { class: 'wh-result-kind', text: kindLabel(s.chosen.kind) }),
          h('div', { class: 'wh-result-text', text: s.chosen.text }))
      ),
      h('aside', { class: 'wh-side' },
        side,
        h('div', { class: 'wh-left' },
          h('span', { class: 'wh-pill truth', text: `${counts.truth} truth${counts.truth === 1 ? '' : 's'}` }),
          h('span', { class: 'wh-pill dare', text: `${counts.dare} dare${counts.dare === 1 ? '' : 's'}` }),
          h('span', { class: 'muted', text: 'left on the wheel' }))
      )
    );
  }

  function end(s) {
    return h('div', { style: { display: 'contents' } },
      h('div', { class: 'crown', text: '🎉' }),
      h('p', { class: 'headline', text: 'The wheel is empty!' }),
      h('p', { class: 'subline', text: `${s.done} truths and dares later… who had the best one?` }),
      h('div', { class: 'end-actions' },
        h('button', { class: 'btn', text: 'Play again', onclick: () => socket.emit('game:again') }),
        h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
        h('a', { class: 'btn ghost', href: '/', text: 'All games' })
      )
    );
  }

  const screens = { lobby, writing, turn: stage, spinning: stage, result: stage, end };

  function render(s) {
    if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
    const isStage = screens[s.phase] === stage;
    if (isStage) {
      wheel.set(s.wheel, { highlight: s.phase === 'result' ? s.chosen?.id : null, active: s.phase === 'turn' });
      if (s.phase === 'spinning' && s.spin) wheel.spinTo(s.spin, Math.max(0, s.spin.duration - (s.remaining ?? 0)));
      if (s.phase === 'result' && s.spin) wheel.settle(s.spin);
    }
    const key = [s.code, s.phase, isStage ? 'stage' : '', s.phase === 'result' && !wheel.spinning ? 'shown' : ''].join(':');
    const wrap = h('main', { class: `screen${key !== lastKey && !isStage ? ' enter' : ''}${isStage ? ' wh-screen' : ''}` },
      (screens[s.phase] || (() => h('div')))(s));
    lastKey = key;
    app.replaceChildren(top(s), wrap);
    if (isStage) wheel.fit();
    Timer.set(null);
  }
})();
