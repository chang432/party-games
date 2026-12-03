'use strict';

// Turn-Based Soccer physics: circular pucks and a ball on a walled pitch with a goal mouth
// in each end wall. Everything starts moving at once and the simulation runs until all is
// still (or a goal goes in). Pure and deterministic, so tests can check it directly.
// The pitch comes from a map (maps.js): its size, goal mouth, fixed obstacles and movers.

const { MAP_BY_ID, DEFAULT_MAP, moverAt } = require('./maps');

const FIELD = MAP_BY_ID[DEFAULT_MAP]; // the classic pitch, the default everywhere
const PUCK_R = 26;
const BALL_R = 15;
const PUCK_MASS = 1;
const ANCHOR_MASS = 5; // a puck "anchored in" for the turn is this much heavier
const BALL_MASS = 0.6;
const PUCK_DECEL = 420; // units / s², constant rolling friction
const BALL_DECEL = 300;
const DRAG = 0.35; // extra exponential damping per second, keeps fast hits from sliding forever
const MAX_TRAVEL = 760; // how far a puck goes on its own at full power
const BOOST = 2.2; // a boosted move travels this many times further (and hits that much harder)
const WALL_BOUNCE = 0.75;
const PUCK_BOUNCE = 0.8;
const BALL_BOUNCE = 0.9;
const POST_R = 6;
const DT = 1 / 120;
const RECORD_EVERY = 4; // 30 frames per second of playback
const MAX_SECONDS = 12;
const AFTER_GOAL_FRAMES = 18;
const REST_SPEED = 6;

/**
 * Launch speed for a power in [0, 1]. Ignoring collisions, the puck comes to rest
 * `power * MAX_TRAVEL` away, which is what the phone shows as the aim point.
 */
function launchSpeed(power, boost = false) {
  const d = Math.max(0, Math.min(1, power)) * MAX_TRAVEL * (boost ? BOOST : 1);
  // Solve the stopping distance under constant decel + exponential drag numerically-ish:
  // drag is small, so start from v = sqrt(2ad) and correct for it.
  let v = Math.sqrt(2 * PUCK_DECEL * d);
  for (let i = 0; i < 3 && d > 0; i++) {
    const got = stoppingDistance(v, PUCK_DECEL);
    if (got <= 0) break;
    v *= Math.sqrt(d / got);
  }
  return v;
}

function stoppingDistance(v0, decel) {
  let v = v0;
  let d = 0;
  while (v > REST_SPEED) {
    d += v * DT;
    v = Math.max(0, v - decel * DT) * Math.exp(-DRAG * DT);
  }
  return d;
}

const postsOf = (F) => [
  { x: 0, y: F.goalTop }, { x: 0, y: F.goalBottom },
  { x: F.w, y: F.goalTop }, { x: F.w, y: F.goalBottom }
];

function walls(b, F) {
  const r = b.r;
  if (b.y < r) { b.y = r; if (b.vy < 0) b.vy = -b.vy * WALL_BOUNCE; }
  if (b.y > F.h - r) { b.y = F.h - r; if (b.vy > 0) b.vy = -b.vy * WALL_BOUNCE; }
  // The ball may pass through the goal mouth; pucks always stop at the end line.
  const open = b.ball && b.y > F.goalTop && b.y < F.goalBottom;
  if (!open) {
    if (b.x < r) { b.x = r; if (b.vx < 0) b.vx = -b.vx * WALL_BOUNCE; }
    if (b.x > F.w - r) { b.x = F.w - r; if (b.vx > 0) b.vx = -b.vx * WALL_BOUNCE; }
  } else {
    // Inside the goal: keep it between the side netting.
    if (b.x < 0 || b.x > F.w) {
      if (b.y < F.goalTop + r) { b.y = F.goalTop + r; b.vy = Math.abs(b.vy) * WALL_BOUNCE; }
      if (b.y > F.goalBottom - r) { b.y = F.goalBottom - r; b.vy = -Math.abs(b.vy) * WALL_BOUNCE; }
    }
    // Back of the net.
    if (b.x < -F.goalDepth + r) { b.x = -F.goalDepth + r; b.vx = 0; b.vy *= 0.5; }
    if (b.x > F.w + F.goalDepth - r) { b.x = F.w + F.goalDepth - r; b.vx = 0; b.vy *= 0.5; }
  }
}

