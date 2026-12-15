import pathlib, math

INK = "#2B2A26"

class R:
    def __init__(self, s): self.s = s % 2147483647 or 7
    def n(self):
        self.s = (self.s * 1103515245 + 12345) % 2147483648
        return self.s / 2147483648.0

def blob(cx, cy, rx, ry, seed, amp=0.16, steps=20):
    r = R(seed); pts = []
    for i in range(steps):
        a = 2 * math.pi * i / steps
        k = 1 + amp * (r.n() - 0.5) * 2
        k *= 1 + 0.07 * math.sin(3 * a + seed * 0.7)
        pts.append((cx + math.cos(a) * rx * k, cy + math.sin(a) * ry * k))
    mid = lambda p, q: ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
    s = mid(pts[0], pts[1])
    d = f"M{s[0]:.1f} {s[1]:.1f}"
    for i in range(1, steps + 1):
        p = pts[i % steps]; m = mid(p, pts[(i + 1) % steps])
        d += f" Q{p[0]:.1f} {p[1]:.1f} {m[0]:.1f} {m[1]:.1f}"
    return d + " Z"

def branch(x0, y0, x1, y1, w0, w1, bow=0.18, seed=3):
    """Tapering limb drawn as a filled shape with an ink edge."""
    mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    dx, dy = x1 - x0, y1 - y0
    nx, ny = -dy, dx
    L = math.hypot(dx, dy) or 1
    nx, ny = nx / L, ny / L
    bx, by = mx + nx * bow * L, my + ny * bow * L
    a = (x0 + nx * w0 / 2, y0 + ny * w0 / 2)
    b = (x0 - nx * w0 / 2, y0 - ny * w0 / 2)
    c = (x1 - nx * w1 / 2, y1 - ny * w1 / 2)
    d = (x1 + nx * w1 / 2, y1 + ny * w1 / 2)
    return (f'<path d="M{a[0]:.1f} {a[1]:.1f} Q{bx + nx * w1 / 2:.1f} {by + ny * w1 / 2:.1f} {d[0]:.1f} {d[1]:.1f} '
            f'L{c[0]:.1f} {c[1]:.1f} Q{bx - nx * w1 / 2:.1f} {by - ny * w1 / 2:.1f} {b[0]:.1f} {b[1]:.1f} Z" '
            f'fill="#6E5A42" stroke="{INK}" stroke-width="2" stroke-linejoin="round"/>')

def obj(kind, x, y, s=1.0, rot=0.0):
    t = f'translate({x} {y}) rotate({rot}) scale({s})'
    line = f'stroke="{INK}" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round" fill="none"'
    if kind == "ledger":
        return (f'<g transform="{t}"><path d="M-13 -8 h26 v16 h-26 z" fill="#F3E4CB" {line}/>'
                f'<path d="M0 -8 v16" {line}/><path d="M-9 -3 h5 M-9 2 h5 M4 -3 h5 M4 2 h5" stroke="{INK}" stroke-width="1.2"/></g>')
    if kind == "coin":
        return (f'<g transform="{t}"><circle r="12" fill="#E8B24A" {line}/><path d="M-4 -5 h8 M-4 0 h8 M-4 5 h8" stroke="{INK}" stroke-width="1.4"/></g>')
    if kind == "clock":
        return (f'<g transform="{t}"><circle r="12" fill="#F3E4CB" {line}/><path d="M0 -6 v7 h6" {line}/></g>')
    if kind == "heart":
        return (f'<g transform="{t}"><path d="M0 10 C-12 2 -13 -6 -6 -8 C-2 -9 0 -5 0 -3 C0 -5 2 -9 6 -8 C13 -6 12 2 0 10 Z" fill="#CE6A4E" {line}/></g>')
    if kind == "envelope":
        return (f'<g transform="{t}"><path d="M-13 -8 h26 v16 h-26 z" fill="#F7F1E2" {line}/><path d="M-13 -8 L0 2 L13 -8" {line}/></g>')
    if kind == "basket":
        return (f'<g transform="{t}"><path d="M-12 -4 h24 l-3 13 h-18 z" fill="#C8A97B" {line}/><path d="M-6 -4 c0 -8 12 -8 12 0" {line}/></g>')
    if kind == "cap":
        return (f'<g transform="{t}"><path d="M0 -8 L15 0 L0 8 L-15 0 Z" fill="#8E9E6E" {line}/><path d="M-6 4 v6 c0 4 12 4 12 0 V4" {line}/></g>')
    return ""

