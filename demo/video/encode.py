"""Turn one story's frames into a silent 720x1280 H.264 video.

    python3 demo/video/encode.py business

Each scene holds for its own duration, read from story.json. The only motion is a
fade in at the start and a fade out at the end: the captions carry the video.
"""

import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
TIMING = {'title': 3.5, 'step': 5.0, 'yes': 4.0, 'close': 4.5}


def main():
    domain = sys.argv[1]
    out_dir = os.path.join(HERE, 'out', domain)
    story = json.load(open(os.path.join(out_dir, 'story.json'), encoding='utf-8'))
    frames = sorted(os.path.join(out_dir, 'frames', f) for f in os.listdir(os.path.join(out_dir, 'frames')))
    if len(frames) != len(story['scenes']):
        raise SystemExit(f'{len(frames)} frames for {len(story["scenes"])} scenes')

    # Keep every video near thirty seconds: if the scenes run long, shorten them all
    # by the same fraction rather than cutting a scene.
    raw = sum(TIMING.get(scene['kind'], 4.0) for scene in story['scenes'])
    scale = min(1.0, 33.0 / raw)

    lines = []
    total = 0.0
    for frame, scene in zip(frames, story['scenes']):
        seconds = round(TIMING.get(scene['kind'], 4.0) * scale, 1)
        lines.append(f"file '{frame}'")
        lines.append(f'duration {seconds}')
        total += seconds
    listing = os.path.join(out_dir, 'concat.txt')
    open(listing, 'w').write('\n'.join(lines) + '\n')

    out = os.path.join(out_dir, f'{domain}.mp4')
    fade_out = max(0.0, total - 0.5)
    cmd = [
        'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'concat', '-safe', '0', '-i', listing,
        '-vf', f'fps=30,format=yuv420p,fade=t=in:st=0:d=0.4,fade=t=out:st={fade_out:.2f}:d=0.5',
        '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'slow', '-crf', '20',
        '-movflags', '+faststart', '-an', out,
    ]
    subprocess.run(cmd, check=True)
    size = os.path.getsize(out) / 1024 / 1024
    print(f'{domain}: {total:.1f}s · {size:.2f} MB · {out}')


if __name__ == '__main__':
    main()
