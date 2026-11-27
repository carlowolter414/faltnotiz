// Faltnotiz – Hauptmodul: Ansicht, Eingabe (Stift/Finger), Werkzeuge, Falten, Speichern.

import {
  PAGE_W,
  A4_H,
  UNITS_PER_MM,
  uid,
  createDoc,
  buildLayout,
  mapToDisplay,
  mapToContent,
  mapToContentEx,
  isHidden,
  contentRangeForDisplay,
  visibleLength,
  contentBottom,
  addStrokes,
  removeStrokes,
  History,
} from './model.js';
import {
  BRUSHES,
  clamp,
  makeStroke,
  withChanges,
  distSqToSeg,
  pointInPolygon,
  resample,
  splitRuns,
  recognizeShape,
  linePoints,
  pathLength,
  translate,
  scale as scaleM,
  rotate as rotateM,
  around,
  apply as applyM,
  matScale,
} from './geometry.js';
import { renderScene, renderLiveStroke, edgeTabRect, formatLen } from './render.js';
import { THEMES, resolveColor } from './theme.js';
import * as store from './storage.js';
import { moveSection } from './sections.js';
import { initUI } from './ui.js';

/* ------------------------------------------------------------------ */
/* Zustand                                                             */
/* ------------------------------------------------------------------ */

const INK_TOOLS = ['fineliner', 'ballpoint', 'fountain', 'pencil', 'marker'];
const RULER_HALF = 42;
const RULER_SNAP = 26;

const DEFAULT_SETTINGS = {
  tool: 'fineliner',
  tools: {
    fineliner: { color: 'ink', width: 2 },
    ballpoint: { color: 'blue', width: 1.9 },
    fountain: { color: 'ink', width: 3.8 },
    pencil: { color: 'gray', width: 2.4 },
    marker: { color: 'm-yellow', width: 16 },
  },
  eraser: { mode: 'stroke', size: 18 },
  fingerDraw: false,
  shapes: true,
  lastDoc: null,
};

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem('faltnotiz.settings') || 'null');
    if (s) return { ...DEFAULT_SETTINGS, ...s, tools: { ...DEFAULT_SETTINGS.tools, ...(s.tools || {}) }, eraser: { ...DEFAULT_SETTINGS.eraser, ...(s.eraser || {}) } };
  } catch (_) {
    /* privat/gesperrt */
  }
  return structuredClone(DEFAULT_SETTINGS);
}

export const app = {
  doc: null,
  history: null,
  layout: buildLayout([]),
  view: { x: 0, y: 0, z: 1 },
  settings: loadSettings(),
  selection: null,
  clipboard: null,
  anim: null,
  blockInput: false,
  ruler: { visible: false, cx: 0, cy: 0, angle: 0 },
  hover: null,
  ui: null,
};

function saveSettings() {
  try {
    localStorage.setItem('faltnotiz.settings', JSON.stringify(app.settings));
  } catch (_) {
    /* egal */
  }
}

/* ------------------------------------------------------------------ */
/* Canvas, Ansicht, Render-Schleife                                    */
/* ------------------------------------------------------------------ */

const stage = document.getElementById('stage');
const mainC = document.getElementById('main');
const ovC = document.getElementById('overlay');
const mctx = mainC.getContext('2d');
const octx = ovC.getContext('2d');
let W = 0;
let H = 0;
let DPR = 1;
let lastFit = 0;

const isFocus = () => document.body.classList.contains('focus');
const fitZoom = () => Math.max(0.2, (W - (isFocus() ? 0 : W > 700 ? 48 : 16)) / PAGE_W);
const zMin = () => fitZoom() * 0.35;
const zMax = () => fitZoom() * 12;

function resize() {
  const r = stage.getBoundingClientRect();
  W = r.width;
  H = r.height;
  DPR = Math.min(window.devicePixelRatio || 1, 3);
  for (const c of [mainC, ovC]) {
    c.width = Math.round(W * DPR);
    c.height = Math.round(H * DPR);
  }
  const newFit = fitZoom();
  if (lastFit) app.view.z *= newFit / lastFit;
  lastFit = newFit;
  if (!app.ruler.cx) {
    app.ruler.cx = W / 2;
    app.ruler.cy = H / 2;
  }
  clampView();
  invalidate();
}

function fitView() {
  app.view.z = fitZoom();
  app.view.y = -16 / app.view.z;
  clampView();
}

function displayEnd() {
  return mapToDisplay(app.layout, contentBottom(app.doc) + A4_H);
}

function clampView() {
  if (!app.doc) return;
  const v = app.view;
  v.z = clamp(v.z, zMin(), zMax());
  const visW = W / v.z;
  if (PAGE_W <= visW + 1 / v.z) v.x = -(visW - PAGE_W) / 2;
  else v.x = clamp(v.x, -24 / v.z, PAGE_W - visW + 24 / v.z);
  const maxY = Math.max(0, displayEnd() - (H / v.z) * 0.5);
  const minY = Math.min(-60 / v.z, -(H / v.z - A4_H) / 2);
  v.y = clamp(v.y, minY, maxY);
}

const toDisplay = (p) => ({ x: p.x / app.view.z + app.view.x, y: p.y / app.view.z + app.view.y });
const toScreen = (x, y) => ({ x: (x - app.view.x) * app.view.z, y: (y - app.view.y) * app.view.z });

function relayout() {
  app.layout = buildLayout(app.doc.folds, app.anim ? app.anim.region : null);
}

let raf = 0;
let dirtyMain = false;
let dirtyOv = false;
const animators = new Set();

export function invalidate(main = true, ov = true) {
  dirtyMain = dirtyMain || main;
  dirtyOv = dirtyOv || ov;
  if (!raf) raf = requestAnimationFrame(frame);
}

function frame(t) {
  raf = 0;
  if (!app.doc) return;
  if (animators.size) {
    for (const a of [...animators]) if (a(t) === false) animators.delete(a);
    dirtyMain = dirtyOv = true;
  }
  if (dirtyMain) {
    dirtyMain = false;
    renderScene({
      ctx: mctx,
      w: W,
      h: H,
      dpr: DPR,
      view: app.view,
      doc: app.doc,
      layout: app.layout,
      dragFoldId: sectionDrag && sectionDrag.dragging ? sectionDrag.fold.id : null,
    });
    app.ui && app.ui.positionSelectionMenu();
  }
  if (dirtyOv) {
    dirtyOv = false;
    drawOverlay();
  }
  if (animators.size) raf = requestAnimationFrame(frame);
}

const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);

function animate(dur, step, done) {
  const t0 = performance.now();
  const fn = (t) => {
    const k = clamp((t - t0) / dur, 0, 1);
    step(ease(k));
    if (k >= 1) {
      done && done();
      return false;
    }
    return true;
  };
  animators.add(fn);
  invalidate();
  return fn;
}

function tweenView(target, dur = 280) {
  const s = { ...app.view };
  animate(dur, (k) => {
    app.view.z = s.z * Math.pow(target.z / s.z, k);
    app.view.x = s.x + (target.x - s.x) * k;
    app.view.y = s.y + (target.y - s.y) * k;
    clampView();
  });
}

export function zoomToRect(x0, y0, x1, y1) {
  const z = clamp(Math.min((W * 0.86) / Math.max(x1 - x0, 1), (H * 0.7) / Math.max(y1 - y0, 1)), zMin(), zMax());
  tweenView({ z, x: (x0 + x1) / 2 - W / (2 * z), y: (y0 + y1) / 2 - H / (2 * z) });
}

