// Export (SVG ausgeklappt, PNG wie angezeigt, JSON-Backup) und Import.

import { PAGE_W, A4_H, contentBottom, buildLayout, mapToDisplay, uid } from './model.js';
import { BRUSHES, strokeToPathData, computeBBox } from './geometry.js';
import { THEMES, resolveColor } from './theme.js';
import { renderScene } from './render.js';

const FORMAT = 'faltnotiz';

function safeName(title) {
  return (title || 'Notiz').replace(/[^\wäöüÄÖÜß\- ]+/g, '').trim().replace(/\s+/g, '_') || 'Notiz';
}

export function exportSVG(doc) {
  const T = THEMES[doc.theme];
  const H = Math.ceil((contentBottom(doc) + 80) / A4_H) * A4_H || A4_H;
  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="${H / 4}mm" viewBox="0 0 ${PAGE_W} ${H}">`,
    `<rect width="${PAGE_W}" height="${H}" fill="${T.paper}"/>`
  );
  for (let pass = 0; pass < 2; pass++) {
    for (const s of doc.strokes) {
      const b = BRUSHES[s.tool] || BRUSHES.fineliner;
      if (!!b.marker !== (pass === 0)) continue;
      const style = b.marker && doc.theme === 'light' ? ' style="mix-blend-mode:multiply"' : '';
      const op = b.marker ? Math.min(1, b.alpha * T.markerAlpha) : b.alpha;
      parts.push(`<path d="${strokeToPathData(s)}" fill="${resolveColor(s.color, doc.theme)}"${op < 1 ? ` fill-opacity="${op}"` : ''}${style}/>`);
    }
  }
  parts.push('</svg>');
  return { blob: new Blob([parts.join('\n')], { type: 'image/svg+xml' }), name: safeName(doc.title) + '.svg' };
}

export async function exportPNG(doc) {
  const layout = buildLayout(doc.folds);
  const scale = 2;
  const end = mapToDisplay(layout, contentBottom(doc) + 60);
  const hUnits = Math.max(A4_H, Math.ceil(end));
  const w = PAGE_W * scale;
  const h = Math.min(16000, hUnits * scale);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  renderScene({ ctx, w, h, dpr: 1, view: { x: 0, y: 0, z: scale }, doc, layout, showTabs: true });
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return { blob, name: safeName(doc.title) + '.png' };
}

export function exportJSON(docs) {
  const payload = { format: FORMAT, version: 1, exported: Date.now(), docs: Array.isArray(docs) ? docs : [docs] };
  const name = Array.isArray(docs) ? 'Faltnotiz_Backup.json' : safeName(docs.title) + '.faltnotiz.json';
  return { blob: new Blob([JSON.stringify(payload)], { type: 'application/json' }), name };
}

/** Liest eine Export-Datei und liefert Dokumente mit neuen IDs. */
export function parseImport(text) {
  const data = JSON.parse(text);
  const list = data && data.format === FORMAT ? data.docs : data && data.strokes ? [data] : null;
  if (!list || !list.length) throw new Error('Keine Faltnotiz-Datei');
  return list.map((d) => {
    const doc = { ...d, id: uid(), updated: Date.now() };
    doc.strokes = (d.strokes || []).map((s) => ({ ...s, bbox: computeBBox(s.pts, s.width) }));
    doc.folds = d.folds || [];
    doc.nextZ = Math.max(d.nextZ || 1, ...doc.strokes.map((s) => s.z + 1), 1);
    return doc;
  });
}

export async function deliverFile({ blob, name }) {
  const file = new File([blob], name, { type: blob.type });
  const isTouch = navigator.maxTouchPoints > 1;
  if (isTouch && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
