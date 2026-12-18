/* Flip Cup: draws one table lane (wood table, red cup, wind streaks) and plays back flips
   from FlipCup.simulate. Used by the TV (one lane per team) and by the phone of whoever is up.

   const scene = FlipCupScene.create({ tint: '#ff5d73' });
   parent.append(scene.canvas);          // the canvas fills its parent
   scene.setWind(0.6);
   scene.play(sim.frames, sim.fps, () => …);
   scene.reset();                        // back to face up in the middle */
(() => {
  const F = window.FlipCup;
  const VIEW_W = F.LANE * 2; // cup heights shown across
  const VIEW_ABOVE = 3.1; // cup heights shown above the table
  const VIEW_BELOW = 0.9; // and below it

  function create({ tint = null } = {}) {
    const canvas = document.createElement('canvas');
    canvas.className = 'fc-scene';
    const ctx = canvas.getContext('2d');
    let cw = 0, ch = 0, dpr = 1;
    let wind = 0;
    let pose = [0, F.REST_Y, 0, 0];
    let anim = null; // { frames, fps, start, onDone }
    const streaks = Array.from({ length: 34 }, () => ({ x: Math.random(), y: Math.random(), l: 0.5 + Math.random() }));

    function size() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      const r = Math.min(window.devicePixelRatio || 1, 2);
      if (w === cw && h === ch && r === dpr) return;
      cw = w; ch = h; dpr = r;
      canvas.width = Math.max(1, Math.round(w * r));
      canvas.height = Math.max(1, Math.round(h * r));
    }

    function frame(now, dt) {
      if (anim) {
        const i = Math.floor(((now - anim.start) / 1000) * anim.fps);
        if (i >= anim.frames.length - 1) {
          pose = anim.frames[anim.frames.length - 1];
          const done = anim.onDone;
          anim = null;
          done?.();
        } else pose = anim.frames[Math.max(0, i)];
      }
      if (!canvas.isConnected) return;
      size();
      if (!cw || !ch) return;
      const scale = Math.min(cw / VIEW_W, ch / (VIEW_ABOVE + VIEW_BELOW));
      const tableY = ch - VIEW_BELOW * scale;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawRoom(tableY, dt);
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * cw / 2, dpr * tableY);
      drawShadow(ctx, pose);
      drawCup(ctx, pose);
    }

    function drawRoom(tableY, dt) {
      const g = ctx.createLinearGradient(0, 0, 0, tableY);
      g.addColorStop(0, '#1d140e'); g.addColorStop(1, '#3a2617');
      ctx.fillStyle = g; ctx.fillRect(0, 0, cw, tableY);
      if (tint) { ctx.fillStyle = tint + '18'; ctx.fillRect(0, 0, cw, tableY); }
      const t = ctx.createLinearGradient(0, tableY, 0, ch);
      t.addColorStop(0, '#8a5a32'); t.addColorStop(0.06, '#6e4424'); t.addColorStop(1, '#3b2312');
      ctx.fillStyle = t; ctx.fillRect(0, tableY, cw, ch - tableY);
      ctx.strokeStyle = 'rgba(0,0,0,0.13)'; ctx.lineWidth = 1;
      for (let i = 1; i < 6; i++) {
        const y = tableY + (ch - tableY) * (i / 6) ** 1.4;
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(cw, y); ctx.stroke();
      }
      if (Math.abs(wind) < 0.03) return;
      ctx.strokeStyle = `rgba(255,255,255,${0.06 + Math.abs(wind) * 0.08})`; ctx.lineWidth = 2; ctx.lineCap = 'round';
      for (const s of streaks) {
        s.x += wind * dt * 0.9 * s.l;
        if (s.x > 1.1) { s.x = -0.1; s.y = Math.random(); } else if (s.x < -0.1) { s.x = 1.1; s.y = Math.random(); }
        const x = s.x * cw, y = s.y * tableY * 0.95, len = 16 + Math.abs(wind) * 45 * s.l;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - Math.sign(wind) * len, y); ctx.stroke();
      }
    }

    const scene = {
      canvas,
      get busy() { return Boolean(anim); },
      setWind(w) { wind = Number(w) || 0; },
      play(frames, fps, onDone) { anim = { frames, fps, start: performance.now(), onDone }; },
      reset() { anim = null; pose = [0, F.REST_Y, 0, 0]; },
      /** Face down, for a player who has finished. */
      showDone() { anim = null; pose = [0, -F.lowestOffset(Math.PI), Math.PI, 0]; },
      frame
    };
    scenes.add(scene);
    return scene;
  }

  function drawShadow(ctx, pose) {
    const [x, y, a] = pose;
    const lift = Math.max(0, -(y + F.lowestOffset(a)));
    const s = 1 / (1 + lift / 1.5);
    ctx.fillStyle = `rgba(0,0,0,${0.35 * s})`;
    ctx.beginPath(); ctx.ellipse(x, 0.03, F.TOP_R * 1.2 * s, F.TOP_R * 0.22 * s, 0, 0, Math.PI * 2); ctx.fill();
  }

  // A frustum with elliptical ends, seen slightly from above. Units: cup heights; the table top is y = 0.
  function drawCup(ctx, pose) {
    const [x, y, a, squash] = pose;
    const topR = F.TOP_R, botR = F.BOT_R, h2 = 0.5, cos = Math.cos(a);
    const tilt = 0.3 * Math.abs(cos);
    const eT = Math.max(topR * tilt, 0.001), eB = Math.max(botR * tilt, 0.001);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    const sq = squash * 0.08;
    ctx.scale(1 + sq, 1 - sq);

    const body = new Path2D();
    body.moveTo(-topR, -h2);
    body.lineTo(-botR, h2);
    body.ellipse(0, h2, botR, eB, 0, Math.PI, 0, true);
    body.lineTo(topR, -h2);
    body.ellipse(0, -h2, topR, eT, 0, 0, Math.PI, true);
    body.closePath();
    const g = ctx.createLinearGradient(-topR, 0, topR, 0);
    g.addColorStop(0, '#7d0d12'); g.addColorStop(0.22, '#e0313a'); g.addColorStop(0.35, '#ff7a7f');
    g.addColorStop(0.5, '#d8232c'); g.addColorStop(1, '#5e080c');
    ctx.fillStyle = g; ctx.fill(body);

    ctx.save(); ctx.clip(body);
    ctx.strokeStyle = 'rgba(0,0,0,0.18)'; ctx.lineWidth = 0.012;
    const up = cos >= 0;
    for (const f of [0.12, 0.2, 0.62, 0.7, 0.78]) {
      const ry = -h2 + f, r = topR + (botR - topR) * f;
      ctx.beginPath(); ctx.ellipse(0, ry, r, Math.max(r * tilt, 0.001), 0, up ? 0 : Math.PI, up ? Math.PI : Math.PI * 2); ctx.stroke();
    }
    ctx.restore();

    if (cos > 0.02) { // open top: white inside, rolled red rim
      const ig = ctx.createLinearGradient(0, -h2 - eT, 0, -h2 + eT);
      ig.addColorStop(0, '#cfcfd4'); ig.addColorStop(1, '#ffffff');
      ctx.fillStyle = ig; ctx.beginPath(); ctx.ellipse(0, -h2, topR * 0.94, eT * 0.94, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#b3141c'; ctx.lineWidth = 0.035;
      ctx.beginPath(); ctx.ellipse(0, -h2, topR, eT, 0, 0, Math.PI * 2); ctx.stroke();
    } else if (cos < -0.02) { // the base, facing up
      ctx.fillStyle = '#a3121a'; ctx.beginPath(); ctx.ellipse(0, h2, botR, eB, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#6b0a10'; ctx.lineWidth = 0.02; ctx.stroke();
      ctx.fillStyle = '#c51d26'; ctx.beginPath(); ctx.ellipse(0, h2, botR * 0.7, eB * 0.7, 0, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.strokeStyle = '#b3141c'; ctx.lineWidth = 0.035;
      ctx.beginPath(); ctx.moveTo(-topR, -h2); ctx.lineTo(topR, -h2); ctx.stroke();
    }
    ctx.restore();
  }

  // One animation loop for every scene on the page.
  const scenes = new Set();
  let last = performance.now();
  function loop(now) {
    const dt = Math.min((now - last) / 1000, 1 / 20);
    last = now;
    for (const s of scenes) s.frame(now, dt);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  /** Run fn(now, dt) every animation frame (shared loop). */
  const onFrame = (fn) => scenes.add({ frame: fn });

  window.FlipCupScene = { create, drawCup, drawShadow, onFrame };
})();
