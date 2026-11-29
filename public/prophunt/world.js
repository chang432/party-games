/* Prop Hunt — the shared world: map geometry, the prop catalogue, decoy placements, movement
   physics and ray tests. Loaded by the server (require) and by the browser (window.PropWorld)
   so phones predict their own movement with exactly the rules the server checks.

   Coordinates are metres, Three.js style: x east, y up, z south. Yaw 0 faces −z. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PropWorld = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  const RULES = {
    hunterSpeed: 4.3,
    propSpeed: 4.0, // × the prop's own speed factor
    gravity: 22,
    jumpSpeed: 7.6, // ≈1.3 m jump
    stepHeight: 0.36, // walk up stairs and over small things
    hunterRadius: 0.3,
    hunterHeight: 1.8,
    eyeHeight: 1.62,
    ammo: 100,
    killAmmo: 10, // bullets back for every prop you find
    fireCooldownMs: 380,
    shotRange: 45,
    morphCooldownMs: 5000,
    hideSwaps: 3, // disguise changes allowed while hiding (everyone starts as a random prop)
    switches: 2, // and once the hunt is on
    morphRange: 7,
    decoys: 2, // fake copies a prop can drop
    worldTop: 9
  };

  // ---------- props ----------
  // size = [width (x), height (y), depth (z)] in metres. Small props are quick but fragile;
  // big ones are slow but soak up shots and blend in with the furniture.
  const SMALL = { hp: 2, speed: 1.15 };
  const MEDIUM = { hp: 3, speed: 1 };
  const LARGE = { hp: 4, speed: 0.85 };
  const HUGE = { hp: 5, speed: 0.8 };
  const PROPS = [
    { id: 'mug', name: 'Mug', emoji: '☕', size: [0.18, 0.16, 0.14], ...SMALL },
    { id: 'duck', name: 'Rubber duck', emoji: '🦆', size: [0.32, 0.32, 0.4], ...SMALL },
    { id: 'ball', name: 'Football', emoji: '⚽', size: [0.4, 0.4, 0.4], ...SMALL },
    { id: 'books', name: 'Book stack', emoji: '📚', size: [0.42, 0.32, 0.3], ...SMALL },
    { id: 'cone', name: 'Traffic cone', emoji: '🚧', size: [0.45, 0.75, 0.45], ...SMALL },
    { id: 'bucket', name: 'Bucket', emoji: '🪣', size: [0.42, 0.45, 0.42], ...SMALL },
    { id: 'plant', name: 'Pot plant', emoji: '🪴', size: [0.55, 1.05, 0.55], ...MEDIUM },
    { id: 'trash', name: 'Trash can', emoji: '🗑️', size: [0.55, 0.9, 0.55], ...MEDIUM },
    { id: 'cardbox', name: 'Cardboard box', emoji: '📦', size: [0.7, 0.55, 0.6], ...MEDIUM },
    { id: 'tire', name: 'Tyre', emoji: '🛞', size: [0.75, 0.28, 0.75], ...MEDIUM },
    { id: 'chair', name: 'Chair', emoji: '🪑', size: [0.5, 0.95, 0.55], ...MEDIUM },
    { id: 'crate', name: 'Wooden crate', emoji: '🪵', size: [0.9, 0.9, 0.9], ...MEDIUM },
    { id: 'barrel', name: 'Barrel', emoji: '🛢️', size: [0.65, 1.0, 0.65], ...MEDIUM },
    { id: 'lamp', name: 'Floor lamp', emoji: '💡', size: [0.45, 1.7, 0.45], ...MEDIUM },
    { id: 'tv', name: 'Television', emoji: '📺', size: [1.1, 0.85, 0.35], ...MEDIUM },
    { id: 'armchair', name: 'Armchair', emoji: '🛋️', size: [0.95, 0.95, 0.9], ...LARGE },
    { id: 'washer', name: 'Washing machine', emoji: '🧺', size: [0.65, 0.9, 0.65], ...LARGE },
    { id: 'fridge', name: 'Fridge', emoji: '🧊', size: [0.75, 1.85, 0.75], ...LARGE },
    { id: 'bookshelf', name: 'Bookshelf', emoji: '📖', size: [1.0, 1.9, 0.4], ...LARGE },
    { id: 'couch', name: 'Couch', emoji: '🛋️', size: [2.0, 0.9, 0.9], ...LARGE },
    { id: 'toolbox', name: 'Toolbox', emoji: '🧰', size: [0.5, 0.28, 0.24], ...SMALL },
    { id: 'gascan', name: 'Gas can', emoji: '⛽', size: [0.3, 0.34, 0.17], ...SMALL },
    { id: 'microwave', name: 'Microwave', emoji: '♨️', size: [0.5, 0.3, 0.38], ...SMALL },
    { id: 'teddy', name: 'Teddy bear', emoji: '🧸', size: [0.35, 0.42, 0.28], ...SMALL },
    { id: 'globe', name: 'Globe', emoji: '🌍', size: [0.36, 0.55, 0.36], ...SMALL },
    { id: 'gnome', name: 'Garden gnome', emoji: '🧙', size: [0.26, 0.45, 0.26], ...SMALL },
    { id: 'hydrant', name: 'Fire hydrant', emoji: '🧯', size: [0.36, 0.7, 0.36], ...SMALL },
    { id: 'laundry', name: 'Laundry basket', emoji: '👕', size: [0.5, 0.55, 0.38], ...SMALL },
    { id: 'stool', name: 'Bar stool', emoji: '🍸', size: [0.4, 0.75, 0.4], ...SMALL },
    { id: 'guitar', name: 'Guitar', emoji: '🎸', size: [0.38, 1.02, 0.12], ...SMALL },
    { id: 'beanbag', name: 'Beanbag', emoji: '🫘', size: [0.85, 0.65, 0.85], ...MEDIUM },
    { id: 'speaker', name: 'Speaker', emoji: '🔊', size: [0.32, 0.95, 0.32], ...MEDIUM },
    { id: 'bin', name: 'Wheelie bin', emoji: '♻️', size: [0.6, 1.05, 0.72], ...MEDIUM },
    { id: 'birdbath', name: 'Birdbath', emoji: '🐦', size: [0.6, 0.9, 0.6], ...MEDIUM },
    { id: 'bike', name: 'Bicycle', emoji: '🚲', size: [0.5, 1.0, 1.7], ...MEDIUM },
    { id: 'clock', name: 'Grandfather clock', emoji: '🕰️', size: [0.55, 2.0, 0.35], ...LARGE },
    { id: 'piano', name: 'Piano', emoji: '🎹', size: [1.5, 1.3, 0.6], ...LARGE },
    { id: 'doghouse', name: 'Doghouse', emoji: '🐶', size: [1.0, 1.05, 1.2], ...LARGE },
    { id: 'sofa', name: 'Big sofa', emoji: '🛋️', size: [2.8, 0.95, 1.0], ...HUGE },
    { id: 'car', name: 'Car', emoji: '🚗', size: [1.9, 1.45, 4.4], ...HUGE },
    { id: 'bunny', name: 'Bunny', emoji: '🐰', size: [0.26, 0.45, 0.42], ...SMALL } // hops when it moves
  ];
  const PROP_BY_ID = Object.fromEntries(PROPS.map((p) => [p.id, p]));

  /** Collision body for a prop player: a footprint radius and a height. */
  function propBody(propId) {
    const p = PROP_BY_ID[propId] || PROP_BY_ID.crate;
    return { r: Math.min(0.5, Math.max(0.12, Math.min(p.size[0], p.size[2]) / 2)), h: Math.min(1.9, p.size[1]) };
  }
  const HUNTER_BODY = { r: RULES.hunterRadius, h: RULES.hunterHeight };

  // ---------- the map ----------
  // A street along the north edge (low z). Behind the front yards: house A (a two-storey home
  // joined to a workshop/garage with a driveway) and, next door, house B (a bungalow with a
  // rooftop deck). House A's back yard has a garden shed and a treehouse. Tall hedges all round.
  // Every solid is an axis-aligned box [x0, y0, z0, x1, y1, z1, material]. All ground is at y = 0.
  const Q = Math.PI / 2;
  const W = 74;
  const D = 60;
  const B = [];
  const box = (x0, y0, z0, x1, y1, z1, mat) => B.push([x0, y0, z0, x1, y1, z1, mat]);
  // House A is laid out in its own coordinates and shifted onto the lot.
  const AX = 4;
  const AZ = 18;
  const a = (x0, y0, z0, x1, y1, z1, mat) => box(x0 + AX, y0, z0 + AZ, x1 + AX, y1, z1 + AZ, mat);

  // ground, street, paths and the hedge round the edge
  box(0, -0.3, 0, W, 0, D, 'grass');
  box(0, -0.2, 0.6, W, 0, 7, 'asphalt');
  box(0, -0.2, 7, W, 0, 9, 'paving');
  box(25, -0.2, 9, 33, 0, 18, 'paving'); // house A's driveway up to the garage door
  box(16.3, -0.2, 9, 18.3, 0, 18, 'paving'); // house A's front path
  box(54.8, -0.2, 9, 56.8, 0, 20, 'paving'); // house B's front path
  box(0, 0, 0, W, 2.6, 0.6, 'hedge');
  box(0, 0, D - 0.6, W, 2.6, D, 'hedge');
  box(0, 0, 0.6, 0.6, 2.6, D - 0.6, 'hedge');
  box(W - 0.6, 0, 0.6, W, 2.6, D - 0.6, 'hedge');
  box(5, 0, 16.4, 15.5, 1.0, 17.3, 'hedge'); // bushes in front of house A
  box(42.8, 0, 9, 43, 1.0, 30, 'picket'); // low fence between the two lots (with a gap)
  box(42.8, 0, 33, 43, 1.0, D - 0.6, 'picket');

  // ----- house A (local coordinates: 36 × 28) -----
  a(0, -0.2, 0, 16.2, 0, 13.9, 'wood');
  a(0, -0.2, 13.9, 16.2, 0, 28, 'tile');
  a(16.2, -0.2, 0, 36, 0, 28, 'concrete');
  // front wall with the front door (house) and the roll-up garage door (workshop)
  a(0, 0, 0, 12.5, 6.5, 0.4, 'plaster');
  a(14.1, 0, 0, 16.2, 6.5, 0.4, 'plaster');
  a(12.5, 2.3, 0, 14.1, 6.5, 0.4, 'plaster');
  a(16.2, 0, 0, 21, 6.5, 0.4, 'brick');
  a(29, 0, 0, 36, 6.5, 0.4, 'brick');
  a(21, 4.2, 0, 29, 6.5, 0.4, 'brick');
  // back wall with a kitchen door and a workshop door into the back yard
  a(0, 0, 27.6, 15, 6.5, 28, 'plaster');
  a(16, 0, 27.6, 16.2, 6.5, 28, 'plaster');
  a(15, 2.2, 27.6, 16, 6.5, 28, 'plaster');
  a(16.2, 0, 27.6, 28, 6.5, 28, 'brick');
  a(29.6, 0, 27.6, 36, 6.5, 28, 'brick');
  a(28, 2.2, 27.6, 29.6, 6.5, 28, 'brick');
  a(0, 0, 0.4, 0.4, 6.5, 27.6, 'plaster');
  a(35.6, 0, 0.4, 36, 6.5, 27.6, 'brick');
  // house ↔ workshop wall: two doors downstairs, one upstairs onto the mezzanine
  a(16, 0, 0.4, 16.4, 2.8, 4, 'plaster');
  a(16, 0, 6, 16.4, 2.8, 20, 'plaster');
  a(16, 0, 22, 16.4, 2.8, 27.6, 'plaster');
  a(16, 2.2, 4, 16.4, 2.8, 6, 'plaster');
  a(16, 2.2, 20, 16.4, 2.8, 22, 'plaster');
  a(16, 2.8, 0.4, 16.4, 6.5, 23, 'plaster');
  a(16, 2.8, 25, 16.4, 6.5, 27.6, 'plaster');
  a(16, 5.2, 23, 16.4, 6.5, 25, 'plaster');
  // downstairs: living room (front) and kitchen (back)
  a(0.4, 0, 13.8, 6, 2.8, 14.2, 'plaster');
  a(8, 0, 13.8, 16, 2.8, 14.2, 'plaster');
  a(6, 2.2, 13.8, 8, 2.8, 14.2, 'plaster');
  a(3.2, 0, 9.8, 6, 2.8, 10, 'plaster'); // living room | study (door at x 6–7.4)
  a(7.4, 0, 9.8, 16, 2.8, 10, 'plaster');
  a(6, 2.2, 9.8, 7.4, 2.8, 10, 'plaster');
  a(4.6, 0, 14.2, 4.8, 2.8, 17.6, 'plaster'); // bathroom in the kitchen's front corner (door at z 17.6–18.8)
  a(4.6, 0, 18.8, 4.8, 2.8, 20.7, 'plaster');
  a(4.6, 2.2, 17.6, 4.8, 2.8, 18.8, 'plaster');
  a(0.4, 0, 20.5, 4.6, 2.8, 20.7, 'plaster');
  a(4.6, 0, 20.7, 4.8, 2.8, 22, 'plaster'); // pantry behind the bathroom (door at z 22–23.2)
  a(4.6, 0, 23.2, 4.8, 2.8, 27.6, 'plaster');
  a(4.6, 2.2, 22, 4.8, 2.8, 23.2, 'plaster');
  a(4.8, 0, 26.6, 12, 0.95, 27.6, 'counter');
  a(5, 0, 19, 11, 0.95, 21, 'counter');
  a(0, 6.5, 0, 16.2, 6.7, 28, 'roof'); // ceiling over the house's upper floor
  // upstairs floor (with a stairwell); a study and a bedroom at the front, a lounge at the back
  a(3.2, 2.8, 0.4, 16, 3, 27.6, 'carpet');
  a(0.4, 2.8, 0.4, 3.2, 3, 4, 'carpet');
  a(0.4, 2.8, 12.4, 3.2, 3, 27.6, 'carpet');
  a(3.2, 3, 4, 3.35, 4, 12.4, 'rail');
  a(0.4, 3, 14, 10, 5.4, 14.4, 'plaster');
  a(12, 3, 14, 16, 5.4, 14.4, 'plaster');
  a(9, 3, 0.4, 9.2, 5.4, 10, 'plaster'); // study | bedroom
  a(9, 3, 11.6, 9.2, 5.4, 14, 'plaster');
  for (let i = 0; i < 10; i++) a(0.4, 0, 4 + i * 0.84, 3.2, 0.3 * (i + 1), 4 + (i + 1) * 0.84, 'step');
  // workshop: a roof over the whole brick section, a mezzanine along the back, stairs up the side wall
  a(16.2, 6.5, 0, 36, 6.7, 28, 'roof');
  // three rooms downstairs: garage (front) | storage (middle) | workroom (back, under the mezzanine)
  a(16.4, 0, 9.6, 17, 6.5, 9.8, 'brick');
  a(18.6, 0, 9.6, 33, 6.5, 9.8, 'brick');
  a(17, 2.2, 9.6, 18.6, 6.5, 9.8, 'brick');
  a(16.4, 0, 18.85, 26, 2.8, 19, 'brick');
  a(27.6, 0, 18.85, 33, 2.8, 19, 'brick');
  a(26, 2.2, 18.85, 27.6, 2.8, 19, 'brick');
  a(16.4, 2.8, 19, 35.6, 3, 27.6, 'metal');
  a(16.4, 3, 18.85, 33, 4, 19, 'rail');
  for (let i = 0; i < 10; i++) a(33, 0, 9 + i, 35.6, 0.3 * (i + 1), 10 + i, 'metalstep');
  a(19, 0, 4, 22, 1.1, 6, 'pallet');
  a(24, 0, 10, 30, 2.4, 12.4, 'container');
  a(30, 0, 10.4, 31.2, 1.1, 12, 'pallet');
  a(18, 0, 12, 19.2, 1.1, 16, 'pallet');

  // ----- house A's back yard: a garden shed and a treehouse -----
  // Garden shed, two rooms: a workshop (front door) and a store room (side door), joined inside.
  box(3, 0, 49, 3.15, 2.6, 56, 'shed');
  box(10.85, 0, 49, 11, 2.6, 50.4, 'shed');
  box(10.85, 0, 51.6, 11, 2.6, 56, 'shed');
  box(10.85, 2.1, 50.4, 11, 2.6, 51.6, 'shed');
  box(3, 0, 55.85, 11, 2.6, 56, 'shed');
  box(3, 0, 49, 4.5, 2.6, 49.15, 'shed');
  box(5.7, 0, 49, 11, 2.6, 49.15, 'shed');
  box(4.5, 2.1, 49, 5.7, 2.6, 49.15, 'shed');
  box(6.9, 0, 49.15, 7.1, 2.6, 52, 'shed'); // the wall between the two rooms
  box(6.9, 0, 53.4, 7.1, 2.6, 55.85, 'shed');
  box(6.9, 2.1, 52, 7.1, 2.6, 53.4, 'shed');
  box(2.8, 2.6, 48.8, 11.2, 2.75, 56.2, 'roof');
  box(3.15, -0.1, 49.15, 10.85, 0.02, 55.85, 'pallet'); // plank floor
  // Treehouse: a big deck round an old oak at the far end of the yard, up a flight of steps
  box(31, 3.2, 49, 37, 3.4, 55, 'plank');
  box(31, 3.4, 49, 31.15, 4.4, 50, 'plank'); // low walls, with a gap where the steps arrive
  box(31, 3.4, 51, 31.15, 4.4, 55, 'plank');
  box(36.85, 3.4, 49, 37, 4.4, 55, 'plank');
  box(31.15, 3.4, 54.85, 36.85, 4.4, 55, 'plank');
  box(31.15, 3.4, 49, 36.85, 4.4, 49.15, 'plank');
  for (const [x, z] of [[31, 49], [36.85, 49], [31, 54.85], [36.85, 54.85]]) box(x, 0, z, x + 0.15, 5.3, z + 0.15, 'post');
  box(30.8, 5.3, 48.8, 37.2, 5.45, 55.2, 'roof');
  for (let i = 0; i < 10; i++) box(25 + i * 0.6, 0, 50, 25.6 + i * 0.6, 0.34 * (i + 1), 51, 'plank');

  // ----- house B: a bungalow with an open-plan front and a rooftop deck -----
  box(46, -0.2, 20, 68, 0, 30.1, 'wood');
  box(46, -0.2, 30.1, 68, 0, 40, 'carpet');
  box(46, 0, 20, 55, 3, 20.3, 'siding'); // front wall and door
  box(56.6, 0, 20, 68, 3, 20.3, 'siding');
  box(55, 2.2, 20, 56.6, 3, 20.3, 'siding');
  box(46, 0, 39.7, 58.2, 3, 40, 'siding'); // back wall and door
  box(59.8, 0, 39.7, 68, 3, 40, 'siding');
  box(58.2, 2.2, 39.7, 59.8, 3, 40, 'siding');
  box(46, 0, 20.3, 46.3, 3, 39.7, 'siding');
  box(67.7, 0, 20.3, 68, 3, 39.7, 'siding');
  box(54, 0, 20.3, 54.2, 3, 25.2, 'plaster'); // living room | dining room (door at z 25.2–26.6)
  box(54, 0, 26.6, 54.2, 3, 30, 'plaster');
  box(54, 2.2, 25.2, 54.2, 3, 26.6, 'plaster');
  box(46.3, 0, 30, 54, 3, 30.2, 'plaster'); // front | back rooms, open in the middle
  box(56, 0, 30, 67.7, 3, 30.2, 'plaster');
  box(54, 0, 30.2, 54.2, 3, 31, 'plaster'); // bedroom 1 | hall
  box(54, 0, 32.4, 54.2, 3, 39.7, 'plaster');
  box(54, 2.2, 31, 54.2, 3, 32.4, 'plaster');
  box(60, 0, 30.2, 60.2, 3, 31, 'plaster'); // hall | bedroom 2
  box(60, 0, 32.4, 60.2, 3, 39.7, 'plaster');
  box(60, 2.2, 31, 60.2, 3, 32.4, 'plaster');
  box(66.9, 0, 20.3, 67.7, 0.95, 28.8, 'counter');
  box(46, 3, 20, 68, 3.25, 40, 'roof'); // the roof is a deck with a low wall
  box(46, 3.25, 20, 68, 4.1, 20.3, 'siding');
  box(46, 3.25, 39.7, 68, 4.1, 40, 'siding');
  box(46, 3.25, 20.3, 46.3, 4.1, 39.7, 'siding');
  box(67.7, 3.25, 20.3, 68, 4.1, 28.9, 'siding');
  box(67.7, 3.25, 30.3, 68, 4.1, 39.7, 'siding');
  for (let i = 0; i < 10; i++) box(68, 0, 39 - (i + 1), 70.2, 0.325 * (i + 1), 39 - i, 'step'); // outside stairs
  // House B's back yard is a hedge maze: 9 × 5 cells of 3 m, carved from a fixed seed so it's the
  // same every game, with a few extra gaps so it loops. Way in from the back door; way out to the west.
  const MAZE = { x0: 45.5, z0: 43, cell: 3, cols: 9, rows: 5 };
  const mazeOpen = (() => {
    const { cols, rows } = MAZE;
    let seed = 20261128;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const open = new Set(); // "c,r,dir" for removed walls (dir: e = east, s = south)
    const seen = new Set(['0,0']);
    const stack = [[0, 0]];
    while (stack.length) {
      const [c, r] = stack[stack.length - 1];
      const next = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dc, dr]) => [c + dc, r + dr])
        .filter(([nc, nr]) => nc >= 0 && nr >= 0 && nc < cols && nr < rows && !seen.has(`${nc},${nr}`));
      if (!next.length) { stack.pop(); continue; }
      const [nc, nr] = next[Math.floor(rnd() * next.length)];
      if (nc !== c) open.add(`${Math.min(c, nc)},${r},e`);
      else open.add(`${c},${Math.min(r, nr)},s`);
      seen.add(`${nc},${nr}`);
      stack.push([nc, nr]);
    }
    for (const k of ['2,1,e', '5,2,e', '6,3,s', '1,3,e', '7,0,s']) open.add(k);
    return open;
  })();
  {
    const { x0, z0, cell, cols, rows } = MAZE;
    const t = 0.2; // half wall thickness
    const H = 2.4;
    const entry = 4; // the column under house B's back door
    for (let c = 0; c < cols; c++) {
      // north edge (gap for the entrance) and south edge
      if (c !== entry) box(x0 + c * cell - t, 0, z0 - t, x0 + (c + 1) * cell + t, H, z0 + t, 'hedge');
      box(x0 + c * cell - t, 0, z0 + rows * cell - t, x0 + (c + 1) * cell + t, H, z0 + rows * cell + t, 'hedge');
    }
    for (let r = 0; r < rows; r++) {
      if (r !== rows - 1) box(x0 - t, 0, z0 + r * cell - t, x0 + t, H, z0 + (r + 1) * cell + t, 'hedge'); // west edge (exit at the bottom)
      box(x0 + cols * cell - t, 0, z0 + r * cell - t, x0 + cols * cell + t, H, z0 + (r + 1) * cell + t, 'hedge');
    }
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        const x = x0 + (c + 1) * cell;
        const z = z0 + (r + 1) * cell;
        if (c < cols - 1 && !mazeOpen.has(`${c},${r},e`)) box(x - t, 0, z0 + r * cell - t, x + t, H, z0 + (r + 1) * cell + t, 'hedge');
        if (r < rows - 1 && !mazeOpen.has(`${c},${r},s`)) box(x0 + c * cell - t, 0, z - t, x0 + (c + 1) * cell + t, H, z + t, 'hedge');
      }
    }
  }

  const BOXES = B.map(([x0, y0, z0, x1, y1, z1, mat]) => ({ min: [x0, y0, z0], max: [x1, y1, z1], mat }));

  // ---------- fixtures: furniture and things you can't become (they block like walls) ----------
  const FIXTURE_KINDS = {
    bed: { size: [1.6, 0.6, 2.1] },
    desk: { size: [1.3, 0.76, 0.65] },
    dresser: { size: [1.1, 1.0, 0.5] },
    wardrobe: { size: [1.2, 2.0, 0.6] },
    coffeeTable: { size: [1.1, 0.42, 0.6] },
    sideTable: { size: [0.5, 0.55, 0.5] },
    tvStand: { size: [1.6, 0.5, 0.45] },
    diningTable: { size: [1.8, 0.76, 1.0] },
    bathtub: { size: [1.7, 0.55, 0.75] },
    toilet: { size: [0.4, 0.8, 0.65] },
    sink: { size: [0.6, 0.9, 0.45] },
    pantryShelf: { size: [1.6, 2.0, 0.45] },
    sack: { size: [0.45, 0.6, 0.35] },
    workbench: { size: [1.8, 0.9, 0.65] },
    mower: { size: [0.55, 1.0, 1.1] },
    tree: { size: [0.45, 5, 0.45] }, // only the trunk blocks
    oak: { size: [0.8, 6.5, 0.8] },
    mailbox: { size: [0.3, 1.2, 0.45] },
    bench: { size: [1.6, 0.85, 0.6] },
    grill: { size: [0.8, 1.1, 0.6] },
    poster: { size: [0.6, 0.85, 0.02], solid: false },
    toolwall: { size: [1.6, 1.0, 0.04], solid: false },
    rug: { size: [2.4, 0.01, 1.6], solid: false }
  };
  // [kind, x, y, z, yaw, variant]
  const AF = (kind, x, y, z, yaw = 0, variant = 0) => [kind, x + AX, y, z + AZ, yaw, variant];
  const FIXTURES = [
    // house A living room: couch facing the TV, coffee table in front, side table and lamp beside it
    AF('rug', 8.6, 0, 7.5, Q), AF('coffeeTable', 8.6, 0, 7.5, Q), AF('sideTable', 10.5, 0, 9.0),
    AF('tvStand', 4.0, 0, 7.5, -Q), AF('poster', 15.98, 1.6, 7.5, Q, 3), AF('poster', 8, 1.6, 9.78, 0, 6),
    // house A study (behind the living room): a work desk, bookshelves and paintings
    AF('desk', 13, 0, 13.47, 0), AF('rug', 9.5, 0, 11.9, 0, 1),
    AF('poster', 10, 1.6, 10.02, Math.PI, 3), AF('poster', 13.5, 1.6, 10.02, Math.PI, 7), AF('poster', 15.98, 1.6, 10.7, Q, 6),
    AF('poster', 4.5, 1.7, 13.78, 0, 7),
    // house A bathroom (off the kitchen)
    AF('toilet', 0.75, 0, 17.0, -Q), AF('bathtub', 1.3, 0, 20.1, 0), AF('sink', 0.65, 0, 15.2, -Q),
    // house A pantry: shelves of food, sacks of flour and rice
    AF('pantryShelf', 0.65, 0, 22.0, -Q, 0), AF('pantryShelf', 0.65, 0, 23.7, -Q, 1), AF('pantryShelf', 0.65, 0, 25.4, -Q, 2),
    AF('pantryShelf', 2.5, 0, 27.35, 0, 3), AF('sack', 3.9, 0, 21.2, 0.1, 0), AF('sack', 3.4, 0, 21.1, -0.1, 1),
    // house A upstairs bedroom: bed, nightstand, desk, dresser and posters
    AF('bed', 14.93, 3, 4.0, Q), AF('sideTable', 15.7, 3, 5.55), AF('desk', 11.5, 3, 0.75, Math.PI),
    AF('dresser', 9.47, 3, 7.0, -Q), AF('rug', 13, 3, 7.5, 0),
    AF('poster', 11.5, 4.5, 0.42, Math.PI, 0), AF('poster', 15.98, 4.6, 2.4, Q, 1), AF('poster', 13, 4.4, 13.98, 0, 2),
    AF('poster', 9.22, 4.5, 4.5, -Q, 4),
    // house A study
    AF('desk', 4.2, 3, 0.75, Math.PI), AF('poster', 6.5, 4.5, 0.42, Math.PI, 5),
    // house A upstairs lounge
    AF('coffeeTable', 8, 3, 25.4), AF('tvStand', 8, 3, 19.3, Math.PI),
    // outside house A: car on the driveway, mailbox, trees, back-yard bench and grill
    ['mailbox', 15, 0, 9.7, 0, 0], ['mailbox', 53.5, 0, 9.7, 0, 1],
    ['tree', 7, 0, 12, 0, 0], ['tree', 39.5, 0, 12, 0, 1], ['tree', 48, 0, 13, 0, 0], ['tree', 70, 0, 14, 0, 1],
    ['tree', 40.5, 0, 57, 0, 0], ['tree', 3, 0, 44, 0, 1], ['tree', 20, 0, 57.5, 0, 0],
    ['oak', 34, 0, 52, 0, 0], ['bench', 19, 0, 54, 0, 0], ['grill', 15, 0, 49, 0, 0],
    // the shed: workbench, tool wall and a lawnmower
    ['workbench', 5, 0.02, 55.45, 0, 0], ['toolwall', 5, 1.45, 55.82, 0, 0], ['toolwall', 3.17, 1.45, 52, -Q, 0],
    ['mower', 9.6, 0.02, 54.9, Q, 0], ['workbench', 10.45, 0.02, 52.8, -Q, 0],
    // house B living/kitchen
    ['rug', 50.5, 0, 26.5, 0, 1], ['coffeeTable', 50.5, 0, 27.6, 0, 0], ['tvStand', 50.5, 0, 20.6, Math.PI, 0],
    ['sideTable', 48.6, 0, 29.5, 0, 0], ['diningTable', 61, 0, 25, 0, 0], ['poster', 46.32, 1.6, 25, -Q, 3],
    ['poster', 53.98, 1.6, 28.2, Q, 6], ['poster', 54.22, 1.6, 23, -Q, 7], ['poster', 61, 1.7, 29.98, 0, 5],
    // house B bedroom 1
    ['bed', 49, 0, 38.6, 0, 0], ['wardrobe', 46.62, 0, 33, -Q, 0], ['desk', 52.5, 0, 39.35, 0, 0],
    ['poster', 49, 1.7, 39.68, 0, 2], ['poster', 53.98, 1.6, 36, Q, 0],
    // house B bathroom and bedroom 2
    ['bathtub', 57.1, 0, 38.9, 0, 0], ['toilet', 55, 0, 39.3, 0, 0],
    ['bed', 66.63, 0, 37.5, Q, 1], ['dresser', 63, 0, 39.42, 0, 0], ['desk', 60.53, 0, 35, -Q, 0],
    ['poster', 67.68, 1.6, 34.5, Q, 1], ['poster', 63, 1.9, 39.68, 0, 4]
  ].map(([kind, x, y, z, yaw, variant], i) => ({ id: `f${i}`, kind, x, y, z, yaw, variant }));

  // Big furniture that defines a room: never thinned out, and never moved by the round shuffle.
  const ANCHORED = new Set(['couch', 'sofa', 'tv', 'bookshelf', 'fridge', 'washer', 'piano', 'clock', 'armchair', 'car',
    'doghouse', 'microwave', 'lamp', 'chair', 'stool', 'speaker', 'hydrant']);

  /**
   * Keep about three quarters of the decoys: drop an even spread of the loose clutter (never big
   * furniture, and never part of a stack, so nothing is left floating).
   */
  function thinOut(list) {
    const KEEP = 0.75;
    const top = (e) => e[2] + PROP_BY_ID[e[0]].size[1];
    const near = (a, b) => Math.abs(a[1] - b[1]) < 0.6 && Math.abs(a[3] - b[3]) < 0.6;
    const stacked = list.map((e) => list.some((o) => o !== e && near(e, o) && (Math.abs(o[2] - top(e)) < 0.03 || Math.abs(e[2] - top(o)) < 0.03)));
    const firstOf = new Set(PROPS.map((p) => list.findIndex((e) => e[0] === p.id))); // every prop keeps at least one decoy
    const droppable = list.map((e, i) => !ANCHORED.has(e[0]) && !stacked[i] && !firstOf.has(i));
    const target = Math.round(list.length * (1 - KEEP));
    const candidates = list.map((_, i) => i).filter((i) => droppable[i]);
    const step = candidates.length / target;
    const drop = new Set();
    for (let k = 0; k < target && k * step < candidates.length; k++) drop.add(candidates[Math.floor(k * step + step / 2)]);
    return list.filter((_, i) => !drop.has(i));
  }

  /** A prop tucked into a corner of most maze cells. */
  function mazeDecoys() {
    const { x0, z0, cell, cols, rows } = MAZE;
    const kinds = ['plant', 'crate', 'gnome', 'barrel', 'bucket', 'cone', 'birdbath', 'trash', 'cardbox', 'tire', 'ball', 'duck', 'chair', 'lamp', 'bin', 'armchair'];
    const out = [];
    let k = 0;
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
      if ((c * 7 + r * 3) % 5 === 4) continue; // leave some cells empty
      if ((c === 0 && r === rows - 1) || (c === 4 && r === 0)) continue; // keep the way in and out clear
      const prop = kinds[(c * 5 + r * 11 + k++) % kinds.length];
      const size = PROP_BY_ID[prop].size;
      const half = Math.max(size[0], size[2]) / 2;
      const sx = (c + r) % 2 ? 1 : -1;
      const sz = (c * r) % 2 ? 1 : -1;
      const off = cell / 2 - 0.2 - half - 0.12; // snug against the corner hedges
      out.push([prop, x0 + c * cell + cell / 2 + sx * off, 0, z0 + r * cell + cell / 2 + sz * off, ((c + r) % 4) * Q]);
    }
    return out;
  }

  // ---------- decoys: props hunters can't tell from players ----------
  // [prop, x, y (what it stands on), z, yaw]
  const Q2 = Q / 2;
  const AD = (prop, x, y, z, yaw) => [prop, x + AX, y, z + AZ, yaw];
  const ALL_DECOYS = [
    // house A living room
    AD('couch', 10.5, 0, 7.5, Q), AD('lamp', 10.5, 0, 6.0, 0), AD('tv', 4.0, 0.5, 7.5, -Q),
    AD('mug', 10.45, 0.55, 9.05, 0.4), AD('books', 8.6, 0.42, 7.7, 0.3), AD('armchair', 14.0, 0, 5.6, -Q - 0.4),
    AD('lamp', 4.3, 0, 1.2, 0), AD('ball', 12.5, 0, 3.4, 0), AD('duck', 5.0, 0, 9.3, 2.2), AD('trash', 15.3, 0, 7.6, 0),
    AD('plant', 9.6, 0, 1.0, 0), AD('plant', 15.4, 0, 9.3, 0),
    AD('piano', 6.5, 0, 0.72, Math.PI), AD('stool', 6.5, 0, 1.45, 0), AD('clock', 15.6, 0, 0.65, Math.PI), AD('beanbag', 6.2, 0, 4.0, 0.3),
    AD('speaker', 4.0, 0, 6.2, -Q), AD('speaker', 4.0, 0, 8.8, -Q),
    // study
    AD('bookshelf', 9.5, 0, 13.4, 0), AD('bookshelf', 10.6, 0, 13.4, 0), AD('bookshelf', 15.6, 0, 11.9, Q),
    AD('chair', 13, 0, 12.75, Math.PI), AD('books', 12.6, 0.76, 13.5, 0.2), AD('mug', 13.5, 0.76, 13.4, 0),
    AD('lamp', 14.4, 0, 13.4, 0), AD('plant', 15.3, 0, 13.25, 0), AD('cardbox', 3.7, 0, 13.3, 0.2),
    AD('armchair', 5.0, 0, 12.2, Q / 2), AD('books', 8.6, 0, 13.5, -0.3),
    AD('globe', 13.05, 0.76, 13.47, 0), AD('guitar', 3.6, 0, 10.4, 0),
    // house A kitchen and bathroom
    AD('fridge', 13.2, 0, 27.1, 0), AD('washer', 14.3, 0, 26.0, -Q), AD('trash', 3.9, 0, 26.9, 0),
    AD('chair', 6.2, 0, 18.4, 0), AD('chair', 8, 0, 18.4, 0), AD('chair', 10, 0, 18.4, 0.1),
    AD('chair', 7, 0, 21.7, Math.PI), AD('chair', 9.5, 0, 21.7, Math.PI - 0.15),
    AD('mug', 6.5, 0.95, 27.0, 0), AD('mug', 7.5, 0.95, 20.1, 1), AD('books', 10.5, 0.95, 27.0, -0.2),
    AD('bucket', 14.8, 0, 16, 0), AD('plant', 4.1, 0, 19.9, 0), AD('trash', 3.9, 0, 15.0, 0), AD('bucket', 2.6, 0, 14.75, 0),
    AD('duck', 2.4, 0, 17.2, 2.6), AD('cardbox', 15, 0, 23.0, Q), AD('cardbox', 15, 0.55, 23.0, Q + 0.2),
    AD('duck', 5.4, 0.95, 26.9, 0.8),
    AD('microwave', 8.3, 0.95, 27.0, 0), AD('stool', 11.6, 0, 20, 0), AD('stool', 11.6, 0, 19.2, 0.4), AD('laundry', 3.9, 0, 16.4, 0),
    AD('crate', 2.4, 0, 24.2, 0.1), AD('cardbox', 2.4, 0.9, 24.2, 0.3), AD('cardbox', 2.6, 0, 21.4, 0), AD('bucket', 3.9, 0, 25, 0),
    // house A bedroom
    AD('duck', 14.6, 0.6 + 3, 4.0, 1), AD('chair', 11.5, 3, 1.5, 0), AD('books', 11.1, 3.76, 0.7, 0.2), AD('mug', 12, 3.76, 0.8, 0),
    AD('lamp', 15.5, 3, 13.4, 0), AD('cardbox', 13.5, 3, 13.3, 0.1), AD('ball', 12.5, 3, 9.5, 0), AD('tire', 14.8, 3, 11, 0),
    AD('trash', 9.7, 3, 1.0, 0), AD('plant', 15.5, 3, 7.2, 0),
    AD('teddy', 15.5, 3.6, 4.4, -Q), AD('guitar', 12.4, 3, 13.88, 0), AD('laundry', 10.2, 3, 9.0, 0.2),
    // house A study
    AD('bookshelf', 7.4, 3, 0.8, Math.PI), AD('armchair', 5, 3, 3.2, Q2), AD('chair', 4.2, 3, 1.5, 0),
    AD('cardbox', 6, 3, 8, 0), AD('cardbox', 6.9, 3, 8.4, 0.3), AD('plant', 4.3, 3, 13.3, 0), AD('crate', 8.3, 3, 12.9, 0),
    AD('globe', 4.6, 3.76, 0.75, 0.5), AD('speaker', 8.6, 3, 5, 0),
    // house A upstairs lounge
    AD('couch', 8, 3, 26.9, 0), AD('tv', 8, 3.5, 19.3, Math.PI), AD('chair', 12, 3, 22, 0.6), AD('barrel', 2, 3, 26.5, 0),
    AD('ball', 5, 3, 20, 0), AD('lamp', 14.9, 3, 26.8, 0), AD('bucket', 3, 3, 16, 0), AD('trash', 15, 3, 15.2, 0),
    AD('books', 11, 3, 26.9, 0.5), AD('mug', 8.2, 3.42, 25.4, 0),
    AD('beanbag', 12.5, 3, 25, 0), AD('speaker', 6.6, 3, 19.3, Math.PI), AD('speaker', 9.4, 3, 19.3, Math.PI),
    // workshop floor
    AD('barrel', 17.5, 0, 1.5, 0), AD('barrel', 18.3, 0, 1.6, 0), AD('barrel', 17.8, 0, 2.4, 0),
    AD('crate', 19.6, 1.1, 4.6, 0), AD('crate', 20.6, 1.1, 4.6, 0), AD('crate', 31, 0, 2, 0.1), AD('crate', 31, 0.9, 2, -0.1),
    AD('cone', 27, 0, 6, 0), AD('cone', 28, 0, 6.8, 0), AD('cone', 26.4, 0, 7.4, 0),
    AD('tire', 22.5, 0, 8, 0), AD('tire', 22.5, 0.28, 8, 0.5), AD('cardbox', 26, 2.4, 11.2, 0.2), AD('cardbox', 28.5, 2.4, 11, -0.3),
    AD('barrel', 31, 0, 15, 0), AD('bucket', 30.3, 0, 15.9, 0), AD('washer', 22, 0, 20.6, 0), AD('fridge', 17.2, 0, 27, 0),
    AD('trash', 32, 0, 24, 0), AD('cardbox', 20, 0, 24, 0), AD('cardbox', 20.8, 0, 24.3, 0.4), AD('cardbox', 20.4, 0.55, 24.1, 0.1),
    AD('crate', 18.6, 1.1, 13, 0), AD('cone', 30.4, 0, 7.5, 0), AD('tire', 28, 0, 15, 0), AD('mug', 18.8, 1.1, 15.4, 0),
    AD('car', 25, 0, 5, 0), AD('toolbox', 21.4, 1.1, 5.5, 0), AD('gascan', 32.5, 0, 3.5, 0.4), AD('bike', 17.2, 0, 7.5, 0),
    AD('toolbox', 24.5, 0, 27.2, 0), AD('gascan', 22.6, 0, 16.5, 0),
    // workshop mezzanine
    AD('crate', 18, 3, 26.6, 0), AD('crate', 19, 3, 26.6, 0.1), AD('barrel', 24, 3, 26.8, 0), AD('cone', 28, 3, 21, 0),
    AD('cardbox', 30, 3, 25, 0.3), AD('bookshelf', 22, 3, 27.3, 0), AD('ball', 26, 3, 22, 0), AD('chair', 31.5, 3, 22.5, 2),
    // front yards and street
    ['trash', 34.2, 0, 16.6, 0], ['trash', 34.9, 0, 16.7, 0.3], ['tire', 23.8, 0, 16.4, 0], ['tire', 23.8, 0.28, 16.4, 0.4],
    ['cone', 12, 0, 4, 0], ['cone', 13, 0, 4.6, 0], ['cone', 45, 0, 3.6, 0], ['ball', 10, 0, 13.5, 0],
    ['plant', 15.9, 0, 17.4, 0], ['plant', 18.6, 0, 17.4, 0], ['plant', 54.3, 0, 19.5, 0], ['plant', 57.2, 0, 19.5, 0],
    ['bucket', 36, 0, 15, 0], ['cardbox', 41, 0, 16, 0.4], ['chair', 61, 0, 15, 2.5], ['chair', 62.2, 0, 15.4, 3.2],
    ['car', 29, 0, 12.5, 0], ['car', 20, 0, 5.4, Q], ['car', 50, 0, 5.4, -Q], ['hydrant', 22, 0, 8.2, 0], ['hydrant', 60, 0, 8.2, 0],
    ['gnome', 8, 0, 15.8, 0.3], ['gnome', 11, 0, 15.9, -0.4], ['birdbath', 12.5, 0, 12.5, 0], ['bin', 36, 0, 16.8, 0], ['bin', 36.8, 0, 16.8, 0.1],
    ['gnome', 58.4, 0, 19.5, 0.2], ['birdbath', 64, 0, 14, 0], ['bin', 44.5, 0, 18.5, Q],
    // house A back yard, shed and treehouse
    // shed workshop
    ['bucket', 3.6, 0.02, 49.8, 0], ['cone', 6.3, 0.02, 50, 0], ['tire', 3.7, 0.02, 54.6, 0], ['books', 5.4, 0.92, 55.4, 0.2],
    ['mug', 4.4, 0.92, 55.5, 0], ['chair', 5, 0.02, 54.6, Math.PI],
    // shed store room
    ['barrel', 7.6, 0.02, 49.7, 0], ['barrel', 8.35, 0.02, 49.7, 0], ['crate', 7.7, 0.02, 55.2, 0.1], ['crate', 7.7, 0.92, 55.2, -0.1],
    ['cardbox', 8.6, 0.02, 50.8, 0], ['cardbox', 10.3, 0.02, 49.6, 0.2], ['trash', 10.4, 0.02, 54.1, 0], ['plant', 9.2, 0.02, 49.6, 0],
    ['tire', 8.6, 0.02, 52, 0], ['tire', 8.6, 0.3, 52, 0.4],
    // back yard
    ['chair', 13.8, 0, 50.5, 0.5], ['chair', 16.4, 0, 49.6, -0.6], ['ball', 19, 0, 48, 0], ['trash', 3.5, 0, 47.5, 0],
    ['bucket', 12, 0, 57, 0], ['cardbox', 27, 0, 56.5, 0.3], ['cone', 24, 0, 48.2, 0],
    ['bunny', 30, 0, 47.5, 0.5], ['bunny', 40, 0, 50, 2], ['bunny', 3, 0, 57, 3], ['bunny', 62, 0, 18, 1],
    ['doghouse', 17, 0, 57.5, Math.PI], ['gnome', 14, 0, 53, 0.5], ['gnome', 23.5, 0, 53.8, -0.3], ['birdbath', 21, 0, 51, 0],
    ['bike', 11.6, 0, 53, 0], ['toolbox', 10.45, 0.92, 52.4, Q], ['gascan', 10.45, 0.92, 53.2, Q], ['teddy', 34, 3.4, 50.2, 0.4],
    // treehouse
    ['chair', 35.9, 3.4, 54.1, Math.PI + 0.4], ['books', 32, 3.4, 54.3, 0.3], ['duck', 36, 3.4, 50, 1], ['crate', 32, 3.4, 53.6, 0],
    ['lamp', 36.3, 3.4, 52.4, 0], ['armchair', 34.6, 3.4, 54.15, 0], ['cardbox', 33.2, 3.4, 49.6, 0.2], ['ball', 33.2, 3.4, 51, 0],
    ['plant', 36.2, 3.4, 50.9, 0], ['bucket', 31.6, 3.4, 52.4, 0],
    // house B living/kitchen
    ['sofa', 50.5, 0, 29.45, 0], ['tv', 50.5, 0.5, 20.6, Math.PI], ['beanbag', 52.8, 0, 24, 0.4], ['clock', 65.5, 0, 29.7, 0],
    ['microwave', 67.3, 0.95, 24.5, Q], ['stool', 66.2, 0, 26.5, 0], ['stool', 66.2, 0, 25.4, 0.5], ['armchair', 47.4, 0, 25, -Q], ['lamp', 48.6, 0, 28.6, 0],
    ['mug', 48.6, 0.55, 29.5 + 0.1, 0], ['books', 50.3, 0.42, 27.6, 0.4], ['fridge', 67.2, 0, 29.6, Q],
    ['chair', 60.3, 0, 24.2, Math.PI], ['chair', 61.7, 0, 24.2, Math.PI], ['chair', 60.3, 0, 25.8, 0], ['chair', 61.7, 0, 25.8, 0],
    ['trash', 66.4, 0, 21, 0], ['plant', 46.8, 0, 20.8, 0], ['mug', 67.3, 0.95, 23, 0], ['books', 67.3, 0.95, 26, Q],
    ['mug', 61.3, 0.76, 25.1, 0], ['cardbox', 57.5, 0, 22, 0.3],
    ['bookshelf', 53.78, 0, 22, Q], ['bookshelf', 54.42, 0, 27.8, -Q], ['plant', 57.2, 0, 29.6, 0],
    // house B bedrooms and bathroom
    ['lamp', 47, 0, 39.2, 0], ['cardbox', 51.5, 0, 30.7, 0], ['ball', 51, 0, 34, 0], ['chair', 52.5, 0, 38.6, Math.PI],
    ['duck', 49.2, 0.6, 38.9, 0.5], ['books', 52.2, 0.76, 39.4, 0.1], ['teddy', 48.6, 0.6, 38.2, 0], ['globe', 52.9, 0.76, 39.35, 0],
    ['guitar', 64, 0, 30.35, Math.PI], ['laundry', 56.5, 0, 34, 0],
    ['washer', 55, 0, 36.5, Q], ['bucket', 59.4, 0, 35, 0], ['duck', 57.4, 0.55, 38.9, 2], ['trash', 55.8, 0, 33, 0],
    ['duck', 66.6, 0.6, 37.5, 1.8], ['books', 60.5, 0.76, 35.3, 0.2], ['chair', 61.3, 0, 35, Q], ['lamp', 67.3, 0, 31, 0],
    ['crate', 61, 0, 39.1, 0], ['plant', 67.2, 0, 39.2, 0],
    // house B roof deck
    ['chair', 50, 3.25, 24, 0.3], ['chair', 51.5, 3.25, 24.3, -0.3], ['plant', 47, 3.25, 21, 0], ['barrel', 66.5, 3.25, 39, 0],
    ['cardbox', 60, 3.25, 38, 0], ['cardbox', 60.8, 3.25, 38.4, 0.4], ['ball', 56, 3.25, 30, 0], ['cone', 64, 3.25, 22, 0],
    ['trash', 47, 3.25, 39, 0], ['bucket', 62, 3.25, 27, 0], ['sofa', 53, 3.25, 38.9, 0], ['speaker', 49, 3.25, 21, 0],
    // house B back yard, outside the maze
    ['barrel', 44, 0, 41.5, 0], ['plant', 47, 0, 41.2, 0]
  ].concat(mazeDecoys());
  const DECOYS = thinOut(ALL_DECOYS).map(([prop, x, y, z, yaw], i) => ({ id: `d${i}`, prop, x, y, z, yaw }));

  // Where people start: props inside the two houses, hunters out on the street.
  const PROP_SPAWNS = [
    [8.2, 0, 11.6], [11.5, 0, 4], [2.8, 0, 18.6], [8, 0, 16.4], [12.5, 0, 16.4], [3.5, 0, 22.5],
    [13, 0, 24], [11.6, 0, 11.6], [6.2, 0, 24], [12.5, 0, 8.6]
  ].map(([x, y, z]) => [x + AX, y, z + AZ]).concat([[51.2, 0, 25.5], [57, 0, 27], [58, 0, 34], [64, 0, 33], [50, 0, 33.5], [63, 0, 23]]);
  const HUNTER_SPAWNS = [[8, 0, 3.5], [18, 0, 3.5], [28, 0, 3.5], [38, 0, 3.5], [48, 0, 3.5], [58, 0, 3.5]];

  // ---------- geometry helpers ----------

  const normAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  /** Half extents (x, z) of a prop footprint turned by `yaw`. */
  function turnedHalf(size, yaw) {
    const c = Math.abs(Math.cos(yaw));
    const s = Math.abs(Math.sin(yaw));
    return [c * size[0] / 2 + s * size[2] / 2, s * size[0] / 2 + c * size[2] / 2];
  }

  /** Axis-aligned bounds of a placed prop (for walking into / onto it). */
  function propAABB(propId, x, y, z, yaw) {
    const p = PROP_BY_ID[propId];
    const [hx, hz] = turnedHalf(p.size, yaw);
    return { min: [x - hx, y, z - hz], max: [x + hx, y + p.size[1], z + hz] };
  }

  /** Every static solid: the map plus the furniture. */
  /** Axis-aligned bounds of a placed fixture. */
  function fixtureAABB(f) {
    const size = FIXTURE_KINDS[f.kind].size;
    const [hx, hz] = turnedHalf(size, f.yaw);
    return { min: [f.x - hx, f.y, f.z - hz], max: [f.x + hx, f.y + size[1], f.z + hz], mat: 'fixture', fixture: f.id };
  }

  /** The map plus fixed furniture: blocks movement and shots. */
  const MAP_SOLIDS = [...BOXES, ...FIXTURES.filter((f) => FIXTURE_KINDS[f.kind].solid !== false).map(fixtureAABB)];
  /** Every static solid: the map, fixtures and decoys. */
  const STATIC_SOLIDS = [...MAP_SOLIDS, ...DECOYS.map((d) => propAABB(d.prop, d.x, d.y, d.z, d.yaw))];

  /** The solids for a given set of decoys: the map, fixtures and those decoys. */
  const layoutSolids = (decoys) => [...MAP_SOLIDS, ...decoys.map((d) => propAABB(d.prop, d.x, d.y, d.z, d.yaw))];

  // ---------- doorways: shuffled clutter must never block these ----------
  // [x0, z0, x1, z1, floor height] — the opening plus about a metre either side.
  const AD0 = (x0, z0, x1, z1, y = 0) => [x0 + AX, z0 + AZ, x1 + AX, z1 + AZ, y];
  const DOORWAYS = [
    // house A
    AD0(12.3, -1, 14.3, 1.4), AD0(20.8, -1, 29.2, 1.4), AD0(14.8, 26.6, 16.2, 29), AD0(27.8, 26.6, 29.8, 29),
    AD0(15, 3.8, 17.4, 6.2), AD0(15, 19.8, 17.4, 22.2), AD0(15, 22.8, 17.4, 25.2, 3),
    AD0(5.8, 12.8, 8.2, 15.2), AD0(5.8, 8.8, 7.6, 11), AD0(3.6, 17.4, 5.8, 19), AD0(3.6, 21.8, 5.8, 23.4),
    AD0(9.8, 13, 12.2, 15.4, 3), AD0(8, 9.8, 10.2, 11.8, 3), AD0(0.4, 12.4, 3.4, 13.6, 3), AD0(0.4, 2.8, 3.4, 4),
    AD0(16.8, 8.6, 18.8, 10.8), AD0(25.8, 17.8, 27.8, 20), AD0(33, 7.8, 35.6, 9), AD0(33, 19, 35.6, 20.2, 3),
    // house B
    [54.8, 19, 56.8, 21.3, 0], [58, 38.7, 60, 41, 0], [53, 25, 55.2, 26.8, 0], [53.8, 29, 56.2, 31.2, 0],
    [53, 30.8, 55.2, 32.6, 0], [59, 30.8, 61.2, 32.6, 0], [68, 39, 70.2, 40.2, 0], [66.7, 28.9, 70.2, 30.3, 3.25],
    // shed, treehouse, maze, fence gap
    [4.3, 48, 5.9, 50.2, 0], [9.9, 50.2, 12, 51.8, 0], [5.9, 51.8, 8.1, 53.6, 0],
    [24, 49.8, 31.2, 51.2, 0], [31, 50, 32.2, 51, 3.4],
    [57.3, 42, 60.7, 44, 0], [44.5, 54.8, 46.5, 58.2, 0], [41.8, 30, 44, 33, 0]
  ].map(([x0, z0, x1, z1, y]) => ({ min: [x0, y - 0.5, z0], max: [x1, y + 2, z1] }));

  // ---------- shuffled layouts: every round moves and swaps the loose clutter ----------
  // Big furniture that defines a room stays put; clutter moves within its room (never through a
  // wall, into a doorway, onto a spawn or into anything else) and is sometimes swapped for another
  // prop that suits the spot: tabletop things for tabletop things, garage junk for garage junk, …
  const SWAPS = {
    tabletop: ['mug', 'books', 'duck', 'teddy', 'globe'],
    indoor: ['ball', 'bucket', 'cardbox', 'laundry', 'plant', 'trash', 'duck', 'books', 'teddy', 'guitar', 'beanbag'],
    garageTop: ['toolbox', 'gascan', 'mug', 'cardbox', 'crate'],
    garage: ['tire', 'cone', 'barrel', 'crate', 'cardbox', 'toolbox', 'gascan', 'bucket', 'trash', 'bike'],
    yard: ['gnome', 'birdbath', 'bucket', 'ball', 'cone', 'bin', 'plant', 'tire', 'bunny', 'crate', 'barrel', 'trash', 'cardbox']
  };
  const SPAWNS = [...PROP_SPAWNS, ...HUNTER_SPAWNS];
  const overlaps = (a, b, m = 0) => [0, 1, 2].every((i) => a.min[i] < b.max[i] + m - 1e-3 && a.max[i] > b.min[i] - m + 1e-3);
  const inRect = (x, z, x0, z0, x1, z1) => x > x0 && x < x1 && z > z0 && z < z1;

  /** What sort of place a decoy is in, and whether it sits on a big floor or a small surface. */
  function spotKind(d) {
    const support = MAP_SOLIDS.find((b) => Math.abs(b.max[1] - d.y) < 0.03 && inRect(d.x, d.z, b.min[0], b.min[2], b.max[0], b.max[2]));
    const area = support ? (support.max[0] - support.min[0]) * (support.max[2] - support.min[2]) : 0;
    const floor = area > 4;
    const inA = inRect(d.x, d.z, AX, AZ, AX + 36, AZ + 28);
    const workshop = inA && d.x > AX + 16.2;
    const shed = inRect(d.x, d.z, 3, 49, 11, 56);
    const inB = inRect(d.x, d.z, 46, 20, 68, 40) && d.y < 3.2;
    if (workshop || shed) return { floor, group: floor ? 'garage' : 'garageTop' };
    if (inA || inB) return { floor, group: floor ? 'indoor' : 'tabletop' };
    return { floor, group: 'yard' };
  }

  /** Would a decoy here sit in a doorway (walls close on opposite sides)? */
  function inDoorway(box) {
    const near = MAP_SOLIDS.filter((b) => b.max[1] - b.min[1] > 1.5 && b.max[1] > box.min[1] + 0.5 && b.min[1] < box.max[1]
      && overlaps({ min: [box.min[0], box.min[1], box.min[2]], max: [box.max[0], box.max[1], box.max[2]] }, b, 0.45));
    const left = near.some((b) => b.max[0] <= box.min[0] + 0.01);
    const right = near.some((b) => b.min[0] >= box.max[0] - 0.01);
    const front = near.some((b) => b.max[2] <= box.min[2] + 0.01);
    const back = near.some((b) => b.min[2] >= box.max[2] - 0.01);
    return (left && right) || (front && back);
  }

  /** Is a prop at (x, y, z) standing on something (map or fixture) all round? */
  function supported(prop, x, y, z, yaw) {
    const [hx, hz] = turnedHalf(PROP_BY_ID[prop].size, yaw);
    return [[-1, -1], [1, -1], [-1, 1], [1, 1]].every(([sx, sz]) => {
      const top = highestTop(x + sx * hx * 0.6, z + sz * hz * 0.6, 0.01, y - 0.03, y + 0.03, MAP_SOLIDS);
      return Math.abs(top - y) < 0.03;
    });
  }

  function makeLayout(seed) {
    if (!seed) return { seed: 0, decoys: DECOYS, solids: STATIC_SOLIDS };
    let st = seed >>> 0;
    const rnd = () => { // mulberry32
      st = (st + 0x6d2b79f5) >>> 0;
      let t = st;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const r2 = (n) => Math.round(n * 100) / 100;
    const out = DECOYS.map((d) => ({ ...d }));
    const boxes = out.map((d) => propAABB(d.prop, d.x, d.y, d.z, d.yaw));
    // Stacks stay together: anything with another decoy resting on it (or resting on one).
    const stacked = new Set();
    out.forEach((a, i) => out.forEach((b, j) => {
      if (i !== j && b.y > 0.05 && Math.abs(b.y - boxes[i].max[1]) < 0.03 && inRect(b.x, b.z, boxes[i].min[0], boxes[i].min[2], boxes[i].max[0], boxes[i].max[2])) {
        stacked.add(i); stacked.add(j);
      }
    }));
    const order = out.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }

    for (const i of order) {
      const d = out[i];
      if (ANCHORED.has(d.prop) || stacked.has(i)) continue;
      const { floor, group } = spotKind(d);
      const radius = floor ? 2.4 : 0.3;
      const choices = [];
      if (rnd() < 0.4) { const pool = SWAPS[group]; choices.push(pool[Math.floor(rnd() * pool.length)]); }
      choices.push(d.prop);
      let placed = false;
      for (const prop of choices) {
        for (let t = 0; t < 14 && !placed; t++) {
          const a = rnd() * Math.PI * 2;
          const dist = Math.sqrt(rnd()) * radius;
          const x = r2(d.x + Math.cos(a) * dist);
          const z = r2(d.z + Math.sin(a) * dist);
          const yaw = r2(normAngle(rnd() * Math.PI * 2));
          const box = propAABB(prop, x, d.y, z, yaw);
          if (!inBounds(x, d.y, z)) continue;
          if (MAP_SOLIDS.some((b) => overlaps(box, b))) continue;
          if (boxes.some((b, k) => k !== i && overlaps(box, b, 0.05))) continue;
          if (!supported(prop, x, d.y, z, yaw)) continue;
          if (floor && inDoorway(box)) continue;
          if (DOORWAYS.some((dw) => overlaps(box, dw))) continue;
          if (SPAWNS.some(([sx, sy, sz]) => Math.abs(sy - d.y) < 1 && Math.hypot(sx - x, sz - z) < 1.0)) continue;
          // Same room: nothing solid between where it was and where it's going.
          const from = [d.x, d.y + 0.2, d.z];
          const dx = x - d.x;
          const dz = z - d.z;
          const len = Math.hypot(dx, dz);
          if (len > 0.01 && rayMap(from, [dx / len, 0, dz / len], len).dist < len - 1e-6) continue;
          Object.assign(d, { prop, x, z, yaw });
          boxes[i] = box;
          placed = true;
        }
        if (placed) break;
      }
    }
    return { seed, decoys: out, solids: layoutSolids(out) };
  }

  /** Compact form for sending a layout to phones: [prop index, x, y, z, yaw] per decoy. */
  const PROP_INDEX = Object.fromEntries(PROPS.map((p, i) => [p.id, i]));
  const packLayout = (layout) => ({ seed: layout.seed, d: layout.decoys.map((d) => [PROP_INDEX[d.prop], d.x, d.y, d.z, d.yaw]) });
  function unpackLayout(m) {
    const decoys = m.d.map(([pi, x, y, z, yaw], i) => ({ id: `d${i}`, prop: PROPS[pi].id, x, y, z, yaw }));
    return { seed: m.seed, decoys, solids: layoutSolids(decoys) };
  }

  /** Does a body (footprint radius r, height h) standing at (x, y, z) overlap any solid? */
  function collides(x, y, z, body, solids) {
    for (const b of solids) {
      if (x + body.r <= b.min[0] || x - body.r >= b.max[0]) continue;
      if (z + body.r <= b.min[2] || z - body.r >= b.max[2]) continue;
      if (y + body.h <= b.min[1] + 1e-4 || y >= b.max[1] - 1e-4) continue;
      return b;
    }
    return null;
  }

  /** Solids overlapping the footprint at (x, z) whose tops lie in (lo, hi]. Returns the highest top. */
  function highestTop(x, z, r, lo, hi, solids) {
    let top = -Infinity;
    for (const b of solids) {
      if (x + r <= b.min[0] || x - r >= b.max[0] || z + r <= b.min[2] || z - r >= b.max[2]) continue;
      if (b.max[1] > lo && b.max[1] <= hi && b.max[1] > top) top = b.max[1];
    }
    return top;
  }

  /**
   * One physics step for a walking body. `s` = { x, y, z, vy, onGround } (changed in place).
   * (dx, dz) is the horizontal move wanted this step; `jump` starts a jump if standing.
   */
  function step(s, dx, dz, jump, dt, body, solids = STATIC_SOLIDS) {
    // Horizontal, one axis at a time so you slide along walls; step up low ledges.
    for (const axis of [0, 2]) {
      const d = axis === 0 ? dx : dz;
      if (!d) continue;
      const nx = axis === 0 ? s.x + d : s.x;
      const nz = axis === 2 ? s.z + d : s.z;
      if (!collides(nx, s.y, nz, body, solids)) { s.x = nx; s.z = nz; continue; }
      if (s.onGround) {
        const top = highestTop(nx, nz, body.r, s.y, s.y + RULES.stepHeight, solids);
        if (top > -Infinity && !collides(nx, top, nz, body, solids)) { s.x = nx; s.z = nz; s.y = top; }
      }
    }
    // Vertical
    if (jump && s.onGround) { s.vy = RULES.jumpSpeed; s.onGround = false; }
    s.vy -= RULES.gravity * dt;
    const ny = s.y + s.vy * dt;
    if (s.vy <= 0) {
      const top = highestTop(s.x, s.z, body.r, ny - 1e-4, s.y + 1e-4, solids);
      if (top > -Infinity) { s.y = top; s.vy = 0; s.onGround = true; }
      else { s.y = ny; s.onGround = false; }
    } else if (collides(s.x, ny, s.z, body, solids)) {
      s.vy = 0; // bumped your head
    } else {
      s.y = ny;
      s.onGround = false;
    }
    if (s.y < 0) { s.y = 0; s.vy = 0; s.onGround = true; }
    return s;
  }

  /** Is (x, y, z) inside the arena at all? */
  const inBounds = (x, y, z) => x > 0.4 && x < W - 0.4 && z > 0.4 && z < D - 0.4 && y >= -0.01 && y < RULES.worldTop;

  /** Nearest free spot to (x, y, z) for a body, searching outwards (for a prop that grows). */
  function freeSpotNear(x, y, z, body, solids = STATIC_SOLIDS) {
    if (!collides(x, y, z, body, solids)) return { x, y, z };
    for (let ring = 1; ring <= 8; ring++) {
      const r = ring * 0.15;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const px = x + Math.cos(a) * r;
        const pz = z + Math.sin(a) * r;
        for (const py of [y, y + 0.3]) {
          if (inBounds(px, py, pz) && !collides(px, py, pz, body, solids)) return { x: px, y: py, z: pz };
        }
      }
    }
    return null;
  }

  // ---------- rays ----------

  /** Look direction for a yaw / pitch (pitch up is positive). */
  function lookDir(yaw, pitch) {
    const c = Math.cos(pitch);
    return [-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c];
  }

  /** Distance along the ray (o, d) to an axis-aligned box, or null. */
  function rayAABB(o, d, min, max, maxT = Infinity) {
    let t0 = 0;
    let t1 = maxT;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(d[i]) < 1e-9) {
        if (o[i] < min[i] || o[i] > max[i]) return null;
        continue;
      }
      let a = (min[i] - o[i]) / d[i];
      let b = (max[i] - o[i]) / d[i];
      if (a > b) [a, b] = [b, a];
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) return null;
    }
    return t0;
  }

  /** Distance along the ray to a prop of `propId` standing at (x, y, z) turned by yaw, or null. */
  function rayProp(o, d, propId, x, y, z, yaw, maxT = Infinity) {
    const p = PROP_BY_ID[propId];
    if (!p) return null;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const ox = o[0] - x;
    const oz = o[2] - z;
    const lo = [ox * c - oz * s, o[1] - y, ox * s + oz * c];
    const ld = [d[0] * c - d[2] * s, d[1], d[0] * s + d[2] * c];
    const [w, hgt, dep] = p.size;
    return rayAABB(lo, ld, [-w / 2, 0, -dep / 2], [w / 2, hgt, dep / 2], maxT);
  }

  /** Nearest hit of a ray against the map boxes: { dist, mat } (dist = maxT when nothing). */
  function rayMap(o, d, maxT) {
    let best = { dist: maxT, mat: null };
    for (const b of MAP_SOLIDS) {
      const t = rayAABB(o, d, b.min, b.max, best.dist);
      if (t != null && t < best.dist) best = { dist: t, mat: b.mat };
    }
    return best;
  }

  /** Nearest decoy (fixed or dropped) along a ray: { dist, decoy } or null. */
  function rayDecoys(o, d, decoys, maxT) {
    let best = null;
    for (const dc of decoys) {
      const t = rayProp(o, d, dc.prop, dc.x, dc.y, dc.z, dc.yaw, best ? best.dist : maxT);
      if (t != null && (!best || t < best.dist)) best = { dist: t, decoy: dc };
    }
    return best;
  }

  return {
    RULES, PROPS, PROP_BY_ID, HUNTER_BODY, BOXES, DECOYS, FIXTURES, DOORWAYS, makeLayout, packLayout, unpackLayout, layoutSolids, FIXTURE_KINDS, MAP_SOLIDS, fixtureAABB, STATIC_SOLIDS, PROP_SPAWNS, HUNTER_SPAWNS, W, D,
    propBody, propAABB, turnedHalf, collides, highestTop, step, inBounds, freeSpotNear,
    lookDir, rayAABB, rayProp, rayMap, rayDecoys, normAngle
  };
});
