/* Prop Hunt — 3D scene shared by the phones and the TV: lit, textured map geometry, the 20 prop
   models (built from primitives), hunters, and hit effects (blood, splinters, dust, tracers). */
import * as THREE from '/vendor/three/three.module.js';

export { THREE };
const World = window.PropWorld;

// ---------- textures (drawn on canvases, smooth-filtered) ----------

function canvasTex(size, draw, opts = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = opts.data ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// A tiny seeded random so textures look the same on every device.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function speckle(g, size, n, colors, rnd, rMax = 2) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = colors[Math.floor(rnd() * colors.length)];
    g.globalAlpha = 0.05 + rnd() * 0.12;
    g.beginPath();
    g.arc(rnd() * size, rnd() * size, 0.5 + rnd() * rMax, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
}

const TEX = {};
function texture(name) {
  if (TEX[name]) return TEX[name];
  const r = rng(name.length * 7919 + name.charCodeAt(0) * 31);
  const draw = {
    wood(g, s) { // floor planks
      const rows = 8;
      for (let i = 0; i < rows; i++) {
        const shade = 0.85 + r() * 0.3;
        g.fillStyle = `rgb(${150 * shade | 0},${100 * shade | 0},${62 * shade | 0})`;
        g.fillRect(0, (i * s) / rows, s, s / rows);
        g.strokeStyle = 'rgba(60,35,15,0.25)';
        for (let k = 0; k < 6; k++) {
          g.beginPath();
          const y = (i + r()) * (s / rows);
          g.moveTo(0, y); g.bezierCurveTo(s * 0.3, y + 3, s * 0.6, y - 3, s, y); g.stroke();
        }
        g.fillStyle = 'rgba(40,22,10,0.55)';
        g.fillRect(0, (i * s) / rows, s, 2);
        g.fillRect(((i * 37) % 8) * (s / 8), (i * s) / rows, 2, s / rows);
      }
    },
    tile(g, s) {
      const n = 4;
      g.fillStyle = '#b9b2a6';
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const light = (i + j) % 2 === 0;
        g.fillStyle = light ? '#efe9dd' : '#d9cfbd';
        g.fillRect(i * s / n + 2, j * s / n + 2, s / n - 4, s / n - 4);
      }
      speckle(g, s, 400, ['#000', '#fff'], r, 1.5);
    },
    concrete(g, s) {
      g.fillStyle = '#8d8d88';
      g.fillRect(0, 0, s, s);
      speckle(g, s, 2500, ['#5c5c58', '#b5b5ae', '#77736b'], r, 2.2);
      g.strokeStyle = 'rgba(40,40,40,0.35)';
      g.lineWidth = 2;
      g.strokeRect(0, 0, s, s);
    },
    plaster(g, s) {
      g.fillStyle = '#e8dcc6';
      g.fillRect(0, 0, s, s);
      speckle(g, s, 1800, ['#cdbd9f', '#fff6e4'], r, 2.5);
    },
    brick(g, s) {
      g.fillStyle = '#9b9187';
      g.fillRect(0, 0, s, s);
      const rows = 8;
      const bh = s / rows;
      for (let i = 0; i < rows; i++) {
        const off = i % 2 ? s / 8 : 0;
        for (let j = -1; j < 4; j++) {
          const sh = 0.8 + r() * 0.35;
          g.fillStyle = `rgb(${158 * sh | 0},${70 * sh | 0},${52 * sh | 0})`;
          g.fillRect(off + (j * s) / 4 + 3, i * bh + 3, s / 4 - 6, bh - 6);
        }
      }
      speckle(g, s, 700, ['#000', '#d9a090'], r, 1.8);
    },
    carpet(g, s) {
      g.fillStyle = '#5d6f8a';
      g.fillRect(0, 0, s, s);
      speckle(g, s, 4000, ['#3f4d63', '#7d90ad', '#52627a'], r, 1.2);
    },
    counter(g, s) {
      g.fillStyle = '#d8d4cc';
      g.fillRect(0, 0, s, s);
      speckle(g, s, 1400, ['#7d776f', '#ffffff', '#a39b8e'], r, 1.6);
    },
    metal(g, s) { // diamond plate
      g.fillStyle = '#8c939a';
      g.fillRect(0, 0, s, s);
      g.fillStyle = '#b4bbc2';
      for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
        g.save();
        g.translate((i + (j % 2) * 0.5) * s / 8, j * s / 8 + s / 16);
        g.rotate(j % 2 ? 0.6 : -0.6);
        g.fillRect(-9, -2, 18, 4);
        g.restore();
      }
      speckle(g, s, 500, ['#555', '#ddd'], r, 1.5);
    },
    pallet(g, s) {
      g.fillStyle = '#4a3622';
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 5; i++) {
        const sh = 0.85 + r() * 0.25;
        g.fillStyle = `rgb(${196 * sh | 0},${160 * sh | 0},${110 * sh | 0})`;
        g.fillRect(4, (i * s) / 5 + 4, s - 8, s / 5 - 12);
      }
      speckle(g, s, 600, ['#6b4b2b'], r, 2);
    },
    container(g, s) {
      g.fillStyle = '#2f6f9e';
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 16; i++) {
        const x = (i * s) / 16;
        const grd = g.createLinearGradient(x, 0, x + s / 16, 0);
        grd.addColorStop(0, 'rgba(255,255,255,0.18)');
        grd.addColorStop(0.5, 'rgba(0,0,0,0.0)');
        grd.addColorStop(1, 'rgba(0,0,0,0.3)');
        g.fillStyle = grd;
        g.fillRect(x, 0, s / 16, s);
      }
      speckle(g, s, 900, ['#8a4a2a', '#1b3d57'], r, 2.5);
    },
    crate(g, s) {
      g.fillStyle = '#a77a45';
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 6; i++) {
        g.fillStyle = `rgba(80,50,20,${0.15 + r() * 0.15})`;
        g.fillRect(0, (i * s) / 6, s, 2);
      }
      g.fillStyle = '#7a5428';
      const b = s * 0.12;
      g.fillRect(0, 0, s, b); g.fillRect(0, s - b, s, b); g.fillRect(0, 0, b, s); g.fillRect(s - b, 0, b, s);
      g.save(); g.translate(s / 2, s / 2); g.rotate(Math.PI / 4); g.fillRect(-s * 0.7, -b / 2, s * 1.4, b); g.restore();
      speckle(g, s, 500, ['#5a3a18', '#d4a46a'], r, 2);
    },
    cardboard(g, s) {
      g.fillStyle = '#b98d5a';
      g.fillRect(0, 0, s, s);
      speckle(g, s, 1200, ['#8e6a3e', '#d6ae7c'], r, 1.6);
      g.fillStyle = 'rgba(210,190,140,0.85)';
      g.fillRect(s * 0.42, 0, s * 0.16, s);
    },
    fabric(g, s) {
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, s, s);
      g.strokeStyle = 'rgba(0,0,0,0.08)';
      for (let i = 0; i < s; i += 4) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, s); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(s, i); g.stroke(); }
      speckle(g, s, 900, ['#000', '#fff'], r, 1.2);
    },
    grass(g, s) {
      g.fillStyle = '#5e8f3a';
      g.fillRect(0, 0, s, s);
      speckle(g, s, 5000, ['#4a7a2c', '#78a84a', '#3d6b25', '#8bb85a'], r, 1.6);
    },
    asphalt(g, s) {
      g.fillStyle = '#3d3f42';
      g.fillRect(0, 0, s, s);
      speckle(g, s, 4000, ['#2a2b2d', '#5a5c60', '#47494c'], r, 1.4);
    },
    paving(g, s) {
      g.fillStyle = '#a9a49a';
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
        const sh = 0.9 + r() * 0.15;
        g.fillStyle = `rgb(${196 * sh | 0},${190 * sh | 0},${178 * sh | 0})`;
        g.fillRect(i * s / 4 + 2, j * s / 4 + 2, s / 4 - 4, s / 4 - 4);
      }
      speckle(g, s, 900, ['#7d786e', '#e0dbd0'], r, 1.5);
    },
    hedge(g, s) {
      g.fillStyle = '#2f5a24';
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 900; i++) {
        g.fillStyle = ['#3f7a2e', '#2a4f1f', '#4f8f38', '#365f26'][Math.floor(r() * 4)];
        g.beginPath(); g.ellipse(r() * s, r() * s, 3 + r() * 4, 2 + r() * 2, r() * Math.PI, 0, Math.PI * 2); g.fill();
      }
    },
    picket(g, s) {
      g.fillStyle = 'rgba(0,0,0,0)';
      g.clearRect(0, 0, s, s);
      for (let i = 0; i < 8; i++) {
        g.fillStyle = '#f2efe6';
        g.fillRect(i * s / 8 + 4, s * 0.08, s / 8 - 8, s * 0.92);
        g.beginPath(); g.moveTo(i * s / 8 + 4, s * 0.08); g.lineTo(i * s / 8 + s / 16, 0); g.lineTo((i + 1) * s / 8 - 4, s * 0.08); g.fill();
      }
      g.fillRect(0, s * 0.3, s, 10); g.fillRect(0, s * 0.75, s, 10);
    },
    siding(g, s) {
      g.fillStyle = '#8fb3c9';
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 10; i++) {
        const grd = g.createLinearGradient(0, i * s / 10, 0, (i + 1) * s / 10);
        grd.addColorStop(0, 'rgba(255,255,255,0.25)'); grd.addColorStop(0.85, 'rgba(0,0,0,0)'); grd.addColorStop(1, 'rgba(0,0,0,0.35)');
        g.fillStyle = grd; g.fillRect(0, i * s / 10, s, s / 10);
      }
      speckle(g, s, 500, ['#5d7f94', '#ffffff'], r, 1.2);
    },
    roof(g, s) {
      g.fillStyle = '#4a4a4f';
      g.fillRect(0, 0, s, s);
      for (let j = 0; j < 8; j++) for (let i = 0; i < 9; i++) {
        const sh = 0.85 + r() * 0.3;
        g.fillStyle = `rgb(${72 * sh | 0},${70 * sh | 0},${76 * sh | 0})`;
        g.fillRect(i * s / 8 - (j % 2) * s / 16 + 1, j * s / 8 + 1, s / 8 - 2, s / 8 - 2);
      }
    },
    plank(g, s) {
      g.fillStyle = '#5b4026';
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 6; i++) {
        const sh = 0.8 + r() * 0.3;
        g.fillStyle = `rgb(${150 * sh | 0},${112 * sh | 0},${72 * sh | 0})`;
        g.fillRect(0, (i * s) / 6 + 2, s, s / 6 - 4);
        g.strokeStyle = 'rgba(60,35,15,0.3)';
        for (let k = 0; k < 4; k++) { const y = (i + r()) * s / 6; g.beginPath(); g.moveTo(0, y); g.lineTo(s, y + (r() - 0.5) * 6); g.stroke(); }
      }
    },
    barn(g, s) {
      g.fillStyle = '#5c1f17';
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 8; i++) {
        const sh = 0.85 + r() * 0.25;
        g.fillStyle = `rgb(${150 * sh | 0},${48 * sh | 0},${38 * sh | 0})`;
        g.fillRect((i * s) / 8 + 2, 0, s / 8 - 4, s);
      }
      speckle(g, s, 700, ['#3a120d', '#c66a5a'], r, 1.6);
    },
    ball(g, s) {
      g.fillStyle = '#f4f4f0';
      g.fillRect(0, 0, s, s);
      g.fillStyle = '#1d1d1d';
      for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) {
        const cx = (i + (j % 2) * 0.5) * s / 5;
        const cy = (j + 0.5) * s / 3;
        g.beginPath();
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
          g.lineTo(cx + Math.cos(a) * s * 0.06, cy + Math.sin(a) * s * 0.09);
        }
        g.fill();
      }
    }
  }[name];
  TEX[name] = canvasTex(256, draw);
  return TEX[name];
}

