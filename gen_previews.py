import json, pathlib, html

AREAS = [
    ("business", "Business", "invoice, quotation, receipt, statement, deck, challan, purchase order", "8 tools · 52 actions"),
    ("finance", "Finance", "statement, deck, GST sheet, ageing sheet", "12 tools · 56 actions"),
    ("time", "Time", "week plan, week review", "8 tools · 27 actions"),
    ("health", "Health", "visit summary, medicine sheet, claim pack", "10 tools · 38 actions"),
    ("people", "People", "a printed list, when one earns it", "9 tools · 34 actions"),
    ("everyday", "Everyday", "notices, warranties, renewals, any document", "16 tools · 71 actions"),
    ("education", "Education", "syllabus, past papers, exam dates", "5 tools · 33 actions"),
]

def rows():
    out = []
    for i, (aid, name, docs, count) in enumerate(AREAS):
        chk = " checked" if i == 0 else ""
        out.append(
            f'<li data-id="{aid}"><label><input type="checkbox"{chk}><span class="nm">{name}</span>'
            f'<span class="lead"></span><span class="dc">{docs}</span>'
            f'<span class="ct">{count}</span></label></li>'
        )
    out.append(
        '<li class="all"><div class="row"><span class="nm">All seven</span><span class="lead"></span>'
        '<span class="dc">every area at once, the top of the ladder</span>'
        '<span class="ct">₹559 a month · 311 actions</span></div></li>'
    )
    return "\n      ".join(out)

BODY = """
<div class="pv">{banner}</div>
<div class="wrap">
  <header class="top">
    <span class="mark">sangati</span>
    <a class="sign" href="#">Sign in</a>
  </header>

  <section class="hero">
    <p class="kick">For one person's whole life</p>
    <div class="hero-grid">
      <h1>You are one person <span class="acc">running a whole life.</span></h1>
      <div class="side">
        <p class="open">Converts any AI agent into a powerful one, like Instinct.</p>
        <p class="open">It keeps your records, does the routine work, and asks before it sends or spends anything.</p>
        <p class="yes">You just have to say yes.</p>
        <p class="acts"><a class="cta" href="#pick">Pick your areas</a><a class="jump" href="#gate">See how it works</a></p>
      </div>
    </div>
  </section>

  <section class="proof">
    <div class="cell"><p class="v">68</p><p class="k">tools · 311 actions</p></div>
    <div class="cell"><p class="v">7</p><p class="k">areas</p></div>
    <div class="cell"><p class="v">1</p><p class="k">approval, one act</p></div>
    <div class="cell"><p class="v">₹99</p><p class="k">an area, a month</p></div>
    <p class="cap">Seven areas of your life in one book, saved as you work. The documents live inside them.</p>
  </section>

  <section class="pick" id="pick">
    <p class="label"><span class="lno">04</span>the seven areas</p>
    <p class="askonce">Pick how much of your life it holds.</p>
    <ul class="areas">
      {rows}
    </ul>
    <p class="hint">Tap the areas you need, or move the rail to set how many. The price follows how many you hold, not which ones.</p>
    <div class="rail">
      <input type="range" id="n" min="0" max="7" step="1" value="1" aria-label="How many areas">
      <div class="ticks"><span>0</span><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span><span>6</span><span>7</span></div>
    </div>
    <p class="price"><span class="amt" id="amt">₹99</span><span class="meta" id="meta">a month · one area · 52 actions</span></p>
  </section>

  <section class="gate" id="gate">
    <p class="label"><span class="lno">01</span>the yes</p>
    <p class="askonce">It stops. You say yes once. Then that yes is spent.</p>
    <p class="hint">One approval covers one act. It is bound to the exact words and the exact number they go to, it is spent the first time it is used, and it expires if nobody uses it.</p>
    <div class="record">
      <p class="rhead"><span class="rk">record</span><span class="rv">one act, approved once</span></p>
      <p><span class="rk">what</span><span class="rv">send_whatsapp · +91 90000 00011</span></p>
      <p><span class="rk">bound to</span><span class="rv">those words, that number, that tool</span></p>
      <p><span class="rk">uses</span><span class="rv">one. a second call with the same yes is refused</span></p>
      <p><span class="rk">expires</span><span class="rv">ten minutes after it is asked</span></p>
    </div>
    <p class="hint">That is the whole of it: no card to fill in, no screen to learn. The same record is on your account page, in the list of what it did.</p>
  </section>

  <footer class="foot">{foot}</footer>
</div>
<script>
const LADDER=[0,99,189,269,349,419,489,559];
const ACT={{business:52,finance:56,time:27,health:38,people:34,everyday:71,education:33}};
const rows=[...document.querySelectorAll('.areas li[data-id]')];
const rail=document.getElementById('n');
function paint(){{
  const n=+rail.value;
  rows.forEach((li,i)=>{{li.querySelector('input').checked=i<n; li.classList.toggle('on',i<n);}});
  const acts=rows.slice(0,n).reduce((s,li)=>s+ACT[li.dataset.id],0);
  document.getElementById('amt').textContent = n===0?'—':'₹'+LADDER[n];
  document.getElementById('meta').textContent = n===0
    ? 'a month · pick an area to see the price'
    : 'a month · '+(n===1?'one area':n+' areas')+' · '+acts+' actions';
}}
rows.forEach((li,i)=>li.querySelector('input').addEventListener('change',()=>{{
  rail.value = li.querySelector('input').checked ? i+1 : i; paint();
}}));
rail.addEventListener('input',paint);
paint();
</script>
"""

