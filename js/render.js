// Canvas-Rendering der Seite: Papier, Muster, Striche (Vektor), Falzkanten, Animation.

import { PAGE_W, A4_H, UNITS_PER_MM, mapToDisplay } from './model.js';
import { BRUSHES, strokeToPathData } from './geometry.js';
import { THEMES, resolveColor } from './theme.js';

const pathCache = new WeakMap();
export function strokePath(s) {
  let p = pathCache.get(s);
  if (!p) {
    p = new Path2D(strokeToPathData(s));
    pathCache.set(s, p);
  }
  return p;
}

export const TAB_NAME_W = 112;
export const TAB_OPEN_W = 78;
export const TAB_H = 30;

/**
 * Position des Abschnitt-Reiters in Bildschirmkoordinaten.
 * Linker Teil = Name (antippen: benennen), rechter Teil = ↕ (antippen: ausklappen).
 * Ziehen am Reiter verschiebt den Abschnitt.
 */
export function edgeTabRect(edge, view, w) {
  const sy = (edge.d - view.y) * view.z;
  const right = Math.min((PAGE_W - view.x) * view.z, w) - 10;
  const tw = TAB_NAME_W + TAB_OPEN_W;
  const x = right - tw;
  return { x, y: sy - TAB_H / 2, w: tw, h: TAB_H, sy, splitX: x + TAB_NAME_W };
}

