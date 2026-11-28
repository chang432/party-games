'use strict';

// Beer Pong throw physics, seen from the side. A ping-pong ball is thrown in an arc at a
// waste basket in the middle of the floor, pushed sideways by wind. It can clip the rim and
// bounce out, drop in, or land on the floor. Pure and deterministic, so tests can check it.

const WORLD = { w: 1000, h: 600, floor: 560 };
const BASKET = { x0: 455, x1: 545, top: 462, bottom: 560 };
const BALL_R = 9;
const GRAVITY = 980;
const MAX_SPEED = 950;
const WIND_MAX = 10; // wind strength shown to players, −10…10
const WIND_ACCEL = 15; // units / s² of sideways push per point of wind
const THROW_FROM = { L: { x: 90, y: 430 }, R: { x: 910, y: 430 } };
const RIM_BOUNCE = 0.45;
const FLOOR_BOUNCE = 0.35;
const DT = 1 / 240;
const RECORD_EVERY = 8; // 30 fps playback
const MAX_SECONDS = 5;
const SETTLE_SECONDS = 0.6; // keep animating a made ball while it rattles down

const WALLS = [
  [BASKET.x0, BASKET.top, BASKET.x0, BASKET.bottom],
  [BASKET.x1, BASKET.top, BASKET.x1, BASKET.bottom]
];

function bounceOffSegment(b, [x1, y1, x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((b.x - x1) * dx + (b.y - y1) * dy) / (dx * dx + dy * dy)));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  const ox = b.x - cx;
  const oy = b.y - cy;
  const d2 = ox * ox + oy * oy;
  if (d2 >= BALL_R * BALL_R) return false;
  const d = Math.sqrt(d2) || 0.0001;
  const nx = d2 ? ox / d : (b.vx > 0 ? -1 : 1);
  const ny = d2 ? oy / d : 0;
  b.x = cx + nx * BALL_R;
  b.y = cy + ny * BALL_R;
  const vn = b.vx * nx + b.vy * ny;
  if (vn < 0) {
    b.vx -= (1 + RIM_BOUNCE) * vn * nx;
    b.vy -= (1 + RIM_BOUNCE) * vn * ny;
  }
  return true;
}

/**
 * team: 'L' throws rightwards from the left, 'R' leftwards from the right.
 * angle: radians in the thrower's own frame (0 = straight at the basket, −π/2 = straight up).
 * power: 0…1. wind: −10…10 in the thrower's frame (positive = pushes towards the basket).
 * Returns { frames: [[x, y], …], fps, made, madeFrame }.
 */
function simulateThrow(team, angle, power, wind) {
  const dir = team === 'L' ? 1 : -1;
  const from = THROW_FROM[team];
  const speed = Math.max(0, Math.min(1, power)) * MAX_SPEED;
  const b = { x: from.x, y: from.y, vx: Math.cos(angle) * speed * dir, vy: Math.sin(angle) * speed };
  const windAx = wind * WIND_ACCEL * dir;
  const frames = [[Math.round(b.x), Math.round(b.y)]];
  let made = false;
  let madeStep = 0;
  const maxSteps = Math.round(MAX_SECONDS / DT);
  let step = 1;
  for (; step <= maxSteps; step++) {
    b.vy += GRAVITY * DT;
    if (!made) b.vx += windAx * DT; // no wind inside the basket
    b.x += b.vx * DT;
    b.y += b.vy * DT;
    for (const w of WALLS) bounceOffSegment(b, w);
    if (b.y > WORLD.floor - BALL_R) {
      b.y = WORLD.floor - BALL_R;
      if (b.vy > 0) b.vy = -b.vy * FLOOR_BOUNCE;
      b.vx *= 0.8;
      if (Math.abs(b.vy) < 40) b.vy = 0;
    }
    // In: the whole ball is below the rim and between the walls.
    if (!made && b.y > BASKET.top + BALL_R && b.x > BASKET.x0 && b.x < BASKET.x1) {
      made = true;
      madeStep = step;
    }
    if (step % RECORD_EVERY === 0) frames.push([Math.round(b.x), Math.round(b.y)]);
    if (made && step - madeStep > SETTLE_SECONDS / DT) break;
    if (b.x < -60 || b.x > WORLD.w + 60) break;
    if (b.y >= WORLD.floor - BALL_R - 0.5 && b.vy === 0 && Math.abs(b.vx) < 15) break;
  }
  if (step % RECORD_EVERY) frames.push([Math.round(b.x), Math.round(b.y)]);
  const fps = Math.round(1 / (DT * RECORD_EVERY));
  return { frames, fps, made, madeFrame: made ? Math.ceil(madeStep / RECORD_EVERY) : null };
}

module.exports = {
  WORLD, BASKET, BALL_R, GRAVITY, MAX_SPEED, WIND_MAX, WIND_ACCEL, THROW_FROM,
  simulateThrow
};