/** A round body against a solid wall block (axis-aligned box). Returns true if they touched. */
function collideBox(o, box, bounce) {
  const cx = Math.max(box.x, Math.min(box.x + box.w, o.x));
  const cy = Math.max(box.y, Math.min(box.y + box.h, o.y));
  let dx = o.x - cx;
  let dy = o.y - cy;
  const d2 = dx * dx + dy * dy;
  if (d2 >= o.r * o.r) return false;
  let nx;
  let ny;
  let push;
  if (d2 > 0) {
    const d = Math.sqrt(d2);
    nx = dx / d; ny = dy / d;
    push = o.r - d;
  } else {
    // Centre inside the block: leave by the nearest side.
    const sides = [
      [o.x - box.x, -1, 0], [box.x + box.w - o.x, 1, 0],
      [o.y - box.y, 0, -1], [box.y + box.h - o.y, 0, 1]
    ].sort((a, b) => a[0] - b[0]);
    [, nx, ny] = sides[0];
    push = sides[0][0] + o.r;
  }
  o.x += nx * push;
  o.y += ny * push;
  const vn = o.vx * nx + o.vy * ny;
  if (vn < 0) { o.vx -= (1 + bounce) * vn * nx; o.vy -= (1 + bounce) * vn * ny; }
  return true;
}

/** Fixed obstacles and movers as bodies; movers are placed at time t. */
function obstacleBodies(F, t) {
  const fixed = (F.obstacles || []).map((o) => ({ ...o, static: true, vx: 0, vy: 0, bounce: o.bounce ?? WALL_BOUNCE }));
  const movers = (F.movers || []).map((m) => ({ ...m, ...moverAt(m, t), static: true, mover: true, bounce: m.bounce ?? WALL_BOUNCE }));
  return { fixed, movers };
}

function hitObstacle(o, body) {
  if (o.kind === 'box') return collideBox(body, o, o.bounce);
  return collide(o, body, o.bounce);
}

/** Resolve overlap + bounce between two bodies. Returns true if they touched. */
function collide(a, b, bounce) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const min = a.r + b.r;
  const d2 = dx * dx + dy * dy;
  if (d2 >= min * min) return false;
  const d = Math.sqrt(d2) || 0.0001;
  const nx = d2 ? dx / d : 1;
  const ny = d2 ? dy / d : 0;
  const ia = a.static ? 0 : 1 / a.m;
  const ib = b.static ? 0 : 1 / b.m;
  const overlap = min - d;
  a.x -= nx * overlap * (ia / (ia + ib));
  a.y -= ny * overlap * (ia / (ia + ib));
  b.x += nx * overlap * (ib / (ia + ib));
  b.y += ny * overlap * (ib / (ia + ib));
  const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (vn < 0) {
    const j = (-(1 + bounce) * vn) / (ia + ib);
    a.vx -= j * ia * nx; a.vy -= j * ia * ny;
    b.vx += j * ib * nx; b.vy += j * ib * ny;
  }
  return true;
}

const newStats = () => ({ distance: 0, hits: 0, hitsTaken: 0, touches: 0 });

/**
 * pucks: [{ id, team: 'L'|'R', x, y, angle, power, boost?, anchor? }]; ball: { x, y }.
 * opts.map is the pitch (default classic); opts.t0 is the play clock in seconds when the turn
 * starts, which sets where the movers are.
 * An anchored puck doesn't move on its own and is ANCHOR_MASS heavy, so it's hard to shove.
 * The L team defends the left goal and attacks to the right.
 * Returns { frames, ids, goal: null | { team, scorerId, ownGoal, frame }, pucks, ball, stats, t }.
 * Each frame is [ballX, ballY, puck0X, puck0Y, …, mover0X, mover0Y, …] rounded to whole units;
 * t is the play clock when the turn ended.
 * stats: { [id]: { distance, hits, hitsTaken, touches } } for this turn. A "hit" is a
 * new puck-on-puck contact, credited to whichever puck was moving faster; a "touch" is a new
 * contact with the ball.
 */
