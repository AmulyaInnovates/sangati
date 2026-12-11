"""Render the captured terminal session into PNG frames.

Nothing here invents text: every line comes from demo/terminal/session.txt, which is
the script(1) capture of demo/terminal/session.mjs. The only edits are mechanical:

  * script(1)'s own "Script started" / "Script done" lines are dropped: they are the
    recorder's metadata, not the session's output;
  * a form feed in the capture starts a new frame.

Colour is applied by line prefix so the arrows, the owner's own commands and the
server's stderr are easy to tell apart. The characters are unchanged.
"""

import os
import re
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
TEXT = os.path.join(HERE, 'session.txt')
OUT = os.path.join(HERE, 'frames')

FONT_PATH = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'
FONT_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf'
SIZE = 20
LINE = 27
PAD = 24

BG = (14, 17, 22)
FG = (201, 209, 217)
DIM = (110, 118, 129)
BLUE = (88, 166, 255)
GREEN = (126, 231, 135)
AMBER = (210, 153, 34)
PROMPT = (139, 148, 158)

font = ImageFont.truetype(FONT_PATH, SIZE)
font_bold = ImageFont.truetype(FONT_BOLD, SIZE)
advance = font.getlength('M')


def colour_for(line):
    if line.startswith('$ '):
        return GREEN
    if line.startswith('-->') or line.startswith('<--'):
        return BLUE
    if line.startswith('!   '):
        return AMBER
    if line.strip().startswith('… '):
        return DIM
    if re.match(r'^\d\. ', line.strip()) or line.startswith('A new shop') or line.startswith('Every frame'):
        return FG
    return FG


def render(lines, path, title=None):
    width = int(advance * max(len(l) for l in lines)) + PAD * 2
    height = LINE * len(lines) + PAD * 2
    img = Image.new('RGB', (width, height), BG)
    draw = ImageDraw.Draw(img)
    for i, line in enumerate(lines):
        y = PAD + i * LINE
        colour = colour_for(line)
        f = font_bold if line.startswith('$ ') or re.match(r'^\d\. ', line.strip()) else font
        draw.text((PAD, y), line, font=f, fill=colour)
    img.save(path)
    return path, img.size


def main():
    raw = open(TEXT, encoding='utf-8').read().replace('\r\n', '\n')
    lines = [l for l in raw.split('\n')]
    # drop script(1)'s own metadata lines
    lines = [l for l in lines if not l.startswith('Script started on ') and not l.startswith('Script done on ')]
    frames, current = [], []
    for line in lines:
        if line.startswith('\f'):
            frames.append(current)
            current = []
            continue
        current.append(line)
    frames.append(current)

    os.makedirs(OUT, exist_ok=True)
    made = []
    for i, frame in enumerate(frames, 1):
        while frame and not frame[-1].strip():
            frame.pop()
        while frame and not frame[0].strip():
            frame.pop(0)
        path = os.path.join(OUT, f'frame-{i}.png')
        made.append(render(frame, path))
        print(f'{path}  {made[-1][1][0]}x{made[-1][1][1]}  {len(frame)} lines')
    print(f'{len(made)} frames')


if __name__ == '__main__':
    main()