TIPS = [(252, 468, "cap", -8), (240, 356, "heart", 6), (296, 248, "envelope", -5),
        (556, 246, "clock", 5), (642, 350, "basket", -6), (630, 456, "coin", 4), (334, 508, "ledger", -4)]

def tree():
    parts = []
    # trunk: filled taper, uneven edges
    parts.append(f'<path d="M388 718 C392 692 402 674 408 656 C404 636 414 596 410 548 C407 508 420 478 418 440 C416 412 428 396 426 372 '
                 f'L444 372 C442 398 452 414 450 442 C448 480 460 510 457 550 C453 600 464 640 462 660 C470 680 476 700 480 718 '
                 f'C444 726 416 724 388 718 Z" '
                 f'fill="#6E5A42" stroke="{INK}" stroke-width="2.4" stroke-linejoin="round"/>')
    parts.append(f'<g stroke="{INK}" stroke-width="5" stroke-linecap="round" fill="none"><path d="M392 716 C376 722 368 726 356 728"/><path d="M476 716 C492 722 500 726 512 728"/></g>')
    parts.append(f'<ellipse cx="432" cy="722" rx="72" ry="9" fill="{INK}" opacity=".14"/>')
    # bark: a few ink strokes, uneven weight
    parts.append(f'<g stroke="{INK}" fill="none" opacity=".45"><path d="M420 690 q6 -40 0 -80" stroke-width="1.6"/>'
                 f'<path d="M436 660 q-5 -50 1 -92" stroke-width="1.2"/><path d="M424 520 q6 -40 0 -78" stroke-width="1.5"/>'
                 f'<path d="M438 470 q-4 -30 0 -58" stroke-width="1.1"/></g>')
    # limbs out past the foliage, so the tools can sit at their ends
    parts.append(branch(430, 520, 252, 468, 13, 4, 0.14, 1))
    parts.append(branch(428, 470, 240, 356, 12, 4, -0.12, 2))
    parts.append(branch(432, 420, 296, 248, 12, 4, 0.10, 3))
    parts.append(branch(434, 410, 556, 246, 12, 4, -0.10, 4))
    parts.append(branch(436, 450, 642, 350, 12, 4, -0.12, 5))
    parts.append(branch(432, 500, 630, 456, 11, 4, 0.12, 6))
    parts.append(branch(428, 560, 334, 508, 10, 4, 0.10, 7))
    # foliage: three depth layers, each mass its own uneven silhouette
    back = [(400,300,120,86,11),(500,318,104,78,12),(320,352,92,70,13),(470,262,84,60,14),(560,300,80,58,15)]
    mid  = [(372,392,104,74,21),(470,392,110,80,22),(300,420,74,58,23),(556,404,78,60,24),(430,340,96,66,25)]
    front= [(352,440,78,50,31),(452,452,84,52,32),(540,452,66,44,33),(300,376,58,42,34),(486,332,66,44,35)]
    parts.append('<g>')
    for cx, cy, rx, ry, sd in back:
        parts.append(f'<path d="{blob(cx,cy,rx,ry,sd,0.18)}" fill="#A9B884" stroke="{INK}" stroke-width="2.2" stroke-linejoin="round" opacity=".96"/>')
    for cx, cy, rx, ry, sd in mid:
        parts.append(f'<path d="{blob(cx,cy,rx,ry,sd,0.20)}" fill="#8FA26B" stroke="{INK}" stroke-width="1.3" stroke-linejoin="round"/>')
    for cx, cy, rx, ry, sd in front:
        parts.append(f'<path d="{blob(cx,cy,rx,ry,sd,0.22)}" fill="#71854F" stroke="{INK}" stroke-width="1.5" stroke-linejoin="round"/>')
    parts.append('</g>')
    # shade: hatching under the left and lower masses
    hatch = []
    for i in range(26):
        a = math.radians(140 + i * 4.6)
        rr = 60 + (i % 5) * 16
        x = 420 + math.cos(a) * rr * 1.05
        y = 400 + math.sin(a) * rr * 0.78
        L = 8 + (i % 4) * 4
        hatch.append(f'M{x:.0f} {y:.0f} l{L} {L*0.8:.0f}')
    parts.append(f'<g stroke="{INK}" stroke-width="1.3" opacity=".28" fill="none">' +
                 "".join(f'<path d="{h}"/>' for h in hatch) + '</g>')
    # stipple for the deeper shade
    dots = []
    r = R(99)
    for i in range(70):
        a = math.radians(150 + r.n() * 120)
        rr = 40 + r.n() * 110
        x = 440 + math.cos(a) * rr
        y = 400 + math.sin(a) * rr * 0.72
        dots.append(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="{1 + r.n()*1.1:.1f}"/>')
    parts.append(f'<g fill="{INK}" opacity=".26">' + "".join(dots) + '</g>')
    # the seven tools, resting on the ends of the limbs
    for x, y, kind, rot in TIPS:
        parts.append(obj(kind, x, y - 8, 1.18, rot))
    return "<g id=\"tree\">" + "".join(parts) + "</g>"

HILLS = f'''
<g id="land">
  <path d="M-40 560 C120 520 200 544 300 520 C400 496 470 520 560 512 C660 504 720 528 820 512 C930 494 1010 522 1120 506 C1230 490 1330 514 1480 496 L1480 860 L-40 860 Z"
        fill="#C9CBA0" stroke="{INK}" stroke-width="2.4" stroke-linejoin="round"/>
  <path d="M-40 606 C140 580 240 606 360 588 C480 570 560 594 700 578 C840 562 940 590 1080 574 C1200 560 1330 582 1480 566 L1480 860 L-40 860 Z"
        fill="#AEB784" stroke="{INK}" stroke-width="2.4" stroke-linejoin="round"/>
  <path d="M-40 660 C160 636 300 664 460 646 C620 628 760 654 920 638 C1080 622 1260 650 1480 630 L1480 860 L-40 860 Z"
        fill="#E7D9B6" stroke="{INK}" stroke-width="2.4" stroke-linejoin="round"/>
  <g stroke="{INK}" stroke-width="1.4" opacity=".5" fill="none">
    <path d="M120 700 q10 -14 20 0"/><path d="M148 706 q8 -12 16 0"/><path d="M700 686 q10 -14 20 0"/>
    <path d="M728 692 q8 -12 16 0"/><path d="M1180 672 q10 -14 20 0"/><path d="M1210 678 q8 -12 16 0"/>
    <path d="M420 720 q10 -14 20 0"/><path d="M980 712 q9 -13 18 0"/><path d="M860 740 q10 -14 20 0"/>
  </g>
</g>'''

def scene_svg(w, h, body, sun, clouds):
    cl = ""
    for i, (x, y) in enumerate(clouds):
        wd = 116 if i == 0 else 106
        cl += (f'<path d="M{int(w*x)} {int(h*y)} q22 -26 52 -14 q26 -18 46 2 q22 0 18 18 h-{wd} z" '
               f'fill="#FFF8EC" stroke="{INK}" stroke-width="1.8" stroke-linejoin="round" opacity=".95"/>')
    return f'''<svg viewBox="0 0 {w} {h}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <rect width="{w}" height="{h}" fill="#FBE5CD"/>
  <rect y="{int(h*0.30)}" width="{w}" height="{int(h*0.22)}" fill="#FBE5CD"/>
  <rect y="{int(h*0.52)}" width="{w}" height="{int(h*0.14)}" fill="#FCEBD6"/>
  <circle cx="{sun[0]}" cy="{sun[1]}" r="{sun[2]}" fill="#F6C57C" stroke="{INK}" stroke-width="2.2"/>
  <g stroke="{INK}" stroke-width="1.8" fill="none" opacity=".7">
    <path d="M{int(w*0.60)} {int(h*0.16)} q7 -6 14 0 q7 -6 14 0"/>
    <path d="M{int(w*0.68)} {int(h*0.11)} q5 -4 10 0 q5 -4 10 0"/>
  </g>
  {cl}
  {body}
</svg>'''

def page():
    wide = scene_svg(1440, 860,
        f'<g transform="translate(0 60)">{HILLS}</g><g transform="translate(180 60)">{tree()}</g>',
        (1190, 196, 56), ((0.62, 0.30), (0.72, 0.10)))
    narrow = scene_svg(390, 780,
        f'<g transform="translate(-60 360) scale(0.60)">{HILLS}</g><g transform="translate(-60 360) scale(0.60)">{tree()}</g>',
        (318, 292, 26), ((0.05, 0.44),))
    notes = [("invoice read", "nothing sent yet"),
             ("statement written", "one page, saved"),
             ("waiting for your yes", "one act, one message")]
    note_html = "".join(
        f'<div class="note"><span class="dot" aria-hidden="true"></span>'
        f'<span class="txt"><b>{a}</b><span>{b}</span></span></div>' for a, b in notes)
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sangati — dawn</title>
<meta name="robots" content="noindex">
<style>
  :root{{--ink:{INK};--paper:#FDF6EA;--card:#FFFCF4;--mut:#5E5747;--btn:#3B5A38;--btn-ink:#FDF6EA;--dot:#C2724A}}
  *{{box-sizing:border-box}}
  html,body{{margin:0}}
  body{{background:var(--paper);color:var(--ink);font-family:"Inter",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.5;-webkit-font-smoothing:antialiased}}
  .wrap{{max-width:1180px;margin:0 auto;padding:0 28px}}
  header{{position:relative;z-index:5}}
  .nav{{display:flex;align-items:center;gap:26px;height:64px}}
  .brand{{display:flex;align-items:center;gap:9px;font-weight:600;font-size:17px;letter-spacing:-.02em;color:var(--ink);text-decoration:none}}
  .brand svg{{width:20px;height:20px;stroke:var(--ink);fill:none;stroke-width:2.2;stroke-linecap:square}}
  .links{{display:flex;gap:24px;margin-left:auto}}
  .links a{{color:var(--mut);text-decoration:none;font-size:14px}}
  .links a:hover{{color:var(--ink)}}
  .scene{{position:relative;overflow:hidden;min-height:860px;isolation:isolate}}
  .art{{position:absolute;inset:0;z-index:0}}
  .art svg{{width:100%;height:100%;display:block}}
  .hero{{position:relative;z-index:3;padding:70px 28px 0}}
  h1{{margin:0;font-size:clamp(34px,3.9vw,56px);line-height:1.04;letter-spacing:-.035em;font-weight:600;max-width:19ch}}
  .sub{{margin:20px 0 0;max-width:42ch;font-size:18px;color:#3A342A}}
  .acts{{margin:26px 0 0}}
  .cta{{display:inline-block;background:var(--btn);color:var(--btn-ink);text-decoration:none;
        font-size:15px;font-weight:600;padding:14px 22px;border:1.5px solid var(--btn)}}
  .cta:hover{{background:{INK};border-color:{INK}}}
  .notes{{position:absolute;z-index:4;right:max(3vw,24px);top:38%;display:grid;gap:14px;width:246px}}
  .note{{display:flex;gap:10px;align-items:baseline;background:color-mix(in srgb,#FFFCF4 88%,transparent);padding:9px 12px}}
  .note .dot{{width:7px;height:7px;border-radius:50%;background:var(--dot);flex:0 0 auto;transform:translateY(-2px)}}
  .note b{{display:block;font-weight:600;font-size:13px;letter-spacing:-.01em}}
  .note .txt span{{display:block;color:var(--mut);font-size:12px}}
  .art-narrow{{display:none}}
  @media (max-width:899px){{
    .links{{display:none}}
    .wrap{{padding:0 18px}}
    .scene{{min-height:780px}}
    .hero{{padding:34px 18px 0}}
    h1{{font-size:clamp(27px,7.8vw,34px);max-width:16ch}}
    .sub{{font-size:16px;max-width:34ch;margin-top:16px}}
    .cta{{padding:13px 18px;font-size:14px}}
    .notes{{right:14px;top:330px;width:178px;gap:10px}}
    .note{{padding:8px 10px}}
    .note:nth-child(3){{display:none}}
    .art-wide{{display:none}}
    .art-narrow{{display:block}}
  }}
</style>
</head>
<body>
<header>
  <div class="wrap nav">
    <a class="brand" href="#"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18c4 0 4-12 9-12s5 12 9 12"/></svg>Sangati</a>
    <nav class="links" aria-label="Sections"><a href="#areas">Areas</a><a href="#how">How it works</a><a href="#pricing">Pricing</a></nav>
  </div>
</header>
<section class="scene">
  <div class="art art-wide">{wide}</div>
  <div class="art art-narrow">{narrow}</div>
  <div class="wrap hero">
    <h1>You are one person running a whole life.</h1>
    <p class="sub">Your records, your documents and the routine work live in one book. Anything that leaves it waits for your yes.</p>
    <p class="acts"><a class="cta" href="#areas">Pick your areas</a></p>
  </div>
  <div class="notes" aria-label="Work happening in the book, illustrative">{note_html}</div>
</section>
</body>
</html>
'''

pathlib.Path("public/next-dawn.html").write_text(page())
print("wrote public/next-dawn.html", len(page()))
