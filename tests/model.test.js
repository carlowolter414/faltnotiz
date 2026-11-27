import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLayout,
  mapToDisplay,
  mapToContent,
  isHidden,
  contentRangeForDisplay,
  topLevelFolds,
  createDoc,
  History,
} from '../js/model.js';
import { recognizeShape, splitRuns, resample, strokeToPathData, makeStroke, linePoints } from '../js/geometry.js';
import { invertLightness, resolveColor } from '../js/theme.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('ohne Falten ist die Abbildung die Identität', () => {
  const L = buildLayout([]);
  close(mapToDisplay(L, 0), 0);
  close(mapToDisplay(L, 1234), 1234);
  close(mapToContent(L, 500), 500);
});

test('eine Falte versteckt ihren Bereich', () => {
  const f = { id: 'a', y0: 100, y1: 300 };
  const L = buildLayout([f]);
  close(mapToDisplay(L, 50), 50);
  close(mapToDisplay(L, 200), 100); // versteckt -> Falzkante
  close(mapToDisplay(L, 400), 200);
  close(mapToContent(L, 200), 400);
  close(mapToContent(L, 100, 'after'), 300);
  close(mapToContent(L, 100, 'before'), 100);
  assert.equal(isHidden(L, 200), true);
  assert.equal(isHidden(L, 100), false);
  assert.equal(isHidden(L, 350), false);
  assert.equal(L.edges.length, 1);
  close(L.edges[0].d, 100);
});

test('verschachtelte Falten: äußere ausklappen lässt innere zu', () => {
  const inner = { id: 'i', y0: 150, y1: 200 };
  const outer = { id: 'o', y0: 100, y1: 400 };
  let L = buildLayout([inner, outer]);
  assert.deepEqual(topLevelFolds([inner, outer]).map((f) => f.id), ['o']);
  close(mapToDisplay(L, 500), 200);
  // äußere entfernen
  L = buildLayout([inner]);
  close(mapToDisplay(L, 500), 450);
  close(mapToDisplay(L, 175), 150);
});

test('neue Falte über Falzkante schließt die vorhandene ein', () => {
  const f = { id: 'a', y0: 100, y1: 300 };
  const L = buildLayout([f]);
  // Anzeigebereich 50..150 überdeckt die Kante bei 100
  const r = contentRangeForDisplay(L, 50, 150);
  close(r.c0, 50);
  close(r.c1, 350);
  // Bereich, der an der Kante endet, enthält die Falte (Bias)
  const r2 = contentRangeForDisplay(L, 60, 100);
  close(r2.c1, 300);
});

test('Animation staucht den Bereich und berücksichtigt innere Falten', () => {
  const inner = { id: 'i', y0: 200, y1: 260 };
  const L = buildLayout([inner], { y0: 100, y1: 400, h: 120 });
  // sichtbare Länge 300-60 = 240 -> auf 120 gestaucht
  close(L.anim.h, 120);
  close(mapToDisplay(L, 400), 220);
  close(mapToDisplay(L, 500), 320);
  close(mapToDisplay(L, 200), 150);
});

test('Undo/Redo für Falten', () => {
  const doc = createDoc();
  const h = new History(doc);
  const fold = { id: 'x', y0: 10, y1: 20 };
  h.push({ type: 'fold', fold }, false);
  assert.equal(doc.folds.length, 1);
  h.undo();
  assert.equal(doc.folds.length, 0);
  h.redo();
  assert.equal(doc.folds.length, 1);
  h.push({ type: 'unfold', fold }, false);
  assert.equal(doc.folds.length, 0);
  h.undo();
  assert.equal(doc.folds.length, 1);
});

test('Undo/Redo für Striche hält z-Reihenfolge', () => {
  const doc = createDoc();
  const h = new History(doc);
  const a = makeStroke({ tool: 'fineliner', color: 'ink', width: 2, pts: [0, 0, 0.5, 10, 10, 0.5], z: 1 });
  const b = makeStroke({ tool: 'fineliner', color: 'ink', width: 2, pts: [0, 0, 0.5, 10, 10, 0.5], z: 2 });
  h.push({ type: 'strokes', removed: [], added: [b, a] }, false);
  assert.deepEqual(doc.strokes.map((s) => s.z), [1, 2]);
  h.push({ type: 'strokes', removed: [a], added: [] }, false);
  assert.equal(doc.strokes.length, 1);
  h.undo();
  assert.deepEqual(doc.strokes.map((s) => s.z), [1, 2]);
});

test('Radierer: Teilen in Läufe', () => {
  const pts = resample([0, 0, 0.5, 100, 0, 0.5], 10);
  const runs = splitRuns(pts, (i) => Math.abs(pts[3 * i] - 50) > 15);
  assert.equal(runs.length, 2);
});

test('Formerkennung: Linie, Rechteck, Kreis', () => {
  const line = [];
  for (let i = 0; i <= 50; i++) line.push(i * 4, i * 2 + Math.sin(i) * 0.8, 0.5);
  assert.equal(recognizeShape(line).type, 'line');

  const rect = [];
  const edge = (ax, ay, bx, by) => {
    for (let i = 0; i < 20; i++) rect.push(ax + ((bx - ax) * i) / 20, ay + ((by - ay) * i) / 20, 0.5);
  };
  edge(0, 0, 200, 2);
  edge(200, 2, 198, 120);
  edge(198, 120, 1, 118);
  edge(1, 118, 0, 3);
  assert.equal(recognizeShape(rect).type, 'rect');

  const circ = [];
  for (let i = 0; i <= 60; i++) {
    const t = (i / 60) * Math.PI * 2;
    circ.push(100 + 80 * Math.cos(t), 100 + 78 * Math.sin(t), 0.5);
  }
  assert.equal(recognizeShape(circ).type, 'circle');
});

test('Konturdaten werden erzeugt', () => {
  const s = makeStroke({ tool: 'fountain', color: 'ink', width: 3, pts: linePoints(0, 0, 50, 50), z: 1 });
  assert.ok(strokeToPathData(s).startsWith('M'));
});

test('Farben: Helligkeit spiegeln ist umkehrbar', () => {
  assert.equal(invertLightness('#000000'), '#ffffff');
  assert.equal(resolveColor('ink', 'dark'), '#f2f2f4');
  const c = '#3366cc';
  const back = invertLightness(invertLightness(c));
  assert.ok(Math.abs(parseInt(back.slice(1, 3), 16) - 0x33) <= 2);
});
