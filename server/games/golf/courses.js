'use strict';

// The five holes. Every course lives on a 1000 × 600 grid:
//   outline: the walled playing area (a simple polygon, the ball stays inside it)
//   blocks:  solid wall islands inside it (polygons)
//   bumpers: round posts the ball bounces off ({ x, y, r })
//   sand:    slow patches ([x0, y0, x1, y1])

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

const COURSES = [
  {
    name: 'Easy Street',
    par: 2,
    outline: rect(100, 200, 900, 400),
    blocks: [],
    bumpers: [],
    sand: [],
    tee: { x: 170, y: 300 },
    hole: { x: 820, y: 300 }
  },
  {
    name: 'Dogleg',
    par: 3,
    outline: [[60, 320], [700, 320], [700, 60], [940, 60], [940, 540], [60, 540]],
    blocks: [],
    bumpers: [{ x: 820, y: 330, r: 24 }],
    sand: [],
    tee: { x: 130, y: 430 },
    hole: { x: 820, y: 130 }
  },
  {
    name: 'Pinball',
    par: 3,
    outline: rect(60, 120, 940, 480),
    blocks: [],
    bumpers: [
      { x: 330, y: 210, r: 26 }, { x: 330, y: 390, r: 26 }, { x: 490, y: 300, r: 30 },
      { x: 650, y: 210, r: 26 }, { x: 650, y: 390, r: 26 }, { x: 800, y: 300, r: 20 }
    ],
    sand: [],
    tee: { x: 130, y: 300 },
    hole: { x: 880, y: 300 }
  },
  {
    name: 'Sand Trap',
    par: 3,
    outline: rect(60, 60, 940, 540),
    blocks: [rect(470, 60, 530, 390)],
    bumpers: [],
    sand: [[600, 330, 790, 540]],
    tee: { x: 150, y: 150 },
    hole: { x: 850, y: 150 }
  },
  {
    name: 'Zig-Zag',
    par: 4,
    outline: rect(60, 60, 940, 540),
    blocks: [rect(300, 60, 340, 400), rect(640, 200, 680, 540)],
    bumpers: [{ x: 490, y: 300, r: 28 }],
    sand: [],
    tee: { x: 160, y: 130 },
    hole: { x: 830, y: 470 }
  }
];

/** Wall segments [x1, y1, x2, y2] for the outline and every block. */
function segments(course) {
  const out = [];
  for (const poly of [course.outline, ...course.blocks]) {
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i];
      const [x2, y2] = poly[(i + 1) % poly.length];
      out.push([x1, y1, x2, y2]);
    }
  }
  return out;
}

function inPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Is (x, y) on open turf (inside the outline, outside every block and bumper)? */
function onCourse(course, x, y) {
  if (!inPolygon(x, y, course.outline)) return false;
  if (course.blocks.some((b) => inPolygon(x, y, b))) return false;
  return !course.bumpers.some((b) => Math.hypot(x - b.x, y - b.y) < b.r);
}

/** What the clients need to draw a hole. */
function courseView(course, index) {
  return {
    number: index + 1,
    name: course.name,
    par: course.par,
    outline: course.outline,
    blocks: course.blocks,
    bumpers: course.bumpers,
    sand: course.sand,
    tee: course.tee,
    hole: course.hole,
    walls: segments(course)
  };
}

module.exports = { COURSES, segments, inPolygon, onCourse, courseView };