COMMON = """
*{box-sizing:border-box}
body{margin:0}
.wrap{max-width:min(94vw,74rem);margin:0 auto;padding:0 1.25rem}
.pv{padding:.5rem 1rem;text-align:center}
.hero-grid{display:grid}
.areas{list-style:none;margin:0;padding:0}
.areas li{position:relative}
.areas label,.areas .row{display:grid;align-items:baseline}
.areas label{cursor:pointer}
.areas input{position:absolute;opacity:0;width:1px;height:1px}
.hint{margin:1rem 0 0}
.rail{margin:1.2rem 0 0}
.rail input{width:100%;display:block}
.ticks{display:flex;justify-content:space-between}
.price{display:flex;align-items:baseline;gap:.8rem;margin:.6rem 0 0;flex-wrap:wrap}
.proof .cell{padding-right:1rem}
.proof .cell:nth-child(even){padding-left:1rem}
.foot{margin:3rem 0 2rem}
@media (max-width:47.99rem){
  .hero-grid{grid-template-columns:1fr}
  .lead{display:none}
  .areas label,.areas .row{grid-template-columns:1fr auto;grid-template-areas:"nm ct" "dc dc";row-gap:.2rem;column-gap:.8rem}
  .areas .nm{grid-area:nm}.areas .ct{grid-area:ct;justify-self:end;text-align:right}
  .areas .dc{grid-area:dc}
}
@media (min-width:48rem){
  .areas label,.areas .row{grid-template-columns:auto 1fr auto}
  .areas .lead{align-self:end}
  .areas .nm{white-space:nowrap}
  .areas .dc{grid-column:1/-1}
}
"""

