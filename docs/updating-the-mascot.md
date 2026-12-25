# updating the mascot

The mascot is the civetta: an owl-person in a tweed jacket and quilted cooking gloves, tasting from a wooden spoon with a notepad in the other hand. It lives in a few places, each serving a different purpose:

| path | tracked by git? | purpose |
| --- | --- | --- |
| `wip/*` | no (gitignored) | scratch space for generated material — **the originals belong here**: the still (`wip/cibetti_v0h.jpeg`, 1024×1024) and the video (`wip/cibetti_v0a_veed.mp4`, 1440×1440, 5s) |
| `web/public/cibetti-sm.png` | yes | 256px transparent still: the sign-in wall, and the footer icon for visitors who ask for less motion |
| `web/public/cibetti-footer.gif` | yes | 80px transparent animation: the footer icon on every page (40 CSS px, sharp on 2× screens) |
| `web/public/cibetti.gif` | yes | 320px transparent animation: the hover lightbox over the footer icon and the loading avatar |
| `assets/cibetti.gif` | yes | the same GIF at the top of all three READMEs — byte-identical to `web/public/cibetti.gif` |
| `assets/cibetti.jpeg` | yes | the original 1024×1024 still on white, kept for reference — nothing links to it |
| `assets/cibetti.png` | yes | 640px transparent still, not shown anywhere; the largest clean cutout if one is ever needed |
| `web/public/og-image.png` | yes | 1200×630 link-preview card on white: the owl plus the name and English tagline in Geist, referenced by the `og:image` tag in `web/index.html` as `https://cibetti.leandroestrella.com/og-image.png` |
| `web/public/apple-touch-icon.png` | yes | 180px crop of the head on white (iOS fills transparency with black) |
| `scripts/mascot/` | yes | the scripts that produce all of the above |

`web/src/main.tsx` is the only place that names the avatar files: it gives them to pomuku's `MascotProvider`, and the shared `Mascot` component draws them. pages pick the size with a width class and pass `footer` for the footer icon or `large` for the lightbox and the loading avatar. The favicon links are in `web/index.html`: the browser-tab favicon is the 🦉 emoji drawn as an inline SVG, and the apple-touch icon is the head crop above.

The owl emoji (🦉) is still used as a small inline glyph for "can't tell" in the recipe status and for pantry rows that need review. Those are status icons, not the mascot, so they stay as text.

## why it's built this way

- **Transparent background.** The generated art comes on white, which would show as a white square on the dark theme. Only white connected to the image edges is removed; the towel, notepad and gloves are white too, but they sit inside the outlines and stay opaque. The figure keeps its own light fill and black outline, so it reads on both themes.
- **Animated in the footer, from its own small GIF.** The footer icon moves, as georgie's and linkulino's do. It's on every page, so it gets an 80px cut of the animation with 16 greys (~125KB) instead of the ~2MB lightbox GIF, which only loads when someone hovers the owl, a page is loading or a README is opened. A visitor whose system asks for less motion (`prefers-reduced-motion`) gets the ~55KB still in the footer instead.
- **GIF rather than animated WebP.** WebP would allow a soft alpha edge, but for this crosshatched art it came out no smaller, and GIF matches the sibling projects. The GIF's on/off transparency is hidden by the black outline.
- **320px, 10fps, 32 greys.** The Veo video has compression noise on every pixel of every frame, which a GIF has to store. The export holds pixels that drift by only a few grey levels at their previous value, and 10fps with 32 colours lands at ~2MB, in line with linkulino and flax. The lightbox is 320 CSS px, so on 2× screens it's slightly soft; a 640px GIF was ~18MB.
- **No ffmpeg.** Frames come out of the video through macOS's AVFoundation (`frames.swift`), and the image work is Pillow in a throwaway virtualenv, so nothing beyond `gifsicle` (`brew install gifsicle`) needs installing.

## steps

1. Put the new originals in `wip/` (e.g. `wip/cibetti_v1a.jpeg`, `wip/cibetti_v1a.mp4`). Keep them there: they're the archive copies and are never committed.

2. Set up Pillow once:
   ```bash
   python3 -m venv /tmp/mascot-venv && /tmp/mascot-venv/bin/pip install -q Pillow
   ```

3. **Still.** If the new art is framed differently, adjust `FIGURE_BOX` and `HEAD_BOX` at the top of `scripts/mascot/export.py` first. Then:
   ```bash
   /tmp/mascot-venv/bin/python scripts/mascot/export.py still wip/<your-still>.jpeg
   ```
   This writes `assets/cibetti.png`, `web/public/cibetti-sm.png`, `web/public/apple-touch-icon.png` and `web/public/og-image.png`.
   The preview card reads the Geist font from `web/node_modules`, so run `npm install` in `web/` first. If the English tagline in `web/src/i18n/locales/en.json` changes, update `OG_TAGLINE` in the script and the `og:description` tag to match.

4. **Animation.** Extract frames, build the GIF, shrink it, and copy it for the READMEs:
   ```bash
   mkdir -p /tmp/mascot-frames && rm -f /tmp/mascot-frames/*
   swift scripts/mascot/frames.swift wip/<your-video>.mp4 /tmp/mascot-frames 10 640
   /tmp/mascot-venv/bin/python scripts/mascot/export.py gif /tmp/mascot-frames
   gifsicle -O3 --lossy=100 --colors 32 -b web/public/cibetti.gif
   gifsicle -O3 --lossy=150 --colors 16 -b web/public/cibetti-footer.gif
   cp web/public/cibetti.gif assets/cibetti.gif
   ```
   `gif` writes both GIFs from the same frames (`GIFS` in the script). At 80px, fewer than 16 greys start to flatten the crosshatching.
   The crop reuses `FIGURE_BOX`, which assumes the video is framed like the still (Veo keeps the input image's framing). If the GIF is much larger than ~2MB, raise `GIF_NOISE` or lower `--colors` before lowering the size.

5. Check both themes in the dev server: the footer icon (and, with reduce motion on, its still), the hover lightbox, `/about`, and the browser tab. Open `web/public/og-image.png` to check the card. If white patches show up outside the figure or the fill eats into it, change `THRESHOLD` in `export.py`.

6. Commit the regenerated files in `assets/` and `web/public/` (and replace `assets/cibetti.jpeg` if the still changed). They're independent copies, so every one needs staging.

## keeping the concept intact

cibetti sounds like a surname and hides *cibo* (food) and *civetta* (the little owl). The art should read as an owl who might be a person: a little owl's round, flat-topped head with no ear tufts and a speckled face, on a short, stocky body with no visible neck, dressed like someone who cooks. Keep it gender-neutral. The expression is wise and hungry: it knows the recipe, and it's already working out what's missing from the pantry.