/** Vollbild: Werkzeugleiste ausblenden, Seite randlos; echtes Vollbild, wo der Browser es erlaubt. */
export function toggleFocus(on = !isFocus()) {
  document.body.classList.toggle('focus', on);
  const de = document.documentElement;
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  try {
    if (on && !standalone) {
      const req = de.requestFullscreen || de.webkitRequestFullscreen;
      if (req && !document.fullscreenElement && !document.webkitFullscreenElement) {
        const r = req.call(de);
        if (r && r.catch) r.catch(() => {});
      }
    } else if (!on && (document.fullscreenElement || document.webkitFullscreenElement)) {
      const ex = document.exitFullscreen || document.webkitExitFullscreen;
      if (ex) {
        const r = ex.call(document);
        if (r && r.catch) r.catch(() => {});
      }
    }
  } catch (_) {
    /* nicht unterstützt */
  }
  app.ui && app.ui.closePopovers();
  resize(); // Zoom an die neue (randlose) Seitenbreite anpassen
}

/** Ganze A4-Seite (Breite und Höhe) auf den Bildschirm bringen. */
export function fitPage() {
  const z = Math.min(W / PAGE_W, H / A4_H) * 0.98;
  const center = app.view.y + H / (2 * app.view.z);
  const pageTop = Math.max(0, Math.floor(center / A4_H) * A4_H);
  tweenView({ z, x: 0, y: pageTop - (H / z - A4_H) / 2 });
}

export function resetZoom() {
  const z = fitZoom();
  const cy = app.view.y + H / (2 * app.view.z);
  tweenView({ z, x: 0, y: cy - H / (2 * z) });
}

/* ------------------------------------------------------------------ */
/* Overlay: lebender Strich, Lasso, Auswahl, Lineal, Falz-Vorschau      */
/* ------------------------------------------------------------------ */

