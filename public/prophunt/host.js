/* Prop Hunt — big-screen host view: a slowly orbiting 3D overview of the map showing the hunters
   and every shot. Props (and the furniture they hide among) are never drawn here: everyone can
   see the TV, so it mustn't give anyone away. Blood shows where a hunter scored a hit. */
import { THREE, createWorld, createRenderer, fit, makeHunter, makeLabel, Effects } from './scene.js';

const World = window.PropWorld;
const { PROP_BY_ID } = World;
const socket = io();
const app = $('#app');
const SESSION_KEY = 'prophunt-host';
let state = null;
let lastKey = null;
let qrImg = null;
let gfx = null;
let loopOn = false;
const hunters = new Map(); // id → { model, x, y, z, tx, ty, tz, yaw, pitch }
const feed = [];
let layout = null;
socket.on('layout', (m) => {
  layout = World.unpackLayout(m);
  gfx?.world.setLayout(layout); // the TV shows no props, but its bunnies dodge the furniture
});
connectionBanner(socket);

const create = () =>
  socket.emit('host:create', { game: 'prophunt' }, (res) => {
    if (res?.ok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: res.code, hostToken: res.hostToken }));
    else app.replaceChildren(h('p', { class: 'headline', text: res?.error || 'Could not create a room.' }));
  });

socket.on('connect', () => {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch {}
  if (saved) {
    socket.emit('host:resume', { ...saved, game: 'prophunt' }, (res) => {
      if (!res?.ok) { sessionStorage.removeItem(SESSION_KEY); create(); }
    });
  } else create();
});

socket.on('state', (s) => { state = s; render(s); });

const nameOf = (id) => state?.players.find((p) => p.id === id)?.name ?? '?';
const colorOf = (id) => state?.players.find((p) => p.id === id)?.color ?? '#fff';

socket.on('snap', (m) => {
  if (!gfx) return;
  const seen = new Set();
  for (const [id, x, y, z, yaw, pitch] of m.p) {
    seen.add(id);
    let o = hunters.get(id);
    if (!o) {
      const model = makeHunter(colorOf(id));
      const label = makeLabel(nameOf(id), '#fff', 'rgba(214,58,58,0.85)');
      label.position.y = 2.3;
      label.scale.multiplyScalar(1.8);
      model.add(label);
      gfx.world.scene.add(model);
      o = { model, x, y, z };
      hunters.set(id, o);
    }
    Object.assign(o, { tx: x, ty: y, tz: z, yaw, pitch });
  }
  for (const [id, o] of hunters) if (!seen.has(id)) { gfx.world.scene.remove(o.model); hunters.delete(id); }
});

function addFeed(text) {
  feed.unshift({ text, at: Date.now() });
  feed.length = Math.min(feed.length, 6);
  renderFeed();
}
function renderFeed() {
  const el = $('#ph-feed');
  if (el) el.replaceChildren(...feed.map((f) => h('div', { class: 'tk-feed-row', text: f.text })));
}

socket.on('shot', (s) => {
  if (!gfx) return;
  gfx.effects.tracer(s.from, s.to);
  // Blood and wall dust only: a splinter in mid-air would show where furniture is.
  if (s.kind === 'blood' || s.kind === 'wall') gfx.effects.hit(s);
  if (s.killed) addFeed(`🎯 ${nameOf(s.by)} found ${nameOf(s.victim)}!`);
  else if (s.kind === 'blood') addFeed(`🩸 ${nameOf(s.by)} hit someone!`);
});

const joinHost = () => `${location.host}/play`;
function qrFor(code) {
  if (!qrImg || qrImg.dataset.code !== code) {
    qrImg = h('img', { src: `/api/qr/${code}`, alt: `QR code to join room ${code}` });
    qrImg.dataset.code = code;
  }
  return qrImg;
}
const hearts = (hp, max) => '❤️'.repeat(Math.max(0, hp)) + '🤍'.repeat(Math.max(0, max - hp));

// ---------- 3D ----------

function ensureGfx() {
  if (gfx) return gfx;
  const canvas = h('canvas', { class: 'ph-tv-view' });
  const renderer = createRenderer(canvas, { shadows: true, maxPixelRatio: 1.5 });
  const world = createWorld({ shadows: true, shadowSize: 2048, furniture: false });
  if (layout) world.setLayout(layout);
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 200);
  const effects = new Effects(world.scene);
  gfx = { canvas, renderer, world, camera, effects };
  return gfx;
}

