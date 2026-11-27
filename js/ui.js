// Oberfläche: Werkzeugleiste, Popover (Farben/Stärken/Menü), Auswahlmenü, Notizliste, Hinweise.

import { BRUSHES } from './geometry.js';
import { INK_COLORS, MARKER_COLORS, resolveColor, customColorSpec } from './theme.js';
import * as store from './storage.js';
import { exportSVG, exportPNG, exportJSON, parseImport, deliverFile } from './exporter.js';
import { uid } from './model.js';
import { SECTION_NAMES } from './sections.js';

const $ = (s, el = document) => el.querySelector(s);
const h = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function initUI(api) {
  const { app } = api;
  const popover = $('#popover');
  const selMenu = $('#selMenu');
  const toastEl = $('#toast');
  const library = $('#library');
  const fileInput = $('#fileInput');
  let popoverFor = null;
  let selMenuMode = null; // 'sel' | 'paste'
  let pasteAt = null;
  let toastTimer = 0;

  /* ---------- Hinweise ---------- */
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2400);
  }

  /* ---------- Popover ---------- */
  function closePopovers() {
    popover.classList.add('hidden');
    popoverFor = null;
    if (selMenuMode === 'paste') hideSelMenu();
  }

  function openPopover(anchor, content, key) {
    if (popoverFor === key && !popover.classList.contains('hidden')) {
      closePopovers();
      return;
    }
    popover.innerHTML = '';
    popover.appendChild(content);
    popover.classList.remove('hidden');
    popoverFor = key;
    const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
    const pw = popover.offsetWidth;
    const ph = popover.offsetHeight;
    const cx = (r.left + r.right) / 2;
    const x = Math.min(Math.max(8, cx - pw / 2), window.innerWidth - pw - 8);
    let y = r.bottom + 8;
    if (y + ph > window.innerHeight - 8) y = Math.max(8, r.top - ph - 8);
    popover.style.left = x + 'px';
    popover.style.top = y + 'px';
  }

  /** Abschnitt benennen: feste Vorschläge + eigener Name. */
  function openSectionNamer(fold, rect) {
    const el = h('<div class="pop namer"></div>');
    el.appendChild(h('<div class="pop-title">Abschnitt benennen</div>'));
    const chips = h('<div class="chips"></div>');
    for (const n of SECTION_NAMES) {
      const b = h(`<button class="chip${fold.name === n ? ' on' : ''}">${esc(n)}</button>`);
      b.addEventListener('click', () => {
        api.renameSection(fold.id, n);
        closePopovers();
      });
      chips.appendChild(b);
    }
    el.appendChild(chips);
    const form = h(`<form class="row custom-name">
      <input type="text" maxlength="40" placeholder="Eigener Name …" value="${esc(SECTION_NAMES.includes(fold.name) ? '' : fold.name || '')}">
      <button class="btn" type="submit">OK</button></form>`);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = $('input', form).value.trim();
      if (v) api.renameSection(fold.id, v);
      closePopovers();
    });
    el.appendChild(form);
    if (fold.name) {
      const rm = h('<button class="menu-item danger-text">Name entfernen</button>');
      rm.addEventListener('click', () => {
        api.renameSection(fold.id, '');
        closePopovers();
      });
      el.appendChild(rm);
    }
    popoverFor = null;
    openPopover(rect, el, 'namer:' + fold.id);
  }

  document.addEventListener('pointerdown', (e) => {
    if (popover.classList.contains('hidden')) return;
    if (popover.contains(e.target) || e.target.closest('#toolbar')) return;
    if (e.target.closest('#stage')) return; // Stage schließt selbst
    closePopovers();
  });

  function swatchButton(spec, active, onPick, theme) {
    const b = h(`<button class="swatch${active ? ' active' : ''}" aria-label="Farbe"></button>`);
    b.style.setProperty('--c', resolveColor(spec, theme));
    b.addEventListener('click', () => onPick(spec));
    return b;
  }

  function toolPopover(tool) {
    const theme = app.doc.theme;
    const el = h('<div class="pop"></div>');
    if (tool === 'eraser') {
      const er = app.settings.eraser;
      el.appendChild(h('<div class="pop-title">Radierer</div>'));
      const seg = h(`<div class="seg">
        <button data-m="stroke" class="${er.mode === 'stroke' ? 'on' : ''}">Ganzer Strich</button>
        <button data-m="pixel" class="${er.mode === 'pixel' ? 'on' : ''}">Pixel</button></div>`);
      seg.addEventListener('click', (e) => {
        const m = e.target.dataset.m;
        if (!m) return;
        api.setToolOptions('eraser', { mode: m });
        seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
      });
      el.appendChild(seg);
      el.appendChild(h('<div class="pop-label">Größe</div>'));
      const range = h(`<input type="range" min="6" max="70" step="1" value="${er.size}">`);
      range.addEventListener('input', () => api.setToolOptions('eraser', { size: +range.value }));
      el.appendChild(range);
      return el;
    }
    if (tool === 'lasso') {
      el.appendChild(h('<div class="pop-title">Lasso</div>'));
      el.appendChild(
        h(`<p class="pop-text">Mit dem Stift einen Bereich umkreisen. Danach verschieben, an den Ecken <b>skalieren</b> (verlustfrei, Vektor), am blauen Punkt drehen. Tippen ins Leere fügt Kopiertes ein.</p>`)
      );
      return el;
    }
    if (tool === 'fold') {
      el.appendChild(h('<div class="pop-title">Falten</div>'));
      el.appendChild(
        h(`<p class="pop-text">Mit dem Stift an der Falzstelle aufsetzen und <b>nach oben oder unten ziehen</b>: Der überstrichene Streifen klappt unter das Papier. Zum Ausklappen die Falzkante oder den Reiter <b>↕</b> antippen (geht mit jedem Werkzeug und mit dem Finger).</p>`)
      );
      const b = h('<button class="btn wide">Alle Falten ausklappen</button>');
      b.addEventListener('click', () => {
        api.unfoldAll();
        closePopovers();
      });
      el.appendChild(b);
      return el;
    }
    const brush = BRUSHES[tool];
    const ts = app.settings.tools[tool];
    el.appendChild(h(`<div class="pop-title">${brush.name}</div>`));
    const grid = h('<div class="swatches"></div>');
    const palette = brush.marker ? MARKER_COLORS : INK_COLORS;
    const pick = (spec) => {
      api.setToolOptions(tool, { color: spec });
      grid.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
      render();
    };
    const render = () => {
      grid.innerHTML = '';
      for (const c of palette) grid.appendChild(swatchButton(c.id, ts.color === c.id, pick, theme));
      if (ts.color && ts.color[0] === '#') grid.appendChild(swatchButton(ts.color, true, pick, theme));
    };
    render();
    el.appendChild(grid);
    const custom = h(`<label class="row"><span>Eigene Farbe</span><input type="color" value="${resolveColor(ts.color, theme)}"></label>`);
    $('input', custom).addEventListener('input', (e) => {
      api.setToolOptions(tool, { color: customColorSpec(e.target.value, app.doc.theme) });
      render();
    });
    el.appendChild(custom);
    if (theme === 'dark') el.appendChild(h('<p class="pop-hint">Farben werden auf weißem Hintergrund automatisch angepasst.</p>'));
    el.appendChild(h('<div class="pop-label">Strichstärke</div>'));
    const widths = h('<div class="widths"></div>');
    const range = h(`<input type="range" min="${brush.marker ? 4 : 0.5}" max="${brush.marker ? 48 : 12}" step="0.1" value="${ts.width}">`);
    const renderWidths = () => {
      widths.innerHTML = '';
      brush.widths.forEach((w, i) => {
        const b = h(`<button class="wbtn${Math.abs(ts.width - w) < 0.05 ? ' active' : ''}"><span></span></button>`);
        const px = brush.marker ? 6 + i * 5 : 3 + i * 3.5;
        const dot = $('span', b);
        dot.style.width = dot.style.height = px + 'px';
        dot.style.background = resolveColor(ts.color, theme);
        b.addEventListener('click', () => {
          api.setToolOptions(tool, { width: w });
          range.value = w;
          renderWidths();
        });
        widths.appendChild(b);
      });
    };
    renderWidths();
    range.addEventListener('input', () => {
      api.setToolOptions(tool, { width: +range.value });
      renderWidths();
    });
    el.appendChild(widths);
    el.appendChild(range);
    return el;
  }

  function toggleRow(label, value, onChange) {
    const row = h(`<label class="row toggle"><span>${label}</span><input type="checkbox" ${value ? 'checked' : ''}><i></i></label>`);
    $('input', row).addEventListener('change', (e) => onChange(e.target.checked));
    return row;
  }

  function menuPopover() {
    const el = h('<div class="pop menu"></div>');
    el.appendChild(h('<div class="pop-label">Papier</div>'));
    const pats = [
      ['blank', 'Blanko'],
      ['lines', 'Liniert'],
      ['grid', 'Kariert'],
      ['dots', 'Punkte'],
    ];
    const seg = h(`<div class="seg">${pats.map(([k, n]) => `<button data-p="${k}" class="${app.doc.pattern === k ? 'on' : ''}">${n}</button>`).join('')}</div>`);
    seg.addEventListener('click', (e) => {
      const p = e.target.dataset.p;
      if (!p) return;
      api.setDocProp('pattern', p);
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.p === p));
    });
    el.appendChild(seg);
    const segT = h(`<div class="seg">
      <button data-t="light" class="${app.doc.theme === 'light' ? 'on' : ''}">Weiß</button>
      <button data-t="dark" class="${app.doc.theme === 'dark' ? 'on' : ''}">Schwarz</button></div>`);
    segT.addEventListener('click', (e) => {
      const t = e.target.dataset.t;
      if (!t) return;
      api.setDocProp('theme', t);
      segT.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
    });
    el.appendChild(segT);
    el.appendChild(toggleRow('A4-Seitenlinien', app.doc.pageBreaks, (v) => api.setDocProp('pageBreaks', v)));
    el.appendChild(toggleRow('Formerkennung (Stift halten)', app.settings.shapes, (v) => api.setSetting('shapes', v)));
    el.appendChild(toggleRow('Mit dem Finger zeichnen', app.settings.fingerDraw, (v) => api.setSetting('fingerDraw', v)));
    el.appendChild(h('<hr>'));
    const btn = (label, fn) => {
      const b = h(`<button class="menu-item">${label}</button>`);
      b.addEventListener('click', async () => {
        closePopovers();
        try {
          await fn();
        } catch (err) {
          console.error(err);
          toast('Fehler: ' + err.message);
        }
      });
      el.appendChild(b);
    };
    btn('Alle Falten ausklappen', () => api.unfoldAll());
    btn('Auf Seitenbreite zoomen', () => api.resetZoom());
    btn('Ganze A4-Seite anzeigen', () => api.fitPage());
    btn('Vollbild', () => api.toggleFocus(true));
    el.appendChild(h('<hr>'));
    btn('Als SVG exportieren (Vektor, ausgeklappt)', () => deliverFile(exportSVG(app.doc)));
    btn('Als PNG exportieren (wie angezeigt)', async () => deliverFile(await exportPNG(app.doc)));
    btn('Notiz sichern (.json)', () => deliverFile(exportJSON(app.doc)));
    btn('Importieren …', () => fileInput.click());
    el.appendChild(h('<p class="pop-hint">Notizen liegen nur lokal auf diesem Gerät. Sichere sie regelmäßig über die Notizliste („Alles sichern“).</p>'));
    return el;
  }

  /* ---------- Werkzeugleiste ---------- */
  document.querySelectorAll('[data-tool]').forEach((b) => {
    b.addEventListener('click', () => {
      const tool = b.dataset.tool;
      if (app.settings.tool === tool) openPopover(b, toolPopover(tool), 'tool:' + tool);
      else {
        closePopovers();
        api.setTool(tool);
      }
    });
  });
  $('#btnColor').addEventListener('click', (e) => {
    const tool = app.settings.tool;
    openPopover(e.currentTarget, toolPopover(tool), 'tool:' + tool);
  });
  $('#btnUndo').addEventListener('click', () => api.undo());
  $('#btnRedo').addEventListener('click', () => api.redo());
  $('#btnRuler').addEventListener('click', () => api.toggleRuler());
  $('#btnTheme').addEventListener('click', () => api.toggleTheme());
  $('#btnMenu').addEventListener('click', (e) => openPopover(e.currentTarget, menuPopover(), 'menu'));
  $('#btnTitle').addEventListener('click', () => {
    const t = prompt('Name der Notiz', app.doc.title);
    if (t && t.trim()) api.renameDoc(t.trim());
  });
  $('#btnLibrary').addEventListener('click', () => openLibrary());
  $('#btnFocus').addEventListener('click', () => api.toggleFocus(true));
  $('#focusExit').addEventListener('click', () => api.toggleFocus(false));
  $('#focusUndo').addEventListener('click', () => api.undo());

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    try {
      const docs = parseImport(await f.text());
      for (const d of docs) await store.saveDoc(d, null);
      await api.openDoc(docs[0]);
      api.saveNow();
      toast(docs.length > 1 ? `${docs.length} Notizen importiert` : 'Notiz importiert');
      if (!library.classList.contains('hidden')) renderLibrary();
    } catch (err) {
      toast('Import fehlgeschlagen: ' + err.message);
    }
  });

  function refresh() {
    const doc = app.doc;
    if (!doc) return;
    document.documentElement.dataset.theme = doc.theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = doc.theme === 'dark' ? '#1b1b1e' : '#f6f6f8';
    const tool = app.settings.tool;
    document.querySelectorAll('[data-tool]').forEach((b) => {
      const t = b.dataset.tool;
      b.classList.toggle('active', t === tool);
      const ts = app.settings.tools[t];
      if (ts) b.style.setProperty('--tip', resolveColor(ts.color, doc.theme));
    });
    const ts = app.settings.tools[tool];
    const cb = $('#btnColor');
    cb.style.display = ts || tool === 'eraser' ? '' : 'none';
    if (ts) {
      cb.style.setProperty('--c', resolveColor(ts.color, doc.theme));
      cb.classList.remove('eraser');
    } else cb.classList.add('eraser');
    $('#btnUndo').disabled = !app.history.canUndo;
    $('#btnRedo').disabled = !app.history.canRedo;
    $('#btnRuler').classList.toggle('active', app.ruler.visible);
    $('#btnTitle').textContent = doc.title;
    document.title = doc.title + ' – Faltnotiz';
  }

  /* ---------- Auswahlmenü ---------- */
  function hideSelMenu() {
    selMenu.classList.add('hidden');
    selMenuMode = null;
  }

  function updateSelectionMenu(hideDuringTransform = false) {
    if (!app.selection || hideDuringTransform) {
      if (selMenuMode === 'sel' || hideDuringTransform) hideSelMenu();
      return;
    }
    selMenuMode = 'sel';
    selMenu.innerHTML = '';
    const items = [
      ['Ausschneiden', () => api.copySelection(true)],
      ['Kopieren', () => api.copySelection()],
      ['Duplizieren', () => api.duplicateSelection()],
      ['Löschen', () => api.deleteSelection()],
      ['Farbe', () => toggleColors()],
      ['Zoom', () => api.zoomToSelection()],
    ];
    const row = h('<div class="sel-row"></div>');
    for (const [label, fn] of items) {
      const b = h(`<button>${label}</button>`);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        fn();
      });
      row.appendChild(b);
    }
    selMenu.appendChild(row);
    const colors = h('<div class="sel-colors hidden"></div>');
    for (const c of INK_COLORS) {
      colors.appendChild(
        swatchButton(c.id, false, (spec) => api.recolorSelection(spec), app.doc.theme)
      );
    }
    for (const c of MARKER_COLORS) colors.appendChild(swatchButton(c.id, false, (spec) => api.recolorSelection(spec), app.doc.theme));
    selMenu.appendChild(colors);
    function toggleColors() {
      colors.classList.toggle('hidden');
      positionSelectionMenu();
    }
    selMenu.classList.remove('hidden');
    positionSelectionMenu();
  }

  function showPasteMenu(p, d) {
    pasteAt = d;
    selMenuMode = 'paste';
    selMenu.innerHTML = '';
    const b = h('<button>Einfügen</button>');
    b.addEventListener('click', () => {
      hideSelMenu();
      api.paste(pasteAt);
    });
    const row = h('<div class="sel-row"></div>');
    row.appendChild(b);
    selMenu.appendChild(row);
    selMenu.classList.remove('hidden');
    selMenu.style.left = Math.max(8, p.x - selMenu.offsetWidth / 2) + 'px';
    selMenu.style.top = Math.max(8, p.y - 56) + 'px';
  }

  function positionSelectionMenu() {
    if (selMenuMode !== 'sel') return;
    const r = api.selectionScreenRect();
    if (!r) return;
    const stage = $('#stage').getBoundingClientRect();
    const mw = selMenu.offsetWidth;
    const mh = selMenu.offsetHeight;
    let x = (r.x0 + r.x1) / 2 - mw / 2;
    x = Math.min(Math.max(8, x), stage.width - mw - 8);
    let y = r.y0 - mh - 44;
    if (y < 8) y = r.y1 + 16;
    if (y + mh > stage.height - 8) y = Math.max(8, stage.height - mh - 8);
    selMenu.style.left = x + 'px';
    selMenu.style.top = y + 'px';
  }

  /* ---------- Notizliste ---------- */
  function openLibrary() {
    closePopovers();
    api.saveNow().then(renderLibrary);
    library.classList.remove('hidden');
  }

  function closeLibrary() {
    library.classList.add('hidden');
  }

  async function renderLibrary() {
    const metas = await store.listMeta();
    const grid = $('.lib-grid', library);
    grid.innerHTML = '';
    const fmt = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
    for (const m of metas) {
      const card = h(`<div class="card${app.doc && m.id === app.doc.id ? ' current' : ''}">
        <button class="thumb ${m.theme === 'dark' ? 'dark' : ''}">${m.thumb ? `<img alt="" src="${m.thumb}">` : ''}</button>
        <div class="card-title">${esc(m.title)}</div>
        <div class="card-date">${fmt.format(new Date(m.updated))}</div>
        <div class="card-actions">
          <button data-a="rename">Umbenennen</button>
          <button data-a="dup">Duplizieren</button>
          <button data-a="export">Sichern</button>
          <button data-a="delete" class="danger">Löschen</button>
        </div></div>`);
      $('.thumb', card).addEventListener('click', async () => {
        await api.openDocById(m.id);
        closeLibrary();
      });
      card.querySelector('.card-actions').addEventListener('click', async (e) => {
        const a = e.target.dataset.a;
        if (!a) return;
        if (a === 'rename') {
          const t = prompt('Name der Notiz', m.title);
          if (!t || !t.trim()) return;
          if (app.doc && app.doc.id === m.id) {
            api.renameDoc(t.trim());
            await api.saveNow();
          } else {
            const d = await store.getDoc(m.id);
            d.title = t.trim();
            await store.saveDoc(d, m.thumb);
          }
        } else if (a === 'dup') {
          const d = await store.getDoc(m.id);
          const copy = { ...structuredClone(d), id: uid(), title: d.title + ' (Kopie)', created: Date.now(), updated: Date.now() };
          await store.saveDoc(copy, m.thumb);
        } else if (a === 'export') {
          const d = await store.getDoc(m.id);
          await deliverFile(exportJSON(d));
        } else if (a === 'delete') {
          if (!confirm(`„${m.title}“ endgültig löschen? Das kann nicht rückgängig gemacht werden.`)) return;
          await api.deleteDocById(m.id);
        }
        renderLibrary();
      });
      grid.appendChild(card);
    }
  }

  $('#libClose').addEventListener('click', closeLibrary);
  $('#libNew').addEventListener('click', async () => {
    await api.newDoc();
    closeLibrary();
  });
  $('#libImport').addEventListener('click', () => fileInput.click());
  $('#libBackup').addEventListener('click', async () => {
    await api.saveNow();
    const metas = await store.listMeta();
    const docs = [];
    for (const m of metas) docs.push(await store.getDoc(m.id));
    await deliverFile(exportJSON(docs));
  });

  return { refresh, toast, closePopovers, updateSelectionMenu, positionSelectionMenu, showPasteMenu, openSectionNamer };
}