function drawOverlay() {
  const ctx = octx;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const T = THEMES[app.doc.theme];
  const dark = app.doc.theme === 'dark';

  if (app.ruler.visible) drawRuler(ctx, dark);

  if (act && act.kind === 'ink' && act.pts.length) {
    renderLiveStroke(ctx, { tool: act.tool, color: act.color, width: act.width, pts: act.pts }, app.view, DPR, app.doc.theme);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }

  if (act && act.kind === 'lasso' && act.poly.length > 2) {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < act.poly.length; i += 2) {
      const s = toScreen(act.poly[i], act.poly[i + 1]);
      i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y);
    }
    ctx.fillStyle = dark ? 'rgba(61,155,255,0.10)' : 'rgba(10,132,255,0.07)';
    ctx.fill();
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = T.accent;
    ctx.stroke();
    ctx.restore();
  }

  if (app.selection) drawSelection(ctx, T);

  if (act && act.kind === 'fold') {
    const hs = toScreen(0, act.hinge);
    const x0 = toScreen(0, 0).x;
    const x1 = toScreen(PAGE_W, 0).x;
    ctx.save();
    if (!act.started) {
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = T.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x0, hs.y);
      ctx.lineTo(x1, hs.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (act.started) {
      const label = act.len >= 5 * UNITS_PER_MM ? `${formatLen(act.len)} einklappen` : 'weiter ziehen …';
      ctx.font = '600 13px -apple-system, system-ui, sans-serif';
      const tw = ctx.measureText(label).width + 20;
      const lx = clamp(act.px - tw / 2, 8, W - tw - 8);
      const ly = act.py + (act.cur < act.hinge ? -44 : 18);
      ctx.fillStyle = T.accent;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(lx, ly, tw, 26, 13) : ctx.rect(lx, ly, tw, 26);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + 10, ly + 13.5);
    } else {
      ctx.fillStyle = T.accent;
      ctx.beginPath();
      ctx.arc(clamp(act.px, x0, x1), hs.y, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Abschnitt verschieben: Ziellinie
  if (sectionDrag && sectionDrag.dragging) {
    const { d } = sectionTarget(sectionDrag);
    const y = toScreen(0, d).y;
    const x0 = toScreen(0, 0).x;
    const x1 = toScreen(PAGE_W, 0).x;
    ctx.save();
    ctx.strokeStyle = T.accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
    const label = `${sectionDrag.fold.name || 'Abschnitt'} hierher`;
    ctx.font = '600 13px -apple-system, system-ui, sans-serif';
    const tw = ctx.measureText(label).width + 22;
    const lx = clamp(sectionDrag.p.x - tw - 20, 8, W - tw - 8);
    ctx.fillStyle = T.accent;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(lx, y - 14, tw, 28, 14) : ctx.rect(lx, y - 14, tw, 28);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, lx + 11, y + 0.5);
    ctx.restore();
  }

  // Schwebender Stift (Apple Pencil Hover) / Maus
  if (app.hover && !act) {
    const p = app.hover;
    ctx.save();
    if (app.settings.tool === 'eraser') {
      ctx.strokeStyle = dark ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, app.settings.eraser.size, 0, Math.PI * 2);
      ctx.stroke();
    } else if (INK_TOOLS.includes(app.settings.tool)) {
      const ts = app.settings.tools[app.settings.tool];
      ctx.fillStyle = resolveColor(ts.color, app.doc.theme);
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(1.5, (ts.width / 2) * app.view.z), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function rulerAxes() {
  const a = app.ruler.angle;
  return { ux: Math.cos(a), uy: Math.sin(a), nx: -Math.sin(a), ny: Math.cos(a) };
}

function rulerLocal(p) {
  const { ux, uy, nx, ny } = rulerAxes();
  const dx = p.x - app.ruler.cx;
  const dy = p.y - app.ruler.cy;
  return { along: dx * ux + dy * uy, across: dx * nx + dy * ny };
}

function drawRuler(ctx, dark) {
  const r = app.ruler;
  const L = Math.hypot(W, H) * 1.2;
  ctx.save();
  ctx.translate(r.cx, r.cy);
  ctx.rotate(r.angle);
  ctx.fillStyle = dark ? 'rgba(70,70,78,0.82)' : 'rgba(235,235,240,0.86)';
  ctx.shadowColor = 'rgba(0,0,0,0.25)';
  ctx.shadowBlur = 10;
  ctx.fillRect(-L / 2, -RULER_HALF, L, RULER_HALF * 2);
  ctx.shadowBlur = 0;
  ctx.strokeStyle = dark ? 'rgba(255,255,255,0.8)' : 'rgba(0,0,0,0.7)';
  ctx.lineWidth = 1;
  const mm = UNITS_PER_MM * app.view.z;
  const stepMul = mm < 3 ? 5 : 1;
  ctx.beginPath();
  for (let i = -Math.floor(L / 2 / mm); i * mm < L / 2; i += stepMul) {
    const x = i * mm;
    const len = i % 10 === 0 ? 14 : i % 5 === 0 ? 9 : 5;
    ctx.moveTo(x, -RULER_HALF);
    ctx.lineTo(x, -RULER_HALF + len);
    ctx.moveTo(x, RULER_HALF);
    ctx.lineTo(x, RULER_HALF - len);
  }
  ctx.stroke();
  ctx.fillStyle = dark ? '#fff' : '#222';
  ctx.font = '600 13px -apple-system, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let deg = Math.round(((-r.angle * 180) / Math.PI) % 360);
  if (deg < 0) deg += 360;
  ctx.fillText(`${deg}°`, 0, 0);
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Auswahl                                                              */
/* ------------------------------------------------------------------ */

function selectedStrokes() {
  if (!app.selection) return [];
  return app.doc.strokes.filter((s) => app.selection.ids.has(s.id));
}

function strokeDisplayBBox(s, acc) {
  const P = s.pts;
  const pad = s.width * 0.8;
  for (let i = 0; i < P.length; i += 3) {
    if (isHidden(app.layout, P[i + 1])) continue;
    const y = mapToDisplay(app.layout, P[i + 1]);
    acc[0] = Math.min(acc[0], P[i] - pad);
    acc[1] = Math.min(acc[1], y - pad);
    acc[2] = Math.max(acc[2], P[i] + pad);
    acc[3] = Math.max(acc[3], y + pad);
  }
  return acc;
}

function updateSelectionBBox() {
  const sel = app.selection;
  if (!sel) return;
  const acc = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of selectedStrokes()) strokeDisplayBBox(s, acc);
  if (!isFinite(acc[0])) {
    app.selection = null;
    return;
  }
  sel.bbox = acc;
  sel.matrix = null;
}

export function setSelection(ids) {
  app.selection = ids && ids.size ? { ids, bbox: null, matrix: null } : null;
  updateSelectionBBox();
  app.ui && app.ui.updateSelectionMenu();
  invalidate(false, true);
}

export function clearSelection() {
  if (!app.selection) return;
  setSelection(null);
}

function selectionCorners() {
  const b = app.selection.bbox;
  const m = app.selection.matrix;
  const pts = [
    [b[0], b[1]],
    [b[2], b[1]],
    [b[2], b[3]],
    [b[0], b[3]],
  ];
  return pts.map(([x, y]) => {
    const q = m ? applyM(m, x, y) : [x, y];
    return toScreen(q[0], q[1]);
  });
}

function drawSelection(ctx, T) {
  const c = selectionCorners();
  ctx.save();
  ctx.strokeStyle = T.accent;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  c.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#fff';
  for (const p of c) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  const top = rotHandlePos(c);
  ctx.beginPath();
  ctx.moveTo((c[0].x + c[1].x) / 2, (c[0].y + c[1].y) / 2);
  ctx.lineTo(top.x, top.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(top.x, top.y, 8, 0, Math.PI * 2);
  ctx.fillStyle = T.accent;
  ctx.fill();
  ctx.restore();
}

function rotHandlePos(c) {
  const mx = (c[0].x + c[1].x) / 2;
  const my = (c[0].y + c[1].y) / 2;
  const ex = c[1].x - c[0].x;
  const ey = c[1].y - c[0].y;
  const l = Math.hypot(ex, ey) || 1;
  return { x: mx + (ey / l) * 30, y: my - (ex / l) * 30 };
}

function selectionHit(p) {
  if (!app.selection) return null;
  const c = selectionCorners();
  const top = rotHandlePos(c);
  if (Math.hypot(p.x - top.x, p.y - top.y) < 20) return { kind: 'rot' };
  const names = ['nw', 'ne', 'se', 'sw'];
  for (let i = 0; i < 4; i++) if (Math.hypot(p.x - c[i].x, p.y - c[i].y) < 22) return { kind: 'scale', corner: i, anchor: (i + 2) % 4, name: names[i] };
  const poly = c.flatMap((q) => [q.x, q.y]);
  if (pointInPolygon(p.x, p.y, poly)) return { kind: 'move' };
  // etwas Toleranz um den Rahmen
  const b = app.selection.bbox;
  const d = toDisplay(p);
  const tol = 14 / app.view.z;
  if (!app.selection.matrix && d.x > b[0] - tol && d.x < b[2] + tol && d.y > b[1] - tol && d.y < b[3] + tol) return { kind: 'move' };
  return null;
}

function selectPolygon(poly) {
  const ids = new Set();
  const L = app.layout;
  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < poly.length; i += 2) {
    minX = Math.min(minX, poly[i]);
    maxX = Math.max(maxX, poly[i]);
    minY = Math.min(minY, poly[i + 1]);
    maxY = Math.max(maxY, poly[i + 1]);
  }
  const { c0, c1 } = contentRangeForDisplay(L, minY, maxY);
  for (const s of app.doc.strokes) {
    const b = s.bbox;
    if (b[3] < c0 || b[1] > c1 || b[2] < minX || b[0] > maxX) continue;
    const P = s.pts;
    const n = P.length / 3;
    const step = Math.max(1, Math.floor(n / 40));
    let vis = 0;
    let inside = 0;
    for (let i = 0; i < n; i += step) {
      const y = P[3 * i + 1];
      if (isHidden(L, y)) continue;
      vis++;
      if (pointInPolygon(P[3 * i], mapToDisplay(L, y), poly)) inside++;
    }
    if (vis && inside / vis >= 0.5) ids.add(s.id);
  }
  setSelection(ids);
}

/** Striche in Anzeigekoordinaten transformieren und zurück in Inhaltskoordinaten. */
function transformStrokes(originals, dispYs, m) {
  const k = matScale(m);
  return originals.map((s, si) => {
    const P = s.pts;
    const D = dispYs[si];
    const out = new Array(P.length);
    for (let i = 0; i < P.length; i += 3) {
      const [x, y] = applyM(m, P[i], D[i / 3]);
      out[i] = x;
      out[i + 1] = mapToContent(app.layout, y);
      out[i + 2] = P[i + 2];
    }
    return withChanges(s, { pts: out, width: s.width * k });
  });
}

function replaceStrokesTemp(newStrokes) {
  removeStrokes(app.doc, newStrokes);
  addStrokes(app.doc, newStrokes);
}

export function deleteSelection() {
  const ss = selectedStrokes();
  if (!ss.length) return;
  app.history.push({ type: 'strokes', removed: ss, added: [] }, false);
  setSelection(null);
  changed();
}

export function copySelection(cut = false) {
  const ss = selectedStrokes();
  if (!ss.length) return;
  const b = app.selection.bbox;
  app.clipboard = {
    origin: [b[0], b[1]],
    items: ss.map((s) => ({ s, dy: Array.from({ length: s.pts.length / 3 }, (_, i) => mapToDisplay(app.layout, s.pts[3 * i + 1])) })),
  };
  if (cut) deleteSelection();
  app.ui && app.ui.toast(cut ? 'Ausgeschnitten' : 'Kopiert');
}

/** Zwischenablage einfügen; at = Anzeigekoordinate der linken oberen Ecke. */
export function paste(at) {
  const cb = app.clipboard;
  if (!cb) return;
  const target = at || { x: cb.origin[0] + 24, y: cb.origin[1] + 24 };
  const m = translate(target.x - cb.origin[0], target.y - cb.origin[1]);
  const originals = cb.items.map((it) => it.s);
  const moved = transformStrokes(
    originals,
    cb.items.map((it) => it.dy),
    m
  ).map((s) => ({ ...s, id: uid(), z: app.doc.nextZ++ }));
  app.history.push({ type: 'strokes', removed: [], added: moved }, false);
  setSelection(new Set(moved.map((s) => s.id)));
  changed();
}

export function duplicateSelection() {
  copySelection();
  const b = app.selection && app.selection.bbox;
  if (b) paste({ x: b[0] + 24, y: b[1] + 24 });
}

export function recolorSelection(color) {
  const ss = selectedStrokes();
  if (!ss.length) return;
  const added = ss.map((s) => ({ ...s, color }));
  app.history.push({ type: 'strokes', removed: ss, added }, false);
  changed();
}

export function zoomToSelection() {
  if (!app.selection) return;
  const b = app.selection.bbox;
  zoomToRect(b[0], b[1], b[2], b[3]);
}

export function selectionScreenRect() {
  if (!app.selection || !app.selection.bbox) return null;
  const c = selectionCorners();
  const xs = c.map((p) => p.x);
  const ys = c.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/* ------------------------------------------------------------------ */
/* Falten                                                              */
/* ------------------------------------------------------------------ */

/** Treffer auf Reiter (zone 'name' | 'open') oder – falls lineToo – auf die Falzkante ('line'). */
function hitEdge(p, lineToo) {
  const x0 = toScreen(0, 0).x;
  const x1 = toScreen(PAGE_W, 0).x;
  for (const e of app.layout.edges) {
    const r = edgeTabRect(e, app.view, W);
    if (p.x >= r.x - 10 && p.x <= r.x + r.w + 10 && p.y >= r.y - 12 && p.y <= r.y + r.h + 12) {
      return { edge: e, zone: p.x < r.splitX ? 'name' : 'open', rect: r };
    }
  }
  if (lineToo) {
    for (const e of app.layout.edges) {
      const r = edgeTabRect(e, app.view, W);
      if (Math.abs(p.y - r.sy) < 16 && p.x >= x0 && p.x <= x1) return { edge: e, zone: 'line', rect: r };
    }
  }
  return null;
}

/* ---------- Abschnitte: verschieben & benennen ---------- */

let sectionDrag = null; // {fold, hit, sx, sy, p, dragging, scroll}

function beginSectionPress(hit, p) {
  sectionDrag = { fold: hit.edge.fold, hit, sx: p.x, sy: p.y, p, dragging: false, scroll: null };
}

function sectionPressMove(p) {
  const s = sectionDrag;
  if (!s) return;
  s.p = p;
  if (!s.dragging && Math.abs(p.y - s.sy) > 10) {
    s.dragging = true;
    clearSelection();
    app.ui && app.ui.closePopovers();
    // automatisch scrollen, wenn der Reiter an den Rand gezogen wird
    s.scroll = (t) => {
      if (sectionDrag !== s) return false;
      const edge = 70;
      let v = 0;
      if (s.p.y < edge) v = -(edge - s.p.y) / edge;
      else if (s.p.y > H - edge) v = (s.p.y - (H - edge)) / edge;
      if (v) {
        app.view.y += (v * 14) / app.view.z;
        clampView();
      }
      return true;
    };
    animators.add(s.scroll);
  }
  invalidate();
}

function sectionTarget(s) {
  const d = Math.max(0, toDisplay(s.p).y);
  return { d, T: mapToContent(app.layout, d, 'before') };
}

function endSectionPress(p) {
  const s = sectionDrag;
  if (!s) return;
  sectionDrag = null;
  if (s.scroll) animators.delete(s.scroll);
  if (s.dragging) {
    const fold = app.doc.folds.find((f) => f.id === s.fold.id);
    const { T } = sectionTarget({ p });
    const res = fold && moveSection(app.doc, fold, T);
    if (res) {
      const before = { strokes: app.doc.strokes, folds: app.doc.folds };
      app.history.push({ type: 'state', before, after: res }, false);
      relayout();
      changed();
    } else invalidate();
    return;
  }
  if (Math.hypot(p.x - s.sx, p.y - s.sy) > 12) return;
  if (s.hit.zone === 'name') openNamer(s.fold.id);
  else unfold(s.fold);
}

function openNamer(foldId) {
  const e = app.layout.edges.find((x) => x.fold.id === foldId);
  if (!e || !app.ui) return;
  const r = edgeTabRect(e, app.view, W);
  const st = stage.getBoundingClientRect();
  app.ui.openSectionNamer(e.fold, { left: st.left + r.x, top: st.top + r.y, right: st.left + r.x + r.w, bottom: st.top + r.y + r.h });
}

export function renameSection(foldId, name) {
  const f = app.doc.folds.find((x) => x.id === foldId);
  if (!f) return;
  const to = name ? name.trim().slice(0, 40) : '';
  if ((f.name || '') === to) return;
  app.history.push({ type: 'foldName', id: foldId, from: f.name || '', to }, false);
  relayout();
  changed();
}

export function unfold(fold) {
  if (app.blockInput) return;
  clearSelection();
  app.history.push({ type: 'unfold', fold }, false);
  const vis = visibleLength(app.doc.folds, fold.y0, fold.y1);
  app.anim = { region: { y0: fold.y0, y1: fold.y1, h: 0 } };
  app.blockInput = true;
  animate(
    Math.min(520, 240 + vis * 0.15),
    (k) => {
      app.anim.region.h = vis * k;
      relayout();
    },
    () => {
      app.anim = null;
      app.blockInput = false;
      relayout();
      changed();
    }
  );
}

export function unfoldAll() {
  if (!app.doc.folds.length) return;
  const cmds = app.doc.folds.map((fold) => ({ type: 'unfold', fold }));
  app.history.push({ type: 'batch', cmds }, false);
  relayout();
  changed();
  app.ui && app.ui.toast('Alles ausgeklappt');
}

function finishFold(a) {
  const region = app.anim && app.anim.region;
  if (!region) return;
  const valid = a.c1 - a.c0 >= 5 * UNITS_PER_MM;
  const from = region.h;
  const to = valid ? 0 : a.len;
  app.blockInput = true;
  animate(
    valid ? 220 : 180,
    (k) => {
      region.h = from + (to - from) * k;
      relayout();
    },
    () => {
      app.anim = null;
      app.blockInput = false;
      if (valid) {
        const fold = { id: uid(), y0: a.c0, y1: a.c1, name: '' };
        app.history.push({ type: 'fold', fold }, false);
        changed();
        relayout();
        openNamer(fold.id); // direkt Namen vorschlagen
      }
      relayout();
      invalidate();
    }
  );
}

/* ------------------------------------------------------------------ */
/* Eingabe                                                              */
/* ------------------------------------------------------------------ */

let act = null; // aktuelle Werkzeugaktion
const touches = new Map();
let gesture = null;
let tapInfo = null;
let lastTap = null;
let inertia = null;

function pos(e) {
  const r = ovC.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

let lastPenPressure = 0.5;
function pressureOf(e) {
  if (e.pointerType === 'pen') {
    // Safari liefert bei zusammengefassten Events teils 0 -> letzten Wert weiterverwenden
    if (e.pressure > 0) lastPenPressure = e.pressure;
    return lastPenPressure;
  }
  return 0.5;
}

/**
 * Gehört das Event zur laufenden Werkzeugaktion? Bei Stift/Maus nicht nur über die
 * pointerId: iPadOS wechselt beim Apple Pencil (Hover) teils die ID zwischen
 * pointerdown und pointermove – dann wurden Bewegungen verworfen und jeder Strich
 * bestand nur aus einem Punkt ("gepunktete Schrift").
 */
function ownsAct(e) {
  if (!act) return false;
  if (act.id === e.pointerId) return true;
  return e.pointerType !== 'touch' && act.pointerType === e.pointerType;
}

ovC.addEventListener('pointerdown', onDown, { passive: false });
ovC.addEventListener('pointermove', onMove, { passive: false });
ovC.addEventListener('pointerup', onUp, { passive: false });
ovC.addEventListener('pointercancel', onCancel, { passive: false });
ovC.addEventListener('pointerleave', () => {
  if (app.hover) {
    app.hover = null;
    invalidate(false, true);
  }
});
// iOS: Lupe, Textauswahl, Doppeltipp-Zoom und Safari-Gesten unterdrücken
for (const ev of ['touchstart', 'touchmove', 'touchend']) stage.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());

function onDown(e) {
  e.preventDefault();
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  app.ui && app.ui.closePopovers();
  try {
    ovC.setPointerCapture(e.pointerId);
  } catch (_) {
    /* egal */
  }
  const p = pos(e);
  if (e.pointerType === 'touch') {
    if (act && act.pointerType !== 'touch') return; // Handballen
    touchDown(e, p);
    return;
  }
  if (e.pointerType === 'pen') lastPenPressure = e.pressure > 0 ? e.pressure : 0.5;
  if (act) {
    if (act.id === e.pointerId) return;
    // hängengebliebene Aktion (verlorenes pointerup) sauber beenden
    const old = act;
    if (old.kind === 'ink') {
      act = null;
      commitInk(old);
    } else cancelTool();
  }
  // Stift kommt -> laufende Fingergeste beenden (Handballen)
  if (touches.size) {
    touches.clear();
    gesture = null;
    tapInfo = null;
  }
  stopInertia();
  app.hover = null;
  if (app.blockInput) return;
  startTool(e, p);
}

function onMove(e) {
  e.preventDefault();
  const p = pos(e);
  if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
    touchMove(e, p);
    return;
  }
  if (ownsAct(e)) {
    // Stift schwebt wieder (pointerup verloren) -> Aktion beenden statt weiterzuzeichnen
    if (e.pointerType !== 'touch' && e.buttons === 0 && act.pointerType !== 'touch') {
      endTool(e, p);
      return;
    }
    moveTool(e, p);
    return;
  }
  if (!act && (e.pointerType === 'pen' || e.pointerType === 'mouse') && e.buttons === 0) {
    app.hover = p;
    invalidate(false, true);
  }
}

function onUp(e) {
  e.preventDefault();
  const p = pos(e);
  if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
    touchUp(e, p);
    return;
  }
  if (ownsAct(e)) endTool(e, p);
}

function onCancel(e) {
  if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
    touches.delete(e.pointerId);
    if (act && act.id === e.pointerId) cancelTool();
    if (!touches.size) {
      gesture = null;
      tapInfo = null;
    } else setupGesture();
    return;
  }
  if (ownsAct(e)) {
    // Bei Tinte den bisherigen Strich behalten statt ihn zu verwerfen
    if (act.kind === 'ink') endTool(e, pos(e));
    else cancelTool();
  }
}

/* ---------- Finger-Gesten ---------- */

function touchDown(e, p) {
  const now = performance.now();
  touches.set(e.pointerId, { x: p.x, y: p.y, sx: p.x, sy: p.y });
  if (!tapInfo) tapInfo = { t0: now, maxCount: 0, moved: false, x: p.x, y: p.y };
  tapInfo.maxCount = Math.max(tapInfo.maxCount, touches.size);
  stopInertia();
  if (app.blockInput) return;
  if (app.settings.fingerDraw && touches.size === 1 && !act && !(app.ruler.visible && Math.abs(rulerLocal(p).across) < RULER_HALF)) {
    startTool(e, p, 'touch');
    return;
  }
  if (act && act.pointerType === 'touch') cancelTool();
  setupGesture();
}

function setupGesture() {
  const pts = [...touches.values()];
  if (sectionDrag && pts.length !== 1) {
    // zweiter Finger: Abschnitt-Ziehen abbrechen
    if (sectionDrag.scroll) animators.delete(sectionDrag.scroll);
    sectionDrag = null;
    invalidate();
  }
  if (pts.length === 1) {
    const p = pts[0];
    const hit = !gesture && hitEdge(p, false);
    if (hit) {
      beginSectionPress(hit, p);
      gesture = { type: 'section' };
    } else if (app.ruler.visible && Math.abs(rulerLocal(p).across) < RULER_HALF) {
      gesture = { type: 'ruler', last: { x: p.x, y: p.y } };
    } else {
      gesture = { type: 'pan', last: { x: p.x, y: p.y }, t: performance.now(), vx: 0, vy: 0 };
    }
  } else if (pts.length >= 2) {
    const [a, b] = pts;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const onRuler = app.ruler.visible && (Math.abs(rulerLocal(a).across) < RULER_HALF || Math.abs(rulerLocal(b).across) < RULER_HALF);
    if (onRuler) {
      gesture = { type: 'ruler2', mid0: mid, ang0: Math.atan2(b.y - a.y, b.x - a.x), r0: { ...app.ruler } };
    } else {
      gesture = { type: 'pinch', dist0: Math.hypot(b.x - a.x, b.y - a.y) || 1, z0: app.view.z, anchor: toDisplay(mid) };
    }
  }
}

function touchMove(e, p) {
  const t = touches.get(e.pointerId);
  t.x = p.x;
  t.y = p.y;
  if (tapInfo && Math.hypot(p.x - t.sx, p.y - t.sy) > 10) tapInfo.moved = true;
  if (act && act.pointerType === 'touch' && act.id === e.pointerId) {
    moveTool(e, p);
    return;
  }
  if (!gesture || app.blockInput) return;
  const v = app.view;
  if (gesture.type === 'section') {
    sectionPressMove(p);
  } else if (gesture.type === 'pan') {
    const now = performance.now();
    const dx = p.x - gesture.last.x;
    const dy = p.y - gesture.last.y;
    const dt = Math.max(1, now - gesture.t);
    v.x -= dx / v.z;
    v.y -= dy / v.z;
    gesture.vx = gesture.vx * 0.6 + (dx / dt) * 0.4;
    gesture.vy = gesture.vy * 0.6 + (dy / dt) * 0.4;
    gesture.last = { x: p.x, y: p.y };
    gesture.t = now;
    clampView();
    invalidate();
  } else if (gesture.type === 'pinch') {
    const [a, b] = [...touches.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    v.z = clamp((gesture.z0 * dist) / gesture.dist0, zMin(), zMax());
    v.x = gesture.anchor.x - mid.x / v.z;
    v.y = gesture.anchor.y - mid.y / v.z;
    clampView();
    invalidate();
  } else if (gesture.type === 'ruler') {
    app.ruler.cx += p.x - gesture.last.x;
    app.ruler.cy += p.y - gesture.last.y;
    gesture.last = { x: p.x, y: p.y };
    invalidate(false, true);
  } else if (gesture.type === 'ruler2') {
    const [a, b] = [...touches.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    let ang = gesture.r0.angle + Math.atan2(b.y - a.y, b.x - a.x) - gesture.ang0;
    const snap = Math.PI / 4;
    const near = Math.round(ang / snap) * snap;
    if (Math.abs(ang - near) < 0.045) ang = near;
    app.ruler.angle = ang;
    app.ruler.cx = gesture.r0.cx + mid.x - gesture.mid0.x;
    app.ruler.cy = gesture.r0.cy + mid.y - gesture.mid0.y;
    invalidate(false, true);
  }
}

function touchUp(e, p) {
  touches.delete(e.pointerId);
  if (act && act.pointerType === 'touch' && act.id === e.pointerId) endTool(e, p);
  if (touches.size) {
    setupGesture();
    return;
  }
  const now = performance.now();
  if (gesture && gesture.type === 'section') {
    endSectionPress(p);
    gesture = null;
    tapInfo = null;
    return;
  }
  if (tapInfo && !tapInfo.moved && now - tapInfo.t0 < 350) {
    if (tapInfo.maxCount === 1 && !app.settings.fingerDraw) fingerTap(p, now);
    else if (tapInfo.maxCount === 2) undo();
    else if (tapInfo.maxCount === 3) redo();
  } else if (gesture && gesture.type === 'pan' && now - gesture.t < 60) {
    startInertia(gesture.vx, gesture.vy);
  }
  gesture = null;
  tapInfo = null;
}

function fingerTap(p, now) {
  const hit = hitEdge(p, true);
  if (hit) {
    unfold(hit.edge.fold);
    lastTap = null;
    return;
  }
  if (app.selection && !selectionHit(p)) clearSelection();
  if (lastTap && now - lastTap.t < 320 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 30) {
    // Doppeltipp: auf Seitenbreite zurück bzw. 2,5x hinein
    if (Math.abs(app.view.z - fitZoom()) / fitZoom() > 0.05) resetZoom();
    else {
      const d = toDisplay(p);
      const z = fitZoom() * 2.5;
      tweenView({ z, x: d.x - p.x / z, y: d.y - p.y / z });
    }
    lastTap = null;
    return;
  }
  lastTap = { t: now, x: p.x, y: p.y };
}

function startInertia(vx, vy) {
  if (Math.hypot(vx, vy) < 0.15) return;
  let last = performance.now();
  inertia = (t) => {
    const dt = Math.max(0, t - last);
    last = t;
    app.view.x -= (vx * dt) / app.view.z;
    app.view.y -= (vy * dt) / app.view.z;
    const f = Math.pow(0.94, dt / 16);
    vx *= f;
    vy *= f;
    clampView();
    if (Math.hypot(vx, vy) < 0.02) {
      inertia = null;
      return false;
    }
    return true;
  };
  animators.add(inertia);
  invalidate();
}

function stopInertia() {
  if (inertia) {
    animators.delete(inertia);
    inertia = null;
  }
}

stage.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const v = app.view;
    if (e.ctrlKey || e.metaKey) {
      const p = pos(e);
      const d = toDisplay(p);
      v.z = clamp(v.z * Math.exp(-e.deltaY * 0.01), zMin(), zMax());
      v.x = d.x - p.x / v.z;
      v.y = d.y - p.y / v.z;
    } else {
      v.x += e.deltaX / v.z;
      v.y += e.deltaY / v.z;
    }
    clampView();
    invalidate();
  },
  { passive: false }
);

/* ---------- Werkzeuge ---------- */

function startTool(e, p, ptype) {
  const pointerType = ptype || e.pointerType;
  const tool = app.settings.tool;
  const base = { id: e.pointerId, pointerType, sx: p.x, sy: p.y };

  const hit = hitEdge(p, tool === 'fold');
  if (hit) {
    act = { ...base, kind: 'section' };
    beginSectionPress(hit, p);
    return;
  }
  if (app.ruler.visible) {
    const r = rulerLocal(p);
    if (Math.abs(r.across) < RULER_HALF - RULER_SNAP) {
      act = { ...base, kind: 'rulerMove', last: p };
      return;
    }
  }
  if (INK_TOOLS.includes(tool)) beginInk(e, p, base);
  else if (tool === 'eraser') beginErase(e, p, base);
  else if (tool === 'lasso') beginLasso(e, p, base);
  else if (tool === 'fold') beginFold(e, p, base);
}

function moveTool(e, p) {
  if (!act || app.blockInput) return;
  switch (act.kind) {
    case 'ink': {
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      if (evs.length) for (const ce of evs) inkMove(pos(ce), pressureOf(ce));
      else inkMove(p, pressureOf(e));
      invalidate(false, true);
      break;
    }
    case 'erase': {
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      eraseTo(evs.length ? pos(evs[evs.length - 1]) : p);
      break;
    }
    case 'lasso': {
      const d = toDisplay(p);
      const n = act.poly.length;
      const ls = toScreen(act.poly[n - 2], act.poly[n - 1]);
      if (Math.hypot(ls.x - p.x, ls.y - p.y) > 2) act.poly.push(d.x, d.y);
      invalidate(false, true);
      break;
    }
    case 'transform':
      transformMove(p);
      break;
    case 'fold':
      foldMove(p);
      break;
    case 'rulerMove':
      app.ruler.cx += p.x - act.last.x;
      app.ruler.cy += p.y - act.last.y;
      act.last = p;
      invalidate(false, true);
      break;
    case 'section':
      sectionPressMove(p);
      break;
    default:
      break;
  }
}

function endTool(e, p) {
  const a = act;
  if (!a) return;
  switch (a.kind) {
    case 'section':
      act = null;
      endSectionPress(p);
      break;
    case 'ink':
      if (!a.shape) inkMove(p, pressureOf(e), true);
      act = null;
      commitInk(a);
      break;
    case 'erase':
      act = null;
      commitErase(a);
      break;
    case 'lasso':
      act = null;
      let plen = 0;
      for (let i = 2; i < a.poly.length; i += 2) plen += Math.hypot(a.poly[i] - a.poly[i - 2], a.poly[i + 1] - a.poly[i - 1]);
      if (plen * app.view.z < 20 || a.poly.length < 8) {
        if (app.clipboard) app.ui && app.ui.showPasteMenu(p, toDisplay(p));
      } else selectPolygon(a.poly);
      break;
    case 'transform':
      act = null;
      transformEnd(a);
      break;
    case 'fold':
      act = null;
      if (!a.started) {
        app.ui && app.ui.toast('Mit dem Stift nach oben oder unten ziehen, um den Bereich einzuklappen');
      } else finishFold(a);
      break;
    default:
      act = null;
  }
  invalidate(false, true);
}

function cancelTool() {
  const a = act;
  act = null;
  if (!a) return;
  if (a.kind === 'ink') clearTimeout(a.holdTimer);
  if (a.kind === 'erase') commitErase(a);
  if (a.kind === 'transform') transformEnd(a);
  if (a.kind === 'section' && sectionDrag) {
    if (sectionDrag.scroll) animators.delete(sectionDrag.scroll);
    sectionDrag = null;
  }
  if (a.kind === 'fold' && app.anim) {
    app.anim = null;
    relayout();
  }
  invalidate();
}

/* ---------- Stifte ---------- */

function snapToRuler(p, a) {
  if (!a.snap) return p;
  const { ux, uy, nx, ny } = rulerAxes();
  const along = (p.x - app.ruler.cx) * ux + (p.y - app.ruler.cy) * uy;
  const off = a.snap * (RULER_HALF + (a.width / 2) * app.view.z + 1);
  return { x: app.ruler.cx + ux * along + nx * off, y: app.ruler.cy + uy * along + ny * off };
}

function beginInk(e, p, base) {
  const tool = app.settings.tool;
  const ts = app.settings.tools[tool];
  let snap = 0;
  if (app.ruler.visible) {
    const r = rulerLocal(p);
    if (Math.abs(Math.abs(r.across) - RULER_HALF) < RULER_SNAP) snap = Math.sign(r.across) || 1;
  }
  act = {
    ...base,
    kind: 'ink',
    tool,
    color: ts.color,
    width: ts.width,
    brush: BRUSHES[tool],
    pts: [],
    sm: null,
    snap,
    shape: null,
    anchor: p,
    holdTimer: 0,
    startD: null,
  };
  inkMove(p, pressureOf(e));
  armHold();
  invalidate(false, true);
}

function armHold() {
  const a = act;
  clearTimeout(a.holdTimer);
  if (!app.settings.shapes || a.shape || a.snap) return;
  a.holdTimer = setTimeout(() => {
    if (act !== a || a.shape) return;
    if (pathLength(a.pts) * app.view.z < 30) return;
    const r = recognizeShape(a.pts);
    if (!r) return;
    a.pts = r.pts;
    a.shape = r.type;
    a.startD = { x: r.pts[0], y: r.pts[1] };
    if (navigator.vibrate) navigator.vibrate(8);
    invalidate(false, true);
  }, 520);
}

function inkMove(p, pr, final = false) {
  const a = act;
  if (!a) return;
  if (Math.hypot(p.x - a.anchor.x, p.y - a.anchor.y) > 4) {
    a.anchor = p;
    if (!a.shape) armHold();
  }
  const q = snapToRuler(p, a);
  const d = toDisplay(q);
  if (a.shape) {
    if (a.shape === 'line') a.pts = linePoints(a.startD.x, a.startD.y, d.x, d.y, a.pts[2], Math.max(2, 4 / app.view.z));
    return;
  }
  if (!a.sm) a.sm = { x: d.x, y: d.y, p: pr };
  else if (final) a.sm = { x: d.x, y: d.y, p: a.sm.p };
  else {
    const k = 1 - a.brush.smoothing;
    a.sm.x += (d.x - a.sm.x) * k;
    a.sm.y += (d.y - a.sm.y) * k;
    a.sm.p += (pr - a.sm.p) * 0.2;
  }
  const n = a.pts.length;
  if (n && Math.hypot(a.sm.x - a.pts[n - 3], a.sm.y - a.pts[n - 2]) < 0.35 / app.view.z) return;
  a.pts.push(a.sm.x, a.sm.y, a.sm.p);
}

/** Anzeigepunkte -> Inhaltspunkte, aufgeteilt an Falzkanten. */
function toContentRuns(pts) {
  const runs = [];
  let cur = [];
  let last = -1;
  for (let i = 0; i < pts.length; i += 3) {
    const { c, i: pi } = mapToContentEx(app.layout, pts[i + 1]);
    if (last >= 0 && pi !== last && cur.length) {
      runs.push(cur);
      cur = [];
    }
    cur.push(pts[i], c, pts[i + 2]);
    last = pi;
  }
  if (cur.length) runs.push(cur);
  return runs;
}

function commitInk(a) {
  clearTimeout(a.holdTimer);
  if (!a.pts.length) return;
  const strokes = toContentRuns(a.pts).map((pts) =>
    makeStroke({ tool: a.tool, color: a.color, width: a.width, pts, z: app.doc.nextZ++ })
  );
  app.history.push({ type: 'strokes', removed: [], added: strokes }, false);
  changed();
}

/* ---------- Radierer ---------- */

function beginErase(e, p, base) {
  act = { ...base, kind: 'erase', removed: new Map(), added: new Map(), last: toDisplay(p) };
  eraseAt(act.last);
}

function eraseTo(p) {
  const a = act;
  const d = toDisplay(p);
  const r = app.settings.eraser.size / app.view.z;
  const dist = Math.hypot(d.x - a.last.x, d.y - a.last.y);
  const steps = Math.max(1, Math.ceil(dist / (r * 0.5)));
  for (let i = 1; i <= steps; i++) {
    eraseAt({ x: a.last.x + ((d.x - a.last.x) * i) / steps, y: a.last.y + ((d.y - a.last.y) * i) / steps });
  }
  a.last = d;
}

function eraseAt(d) {
  const a = act;
  const L = app.layout;
  const r = app.settings.eraser.size / app.view.z;
  const { c0, c1 } = contentRangeForDisplay(L, d.y - r, d.y + r);
  const pixel = app.settings.eraser.mode === 'pixel';
  const removeList = [];
  const addList = [];
  for (const s of app.doc.strokes) {
    const b = s.bbox;
    if (b[3] < c0 || b[1] > c1 || b[2] < d.x - r || b[0] > d.x + r) continue;
    const rr = r + s.width / 2;
    if (!pixel) {
      const P = s.pts;
      let hit = false;
      for (let i = 0; i < P.length && !hit; i += 3) {
        if (isHidden(L, P[i + 1])) continue;
        const y = mapToDisplay(L, P[i + 1]);
        if (i + 3 < P.length && !isHidden(L, P[i + 4])) {
          const y2 = mapToDisplay(L, P[i + 4]);
          if (distSqToSeg(d.x, d.y, P[i], y, P[i + 3], y2) < rr * rr) hit = true;
        } else if ((P[i] - d.x) ** 2 + (y - d.y) ** 2 < rr * rr) hit = true;
      }
      if (hit) removeList.push(s);
    } else {
      const P = resample(s.pts, Math.max(0.5, Math.min(r / 3, 2)));
      const keep = (i) => {
        const y = P[3 * i + 1];
        if (isHidden(L, y)) return true;
        const dy = mapToDisplay(L, y) - d.y;
        const dx = P[3 * i] - d.x;
        return dx * dx + dy * dy > r * r;
      };
      let anyCut = false;
      for (let i = 0; i < P.length / 3; i++)
        if (!keep(i)) {
          anyCut = true;
          break;
        }
      if (!anyCut) continue;
      removeList.push(s);
      for (const run of splitRuns(P, keep)) {
        if (run.length < 6) continue;
        addList.push(makeStroke({ tool: s.tool, color: s.color, width: s.width, pts: run, z: s.z }));
      }
    }
  }
  if (!removeList.length) return;
  removeStrokes(app.doc, removeList);
  addStrokes(app.doc, addList);
  for (const s of removeList) {
    if (a.added.has(s.id)) a.added.delete(s.id);
    else a.removed.set(s.id, s);
  }
  for (const s of addList) a.added.set(s.id, s);
  if (app.selection) updateSelectionBBox();
  invalidate(true, false);
}

function commitErase(a) {
  if (!a.removed.size && !a.added.size) return;
  app.history.push({ type: 'strokes', removed: [...a.removed.values()], added: [...a.added.values()] }, true);
  changed();
}

/* ---------- Lasso & Transformation ---------- */

function beginLasso(e, p, base) {
  if (app.selection) {
    const h = selectionHit(p);
    if (h) {
      beginTransform(h, p, base);
      return;
    }
    clearSelection();
  }
  const d = toDisplay(p);
  act = { ...base, kind: 'lasso', poly: [d.x, d.y] };
}

function beginTransform(h, p, base) {
  const originals = selectedStrokes();
  const dispYs = originals.map((s) => Array.from({ length: s.pts.length / 3 }, (_, i) => mapToDisplay(app.layout, s.pts[3 * i + 1])));
  const b = app.selection.bbox;
  const corners = [
    [b[0], b[1]],
    [b[2], b[1]],
    [b[2], b[3]],
    [b[0], b[3]],
  ];
  act = { ...base, kind: 'transform', h, originals, dispYs, start: toDisplay(p), bbox: b.slice(), corners, current: originals };
  app.ui && app.ui.updateSelectionMenu(true);
}

function transformMove(p) {
  const a = act;
  const d = toDisplay(p);
  let m;
  if (a.h.kind === 'move') m = translate(d.x - a.start.x, d.y - a.start.y);
  else if (a.h.kind === 'scale') {
    const [ax, ay] = a.corners[a.h.anchor];
    const [cx, cy] = a.corners[a.h.corner];
    const vx = cx - ax;
    const vy = cy - ay;
    const k = clamp(((d.x - ax) * vx + (d.y - ay) * vy) / (vx * vx + vy * vy || 1), 0.05, 50);
    m = around(scaleM(k), ax, ay);
  } else {
    const cx = (a.bbox[0] + a.bbox[2]) / 2;
    const cy = (a.bbox[1] + a.bbox[3]) / 2;
    let ang = Math.atan2(d.y - cy, d.x - cx) - Math.atan2(a.start.y - cy, a.start.x - cx);
    const snap = Math.PI / 12;
    const near = Math.round(ang / snap) * snap;
    if (Math.abs(ang - near) < 0.035) ang = near;
    m = around(rotateM(ang), cx, cy);
  }
  a.current = transformStrokes(a.originals, a.dispYs, m);
  replaceStrokesTemp(a.current);
  app.selection.bbox = a.bbox;
  app.selection.matrix = m;
  invalidate();
}

function transformEnd(a) {
  if (a.current !== a.originals) {
    app.history.push({ type: 'strokes', removed: a.originals, added: a.current }, true);
    changed();
  }
  updateSelectionBBox();
  app.ui && app.ui.updateSelectionMenu();
  invalidate();
}

/* ---------- Falt-Werkzeug ---------- */

function beginFold(e, p, base) {
  clearSelection();
  const d = toDisplay(p);
  act = { ...base, kind: 'fold', hinge: d.y, cur: d.y, started: false, base: app.layout, px: p.x, py: p.y, c0: 0, c1: 0, len: 0 };
  invalidate(false, true);
}

function foldMove(p) {
  const a = act;
  a.px = p.x;
  a.py = p.y;
  a.cur = toDisplay(p).y;
  if (!a.started && Math.abs(p.y - a.sy) > 8) a.started = true;
  if (a.started) {
    const { c0, c1 } = contentRangeForDisplay(a.base, a.hinge, a.cur);
    a.c0 = Math.max(0, c0);
    a.c1 = Math.max(a.c0, c1);
    a.len = Math.abs(a.cur - a.hinge);
    app.anim = { region: { y0: a.c0, y1: a.c1, h: a.len * 0.35 } };
    relayout();
  }
  invalidate();
}

/* ------------------------------------------------------------------ */
/* Befehle                                                              */
/* ------------------------------------------------------------------ */

export function undo() {
  if (app.blockInput || act) return;
  if (app.history.undo()) afterHistory();
}

export function redo() {
  if (app.blockInput || act) return;
  if (app.history.redo()) afterHistory();
}

function afterHistory() {
  relayout();
  if (app.selection) {
    const ids = new Set([...app.selection.ids].filter((id) => app.doc.strokes.some((s) => s.id === id)));
    setSelection(ids);
  }
  changed();
}

export function setTool(tool) {
  if (tool !== 'lasso') clearSelection();
  app.settings.tool = tool;
  saveSettings();
  app.ui && app.ui.refresh();
  invalidate(false, true);
}

export function setToolOptions(tool, opts) {
  Object.assign(tool === 'eraser' ? app.settings.eraser : app.settings.tools[tool], opts);
  saveSettings();
  app.ui && app.ui.refresh();
}

export function setSetting(key, value) {
  app.settings[key] = value;
  saveSettings();
  app.ui && app.ui.refresh();
}

export function toggleRuler() {
  app.ruler.visible = !app.ruler.visible;
  if (app.ruler.visible && (app.ruler.cx < 0 || app.ruler.cx > W || app.ruler.cy < 0 || app.ruler.cy > H)) {
    app.ruler.cx = W / 2;
    app.ruler.cy = H / 2;
  }
  app.ui && app.ui.refresh();
  invalidate(false, true);
}

export function setDocProp(key, value) {
  if (app.doc[key] === value) return;
  app.history.push({ type: 'prop', key, from: app.doc[key], to: value }, false);
  changed();
}

export function toggleTheme() {
  setDocProp('theme', app.doc.theme === 'dark' ? 'light' : 'dark');
}

export function renameDoc(title) {
  if (!title) return;
  app.doc.title = title;
  changed();
}

function changed() {
  app.doc.updated = Date.now();
  clampView();
  scheduleSave();
  app.ui && app.ui.refresh();
  invalidate();
}

/* ------------------------------------------------------------------ */
/* Speichern / Laden                                                    */
/* ------------------------------------------------------------------ */

let saveTimer = 0;
let saving = Promise.resolve();
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 700);
}

