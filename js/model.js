// Datenmodell: Dokument, Falten-Layout (Inhalt <-> Anzeige) und Undo-Verlauf.
// Reines Modul ohne DOM, damit es mit `node --test` geprüft werden kann.

export const UNITS_PER_MM = 4;
export const PAGE_W = 210 * UNITS_PER_MM; // 840 Einheiten = A4-Breite
export const A4_H = 297 * UNITS_PER_MM; // 1188 Einheiten = A4-Höhe
const FAR = 1e6;

export function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function createDoc(title = 'Neue Notiz') {
  const now = Date.now();
  return {
    id: uid(),
    title,
    created: now,
    updated: now,
    theme: 'light',
    pattern: 'blank',
    pageBreaks: true,
    nextZ: 1,
    strokes: [],
    folds: [],
  };
}

/* ------------------------------------------------------------------ */
/* Falten                                                              */
/* ------------------------------------------------------------------ */

// Liegt Falte f (Index fi) innerhalb von Falte o (Index oi)?
// Bei identischem Bereich gilt die später angelegte als äußere.
function isInside(f, o, fi, oi) {
  if (f === o) return false;
  if (f.y0 < o.y0 || f.y1 > o.y1) return false;
  if (f.y0 === o.y0 && f.y1 === o.y1) return oi > fi;
  return true;
}

/** Falten, die in keiner anderen Falte liegen, nach y sortiert. */
export function topLevelFolds(folds) {
  return folds
    .filter((f, fi) => !folds.some((o, oi) => isInside(f, o, fi, oi)))
    .sort((a, b) => a.y0 - b.y0);
}

/** Oberste Falten innerhalb des Inhaltsbereichs [y0, y1]. */
export function topLevelWithin(folds, y0, y1) {
  return topLevelFolds(folds.filter((f) => f.y0 >= y0 && f.y1 <= y1));
}

/** Direkte Kinder einer Falte. */
export function childFolds(folds, fold) {
  const idx = folds.indexOf(fold);
  return topLevelFolds(folds.filter((f, i) => isInside(f, fold, i, idx)));
}

/** Sichtbare Länge eines Bereichs, wenn alle inneren Falten geschlossen sind. */
export function visibleLength(folds, y0, y1) {
  const kids = topLevelWithin(folds, y0, y1);
  return y1 - y0 - kids.reduce((s, k) => s + (k.y1 - k.y0), 0);
}

/**
 * Baut das Layout: eine lückenlose Folge von Stücken {c0, c1, d0, h}.
 * c = Inhaltskoordinate (ungefaltet), d = Anzeigekoordinate.
 * h = angezeigte Höhe (0 bei geschlossener Falte).
 * anim = {y0, y1, h}: ein Bereich, der gerade animiert ein- oder ausklappt
 * und mit der Höhe h (gestaucht) dargestellt wird.
 */
export function buildLayout(folds, anim = null) {
  let tops = topLevelFolds(folds);
  const items = [];
  if (anim) {
    tops = tops.filter((f) => !(f.y0 >= anim.y0 && f.y1 <= anim.y1));
    items.push({ type: 'anim', y0: anim.y0, y1: anim.y1 });
  }
  for (const f of tops) items.push({ type: 'fold', f, y0: f.y0, y1: f.y1 });
  items.sort((a, b) => a.y0 - b.y0);

  const pieces = [];
  const edges = [];
  let animRect = null;
  let c = -FAR;
  let d = -FAR;
  const push = (c0, c1, h, extra) => {
    if (c1 <= c0) return;
    pieces.push({ c0, c1, d0: d, h, ...extra });
    d += h;
  };

  for (const it of items) {
    const y0 = Math.max(it.y0, c);
    const y1 = it.y1;
    if (y1 <= y0) continue;
    push(c, y0, y0 - c);
    if (it.type === 'fold') {
      edges.push({ fold: it.f, d, len: it.f.y1 - it.f.y0 });
      push(y0, y1, 0, { fold: it.f });
    } else {
      const kids = topLevelWithin(folds, y0, y1);
      const vis = visibleLength(folds, y0, y1);
      const k = vis > 0 ? Math.max(0, anim.h) / vis : 0;
      const start = d;
      let cc = y0;
      for (const kid of kids) {
        push(cc, kid.y0, (kid.y0 - cc) * k, { anim: true });
        push(kid.y0, kid.y1, 0, { anim: true, fold: kid });
        cc = kid.y1;
      }
      push(cc, y1, (y1 - cc) * k, { anim: true });
      animRect = { d0: start, h: d - start, y0, y1 };
    }
    c = y1;
  }
  push(c, FAR, FAR - c);
  return { pieces, edges, anim: animRect };
}