let lastT = performance.now();
function loop() {
  if (!state || !['countdown', 'hide', 'hunt'].includes(state.phase) || !gfx?.canvas.isConnected) { loopOn = false; return; }
  const now = performance.now();
  const dt = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;
  const { renderer, camera, world, effects } = gfx;
  fit(renderer, camera);
  const a = now / 1000 * 0.06;
  camera.position.set(37 + Math.cos(a) * 44, 40, 30 + Math.sin(a) * 38);
  camera.lookAt(37, 0.5, 30);
  const k = 1 - Math.exp(-dt * 12);
  for (const o of hunters.values()) {
    o.x += (o.tx - o.x) * k; o.y += (o.ty - o.y) * k; o.z += (o.tz - o.z) * k;
    o.model.position.set(o.x, o.y, o.z);
    o.model.rotation.y = o.yaw;
    o.model.userData.arms.rotation.x = o.pitch * 0.8;
  }
  effects.update(dt);
  world.update(dt);
  renderer.render(world.scene, camera);
  requestAnimationFrame(loop);
}

// ---------- screens ----------

function top(s) {
  const live = ['countdown', 'hide', 'hunt'].includes(s.phase);
  const left = s.players.filter((p) => p.role === 'prop' && p.alive).length;
  return h('header', { class: 'host-top' },
    h('h1', { class: 'logo small ph-logo', text: 'Prop Hunt' }),
    live && h('div', { class: 'tk-tv-status' },
      h('span', { class: 'ph-tv-left', text: `🎭 ${left} hidden` }),
      h('span', { class: 'timer', 'data-timer': '' })),
    s.phase !== 'lobby' && h('div', { class: 'code-pill', text: `${joinHost()}  ·  ${s.code}` })
  );
}

function lobby(s) {
  const slots = [];
  for (let i = 0; i < s.maxPlayers; i++) {
    const p = s.players[i];
    slots.push(p
      ? h('div', { class: `slot filled${p.connected ? '' : ' off'}`, style: { '--c': p.color } }, p.vip ? '★ ' : '', p.name)
      : h('div', { class: 'slot', text: 'waiting…' }));
  }
  const count = s.players.filter((p) => p.connected).length;
  const choice = (label, key, options) => h('div', { class: 'sk-rounds' },
    h('span', { class: 'muted', text: label }),
    options.map((n) => h('button', {
      class: `btn ${n === s.settings[key] ? '' : 'ghost'} sk-round-btn`, text: n >= 60 ? `${n / 60}m` : `${n}s`,
      onclick: () => socket.emit('game:settings', { [key]: n })
    })));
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
        choice('Hiding time:', 'hide', s.hideOptions),
        choice('Hunt length:', 'hunt', s.huntOptions),
        h('button', { class: 'btn', disabled: count < s.minPlayers, onclick: () => socket.emit('game:start'), text: count < s.minPlayers ? `Need ${s.minPlayers - count} more player${s.minPlayers - count === 1 ? '' : 's'}` : 'Start Prop Hunt!' }),
        h('a', { class: 'btn ghost', href: '/prophunt/explore', target: '_blank', rel: 'noopener', text: '🗺️ Explore the map' }),
        h('div', { class: 'muted', text: `Half the room hides as furniture, the other half hunts with ${s.rules.ammo} bullets each. The furniture moves around every round. Props stay hidden on this screen.` })
      )
    )
  );
}

function stage(s) {
  const g = ensureGfx();
  const hunterList = s.players.filter((p) => p.role === 'hunter');
  const props = s.players.filter((p) => p.role === 'prop');
  const overlay = s.phase === 'countdown'
    ? h('div', { class: 'tk-tv-overlay' },
      h('div', { class: 'tk-reveal-emoji', text: '🔫 vs 🪑' }),
      h('p', { class: 'headline', text: `Hunters: ${hunterList.map((p) => p.name).join(', ')}` }),
      h('p', { class: 'subline', text: `Everyone else is a prop. Hide among the furniture! You have ${s.settings.hide} seconds.` }),
      h('div', { class: 'tk-reveal-count', 'data-countdown': '' }))
    : s.phase === 'hide'
      ? h('div', { class: 'tk-tv-overlay ph-tv-hiding' },
        h('div', { class: 'tk-reveal-emoji', text: '🙈' }),
        h('p', { class: 'headline', text: 'Props are hiding…' }),
        h('p', { class: 'subline', text: 'Hunters, keep your eyes on your blindfold!' }),
        h('div', { class: 'tk-reveal-count', 'data-countdown': '' }))
      : null;
  return h('div', { class: 'tk-tv-stage' },
    h('div', { class: 'ph-tv-wrap' }, g.canvas, overlay),
    h('aside', { class: 'tk-tv-side' },
      h('div', { class: `tk-spotted${s.phase === 'hunt' ? ' on' : ''}`, text: s.phase === 'hunt' ? '🔫 The hunt is on!' : '🙈 Hunters blindfolded' }),
      h('div', { class: 'step', text: 'Hunters · ammo · finds' }),
      hunterList.map((p) => h('div', { class: `tk-tv-row turkey${p.connected ? '' : ' off'}` },
        h('span', { text: `🔫 ${p.name}` }),
        h('span', { class: 'tk-tv-turkey-stats', text: `${p.ammo ?? 0} · ${'🎯'.repeat(p.kills) || '–'}` }))),
      h('div', { class: 'step', text: 'Props' }),
      props.map((p) => h('div', { class: `tk-tv-row${p.alive ? '' : ' down'}${p.connected ? '' : ' off'}` },
        h('span', { text: `🎭 ${p.name}` }),
        h('span', { class: 'tk-tv-turkey-stats', text: p.alive ? hearts(p.hp, p.maxHp) : p.fled ? 'left' : '💀 found' }))),
      h('div', { id: 'ph-feed', class: 'tk-feed' }))
  );
}

