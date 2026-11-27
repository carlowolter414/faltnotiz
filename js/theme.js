// Farben: semantische Stiftfarben mit Varianten für weißen und schwarzen Hintergrund.

export const INK_COLORS = [
  { id: 'ink', name: 'Schwarz/Weiß', light: '#1c1c1e', dark: '#f2f2f4' },
  { id: 'gray', name: 'Grau', light: '#7c7c82', dark: '#a8a8ae' },
  { id: 'blue', name: 'Blau', light: '#1757d6', dark: '#5ea2ff' },
  { id: 'red', name: 'Rot', light: '#d92323', dark: '#ff5f5f' },
  { id: 'green', name: 'Grün', light: '#1d9139', dark: '#4fd673' },
  { id: 'orange', name: 'Orange', light: '#e87000', dark: '#ffa03d' },
  { id: 'yellow', name: 'Gelb', light: '#d4a900', dark: '#ffd84a' },
  { id: 'teal', name: 'Türkis', light: '#078a8e', dark: '#45d3cf' },
  { id: 'purple', name: 'Lila', light: '#7438cf', dark: '#b590ff' },
  { id: 'pink', name: 'Pink', light: '#d1307f', dark: '#ff7dbd' },
  { id: 'brown', name: 'Braun', light: '#85552a', dark: '#cf9a63' },
];

export const MARKER_COLORS = [
  { id: 'm-yellow', name: 'Gelb', light: '#ffe100', dark: '#ffe43a' },
  { id: 'm-green', name: 'Grün', light: '#6ee86a', dark: '#5cf06a' },
  { id: 'm-blue', name: 'Blau', light: '#6ec3ff', dark: '#4cb0ff' },
  { id: 'm-pink', name: 'Pink', light: '#ff8ad0', dark: '#ff6ec4' },
  { id: 'm-orange', name: 'Orange', light: '#ffb347', dark: '#ffa53a' },
  { id: 'm-purple', name: 'Lila', light: '#c9a2ff', dark: '#b58cff' },
];

const BY_ID = Object.fromEntries([...INK_COLORS, ...MARKER_COLORS].map((c) => [c.id, c]));

export const THEMES = {
  light: {
    paper: '#ffffff',
    desk: '#e3e3e8',
    pattern: 'rgba(30, 90, 170, 0.16)',
    pageBreak: 'rgba(0, 0, 0, 0.16)',
    foldShadow: 'rgba(0, 0, 0, 0.22)',
    foldLine: 'rgba(0, 0, 0, 0.35)',
    tabBg: 'rgba(255, 255, 255, 0.96)',
    tabFg: '#333',
    tabDim: '#8a8a90',
    tabBorder: 'rgba(0,0,0,0.18)',
    accent: '#0a84ff',
    markerBlend: 'multiply',
    markerAlpha: 1,
  },
  dark: {
    paper: '#0c0c0e',
    desk: '#242428',
    pattern: 'rgba(255, 255, 255, 0.11)',
    pageBreak: 'rgba(255, 255, 255, 0.16)',
    foldShadow: 'rgba(0, 0, 0, 0.7)',
    foldLine: 'rgba(255, 255, 255, 0.38)',
    tabBg: 'rgba(40, 40, 44, 0.96)',
    tabFg: '#ddd',
    tabDim: '#8a8a90',
    tabBorder: 'rgba(255,255,255,0.18)',
    accent: '#3d9bff',
    markerBlend: 'screen',
    markerAlpha: 1.9,
  },
};

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
}

function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}

function hslToRgb(h, s, l) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const hue = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue(p, q, h + 1 / 3) * 255, hue(p, q, h) * 255, hue(p, q, h - 1 / 3) * 255];
}

/** Helligkeit spiegeln (hell <-> dunkel), Farbton bleibt. Umkehrbar. */
export function invertLightness(hex) {
  const [h, s, l] = rgbToHsl(...hexToRgb(hex));
  return rgbToHex(...hslToRgb(h, s, 1 - l));
}

/** Farbe für die Darstellung auflösen. Eigene Farben werden als "helle Variante" gespeichert. */
export function resolveColor(spec, theme) {
  const p = BY_ID[spec];
  if (p) return p[theme] || p.light;
  if (typeof spec === 'string' && spec[0] === '#') return theme === 'dark' ? invertLightness(spec) : spec;
  return theme === 'dark' ? '#f2f2f4' : '#1c1c1e';
}

/** Eigene Farbe so speichern, dass sie auf dem aktuellen Hintergrund wie gewählt aussieht. */
export function customColorSpec(hex, theme) {
  return theme === 'dark' ? invertLightness(hex) : hex.toLowerCase();
}

export function isMarkerColor(spec) {
  return typeof spec === 'string' && spec.startsWith('m-');
}
