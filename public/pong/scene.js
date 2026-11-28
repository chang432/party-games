/* Beer Pong side-view renderer, shared by the TV and phones.
   World units are 1000 × 600 (from the server). The TV shows the whole room; a phone shows
   its own half, mirrored for Blue so every player throws to the right. */
(() => {
  const AIM_LEN = 190; // world units for a full-power aim arrow

  function createScene({ world, teams, view, names = false }) {
    const canvas = h('canvas', { class: 'pg-scene' });
    const ctx = canvas.getContext('2d');
    const box = { x0: 0, y0: 0, x1: world.w, y1: world.h, flip: false, ...view };
    const W = box.x1 - box.x0;
    const H = box.y1 - box.y0;
    canvas.style.aspectRatio = `${W} / ${H}`;
    const balls = []; // { msg, started }
    const pops = []; // { x, y, text, color, started }
    let wind = null; // { value (thrower frame) } → drifting streaks on phones
    let streaks = [];
    let aim = null; // { angle, power } in the thrower's frame
    let lastPath = null; // [[x, y], …] of this phone's last throw
    let throwers = { L: [], R: [] }; // names for each side (TV)
    let raf = 0;
    let lastT = performance.now();

    const sx = (x) => (box.flip ? box.x1 - x : x - box.x0);
    const sy = (y) => y - box.y0;

    function fit() {
      const r = canvas.getBoundingClientRect();
      if (!r.width) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(r.width * dpr);
      const hh = Math.round(r.height * dpr);
      if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; }
      kick();
    }
    new ResizeObserver(fit).observe(canvas);

    function drawRoom() {
      const g = ctx.createLinearGradient(0, 0, 0, sy(world.floor));
      g.addColorStop(0, '#2a1a55');
      g.addColorStop(1, '#4a2a80');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      // Floor
      ctx.fillStyle = '#8b5a2b';
      ctx.fillRect(0, sy(world.floor), W, H - sy(world.floor));
      ctx.fillStyle = 'rgba(0,0,0,0.15)';
      for (let x = -((box.x0) % 80); x < W; x += 80) ctx.fillRect(x, sy(world.floor), 3, H);
      ctx.fillStyle = '#a06a35';
      ctx.fillRect(0, sy(world.floor), W, 5);
    }

    function drawThrower(team) {
      const from = world.from[team];
      const dir = (team === 'L') !== box.flip ? 1 : -1; // facing direction on screen
      const hx = sx(from.x);
      const hy = sy(from.y);
      const bx = hx - 34 * dir;
      ctx.strokeStyle = teams[team].color;
      ctx.fillStyle = teams[team].color;
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(bx, hy - 30); ctx.lineTo(bx, hy + 55); // body
      ctx.moveTo(bx, hy + 55); ctx.lineTo(bx - 16, sy(world.floor) - 2); // legs
      ctx.moveTo(bx, hy + 55); ctx.lineTo(bx + 16, sy(world.floor) - 2);
      ctx.moveTo(bx, hy - 18); ctx.lineTo(hx, hy); // throwing arm
      ctx.stroke();
      ctx.beginPath(); ctx.arc(bx, hy - 52, 19, 0, Math.PI * 2); ctx.fill();
      if (names && throwers[team].length) {
        ctx.font = '800 17px ui-rounded, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fff8ec';
        ctx.fillText(throwers[team].join(' · '), Math.min(Math.max(bx, 120), W - 120), sy(world.floor) + 26);
      }
    }

    function drawBasket() {
      const b = world.basket;
      const x0 = sx(box.flip ? b.x1 : b.x0);
      const x1 = sx(box.flip ? b.x0 : b.x1);
      const top = sy(b.top);
      const bottom = sy(b.bottom);
      ctx.fillStyle = 'rgba(200, 210, 230, 0.25)';
      ctx.fillRect(x0, top, x1 - x0, bottom - top);
      ctx.strokeStyle = 'rgba(220, 230, 245, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let y = top + 14; y < bottom; y += 14) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
      for (let x = x0 + 15; x < x1; x += 15) { ctx.moveTo(x, top); ctx.lineTo(x, bottom); }
      ctx.stroke();
      ctx.strokeStyle = '#c9d3e6';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x0, top); ctx.lineTo(x0, bottom); ctx.lineTo(x1, bottom); ctx.lineTo(x1, top);
      ctx.stroke();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 8;
      ctx.beginPath(); ctx.moveTo(x0 - 3, top); ctx.lineTo(x0 + 3, top); ctx.moveTo(x1 - 3, top); ctx.lineTo(x1 + 3, top); ctx.stroke();
    }

    function drawBall(x, y, color, alpha = 1) {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#fffdf5';
      ctx.beginPath(); ctx.arc(sx(x), sy(y), world.ballR, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    function ballAt(msg, t) {
      const f = Math.max(0, Math.min(msg.frames.length - 1, (t / 1000) * msg.fps));
      const i = Math.floor(f);
      const j = Math.min(msg.frames.length - 1, i + 1);
      const u = f - i;
      const A = msg.frames[i];
      const B = msg.frames[j];
      return { f, x: A[0] + (B[0] - A[0]) * u, y: A[1] + (B[1] - A[1]) * u };
    }

    function drawWind(dt) {
      if (wind == null) return;
      // Streaks drift across the room at a speed and direction matching the wind.
      const v = wind * 28; // screen units / s, positive = towards the basket (screen right)
      while (streaks.length < 18) streaks.push({ x: Math.random() * W, y: Math.random() * (sy(world.floor) - 40) + 10, len: 20 + Math.random() * 40 });
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const s of streaks) {
        s.x += v * dt * (0.7 + (s.len / 60) * 0.6);
        if (s.x > W + 60) s.x = -60;
        if (s.x < -60) s.x = W + 60;
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x - Math.sign(v || 1) * s.len * Math.min(1, Math.abs(wind) / 4 + 0.15), s.y);
      }
      ctx.stroke();
    }

    function drawAim(team) {
      if (!aim) return;
      const from = world.from[team];
      const hx = sx(from.x);
      const hy = sy(from.y);
      const len = 30 + aim.power * AIM_LEN;
      const dx = Math.cos(aim.angle) * len; // thrower frame = screen frame on phones
      const dy = Math.sin(aim.angle) * len;
      const hue = 120 - aim.power * 120;
      ctx.strokeStyle = `hsl(${hue} 90% 60%)`;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx + dx, hy + dy); ctx.stroke();
      const a = Math.atan2(dy, dx);
      ctx.beginPath();
      ctx.moveTo(hx + dx + Math.cos(a) * 8, hy + dy + Math.sin(a) * 8);
      ctx.lineTo(hx + dx - Math.cos(a - 0.5) * 20, hy + dy - Math.sin(a - 0.5) * 20);
      ctx.lineTo(hx + dx - Math.cos(a + 0.5) * 20, hy + dy - Math.sin(a + 0.5) * 20);
      ctx.closePath();
      ctx.fill();
    }

    function frame() {
      try { draw(); } catch (err) { console.error(err); }
      const busy = balls.length || pops.length || wind != null;
      raf = busy && canvas.width ? requestAnimationFrame(frame) : 0;
    }

    function draw() {
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastT) / 1000);
      lastT = now;
      if (!canvas.width) return;
      const k = canvas.width / W;
      ctx.setTransform(k, 0, 0, k, 0, 0);
      drawRoom();
      drawWind(dt);
      if (lastPath) {
        ctx.strokeStyle = 'rgba(255,255,255,0.3)';
        ctx.lineWidth = 2;
        ctx.setLineDash([3, 8]);
        ctx.beginPath();
        lastPath.forEach(([x, y], i) => (i ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y))));
        ctx.stroke();
        ctx.setLineDash([]);
      }
      drawThrower('L');
      drawThrower('R');
      drawAim(box.flip ? 'R' : 'L');
      // Balls: draw behind the basket front once they're in, so they sit inside it.
      for (let i = balls.length - 1; i >= 0; i--) {
        const b = balls[i];
        const t = now - b.started;
        const p = ballAt(b.msg, t);
        if (b.msg.made && !b.popped && p.f >= b.msg.madeFrame) {
          b.popped = true;
          pops.push({ text: `+1 ${b.msg.name}`, color: teams[b.msg.team].color, started: now });
        }
        // Trail
        for (let back = 1; back <= 4; back++) {
          const q = ballAt(b.msg, t - back * 35);
          drawBall(q.x, q.y, b.msg.color, 0.12 * (5 - back));
        }
        drawBall(p.x, p.y, b.msg.color);
        // Once your ball has landed, leave its path on screen to learn from.
        if (b.mine && p.f >= b.msg.frames.length - 1) { lastPath = b.msg.frames; b.mine = false; }
        if (t > ((b.msg.frames.length - 1) / b.msg.fps) * 1000 + 1500) balls.splice(i, 1);
      }
      drawBasket();
      // "+1 NAME" pops above the basket
      ctx.textAlign = 'center';
      ctx.font = '900 34px ui-rounded, system-ui, sans-serif';
      for (let i = pops.length - 1; i >= 0; i--) {
        const p = pops[i];
        const age = (now - p.started) / 1000;
        if (age > 1.6) { pops.splice(i, 1); continue; }
        ctx.globalAlpha = Math.max(0, 1 - age / 1.6);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, sx((world.basket.x0 + world.basket.x1) / 2), sy(world.basket.top) - 30 - age * 70 - (i % 3) * 34);
      }
      ctx.globalAlpha = 1;
    }
    function kick() {
      if (!raf) { lastT = performance.now(); raf = requestAnimationFrame(frame); }
    }

    return {
      canvas,
      fit,
      /** Animate a throw (from the server's 'throw' event). */
      addThrow(msg, { mine = false } = {}) {
        balls.push({ msg, started: performance.now(), mine });
        kick();
      },
      setWind(value) { wind = value; kick(); },
      setAim(a) { aim = a; kick(); },
      setThrowers(t) { throwers = t; kick(); },
      redraw: kick,
      /** Screen position of the thrower's hand, in client pixels (for drawing the pull-back on phones). */
      clear() { balls.length = 0; pops.length = 0; lastPath = null; aim = null; kick(); }
    };
  }

  window.Pong = { createScene };
})();