function ellipsize(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

export function formatLen(units) {
  const mm = units / UNITS_PER_MM;
  return mm >= 100 ? `${(mm / 10).toFixed(0)} cm` : `${Math.round(mm)} mm`;
}

function drawPattern(ctx, pattern, theme, c0, c1, z) {
  const T = THEMES[theme];
  if (pattern === 'blank') return;
  ctx.strokeStyle = T.pattern;
  ctx.fillStyle = T.pattern;
  const lw = Math.max(0.6 / z, 0.35);
  ctx.lineWidth = lw;
  const start = Math.max(0, c0);
  if (pattern === 'lines') {
    const step = 8 * UNITS_PER_MM;
    ctx.beginPath();
    for (let y = Math.ceil(start / step) * step; y <= c1; y += step) {
      if (y === 0) continue;
      ctx.moveTo(0, y);
      ctx.lineTo(PAGE_W, y);
    }
    ctx.stroke();
  } else if (pattern === 'grid') {
    const step = 5 * UNITS_PER_MM;
    ctx.beginPath();
    for (let y = Math.ceil(start / step) * step; y <= c1; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(PAGE_W, y);
    }
    for (let x = step; x < PAGE_W; x += step) {
      ctx.moveTo(x, start);
      ctx.lineTo(x, c1);
    }
    ctx.stroke();
  } else if (pattern === 'dots') {
    const step = 5 * UNITS_PER_MM;
    const r = Math.max(0.9, 1.2 / z);
    for (let y = Math.ceil(start / step) * step; y <= c1; y += step) {
      for (let x = step; x < PAGE_W; x += step) {
        ctx.fillRect(x - r / 2, y - r / 2, r, r);
      }
    }
  }
}

function drawPageBreaks(ctx, theme, c0, c1, z) {
  const T = THEMES[theme];
  ctx.save();
  ctx.strokeStyle = T.pageBreak;
  ctx.lineWidth = 1 / z;
  ctx.setLineDash([6 / z, 6 / z]);
  ctx.beginPath();
  for (let y = Math.ceil(Math.max(1, c0) / A4_H) * A4_H; y <= c1; y += A4_H) {
    ctx.moveTo(0, y);
    ctx.lineTo(PAGE_W, y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawStrokes(ctx, strokes, theme, c0, c1, x0, x1, hiddenIds) {
  const T = THEMES[theme];
  // Durchgang 1: Textmarker (unter der Tinte), Durchgang 2: Tinte
  for (let pass = 0; pass < 2; pass++) {
    for (const s of strokes) {
      const b = s.bbox;
      if (b[3] < c0 || b[1] > c1 || b[2] < x0 || b[0] > x1) continue;
      if (hiddenIds && hiddenIds.has(s.id)) continue;
      const brush = BRUSHES[s.tool] || BRUSHES.fineliner;
      if (!!brush.marker !== (pass === 0)) continue;
      ctx.fillStyle = resolveColor(s.color, theme);
      if (brush.marker) {
        ctx.globalCompositeOperation = T.markerBlend;
        ctx.globalAlpha = Math.min(1, brush.alpha * T.markerAlpha);
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = brush.alpha;
      }
      ctx.fill(strokePath(s));
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Zeichnet die Szene.
 * o: {ctx, w, h, dpr, view:{x,y,z}, doc, layout, hiddenIds, showTabs}
 */
export function renderScene(o) {
  const { ctx, w, h, dpr, view, doc, layout } = o;
  const theme = doc.theme;
  const T = THEMES[theme];
  const z = view.z;
  const sx = (x) => (x - view.x) * z;
  const sy = (d) => (d - view.y) * z;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = T.desk;
  ctx.fillRect(0, 0, w, h);

  const dTop = view.y;
  const dBot = view.y + h / z;
  const px0 = sx(0);
  const px1 = sx(PAGE_W);
  const pageTop = sy(0);

  // Papier (unendlich nach unten)
  ctx.save();
  ctx.shadowColor = theme === 'dark' ? 'rgba(0,0,0,0.6)' : 'rgba(0,0,0,0.18)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = T.paper;
  ctx.fillRect(px0, Math.max(pageTop, -30), px1 - px0, h + 60);
  ctx.restore();

  const visX0 = view.x;
  const visX1 = view.x + w / z;

  for (const p of layout.pieces) {
    if (p.h <= 0) continue;
    const pd0 = p.d0;
    const pd1 = p.d0 + p.h;
    if (pd1 < dTop || pd0 > dBot) continue;
    const s = p.h / (p.c1 - p.c0);
    const a = Math.max(dTop, pd0, 0);
    const b = Math.min(dBot, pd1);
    if (b <= a) continue;
    const cA = p.c0 + (a - pd0) / s;
    const cB = p.c0 + (b - pd0) / s;
    ctx.save();
    ctx.beginPath();
    ctx.rect(px0, sy(a), px1 - px0, sy(b) - sy(a));
    ctx.clip();
    ctx.setTransform(dpr * z, 0, 0, dpr * z * s, -view.x * z * dpr, (pd0 - p.c0 * s - view.y) * z * dpr);
    drawPattern(ctx, doc.pattern, theme, cA, cB, z * Math.min(1, s || 1));
    if (doc.pageBreaks) drawPageBreaks(ctx, theme, cA, cB, z);
    drawStrokes(ctx, doc.strokes, theme, cA - 2, cB + 2, visX0, visX1, o.hiddenIds);
    ctx.restore();
  }

  // Faltanimation: Akkordeon-Schattierung
  const an = layout.anim;
  if (an && an.h > 0.5) {
    const y0 = sy(an.d0);
    const y1 = sy(an.d0 + an.h);
    const ym = (y0 + y1) / 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(px0, y0, px1 - px0, y1 - y0);
    ctx.clip();
    let g = ctx.createLinearGradient(0, y0, 0, ym);
    g.addColorStop(0, 'rgba(0,0,0,0.04)');
    g.addColorStop(1, 'rgba(0,0,0,0.38)');
    ctx.fillStyle = g;
    ctx.fillRect(px0, y0, px1 - px0, ym - y0);
    g = ctx.createLinearGradient(0, ym, 0, y1);
    g.addColorStop(0, theme === 'dark' ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.35)');
    g.addColorStop(0.15, 'rgba(0,0,0,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0.02)');
    ctx.fillStyle = g;
    ctx.fillRect(px0, ym, px1 - px0, y1 - ym);
    ctx.strokeStyle = T.foldLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px0, ym);
    ctx.lineTo(px1, ym);
    ctx.stroke();
    ctx.restore();
  }

  // Falzkanten
  for (const e of layout.edges) {
    const y = sy(e.d);
    if (y < -40 || y > h + 40) continue;
    ctx.save();
    const g = ctx.createLinearGradient(0, y, 0, y + 12);
    g.addColorStop(0, T.foldShadow);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(px0, y, px1 - px0, 12);
    const g2 = ctx.createLinearGradient(0, y - 5, 0, y);
    g2.addColorStop(0, 'rgba(0,0,0,0)');
    g2.addColorStop(1, theme === 'dark' ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.08)');
    ctx.fillStyle = g2;
    ctx.fillRect(px0, y - 5, px1 - px0, 5);
    ctx.strokeStyle = T.foldLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px0, y + 0.5);
    ctx.lineTo(px1, y + 0.5);
    ctx.stroke();
    if (o.showTabs !== false) {
      const r = edgeTabRect(e, view, w);
      ctx.shadowColor = 'rgba(0,0,0,0.2)';
      ctx.shadowBlur = 6;
      ctx.fillStyle = T.tabBg;
      roundRect(ctx, r.x, r.y, r.w, r.h, r.h / 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = T.tabBorder;
      ctx.stroke();
      if (o.dragFoldId === e.fold.id) {
        ctx.fillStyle = T.accent;
        ctx.globalAlpha = 0.25;
        roundRect(ctx, r.x, r.y, r.w, r.h, r.h / 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.moveTo(r.splitX, r.y + 6);
      ctx.lineTo(r.splitX, r.y + r.h - 6);
      ctx.strokeStyle = T.tabBorder;
      ctx.stroke();
      ctx.textBaseline = 'middle';
      const cy = r.y + r.h / 2 + 0.5;
      ctx.textAlign = 'left';
      if (e.fold.name) {
        ctx.fillStyle = T.tabFg;
        ctx.font = '600 13px -apple-system, system-ui, sans-serif';
        ctx.fillText(ellipsize(ctx, e.fold.name, r.splitX - r.x - 22), r.x + 12, cy);
      } else {
        ctx.fillStyle = T.tabDim;
        ctx.font = '500 13px -apple-system, system-ui, sans-serif';
        ctx.fillText('＋ Name', r.x + 12, cy);
      }
      ctx.fillStyle = T.tabFg;
      ctx.font = '600 12px -apple-system, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('↕ ' + formatLen(e.len), r.splitX + TAB_OPEN_W / 2, cy);
    }
    ctx.restore();
  }
}

/** Lebender Strich (in Anzeigekoordinaten) auf ein Canvas zeichnen. */
export function renderLiveStroke(ctx, stroke, view, dpr, theme) {
  const brush = BRUSHES[stroke.tool] || BRUSHES.fineliner;
  const T = THEMES[theme];
  ctx.save();
  ctx.setTransform(dpr * view.z, 0, 0, dpr * view.z, -view.x * view.z * dpr, -view.y * view.z * dpr);
  ctx.fillStyle = resolveColor(stroke.color, theme);
  ctx.globalAlpha = brush.marker ? Math.min(1, brush.alpha * T.markerAlpha) : brush.alpha;
  ctx.fill(new Path2D(strokeToPathData(stroke)));
  ctx.restore();
}

export { mapToDisplay };
