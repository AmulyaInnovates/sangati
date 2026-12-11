"""Render one story's scenes into 720x1280 PNG frames.

Every word and number comes from out/<domain>/story.json, which demo/video/make.mjs
wrote from real tool results. This file only decides type size, colour and position.

    python3 demo/video/render.py business
"""

import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
W, H = 720, 1280
MARGIN = 64

SANS = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
SANS_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
MONO = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'

BG = (13, 16, 21)
INK = (238, 242, 246)
SOFT = (150, 160, 172)
DIM = (104, 113, 125)
RULE = (34, 40, 49)

ACCENT = {
    'business': (240, 173, 78),
    'finance': (110, 205, 140),
    'everyday': (168, 152, 240),
    'people': (236, 140, 170),
    'time': (110, 175, 245),
    'health': (95, 205, 195),
}

DOMAIN_WORD = {
    'business': 'BUSINESS',
    'finance': 'FINANCE',
    'everyday': 'EVERYDAY',
    'people': 'PEOPLE',
    'time': 'TIME',
    'health': 'HEALTH',
}


def font(path, size):
    return ImageFont.truetype(path, size)


def wrap(draw, text, f, width):
    if '\n' in str(text):
        out = []
        for part in str(text).split('\n'):
            out.extend(wrap(draw, part, f, width))
        return out
    words = str(text).split(' ')
    lines, line = [], ''
    for w in words:
        trial = f'{line} {w}'.strip()
        if draw.textlength(trial, font=f) <= width:
            line = trial
        else:
            if line:
                lines.append(line)
            line = w
    if line:
        lines.append(line)
    return lines


def fit(draw, text, path, sizes, width, max_lines):
    for size in sizes:
        f = font(path, size)
        lines = wrap(draw, text, f, width)
        if len(lines) <= max_lines:
            return f, lines, size
    f = font(path, sizes[-1])
    return f, wrap(draw, text, f, width)[:max_lines], sizes[-1]


def render_scene(story, scene, index, total, path):
    accent = ACCENT.get(story['domain'], INK)
    img = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(img)

    # a thin accent rule down the left edge, and the domain at the top
    d.rectangle([0, 0, 4, H], fill=tuple(int(c * 0.55 + bg * 0.45) for c, bg in zip(accent, BG)))
    d.text((MARGIN, 84), DOMAIN_WORD.get(story['domain'], story['domain'].upper()), font=font(SANS_BOLD, 22), fill=accent)

    # step dots, top right
    for i in range(total):
        x = W - MARGIN - (total - i) * 22
        colour = accent if i <= index else RULE
        d.ellipse([x, 88, x + 9, 97], fill=colour)

    inner = W - MARGIN * 2
    kind = scene['kind']

    if kind == 'title':
        f, lines, _ = fit(d, scene['big'], SANS_BOLD, [64, 58, 52, 46, 40], inner, 5)
        y = 380
        d.rectangle([MARGIN, y - 56, MARGIN + 64, y - 51], fill=accent)
        for line in lines:
            d.text((MARGIN, y), line, font=f, fill=INK)
            y += int(f.size * 1.24)
        y += 26
        for line in wrap(d, scene.get('sub', ''), font(SANS, 28), inner)[:3]:
            d.text((MARGIN, y), line, font=font(SANS, 28), fill=SOFT)
            y += 40

    elif kind == 'yes':
        y = 430
        d.rectangle([MARGIN, y - 40, W - MARGIN, y + 300], outline=accent, width=2)
        d.text((MARGIN + 40, y), 'YOUR YES', font=font(SANS_BOLD, 22), fill=accent)
        d.text((MARGIN + 40, y + 48), scene['big'], font=font(SANS_BOLD, 88), fill=INK)
        yy = y + 176
        for line in wrap(d, scene.get('sub', ''), font(SANS, 26), inner - 80)[:3]:
            d.text((MARGIN + 40, yy), line, font=font(SANS, 26), fill=SOFT)
            yy += 36

    else:
        label = (scene.get('label') or '').upper()
        if label:
            d.text((MARGIN, 372), label, font=font(SANS_BOLD, 22), fill=SOFT)
        f, lines, size = fit(d, scene['big'], SANS_BOLD, [60, 54, 48, 42, 38, 34], inner, 5)
        y = 428
        for line in lines:
            d.text((MARGIN, y), line, font=f, fill=INK)
            y += int(size * 1.22)
        y += 30
        d.rectangle([MARGIN, y - 14, MARGIN + 40, y - 12], fill=accent)
        y += 12
        for line in wrap(d, scene.get('sub', ''), font(SANS, 27), inner)[:4]:
            d.text((MARGIN, y), line, font=font(SANS, 27), fill=SOFT)
            y += 38

    # the call that produced it, at the foot
    foot = scene.get('foot') or ''
    if foot:
        d.line([MARGIN, H - 150, W - MARGIN, H - 150], fill=RULE, width=1)
        y = H - 128
        for line in wrap(d, foot, font(MONO, 18), inner)[:2]:
            d.text((MARGIN, y), line, font=font(MONO, 18), fill=DIM)
            y += 26

    img.save(path)
    return path


def main():
    domain = sys.argv[1]
    src = os.path.join(HERE, 'out', domain, 'story.json')
    story = json.load(open(src, encoding='utf-8'))
    out = os.path.join(HERE, 'out', domain, 'frames')
    os.makedirs(out, exist_ok=True)
    for old in os.listdir(out):
        os.remove(os.path.join(out, old))
    total = len(story['scenes'])
    for i, scene in enumerate(story['scenes']):
        path = os.path.join(out, f'scene-{i + 1:02d}.png')
        render_scene(story, scene, i, total, path)
    print(f'{domain}: {total} frames → {out}')


if __name__ == '__main__':
    main()
