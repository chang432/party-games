'use strict';

// Mini-golf physics. One ball is struck; every ball on the course can be knocked around.
// Balls bounce off walls, blocks, bumpers and each other, slow down in sand, and drop into
// the cup if they roll over it slowly enough. Deterministic, so tests can check it directly.

const { segments, onCourse } = require('./courses');

const BALL_R = 10;
const CUP_R = 17;
const DECEL = 260; // units / s² on turf
const SAND_DECEL = 1100;
const DRAG = 0.35; // extra exponential damping per second
const MAX_TRAVEL = 1100; // full power on open turf
const WALL_BOUNCE = 0.72;
const BUMPER_BOUNCE = 0.95;
const BALL_BOUNCE = 0.9;
const SINK_SPEED = 320; // faster than this and the ball skips over the cup
const CUP_PULL = 1500; // the cup's lip nudges slow balls in
const DT = 1 / 240;
const RECORD_EVERY = 8; // 30 frames per second of playback
const MAX_SECONDS = 14;
const REST_SPEED = 4;

function stoppingDistance(v0) {
  let v = v0;
  let d = 0;
  while (v > REST_SPEED) {
    d += v * DT;
    v = Math.max(0, v - DECEL * DT) * Math.exp(-DRAG * DT);
  }
  return d;
}

/** Launch speed so that, on open turf, the ball rolls `power * MAX_TRAVEL` before stopping. */
function launchSpeed(power) {
  const d = Math.max(0, Math.min(1, power)) * MAX_TRAVEL;
  if (d <= 0) return 0;
  let v = Math.sqrt(2 * DECEL * d);
  for (let i = 0; i < 4; i++) {
    const got = stoppingDistance(v);
    if (got <= 0) break;
    v *= Math.sqrt(d / got);
  }
  return v;
}

function bounceOffSegment(b, [x1, y1, x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const t = Math.max(0, Math.min(1, ((b.x - x1) * dx + (b.y - y1) * dy) / len2));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  const ox = b.x - cx;
  const oy = b.y - cy;
  const d2 = ox * ox + oy * oy;
  if (d2 >= BALL_R * BALL_R) return;
  const d = Math.sqrt(d2) || 0.0001;
  // Which side of the wall should the ball be on? The side it came from.
  let nx = d2 ? ox / d : -dy / Math.sqrt(len2);
  let ny = d2 ? oy / d : dx / Math.sqrt(len2);
  b.x = cx + nx * BALL_R;
  b.y = cy + ny * BALL_R;
  const vn = b.vx * nx + b.vy * ny;
  if (vn < 0) {
    b.vx -= (1 + WALL_BOUNCE) * vn * nx;
    b.vy -= (1 + WALL_BOUNCE) * vn * ny;
  }
}

function bounceOffBumper(b, p) {
  const dx = b.x - p.x;
  const dy = b.y - p.y;
  const min = p.r + BALL_R;
  const d2 = dx * dx + dy * dy;
  if (d2 >= min * min) return;
  const d = Math.sqrt(d2) || 0.0001;
  const nx = d2 ? dx / d : 1;
  const ny = d2 ? dy / d : 0;
  b.x = p.x + nx * min;
  b.y = p.y + ny * min;
  const vn = b.vx * nx + b.vy * ny;
  if (vn < 0) {
    b.vx -= (1 + BUMPER_BOUNCE) * vn * nx;
    b.vy -= (1 + BUMPER_BOUNCE) * vn * ny;
  }
}

function collideBalls(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const min = BALL_R * 2;
  const d2 = dx * dx + dy * dy;
  if (d2 >= min * min) return;
  const d = Math.sqrt(d2) || 0.0001;
  const nx = d2 ? dx / d : 1;
  const ny = d2 ? dy / d : 0;
  const overlap = (min - d) / 2;
  a.x -= nx * overlap; a.y -= ny * overlap;
  b.x += nx * overlap; b.y += ny * overlap;
  const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (vn < 0) {
    const j = (-(1 + BALL_BOUNCE) * vn) / 2;
    a.vx -= j * nx; a.vy -= j * ny;
    b.vx += j * nx; b.vy += j * ny;
  }
}

const inSand = (course, x, y) => course.sand.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);