CSS_A = """
:root{--paper:#f2ecdf;--ink:#1a1815;--mut:#6d6355;--acc:#a3302a;--rule:#d5cbb8}
body{background:var(--paper);color:var(--ink);font-family:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif;line-height:1.55}
.pv{background:var(--acc);color:#fdf8ee;font:600 .7rem/1 ui-monospace,monospace;letter-spacing:.18em;text-transform:uppercase}
.top{display:flex;justify-content:space-between;align-items:baseline;padding:1.5rem 0;border-bottom:1px solid var(--rule)}
.mark{font-size:1.6rem;letter-spacing:-.01em}
.sign{font-size:.95rem;color:var(--mut);text-decoration:none;border-bottom:1px solid var(--rule)}
.hero{padding:4rem 0 2.6rem}
.kick{margin:0 0 1.8rem;font-size:.78rem;letter-spacing:.26em;text-transform:uppercase;color:var(--acc);font-family:ui-monospace,monospace}
h1{margin:0;font-weight:600;font-size:clamp(2.5rem,7vw,5.2rem);line-height:1.0;letter-spacing:-.025em}
h1 .acc{font-style:italic;color:var(--acc)}
.hero-grid{gap:3rem;align-items:end;grid-template-columns:1fr}
.side{max-width:34rem}
.side .open{font-size:1.12rem;margin:0 0 .8rem;color:#3a352c}
.yes{font-size:1.3rem;font-style:italic;margin:1.4rem 0 0;padding-left:.9rem;border-left:3px solid var(--acc)}
.acts{display:flex;gap:1.6rem;align-items:center;margin:1.8rem 0 0;flex-wrap:wrap}
.cta{font-size:1rem;color:var(--paper);background:var(--ink);text-decoration:none;padding:.85rem 1.4rem;letter-spacing:.02em}
.jump{color:var(--ink);text-decoration:none;border-bottom:1px solid var(--acc);padding-bottom:.15rem;font-size:.98rem}
.proof{display:grid;grid-template-columns:1fr 1fr;border-top:1px solid var(--ink);border-bottom:1px solid var(--ink)}
.proof .cell{padding:1.3rem 0;border-bottom:1px solid var(--rule)}
.proof .v{margin:0;font-size:2.5rem;line-height:1;letter-spacing:-.02em}
.proof .k{margin:.5rem 0 0;font-family:ui-monospace,monospace;font-size:.72rem;letter-spacing:.14em;text-transform:uppercase;color:var(--mut)}
.cap{grid-column:1/-1;margin:0;padding:1rem 0;font-style:italic;color:#3a352c;border-top:1px solid var(--rule)}
.pick,.gate{padding:3.4rem 0 0}
.label{margin:0 0 1rem;font-family:ui-monospace,monospace;font-size:.72rem;letter-spacing:.24em;text-transform:uppercase;color:var(--mut)}
.lno{color:var(--acc);margin-right:.9em;font-weight:700}
.askonce{margin:0 0 1.6rem;font-size:clamp(1.4rem,2.6vw,2rem);line-height:1.15;letter-spacing:-.02em}
.areas{margin:1.6rem 0 0;border-top:1px solid var(--ink)}
.areas li{border-bottom:1px solid var(--rule)}
.areas label{gap:.9rem;padding:.95rem 0}
.areas .nm{font-size:1.2rem}
.areas .lead{border-bottom:1px dotted #a89c86;transform:translateY(-.28rem)}
.areas .ct{font-family:ui-monospace,monospace;font-size:.78rem;color:var(--mut);white-space:nowrap;letter-spacing:.02em}
.areas .dc{font-style:italic;color:var(--mut);font-size:.95rem;margin-top:.1rem}
.areas li.on .nm{color:var(--acc)}
.areas .all{opacity:.85}
.hint{max-width:44rem;color:#3a352c}
.rail input{-webkit-appearance:none;appearance:none;height:2px;background:var(--ink)}
.rail input::-webkit-slider-thumb{-webkit-appearance:none;width:1.1rem;height:1.1rem;border-radius:50%;background:var(--acc);border:2px solid var(--paper)}
.rail input::-moz-range-thumb{width:1.1rem;height:1.1rem;border-radius:50%;background:var(--acc);border:2px solid var(--paper)}
.ticks{font-family:ui-monospace,monospace;font-size:.72rem;color:var(--mut);margin-top:.4rem}
.price{margin-top:1.4rem}
.amt{font-size:clamp(2.6rem,6vw,4rem);line-height:1;letter-spacing:-.03em}
.meta{font-family:ui-monospace,monospace;font-size:.78rem;letter-spacing:.06em;color:var(--mut);text-transform:uppercase}
.record{margin:1.6rem 0 0;border-top:1px solid var(--ink);border-bottom:1px solid var(--ink)}
.record p{display:grid;grid-template-columns:9rem 1fr;gap:1rem;margin:0;padding:.8rem 0;border-bottom:1px solid var(--rule)}
.record p:last-child{border-bottom:0}
.record .rk{font-family:ui-monospace,monospace;font-size:.72rem;letter-spacing:.16em;text-transform:uppercase;color:var(--mut)}
.record .rv{font-size:1.02rem}
.record .rhead .rv{font-size:1.15rem}
.foot{border-top:1px solid var(--rule);padding-top:1rem;font-family:ui-monospace,monospace;font-size:.72rem;letter-spacing:.1em;text-transform:uppercase;color:var(--mut)}
@media (min-width:48rem){
  .hero-grid{grid-template-columns:1.3fr .7fr}
  .proof{grid-template-columns:repeat(4,1fr)}
  .proof .cell{border-bottom:0;border-left:1px solid var(--rule);padding:1.5rem 1.2rem}
  .proof .cell:first-child{border-left:0;padding-left:0}
}
"""

