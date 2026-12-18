/* Bow Fight: draws the map, the archers, plans and turn replays on a canvas.
   Shared by the TV (whole map, fit to the width) and the phones (zoomed in to half the map's
   height, scrolled with a slider). It only draws: the server decides what happens. */
(() => {
  const W = window.BowWorld;
  const TEAM_COLORS = { L: '#e2453c', R: '#3d7be2' };
  const TEAM_LIGHT = { L: '#ff8a80', R: '#8fb8ff' };

  function create({ tv = false } = {}) {
    const canvas = document.createElement('canvas');
    canvas.className = 'bf-canvas';
    const ctx = canvas.getContext('2d');

    // ---- world ----
    let seed = null;
    let terrain = null;
    let mountains = [];
    let clouds = [];
    function setSeed(s) {
      if (s == null || s === seed) return;
      seed = s;
      terrain = W.makeTerrain(s);
      const r = W.rng(s ^ 0x5bd1e995);
      mountains = [0, 1].map((layer) => {
        const pts = [];
        const p = r() * 10;
        for (let x = 0; x <= W.WORLD_W; x += 20) {
          pts.push(470 + layer * 90 - 90 * Math.abs(Math.sin(x * 0.0025 + p + layer)) - 30 * Math.sin(x * 0.011 + p * 2));
        }
        return pts;
      });
      clouds = Array.from({ length: 26 }, () => ({ x: r() * W.WORLD_W, y: -800 + r() * 1080, s: 0.6 + r() * 0.8, v: 6 + r() * 10 }));
    }
    const gy = (x) => W.groundY(terrain, x);

    // ---- what's on screen ----
    let archers = []; // [{ id, name, team, color, x, face, hp }]
    let stuck = [];
    let plans = []; // [{ id, move } | { id, shoot }, with style: 'mine' | 'locked' | 'draft']
    let meId = null;
    let showNames = true;

    // ---- replay ----
    let replay = null;
    let playStart = 0;
    let onDone = null;
    let popups = [];
    let hitIdx = 0;

    // ---- view / camera ----
    let cw = 0;
    let ch = 0;
    let dpr = 1;
    let scale = 1;
    let viewW = 0;
    let offY = 0;
    let camX = 0;
    let camTarget = null;
    let follow = true; // follow my arrow / me during a replay (until the player scrolls)
    const zoom = tv ? null : 0.5;
    const px = (n) => n / scale; // n screen pixels, in world units
    const maxCam = () => Math.max(0, W.WORLD_W - viewW);
    const clampCam = (x) => (maxCam() === 0 ? (W.WORLD_W - viewW) / 2 : Math.max(0, Math.min(maxCam(), x)));

    function fit(w, h) {
      cw = Math.max(1, Math.floor(w));
      ch = Math.max(1, Math.floor(h));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = cw * dpr;
      canvas.height = ch * dpr;
      canvas.style.width = `${cw}px`;
      canvas.style.height = `${ch}px`;
      // TV: the whole width of the map, with as much sky above as fits.
      // Phone: zoomed out so half the map's height... i.e. the map fills the bottom half, sky above.
      scale = tv ? Math.min(cw / W.WORLD_W, ch / (W.WORLD_H * 0.75)) : (ch / W.WORLD_H) * zoom;
      viewW = cw / scale;
      offY = ch - W.WORLD_H * scale;
      camX = clampCam(camX);
    }

    function centerOn(x, lead = 0.5, now = false) {
      camTarget = clampCam(x - viewW * lead);
      if (now) { camX = camTarget; camTarget = null; }
    }

    /** For the scroll slider: where the view is, as fractions of the map. */
    function cam() {
      return { frac: maxCam() ? camX / maxCam() : 0, view: Math.min(1, viewW / W.WORLD_W), scrollable: maxCam() > 0 };
    }
    function setCamFrac(f) {
      camX = clampCam(f * maxCam());
      camTarget = null;
      follow = false;
    }

    function set(opts) {
      if (opts.seed !== undefined) setSeed(opts.seed);
      if (opts.archers) archers = opts.archers;
      if (opts.stuck) stuck = opts.stuck;
      if (opts.plans) plans = opts.plans;
      if (opts.meId !== undefined) meId = opts.meId;
      if (opts.showNames !== undefined) showNames = opts.showNames;
    }

    function play(r, done) {
      if (!r || replay?.id === r.id) return;
      replay = r;
      playStart = performance.now();
      onDone = done || null;
      popups = [];
      hitIdx = 0;
      follow = true;
    }
    const playing = () => Boolean(replay);

    // ---- replay state at time t (seconds after the reveal) ----
    function replayArchers(t) {
      const walks = new Map(replay.walks.map((w) => [w.id, w]));
      const planOf = new Map(replay.plans.map((p) => [p.id, p]));
      return replay.start.map((s) => {
        const base = archers.find((a) => a.id === s.id) || { id: s.id };
        const w = walks.get(s.id);
        const plan = planOf.get(s.id);
        let hp = s.hp;
        for (const hit of replay.hits) if (hit.who === s.id && hit.t <= t) hp -= hit.dmg;
        hp = Math.max(0, hp);
        let face = s.face;
        if (plan?.move && t >= 0) face = Math.sign(plan.move);
        if (plan?.shoot) face = plan.shoot.face;
        const x = w && t > 0 ? W.walkX(w, t) : s.x;
        const walking = w && t > 0 && t < w.n * W.STEP_TIME && (w.dieAt == null || t < w.dieAt);
        return { ...base, x, face, hp, walk: walking ? (t / W.STEP_TIME) % 1 : 0 };
      });
    }

    function arrowAt(ar, t) {
      const f = Math.min(t, ar.end.t) * replay.fps;
      const i = Math.min(ar.pts.length - 2, Math.floor(f));
      if (i < 0) return { x: ar.pts[0][0], y: ar.pts[0][1], a: 0 };
      const [x0, y0] = ar.pts[i];
      const [x1, y1] = ar.pts[i + 1];
      const k = Math.min(1, f - i);
      return { x: x0 + (x1 - x0) * k, y: y0 + (y1 - y0) * k, a: Math.atan2(y1 - y0, x1 - x0) };
    }

    // ---- drawing helpers (world units) ----
    function drawSky(time) {
      const g = ctx.createLinearGradient(0, -W.WORLD_H, 0, W.WORLD_H);
      g.addColorStop(0, '#244a8a'); g.addColorStop(0.45, '#3b6fb6'); g.addColorStop(0.8, '#9fc7e8'); g.addColorStop(1, '#f3d9b1');
      ctx.fillStyle = g;
      ctx.fillRect(-4000, -4000, W.WORLD_W + 8000, W.WORLD_H + 8000);
      ctx.fillStyle = '#fff3c4';
      ctx.beginPath(); ctx.arc(camX + viewW * 0.8, -offY / scale + px(70), 46, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffffffcc';
      const span = W.WORLD_W + 300;
      for (const c of clouds) {
        const x = (((c.x + time * c.v) % span) + span) % span - 150;
        for (const [ox, oy, r] of [[0, 0, 28], [26, -10, 34], [56, 0, 26], [28, 8, 24]]) {
          ctx.beginPath(); ctx.arc(x + ox * c.s, c.y + oy * c.s, r * c.s, 0, Math.PI * 2); ctx.fill();
        }
      }
      // Two mountain layers with parallax (only noticeable when the view scrolls).
      [['#7f9cc4', 0.6], ['#6a8a9e', 0.35]].forEach(([col, k], i) => {
        const m = mountains[i];
        ctx.save(); ctx.translate(Math.max(0, camX) * k, 0);
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(-4000, W.WORLD_H); ctx.lineTo(-4000, m[0]);
        m.forEach((y, j) => ctx.lineTo(j * 20, y));
        ctx.lineTo(W.WORLD_W + 4000, m[m.length - 1]); ctx.lineTo(W.WORLD_W + 4000, W.WORLD_H); ctx.fill();
        ctx.restore();
      });
    }

    function drawGround() {
      const t = terrain;
      const edge = (dy) => {
        ctx.lineTo(-4000, t[0] + dy);
        for (let i = 0; i < W.N; i++) ctx.lineTo(i * W.SAMPLE, t[i] + dy);
        ctx.lineTo(W.WORLD_W + 4000, t[W.N - 1] + dy);
      };
      ctx.beginPath(); ctx.moveTo(-4000, W.WORLD_H + 4000); edge(0); ctx.lineTo(W.WORLD_W + 4000, W.WORLD_H + 4000); ctx.closePath();
      const g = ctx.createLinearGradient(0, 300, 0, W.WORLD_H + 200);
      g.addColorStop(0, '#8a5a32'); g.addColorStop(1, '#4e321c');
      ctx.fillStyle = g; ctx.fill();
      ctx.lineJoin = 'round';
      ctx.beginPath(); edge(4); ctx.strokeStyle = '#4caf50'; ctx.lineWidth = 12; ctx.stroke();
      ctx.beginPath(); edge(-1); ctx.strokeStyle = '#7bd66f'; ctx.lineWidth = 4; ctx.stroke();
    }

    function drawArrow(x, y, ang) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      const k = Math.max(1, px(0.9)); // a little bigger when zoomed far out, so it's visible
      ctx.scale(k, k);
      ctx.strokeStyle = '#6b4a2b'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-18, 0); ctx.lineTo(14, 0); ctx.stroke();
      ctx.fillStyle = '#c9ced6'; ctx.beginPath(); ctx.moveTo(20, 0); ctx.lineTo(12, -4); ctx.lineTo(12, 4); ctx.fill();
      ctx.fillStyle = '#f2e6cf';
      ctx.beginPath(); ctx.moveTo(-12, 0); ctx.lineTo(-20, -6); ctx.lineTo(-22, -6); ctx.lineTo(-17, 0); ctx.lineTo(-22, 6); ctx.lineTo(-20, 6); ctx.fill();
      ctx.restore();
    }

    const aimDir = (face, deg) => { const r = (deg * Math.PI) / 180; return { x: Math.cos(r) * face, y: -Math.sin(r) }; };

    function drawArcher(a, pose) {
      const f = { x: a.x, y: gy(a.x) };
      const s = { x: f.x, y: f.y - 56 };
      const hd = { x: f.x, y: f.y - 74, r: 11 };
      const deg = pose ? pose.angle : 8;
      const power = pose ? pose.power : 0;
      const d = aimDir(a.face, deg);
      const p = { x: -d.y, y: d.x };
      const hip = { x: f.x, y: f.y - 30 };
      const swing = Math.sin((a.walk || 0) * Math.PI * 2) * 8;
      const color = TEAM_COLORS[a.team] || '#888';
      const flash = a.flash > 0;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = '#2b2b33'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(f.x - 9 + swing, gy(f.x - 9 + swing)); ctx.lineTo(hip.x, hip.y);
      ctx.lineTo(f.x + 9 - swing, gy(f.x + 9 - swing)); ctx.stroke();
      ctx.strokeStyle = flash ? '#fff' : color; ctx.lineWidth = 14;
      ctx.beginPath(); ctx.moveTo(hip.x, hip.y + 2); ctx.lineTo(s.x, s.y + 2); ctx.stroke();
      ctx.fillStyle = flash ? '#fff' : '#f1c9a0';
      ctx.beginPath(); ctx.arc(hd.x, hd.y, hd.r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(hd.x, hd.y, hd.r + 1, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
      ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(hd.x + 4 * a.face, hd.y + 1, 1.8, 0, Math.PI * 2); ctx.fill();
      const hand = { x: s.x + d.x * 20, y: s.y + d.y * 20 };
      const pull = 4 + power * 16;
      const nock = { x: hand.x - d.x * pull, y: hand.y - d.y * pull };
      const tipA = { x: hand.x + p.x * 24 - d.x * 4, y: hand.y + p.y * 24 - d.y * 4 };
      const tipB = { x: hand.x - p.x * 24 - d.x * 4, y: hand.y - p.y * 24 - d.y * 4 };
      ctx.strokeStyle = '#ddd'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(tipA.x, tipA.y); ctx.lineTo(nock.x, nock.y); ctx.lineTo(tipB.x, tipB.y); ctx.stroke();
      ctx.strokeStyle = '#7a4b22'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(tipA.x, tipA.y); ctx.quadraticCurveTo(hand.x + d.x * 14, hand.y + d.y * 14, tipB.x, tipB.y); ctx.stroke();
      ctx.strokeStyle = '#f1c9a0'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(hand.x, hand.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(nock.x, nock.y); ctx.stroke();
      if (pose) {
        ctx.save(); ctx.translate(nock.x + d.x * 18, nock.y + d.y * 18); ctx.rotate(Math.atan2(d.y, d.x));
        ctx.strokeStyle = '#6b4a2b'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-18, 0); ctx.lineTo(14, 0); ctx.stroke();
        ctx.fillStyle = '#c9ced6'; ctx.beginPath(); ctx.moveTo(20, 0); ctx.lineTo(12, -4); ctx.lineTo(12, 4); ctx.fill();
        ctx.restore();
      }
    }

    function drawGrave(a) {
      const x = a.x;
      const y = gy(x);
      ctx.fillStyle = '#9aa3ad';
      ctx.strokeStyle = '#5d646c'; ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x - 14, y + 2); ctx.lineTo(x - 14, y - 26); ctx.arc(x, y - 26, 14, Math.PI, 0); ctx.lineTo(x + 14, y + 2); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#5d646c'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(x, y - 32); ctx.lineTo(x, y - 14); ctx.moveTo(x - 6, y - 26); ctx.lineTo(x + 6, y - 26); ctx.stroke();
    }

    // Name and HP bar above an archer, a fixed size on screen. `row` lifts the name when it
    // would overlap a neighbour's.
    const tagFont = () => `800 ${px(tv ? 15 : 11)}px system-ui, sans-serif`;
    const tagLabel = (a, isMe) => (isMe ? `▼ ${a.name || 'You'}` : a.name || '');
    function drawTag(a, isMe, row = 0) {
      const headTop = gy(a.x) - 90;
      const w = px(tv ? 54 : 40);
      const bh = px(tv ? 6 : 5);
      let y = headTop - px(4) - bh;
      if (a.hp > 0) {
        ctx.fillStyle = '#000a'; ctx.fillRect(a.x - w / 2 - px(1.5), y - px(1.5), w + px(3), bh + px(3));
        ctx.fillStyle = a.hp > 50 ? '#3ddc97' : a.hp > 25 ? '#ffb627' : '#ff5d73';
        ctx.fillRect(a.x - w / 2, y, (w * a.hp) / W.HP_MAX, bh);
      } else y = gy(a.x) - 44;
      if (!showNames && !isMe) return;
      const label = tagLabel(a, isMe);
      const ly = y - px(4) - row * px(tv ? 17 : 13);
      ctx.font = tagFont();
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.lineWidth = px(3); ctx.strokeStyle = '#000b';
      ctx.strokeText(label, a.x, ly);
      ctx.fillStyle = isMe ? '#fff' : TEAM_LIGHT[a.team] || '#fff';
      ctx.fillText(label, a.x, ly);
    }

    /** Rows for name tags, so names of archers standing close together don't overlap. */
    function tagRows(list) {
      ctx.font = tagFont();
      const placed = [];
      const rows = new Map();
      for (const a of [...list].sort((p, q) => p.x - q.x)) {
        const w = ctx.measureText(tagLabel(a, a.id === meId)).width + px(6);
        let row = 0;
        while (placed.some((p) => p.row === row && Math.abs(p.x - a.x) < (p.w + w) / 2)) row++;
        placed.push({ x: a.x, w, row });
        rows.set(a.id, row);
      }
      return rows;
    }

    /** A planned move: an arrow along the ground, a dot per step, and a faint ghost where it ends. */
    function drawMovePlan(a, steps, color, { ghost = true, dashed = false } = {}) {
      if (!steps) return;
      const dir = Math.sign(steps);
      const endX = a.x + steps * W.STEP_PX;
      const lift = Math.max(16, px(9));
      const yAt = (x) => gy(x) - lift;
      if (ghost) {
        ctx.globalAlpha = 0.3;
        drawArcher({ ...a, x: endX, face: dir, walk: 0, flash: 0 });
        ctx.globalAlpha = 1;
      }
      const tip = Math.max(12, px(9));
      const lineEnd = endX - dir * tip * 0.8;
      ctx.strokeStyle = color; ctx.lineWidth = Math.max(5, px(4)); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (dashed) ctx.setLineDash([px(6), px(6)]);
      ctx.beginPath(); ctx.moveTo(a.x, yAt(a.x));
      for (let x = a.x; (lineEnd - x) * dir > 0; x += dir * 6) ctx.lineTo(x, yAt(x));
      ctx.lineTo(lineEnd, yAt(lineEnd)); ctx.stroke();
      ctx.setLineDash([]);
      const ang = Math.atan2(yAt(endX) - yAt(endX - dir * 8), dir * 8);
      ctx.save(); ctx.translate(endX, yAt(endX)); ctx.rotate(ang);
      ctx.fillStyle = color; ctx.beginPath();
      ctx.moveTo(tip * 0.4, 0); ctx.lineTo(-tip, -tip * 0.75); ctx.lineTo(-tip, tip * 0.75); ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#fff';
      for (let k = 1; k < Math.abs(steps); k++) {
        const x = a.x + dir * k * W.STEP_PX;
        ctx.beginPath(); ctx.arc(x, yAt(x), Math.max(2.5, px(2)), 0, Math.PI * 2); ctx.fill();
      }
    }

    /** The full arc of a shot. Mine is solid white; teammates' are in their colour (dashed while still aiming). */
    function drawArc(a, aim, color, dashed) {
      const pts = W.arc(terrain, a.x, aim);
      ctx.fillStyle = color;
      const r = Math.max(3, px(2.2));
      const every = dashed ? 2 : 1;
      pts.forEach(([x, y], i) => {
        if (i % every) return;
        ctx.globalAlpha = dashed ? 0.7 : 0.9;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      });
      ctx.globalAlpha = 1;
      // Where it lands.
      const [ex, ey] = pts[pts.length - 1];
      ctx.strokeStyle = color; ctx.lineWidth = Math.max(3, px(2));
      const m = Math.max(10, px(7));
      ctx.beginPath(); ctx.moveTo(ex - m, ey - m); ctx.lineTo(ex + m, ey + m); ctx.moveTo(ex + m, ey - m); ctx.lineTo(ex - m, ey + m); ctx.stroke();
    }

    function drawStuck(list, shown) {
      for (const s of list) {
        let x = s.x;
        let y = s.y;
        if (s.on) {
          const a = shown.find((q) => q.id === s.on);
          if (!a) continue;
          x = a.x + s.dx; y = gy(a.x) + s.dy;
        }
        drawArrow(x - Math.cos(s.a) * 12, y - Math.sin(s.a) * 12, s.a);
      }
    }

    // ---- screen overlays ----
    function drawOffscreenMe(a) {
      const sx = (a.x - camX) * scale;
      if (sx > -10 && sx < cw + 10) return;
      const left = sx < 0;
      const y = offY + (gy(a.x) - 60) * scale;
      const dist = Math.round(Math.abs(a.x - (camX + viewW / 2)) / 10);
      const text = left ? `◀ You ${dist} m` : `You ${dist} m ▶`;
      ctx.font = '800 13px system-ui, sans-serif';
      const w = ctx.measureText(text).width + 16;
      const x = left ? 6 : cw - 6 - w;
      ctx.fillStyle = TEAM_COLORS[a.team] || '#444';
      ctx.beginPath(); ctx.roundRect(x, y - 12, w, 24, 12); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(text, x + 8, y + 1);
      ctx.textBaseline = 'alphabetic';
    }

    /** The minimap behind the phone's scroll slider. */
    function drawMini(mc) {
      if (!terrain) return;
      const m = mc.getContext('2d');
      const mw = mc.width;
      const mh = mc.height;
      const sx = mw / W.WORLD_W;
      const sy = (y) => ((y - 200) / (W.WORLD_H - 200)) * mh;
      m.fillStyle = '#5b86c4'; m.fillRect(0, 0, mw, mh);
      m.fillStyle = '#5e3e22'; m.beginPath(); m.moveTo(0, mh);
      for (let i = 0; i < W.N; i += 4) m.lineTo(i * W.SAMPLE * sx, sy(terrain[i]));
      m.lineTo(mw, mh); m.fill();
      const r = 3.5 * (mc.width / Math.max(1, mc.clientWidth));
      for (const a of lastShown) {
        m.fillStyle = a.hp > 0 ? TEAM_LIGHT[a.team] : '#ffffff55';
        m.beginPath(); m.arc(a.x * sx, Math.max(r, sy(gy(a.x) - 40)), a.id === meId ? r * 1.5 : r, 0, Math.PI * 2); m.fill();
        if (a.id === meId) { m.strokeStyle = '#fff'; m.lineWidth = r * 0.5; m.stroke(); }
      }
      for (const ar of lastArrows) {
        m.fillStyle = '#ffd23f';
        m.beginPath(); m.arc(ar.x * sx, Math.max(r, sy(ar.y)), r * 0.8, 0, Math.PI * 2); m.fill();
      }
    }

    // ---- main loop ----
    let lastShown = [];
    let lastArrows = [];
    let last = performance.now();
    function frame(now) {
      requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!terrain || !cw) return;

      // What to show: the replay while one plays, else the current state.
      let shown = archers;
      let flying = [];
      let landed = [];
      let t = null;
      let revealPlans = null;
      if (replay) {
        t = (now - playStart - replay.reveal) / 1000;
        shown = replayArchers(t);
        if (t < 0) revealPlans = replay.plans;
        else {
          for (const ar of replay.arrows) {
            if (t < ar.end.t) flying.push({ ...arrowAt(ar, t), by: ar.by });
            else if (ar.end.kind === 'hit') landed.push({ on: ar.end.who, dx: ar.end.dx, dy: ar.end.dy, a: ar.end.a });
            else if (ar.end.kind === 'ground') landed.push({ x: ar.end.x, y: ar.end.y, a: ar.end.a });
          }
          while (hitIdx < replay.hits.length && replay.hits[hitIdx].t <= t) {
            const hit = replay.hits[hitIdx++];
            const text = hit.kill ? (hit.part === 'head' ? 'HEADSHOT KO!' : 'KO!') : hit.part === 'head' ? `HEADSHOT −${hit.dmg}` : `−${hit.dmg}`;
            popups.push({ x: hit.x, y: hit.y - 30, text, t: 0, gold: hit.part === 'head' || hit.kill });
          }
          if (follow && !tv) {
            const mine = flying.find((f) => f.by === meId);
            const meNow = shown.find((a) => a.id === meId);
            if (mine) centerOn(mine.x);
            else if (meNow?.walk) centerOn(meNow.x);
          }
          if (t > replay.duration + 0.9) {
            replay = null;
            const done = onDone;
            onDone = null;
            done?.();
            shown = archers;
            flying = [];
            landed = [];
          }
        }
      }
      for (const a of shown) a.flash = 0;
      for (const p of popups) p.t += dt;
      popups = popups.filter((p) => p.t < 1.6);

      if (camTarget !== null) {
        camX += (camTarget - camX) * (1 - Math.exp(-dt * 8));
        if (Math.abs(camTarget - camX) < 0.5) { camX = camTarget; camTarget = null; }
      }

      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, -camX * dpr * scale, dpr * offY);
      drawSky(now / 1000);
      drawGround();
      const oldStuck = replay ? stuck.filter((s) => s.turn !== replay.turn) : stuck;
      drawStuck(oldStuck.filter((s) => !s.on), shown);
      drawStuck(landed.filter((s) => !s.on), shown);

      // Plans: while planning (mine and my team's), or everyone's at the reveal.
      const planList = revealPlans ? revealPlans.map((p) => ({ ...p, style: p.id === meId ? 'mine' : 'locked' })) : replay ? [] : plans;
      const poses = new Map();
      for (const p of planList) {
        const a = shown.find((q) => q.id === p.id);
        if (!a || a.hp <= 0) continue;
        if (p.shoot) {
          poses.set(a.id, { ...p.shoot });
          a.face = p.shoot.face;
          // Arcs aren't shown at the reveal: the shot is a surprise until it flies.
          if (!revealPlans) drawArc(a, p.shoot, p.style === 'mine' ? '#ffffff' : p.color || TEAM_LIGHT[a.team], p.style === 'draft');
        } else if (p.move) {
          if (p.style === 'mine' || revealPlans) a.face = Math.sign(p.move);
          drawMovePlan(a, p.move, p.style === 'mine' ? '#ffffff' : TEAM_LIGHT[a.team], { dashed: p.style === 'draft' });
        }
      }

      for (const a of shown) if (a.hp <= 0) drawGrave(a);
      for (const a of shown) if (a.hp > 0) drawArcher(a, poses.get(a.id) || null);
      drawStuck(oldStuck.filter((s) => s.on), shown);
      drawStuck(landed.filter((s) => s.on), shown);
      const rows = tagRows(shown);
      for (const a of shown) drawTag(a, a.id === meId, rows.get(a.id));

      for (const f of flying) drawArrow(f.x, f.y, f.a);
      // Arrows above the top of the view: a marker with the height.
      const top = -offY / scale;
      for (const f of flying) {
        if (f.y >= top - 10) continue;
        const y0 = top + px(36);
        ctx.fillStyle = '#ffb627';
        ctx.beginPath(); ctx.moveTo(f.x, y0); ctx.lineTo(f.x - px(8), y0 + px(14)); ctx.lineTo(f.x + px(8), y0 + px(14)); ctx.fill();
      }

      ctx.textAlign = 'center';
      for (const p of popups) {
        ctx.globalAlpha = Math.min(1, 2 * (1.6 - p.t));
        ctx.font = `900 ${px(p.gold ? 20 : 17)}px system-ui, sans-serif`;
        ctx.lineWidth = px(4); ctx.strokeStyle = '#000a';
        ctx.strokeText(p.text, p.x, p.y - p.t * 50);
        ctx.fillStyle = p.gold ? '#ffd23f' : '#fff';
        ctx.fillText(p.text, p.x, p.y - p.t * 50);
      }
      ctx.globalAlpha = 1;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const meNow = shown.find((a) => a.id === meId);
      if (meNow && !tv) drawOffscreenMe(meNow);
      lastShown = shown;
      lastArrows = flying;
    }
    requestAnimationFrame(frame);

    return { canvas, fit, set, play, playing, centerOn, cam, setCamFrac, drawMini, get terrain() { return terrain; } };
  }

  window.BowView = { create, TEAM_COLORS, TEAM_LIGHT };
})();
