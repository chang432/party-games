/* Turkey Hunt renderer: a tiny pixelated ray caster (phones) plus the pixel art shared with
   the TV's top-down map. Everything is drawn at a low resolution and scaled up with
   `image-rendering: pixelated` for the chunky look. */
(() => {
  const W = TurkeyWorld;

  // ---------- pixel art ----------

  const PALETTE = {
    K: '#1d1a24', C: '#34304a', Y: '#f2c14e', S: '#f1c7a0', D: '#3b2a1f', E: '#ffffff', G: '#6b6b78',
    R: '#d63a3a', O: '#f08a24', B: '#7a4a24', N: '#5a3418', H: '#c9405a', L: '#f0a030', A: '#9ad1ff'
  };

  const PILGRIM = [
    '....KKKK....',
    '....KKKK....',
    '....KYYK....',
    '..KKKKKKKK..',
    '....SSSS....',
    '....DSSD....',
    '....SSSS....',
    '...EEEEEE...',
    '..CCCEECCC..',
    '..CCCCCCCC..',
    '.SCCCCCCCCS.',
    '..CCCCCCCC..',
    '..CCCYYCCC..',
    '..CCCCCCCC..',
    '...CC..CC...',
    '...CC..CC...',
    '...GG..GG...'
  ];

  const TURKEY = [
    '..R.O.R.O.R.....',
    '.RONRONRONR.....',
    'RONOBOBOBONR....',
    'NOBBBBBBBBON....',
    'OBBBBBBBBBBO.AA.',
    '.BBBBBBBBBB.AEA.',
    '..BBBBBBBBBBBAA.',
    '..BBBBBBBBBBNLL.',
    '...BBBBBBBB.H...',
    '....BBBBBB..H...',
    '.....L...L......',
    '.....L...L......',
    '....LL..LL......'
  ];

  function art(rows) {
    const c = document.createElement('canvas');
    c.width = rows[0].length;
    c.height = rows.length;
    const g = c.getContext('2d');
    rows.forEach((row, y) => [...row].forEach((ch, x) => {
      if (ch === '.') return;
      g.fillStyle = PALETTE[ch];
      g.fillRect(x, y, 1, 1);
    }));
    return c;
  }

  // Seeded noise so textures look the same on every device.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  function texture(kind) {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    const g = c.getContext('2d');
    const px = (x, y, col) => { g.fillStyle = col; g.fillRect(x, y, 1, 1); };
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = rnd();
        let col;
        if (kind === '#') { // stone wall: blocks with mortar
          const row = Math.floor(y / 4);
          const mortar = y % 4 === 3 || (x + (row % 2) * 4) % 8 === 7;
          col = mortar ? '#4a4a55' : n < 0.3 ? '#8d8d99' : n < 0.7 ? '#9d9daa' : '#aeaebb';
        } else if (kind === 'W') { // barn planks
          const seam = x % 4 === 3;
          col = seam ? '#5a2a1a' : n < 0.4 ? '#a33a2a' : n < 0.85 ? '#b8442f' : '#c8583f';
          if ((y === 2 || y === 13) && x % 4 === 1) col = '#2a1a14'; // nails
        } else if (kind === 'S') { // field stones
          const d = Math.hypot((x % 8) - 3.5, (y % 8) - 3.5);
          col = d > 3.6 ? '#5d5d48' : n < 0.5 ? '#9a9a80' : '#b0b096';
        } else if (kind === 'H') { // hay bale
          const band = y === 4 || y === 11;
          col = band ? '#8a5a20' : n < 0.3 ? '#d9b44a' : n < 0.75 ? '#e8c860' : '#f6dc80';
          if (!band && n > 0.92) col = '#b8902e';
        } else { // tree: leaves
          col = n < 0.25 ? '#1f5a2a' : n < 0.6 ? '#2f7a36' : n < 0.9 ? '#3f9a46' : '#6fbf5a';
          if (y > 12 && x > 5 && x < 10) col = n < 0.5 ? '#5a3a1f' : '#6a4a2a'; // trunk peeks out
        }
        px(x, y, col);
      }
    }
    return c;
  }

  const SPRITES = { pilgrim: art(PILGRIM), turkey: art(TURKEY) };
  const TEXTURES = Object.fromEntries(['#', 'W', 'S', 'H', 'T'].map((k) => [k, texture(k)]));
  const SPRITE_HEIGHT = { pilgrim: 0.85, turkey: 0.55 }; // in tiles

  // ---------- first-person view ----------

  function createView() {
    const canvas = document.createElement('canvas');
    canvas.className = 'tk-view';
    const ctx = canvas.getContext('2d');
    let RW = 200;
    let RH = 120;
    let bg = null;
    let zbuf = new Float32Array(RW);

    function resize() {
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      const w = r.width > r.height ? 220 : 180;
      const h = Math.max(80, Math.min(260, Math.round((w * r.height) / r.width)));
      if (w !== RW || h !== RH || !bg) {
        RW = w;
        RH = h;
        canvas.width = RW;
        canvas.height = RH;
        zbuf = new Float32Array(RW);
        bg = background(RW, RH);
      }
      return true;
    }

    function background(w, h) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d');
      const sky = ['#5b7fd6', '#7c9ce0', '#a7b8e6', '#e9b98f', '#f6a96b'];
      const half = Math.floor(h / 2);
      sky.forEach((col, i) => { g.fillStyle = col; g.fillRect(0, Math.floor((i * half) / sky.length), w, Math.ceil(half / sky.length) + 1); });
      // Grass, darker in the distance, with dither speckles
      for (let y = half; y < h; y++) {
        const t = (y - half) / (h - half);
        g.fillStyle = t < 0.25 ? '#3f7a34' : t < 0.55 ? '#4a8a3a' : '#559a42';
        g.fillRect(0, y, w, 1);
      }
      seed = 99;
      for (let i = 0; i < w * h * 0.04; i++) {
        const y = half + Math.floor(rnd() * (h - half));
        g.fillStyle = rnd() < 0.5 ? '#3a6e30' : '#64aa4c';
        g.fillRect(Math.floor(rnd() * w), y, 1, 1);
      }
      return c;
    }

    function drawGun(kick, flash) {
      const cx = Math.floor(RW / 2) + 18;
      const base = RH + Math.round(kick * 6);
      const s = Math.max(1, Math.round(RH / 110));
      const rect = (x, y, w, h, col) => { ctx.fillStyle = col; ctx.fillRect(cx + x * s, base + y * s, w * s, h * s); };
      if (flash) {
        rect(-9, -40, 18, 10, '#fff3a0');
        rect(-6, -45, 12, 6, '#ffd040');
        rect(-3, -48, 6, 4, '#ff9a20');
      }
      rect(-6, -32, 12, 3, '#2a2a30'); // flared muzzle
      rect(-4, -30, 8, 18, '#4a4a55'); // barrel
      rect(-3, -30, 2, 18, '#6a6a78'); // shine
      rect(-6, -13, 12, 14, '#7a4a24'); // stock
      rect(-6, -13, 12, 2, '#5a3418');
      rect(-2, -8, 4, 3, '#f2c14e'); // brass
    }

    function drawBeak() {
      const cx = Math.floor(RW / 2);
      const s = Math.max(1, Math.round(RH / 100));
      ctx.fillStyle = '#f0a030';
      for (let i = 0; i < 6; i++) ctx.fillRect(cx - (6 - i) * s, RH - (i + 1) * s * 2, (6 - i) * 2 * s, s * 2);
    }

    /**
     * cam: { x, y, a, role }, others: [{ x, y, kind }], fx: { kick, flash, hurt }
     */
    function render(cam, others, fx = {}) {
      if (!resize()) return;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bg, 0, 0);
      const fov = W.RULES.fov;
      const D = RW / 2 / Math.tan(fov / 2);
      const mid = RH / 2;
      const camH = 0.5 + (cam.z || 0); // eye height in tiles (rises when a turkey jumps)
      for (let i = 0; i < RW; i++) {
        const off = Math.atan(((i + 0.5) / RW - 0.5) * 2 * Math.tan(fov / 2));
        const ray = W.castRay(cam.x, cam.y, cam.a + off, 24);
        const perp = Math.max(0.05, ray.dist * Math.cos(off));
        zbuf[i] = perp;
        if (!ray.tile) continue;
        const lh = D / perp;
        const top = mid - (1 - camH) * lh;
        const tex = TEXTURES[ray.tile] || TEXTURES['#'];
        ctx.drawImage(tex, Math.min(15, Math.floor(ray.u * 16)), 0, 1, 16, i, top, 1, lh);
        const shade = (ray.side ? 0.22 : 0) + Math.min(0.65, perp / 16);
        if (shade > 0.02) {
          ctx.fillStyle = `rgba(20, 14, 40, ${shade})`;
          ctx.fillRect(i, top, 1, lh);
        }
      }
      // Billboards, far to near
      const list = others.map((o) => {
        const dx = o.x - cam.x;
        const dy = o.y - cam.y;
        const diff = W.normAngle(Math.atan2(dy, dx) - cam.a);
        return { o, dist: Math.hypot(dx, dy), diff };
      }).filter((e) => Math.abs(e.diff) < fov / 2 + 0.4 && e.dist > 0.2).sort((a, b) => b.dist - a.dist);
      for (const { o, dist, diff } of list) {
        const perp = dist * Math.cos(diff);
        if (perp < 0.2) continue;
        const img = SPRITES[o.kind];
        const sh = (D / perp) * SPRITE_HEIGHT[o.kind];
        const sw = sh * (img.width / img.height);
        const floorY = mid + ((camH - (o.z || 0)) * D) / perp;
        const sx = RW / 2 + Math.tan(diff) * D - sw / 2;
        const bob = o.moving ? Math.abs(Math.sin(performance.now() / 90)) * sh * 0.04 : 0;
        for (let c = Math.max(0, Math.floor(sx)); c < Math.min(RW, Math.ceil(sx + sw)); c++) {
          if (perp >= zbuf[c]) continue;
          const u = Math.floor(((c - sx) / sw) * img.width);
          if (u < 0 || u >= img.width) continue;
          ctx.drawImage(img, u, 0, 1, img.height, c, floorY - sh - bob, 1, sh);
        }
      }
      if (cam.role === 'pilgrim') {
        // Crosshair
        ctx.fillStyle = fx.hit ? '#ff3b3b' : 'rgba(255,255,255,0.9)';
        const cx = Math.floor(RW / 2);
        const cy = Math.floor(mid);
        ctx.fillRect(cx - 4, cy, 3, 1); ctx.fillRect(cx + 2, cy, 3, 1);
        ctx.fillRect(cx, cy - 4, 1, 3); ctx.fillRect(cx, cy + 2, 1, 3);
        drawGun(fx.kick || 0, fx.flash);
      } else if (cam.role === 'turkey') {
        drawBeak();
      }
      if (fx.boost) {
        // Speed streaks rushing past the edges of the screen
        const t = performance.now() / 40;
        ctx.fillStyle = `rgba(255, 255, 255, ${0.55 * fx.boost})`;
        for (let i = 0; i < 14; i++) {
          const y = ((i * 53 + t * 7) % RH);
          const len = 10 + ((i * 37) % 22);
          const x = ((t * 9 + i * 71) % (RW / 3));
          ctx.fillRect(i % 2 ? x : RW - x - len, Math.floor(y), len, 1);
        }
      }
      if (fx.hurt) {
        ctx.fillStyle = `rgba(220, 30, 30, ${0.45 * fx.hurt})`;
        ctx.fillRect(0, 0, RW, RH);
      }
    }

    return { canvas, render };
  }

  // ---------- minimap / TV map ----------

  /** Draw the map tiles at `size` px per tile into a 2D context. */
  function drawMap(g, size) {
    g.imageSmoothingEnabled = false;
    for (let y = 0; y < W.H; y++) {
      for (let x = 0; x < W.W; x++) {
        const t = W.tileAt(x, y);
        if (t === '.') {
          g.fillStyle = (x + y) % 2 ? '#4a8a3a' : '#4f913e';
          g.fillRect(x * size, y * size, size, size);
        } else {
          g.drawImage(TEXTURES[t], 0, 0, 16, 16, x * size, y * size, size, size);
        }
      }
    }
  }

  window.TurkeyRender = { createView, drawMap, SPRITES, TEXTURES };
})();
