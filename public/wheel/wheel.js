/* Wheel of Truth or Dare: draws the wheel on a canvas and animates spins.
   Every slice is the same size. The server picks the slice (uniformly) and the wheel is
   animated to land on it: the pointer is at the top, the wheel turns clockwise. */
window.TodWheel = (() => {
  const TAU = Math.PI * 2;
  const COLORS = {
    truth: ['#4cc9f0', '#3a9bdc'],
    dare: ['#ff5d73', '#e8436b']
  };
  const mod = (a, n) => ((a % n) + n) % n;
  // Fast at first, then a long slow coast to a stop.
  const ease = (t) => 1 - Math.pow(1 - t, 4);

  function createWheel({ onHubClick, onStop } = {}) {
    const canvas = document.createElement('canvas');
    canvas.className = 'wh-canvas';
    const ctx = canvas.getContext('2d');
    let entries = [];
    let highlightId = null;
    let rotation = 0; // radians, clockwise
    let anim = null; // { from, to, start, duration }
    let lastSeq = null;
    let kick = 0; // pointer flick when a slice edge passes it
    let lastSlice = null;
    let hubActive = false;
    let size = 0;
    let raf = 0;

    canvas.addEventListener('click', (e) => {
      if (!hubActive || !onHubClick) return;
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left - r.width / 2;
      const y = e.clientY - r.top - r.height / 2;
      // The whole wheel is the button while it's someone's turn.
      if (Math.hypot(x, y) <= r.width / 2) onHubClick();
    });

    function fit() {
      const w = canvas.clientWidth;
      if (!w) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const px = Math.round(w * dpr);
      if (px !== size) {
        size = px;
        canvas.width = canvas.height = px;
      }
      draw();
    }

    const sliceAngle = () => TAU / Math.max(1, entries.length);
    const sliceUnderPointer = () => (entries.length ? Math.floor(mod(-rotation, TAU) / sliceAngle()) % entries.length : -1);

    function fitText(text, maxW) {
      if (ctx.measureText(text).width <= maxW) return text;
      let lo = 0;
      let hi = text.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (ctx.measureText(`${text.slice(0, mid).trimEnd()}…`).width <= maxW) lo = mid;
        else hi = mid - 1;
      }
      return `${text.slice(0, lo).trimEnd()}…`;
    }

    function draw() {
      if (!size) return;
      const c = size / 2;
      const R = c * 0.9;
      ctx.clearRect(0, 0, size, size);

      // Rim
      ctx.save();
      ctx.translate(c, c);
      ctx.beginPath();
      ctx.arc(0, 0, R + c * 0.06, 0, TAU);
      ctx.fillStyle = '#1b0f3b';
      ctx.fill();

      const n = entries.length;
      const s = sliceAngle();
      if (n === 0) {
        ctx.beginPath();
        ctx.arc(0, 0, R, 0, TAU);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fill();
      }
      const fontPx = Math.max(10, Math.min(R * 0.065, R * s * 0.42));
      ctx.font = `800 ${fontPx}px ui-rounded, "SF Pro Rounded", "Nunito", system-ui, sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      for (let i = 0; i < n; i++) {
        const e = entries[i];
        const a0 = rotation + i * s - Math.PI / 2;
        const a1 = a0 + s;
        const hi = highlightId != null && e.id === highlightId;
        const dim = highlightId != null && !hi;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, R, a0, a1);
        ctx.closePath();
        ctx.fillStyle = hi ? '#ffb627' : COLORS[e.kind][i % 2];
        ctx.globalAlpha = dim ? 0.45 : 1;
        ctx.fill();
        ctx.globalAlpha = 1;
        if (n > 1) {
          ctx.lineWidth = Math.max(1, size * 0.003);
          ctx.strokeStyle = 'rgba(27, 15, 59, 0.55)';
          ctx.stroke();
        }
        // Label along the radius, reading outwards from the hub.
        ctx.save();
        ctx.rotate(a0 + s / 2);
        ctx.fillStyle = dim ? 'rgba(27,15,59,0.6)' : '#1b0f3b';
        const tag = e.kind === 'truth' ? 'T · ' : 'D · ';
        ctx.fillText(fitText(tag + e.text, R * 0.68), R * 0.94, 0);
        ctx.restore();
      }

      // Pegs on the rim
      const pegs = Math.max(n, 12);
      for (let i = 0; i < pegs; i++) {
        const a = rotation + (i * TAU) / pegs - Math.PI / 2;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * (R + c * 0.03), Math.sin(a) * (R + c * 0.03), c * 0.012, 0, TAU);
        ctx.fillStyle = '#fff8ec';
        ctx.fill();
      }

      // Hub
      ctx.beginPath();
      ctx.arc(0, 0, R * 0.2, 0, TAU);
      ctx.fillStyle = '#fff8ec';
      ctx.fill();
      ctx.lineWidth = c * 0.025;
      ctx.strokeStyle = '#1b0f3b';
      ctx.stroke();
      ctx.fillStyle = '#1b0f3b';
      ctx.textAlign = 'center';
      ctx.font = `900 ${R * 0.085}px ui-rounded, "SF Pro Rounded", "Nunito", system-ui, sans-serif`;
      ctx.fillText(hubActive ? 'SPIN' : n ? `${n}` : '✓', 0, R * 0.005);
      ctx.restore();

      // Pointer at the top, flicked back by the pegs.
      ctx.save();
      ctx.translate(c, c - R - c * 0.02);
      ctx.rotate(-kick * 0.5);
      ctx.beginPath();
      ctx.moveTo(-c * 0.07, -c * 0.08);
      ctx.lineTo(c * 0.07, -c * 0.08);
      ctx.lineTo(0, c * 0.1);
      ctx.closePath();
      ctx.fillStyle = '#ffb627';
      ctx.fill();
      ctx.lineWidth = c * 0.015;
      ctx.strokeStyle = '#1b0f3b';
      ctx.stroke();
      ctx.restore();
    }

    function frame(now) {
      raf = 0;
      if (anim) {
        const t = Math.min(1, (now - anim.start) / anim.duration);
        rotation = anim.from + (anim.to - anim.from) * ease(t);
        const slice = sliceUnderPointer();
        if (lastSlice != null && slice !== lastSlice) kick = 1;
        lastSlice = slice;
        if (t >= 1) { anim = null; onStop?.(); }
      }
      kick *= 0.82;
      if (kick < 0.01) kick = 0;
      draw();
      if (anim || kick) raf = requestAnimationFrame(frame);
    }
    const loop = () => { if (!raf) raf = requestAnimationFrame(frame); };

    /** Show these entries; optionally highlight one (the one just picked). */
    function set(list, { highlight = null, active = false } = {}) {
      entries = list;
      highlightId = highlight;
      hubActive = active;
      canvas.classList.toggle('clickable', active);
      if (!anim) draw();
    }

    /** Spin to land on spin.index. `elapsed` lets a reconnecting TV pick up mid-spin. */
    function spinTo(spin, elapsed = 0) {
      if (spin.seq === lastSeq) return;
      lastSeq = spin.seq;
      const s = TAU / spin.count;
      const target = -(spin.index + spin.offset) * s;
      const from = rotation;
      const to = from + spin.turns * TAU + mod(target - from, TAU);
      if (elapsed >= spin.duration || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        anim = null;
        rotation = to;
        draw();
        return;
      }
      anim = { from, to, start: performance.now() - elapsed, duration: spin.duration };
      lastSlice = null;
      loop();
    }

    /** Snap to a finished spin (e.g. the TV reloaded on the result screen). */
    function settle(spin) {
      if (spin.seq === lastSeq) return; // already spinning (or spun) to it: let it finish

      spinTo(spin, Infinity);
    }

    window.addEventListener('resize', fit);
    return { canvas, fit, set, spinTo, settle, get spinning() { return Boolean(anim); } };
  }

  return { createWheel };
})();
