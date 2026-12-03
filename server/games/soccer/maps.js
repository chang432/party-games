'use strict';

// Turn-Based Soccer maps. Every map keeps the 5:3 shape so it fits the same screens, and is
// mirror-symmetric left/right so neither team has an edge.
//
// Obstacles:
//   { kind: 'circle', x, y, r, bounce? }   a round post or bumper (bounce > 1 kicks things away)
//   { kind: 'box', x, y, w, h }            a solid wall block (x, y = top-left corner)
// Movers are round obstacles that slide along a fixed path while a turn plays out:
//   x = cx + ax·sin(2πt/period + px),  y = cy + ay·sin(2πt/period + py)
// (an orbit is ax = ay = radius with px = π/2). They only move while the pucks are moving, so
// everyone can see where they are while aiming. Pucks and the ball bounce off them; they never
// stop for anything.

const TAU = Math.PI * 2;

function goalMouth(h, size) {
  return { goalTop: (h - size) / 2, goalBottom: (h + size) / 2 };
}

const MAPS = [
  {
    id: 'classic',
    name: 'Classic',
    icon: '🏟️',
    desc: 'A plain pitch. Nothing in the way.',
    maxPlayers: 12,
    w: 1000, h: 600, ...goalMouth(600, 180), goalDepth: 40,
    obstacles: [],
    movers: []
  },
  {
    id: 'pinball',
    name: 'Pinball',
    icon: '🎯',
    desc: 'Springy bumpers that fire the ball (and you) away.',
    maxPlayers: 12,
    w: 1000, h: 600, ...goalMouth(600, 180), goalDepth: 40,
    obstacles: [
      { kind: 'circle', x: 500, y: 110, r: 42, bounce: 1.15 },
      { kind: 'circle', x: 500, y: 490, r: 42, bounce: 1.15 },
      { kind: 'circle', x: 320, y: 200, r: 28, bounce: 1.15 },
      { kind: 'circle', x: 320, y: 400, r: 28, bounce: 1.15 },
      { kind: 'circle', x: 680, y: 200, r: 28, bounce: 1.15 },
      { kind: 'circle', x: 680, y: 400, r: 28, bounce: 1.15 }
    ],
    movers: []
  },
  {
    id: 'fortress',
    name: 'Fortress',
    icon: '🧱',
    desc: 'A wall guards each goal and the halfway line is squeezed. Go round, or bank it in.',
    maxPlayers: 12,
    w: 1000, h: 600, ...goalMouth(600, 200), goalDepth: 40,
    obstacles: [
      // Goal shields: shots have to come in from the sides.
      { kind: 'box', x: 110, y: 255, w: 24, h: 90 },
      { kind: 'box', x: 866, y: 255, w: 24, h: 90 },
      // Midfield walls coming in from each touchline.
      { kind: 'box', x: 475, y: 0, w: 50, h: 140 },
      { kind: 'box', x: 475, y: 460, w: 50, h: 140 },
      // Corner blocks.
      { kind: 'box', x: 250, y: 0, w: 40, h: 60 },
      { kind: 'box', x: 250, y: 540, w: 40, h: 60 },
      { kind: 'box', x: 710, y: 0, w: 40, h: 60 },
      { kind: 'box', x: 710, y: 540, w: 40, h: 60 }
    ],
    movers: []
  },
  {
    id: 'rushhour',
    name: 'Rush Hour',
    icon: '🚗',
    desc: 'Traffic crosses the pitch and a sliding gate guards each goal. Mind the timing.',
    maxPlayers: 12,
    w: 1000, h: 600, ...goalMouth(600, 200), goalDepth: 40,
    obstacles: [],
    movers: [
      // Two "cars" in lanes across the pitch, going opposite ways.
      { r: 36, cx: 500, cy: 140, ax: 320, ay: 0, period: 4.5, px: 0, py: 0 },
      { r: 36, cx: 500, cy: 460, ax: 320, ay: 0, period: 4.5, px: Math.PI, py: 0 },
      // A gate sliding up and down in front of each goal.
      { r: 30, cx: 105, cy: 300, ax: 0, ay: 110, period: 3, px: 0, py: 0 },
      { r: 30, cx: 895, cy: 300, ax: 0, ay: 110, period: 3, px: 0, py: Math.PI }
    ]
  },
  {
    id: 'mega',
    name: 'Mega Stadium',
    icon: '🌋',
    desc: 'A huge pitch for up to 12 v 12, with bumpers and two spinners circling the centre spot.',
    maxPlayers: 24,
    w: 1500, h: 900, ...goalMouth(900, 260), goalDepth: 50,
    obstacles: [
      { kind: 'circle', x: 380, y: 190, r: 40, bounce: 1.1 },
      { kind: 'circle', x: 380, y: 710, r: 40, bounce: 1.1 },
      { kind: 'circle', x: 1120, y: 190, r: 40, bounce: 1.1 },
      { kind: 'circle', x: 1120, y: 710, r: 40, bounce: 1.1 }
    ],
    movers: [
      { r: 40, cx: 750, cy: 450, ax: 240, ay: 240, period: 8, px: Math.PI / 2, py: 0 },
      { r: 40, cx: 750, cy: 450, ax: 240, ay: 240, period: 8, px: Math.PI / 2 + Math.PI, py: Math.PI }
    ]
  },
  {
    id: 'megaplain',
    name: 'Mega Classic',
    icon: '🏟️',
    desc: 'The huge 12 v 12 pitch with nothing in the way.',
    maxPlayers: 24,
    w: 1500, h: 900, ...goalMouth(900, 260), goalDepth: 50,
    obstacles: [],
    movers: []
  }
];

const MAP_BY_ID = Object.fromEntries(MAPS.map((m) => [m.id, m]));
const DEFAULT_MAP = 'classic';
const MAX_MAP_PLAYERS = Math.max(...MAPS.map((m) => m.maxPlayers));

/** Where a mover is (and how fast it's going) at time t, in seconds of play. */
function moverAt(m, t) {
  const w = TAU / m.period;
  const a = w * t;
  return {
    x: m.cx + m.ax * Math.sin(a + m.px),
    y: m.cy + m.ay * Math.sin(a + m.py),
    vx: m.ax * w * Math.cos(a + m.px),
    vy: m.ay * w * Math.cos(a + m.py)
  };
}

/** Every mover's position at time t, rounded, as [[x, y], …]. */
function moverPositions(map, t) {
  return map.movers.map((m) => {
    const p = moverAt(m, t);
    return [Math.round(p.x), Math.round(p.y)];
  });
}

/** What the TV and phones need to draw a map. */
function mapView(map) {
  return {
    id: map.id,
    w: map.w,
    h: map.h,
    goalTop: map.goalTop,
    goalBottom: map.goalBottom,
    goalDepth: map.goalDepth,
    obstacles: map.obstacles,
    movers: map.movers.map((m) => ({ r: m.r }))
  };
}

/** The list for the lobby's map picker. */
const mapList = () => MAPS.map((m) => ({ id: m.id, name: m.name, icon: m.icon, desc: m.desc, maxPlayers: m.maxPlayers }));

module.exports = { MAPS, MAP_BY_ID, DEFAULT_MAP, MAX_MAP_PLAYERS, moverAt, moverPositions, mapView, mapList };