function end(s) {
  const r = s.result || {};
  const sorted = [...s.players].sort((a, b) => b.score - a.score);
  const props = s.players.filter((p) => p.role === 'prop');
  return h('div', { style: { display: 'contents' } },
    h('div', { class: 'crown', text: r.winner === 'hunters' ? '🎯' : '🎭' }),
    h('p', { class: 'headline', text: r.winner === 'hunters' ? 'The hunters found everyone!'
      : r.winner === 'props' ? (r.reason === 'ammo' ? 'Out of ammo! The props win!' : 'The props survived!') : 'Everyone left' }),
    h('div', { class: 'ph-reveal-row' }, props.map((p) => {
      const prop = PROP_BY_ID[p.prop];
      return h('div', { class: `ph-reveal-card${p.alive ? '' : ' found'}`, style: { '--c': p.color } },
        h('div', { class: 'ph-reveal-emoji', text: prop?.emoji ?? '🎭' }),
        h('b', { text: p.name }),
        h('span', { class: 'muted', text: `${prop?.name ?? '?'} · ${p.alive ? 'survived' : 'found'}` }));
    })),
    h('div', { class: 'board stagger' },
      sorted.map((p, i) => {
        const max = Math.max(1, sorted[0]?.score ?? 1);
        return h('div', { class: 'board-row', style: { '--c': p.color } },
          h('span', { text: `${i + 1}.` }), h('span', { class: 'name', text: `${p.name} ${p.role === 'hunter' ? '🔫' : PROP_BY_ID[p.prop]?.emoji ?? '🎭'}` }),
          h('div', null, h('div', { class: 'bar', style: { width: `${(p.score / max) * 100}%` } })),
          h('span', { class: 'score', text: fmt(p.score) }));
      })),
    h('div', { class: 'end-actions' },
      h('button', { class: 'btn', text: 'Play again (swap sides)', onclick: () => socket.emit('game:again') }),
      h('button', { class: 'btn ghost', text: 'New room', onclick: () => { sessionStorage.removeItem(SESSION_KEY); location.reload(); } }),
      h('a', { class: 'btn ghost', href: '/', text: 'All games' }))
  );
}

const screens = { lobby, countdown: stage, hide: stage, hunt: stage, end };

setInterval(() => {
  const el = $('[data-countdown]');
  if (el && Timer.deadline) el.textContent = Math.max(1, Math.ceil((Timer.deadline - Date.now()) / 1000));
}, 100);

function render(s) {
  if (!screens[s.phase] && reloadForUnknownPhase(s.phase)) return;
  const isStage = screens[s.phase] === stage;
  const key = `${s.code}:${isStage ? 'map' : s.phase}`;
  if (key !== lastKey && s.phase === 'countdown') {
    feed.length = 0;
    for (const o of hunters.values()) gfx?.world.scene.remove(o.model);
    hunters.clear();
  }
  const wrap = h('main', { class: `screen${key !== lastKey ? ' enter' : ''}${isStage ? ' tk-tv-screen' : ''}` },
    (screens[s.phase] || (() => h('div')))(s));
  lastKey = key;
  app.replaceChildren(top(s), wrap);
  renderFeed();
  Timer.set(s.remaining);
  if (isStage && !loopOn) { loopOn = true; lastT = performance.now(); requestAnimationFrame(loop); }
}
