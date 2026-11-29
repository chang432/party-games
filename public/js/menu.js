/* Games menu. To add a game: put it in public/<slug>/ and add an entry here. */
(() => {
  const GAMES = [
    {
      slug: 'zinger',
      name: 'Zinger!',
      tagline: 'Answer silly prompts, go head-to-head, and let the room vote for the funniest comeback.',
      players: '3–12 players',
      length: '15–25 min',
      color: '#ffb627',
      emoji: '⚡'
    },
    {
      slug: 'undercover',
      name: 'Undercover',
      tagline: 'Everyone shares a secret word except one player. Give one-word clues and vote out the odd one out.',
      players: '3–12 players',
      length: '5–15 min',
      color: '#4cc9f0',
      emoji: '🕵️'
    },
    {
      slug: 'sketchy',
      name: 'Sketchy',
      tagline: 'One player draws a secret word on their phone, live on the big screen. Everyone else races to guess it.',
      players: '2–12 players',
      length: '10–25 min',
      color: '#3ddc97',
      emoji: '🎨'
    },
    {
      slug: 'soccer',
      name: 'Turn-Based Soccer',
      tagline: 'Two teams of pucks and a ball. Everyone aims on their phone, then all the moves play out at once. First to 3 goals.',
      players: '2–12 players',
      length: '10–20 min',
      color: '#7bf1a8',
      emoji: '⚽'
    },
    {
      slug: 'golf',
      name: 'Mini Golf',
      tagline: 'Five holes of walls, bumpers and sand. Aim and putt from your phone, knock other balls away, and finish with the fewest strokes.',
      players: '1–12 players',
      length: '10–25 min',
      color: '#f9f871',
      emoji: '⛳'
    },
    {
      slug: 'pong',
      name: 'Beer Pong',
      tagline: 'Red vs Blue, one waste basket, and a ticking clock. Pull back and throw on your phone, and read the wind, because it changes every throw.',
      players: '2–12 players',
      length: '2–5 min',
      color: '#ff8fab',
      emoji: '🏓'
    },
    {
      slug: 'turkey',
      name: 'Turkey Hunt',
      tagline: 'A pixelated first-person chase round a farm maze. Pilgrims hunt two very fast turkeys that can jump and boost, and the turkeys have to survive the clock.',
      players: '2–14 players',
      length: '2–5 min',
      color: '#f08a24',
      emoji: '🦃'
    },
    {
      slug: 'prophunt',
      name: 'Prop Hunt',
      tagline: '3D hide-and-seek. Props disguise themselves as furniture and turn into whatever they point at. Hunters get limited ammo, and only real players bleed.',
      players: '2–12 players',
      length: '3–6 min',
      color: '#5dd6c0',
      emoji: '🪑'
    }
  ];

  const grid = $('#games');
  grid.append(
    ...GAMES.map((g) =>
      h('article', { class: 'game-card card', style: { '--c': g.color } },
        h('div', { class: 'game-art', 'aria-hidden': 'true', text: g.emoji }),
        h('h2', { text: g.name }),
        h('p', { text: g.tagline }),
        h('div', { class: 'game-meta' },
          h('span', { class: 'chip', text: g.players }),
          h('span', { class: 'chip', text: g.length })
        ),
        h('div', { class: 'game-actions' },
          h('a', { class: 'btn', href: `/${g.slug}/host`, text: 'Host a game' }),
          h('a', { class: 'btn ghost', href: `/${g.slug}`, text: 'How to play' })
        )
      )
    ),
    h('article', { class: 'game-card coming-soon' },
      h('div', { class: 'game-art', 'aria-hidden': 'true', text: '🎲' }),
      h('h2', { text: 'More games coming soon' }),
      h('p', { class: 'muted', text: 'New party games will show up here.' })
    )
  );

  // Room codes are 4 letters; /play sends them to the right game.
  const input = $('#quick-code');
  input.addEventListener('input', () => { input.value = input.value.toUpperCase().replace(/[^A-Z]/g, ''); });
  $('#join-quick').addEventListener('submit', (e) => {
    e.preventDefault();
    if (input.value.length !== 4) {
      input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
      return input.focus();
    }
    location.href = `/play?code=${input.value}`; // the server sends it to the right game
  });

  // /play redirects here when a code doesn't match any room.
  const missing = new URLSearchParams(location.search).get('missing');
  if (missing) {
    input.value = missing.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    $('#join-quick').append(h('div', { class: 'error', text: `No room with code ${input.value}. Check the code on the big screen.` }));
    history.replaceState(null, '', '/');
  }
  if (location.hash === '#join') input.focus();
})();
