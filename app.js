/* 2D Electric Field Lab -- vanilla JS, no dependencies.
   Physics: E(r) = k * sum(q_i * (r - r_i) / |r - r_i|^3)
   Charges q are in nC, positions in meters, so k_eff = 8.9875517923. */

'use strict';

const K_NC = 8.9875517923;               // k * 1e-9  ->  E in N/C
const COMPASS = ['E', 'ENE', 'NE', 'NNE', 'N', 'NNW', 'NW', 'WNW',
                 'W', 'WSW', 'SW', 'SSW', 'S', 'SSE', 'SE', 'ESE'];
const COLOR_STOPS = [
  [0.00, [48, 18, 59]],
  [0.25, [59, 82, 139]],
  [0.50, [33, 145, 140]],
  [0.75, [94, 201, 98]],
  [1.00, [253, 231, 37]],
];

const $ = (id) => document.getElementById(id);

function setStatus(message, isError = false) {
  const node = $('status');
  if (!node) return;
  node.textContent = message;
  node.classList.toggle('error', isError);
}
window.addEventListener('error', (e) => {
  if (/ResizeObserver loop/.test(e.message)) return; // benign browser notification
  setStatus('Error: ' + e.message, true);
});
window.addEventListener('unhandledrejection', (e) => setStatus('Error: ' + e.reason, true));

const canvas = $('field');
const ctx = canvas.getContext('2d');
const wrap = $('canvasWrap');

const state = {
  charges: [],
  selectedId: null,
  sign: 1,
  magnitude: 2,
  mode: 'arrows',
  surface: 'potential',
  sliceZ: 0,                            // height of the sampled plane / new charge placement
  orbit: { yaw: -0.7, pitch: 0.78, roll: 0, zoom: 1, panX: 0, panY: 0, drag: 'rotate' },
  density: 22,
  animate: true,
  showGrid: true,
  cursor: null,
  view: { cx: 0, cy: 0, scale: 80 }, // scale = pixels per meter
};

let W = 0, H = 0, dpr = 1;
let dragging = null;
let nextId = 1;
let needsRender = true;
let rafId = 0;
let lastStreamlines = [];
let heatCanvas = null, heatCtx = null;
let renderCount = 0;
let resizeCount = 0;

/* ------------------------------ helpers ------------------------------ */
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function linspace(lo, hi, n) {
  if (n < 2) return [lo];
  const out = [];
  for (let i = 0; i < n; i++) out.push(lo + (hi - lo) * i / (n - 1));
  return out;
}
function formatNumber(v) {
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e4 || a < 1e-2) return v.toExponential(2);
  return v.toFixed(a >= 100 ? 1 : 3);
}
function formatQ(q) {
  const a = Math.abs(q);
  return (q >= 0 ? '+' : '−') + (a < 1 ? a.toFixed(2) : a.toFixed(1)) + ' nC';
}

function worldToScreen(x, y) {
  return {
    x: W / 2 + (x - state.view.cx) * state.view.scale,
    y: H / 2 - (y - state.view.cy) * state.view.scale,
  };
}
function screenToWorld(px, py) {
  return {
    x: state.view.cx + (px - W / 2) / state.view.scale,
    y: state.view.cy - (py - H / 2) / state.view.scale,
  };
}