// ---------- materials ----------

const MATS = {};
function mat(key, make) {
  if (!MATS[key]) MATS[key] = make();
  return MATS[key];
}
const std = (color, o = {}) => mat(`std:${color}:${JSON.stringify(o)}`, () => new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0, ...o }));
const texd = (name, o = {}) => mat(`tex:${name}:${JSON.stringify(o)}`, () => new THREE.MeshStandardMaterial({ map: texture(name), roughness: 0.85, metalness: 0, ...o }));

// Map materials and how many metres one texture repeat covers.
const MAP_MATS = {
  wood: () => [texd('wood', { roughness: 0.6 }), 3],
  tile: () => [texd('tile', { roughness: 0.35 }), 2.4],
  concrete: () => [texd('concrete', { roughness: 0.95 }), 4],
  plaster: () => [texd('plaster'), 3],
  brick: () => [texd('brick'), 2.4],
  carpet: () => [texd('carpet', { roughness: 1 }), 2],
  counter: () => [texd('counter', { roughness: 0.3 }), 1.5],
  step: () => [texd('wood', { roughness: 0.6 }), 2],
  metal: () => [texd('metal', { metalness: 0.6, roughness: 0.45 }), 2],
  metalstep: () => [texd('metal', { metalness: 0.6, roughness: 0.45 }), 1.5],
  rail: () => [std('#2b2f36', { metalness: 0.7, roughness: 0.4 }), 1],
  pallet: () => [texd('pallet'), 1.2],
  container: () => [texd('container', { metalness: 0.3, roughness: 0.6 }), 3],
  grass: () => [texd('grass', { roughness: 1 }), 3],
  asphalt: () => [texd('asphalt', { roughness: 0.95 }), 3],
  paving: () => [texd('paving', { roughness: 0.9 }), 2.4],
  hedge: () => [texd('hedge', { roughness: 1 }), 1.6],
  picket: () => [texd('picket', { transparent: true, alphaTest: 0.5, side: THREE.DoubleSide }), 1],
  siding: () => [texd('siding', { roughness: 0.6 }), 2.5],
  roof: () => [texd('roof', { roughness: 0.9 }), 2],
  plank: () => [texd('plank'), 1.5],
  planter: () => [texd('plank'), 1.5],
  post: () => [std('#4a3220', { roughness: 0.8 }), 1],
  shed: () => [texd('barn'), 2]
};
// Ground layers sit exactly at y = 0 in the physics; nudge them apart on screen so they don't flicker.
const GROUND_NUDGE = { grass: -0.015, asphalt: -0.006 };

/** A box whose texture repeats by world size (so big walls aren't stretched). */
function mapBox(b) {
  const [w, h, d] = [0, 1, 2].map((i) => b.max[i] - b.min[i]);
  const geo = new THREE.BoxGeometry(w, h, d);
  const [material, metres] = (MAP_MATS[b.mat] || MAP_MATS.plaster)();
  const uv = geo.attributes.uv;
  const faceDims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, (uv.getX(i) * faceDims[f][0]) / metres, (uv.getY(i) * faceDims[f][1]) / metres);
    }
  }
  const m = new THREE.Mesh(geo, material);
  m.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2 + (GROUND_NUDGE[b.mat] || 0), (b.min[2] + b.max[2]) / 2);
  m.castShadow = b.max[1] > 0.05;
  m.receiveShadow = true;
  return m;
}

// ---------- prop models (origin at the bottom centre, front facing −z) ----------

