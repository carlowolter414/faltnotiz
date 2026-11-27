// Pinsel, Strich-Konturen (als SVG-Pfaddaten) und Geometrie-Helfer.
// Reines Modul ohne DOM.

import { uid } from './model.js';

const NIB = -Math.PI / 4; // Füller-Federwinkel

export const BRUSHES = {
  fineliner: { name: 'Fineliner', pressure: 0, smoothing: 0.25, alpha: 1, widths: [1.2, 2, 3.2] },
  ballpoint: { name: 'Kugelschreiber', pressure: 0.35, smoothing: 0.35, alpha: 1, widths: [1.2, 1.9, 2.8] },
  fountain: { name: 'Füller', pressure: 0.6, smoothing: 0.4, alpha: 1, nib: true, widths: [2.4, 3.8, 5.6] },
  pencil: { name: 'Bleistift', pressure: 0.7, smoothing: 0.3, alpha: 0.72, widths: [1.4, 2.4, 4] },
  marker: { name: 'Textmarker', pressure: 0, smoothing: 0.5, alpha: 0.38, marker: true, widths: [10, 16, 24] },
};

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function radiusAt(brush, width, pressure, angle) {
  let w = width;
  if (brush.pressure) w *= clamp(1 - brush.pressure + brush.pressure * pressure * 2, 0.2, 2);
  if (brush.nib) w *= 0.28 + 0.92 * Math.abs(Math.sin(angle - NIB));
  return Math.max(w / 2, 0.12);
}

const r2 = (v) => Math.round(v * 100) / 100;

function circle(x, y, r) {
  const a = r2(x + r);
  const b = r2(x - r);
  const yy = r2(y);
  const rr = r2(r);
  return `M${a} ${yy}A${rr} ${rr} 0 1 1 ${b} ${yy}A${rr} ${rr} 0 1 1 ${a} ${yy}Z`;
}

/**
 * Breitenverlauf glätten: zwei Durchgänge eines [1,2,1]-Filters und danach die
 * Änderung pro Strecke begrenzen. Verhindert "perlige" Striche bei
 * schwankendem Stiftdruck.
 */
function smoothRadii(R, P) {
  const n = R.length;
  if (n < 3) return;
  for (let pass = 0; pass < 2; pass++) {
    let prev = R[0];
    for (let i = 1; i < n - 1; i++) {
      const cur = R[i];
      R[i] = (prev + 2 * cur + R[i + 1]) / 4;
      prev = cur;
    }
  }
  for (let dir = 0; dir < 2; dir++) {
    for (let k = 1; k < n; k++) {
      const i = dir ? n - 1 - k : k;
      const j = dir ? i + 1 : i - 1;
      const len = Math.hypot(P[3 * i] - P[3 * j], P[3 * i + 1] - P[3 * j + 1]);
      const maxR = R[j] + 0.25 * len + 0.02;
      if (R[i] > maxR) R[i] = maxR;
    }
  }
}

/**
 * Kontur eines Strichs als SVG-Pfaddaten: Kreise an den Punkten und
 * Vierecke zwischen den Punkten, alle im Uhrzeigersinn -> Vereinigung
 * per nonzero-Füllregel. Funktioniert für Canvas (Path2D) und SVG-Export.
 */
export function strokeToPathData(s) {
  const brush = BRUSHES[s.tool] || BRUSHES.fineliner;
  const P = s.pts;
  const n = P.length / 3;
  if (n === 0) return '';
  const R = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    const ang = Math.atan2(P[3 * b + 1] - P[3 * a + 1], P[3 * b] - P[3 * a]);
    R[i] = radiusAt(brush, s.width, P[3 * i + 2], ang);
  }
  smoothRadii(R, P);
  if (n === 1) return circle(P[0], P[1], R[0]);
  let d = '';
  let prevDir = null;
  for (let i = 0; i < n; i++) {
    const x = P[3 * i];
    const y = P[3 * i + 1];
    let needCircle = i === 0 || i === n - 1;
    if (i < n - 1) {
      const nx = P[3 * i + 3];
      const ny = P[3 * i + 4];
      const dx = nx - x;
      const dy = ny - y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-6) {
        const ux = dx / len;
        const uy = dy / len;
        if (prevDir) {
          const turn = Math.acos(clamp(prevDir[0] * ux + prevDir[1] * uy, -1, 1));
          if (turn * R[i] > 0.2) needCircle = true;
        }
        prevDir = [ux, uy];
        const ox = uy;
        const oy = -ux;
        const ra = R[i];
        const rb = R[i + 1];
        d += `M${r2(x + ox * ra)} ${r2(y + oy * ra)}L${r2(nx + ox * rb)} ${r2(ny + oy * rb)}L${r2(nx - ox * rb)} ${r2(
          ny - oy * rb
        )}L${r2(x - ox * ra)} ${r2(y - oy * ra)}Z`;
      }
    }
    if (needCircle) d += circle(x, y, R[i]);
  }
  return d;
}