function makeThumb() {
  try {
    const w = 180;
    const h = Math.round(w * 1.414);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const z = w / PAGE_W;
    renderScene({ ctx: c.getContext('2d'), w, h, dpr: 1, view: { x: 0, y: 0, z }, doc: app.doc, layout: buildLayout(app.doc.folds), showTabs: false });
    return c.toDataURL('image/jpeg', 0.72);
  } catch (_) {
    return null;
  }
}

export function saveNow() {
  clearTimeout(saveTimer);
  if (!app.doc) return saving;
  const doc = app.doc;
  const thumb = makeThumb();
  saving = saving.then(() => store.saveDoc(doc, thumb)).catch((err) => {
    console.error(err);
    app.ui && app.ui.toast('Speichern fehlgeschlagen – bitte Backup exportieren');
  });
  return saving;
}

function normalizeDoc(doc) {
  const d = { ...createDoc(doc.title || 'Notiz'), ...doc };
  d.strokes = d.strokes || [];
  d.folds = d.folds || [];
  d.nextZ = Math.max(d.nextZ || 1, ...d.strokes.map((s) => (s.z || 0) + 1), 1);
  return d;
}

export async function openDoc(doc) {
  if (app.doc && app.doc.id !== doc.id) await saveNow();
  app.doc = normalizeDoc(doc);
  app.history = new History(app.doc);
  app.selection = null;
  app.anim = null;
  act = null;
  relayout();
  fitView();
  app.settings.lastDoc = app.doc.id;
  saveSettings();
  app.ui && app.ui.refresh();
  app.ui && app.ui.updateSelectionMenu();
  invalidate();
}