function intensity(logMag) { return clamp((logMag + 1.2) / 5.2, 0, 1); }
function colorForT(t) {
  t = clamp(t, 0, 1);
  for (let i = 1; i < COLOR_STOPS.length; i++) {
    if (t <= COLOR_STOPS[i][0]) {
      const [t0, c0] = COLOR_STOPS[i - 1];
      const [t1, c1] = COLOR_STOPS[i];
      const f = (t - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return COLOR_STOPS[COLOR_STOPS.length - 1][1];
}

function fieldAt(x, y, z = 0) {
  let ex = 0, ey = 0, ez = 0;
  const rmin = 4 / state.view.scale; // softening: 4 screen px
  const rmin2 = rmin * rmin;
  for (const c of state.charges) {
    const dx = x - c.x, dy = y - c.y, dz = z - (c.z || 0);
    let r2 = dx * dx + dy * dy + dz * dz;
    if (r2 < rmin2) r2 = rmin2;
    const r = Math.sqrt(r2);
    const s = K_NC * c.q / (r2 * r);
    ex += s * dx;
    ey += s * dy;
    ez += s * dz;
  }
  return { ex, ey, ez, mag: Math.hypot(ex, ey, ez) };
}

function potentialAt(x, y, z = 0) {
  let v = 0;
  const rmin = 4 / state.view.scale;
  const rmin2 = rmin * rmin;
  for (const c of state.charges) {
    const dx = x - c.x, dy = y - c.y, dz = z - (c.z || 0);
    let r2 = dx * dx + dy * dy + dz * dz;
    if (r2 < rmin2) r2 = rmin2;
    v += K_NC * c.q / Math.sqrt(r2);
  }
  return v;
}

function chargeRadius(c) {
  return 8 + 3 * Math.sqrt(Math.abs(c.q));
}
function chargeAt(px, py) {
  let best = null, bestDist = Infinity;
  for (const c of state.charges) {
    const p = worldToScreen(c.x, c.y);
    const d = Math.hypot(px - p.x, py - p.y);
    if (d < chargeRadius(c) + 7 && d < bestDist) { best = c; bestDist = d; }
  }
  return best;
}
function nearAnyCharge(x, y) {
  for (const c of state.charges) {
    const r = chargeRadius(c) / state.view.scale * 0.85;
    if ((x - c.x) ** 2 + (y - c.y) ** 2 < r * r) return true;
  }
  return false;
}

/* ------------------------------ drawing ------------------------------ */
function resize() {
  resizeCount++;
  const rect = wrap.getBoundingClientRect();
  const newW = Math.max(1, rect.width);
  const newH = Math.max(1, rect.height);
  const newDpr = window.devicePixelRatio || 1;
  const pixelW = Math.round(newW * newDpr);
  const pixelH = Math.round(newH * newDpr);
  // Skip unchanged sizes: assigning canvas.width/height clears the canvas and
  // changing inline styles can retrigger ResizeObserver endlessly.
  if (newW === W && newH === H && newDpr === dpr && canvas.width === pixelW && canvas.height === pixelH) return;
  W = newW; H = newH; dpr = newDpr;
  canvas.width = pixelW;
  canvas.height = pixelH;
  scheduleRender();
}

function drawGrid() {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100];
  const step = steps.find((s) => s * state.view.scale >= 55) || 200;
  const tl = screenToWorld(0, 0);
  const br = screenToWorld(W, H);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(120,150,200,0.10)';
  ctx.beginPath();
  for (let x = Math.ceil(tl.x / step) * step; x <= br.x; x += step) {
    const sx = Math.round(worldToScreen(x, 0).x) + 0.5;
    ctx.moveTo(sx, 0); ctx.lineTo(sx, H);
  }
  for (let y = Math.floor(tl.y / step) * step; y >= br.y; y -= step) {
    const sy = Math.round(worldToScreen(0, y).y) + 0.5;
    ctx.moveTo(0, sy); ctx.lineTo(W, sy);
  }
  ctx.stroke();

  // brighter axes
  const ox = worldToScreen(0, 0).x, oy = worldToScreen(0, 0).y;
  ctx.strokeStyle = 'rgba(140,175,230,0.25)';
  ctx.beginPath();
  if (ox >= 0 && ox <= W) { ctx.moveTo(ox, 0); ctx.lineTo(ox, H); }
  if (oy >= 0 && oy <= H) { ctx.moveTo(0, oy); ctx.lineTo(W, oy); }
  ctx.stroke();
}

function drawArrows() {
  const step = state.density;
  const buckets = Array.from({ length: 18 }, () => new Path2D());
  const half = Math.min(step * 0.42, 11);

  for (let py = step / 2; py < H; py += step) {
    for (let px = step / 2; px < W; px += step) {
      const p = screenToWorld(px, py);
      const f = fieldAt(p.x, p.y, state.sliceZ);
      if (f.mag < 1e-7) continue;

      let blocked = false;
      for (const c of state.charges) {
        const cp = worldToScreen(c.x, c.y);
        if (Math.hypot(px - cp.x, py - cp.y) < chargeRadius(c) + 8) { blocked = true; break; }
      }
      if (blocked) continue;

      const t = intensity(Math.log10(f.mag));
      const bucket = buckets[Math.min(buckets.length - 1, Math.floor(t * buckets.length))];
      const a = Math.atan2(-f.ey, f.ex); // screen y is inverted
      const dx = Math.cos(a), dy = Math.sin(a);
      const x1 = px + dx * half, y1 = py + dy * half;
      const x0 = px - dx * half, y0 = py - dy * half;
      const ah = half * 0.7;
      bucket.moveTo(x0, y0); bucket.lineTo(x1, y1);
      bucket.moveTo(x1, y1); bucket.lineTo(x1 - dx * ah - dy * ah * 0.6, y1 - dy * ah + dx * ah * 0.6);
      bucket.moveTo(x1, y1); bucket.lineTo(x1 - dx * ah + dy * ah * 0.6, y1 - dy * ah - dx * ah * 0.6);
    }
  }
  ctx.lineWidth = 1.2;
  ctx.lineCap = 'round';
  buckets.forEach((path, i) => {
    const c = colorForT((i + 0.5) / buckets.length);
    ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},0.92)`;
    ctx.stroke(path);
  });
}

function computeStreamlines() {
  const lines = [];
  const seeds = 18;
  const ds = 6 / state.view.scale; // constant 6 px step in world units
  const maxSteps = 420;
  const halfW = (W / 2 + 60) / state.view.scale;
  const halfH = (H / 2 + 60) / state.view.scale;

  for (const c of state.charges) {
    if (Math.abs(c.q) < 1e-6) continue;
    const r0 = Math.max(0.22, chargeRadius(c) / state.view.scale * 1.5);
    const sign = c.q > 0 ? 1 : -1;
    for (let i = 0; i < seeds; i++) {
      const ang = 2 * Math.PI * (i + 0.5) / seeds;
      let p = { x: c.x + Math.cos(ang) * r0, y: c.y + Math.sin(ang) * r0 };
      const pts = [];
      let logSum = 0, count = 0;

      for (let s = 0; s < maxSteps; s++) {
        pts.push(worldToScreen(p.x, p.y));
        const f = fieldAt(p.x, p.y, state.sliceZ);
        if (f.mag < 1e-8) break;
        const hx = sign * f.ex / f.mag * ds, hy = sign * f.ey / f.mag * ds;
        const fm = fieldAt(p.x + hx / 2, p.y + hy / 2, state.sliceZ);
        if (fm.mag < 1e-8) break;
        const kx = sign * fm.ex / fm.mag * ds, ky = sign * fm.ey / fm.mag * ds;
        p = { x: p.x + kx, y: p.y + ky };
        logSum += Math.log10(f.mag + 1e-12);
        count++;
        if (s > 3 && nearAnyCharge(p)) break;
        if (Math.abs(p.x - state.view.cx) > halfW || Math.abs(p.y - state.view.cy) > halfH) break;
      }
      if (pts.length > 2) lines.push({ pts, t: intensity(logSum / Math.max(count, 1)) });
    }
  }
  return lines;
}

function drawStreamlines(now) {
  lastStreamlines = computeStreamlines();
  ctx.lineWidth = 1.4;
  for (const line of lastStreamlines) {
    const col = colorForT(line.t);
    ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},0.8)`;
    ctx.beginPath();
    ctx.moveTo(line.pts[0].x, line.pts[0].y);
    for (let i = 1; i < line.pts.length; i++) ctx.lineTo(line.pts[i].x, line.pts[i].y);
    ctx.stroke();
  }
  if (!state.animate) return;

  const phase = (now || performance.now()) * 0.00006;
  for (const line of lastStreamlines) {
    for (let k = 0; k < 3; k++) {
      const frac = (phase + k / 3) % 1;
      const idx = Math.floor(frac * (line.pts.length - 1));
      const p = line.pts[idx];
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.4, 0, 2 * Math.PI);
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.fill();
    }
  }
}

