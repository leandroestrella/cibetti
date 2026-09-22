"""Exports every mascot file in web/public/ and assets/ from the sources in wip/.

    python export.py still <still.jpeg>
    python export.py gif <frames-dir>

Run from the repo root with Pillow installed (see docs/updating-the-mascot.md).
`still` writes the transparent avatars and the touch icon;
`gif` writes the animated GIFs from frames extracted by frames.swift: the
lightbox/README one and the small one in the footer. Both still need a
gifsicle pass afterwards.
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

OG_SIZE = (1200, 630)
# The English tagline from web/src/i18n/locales/en.json, split over two lines.
OG_TAGLINE = ("knows what you have.", "knows what to make.")
GEIST = "web/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"

# The lightbox/README animation, and the footer's: 40 CSS px shown at 2×.
GIFS = {"web/public/cibetti.gif": 320, "web/public/cibetti-footer.gif": 80}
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
    # iOS fills transparency with black, so the touch icon sits on white.
    touch = Image.new("L", gray.size, 255)
    touch.paste(gray, mask=alpha)
    touch.crop(head).resize((180, 180), Image.LANCZOS).save("web/public/apple-touch-icon.png", optimize=True)
    og_image(gray, alpha, figure)


def og_image(gray, alpha, figure):
    """1200×630 social preview: the owl on the left, bleeding off the bottom
    edge like in the still, with the name and tagline in Geist on the right.
    Solid white, because link previews render transparency unpredictably.
    Geist comes from the web app's node_modules, so run `npm install` in web/
    first."""
    from PIL import ImageDraw, ImageFont

    card = Image.new("L", OG_SIZE, 255)
    owl_size = OG_SIZE[1]
    owl = gray.crop(figure).resize((owl_size, owl_size), Image.LANCZOS)
    owl_alpha = alpha.crop(figure).resize((owl_size, owl_size), Image.LANCZOS)
    card.paste(owl, (60, 0), owl_alpha)

    def geist(size, weight):
        font = ImageFont.truetype(GEIST, size)
        font.set_variation_by_axes([weight])
        return font

    draw = ImageDraw.Draw(card)
    left = 60 + owl_size + 20
    draw.text((left, 230), "cibetti", font=geist(112, 600), fill=10)
    draw.text((left + 4, 372), OG_TAGLINE[0], font=geist(34, 400), fill=110)
    draw.text((left + 4, 418), OG_TAGLINE[1], font=geist(34, 400), fill=110)
    card.save("web/public/og-image.png", optimize=True)


def gif(frames_dir):
    for out, size in GIFS.items():
        gif_at(frames_dir, size, out)


def gif_at(frames_dir, size, out):
    # GIF transparency is on/off per pixel, so there is no soft fringe here;
    # the black outline hides that on dark backgrounds. Index 0 is transparent,
    # 1..255 are greys, shared by every frame so nothing flickers.
    palette = [255, 0, 255] + [c for i in range(255) for c in (i * 255 // 254,) * 3]
    frames, prev = [], None
    for path in sorted(glob.glob(f"{frames_dir}/f*.png")):
        gray = Image.open(path).convert("L")
        gray = gray.crop(scaled(FIGURE_BOX, gray.width)).resize((size, size), Image.LANCZOS)
        bg = background(gray)
        px = gray.load()
        frame = Image.new("P", gray.size)
        frame.putpalette(palette)
        fp = frame.load()
        for y in range(size):
            for x in range(size):
                v = 0 if bg[y * size + x] else 1 + px[x, y] * 254 // 255
                if prev is not None and v and prev[x, y] and abs(v - prev[x, y]) <= GIF_NOISE:
                    v = prev[x, y]
                fp[x, y] = v
        prev = fp
        frames.append(frame)
    frames[0].save(
        out,
        save_all=True,
        append_images=frames[1:],
        duration=1000 // GIF_FPS,
        loop=0,
        transparency=0,
        disposal=2,
    )
    print(f"{len(frames)} frames → {out}")


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in ("still", "gif"):
        sys.exit(__doc__)
    {"still": still, "gif": gif}[sys.argv[1]](sys.argv[2])
