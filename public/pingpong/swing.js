/* Ping Pong: swing detection from the phone's motion sensor (devicemotion).

   A swing is a sharp burst of acceleration in any direction (the phone's own motion, gravity
   taken out). Its peak, divided by IDEAL_PEAK, is the swing's power (1 = a normal, solid swing).
   Needs HTTPS, and on iPhone a "allow motion" prompt that must come from a tap (request()). */
window.PingSwing = (() => {
  const IDEAL_PEAK = 28; // m/s² peak that counts as power 1
  const START = 13; // m/s²: a burst must pass this to count as a swing
  const BURST = 220; // ms: how long a swing's peak is looked for
  const COOLDOWN = 380; // ms between swings
  const MAX_POWER = 2;

  const available = typeof window.DeviceMotionEvent !== 'undefined' && window.isSecureContext;
  const needsPermission = available && typeof window.DeviceMotionEvent.requestPermission === 'function';

  let granted = available && !needsPermission;
  let live = false;
  let listening = false;
  let handler = null;
  const liveWaiters = [];
  let grav = null;
  let burst = null; // { t0, peak }
  let coolUntil = 0;
  let level = 0; // a smoothed reading for a live meter

  const vec = (o) => (o && Number.isFinite(o.x) && Number.isFinite(o.y) && Number.isFinite(o.z) ? { x: o.x, y: o.y, z: o.z } : null);

  function onMotion(e) {
    const ig = vec(e.accelerationIncludingGravity);
    const acc = vec(e.acceleration);
    if (!ig && !acc) return;
    if (!live) { live = true; liveWaiters.splice(0).forEach((f) => f()); }
    const now = performance.now();
    let lin = acc;
    if (!lin) {
      // No gravity-free reading: take a slow average of the raw one as gravity.
      if (!grav) grav = { ...ig };
      else if (!burst) grav = { x: grav.x + (ig.x - grav.x) * 0.08, y: grav.y + (ig.y - grav.y) * 0.08, z: grav.z + (ig.z - grav.z) * 0.08 };
      lin = { x: ig.x - grav.x, y: ig.y - grav.y, z: ig.z - grav.z };
    }
    const mag = Math.hypot(lin.x, lin.y, lin.z);
    level = Math.max(mag, level * 0.85);

    if (!burst) {
      if (now < coolUntil || mag < START || !handler) return;
      burst = { t0: now, peak: mag };
      return;
    }
    burst.peak = Math.max(burst.peak, mag);
    if (now - burst.t0 >= BURST) finish(now);
  }

  function finish(now) {
    const b = burst;
    burst = null;
    coolUntil = now + COOLDOWN;
    handler?.({ p: Math.min(MAX_POWER, b.peak / IDEAL_PEAK), peak: Math.round(b.peak) });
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
    get granted() { return granted; },
    get live() { return live; },
    /** 0 … 1+ : how hard the phone is moving right now (for a meter). */
    get level() { return level / IDEAL_PEAK; },
    onLive(fn) { if (live) fn(); else liveWaiters.push(fn); },
    async request() {
      if (!available) return false;
      if (needsPermission && !granted) {
        try { granted = (await window.DeviceMotionEvent.requestPermission()) === 'granted'; } catch { granted = false; }
      }
      listen();
      return granted;
    },
    /** fn({ p, peak }) on every swing. */
    setHandler(fn) {
      handler = fn;
      burst = null;
      if (fn) listen();
    }
  };
})();
