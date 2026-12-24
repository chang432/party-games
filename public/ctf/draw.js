/* Capture The Flag: draws the field, players, flags, paths and arms, and plays back a turn.
   Used by the TV and the phones. Field coordinates come from field.js (window.CTF).
   The TV shows the field as is (Red left, Blue right). Phones turn it so the viewer's team is
   at the bottom (orient 'L' or 'R'); text and flags are always drawn upright. */
window.CtfField = (() => {
  const F = window.CTF;
  const COLORS = { L: '#ff5d73', R: '#4cc9f0' };
  const DARK = { L: '#a3263a', R: '#1f7ea3' };

  function createField() {
    const canvas = document.createElement('canvas');
    canvas.className = 'ctf-canvas';
    const ctx = canvas.getContext('2d');
    let scale = 1;
    let dpr = 1;
    let base = null; // { players, flags, meId, paths, arms, draft, draftArm, showLocks, orient }
    let orient = null; // null (TV) | 'L' | 'R' (phone: that team at the bottom)
    let anim = null; // { replay, start, popups }
    let raf = 0;
    let lastReplayId = null;
    let box = { w: 0, h: 0 };

    // View size: rotated on phones (the halves stack top/bottom, the long side runs across).
    const VW = () => (orient ? F.H : F.W);
    const VH = () => (orient ? F.W : F.H);
    /** Field point → view point (unscaled). */
    function toView(x, y) {
      if (orient === 'L') return [y, F.W - x];
      if (orient === 'R') return [y, x];
      return [x, y];
    }
    let cssScale = 1;
    let fillHeight = false;

    /** Size the canvas to fit in w × h CSS pixels, keeping the field's shape. With
        { fillHeight: true } it fills h and may be wider than w (the caller scrolls it). */
    function fit(w, h, opts) {
      if (opts) fillHeight = Boolean(opts.fillHeight);
      if (w) box = { w, h: h || Infinity };
      if (!box.w) return;
      const s = fillHeight ? box.h / VH() : Math.min(box.w / VW(), box.h / VH());
      cssScale = s;
      const cssW = Math.floor(VW() * s);
      const cssH = Math.floor(VH() * s);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      if (canvas.width !== Math.round(cssW * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }
      scale = (cssW / VW()) * dpr;
      draw();
    }

    /** Screen point → field point. */
    function toField(clientX, clientY) {
      const r = canvas.getBoundingClientRect();
      const u = ((clientX - r.left) / r.width) * VW();
      const v = ((clientY - r.top) / r.height) * VH();
      if (orient === 'L') return { x: F.W - v, y: u };
      if (orient === 'R') return { x: v, y: u };
      return { x: u, y: v };
    }

    /** Field point → CSS pixels from the canvas's top-left corner (e.g. to scroll to a player). */
    function toCss(x, y) {
      const [u, v] = toView(x, y);
      return { left: u * cssScale, top: v * cssScale };
    }

    /** The field transform (field units → device pixels, rotated for phones). */
    function fieldTransform() {
      if (orient === 'L') ctx.setTransform(0, -scale, scale, 0, 0, F.W * scale);
      else if (orient === 'R') ctx.setTransform(0, scale, scale, 0, 0, 0);
      else ctx.setTransform(scale, 0, 0, scale, 0, 0);
    }

    /** Draw something upright at a field point: fn draws around (0, 0) in unrotated units. */
    function upright(x, y, fn) {
      const [u, v] = toView(x, y);
      ctx.save();
      ctx.setTransform(scale, 0, 0, scale, u * scale, v * scale);
      fn();
      ctx.restore();
    }

    // ---------- pieces ----------

    function drawGround() {
      ctx.fillStyle = '#23663f';
      ctx.fillRect(0, 0, F.W, F.H);
      // Mown stripes
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      for (let y = 0; y < F.H; y += 86) ctx.fillRect(0, y, F.W, 43);
      // Team tints
      ctx.fillStyle = 'rgba(255, 93, 115, 0.13)';
      ctx.fillRect(0, 0, F.MID, F.H);
      ctx.fillStyle = 'rgba(76, 201, 240, 0.13)';
      ctx.fillRect(F.MID, 0, F.MID, F.H);
      // Border
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.strokeRect(3, 3, F.W - 6, F.H - 6);
      // Middle line
      ctx.save();
      ctx.setLineDash([22, 14]);
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#fff8ec';
      ctx.beginPath();
      ctx.moveTo(F.MID, 0);
      ctx.lineTo(F.MID, F.H);
      ctx.stroke();
      ctx.restore();
      // Safe zones around the flags
      for (const team of F.TEAMS) {
        const z = F.SAFE[team];
        ctx.save();
        ctx.fillStyle = 'rgba(255, 248, 236, 0.1)';
        ctx.fillRect(z.x, z.y, z.w, z.h);
        ctx.setLineDash([12, 9]);
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(255, 248, 236, 0.75)';
        ctx.strokeRect(z.x + 2, z.y + 2, z.w - 4, z.h - 4);
        ctx.restore();
        // Label just inside the edge that faces the middle.
        const lx = team === 'L' ? z.x + z.w - 14 : z.x + 14;
        upright(lx, z.y + z.h / 2, () => {
          ctx.fillStyle = 'rgba(255, 248, 236, 0.7)';
          ctx.font = '900 13px ui-rounded, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('SAFE', 0, 0);
        });
      }
      // Jails
      for (const team of F.TEAMS) for (const j of F.JAILS[team]) {
        ctx.fillStyle = 'rgba(27, 15, 59, 0.55)';
        ctx.fillRect(j.x, j.y, j.w, j.h);
        ctx.strokeStyle = COLORS[team];
        ctx.lineWidth = 5;
        ctx.strokeRect(j.x + 2.5, j.y + 2.5, j.w - 5, j.h - 5);
      }
    }

    function drawJailBars() {
      for (const team of F.TEAMS) for (const j of F.JAILS[team]) {
        ctx.strokeStyle = 'rgba(255,255,255,0.4)';
        ctx.lineWidth = 3;
        for (let x = j.x + 12; x < j.x + j.w - 6; x += 12) {
          ctx.beginPath();
          ctx.moveTo(x, j.y + 5);
          ctx.lineTo(x, j.y + j.h - 5);
          ctx.stroke();
        }
        // Label at the back of the jail, clear of the prisoners at the front.
        upright(team === 'L' ? j.x + 24 : j.x + j.w - 24, j.y + j.h / 2, () => {
          ctx.font = '900 15px ui-rounded, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = 5;
          ctx.strokeStyle = '#1b0f3b';
          ctx.strokeText('JAIL', 0, 0);
          ctx.fillStyle = '#fff8ec';
          ctx.fillText('JAIL', 0, 0);
        });
      }
    }

    /** Prisoners stand body to body in a chain out of the jail: a link where each pair touches. */
    function drawChains(players, positions) {
      for (const team of F.TEAMS) {
        const chain = players.filter((p) => p.team === team).map((p) => positions.get(p.id))
          .filter((at) => at?.jailed).sort((a, b) => a.x - b.x);
        ctx.save();
        ctx.lineCap = 'round';
        for (let i = 1; i < chain.length; i++) {
          const x = (chain[i - 1].x + chain[i].x) / 2;
          const y = chain[i].y;
          for (const [style, width] of [['#1b0f3b', 8], ['#d9dce6', 4]]) {
            ctx.strokeStyle = style;
            ctx.lineWidth = width;
            ctx.beginPath();
            ctx.moveTo(x - 3, y);
            ctx.lineTo(x + 3, y);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    function drawBolt(size) {
      ctx.beginPath();
      [[0.15, -1], [-0.6, 0.15], [-0.05, 0.15], [-0.15, 1], [0.6, -0.2], [0.05, -0.2]]
        .forEach(([x, y], i) => (i ? ctx.lineTo(x * size, y * size) : ctx.moveTo(x * size, y * size)));
      ctx.closePath();
      ctx.fill();
    }

    /** A speed boost lying on the field, or (small) the badge of a player holding one. */
    function drawBoost(x, y, r) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#ffe14d';
      ctx.fill();
      ctx.lineWidth = r / 5;
      ctx.strokeStyle = '#1b0f3b';
      ctx.stroke();
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = '#1b0f3b';
      drawBolt(r * 0.7);
      ctx.restore();
    }

    function drawFlag(team, x, y, carried) {
      upright(x, y, () => drawFlagShape(team, carried));
    }

    function drawFlagShape(team, carried) {
      ctx.save();
      if (carried) ctx.translate(10, -14);
      if (!carried) {
        ctx.beginPath();
        ctx.ellipse(0, 4, 14, 5, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.fill();
      }
      ctx.strokeStyle = '#fff8ec';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 4);
      ctx.lineTo(0, -34);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(2, -34);
      ctx.lineTo(30, -25);
      ctx.lineTo(2, -16);
      ctx.closePath();
      ctx.fillStyle = COLORS[team];
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#1b0f3b';
      ctx.stroke();
      ctx.restore();
    }

    function drawPath(pts, team, { dashed = false, alpha = 1, width = 5 } = {}) {
      if (!pts || pts.length < 2) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.setLineDash(dashed ? [10, 10] : []);
      ctx.strokeStyle = 'rgba(27,15,59,0.55)';
      ctx.lineWidth = width + 4;
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      ctx.strokeStyle = COLORS[team];
      ctx.lineWidth = width;
      ctx.stroke();
      // Arrow head at the end
      const [x1, y1] = pts[pts.length - 1];
      const [x0, y0] = pts[Math.max(0, pts.length - 4)];
      const a = Math.atan2(y1 - y0, x1 - x0);
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x1 + Math.cos(a) * 10, y1 + Math.sin(a) * 10);
      ctx.lineTo(x1 + Math.cos(a + 2.4) * 12, y1 + Math.sin(a + 2.4) * 12);
      ctx.lineTo(x1 + Math.cos(a - 2.4) * 12, y1 + Math.sin(a - 2.4) * 12);
      ctx.closePath();
      ctx.fillStyle = COLORS[team];
      ctx.fill();
      ctx.restore();
    }

    function drawPlayer(p, x, y, opts) {
      upright(x, y, () => drawPlayerShape(p, opts));
    }

    function drawPlayerShape(p, { me = false, locked = false, faded = false, boost = false, boosting = false } = {}) {
      ctx.globalAlpha = faded ? 0.45 : 1;
      if (boosting) {
        ctx.beginPath();
        ctx.arc(0, 0, F.R + 7, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 225, 77, 0.75)';
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(0, 3, F.R, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, F.R, 0, Math.PI * 2);
      ctx.fillStyle = COLORS[p.team];
      ctx.fill();
      ctx.lineWidth = me ? 5 : 3;
      ctx.strokeStyle = me ? '#fff8ec' : DARK[p.team];
      ctx.stroke();
      ctx.fillStyle = '#1b0f3b';
      ctx.font = '900 16px ui-rounded, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.label ?? (p.name || '?')[0], 0, 1);
      if (boost) drawBoost(-F.R * 0.85, -F.R * 0.85, 8);
      if (locked) {
        ctx.beginPath();
        ctx.arc(F.R * 0.85, -F.R * 0.85, 8, 0, Math.PI * 2);
        ctx.fillStyle = '#3ddc97';
        ctx.fill();
        ctx.fillStyle = '#1b0f3b';
        ctx.font = '900 11px system-ui, sans-serif';
        ctx.fillText('✓', F.R * 0.85, -F.R * 0.85 + 1);
      }
    }

    function drawName(p, x, y) {
      upright(x, y, () => {
        ctx.font = '800 13px ui-rounded, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(27,15,59,0.8)';
        ctx.strokeText(p.name, 0, F.R + 3);
        ctx.fillStyle = '#fff8ec';
        ctx.fillText(p.name, 0, F.R + 3);
      });
    }

    function drawPopup(text, x, y, age, color) {
      const t = Math.min(1, age / 1200);
      upright(x, y, () => {
        ctx.globalAlpha = 1 - t * t;
        ctx.font = '900 22px ui-rounded, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.lineWidth = 5;
        ctx.strokeStyle = '#1b0f3b';
        const yy = -F.R - 8 - t * 30;
        ctx.strokeText(text, 0, yy);
        ctx.fillStyle = color;
        ctx.fillText(text, 0, yy);
      });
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

    /** Arms out: a thick bar from the player's centre with a hand at the end. */
    function drawArm(from, to, team, { alpha = 1, dashed = false } = {}) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineCap = 'round';
      ctx.setLineDash(dashed ? [8, 8] : []);
      ctx.strokeStyle = '#1b0f3b';
      ctx.lineWidth = 11;
      ctx.beginPath();
      ctx.moveTo(from[0], from[1]);
      ctx.lineTo(to[0], to[1]);
      ctx.stroke();
      ctx.strokeStyle = COLORS[team];
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(to[0], to[1], 7, 0, Math.PI * 2);
      ctx.fillStyle = '#fff8ec';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = COLORS[team];
      ctx.stroke();
      ctx.restore();
    }

    // ---------- scene ----------

    /** positions: Map id → { x, y, jailed }; carriers: { L, R } (flag team → carrier id) */
    function scene(positions, carriers, extra = {}) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      fieldTransform();
      drawGround();
      if (extra.sketches?.length) drawSketches(extra.sketches);
      const players = base?.players ?? [];
      for (const arm of extra.arms ?? []) {
        const pl = players.find((p) => p.id === arm.id);
        if (pl) drawArm(arm.from, arm.to, pl.team, arm.style);
      }
      for (const path of extra.paths ?? []) {
        const pl = players.find((p) => p.id === path.id);
        if (pl) drawPath(path.pts, pl.team, path.style);
      }
      for (const side of F.TEAMS) {
        const at = F.BOOST_SPOT[side];
        if (extra.boosts?.[side]) upright(at.x, at.y, () => drawBoost(0, 0, F.BOOST_R));
      }
      for (const team of F.TEAMS) {
        if (!carriers[team]) drawFlag(team, F.FLAG_HOME[team].x, F.FLAG_HOME[team].y, false);
      }
      const order = [...players].sort((a, b) => (a.id === base?.meId) - (b.id === base?.meId));
      for (const p of order) {
        const at = positions.get(p.id);
        if (!at) continue;
        drawPlayer(p, at.x, at.y, { me: p.id === base?.meId, locked: base?.showLocks && p.locked, faded: !p.connected && !at.jailed, boost: at.boost, boosting: !at.jailed && extra.boosting?.includes(p.id) });
      }
      drawJailBars();
      drawChains(players, positions);
      for (const p of order) {
        const at = positions.get(p.id);
        if (at && !at.jailed) drawName(p, at.x, at.y);
      }
      for (const team of F.TEAMS) {
        const at = carriers[team] && positions.get(carriers[team]);
        if (at) drawFlag(team, at.x, at.y, true);
      }
      if (extra.after) extra.after();
    }

    function staticPositions() {
      const m = new Map();
      for (const p of base?.players ?? []) if (p.x != null) m.set(p.id, { x: p.x, y: p.y, jailed: p.jailed, boost: p.boost });
      return m;
    }

    function draw() {
      if (!canvas.width || anim) return;
      const paths = [...(base?.paths ?? [])];
      const arms = [...(base?.arms ?? [])];
      const me = base?.players?.find((p) => p.id === base.meId);
      if (me && base?.draft && base.draft.length > 1) paths.push({ id: me.id, pts: base.draft, style: { width: 6 } });
      if (me && base?.draftArm) arms.push({ id: me.id, from: [me.x, me.y], to: base.draftArm });
      scene(staticPositions(), base?.flags ?? {}, { paths, arms, sketches: base?.sketches, boosts: base?.boosts, boosting: base?.boosting });
    }

    // ---------- playback ----------

    function frameAt(replay, elapsed) {
      const i = Math.max(0, Math.min(replay.frames.length - 1, Math.floor(((elapsed - replay.reveal) / 1000) * replay.fps)));
      return i;
    }

    function tick(now) {
      raf = 0;
      if (!anim) return;
      const { replay, start } = anim;
      const elapsed = now - start;
      const i = frameAt(replay, elapsed);
      const fr = replay.frames[i];
      const positions = new Map(replay.ids.map((id, k) => [id, { x: fr.p[k][0], y: fr.p[k][1], jailed: fr.p[k][2] === 1, boost: fr.p[k][3] === 1 }]));
      const revealing = elapsed < replay.reveal;
      const players = base?.players ?? [];
      const nameOf = (id) => players.find((p) => p.id === id)?.name ?? '';
      scene(positions, fr.f, {
        boosts: fr.b,
        boosting: replay.boosting,
        paths: replay.paths.map((p) => ({ ...p, style: { alpha: revealing ? 0.9 : 0.35, width: 4 } })),
        // Arms travel with their player (from/to are as planned, at the start of the turn).
        arms: (replay.arms ?? []).filter((a) => positions.get(a.id) && !positions.get(a.id).jailed).map((a) => {
          const at = positions.get(a.id);
          return { id: a.id, from: [at.x, at.y], to: [at.x + a.to[0] - a.from[0], at.y + a.to[1] - a.from[1]] };
        }),
        after: () => {
          for (const e of replay.events) {
            const at = ((e.frame / replay.fps) * 1000) + replay.reveal;
            const age = elapsed - at;
            if (age < 0 || age > 1200) continue;
            const pos = positions.get(e.who ?? e.by) || { x: F.W / 2, y: F.H / 2 };
            if (e.type === 'tag') drawPopup('TAGGED!', pos.x, pos.y, age, '#ff5d73');
            else if (e.type === 'rescue') drawPopup(`FREED ${e.freed.length}!`, pos.x, pos.y, age, '#3ddc97');
            else if (e.type === 'grab') drawPopup(`${nameOf(e.who)} HAS THE FLAG!`, pos.x, pos.y, age, '#ffb627');
            else if (e.type === 'drop') drawPopup('FLAG DROPPED', pos.x, pos.y - 26, age, '#fff8ec');
            else if (e.type === 'boost') drawPopup('GOT A SPEED BOOST!', pos.x, pos.y, age, '#ffe14d');
            else if (e.type === 'win') drawPopup('CAPTURED!', pos.x, pos.y, age, '#ffb627');
            else if (e.type === 'wipeout') drawPopup('WHOLE TEAM JAILED!', F.W / 2, F.H / 2, age, COLORS[e.team]);
          }
        }
      });
      const total = replay.reveal + ((replay.frames.length - 1) / replay.fps) * 1000 + 1300;
      if (elapsed < total) raf = requestAnimationFrame(tick);
      else { anim = null; draw(); }
    }

    /** Play a turn's frames (once per replay id). */
    function play(replay) {
      if (!replay || replay.id === lastReplayId) return;
      lastReplayId = replay.id;
      anim = { replay, start: performance.now() };
      if (!raf) raf = requestAnimationFrame(tick);
    }

    /** Set what's on the field when nothing is playing. */
    function set(next) {
      base = next;
      const o = next?.orient ?? null;
      if (o !== orient) { orient = o; fit(); }
      if (!anim) draw();
    }

    function stop() {
      anim = null;
      draw();
    }

    return { canvas, fit, set, play, stop, toField, toCss, draw, get playing() { return Boolean(anim); } };
  }

  return { createField, COLORS };
})();
