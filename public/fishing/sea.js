/* Fishing — the shared rules: the sea, its fish, and how hooks sink, steer and reel.
   Used by the server (require) to run each round, and by the TV and phones (window.FishSea)
   to draw it. A round's fish all come from one seed, and where a fish is depends only on the
   seed and the time, so the server only has to send the hooks and what they caught. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FishSea = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  // Sea units: the sea is W wide and DEPTH deep, the surface is y = 0 and y grows downward.
  // 10 units = 1 metre on the depth readouts.
  const W = 720;
  const DEPTH = 3600; // 360 m. Every rarity zone and hazard depth is a fraction of this, so they all stretch with it
  const MARGIN = 90; // fish swim this far past each side before wrapping around
  const SPAN = W + MARGIN * 2;
  const FIRST_FISH = 170; // the top of the water is clear
  const LAST_FISH = DEPTH - 70;

  const CAST_S = 4; // everyone lines up their drop at the surface, then all hooks fall at once
  const SINK_V = 120; // units/s down
  const REEL_V = 500; // units/s up, once something bites (or the hook touches the bottom)
  const STEER_V = 250; // units/s sideways, while a button is held
  const HOOK_R = 8;
  const HOOK_EDGE = 14; // hooks stay this far inside the sea
  const ROUND_MAX_S = 55; // a safety net (a full dive to the floor and back is ~37 s): no round's fishing lasts longer than this
  const SUBSTEP = 1 / 80; // collision checks per second of sea time
  const STING_S = 1; // a jellyfish sting freezes the hook this long
  const CHEST_POINTS = 10; // the treasure chest on the sea floor
  const SPARED_S = 1.5; // after a shield blocks a shark, that shark can't bite this hook again for this long

  // Things in the sea that aren't fish. A shark bites through the line: the hook and everything
  // on it are gone. A jellyfish stings: the hook freezes (no sinking, reeling or steering) for
  // STING_S, and each jellyfish only stings a given hook once. A starfish gives the first hook
  // that touches it a shield (then it's gone for everyone): the shield takes one hit, either the
  // next fish bite on the way down (the fish is caught but the hook keeps sinking) or a shark
  // at any time (the line holds). A hook carries one shield at most; it passes over starfish
  // while it has one, leaving them for someone else. Each sea also has one treasure chest sitting
  // on the floor: the first hook to touch it grabs it (+CHEST_POINTS) and reels up. It rides the
  // line like a fish, so a shark that snaps the line takes the treasure too.
  const CHEST = { len: 40, h: 30 };
  const CRITTERS = {
    shark: { len: 110, h: 40, speed: [90, 150], first: 0.22, gap: [420, 560] }, // first: the shallowest, as a fraction of DEPTH
    jelly: { len: 30, h: 36, speed: [12, 30], first: 0.11, gap: [150, 230], bob: 12 },
    star: { len: 26, h: 26, speed: [6, 14], first: 0.15, gap: [900, 1500], bob: 6 }
  };

  // Rarer fish are smaller, faster, worth more and live deeper. `from` is the shallowest depth
  // (as a fraction of the sea) where each kind can turn up; `odds` makes the top kinds scarcer still.
  const TIERS = [
    // Useless: the biggest, slowest fish in the sea. Worth nothing, but it still bites and ends your dive.
    { key: 'useless', name: 'Useless', color: '#8f8466', points: 0, len: 112, speed: 55, from: 0, odds: 2.2 },
    { key: 'basic', name: 'Basic', color: '#a9b8c9', points: 2, len: 88, speed: 72, from: 0 },
    { key: 'common', name: 'Common', color: '#7bd389', points: 5, len: 76, speed: 92, from: 0 },
    { key: 'uncommon', name: 'Uncommon', color: '#4cc9f0', points: 10, len: 66, speed: 115, from: 0.1 },
    { key: 'rare', name: 'Rare', color: '#5b7cff', points: 20, len: 56, speed: 144, from: 0.22 },
    { key: 'superrare', name: 'Super Rare', color: '#b388ff', points: 35, len: 47, speed: 176, from: 0.36 },
    { key: 'epic', name: 'Epic', color: '#ff5dd8', points: 50, len: 39, speed: 216, from: 0.5, odds: 0.85, erratic: 0.5 },
    { key: 'legendary', name: 'Legendary', color: '#ffb627', points: 100, len: 32, speed: 264, from: 0.64, odds: 0.55, erratic: 0.7 },
    { key: 'godlike', name: 'Godlike', color: '#ffffff', points: 150, len: 26, speed: 320, from: 0.78, odds: 0.22, erratic: 0.9 }
  ];
  // `erratic` is the chance a fish of that kind doesn't swim straight: it surges, stalls, doubles
  // back and weaves up and down (see wiggle below). Kinds without it always swim straight.
  const WIGGLE_Y = 30; // the most an erratic fish strays up or down from its lane
  const GOD = TIERS.length - 1; // the rarest kind (Godlike)
  const fishH = (tier) => TIERS[tier].len * 0.46;

  function mulberry32(a) {
    return () => {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** How likely each kind of fish is at depth fraction d (0 = surface, 1 = sea floor). */
  function tierWeights(d) {
    const centre = d * 7.3; // the "typical" fish gets one kind rarer every ~14% of depth
    // r counts kinds from Basic (Useless sits one below it, mostly in the shallows).
    return TIERS.map((t, k) => {
      const r = k - 1;
      return d < t.from ? 0 : Math.exp(-((r - centre) ** 2) / 2.4) * 0.68 ** r * (t.odds ?? 1);
    });
  }

  /** Every fish in a round's sea: { id, tier, y, x0, dir, v, len, h, wx?, wy? }. Same seed, same fish. */
  function makeFish(seed) {
    const rnd = mulberry32(seed >>> 0);
    const wob = mulberry32(((seed >>> 0) ^ 0x51ed27a3) >>> 0); // its own stream: the layout doesn't change
    const fish = [];
    // One fish per "lane", with lanes a little further apart near the top so it's not a wall.
    let y = FIRST_FISH + rnd() * 20;
    while (y < LAST_FISH) {
      const d = y / DEPTH;
      const w = tierWeights(d);
      const total = w.reduce((a, b) => a + b, 0);
      let r = rnd() * total;
      let tier = 0;
      while (tier < TIERS.length - 1 && r >= w[tier]) { r -= w[tier]; tier += 1; }
      const t = TIERS[tier];
      fish.push({
        id: fish.length,
        tier,
        y: Math.round(y),
        x0: rnd() * SPAN,
        dir: rnd() < 0.5 ? -1 : 1,
        v: t.speed * (0.8 + rnd() * 0.45),
        len: t.len,
        h: fishH(tier)
      });
      if (t.erratic && wob() < t.erratic) wiggle(fish[fish.length - 1], wob);
      y += 24 + rnd() * 16 + (1 - d) * 6;
    }
    return fish;
  }

  /**
   * Makes fish f swim erratically: on top of its steady swim it gets a few sine waves
   * ([amplitude, frequency, phase]) sideways and up and down. The big slow sideways wave is
   * strong enough to stall it or turn it right round for a moment; the quick small one makes it
   * jerky. It's all a function of time, so every screen still agrees on where it is.
   */
  function wiggle(f, rnd) {
    const between = (a, b) => a + rnd() * (b - a);
    const turn = between(1.3, 1.8); // > 1: at the peak of the slow wave it swims backwards
    const w1 = between(1.8, 3);
    const w2 = between(4.5, 7.5);
    // The jitter's speed stays under the backwards speed, so every slow swing really turns it round.
    const jitter = between(0.4, 0.8) * f.v * (turn - 1);
    f.wx = [[(f.v * turn) / w1, w1, rnd() * 6.283], [jitter / w2, w2, rnd() * 6.283]];
    const a1 = between(10, 18);
    f.wy = [[a1, between(1, 2.2), rnd() * 6.283], [between(4, WIGGLE_Y - 18), between(4, 6.5), rnd() * 6.283]];
  }

  const waves = (ws, t) => (ws ? ws.reduce((sum, [a, w, p]) => sum + a * Math.sin(w * t + p), 0) : 0);

  /** A fish's centre x at sea time t (it wraps around past the edges). */
  function fishX(f, t) {
    const s = (((f.x0 + f.dir * f.v * t + waves(f.wx, t)) % SPAN) + SPAN) % SPAN;
    return s - MARGIN;
  }

  /** Which way a fish is heading at sea time t: 1 (right) or -1 (left). */
  function fishDir(f, t) {
    if (!f.wx) return f.dir;
    const vx = f.dir * f.v + f.wx.reduce((sum, [a, w, p]) => sum + a * w * Math.cos(w * t + p), 0);
    return vx < 0 ? -1 : 1;
  }

  /** Every shark and jellyfish in a round's sea: { id, kind, y, x0, dir, v, len, h, bob, ph }.
   *  Drawn from their own stream of the seed, so the fish are the same with or without them. */
  function makeCritters(seed) {
    const rnd = mulberry32(((seed >>> 0) ^ 0x9e3779b9) >>> 0);
    const out = [];
    for (const kind of Object.keys(CRITTERS)) {
      const c = CRITTERS[kind];
      let y = c.first * DEPTH + rnd() * c.gap[0] * 0.5;
      while (y < LAST_FISH - 60) {
        out.push({
          id: out.length,
          kind,
          y: Math.round(y),
          x0: rnd() * SPAN,
          dir: rnd() < 0.5 ? -1 : 1,
          v: c.speed[0] + rnd() * (c.speed[1] - c.speed[0]),
          len: c.len,
          h: c.h,
          bob: c.bob || 0,
          ph: rnd() * Math.PI * 2
        });
        y += c.gap[0] + rnd() * (c.gap[1] - c.gap[0]);
      }
    }
    // Last, so it doesn't change where anything else is.
    out.push({ id: out.length, kind: 'chest', y: DEPTH - CHEST.h / 2, x0: MARGIN + 60 + rnd() * (W - 120), dir: 1, v: 0, len: CHEST.len, h: CHEST.h, bob: 0, ph: 0 });
    return out;
  }

  /** Where a fish or critter's centre is up and down at sea time t (jellyfish and starfish bob). */
  const yAt = (f, t) => (f.bob ? f.y + Math.sin(t * 1.6 + f.ph) * f.bob : f.y + waves(f.wy, t));

  /** A finished hook: back at the surface, or its line snapped. */
  const done = (k) => k.state === 'up' || k.state === 'snap';
  const stunned = (k, t) => (k.stunUntil || 0) > t;

  function touches(f, t, x, y) {
    const dy = (y - yAt(f, t)) / (f.h / 2 + HOOK_R);
    if (dy > 1 || dy < -1) return false;
    const dx = (x - fishX(f, t)) / (f.len / 2 + HOOK_R);
    return dx * dx + dy * dy <= 1;
  }

  const clampX = (x) => Math.max(HOOK_EDGE, Math.min(W - HOOK_EDGE, x));

  /** Where the hooks start each round: spread across the surface. */
  function startX(i, n) {
    return Math.round(clampX(W * (i + 1) / (n + 1)));
  }

  function newHook(id, x) {
    return { id, x, y: 0, state: 'wait', castX: x, catches: [], bottomed: false, snapped: false, stunUntil: 0, stungBy: [], shield: false, spared: null, chest: false };
  }

  /**
   * Moves the sea on from t to t + dt. Hooks: [{ id, x, y, state, castX, catches, steer }].
   * `taken` is the Set of fish ids already caught this round. Returns the new catches:
   * [{ fid, by, t, x, y }], in the order they happened. `critters` are the sharks and jellyfish;
   * what they do is pushed onto `events`: { type: 'snap', by, t, cid, lost: [fish ids] },
   * { type: 'sting', by, t, cid }, { type: 'star', by, t, cid } (picked up a shield) or
   * { type: 'block', by, t, cid?, fid? } (the shield took a shark or a fish bite) or
   * { type: 'chest', by, t, cid } (grabbed the treasure). A snap's event has `chest: true` if
   * the treasure was on the line. A starfish or chest that's been picked up gets `gone: true`,
   * so step mutates `critters`.
   * States: wait (lining up at the surface) → sink → reel (something bit, or the bottom) → up,
   * or → snap from sink or reel, when a shark bites the line. A stung hook keeps its state but
   * stays put until stunUntil.
   */
  function step(fish, hooks, taken, t, dt, critters = [], events = []) {
    const out = [];
    const n = Math.max(1, Math.ceil(dt / SUBSTEP - 1e-9));
    const h = dt / n;
    for (let i = 1; i <= n; i++) {
      const now = t + h * i;
      for (const k of hooks) {
        if (done(k)) continue;
        if (stunned(k, now)) {
          hitShark(k, critters, now, events); // frozen, but a passing shark can still bite
          continue;
        }
        k.x = clampX(k.x + (k.steer || 0) * STEER_V * h);
        if (k.state === 'wait') {
          if (now < CAST_S) { k.castX = k.x; continue; }
          k.state = 'sink';
          k.castX = k.x;
        }
        if (k.state === 'sink') {
          k.y += SINK_V * h;
          if (k.y >= DEPTH - HOOK_R) { k.y = DEPTH - HOOK_R; k.state = 'reel'; k.bottomed = true; }
        } else if (k.state === 'reel') {
          k.y -= REEL_V * h;
          if (k.y <= 0) { k.y = 0; k.state = 'up'; continue; }
        }
        if (hitShark(k, critters, now, events)) continue;
        for (const c of critters) {
          if (c.kind !== 'jelly' || k.stungBy.includes(c.id) || Math.abs(c.y - k.y) > 80 || !touches(c, now, k.x, k.y)) continue;
          k.stungBy.push(c.id);
          k.stunUntil = now + STING_S;
          events.push({ type: 'sting', by: k.id, t: now, cid: c.id });
          break;
        }
        if (!k.shield) {
          for (const c of critters) {
            if (c.kind !== 'star' || c.gone || Math.abs(c.y - k.y) > 60 || !touches(c, now, k.x, k.y)) continue;
            c.gone = true;
            k.shield = true;
            events.push({ type: 'star', by: k.id, t: now, cid: c.id });
            break;
          }
        }
        for (const c of critters) {
          if (c.kind !== 'chest' || c.gone || Math.abs(c.y - k.y) > 60 || !touches(c, now, k.x, k.y)) continue;
          c.gone = true;
          k.chest = true;
          events.push({ type: 'chest', by: k.id, t: now, cid: c.id });
          if (k.state === 'sink') k.state = 'reel'; // grab it and head up
        }
        for (const f of fish) {
          if (taken.has(f.id) || Math.abs(f.y - k.y) > 40 + WIGGLE_Y || !touches(f, now, k.x, k.y)) continue;
          taken.add(f.id);
          k.catches.push(f.id);
          out.push({ fid: f.id, by: k.id, t: now, x: fishX(f, now), y: yAt(f, now) });
          if (k.state !== 'sink') continue;
          if (k.shield) { // the shield takes the bite: keep the fish and keep sinking
            k.shield = false;
            events.push({ type: 'block', by: k.id, t: now, fid: f.id });
          } else k.state = 'reel'; // a bite: reel up, and keep anything else we hit
        }
      }
    }
    return out;
  }

  /** If a shark touches hook k, its line snaps: the hook and its catch are lost (unless it has a shield). */
  function hitShark(k, critters, now, events) {
    for (const c of critters) {
      if (c.kind !== 'shark' || Math.abs(c.y - k.y) > 80 || !touches(c, now, k.x, k.y)) continue;
      if (k.spared && k.spared.cid === c.id && now < k.spared.until) continue;
      if (k.shield) {
        k.shield = false;
        k.spared = { cid: c.id, until: now + SPARED_S }; // time to get clear of the shark it just blocked
        events.push({ type: 'block', by: k.id, t: now, cid: c.id });
        continue;
      }
      const lost = k.catches;
      const chest = k.chest;
      k.catches = [];
      k.chest = false;
      k.state = 'snap';
      k.snapped = true;
      k.stunUntil = 0;
      k.shield = false;
      events.push({ type: 'snap', by: k.id, t: now, cid: c.id, lost, chest });
      return true;
    }
    return false;
  }

  const pointsFor = (fish, ids) => ids.reduce((sum, id) => sum + TIERS[fish[id].tier].points, 0);

  return {
    W, DEPTH, MARGIN, SPAN, FIRST_FISH, LAST_FISH, CAST_S, SINK_V, REEL_V, STEER_V, HOOK_R, HOOK_EDGE,
    ROUND_MAX_S, SUBSTEP, TIERS, GOD, STING_S, SPARED_S, CHEST_POINTS, CHEST, CRITTERS, WIGGLE_Y,
    mulberry32, tierWeights, makeFish, makeCritters, fishX, fishDir, yAt, done, stunned, touches, clampX, startX, newHook, step, pointsFor
  };
});
