/* Mini Golf course renderer, shared by the TV and phones.
   Courses are on a 1000 × 600 grid (from the server). The TV draws them landscape; phones
   turn them a quarter-turn so the course runs up the screen. */
(() => {
  const W = 1000;
  const H = 600;
  const M = 20; // margin around the grid
  const AIM_SCALE = 420; // arrow length at full power, in course units
  const PREVIEW_AFTER_BOUNCE = 140; // how far the guide line follows the ball after the first bounce

  function createCourse({ physics, names = false }) {
    const canvas = h('canvas', { class: 'gf-course' });
    const ctx = canvas.getContext('2d');
    let orient = 'land'; // 'land' | 'up'
    let course = null;
    let scene = null;
    let raf = 0;
    // The visible window: the current hole's walls plus a margin (zoomed to fit each hole).
    let box = { x0: -M, y0: -M, x1: W + M, y1: H + M };

    const view = () => (orient === 'land'
      ? { w: box.x1 - box.x0, h: box.y1 - box.y0 }
      : { w: box.y1 - box.y0, h: box.x1 - box.x0 });
    const map = (x, y) => (orient === 'land' ? [x - box.x0, y - box.y0] : [y - box.y0, box.x1 - x]);
    const unmap = (vx, vy) => (orient === 'land' ? [vx + box.x0, vy + box.y0] : [box.x1 - vy, vx + box.y0]);
    function gridTransform(k) {
      if (orient === 'land') ctx.setTransform(k, 0, 0, k, -box.x0 * k, -box.y0 * k);
      else ctx.setTransform(0, -k, k, 0, -box.y0 * k, box.x1 * k);
    }
    function applyAspect() {
      const v = view();
      canvas.style.setProperty('--ar', String(v.w / v.h));
      canvas.style.aspectRatio = `${v.w} / ${v.h}`;
    }

    function fit() {
      const r = canvas.getBoundingClientRect();
      if (!r.width) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(r.width * dpr);
      const hh = Math.round(r.height * dpr);
      if (canvas.width !== w || canvas.height !== hh) {
        canvas.width = w;
        canvas.height = hh;
        draw();
      }
    }
    new ResizeObserver(fit).observe(canvas);

    const pathOf = (poly) => {
      ctx.beginPath();
      poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
    };

    function drawCourse() {
      ctx.fillStyle = '#173d24';
      ctx.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
      if (!course) return;
      // Turf with mown stripes
      ctx.save();
      pathOf(course.outline);
      ctx.clip();
      for (let i = 0; i < 20; i++) {
        ctx.fillStyle = i % 2 ? '#3aa55d' : '#41b065';
        ctx.fillRect(i * 50, 0, 50, H);
      }
      // Sand
      for (const [x0, y0, x1, y1] of course.sand) {
        ctx.fillStyle = '#e8d29a';
        ctx.beginPath();
        ctx.roundRect(x0, y0, x1 - x0, y1 - y0, 26);
        ctx.fill();
        ctx.fillStyle = 'rgba(160, 120, 60, 0.25)';
        for (let x = x0 + 12; x < x1; x += 22) for (let y = y0 + 12; y < y1; y += 22) {
          ctx.beginPath(); ctx.arc(x + ((y / 22) % 2) * 8, y, 2, 0, Math.PI * 2); ctx.fill();
        }
      }
      // Tee mat
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath();
      ctx.roundRect(course.tee.x - 26, course.tee.y - 26, 52, 52, 8);
      ctx.fill();
      ctx.restore();

      // Walls around the outline + solid blocks
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#8b5a2b';
      ctx.lineWidth = 10;
      pathOf(course.outline);
      ctx.stroke();
      for (const b of course.blocks) {
        pathOf(b);
        ctx.fillStyle = '#a06a35';
        ctx.fill();
        ctx.stroke();
      }
      // Bumpers
      for (const b of course.bumpers) {
        ctx.fillStyle = '#ff5d73';
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill();
        ctx.lineWidth = 5;
        ctx.strokeStyle = '#fff8ec';
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r - 6, 0, Math.PI * 2); ctx.stroke();
      }
      // Cup
      ctx.fillStyle = '#e8f5ea';
      ctx.beginPath(); ctx.arc(course.hole.x, course.hole.y, physics.cupR + 3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#10160f';
      ctx.beginPath(); ctx.arc(course.hole.x, course.hole.y, physics.cupR, 0, Math.PI * 2); ctx.fill();
    }

    // Where the ball would go on open turf: straight, bouncing off walls and bumpers,
    // shown up to the first bounce plus a little beyond.
    function previewPath(x, y, angle, power) {
      const travel = power * physics.maxTravel;
      const r = physics.ballR;
      const walls = course.walls;
      let vx = Math.cos(angle);
      let vy = Math.sin(angle);
      const pts = [[x, y]];
      let left = travel;
      let bounced = false;
      const step = 3;
      while (left > 0) {
        x += vx * step;
        y += vy * step;
        left -= step;
        let hit = false;
        for (const [x1, y1, x2, y2] of walls) {
          const dx = x2 - x1;
          const dy = y2 - y1;
          const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
          const ox = x - (x1 + t * dx);
          const oy = y - (y1 + t * dy);
          const d = Math.hypot(ox, oy);
          if (d < r && d > 0) {
            const nx = ox / d;
            const ny = oy / d;
            const vn = vx * nx + vy * ny;
            if (vn < 0) { vx -= 2 * vn * nx; vy -= 2 * vn * ny; hit = true; }
          }
        }
        for (const b of course.bumpers) {
          const ox = x - b.x;
          const oy = y - b.y;
          const d = Math.hypot(ox, oy);
          if (d < b.r + r && d > 0) {
            const nx = ox / d;
            const ny = oy / d;
            const vn = vx * nx + vy * ny;
            if (vn < 0) { vx -= 2 * vn * nx; vy -= 2 * vn * ny; hit = true; }
          }
        }
        if (hit) {
          pts.push([x, y]);
          if (bounced) break;
          bounced = true;
          left = Math.min(left * physics.wallBounce * physics.wallBounce, PREVIEW_AFTER_BOUNCE);
        }
      }
      pts.push([x, y]);
      return pts;
    }

    function drawAim(a) {
      if (!a || !(a.power > 0)) return;
      ctx.save();
      // Guide line
      const pts = previewPath(a.x, a.y, a.angle, a.power);
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 3;
      ctx.setLineDash([2, 9]);
      ctx.lineCap = 'round';
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      ctx.setLineDash([]);
      // Power arrow, coloured from green (soft) to red (full)
      const len = Math.max(physics.ballR * 2.2, a.power * AIM_SCALE);
      const tx = a.x + Math.cos(a.angle) * len;
      const ty = a.y + Math.sin(a.angle) * len;
      const hue = 120 - a.power * 120;
      ctx.strokeStyle = `hsl(${hue} 90% 60%)`;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(a.x + Math.cos(a.angle) * physics.ballR * 1.6, a.y + Math.sin(a.angle) * physics.ballR * 1.6);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      const hl = 22;
      ctx.beginPath();
      ctx.moveTo(tx + Math.cos(a.angle) * 8, ty + Math.sin(a.angle) * 8);
      ctx.lineTo(tx - Math.cos(a.angle - 0.5) * hl, ty - Math.sin(a.angle - 0.5) * hl);
      ctx.lineTo(tx - Math.cos(a.angle + 0.5) * hl, ty - Math.sin(a.angle + 0.5) * hl);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    function drawBall(b) {
      const r = physics.ballR;
      ctx.save();
      ctx.globalAlpha = b.off ? 0.5 : 1;
      if (b.current) {
        ctx.strokeStyle = '#ffb627';
        ctx.lineWidth = 3;
        ctx.setLineDash([5, 5]);
        ctx.beginPath(); ctx.arc(b.x, b.y, r + 9, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath(); ctx.arc(b.x + 2, b.y + 3, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = b.color;
      ctx.beginPath(); ctx.arc(b.x, b.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = b.me ? 4 : 2.5;
      ctx.strokeStyle = b.me ? '#fff' : 'rgba(27,15,59,0.7)';
      ctx.stroke();
      ctx.restore();
    }

    // Flag and name tags stay upright whatever the orientation.
    function drawUpright(k) {
      ctx.setTransform(k, 0, 0, k, 0, 0);
      if (course) {
        const [cx, cy] = map(course.hole.x, course.hole.y);
        ctx.strokeStyle = '#fff8ec';
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - 58); ctx.stroke();
        ctx.fillStyle = '#ff5d73';
        ctx.beginPath(); ctx.moveTo(cx, cy - 58); ctx.lineTo(cx + 30, cy - 49); ctx.lineTo(cx, cy - 40); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#1b0f3b';
        ctx.font = '900 12px ui-rounded, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(course.number), cx + 11, cy - 49);
      }
      if (!names || !scene) return;
      ctx.font = '800 15px ui-rounded, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const b of scene.balls) {
        if (!b.name) continue;
        const [vx, vy] = map(b.x, b.y);
        const tw = ctx.measureText(b.name).width + 12;
        ctx.globalAlpha = b.off ? 0.5 : 1;
        ctx.fillStyle = 'rgba(27,15,59,0.72)';
        ctx.beginPath(); ctx.roundRect(vx - tw / 2, vy + physics.ballR + 6, tw, 21, 10); ctx.fill();
        ctx.fillStyle = b.color;
        ctx.fillText(b.name, vx, vy + physics.ballR + 17);
      }
      ctx.globalAlpha = 1;
    }

    function draw() {
      if (!canvas.width) return;
      const k = canvas.width / view().w;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      gridTransform(k);
      drawCourse();
      if (scene) {
        for (const b of scene.balls) drawBall(b);
        drawAim(scene.aim);
      }
      drawUpright(k);
    }

    /** Replay a shot: hold the final aim for `revealMs`, then roll the recorded frames. */
    function play(replay, base, revealMs) {
      stop();
      const started = performance.now() - (replay.elapsed || 0);
      const index = new Map(replay.ids.map((id, i) => [id, i]));
      const shooter = base.balls.find((b) => b.id === replay.shot.id);
      const last = replay.frames.length - 1;
      const tick = () => {
        const t = performance.now() - started;
        if (t < revealMs) {
          scene = { ...base, aim: shooter && { x: shooter.x, y: shooter.y, angle: replay.shot.angle, power: replay.shot.power } };
        } else {
          const f = Math.min(last, ((t - revealMs) / 1000) * replay.fps);
          const i = Math.floor(f);
          const j = Math.min(last, i + 1);
          const u = f - i;
          const A = replay.frames[i];
          const B = replay.frames[j];
          scene = {
            ...base,
            aim: null,
            balls: base.balls
              .filter((b) => !(replay.sunk[b.id] != null && f >= replay.sunk[b.id]))
              .map((b) => {
                const n = index.get(b.id);
                if (n == null) return b;
                return { ...b, current: false, x: A[n * 2] + (B[n * 2] - A[n * 2]) * u, y: A[n * 2 + 1] + (B[n * 2 + 1] - A[n * 2 + 1]) * u };
              })
          };
          if (f >= last) { draw(); raf = 0; return; }
        }
        draw();
        raf = requestAnimationFrame(tick);
      };
      tick();
    }
    function stop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    }

    return {
      canvas,
      fit,
      setOrient(o) {
        if (o === orient) return;
        orient = o;
        canvas.classList.toggle('portrait', o !== 'land');
        applyAspect();
        canvas.width = 0;
        fit();
      },
      setCourse(c) {
        if (course && c && course.number === c.number) return;
        course = c;
        if (c) {
          const xs = c.outline.map((p) => p[0]);
          const ys = c.outline.map((p) => p[1]);
          const pad = 26;
          // Leave headroom above the cup for the flag on the TV.
          box = { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad - (orient === 'land' ? 40 : 0), x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad };
          box.y0 = Math.max(box.y0, -M - 40);
        }
        applyAspect();
        canvas.width = 0;
        fit();
      },
      show(next) { stop(); scene = next; draw(); },
      /** Update just the aim arrow on the current scene (live aiming). */
      aim(a) { if (scene && !raf) { scene = { ...scene, aim: a }; draw(); } },
      play,
      stop,
      toField(clientX, clientY) {
        const r = canvas.getBoundingClientRect();
        const v = view();
        return unmap(((clientX - r.left) / r.width) * v.w, ((clientY - r.top) / r.height) * v.h);
      },
      AIM_SCALE
    };
  }

  /** Ball display list from a state message. */
  function ballScene(s, meId) {
    const byId = new Map(s.players.map((p) => [p.id, p]));
    return s.balls.map((b) => {
      const p = byId.get(b.id);
      return { ...b, name: p?.name ?? '', color: p?.color ?? '#fff', me: b.id === meId, current: b.id === s.currentId, off: p ? !p.connected : true };
    });
  }

  const toParText = (n) => (n === 0 ? 'E' : n > 0 ? `+${n}` : String(n));

  window.Golf = { createCourse, ballScene, toParText, REVEAL_MS: 700 };
})();
