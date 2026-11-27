// Abschnitte (eingeklappte Bereiche): Namen und Verschieben auf der Seite.
// Reines Modul ohne DOM.

import { uid } from './model.js';
import { computeBBox } from './geometry.js';

/** Feste Namensvorschläge für Abschnitte. */
export const SECTION_NAMES = ['Skizze', 'Erklärung', 'Notiz', 'Beispiel', 'Rechnung', 'Idee', 'Aufgabe', 'Zusammenfassung'];

function yRange(pts) {
  let mn = Infinity;
  let mx = -Infinity;
  for (let i = 1; i < pts.length; i += 3) {
    if (pts[i] < mn) mn = pts[i];
    if (pts[i] > mx) mx = pts[i];
  }
  return [mn, mx];
}

function zoneOf(y, ys) {
  let z = 0;
  for (const b of ys) if (y > b) z++;
  return z;
}

/** Teilt Punkte an den Grenzen ys (aufsteigend) und fügt dort Schnittpunkte ein. */
export function splitAtYs(pts, ys) {
  const pieces = [];
  let cur = [pts[0], pts[1], pts[2]];
  let zc = zoneOf(pts[1], ys);
  for (let i = 3; i < pts.length; i += 3) {
    const ax = pts[i - 3];
    const ay = pts[i - 2];
    const ap = pts[i - 1];
    const bx = pts[i];
    const by = pts[i + 1];
    const bp = pts[i + 2];
    const zb = zoneOf(by, ys);
    if (zb !== zc) {
      const down = zb > zc;
      const bounds = down ? ys.filter((v) => v >= ay && v < by) : ys.filter((v) => v < ay && v >= by).reverse();
      for (const v of bounds) {
        const t = by === ay ? 0 : (v - ay) / (by - ay);
        const x = ax + (bx - ax) * t;
        const p = ap + (bp - ap) * t;
        cur.push(x, v, p);
        pieces.push(cur);
        cur = [x, v, p];
      }
      zc = zb;
    }
    cur.push(bx, by, bp);
  }
  pieces.push(cur);
  return pieces;
}

/**
 * Verschiebt einen (geschlossenen, obersten) Abschnitt an die Inhaltsposition T.
 * Der Inhalt dazwischen rückt nach. Striche über den Grenzen werden geteilt.
 * Ergebnis: {strokes, folds} als neue Arrays oder null, wenn sich nichts ändert.
 */
export function moveSection(doc, fold, T) {
  const { y0, y1 } = fold;
  if (T >= y0 && T <= y1) return null;
  const L = y1 - y0;
  const delta =
    T < y0
      ? (y) => (y >= y0 && y <= y1 ? T - y0 : y >= T && y < y0 ? L : 0)
      : (y) => (y >= y0 && y <= y1 ? T - y1 : y > y1 && y < T ? -L : 0);
  const ys = [y0, y1, T].sort((a, b) => a - b);

  const shift = (pts, d) => {
    const out = pts.slice();
    for (let i = 1; i < out.length; i += 3) out[i] = Math.round((out[i] + d) * 100) / 100;
    return out;
  };

  const strokes = [];
  for (const s of doc.strokes) {
    const [mn, mx] = yRange(s.pts);
    const crosses = ys.some((v) => mn < v && mx > v);
    if (!crosses) {
      const d = delta((mn + mx) / 2);
      if (!d) strokes.push(s);
      else {
        const pts = shift(s.pts, d);
        strokes.push({ ...s, pts, bbox: computeBBox(pts, s.width) });
      }
      continue;
    }
    for (const piece of splitAtYs(s.pts, ys)) {
      if (piece.length < 6) continue;
      const [a, b] = yRange(piece);
      const pts = shift(piece, delta((a + b) / 2));
      strokes.push({ ...s, id: uid(), pts, bbox: computeBBox(pts, s.width) });
    }
  }

  const folds = doc.folds.map((f) => {
    const d = delta((f.y0 + f.y1) / 2);
    return d ? { ...f, y0: f.y0 + d, y1: f.y1 + d } : f;
  });
  return { strokes, folds };
}