export async function newDoc() {
  const metas = await store.listMeta();
  const doc = createDoc(`Notiz ${metas.length + 1}`);
  if (app.doc) {
    doc.theme = app.doc.theme;
    doc.pattern = app.doc.pattern;
  }
  await store.saveDoc(doc, null);
  await openDoc(doc);
  saveNow();
}

export async function openDocById(id) {
  const doc = await store.getDoc(id);
  if (doc) await openDoc(doc);
}

export async function deleteDocById(id) {
  await store.deleteDoc(id);
  if (app.doc && app.doc.id === id) {
    const metas = await store.listMeta();
    if (metas.length) await openDocById(metas[0].id);
    else {
      app.doc = null;
      await newDoc();
    }
  }
}

export function getStageSize() {
  return { w: W, h: H };
}

/* ------------------------------------------------------------------ */
/* Tastatur                                                             */
/* ------------------------------------------------------------------ */

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
  } else if (mod && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redo();
  } else if (mod && e.key.toLowerCase() === 'c' && app.selection) copySelection();
  else if (mod && e.key.toLowerCase() === 'x' && app.selection) copySelection(true);
  else if (mod && e.key.toLowerCase() === 'v' && app.clipboard) paste();
  else if ((e.key === 'Backspace' || e.key === 'Delete') && app.selection) deleteSelection();
  else if (e.key === 'Escape') clearSelection();
  else if (!mod) {
    const map = { 1: 'fineliner', 2: 'ballpoint', 3: 'fountain', 4: 'pencil', 5: 'marker', e: 'eraser', l: 'lasso', f: 'fold' };
    if (map[e.key]) setTool(map[e.key]);
  }
});

