/* Turkey Hunt world: the map, movement with collisions, and ray casting.
   Shared by the server (require) and the browser (window.TurkeyWorld), so the phones'
   own movement and the server's checks follow exactly the same rules. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TurkeyWorld = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  // # stone wall · W barn wood · S stone block · H hay bale · T tree · . open ground
  const MAP = [
    '################################',
    '#......#........T.......#......#',
    '#.HH...#..SSS.......H...#..TT..#',
    '#......#..SSS...........#......#',
    '#..T......SSS...WWWW...........#',
    '#...............W..W.......H...#',
    '###.###...H.....W..W...SS......#',
    '#.....#.........WW.W...SS..T...#',
    '#..H..#..T..............####.###',
    '#.....#.......H....T...........#',
    '#.........WWW..................#',
    '#..TT.....W.......HH....T...H..#',
    '#.........W.....T.......T......#',
    '####..##..W..S.......###.......#',
    '#.....#.......S......#.........#',
    '#..H..#..H.....S.....#..WWWW...#',
    '#.....#..........T...#..W..W...#',
    '#.....#####..........#..W......#',
    '#..........T....HH.........T...#',
    '#..SS.......................H..#',
    '#..SS....WWWW....T.....SSS.....#',
    '#...........W..........S.......#',
    '#..T....H...W.....H........T...#',
    '################################'
  ];
  const W = MAP[0].length;
  const H = MAP.length;

  const RULES = {
    radius: 0.25, // body size in tiles
    pilgrimSpeed: 2.6, // tiles / s
    turkeySpeed: 4.7, // very fast
    fov: (90 * Math.PI) / 180, // wide, so you can see more around you on a small screen
    fireCooldownMs: 3000, // a blunderbuss takes a while to reload
    turkeyHp: 3,
    boosts: 3, // speed boosts the turkey can use per round
    boostMs: 2000,
    boostMultiplier: 1.8,
    jumpMs: 700, // turkeys hop; shots pass under them while airborne
    jumpCooldownMs: 1400,
    jumpHeight: 0.6, // tiles, for drawing
    hitRadius: 0.5, // generous: you're aiming with a thumb
    shotRange: 16
  };

  const PILGRIM_SPAWNS = [
    [1.5, 21.5], [2.5, 21.5], [1.5, 20.5], [2.5, 22.5], [1.5, 19.5], [2.5, 18.5],
    [3.5, 18.5], [4.5, 21.5], [5.5, 22.5], [5.5, 19.5], [5.5, 18.5], [6.5, 21.5],
    [7.5, 21.5], [6.5, 19.5]
  ];
  const TURKEY_SPAWNS = [[29.5, 1.5], [30.5, 3.5], [29.5, 12.5], [21.5, 1.5]];

  const tileAt = (tx, ty) => (tx < 0 || ty < 0 || tx >= W || ty >= H ? '#' : MAP[ty][tx]);
  const isSolid = (tx, ty) => tileAt(tx, ty) !== '.';

  /** Does a circle at (x, y) overlap any solid tile? */
  function collides(x, y, r = RULES.radius) {
    for (let ty = Math.floor(y - r); ty <= Math.floor(y + r); ty++) {
      for (let tx = Math.floor(x - r); tx <= Math.floor(x + r); tx++) {
        if (!isSolid(tx, ty)) continue;
        const cx = Math.max(tx, Math.min(x, tx + 1));
        const cy = Math.max(ty, Math.min(y, ty + 1));
        if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) return true;
      }
    }
    return false;
  }

  /** Move by (dx, dy), sliding along walls. Small steps so fast movers can't skip a wall. */
  function move(x, y, dx, dy, r = RULES.radius) {
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.1));
    for (let i = 0; i < steps; i++) {
      const nx = x + dx / steps;
      if (!collides(nx, y, r)) x = nx;
      const ny = y + dy / steps;
      if (!collides(x, ny, r)) y = ny;
    }
    return [x, y];
  }

  /**
   * DDA ray cast. Returns { dist, tile, side, u } where side is 0 for an x-face, 1 for a
   * y-face and u (0…1) is where along the face the ray hit (for texturing).
   */
  function castRay(x, y, angle, maxDist = 64) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let tx = Math.floor(x);
    let ty = Math.floor(y);
    const stepX = dx < 0 ? -1 : 1;
    const stepY = dy < 0 ? -1 : 1;
    const ddx = Math.abs(1 / (dx || 1e-9));
    const ddy = Math.abs(1 / (dy || 1e-9));
    let sx = (dx < 0 ? x - tx : tx + 1 - x) * ddx;
    let sy = (dy < 0 ? y - ty : ty + 1 - y) * ddy;
    let side = 0;
    for (let i = 0; i < 256; i++) {
      if (sx < sy) { sx += ddx; tx += stepX; side = 0; } else { sy += ddy; ty += stepY; side = 1; }
      const dist = side === 0 ? sx - ddx : sy - ddy;
      if (dist > maxDist) return { dist: maxDist, tile: null, side, u: 0 };
      if (isSolid(tx, ty)) {
        const hit = side === 0 ? y + dist * dy : x + dist * dx;
        return { dist, tile: tileAt(tx, ty), side, u: hit - Math.floor(hit) };
      }
    }
    return { dist: maxDist, tile: null, side, u: 0 };
  }

  /** Can (x1, y1) see (x2, y2) with nothing solid in between? */
  function lineOfSight(x1, y1, x2, y2) {
    const d = Math.hypot(x2 - x1, y2 - y1);
    return castRay(x1, y1, Math.atan2(y2 - y1, x2 - x1), d + 0.01).dist >= d;
  }

  /** Distance along a ray (from x, y at angle) to where it passes within r of (cx, cy), or null. */
  function rayHitsCircle(x, y, angle, cx, cy, r) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const fx = cx - x;
    const fy = cy - y;
    const t = fx * dx + fy * dy; // closest approach along the ray
    if (t < 0) return null;
    const d2 = fx * fx + fy * fy - t * t;
    if (d2 > r * r) return null;
    return t - Math.sqrt(r * r - d2);
  }

  const normAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  return { MAP, W, H, RULES, PILGRIM_SPAWNS, TURKEY_SPAWNS, tileAt, isSolid, collides, move, castRay, lineOfSight, rayHitsCircle, normAngle };
});
