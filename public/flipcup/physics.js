/* Flip Cup: the flick physics, in "cup heights" (the cup is 1 unit tall, the table top is y = 0,
   y grows downward like the screen). Loaded by the server (require), which decides every flip,
   and by the TV and phones (window.FlipCup), which animate it. Same tuning as /flipcup/mockup.

   A flick has a power p (finger speed / IDEAL_FLICK). p = 1 with no wind turns the cup exactly
   half a turn before it lands, which is a flip. Wind pushes the cup sideways and adds spin. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlipCup = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  const TAU = Math.PI * 2;
  const TOP_R = 0.38; // rim radius
  const BOT_R = 0.25; // base radius
  const G = 22; // gravity, cup heights / s²
  const LIFT = 5.5; // launch speed at p = 1
  const WIND_PUSH = 3; // sideways accel per unit of wind
  const WIND_SPIN = 7; // angular accel per unit of wind (≈ ±50° extra turn at full wind)
  const WIND_MAX = 1.2;
  const TOLERANCE = (30 * Math.PI) / 180; // how far from upside down still counts
  const IDEAL_FLICK = 1.6; // finger speed (CSS px per ms) that gives p = 1
  const MAX_POWER = 5;
  const LANE = 2.4; // half the lane's width; the cup can't drift past it
  const FPS = 60;
  const STEPS = 4; // physics substeps per frame
  const SIDE = Math.atan2(1, TOP_R - BOT_R); // the angle at which the cup lies on its side

  /** How far below its centre the cup's lowest point is, at angle a. */
  function lowestOffset(a) {
    const s = Math.sin(a), c = Math.cos(a);
    let m = -Infinity;
    for (const [x, y] of [[-TOP_R, -0.5], [TOP_R, -0.5], [-BOT_R, 0.5], [BOT_R, 0.5]]) m = Math.max(m, x * s + y * c);
    return m;
  }
  const REST_Y = -lowestOffset(0);

  /** Random wind in [-WIND_MAX, WIND_MAX]; gentle winds come up a little more often than strong ones. */
  function randomWind(rand = Math.random) {
    const r = rand() * 2 - 1;
    return Math.round(Math.sign(r) * Math.abs(r) ** 0.8 * WIND_MAX * 100) / 100;
  }

  function windInfo(w) {
    const mph = Math.round(Math.abs(w) * 15);
    if (mph === 0) return { mph, label: 'Calm', dir: 0 };
    return { mph, label: mph < 6 ? 'Light breeze' : mph < 12 ? 'Windy' : 'Gusty!', dir: Math.sign(w) };
  }

  /** Turn finger motion (CSS px per ms) into a flick. Returns null if it isn't an upward flick. */
  function flickFrom(upSpeed, sideSpeed) {
    if (!(upSpeed >= 0.25)) return null;
    return {
      p: Math.min(MAX_POWER, upSpeed / IDEAL_FLICK),
      dir: sideSpeed < -0.6 ? -1 : 1, // leaning left spins the other way
      vx: Math.max(-1, Math.min(1, sideSpeed * 0.3))
    };
  }

  /** Make a flick safe to simulate (it may come from a phone). */
  function sanitize(f) {
    const p = Number(f?.p), vx = Number(f?.vx);
    if (!Number.isFinite(p) || p <= 0 || p > MAX_POWER) return null;
    return { p, dir: f?.dir === -1 ? -1 : 1, vx: Number.isFinite(vx) ? Math.max(-1, Math.min(1, vx)) : 0 };
  }

  /**
   * Fly the cup from its resting spot and let it settle.
   * Returns { frames: [[x, y, angle, squash], …] at FPS, result: 'flip' | 'up' | 'side', turned (degrees), soft }.
   */
  function simulate(flick, wind = 0) {
    const dt = 1 / (FPS * STEPS);
    let x = 0, y = REST_Y, a = 0;
    let vy = -LIFT * (0.6 + 0.4 * flick.p);
    let w = flick.dir * TAU * flick.p;
    let vx = flick.vx * 0.8;
    let squash = 0;
    let phase = 'air';
    let target = 0, result = null, turned = 0, landFrame = 0, settleT = 0;
    const frames = [];
    const r3 = (n) => Math.round(n * 1000) / 1000;

    for (let i = 0; i < FPS * 6; i++) {
      for (let s = 0; s < STEPS; s++) {
        if (phase === 'air') {
          vy += G * dt;
          vx += wind * WIND_PUSH * dt;
          w += wind * WIND_SPIN * dt;
          x = Math.max(-LANE + TOP_R, Math.min(LANE - TOP_R, x + vx * dt));
          y += vy * dt;
          a += w * dt;
          if (vy > 0 && y + lowestOffset(a) >= 0) {
            // Landed: which way up?
            const norm = ((a % TAU) + TAU) % TAU;
            turned = Math.abs(a);
            if (Math.abs(norm - Math.PI) < TOLERANCE) {
              result = 'flip';
              target = a + (Math.PI - norm);
            } else if (norm < 0.6 || norm > TAU - 0.6) {
              result = 'up';
              target = a + (norm < Math.PI ? -norm : TAU - norm);
            } else {
              result = 'side'; // tips onto whichever side is closest
              const options = [SIDE, TAU - SIDE].map((sd) => a + (sd - norm));
              target = options.reduce((b, o) => (Math.abs(o - a) < Math.abs(b - a) ? o : b));
            }
            phase = 'settle';
            landFrame = i;
            w *= 0.35; vx *= 0.3; squash = 1;
          }
        } else {
          settleT += dt;
          w += (-260 * (a - target) - 16 * w) * dt; // damped spring onto the resting pose
          a += w * dt;
          y = -lowestOffset(a);
          vx *= Math.pow(0.02, dt);
          x = Math.max(-LANE + TOP_R, Math.min(LANE - TOP_R, x + vx * dt));
        }
        squash = Math.max(0, squash - dt * 6);
      }
      frames.push([r3(x), r3(y), r3(a), r3(squash)]);
      if (phase === 'settle' && ((Math.abs(a - target) < 0.004 && Math.abs(w) < 0.05) || settleT > 1.5)) break;
    }
    if (!result) { // never came down (can't happen with sane input): call it a miss
      result = 'up'; target = 0; turned = Math.abs(a);
    }
    frames.push([r3(x), r3(-lowestOffset(target)), r3(target), 0]);
    return { frames, fps: FPS, result, turned: Math.round((turned * 180) / Math.PI), soft: turned < Math.PI, landFrame };
  }

  /** What to tell the flipper. */
  function verdict(sim) {
    if (sim.result === 'flip') return { title: 'FLIPPED!', sub: `${sim.turned}°` };
    return {
      title: sim.soft ? 'Too soft' : 'Too hard',
      sub: `${sim.turned}° — ${sim.result === 'up' ? 'landed face up' : 'tipped over'}`
    };
  }

  return {
    TOP_R, BOT_R, G, WIND_MAX, TOLERANCE, IDEAL_FLICK, MAX_POWER, LANE, FPS, REST_Y,
    lowestOffset, randomWind, windInfo, flickFrom, sanitize, simulate, verdict
  };
});