function simulate(pucks, ball, { map = FIELD, t0 = 0 } = {}) {
  const F = map;
  const bodies = pucks.map((p) => {
    const v = p.anchor ? 0 : launchSpeed(p.power || 0, Boolean(p.boost));
    return { id: p.id, team: p.team, x: p.x, y: p.y, r: PUCK_R, m: p.anchor ? ANCHOR_MASS : PUCK_MASS, vx: Math.cos(p.angle || 0) * v, vy: Math.sin(p.angle || 0) * v };
  });
  const stats = Object.fromEntries(bodies.map((p) => [p.id, newStats()]));
  // Pairs touching at the end of the previous step, so resting contact isn't counted every step.
  let touching = new Set();
  const nowTouching = new Set();
  const b = { ball: true, x: ball.x, y: ball.y, r: BALL_R, m: BALL_MASS, vx: 0, vy: 0 };
  const posts = postsOf(F).map((p) => ({ ...p, r: POST_R, static: true, vx: 0, vy: 0 }));
  const { fixed, movers } = obstacleBodies(F, t0);
  const obstacles = [...fixed, ...movers];
  let t = t0;
  const frames = [];
  const snap = () => {
    const f = [Math.round(b.x), Math.round(b.y)];
    for (const p of bodies) f.push(Math.round(p.x), Math.round(p.y));
    for (const m of movers) f.push(Math.round(m.x), Math.round(m.y));
    frames.push(f);
  };
  let lastTouch = null;
  let goal = null;
  let after = 0;
  snap();

  const maxSteps = Math.round(MAX_SECONDS / DT);
  for (let step = 1; step <= maxSteps; step++) {
    const prevXY = bodies.map((p) => [p.x, p.y]);
    nowTouching.clear();
    t = t0 + step * DT;
    for (const m of movers) Object.assign(m, moverAt(m, t));
    for (const o of [...bodies, b]) {
      o.x += o.vx * DT;
      o.y += o.vy * DT;
      const speed = Math.hypot(o.vx, o.vy);
      if (speed > 0) {
        const decel = o.ball ? BALL_DECEL : PUCK_DECEL;
        const next = Math.max(0, speed - decel * DT) * Math.exp(-DRAG * DT);
        const k = next < REST_SPEED ? 0 : next / speed;
        o.vx *= k; o.vy *= k;
      }
    }
    // A couple of passes so piles of pucks settle without sinking into each other.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < bodies.length; i++) {
        for (let j = i + 1; j < bodies.length; j++) {
          const P = bodies[i];
          const Q = bodies[j];
          const sp = Math.hypot(P.vx, P.vy);
          const sq = Math.hypot(Q.vx, Q.vy);
          if (collide(P, Q, PUCK_BOUNCE)) {
            const key = `${i}:${j}`;
            if (!touching.has(key) && !nowTouching.has(key) && Math.max(sp, sq) > REST_SPEED) {
              const [hitter, hit] = sp >= sq ? [P, Q] : [Q, P];
              stats[hitter.id].hits += 1;
              stats[hit.id].hitsTaken += 1;
            }
            nowTouching.add(key);
          }
        }
        if (collide(bodies[i], b, BALL_BOUNCE)) {
          lastTouch = bodies[i];
          const key = `${i}:ball`;
          if (!touching.has(key) && !nowTouching.has(key)) stats[bodies[i].id].touches += 1;
          nowTouching.add(key);
        }
      }
      for (const post of posts) {
        collide(post, b, BALL_BOUNCE);
        for (const p of bodies) collide(post, p, WALL_BOUNCE);
      }
      for (const o of obstacles) {
        hitObstacle(o, b);
        for (const p of bodies) hitObstacle(o, p);
      }
      for (const o of [...bodies, b]) walls(o, F);
    }
    bodies.forEach((p, i) => { stats[p.id].distance += Math.hypot(p.x - prevXY[i][0], p.y - prevXY[i][1]); });
    // Still in contact = within a whisker of touching (collisions leave them exactly apart).
    touching = new Set([...touching, ...nowTouching].filter((key) => {
      const [i, j] = key.split(':');
      const P = bodies[i];
      const Q = j === 'ball' ? b : bodies[j];
      return Math.hypot(P.x - Q.x, P.y - Q.y) < P.r + Q.r + 2;
    }));

    if (!goal && (b.x < 0 || b.x > F.w)) {
      // Ball over the left line → the R team scores, and vice versa.
      const team = b.x < 0 ? 'R' : 'L';
      goal = { team, scorerId: lastTouch?.id ?? null, ownGoal: Boolean(lastTouch && lastTouch.team !== team), frame: 0 };
    }

    if (step % RECORD_EVERY === 0) {
      snap();
      if (goal && !goal.frame) goal.frame = frames.length - 1;
    }
    if (goal && ++after > AFTER_GOAL_FRAMES * RECORD_EVERY) break;
    const moving = [...bodies, b].some((o) => o.vx || o.vy);
    if (!moving) {
      if (step % RECORD_EVERY) snap();
      break;
    }
  }
  if (goal && !goal.frame) goal.frame = frames.length - 1;

  return {
    frames,
    fps: Math.round(1 / (DT * RECORD_EVERY)),
    ids: bodies.map((p) => p.id),
    goal,
    pucks: bodies.map((p) => ({ id: p.id, x: p.x, y: p.y })),
    ball: { x: b.x, y: b.y },
    stats,
    t
  };
}

