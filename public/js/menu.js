/* Games menu. To add a game: put it in public/<slug>/ and add an entry here. */
(() => {
  const GAMES = [
    {
      slug: 'sketchy',
      name: 'Sketchy',
      tagline: 'Everyone writes 2 things to draw. Then take turns drawing one on your phone, live on the big screen, while everyone else races to guess it.',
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
      slug: 'pong',
      name: 'Beer Pong',
      tagline: 'Red vs Blue, one waste basket, and a ticking clock. Pull back and throw on your phone, and read the wind, because it changes every throw.',
      players: '2–12 players',
      length: '2–5 min',
      color: '#ff8fab',
      emoji: '🏓'
    },
    {
      slug: 'wheel',
      name: 'Wheel of Truth or Dare',
      tagline: 'Everyone writes 2 truths and 2 dares, and they all go on one big wheel. Take turns spinning: whatever it lands on is yours, then it comes off the wheel.',
      players: '2–12 players',
      length: '15–40 min',
      color: '#c77dff',
      emoji: '🎡'
    },
    {
      slug: 'firstlast',
      name: 'First and Last',
      tagline: 'Everyone writes a “first person to ___ gives out a drink” and a “last person to ___ takes a drink”. They go round one phone at a time: read it out, race, tap Next.',
      players: '2–12 players',
      length: '10–30 min',
      color: '#ffb627',
      emoji: '🍻'
    },
    {
      slug: 'flipcup',
      name: 'Flip Cup',
      tagline: 'Red vs Blue relay. Flick up on your phone to flip the cup face down, 3 times, then tag your next teammate. Same spot, same wind. First team through wins.',
      players: '2–12 players',
      length: '3–10 min',
      color: '#ff4d55',
      emoji: '🥤'
    },
    {
      slug: 'bowfight',
      name: 'Bow Fight',
      tagline: 'Red vs Blue archers with a mountain in between. Each turn, walk or line up a shot on your phone (your team sees your arc), then every arrow flies at once. Last team standing wins.',
      players: '2–12 players',
      length: '10–20 min',
      color: '#ffb627',
      emoji: '🏹'
    },
    {
      slug: 'ctf',
      name: 'Capture The Flag',
      tagline: 'Red vs Blue, top down. Draw your path on your phone, then everyone moves at once. Get tagged on their side and you’re in jail. Bring their flag home to win.',
      players: '2–12 players',
      length: '10–20 min',
      color: '#7bf1a8',
      emoji: '🚩'
    },
    {
      slug: 'pingpong',
      name: 'Ping Pong',
      tagline: '1 v 1 table tennis, live. Hold your phone like a paddle and swing it when the ball reaches you. Timing aims it, swing speed powers it. Alone? Play the CPU.',
      players: '1–2 players',
      length: '3–8 min',
      color: '#4cc9f0',
      emoji: '🏓'
    },
    {
      slug: 'skeeball',
      name: 'Skee-Ball',
      tagline: 'One arcade lane on the TV and everyone rolling at once. Swing your phone underhand like a bowling ball. 9 balls each: land the 50s, chase the 100s.',
      players: '1–12 players',
      length: '2–4 min',
      color: '#ffd23f',
      emoji: '🎳'
    },
    {
      slug: 'fishing',
      name: 'Fishing',
      tagline: 'Everyone drops a hook into the same sea at once and steers it down. Dodge the small fry and go deep: the smaller the fish and the deeper it swims, the rarer it is, all the way to Godlike.',
      players: '1–12 players',
      length: '3–6 min',
      color: '#36c2ee',
      emoji: '🎣'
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
