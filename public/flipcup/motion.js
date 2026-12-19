/* Flip Cup: flip by moving the phone. Jerk the phone straight up, fast, and it counts as a flick.

   Reads the phone's motion sensor (devicemotion). That needs HTTPS, and on iPhone a one-time
   "allow motion" prompt that must come from a tap (request()). Works whichever way the phone is
   held: "up" is measured against gravity, not the screen.

   How a flick is measured: the upward acceleration is added up over the burst into an upward
   speed (m/s). Its peak, divided by IDEAL_SPEED, is the flick's power, so p = 1 (a perfect flip
   with no wind) means reaching IDEAL_SPEED. */
window.FlipMotion = (() => {
  const IDEAL_SPEED = 1.8; // m/s of upward phone speed that gives p = 1
  const START = 6; // m/s² of upward acceleration that starts a flick
  const MIN_SPEED = 0.8; // slower than this (m/s) is just moving the phone around
  const MAX_BURST = 400; // ms: a flick is quick
  const COOLDOWN = 900; // ms after a flick before another can start
  const LEAK = 0.6; // s: the running speed estimate drifts back to 0 this fast (sensor drift)

  const available = typeof window.DeviceMotionEvent !== 'undefined' && window.isSecureContext;
  const needsPermission = available && typeof window.DeviceMotionEvent.requestPermission === 'function';

  let granted = available && !needsPermission; // Android & co. don't ask
  let live = false; // a real sensor reading has arrived
  let listening = false;
  let handler = null; // onFlick({ p, vx, speed })
  const liveWaiters = [];

  // Sensor state.
  let grav = null; // low-passed gravity (from accelerationIncludingGravity), points "up" at rest
  let lastT = 0;
  let vUp = 0; // running estimate of the phone's upward speed (m/s); negative = moving down
  let vSide = 0;
  let burst = null; // { t0, vmax, svAtMax }
  let coolUntil = 0;

  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const vec = (o) => (o && Number.isFinite(o.x) && Number.isFinite(o.y) && Number.isFinite(o.z) ? { x: o.x, y: o.y, z: o.z } : null);

  function onMotion(e) {
    const ig = vec(e.accelerationIncludingGravity);
    if (!ig) return;
    if (!live) { live = true; liveWaiters.splice(0).forEach((f) => f()); }
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.005, lastT ? (now - lastT) / 1000 : (e.interval > 1 ? e.interval / 1000 : e.interval) || 0.016));
    lastT = now;

    // Gravity: follow slowly, and not during a flick (the flick itself would drag it off).
    if (!grav) grav = { ...ig };
    else if (!burst) {
      const k = 0.08;
      grav = { x: grav.x + (ig.x - grav.x) * k, y: grav.y + (ig.y - grav.y) * k, z: grav.z + (ig.z - grav.z) * k };
    }
    const gLen = Math.hypot(grav.x, grav.y, grav.z);
    if (gLen < 3) return; // free fall or nonsense: no idea where "up" is
    const upDir = { x: grav.x / gLen, y: grav.y / gLen, z: grav.z / gLen };

    // The phone's own acceleration, without gravity.
    const lin = vec(e.acceleration) || { x: ig.x - grav.x, y: ig.y - grav.y, z: ig.z - grav.z };
    const up = dot(lin, upDir);
    // Sideways: along the screen's left-right axis, minus any part of it that's "up".
    const side = lin.x - upDir.x * up;

    vUp += up * dt;
    vSide += side * dt;

    if (!burst) {
      const leak = Math.exp(-dt / LEAK);
      vUp *= leak;
      vSide *= leak;
      // Only while actually moving up: stopping a downward move also pushes up, and isn't a flick.
      if (now < coolUntil || up < START || vUp <= 0.1 || !handler) return;
      burst = { t0: now, vmax: vUp, svAtMax: vSide };
    }
    if (vUp > burst.vmax) { burst.vmax = vUp; burst.svAtMax = vSide; }
    // Over once the phone is braking hard (the speed has dropped well off its peak) or it took too long.
    if (vUp < burst.vmax * 0.5 || now - burst.t0 > MAX_BURST) finish(now);
  }

  function finish(now) {
    const b = burst;
    burst = null;
    if (b.vmax < MIN_SPEED || !handler) return;
    coolUntil = now + COOLDOWN;
    handler({
      speed: Math.round(b.vmax * 100) / 100,
      p: Math.min(window.FlipCup?.MAX_POWER ?? 5, b.vmax / IDEAL_SPEED),
      vx: Math.max(-1, Math.min(1, b.svAtMax * 0.4))
    });
  }

  function listen() {
    if (listening || !granted) return;
    listening = true;
    window.addEventListener('devicemotion', onMotion);
  }

  return {
    IDEAL_SPEED,
    /** The browser has the sensor API on a secure page. (Desktops have it too but never send readings.) */
    get available() { return available; },
    /** iPhone: must call request() from a tap first. */
    get needsPermission() { return needsPermission && !granted; },
    get granted() { return granted; },
    /** Readings are arriving, so motion flips will work. */
    get live() { return live; },
    onLive(fn) { if (live) fn(); else liveWaiters.push(fn); },
    /** Ask for motion access (call from a tap). Resolves true if allowed. */
    async request() {
      if (!available) return false;
      if (needsPermission && !granted) {
        try { granted = (await window.DeviceMotionEvent.requestPermission()) === 'granted'; } catch { granted = false; }
      }
      listen();
      return granted;
    },
    /** Start listening (if allowed) and call fn on each flick; null to stop reporting flicks. */
    setHandler(fn) {
      handler = fn;
      burst = null;
      if (fn) listen();
    }
  };
})();
