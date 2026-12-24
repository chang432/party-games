/* Capture The Flag: the phone's planning tools, shared by the real game (play.js) and solo
   practice (solo.js).
   - createScroller: the field fills the screen's height and scrolls sideways, with a bar at the
     bottom to scrub across the map.
   - createPlanner: draw a path from your circle (Move) and/or aim your arms (Arms), which
     stick out while you stand still or travel with you along your path.
   - controls: the meter, mode switch and Clear / Stay put / Lock in buttons. */
window.CtfPlanner = (() => {
  const F = window.CTF;

  function createScroller(field) {
    const viewport = h('div', { class: 'ctf-scroll' }, field.canvas);
    const thumb = h('div', { class: 'ctf-bar-thumb' });
    const bar = h('div', { class: 'ctf-bar', 'aria-label': 'Scroll the map' }, thumb);
    const el = h('div', { class: 'ctf-scroller' }, viewport, bar);

    function sync() {
      const total = viewport.scrollWidth;
      const max = total - viewport.clientWidth;
      bar.classList.toggle('off', max <= 1);
      thumb.style.width = `${Math.min(100, (viewport.clientWidth / Math.max(1, total)) * 100)}%`;
      thumb.style.left = `${(viewport.scrollLeft / Math.max(1, total)) * 100}%`;
    }
    viewport.addEventListener('scroll', sync, { passive: true });

    // Drag (or tap) anywhere on the bar: the thumb's centre follows the finger.
    let dragging = false;
    const jump = (e) => {
      const r = bar.getBoundingClientRect();
      const frac = (e.clientX - r.left) / r.width;
      viewport.scrollLeft = frac * viewport.scrollWidth - viewport.clientWidth / 2;
    };
    bar.addEventListener('pointerdown', (e) => { dragging = true; bar.setPointerCapture?.(e.pointerId); jump(e); e.preventDefault(); });
    bar.addEventListener('pointermove', (e) => { if (dragging) jump(e); });
    for (const ev of ['pointerup', 'pointercancel']) bar.addEventListener(ev, () => { dragging = false; });

    /** Fill `height` CSS pixels; the width follows the field's shape (and scrolls). With
        whole = true, zoom out instead so the whole map fits on screen (no scrolling). */
    function fit(height, whole = false) {
      field.fit(viewport.clientWidth || el.clientWidth || window.innerWidth, Math.max(200, height), { fillHeight: !whole });
      if (whole) viewport.scrollLeft = 0;
      el.classList.toggle('whole', whole);
      sync();
    }

    /** Scroll so a field point is in the middle of the screen. */
    function centerOn(x, y) {
      const c = field.toCss(x, y);
      viewport.scrollLeft = c.left - viewport.clientWidth / 2;
      sync();
    }

    return { el, bar, fit, centerOn, sync };
  }

  /**
   * getMe() → the circle being planned for ({ x, y, team, boost }), or null when drawing isn't allowed.
   * onChange() is called whenever the draft path or arm changes; onWarn(text) for mistakes.
   */
  function createPlanner(field, { getMe, onChange, onWarn, onSketch }) {
    let mode = 'move';
    let sketching = false; // ✏️ on: dragging draws for teammates instead of planning (onSketch)
    let draft = null; // [[x, y], …]
    let raw = [];
    let arm = null; // [x, y]
    let drawing = false;
    let boost = false; // using my speed boost this turn

    const boosted = () => boost && Boolean(getMe()?.boost);
    /** Turn what was drawn into a path, as long as this turn's limit allows. */
    function redraft(me) {
      const pts = F.sanitizePath(raw, me, me.team, F.maxPath(boosted()));
      draft = pts ? pts.map((p) => [p.x, p.y]) : null;
      return pts;
    }

    function pointer(e) {
      if (sketching) {
        const at = field.toField(e.clientX, e.clientY);
        if (e.type === 'pointerdown') { drawing = true; field.canvas.setPointerCapture?.(e.pointerId); onSketch?.('start', at); }
        else if (!drawing) return;
        else if (e.type === 'pointermove') onSketch?.('move', at);
        else { drawing = false; onSketch?.('end', at); }
        e.preventDefault();
        return;
      }
      const me = getMe();
      if (!me) return;
      const at = field.toField(e.clientX, e.clientY);
      let warn = null;
      if (e.type === 'pointerdown') {
        if (mode === 'move' && Math.hypot(at.x - me.x, at.y - me.y) > F.START_SLOP) {
          onWarn?.('Start drawing on the circle with the white ring.');
          return;
        }
        drawing = true;
        field.canvas.setPointerCapture?.(e.pointerId);
        raw = [];
      } else if (!drawing) return;
      if (e.type === 'pointerup' || e.type === 'pointercancel') drawing = false;

      if (mode === 'reach') {
        // Aim from your circle towards your finger, wherever you touch.
        if (Math.hypot(at.x - me.x, at.y - me.y) > F.R * 0.5) {
          const end = F.sanitizeArm(at, me);
          arm = end ? [end.x, end.y] : arm;
        }
      } else {
        if (e.type !== 'pointerup' && e.type !== 'pointercancel') raw.push([at.x, at.y]);
        const pts = redraft(me);
        warn = pts?.blocked ? 'Only the other team can go into your safe zone.' : null;
      }
      onChange?.();
      if (warn) onWarn?.(warn); // after onChange, which redraws the controls
      e.preventDefault();
    }
    for (const ev of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) field.canvas.addEventListener(ev, pointer);

    function reset() { draft = null; raw = []; arm = null; drawing = false; }
    const hasPath = () => Boolean(draft && draft.length > 1);

    // The mode only says what a drag changes: the path and the arm are kept together.
    return {
      get mode() { return mode; },
      get sketching() { return sketching; },
      setSketching(on) { if (on !== sketching) { sketching = on; drawing = false; } },
      setMode(m) { if (m !== mode) { mode = m; drawing = false; onChange?.(); } },
      reset() { reset(); mode = 'move'; boost = false; },
      get canBoost() { return Boolean(getMe()?.boost); },
      get boost() { return boosted(); },
      setBoost(on) {
        boost = on;
        const me = getMe();
        if (me && raw.length) redraft(me); // the same drawing, cut at the new limit
        onChange?.();
      },
      clear() { reset(); },
      clearArm() { arm = null; },
      get draft() { return draft; },
      get arm() { return arm; },
      pct() { return draft ? Math.round((F.pathLength(draft.map(([x, y]) => ({ x, y }))) / F.maxPath(boosted())) * 100) : 0; },
      ready() { return hasPath() || Boolean(arm); },
      payload() { return hasPath() ? { path: draft, arm, boost: boosted() } : { stay: true, arm }; }
    };
  }

  /** The planning controls. lock(payload) sends a move; refresh() re-renders them. */
  function controls(planner, { color, hint, lock, refresh, onClear }) {
    const reach = planner.mode === 'reach';
    const pct = planner.pct();
    const modeBtn = (m, label) => h('button', {
      class: `ctf-mode${planner.mode === m ? ' on' : ''}`, type: 'button', text: label,
      onclick: () => { planner.setMode(m); refresh(); }
    });
    return h('div', { id: 'ctf-controls', class: 'ctf-controls' },
      h('div', { class: 'ctf-modes' }, modeBtn('move', '🏃 Move'), modeBtn('reach', planner.arm ? '🙌 Arms out ✓' : '🙌 Arms out'),
        planner.canBoost && h('button', {
          class: `ctf-mode ctf-boost${planner.boost ? ' on' : ''}`, type: 'button', 'aria-pressed': String(planner.boost),
          text: planner.boost ? '⚡ Boost on' : '⚡ Boost', onclick: () => { planner.setBoost(!planner.boost); refresh(); }
        })),
      reach
        ? h('div', { class: 'ctf-meter' }, h('div', { class: 'ctf-meter-fill', style: { width: planner.arm ? '100%' : '0%', '--c': color } }),
          h('span', { text: planner.arm ? 'Arms out! Tags anyone who touches them' : 'Drag to aim your arms' }))
        : h('div', { class: 'ctf-meter' }, h('div', { class: 'ctf-meter-fill', style: { width: `${pct}%`, '--c': color } }),
          h('span', { text: planner.draft ? `${pct}% of your move${planner.arm ? ' · arms out' : ''}` : 'Draw a path from your circle' })),
      h('div', { id: 'ctf-hint', class: 'ctf-hint', text: reach
        ? (planner.draft ? 'Your arms point this way the whole move. They only tag on your own half.' : 'Aim your arms. Draw a path too, or lock in to stay put. Arms only tag on your own half.')
        : planner.boost ? 'Boost on: 1.5× as fast and as far. Used up when this turn plays.' : planner.canBoost ? 'You have a speed boost! Tap ⚡ to use it this turn, or save it.' : hint }),
      h('div', { class: 'ctf-btns' },
        h('button', {
          class: 'btn ghost', text: reach && planner.arm ? 'Arms in' : 'Clear', disabled: !planner.ready(),
          onclick: () => { if (reach && planner.arm) planner.clearArm(); else planner.clear(); onClear?.(); refresh(); }
        }),
        h('button', { class: 'btn ghost', text: 'Stay put', onclick: () => { planner.reset(); lock({ stay: true }); } }),
        h('button', { class: 'btn', text: 'Lock in', disabled: !planner.ready(), onclick: () => lock(planner.payload()) })));
  }

  return { createScroller, createPlanner, controls };
})();