const bx = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cy = (rt, rb, h, seg = 18, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
function part(group, geo, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

const BUILD = {
  mug(g) {
    const white = std('#f1efe8', { roughness: 0.25 });
    part(g, cy(0.055, 0.05, 0.14), white, 0, 0.07, 0);
    part(g, new THREE.TorusGeometry(0.035, 0.011, 8, 16), white, 0.065, 0.075, 0, 0, 0, 0);
    part(g, new THREE.CircleGeometry(0.05, 16), std('#3b2312', { roughness: 0.2 }), 0, 0.13, 0, -Math.PI / 2);
  },
  duck(g) {
    const yellow = std('#ffd21f', { roughness: 0.35 });
    const body = part(g, new THREE.SphereGeometry(0.14, 20, 14), yellow, 0, 0.12, 0.03);
    body.scale.set(1, 0.85, 1.3);
    part(g, new THREE.SphereGeometry(0.085, 18, 12), yellow, 0, 0.25, -0.09);
    part(g, new THREE.ConeGeometry(0.035, 0.08, 10), std('#ff7a1a', { roughness: 0.4 }), 0, 0.24, -0.19, -Math.PI / 2);
    const eye = std('#111', { roughness: 0.2 });
    part(g, new THREE.SphereGeometry(0.014, 8, 6), eye, 0.04, 0.28, -0.155);
    part(g, new THREE.SphereGeometry(0.014, 8, 6), eye, -0.04, 0.28, -0.155);
    part(g, new THREE.ConeGeometry(0.05, 0.09, 10), yellow, 0, 0.17, 0.2, Math.PI / 2.6);
  },
  ball(g) {
    part(g, new THREE.SphereGeometry(0.2, 28, 18), mat('ball', () => new THREE.MeshStandardMaterial({ map: texture('ball'), roughness: 0.45 })), 0, 0.2, 0);
  },
  books(g) {
    const cols = ['#8e2c2c', '#2c5a8e', '#2f7a43', '#c99a2e'];
    const page = std('#f3ead6');
    let y = 0;
    [[0.4, 0.09, 0.28, 0.05], [0.36, 0.07, 0.26, -0.12], [0.38, 0.08, 0.27, 0.2], [0.33, 0.07, 0.24, -0.05]].forEach(([w, h, d, rot], i) => {
      const b = new THREE.Group();
      part(b, bx(w, h, d), std(cols[i], { roughness: 0.6 }), 0, h / 2, 0);
      part(b, bx(w - 0.02, h - 0.02, d + 0.002), page, 0.012, h / 2, 0);
      b.position.y = y;
      b.rotation.y = rot;
      g.add(b);
      y += h;
    });
  },
  cone(g) {
    const orange = std('#ff6a13', { roughness: 0.5 });
    part(g, bx(0.45, 0.04, 0.45), std('#222', { roughness: 0.8 }), 0, 0.02, 0);
    part(g, cy(0.03, 0.19, 0.7, 24), orange, 0, 0.39, 0);
    part(g, cy(0.105, 0.135, 0.12, 24), std('#f6f6f6', { roughness: 0.3 }), 0, 0.44, 0);
  },
  bucket(g) {
    const blue = std('#2b7fd1', { roughness: 0.45, side: THREE.DoubleSide });
    part(g, cy(0.21, 0.17, 0.42, 24, true), blue, 0, 0.21, 0);
    part(g, new THREE.CircleGeometry(0.17, 24), blue, 0, 0.005, 0, -Math.PI / 2);
    part(g, new THREE.TorusGeometry(0.2, 0.008, 6, 24, Math.PI), std('#999', { metalness: 0.8, roughness: 0.3 }), 0, 0.42, 0);
  },
  plant(g) {
    part(g, cy(0.21, 0.15, 0.36, 22), std('#b5562f', { roughness: 0.85 }), 0, 0.18, 0);
    part(g, cy(0.19, 0.19, 0.02, 20), std('#3b2a1c', { roughness: 1 }), 0, 0.35, 0);
    part(g, cy(0.02, 0.025, 0.35, 8), std('#5b3d22'), 0, 0.5, 0);
    const leaf = std('#3f8a3a', { roughness: 0.75, flatShading: true });
    const leaf2 = std('#58a845', { roughness: 0.75, flatShading: true });
    [[0, 0.78, 0, 0.2], [0.11, 0.7, 0.05, 0.14], [-0.1, 0.72, -0.06, 0.15], [0.03, 0.9, -0.08, 0.13], [-0.05, 0.92, 0.08, 0.12]].forEach(([x, y, z, rad], i) => {
      part(g, new THREE.IcosahedronGeometry(rad, 1), i % 2 ? leaf2 : leaf, x, y, z);
    });
  },
  trash(g) {
    const steel = std('#9ea4aa', { metalness: 0.75, roughness: 0.35 });
    part(g, cy(0.26, 0.23, 0.82, 26), steel, 0, 0.41, 0);
    for (const y of [0.2, 0.45, 0.7]) part(g, new THREE.TorusGeometry(0.255, 0.008, 6, 26), steel, 0, y, 0, Math.PI / 2);
    part(g, cy(0.275, 0.275, 0.05, 26), steel, 0, 0.845, 0);
    part(g, new THREE.TorusGeometry(0.05, 0.012, 6, 14, Math.PI), std('#666', { metalness: 0.8, roughness: 0.3 }), 0, 0.87, 0);
  },
  cardbox(g) {
    const m = texd('cardboard');
    part(g, bx(0.7, 0.55, 0.6), m, 0, 0.275, 0);
  },
  tire(g) {
    part(g, new THREE.TorusGeometry(0.27, 0.105, 14, 30), std('#1c1c1c', { roughness: 0.9 }), 0, 0.14, 0, Math.PI / 2);
    part(g, cy(0.17, 0.17, 0.16, 20), std('#8b8f94', { metalness: 0.8, roughness: 0.3 }), 0, 0.14, 0);
  },
  chair(g) {
    const wood = std('#8a5a32', { roughness: 0.55 });
    part(g, bx(0.48, 0.05, 0.5), wood, 0, 0.46, 0);
    for (const [x, z] of [[-0.21, -0.22], [0.21, -0.22], [-0.21, 0.22], [0.21, 0.22]]) part(g, cy(0.02, 0.018, 0.45, 8), wood, x, 0.225, z);
    for (const x of [-0.21, 0.21]) part(g, cy(0.02, 0.02, 0.48, 8), wood, x, 0.71, 0.23);
    part(g, bx(0.46, 0.18, 0.03), wood, 0, 0.82, 0.24);
    part(g, bx(0.46, 0.05, 0.03), wood, 0, 0.6, 0.24);
  },
  crate(g) {
    part(g, bx(0.9, 0.9, 0.9), texd('crate'), 0, 0.45, 0);
  },
  barrel(g) {
    const red = std('#a8322a', { metalness: 0.55, roughness: 0.45 });
    part(g, cy(0.31, 0.31, 0.98, 28), red, 0, 0.49, 0);
    const rim = std('#7a241e', { metalness: 0.6, roughness: 0.4 });
    for (const y of [0.02, 0.33, 0.66, 0.97]) part(g, new THREE.TorusGeometry(0.315, 0.016, 6, 28), rim, 0, y, 0, Math.PI / 2);
    part(g, cy(0.04, 0.04, 0.02, 10), std('#d8d8d8', { metalness: 0.8, roughness: 0.3 }), 0.15, 0.99, 0);
  },
  lamp(g) {
    const brass = std('#b08d57', { metalness: 0.8, roughness: 0.3 });
    part(g, cy(0.17, 0.19, 0.04, 22), brass, 0, 0.02, 0);
    part(g, cy(0.018, 0.018, 1.38, 10), brass, 0, 0.72, 0);
    part(g, cy(0.12, 0.22, 0.3, 24, true), std('#f2e6c8', { roughness: 0.8, side: THREE.DoubleSide, emissive: '#ffcf7a', emissiveIntensity: 0.35 }), 0, 1.53, 0);
    part(g, new THREE.SphereGeometry(0.05, 10, 8), std('#fff6d8', { emissive: '#ffe2a0', emissiveIntensity: 1.5 }), 0, 1.45, 0);
  },
  tv(g) {
    const black = std('#151515', { roughness: 0.4, metalness: 0.3 });
    part(g, bx(0.42, 0.025, 0.3), black, 0, 0.0125, 0);
    part(g, bx(0.06, 0.16, 0.04), black, 0, 0.1, 0.02);
    part(g, bx(1.1, 0.66, 0.06), black, 0, 0.51, 0);
    part(g, new THREE.PlaneGeometry(1.04, 0.6), std('#0f1d2e', { roughness: 0.08, metalness: 0.4, emissive: '#11263d', emissiveIntensity: 0.6 }), 0, 0.51, -0.031, 0, Math.PI);
  },
  armchair(g) {
    const fabric = mat('fabric:green', () => new THREE.MeshStandardMaterial({ map: texture('fabric'), color: '#4e7a52', roughness: 0.95 }));
    part(g, bx(0.95, 0.32, 0.88), fabric, 0, 0.22, 0);
    part(g, bx(0.66, 0.14, 0.66), fabric, 0, 0.45, -0.07);
    part(g, bx(0.95, 0.56, 0.2), fabric, 0, 0.66, 0.34);
    for (const x of [-0.4, 0.4]) part(g, bx(0.15, 0.3, 0.88), fabric, x, 0.53, 0);
    for (const [x, z] of [[-0.4, -0.38], [0.4, -0.38], [-0.4, 0.38], [0.4, 0.38]]) part(g, cy(0.03, 0.025, 0.06, 8), std('#3a2616'), x, 0.03, z);
  },
  washer(g) {
    part(g, bx(0.65, 0.88, 0.65), std('#eef0f2', { roughness: 0.3, metalness: 0.1 }), 0, 0.44, 0);
    part(g, bx(0.65, 0.12, 0.02), std('#cfd4d8', { roughness: 0.3 }), 0, 0.8, -0.33);
    part(g, new THREE.TorusGeometry(0.19, 0.03, 10, 30), std('#b8bec4', { metalness: 0.7, roughness: 0.25 }), 0, 0.42, -0.33);
    part(g, new THREE.CircleGeometry(0.17, 30), std('#3d5a73', { roughness: 0.05, metalness: 0.5, transparent: true, opacity: 0.85 }), 0, 0.42, -0.332, 0, Math.PI);
    part(g, cy(0.03, 0.03, 0.03, 12), std('#555'), 0.2, 0.8, -0.345, Math.PI / 2);
  },
  fridge(g) {
    const steel = std('#d5d9dc', { metalness: 0.6, roughness: 0.28 });
    part(g, bx(0.75, 1.82, 0.72), steel, 0, 0.92, 0.015);
    part(g, bx(0.76, 0.015, 0.02), std('#777'), 0, 1.25, -0.35);
    const handle = std('#8f969b', { metalness: 0.9, roughness: 0.2 });
    part(g, cy(0.015, 0.015, 0.28, 8), handle, 0.3, 1.45, -0.37);
    part(g, cy(0.015, 0.015, 0.4, 8), handle, 0.3, 0.9, -0.37);
  },
  bookshelf(g) {
    const wood = std('#6e4526', { roughness: 0.6 });
    part(g, bx(0.04, 1.9, 0.4), wood, -0.48, 0.95, 0);
    part(g, bx(0.04, 1.9, 0.4), wood, 0.48, 0.95, 0);
    part(g, bx(1.0, 1.9, 0.02), wood, 0, 0.95, 0.19);
    for (const y of [0.02, 0.48, 0.94, 1.4, 1.88]) part(g, bx(0.96, 0.04, 0.4), wood, 0, y, 0);
    const cols = ['#8e2c2c', '#2c5a8e', '#2f7a43', '#c99a2e', '#5b3c7a', '#d9d2c2', '#3d3d3d'];
    const r = rng(42);
    for (const base of [0.04, 0.5, 0.96, 1.42]) {
      let x = -0.44;
      while (x < 0.4) {
        const w = 0.03 + r() * 0.04;
        const h = 0.26 + r() * 0.14;
        part(g, bx(w, h, 0.28), std(cols[Math.floor(r() * cols.length)], { roughness: 0.6 }), x + w / 2, base + h / 2, 0.02);
        x += w + 0.004;
      }
    }
  },
  car(g) {
    const paint = std('#2e5e9e', { metalness: 0.6, roughness: 0.3 });
    const glass = std('#1b2a38', { metalness: 0.4, roughness: 0.05 });
    part(g, bx(1.9, 0.6, 4.4), paint, 0, 0.55, 0);
    part(g, bx(1.7, 0.55, 2.2), paint, 0, 1.12, 0.25);
    part(g, bx(1.72, 0.45, 2.0), glass, 0, 1.12, 0.25);
    const tyre = std('#151515', { roughness: 0.9 });
    for (const [x, z] of [[-0.9, -1.35], [0.9, -1.35], [-0.9, 1.35], [0.9, 1.35]]) {
      part(g, cy(0.34, 0.34, 0.24, 18), tyre, x, 0.34, z, 0, 0, Math.PI / 2);
      part(g, cy(0.2, 0.2, 0.26, 12), std('#b8bcc0', { metalness: 0.8, roughness: 0.3 }), x, 0.34, z, 0, 0, Math.PI / 2);
    }
    for (const x of [-0.65, 0.65]) {
      part(g, bx(0.35, 0.12, 0.02), std('#fff8d8', { emissive: '#fff2b0', emissiveIntensity: 0.6 }), x, 0.65, -2.205);
      part(g, bx(0.35, 0.1, 0.02), std('#c81e1e', { emissive: '#7a0000', emissiveIntensity: 0.5 }), x, 0.68, 2.205);
    }
  },
  sofa(g) {
    const fabric = mat('fabric:grey', () => new THREE.MeshStandardMaterial({ map: texture('fabric'), color: '#7d8590', roughness: 0.95 }));
    part(g, bx(2.8, 0.32, 1.0), fabric, 0, 0.22, 0);
    for (const x of [-1.0, -0.33, 0.33, 1.0]) part(g, bx(0.64, 0.15, 0.72), fabric, x, 0.45, -0.08);
    part(g, bx(2.8, 0.55, 0.24), fabric, 0, 0.66, 0.38);
    for (const x of [-1.0, -0.33, 0.33, 1.0]) part(g, bx(0.62, 0.38, 0.1), fabric, x, 0.7, 0.22);
    for (const x of [-1.3, 1.3]) part(g, bx(0.2, 0.34, 1.0), fabric, x, 0.52, 0);
    for (const [x, z] of [[-1.3, -0.42], [1.3, -0.42], [-1.3, 0.42], [1.3, 0.42]]) part(g, cy(0.03, 0.025, 0.06, 8), std('#2a2a2a'), x, 0.03, z);
  },
  toolbox(g) {
    const red = std('#c0392b', { metalness: 0.5, roughness: 0.35 });
    part(g, bx(0.5, 0.22, 0.24), red, 0, 0.11, 0);
    part(g, bx(0.5, 0.04, 0.24), std('#922b21', { metalness: 0.5, roughness: 0.35 }), 0, 0.235, 0);
    part(g, bx(0.3, 0.025, 0.03), std('#222', { metalness: 0.6 }), 0, 0.27, 0);
    for (const x of [-0.15, 0.15]) part(g, bx(0.02, 0.03, 0.03), std('#222'), x, 0.255, 0);
  },
  gascan(g) {
    const red = std('#d62f2f', { roughness: 0.4 });
    part(g, bx(0.26, 0.3, 0.16), red, -0.02, 0.15, 0);
    part(g, bx(0.16, 0.03, 0.04), std('#222'), -0.04, 0.32, 0);
    part(g, cy(0.015, 0.025, 0.12, 8), std('#e6c229'), 0.12, 0.3, 0, 0, 0, -0.6);
  },
  microwave(g) {
    part(g, bx(0.5, 0.3, 0.38), std('#e9eaec', { roughness: 0.4, metalness: 0.2 }), 0, 0.15, 0);
    part(g, bx(0.32, 0.22, 0.01), std('#1c2329', { roughness: 0.05, metalness: 0.4 }), -0.06, 0.15, -0.191);
    part(g, bx(0.1, 0.22, 0.01), std('#30363c', { roughness: 0.3 }), 0.19, 0.15, -0.191);
    part(g, bx(0.06, 0.03, 0.005), std('#2ecc71', { emissive: '#2ecc71', emissiveIntensity: 0.8 }), 0.19, 0.23, -0.197);
  },
  teddy(g) {
    const fur = std('#a0703c', { roughness: 1 });
    const light = std('#d9b48a', { roughness: 1 });
    const body = part(g, new THREE.SphereGeometry(0.11, 14, 10), fur, 0, 0.13, 0.02);
    body.scale.set(1, 1.1, 0.9);
    part(g, new THREE.SphereGeometry(0.085, 14, 10), fur, 0, 0.31, 0);
    for (const x of [-0.065, 0.065]) part(g, new THREE.SphereGeometry(0.03, 8, 6), fur, x, 0.38, 0);
    part(g, new THREE.SphereGeometry(0.035, 10, 8), light, 0, 0.29, -0.07);
    for (const x of [-0.03, 0.03]) part(g, new THREE.SphereGeometry(0.011, 6, 5), std('#111'), x, 0.33, -0.075);
    for (const x of [-0.12, 0.12]) part(g, new THREE.CapsuleGeometry(0.035, 0.07, 4, 8), fur, x, 0.17, -0.02, 0.3, 0, x * 4);
    for (const x of [-0.06, 0.06]) part(g, new THREE.CapsuleGeometry(0.04, 0.06, 4, 8), fur, x, 0.04, -0.07, Math.PI / 2);
  },
  globe(g) {
    const brass = std('#b08d57', { metalness: 0.8, roughness: 0.3 });
    part(g, cy(0.12, 0.14, 0.03, 18), std('#4a3220', { roughness: 0.5 }), 0, 0.015, 0);
    part(g, cy(0.015, 0.015, 0.14, 8), brass, 0, 0.1, 0);
    part(g, new THREE.TorusGeometry(0.17, 0.008, 6, 24, Math.PI * 1.2), brass, 0, 0.34, 0, 0, Math.PI / 2, -0.4);
    const map = mat('globe', () => new THREE.MeshStandardMaterial({ roughness: 0.5, map: canvasTex(128, (c, sz) => {
      c.fillStyle = '#2f6fb5'; c.fillRect(0, 0, sz, sz);
      const r = rng(77); c.fillStyle = '#4f9a4a';
      for (let i = 0; i < 14; i++) { c.beginPath(); c.ellipse(r() * sz, 20 + r() * (sz - 40), 6 + r() * 14, 5 + r() * 12, r() * 3, 0, Math.PI * 2); c.fill(); }
    }) }));
    part(g, new THREE.SphereGeometry(0.15, 20, 14), map, 0, 0.34, 0, 0.4, 0, 0.3);
  },
  gnome(g) {
    part(g, cy(0.05, 0.11, 0.2, 14), std('#2c5a8e', { roughness: 0.6 }), 0, 0.1, 0);
    part(g, new THREE.SphereGeometry(0.06, 12, 10), std('#e8b896'), 0, 0.25, 0);
    part(g, new THREE.ConeGeometry(0.06, 0.13, 12), std('#f4f4f0', { roughness: 0.9 }), 0, 0.2, -0.04, Math.PI);
    part(g, new THREE.ConeGeometry(0.07, 0.18, 14), std('#c0392b', { roughness: 0.6 }), 0, 0.36, 0, -0.15);
    part(g, new THREE.SphereGeometry(0.015, 6, 5), std('#e88'), 0, 0.25, -0.06);
  },
  hydrant(g) {
    const red = std('#c8241d', { roughness: 0.45, metalness: 0.3 });
    part(g, cy(0.15, 0.17, 0.06, 16), red, 0, 0.03, 0);
    part(g, cy(0.12, 0.12, 0.5, 16), red, 0, 0.3, 0);
    part(g, new THREE.SphereGeometry(0.12, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), red, 0, 0.55, 0);
    part(g, cy(0.025, 0.025, 0.05, 8), red, 0, 0.68, 0);
    for (const x of [-0.15, 0.15]) part(g, cy(0.045, 0.045, 0.08, 12), red, x, 0.38, 0, 0, 0, Math.PI / 2);
    part(g, cy(0.055, 0.055, 0.07, 12), red, 0, 0.36, -0.14, Math.PI / 2);
  },
  laundry(g) {
    const wicker = std('#c9a66b', { roughness: 0.9, side: THREE.DoubleSide });
    part(g, bx(0.5, 0.02, 0.38), wicker, 0, 0.01, 0);
    part(g, bx(0.5, 0.42, 0.02), wicker, 0, 0.21, -0.18);
    part(g, bx(0.5, 0.42, 0.02), wicker, 0, 0.21, 0.18);
    part(g, bx(0.02, 0.42, 0.36), wicker, -0.24, 0.21, 0);
    part(g, bx(0.02, 0.42, 0.36), wicker, 0.24, 0.21, 0);
    for (const [x, z, c] of [[-0.1, 0, '#3d6fa8'], [0.1, -0.05, '#e9e4da'], [0.02, 0.08, '#c0392b']]) {
      const lump = part(g, new THREE.SphereGeometry(0.13, 10, 8), std(c, { roughness: 1 }), x, 0.42, z);
      lump.scale.set(1, 0.5, 0.8);
    }
  },
  stool(g) {
    const metal = std('#2b2b2b', { metalness: 0.7, roughness: 0.35 });
    part(g, cy(0.19, 0.19, 0.06, 20), std('#8a5a32', { roughness: 0.5 }), 0, 0.72, 0);
    for (const a of [0.8, 2.37, 3.94, 5.5]) part(g, cy(0.014, 0.014, 0.72, 6), metal, Math.cos(a) * 0.15, 0.35, Math.sin(a) * 0.15, Math.sin(a) * 0.12, 0, -Math.cos(a) * 0.12);
    part(g, new THREE.TorusGeometry(0.15, 0.01, 6, 20), metal, 0, 0.25, 0, Math.PI / 2);
  },
  guitar(g) {
    const wood = std('#c7843a', { roughness: 0.35 });
    const b1 = part(g, new THREE.SphereGeometry(0.19, 18, 12), wood, 0, 0.2, 0);
    b1.scale.set(1, 1, 0.3);
    const b2 = part(g, new THREE.SphereGeometry(0.14, 18, 12), wood, 0, 0.43, 0);
    b2.scale.set(1, 1, 0.3);
    part(g, new THREE.CircleGeometry(0.045, 16), std('#1a1208'), 0, 0.36, -0.058, 0, Math.PI);
    part(g, bx(0.05, 0.4, 0.03), std('#3d2412', { roughness: 0.5 }), 0, 0.72, 0);
    part(g, bx(0.08, 0.12, 0.03), std('#3d2412'), 0, 0.96, 0);
  },
  beanbag(g) {
    const bag = part(g, new THREE.SphereGeometry(0.44, 20, 14), std('#d35454', { roughness: 0.85 }), 0, 0.3, 0);
    bag.scale.set(0.97, 0.72, 0.97);
    const dent = part(g, new THREE.SphereGeometry(0.22, 14, 10), std('#b84646', { roughness: 0.85 }), 0, 0.5, 0.05);
    dent.scale.set(1, 0.4, 1);
  },
  speaker(g) {
    part(g, bx(0.32, 0.93, 0.32), std('#1c1c1f', { roughness: 0.5 }), 0, 0.465, 0);
    for (const [y, r] of [[0.75, 0.06], [0.45, 0.12], [0.18, 0.1]]) {
      part(g, new THREE.CircleGeometry(r, 20), std('#3a3a40', { roughness: 0.3 }), 0, y, -0.161, 0, Math.PI);
      part(g, new THREE.CircleGeometry(r * 0.35, 12), std('#55555c', { metalness: 0.5, roughness: 0.3 }), 0, y, -0.163, 0, Math.PI);
    }
  },
  bin(g) {
    const green = std('#2e6b3a', { roughness: 0.6 });
    part(g, bx(0.58, 0.92, 0.66), green, 0, 0.5, 0.02);
    part(g, bx(0.6, 0.05, 0.72), std('#24552e', { roughness: 0.6 }), 0, 0.985, 0);
    part(g, cy(0.02, 0.02, 0.5, 8), std('#222'), 0, 0.95, 0.36, 0, 0, Math.PI / 2);
    for (const x of [-0.26, 0.26]) part(g, cy(0.09, 0.09, 0.05, 14), std('#151515', { roughness: 0.9 }), x, 0.09, 0.3, 0, 0, Math.PI / 2);
  },
  birdbath(g) {
    const stone = std('#a9a49a', { roughness: 0.95 });
    part(g, cy(0.2, 0.24, 0.08, 18), stone, 0, 0.04, 0);
    part(g, cy(0.07, 0.11, 0.62, 14), stone, 0, 0.39, 0);
    part(g, cy(0.3, 0.12, 0.14, 24), stone, 0, 0.78, 0);
    part(g, cy(0.27, 0.27, 0.01, 24), std('#8fc4e8', { roughness: 0.05, metalness: 0.3 }), 0, 0.84, 0);
    const bird = part(g, new THREE.SphereGeometry(0.05, 10, 8), std('#6b4a2a'), 0.22, 0.89, 0);
    bird.scale.set(1.3, 0.9, 0.9);
  },
  bike(g) {
    const frame = std('#d64545', { metalness: 0.5, roughness: 0.35 });
    const tyre = std('#151515', { roughness: 0.9 });
    for (const z of [-0.55, 0.55]) {
      part(g, new THREE.TorusGeometry(0.31, 0.025, 8, 28), tyre, 0, 0.34, z, 0, Math.PI / 2);
      part(g, cy(0.03, 0.03, 0.06, 10), std('#999', { metalness: 0.8 }), 0, 0.34, z, 0, 0, Math.PI / 2);
    }
    part(g, cy(0.02, 0.02, 0.62, 8), frame, 0, 0.6, 0, Math.PI / 2 - 0.15);
    part(g, cy(0.02, 0.02, 0.5, 8), frame, 0, 0.45, 0.25, 0.9);
    part(g, cy(0.02, 0.02, 0.55, 8), frame, 0, 0.47, -0.3, -0.55);
    part(g, cy(0.02, 0.02, 0.45, 8), frame, 0, 0.55, 0.33, -0.5);
    part(g, bx(0.12, 0.04, 0.22), std('#222'), 0, 0.84, 0.25);
    part(g, cy(0.015, 0.015, 0.5, 8), std('#333', { metalness: 0.6 }), 0, 0.92, -0.45, 0, 0, Math.PI / 2);
    part(g, cy(0.015, 0.015, 0.35, 8), std('#333', { metalness: 0.6 }), 0, 0.76, -0.5, 0.35);
  },
  clock(g) {
    const wood = std('#5a3720', { roughness: 0.45 });
    part(g, bx(0.55, 0.12, 0.35), wood, 0, 0.06, 0);
    part(g, bx(0.42, 1.3, 0.3), wood, 0, 0.77, 0);
    part(g, bx(0.52, 0.55, 0.33), wood, 0, 1.68, 0);
    part(g, bx(0.55, 0.05, 0.35), wood, 0, 1.975, 0);
    part(g, new THREE.CircleGeometry(0.17, 24), std('#f3ead6', { roughness: 0.6 }), 0, 1.68, -0.166, 0, Math.PI);
    part(g, bx(0.01, 0.12, 0.005), std('#111'), 0, 1.72, -0.17);
    part(g, bx(0.08, 0.01, 0.005), std('#111'), 0.03, 1.68, -0.17);
    part(g, bx(0.26, 0.9, 0.01), std('#2a3a44', { roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.7 }), 0, 0.8, -0.151);
    part(g, cy(0.07, 0.07, 0.015, 16), std('#d4b06a', { metalness: 0.9, roughness: 0.2 }), 0, 0.55, -0.12, Math.PI / 2);
  },
  piano(g) {
    const black = std('#141414', { roughness: 0.2, metalness: 0.2 });
    part(g, bx(1.5, 1.25, 0.32), black, 0, 0.67, 0.14);
    part(g, bx(1.5, 0.08, 0.3), black, 0, 0.72, -0.15);
    part(g, bx(1.4, 0.03, 0.16), std('#fafafa', { roughness: 0.3 }), 0, 0.775, -0.2);
    for (let i = 0; i < 20; i++) if (i % 7 !== 2 && i % 7 !== 6) part(g, bx(0.035, 0.03, 0.09), black, -0.66 + i * 0.07, 0.8, -0.16);
    for (const x of [-0.7, 0.7]) part(g, bx(0.08, 0.72, 0.08), black, x, 0.36, -0.22);
    part(g, bx(0.6, 0.25, 0.02), std('#f3ead6'), 0, 1.1, -0.03, -0.25);
  },
  doghouse(g) {
    const wood = std('#b5763a', { roughness: 0.7 });
    part(g, bx(1.0, 0.65, 1.2), wood, 0, 0.325, 0);
    const roofM = std('#7a2e24', { roughness: 0.8 });
    for (const side of [-1, 1]) part(g, bx(0.62, 0.05, 1.28), roofM, side * 0.25, 0.83, 0, 0, 0, -side * 0.72);
    part(g, new THREE.CircleGeometry(0.2, 16, 0, Math.PI), std('#1a1208'), 0, 0.25, -0.602, 0, Math.PI);
    part(g, bx(0.4, 0.25, 0.005), std('#1a1208'), 0, 0.125, -0.602);
    part(g, bx(0.3, 0.08, 0.01), std('#f3ead6'), 0, 0.55, -0.606);
  },
  bunny(g) {
    g.add(makeBunny(0));
  },
  couch(g) {
    const fabric = mat('fabric:red', () => new THREE.MeshStandardMaterial({ map: texture('fabric'), color: '#8a3240', roughness: 0.95 }));
    part(g, bx(2.0, 0.3, 0.9), fabric, 0, 0.21, 0);
    for (const x of [-0.6, 0, 0.6]) part(g, bx(0.58, 0.14, 0.66), fabric, x, 0.43, -0.08);
    part(g, bx(2.0, 0.52, 0.22), fabric, 0, 0.62, 0.34);
    for (const x of [-0.6, 0, 0.6]) part(g, bx(0.56, 0.36, 0.1), fabric, x, 0.66, 0.2);
    for (const x of [-0.92, 0.92]) part(g, bx(0.16, 0.3, 0.9), fabric, x, 0.5, 0);
    for (const [x, z] of [[-0.9, -0.38], [0.9, -0.38], [-0.9, 0.38], [0.9, 0.38]]) part(g, cy(0.03, 0.025, 0.06, 8), std('#3a2616'), x, 0.03, z);
  }
};

const TEMPLATES = {};
/** A new model of a prop (shares geometry and materials with every other copy). */
export function makeProp(id) {
  if (!TEMPLATES[id]) {
    const g = new THREE.Group();
    (BUILD[id] || BUILD.crate)(g);
    TEMPLATES[id] = g;
  }
  const copy = TEMPLATES[id].clone();
  copy.userData.prop = id;
  return copy;
}

// ---------- fixtures: furniture and outdoor things that aren't props ----------

const POSTER_ART = [
  (g, s) => { // space
    const grd = g.createLinearGradient(0, 0, 0, s); grd.addColorStop(0, '#0b0d2e'); grd.addColorStop(1, '#3b1f6b');
    g.fillStyle = grd; g.fillRect(0, 0, s, s * 1.4);
    const r = rng(5); for (let i = 0; i < 120; i++) { g.fillStyle = '#fff'; g.fillRect(r() * s, r() * s * 1.4, 1.5, 1.5); }
    g.fillStyle = '#e8a04a'; g.beginPath(); g.arc(s * 0.6, s * 0.55, s * 0.22, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#f4d7a4'; g.lineWidth = 6; g.beginPath(); g.ellipse(s * 0.6, s * 0.55, s * 0.36, s * 0.08, -0.3, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#fff'; g.font = '900 34px system-ui'; g.textAlign = 'center'; g.fillText('EXPLORE', s / 2, s * 1.22);
  },
  (g, s) => { // band-style poster
    g.fillStyle = '#f7d046'; g.fillRect(0, 0, s, s * 1.4);
    g.fillStyle = '#111'; g.beginPath(); g.arc(s / 2, s * 0.55, s * 0.32, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#e63946'; g.beginPath(); g.arc(s / 2, s * 0.55, s * 0.1, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#111'; g.font = '900 36px system-ui'; g.textAlign = 'center'; g.fillText('THE PROPS', s / 2, s * 1.1); g.font = '700 20px system-ui'; g.fillText('LIVE TONIGHT', s / 2, s * 1.25);
  },
  (g, s) => { // mountains
    const grd = g.createLinearGradient(0, 0, 0, s); grd.addColorStop(0, '#ff9a6b'); grd.addColorStop(1, '#ffd9a0');
    g.fillStyle = grd; g.fillRect(0, 0, s, s * 1.4);
    g.fillStyle = '#3d405b'; g.beginPath(); g.moveTo(0, s); g.lineTo(s * 0.35, s * 0.45); g.lineTo(s * 0.6, s * 0.8); g.lineTo(s * 0.8, s * 0.55); g.lineTo(s, s); g.fill();
    g.fillStyle = '#2a2c45'; g.fillRect(0, s, s, s * 0.4);
    g.fillStyle = '#fff'; g.font = '800 26px system-ui'; g.textAlign = 'center'; g.fillText('ADVENTURE', s / 2, s * 1.25);
  },
  (g, s) => { // framed landscape painting
    g.fillStyle = '#6b4a2a'; g.fillRect(0, 0, s, s * 1.4);
    g.fillStyle = '#8fc4e8'; g.fillRect(16, 16, s - 32, s * 0.7);
    g.fillStyle = '#5b9a4a'; g.fillRect(16, s * 0.55, s - 32, s * 1.4 - 32 - s * 0.55);
    g.fillStyle = '#f5e7a1'; g.beginPath(); g.arc(s * 0.72, s * 0.3, s * 0.1, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#2f6b2f'; for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(40 + i * 45, s * 0.6, 26, 0, Math.PI * 2); g.fill(); }
  },
  (g, s) => { // cat
    g.fillStyle = '#7ec8c4'; g.fillRect(0, 0, s, s * 1.4);
    g.fillStyle = '#333'; g.beginPath(); g.arc(s / 2, s * 0.6, s * 0.25, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.moveTo(s * 0.3, s * 0.45); g.lineTo(s * 0.33, s * 0.22); g.lineTo(s * 0.45, s * 0.38); g.fill();
    g.beginPath(); g.moveTo(s * 0.7, s * 0.45); g.lineTo(s * 0.67, s * 0.22); g.lineTo(s * 0.55, s * 0.38); g.fill();
    g.fillStyle = '#ffe066'; g.beginPath(); g.arc(s * 0.42, s * 0.58, 9, 0, Math.PI * 2); g.arc(s * 0.58, s * 0.58, 9, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.font = '900 30px system-ui'; g.textAlign = 'center'; g.fillText('HANG IN', s / 2, s * 1.05); g.fillText('THERE', s / 2, s * 1.25);
  },
  (g, s) => { // abstract
    g.fillStyle = '#f1faee'; g.fillRect(0, 0, s, s * 1.4);
    const cols = ['#e63946', '#457b9d', '#1d3557', '#f4a261']; const r = rng(9);
    for (let i = 0; i < 9; i++) { g.fillStyle = cols[i % 4]; g.globalAlpha = 0.85; g.fillRect(r() * s * 0.7, r() * s * 1.2, 30 + r() * 80, 30 + r() * 80); }
    g.globalAlpha = 1;
  }
];
POSTER_ART.push(
  (g, s) => { // framed still life: a vase of flowers
    g.fillStyle = '#c9a24a'; g.fillRect(0, 0, s, s * 1.4);
    g.fillStyle = '#2b2a35'; g.fillRect(16, 16, s - 32, s * 1.4 - 32);
    g.fillStyle = '#3d6fa8'; g.beginPath(); g.ellipse(s / 2, s * 1.0, s * 0.16, s * 0.2, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#3f7d34'; g.lineWidth = 4;
    const cols = ['#e63946', '#f4d35e', '#f78fb3', '#ffffff', '#ee6c4d']; const r = rng(17);
    for (let i = 0; i < 7; i++) {
      const x = s * (0.25 + r() * 0.5); const y = s * (0.35 + r() * 0.3);
      g.beginPath(); g.moveTo(s / 2, s * 0.85); g.lineTo(x, y); g.stroke();
      g.fillStyle = cols[i % cols.length]; g.beginPath(); g.arc(x, y, 14 + r() * 8, 0, Math.PI * 2); g.fill();
    }
    g.fillStyle = '#6b4a2a'; g.fillRect(16, s * 1.18, s - 32, s * 1.4 - 32 - s * 1.18);
  },
  (g, s) => { // framed portrait
    g.fillStyle = '#7a5230'; g.fillRect(0, 0, s, s * 1.4);
    const grd = g.createLinearGradient(0, 0, 0, s * 1.4); grd.addColorStop(0, '#5d6b4e'); grd.addColorStop(1, '#2c3326');
    g.fillStyle = grd; g.fillRect(18, 18, s - 36, s * 1.4 - 36);
    g.fillStyle = '#1e1e24'; g.beginPath(); g.ellipse(s / 2, s * 1.2, s * 0.32, s * 0.3, 0, Math.PI, 0); g.fill();
    g.fillStyle = '#e0b38f'; g.beginPath(); g.ellipse(s / 2, s * 0.62, s * 0.16, s * 0.2, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#3b2616'; g.beginPath(); g.ellipse(s / 2, s * 0.5, s * 0.18, s * 0.12, 0, Math.PI, 0); g.fill();
  }
);
const POSTER_TEX = [];
function posterTex(i) {
  if (!POSTER_TEX[i]) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 358;
    POSTER_ART[i % POSTER_ART.length](c.getContext('2d'), 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    POSTER_TEX[i] = t;
  }
  return POSTER_TEX[i];
}

let toolTex = null;
function toolWallTex() {
  if (toolTex) return toolTex;
  toolTex = canvasTex(256, (g, s) => {
    g.fillStyle = '#b08a5a'; g.fillRect(0, 0, s, s);
    g.fillStyle = 'rgba(60,40,20,0.6)'; for (let i = 8; i < s; i += 16) for (let j = 8; j < s; j += 16) g.fillRect(i, j, 3, 3);
    // hammer, wrench, saw, screwdrivers
    g.fillStyle = '#6b4424'; g.fillRect(30, 60, 10, 120); g.fillStyle = '#555'; g.fillRect(14, 50, 42, 20);
    g.strokeStyle = '#9aa0a6'; g.lineWidth = 12; g.beginPath(); g.moveTo(90, 50); g.lineTo(90, 190); g.stroke();
    g.beginPath(); g.arc(90, 45, 14, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#c0c6cc'; g.beginPath(); g.moveTo(130, 60); g.lineTo(200, 70); g.lineTo(200, 120); g.lineTo(130, 90); g.fill();
    g.fillStyle = '#c0392b'; g.fillRect(200, 62, 30, 60);
    for (let i = 0; i < 4; i++) { g.fillStyle = ['#e67e22', '#2980b9', '#27ae60', '#f1c40f'][i]; g.fillRect(130 + i * 28, 150, 14, 40); g.fillStyle = '#aaa'; g.fillRect(135 + i * 28, 190, 4, 40); }
  });
  toolTex.wrapS = toolTex.wrapT = THREE.ClampToEdgeWrapping;
  return toolTex;
}

const FIX = {
  bed(g, v) {
    const wood = std('#7a5634', { roughness: 0.6 });
    const duvet = std(['#4c6ea8', '#a84c6e'][v % 2], { roughness: 0.95 });
    part(g, bx(1.6, 0.25, 2.1), wood, 0, 0.125, 0);
    part(g, bx(1.52, 0.22, 2.0), std('#f3f0e8', { roughness: 0.9 }), 0, 0.36, 0);
    part(g, bx(1.56, 0.08, 1.45), duvet, 0, 0.5, -0.3);
    for (const x of [-0.38, 0.38]) part(g, bx(0.62, 0.12, 0.4), std('#ffffff', { roughness: 0.9 }), x, 0.52, 0.72);
    part(g, bx(1.6, 0.6, 0.08), wood, 0, 0.75, 1.01);
  },
  desk(g) {
    const wood = std('#b88a5a', { roughness: 0.5 });
    part(g, bx(1.3, 0.04, 0.65), wood, 0, 0.74, 0);
    part(g, bx(0.04, 0.72, 0.6), wood, -0.62, 0.36, 0);
    part(g, bx(0.42, 0.72, 0.6), wood, 0.42, 0.36, 0);
    for (const y of [0.18, 0.42, 0.62]) part(g, bx(0.38, 0.17, 0.02), std('#a47a4c'), 0.42, y, -0.305);
    part(g, bx(0.34, 0.015, 0.24), std('#2b2b2b', { metalness: 0.5, roughness: 0.3 }), -0.35, 0.77, -0.05);
  },
  dresser(g) {
    const wood = std('#6e4a2c', { roughness: 0.55 });
    part(g, bx(1.1, 1.0, 0.5), wood, 0, 0.5, 0);
    const front = std('#87603b', { roughness: 0.5 });
    const knob = std('#d4b06a', { metalness: 0.8, roughness: 0.3 });
    for (const y of [0.2, 0.5, 0.8]) {
      part(g, bx(1.0, 0.26, 0.02), front, 0, y, -0.255);
      for (const x of [-0.25, 0.25]) part(g, new THREE.SphereGeometry(0.025, 8, 6), knob, x, y, -0.275);
    }
  },
  wardrobe(g) {
    const wood = std('#5e3f25', { roughness: 0.55 });
    part(g, bx(1.2, 2.0, 0.6), wood, 0, 1.0, 0);
    part(g, bx(0.01, 1.9, 0.02), std('#2a1a0e'), 0, 1.0, -0.305);
    for (const x of [-0.06, 0.06]) part(g, cy(0.012, 0.012, 0.25, 8), std('#c9a96a', { metalness: 0.8, roughness: 0.3 }), x, 1.05, -0.32);
  },
  coffeeTable(g) {
    const wood = std('#5a3a22', { roughness: 0.4 });
    part(g, bx(1.1, 0.05, 0.6), wood, 0, 0.395, 0);
    part(g, bx(1.0, 0.03, 0.5), wood, 0, 0.12, 0);
    for (const [x, z] of [[-0.5, -0.25], [0.5, -0.25], [-0.5, 0.25], [0.5, 0.25]]) part(g, bx(0.05, 0.37, 0.05), wood, x, 0.185, z);
  },
  sideTable(g) {
    const wood = std('#8a6440', { roughness: 0.5 });
    part(g, bx(0.5, 0.04, 0.5), wood, 0, 0.53, 0);
    part(g, bx(0.46, 0.14, 0.46), wood, 0, 0.44, 0);
    for (const [x, z] of [[-0.21, -0.21], [0.21, -0.21], [-0.21, 0.21], [0.21, 0.21]]) part(g, bx(0.04, 0.4, 0.04), wood, x, 0.2, z);
  },
  tvStand(g) {
    const body = std('#2f2f33', { roughness: 0.45 });
    part(g, bx(1.6, 0.42, 0.45), body, 0, 0.29, 0);
    for (const x of [-0.4, 0.4]) part(g, bx(0.76, 0.36, 0.01), std('#3c3c42', { roughness: 0.3 }), x, 0.29, -0.226);
    for (const x of [-0.75, 0.75]) part(g, bx(0.05, 0.08, 0.4), body, x, 0.04, 0);
  },
  diningTable(g) {
    const wood = std('#8b5e34', { roughness: 0.45 });
    part(g, bx(1.8, 0.05, 1.0), wood, 0, 0.735, 0);
    for (const [x, z] of [[-0.82, -0.42], [0.82, -0.42], [-0.82, 0.42], [0.82, 0.42]]) part(g, bx(0.06, 0.71, 0.06), wood, x, 0.355, z);
  },
  bathtub(g) {
    const white = std('#f4f4f2', { roughness: 0.2 });
    part(g, bx(1.7, 0.08, 0.75), white, 0, 0.04, 0);
    part(g, bx(1.7, 0.47, 0.06), white, 0, 0.315, -0.345);
    part(g, bx(1.7, 0.47, 0.06), white, 0, 0.315, 0.345);
    part(g, bx(0.06, 0.47, 0.63), white, -0.82, 0.315, 0);
    part(g, bx(0.06, 0.47, 0.63), white, 0.82, 0.315, 0);
    part(g, bx(1.58, 0.02, 0.63), std('#9fd3e6', { roughness: 0.05, transparent: true, opacity: 0.8 }), 0, 0.38, 0);
  },
  toilet(g) {
    const white = std('#f6f6f4', { roughness: 0.2 });
    part(g, cy(0.12, 0.15, 0.38, 16), white, 0, 0.19, -0.05);
    part(g, new THREE.TorusGeometry(0.15, 0.035, 8, 18), white, 0, 0.4, -0.08, Math.PI / 2);
    part(g, bx(0.38, 0.38, 0.16), white, 0, 0.6, 0.24);
  },
  sink(g) {
    part(g, bx(0.6, 0.82, 0.45), std('#e9e4da', { roughness: 0.5 }), 0, 0.41, 0);
    part(g, bx(0.62, 0.05, 0.47), std('#d8d4cc', { roughness: 0.25 }), 0, 0.845, 0);
    part(g, cy(0.17, 0.12, 0.06, 20), std('#fbfbfa', { roughness: 0.15 }), 0, 0.85, -0.02);
    part(g, cy(0.015, 0.015, 0.16, 8), std('#c9ccd0', { metalness: 0.9, roughness: 0.2 }), 0, 0.94, 0.15);
    part(g, bx(0.55, 0.7, 0.02), std('#cfe3ee', { metalness: 0.9, roughness: 0.05 }), 0, 1.45, 0.215);
  },
  pantryShelf(g, v) {
    const wood = std('#9c7a52', { roughness: 0.6 });
    for (const x of [-0.78, 0.78]) part(g, bx(0.04, 2.0, 0.45), wood, x, 1.0, 0);
    part(g, bx(1.6, 2.0, 0.02), wood, 0, 1.0, 0.215);
    const levels = [0.04, 0.5, 0.96, 1.42, 1.9];
    for (const y of levels) part(g, bx(1.52, 0.03, 0.43), wood, 0, y, 0);
    // food: cans, cereal boxes, jars, bottles
    const r = rng(101 + v * 17);
    const colors = ['#c0392b', '#e67e22', '#f1c40f', '#27ae60', '#2980b9', '#8e44ad', '#ecf0f1', '#d35400', '#16a085', '#7f5a3c'];
    for (let li = 0; li < 4; li++) {
      const base = levels[li] + 0.015;
      let x = -0.72;
      while (x < 0.66) {
        const kind = Math.floor(r() * 4);
        const col = colors[Math.floor(r() * colors.length)];
        const z = -0.05 + (r() - 0.5) * 0.08;
        if (kind === 0) { // a few cans
          for (let k = 0; k < 2 && x < 0.66; k++, x += 0.09) {
            part(g, cy(0.04, 0.04, 0.12, 12), std(col, { metalness: 0.4, roughness: 0.4 }), x + 0.04, base + 0.06, z);
          }
        } else if (kind === 1) { // cereal / pasta box
          const w = 0.07 + r() * 0.04;
          part(g, bx(w, 0.26 + r() * 0.08, 0.18), std(col, { roughness: 0.7 }), x + w / 2, base + 0.15, z);
          x += w + 0.02;
        } else if (kind === 2) { // jar
          part(g, cy(0.05, 0.05, 0.14, 14), std(col, { roughness: 0.3, transparent: true, opacity: 0.85 }), x + 0.05, base + 0.07, z);
          part(g, cy(0.052, 0.052, 0.025, 14), std('#d4b06a', { metalness: 0.7, roughness: 0.3 }), x + 0.05, base + 0.15, z);
          x += 0.12;
        } else { // bottle
          part(g, cy(0.035, 0.035, 0.22, 10), std(col, { roughness: 0.15, transparent: true, opacity: 0.8 }), x + 0.035, base + 0.11, z);
          part(g, cy(0.012, 0.02, 0.07, 8), std(col, { roughness: 0.15 }), x + 0.035, base + 0.255, z);
          x += 0.09;
        }
      }
    }
  },
  sack(g, v) {
    const cloth = std(['#d9c9a3', '#c8b48a'][v % 2], { roughness: 1 });
    const s1 = part(g, new THREE.SphereGeometry(0.24, 14, 10), cloth, 0, 0.26, 0);
    s1.scale.set(0.95, 1.15, 0.72);
    part(g, cy(0.05, 0.09, 0.1, 10), cloth, 0, 0.56, 0);
    part(g, bx(0.2, 0.12, 0.01), std(v % 2 ? '#2c5a8e' : '#8e2c2c', { roughness: 0.8 }), 0, 0.3, -0.18);
  },
  workbench(g) {
    const wood = std('#a0784c', { roughness: 0.7 });
    part(g, bx(1.8, 0.08, 0.65), wood, 0, 0.86, 0);
    part(g, bx(1.7, 0.03, 0.55), wood, 0, 0.25, 0);
    for (const [x, z] of [[-0.85, -0.28], [0.85, -0.28], [-0.85, 0.28], [0.85, 0.28]]) part(g, bx(0.07, 0.82, 0.07), wood, x, 0.41, z);
    part(g, bx(0.18, 0.12, 0.14), std('#3a5f8a', { metalness: 0.6, roughness: 0.4 }), 0.7, 0.96, -0.25);
    part(g, bx(0.3, 0.04, 0.06), std('#6b4424'), -0.3, 0.92, -0.1, 0, 0.4);
    part(g, bx(0.1, 0.05, 0.05), std('#555', { metalness: 0.7 }), -0.43, 0.93, -0.16, 0, 0.4);
  },
  mower(g) {
    const red = std('#c0392b', { roughness: 0.4, metalness: 0.3 });
    part(g, bx(0.5, 0.22, 0.55), red, 0, 0.2, -0.2);
    part(g, cy(0.08, 0.08, 0.1, 12), std('#222'), 0, 0.38, -0.2);
    for (const [x, z] of [[-0.27, -0.4], [0.27, -0.4], [-0.27, 0.02], [0.27, 0.02]]) part(g, cy(0.09, 0.09, 0.05, 14), std('#1a1a1a', { roughness: 0.9 }), x, 0.09, z, 0, 0, Math.PI / 2);
    const metal = std('#888', { metalness: 0.8, roughness: 0.3 });
    for (const x of [-0.2, 0.2]) part(g, cy(0.015, 0.015, 0.9, 8), metal, x, 0.6, 0.25, -0.75);
    part(g, cy(0.02, 0.02, 0.45, 8), std('#222'), 0, 0.95, 0.5, 0, 0, Math.PI / 2);
  },
  tree(g, v) {
    part(g, cy(0.16, 0.24, 3.2, 10), std('#5b4030', { roughness: 1 }), 0, 1.6, 0);
    const leaf = std(['#3f7d34', '#4f8a2e'][v % 2], { roughness: 0.9, flatShading: true });
    for (const [x, y, z, r] of [[0, 3.8, 0, 1.6], [0.9, 3.3, 0.3, 1.1], [-0.8, 3.4, -0.4, 1.1], [0.2, 4.6, -0.3, 1.1]]) part(g, new THREE.IcosahedronGeometry(r, 1), leaf, x, y, z);
  },
  oak(g) {
    part(g, cy(0.35, 0.55, 8.4, 12), std('#5b4030', { roughness: 1 }), 0, 4.2, 0);
    const leaf = std('#3b7330', { roughness: 0.9, flatShading: true });
    for (const [x, y, z, r] of [[0, 8.6, 0, 2.8], [2.6, 7.8, 0.6, 1.8], [-2.6, 7.9, -0.4, 1.9], [0.4, 7.9, 2.7, 1.7], [-0.3, 8.0, -2.7, 1.8], [0, 9.9, 0, 1.7]]) {
      part(g, new THREE.IcosahedronGeometry(r, 1), leaf, x, y, z);
    }
  },
  mailbox(g, v) {
    part(g, bx(0.08, 1.0, 0.08), std('#4a3220'), 0, 0.5, 0);
    part(g, bx(0.26, 0.24, 0.45), std(['#1e4e8c', '#2c6e3f'][v % 2], { metalness: 0.5, roughness: 0.4 }), 0, 1.08, 0);
    part(g, bx(0.02, 0.18, 0.06), std('#d62828'), 0.14, 1.15, 0.12);
  },
  bench(g) {
    const wood = std('#8a6440', { roughness: 0.7 });
    const iron = std('#2b2b2b', { metalness: 0.7, roughness: 0.4 });
    for (const z of [-0.2, -0.05, 0.1]) part(g, bx(1.6, 0.04, 0.12), wood, 0, 0.45, z);
    for (const y of [0.62, 0.78]) part(g, bx(1.6, 0.1, 0.03), wood, 0, y, 0.25);
    for (const x of [-0.7, 0.7]) { part(g, bx(0.05, 0.45, 0.5), iron, x, 0.225, 0); part(g, bx(0.05, 0.5, 0.05), iron, x, 0.65, 0.26); }
  },
  grill(g) {
    const black = std('#1d1d1d', { metalness: 0.5, roughness: 0.4 });
    part(g, new THREE.SphereGeometry(0.32, 18, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), black, 0, 0.9, 0);
    part(g, new THREE.SphereGeometry(0.32, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2.4), black, 0, 0.92, 0);
    for (const a of [0, 2.1, 4.2]) part(g, cy(0.02, 0.02, 0.8, 6), black, Math.cos(a) * 0.22, 0.4, Math.sin(a) * 0.22);
  },
  poster(g, v) {
    const m = new THREE.MeshStandardMaterial({ map: posterTex(v), roughness: 0.6 });
    const p = part(g, bx(0.6, 0.84, 0.01), [std('#ddd'), std('#ddd'), std('#ddd'), std('#ddd'), std('#ddd'), m], 0, 0, 0);
    p.castShadow = false;
  },
  toolwall(g) {
    const m = new THREE.MeshStandardMaterial({ map: toolWallTex(), roughness: 0.8 });
    const p = part(g, bx(1.6, 1.0, 0.03), [std('#8a6440'), std('#8a6440'), std('#8a6440'), std('#8a6440'), std('#8a6440'), m], 0, 0, 0);
    p.castShadow = false;
  },
  rug(g, v) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.6), mat(`rug:${v}`, () => new THREE.MeshStandardMaterial({ map: texture('fabric'), color: ['#a0553c', '#3c6aa0'][v % 2], roughness: 1 })));
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.006;
    m.receiveShadow = true;
    g.add(m);
  }
};

/** A fixture model (bottom centre at the origin, front facing −z). Posters hang centred on y. */
export function makeFixture(kind, variant = 0) {
  const key = `${kind}:${variant}`;
  if (!TEMPLATES[key]) {
    const g = new THREE.Group();
    (FIX[kind] || FIX.dresser)(g, variant);
    TEMPLATES[key] = g;
  }
  return TEMPLATES[key].clone();
}

// ---------- bunnies (decoration only: they don't block, can't be shot, and aren't props) ----------

function makeBunny(i) {
  const g = new THREE.Group();
  const fur = std(['#f3efe8', '#9a7552', '#c9b8a3', '#6e5a48'][i % 4], { roughness: 0.95 });
  const pink = std('#f3a6b5', { roughness: 0.8 });
  const body = part(g, new THREE.SphereGeometry(0.13, 16, 12), fur, 0, 0.13, 0.03);
  body.scale.set(0.9, 0.85, 1.25);
  part(g, new THREE.SphereGeometry(0.085, 14, 10), fur, 0, 0.24, -0.13);
  for (const x of [-0.035, 0.035]) {
    const ear = part(g, new THREE.CapsuleGeometry(0.022, 0.12, 4, 8), fur, x, 0.36, -0.11, 0.15, 0, x * 4);
    part(ear, new THREE.CapsuleGeometry(0.012, 0.09, 3, 6), pink, 0, 0, -0.012);
  }
  part(g, new THREE.SphereGeometry(0.045, 10, 8), std('#ffffff', { roughness: 1 }), 0, 0.15, 0.2);
  for (const x of [-0.045, 0.045]) part(g, new THREE.SphereGeometry(0.014, 8, 6), std('#111', { roughness: 0.2 }), x, 0.26, -0.2);
  part(g, new THREE.SphereGeometry(0.012, 8, 6), pink, 0, 0.23, -0.215);
  return g;
}

/**
 * Hop height for something moving like a bunny: one 0.5 m hop at a time, finishing the hop in the
 * air when it stops. `o` keeps the state between frames.
 */
export function bunnyHop(o, x, z) {
  const HOP = 0.5;
  if (o.hopX == null) Object.assign(o, { hopX: x, hopZ: z, hopD: 0 });
  const d = Math.hypot(x - o.hopX, z - o.hopZ);
  o.hopX = x;
  o.hopZ = z;
  if (d > 0.002) o.hopD += Math.min(d, 0.5);
  else if (o.hopD % HOP > 0.001) o.hopD = Math.min(Math.ceil(o.hopD / HOP) * HOP, o.hopD + 0.04); // land
  const f = (o.hopD % HOP) / HOP;
  return Math.sin(Math.PI * f) * 0.2;
}

/** A few bunnies hopping about the back yards. Returns { update(dt) }. */
export function createBunnies(scene, getSolids = () => World.STATIC_SOLIDS, count = 8) {
  const body = { r: 0.16, h: 0.35 };
  // Each bunny keeps to an open patch of a back yard.
  const patches = [[13, 46.8, 30, 58.6], [13, 46.8, 30, 58.6], [13, 46.8, 30, 58.6], [1.5, 45.5, 12, 48.6],
    [38, 46.8, 42.4, 58.6], [24, 55.5, 41, 58.6], [43.5, 40.5, 72.5, 42.5], [1.5, 56.3, 12, 58.8]];
  const free = (x, z) => !World.collides(x, 0, z, body, getSolids());
  const bunnies = [];
  for (let i = 0; i < count; i++) {
    const [x0, z0, x1, z1] = patches[i % patches.length];
    let x = 0;
    let z = 0;
    for (let t = 0; t < 50; t++) {
      x = x0 + Math.random() * (x1 - x0);
      z = z0 + Math.random() * (z1 - z0);
      if (free(x, z)) break;
    }
    const model = makeBunny(i);
    model.position.set(x, 0, z);
    model.rotation.y = Math.random() * Math.PI * 2;
    scene.add(model);
    bunnies.push({ model, patch: [x0, z0, x1, z1], x, z, wait: Math.random() * 2, hop: null, hopsLeft: 0, heading: model.rotation.y });
  }

  function update(dt) {
    for (const b of bunnies) {
      if (b.hop) {
        b.hop.t += dt / b.hop.ms;
        const t = Math.min(1, b.hop.t);
        b.x = b.hop.fx + (b.hop.tx - b.hop.fx) * t;
        b.z = b.hop.fz + (b.hop.tz - b.hop.fz) * t;
        b.model.position.set(b.x, Math.sin(Math.PI * t) * 0.22, b.z);
        b.model.rotation.x = Math.sin(Math.PI * t * 2) * -0.25; // lean forward, then land
        if (t >= 1) { b.hop = null; b.model.rotation.x = 0; b.wait = b.hopsLeft > 0 ? 0.08 + Math.random() * 0.15 : 0.6 + Math.random() * 3; }
        continue;
      }
      b.wait -= dt;
      if (b.wait > 0) {
        // nibble: a little head bob while sitting
        b.model.rotation.x = Math.max(0, Math.sin(performance.now() / 180 + b.x) * 0.12);
        continue;
      }
      if (b.hopsLeft <= 0) { b.hopsLeft = 2 + Math.floor(Math.random() * 5); b.heading += (Math.random() - 0.5) * 2.4; }
      const [x0, z0, x1, z1] = b.patch;
      let tx = b.x - Math.sin(b.heading) * 0.45;
      let tz = b.z - Math.cos(b.heading) * 0.45;
      if (tx < x0 || tx > x1 || tz < z0 || tz > z1 || !free(tx, tz)) {
        b.heading += Math.PI * (0.5 + Math.random()); // turn away from walls, hedges and furniture
        b.hopsLeft = 0;
        b.wait = 0.3;
        continue;
      }
      b.hopsLeft -= 1;
      b.model.rotation.y = b.heading;
      b.hop = { fx: b.x, fz: b.z, tx, tz, t: 0, ms: 0.32 };
    }
  }
  return { update };
}

// ---------- hunters ----------

export function makeHunter(color) {
  const g = new THREE.Group();
  const jacket = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
  const pants = std('#2c3442', { roughness: 0.85 });
  const skin = std('#e0b38f', { roughness: 0.6 });
  const dark = std('#202020', { roughness: 0.5, metalness: 0.4 });
  for (const x of [-0.11, 0.11]) part(g, new THREE.CapsuleGeometry(0.075, 0.62, 4, 10), pants, x, 0.42, 0);
  part(g, new THREE.CapsuleGeometry(0.2, 0.42, 6, 14), jacket, 0, 1.12, 0);
  part(g, new THREE.SphereGeometry(0.13, 18, 14), skin, 0, 1.6, 0);
  part(g, cy(0.14, 0.14, 0.07, 18), jacket, 0, 1.69, 0);
  part(g, bx(0.2, 0.02, 0.14), jacket, 0, 1.665, -0.13);
  const arms = new THREE.Group();
  arms.position.set(0, 1.3, 0);
  for (const x of [-0.18, 0.18]) part(arms, new THREE.CapsuleGeometry(0.06, 0.36, 4, 8), jacket, x, -0.08, -0.2, Math.PI / 2.4);
  part(arms, bx(0.07, 0.1, 0.55), dark, 0.05, -0.12, -0.42);
  g.add(arms);
  g.userData.arms = arms;
  return g;
}

/** First-person gun held in the bottom-right of a hunter's view. */
export function makeViewGun() {
  const g = new THREE.Group();
  const dark = std('#1d1f22', { roughness: 0.35, metalness: 0.7 });
  const wood = std('#6b4424', { roughness: 0.55 });
  part(g, bx(0.06, 0.08, 0.36), dark, 0, 0, -0.1);
  part(g, cy(0.016, 0.016, 0.4, 10), dark, 0, 0.02, -0.42, Math.PI / 2);
  part(g, bx(0.05, 0.12, 0.06), wood, 0, -0.08, 0.02, 0.25);
  part(g, bx(0.055, 0.07, 0.2), wood, 0, -0.02, 0.15);
  g.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
  const flash = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshBasicMaterial({ color: '#ffe28a', transparent: true, opacity: 0 }));
  flash.position.set(0, 0.02, -0.64);
  g.add(flash);
  g.userData.flash = flash;
  return g;
}

/** A name tag sprite. */
export function makeLabel(text, color = '#ffffff', bg = 'rgba(27,15,59,0.8)') {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = '900 34px ui-rounded, system-ui, sans-serif';
  const w = Math.min(248, g.measureText(text).width + 28);
  g.fillStyle = bg;
  g.beginPath(); g.roundRect((256 - w) / 2, 6, w, 52, 26); g.fill();
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 33);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(1.2, 0.3, 1);
  s.renderOrder = 10;
  return s;
}

// ---------- the world ----------

/**
 * Builds the lit map with its furniture. Returns { scene, decoys: Map(id → model), addDrop, setDrops }.
 * opts.shadows: render sun shadows (nice, costs a little on phones).
 */
export function createWorld(opts = {}) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9cc9f0');
  scene.fog = new THREE.Fog('#b9d8f2', 60, 140);

  scene.add(new THREE.HemisphereLight('#dceeff', '#8a7358', 1.25));
  scene.add(new THREE.AmbientLight('#ffffff', 0.25));
  const sun = new THREE.DirectionalLight('#fff0d2', 2.4);
  sun.position.set(57, 45, 14);
  sun.target.position.set(37, 0, 30);
  scene.add(sun, sun.target);
  if (opts.shadows) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(opts.shadowSize || 1024, opts.shadowSize || 1024);
    Object.assign(sun.shadow.camera, { left: -46, right: 46, top: 46, bottom: -46, near: 5, far: 140 });
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.03;
  }
  // Warm ceiling lights in the covered rooms
  // Ceiling lights in the covered rooms (kept few: each one costs every pixel on a phone)
  const lights = [[8, 2.6, 7], [8, 2.6, 21], [10, 5.8, 7], [8, 5.8, 21], [25, 5.6, 10], [24, 2.6, 23]].map(([x, y, z]) => [x + 4, y, z + 18])
    .concat([[55, 2.7, 25.5], [7, 2.3, 52.5]]);
  for (const [x, y, z] of lights) {
    const l = new THREE.PointLight('#ffd9a8', y > 5 ? 30 : 18, 18, 1.4);
    l.position.set(x, y, z);
    scene.add(l);
  }

  for (const b of World.BOXES) scene.add(mapBox(b));
  // Road markings
  for (let x = 2; x < World.W - 2; x += 4) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 0.15), std('#f2d24b', { roughness: 0.8 }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.004, 3.8);
    scene.add(m);
  }
  // Fixed furniture and outdoor things (not props)
  for (const f of World.FIXTURES) {
    const m = makeFixture(f.kind, f.variant);
    m.position.set(f.x, f.y, f.z);
    m.rotation.y = f.yaw;
    scene.add(m);
  }

  const decoys = new Map();
  let furnitureVisible = opts.furnitureVisible !== false;
  const place = (d) => {
    const m = makeProp(d.prop);
    m.position.set(d.x, d.y, d.z);
    m.rotation.y = d.yaw;
    m.userData.decoy = d;
    m.visible = furnitureVisible;
    scene.add(m);
    decoys.set(d.id, m);
    return m;
  };
  if (opts.furniture !== false) for (const d of World.DECOYS) place(d);
  let solids = World.STATIC_SOLIDS;

  /** Switch to another furniture layout (from World.makeLayout / unpackLayout). */
  function setLayout(layout) {
    solids = layout.solids;
    if (opts.furniture === false) return;
    for (const [id, m] of decoys) if (!id.startsWith('x')) { scene.remove(m); decoys.delete(id); }
    for (const d of layout.decoys) place(d);
  }

  /** Keep the dropped decoys in sync with the server's list. */
  function setDrops(drops) {
    if (opts.furniture === false) return;
    const ids = new Set(drops.map((d) => d.id));
    for (const [id, m] of decoys) if (id.startsWith('x') && !ids.has(id)) { scene.remove(m); decoys.delete(id); }
    for (const d of drops) if (!decoys.has(d.id)) place(d);
  }

  const bunnies = createBunnies(scene, () => solids);
  /** Per-frame animation of the world itself (the bunnies). */
  const update = (dt) => bunnies.update(dt);

  /** Show or hide every decoy (the TV hides them in its overview). */
  function setFurnitureVisible(v) {
    if (v === furnitureVisible) return;
    furnitureVisible = v;
    for (const m of decoys.values()) m.visible = v;
  }

  return { scene, sun, decoys, setDrops, setLayout, setFurnitureVisible, update };
}

export function createRenderer(canvas, opts = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.maxPixelRatio || 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  if (opts.shadows) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }
  return renderer;
}

