/* Bow Fight: the world, the rules and the turn simulation.
   Loaded by the server (require) and by the TV and phones (window.BowWorld), so everyone agrees
   on the terrain and the physics. The server runs the turn; screens only play back its result.

   The map is a 2D side view, WORLD_W wide, with a mountain near the middle and the two teams
   starting at opposite ends: Red (L) on the left, Blue (R) on the right. Terrain comes from a
   seed, so only the seed has to be sent around. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BowWorld = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  const WORLD_W = 3200;
  const WORLD_H = 900;
  const G = 900; // gravity, units/s²
  const MAX_V = 1800; // arrow speed at 100% power
  const DT = 1 / 240; // physics step
  const FPS = 30; // arrow samples per second in a replay
  const MAX_FLIGHT = 12; // seconds before an arrow is given up on
  const PREVIEW_T = 0.35; // seconds of flight the aiming preview shows (the rest is up to you)
  const STEPS_PER_TURN = 5;
  const STEP_PX = 40;
  const STEP_TIME = 0.3; // seconds per step while a turn plays
  const MAX_CLIMB = 40; // a step can't climb more than this
  const EDGE = 40; // archers can't walk closer than this to the map edge
  const HP_MAX = 100;
  const DAMAGE = { head: 50, body: 25 };
  const MIN_ANGLE = -30;
  const MAX_ANGLE = 90;
  const MIN_POWER = 0.05;
  const SPAWN_GAP = 140;
  const SPAWN_EDGE = 160;
  const TEAMS = ['L', 'R'];

  // ---------- terrain ----------

  const SAMPLE = 4; // one height every SAMPLE units
  const N = WORLD_W / SAMPLE + 1;

  /** A small seeded PRNG (mulberry32), so the same seed makes the same map everywhere. */
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Heights (y of the ground, down is +) for a seed. There's always a mountain around the middle. */
  function makeTerrain(seed) {
    const r = rng(seed);
    const rnd = (a, b) => a + r() * (b - a);
    const waves = [[rnd(30, 55), rnd(0.002, 0.004)], [rnd(12, 25), rnd(0.006, 0.01)], [rnd(4, 9), rnd(0.02, 0.03)]]
      .map(([amp, f]) => ({ amp, f, p: rnd(0, Math.PI * 2) }));
    const peak = { x: rnd(WORLD_W * 0.46, WORLD_W * 0.54), w: rnd(220, 330), h: rnd(260, 340) };
    const hills = [peak];
    // A smaller hill or two on each side, between the spawns and the mountain.
    for (const [lo, hi] of [[650, 1100], [2100, 2550]]) {
      const n = r() < 0.5 ? 1 : 2;
      for (let k = 0; k < n; k++) hills.push({ x: rnd(lo, hi), w: rnd(110, 200), h: rnd(40, 140) });
    }
    const BASE = 720;
    const g = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const x = i * SAMPLE;
      let y = BASE;
      for (const hl of hills) y -= hl.h * Math.exp(-(((x - hl.x) / hl.w) ** 2));
      // Gentler ground where the teams start (ramping smoothly up to full bumpiness).
      const calm = 0.5 + 0.5 * Math.max(0, Math.min(1, (Math.min(x, WORLD_W - x) - 650) / 300));
      for (const w of waves) y += calm * w.amp * Math.sin(x * w.f + w.p);
      g[i] = y;
    }
    // The mountain is always the high point: away from it the ground stays at least 100 below its
    // top. The limit rises smoothly over the mountain itself, and it's a soft cap, so a hill that
    // would be too tall gets a rounded top rather than a flat one or a step.
    let top = Infinity;
    for (let i = 0; i < N; i++) if (Math.abs(i * SAMPLE - peak.x) < peak.w * 0.7) top = Math.min(top, g[i]);
    const topE = BASE - top;
    const SOFT = 40;
    for (let i = 0; i < N; i++) {
      const near = Math.exp(-(((i * SAMPLE - peak.x) / (peak.w * 0.8)) ** 2));
      const cap = topE - 100 + near * 200; // above the peak right over it, 100 below it far away
      const e = BASE - g[i];
      if (e > cap - SOFT) g[i] = BASE - (cap - SOFT * Math.exp(-(e - cap + SOFT) / SOFT));
    }
    for (let i = 0; i < N; i++) g[i] = Math.max(240, Math.min(840, g[i]));
    return g;
  }

  function groundY(terrain, x) {
    if (x <= 0) return terrain[0];
    if (x >= WORLD_W) return terrain[N - 1];
    const i = Math.floor(x / SAMPLE);
    const t = x / SAMPLE - i;
    return terrain[i] * (1 - t) + terrain[i + 1] * t;
  }

  /** Where a team's archers start: a line at their end of the map, front to back. */
  function spawnSpots(team, n) {
    return Array.from({ length: n }, (_, i) => (team === 'L' ? SPAWN_EDGE + i * SPAWN_GAP : WORLD_W - SPAWN_EDGE - i * SPAWN_GAP));
  }

  // ---------- moving ----------

  /** Why one step from x in direction dir can't be taken, or null if it can. */
  function blocked(terrain, x, dir) {
    const to = x + dir * STEP_PX;
    if (to < EDGE || to > WORLD_W - EDGE) return 'Edge of the map';
    if (groundY(terrain, x) - groundY(terrain, to) > MAX_CLIMB) return 'Too steep';
    return null;
  }

  /** How many of the asked-for steps (signed) can actually be walked from x. Archers pass through each other. */
  function allowedSteps(terrain, x, steps) {
    const dir = Math.sign(steps);
    let n = 0;
    while (n < Math.abs(steps) && !blocked(terrain, x + dir * n * STEP_PX, dir)) n++;
    return dir * n;
  }

  /** Where a walker is at time t: { from, dir, n, dieAt } walks n steps, freezing if they die. */
  function walkX(walk, t) {
    const tt = walk.dieAt != null ? Math.min(t, walk.dieAt) : t;
    return walk.from + walk.dir * STEP_PX * Math.min(walk.n, Math.max(0, tt) / STEP_TIME);
  }

  // ---------- shooting ----------

  /** The arrow's start and velocity for an archer at x with { angle, power, face }. */
  function launch(terrain, x, aim) {
    const gy = groundY(terrain, x);
    const r = (aim.angle * Math.PI) / 180;
    const d = { x: Math.cos(r) * aim.face, y: -Math.sin(r) };
    const sx = x + d.x * 42;
    const sy = gy - 56 + d.y * 42;
    return { x: sx, y: sy, vx: d.x * aim.power * MAX_V, vy: d.y * aim.power * MAX_V };
  }

  /** The arc an aim makes (ignoring archers), as points every 1/30 s, for maxT seconds or until it hits the ground. */
  function arc(terrain, x, aim, maxT = MAX_FLIGHT) {
    let { x: px, y: py, vx, vy } = launch(terrain, x, aim);
    const pts = [[px, py]];
    const dt = 1 / 60;
    for (let k = 1; k <= maxT * 60; k++) {
      vy += G * dt; px += vx * dt; py += vy * dt;
      if (py >= groundY(terrain, px)) { pts.push([px, groundY(terrain, px)]); break; }
      if (px < -600 || px > WORLD_W + 600) { pts.push([px, py]); break; }
      if (k % 2 === 0) pts.push([px, py]);
    }
    return pts;
  }

  /** Which part of an archer standing at x the point (px, py) is in: 'head', 'body' or null. */
  function hitPart(terrain, x, px, py) {
    const gy = groundY(terrain, x);
    if (Math.hypot(px - x, py - (gy - 74)) < 11) return 'head';
    // Body: a capsule from the feet to the shoulders.
    const top = gy - 62;
    const cy = Math.max(top, Math.min(gy - 2, py));
    if (Math.hypot(px - x, py - cy) < 10) return 'body';
    return null;
  }

  // ---------- plans ----------

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /** A plan from a phone, cleaned up: { move: n } (n may be 0: stay put) or { shoot: { angle, power, face } }. */
  function sanitizePlan(p) {
    if (!p || typeof p !== 'object') return null;
    if (p.move != null) {
      const n = Math.round(Number(p.move));
      if (!Number.isFinite(n)) return null;
      return { move: clamp(n, -STEPS_PER_TURN, STEPS_PER_TURN) };
    }
    if (p.shoot && typeof p.shoot === 'object') {
      const angle = Number(p.shoot.angle);
      const power = Number(p.shoot.power);
      if (!Number.isFinite(angle) || !Number.isFinite(power)) return null;
      if (power < MIN_POWER || power > 1) return null;
      return {
        shoot: {
          angle: Math.round(clamp(angle, MIN_ANGLE, MAX_ANGLE) * 10) / 10,
          power: Math.round(power * 1000) / 1000,
          face: p.shoot.face < 0 ? -1 : 1
        }
      };
    }
    return null;
  }

  // ---------- the turn ----------

  /**
   * Plays one turn: everyone walks and every arrow flies at the same time.
   * archers: [{ id, team, x, face, hp }] (living ones); plans: Map id → plan (no plan = stay put).
   * Arrows hit archers on the other team (not teammates, not the dead), the ground, or fly off.
   */
  function simulate(terrain, archers, plans) {
    const byId = new Map(archers.map((a) => [a.id, { ...a, alive: a.hp > 0 }]));
    const walks = [];
    const arrows = [];
    for (const a of byId.values()) {
      const plan = plans.get(a.id);
      if (!a.alive || !plan) continue;
      if (plan.move) {
        const n = allowedSteps(terrain, a.x, plan.move);
        a.face = Math.sign(plan.move);
        if (n !== 0) walks.push({ id: a.id, from: a.x, dir: Math.sign(n), n: Math.abs(n), dieAt: null });
      } else if (plan.shoot) {
        a.face = plan.shoot.face;
        const s = launch(terrain, a.x, plan.shoot);
        arrows.push({ by: a.id, team: a.team, ...s, pts: [[Math.round(s.x), Math.round(s.y)]], end: null });
      }
    }
    const walkOf = new Map(walks.map((w) => [w.id, w]));
    const xAt = (a, t) => (walkOf.has(a.id) ? walkX(walkOf.get(a.id), t) : a.x);

    const hits = [];
    const deaths = [];
    const stuck = [];
    const walkEnd = Math.max(0, ...walks.map((w) => w.n * STEP_TIME));
    const perSample = Math.round(1 / FPS / DT);
    let t = 0;
    for (let k = 1; t < MAX_FLIGHT && (arrows.some((ar) => !ar.end) || t < walkEnd); k++) {
      t = k * DT;
      for (const ar of arrows) {
        if (ar.end) continue;
        ar.vy += G * DT;
        ar.x += ar.vx * DT;
        ar.y += ar.vy * DT;
        const ang = Math.atan2(ar.vy, ar.vx);
        const tx = ar.x + Math.cos(ang) * 16;
        const ty = ar.y + Math.sin(ang) * 16;
        const a = Math.round(ang * 100) / 100;
        let victim = null;
        let part = null;
        for (const v of byId.values()) {
          if (!v.alive || v.team === ar.team) continue;
          const vx = xAt(v, t);
          part = hitPart(terrain, vx, tx, ty);
          if (part) { victim = v; break; }
        }
        if (victim) {
          const vx = xAt(victim, t);
          const dmg = DAMAGE[part];
          victim.hp = Math.max(0, victim.hp - dmg);
          const hit = { t, by: ar.by, who: victim.id, part, dmg, x: Math.round(tx), y: Math.round(ty), kill: victim.hp === 0 };
          hits.push(hit);
          const dx = Math.round(tx - vx);
          const dy = Math.round(ty - groundY(terrain, vx));
          stuck.push({ on: victim.id, dx, dy, a });
          ar.end = { t, kind: 'hit', who: victim.id, part, x: hit.x, y: hit.y, dx, dy, a };
          if (victim.hp === 0) {
            victim.alive = false;
            deaths.push({ id: victim.id, t, by: ar.by });
            const w = walkOf.get(victim.id);
            if (w) w.dieAt = t;
          }
        } else if (ty >= groundY(terrain, tx)) {
          const gy = Math.round(groundY(terrain, tx) + 2);
          ar.end = { t, kind: 'ground', x: Math.round(tx), y: gy, a };
          if (tx >= 0 && tx <= WORLD_W) stuck.push({ x: Math.round(tx), y: gy, a });
        } else if (ar.x < -600 || ar.x > WORLD_W + 600 || ar.y > WORLD_H + 200 || t >= MAX_FLIGHT - DT) {
          ar.end = { t, kind: 'out', x: Math.round(tx), y: Math.round(ty), a };
        }
        if (k % perSample === 0 || ar.end) ar.pts.push([Math.round(ar.x), Math.round(ar.y)]);
      }
    }
    // Everyone ends up where their walk left them.
    for (const w of walks) {
      const a = byId.get(w.id);
      a.x = walkX(w, Infinity);
      a.steps = w.dieAt != null ? Math.min(w.n, Math.floor(w.dieAt / STEP_TIME)) : w.n;
    }
    return {
      fps: FPS,
      duration: Math.max(walkEnd, ...arrows.map((ar) => ar.end.t)),
      walks,
      arrows: arrows.map((ar) => ({ by: ar.by, pts: ar.pts, end: ar.end })),
      hits,
      deaths,
      stuck,
      archers: [...byId.values()].map((a) => ({ id: a.id, x: Math.round(a.x * 100) / 100, face: a.face, hp: a.hp, alive: a.alive, steps: a.steps || 0 }))
    };
  }

  /** Which team won once a turn is over: 'L', 'R', 'draw' (both wiped out) or null (play on). */
  function winnerOf(archers) {
    const alive = (team) => archers.some((a) => a.team === team && a.hp > 0);
    const l = alive('L');
    const r = alive('R');
    if (!l && !r) return 'draw';
    if (!l) return 'R';
    if (!r) return 'L';
    return null;
  }

  return {
    WORLD_W, WORLD_H, G, MAX_V, DT, FPS, PREVIEW_T, STEPS_PER_TURN, STEP_PX, STEP_TIME, MAX_CLIMB, EDGE,
    HP_MAX, DAMAGE, MIN_ANGLE, MAX_ANGLE, MIN_POWER, TEAMS, SAMPLE, N,
    rng, makeTerrain, groundY, spawnSpots, blocked, allowedSteps, walkX, launch, arc, hitPart,
    sanitizePlan, simulate, winnerOf
  };
});
