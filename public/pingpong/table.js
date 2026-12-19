/* Ping Pong: draws the table, paddles and ball, and animates the ball's flight from the
   server's state. Used by the TV (table across the screen, A on the left) and by the phones
   (table up the screen, your end at the bottom).

   Table coordinates: u runs from A's end (0) to B's end (1); x runs across the table (-1 … 1),
   as seen from A's end (left = -1). The ball can fly a little past an end when it's missed. */
window.PingTable = (() => {
  const BOUNCE_AT = 0.72; // the ball bounces on the receiver's half, this far into its flight
  const BALL = '#ffffff'; // white, so it never matches a player's colour
  const BALL_EDGE = '#1b0f3b';

  /** Where the ball is `t` ms into a flight: { u, x, h } (h = height, 0 on the table). */
  function ballAt(f, t) {
    const k = t / f.dur; // 0 … 1 at the receiver's end, > 1 once it's past them
    const fromU = f.from === 'A' ? 0 : 1;
    const dir = f.from === 'A' ? 1 : -1;
    const u = fromU + dir * k;
    const x = f.x0 + (f.x1 - f.x0) * Math.min(k, 1.15);
    let h;
    if (k < BOUNCE_AT) { const s = k / BOUNCE_AT; h = 4 * s * (1 - s); } // up and over the net…
    else { const s = (k - BOUNCE_AT) / (1 - BOUNCE_AT); h = 0.9 * s * (1.4 - 0.7 * s); } // …bounce, rise to the paddle
    return { u, x, h: Math.max(0, h) };
  }

  /**
   * view: 'tv' | 'A' | 'B' (a phone: that side's end at the bottom).
   * Returns { canvas, fit(w, h), setState(s), tick() }.
   */
  function create(view) {
    const canvas = h('canvas', { class: 'pp-canvas' });
    const ctx = canvas.getContext('2d');
    let W = 300, H = 400, dpr = 1;
    let state = null;
    let flight = null; // { from, to, dur, x0, x1, t0 (local ms), hit }
    let swingFx = { A: -1e9, B: -1e9 }; // when each side last hit (local ms)
    let bounceDone = false;
    let raf = 0;
    const sounds = window.PingSound;

    function fit(w, hgt) {
      dpr = window.devicePixelRatio || 1;
      W = Math.max(100, Math.round(w));
      H = Math.max(100, Math.round(hgt));
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      draw();
    }

    function setState(s) {
      const prevFlight = flight;
      state = s;
      const r = s.rally;
      if (r?.state === 'flight') {
        const t0 = performance.now() - r.age;
        const same = prevFlight && prevFlight.from === r.from && prevFlight.dur === r.dur && prevFlight.x0 === r.x0 && prevFlight.x1 === r.x1 && Math.abs(prevFlight.t0 - t0) < 400;
        if (!same) {
          flight = { from: r.from, to: r.to, dur: r.dur, x0: r.x0, x1: r.x1, t0, hit: r.hit };
          swingFx[r.from] = t0;
          bounceDone = false;
          if (r.age < 300) sounds.hit(r.hit?.power ?? 1);
        }
      } else {
        if (r?.state === 'point' && flight && !flight.ended) { flight.ended = performance.now(); sounds.point(); }
        if (r?.state !== 'point') flight = null;
      }
      if (!raf) raf = requestAnimationFrame(tick);
    }

    /** The one animation loop: draws a frame, and keeps going while anything moves. Only this
        schedules frames (draw() never does), so there's never more than one loop running. */
    function tick() {
      raf = 0;
      draw();
      const now = performance.now();
      let more = false;
      if (flight && !flight.ended) {
        if (!bounceDone && now - flight.t0 >= flight.dur * BOUNCE_AT) { bounceDone = true; sounds.bounce(); }
        more = true;
      } else if (flight?.ended && now - flight.ended < 600) more = true;
      else if (state?.rally?.state === 'serve') more = true; // the waiting ball bobs
      if (more) raf = requestAnimationFrame(tick);
    }

    // ---------- mapping ----------

    const tv = view === 'tv';
    // Table rectangle on screen.
    function table() {
      if (tv) {
        const tw = Math.min(W * 0.86, H * 0.86 * 1.8);
        const th = tw / 1.8;
        return { x: (W - tw) / 2, y: (H - th) / 2, w: tw, h: th };
      }
      const th = Math.min(H * 0.8, W * 0.86 * 1.8);
      const tw = th / 1.8;
      return { x: (W - tw) / 2, y: (H - th) / 2 - H * 0.02, w: tw, h: th };
    }
    /** Table (u, x) → screen point. */
    function toScreen(u, x, T = table()) {
      if (tv) return { sx: T.x + u * T.w, sy: T.y + ((x + 1) / 2) * T.h };
      const near = view === 'A' ? u : 1 - u; // 0 at my end (bottom)
      const side = view === 'A' ? x : -x; // as I face the table
      return { sx: T.x + ((side + 1) / 2) * T.w, sy: T.y + T.h - near * T.h };
    }

    // ---------- drawing ----------

    function draw() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const T = table();
      const s = Math.min(T.w, T.h);

      // Table: blue top, white edges and centre line, the net across the middle.
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(T.x + 6, T.y + 8, T.w, T.h);
      ctx.fillStyle = '#1f6fb5';
      ctx.fillRect(T.x, T.y, T.w, T.h);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = Math.max(2, s * 0.012);
      ctx.strokeRect(T.x, T.y, T.w, T.h);
      ctx.beginPath();
      if (tv) { ctx.moveTo(T.x, T.y + T.h / 2); ctx.lineTo(T.x + T.w, T.y + T.h / 2); }
      else { ctx.moveTo(T.x + T.w / 2, T.y); ctx.lineTo(T.x + T.w / 2, T.y + T.h); }
      ctx.lineWidth = Math.max(1, s * 0.005);
      ctx.stroke();
      ctx.lineWidth = Math.max(3, s * 0.02);
      ctx.strokeStyle = '#e8e8f0';
      ctx.beginPath();
      if (tv) { ctx.moveTo(T.x + T.w / 2, T.y - s * 0.05); ctx.lineTo(T.x + T.w / 2, T.y + T.h + s * 0.05); }
      else { ctx.moveTo(T.x - s * 0.08, T.y + T.h / 2); ctx.lineTo(T.x + T.w + s * 0.08, T.y + T.h / 2); }
      ctx.stroke();

      if (!state || !state.sides?.A) return;
      const now = performance.now();

      // Phones: the hit zone at my end, where the ball should be when I swing.
      const me = view === 'A' || view === 'B' ? view : null;
      if (me && flight && flight.to === me && !flight.ended) {
        const w = state.window;
        const k0 = 1 - w.early / flight.dur, k1 = 1 + w.late / flight.dur;
        const a = toScreen(ballAt(flight, k0 * flight.dur).u, 0, T).sy;
        const b = toScreen(ballAt(flight, k1 * flight.dur).u, 0, T).sy;
        const t = now - flight.t0;
        const inZone = t >= flight.dur - w.early && t <= flight.dur + w.late;
        ctx.fillStyle = inZone ? 'rgba(61,220,151,0.45)' : 'rgba(255,255,255,0.12)';
        ctx.fillRect(T.x - s * 0.06, Math.min(a, b), T.w + s * 0.12, Math.abs(b - a));
      }

      // Paddles: each at its end, following the ball when it's coming their way.
      const ball = flight ? ballAt(flight, Math.min(now, flight.ended ?? now) - flight.t0) : null;
      for (const side of ['A', 'B']) {
        const info = state.sides[side];
        if (!info) continue;
        const coming = flight && flight.to === side && !flight.ended;
        const px = coming ? Math.max(-1.1, Math.min(1.1, ball.x)) : 0;
        const p = toScreen(side === 'A' ? -0.06 : 1.06, px, T);
        const swingAge = now - swingFx[side];
        const r = s * 0.09 * (swingAge < 220 ? 1.25 : 1);
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2);
        ctx.fillStyle = info.color;
        ctx.globalAlpha = info.connected ? 1 : 0.4;
        ctx.fill();
        ctx.lineWidth = Math.max(2, s * 0.012);
        ctx.strokeStyle = '#1b0f3b';
        ctx.stroke();
        ctx.globalAlpha = 1;
        // Name tag beside the paddle.
        ctx.font = `800 ${Math.max(11, s * 0.06)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fff8ec';
        const off = r + Math.max(10, s * 0.06);
        if (tv) ctx.fillText(info.name, p.sx, p.sy + (px <= 0 ? off : -off));
        else if (side !== me) { ctx.textAlign = 'left'; ctx.fillText(info.name, p.sx + r + 8, p.sy); }
      }

      // Ball, with its shadow on the table: higher = bigger and further from the shadow.
      if (ball && (!flight.ended || now - flight.ended < 600)) {
        const g = toScreen(ball.u, ball.x, T);
        const rb = s * 0.035;
        ctx.beginPath();
        ctx.ellipse(g.sx, g.sy, rb * 1.1, rb * 0.7, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fill();
        const lift = ball.h * s * 0.18;
        ctx.beginPath();
        ctx.arc(g.sx, g.sy - lift, rb * (1 + ball.h * 0.45), 0, Math.PI * 2);
        ctx.fillStyle = BALL;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = BALL_EDGE;
        ctx.stroke();
      } else if (state.rally?.state === 'serve') {
        // Ball waiting at the server's end.
        const g = toScreen(state.rally.by === 'A' ? 0.04 : 0.96, 0, T);
        const bob = Math.sin(now / 180) * s * 0.02;
        ctx.beginPath();
        ctx.arc(g.sx, g.sy - s * 0.06 - bob, s * 0.04, 0, Math.PI * 2);
        ctx.fillStyle = BALL;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = BALL_EDGE;
        ctx.stroke();
      }
    }

    return { canvas, fit, setState, draw };
  }

  return { create, ballAt, BOUNCE_AT };
})();

/* Little table-tennis sounds, made on the fly (no audio files). Browsers only allow sound
   after a tap, so call PingSound.unlock() from one. */
window.PingSound = (() => {
  let ac = null;
  let muted = false;
  function unlock() {
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') ac.resume();
    } catch { ac = null; }
  }
  function tock(freq, gain, len) {
    if (!ac || muted || ac.state !== 'running') return;
    const t = ac.currentTime;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.6, t + len);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g).connect(ac.destination);
    o.start(t);
    o.stop(t + len + 0.02);
  }
  return {
    unlock,
    get on() { return Boolean(ac && ac.state === 'running') && !muted; },
    mute(m) { muted = m; },
    hit(power = 1) { tock(900 + 300 * Math.min(power, 2), 0.35, 0.07); },
    bounce() { tock(1500, 0.22, 0.05); },
    point() { tock(440, 0.25, 0.25); }
  };
})();
