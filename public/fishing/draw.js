/* Fishing — the sea on a canvas, for the TV (whole width, following the hooks) and the phones
   (whole width, following your own hook). The server sends the hooks ~20 times a second; this
   draws them a moment behind, smoothly in between, and draws the fish for that same moment from
   the round's seed, so what you see bite is what really bit. */
(() => {
  const S = window.FishSea;
  const SKY = 150; // sea units of sky above the surface
  const BED = 90; // sea floor below DEPTH
  const INTERP = 0.12; // seconds behind the newest tick

  function create({ tv = false } = {}) {
    const canvas = document.createElement('canvas');
    canvas.className = 'fi-canvas';
    const ctx = canvas.getContext('2d');
    let cw = 300;
    let ch = 300;
    let dpr = 1;

    let seed = null;
    let round = null;
    let fish = [];
    let critters = []; // sharks, jellyfish, starfish and the treasure chest
    let picked = new Map(); // starfish or chest id → { by, t } of whoever picked it up
    let chestPopped = false;
    let bed = [];
    let players = new Map(); // id → { name, color }
    let meId = null;
    let caught = []; // [{ fid, tier, by, t }]
    let popped = new Set();
    let popups = [];
    let flagged = new Map(); // hook id → { snap, stun, shield } already announced with a pop-up
    const buf = []; // ticks: { t, hooks: Map(id → [id, x, y, state, castX, stunned, shielded]) }
    let offset = null; // sea time = performance.now()/1000 + offset
    let camY = -SKY;
    let scale = 1;
    let ox = 0;
    let lastFrame = 0;

    function fit(w, hgt) {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      cw = Math.max(50, w);
      ch = Math.max(50, hgt);
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
      canvas.style.width = `${cw}px`;
      canvas.style.height = `${ch}px`;
    }

    function setRound(r, sd) {
      if (r === round && sd === seed) return;
      round = r;
      seed = sd;
      fish = sd ? S.makeFish(sd) : [];
      critters = sd ? S.makeCritters(sd) : [];
      bed = makeBed(sd || 1);
      buf.length = 0;
      popped = new Set();
      popups = [];
      flagged = new Map();
      picked = new Map();
      chestPopped = false;
      caught = [];
    }

    function setPlayers(list, me) {
      players = new Map(list.map((p) => [p.id, p]));
      meId = me ?? null;
    }

    function setCaught(list) {
      caught = list || [];
    }

    function setPickups(list) {
      picked = new Map((list || []).map((s) => [s.cid, s]));
    }

    function onTick(msg) {
      if (!msg || msg.round !== round) return;
      const last = buf[buf.length - 1];
      if (last && msg.t <= last.t) return;
      buf.push({ t: msg.t, hooks: new Map(msg.hooks.map((a) => [a[0], a])) });
      if (buf.length > 60) buf.splice(0, buf.length - 60);
      const sample = msg.t - performance.now() / 1000;
      if (offset == null || Math.abs(sample - offset) > 0.35) offset = sample;
      else offset += (sample - offset) * 0.08;
    }

    /** The sea time being drawn right now. */
    function seaT() {
      if (offset == null) return buf.length ? buf[buf.length - 1].t : 0;
      return Math.max(0, performance.now() / 1000 + offset - INTERP);
    }

    /** Every hook at sea time t, smoothly between the two ticks around it. */
    function hooksAt(t) {
      if (!buf.length) return [];
      let i = buf.length - 1;
      while (i > 0 && buf[i].t > t) i--;
      const a = buf[i];
      const b = buf[Math.min(i + 1, buf.length - 1)];
      const k = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0;
      const out = [];
      for (const [id, ha] of a.hooks) {
        const hb = b.hooks.get(id) || ha;
        out.push({
          id,
          x: ha[1] + (hb[1] - ha[1]) * k,
          y: ha[2] + (hb[2] - ha[2]) * k,
          state: k > 0.5 ? hb[3] : ha[3],
          castX: ha[4] + (hb[4] - ha[4]) * k,
          stun: Boolean(k > 0.5 ? hb[5] : ha[5]),
          shield: Boolean(k > 0.5 ? hb[6] : ha[6])
        });
      }
      return out;
    }

    /** Where the drawn hook of `id` is (for the phone's readouts). */
    function hookOf(id) {
      return hooksAt(Math.min(seaT(), buf.length ? buf[buf.length - 1].t : 0)).find((k) => k.id === id) || null;
    }

    // ---------- scenery ----------

    function makeBed(sd) {
      const rnd = S.mulberry32((sd ^ 0x5bd1e995) >>> 0);
      const out = [];
      for (let i = 0; i < 26; i++) {
        out.push({
          x: -S.MARGIN + rnd() * S.SPAN,
          kind: rnd() < 0.55 ? 'weed' : rnd() < 0.6 ? 'rock' : 'coral',
          h: 30 + rnd() * 90,
          hue: rnd(),
          ph: rnd() * 6
        });
      }
      return out;
    }

    const X = (x) => ox + x * scale;
    const Y = (y) => (y - camY) * scale;
    const px = (n) => n * scale;

    function water() {
      const g = ctx.createLinearGradient(0, Y(0), 0, Y(S.DEPTH + BED));
      g.addColorStop(0, '#36c2ee');
      g.addColorStop(0.18, '#1876b8');
      g.addColorStop(0.5, '#0d3b78');
      g.addColorStop(0.8, '#0a1f4d');
      g.addColorStop(1, '#060d27');
      ctx.fillStyle = g;
      ctx.fillRect(0, Math.max(0, Y(0)), cw, ch);
      if (Y(0) > 0) {
        const sky = ctx.createLinearGradient(0, Y(-SKY), 0, Y(0));
        sky.addColorStop(0, '#7ec8ff');
        sky.addColorStop(1, '#d9f2ff');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, cw, Y(0));
        ctx.fillStyle = '#fff6c2';
        ctx.beginPath(); ctx.arc(X(S.W * 0.82), Y(-SKY * 0.62), px(22), 0, Math.PI * 2); ctx.fill();
      }
    }

    function rays(t) {
      if (Y(700) < 0) return;
      ctx.save();
      for (let i = 0; i < 6; i++) {
        const x = (i + 0.5) * (S.W / 6) + Math.sin(t * 0.3 + i * 1.7) * 40;
        const g = ctx.createLinearGradient(0, Y(0), 0, Y(700));
        g.addColorStop(0, 'rgba(255,255,255,0.10)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(X(x - 18), Y(0));
        ctx.lineTo(X(x + 18), Y(0));
        ctx.lineTo(X(x + 90), Y(700));
        ctx.lineTo(X(x - 30), Y(700));
        ctx.fill();
      }
      ctx.restore();
    }

    function surface(t) {
      if (Y(0) < -20 || Y(0) > ch + 20) return;
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = Math.max(2, px(3));
      ctx.beginPath();
      for (let sx = 0; sx <= cw; sx += 6) {
        const x = (sx - ox) / scale;
        const y = Math.sin(x * 0.035 + t * 2) * 3 + Math.sin(x * 0.011 - t) * 2;
        if (sx === 0) ctx.moveTo(sx, Y(y)); else ctx.lineTo(sx, Y(y));
      }
      ctx.stroke();
    }

    function seabed(t) {
      if (Y(S.DEPTH - 140) > ch) return;
      for (const b of bed) {
        if (b.kind === 'weed') {
          ctx.strokeStyle = `hsl(${120 + b.hue * 50}, 45%, ${22 + b.hue * 10}%)`;
          ctx.lineWidth = Math.max(2, px(5));
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(X(b.x), Y(S.DEPTH + 6));
          for (let k = 1; k <= 6; k++) {
            const y = S.DEPTH + 6 - (b.h * k) / 6;
            ctx.lineTo(X(b.x + Math.sin(t * 1.2 + b.ph + k * 0.7) * k * 2.2), Y(y));
          }
          ctx.stroke();
        } else if (b.kind === 'coral') {
          ctx.fillStyle = `hsl(${330 + b.hue * 40}, 60%, ${40 + b.hue * 10}%)`;
          for (let k = -1; k <= 1; k++) {
            ctx.beginPath();
            ctx.ellipse(X(b.x + k * 9), Y(S.DEPTH - b.h * 0.25 + Math.abs(k) * 8), px(5), px(b.h * 0.3), k * 0.4, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      const g = ctx.createLinearGradient(0, Y(S.DEPTH), 0, Y(S.DEPTH + BED));
      g.addColorStop(0, '#3b3352');
      g.addColorStop(1, '#1d1830');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, ch);
      for (let sx = 0; sx <= cw; sx += 8) {
        const x = (sx - ox) / scale;
        ctx.lineTo(sx, Y(S.DEPTH + Math.sin(x * 0.02) * 6 + Math.sin(x * 0.007) * 10));
      }
      ctx.lineTo(cw, ch);
      ctx.fill();
      for (const b of bed) {
        if (b.kind !== 'rock') continue;
        ctx.fillStyle = '#4a4466';
        ctx.beginPath();
        ctx.ellipse(X(b.x), Y(S.DEPTH + 2), px(14 + b.h * 0.12), px(8 + b.h * 0.08), 0, Math.PI, 0);
        ctx.fill();
      }
    }

    function bubbles(t) {
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      for (let i = 0; i < S.DEPTH / 60; i++) {
        const r1 = Math.sin(i * 12.9898) * 43758.5453;
        const fx = r1 - Math.floor(r1);
        const r2 = Math.sin(i * 78.233) * 12345.678;
        const fy = r2 - Math.floor(r2);
        const speed = 25 + fy * 40;
        const y = S.DEPTH - (((fy * S.DEPTH + t * speed) % S.DEPTH));
        const x = fx * S.W + Math.sin(t * 2 + i) * 6;
        const sy = Y(y);
        if (sy < -10 || sy > ch + 10) continue;
        ctx.beginPath(); ctx.arc(X(x), sy, Math.max(1.2, px(2 + fy * 3)), 0, Math.PI * 2); ctx.fill();
      }
    }

    function depthMarks() {
      ctx.save();
      ctx.font = `800 ${tv ? 14 : 10}px system-ui, sans-serif`;
      ctx.textBaseline = 'middle';
      for (let y = 200; y < S.DEPTH; y += 200) {
        const sy = Y(y);
        if (sy < 8 || sy > ch - 8) continue;
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(X(0), sy, tv ? 14 : 8, 1.5);
        ctx.fillStyle = 'rgba(255,255,255,0.4)';
        ctx.fillText(`${y / 10} m`, X(0) + (tv ? 18 : 11), sy);
      }
      ctx.restore();
    }

    // ---------- fish, boats and hooks ----------

    const tierColor = (tier, t) => (tier === S.GOD ? `hsl(${(t * 140) % 360}, 95%, 72%)` : S.TIERS[tier].color);

    function drawFish(cx, cy, f, t, dir, angle = 0) {
      const L = px(f.len);
      const H = px(f.h);
      const color = tierColor(f.tier, t);
      ctx.save();
      ctx.translate(cx, cy);
      if (angle) ctx.rotate(angle);
      ctx.scale(dir, 1);
      if (f.tier >= S.GOD - 2) {
        ctx.shadowColor = color;
        ctx.shadowBlur = (f.tier - S.GOD + 3) * (tv ? 7 : 5);
      }
      const wag = Math.sin(t * (8 + f.tier) + f.id) * 0.18;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(-L * 0.3, 0);
      ctx.lineTo(-L * 0.5, -H * 0.5 + wag * H);
      ctx.lineTo(-L * 0.5, H * 0.5 + wag * H);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-L * 0.12, -H * 0.38);
      ctx.quadraticCurveTo(L * 0.02, -H * 0.85, L * 0.16, -H * 0.4);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(L * 0.06, 0, L * 0.44, H / 2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.ellipse(L * 0.08, H * 0.18, L * 0.3, H * 0.18, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(L * 0.3, -H * 0.08, Math.max(1.5, H * 0.15), 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#10142a';
      ctx.beginPath(); ctx.arc(L * 0.32, -H * 0.08, Math.max(0.8, H * 0.075), 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      if (f.tier >= S.GOD - 1) sparkle(cx, cy, f, t);
    }

    function sparkle(cx, cy, f, t) {
      const k = (Math.sin(t * 5 + f.id * 3) + 1) / 2;
      const r = px(f.len) * 0.18 * k + 1;
      const sx = cx + Math.cos(f.id + t) * px(f.len) * 0.45;
      const sy = cy - px(f.h) * 0.6;
      ctx.strokeStyle = `rgba(255,255,255,${0.4 + 0.6 * k})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sx - r, sy); ctx.lineTo(sx + r, sy);
      ctx.moveTo(sx, sy - r); ctx.lineTo(sx, sy + r);
      ctx.stroke();
    }

    function drawShark(cx, cy, c, t) {
      const L = px(c.len);
      const H = px(c.h);
      const wag = Math.sin(t * 5 + c.ph) * 0.12;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(c.dir, 1);
      // The silhouette: tail, fins and body.
      const tail = new Path2D();
      tail.moveTo(-L * 0.36, 0);
      tail.lineTo(-L * 0.52, -H * 0.62 + wag * H);
      tail.lineTo(-L * 0.44, wag * H * 0.5);
      tail.lineTo(-L * 0.5, H * 0.42 + wag * H);
      tail.closePath();
      const dorsal = new Path2D();
      dorsal.moveTo(-L * 0.06, -H * 0.34);
      dorsal.lineTo(-L * 0.14, -H * 0.95);
      dorsal.lineTo(L * 0.1, -H * 0.36);
      dorsal.closePath();
      const pectoral = new Path2D();
      pectoral.moveTo(L * 0.06, H * 0.2);
      pectoral.lineTo(-L * 0.08, H * 0.72);
      pectoral.lineTo(L * 0.16, H * 0.24);
      pectoral.closePath();
      const body = new Path2D(); // a long torpedo with a pointed snout
      body.moveTo(L * 0.5, H * 0.02);
      body.quadraticCurveTo(L * 0.34, -H * 0.5, -L * 0.04, -H * 0.4);
      body.quadraticCurveTo(-L * 0.3, -H * 0.3, -L * 0.4, 0);
      body.quadraticCurveTo(-L * 0.3, H * 0.3, -L * 0.04, H * 0.38);
      body.quadraticCurveTo(L * 0.34, H * 0.44, L * 0.5, H * 0.02);
      body.closePath();
      const parts = [tail, dorsal, pectoral, body];
      // A red danger outline: stroke every part wide first, then fill them all over it, so only
      // the outer edge stays red (no red seams where fins meet the body).
      ctx.strokeStyle = '#ff3b3b';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(3, px(5));
      ctx.shadowColor = 'rgba(255,40,40,0.7)';
      ctx.shadowBlur = tv ? 8 : 5;
      for (const part of parts) ctx.stroke(part);
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#5f7184';
      for (const part of parts) ctx.fill(part);
      // Pale belly.
      ctx.fillStyle = '#dfe7ee';
      ctx.beginPath();
      ctx.moveTo(L * 0.46, H * 0.1);
      ctx.quadraticCurveTo(L * 0.2, H * 0.42, -L * 0.3, H * 0.12);
      ctx.quadraticCurveTo(L * 0.1, H * 0.2, L * 0.46, H * 0.1);
      ctx.fill();
      // Gills, eye and a toothy grin.
      ctx.strokeStyle = 'rgba(20,30,45,0.55)';
      ctx.lineWidth = Math.max(1, px(1.6));
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(L * (0.2 - i * 0.04), -H * 0.18);
        ctx.lineTo(L * (0.18 - i * 0.04), H * 0.12);
        ctx.stroke();
      }
      ctx.fillStyle = '#0b1020';
      ctx.beginPath(); ctx.arc(L * 0.36, -H * 0.12, Math.max(1.5, px(2.6)), 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = Math.max(1, px(1.4));
      ctx.beginPath();
      ctx.moveTo(L * 0.44, H * 0.1);
      for (let i = 1; i <= 5; i++) ctx.lineTo(L * (0.44 - i * 0.03), H * (i % 2 ? 0.17 : 0.1));
      ctx.stroke();
      ctx.restore();
    }

    function drawJelly(cx, cy, c, t) {
      const R = px(c.len / 2);
      const H = px(c.h);
      const squish = 1 + Math.sin(t * 3.2 + c.ph) * 0.1;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.shadowColor = '#ff8ee6';
      ctx.shadowBlur = tv ? 12 : 8;
      // Tentacles.
      ctx.strokeStyle = 'rgba(255,170,235,0.75)';
      ctx.lineWidth = Math.max(1, px(1.8));
      ctx.lineCap = 'round';
      for (let i = 0; i < 4; i++) {
        const bx = (-0.6 + i * 0.4) * R;
        ctx.beginPath();
        ctx.moveTo(bx, -H * 0.1);
        for (let s = 1; s <= 5; s++) {
          ctx.lineTo(bx + Math.sin(t * 4 + c.ph + i + s * 0.9) * px(3), -H * 0.1 + (H * 0.6 * s) / 5);
        }
        ctx.stroke();
      }
      // Bell.
      ctx.fillStyle = 'rgba(255,120,220,0.62)';
      ctx.beginPath();
      ctx.ellipse(0, -H * 0.1, R * squish, H * 0.42 / squish, 0, Math.PI, 0);
      ctx.quadraticCurveTo(0, H * 0.02, -R * squish, -H * 0.1);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath(); ctx.ellipse(-R * 0.3, -H * 0.3, R * 0.25, H * 0.1, -0.4, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    function drawStar(cx, cy, c, t) {
      const R = px(c.len / 2);
      const pulse = (Math.sin(t * 4 + c.ph) + 1) / 2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * 0.6 * c.dir + c.ph);
      ctx.shadowColor = '#ffd36b';
      ctx.shadowBlur = (tv ? 10 : 7) + pulse * 8;
      ctx.fillStyle = '#ffa53d';
      ctx.strokeStyle = '#ffe2a8';
      ctx.lineWidth = Math.max(1, px(1.5));
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 ? R * 0.45 : R;
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255,240,200,0.8)';
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
        ctx.beginPath(); ctx.arc(Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5, Math.max(0.8, px(1.3)), 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    /** The treasure chest, centred at cx, cy; `open` once it's been grabbed and is on a hook. */
    function drawChest(cx, cy, t, open = false, angle = 0) {
      const L = px(CHEST_LEN);
      const H = px(CHEST_H);
      ctx.save();
      ctx.translate(cx, cy);
      if (angle) ctx.rotate(angle);
      const glint = (Math.sin(t * 3) + 1) / 2;
      ctx.shadowColor = '#ffd23f';
      ctx.shadowBlur = (tv ? 12 : 8) + glint * 10;
      // Box.
      ctx.fillStyle = '#7a4a22';
      ctx.fillRect(-L / 2, -H * 0.1, L, H * 0.6);
      ctx.shadowBlur = 0;
      if (open) {
        ctx.fillStyle = '#ffd23f';
        ctx.beginPath(); ctx.ellipse(0, -H * 0.1, L * 0.44, H * 0.22, 0, Math.PI, 0); ctx.fill();
      }
      // Lid: a rounded top, tipped back when open.
      ctx.save();
      if (open) { ctx.translate(-L / 2, -H * 0.1); ctx.rotate(-0.9); ctx.translate(L / 2, H * 0.1); }
      ctx.fillStyle = '#93592a';
      ctx.beginPath();
      ctx.moveTo(-L / 2, -H * 0.1);
      ctx.quadraticCurveTo(0, -H * 0.75, L / 2, -H * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      // Gold bands and lock.
      ctx.fillStyle = '#e8b730';
      ctx.fillRect(-L * 0.36, -H * 0.1, L * 0.09, H * 0.6);
      ctx.fillRect(L * 0.27, -H * 0.1, L * 0.09, H * 0.6);
      ctx.fillRect(-L / 2, -H * 0.14, L, H * 0.08);
      ctx.fillRect(-L * 0.07, -H * 0.12, L * 0.14, H * 0.24);
      ctx.fillStyle = '#3a220f';
      ctx.fillRect(-L * 0.02, -H * 0.04, L * 0.04, H * 0.1);
      // A twinkle.
      const k = glint * glint;
      ctx.strokeStyle = `rgba(255,255,255,${k})`;
      ctx.lineWidth = 1.5;
      const sx = L * 0.32;
      const sy = -H * 0.35;
      const r = 2 + k * px(5);
      ctx.beginPath(); ctx.moveTo(sx - r, sy); ctx.lineTo(sx + r, sy); ctx.moveTo(sx, sy - r); ctx.lineTo(sx, sy + r); ctx.stroke();
      ctx.restore();
    }
    const CHEST_LEN = 40;
    const CHEST_H = 30;

    function drawBoat(x, color, mine) {
      const sy = Y(0);
      if (sy < -60 || sy > ch + 40) return;
      ctx.save();
      ctx.fillStyle = color;
      ctx.strokeStyle = mine ? '#fff' : 'rgba(0,0,0,0.35)';
      ctx.lineWidth = mine ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(X(x - 26), Y(-12));
      ctx.lineTo(X(x + 26), Y(-12));
      ctx.lineTo(X(x + 17), Y(4));
      ctx.lineTo(X(x - 17), Y(4));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#6b4a2b';
      ctx.lineWidth = Math.max(1.5, px(2.5));
      ctx.beginPath(); ctx.moveTo(X(x - 8), Y(-12)); ctx.lineTo(X(x + 4), Y(-46)); ctx.stroke();
      ctx.restore();
    }

    function drawHook(k, color, mine, t) {
      if (k.state === 'snap') {
        // Bitten through: just a limp, frayed bit of line hanging from the rod.
        ctx.strokeStyle = mine ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.55)';
        ctx.lineWidth = mine ? 2 : 1.3;
        ctx.beginPath();
        ctx.moveTo(X(k.castX + 4), Y(-46));
        for (let s = 1; s <= 6; s++) ctx.lineTo(X(k.castX + 4 + Math.sin(t * 3 + s) * s * 0.8), Y(-46 + s * 7));
        ctx.stroke();
        return;
      }
      const jit = k.stun ? Math.sin(t * 90) * px(2) : 0;
      const hx = X(k.x) + jit;
      const hy = Y(k.y);
      // The line, from the rod tip on the boat down to the hook.
      ctx.strokeStyle = mine ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.55)';
      ctx.lineWidth = mine ? 2 : 1.3;
      ctx.beginPath(); ctx.moveTo(X(k.castX + 4), Y(-46)); ctx.lineTo(hx, hy - px(10)); ctx.stroke();
      if (k.shield) {
        // Shielded: a shimmering bubble round the hook.
        const r = px(S.HOOK_R) + 14 + Math.sin(t * 5) * 1.5;
        ctx.save();
        const g = ctx.createRadialGradient(hx - r * 0.3, hy - r * 0.3, r * 0.1, hx, hy, r);
        g.addColorStop(0, 'rgba(255,255,255,0.28)');
        g.addColorStop(0.7, 'rgba(120,230,255,0.14)');
        g.addColorStop(1, 'rgba(120,230,255,0.45)');
        ctx.fillStyle = g;
        ctx.strokeStyle = 'rgba(170,240,255,0.9)';
        ctx.shadowColor = '#7fe6ff';
        ctx.shadowBlur = 10;
        ctx.lineWidth = Math.max(1.5, px(2));
        ctx.beginPath(); ctx.arc(hx, hy, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.restore();
      }
      if (k.stun) {
        // Stung: crackling yellow sparks all round the hook.
        ctx.save();
        ctx.strokeStyle = '#ffe94d';
        ctx.shadowColor = '#ffe94d';
        ctx.shadowBlur = 8;
        ctx.lineWidth = Math.max(1.5, px(2));
        const r0 = px(S.HOOK_R) + 6;
        for (let i = 0; i < 6; i++) {
          const a = i * (Math.PI / 3) + Math.floor(t * 14) * 0.7;
          ctx.beginPath();
          ctx.moveTo(hx + Math.cos(a) * r0, hy + Math.sin(a) * r0);
          ctx.lineTo(hx + Math.cos(a + 0.25) * (r0 + 7), hy + Math.sin(a + 0.25) * (r0 + 7));
          ctx.lineTo(hx + Math.cos(a - 0.1) * (r0 + 13), hy + Math.sin(a - 0.1) * (r0 + 13));
          ctx.stroke();
        }
        ctx.restore();
      }
      if (mine && !S.done(k)) {
        const pulse = (Math.sin(t * 6) + 1) / 2;
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.35 + pulse * 0.4;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(hx, hy, px(S.HOOK_R) + 10 + pulse * 4, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      // Sinker in the player's colour, then the hook itself.
      ctx.fillStyle = color;
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(hx, hy - px(13), Math.max(3, px(5)), Math.max(4, px(7)), 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const r = Math.max(4, px(S.HOOK_R));
      ctx.strokeStyle = '#e8eef5';
      ctx.lineWidth = Math.max(2, px(2.6));
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(hx, hy - px(6));
      ctx.lineTo(hx, hy + r * 0.2);
      ctx.arc(hx - r * 0.6, hy + r * 0.2, r * 0.6, 0, Math.PI * 0.95);
      ctx.stroke();
    }

    function tag(x, y, text, color, mine) {
      ctx.save();
      ctx.font = `900 ${tv ? 15 : mine ? 12 : 10}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(8,12,40,0.85)';
      ctx.strokeText(text, x, y);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
      ctx.restore();
    }

    function gauge(hooks) {
      const w = tv ? 12 : 8;
      const x = cw - w - (tv ? 12 : 6);
      const top = tv ? 16 : 10;
      const bot = ch - (tv ? 16 : 10);
      const gy = (y) => top + (Math.max(0, Math.min(S.DEPTH, y)) / S.DEPTH) * (bot - top);
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(x - 2, top - 2, w + 4, bot - top + 4);
      S.TIERS.forEach((tr, i) => {
        const next = S.TIERS[i + 1]?.from ?? 1;
        if (next <= tr.from) return;
        ctx.fillStyle = tr.color;
        ctx.globalAlpha = 0.55;
        ctx.fillRect(x, gy(tr.from * S.DEPTH), w, gy(next * S.DEPTH) - gy(tr.from * S.DEPTH));
      });
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x - 3, gy(camY), w + 6, Math.max(4, gy(camY + ch / scale) - gy(camY)));
      for (const k of hooks) {
        if (k.state === 'snap') continue;
        const p = players.get(k.id);
        const mine = k.id === meId;
        ctx.fillStyle = p?.color || '#fff';
        ctx.strokeStyle = mine ? '#fff' : 'rgba(0,0,0,0.6)';
        ctx.lineWidth = mine ? 2 : 1;
        ctx.beginPath(); ctx.arc(x + w / 2, gy(k.y), mine ? w * 0.75 : w * 0.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }

    // ---------- camera ----------

    function camera(hooks, dt) {
      let wantScale;
      let wantY;
      if (tv) {
        const active = hooks.filter((k) => k.state === 'sink' || k.state === 'reel');
        let lo;
        let hi;
        if (active.length) {
          lo = Math.min(...active.map((k) => k.y));
          hi = Math.max(...active.map((k) => k.y));
        } else { lo = -SKY; hi = 400; }
        const span = Math.max(900, Math.min(1800, hi - lo + 600));
        wantScale = Math.min(cw / (S.W + 120), ch / span);
        const viewH = ch / wantScale;
        wantY = (lo + hi) / 2 + 80 - viewH / 2;
        wantY = Math.max(-SKY, Math.min(S.DEPTH + BED - viewH, wantY));
      } else {
        wantScale = cw / S.W;
        const viewH = ch / wantScale;
        const me = hooks.find((k) => k.id === meId);
        if (!me || me.state === 'wait' || S.done(me)) wantY = -SKY;
        else wantY = me.y - viewH * (me.state === 'sink' ? 0.3 : 0.62);
        wantY = Math.max(-SKY, Math.min(S.DEPTH + BED - viewH, wantY));
      }
      const k = dt > 0.5 ? 1 : 1 - Math.exp(-dt * 5);
      scale += (wantScale - scale) * k;
      camY += (wantY - camY) * k;
      ox = cw / 2 - (S.W / 2) * scale;
    }

    // ---------- the frame ----------

    function frame(now) {
      requestAnimationFrame(frame);
      if (!canvas.isConnected) return;
      const dt = lastFrame ? Math.min(1, (now - lastFrame) / 1000) : 1;
      lastFrame = now;
      const t = seaT();
      const lastT = buf.length ? buf[buf.length - 1].t : 0;
      const hooks = hooksAt(Math.min(t, lastT));
      camera(hooks, dt);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      water();
      rays(t);
      bubbles(t);
      seabed(t);
      depthMarks();
      // Dim the water past the sides, where fish turn around out of reach.
      ctx.fillStyle = 'rgba(4,10,40,0.35)';
      if (X(0) > 0) ctx.fillRect(0, Math.max(0, Y(0)), X(0), ch);
      if (X(S.W) < cw) ctx.fillRect(X(S.W), Math.max(0, Y(0)), cw - X(S.W), ch);

      // Fish still swimming (caught ones vanish the moment they're hooked).
      const gone = new Map();
      for (const c of caught) if (c.t <= t) gone.set(c.fid, c); // caught, or eaten along with a snapped line
      const top = camY - 60;
      const bottom = camY + ch / scale + 60;
      for (const f of fish) {
        if (gone.has(f.id) || f.y < top || f.y > bottom) continue;
        drawFish(X(S.fishX(f, t)), Y(S.yAt(f, t)), f, t, S.fishDir(f, t));
      }
      for (const c of critters) {
        const cy = S.yAt(c, t);
        if (cy < top - 40 || cy > bottom + 40) continue;
        if ((c.kind === 'star' || c.kind === 'chest') && picked.get(c.id)?.t <= t) continue;
        if (c.kind === 'chest') drawChest(X(S.fishX(c, t)), Y(cy), t);
        else ({ shark: drawShark, jelly: drawJelly, star: drawStar })[c.kind](X(S.fishX(c, t)), Y(cy), c, t);
      }

      // Pop-ups for new catches.
      for (const c of gone.values()) {
        if (popped.has(c.fid)) continue;
        popped.add(c.fid);
        const k = hooks.find((q) => q.id === c.by);
        const tr = S.TIERS[c.tier];
        popups.push({ x: k ? k.x : S.W / 2, y: k ? k.y : 0, text: `+${tr.points} ${tr.name}`, tier: c.tier, at: now });
      }
      // …for the treasure…
      const chest = critters.find((c) => c.kind === 'chest');
      const got = chest && picked.get(chest.id);
      if (got && got.t <= t && !chestPopped) {
        chestPopped = true;
        const k = hooks.find((q) => q.id === got.by);
        popups.push({ x: k ? k.x : S.W / 2, y: k ? k.y : S.DEPTH, text: `+${S.CHEST_POINTS} Treasure!`, color: '#ffd23f', at: now });
      }
      // …and for snapped lines and stings, the first moment each one shows.
      for (const k of hooks) {
        const f = flagged.get(k.id) || { snap: false, stun: false, shield: false };
        if (k.state === 'snap' && !f.snap) {
          const lost = caught.filter((c) => c.by === k.id && c.lostT != null).length;
          popups.push({ x: k.x, y: k.y, text: lost ? `SNAP! 🦈 −${lost} fish` : 'SNAP! 🦈', color: '#ff5a5a', at: now });
        }
        if (k.stun && !f.stun) popups.push({ x: k.x, y: k.y, text: 'Stung! ⚡', color: '#ffe94d', at: now });
        if (k.shield && !f.shield) popups.push({ x: k.x, y: k.y, text: 'Shield! ⭐', color: '#7fe6ff', at: now });
        if (!k.shield && f.shield && k.state !== 'snap') popups.push({ x: k.x, y: k.y, text: 'Blocked! 🛡', color: '#7fe6ff', at: now });
        flagged.set(k.id, { snap: k.state === 'snap', stun: k.stun, shield: k.shield });
      }

      surface(t);
      const order = [...hooks].sort((a, b) => (a.id === meId) - (b.id === meId)); // mine on top
      for (const k of order) {
        const p = players.get(k.id);
        drawBoat(k.castX, p?.color || '#fff', k.id === meId);
      }
      for (const k of order) {
        const p = players.get(k.id);
        const color = p?.color || '#fff';
        const mine = k.id === meId;
        drawHook(k, color, mine, t);
        // What's on the hook dangles from it, fanned out.
        const on = k.state === 'snap' ? [] : caught.filter((c) => c.by === k.id && c.t <= t);
        on.forEach((c, i) => {
          const f = fish[c.fid];
          const side = i % 2 ? -1 : 1;
          const ang = side * 0.32 * Math.ceil(i / 2);
          const d = px(f.len) * 0.5 + px(S.HOOK_R) * 0.6;
          const wig = Math.sin(t * 9 + i) * 0.12;
          drawFish(X(k.x) + Math.sin(ang) * d, Y(k.y) + Math.cos(ang) * d, f, t, 1, -Math.PI / 2 - ang + wig);
        });
        if (got && got.by === k.id && got.t <= t && k.state !== 'snap') {
          drawChest(X(k.x), Y(k.y) + px(CHEST_H * 0.55 + S.HOOK_R), t, true, Math.sin(t * 2.5) * 0.15);
        }
        const underwater = k.state === 'sink' || k.state === 'reel';
        if ((tv || !mine) && (underwater || !tv)) tag(X(k.x), Y(k.y) - px(22), p?.name || '', color, mine);
        else if (!S.done(k)) tag(X(k.x), Y(k.y) - px(24) - 12, 'YOU', '#fff', true);
        if (tv && Y(0) > -40) tag(X(k.castX), Y(-52), p?.name || '', color, false);
      }

      // Catch pop-ups float up and fade.
      popups = popups.filter((p) => now - p.at < 1600);
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const p of popups) {
        const a = (now - p.at) / 1600;
        ctx.globalAlpha = 1 - a * a;
        ctx.font = `900 ${tv ? 26 : 17}px system-ui, sans-serif`;
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(8,12,40,0.9)';
        const y = Y(p.y) - 30 - a * 50;
        ctx.strokeText(p.text, X(p.x), y);
        ctx.fillStyle = p.color || tierColor(p.tier, t);
        ctx.fillText(p.text, X(p.x), y);
      }
      ctx.restore();

      gauge(hooks);

      // The countdown before the drop.
      if (buf.length && t < S.CAST_S + 0.6) {
        const left = S.CAST_S - t;
        const text = left > 0 ? String(Math.ceil(left)) : 'DROP!';
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `900 ${tv ? 120 : 64}px system-ui, sans-serif`;
        ctx.lineWidth = 8;
        ctx.strokeStyle = 'rgba(8,12,40,0.8)';
        ctx.globalAlpha = left > 0 ? 1 : 1 - (-left / 0.6);
        ctx.strokeText(text, cw / 2, ch * 0.55);
        ctx.fillStyle = '#ffd23f';
        ctx.fillText(text, cw / 2, ch * 0.55);
        ctx.restore();
      }
    }
    requestAnimationFrame(frame);

    return { canvas, fit, setRound, setPlayers, setCaught, setPickups, onTick, hookOf, seaT };
  }

  window.FishView = { create };
})();