function drawHeatmap() {
  const cell = 4;
  const cw = Math.ceil(W / cell), ch = Math.ceil(H / cell);
  if (!heatCanvas || heatCanvas.width !== cw || heatCanvas.height !== ch) {
    heatCanvas = document.createElement('canvas');
    heatCanvas.width = cw; heatCanvas.height = ch;
    heatCtx = heatCanvas.getContext('2d');
  }
  const img = heatCtx.createImageData(cw, ch);
  for (let j = 0; j < ch; j++) {
    for (let i = 0; i < cw; i++) {
      const p = screenToWorld((i + 0.5) * cell, (j + 0.5) * cell);
      const f = fieldAt(p.x, p.y, state.sliceZ);
      const col = colorForT(intensity(Math.log10(f.mag + 1e-12)));
      const o = (j * cw + i) * 4;
      img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2];
      img.data[o + 3] = 235;
    }
  }
  heatCtx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(heatCanvas, 0, 0, W, H);
}

function drawCharges() {
  for (const c of state.charges) {
    const p = worldToScreen(c.x, c.y);
    const r = chargeRadius(c);
    const isPositive = c.q >= 0;
    const core = isPositive ? '#ff5d73' : '#4da3ff';
    const glow = isPositive ? 'rgba(255,93,115,0.22)' : 'rgba(77,163,255,0.22)';

    ctx.beginPath();
    ctx.arc(p.x, p.y, r + 9, 0, 2 * Math.PI);
    ctx.fillStyle = glow;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, 2 * Math.PI);
    ctx.fillStyle = core;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.stroke();

    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.max(12, r)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isPositive ? '+' : '−', p.x, p.y + 0.5);
    if (Math.abs(c.z || 0) > 0.01) {
      ctx.font = '10px system-ui, sans-serif';
      ctx.fillStyle = 'rgba(200,220,255,0.9)';
      ctx.fillText(`z=${c.z.toFixed(2)}`, p.x, p.y + r + 12);
    }

    if (c.id === state.selectedId) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 5, 0, 2 * Math.PI);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#5ee0c0';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

/* ----------------------- 3D surface view ----------------------- */
let surfaceMaxAbs = 1e-9;
const SURFACE_Z_AMP = 1.6;

function domain3D() {
  const tl = screenToWorld(0, 0), br = screenToWorld(W, H);
  return { xmin: tl.x, xmax: br.x, ymin: br.y, ymax: tl.y };
}
function surfaceValue(x, y) {
  if (state.surface === 'field') return Math.log10(fieldAt(x, y, state.sliceZ).mag + 1e-6);
  const v = potentialAt(x, y, state.sliceZ);
  return Math.sign(v) * Math.log1p(Math.abs(v)); // log compression near charges
}
/* Full 3D rotation: yaw about z, then pitch (tilt, including from below),
   then roll about the viewing axis. All three axes are independent. */
const PITCH_LIMIT = Math.PI / 2 - 0.02; // stop just short of the degenerate poles
function rotationTerms() {
  const { yaw, pitch, roll } = state.orbit;
  return {
    cy: Math.cos(yaw), sy: Math.sin(yaw),
    cp: Math.cos(pitch), sp: Math.sin(pitch),
    cr: Math.cos(roll), sr: Math.sin(roll),
  };
}
function project3D(x, y, z) {
  const { zoom, panX, panY } = state.orbit;
  const { cy, sy, cp, sp, cr, sr } = rotationTerms();
  const x1 = x * cy - y * sy;          // yaw about z
  const y1 = x * sy + y * cy;
  const yt = y1 * cp - z * sp;         // pitch about the screen-x axis
  const zt = y1 * sp + z * cp;         // depth (unchanged by roll)
  const xr = x1 * cr - yt * sr;        // roll about the viewing axis
  const yr = x1 * sr + yt * cr;
  const scale = Math.min(W, H) / 6.5 * zoom;
  return {
    x: W / 2 + panX + xr * scale,
    y: H / 2 + panY - yr * scale,
    depth: zt,
  };
}
function unproject3D(px, py) {
  const { yaw, zoom, panX, panY } = state.orbit;
  const { cy, sy, cp, sp, cr, sr } = rotationTerms();
  const scale = Math.min(W, H) / 6.5 * zoom;
  const xr = (px - W / 2 - panX) / scale;
  const yr = -(py - H / 2 - panY) / scale;
  const x1 = xr * cr + yr * sr;        // inverse roll
  const yt = -xr * sr + yr * cr;
  const cpSafe = Math.abs(cp) < 0.05 ? (cp < 0 ? -0.05 : 0.05) : cp;
  const y1 = (yt + state.sliceZ * sp) / cpSafe; // invert pitch on the sampled z plane
  return {
    x: x1 * cy + y1 * sy,
    y: -x1 * sy + y1 * cy,
  };
}
function chargeScreen3D(c) {
  return project3D(c.x, c.y, c.z || 0);
}
function chargeAt3D(px, py) {
  let best = null, bestDist = Infinity;
  for (const c of state.charges) {
    const p = chargeScreen3D(c);
    const d = Math.hypot(px - p.x, py - p.y);
    if (d < chargeRadius(c) + 9 && d < bestDist) { best = c; bestDist = d; }
  }
  return best;
}

