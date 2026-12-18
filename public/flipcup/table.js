/* Flip Cup — the TV's long table, seen from above. Red sits along the top edge and Blue along the
   bottom, both in order from spot 1 on the left to the last spot on the right, each with a cup in
   front of them. The wind for each spot is written down the middle, because both teams share it.

   const table = FlipCupTable.create();
   parent.append(table.canvas);   // fills its parent
   table.setState(state);         // on every server state
   table.playFlip(msg);           // on every 'flip' event: animates that player's cup + result */
(() => {
  const F = window.FlipCup;
  const DPR = () => Math.min(window.devicePixelRatio || 1, 2);
  const FLASH_MS = 1500;

  function create() {
    const canvas = document.createElement('canvas');
    canvas.className = 'fc-table';
    const ctx = canvas.getContext('2d');
    let cw = 0, ch = 0, dpr = 1;
    let s = null;
    // Per team: the flip in the air, the pose it ended in (held briefly), and the result bubble.
    const live = { L: { anim: null, hold: null, flash: null }, R: { anim: null, hold: null, flash: null } };

    function size() {
      const w = canvas.clientWidth, h = canvas.clientHeight, r = DPR();
      if (w === cw && h === ch && r === dpr) return;
      cw = w; ch = h; dpr = r;
      canvas.width = Math.max(1, Math.round(w * r));
      canvas.height = Math.max(1, Math.round(h * r));
    }

    function playFlip(msg) {
      const L = live[msg.team];
      L.anim = { frames: msg.frames, fps: msg.fps, start: performance.now(), col: msg.leg, msg };
      L.hold = null;
      L.flash = null;
    }

    function reset() {
      for (const L of Object.values(live)) { L.anim = null; L.hold = null; L.flash = null; }
    }

    // ---------- drawing helpers ----------

    function roundRect(x, y, w, h, r) {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
    }

    const font = (px, weight = 800) => `${weight} ${Math.round(px)}px system-ui, -apple-system, "Segoe UI", sans-serif`;

    function fitText(text, maxW, px, weight) {
      ctx.font = font(px, weight);
      while (px > 8 && ctx.measureText(text).width > maxW) { px -= 1; ctx.font = font(px, weight); }
      return px;
    }

    function windLabel(w) {
      const info = F.windInfo(w);
      if (!info.dir) return { text: 'calm', color: '#bfe9ff' };
      return { text: `${info.dir > 0 ? '→' : '←'} ${info.mph} mph`, color: info.mph < 6 ? '#bfe9ff' : info.mph < 12 ? '#ffe08a' : '#ff9a7a' };
    }

    // ---------- frame ----------

    function frame(now) {
      // Advance animations even when hidden, so they finish on time.
      for (const t of ['L', 'R']) {
        const L = live[t];
        if (L.anim) {
          const i = Math.floor(((now - L.anim.start) / 1000) * L.anim.fps);
          if (i >= L.anim.frames.length - 1) {
            L.hold = { pose: L.anim.frames[L.anim.frames.length - 1], col: L.anim.col, until: now + FLASH_MS * 0.7 };
            const v = F.verdict(L.anim.msg);
            L.flash = { title: v.title, sub: v.sub, good: L.anim.msg.result === 'flip', col: L.anim.col, t0: now };
            L.anim = null;
          }
        }
        if (L.hold && now > L.hold.until) L.hold = null;
        if (L.flash && now - L.flash.t0 > FLASH_MS) L.flash = null;
      }
      if (!canvas.isConnected || !s) return;
      size();
      if (!cw || !ch) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      draw(now);
    }

    function draw(now) {
      const n = Math.max(1, s.order.L.length);
      const tableTop = ch * 0.22, tableBot = ch * 0.78, th = tableBot - tableTop;
      const left = cw * 0.025, right = cw * 0.975;
      const colW = (right - left) / n;
      const u = Math.min(colW * 0.42, th * 0.3); // one cup height, in px
      const base = { L: tableTop + th * 0.38, R: tableBot - th * 0.1 }; // where each team's cups stand
      const chipY = { L: ch * 0.11, R: ch * 0.89 };
      const chipH = ch * 0.12;

      // The table.
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = ch * 0.04; ctx.shadowOffsetY = ch * 0.012;
      const wood = ctx.createLinearGradient(0, tableTop, 0, tableBot);
      wood.addColorStop(0, '#9a6638'); wood.addColorStop(0.5, '#7a4b28'); wood.addColorStop(1, '#5e3819');
      ctx.fillStyle = wood;
      roundRect(left, tableTop, right - left, th, ch * 0.03); ctx.fill();
      ctx.restore();
      ctx.save();
      roundRect(left, tableTop, right - left, th, ch * 0.03); ctx.clip();
      ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = 1;
      for (let i = 1; i < 9; i++) { const y = tableTop + (th * i) / 9; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke(); }
      // Team-coloured edges.
      ctx.fillStyle = s.teams.L.color + '55'; ctx.fillRect(left, tableTop, right - left, th * 0.035);
      ctx.fillStyle = s.teams.R.color + '55'; ctx.fillRect(left, tableBot - th * 0.035, right - left, th * 0.035);
      // Lines between spots.
      ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.setLineDash([ch * 0.012, ch * 0.012]);
      for (let i = 1; i < n; i++) { const x = left + colW * i; ctx.beginPath(); ctx.moveTo(x, tableTop + th * 0.05); ctx.lineTo(x, tableBot - th * 0.05); ctx.stroke(); }
      ctx.setLineDash([]);
      ctx.restore();

      // Spot number + shared wind down the middle.
      const midY = tableTop + th * 0.49;
      for (let i = 0; i < n; i++) {
        const cx = left + colW * (i + 0.5);
        const active = s.progress.L.leg === i || s.progress.R.leg === i;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.globalAlpha = active ? 1 : 0.6;
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.font = font(Math.min(th * 0.07, colW * 0.14), 900);
        ctx.fillText(`#${i + 1}`, cx, midY - th * 0.035);
        const wl = windLabel(s.winds[i] ?? 0);
        ctx.fillStyle = wl.color;
        fitText(wl.text, colW * 0.9, Math.min(th * 0.075, colW * 0.16), 900);
        ctx.fillText(wl.text, cx, midY + th * 0.045);
        ctx.globalAlpha = 1;
      }

      for (const t of ['L', 'R']) {
        const prog = s.progress[t];
        const L = live[t];
        const color = s.teams[t].color;
        for (let i = 0; i < n; i++) {
          const cx = left + colW * (i + 0.5);
          const status = i < prog.leg ? 'done' : i === prog.leg ? 'now' : 'next';
          const p = s.players.find((pl) => pl.id === s.order[t][i]);

          // The cup.
          let pose = status === 'done' ? [0, -F.lowestOffset(Math.PI), Math.PI, 0] : [0, F.REST_Y, 0, 0];
          let flying = false;
          if (L.anim && L.anim.col === i) {
            const k = Math.max(0, Math.floor(((now - L.anim.start) / 1000) * L.anim.fps));
            pose = L.anim.frames[Math.min(k, L.anim.frames.length - 1)];
            flying = true;
          } else if (L.hold && L.hold.col === i) pose = L.hold.pose;
          // Squeeze the flight into the spot: less sideways drift, a bit less height.
          const lift = -(pose[1] + F.lowestOffset(pose[2]));
          const shown = [pose[0] * 0.3, -F.lowestOffset(pose[2]) - lift * 0.75, pose[2], pose[3]];
          ctx.save();
          ctx.translate(cx, base[t]);
          ctx.scale(u, u);
          ctx.globalAlpha = status === 'next' ? 0.75 : 1;
          FlipCupScene.drawShadow(ctx, shown);
          FlipCupScene.drawCup(ctx, shown);
          ctx.restore();

          // The player's seat.
          const chipW = Math.min(colW * 0.9, ch * 0.6);
          let y = chipY[t];
          let scale = 1;
          if (status === 'now' && prog.leg < n) {
            scale = 1 + 0.04 * Math.sin(now / 180);
            if (flying) y += (t === 'L' ? -1 : 1) * ch * 0.008 * Math.abs(Math.sin(now / 60));
          }
          ctx.save();
          ctx.translate(cx, y);
          ctx.scale(scale, scale);
          ctx.globalAlpha = p && !p.connected ? 0.4 : status === 'done' ? 0.5 : status === 'next' ? 0.8 : 1;
          if (status === 'now') { ctx.shadowColor = color; ctx.shadowBlur = ch * 0.04; }
          ctx.fillStyle = status === 'done' ? 'rgba(255,255,255,0.18)' : status === 'now' ? color : color + '66';
          roundRect(-chipW / 2, -chipH / 2, chipW, chipH, chipH / 2); ctx.fill();
          ctx.shadowBlur = 0;
          if (status === 'now') { ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(2, ch * 0.006); ctx.stroke(); }
          const label = `${status === 'done' ? '✓ ' : ''}${p?.name ?? '?'}`;
          ctx.fillStyle = status === 'now' ? '#1b0f3b' : '#fff';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          fitText(label, chipW * 0.86, chipH * 0.5, 900);
          ctx.fillText(label, 0, chipH * 0.03);
          ctx.restore();

          // Flip dots for whoever is up, between their seat and the table.
          if (status === 'now') {
            const dy = t === 'L' ? (chipY.L + chipH / 2 + tableTop) / 2 : (chipY.R - chipH / 2 + tableBot) / 2;
            const r = Math.min(ch * 0.012, colW * 0.04);
            for (let k = 0; k < s.flipsEach; k++) {
              const dx = cx + (k - (s.flipsEach - 1) / 2) * r * 3;
              ctx.beginPath(); ctx.arc(dx, dy, r, 0, Math.PI * 2);
              if (k < prog.flips) { ctx.fillStyle = '#3ddc97'; ctx.fill(); } else { ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 2; ctx.stroke(); }
            }
          }
        }

        // The result bubble, popping up on the flipper's seat.
        const fl = L.flash;
        if (fl) {
          const age = (now - fl.t0) / 1000;
          const pop = Math.min(1, age / 0.22);
          const sc = pop < 1 ? 0.3 + 0.7 * (1 + 2.2 * (pop - 1) ** 3 + 1.2 * (pop - 1) ** 2) : 1;
          const fade = Math.max(0, Math.min(1, (FLASH_MS / 1000 - age) / 0.3));
          const cx = Math.max(left + ch * 0.12, Math.min(right - ch * 0.12, left + colW * (fl.col + 0.5)));
          const by = chipY[t]; // over the flipper's seat, so each team's result sits on its own side
          ctx.save();
          ctx.globalAlpha = fade;
          ctx.translate(cx, by);
          ctx.scale(sc, sc);
          const titlePx = Math.min(ch * 0.06, colW * 0.2);
          ctx.font = font(titlePx, 900);
          const bw = Math.max(ctx.measureText(fl.title).width, (ctx.font = font(titlePx * 0.5, 700), ctx.measureText(fl.sub).width)) + titlePx * 1.2;
          const bh = titlePx * 2.1;
          ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 12;
          ctx.fillStyle = fl.good ? '#3ddc97' : '#ffb627';
          roundRect(-bw / 2, -bh / 2, bw, bh, bh * 0.3); ctx.fill();
          ctx.shadowBlur = 0;
          ctx.fillStyle = '#1b0f3b'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.font = font(titlePx, 900); ctx.fillText(fl.title, 0, -bh * 0.14);
          ctx.font = font(titlePx * 0.5, 700); ctx.fillText(fl.sub, 0, bh * 0.25);
          ctx.restore();
        }
      }
    }

    FlipCupScene.onFrame(frame);
    return { canvas, setState(state) { s = state; }, playFlip, reset };
  }

  window.FlipCupTable = { create };
})();
