'use strict';

// Turn-Based Soccer physics: circular pucks and a ball on a walled pitch with a goal mouth
// in each end wall. Everything starts moving at once and the simulation runs until all is
// still (or a goal goes in). Pure and deterministic, so tests can check it directly.

const FIELD = { w: 1000, h: 600, goalTop: 210, goalBottom: 390, goalDepth: 40 };
const PUCK_R = 26;
const BALL_R = 15;
const PUCK_MASS = 1;
const ANCHOR_MASS = 5; // a puck "locked in place" for the turn is this much heavier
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

const POSTS = [
  { x: 0, y: FIELD.goalTop }, { x: 0, y: FIELD.goalBottom },
  { x: FIELD.w, y: FIELD.goalTop }, { x: FIELD.w, y: FIELD.goalBottom }
];

const inMouth = (y) => y > FIELD.goalTop && y < FIELD.goalBottom;

function walls(b) {
  const r = b.r;
  if (b.y < r) { b.y = r; if (b.vy < 0) b.vy = -b.vy * WALL_BOUNCE; }
  if (b.y > FIELD.h - r) { b.y = FIELD.h - r; if (b.vy > 0) b.vy = -b.vy * WALL_BOUNCE; }
  // The ball may pass through the goal mouth; pucks always stop at the end line.
  const open = b.ball && inMouth(b.y);
  if (!open) {
    if (b.x < r) { b.x = r; if (b.vx < 0) b.vx = -b.vx * WALL_BOUNCE; }
    if (b.x > FIELD.w - r) { b.x = FIELD.w - r; if (b.vx > 0) b.vx = -b.vx * WALL_BOUNCE; }
  } else {
    // Inside the goal: keep it between the side netting.
    if (b.x < 0 || b.x > FIELD.w) {
      if (b.y < FIELD.goalTop + r) { b.y = FIELD.goalTop + r; b.vy = Math.abs(b.vy) * WALL_BOUNCE; }
      if (b.y > FIELD.goalBottom - r) { b.y = FIELD.goalBottom - r; b.vy = -Math.abs(b.vy) * WALL_BOUNCE; }
    }
    // Back of the net.
    if (b.x < -FIELD.goalDepth + r) { b.x = -FIELD.goalDepth + r; b.vx = 0; b.vy *= 0.5; }
    if (b.x > FIELD.w + FIELD.goalDepth - r) { b.x = FIELD.w + FIELD.goalDepth - r; b.vx = 0; b.vy *= 0.5; }
  }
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
 * An anchored puck doesn't move on its own and is ANCHOR_MASS heavy, so it's hard to shove.
 * The L team defends the left goal and attacks to the right.
 * Returns { frames, ids, goal: null | { team, scorerId, ownGoal, frame }, pucks, ball, stats }.
 * Each frame is [ballX, ballY, puck0X, puck0Y, …] rounded to whole units.
 * stats: { [id]: { distance, hits, hitsTaken, touches } } for this turn. A "hit" is a
 * new puck-on-puck contact, credited to whichever puck was moving faster; a "touch" is a new
 * contact with the ball.
 */
function simulate(pucks, ball) {
  const bodies = pucks.map((p) => {
    const v = p.anchor ? 0 : launchSpeed(p.power || 0, Boolean(p.boost));
    return { id: p.id, team: p.team, x: p.x, y: p.y, r: PUCK_R, m: p.anchor ? ANCHOR_MASS : PUCK_MASS, vx: Math.cos(p.angle || 0) * v, vy: Math.sin(p.angle || 0) * v };
  });
  const stats = Object.fromEntries(bodies.map((p) => [p.id, newStats()]));
  // Pairs touching at the end of the previous step, so resting contact isn't counted every step.
  let touching = new Set();
  const nowTouching = new Set();
  const b = { ball: true, x: ball.x, y: ball.y, r: BALL_R, m: BALL_MASS, vx: 0, vy: 0 };
  const posts = POSTS.map((p) => ({ ...p, r: POST_R, static: true, vx: 0, vy: 0 }));
  const frames = [];
  const snap = () => {
    const f = [Math.round(b.x), Math.round(b.y)];
    for (const p of bodies) f.push(Math.round(p.x), Math.round(p.y));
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
      for (const o of [...bodies, b]) walls(o);
    }
    bodies.forEach((p, i) => { stats[p.id].distance += Math.hypot(p.x - prevXY[i][0], p.y - prevXY[i][1]); });
    // Still in contact = within a whisker of touching (collisions leave them exactly apart).
    touching = new Set([...touching, ...nowTouching].filter((key) => {
      const [i, j] = key.split(':');
      const P = bodies[i];
      const Q = j === 'ball' ? b : bodies[j];
      return Math.hypot(P.x - Q.x, P.y - Q.y) < P.r + Q.r + 2;
    }));

    if (!goal && (b.x < 0 || b.x > FIELD.w)) {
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
    stats
  };
}

/** Kickoff spots for one team: up to 3 per column, spread through their own half. */
function formation(count, team) {
  const spots = [];
  const cols = Math.max(1, Math.ceil(count / 3));
  let left = count;
  for (let c = 0; c < cols; c++) {
    const inCol = Math.ceil(left / (cols - c));
    left -= inCol;
    // Front column nearest the halfway line, back column near goal.
    const x = cols === 1 ? 300 : 400 - (c * 290) / (cols - 1);
    for (let i = 0; i < inCol; i++) spots.push({ x, y: (FIELD.h * (i + 1)) / (inCol + 1) });
  }
  // One player alone stands in front of goal rather than at the halfway line.
  if (count === 1) spots[0] = { x: 260, y: FIELD.h / 2 };
  return team === 'L' ? spots : spots.map((s) => ({ x: FIELD.w - s.x, y: s.y }));
}

module.exports = {
  FIELD, PUCK_R, BALL_R, MAX_TRAVEL, BOOST, ANCHOR_MASS, POST_R, PUCK_DECEL,
  simulate, formation, launchSpeed, stoppingDistance
};