CSS_B = """
:root{--bg:#090c0b;--panel:#0f1513;--ink:#e7f0ea;--mut:#8ba295;--acc:#4fe08a;--line:#1e2b25}
body{background:var(--bg);color:var(--ink);font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.pv{background:#12201a;color:var(--acc);font-size:.72rem;letter-spacing:.16em;text-transform:uppercase;border-bottom:1px solid var(--line)}
.top{display:flex;justify-content:space-between;align-items:center;padding:1rem 0;border-bottom:1px solid var(--line)}
.mark{font-size:1rem;letter-spacing:.02em}
.mark::before{content:"";display:inline-block;width:.5rem;height:.5rem;background:var(--acc);margin-right:.5rem;vertical-align:middle}
.sign{color:var(--mut);text-decoration:none;font-size:.8rem;border:1px solid var(--line);padding:.35rem .7rem}
.hero{padding:2.4rem 0 1.6rem}
.kick{margin:0 0 1.2rem;font-size:.72rem;letter-spacing:.18em;text-transform:uppercase;color:var(--acc)}
h1{margin:0;font-weight:600;font-size:clamp(1.9rem,5vw,3.6rem);line-height:1.08;letter-spacing:-.02em}
h1 .acc{color:var(--acc)}
.hero-grid{gap:2rem;grid-template-columns:1fr;align-items:start}
.side{border-left:1px solid var(--line);padding-left:1.1rem}
.side .open{margin:0 0 .7rem;color:#b8c9c0;font-size:.92rem}
.yes{margin:1rem 0 0;color:var(--acc);font-size:.92rem}
.yes::before{content:"$ ";color:var(--mut)}
.acts{display:flex;gap:.7rem;margin:1.3rem 0 0;flex-wrap:wrap}
.cta{color:#04110a;background:var(--acc);text-decoration:none;padding:.6rem .9rem;font-size:.85rem;font-weight:700}
.jump{color:var(--ink);text-decoration:none;padding:.6rem .9rem;font-size:.85rem;border:1px solid var(--line)}
.proof{display:grid;grid-template-columns:1fr 1fr;border-top:1px solid var(--line);border-bottom:1px solid var(--line);background:var(--panel)}
.proof .cell{padding:.8rem 1rem;border-bottom:1px solid var(--line);border-right:1px solid var(--line)}
.proof .v{margin:0;font-size:1.6rem;color:var(--acc);letter-spacing:-.02em}
.proof .k{margin:.25rem 0 0;font-size:.68rem;letter-spacing:.12em;text-transform:uppercase;color:var(--mut)}
.cap{grid-column:1/-1;margin:0;padding:.8rem 1rem;color:#b8c9c0;font-size:.8rem;border-top:1px solid var(--line)}
.pick,.gate{padding:2.2rem 0 0}
.label{margin:0 0 .8rem;font-size:.7rem;letter-spacing:.16em;text-transform:uppercase;color:var(--mut)}
.lno{color:var(--acc);margin-right:.7em}
.askonce{margin:0 0 1.1rem;font-size:clamp(1.05rem,2.2vw,1.4rem);line-height:1.25;color:#dfeee6}
.areas{margin:0;border:1px solid var(--line);background:var(--panel)}
.areas li{border-bottom:1px solid var(--line)}
.areas li:last-child{border-bottom:0}
.areas label{gap:.6rem;padding:.6rem .8rem}
.areas label:hover{background:#131c18}
.areas .nm{font-size:.9rem}
.areas .ct{font-size:.78rem;color:var(--mut);white-space:nowrap}
.areas .dc{font-size:.72rem;color:#6f8479;margin-top:.15rem}
.areas li.on .nm{color:var(--acc)}
.areas li.on .nm::before{content:"[x] "}
.areas li:not(.on) .nm::before{content:"[ ] ";color:var(--mut)}
.areas .all .nm::before{content:"[+] ";color:var(--acc)}
.hint{color:#9db2a7;font-size:.8rem;max-width:44rem}
.rail{margin-top:1.1rem}
.rail input{-webkit-appearance:none;appearance:none;height:1.1rem;background:repeating-linear-gradient(90deg,var(--line) 0 1px,transparent 1px 12.5%);border:1px solid var(--line)}
.rail input::-webkit-slider-thumb{-webkit-appearance:none;width:1rem;height:1.1rem;background:var(--acc)}
.rail input::-moz-range-thumb{width:1rem;height:1.1rem;background:var(--acc);border:0}
.ticks{font-size:.68rem;color:var(--mut);margin-top:.35rem}
.price{margin-top:1.1rem;border-top:1px solid var(--line);padding-top:.9rem}
.amt{font-size:clamp(2rem,4.6vw,3rem);line-height:1;color:var(--acc);letter-spacing:-.02em}
.meta{font-size:.75rem;letter-spacing:.1em;text-transform:uppercase;color:var(--mut)}
.record{margin:1.2rem 0 0;border:1px solid var(--line);background:var(--panel)}
.record p{display:grid;grid-template-columns:7.5rem 1fr;gap:.8rem;margin:0;padding:.55rem .8rem;border-bottom:1px solid var(--line);font-size:.82rem}
.record p:last-child{border-bottom:0}
.record .rk{font-size:.68rem;letter-spacing:.14em;text-transform:uppercase;color:var(--mut)}
.record .rhead{background:#131c18}
.record .rhead .rv{color:var(--acc)}
.foot{border-top:1px solid var(--line);padding-top:.8rem;font-size:.68rem;letter-spacing:.12em;text-transform:uppercase;color:var(--mut)}
@media (min-width:48rem){
  .hero-grid{grid-template-columns:1.45fr .55fr}
  .proof{grid-template-columns:repeat(4,1fr)}
  .proof .cell:nth-child(4){border-right:0}
}
"""

