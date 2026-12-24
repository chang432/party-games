/* Capture The Flag: the field, path rules and the turn simulation.
   Loaded by the server (require) and by the TV and phones (window.CTF), so both agree on
   the geometry. The server runs the simulation; screens only play back its frames.

   The field is two phones wide and one phone tall, split down the middle:
   Red (L) owns the left half, Blue (R) the right. Each flag sits at the bottom of its half,
   and each team's jail is a small square in the back corner of its half. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CTF = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  const W = 800;
  const H = 1032; // the long side (what you scroll across on a phone)
  const MID = W / 2;
  const R = 16; // player radius
  const FLAG_R = 14; // how close you must get to grab a flag
  const JAIL = 96; // jail square side
  const MAX_PATH = 390; // how far everyone can move in one turn (same for all)
  const SPEED = 90; // units per second while a turn plays
  const FPS = 30;
  const MIN_STEP = 5; // path points closer than this are merged
  const MAX_POINTS = 240;
  const START_SLOP = R * 3; // a drawn path must start this close to your player
  const ARM_LEN = 70; // how far a player can stick their arms out (from their centre)

  const WIN_POINTS = 3; // a capture is a point; first team to this many wins

  const BOOST = 1.5; // a speed boost: this many times as fast, and as far, for one turn
  const maxPath = (boosted) => MAX_PATH * (boosted ? BOOST : 1);

  const TEAMS = ['L', 'R'];
  const other = (t) => (t === 'L' ? 'R' : 'L');
  /** Which half a point is in. */
  const sideOf = (x) => (x < MID ? 'L' : 'R');

  // Each flag sits at the back of its half, centred along it (on a phone: bottom middle for
  // your own flag, top middle for theirs).
  const FLAG_DEPTH = 60; // how far the flag is from the back line
  const FLAG_HOME = {
    L: { x: FLAG_DEPTH, y: H / 2 },
    R: { x: W - FLAG_DEPTH, y: H / 2 }
  };
  // One speed boost lies on each half, on the far side from the jail. Anyone can pick up either.
  const BOOST_R = 14;
  const BOOST_SPOT = {
    L: { x: MID / 2, y: H - 130 },
    R: { x: W - MID / 2, y: H - 130 }
  };
  // Safe zones: a rectangle around each flag. Nobody inside one can be tagged, and only the
  // other team may go in (defenders can't stand guard over their own flag).
  const SAFE_DEPTH = 98;  // from the back line towards the middle
  const SAFE_WIDTH = 165; // along the back line, centred on the flag
  const SAFE = {
    L: { x: 0, y: H / 2 - SAFE_WIDTH / 2, w: SAFE_DEPTH, h: SAFE_WIDTH },
    R: { x: W - SAFE_DEPTH, y: H / 2 - SAFE_WIDTH / 2, w: SAFE_DEPTH, h: SAFE_WIDTH }
  };
  const inRect = (p, r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
  /** Is this point inside either team's safe zone? */
  const isSafe = (p) => inRect(p, SAFE.L) || inRect(p, SAFE.R);

  // A team's jail is on its own half (prisoners there are from the other team), in one
  // corner at the back, as far from the middle line as it goes.
  const JAILS = {
    L: [{ x: 0, y: 0, w: JAIL, h: JAIL }],
    R: [{ x: W - JAIL, y: 0, w: JAIL, h: JAIL }]
  };

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function circleTouchesRect(c, r, rect) {
    const nx = clamp(c.x, rect.x, rect.x + rect.w);
    const ny = clamp(c.y, rect.y, rect.y + rect.h);
    return Math.hypot(c.x - nx, c.y - ny) < r;
  }

  /** Starting spots for a team: a line along the middle of its half, in front of the flag
      (a second line behind it for big teams). */
  function spawnSpots(team, n) {
    const back = team === 'L' ? 1 : -1; // direction from the middle towards the back line
    const spots = [];
    const perRow = Math.min(n, 6);
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / perRow);
      const inRow = Math.min(perRow, n - row * perRow);
      const col = i % perRow;
      spots.push({
        x: Math.round(MID - back * (MID * 0.45 + row * R * 3.2)),
        y: Math.round(JAIL + R * 2 + ((col + 1) * (H - 2 * (JAIL + R * 2))) / (inRow + 1)) // clear of the jail (and the other side line)
      });
    }
    return spots;
  }

  /**
   * Where the k-th prisoner stands. The first is inside the jail, against the edge facing the
   * middle; each one after that links on, body to body, in a chain towards their own half.
   */
  function jailSpot(jailTeam, k) {
    const j = JAILS[jailTeam][0];
    const dir = jailTeam === 'L' ? 1 : -1; // from the back line towards the middle
    const front = dir > 0 ? j.x + j.w : j.x;
    const depth = Math.min(Math.abs(MID - front) - R, R * (2 * k - 1)); // never past the middle line
    return { x: front + dir * depth, y: j.y + j.h / 2 };
  }

  const pathLength = (pts) => {
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
    return len;
  };

  /**
   * Clean up a drawn path: it starts at `from`, stays on the field, drops tiny steps and is cut
   * off once it reaches `max` (see maxPath). With `team`, it also stops at the edge of that team's own
   * safe zone (the returned array then has blocked = true). Returns [{x, y}, …] (first
   * point = from), or null if the drawing doesn't start near the player.
   */
  function sanitizePath(raw, from, team, max = MAX_PATH) {
    const own = team ? SAFE[team] : null;
    let blocked = false;
    if (!Array.isArray(raw)) return null;
    const pts = [{ x: from.x, y: from.y }];
    let len = 0;
    for (let i = 0; i < raw.length && i < MAX_POINTS * 4; i++) {
      const p = raw[i];
      const x = Array.isArray(p) ? p[0] : p?.x;
      const y = Array.isArray(p) ? p[1] : p?.y;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      const q = { x: clamp(x, R, W - R), y: clamp(y, R, H - R) };
      if (i === 0) {
        if (dist(q, from) > START_SLOP) return null;
        continue; // the path starts at the player, wherever the finger landed on them
      }
      const last = pts[pts.length - 1];
      let d = dist(last, q);
      if (d < MIN_STEP) continue;
      if (own) {
        // Walk the segment in small steps; stop just before it enters our own safe zone.
        const steps = Math.ceil(d / 3);
        for (let k = 1; k <= steps; k++) {
          const t = k / steps;
          if (inRect({ x: last.x + (q.x - last.x) * t, y: last.y + (q.y - last.y) * t }, own)) {
            const tStop = (k - 1) / steps;
            q.x = last.x + (q.x - last.x) * tStop;
            q.y = last.y + (q.y - last.y) * tStop;
            d = dist(last, q);
            blocked = true;
            break;
          }
        }
      }
      if (len + d >= max) {
        const t = (max - len) / d;
        pts.push({ x: last.x + (q.x - last.x) * t, y: last.y + (q.y - last.y) * t });
        len = max;
        break;
      }
      if (d > 0.5) {
        pts.push(q);
        len += d;
      }
      if (blocked || pts.length >= MAX_POINTS) break;
    }
    // Rounding must not nudge the end point over the zone's edge.
    const out = pts.map((p) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }));
    if (own) {
      const end = out[out.length - 1];
      if (out.length > 1 && inRect(end, own)) out[out.length - 1] = pts[pts.length - 1];
    }
    if (blocked) out.blocked = true;
    return out;
  }

  /**
   * Arms: anyone can reach out in one direction, standing still or moving. Returns the arm's
   * end point as planned from where they start (ARM_LEN from `from`, towards `toward`, kept on
   * the field), or null without a direction. While moving, the arm keeps pointing the same way.
   */
  function sanitizeArm(toward, from) {
    const x = Array.isArray(toward) ? toward[0] : toward?.x;
    const y = Array.isArray(toward) ? toward[1] : toward?.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const d = Math.hypot(x - from.x, y - from.y);
    if (d < 1) return null;
    const ex = clamp(from.x + ((x - from.x) / d) * ARM_LEN, 0, W);
    const ey = clamp(from.y + ((y - from.y) / d) * ARM_LEN, 0, H);
    return { x: Math.round(ex * 10) / 10, y: Math.round(ey * 10) / 10 };
  }

  /** Distance from point p to the segment a–b. */
  function segDist(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1) : 0;
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  /** Point `d` along a path. */
  function pointAt(pts, d) {
    let left = d;
    for (let i = 1; i < pts.length; i++) {
      const seg = dist(pts[i - 1], pts[i]);
      if (left <= seg) {
        const t = seg ? left / seg : 0;
        return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
      }
      left -= seg;
    }
    return { ...pts[pts.length - 1] };
  }

  /**
   * Play one turn. Everyone moves along their path at the same speed, at the same time.
   *   players: [{ id, team, x, y, jailed, path, arm }]   (path from sanitizePath, or null to stay put;
   *            arm from sanitizeArm; it moves with the player), plus
   *            boost (holding a speed boost) and boosting (using one this turn)
   *   flags:   { L: { carrier: id | null }, R: { … } }   (the flag a team defends)
   *   boosts:  { L: true, R: true }   (which halves still have their speed boost lying there)
   * Rules, checked every tick:
   *   - Tag: a player in the other team's half who touches an opponent standing in their own
   *     half is out: they go to that team's jail, and drop any flag they carried (it goes home).
   *     A defender with their arms out also tags anyone touching the arm (moving or not).
   *     Nobody can be tagged inside a safe zone (the rectangle around each flag).
   *   - Rescue: touching the other team's jail, or any teammate in the chain leading out of it
   *     (see jailSpot), frees every jailed teammate; they respawn on their own side.
   *   - Grab: touching the other team's flag picks it up.
   *   - Boost: touching a speed boost picks it up, to use on a later turn (one at a time).
   *   - Capture: carrying the other team's flag back into your own half (a point; ends the turn).
   *   - Wipeout: once a whole team is in jail, the other team wins the game outright.
   * Returns { fps, ids, frames, events, players, flags, boosts, winner, wipeout }, where winner is the
   * team that captured or wiped the others out this turn (or null).
   */
  function simulate(players, flagsIn, boostsIn) {
    const ps = players.map((p) => {
      const path = !p.jailed && p.path && p.path.length > 1 ? p.path : null;
      // The arm is kept as an offset from the player, so it travels with them.
      const arm = !p.jailed && p.arm && Number.isFinite(p.arm.x) && Number.isFinite(p.arm.y) ? { dx: p.arm.x - p.x, dy: p.arm.y - p.y } : null;
      return { id: p.id, team: p.team, x: p.x, y: p.y, jailed: Boolean(p.jailed), boost: Boolean(p.boost), step: (SPEED / FPS) * (p.boosting ? BOOST : 1), path, arm, len: path ? pathLength(path) : 0, d: 0 };
    });
    const flags = {
      L: { carrier: flagsIn?.L?.carrier ?? null },
      R: { carrier: flagsIn?.R?.carrier ?? null }
    };
    const boosts = { L: Boolean(boostsIn?.L), R: Boolean(boostsIn?.R) };
    const byId = new Map(ps.map((p) => [p.id, p]));
    const ids = ps.map((p) => p.id);
    const frames = [];
    const events = [];
    let winner = null;
    let wipeout = false;
    const ticks = Math.max(0, ...ps.map((p) => Math.ceil(p.len / p.step)));

    const flagPos = (team) => {
      const c = flags[team].carrier && byId.get(flags[team].carrier);
      return c ? { x: c.x, y: c.y } : { ...FLAG_HOME[team] };
    };
    const snap = () => {
      frames.push({
        p: ps.map((p) => [Math.round(p.x), Math.round(p.y), p.jailed ? 1 : 0, p.boost ? 1 : 0]),
        f: { L: flags.L.carrier, R: flags.R.carrier },
        b: { ...boosts }
      });
    };
    const sendToJail = (p) => {
      const jailTeam = other(p.team);
      const spot = jailSpot(jailTeam, ps.filter((q) => q.jailed && q.team === p.team).length);
      p.jailed = true;
      p.path = null;
      p.x = spot.x;
      p.y = spot.y;
    };

    snap();
    for (let t = 1; t <= ticks && !winner; t++) {
      for (const p of ps) {
        if (p.jailed || !p.path || p.d >= p.len) continue;
        const d = Math.min(p.len, p.d + p.step);
        const at = pointAt(p.path, d);
        // Your own safe zone is off limits: stop at its edge.
        if (inRect(at, SAFE[p.team])) { p.d = p.len; continue; }
        p.d = d;
        p.x = at.x;
        p.y = at.y;
      }

      // Tags (all at once, so two tags in the same tick both count). Nobody in a safe zone.
      const tagged = [];
      for (const p of ps) {
        if (p.jailed || sideOf(p.x) === p.team || isSafe(p)) continue;
        const by = ps.find((q) => !q.jailed && q.team !== p.team && sideOf(q.x) === q.team &&
          (dist(p, q) < R * 2 || (q.arm && segDist(p, q, { x: q.x + q.arm.dx, y: q.y + q.arm.dy }) < R + 3)));
        if (by) tagged.push([p, by]);
      }
      for (const [p, by] of tagged) {
        const carrying = TEAMS.find((team) => flags[team].carrier === p.id);
        if (carrying) {
          flags[carrying].carrier = null;
          events.push({ frame: t, type: 'drop', who: p.id, flag: carrying });
        }
        sendToJail(p);
        events.push({ frame: t, type: 'tag', who: p.id, by: by.id });
      }

      // Rescues: touching the jail, or anyone in the chain out of it, frees every teammate.
      for (const p of ps) {
        if (p.jailed) continue;
        const freed = ps.filter((q) => q.jailed && q.team === p.team);
        if (!freed.length) continue;
        const touching = JAILS[other(p.team)].some((jail) => circleTouchesRect(p, R, jail)) || freed.some((q) => dist(p, q) < R * 2);
        if (!touching) continue;
        const spots = spawnSpots(p.team, freed.length);
        freed.forEach((q, i) => { q.jailed = false; q.x = spots[i].x; q.y = spots[i].y; q.path = null; });
        events.push({ frame: t, type: 'rescue', by: p.id, freed: freed.map((q) => q.id) });
      }

      // Wipeout: a whole team in jail loses the game on the spot.
      const out = TEAMS.find((team) => ps.some((p) => p.team === team) && ps.every((p) => p.team !== team || p.jailed));
      if (out) {
        winner = other(out);
        wipeout = true;
        events.push({ frame: t, type: 'wipeout', team: winner });
        snap();
        break;
      }

      // Grabs
      for (const team of TEAMS) {
        if (flags[team].carrier) continue;
        const home = FLAG_HOME[team];
        const grabber = ps.find((p) => !p.jailed && p.team !== team && dist(p, home) < R + FLAG_R);
        if (grabber) {
          flags[team].carrier = grabber.id;
          events.push({ frame: t, type: 'grab', who: grabber.id, flag: team });
        }
      }

      // Speed boosts lying on the field
      for (const side of TEAMS) {
        if (!boosts[side]) continue;
        const taker = ps.find((p) => !p.jailed && !p.boost && dist(p, BOOST_SPOT[side]) < R + BOOST_R);
        if (!taker) continue;
        boosts[side] = false;
        taker.boost = true;
        events.push({ frame: t, type: 'boost', who: taker.id, side });
      }

      // Capture: a carrier made it home.
      for (const team of TEAMS) {
        const c = flags[team].carrier && byId.get(flags[team].carrier);
        if (c && sideOf(c.x) === c.team) {
          winner = c.team;
          events.push({ frame: t, type: 'win', who: c.id, team: c.team });
        }
      }
      snap();
    }

    return {
      fps: FPS,
      ids,
      frames,
      events,
      winner,
      wipeout,
      players: ps.map((p) => ({ id: p.id, x: p.x, y: p.y, jailed: p.jailed, boost: p.boost })),
      flags,
      boosts,
      flagPos: { L: flagPos('L'), R: flagPos('R') }
    };
  }

  return {
    W, H, MID, R, FLAG_R, JAIL, MAX_PATH, SPEED, FPS, WIN_POINTS, BOOST, BOOST_R, BOOST_SPOT, maxPath, START_SLOP, MIN_STEP, ARM_LEN,
    TEAMS, FLAG_HOME, JAILS, SAFE, isSafe, inRect, other, sideOf, spawnSpots, jailSpot, pathLength, sanitizePath, sanitizeArm, segDist, pointAt, simulate,
    circleTouchesRect
  };
});