export function computeBBox(pts, width) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    const x = pts[i];
    const y = pts[i + 1];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const pad = width * 1.05 + 0.5;
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}

export function makeStroke({ tool, color, width, pts, z, id }) {
  const q = new Array(pts.length);
  for (let i = 0; i < pts.length; i += 3) {
    q[i] = r2(pts[i]);
    q[i + 1] = r2(pts[i + 1]);
    q[i + 2] = Math.round(pts[i + 2] * 1000) / 1000;
  }
  return { id: id || uid(), z, tool, color, width, pts: q, bbox: computeBBox(q, width) };
}

/** Kopie eines Strichs mit neuen Punkten/Eigenschaften (Striche sind unveränderlich). */
export function withChanges(s, changes) {
  const n = { ...s, ...changes };
  n.bbox = computeBBox(n.pts, n.width);
  return n;
}

/* ------------------------------------------------------------------ */
/* Abstände, Treffer                                                    */
/* ------------------------------------------------------------------ */

export function distSqToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = clamp(t, 0, 1);
  const x = ax + t * dx - px;
  const y = ay + t * dy - py;
  return x * x + y * y;
}

export function pointInPolygon(x, y, poly) {
  // poly: flaches Array [x0,y0,x1,y1,...]
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[2 * i];
    const yi = poly[2 * i + 1];
    const xj = poly[2 * j];
    const yj = poly[2 * j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Fügt Zwischenpunkte ein, sodass kein Abstand größer als step ist. */
export function resample(pts, step) {
  const out = [pts[0], pts[1], pts[2]];
  for (let i = 3; i < pts.length; i += 3) {
    const ax = pts[i - 3];
    const ay = pts[i - 2];
    const ap = pts[i - 1];
    const bx = pts[i];
    const by = pts[i + 1];
    const bp = pts[i + 2];
    const len = Math.hypot(bx - ax, by - ay);
    const k = Math.ceil(len / step);
    for (let j = 1; j < k; j++) {
      const t = j / k;
      out.push(ax + (bx - ax) * t, ay + (by - ay) * t, ap + (bp - ap) * t);
    }
    out.push(bx, by, bp);
  }
  return out;
}

/** Teilt Punkte in zusammenhängende Läufe, in denen keep(i) wahr ist. */
export function splitRuns(pts, keep) {
  const runs = [];
  let cur = [];
  for (let i = 0; i < pts.length / 3; i++) {
    if (keep(i)) cur.push(pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]);
    else if (cur.length) {
      runs.push(cur);
      cur = [];
    }
  }
  if (cur.length) runs.push(cur);
  return runs;
}

export function pathLength(pts) {
  let l = 0;
  for (let i = 3; i < pts.length; i += 3) l += Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]);
  return l;
}

/* ------------------------------------------------------------------ */
/* Formerkennung                                                        */
/* ------------------------------------------------------------------ */

function rdp(points, eps) {
  // points: [[x,y],...]
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD = 0;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distSqToSeg(points[i][0], points[i][1], points[a][0], points[a][1], points[b][0], points[b][1]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0 && maxD > eps * eps) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function densify(corners, closed, step, pressure) {
  const out = [];
  const list = closed ? [...corners, corners[0]] : corners;
  for (let i = 0; i < list.length - 1; i++) {
    const [ax, ay] = list[i];
    const [bx, by] = list[i + 1];
    const k = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let j = 0; j < k; j++) {
      const t = j / k;
      out.push(ax + (bx - ax) * t, ay + (by - ay) * t, pressure);
    }
  }
  const last = list[list.length - 1];
  out.push(last[0], last[1], pressure);
  return out;
}

function interiorAngle(a, b, c) {
  const v1x = a[0] - b[0];
  const v1y = a[1] - b[1];
  const v2x = c[0] - b[0];
  const v2y = c[1] - b[1];
  const l = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (l === 0) return Math.PI;
  return Math.acos(clamp((v1x * v2x + v1y * v2y) / l, -1, 1));
}

