"""Все значки vampn из одной картинки vampn.webp. Рисунок поменялся - положить новую картинку и запустить из корня репозитория:
  docker run --rm -v "$PWD:/r" -w /r python:3.12-slim-bookworm sh -c "pip install -q pillow numpy && python3 mobile/assets/icon/make.py"
Крупный значок - картинка целиком. Мельче 100 точек надпись не прочесть: там пара без надписи, а до 32 точек - одна девочка."""
import io, os, struct
from collections import deque

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
S = Image.open(HERE + '/vampn.webp').convert('RGB')
N = S.width
NIGHT = (12, 0, 16)
L = Image.LANCZOS


def rounded(size, r):
    m = Image.new('L', (size * 4, size * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, size * 4 - 1, size * 4 - 1), r * 4, fill=255)
    return m.resize((size, size), L)


def whole():
    """Картинка с прозрачными углами за неоновой рамкой."""
    lum = np.asarray(S).astype(int).max(2)
    out = np.zeros((N, N), bool)
    for corner in ((0, 0), (N - 1, 0), (0, N - 1), (N - 1, N - 1)):
        q = deque([corner])
        while q:
            x, y = q.popleft()
            if 0 <= x < N and 0 <= y < N and not out[y, x] and lum[y, x] < 110:
                out[y, x] = True
                q.extend(((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))
    im = S.convert('RGBA')
    im.putalpha(Image.fromarray((~out * 255).astype('uint8')).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(1)))
    return im


def crop(box):
    c = ImageEnhance.Brightness(S.crop(box).resize((768, 768), L)).enhance(1.12).convert('RGBA')
    c.putalpha(rounded(768, 184))
    return c


FULL, PAIR, GIRL = whole(), crop((300, 330, 1010, 1040)), crop((175, 325, 655, 805))
edge = Image.new('L', (N, N), 0)
ImageDraw.Draw(edge).rounded_rectangle((38, 38, N - 39, N - 39), 250, fill=255)
# без рамки: края уходят в ночь - для систем, которые сами обрезают значок по своей форме
FLAT = Image.composite(S, Image.new('RGB', (N, N), NIGHT), edge.filter(ImageFilter.GaussianBlur(13)))


def icon(size):
    return (FULL if size >= 100 else PAIR if size > 32 else GIRL).resize((size, size), L)


def save(im, path):
    if os.path.isdir(os.path.dirname(path)):
        im.save(path, optimize=True)


def ico(path, draw, sizes=(16, 20, 24, 32, 48, 64, 256)):
    """Мелкие размеры - несжатые: значки из PNG понимают не все сборщики Windows."""
    images = []
    for s in sizes:
        im, b = draw(s).convert('RGBA'), io.BytesIO()
        if s >= 256:
            im.save(b, 'PNG')
        else:
            a = np.asarray(im)[::-1]
            b.write(struct.pack('<IiiHHIIiiII', 40, s, s * 2, 1, 32, 0, 0, 0, 0, 0, 0) + a[:, :, [2, 1, 0, 3]].tobytes())
            b.write(b'\0' * (((s + 31) // 32) * 4 * s))
        images.append((s, b.getvalue()))
    at, head = 6 + 16 * len(images), struct.pack('<HHH', 0, 1, len(images))
    for s, d in images:
        head += struct.pack('<BBBBHHII', s % 256, s % 256, 0, 0, 1, 32, len(d), at)
        at += len(d)
    with open(path, 'wb') as f:
        f.write(head + b''.join(d for _, d in images))


def tray(on):
    """Значок у часов: VPN включён - цветная с зелёной точкой, выключен - серая."""
    def draw(size):
        im = GIRL.resize((256, 256), L)
        if not on:
            alpha = im.getchannel('A')
            im = ImageEnhance.Brightness(im.convert('L').convert('RGB')).enhance(.8).convert('RGBA')
            im.putalpha(alpha)
        else:
            d = ImageDraw.Draw(im)
            d.ellipse((150, 150, 255, 255), fill=(12, 0, 16, 255))
            d.ellipse((164, 164, 247, 247), fill=(72, 224, 138, 255))
        return im.resize((size, size), L)
    return draw


# Windows
A = 'desktop/src/Vampn.App/Assets/'
ico(A + 'vampn.ico', icon)
ico(A + 'vampn-on.ico', tray(True))
ico(A + 'vampn-off.ico', tray(False))
save(icon(256), A + 'vampn.png')

# Mac: значок занимает 824 точки из 1024, как у всех программ
for s in (16, 32, 128, 256, 512):
    for k in (1, 2):
        px = s * k
        inner = round(px * 824 / 1024)
        im = Image.new('RGBA', (px, px))
        im.paste(icon(inner), ((px - inner) // 2,) * 2)
        save(im, f'desktop/installer/macos/vampn.iconset/icon_{s}x{s}{"@2x" if k == 2 else ""}.png')

# Android: видны средние 72 из 108, форму вырезает телефон; одноцветный слой - прежний крылан
mark = Image.open(A + 'vampn-mark.png').getchannel('A')
for name, k in (('mdpi', 1), ('hdpi', 1.5), ('xhdpi', 2), ('xxhdpi', 3), ('xxxhdpi', 4)):
    d = f'mobile/android/app/src/main/res/mipmap-{name}/ic_launcher'
    s, big = round(48 * k), round(108 * k)
    save(icon(s), d + '.png')
    circle = PAIR.convert('RGB').resize((s * 4, s * 4), L).convert('RGBA')
    m = Image.new('L', (s * 4, s * 4), 0)
    ImageDraw.Draw(m).ellipse((0, 0, s * 4 - 1, s * 4 - 1), fill=255)
    circle.putalpha(m)
    save(circle.resize((s, s), L), d + '_round.png')
    inner = round(big * 66 / 108)
    fg = Image.new('RGBA', (big, big), NIGHT + (255,))
    fg.paste(FLAT.resize((inner, inner), L), ((big - inner) // 2,) * 2)
    save(fg, d + '_foreground.png')
    w = round(big * .5)
    h = round(w * mark.height / mark.width)
    alpha = Image.new('L', (big, big), 0)
    alpha.paste(mark.resize((w, h), L), ((big - w) // 2, (big - h) // 2))
    mono = Image.new('RGBA', (big, big), (255, 255, 255, 0))
    mono.putalpha(alpha)
    save(mono, d + '_monochrome.png')

# iPhone: квадрат без прозрачности
I = 'mobile/ios/vampn/Images.xcassets/AppIcon.appiconset/'
for f in sorted(os.listdir(I)):
    if f.endswith('.png'):
        save(FLAT.resize(Image.open(I + f).size, L), I + f)

# Кабинет и админка, сайт
ico('server/backend/public/favicon.ico', icon, (16, 32, 48))
for d in ('server/backend/public/vampn/', 'site/'):
    save(GIRL.resize((64, 64), L), d + 'favicon.png')
    save(PAIR.resize((192, 192), L), d + 'icon.png')
    save(FLAT.resize((180, 180), L), d + 'apple-touch-icon.png')
if os.path.isdir('site'):
    ico('site/favicon.ico', icon, (16, 32, 48))
