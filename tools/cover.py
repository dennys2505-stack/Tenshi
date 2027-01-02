"""Couverture « modèle A » pour un vertical 1080x1920 (décision du 1er janv. 2027).

Impact du RESULT zoomé en carré au centre, cercle lumineux autour, fond flouté,
pastille rouge avec la map + nom de la line up en gros en dessous.
La couverture remplace les COVER_S premières secondes de la vidéo (le son ne change pas)
→ thumbnailOffset ~100 ms sur Instagram / TikTok.

Usage : python3 cover.py in.mp4 out.mp4 "ABYSS" "B DEFAULT POST-PLANT" "FROM THE B MAIN BOX" [x y t]
(x y = impact en pixels de la vidéo verticale, t = instant ; sinon détection automatique)
"""
import subprocess as sp, sys, os
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
FONTS = os.environ.get('FONTS', os.path.join(HERE, 'fonts'))
F_BIG = os.path.join(FONTS, 'BebasNeue.ttf')
F_BOLD = os.path.join(FONTS, 'Oswald-Bold.ttf')
W, H = 1080, 1920
BAND = (640, 1250)          # bande de jeu 16:9 dans le vertical (y)
COVER_S = float(os.environ.get("COVER_S", "0.9"))  # 0,9 s : la couverture est aussi à 0,8 s (thumbnailOffset 800 de la tâche)
RED = (255, 70, 85)


def frame(src, t):
    raw = sp.run(['ffmpeg', '-v', 'error', '-ss', f'{t:.2f}', '-i', src, '-frames:v', '1',
                  '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(H, W, 3)


def find_impact(src):
    """Plus gros changement coloré dans la bande de jeu pendant le RESULT (0,3 → 2,8 s)."""
    y0, y1 = BAND
    ref = cv2.cvtColor(frame(src, 0.05), cv2.COLOR_RGB2HSV)[y0:y1].astype(np.int16)
    best = None
    for t in np.arange(1.0, 2.9, 0.3):
        f = frame(src, t)
        hsv = cv2.cvtColor(f, cv2.COLOR_RGB2HSV)[y0:y1].astype(np.int16)
        d = (np.abs(hsv[..., 2] - ref[..., 2]) + np.clip(hsv[..., 1] - ref[..., 1], 0, None)).astype(np.float32)
        d[:, :170] *= 0.2  # mini map à gauche
        d[-90:] = 0        # barre du bas (HUD)
        d = cv2.GaussianBlur(d, (0, 0), 25)
        v = float((d > 40).sum())  # étendue de l'effet (la molly étalée plutôt que l'éclair)
        if best is None or v > best[0]:
            ys, xs = np.nonzero(d > 0.6 * d.max())  # centre de la zone touchée
            yy, xx = int(np.median(ys)), int(np.median(xs))
            best = (v, int(xx), int(yy) + y0, float(t))
    return best[1], best[2], best[3]


def fit(draw, text, fpath, maxw, start):
    s = start
    while s > 30:
        f = ImageFont.truetype(fpath, s)
        if draw.textlength(text, font=f) <= maxw:
            return f
        s -= 4
    return ImageFont.truetype(fpath, s)


def build(src, mapname, title, sub, x=None, y=None, t=None):
    if x is None:
        x, y, t = find_impact(src)
    f = Image.fromarray(frame(src, t))
    # fond : la bande de jeu agrandie plein écran, floutée et assombrie
    band = f.crop((0, BAND[0], W, BAND[1]))
    bg = band.resize((int(band.width * H / band.height), H)).crop((0, 0, W, H))
    bg = bg.filter(ImageFilter.GaussianBlur(28))
    bg = Image.blend(bg, Image.new('RGB', (W, H), (8, 10, 18)), 0.45)
    # carré zoomé autour de l'impact
    side = 380
    cx = min(max(x, side // 2), W - side // 2)
    cy = min(max(y, BAND[0] + side // 2), BAND[1] - side // 2)
    sq = f.crop((cx - side // 2, cy - side // 2, cx + side // 2, cy + side // 2)).resize((900, 900), Image.LANCZOS)
    SX, SY = (W - 900) // 2, 470
    # ombre + cadre
    shadow = Image.new('L', (W, H), 0)
    ImageDraw.Draw(shadow).rounded_rectangle((SX - 6, SY + 10, SX + 906, SY + 916), 40, fill=200)
    bg.paste((0, 0, 0), mask=shadow.filter(ImageFilter.GaussianBlur(30)))
    m = Image.new('L', (900, 900), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, 899, 899), 36, fill=255)
    bg.paste(sq, (SX, SY), m)
    # cercle lumineux autour de l'impact (position de l'impact dans le carré)
    ix = SX + (x - (cx - side // 2)) * 900 / side
    iy = SY + (y - (cy - side // 2)) * 900 / side
    r = 190
    glow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((ix - r, iy - r, ix + r, iy + r), outline=(255, 240, 160, 255), width=26)
    glow = glow.filter(ImageFilter.GaussianBlur(18))
    ring = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(ring).ellipse((ix - r, iy - r, ix + r, iy + r), outline=(255, 255, 235, 255), width=9)
    bg = Image.alpha_composite(bg.convert('RGBA'), glow)
    bg = Image.alpha_composite(bg, glow)
    bg = Image.alpha_composite(bg, ring).convert('RGB')
    d = ImageDraw.Draw(bg)
    # pastille rouge (map) au-dessus du carré
    fp = ImageFont.truetype(F_BOLD, 54)
    tw = d.textlength(mapname, font=fp)
    px0, py0 = (W - tw) / 2 - 36, SY - 120
    d.rounded_rectangle((px0, py0, px0 + tw + 72, py0 + 86), 43, fill=RED)
    d.text((W / 2, py0 + 43), mapname, font=fp, fill='white', anchor='mm')
    # nom de la line up en gros sous le carré
    fb = fit(d, title, F_BIG, W - 80, 150)
    d.text((W / 2 + 4, SY + 900 + 125 + 5), title, font=fb, fill=(0, 0, 0), anchor='mm')
    d.text((W / 2, SY + 900 + 125), title, font=fb, fill='white', anchor='mm')
    if sub:
        fs = fit(d, sub, F_BOLD, W - 120, 56)
        d.text((W / 2, SY + 900 + 235), sub, font=fs, fill=(235, 235, 235), anchor='mm')
    return bg, (x, y, t)


def apply(src, out, img):
    png = out + '.cover.png'
    img.save(png)
    r = sp.run(['ffmpeg', '-v', 'error', '-y', '-i', src, '-loop', '1', '-i', png, '-filter_complex',
                f"[1:v]format=yuv420p[c];[0:v][c]overlay=0:0:enable='lt(t,{COVER_S})'[v]",
                '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18',
                '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-shortest', '-movflags', '+faststart', out],
               capture_output=True, text=True)
    os.remove(png)
    if r.returncode:
        raise SystemExit(r.stderr)


if __name__ == '__main__':
    a = sys.argv
    xyz = [float(v) for v in a[6:9]] if len(a) >= 9 else [None, None, None]
    img, pos = build(a[1], a[3], a[4], a[5], *( [int(xyz[0]), int(xyz[1]), xyz[2]] if xyz[0] is not None else []))
    img.save(a[2].replace('.mp4', '-cover.jpg'), quality=90)
    apply(a[1], a[2], img)
    print('impact', pos)
