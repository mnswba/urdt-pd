#!/usr/bin/env python3
"""Generates a crisp 128x128 RGBA PNG Marketplace icon (`vscode-extension/media/icon.png`) using pure Python stdlib."""
import math
import struct
import zlib
from pathlib import Path


def write_png(path: Path, width: int, height: int, pixels: bytearray) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw_rows = bytearray()
    stride = width * 4
    for y in range(height):
        raw_rows.append(0)
        raw_rows.extend(pixels[y * stride:(y + 1) * stride])

    ihdr = chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
    idat = chunk(b"IDAT", zlib.compress(bytes(raw_rows), level=9))
    iend = chunk(b"IEND", b"")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + ihdr + idat + iend)


def dist_to_segment(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    dx, dy = bx - ax, by - ay
    denom = dx * dx + dy * dy
    if denom == 0:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / denom))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def main() -> None:
    w = h = 128
    cx = cy = 63.5
    buf = bytearray(w * h * 4)

    # Outer octagon / hexagon vertices representing 8 integrated engineering nodes
    r_outer = 44.0
    r_inner = 15.0
    verts = [
        (cx + r_outer * math.cos(math.radians(-90 + 45 * k)), cy + r_outer * math.sin(math.radians(-90 + 45 * k)))
        for k in range(8)
    ]

    for y in range(h):
        for x in range(w):
            idx = (y * w + x) * 4
            # Rounded dark slate badge background
            dx_box = max(abs(x - cx) - 46.0, 0.0)
            dy_box = max(abs(y - cy) - 46.0, 0.0)
            d_box = math.hypot(dx_box, dy_box) - 14.0
            if d_box > 1.0:
                buf[idx:idx + 4] = bytes((0, 0, 0, 0))
                continue

            bg_alpha = int(255 * max(0.0, min(1.0, 1.0 - max(0.0, d_box))))
            # Subtle radial gradient slate background
            r_center = math.hypot(x - cx, y - cy)
            shade = max(14, int(30 - 0.14 * r_center))
            r_c, g_c, b_c = shade, shade + 6, shade + 16

            # Geometric white/cyan vector strokes
            d_stroke = 999.0
            # Outer 8-node perimeter
            for k in range(8):
                ax, ay = verts[k]
                bx, by = verts[(k + 1) % 8]
                d_stroke = min(d_stroke, dist_to_segment(x, y, ax, ay, bx, by))
                # Spokes to central hub ring
                ux = (ax - cx) / r_outer
                uy = (ay - cy) / r_outer
                d_stroke = min(d_stroke, dist_to_segment(x, y, cx + ux * r_inner, cy + uy * r_inner, ax, ay))
                # Vertex node dots
                d_stroke = min(d_stroke, max(0.0, math.hypot(x - ax, y - ay) - 2.2))

            # Central hub ring
            d_stroke = min(d_stroke, abs(r_center - r_inner))

            if d_stroke < 2.6:
                t = max(0.0, min(1.0, (2.6 - d_stroke) / 1.4))
                # Clean crisp ice-white vector mark
                fg_r, fg_g, fg_b = 236, 244, 255
                r_c = int(r_c * (1.0 - t) + fg_r * t)
                g_c = int(g_c * (1.0 - t) + fg_g * t)
                b_c = int(b_c * (1.0 - t) + fg_b * t)

            buf[idx:idx + 4] = bytes((r_c, g_c, b_c, bg_alpha))

    out = Path(__file__).resolve().parent.parent / "media" / "icon.png"
    write_png(out, w, h, buf)
    print(f"[OK] Generated {out} ({out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
