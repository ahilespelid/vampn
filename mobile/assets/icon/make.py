"""Все значки приложений vampn из пяти картинок этой папки: мышонок в пузыре. Поменялся рисунок - заменить картинки и запустить из корня репозитория:
  docker run --rm -v "$PWD:/r" -w /r python:3.12-slim-bookworm sh -c "pip install -q pillow numpy && python3 mobile/assets/icon/make.py"
full - с названием, для крупных; small - без названия, до 48 точек; tiny - одна мордочка, до 20 точек; round - название помещается в круг;
android - рисунок с запасом по краям: телефон показывает средние 72 из 108 и сам вырезает форму. Картинки лепит src/toy.frag, снимает src/toy.js."""
import io, os, struct

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance

HERE = os.path.dirname(os.path.abspath(__file__))
L = Image.LANCZOS
FULL, ROUND, SMALL, TINY, ANDROID = (Image.open(f'{HERE}/{n}.png').convert('RGB') for n in ('full', 'round', 'small', 'tiny', 'android'))


def shape(im, r):
    """Прозрачные скруглённые углы; r - доля стороны, .5 - круг."""
    n = im.width
    m = Image.new('L', (n * 2, n * 2), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, n * 2 - 1, n * 2 - 1), n * 2 * r, fill=255)
    out = im.convert('RGBA')
    out.putalpha(m.resize((n, n), L))
    return out


def pick(size):
    return TINY if size <= 20 else SMALL if size <= 48 else FULL


def icon(size):
    return shape(pick(size), .22).resize((size, size), L)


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
    """Значок у часов: VPN включён - цветной с зелёной точкой, выключен - серый."""
    def draw(size):
        im = shape(TINY, .22).resize((256, 256), L)
        if not on:
            alpha = im.getchannel('A')
            im = ImageEnhance.Brightness(im.convert('L').convert('RGB')).enhance(.8).convert('RGBA')
            im.putalpha(alpha)
        else:
            d = ImageDraw.Draw(im)
            d.ellipse((150, 150, 255, 255), fill=(16, 20, 40, 255))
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
    save(shape(ROUND, .5).resize((s, s), L), d + '_round.png')
    save(ANDROID.resize((big, big), L), d + '_foreground.png')
    w = round(big * .5)
    h = round(w * mark.height / mark.width)
    alpha = Image.new('L', (big, big), 0)
    alpha.paste(mark.resize((w, h), L), ((big - w) // 2, (big - h) // 2))
    mono = Image.new('RGBA', (big, big), (255, 255, 255, 0))
    mono.putalpha(alpha)
    save(mono, d + '_monochrome.png')

# iPhone: квадрат без прозрачности и скруглений
I = 'mobile/ios/vampn/Images.xcassets/AppIcon.appiconset/'
for f in sorted(os.listdir(I)):
    if f.endswith('.png'):
        n = Image.open(I + f).width
        save(pick(n).resize((n, n), L), I + f)

# Мышонок - только для приложений. Кабинет, админка и сайт vampn.ru его не берут, у сайта свой фавикон: site/icon.svg и site/favicon.ico