/**
 * balls: [{ id, x, y }] on the course; shot: { id, angle, power } for the ball being struck.
 * Returns { frames, fps, ids, sunk: { id: frameIndex }, balls: [{ id, x, y, sunk }] }.
 * Each frame is [x0, y0, x1, y1, …] in `ids` order (a sunk ball stays at the cup).
 */
function simulate(course, balls, shot) {
  const walls = segments(course);
  const v = launchSpeed(shot.power);
  const bodies = balls.map((b) => ({
    id: b.id, x: b.x, y: b.y, vx: 0, vy: 0, sunk: false,
    ...(b.id === shot.id ? { vx: Math.cos(shot.angle) * v, vy: Math.sin(shot.angle) * v } : {})
  }));
  const frames = [];
  const sunk = {};
  const snap = () => {
    const f = [];
    for (const b of bodies) f.push(Math.round(b.x * 10) / 10, Math.round(b.y * 10) / 10);
    frames.push(f);
  };
  snap();

  const cup = course.hole;
  const maxSteps = Math.round(MAX_SECONDS / DT);
  for (let step = 1; step <= maxSteps; step++) {
    const live = bodies.filter((b) => !b.sunk);
    for (const b of live) {
      const px = b.x;
      const py = b.y;
      // Cup: pull slow balls in, swallow them once they're over it.
      const cx = cup.x - b.x;
      const cy = cup.y - b.y;
      const cd = Math.hypot(cx, cy);
      if (cd < CUP_R && cd > 0.01) {
        b.vx += (cx / cd) * CUP_PULL * DT;
        b.vy += (cy / cd) * CUP_PULL * DT;
      }
      b.x += b.vx * DT;
      b.y += b.vy * DT;
      const speed = Math.hypot(b.vx, b.vy);
      if (speed > 0) {
        const decel = inSand(course, b.x, b.y) ? SAND_DECEL : DECEL;
        const next = Math.max(0, speed - decel * DT) * Math.exp(-DRAG * DT);
        const k = next < REST_SPEED ? 0 : next / speed;
        b.vx *= k; b.vy *= k;
      }
      for (const w of walls) bounceOffSegment(b, w);
      for (const p of course.bumpers) bounceOffBumper(b, p);
      // Safety net: never let a ball escape through a corner.
      if (!onCourse(course, b.x, b.y)) {
        b.x = px; b.y = py;
        b.vx *= -WALL_BOUNCE; b.vy *= -WALL_BOUNCE;
      }
      if (Math.hypot(cup.x - b.x, cup.y - b.y) < CUP_R - BALL_R * 0.4 && Math.hypot(b.vx, b.vy) < SINK_SPEED) {
        b.sunk = true;
        b.x = cup.x; b.y = cup.y; b.vx = 0; b.vy = 0;
        sunk[b.id] = -1; // frame filled in at the next snapshot
      }
    }
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        if (!live[i].sunk && !live[j].sunk) collideBalls(live[i], live[j]);
      }
    }

    const moving = bodies.some((b) => !b.sunk && (b.vx || b.vy));
    if (step % RECORD_EVERY === 0 || !moving) {
      snap();
      for (const id of Object.keys(sunk)) if (sunk[id] === -1) sunk[id] = frames.length - 1;
    }
    if (!moving) break;
  }
  // Anything still rolling at the time limit just stops where it is.
  return {
    frames,
    fps: Math.round(1 / (DT * RECORD_EVERY)),
    ids: bodies.map((b) => b.id),
    sunk,
    balls: bodies.map((b) => ({ id: b.id, x: b.x, y: b.y, sunk: b.sunk }))
  };
}

module.exports = { BALL_R, CUP_R, MAX_TRAVEL, WALL_BOUNCE, simulate, launchSpeed, stoppingDistance };