/** Fit a renderer and camera to the canvas's CSS size. */
export function fit(renderer, camera) {
  const c = renderer.domElement;
  const w = c.clientWidth || 1;
  const h = c.clientHeight || 1;
  const size = renderer.getSize(new THREE.Vector2());
  if (size.x !== w || size.y !== h) {
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
}

// ---------- hit effects ----------

function splatTexture(color, seed) {
  return canvasTex(128, (g, s) => {
    const r = rng(seed);
    g.fillStyle = color;
    g.beginPath(); g.arc(s / 2, s / 2, s * 0.22, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 14; i++) {
      const a = r() * Math.PI * 2;
      const d = s * (0.15 + r() * 0.3);
      g.beginPath(); g.arc(s / 2 + Math.cos(a) * d, s / 2 + Math.sin(a) * d, s * (0.03 + r() * 0.07), 0, Math.PI * 2); g.fill();
    }
  });
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.N = 900;
    this.pos = new Float32Array(this.N * 3).fill(-999);
    this.col = new Float32Array(this.N * 3);
    this.vel = new Float32Array(this.N * 3);
    this.life = new Float32Array(this.N);
    this.grav = new Float32Array(this.N);
    this.next = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    const dot = canvasTex(32, (g, s) => {
      const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.6, 'rgba(255,255,255,0.9)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd; g.fillRect(0, 0, s, s);
    });
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.07, vertexColors: true, map: dot, transparent: true, depthWrite: false, alphaTest: 0.05 }));
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.items = []; // decals, puffs, tracers: { obj, life, max, kind }
    this.bloodTex = [splatTexture('#8a0b0b', 3), splatTexture('#a01010', 11)];
    this.holeTex = canvasTex(64, (g, s) => {
      const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      grd.addColorStop(0, 'rgba(10,10,10,1)'); grd.addColorStop(0.35, 'rgba(30,30,30,0.9)'); grd.addColorStop(1, 'rgba(60,60,60,0)');
      g.fillStyle = grd; g.fillRect(0, 0, s, s);
    });
    this.puffTex = canvasTex(64, (g, s) => {
      const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      grd.addColorStop(0, 'rgba(255,255,255,0.8)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd; g.fillRect(0, 0, s, s);
    });
  }

  burst(p, colors, count, speed, life, gravity = 9.8, dir = null) {
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const k = this.next;
      this.next = (this.next + 1) % this.N;
      this.pos[k * 3] = p[0]; this.pos[k * 3 + 1] = p[1]; this.pos[k * 3 + 2] = p[2];
      let vx = Math.random() * 2 - 1;
      let vy = Math.random() * 1.3 - 0.2;
      let vz = Math.random() * 2 - 1;
      if (dir) { vx -= dir[0] * 1.3; vy -= dir[1] * 1.3; vz -= dir[2] * 1.3; }
      const sp = speed * (0.4 + Math.random() * 0.8);
      this.vel[k * 3] = vx * sp; this.vel[k * 3 + 1] = vy * sp; this.vel[k * 3 + 2] = vz * sp;
      c.set(colors[i % colors.length]);
      this.col[k * 3] = c.r; this.col[k * 3 + 1] = c.g; this.col[k * 3 + 2] = c.b;
      this.life[k] = life * (0.6 + Math.random() * 0.6);
      this.grav[k] = gravity;
    }
  }

  decal(tex, p, dir, size, life, parent = null, color = null) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, color: color || '#ffffff'
    }));
    const back = new THREE.Vector3(p[0] - dir[0], p[1] - dir[1], p[2] - dir[2]);
    m.position.set(p[0] - dir[0] * 0.012, p[1] - dir[1] * 0.012, p[2] - dir[2] * 0.012);
    m.lookAt(back);
    m.rotateZ(Math.random() * Math.PI * 2);
    if (parent) { parent.updateMatrixWorld(); parent.worldToLocal(m.position); m.quaternion.premultiply(parent.getWorldQuaternion(new THREE.Quaternion()).invert()); parent.add(m); }
    else this.scene.add(m);
    this.items.push({ obj: m, life, max: life, kind: 'decal' });
  }

  puff(p, color, size = 0.5, life = 0.6) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.puffTex, color, transparent: true, depthWrite: false }));
    s.position.set(...p);
    s.scale.setScalar(size * 0.4);
    this.scene.add(s);
    this.items.push({ obj: s, life, max: life, kind: 'puff', size });
  }

  tracer(from, to) {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...from), new THREE.Vector3(...to)]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: '#fff3b0', transparent: true, opacity: 0.9 }));
    this.scene.add(line);
    this.items.push({ obj: line, life: 0.12, max: 0.12, kind: 'tracer' });
  }

  /** A shot landed: blood on a player, splinters on a decoy, dust on a wall. */
  hit(shot, victimModel = null, decoyModel = null) {
    const d = [shot.to[0] - shot.from[0], shot.to[1] - shot.from[1], shot.to[2] - shot.from[2]];
    const len = Math.hypot(...d) || 1;
    const dir = d.map((v) => v / len);
    const p = shot.to;
    if (shot.kind === 'blood') {
      this.burst(p, ['#b30000', '#7a0000', '#d01616', '#5a0000'], 46, 2.0, 0.9, 9.8, dir);
      this.puff(p, '#a00000', 0.7, 0.5);
      this.decal(this.bloodTex[Math.random() < 0.5 ? 0 : 1], p, dir, 0.35 + Math.random() * 0.2, 8, victimModel);
      // and a drip pool on the floor below
      const floor = World.rayMap([p[0], p[1] + 0.05, p[2]], [0, -1, 0], 6);
      if (floor.mat) this.decal(this.bloodTex[1], [p[0], p[1] + 0.05 - floor.dist, p[2]], [0, -1, 0], 0.5, 10);
    } else if (shot.kind === 'decoy') {
      this.burst(p, ['#c8a678', '#8c6a42', '#e8dcc6', '#777'], 22, 2, 0.6, 9.8, dir);
      this.puff(p, '#e6e0d2', 0.45, 0.5);
      this.decal(this.holeTex, p, dir, 0.08, 10, decoyModel);
    } else if (shot.kind === 'wall') {
      this.burst(p, ['#bdb6a8', '#8d877c', '#ddd'], 14, 1.6, 0.5, 9.8, dir);
      this.puff(p, '#d8d2c4', 0.5, 0.6);
      this.decal(this.holeTex, p, dir, 0.08, 12);
    }
  }

  update(dt) {
    for (let k = 0; k < this.N; k++) {
      if (this.life[k] <= 0) continue;
      this.life[k] -= dt;
      if (this.life[k] <= 0) { this.pos[k * 3 + 1] = -999; continue; }
      this.vel[k * 3 + 1] -= this.grav[k] * dt;
      this.pos[k * 3] += this.vel[k * 3] * dt;
      this.pos[k * 3 + 1] += this.vel[k * 3 + 1] * dt;
      this.pos[k * 3 + 2] += this.vel[k * 3 + 2] * dt;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.life -= dt;
      const f = Math.max(0, it.life / it.max);
      if (it.kind === 'puff') { it.obj.scale.setScalar(it.size * (0.4 + (1 - f) * 0.9)); it.obj.material.opacity = f; }
      else if (it.kind === 'tracer') it.obj.material.opacity = f * 0.9;
      else if (it.kind === 'decal') it.obj.material.opacity = Math.min(1, f * 4);
      if (it.life <= 0) {
        it.obj.parent?.remove(it.obj);
        if (it.kind !== 'puff') it.obj.geometry.dispose(); // sprites share one geometry
        it.obj.material.dispose();
        this.items.splice(i, 1);
      }
    }
  }
}
