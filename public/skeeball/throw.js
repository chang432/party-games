/* Skee-Ball: an underhand "bowling" throw from the phone's motion sensor (devicemotion).

   Hold the phone flat in your palm, screen up, top pointing up the lane. Swing your arm back,
   then forward and release (keep hold of the phone!). The forward swing is a strong burst of
   acceleration; its peak, divided by IDEAL_PEAK, is the throw's power (1 = a solid throw that
   lands on the 50). How much of the burst is sideways across the phone (its x axis) becomes a
   little wobble on the ball.
   Needs HTTPS, and on iPhone an "allow motion" prompt that must come from a tap (request()). */
window.SkeeThrow = (() => {
  const IDEAL_PEAK = 22; // m/s² peak that counts as power 1
  const START = 9; // m/s²: a burst must pass this to count as a throw
  const BURST = 320; // ms: how long the throw's peak is looked for
  const COOLDOWN = 900; // ms between throws
  const MAX_POWER = 2.5;

  const available = typeof window.DeviceMotionEvent !== 'undefined' && window.isSecureContext;
  const needsPermission = available && typeof window.DeviceMotionEvent.requestPermission === 'function';

  let granted = available && !needsPermission;
  let live = false;
  let listening = false;
  let handler = null;
  const liveWaiters = [];
  let grav = null;
  let burst = null; // { t0, peak, side }
  let coolUntil = 0;

  const vec = (o) => (o && Number.isFinite(o.x) && Number.isFinite(o.y) && Number.isFinite(o.z) ? { x: o.x, y: o.y, z: o.z } : null);

  function onMotion(e) {
    const ig = vec(e.accelerationIncludingGravity);
    const acc = vec(e.acceleration);
    if (!ig && !acc) return;
    if (!live) { live = true; liveWaiters.splice(0).forEach((f) => f()); }
    const now = performance.now();
    let lin = acc;
    if (!lin) {
      if (!grav) grav = { ...ig };
      else if (!burst) grav = { x: grav.x + (ig.x - grav.x) * 0.08, y: grav.y + (ig.y - grav.y) * 0.08, z: grav.z + (ig.z - grav.z) * 0.08 };
      lin = { x: ig.x - grav.x, y: ig.y - grav.y, z: ig.z - grav.z };
    }
    const mag = Math.hypot(lin.x, lin.y, lin.z);
    if (!burst) {
      if (now < coolUntil || mag < START || !handler) return;
      burst = { t0: now, peak: mag, side: lin.x };
      return;
    }
    if (mag > burst.peak) { burst.peak = mag; burst.side = lin.x; }
    if (now - burst.t0 >= BURST) finish(now);
  }

  function finish(now) {
    const b = burst;
    burst = null;
    coolUntil = now + COOLDOWN;
    handler?.({
      power: Math.min(MAX_POWER, b.peak / IDEAL_PEAK),
      spin: Math.max(-1, Math.min(1, (b.side / b.peak) * 1.2)),
      peak: Math.round(b.peak)
    });
  }

  function listen() {
    if (listening || !granted) return;
    listening = true;
    window.addEventListener('devicemotion', onMotion);
  }

  return {
    IDEAL_PEAK,
    get available() { return available; },
    get needsPermission() { return needsPermission && !granted; },
    get live() { return live; },
    onLive(fn) { if (live) fn(); else liveWaiters.push(fn); },
    async request() {
      if (!available) return false;
      if (needsPermission && !granted) {
        try { granted = (await window.DeviceMotionEvent.requestPermission()) === 'granted'; } catch { granted = false; }
      }
      listen();
      return granted;
    },
    /** fn({ power, spin, peak }) on every throw. */
    setHandler(fn) {
      handler = fn;
      burst = null;
      if (fn) listen();
    }
  };
})();