/** Gerade Linie von a nach b als Punkte. */
export function linePoints(ax, ay, bx, by, pressure = 0.5, step = 3) {
  return densify(
    [
      [ax, ay],
      [bx, by],
    ],
    false,
    step,
    pressure
  );
}

/**
 * Erkennt eine Form in einem gezeichneten Strich (flache Punkte x,y,p).
 * Ergebnis: {type, pts} oder null.
 */
export function recognizeShape(pts) {
  const n = pts.length / 3;
  if (n < 4) return null;
  const P = [];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let psum = 0;
  for (let i = 0; i < n; i++) {
    const x = pts[3 * i];
    const y = pts[3 * i + 1];
    P.push([x, y]);
    psum += pts[3 * i + 2];
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const pressure = clamp(psum / n, 0.3, 0.7);
  const w = x1 - x0;
  const h = y1 - y0;
  const diag = Math.hypot(w, h);
  if (diag < 8) return null;
  const len = pathLength(pts);
  const step = Math.max(2, diag / 60);
  const start = P[0];
  const end = P[n - 1];
  const gap = Math.hypot(end[0] - start[0], end[1] - start[1]);

  // Linie
  let maxDev = 0;
  for (const p of P) maxDev = Math.max(maxDev, Math.sqrt(distSqToSeg(p[0], p[1], start[0], start[1], end[0], end[1])));
  if (gap > 0.5 * len && maxDev < Math.max(3, 0.07 * gap)) {
    return { type: 'line', pts: linePoints(start[0], start[1], end[0], end[1], pressure, step) };
  }

  const closed = gap < Math.max(0.22 * diag, 6);
  const eps = Math.max(3, 0.06 * diag);
  if (closed) {
    let corners = rdp([...P, start], eps);
    corners.pop(); // Startpunkt doppelt
    // Ecken mit fast gestrecktem Winkel entfernen (z. B. Startpunkt mitten auf einer Kante)
    let changed = true;
    while (changed && corners.length > 3) {
      changed = false;
      for (let i = 0; i < corners.length; i++) {
        const a = corners[(i - 1 + corners.length) % corners.length];
        const b = corners[i];
        const c = corners[(i + 1) % corners.length];
        if (interiorAngle(a, b, c) > (155 * Math.PI) / 180) {
          corners.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    // Rundheit: mittlere Abweichung vom Ellipsen-Umriss
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const rx = Math.max(w / 2, 1);
    const ry = Math.max(h / 2, 1);
    let ellErr = 0;
    for (const p of P) ellErr += Math.abs(Math.hypot((p[0] - cx) / rx, (p[1] - cy) / ry) - 1);
    ellErr /= P.length;

    if (corners.length === 3 && ellErr > 0.08) {
      return { type: 'triangle', pts: densify(corners, true, step, pressure) };
    }
    if (corners.length === 4 && ellErr > 0.06) {
      const axis = corners.every((c, i) => {
        const d = corners[(i + 1) % 4];
        const a = Math.abs(Math.atan2(d[1] - c[1], d[0] - c[0])) % (Math.PI / 2);
        return a < 0.21 || a > Math.PI / 2 - 0.21;
      });
      const rect = axis
        ? [
            [x0, y0],
            [x1, y0],
            [x1, y1],
            [x0, y1],
          ]
        : corners;
      return { type: 'rect', pts: densify(rect, true, step, pressure) };
    }
    if (ellErr < 0.2) {
      let a = rx;
      let b = ry;
      if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.18) a = b = (rx + ry) / 2;
      const k = Math.max(32, Math.round((Math.PI * (a + b)) / step));
      const out = [];
      for (let i = 0; i <= k; i++) {
        const t = (i / k) * Math.PI * 2 - Math.PI / 2;
        out.push(cx + a * Math.cos(t), cy + b * Math.sin(t), pressure);
      }
      return { type: a === b ? 'circle' : 'ellipse', pts: out };
    }
    return null;
  }

  // Offener Linienzug (z. B. Winkel, Zickzack)
  const poly = rdp(P, eps);
  if (poly.length >= 3 && poly.length <= 6) {
    return { type: 'polyline', pts: densify(poly, false, step, pressure) };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Affine Transformation                                                */
/* ------------------------------------------------------------------ */

// Matrix [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f
export const IDENTITY = [1, 0, 0, 1, 0, 0];

export function mul(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
export const translate = (x, y) => [1, 0, 0, 1, x, y];
export const scale = (k) => [k, 0, 0, k, 0, 0];
export const rotate = (a) => [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
export const around = (m, cx, cy) => mul(translate(cx, cy), mul(m, translate(-cx, -cy)));
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const matScale = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
