/* Skee-Ball: the lane, the target board and a throw's path. Loaded by the server (require),
   which scores every throw, and by the TV (window.Skee), which animates the same path.

   World units are metres. X runs across the lane (left -, right +), Y is up, Z runs up the
   lane away from the player. The lane rises gently to a hump (the ramp) that launches the
   ball into the air towards a tilted board with rings cut into it: 50 in the middle, then 40,
   30, 20, with 10 for anything that drops low, and two 100 pockets in the top corners.

   A throw is { aim, power, spin }:
     aim   -1 … 1   where across the lane it's rolled towards (0 = straight up the middle)
     power 0 … 2.5  how hard (1 = a solid throw that lands around the rings' centre)
     spin  -1 … 1   a little sideways push from the throwing motion (wobble) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Skee = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  const LANE_W = 0.56; // inside the rails
  const BALL_R = 0.045;
  const LANE_LEN = 3.2; // from the foul line to the ramp
  const LANE_RISE = 0.12; // the lane climbs this much by the ramp
  const RAMP_UP = 0.07; // the hump on top of that
  const LAUNCH = (58 * Math.PI) / 180; // the ramp throws the ball up at this angle
  const G = 9.8;
  // The target board: a tilted plane from its bottom edge to its top edge.
  const BOARD = { z0: 3.55, y0: 0.32, z1: 3.95, y1: 1.05, w: 0.56 };
  // Rings on the board, in board coordinates: u across (metres), v up the board (0 bottom … 1 top).
  const CENTER = { u: 0, v: 0.5 };
  const RING_LEN = Math.hypot(BOARD.z1 - BOARD.z0, BOARD.y1 - BOARD.y0); // metres along the board
  const RINGS = [ // radius in metres on the board
    { points: 50, r: 0.06 },
    { points: 40, r: 0.12 },
    { points: 30, r: 0.18 },
    { points: 20, r: 0.25 }
  ];
  const POCKETS = [ // the two 100s, top corners
    { points: 100, u: -0.2, v: 0.9, r: 0.045 },
    { points: 100, u: 0.2, v: 0.9, r: 0.045 }
  ];
  const BALLS = 9;
  const SPEED_MIN = 2.0, SPEED_PER_POWER = 1.8; // m/s at the foul line
  const FRICTION = 0.35; // m/s lost per second rolling

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /** Board (u, v) → world point. */
  function boardPoint(u, v) {
    return { x: u, y: BOARD.y0 + v * (BOARD.y1 - BOARD.y0), z: BOARD.z0 + v * (BOARD.z1 - BOARD.z0) };
  }
  const laneY = (z) => LANE_RISE * (z / LANE_LEN) + RAMP_UP * Math.max(0, (z - (LANE_LEN - 0.4)) / 0.4) ** 2;

  /** Which hole a ball at (u, v) on the board drops into. */
  function scoreAt(u, v) {
    for (const p of POCKETS) if (Math.hypot(u - p.u, (v - p.v) * RING_LEN) < p.r) return { points: 100, hole: p };
    const d = Math.hypot(u - CENTER.u, (v - CENTER.v) * RING_LEN);
    for (const r of RINGS) if (d < r.r) return { points: r.points, hole: { u: CENTER.u, v: CENTER.v, r: r.r } };
    return { points: 10, hole: { u: clamp(u * 0.6, -0.2, 0.2), v: 0.04, r: 0.05 } }; // drops low: the 10 gutter
  }

  function sanitize(t) {
    const aim = Number(t?.aim), power = Number(t?.power), spin = Number(t?.spin);
    if (!Number.isFinite(power) || power <= 0) return null;
    return {
      aim: Number.isFinite(aim) ? clamp(aim, -1, 1) : 0,
      power: clamp(power, 0.15, 2.5),
      spin: Number.isFinite(spin) ? clamp(spin, -1, 1) : 0
    };
  }

  /**
   * Work out a throw: where it lands, its score, and a timeline the TV can sample.
   * Returns { points, land: { u, v }, hole, duration (s), at(t) → { x, y, z, sink } }.
   */
  function simulate(throwIn) {
    const th = sanitize(throwIn) || { aim: 0, power: 1, spin: 0 };
    // 1. Rolling up the lane. The ball heads towards the aimed spot at the ramp, drifts with
    //    spin, and bounces off the rails.
    const v0 = SPEED_MIN + SPEED_PER_POWER * th.power;
    const tLane = (() => { // solve LANE_LEN = v0 t - F t²/2
      const a = FRICTION / 2, disc = v0 * v0 - 4 * a * LANE_LEN;
      return disc > 0 ? (v0 - Math.sqrt(disc)) / (2 * a) : LANE_LEN / Math.max(0.5, v0 / 2);
    })();
    const vRamp = Math.max(0.4, v0 - FRICTION * tLane);
    const half = LANE_W / 2 - BALL_R;
    const xEndRaw = th.aim * half * 0.95 + th.spin * 0.08;
    // Fold the straight-line x into the lane (rail bounces).
    const fold = (x) => {
      const w = half * 2;
      let m = ((x + half) % (2 * w) + 2 * w) % (2 * w);
      if (m > w) m = 2 * w - m;
      return m - half;
    };
    const vxLane = xEndRaw / tLane;

    // 2. Off the ramp: a parabola towards the board.
    const yR = laneY(LANE_LEN) + BALL_R;
    const vz = vRamp * Math.cos(LAUNCH), vy = vRamp * Math.sin(LAUNCH);
    const vxAir = vxLane * 0.6;
    // Board plane: points where (y - y0)/(z - z0) = slope. Find when the ball meets it.
    const slope = (BOARD.y1 - BOARD.y0) / (BOARD.z1 - BOARD.z0);
    let tAir = null;
    for (let t = 0.005; t < 2; t += 0.005) {
      const z = LANE_LEN + vz * t, y = yR + vy * t - 0.5 * G * t * t;
      const boardY = BOARD.y0 + (z - BOARD.z0) * slope;
      if (z >= BOARD.z0 && y <= boardY) { tAir = t; break; }
      if (z < BOARD.z0 && y < BOARD.y0 * 0.6) { tAir = t; break; } // fell short: drops into the 10s
      if (z >= BOARD.z1 + 0.2) { tAir = t; break; } // over the top: hits the net
    }
    tAir = tAir ?? 0.8;
    const zL = LANE_LEN + vz * tAir;
    let v = clamp((zL - BOARD.z0) / (BOARD.z1 - BOARD.z0), -0.2, 1.4);
    let net = false;
    // Too hard: it hits the net and drops low, into the 10s (or a lucky 20).
    if (v > 1.02) { net = true; v = 0.02 + ((th.power * 7.3 + th.aim * 3.1) % 1 + 1) % 1 * 0.2; }
    const u = clamp(fold(xEndRaw) + vxAir * tAir, -BOARD.w / 2 + 0.03, BOARD.w / 2 - 0.03);
    const landV = clamp(v, 0, 1);
    const sc = scoreAt(u, landV);

    // 3. Into the hole (a short roll down the board to it, then it drops away).
    const tRoll = 0.45;
    const tSink = 0.35;
    const land = boardPoint(u, landV);
    const hole = boardPoint(sc.hole.u, sc.hole.v);
    const duration = tLane + tAir + tRoll + tSink;

    function at(t) {
      if (t <= tLane) {
        const z = v0 * t - FRICTION * t * t / 2;
        return { x: fold(vxLane * t), y: laneY(z) + BALL_R, z, sink: 0, phase: 'lane' };
      }
      t -= tLane;
      if (t <= tAir) {
        const k = t / tAir;
        // Bend the parabola so it ends exactly on the landing spot.
        const z = LANE_LEN + vz * t, y = yR + vy * t - 0.5 * G * t * t;
        const x = fold(xEndRaw) + vxAir * t;
        return {
          x: x + (land.x - (fold(xEndRaw) + vxAir * tAir)) * k,
          y: y + (land.y + BALL_R - (yR + vy * tAir - 0.5 * G * tAir * tAir)) * k,
          z: z + (land.z - (LANE_LEN + vz * tAir)) * k,
          sink: 0,
          phase: net ? 'net' : 'air'
        };
      }
      t -= tAir;
      if (t <= tRoll) {
        const k = t / tRoll, e = k * (2 - k);
        return { x: land.x + (hole.x - land.x) * e, y: land.y + (hole.y - land.y) * e + BALL_R, z: land.z + (hole.z - land.z) * e, sink: 0, phase: 'roll' };
      }
      t -= tRoll;
      const k = Math.min(1, t / tSink);
      return { x: hole.x, y: hole.y + BALL_R * (1 - 2 * k), z: hole.z + 0.03 * k, sink: k, phase: 'sink' };
    }

    return {
      points: sc.points,
      land: { u, v: landV },
      net,
      hole: sc.hole,
      duration: Math.round(duration * 1000) / 1000,
      at
    };
  }

  return {
    LANE_W, BALL_R, LANE_LEN, LANE_RISE, RAMP_UP, BOARD, CENTER, RINGS, POCKETS, RING_LEN, BALLS,
    boardPoint, laneY, scoreAt, sanitize, simulate
  };
});