/**
 * Kickoff spots for one team, spread through their own half in columns (3 per column on a
 * normal pitch, more on a taller one). On a map with obstacles, any spot that's blocked (by an
 * obstacle, or a mover where it is at time t) is nudged to the nearest clear place in that half.
 */
function formation(count, team, map = FIELD, t = 0) {
  const F = map;
  const perCol = Math.max(3, Math.floor(F.h / 180));
  const spots = [];
  const cols = Math.max(1, Math.ceil(count / perCol));
  let left = count;
  const front = F.w * 0.4;
  const back = F.w * 0.11;
  for (let c = 0; c < cols; c++) {
    const inCol = Math.ceil(left / (cols - c));
    left -= inCol;
    // Front column nearest the halfway line, back column near goal.
    const x = cols === 1 ? F.w * 0.3 : front - (c * (front - back)) / (cols - 1);
    for (let i = 0; i < inCol; i++) spots.push({ x, y: (F.h * (i + 1)) / (inCol + 1) });
  }
  // One player alone stands in front of goal rather than at the halfway line.
  if (count === 1) spots[0] = { x: F.w * 0.26, y: F.h / 2 };
  const clear = clearSpots(spots, F, t);
  return team === 'L' ? clear : clear.map((s) => ({ x: F.w - s.x, y: s.y }));
}

/** Nudge (left-half) kickoff spots off obstacles and each other. */
function clearSpots(spots, F, t) {
  const { fixed, movers } = obstacleBodies(F, t);
  const obstacles = [...fixed, ...movers];
  if (!obstacles.length) return spots;
  const GAP = 8;
  const placed = [];
  const free = (x, y) => {
    if (x < PUCK_R + GAP || x > F.w / 2 - PUCK_R - GAP || y < PUCK_R + GAP || y > F.h - PUCK_R - GAP) return false;
    if (placed.some((p) => Math.hypot(p.x - x, p.y - y) < PUCK_R * 2 + GAP)) return false;
    // Mirrored for the right team too, so test both sides of the map.
    const r = PUCK_R + GAP;
    for (const sx of [x, F.w - x]) {
      if (obstacles.some((o) => (o.kind === 'box'
        ? Math.hypot(sx - Math.max(o.x, Math.min(o.x + o.w, sx)), y - Math.max(o.y, Math.min(o.y + o.h, y))) < r
        : Math.hypot(o.x - sx, o.y - y) < o.r + r))) return false;
    }
    return true;
  };
  for (const s of spots) {
    let spot = s;
    if (!free(s.x, s.y)) {
      search: for (let d = 12; d < F.w; d += 12) {
        const steps = Math.max(8, Math.round(d / 6));
        for (let k = 0; k < steps; k++) {
          const a = (k / steps) * Math.PI * 2;
          const x = s.x + Math.cos(a) * d;
          const y = s.y + Math.sin(a) * d;
          if (free(x, y)) { spot = { x: Math.round(x), y: Math.round(y) }; break search; }
        }
      }
    }
    placed.push(spot);
  }
  return placed;
}

module.exports = {
  FIELD, PUCK_R, BALL_R, MAX_TRAVEL, BOOST, ANCHOR_MASS, POST_R, PUCK_DECEL,
  simulate, formation, launchSpeed, stoppingDistance
};
