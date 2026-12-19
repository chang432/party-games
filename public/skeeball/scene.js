/* Skee-Ball: the TV's 3D view, standing at the foul line looking up the lane at the target
   board. A small perspective camera on a 2D canvas: world points (metres, see physics.js)
   are projected through a pinhole camera; everything is drawn back to front.

   create() → { canvas, fit(w, h), setState(s) }. Every ball in s.balls is animated from its
   throw (aim, power, spin) with the same Skee.simulate the server scored it with. */
window.SkeeScene = (() => {
  const S = window.Skee;
  const EYE = { x: 0, y: 1.3, z: -0.45 };
  const LOOK = { x: 0, y: 0.5, z: 3.5 };
  const WOOD = ['#c9894b', '#b97a3f'];

  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
  const norm = (a) => { const l = Math.hypot(a.x, a.y, a.z); return { x: a.x / l, y: a.y / l, z: a.z / l }; };
  const FWD = norm(sub(LOOK, EYE));
  const RIGHT = norm(cross({ x: 0, y: 1, z: 0 }, FWD));
  const UP = cross(FWD, RIGHT);

  function create() {
    const canvas = h('canvas', { class: 'skee-canvas' });
    const ctx = canvas.getContext('2d');
    let W = 800, H = 500, dpr = 1, F = 600;
    let state = null;
    const balls = new Map(); // id → { sim, t0, color, name, points, popped }
    let raf = 0;

    function fit(w, hgt) {
      dpr = window.devicePixelRatio || 1;
      W = Math.max(200, Math.round(w));
      H = Math.max(150, Math.round(hgt));
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      F = Math.min(W * 1.35, H * 2.2);
      kick();
    }

    // ---------- projection ----------

    /** World point → { sx, sy, z (depth), k (pixels per metre there) }, or null behind the eye. */
    let shiftX = 0; // draws the neighbouring (decorative) lanes
    function P(p) {
      const d = sub({ x: p.x + shiftX, y: p.y, z: p.z }, EYE);
      const z = dot(d, FWD);
      if (z < 0.05) return null;
      const k = F / z;
      return { sx: W / 2 + dot(d, RIGHT) * k, sy: H * 0.42 - dot(d, UP) * k, z, k };
    }
    function poly(points, fill, stroke, lw = 1) {
      const pts = points.map(P);
      if (pts.some((q) => !q)) return;
      ctx.beginPath();
      pts.forEach((q, i) => (i ? ctx.lineTo(q.sx, q.sy) : ctx.moveTo(q.sx, q.sy)));
      ctx.closePath();
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
    }
    const v3 = (x, y, z) => ({ x, y, z });

    // ---------- the machine ----------

    function boardCircle(u, v, r, n = 48) {
      const pts = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        pts.push(S.boardPoint(u + Math.cos(a) * r, v + (Math.sin(a) * r) / S.RING_LEN));
      }
      return pts;
    }

    function drawBackdrop() {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#120a2b');
      g.addColorStop(1, '#2a1257');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      // A row of other lanes either side, dimmed, like an arcade.
      for (const k of [-2, -1, 1, 2]) {
        shiftX = k * (S.LANE_W + 0.48);
        drawMachine(true);
      }
      shiftX = 0;
      ctx.fillStyle = 'rgba(14, 8, 36, 0.66)';
      ctx.fillRect(0, 0, W, H);
    }

    function drawMachine(decor = false) {
      const hw = S.LANE_W / 2;
      const B = S.BOARD;
      const L = S.LANE_LEN;

      // Cabinet back wall and the net above the board.
      const cab = hw + 0.14;
      poly([v3(-cab, 0, B.z1 + 0.15), v3(cab, 0, B.z1 + 0.15), v3(cab, 1.75, B.z1 + 0.15), v3(-cab, 1.75, B.z1 + 0.15)], '#1d1240');
      ctx.globalAlpha = 0.35;
      for (let i = 0; i <= 10; i++) {
        const x = -cab + (i / 10) * cab * 2;
        poly([v3(x, B.y1, B.z1 + 0.05), v3(x, 1.7, B.z1 + 0.12)], null, '#b9a8ff', 1);
      }
      for (let j = 0; j <= 6; j++) {
        const y = B.y1 + (j / 6) * (1.7 - B.y1);
        poly([v3(-cab, y, B.z1 + 0.05 + 0.07 * (j / 6)), v3(cab, y, B.z1 + 0.05 + 0.07 * (j / 6))], null, '#b9a8ff', 1);
      }
      ctx.globalAlpha = 1;

      // The target board.
      poly([v3(-B.w / 2, B.y0, B.z0), v3(B.w / 2, B.y0, B.z0), v3(B.w / 2, B.y1, B.z1), v3(-B.w / 2, B.y1, B.z1)], '#2b2f6b', '#0d0a24', 2);
      // Rings, biggest first: coloured bands, each with a dark slot at its bottom.
      const bands = ['#ffd23f', '#3ddc97', '#4cc9f0', '#ff5d73'];
      [...S.RINGS].reverse().forEach((r, i) => {
        poly(boardCircle(S.CENTER.u, S.CENTER.v, r.r + 0.012), '#0d0a24');
        poly(boardCircle(S.CENTER.u, S.CENTER.v, r.r), bands[i % bands.length]);
      });
      poly(boardCircle(S.CENTER.u, S.CENTER.v, S.RINGS[0].r * 0.7), '#0d0a24'); // the 50's hole
      for (const p of S.POCKETS) {
        poly(boardCircle(p.u, p.v, p.r + 0.012), '#ffb627');
        poly(boardCircle(p.u, p.v, p.r), '#0d0a24');
      }
      // The 10 gutter along the bottom of the board.
      poly([v3(-B.w / 2, B.y0 - 0.02, B.z0 - 0.02), v3(B.w / 2, B.y0 - 0.02, B.z0 - 0.02), v3(B.w / 2, B.y0 + 0.08, B.z0 + 0.04), v3(-B.w / 2, B.y0 + 0.08, B.z0 + 0.04)], '#0d0a24', '#ffd23f', 2);
      // Numbers.
      const label = (text, u, v, size, color = '#fff8ec') => {
        if (decor) return;
        const q = P(S.boardPoint(u, v));
        if (!q) return;
        ctx.font = `900 ${Math.max(9, size * q.k)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = Math.max(2, 0.008 * q.k);
        ctx.strokeStyle = '#0d0a24';
        ctx.strokeText(text, q.sx, q.sy);
        ctx.fillStyle = color;
        ctx.fillText(text, q.sx, q.sy);
      };
      S.RINGS.forEach((r, i) => {
        const inner = i ? S.RINGS[i - 1].r : 0;
        if (i) for (const side of [-1, 1]) label(String(r.points), side * (r.r + inner) / 2, S.CENTER.v, 0.04);
      });
      label('50', 0, S.CENTER.v, 0.032, '#ffd23f');
      for (const p of S.POCKETS) label('100', p.u, p.v + (p.r + 0.03) / S.RING_LEN, 0.035, '#ffb627');
      label('10', 0, 0.02, 0.04, '#ffd23f');

      // Side panels of the cabinet around the board.
      for (const s of [-1, 1]) {
        poly([v3(s * B.w / 2, 0, B.z0 - 0.3), v3(s * cab, 0, B.z0 - 0.3), v3(s * cab, 1.75, B.z1 + 0.15), v3(s * B.w / 2, B.y1, B.z1)], '#3a1f7a', '#7d5cff', 2);
      }

      // The gap between the ramp and the board.
      poly([v3(-hw, S.laneY(L), L), v3(hw, S.laneY(L), L), v3(hw, B.y0 - 0.05, B.z0), v3(-hw, B.y0 - 0.05, B.z0)], '#120c2c');

      // The lane: wooden strips from the foul line up to the ramp (drawn in slices for the rise).
      const N = 16;
      for (let i = 0; i < N; i++) {
        const z0 = (i / N) * L, z1 = ((i + 1) / N) * L;
        poly([v3(-hw, S.laneY(z0), z0), v3(hw, S.laneY(z0), z0), v3(hw, S.laneY(z1), z1), v3(-hw, S.laneY(z1), z1)], z1 > L - 0.4 ? '#d9a066' : WOOD[i % 2]);
      }
      ctx.globalAlpha = 0.25;
      for (let k = 1; k < 8; k++) {
        const x = -hw + (k / 8) * hw * 2;
        poly([v3(x, S.laneY(0) + 0.001, 0), v3(x, S.laneY(L) + 0.001, L)], null, '#5a3414', 1);
      }
      ctx.globalAlpha = 1;
      // The ramp's lip.
      poly([v3(-hw, S.laneY(L), L), v3(hw, S.laneY(L), L), v3(hw, S.laneY(L) + 0.025, L + 0.03), v3(-hw, S.laneY(L) + 0.025, L + 0.03)], '#f0c08a', '#5a3414', 1.5);

      // Rails, with a neon strip on top.
      for (const s of [-1, 1]) {
        const x0 = s * hw, x1 = s * (hw + 0.06);
        poly([v3(x0, 0, -0.2), v3(x0, S.laneY(L) + 0.14, L), v3(x0, S.laneY(L), L), v3(x0, 0, 0)], '#4b2a99');
        poly([v3(x0, 0.14, -0.2), v3(x1, 0.14, -0.2), v3(x1, S.laneY(L) + 0.14, L), v3(x0, S.laneY(L) + 0.14, L)], '#ff5d73', '#ffd1da', 1);
      }
      // Foul line.
      poly([v3(-hw, 0.001, 0.02), v3(hw, 0.001, 0.02), v3(hw, 0.001, 0.05), v3(-hw, 0.001, 0.05)], '#fff8ec');
    }

    // ---------- balls ----------

    function drawBall(b, now) {
      const t = (now - b.t0) / 1000;
      if (t < 0) return;
      const end = b.sim.duration;
      const pos = b.sim.at(Math.min(t, end));
      const q = P(pos);
      if (!q) return;
      const r = S.BALL_R * q.k * (1 - 0.6 * pos.sink);
      const alpha = t > end ? Math.max(0, 1 - (t - end) * 3) : 1;
      if (alpha <= 0) return;
      ctx.globalAlpha = alpha;
      // Shadow on the lane while it's rolling or flying over it.
      if (pos.phase === 'lane' || pos.phase === 'air') {
        const gy = pos.z <= S.LANE_LEN ? S.laneY(pos.z) : Math.max(S.laneY(S.LANE_LEN), S.BOARD.y0 - 0.1);
        const sq = P({ x: pos.x, y: gy, z: pos.z });
        if (sq) {
          ctx.beginPath();
          ctx.ellipse(sq.sx, sq.sy, S.BALL_R * sq.k * 1.1, S.BALL_R * sq.k * 0.35, 0, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(0,0,0,0.35)';
          ctx.fill();
        }
      }
      const grad = ctx.createRadialGradient(q.sx - r * 0.35, q.sy - r * 0.4, r * 0.1, q.sx, q.sy, r);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.35, b.color);
      grad.addColorStop(1, shade(b.color));
      ctx.beginPath();
      ctx.arc(q.sx, q.sy, Math.max(1.5, r), 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = Math.max(1, r * 0.12);
      ctx.strokeStyle = 'rgba(13,10,36,0.6)';
      ctx.stroke();
      // Name tag while it's on its way (only near the start, where it's big enough to read).
      if (pos.phase === 'lane' && t < 0.7) {
        ctx.font = `800 ${Math.max(11, r * 0.9)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#0d0a24';
        ctx.strokeText(b.name, q.sx, q.sy - r - 4);
        ctx.fillStyle = b.color;
        ctx.fillText(b.name, q.sx, q.sy - r - 4);
      }
      ctx.globalAlpha = 1;
    }

    function drawPopups(now) {
      let n = 0;
      for (const b of balls.values()) {
        const t = (now - b.t0) / 1000 - b.sim.duration + 0.25;
        if (t < 0 || t > 1.6) continue;
        const side = n % 2 ? 1 : -1;
        const hole = S.boardPoint(side * (S.BOARD.w / 2 + 0.2), b.sim.hole.v);
        const q = P(hole);
        if (!q) continue;
        const rise = t * 40 + (Math.floor(n++ / 2) % 3) * 44;
        const big = b.points >= 50;
        ctx.globalAlpha = Math.min(1, (1.6 - t) * 2);
        ctx.font = `900 ${big ? 36 : 26}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#0d0a24';
        const text = `+${b.points}`;
        ctx.strokeText(text, q.sx, q.sy - 30 - rise);
        ctx.fillStyle = b.points >= 100 ? '#ffb627' : b.color;
        ctx.fillText(text, q.sx, q.sy - 30 - rise);
        ctx.font = '800 14px system-ui, sans-serif';
        ctx.lineWidth = 4;
        ctx.strokeText(b.name, q.sx, q.sy - 2 - rise);
        ctx.fillStyle = '#fff8ec';
        ctx.fillText(b.name, q.sx, q.sy - 2 - rise);
        ctx.globalAlpha = 1;
      }
    }

    function shade(hex) {
      const n = parseInt(hex.slice(1), 16);
      const f = (c) => Math.round(c * 0.45);
      return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
    }

    // ---------- loop ----------

    function draw() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawBackdrop();
      drawMachine();
      const now = performance.now();
      // Far balls first.
      const list = [...balls.values()].map((b) => ({ b, z: b.sim.at(Math.min((now - b.t0) / 1000, b.sim.duration)).z }));
      list.sort((a, b) => b.z - a.z);
      for (const { b } of list) drawBall(b, now);
      drawPopups(now);
    }

    /** The one animation loop (only it schedules frames). */
    function tick() {
      raf = 0;
      draw();
      const now = performance.now();
      for (const [id, b] of balls) if ((now - b.t0) / 1000 > b.sim.duration + 2) balls.delete(id);
      if (balls.size) raf = requestAnimationFrame(tick);
    }
    function kick() { if (!raf) raf = requestAnimationFrame(tick); }

    function setState(s) {
      state = s;
      const now = performance.now();
      for (const ball of s.balls ?? []) {
        if (balls.has(ball.id)) continue;
        const sim = S.simulate(ball);
        if (ball.age > sim.duration * 1000 + 1500) continue;
        const p = s.players.find((pl) => pl.id === ball.by);
        balls.set(ball.id, {
          sim, t0: now - ball.age,
          color: p?.color ?? '#fff', name: p?.name ?? '', points: ball.points
        });
      }
      kick();
    }

    return { canvas, fit, setState, draw };
  }

  return { create };
})();