CSS_C = """
:root{--paper:#f6f4ef;--ink:#0d0d0d;--acc:#ff3d00;--mut:#6b6b6b;--rule:#dcd8d0}
body{background:var(--paper);color:var(--ink);font-family:"Helvetica Neue",Helvetica,Arial,system-ui,sans-serif;line-height:1.4}
.pv{background:var(--ink);color:#fff;font:700 .68rem/1 "Helvetica Neue",Arial,sans-serif;letter-spacing:.2em;text-transform:uppercase}
.top{display:flex;justify-content:space-between;align-items:center;padding:1.1rem 0}
.mark{font-size:1.35rem;font-weight:800;letter-spacing:-.04em;text-transform:lowercase}
.sign{font-size:.8rem;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--ink);text-decoration:none;border:2px solid var(--ink);padding:.4rem .7rem}
.hero{padding:2.2rem 0 1.6rem}
.kick{margin:0 0 1.4rem;font-size:.72rem;font-weight:700;letter-spacing:.24em;text-transform:uppercase;color:var(--acc)}
h1{margin:0;font-weight:800;font-size:clamp(2.9rem,10.5vw,8.4rem);line-height:.86;letter-spacing:-.045em}
h1 .acc{color:var(--acc)}
.hero-grid{gap:1.6rem;grid-template-columns:1fr;align-items:end}
.side{max-width:32rem}
.side .open{margin:0 0 .6rem;font-size:1.02rem;color:#2c2c2c}
.yes{margin:1.1rem 0 0;font-size:1.5rem;font-weight:800;letter-spacing:-.02em}
.acts{display:flex;gap:.8rem;align-items:center;margin:1.4rem 0 0;flex-wrap:wrap}
.cta{background:var(--acc);color:#fff;text-decoration:none;padding:1rem 1.6rem;font-weight:800;font-size:1rem;letter-spacing:-.01em}
.jump{color:var(--ink);text-decoration:none;font-weight:700;font-size:.86rem;letter-spacing:.14em;text-transform:uppercase;border-bottom:2px solid var(--ink);padding-bottom:.2rem}
.proof{display:grid;grid-template-columns:1fr 1fr;border-top:2px solid var(--ink);border-bottom:2px solid var(--ink);margin-top:1.4rem}
.proof .cell{padding:1.2rem 0;border-bottom:1px solid var(--rule)}
.proof .v{margin:0;font-size:clamp(2.2rem,5vw,3.4rem);font-weight:800;letter-spacing:-.05em;line-height:.9}
.proof .k{margin:.5rem 0 0;font-size:.68rem;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:var(--mut)}
.cap{grid-column:1/-1;margin:0;padding:1rem 0;font-size:1rem;font-weight:600;border-top:1px solid var(--rule)}
.pick,.gate{padding:3rem 0 0}
.label{margin:0 0 .8rem;font-size:.7rem;font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:var(--mut)}
.lno{color:var(--acc);margin-right:.8em}
.askonce{margin:0 0 1.4rem;font-size:clamp(1.7rem,4.4vw,3.1rem);line-height:.95;font-weight:800;letter-spacing:-.04em}
.areas{margin:0;border-top:2px solid var(--ink)}
.areas li{border-bottom:1px solid var(--rule)}
.areas label{gap:.8rem;padding:1rem 0}
.areas .nm{font-size:1.3rem;font-weight:800;letter-spacing:-.02em}
.areas .ct{font-size:.8rem;font-weight:700;letter-spacing:.04em;color:var(--mut);white-space:nowrap}
.areas .dc{font-size:.86rem;color:var(--mut);margin-top:.1rem}
.areas li.on .nm::after{content:" ●";color:var(--acc);font-size:.7em;vertical-align:middle}
.hint{max-width:40rem;color:#2c2c2c}
.rail{margin-top:1.2rem}
.rail input{-webkit-appearance:none;appearance:none;height:1.5rem;background:transparent;border:2px solid var(--ink)}
.rail input::-webkit-slider-thumb{-webkit-appearance:none;width:1.5rem;height:1.5rem;background:var(--acc)}
.rail input::-moz-range-thumb{width:1.5rem;height:1.5rem;background:var(--acc);border:0;border-radius:0}
.ticks{font-size:.72rem;font-weight:700;color:var(--mut);margin-top:.4rem}
.price{margin-top:1.2rem;align-items:flex-end;gap:1rem}
.amt{font-size:clamp(3.4rem,9vw,6.4rem);line-height:.82;font-weight:800;letter-spacing:-.05em}
.meta{font-size:.74rem;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--mut);padding-bottom:.4rem}
.record{margin:1.4rem 0 0;border:2px solid var(--ink)}
.record p{display:grid;grid-template-columns:8rem 1fr;gap:.8rem;margin:0;padding:.7rem .9rem;border-bottom:1px solid var(--rule)}
.record p:last-child{border-bottom:0}
.record .rk{font-size:.68rem;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:var(--mut)}
.record .rv{font-size:1rem;font-weight:600}
.record .rhead{background:var(--ink);border-bottom:0}
.record .rhead .rk{color:#9a9a9a}
.record .rhead .rv{color:#fff;font-weight:800}
.foot{border-top:2px solid var(--ink);margin-top:2.6rem;padding-top:.9rem;font-size:.68rem;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:var(--mut)}
@media (min-width:48rem){
  .hero-grid{grid-template-columns:1fr auto}
  .side{width:26rem}
  .proof{grid-template-columns:repeat(4,1fr)}
  .proof .cell{border-bottom:0;border-left:1px solid var(--rule);padding:1.4rem 1.2rem}
  .proof .cell:first-child{border-left:0;padding-left:0}
}
"""

DIRS = {
    "a": ("paper ledger", "Preview A · paper ledger · the live site is unchanged",
          "Direction A — paper ledger. Preview only; the live site is unchanged."),
    "b": ("instrument", "Preview B · instrument · the live site is unchanged",
          "Direction B — instrument. Preview only; the live site is unchanged."),
    "c": ("poster", "Preview C · poster · the live site is unchanged",
          "Direction C — poster. Preview only; the live site is unchanged."),
}
CSSES = {"a": CSS_A, "b": CSS_B, "c": CSS_C}

for key, (name, banner, foot) in DIRS.items():
    doc = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sangati — direction {key.upper()} preview ({name})</title>
<meta name="robots" content="noindex">
<style>{COMMON}{CSSES[key]}</style>
</head>
<body>
{BODY.format(banner=banner, rows=rows(), foot=foot)}
</body>
</html>
"""
    p = pathlib.Path("public") / f"preview-{key}.html"
    p.write_text(doc)
    print(p, len(doc))