window.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveNow();
});
window.addEventListener('pagehide', () => saveNow());

/* ------------------------------------------------------------------ */
/* Start                                                                */
/* ------------------------------------------------------------------ */

async function boot() {
  window.faltnotiz = app; // zum Debuggen in der Konsole
  window.faltnotizAct = () => act;
  new ResizeObserver(resize).observe(stage);
  resize();
  app.ui = initUI({
    app,
    setTool,
    setToolOptions,
    setSetting,
    toggleRuler,
    toggleTheme,
    setDocProp,
    renameDoc,
    undo,
    redo,
    unfoldAll,
    resetZoom,
    fitPage,
    toggleFocus,
    renameSection,
    deleteSelection,
    copySelection,
    paste,
    duplicateSelection,
    recolorSelection,
    zoomToSelection,
    clearSelection,
    selectionScreenRect,
    newDoc,
    openDoc,
    openDocById,
    deleteDocById,
    saveNow,
    invalidate,
  });
  store.requestPersistence();
  let doc = null;
  try {
    if (app.settings.lastDoc) doc = await store.getDoc(app.settings.lastDoc);
    if (!doc) {
      const metas = await store.listMeta();
      if (metas.length) doc = await store.getDoc(metas[0].id);
    }
  } catch (err) {
    console.error(err);
  }
  if (doc) await openDoc(doc);
  else await newDoc();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

boot();
