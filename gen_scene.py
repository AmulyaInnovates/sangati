import pathlib

HTML = r"""<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sangati — scene direction</title>
<meta name="robots" content="noindex">
<style>
  :root{
    --ink:#1b1a17; --paper:#f6f1e6; --card:#fffdf7; --line:#d9d2c2; --mut:#6b6455;
    --accent:#2f4bd8; --accent-ink:#fff; --sky1:#0f1b3d; --sky2:#27406e; --sky3:#5a6ea8;
    --hill1:#20304f; --hill2:#2b3f63; --hill3:#3c5478; --hill4:#5d7392; --hill5:#8b9ab0;
    --field:#c9bfa5; --field2:#b3a888; --lamp:#f2b45a; --shadow:0 24px 60px rgba(15,20,40,.28);
    --r:0px;
  }
  html[data-theme="dark"]{
    --ink:#efe9dc; --paper:#0d0f14; --card:#141821; --line:#262b36; --mut:#98a0ae;
    --accent:#7f93ff; --accent-ink:#0b0d12; --sky1:#05070d; --sky2:#0b1220; --sky3:#182338;
    --hill1:#0a101c; --hill2:#111a2b; --hill3:#18243a; --hill4:#243349; --hill5:#33445c;
    --field:#1b2230; --field2:#131926; --lamp:#ffc46b; --shadow:0 24px 60px rgba(0,0,0,.55);
  }
  *{box-sizing:border-box}
  html,body{margin:0}
  body{background:var(--paper);color:var(--ink);font-family:"Inter",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
       line-height:1.55;-webkit-font-smoothing:antialiased}
  h1,h2,h3,.display{font-family:"Space Grotesk","Inter",ui-sans-serif,system-ui,sans-serif;letter-spacing:-.03em;font-weight:600}
  .wrap{max-width:1180px;margin:0 auto;padding:0 28px}
  /* ---------- gate ---------- */
  #gate{position:fixed;inset:0;z-index:100;background:var(--paper);display:grid;place-items:center;
        transition:opacity .5s ease,visibility .5s}
  #gate.done{opacity:0;visibility:hidden}
  #gate .box{text-align:center}
  #gate .mark{width:64px;height:64px;margin:0 auto 18px;display:block}
  #gate .mark path{stroke:var(--ink);stroke-width:2.4;fill:none;stroke-linecap:square;
                   stroke-dasharray:120;stroke-dashoffset:120;animation:draw 1.6s ease forwards}
  #gate .mark path:nth-child(2){animation-delay:.25s}
  #gate .mark path:nth-child(3){animation-delay:.5s}
  @keyframes draw{to{stroke-dashoffset:0}}
  #gate p{margin:0;font-family:"JetBrains Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.22em;
          text-transform:uppercase;color:var(--mut)}
  #gate .skip{position:absolute;right:24px;bottom:22px;background:none;border:1px solid var(--line);color:var(--mut);
              font-family:"JetBrains Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.14em;text-transform:uppercase;
              padding:9px 14px;cursor:pointer}
  /* ---------- nav ---------- */
  header{position:sticky;top:0;z-index:40;background:color-mix(in srgb,var(--paper) 88%,transparent);
         backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
  .nav{display:flex;align-items:center;gap:26px;height:62px}
  .brand{display:flex;align-items:center;gap:9px;font-family:"Space Grotesk",sans-serif;font-weight:600;font-size:17px;
         letter-spacing:-.02em;color:var(--ink);text-decoration:none}
  .brand svg{width:20px;height:20px;stroke:var(--ink);fill:none;stroke-width:2.2;stroke-linecap:square}
  .links{display:flex;gap:22px;margin-left:auto}
  .links a{color:var(--mut);text-decoration:none;font-size:14px}
  .links a:hover{color:var(--ink)}
  .toggle{width:34px;height:34px;border:1px solid var(--line);background:transparent;color:var(--ink);cursor:pointer;
          display:grid;place-items:center}
  .cta{background:var(--accent);color:var(--accent-ink);text-decoration:none;font-size:14px;font-weight:600;
       padding:10px 18px;border:0;cursor:pointer}
  /* ---------- scene hero ---------- */
  .scene{position:relative;overflow:hidden;isolation:isolate;border-bottom:1px solid var(--line)}
  .scene .art{position:absolute;inset:0;z-index:-2}
  .scene .art svg{width:100%;height:100%;display:block}
  .scene .veil{position:absolute;inset:0;z-index:-1;
    background:linear-gradient(100deg, color-mix(in srgb,var(--sky1) 82%,transparent) 0%, color-mix(in srgb,var(--sky1) 40%,transparent) 46%, transparent 70%)}
  .scene-in{position:relative;min-height:min(78vh,660px);display:grid;grid-template-columns:1fr;align-content:center;
            padding:72px 0 84px;gap:34px}
  .eyebrow{font-family:"JetBrains Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.2em;text-transform:uppercase;
           color:#c9d3f5;margin:0 0 18px}
  .scene h1{margin:0;color:#fdfbf4;font-size:clamp(34px,4.6vw,62px);line-height:1.02;max-width:19ch}
  .scene .sub{margin:18px 0 0;color:#dfe4f2;font-size:clamp(15px,1.4vw,18px);max-width:46ch}
  .scene .acts{display:flex;gap:12px;margin:28px 0 0;flex-wrap:wrap}
  .ghost{background:transparent;border:1px solid rgba(255,255,255,.42);color:#f2f4fb;text-decoration:none;font-size:14px;
         font-weight:600;padding:10px 18px}
  /* floating task cards over the scene */
  .tasks{position:relative;display:grid;gap:10px;margin-top:8px;justify-items:start}
  .task{display:flex;align-items:center;gap:10px;background:color-mix(in srgb,var(--card) 94%,transparent);
        border:1px solid var(--line);box-shadow:var(--shadow);padding:9px 12px;font-size:12.5px;color:var(--ink);
        animation:float 6s ease-in-out infinite}
  .task:nth-child(2){animation-delay:-2s;margin-left:34px}
  .task:nth-child(3){animation-delay:-4s;margin-left:14px}
  .task .tick{width:16px;height:16px;border:1px solid var(--accent);display:grid;place-items:center;color:var(--accent);
              font-size:10px;line-height:1}
  .task b{font-weight:600}
  .task span{color:var(--mut)}
  @keyframes float{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
  /* ---------- section ---------- */
  section.band{padding:84px 0;border-bottom:1px solid var(--line)}
  .band h2{margin:0;font-size:clamp(26px,3.2vw,40px);line-height:1.06;max-width:24ch}
  .band .lead{margin:16px 0 0;color:var(--mut);max-width:52ch;font-size:16px}
  .grid3{display:grid;grid-template-columns:1fr;gap:0;margin-top:44px;border-top:1px solid var(--line)}
  .cell{padding:26px 0;border-bottom:1px solid var(--line);display:grid;grid-template-columns:auto 1fr;gap:18px;align-items:start}
  .cell .n{font-family:"JetBrains Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.16em;color:var(--mut);padding-top:4px}
  .cell h3{margin:0;font-size:19px}
  .cell p{margin:8px 0 0;color:var(--mut);font-size:14.5px}
  .cell .meta{margin:12px 0 0;font-family:"JetBrains Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.1em;
              text-transform:uppercase;color:var(--accent)}
  .reveal{opacity:0;transform:translateY(14px);transition:opacity .6s ease,transform .6s ease}
  .reveal.in{opacity:1;transform:none}
  @media (prefers-reduced-motion:reduce){.reveal{opacity:1;transform:none}.task{animation:none}
    #gate .mark path{animation:none;stroke-dashoffset:0}}
  @media (min-width:900px){
    .scene-in{grid-template-columns:1.05fr .95fr;align-items:center;min-height:min(80vh,700px)}
    .tasks{margin:0;justify-items:end}
    .grid3{grid-template-columns:repeat(3,1fr);gap:0 40px;border-bottom:1px solid var(--line)}
    .cell{grid-template-columns:1fr;border-bottom:0;padding:30px 0}
  }
  @media (max-width:899px){
    .links{display:none}
    html,body{overflow-x:hidden;max-width:100%}
    .wrap{padding:0 16px}
    .nav{gap:10px}
    .nav .cta{font-size:13px;padding:9px 12px}
    .brand{font-size:16px}
    .scene h1{font-size:clamp(28px,8.6vw,38px);overflow-wrap:anywhere}
    .scene .sub,.scene .eyebrow{overflow-wrap:anywhere}
    .task{margin-left:0!important;width:100%;max-width:100%}
    .task span{white-space:normal}
    .tasks{width:100%;justify-items:stretch}
    .scene .acts .cta,.scene .acts .ghost{flex:1 1 auto;text-align:center}
    .scene-in{padding:48px 0 56px}
    .scene .veil{background:linear-gradient(180deg,color-mix(in srgb,var(--sky1) 84%,transparent) 0%,color-mix(in srgb,var(--sky1) 55%,transparent) 60%,transparent 100%)}
  }
</style>
</head>
<body>

<div id="gate" aria-hidden="true">
  <div class="box">
    <svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><path d="M8 44c10 0 10-24 24-24s14 24 24 24"/><path d="M20 52h24"/><path d="M32 8v6"/></svg>
    <p>opening the book</p>
  </div>
  <button class="skip" id="skip" type="button">skip</button>
</div>

<header>
  <div class="wrap nav">
    <a class="brand" href="#"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18c4 0 4-12 9-12s5 12 9 12"/></svg>Sangati</a>
    <nav class="links" aria-label="Sections">
      <a href="#how">How it works</a>
      <a href="#areas">Areas</a>
      <a href="#price">Pricing</a>
      <a href="/account">Sign in</a>
    </nav>
    <button class="toggle" id="theme" type="button" aria-label="Switch between light and dark">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/></svg>
    </button>
    <a class="cta" href="#price">Pick your areas</a>
  </div>
</header>

<section class="scene">
  <div class="art" aria-hidden="true">
    <svg viewBox="0 0 1440 700" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--sky1)"/><stop offset="62%" stop-color="var(--sky2)"/><stop offset="100%" stop-color="var(--sky3)"/>
        </linearGradient>
        <linearGradient id="fieldg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--field)"/><stop offset="100%" stop-color="var(--field2)"/>
        </linearGradient>
      </defs>
      <rect width="1440" height="700" fill="url(#sky)"/>
      <!-- stars, hand placed -->
      <g fill="#fdfbf4" opacity=".55">
        <circle cx="120" cy="70" r="1.6"/><circle cx="260" cy="40" r="1.2"/><circle cx="410" cy="96" r="1.4"/>
        <circle cx="640" cy="54" r="1.1"/><circle cx="880" cy="88" r="1.5"/><circle cx="1120" cy="46" r="1.2"/>
        <circle cx="1300" cy="100" r="1.4"/><circle cx="980" cy="30" r="1"/>
      </g>
      <!-- moon -->
      <circle cx="1130" cy="150" r="54" fill="#f6efd9" opacity=".92"/>
      <circle cx="1110" cy="138" r="10" fill="#e6dcc0" opacity=".5"/>
      <circle cx="1150" cy="170" r="7" fill="#e6dcc0" opacity=".45"/>
      <!-- far peaks -->
      <path d="M0 430 L180 300 L300 372 L430 250 L560 356 L700 268 L840 372 L980 286 L1120 372 L1260 300 L1440 400 L1440 700 L0 700 Z" fill="var(--hill5)" opacity=".55"/>
      <path d="M0 470 L150 360 L280 430 L420 330 L560 424 L720 340 L860 430 L1010 350 L1160 430 L1320 360 L1440 440 L1440 700 L0 700 Z" fill="var(--hill4)" opacity=".75"/>
      <path d="M0 520 L160 430 L320 500 L470 410 L620 496 L790 420 L950 500 L1110 430 L1270 500 L1440 430 L1440 700 L0 700 Z" fill="var(--hill3)"/>
      <path d="M0 570 L200 500 L380 560 L560 490 L760 560 L960 500 L1180 566 L1440 500 L1440 700 L0 700 Z" fill="var(--hill2)"/>
      <!-- the field -->
      <path d="M0 612 C240 588 420 636 700 612 C980 588 1180 640 1440 610 L1440 700 L0 700 Z" fill="url(#fieldg)"/>
      <!-- the book, the one warm light -->
      <g transform="translate(700 560)">
        <ellipse cx="0" cy="66" rx="150" ry="16" fill="#000" opacity=".22"/>
        <path d="M-96 40 L0 12 L96 40 L0 70 Z" fill="var(--lamp)" opacity=".16"/>
        <path d="M-96 40 L0 12 L96 40 L0 70 Z" fill="none" stroke="#fdfbf4" stroke-width="1.4" opacity=".85"/>
        <path d="M0 12 L0 70" stroke="#fdfbf4" stroke-width="1.2" opacity=".6"/>
        <path d="M-96 40 L-96 44 L0 74 L0 70 Z" fill="#e9dfc7" opacity=".9"/>
        <path d="M96 40 L96 44 L0 74 L0 70 Z" fill="#d9cdb2" opacity=".9"/>
        <g stroke="#fdfbf4" stroke-width="1" opacity=".5">
          <path d="M-78 40 L-14 60"/><path d="M-70 34 L-10 52"/><path d="M14 60 L78 40"/><path d="M10 52 L70 34"/>
        </g>
        <circle cx="0" cy="8" r="3.4" fill="var(--lamp)"/>
        <circle cx="0" cy="8" r="12" fill="var(--lamp)" opacity=".18"/>
      </g>
      <!-- grass tufts, hand drawn -->
      <g stroke="#7d7358" stroke-width="1.6" opacity=".55" fill="none">
        <path d="M120 660c4-14 6-20 10-26"/><path d="M132 662c2-12 6-18 12-22"/>
        <path d="M420 676c4-12 8-18 14-24"/><path d="M980 668c4-14 6-20 12-26"/>
        <path d="M1210 682c2-12 6-18 12-24"/><path d="M300 640c2-10 6-16 10-20"/>
      </g>
    </svg>
  </div>
  <div class="veil" aria-hidden="true"></div>
  <div class="wrap scene-in">
    <div>
      <p class="eyebrow">For one person's whole life</p>
      <h1>You are one person running a whole life.</h1>
      <p class="sub">It keeps your records, does the routine work, and asks before it sends or spends anything. You just have to say yes.</p>
      <p class="acts"><a class="cta" href="#price">Pick your areas</a><a class="ghost" href="#how">See how it works</a></p>
    </div>
    <div class="tasks" aria-label="Work happening in the book, illustrative">
      <div class="task"><span class="tick" aria-hidden="true">✓</span><span><b>invoices · unpaid</b> &nbsp;<span>7 invoices, ₹36,850</span></span></div>
      <div class="task"><span class="tick" aria-hidden="true">✓</span><span><b>statement · PDF</b> &nbsp;<span>one page, behind your key</span></span></div>
      <div class="task"><span class="tick" aria-hidden="true">!</span><span><b>approval · one act</b> &nbsp;<span>waiting for your yes</span></span></div>
    </div>
  </div>
</section>

<section class="band" id="how">
  <div class="wrap">
    <h2 class="reveal">It stops. You say yes once. Then that yes is spent.</h2>
    <p class="lead reveal">One approval covers one act. It is bound to the exact words and the exact number they go to, it is spent the first time it is used, and it expires if nobody uses it.</p>
    <div class="grid3">
      <div class="cell reveal"><span class="n">01</span><div><h3>Inside the book</h3><p>Reading records, updating them and making documents run without a question, and every one can be undone from the account page.</p><p class="meta">no approval needed</p></div></div>
      <div class="cell reveal"><span class="n">02</span><div><h3>At the edge</h3><p>A message to someone else, a call to another service with your key, or anything that moves money stops here.</p><p class="meta">one yes, one act</p></div></div>
      <div class="cell reveal"><span class="n">03</span><div><h3>After it is spent</h3><p>The same yes cannot be used twice, and an unused one expires ten minutes after it is asked.</p><p class="meta">bound to those words</p></div></div>
    </div>
  </div>
</section>

<script>
(function(){
  var gate = document.getElementById('gate');
  var done = false;
  function lift(){ if(done) return; done = true; gate.classList.add('done'); setTimeout(function(){ gate.remove(); }, 600); }
  var skip = document.getElementById('skip');
  if (skip) skip.addEventListener('click', lift);
  setTimeout(lift, 4200);
  var t = document.getElementById('theme');
  t.addEventListener('click', function(){
    var cur = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', cur === 'dark' ? 'light' : 'dark');
  });
  var io = new IntersectionObserver(function(es){
    es.forEach(function(e){ if(e.isIntersecting){ e.target.classList.add('in'); io.unobserve(e.target); } });
  }, { threshold: .18 });
  document.querySelectorAll('.reveal').forEach(function(el){ io.observe(el); });
})();
</script>
</body>
</html>
"""
pathlib.Path("public/next-scene.html").write_text(HTML)
print("written", len(HTML))
