/* Sketchy canvas (also used by Picture Codenames): renders drawing ops (shared by TV and phones) and captures strokes on the drawer's phone.
   An op is { s: strokeId, c: colour, w: width, p: [x0, y0, x1, y1, …] } on a 1000 × 750 grid. */
(() => {
  const GRID_W = 1000;
  const GRID_H = 750;

  function createSketch() {
    const canvas = h('canvas', { class: 'sk-canvas' });
    const ctx = canvas.getContext('2d');
    let ops = [];
    let turn = null;

    function drawOp(op) {
      const sx = canvas.width / GRID_W;
      const sy = canvas.height / GRID_H;
      const p = op.p;
      ctx.strokeStyle = op.c;
      ctx.fillStyle = op.c;
      ctx.lineWidth = Math.max(1, op.w * sx);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (p.length === 2) {
        ctx.beginPath();
        ctx.arc(p[0] * sx, p[1] * sy, Math.max(0.5, (op.w * sx) / 2), 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      ctx.beginPath();
      ctx.moveTo(p[0] * sx, p[1] * sy);
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] * sx, p[i + 1] * sy);
      ctx.stroke();
    }

    function redraw() {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ops.forEach(drawOp);
    }

    function fit() {
      const r = canvas.getBoundingClientRect();
      if (!r.width) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(r.width * dpr);
      const hgt = Math.round(r.height * dpr);
      if (canvas.width !== w || canvas.height !== hgt) {
        canvas.width = w;
        canvas.height = hgt;
        redraw();
      }
    }
    new ResizeObserver(fit).observe(canvas);

    return {
      canvas,
      fit,
      drawOp,
      /** Full replace (new turn, undo, clear, reconnect). */
      set(turnId, newOps) { turn = turnId; ops = [...newOps]; fit(); redraw(); },
      /** Live strokes from the drawer. Ignored if they belong to an old turn. */
      add(turnId, newOps) {
        if (turnId !== turn) return;
        ops.push(...newOps);
        newOps.forEach(drawOp);
      },
      /** Record an op already drawn locally (drawer's own strokes). */
      record(op) { ops.push(op); },
      get turn() { return turn; }
    };
  }

  /**
   * Lets the drawer draw on `sketch`. getTool() → { c, w }; send(ops) ships batches to the server;
   * isEnabled() is checked on every touch (the same canvas is reused when you're guessing).
   * spend(length) is optional, for limited ink: called with 0 as a stroke starts and then with each
   * bit of line, it returns how much of it can be drawn (0 to 1; at a stroke's start, 0 refuses it).
   * Strokes render locally right away; they're sent in small batches every ~40 ms.
   */
  function enableDrawing(sketch, { getTool, send, isEnabled, spend = () => 1 }) {
    const canvas = sketch.canvas;
    let seq = Math.floor(Math.random() * 1e6) * 100;
    let cur = null; // { s, c, w, pts: [...], sent: number of points already sent }
    let queue = [];
    let flushTimer = null;

    const toGrid = (e) => {
      const r = canvas.getBoundingClientRect();
      return [
        Math.max(0, Math.min(GRID_W, Math.round(((e.clientX - r.left) / r.width) * GRID_W))),
        Math.max(0, Math.min(GRID_H, Math.round(((e.clientY - r.top) / r.height) * GRID_H)))
      ];
    };

    function takeSegment(final) {
      if (!cur) return;
      const n = cur.pts.length / 2;
      if (n === 1 && final && cur.sent === 0) {
        queue.push({ s: cur.s, c: cur.c, w: cur.w, p: cur.pts.slice(0, 2) }); // a dot
        cur.sent = 1;
        return;
      }
      if (n - cur.sent < 1 || n < 2) return;
      const from = Math.max(0, cur.sent - 1); // overlap one point so segments join up
      queue.push({ s: cur.s, c: cur.c, w: cur.w, p: cur.pts.slice(from * 2) });
      cur.sent = n;
      if (cur.pts.length > 400) { // keep memory and message size small on long strokes
        cur.pts = cur.pts.slice(-2);
        cur.sent = 1;
      }
    }

    function flush() {
      takeSegment(false);
      if (!queue.length) return;
      const batch = queue.splice(0, 20);
      batch.forEach((op) => sketch.record(op));
      send(batch);
    }

    canvas.addEventListener('pointerdown', (e) => {
      if (!isEnabled()) return;
      e.preventDefault();
      if (!spend(0)) return;
      canvas.setPointerCapture(e.pointerId);
      const tool = getTool();
      const [x, y] = toGrid(e);
      cur = { s: ++seq, c: tool.c, w: tool.w, pts: [x, y], sent: 0 };
      sketch.drawOp({ c: cur.c, w: cur.w, p: [x, y] });
      if (!flushTimer) flushTimer = setInterval(flush, 40);
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!cur) return;
      e.preventDefault();
      let [x, y] = toGrid(e);
      const lx = cur.pts.at(-2);
      const ly = cur.pts.at(-1);
      if (Math.abs(x - lx) + Math.abs(y - ly) < 2) return;
      const part = spend(Math.hypot(x - lx, y - ly));
      if (part < 1) {
        x = Math.round(lx + (x - lx) * part);
        y = Math.round(ly + (y - ly) * part);
      }
      sketch.drawOp({ c: cur.c, w: cur.w, p: [lx, ly, x, y] });
      cur.pts.push(x, y);
      if (part < 1) end(); // out of ink
    });

    const end = () => {
      if (!cur) return;
      takeSegment(true);
      cur = null;
      flush();
      while (queue.length) flush();
      clearInterval(flushTimer);
      flushTimer = null;
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('lostpointercapture', end);
  }

  window.Sketchy = { createSketch, enableDrawing };
})();
