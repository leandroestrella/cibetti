"""Exports every mascot file in web/public/ and assets/ from the sources in wip/.

    python export.py still <still.jpeg>
    python export.py gif <frames-dir>

Run from the repo root with Pillow installed (see docs/updating-the-mascot.md).
`still` writes the transparent avatars, the favicon and the touch icon;
`gif` writes the animated lightbox/README GIF from frames extracted by
frames.swift. The GIF still needs a gifsicle pass afterwards.
"""

import glob
import sys
from collections import deque

from PIL import Image

# Near-white counts as background. Only background reachable from the top,
# left and right edges is removed: the towel, notepad and gloves are white too,
# but they sit inside the outlines. The bottom edge is not a seed because the
# figure is cropped there, and seeding it would eat into light clothing.
THRESHOLD = 225

# Crop boxes on a 1024×1024 source; scaled for other sizes. Adjust for new art.
FIGURE_BOX = (43, 70, 997, 1024)
HEAD_BOX = (320, 100, 820, 600)

GIF_SIZE = 320
GIF_FPS = 10
# Grey levels a pixel may drift between frames and still be held at its
# previous value. Video compression noise otherwise changes almost every pixel
# of this crosshatched art on every frame, and the GIF stores all of it.
GIF_NOISE = 12


def background(gray):
    """Returns a w*h bytearray with 1 for background pixels."""
    w, h = gray.size
    px = gray.load()
    bg = bytearray(w * h)
    queue = deque([(x, 0) for x in range(w)] + [(x, y) for y in range(h) for x in (0, w - 1)])
    while queue:
        x, y = queue.popleft()
        if not (0 <= x < w and 0 <= y < h) or bg[y * w + x] or px[x, y] < THRESHOLD:
            continue
        bg[y * w + x] = 1
        queue.extend(((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))
    return bg


def scaled(box, width):
    s = width / 1024
    return tuple(round(v * s) for v in box)


def cutout(src):
    """The still on a transparent background, with a soft fringe along the outline."""
    gray = Image.open(src).convert("L")
    bg = background(gray)
    px = gray.load()
    alpha = Image.new("L", gray.size, 255)
    ap = alpha.load()
    w, h = gray.size
    for y in range(h):
        for x in range(w):
            if bg[y * w + x]:
                ap[x, y] = max(0, min(255, (250 - px[x, y]) * 255 // 25))
    return gray, alpha


def save_la(gray, alpha, box, size, path):
    """Grayscale + alpha PNG: about 40% the size of RGBA for this art."""
    Image.merge("LA", (gray, alpha)).crop(box).resize((size, size), Image.LANCZOS).save(path, optimize=True)


def still(src):
    gray, alpha = cutout(src)
    figure, head = scaled(FIGURE_BOX, gray.width), scaled(HEAD_BOX, gray.width)
    save_la(gray, alpha, figure, 640, "assets/cibetti.png")
    save_la(gray, alpha, figure, 256, "web/public/cibetti-sm.png")
    save_la(gray, alpha, head, 192, "web/public/cibetti-icon.png")
    # iOS fills transparency with black, so the touch icon sits on white.
    touch = Image.new("L", gray.size, 255)
    touch.paste(gray, mask=alpha)
    touch.crop(head).resize((180, 180), Image.LANCZOS).save("web/public/apple-touch-icon.png", optimize=True)


def gif(frames_dir):
    # GIF transparency is on/off per pixel, so there is no soft fringe here;
    # the black outline hides that on dark backgrounds. Index 0 is transparent,
    # 1..255 are greys, shared by every frame so nothing flickers.
    palette = [255, 0, 255] + [c for i in range(255) for c in (i * 255 // 254,) * 3]
    frames, prev = [], None
    for path in sorted(glob.glob(f"{frames_dir}/f*.png")):
        gray = Image.open(path).convert("L")
        gray = gray.crop(scaled(FIGURE_BOX, gray.width)).resize((GIF_SIZE, GIF_SIZE), Image.LANCZOS)
        bg = background(gray)
        px = gray.load()
        frame = Image.new("P", gray.size)
        frame.putpalette(palette)
        fp = frame.load()
        for y in range(GIF_SIZE):
            for x in range(GIF_SIZE):
                v = 0 if bg[y * GIF_SIZE + x] else 1 + px[x, y] * 254 // 255
                if prev is not None and v and prev[x, y] and abs(v - prev[x, y]) <= GIF_NOISE:
                    v = prev[x, y]
                fp[x, y] = v
        prev = fp
        frames.append(frame)
    frames[0].save(
        "web/public/cibetti.gif",
        save_all=True,
        append_images=frames[1:],
        duration=1000 // GIF_FPS,
        loop=0,
        transparency=0,
        disposal=2,
    )
    print(f"{len(frames)} frames → web/public/cibetti.gif")


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in ("still", "gif"):
        sys.exit(__doc__)
    {"still": still, "gif": gif}[sys.argv[1]](sys.argv[2])