function drawVectorField3D(dom) {
  const nx = 20, ny = 16;
  const xs = linspace(dom.xmin, dom.xmax, nx);
  const ys = linspace(dom.ymin, dom.ymax, ny);
  const span = Math.max(dom.xmax - dom.xmin, dom.ymax - dom.ymin, 1);
  const z = state.sliceZ;

  for (const y of ys) {
    for (const x of xs) {
      const f = fieldAt(x, y, z);
      if (f.mag < 1e-7) continue;
      let near = false;
      for (const c of state.charges) {
        if (Math.hypot(x - c.x, y - c.y, z - (c.z || 0)) < span * 0.045) { near = true; break; }
      }
      if (near) continue;

      const t = intensity(Math.log10(f.mag));
      const col = colorForT(t);
      const len = span * (0.018 + 0.05 * t);
      const ux = f.ex / f.mag, uy = f.ey / f.mag, uz = f.ez / f.mag;
      const p0 = project3D(x - ux * len / 2, y - uy * len / 2, z - uz * len / 2);
      const p1 = project3D(x + ux * len / 2, y + uy * len / 2, z + uz * len / 2);
      const ground = project3D(x, y, z);
      const dx = p1.x - p0.x, dy = p1.y - p0.y;
      const lineLen = Math.hypot(dx, dy);
      if (lineLen < 1.5) continue;
      const vx = dx / lineLen, vy = dy / lineLen;
      const head = Math.min(6, lineLen * 0.5);

      ctx.beginPath();
      ctx.moveTo(ground.x, ground.y);
      ctx.lineTo(p0.x, p0.y);
      ctx.strokeStyle = 'rgba(200,220,255,0.10)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x - vx * head - vy * head * 0.6, p1.y - vy * head + vx * head * 0.6);
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x - vx * head + vy * head * 0.6, p1.y - vy * head - vx * head * 0.6);
      ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},0.95)`;
      ctx.lineWidth = 1.7;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
  }
}

function nearChargeWorld(x, y, z, radius) {
  for (const c of state.charges) {
    if ((x - c.x) ** 2 + (y - c.y) ** 2 + (z - (c.z || 0)) ** 2 < radius * radius) return true;
  }
  return false;
}

let last3DLines = [];
function draw3DFieldLines(dom, now) {
  const span = Math.max(dom.xmax - dom.xmin, dom.ymax - dom.ymin, 1);
  const ds = span / 110;
  const seeds = 26;
  const maxSteps = 260;
  const lines = [];

  for (const c of state.charges) {
    if (Math.abs(c.q) < 1e-6) continue;
    const r0 = Math.max(0.18, span * 0.035);
    const sign = c.q > 0 ? 1 : -1;
    for (let i = 0; i < seeds; i++) {
      // Fibonacci sphere: seeds surround the charge in full 3D
      const phi = Math.acos(1 - 2 * (i + 0.5) / seeds);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      let p = {
        x: c.x + Math.sin(phi) * Math.cos(theta) * r0,
        y: c.y + Math.sin(phi) * Math.sin(theta) * r0,
        z: (c.z || 0) + Math.cos(phi) * r0,
      };
      const pts = [];
      let logSum = 0, count = 0;
      for (let s = 0; s < maxSteps; s++) {
        pts.push(project3D(p.x, p.y, p.z));
        const f = fieldAt(p.x, p.y, p.z);
        if (f.mag < 1e-8) break;
        const hx = sign * f.ex / f.mag * ds;
        const hy = sign * f.ey / f.mag * ds;
        const hz = sign * f.ez / f.mag * ds;
        const fm = fieldAt(p.x + hx / 2, p.y + hy / 2, p.z + hz / 2);
        if (fm.mag < 1e-8) break;
        p = {
          x: p.x + sign * fm.ex / fm.mag * ds,
          y: p.y + sign * fm.ey / fm.mag * ds,
          z: p.z + sign * fm.ez / fm.mag * ds,
        };
        logSum += Math.log10(f.mag + 1e-12);
        count++;
        if (s > 3 && nearChargeWorld(p.x, p.y, p.z, span * 0.025)) break;
        if (p.x < dom.xmin - span || p.x > dom.xmax + span ||
            p.y < dom.ymin - span || p.y > dom.ymax + span ||
            p.z < state.sliceZ - 2 * span || p.z > state.sliceZ + 2 * span) break;
      }
      if (pts.length > 2) lines.push({ pts, t: intensity(logSum / Math.max(count, 1)) });
    }
  }
  last3DLines = lines;

  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  for (const line of lines) {
    const col = colorForT(line.t);
    ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},0.85)`;
    ctx.beginPath();
    ctx.moveTo(line.pts[0].x, line.pts[0].y);
    for (let i = 1; i < line.pts.length; i++) ctx.lineTo(line.pts[i].x, line.pts[i].y);
    ctx.stroke();

    for (let i = 12; i < line.pts.length - 2; i += 18) {
      const a = line.pts[i - 1], b = line.pts[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const L = Math.hypot(dx, dy);
      if (L < 0.5) continue;
      const ux = dx / L, uy = dy / L, h = 5;
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - ux * h - uy * h * 0.6, b.y - uy * h + ux * h * 0.6);
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - ux * h + uy * h * 0.6, b.y - uy * h - ux * h * 0.6);
      ctx.stroke();
    }
  }

  if (state.animate) {
    const phase = (now || performance.now()) * 0.00006;
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    for (const line of lines) {
      for (let k = 0; k < 2; k++) {
        const idx = Math.floor(((phase + k / 2) % 1) * (line.pts.length - 1));
        const p = line.pts[idx];
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.2, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
  }
}

function draw3DHeatmap(dom) {
  const nx = 54, ny = 40;
  const planeZ = state.sliceZ;
  const xs = linspace(dom.xmin, dom.xmax, nx + 1);
  const ys = linspace(dom.ymin, dom.ymax, ny + 1);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const f = fieldAt((xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2, planeZ);
      const col = colorForT(intensity(Math.log10(f.mag + 1e-12)));
      const a = project3D(xs[i], ys[j], planeZ), b = project3D(xs[i + 1], ys[j], planeZ);
      const c = project3D(xs[i + 1], ys[j + 1], planeZ), d = project3D(xs[i], ys[j + 1], planeZ);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y);
      ctx.closePath();
      ctx.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
      ctx.fill();
    }
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  for (let i = 0; i <= nx; i += 6) {
    const a = project3D(xs[i], dom.ymin, planeZ), b = project3D(xs[i], dom.ymax, planeZ);
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
  }
  for (let j = 0; j <= ny; j += 6) {
    const a = project3D(dom.xmin, ys[j], planeZ), b = project3D(dom.xmax, ys[j], planeZ);
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
}

function drawThreeD(now) {
  const dom = domain3D();
  const nx = 34, ny = 26;
  const xs = linspace(dom.xmin, dom.xmax, nx);
  const ys = linspace(dom.ymin, dom.ymax, ny);
  let raw = [], pts = [];
  if (['vectors', 'lines', 'heatmap'].includes(state.surface)) {
    surfaceMaxAbs = 1;
  } else {
    surfaceMaxAbs = 1e-9;
    for (let j = 0; j < ny; j++) {
      raw[j] = [];
      for (let i = 0; i < nx; i++) {
        const v = surfaceValue(xs[i], ys[j]);
        raw[j][i] = v;
        surfaceMaxAbs = Math.max(surfaceMaxAbs, Math.abs(v));
      }
    }
    for (let j = 0; j < ny; j++) {
      pts[j] = [];
      for (let i = 0; i < nx; i++)
        pts[j][i] = project3D(xs[i], ys[j],
          state.sliceZ + raw[j][i] / surfaceMaxAbs * SURFACE_Z_AMP);
    }
  }

  // ground reference grid
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(125,155,205,0.15)';
  ctx.beginPath();
  for (let i = 0; i < nx; i += 4) {
    const a = project3D(xs[i], dom.ymin, state.sliceZ), b = project3D(xs[i], dom.ymax, state.sliceZ);
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
  }
  for (let j = 0; j < ny; j += 4) {
    const a = project3D(dom.xmin, ys[j], state.sliceZ), b = project3D(dom.xmax, ys[j], state.sliceZ);
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();

  if (state.surface === 'vectors') {
    drawVectorField3D(dom);
  } else if (state.surface === 'lines') {
    draw3DFieldLines(dom, now);
  } else if (state.surface === 'heatmap') {
    draw3DHeatmap(dom);
  } else {
    // surface quads, painted back-to-front
    const quads = [];
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const corners = [pts[j][i], pts[j][i + 1], pts[j + 1][i + 1], pts[j + 1][i]];
        const avg = (raw[j][i] + raw[j][i + 1] + raw[j + 1][i] + raw[j + 1][i + 1]) / 4;
        const depth = corners.reduce((sum, p) => sum + p.depth, 0) / 4;
        quads.push({ corners, t: (avg / surfaceMaxAbs + 1) / 2, depth });
      }
    }
    quads.sort((a, b) => a.depth - b.depth);
    for (const q of quads) {
      const col = colorForT(q.t);
      ctx.beginPath();
      ctx.moveTo(q.corners[0].x, q.corners[0].y);
      for (let k = 1; k < 4; k++) ctx.lineTo(q.corners[k].x, q.corners[k].y);
      ctx.closePath();
      ctx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},0.9)`;
      ctx.fill();
      ctx.lineWidth = 0.5;
      ctx.strokeStyle = 'rgba(3,7,16,0.22)';
      ctx.stroke();
    }
  }

  // charges sitting on the surface
  for (const c of state.charges) {
    const s = chargeScreen3D(c);
    const ground = project3D(c.x, c.y, state.sliceZ);
    const r = 9 + 3 * Math.sqrt(Math.abs(c.q));
    const isPositive = c.q >= 0;

    ctx.beginPath();
    ctx.moveTo(ground.x, ground.y); ctx.lineTo(s.x, s.y);
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);

    const grad = ctx.createRadialGradient(s.x - 3, s.y - 3, 1, s.x, s.y, r);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.35, isPositive ? '#ff90a1' : '#8fc4ff');
    grad.addColorStop(1, isPositive ? '#c42c46' : '#1f6fd0');
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, 2 * Math.PI);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#fff';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    const zLabel = Math.abs(c.z || 0) > 0.01 ? `  z=${c.z.toFixed(2)}` : '';
    ctx.fillText(formatQ(c.q) + zLabel, s.x, s.y - r - 6);

    if (c.id === state.selectedId) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, r + 5, 0, 2 * Math.PI);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#5ee0c0';
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  ctx.fillStyle = 'rgba(232,237,247,0.8)';
  ctx.font = '12px system-ui, sans-serif';
  ctx.textAlign = 'left';
  const deg = (r) => Math.round(r * 180 / Math.PI);
  const viewName = {
    potential: 'potential surface',
    field: '|E| surface',
    vectors: 'E-field vectors',
    lines: 'E-field lines',
    heatmap: '|E| heatmap',
  }[state.surface] || 'potential surface';
  const panned = Math.abs(state.orbit.panX) + Math.abs(state.orbit.panY) > 0.5;
  ctx.fillText(
    `3D ${viewName}  ·  yaw ${deg(state.orbit.yaw)}°  pitch ${deg(state.orbit.pitch)}°` +
    (Math.abs(state.orbit.roll) > 0.01 ? `  ·  roll ${deg(state.orbit.roll)}°` : '') +
    (panned ? `  ·  panned ${Math.round(state.orbit.panX)},${Math.round(state.orbit.panY)} px` : ''),
    14, 22);
}

function updateReadout() {
  if (!state.cursor) return;
  const cz = state.cursor.z ?? state.sliceZ;
  const f = fieldAt(state.cursor.x, state.cursor.y, cz);
  let angle = (Math.atan2(f.ey, f.ex) * 180 / Math.PI + 360) % 360;
  const compass = COMPASS[Math.round(angle / 22.5) % 16];
  $('roPos').textContent = `${state.cursor.x.toFixed(2)}, ${state.cursor.y.toFixed(2)}, ${cz.toFixed(2)} m`;
  $('roEx').textContent = formatNumber(f.ex) + ' N/C';
  $('roEy').textContent = formatNumber(f.ey) + ' N/C';
  $('roEz').textContent = formatNumber(f.ez) + ' N/C';
  $('roMag').textContent = formatNumber(f.mag) + ' N/C';
  $('roDir').textContent = f.mag < 1e-9 ? '—' : `${angle.toFixed(1)}° · ${compass}`;
}

function render(now) {
  renderCount++;
  if (!W || !H) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#070c17';
  ctx.fillRect(0, 0, W, H);

  if (state.mode === 'threeD') {
    drawThreeD(now);
  } else {
    if (state.showGrid) drawGrid();
    if (state.mode === 'heatmap') drawHeatmap();
    else if (state.mode === 'lines') drawStreamlines(now);
    else drawArrows();
    drawCharges();
  }
  updateReadout();
}

/* --------------------------- render loop --------------------------- */
function scheduleRender() {
  needsRender = true;
  if (!rafId) rafId = requestAnimationFrame(frame);
}
function frame(ts) {
  rafId = 0;
  const animating = state.animate && state.charges.length > 0 &&
    ((state.mode === 'lines') || (state.mode === 'threeD' && state.surface === 'lines'));
  if (needsRender || animating) {
    render(ts);
    needsRender = false;
  }
  if (animating) rafId = requestAnimationFrame(frame);
}

/* ---------------------------- selection ---------------------------- */
function updateSelectionUI() {
  const c = state.charges.find((q) => q.id === state.selectedId);
  $('selectionEmpty').classList.toggle('hidden', !!c);
  $('selectionEditor').classList.toggle('hidden', !c);
  if (!c) return;
  $('qInput').value = c.q.toFixed(2);
  $('xInput').value = c.x.toFixed(2);
  $('yInput').value = c.y.toFixed(2);
  $('zInput').value = (c.z || 0).toFixed(2);
}
function select(id) {
  state.selectedId = id;
  updateSelectionUI();
  scheduleRender();
}
function addCharge(x, y, z = state.sliceZ) {
  const c = { id: nextId++, q: state.sign * state.magnitude, x, y, z };
  state.charges.push(c);
  $('canvasHint').style.opacity = 0;
  setStatus(`Added ${formatQ(c.q)} at (${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}) m`);
  select(c.id);
  return c;
}
function deleteSelected() {
  if (state.selectedId === null) return;
  state.charges = state.charges.filter((c) => c.id !== state.selectedId);
  state.selectedId = null;
  updateSelectionUI();
  if (!state.charges.length) $('canvasHint').style.opacity = 1;
  setStatus('Deleted selected charge');
  scheduleRender();
}
function loadPreset(name) {
  const p = {
    dipole: [[2, -1.5, 0], [-2, 1.5, 0]],
    twoPlus: [[2, -1, 0], [2, 1, 0]],
    twoMinus: [[-2, -1, 0], [-2, 1, 0]],
    quad: [[2, -1, -1], [-2, 1, -1], [2, 1, 1], [-2, -1, 1]],
    zDipole: [[2, 0, 0, -1], [-2, 0, 0, 1]],
  }[name] || [];
  state.charges = p.map(([q, x, y, z = 0]) => ({ id: nextId++, q, x, y, z }));
  state.selectedId = null;
  state.view.cx = 0; state.view.cy = 0;
  $('canvasHint').style.opacity = state.charges.length ? 0 : 1;
  updateSelectionUI();
  scheduleRender();
}

/* ---------------------------- events ---------------------------- */
function localPoint(e) {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

canvas.addEventListener('pointerdown', (e) => {
  const p = localPoint(e);
  canvas.setPointerCapture(e.pointerId);

  if (state.mode === 'threeD') {
    // Alt+drag rolls the camera about the viewing axis.
    if (e.altKey && e.button === 0) {
      dragging = { type: 'roll3d', last: p, moved: false, button: e.button };
      return;
    }
    // Middle-drag, Shift+drag and right-drag always pan the camera.
    if (e.button === 1 || e.shiftKey) {
      dragging = { type: 'pan3d', last: p, moved: false, button: e.button };
      return;
    }
    if (e.button === 2) {
      dragging = { type: 'right3d', last: p, moved: false, button: 2 };
      return;
    }
    const hit = chargeAt3D(p.x, p.y);
    if (hit) {
      select(hit.id);
      dragging = { type: 'charge3d', id: hit.id };
    } else if (state.orbit.drag === 'pan') {
      dragging = { type: 'pan3d', last: p, moved: false, button: e.button };
    } else {
      dragging = { type: 'orbit3d', start: p, moved: false, button: e.button };
    }
    return;
  }

  const hit = chargeAt(p.x, p.y);
  if (e.button === 1 || e.shiftKey) {
    dragging = { type: 'pan', last: p };
    return;
  }
  if (e.button === 2) return;

  if (hit) {
    select(hit.id);
    dragging = { type: 'charge', id: hit.id, offX: p.x - worldToScreen(hit.x, hit.y).x,
                 offY: p.y - worldToScreen(hit.x, hit.y).y };
  } else {
    const w = screenToWorld(p.x, p.y);
    const c = addCharge(w.x, w.y);
    dragging = { type: 'charge', id: c.id, offX: 0, offY: 0 };
  }
});

canvas.addEventListener('pointermove', (e) => {
  const p = localPoint(e);
  const ground = state.mode === 'threeD' ? unproject3D(p.x, p.y) : screenToWorld(p.x, p.y);
  state.cursor = { x: ground.x, y: ground.y, z: state.sliceZ };

  if (dragging && dragging.type === 'roll3d') {
    const dx = p.x - dragging.last.x, dy = p.y - dragging.last.y;
    dragging.total = (dragging.total || 0) + Math.abs(dx) + Math.abs(dy);
    if (dragging.total > 3) dragging.moved = true;
    state.orbit.roll += (dx - dy) * 0.01;
    if (state.orbit.roll > Math.PI) state.orbit.roll -= 2 * Math.PI;
    if (state.orbit.roll < -Math.PI) state.orbit.roll += 2 * Math.PI;
    updateRollUI();
    dragging.last = p;
  } else if (dragging && (dragging.type === 'pan3d' || dragging.type === 'right3d')) {
    const dx = p.x - dragging.last.x, dy = p.y - dragging.last.y;
    dragging.total = (dragging.total || 0) + Math.abs(dx) + Math.abs(dy);
    if (dragging.total > 3) dragging.moved = true;
    state.orbit.panX += dx;
    state.orbit.panY += dy;
    dragging.last = p;
  } else if (dragging && dragging.type === 'orbit3d') {
    const dx = p.x - dragging.start.x, dy = p.y - dragging.start.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) dragging.moved = true;
    if (dragging.moved) {
      state.orbit.yaw += dx * 0.008;
      state.orbit.pitch = clamp(state.orbit.pitch + dy * 0.008, -PITCH_LIMIT, PITCH_LIMIT);
      dragging.start = p;
    }
  } else if (dragging && dragging.type === 'charge3d') {
    const c = state.charges.find((q) => q.id === dragging.id);
    if (c) {
      const w = unproject3D(p.x, p.y);
      c.x = w.x; c.y = w.y;
      updateSelectionUI();
    }
  } else if (dragging) {
    if (dragging.type === 'pan') {
      state.view.cx -= (p.x - dragging.last.x) / state.view.scale;
      state.view.cy += (p.y - dragging.last.y) / state.view.scale;
      dragging.last = p;
    } else {
      const c = state.charges.find((q) => q.id === dragging.id);
      if (c) {
        const w = screenToWorld(p.x - dragging.offX, p.y - dragging.offY);
        c.x = w.x; c.y = w.y;
        updateSelectionUI();
      }
    }
  }
  scheduleRender();
});

canvas.addEventListener('pointerup', (e) => {
  if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  if (dragging && dragging.type === 'right3d' && !dragging.moved) {
    const p = localPoint(e);
    const hit = chargeAt3D(p.x, p.y);
    if (hit) { select(hit.id); deleteSelected(); }
  } else if (dragging && (dragging.type === 'orbit3d' || dragging.type === 'pan3d') &&
             !dragging.moved && dragging.button === 0) {
    const p = localPoint(e);
    const w = unproject3D(p.x, p.y);
    addCharge(w.x, w.y);
  }
  dragging = null;
});
canvas.addEventListener('pointerleave', () => {
  state.cursor = null;
  ['roPos', 'roEx', 'roEy', 'roEz', 'roMag', 'roDir'].forEach((id) => $(id).textContent = '—');
});
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (state.mode === 'threeD') return; // right-click delete is handled on pointerup
  const p = localPoint(e);
  const hit = chargeAt(p.x, p.y);
  if (hit) { select(hit.id); deleteSelected(); }
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (state.mode === 'threeD') {
    state.orbit.zoom = clamp(state.orbit.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12), 0.4, 4);
    scheduleRender();
    return;
  }
  const p = localPoint(e);
  const before = screenToWorld(p.x, p.y);
  state.view.scale = clamp(state.view.scale * (e.deltaY < 0 ? 1.12 : 1 / 1.12), 12, 4000);
  const after = screenToWorld(p.x, p.y);
  state.view.cx += before.x - after.x;
  state.view.cy += before.y - after.y;
  scheduleRender();
}, { passive: false });

document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); }
  if (e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); toggleFullscreen(); return; }
  if (e.key === 'Escape') {
    if (isFullscreen()) { document.exitFullscreen?.(); return; }
    select(null);
  }
  if (e.key.toLowerCase() === 'f') resetView();
});

$('signPicker').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-sign]');
  if (!b) return;
  state.sign = Number(b.dataset.sign);
  [...$('signPicker').children].forEach((x) => x.classList.toggle('active', x === b));
});

$('magnitude').addEventListener('input', (e) => {
  state.magnitude = Math.pow(10, Number(e.target.value));
  $('magnitudeValue').textContent = formatQ(state.magnitude);
});

$('modePicker').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-mode]');
  if (!b) return;
  state.mode = b.dataset.mode;
  [...$('modePicker').children].forEach((x) => x.classList.toggle('active', x === b));
  $('modeBadge').textContent = b.textContent.toUpperCase();
  $('threeDControls').classList.toggle('hidden', state.mode !== 'threeD');
  setStatus(state.mode === 'threeD'
    ? '3D view: drag to rotate, Shift/right-drag to roam, click to add a charge.'
    : 'Click the canvas to place a charge.');
  scheduleRender();
});

$('surfacePicker').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-surface]');
  if (!b) return;
  state.surface = b.dataset.surface;
  [...$('surfacePicker').children].forEach((x) => x.classList.toggle('active', x === b));
  $('surfaceValue').textContent = {
    potential: 'Potential V', field: 'Field |E|', vectors: 'E vectors',
    lines: 'Field lines', heatmap: 'Heatmap',
  }[state.surface] || 'Potential V';
  scheduleRender();
});

$('dragPicker').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-drag]');
  if (!b) return;
  state.orbit.drag = b.dataset.drag;
  [...$('dragPicker').children].forEach((x) => x.classList.toggle('active', x === b));
  setStatus(state.orbit.drag === 'pan'
    ? '3D pan mode: drag empty space to roam the camera.'
    : '3D rotate mode: drag empty space to orbit the camera.');
  scheduleRender();
});

function updateRollUI() {
  const d = Math.round(state.orbit.roll * 180 / Math.PI);
  $('rollValue').textContent = d + '°';
  $('roll').value = String(d);
}
$('roll').addEventListener('input', (e) => {
  state.orbit.roll = Number(e.target.value) * Math.PI / 180;
  $('rollValue').textContent = e.target.value + '°';
  scheduleRender();
});

$('density').addEventListener('input', (e) => {
  state.density = Number(e.target.value);
  $('densityValue').textContent = state.density <= 18 ? 'high' : state.density <= 30 ? 'medium' : 'low';
  scheduleRender();
});
$('animate').addEventListener('change', (e) => { state.animate = e.target.checked; scheduleRender(); });
$('showGrid').addEventListener('change', (e) => { state.showGrid = e.target.checked; scheduleRender(); });

document.querySelectorAll('[data-preset]').forEach((b) =>
  b.addEventListener('click', () => loadPreset(b.dataset.preset)));
$('clearButton').addEventListener('click', loadPreset.bind(null, 'none'));
$('deleteButton').addEventListener('click', deleteSelected);

['qInput', 'xInput', 'yInput', 'zInput'].forEach((id) => {
  $(id).addEventListener('input', () => {
    const c = state.charges.find((q) => q.id === state.selectedId);
    if (!c) return;
    const q = parseFloat($('qInput').value);
    const x = parseFloat($('xInput').value);
    const y = parseFloat($('yInput').value);
    const z = parseFloat($('zInput').value);
    if (Number.isFinite(q)) c.q = q;
    if (Number.isFinite(x)) c.x = x;
    if (Number.isFinite(y)) c.y = y;
    if (Number.isFinite(z)) c.z = z;
    scheduleRender();
  });
});

$('sliceZ').addEventListener('input', (e) => {
  state.sliceZ = Number(e.target.value);
  $('sliceZValue').textContent = state.sliceZ.toFixed(2) + ' m';
  scheduleRender();
});

function zoom(factor) {
  state.view.scale = clamp(state.view.scale * factor, 12, 4000);
  scheduleRender();
}
function resetView() {
  state.view.cx = 0; state.view.cy = 0;
  state.view.scale = clamp(Math.min(W, H) / 10, 30, 200);
  state.orbit.yaw = -0.7; state.orbit.pitch = 0.78; state.orbit.roll = 0; state.orbit.zoom = 1;
  state.orbit.panX = 0; state.orbit.panY = 0;
  updateRollUI();
  scheduleRender();
}
$('zoomIn').addEventListener('click', () => zoom(1.25));
$('zoomOut').addEventListener('click', () => zoom(1 / 1.25));
$('resetView').addEventListener('click', resetView);

/* ------------------------------ fullscreen ------------------------------ */
function isFullscreen() { return document.fullscreenElement === wrap; }
function toggleFullscreen() {
  if (isFullscreen()) {
    document.exitFullscreen?.();
  } else if (wrap.requestFullscreen) {
    wrap.requestFullscreen().catch((err) => setStatus('Fullscreen failed: ' + err.message, true));
  } else {
    setStatus('Fullscreen is not supported by this browser.', true);
  }
}
$('fullscreenBtn').addEventListener('click', toggleFullscreen);
$('exitFullscreen').addEventListener('click', toggleFullscreen);
document.addEventListener('fullscreenchange', () => {
  const active = isFullscreen();
  $('fullscreenBtn').textContent = active ? 'Exit fullscreen' : 'Fullscreen';
  setStatus(active
    ? 'Fullscreen on — press Esc or the exit button to return.'
    : 'Fullscreen off.');
  resize();
  scheduleRender();
});

/* ------------------------------ startup ------------------------------ */
window.__efl = {
  state, addCharge, fieldAt, potentialAt, loadPreset, screenToWorld, worldToScreen,
  project3D, unproject3D, chargeAt3D, scheduleRender,
  get renderCount() { return renderCount; },
  get resizeCount() { return resizeCount; },
  get size() { return { W, H, dpr, canvasW: canvas.width, canvasH: canvas.height }; },
};

new ResizeObserver(resize).observe(wrap);
resize();
resetView();
$('magnitude').dispatchEvent(new Event('input')); // sync state + label with the slider's initial position
loadPreset('dipole');
