/* Turn-Based Soccer pitch renderer, shared by the TV and phones.
   Field units come from the server's map (1000 × 600 for most, bigger for the Mega Stadium;
   always 5:3). Maps can have fixed obstacles (bumpers, wall blocks) and movers, which slide
   along a path while a turn plays and are recorded in the replay frames after the pucks. The TV draws it landscape; phones turn it
   so the player's team always attacks towards the top of the screen. */
(() => {
  // Margin around the field, in field units of a 1000-wide pitch (scaled up with bigger maps so
  // every map has the same shape on screen). MX is the room at the ends for the goals; MY is
  // the strip along the sidelines, kept thin on phones so the pitch is as wide as possible.
  const MX0 = 50;
  const MY_LAND = 24;
  const MY_PORTRAIT = 8;

  function createPitch({ field: initial, teams, names = false }) {
    let field = initial;
    let W = field.w;
    let H = field.h;
    let S = W / 1000; // map scale: line widths and markings grow with the pitch
    let MX = MX0 * S;
    const canvas = h('canvas', { class: 'sc-pitch' });
    const ctx = canvas.getContext('2d');
    let orient = 'land'; // 'land' | 'upL' (team L attacks up) | 'upR'
    let MY = MY_LAND * S;
    let scene = null;
    let raf = 0;
    let movers = []; // where the moving obstacles are between turns: [[x, y], …]

    const view = () => (orient === 'land' ? { w: W + 2 * MX, h: H + 2 * MY } : { w: H + 2 * MY, h: W + 2 * MX });

    // field → view units
    function map(x, y) {
      if (orient === 'land') return [x + MX, y + MY];
      if (orient === 'upL') return [y + MY, W - x + MX];
      return [H - y + MY, x + MX];
    }
    function unmap(vx, vy) {
      if (orient === 'land') return [vx - MX, vy - MY];
      if (orient === 'upL') return [W + MX - vy, vx - MY];
      return [vy - MX, H + MY - vx];
    }
    function fieldTransform(k) {
      if (orient === 'land') ctx.setTransform(k, 0, 0, k, MX * k, MY * k);
      else if (orient === 'upL') ctx.setTransform(0, -k, k, 0, MY * k, (W + MX) * k);
      else ctx.setTransform(0, k, -k, 0, (H + MY) * k, MX * k);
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

    function drawField() {
      // Surround
      ctx.fillStyle = '#1f6b3a';
      ctx.fillRect(-MX, -MY, W + 2 * MX, H + 2 * MY);
      // Stripes
      const n = 10;
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = i % 2 ? '#2f8f4e' : '#34995a';
        ctx.fillRect((i * W) / n, 0, W / n + 0.5, H);
      }
      // Goals (net), tinted with the colour of the team defending them.
      for (const side of ['L', 'R']) {
        const x0 = side === 'L' ? -field.goalDepth : W;
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(x0, field.goalTop, field.goalDepth, field.goalBottom - field.goalTop);
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let y = field.goalTop; y <= field.goalBottom; y += 15) { ctx.moveTo(x0, y); ctx.lineTo(x0 + field.goalDepth, y); }
        for (let x = x0; x <= x0 + field.goalDepth; x += 10) { ctx.moveTo(x, field.goalTop); ctx.lineTo(x, field.goalBottom); }
        ctx.stroke();
        ctx.strokeStyle = teams[side].color;
        ctx.lineWidth = 6;
        ctx.strokeRect(x0, field.goalTop, field.goalDepth, field.goalBottom - field.goalTop);
      }
      // Lines
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 4;
      ctx.strokeRect(0, 0, W, H);
      ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke();
      ctx.beginPath(); ctx.arc(W / 2, H / 2, 80 * S, 0, Math.PI * 2); ctx.stroke();
      const boxH = 300 * S;
      const boxW = 130 * S;
      ctx.strokeRect(0, (H - boxH) / 2, boxW, boxH);
      ctx.strokeRect(W - boxW, (H - boxH) / 2, boxW, boxH);
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath(); ctx.arc(W / 2, H / 2, 5, 0, Math.PI * 2); ctx.fill();
      // Posts
      ctx.fillStyle = '#fff';
      for (const [x, y] of [[0, field.goalTop], [0, field.goalBottom], [W, field.goalTop], [W, field.goalBottom]]) {
        ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill();
      }
      drawObstacles();
    }

    // Fixed obstacles: springy bumpers (bounce > 1) are bright rings, plain posts are grey, and
    // wall blocks are brick.
    function drawObstacles() {
      for (const o of field.obstacles || []) {
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        if (o.kind === 'box') {
          ctx.fillRect(o.x + 4, o.y + 6, o.w, o.h);
          ctx.fillStyle = '#b5523b';
          ctx.fillRect(o.x, o.y, o.w, o.h);
          // brick courses
          ctx.strokeStyle = 'rgba(27,15,59,0.35)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (let y = o.y + 15; y < o.y + o.h; y += 15) { ctx.moveTo(o.x, y); ctx.lineTo(o.x + o.w, y); }
          ctx.stroke();
          ctx.lineWidth = 4;
          ctx.strokeStyle = '#1b0f3b';
          ctx.strokeRect(o.x, o.y, o.w, o.h);
        } else {
          const bumper = (o.bounce ?? 0) > 1;
          ctx.beginPath(); ctx.arc(o.x + 3, o.y + 5, o.r, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = bumper ? '#ff8fd8' : '#9aa5b8';
          ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2); ctx.fill();
          ctx.lineWidth = 5;
          ctx.strokeStyle = '#1b0f3b';
          ctx.stroke();
          if (bumper) {
            ctx.fillStyle = '#fff8ec';
            ctx.beginPath(); ctx.arc(o.x, o.y, o.r * 0.45, 0, Math.PI * 2); ctx.fill();
            ctx.lineWidth = 3;
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    // Movers: hazard-striped discs, so they read as "this one moves".
    function drawMovers(at) {
      (field.movers || []).forEach((m, i) => {
        const p = at?.[i];
        if (!p) return;
        const [x, y] = p;
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.beginPath(); ctx.arc(x + 4, y + 6, m.r, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(x, y, m.r, 0, Math.PI * 2); ctx.clip();
        ctx.fillStyle = '#ffd23f';
        ctx.fillRect(x - m.r, y - m.r, m.r * 2, m.r * 2);
        ctx.strokeStyle = '#1b0f3b';
        ctx.lineWidth = m.r * 0.28;
        ctx.beginPath();
        for (let d = -m.r * 2; d < m.r * 2; d += m.r * 0.6) { ctx.moveTo(x + d, y - m.r); ctx.lineTo(x + d + m.r * 2, y + m.r); }
        ctx.stroke();
        ctx.restore();
        ctx.lineWidth = 5;
        ctx.strokeStyle = '#1b0f3b';
        ctx.beginPath(); ctx.arc(x, y, m.r, 0, Math.PI * 2); ctx.stroke();
      });
    }

    function drawArrow(a) {
      const len = a.power * field.maxTravel * (a.boost ? field.boost : 1);
      const tx = a.x + Math.cos(a.angle) * len;
      const ty = a.y + Math.sin(a.angle) * len;
      if (a.boost && len > field.puckR) {
        // Boosted: a glowing gold band under the arrow.
        ctx.save();
        ctx.globalAlpha = (a.alpha ?? 1) * 0.55;
        ctx.strokeStyle = '#ffb627';
        ctx.lineWidth = a.mine ? 20 : 16;
        ctx.lineCap = 'round';
        ctx.shadowColor = '#ffb627';
        ctx.shadowBlur = 18;
        ctx.beginPath();
        ctx.moveTo(a.x + Math.cos(a.angle) * field.puckR, a.y + Math.sin(a.angle) * field.puckR);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.restore();
      }
      ctx.save();
      ctx.strokeStyle = a.color;
      ctx.fillStyle = a.color;
      ctx.globalAlpha = a.alpha ?? 1;
      ctx.lineWidth = a.mine ? 7 : 5;
      ctx.lineCap = 'round';
      if (a.dashed) ctx.setLineDash([14, 12]);
      if (len > field.puckR) {
        ctx.beginPath();
        ctx.moveTo(a.x + Math.cos(a.angle) * field.puckR, a.y + Math.sin(a.angle) * field.puckR);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.setLineDash([]);
        // head
        const hl = 22;
        ctx.beginPath();
        ctx.moveTo(tx + Math.cos(a.angle) * 6, ty + Math.sin(a.angle) * 6);
        ctx.lineTo(tx - Math.cos(a.angle - 0.5) * hl, ty - Math.sin(a.angle - 0.5) * hl);
        ctx.lineTo(tx - Math.cos(a.angle + 0.5) * hl, ty - Math.sin(a.angle + 0.5) * hl);
        ctx.closePath();
        ctx.fill();
        // ghost puck where it stops (if nothing gets in the way)
        if (a.ghost) {
          ctx.globalAlpha = (a.alpha ?? 1) * 0.6;
          ctx.lineWidth = 3;
          ctx.setLineDash([6, 6]);
          ctx.beginPath(); ctx.arc(tx, ty, field.puckR, 0, Math.PI * 2); ctx.stroke();
        }
      }
      ctx.restore();
    }

    function drawPuck(p, k) {
      ctx.save();
      ctx.globalAlpha = p.off ? 0.45 : 1;
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath(); ctx.arc(p.x + 3, p.y + 5, field.puckR, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = teams[p.team].color;
      ctx.beginPath(); ctx.arc(p.x, p.y, field.puckR, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(27,15,59,0.55)';
      ctx.stroke();
      if (p.me) {
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#fff';
        ctx.beginPath(); ctx.arc(p.x, p.y, field.puckR + 7, 0, Math.PI * 2); ctx.stroke();
      }
      if (p.anchor) {
        // Anchored in: a heavy steel ring.
        ctx.lineWidth = 7;
        ctx.strokeStyle = '#c9d3e0';
        ctx.beginPath(); ctx.arc(p.x, p.y, field.puckR + 4, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#1b0f3b';
        ctx.beginPath(); ctx.arc(p.x, p.y, field.puckR + 8, 0, Math.PI * 2); ctx.stroke();
      }
      if (p.boost) {
        ctx.lineWidth = 5;
        ctx.strokeStyle = '#ffb627';
        ctx.shadowColor = '#ffb627';
        ctx.shadowBlur = 16;
        ctx.beginPath(); ctx.arc(p.x, p.y, field.puckR + 4, 0, Math.PI * 2); ctx.stroke();
        ctx.shadowBlur = 0;
      }
      if (p.active) {
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#ffb627';
        ctx.setLineDash([8, 7]);
        ctx.beginPath(); ctx.arc(p.x, p.y, field.puckR + 6, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }

    function drawBall(b) {
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath(); ctx.arc(b.x + 2, b.y + 4, field.ballR, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(b.x, b.y, field.ballR, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#1b0f3b';
      ctx.stroke();
      ctx.fillStyle = '#1b0f3b';
      ctx.beginPath(); ctx.arc(b.x, b.y, field.ballR * 0.35, 0, Math.PI * 2); ctx.fill();
    }

    /** Team sketches: [{ color, pts: [[x, y], …] }] in field units, with a dark edge so every colour shows on grass. */
    function drawSketches(strokes) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const pass of ['edge', 'ink']) {
        for (const s of strokes) {
          if (!s.pts.length) continue;
          ctx.strokeStyle = pass === 'edge' ? 'rgba(27,15,59,0.55)' : s.color;
          ctx.lineWidth = pass === 'edge' ? 11 : 7;
          ctx.beginPath();
          ctx.moveTo(s.pts[0][0], s.pts[0][1]);
          // A single tap still leaves a dot.
          if (s.pts.length === 1) ctx.lineTo(s.pts[0][0] + 0.1, s.pts[0][1]);
          for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i][0], s.pts[i][1]);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Labels are drawn upright whatever the orientation.
    function drawLabels(pucks, k) {
      ctx.setTransform(k, 0, 0, k, 0, 0);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const p of pucks) {
        const [vx, vy] = map(p.x, p.y);
        ctx.globalAlpha = p.off ? 0.5 : 1;
        ctx.fillStyle = '#1b0f3b';
        ctx.font = `900 ${p.initials.length > 1 ? 20 : 24}px ui-rounded, system-ui, sans-serif`;
        ctx.fillText(p.initials, vx, vy + 1);
        if (p.ready) {
          ctx.fillStyle = '#3ddc97';
          ctx.beginPath(); ctx.arc(vx + 22, vy - 22, 12, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#1b0f3b';
          ctx.font = '900 16px system-ui, sans-serif';
          ctx.fillText('✓', vx + 22, vy - 21);
        }
        if (p.anchor) {
          ctx.fillStyle = '#c9d3e0';
          ctx.beginPath(); ctx.arc(vx + 22, vy + 22, 12, 0, Math.PI * 2); ctx.fill();
          ctx.font = '900 15px system-ui, sans-serif';
          ctx.fillText('⚓', vx + 22, vy + 23);
        }
        if (p.boostReady) {
          ctx.fillStyle = '#ffb627';
          ctx.beginPath(); ctx.arc(vx - 22, vy - 22, 12, 0, Math.PI * 2); ctx.fill();
          ctx.font = '900 15px system-ui, sans-serif';
          ctx.fillText('⚡', vx - 22, vy - 21);
        }
        if (names && p.name) {
          ctx.font = '800 17px ui-rounded, system-ui, sans-serif';
          const tw = ctx.measureText(p.name).width + 14;
          ctx.fillStyle = 'rgba(27,15,59,0.7)';
          ctx.beginPath(); ctx.roundRect(vx - tw / 2, vy + field.puckR + 5, tw, 24, 12); ctx.fill();
          ctx.fillStyle = '#fff8ec';
          ctx.fillText(p.name, vx, vy + field.puckR + 18);
        }
      }
      ctx.globalAlpha = 1;
    }

    function draw() {
      if (!canvas.width) return;
      const k = canvas.width / view().w;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      fieldTransform(k);
      drawField();
      if (!scene) return;
      for (const a of scene.arrows || []) if (a.under) drawArrow(a);
      drawMovers(scene.movers || movers);
      for (const p of scene.pucks) drawPuck(p, k);
      if (scene.trail) {
        scene.trail.forEach((t, i) => {
          ctx.globalAlpha = ((i + 1) / (scene.trail.length + 1)) * 0.45;
          ctx.fillStyle = '#fff';
          ctx.beginPath(); ctx.arc(t.x, t.y, field.ballR * (0.5 + (0.5 * (i + 1)) / scene.trail.length), 0, Math.PI * 2); ctx.fill();
        });
        ctx.globalAlpha = 1;
      }
      if (scene.ball) drawBall(scene.ball);
      if (scene.drawings) drawSketches(scene.drawings);
      for (const a of scene.arrows || []) if (!a.under) drawArrow(a);
      drawLabels(scene.pucks, k);
      if (scene.flash > 0) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = `rgba(255,248,236,${scene.flash * 0.6})`;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
    }

    /**
     * Play a turn: show everyone's arrows for `reveal` ms, then the recorded frames.
     * `base` is the scene at the start (puck metadata + positions).
     * opts.speed slows playback down (0.35 = slow-mo), opts.trail draws a ball trail and
     * opts.flash flashes the screen when the ball crosses the line (replay.goalFrame), and
     * opts.onDone runs once the last frame is drawn.
     */
    function play(replay, base, revealMs, opts = {}) {
      stop();
      const speed = opts.speed || 1;
      const started = performance.now() - (replay.elapsed || 0);
      const index = new Map(replay.ids.map((id, i) => [id, i]));
      const boosted = new Set((replay.moves || []).filter((m) => m.boost && m.power > 0).map((m) => m.id));
      const anchored = new Set((replay.moves || []).filter((m) => m.anchor).map((m) => m.id));
      // Where everything stood when the turn began (frame 0), for the arrow reveal.
      const F0 = replay.frames[0];
      const m0 = 2 + replay.ids.length * 2; // movers come after the pucks in each frame
      const moverCount = Math.max(0, (F0.length - m0) / 2);
      const start = {
        ...base,
        movers: Array.from({ length: moverCount }, (_, i) => [F0[m0 + i * 2], F0[m0 + i * 2 + 1]]),
        ball: { x: F0[0], y: F0[1] },
        pucks: base.pucks.map((p) => {
          const n = index.get(p.id);
          return n == null ? p : { ...p, x: F0[2 + n * 2], y: F0[3 + n * 2], anchor: anchored.has(p.id), ready: false, boostReady: false };
        })
      };
      const arrows = (replay.moves || []).filter((m) => m.power > 0).map((m) => {
        const p = start.pucks.find((q) => q.id === m.id);
        return p && { x: p.x, y: p.y, angle: m.angle, power: m.power, boost: m.boost, color: teams[p.team].color, ghost: false, under: true };
      }).filter(Boolean);
      const last = replay.frames.length - 1;
      const tick = () => {
        const t = performance.now() - started;
        if (t < revealMs) {
          const pulse = 0.6 + 0.4 * Math.sin(t / 120);
          scene = { ...start, arrows: arrows.map((a) => ({ ...a, alpha: pulse })) };
        } else {
          const f = Math.min(last, ((t - revealMs) / 1000) * replay.fps * speed);
          const i = Math.floor(f);
          const j = Math.min(last, i + 1);
          const u = f - i;
          const A = replay.frames[i];
          const B = replay.frames[j];
          const at = (n) => A[n] + (B[n] - A[n]) * u;
          scene = {
            ...base,
            arrows: [],
            movers: Array.from({ length: moverCount }, (_, n) => [at(m0 + n * 2), at(m0 + n * 2 + 1)]),
            ball: { x: at(0), y: at(1) },
            pucks: base.pucks.map((p) => {
              const n = index.get(p.id);
              return n == null ? p : { ...p, x: at(2 + n * 2), y: at(3 + n * 2), boost: boosted.has(p.id) && f < last, anchor: anchored.has(p.id), ready: false, boostReady: false };
            })
          };
          if (opts.trail) {
            scene.trail = [];
            for (let back = 12; back >= 1; back--) {
              const g = f - back * 0.5;
              if (g < 0) continue;
              const gi = Math.floor(g);
              const gj = Math.min(last, gi + 1);
              const gu = g - gi;
              const P = replay.frames[gi];
              const Q = replay.frames[gj];
              scene.trail.push({ x: P[0] + (Q[0] - P[0]) * gu, y: P[1] + (Q[1] - P[1]) * gu });
            }
          }
          if (opts.flash && replay.goalFrame != null && f >= replay.goalFrame) {
            scene.flash = Math.max(0, 1 - (f - replay.goalFrame) / (replay.fps * 0.4));
          }
          if (f >= last) { draw(); raf = 0; opts.onDone?.(); return; }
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
      get orient() { return orient; },
      /** Width / height of the drawn pitch in the current orientation. */
      get aspect() { return view().w / view().h; },
      /** Follow the room's map (from a state message): its field and where the movers are now. */
      setMap(s) {
        movers = s.movers || [];
        if (s.field.id === field.id) return;
        field = s.field;
        W = field.w;
        H = field.h;
        S = W / 1000;
        MX = MX0 * S;
        MY = (orient === 'land' ? MY_LAND : MY_PORTRAIT) * S;
        canvas.style.aspectRatio = `${view().w} / ${view().h}`;
        canvas.width = 0; // force a resize + redraw
        fit();
      },
      setOrient(o) {
        if (o === orient) return;
        orient = o;
        MY = (o === 'land' ? MY_LAND : MY_PORTRAIT) * S;
        canvas.classList.toggle('portrait', o !== 'land');
        canvas.style.aspectRatio = `${view().w} / ${view().h}`;
        canvas.width = 0; // force a resize + redraw
        fit();
      },
      /** Show a static scene. Stops any replay. */
      show(next) { stop(); scene = next; draw(); },
      play,
      stop,
      get playing() { return Boolean(raf); },
      /** Client coordinates → field units. */
      toField(clientX, clientY) {
        const r = canvas.getBoundingClientRect();
        const v = view();
        return unmap(((clientX - r.left) / r.width) * v.w, ((clientY - r.top) / r.height) * v.h);
      }
    };
  }

  /** Puck display list from a state message. A clone is labelled after whoever controls it, numbered from 2 (A2, A3, …). */
  function puckScene(s, meId) {
    const byId = new Map(s.players.map((p) => [p.id, p]));
    return s.pucks.map((pk) => {
      const p = byId.get(pk.owner ?? pk.id);
      const name = p?.name ?? '?';
      return {
        ...pk,
        name: pk.clone ? `${name} #${pk.clone + 1}` : name,
        initials: pk.clone ? `${name.slice(0, 1)}${pk.clone + 1}` : name.slice(0, 2),
        me: meId != null && (pk.id === meId || pk.owner === meId),
        off: p ? !p.connected : true,
        ready: Boolean(pk.ready ?? p?.ready),
        boostReady: s.phase === 'planning' && (pk.clone ? pk.boostIn : p?.boostIn) === 0
      };
    });
  }

  // Field units → metres (the 1000-unit pitch is 100 m long).
  const metres = (u) => Math.round(u / 10);

  // The stats shown at full time, in table order.
  const STATS = [
    { key: 'goals', icon: '⚽', label: 'Goals', get: (p) => p.goals || 0 },
    { key: 'touches', icon: '👟', label: 'Touches', get: (p) => p.stats.touches },
    { key: 'hits', icon: '💥', label: 'Hits', get: (p) => p.stats.hits },
    { key: 'hitsTaken', icon: '🤕', label: 'Got hit', get: (p) => p.stats.hitsTaken },
    { key: 'distance', icon: '🏃', label: 'Distance', get: (p) => p.stats.distance, fmt: (v) => `${metres(v)} m` },
    { key: 'boosts', icon: '⚡', label: 'Boosts', get: (p) => p.stats.boosts }
  ];

  const AWARDS = [
    { stat: 'goals', title: 'Golden Boot', icon: '👑' },
    { stat: 'distance', title: 'Marathon Runner', icon: '🏃' },
    { stat: 'hits', title: 'Bulldozer', icon: '💥' },
    { stat: 'touches', title: 'Ball Magnet', icon: '🧲' },
    { stat: 'hitsTaken', title: 'Punching Bag', icon: '🥴' },
    { stat: 'ownGoals', title: 'Wrong Way', icon: '🙃', get: (p) => p.stats.ownGoals }
  ];

  /** Full-time awards: the leader in each stat (ties share it), skipping stats nobody scored in. */
  function awards(players) {
    const ps = players.filter((p) => p.stats);
    const out = [];
    for (const a of AWARDS) {
      const stat = STATS.find((st) => st.key === a.stat);
      const get = a.get || stat.get;
      const best = Math.max(0, ...ps.map(get));
      if (!best) continue;
      const winners = ps.filter((p) => get(p) === best);
      out.push({ ...a, winners, value: stat?.fmt ? stat.fmt(best) : String(best) });
    }
    return out;
  }

  /**
   * Screen-edge warning in the last few seconds of the aiming countdown. `active()` says whether
   * this screen should be warning right now (e.g. the phone hasn't locked in yet); the time left
   * comes from the shared Timer.
   */
  const HURRY_MS = 5000;
  function hurryFlash(active) {
    const el = h('div', { class: 'sc-hurry', 'aria-hidden': 'true' });
    document.body.append(el);
    let on = false;
    setInterval(() => {
      const left = Timer.deadline == null ? null : Timer.deadline - Date.now();
      const next = left != null && left > 0 && left <= HURRY_MS && Boolean(active());
      if (next === on) return;
      on = next;
      if (on) {
        // Line the pulses up with the countdown's whole seconds.
        el.style.animationDelay = `${-(1000 - (left % 1000))}ms`;
      }
      el.classList.toggle('on', on);
    }, 100);
  }

  window.Pitch = { createPitch, puckScene, awards, hurryFlash, STATS, REVEAL_MS: 1200 };
})();