function pieceIndexForContent(P, c) {
  let lo = 0;
  let hi = P.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (P[mid].c0 <= c) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function mapToDisplay(L, c) {
  const p = L.pieces[pieceIndexForContent(L.pieces, c)];
  if (p.h === 0) return p.d0;
  return p.d0 + ((c - p.c0) * p.h) / (p.c1 - p.c0);
}

/**
 * Anzeige -> Inhalt. An einer Falzkante ist die Abbildung mehrdeutig:
 * bias 'after' liefert das Ende der Falte, 'before' den Anfang.
 * Gibt {c, i} zurück (i = Index des sichtbaren Stücks).
 */
export function mapToContentEx(L, d, bias = 'after') {
  const P = L.pieces;
  let lo = 0;
  let hi = P.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (P[mid].d0 <= d) lo = mid;
    else hi = mid - 1;
  }
  let i = lo;
  if (bias === 'before') {
    while (i > 0 && (P[i].d0 >= d || P[i].h === 0)) i--;
  } else {
    while (i < P.length - 1 && P[i].h === 0) i++;
  }
  const p = P[i];
  let c = p.h === 0 ? p.c1 : p.c0 + ((d - p.d0) * (p.c1 - p.c0)) / p.h;
  c = Math.min(p.c1, Math.max(p.c0, c));
  return { c, i };
}

export function mapToContent(L, d, bias = 'after') {
  return mapToContentEx(L, d, bias).c;
}

/** Liegt der Inhaltspunkt c im Inneren einer geschlossenen Falte? */
export function isHidden(L, c) {
  const p = L.pieces[pieceIndexForContent(L.pieces, c)];
  return p.h === 0 && c > p.c0 && c < p.c1;
}

export function visiblePieceIndex(L, c) {
  return pieceIndexForContent(L.pieces, c);
}

/** Inhaltsbereich [c0, c1] aus einem Anzeigebereich, inklusive Falten an den Rändern. */
export function contentRangeForDisplay(L, d0, d1) {
  const a = Math.min(d0, d1);
  const b = Math.max(d0, d1);
  return { c0: mapToContent(L, a, 'before'), c1: mapToContent(L, b, 'after') };
}

/* ------------------------------------------------------------------ */
/* Striche                                                             */
/* ------------------------------------------------------------------ */

export function contentBottom(doc) {
  let m = 0;
  for (const s of doc.strokes) if (s.bbox[3] > m) m = s.bbox[3];
  return m;
}

function insertByZ(arr, s) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].z <= s.z) lo = mid + 1;
    else hi = mid;
  }
  arr.splice(lo, 0, s);
}

export function addStrokes(doc, strokes) {
  for (const s of strokes) insertByZ(doc.strokes, s);
}

export function removeStrokes(doc, strokes) {
  const ids = new Set(strokes.map((s) => s.id));
  doc.strokes = doc.strokes.filter((s) => !ids.has(s.id));
}

/* ------------------------------------------------------------------ */
/* Verlauf (Undo/Redo)                                                 */
/* ------------------------------------------------------------------ */

export function applyCmd(doc, cmd, dir) {
  switch (cmd.type) {
    case 'strokes': {
      const rem = dir > 0 ? cmd.removed : cmd.added;
      const add = dir > 0 ? cmd.added : cmd.removed;
      removeStrokes(doc, rem);
      addStrokes(doc, add);
      break;
    }
    case 'fold':
      if (dir > 0) doc.folds.push(cmd.fold);
      else doc.folds = doc.folds.filter((f) => f.id !== cmd.fold.id);
      break;
    case 'unfold':
      if (dir > 0) doc.folds = doc.folds.filter((f) => f.id !== cmd.fold.id);
      else doc.folds.push(cmd.fold);
      break;
    case 'batch':
      if (dir > 0) for (const c of cmd.cmds) applyCmd(doc, c, 1);
      else for (let i = cmd.cmds.length - 1; i >= 0; i--) applyCmd(doc, cmd.cmds[i], -1);
      break;
    case 'prop':
      doc[cmd.key] = dir > 0 ? cmd.to : cmd.from;
      break;
    case 'state': {
      const s = dir > 0 ? cmd.after : cmd.before;
      doc.strokes = s.strokes.slice();
      doc.folds = s.folds.slice();
      break;
    }
    case 'foldName': {
      const name = dir > 0 ? cmd.to : cmd.from;
      doc.folds = doc.folds.map((f) => (f.id === cmd.id ? { ...f, name } : f));
      break;
    }
    default:
      throw new Error('Unbekannter Befehl ' + cmd.type);
  }
}

export class History {
  constructor(doc, limit = 300) {
    this.doc = doc;
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
  }
  /** Befehl ausführen (applied=false) oder nur eintragen (applied=true). */
  push(cmd, applied = true) {
    if (!applied) applyCmd(this.doc, cmd, 1);
    this.undoStack.push(cmd);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
  }
  undo() {
    const c = this.undoStack.pop();
    if (!c) return null;
    applyCmd(this.doc, c, -1);
    this.redoStack.push(c);
    return c;
  }
  redo() {
    const c = this.redoStack.pop();
    if (!c) return null;
    applyCmd(this.doc, c, 1);
    this.undoStack.push(c);
    return c;
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
}
