"""Erzeugt die App-Icons (PNG) ohne externe Abhängigkeiten.

Motiv: dunkles abgerundetes Quadrat, darauf ein weißes Blatt mit einer
Falte (geschattetes Band) und zwei Schriftlinien.
Aufruf: python3 tools/make_icons.py
"""
import struct
import zlib
from pathlib import Path


def png(path, w, h, pixel):
    raw = bytearray()
    for y in range(h):
        raw.append(0)
        for x in range(w):
            raw.extend(pixel(x, y))
    def chunk(t, d):
        c = struct.pack('>I', len(d)) + t + d
        return c + struct.pack('>I', zlib.crc32(t + d) & 0xFFFFFFFF)
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0))
    data += chunk(b'IDAT', zlib.compress(bytes(raw), 9)) + chunk(b'IEND', b'')
    Path(path).write_bytes(data)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(len(a)))


def make(size, path):
    S = 4  # Supersampling
    bg_top, bg_bot = (40, 44, 58), (18, 20, 28)
    paper = (250, 250, 247)
    accent = (61, 155, 255)

    def sample(fx, fy):
        # fx, fy in 0..1
        y = fy
        col = lerp(bg_top, bg_bot, y)
        # Blatt
        x0, x1 = 0.24, 0.76
        top_y0, top_y1 = 0.16, 0.44
        band_y0, band_y1 = 0.44, 0.54
        bot_y0, bot_y1 = 0.54, 0.84
        if x0 <= fx <= x1:
            if top_y0 <= fy <= top_y1:
                col = paper
                for ly in (0.25, 0.33):
                    if abs(fy - ly) < 0.012 and x0 + 0.06 < fx < x1 - (0.06 if ly == 0.25 else 0.16):
                        col = (60, 64, 80)
            elif band_y0 < fy < band_y1:
                t = (fy - band_y0) / (band_y1 - band_y0)
                shade = 0.55 + 0.35 * abs(t - 0.5) * 2
                col = lerp((90, 92, 100), paper, shade)
                if abs(t - 0.5) < 0.06:
                    col = (120, 122, 130)
            elif bot_y0 <= fy <= bot_y1:
                t = (fy - bot_y0) / 0.05
                col = paper if t > 1 else lerp((150, 152, 160), paper, t)
                if abs(fy - 0.66) < 0.012 and x0 + 0.06 < fx < x1 - 0.1:
                    col = accent
        return col

    def pixel(x, y):
        # abgerundete Ecken (Maske) -> iOS rundet selbst, wir füllen trotzdem voll
        acc = [0, 0, 0]
        for sy in range(S):
            for sx in range(S):
                c = sample((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size)
                for i in range(3):
                    acc[i] += c[i]
        n = S * S
        return bytes([acc[0] // n, acc[1] // n, acc[2] // n, 255])

    png(path, size, size, pixel)


if __name__ == '__main__':
    out = Path(__file__).resolve().parent.parent / 'icons'
    out.mkdir(exist_ok=True)
    for s in (180, 192, 512):
        make(s, out / f'icon-{s}.png')
        print('icon', s)
