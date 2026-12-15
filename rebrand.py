import re, pathlib

p = pathlib.Path("public/index.html")
s = p.read_text()

# ---------------------------------------------------------------- 1. new look
CSS = """
  /* ================= REBRAND LAYER (brand brief, Dec 2026) =================
     Warm ivory page, white cards, indigo as the action colour, coral for warmth,
     sage and soft blue as support. Manrope headings, Inter body, JetBrains Mono
     for technical labels. Nothing of the old paper-and-orange identity survives. */
  :root{
    --paper:#FAF9F6; --white:#FFFFFF; --lav:#F0F0F8; --blue:#E8EDFF;
    --ink:#202536; --mut:#687084; --acc:#5967D9; --acc-text:#4B57C4;
    --coral:#F28C78; --sage:#A9C7B3; --line:#E7E7EC; --ok:#31845F; --amber:#C58B3A;
    --r:16px; --r-sm:10px;
    --shadow:0 1px 2px rgba(32,37,54,.05), 0 10px 30px rgba(32,37,54,.07);
    --shadow-sm:0 1px 2px rgba(32,37,54,.05), 0 4px 12px rgba(32,37,54,.05);
    --sans:'Inter',ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;
    --display:'Manrope',var(--sans);
    --mono:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;
    --t-micro:.75rem; --t-label:.78rem; --t-section:.82rem; --t-code:.8rem;
    --t-fine:.86rem; --t-small:.95rem; --t-body:1rem; --t-lead:1.1rem;
    --t-name:1.2rem; --t-line:1.35rem;
  }
  html{scroll-behavior:smooth}
  body{background:var(--paper);color:var(--ink);font-family:var(--sans);font-size:var(--t-body);line-height:1.6;
       -webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
  .grain,.halftone,.seqbar,#boot{display:none!important}
  h1,h2,h3,.askonce,.pick,.v,.amt{font-family:var(--display);letter-spacing:-.022em}
  a{color:var(--acc-text)}
  .wrap{max-width:min(94vw,74rem);margin:0 auto;padding:0 1.5rem}
  /* header */
  .top{position:sticky;top:0;z-index:60;background:rgba(250,249,246,.86);backdrop-filter:saturate(140%) blur(10px);
       border-bottom:1px solid var(--line);padding:.9rem 0;display:flex;align-items:center;gap:1.4rem}
  .top .logo{display:flex;align-items:center;gap:.55rem;color:var(--ink);text-decoration:none;font-family:var(--display);
             font-weight:800;font-size:1.2rem;letter-spacing:-.03em}
  .top .logo svg{width:26px;height:26px;color:var(--acc)}
  .nav{display:flex;gap:1.35rem;margin-left:auto}
  .nav a{color:var(--mut);text-decoration:none;font-size:.93rem;font-weight:500}
  .nav a:hover{color:var(--ink)}
  .auth{display:flex;align-items:center;gap:.6rem}
  .authbtn{font:inherit;font-size:.9rem;font-weight:600;color:var(--ink);text-decoration:none;background:var(--white);
           border:1px solid var(--line);border-radius:999px;padding:.5rem .95rem;box-shadow:var(--shadow-sm)}
  .authbtn:hover{border-color:#d6d7e2}
  .authbtn.pri{background:var(--acc);color:#fff;border-color:var(--acc)}
  .btn{display:inline-flex;align-items:center;gap:.5rem;font:600 .98rem/1 var(--sans);border-radius:999px;
       padding:.85rem 1.3rem;text-decoration:none;border:1px solid transparent;cursor:pointer}
  .btn-pri{background:var(--acc);color:#fff}
  .btn-pri:hover{background:#4b57c4}
  .btn-sec{background:var(--white);color:var(--ink);border-color:var(--line);box-shadow:var(--shadow-sm)}
  .btn-sec:hover{border-color:#d6d7e2}
  /* hero */
  .hero2{padding:3.6rem 0 2.4rem}
  .eyebrow{font-family:var(--mono);font-size:.74rem;letter-spacing:.16em;text-transform:uppercase;color:var(--acc);margin:0 0 1rem}
  .hero2 h1{margin:0;font-size:clamp(2.5rem,5.4vw,4.4rem);line-height:1.02;font-weight:800}
  .hero2 .sub{margin:1.1rem 0 0;font-size:clamp(1.1rem,1.7vw,1.35rem);color:var(--ink);max-width:34rem;font-weight:600;letter-spacing:-.01em}
  .hero2 .body{margin:.9rem 0 0;color:var(--mut);max-width:34rem;font-size:1.02rem}
  .hero2 .acts{display:flex;gap:.7rem;margin:1.6rem 0 0;flex-wrap:wrap}
  .hero2 .note{margin:1rem 0 0;font-size:.82rem;color:var(--mut)}
  .hero-grid2{display:grid;grid-template-columns:1fr;gap:2.4rem;align-items:center}
  /* the product picture: a composed mock, clearly illustrative */
  .pv{background:var(--white);border:1px solid var(--line);border-radius:22px;padding:1rem;box-shadow:var(--shadow)}
  .pv-head{display:flex;align-items:center;gap:.5rem;padding:.35rem .4rem .8rem;border-bottom:1px solid var(--line);
           font-family:var(--mono);font-size:.7rem;letter-spacing:.1em;text-transform:uppercase;color:var(--mut)}
  .pv-dot{width:.5rem;height:.5rem;border-radius:50%;background:var(--sage)}
  .pv-ask{margin:.85rem 0 0;background:var(--lav);border-radius:14px;padding:.8rem .9rem;font-size:.92rem;color:var(--ink)}
  .pv-tool{margin:.7rem 0 0;border:1px dashed #d9dae6;border-radius:12px;padding:.6rem .8rem;font-family:var(--mono);
           font-size:.72rem;color:var(--mut);display:flex;justify-content:space-between;gap:.6rem}
  .pv-tool b{color:var(--acc-text);font-weight:600}
  .pv-doc{margin:.7rem 0 0;border:1px solid var(--line);border-radius:14px;padding:.8rem .9rem;background:var(--white)}
  .pv-doc .t{font-family:var(--display);font-weight:700;font-size:.95rem;margin:0}
  .pv-doc .r{display:flex;justify-content:space-between;font-family:var(--mono);font-size:.7rem;color:var(--mut);margin-top:.45rem}
  .pv-appr{margin:.7rem 0 0;border:1px solid #f6d3ca;background:#FFF6F3;border-radius:14px;padding:.75rem .9rem}
  .pv-appr .k{font-family:var(--mono);font-size:.66rem;letter-spacing:.12em;text-transform:uppercase;color:#B4533C}
  .pv-appr .m{font-size:.86rem;margin:.3rem 0 .6rem}
  .pv-appr .b{display:flex;gap:.5rem}
  .pv-appr .b span{font-size:.78rem;font-weight:600;border-radius:999px;padding:.35rem .8rem;background:var(--acc);color:#fff}
  .pv-appr .b span+span{background:var(--white);color:var(--mut);border:1px solid var(--line)}
  /* section rhythm */
  section.band2{padding:4.2rem 0;border-top:1px solid var(--line)}
  section.band2.tint{background:var(--white)}
  .h2{margin:0 0 .8rem;font-size:clamp(1.7rem,3.1vw,2.5rem);line-height:1.1;font-weight:800}
  .lead{margin:0;color:var(--mut);max-width:44rem;font-size:1.03rem}
  .cards{display:grid;grid-template-columns:1fr;gap:1rem;margin:2rem 0 0}
  .card{background:var(--white);border:1px solid var(--line);border-radius:var(--r);padding:1.35rem;box-shadow:var(--shadow-sm)}
  .card h3{margin:0 0 .45rem;font-size:1.05rem;font-weight:700}
  .card p{margin:0;color:var(--mut);font-size:.94rem}
  .card .ic{width:2.2rem;height:2.2rem;border-radius:10px;background:var(--blue);color:var(--acc);display:grid;place-items:center;
            font-family:var(--mono);font-size:.8rem;font-weight:600;margin-bottom:.85rem}
  .three{display:grid;grid-template-columns:1fr;gap:1rem;margin:2rem 0 0}
  .three .card .n{font-family:var(--mono);font-size:.72rem;color:var(--acc);letter-spacing:.1em}
  .closing{margin:1.6rem 0 0;font-size:1.05rem;font-weight:600;color:var(--ink)}
  /* how it works */
  .flow2{display:grid;grid-template-columns:1fr;gap:.6rem;margin:2rem 0 0;align-items:center}
  .flow2 .node{background:var(--white);border:1px solid var(--line);border-radius:14px;padding:.9rem 1rem;box-shadow:var(--shadow-sm)}
  .flow2 .node .k{font-family:var(--mono);font-size:.68rem;letter-spacing:.12em;text-transform:uppercase;color:var(--mut)}
  .flow2 .node .v{font-weight:700;margin:.2rem 0 0;font-family:var(--display)}
  .flow2 .arw{justify-self:center;color:var(--acc);font-size:1.1rem;line-height:1}
  .flow2 .mid{background:var(--ink);border-color:var(--ink);color:#fff}
  .flow2 .mid .k{color:#b9bfd0}
  /* examples */
  .ex{display:grid;grid-template-columns:1fr;gap:1rem;margin:2rem 0 0}
  .ex .card .who{font-family:var(--mono);font-size:.7rem;letter-spacing:.12em;text-transform:uppercase;color:var(--acc)}
  .ex .card .q{margin:.6rem 0 0;font-size:.94rem;color:var(--ink);font-style:italic}
  .ex .card .ar{margin:.8rem 0 0;font-family:var(--mono);font-size:.7rem;color:var(--mut)}
  /* outputs */
  .gal{display:grid;grid-template-columns:1fr;gap:1rem;margin:2rem 0 0}
  .gal figure{margin:0;background:var(--white);border:1px solid var(--line);border-radius:var(--r);overflow:hidden;box-shadow:var(--shadow-sm)}
  .gal img{display:block;width:100%;height:auto}
  .gal figcaption{padding:.7rem .9rem;font-family:var(--mono);font-size:.7rem;color:var(--mut);border-top:1px solid var(--line);
                  display:flex;justify-content:space-between;gap:.5rem}
  .doctypes{display:flex;flex-wrap:wrap;gap:.45rem;margin:1.4rem 0 0;padding:0;list-style:none}
  .doctypes li{font-family:var(--mono);font-size:.72rem;color:var(--ink);background:var(--lav);border-radius:999px;padding:.35rem .7rem}
  /* approval */
  .panels{display:grid;grid-template-columns:1fr;gap:1rem;margin:2rem 0 0}
  .panel{border-radius:var(--r);padding:1.35rem;border:1px solid var(--line);background:var(--white)}
  .panel.in{border-color:#cfe3d6;background:#F5FAF7}
  .panel.out{border-color:#f6d3ca;background:#FFF6F3}
  .panel h3{margin:0;font-size:1.02rem}
  .panel ul{margin:.8rem 0 0;padding-left:1.1rem;color:var(--mut);font-size:.92rem}
  .panel ul li{margin:.25rem 0}
  .panel .fine{margin:.9rem 0 0;font-size:.85rem;color:var(--mut)}
  .appr{display:grid;grid-template-columns:1fr;gap:1rem;margin:1.6rem 0 0}
  .apprcard{background:var(--white);border:1px solid var(--line);border-radius:var(--r);box-shadow:var(--shadow);padding:1.3rem}
  .apprcard .k{font-family:var(--mono);font-size:.68rem;letter-spacing:.14em;text-transform:uppercase;color:var(--acc)}
  .apprcard dl{display:grid;grid-template-columns:auto 1fr;gap:.4rem 1rem;margin:.9rem 0 0;font-size:.9rem}
  .apprcard dt{font-family:var(--mono);font-size:.7rem;letter-spacing:.1em;text-transform:uppercase;color:var(--mut)}
  .apprcard dd{margin:0}
  .apprbtns{display:flex;gap:.6rem;margin:1.1rem 0 0;flex-wrap:wrap}
  .apprmsg{margin:.9rem 0 0;font-size:.9rem;font-weight:600}
  .apprmsg.ok{color:var(--ok)} .apprmsg.no{color:#B4533C}
  .apprnote{margin:.4rem 0 0;font-size:.85rem;color:var(--mut)}
  /* seven areas */
  .areas7{display:grid;grid-template-columns:1fr;gap:1rem;margin:2rem 0 0}
  .areas7 .a{background:var(--white);border:1px solid var(--line);border-radius:var(--r);padding:1.2rem;box-shadow:var(--shadow-sm)}
  .areas7 .a .name{display:block;font-family:var(--display);font-weight:700;font-size:1.08rem}
  .areas7 .a .docs{display:block;margin:.35rem 0 0;color:var(--mut);font-size:.9rem}
  .areas7 .a .count{display:block;margin:.7rem 0 0;font-family:var(--mono);font-size:.74rem;color:var(--acc)}
  .areas7 .a .count .c2{display:block}
  @media (min-width:48rem){ .areas7 .a .count .c2{display:inline} .areas7 .a .count .c2::before{content:" · "} }
  /* inventory */
  .proof2{display:grid;grid-template-columns:1fr 1fr;gap:1px;background:var(--line);border:1px solid var(--line);
          border-radius:var(--r);overflow:hidden;margin:1.6rem 0 0}
  .proof2 .cell{background:var(--white);padding:1.1rem 1.2rem}
  .proof2 .v{margin:0;font-size:1.9rem;font-weight:800;letter-spacing:-.03em}
  .proof2 .k{margin:.2rem 0 0;font-family:var(--mono);font-size:.7rem;letter-spacing:.1em;text-transform:uppercase;color:var(--mut)}
  /* footer */
  .foot2{border-top:1px solid var(--line);background:var(--white);padding:2.6rem 0 2rem;margin-top:2rem}
  .foot2 .grid{display:grid;grid-template-columns:1fr;gap:1.6rem}
  .foot2 .mark{font-family:var(--display);font-weight:800;font-size:1.25rem}
  .foot2 .tag{color:var(--mut);margin:.4rem 0 0;font-size:.92rem}
  .foot2 h4{margin:0 0 .5rem;font-size:.76rem;font-family:var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--mut)}
  .foot2 ul{list-style:none;margin:0;padding:0}
  .foot2 li{margin:.3rem 0}
  .foot2 a{color:var(--ink);text-decoration:none;font-size:.92rem}
  .foot2 a:hover{color:var(--acc-text)}
  .foot2 .legal{margin:2rem 0 0;padding-top:1rem;border-top:1px solid var(--line);font-size:.8rem;color:var(--mut)}
  /* the kept components, restyled to the new system */
  .label{font-family:var(--mono);font-size:.72rem;letter-spacing:.16em;text-transform:uppercase;color:var(--acc)}
  .label .lno{color:var(--mut);margin-right:.8em;font-weight:600}
  .askonce{font-size:clamp(1.5rem,2.7vw,2.1rem);line-height:1.15;font-weight:800;margin:0 0 .7rem}
  .hint{color:var(--mut);font-size:.97rem;max-width:46rem}
  .rows li{background:var(--white);border-color:var(--line)}
  .rows .name{font-family:var(--display)}
  .rows .count{color:var(--acc)}
  .slider input[type=range]{accent-color:var(--acc)}
  .pick{font-weight:800}
  .pick-meta,.cstate{color:var(--mut)}
  .cta,.pay,.browseopen{background:var(--acc);color:#fff;border:0;border-radius:999px;padding:.8rem 1.2rem;font:600 .95rem var(--sans);cursor:pointer}
  .browseopen{background:var(--white);color:var(--ink);border:1px solid var(--line);box-shadow:var(--shadow-sm)}
  .cpb{border-radius:999px;border:1px solid var(--line);background:var(--white);color:var(--mut);font:500 .86rem var(--sans);padding:.5rem .9rem}
  .cpb.is-on{background:var(--acc);border-color:var(--acc);color:#fff}
  .urlbox,.ccode{border-radius:var(--r-sm);border:1px solid var(--line);background:var(--lav)}
  .paybox{border-radius:var(--r);border:1px solid var(--line);border-left:6px solid var(--coral);background:var(--white)}
  .bpanel-in{border-radius:20px}
  .faqlist details{background:var(--white);border:1px solid var(--line);border-radius:var(--r-sm);padding:.2rem 1rem;margin:.6rem 0}
  .faqlist summary{cursor:pointer;font-weight:600;padding:.85rem 0}
  .faqlist details p{color:var(--mut);margin:0 0 .9rem}
  @media (min-width:48rem){
    .hero-grid2{grid-template-columns:1.02fr .98fr;gap:3.2rem}
    .cards{grid-template-columns:repeat(3,1fr)}
    .three{grid-template-columns:repeat(3,1fr)}
    .flow2{grid-template-columns:1fr auto 1fr auto 1fr}
    .flow2 .arw{transform:rotate(-90deg)}
    .ex{grid-template-columns:repeat(2,1fr)}
    .gal{grid-template-columns:1fr 1fr}
    .panels{grid-template-columns:1fr 1fr}
    .appr{grid-template-columns:1.1fr .9fr}
    .areas7{grid-template-columns:repeat(3,1fr)}
    .proof2{grid-template-columns:repeat(4,1fr)}
    .foot2 .grid{grid-template-columns:1.4fr 1fr 1fr 1fr}
    .nav{display:flex}
  }
  @media (max-width:47.99rem){
    .nav{display:none}
    .hero2{padding:2.2rem 0 1.6rem}
    .top{gap:.6rem}
  }
</style>"""
s = s.replace("</style>", CSS, 1)

# ---------------------------------------------------------------- 2. header + hero
start = s.index('  <header class="top">')
end = s.index('  <section class="areas" id="gate">')
new_top = '''  <header class="top">
    <a class="logo" href="/" aria-label="Sangati, home"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 16.5c3.2 0 3.2-9 6.4-9s3.2 9 6.4 9"/><circle cx="18.6" cy="7.4" r="2"/></svg>Sangati</a>
    <nav class="nav" aria-label="Sections">
      <a href="#how">How it works</a>
      <a href="#what">What you can do</a>
      <a href="#areas">Areas</a>
      <a href="#price">Pricing</a>
      <a href="#faq">FAQs</a>
    </nav>
    <div class="auth" id="auth"><a class="authbtn" href="/account">Sign in</a></div>
    <a class="btn btn-pri" href="#onechoice">Get started</a>
  </header>

  <section class="hero2">
    <div class="hero-grid2">
      <div>
        <p class="eyebrow">A more capable AI starts here</p>
        <h1>Make your AI more capable.</h1>
        <p class="sub">Don't manage everything alone. Give your AI the tools to help you get things done.</p>
        <p class="body">Sangati connects to the AI assistant you already use and gives it access to your records, useful tools and the ability to do real work, with your permission.</p>
        <p class="acts"><a class="btn btn-pri" href="#what">See what Sangati can do</a><a class="btn btn-sec" href="#how">How it works</a></p>
        <p class="note">Works with AI assistants that support MCP.</p>
      </div>
      <div class="pv" aria-label="An illustrative view of an assistant working with Sangati: a question, the records it read, the statement it prepared, and the approval it stopped for">
        <p class="pv-head"><span class="pv-dot" aria-hidden="true"></span>Illustrative example, not a live session</p>
        <p class="pv-ask">Which customers still have unpaid invoices?</p>
        <p class="pv-tool"><span>invoices · <b>unpaid</b></span><span>business</span></p>
        <div class="pv-doc">
          <p class="t">Outstanding statement</p>
          <p class="r"><span>7 invoices</span><span>₹36,850.00</span></p>
          <p class="r"><span>Sharma General Store</span><span>PDF</span></p>
        </div>
        <div class="pv-appr">
          <p class="k">Approval needed</p>
          <p class="m">Send the reminder to +91 90000 00011</p>
          <p class="b"><span>Approve once</span><span>Decline</span></p>
        </div>
      </div>
    </div>
  </section>

  <section class="band2" id="about">
    <p class="eyebrow">So, what is Sangati?</p>
    <h2 class="h2">Your AI can do more when it knows more.</h2>
    <p class="lead">Your AI assistant can answer questions. But to help with your actual work, it needs access to the information you rely on. Sangati gives your AI a private place to work with your records and a set of tools to turn that information into useful results.</p>
    <div class="three">
      <div class="card"><p class="n">01</p><h3>Your information</h3><p>Keep your important records together in one private place.</p></div>
      <div class="card"><p class="n">02</p><h3>Your AI assistant</h3><p>Connect the AI you already use so it can work with your information.</p></div>
      <div class="card"><p class="n">03</p><h3>Useful work</h3><p>Create documents, organise records, prepare tasks and handle supported actions.</p></div>
    </div>
    <p class="closing">Less time coordinating everything. More time getting things done.</p>
  </section>

  <section class="band2 tint" id="what">
    <p class="eyebrow">From information to action</p>
    <h2 class="h2">More than answers. Actual work.</h2>
    <p class="lead">Instead of simply telling you what needs to be done, your AI can use Sangati to work with your records and prepare useful results.</p>
    <div class="cards">
      <div class="card"><span class="ic" aria-hidden="true">01</span><h3>Understand your records</h3><p>Ask what is due, what is unpaid, what is missing or what needs your attention. Get answers from your own stored information.</p></div>
      <div class="card"><span class="ic" aria-hidden="true">02</span><h3>Create useful documents</h3><p>Turn your records into invoices, quotations, statements, reports, plans and other supported files.</p></div>
      <div class="card"><span class="ic" aria-hidden="true">03</span><h3>Stay organised</h3><p>Keep track of tasks, important dates, renewals, follow-ups and everyday responsibilities.</p></div>
      <div class="card"><span class="ic" aria-hidden="true">04</span><h3>Manage your finances</h3><p>Work with bills, spending records, cash flow, receivables, loans and savings information.</p></div>
      <div class="card"><span class="ic" aria-hidden="true">05</span><h3>Keep information together</h3><p>Bring business, personal, educational and everyday records into one connected record system.</p></div>
      <div class="card"><span class="ic" aria-hidden="true">06</span><h3>Prepare actions</h3><p>Draft messages, prepare forms and organise supported tasks. Actions that leave your private record system require your approval.</p></div>
    </div>
  </section>

  <section class="band2" id="how">
    <p class="eyebrow">Simple by design</p>
    <h2 class="h2">Three steps. A more useful AI.</h2>
    <div class="flow2">
      <div class="node"><p class="k">Step 1</p><p class="v">Connect</p><p class="lead" style="font-size:.9rem">Connect Sangati to the AI assistant you already use.</p></div>
      <p class="arw" aria-hidden="true">→</p>
      <div class="node mid"><p class="k">Sangati</p><p class="v">Your private Book</p><p class="lead" style="font-size:.9rem;color:#c9cede">Your AI works with the information and records stored there.</p></div>
      <p class="arw" aria-hidden="true">→</p>
      <div class="node"><p class="k">Step 3</p><p class="v">Get things done</p><p class="lead" style="font-size:.9rem">Ask for what you need. Your AI prepares useful results and supported actions.</p></div>
    </div>
    <p class="closing">You stay in control. Anything that needs to leave your private record system stops for your approval.</p>
  </section>

  <section class="band2 tint" id="examples">
    <p class="eyebrow">Made for real life</p>
    <h2 class="h2">One system. Different kinds of work.</h2>
    <p class="lead">Sangati is not limited to one kind of person or one kind of responsibility.</p>
    <div class="ex">
      <div class="card"><p class="who">For students</p><h3>Study, with the papers you already have</h3><p>Keep syllabi, past papers, marks and examination dates together. Ask your AI to find relevant material and prepare a revision plan.</p><p class="q">"Find the topics I struggled with and prepare a revision plan for my next exam."</p><p class="ar">Education · Time</p></div>
      <div class="card"><p class="who">For freelancers</p><h3>Invoices and reminders, without the chasing</h3><p>Keep invoices, customer details and financial records organised. Find unpaid invoices and prepare reminders.</p><p class="q">"Show me which invoices are overdue and draft a reminder for each client."</p><p class="ar">Business · Finance</p></div>
      <div class="card"><p class="who">For families</p><h3>Appointments, medicines, renewals</h3><p>Keep important records, appointments, medicines and household information organised.</p><p class="q">"Show me the next appointments and which household renewals are coming up."</p><p class="ar">Health · Everyday</p></div>
      <div class="card"><p class="who">For shopkeepers</p><h3>Dues, stock and the month's statement</h3><p>Work with invoices, customer records, stock, suppliers and financial information.</p><p class="q">"Show me what customers still owe and prepare a statement for the month."</p><p class="ar">Business · Finance</p></div>
    </div>
  </section>

  <section class="band2" id="outputs">
    <p class="eyebrow">Not just text</p>
    <h2 class="h2">Your AI can create things you can actually use.</h2>
    <p class="lead">Sangati's tools can turn information in your records into useful files and documents, not just another paragraph in a chat.</p>
    <div class="gal">
      <figure><img src="/proof-statement.png" width="745" height="470" alt="An illustrative outstanding statement: header, seven invoice rows with due dates and amounts, and a total due." loading="lazy"><figcaption><span>Statement · PDF</span><span>illustrative sample</span></figcaption></figure>
      <figure><img src="/proof-deck.png" width="960" height="540" alt="An illustrative review deck slide: the Sangati mark, the shop name and the month in review." loading="lazy"><figcaption><span>Review deck · PPTX</span><span>illustrative sample</span></figcaption></figure>
    </div>
    <ul class="doctypes">
      <li>Invoice</li><li>Quotation</li><li>Receipt</li><li>Statement</li><li>Monthly review</li><li>Week plan</li><li>Medicine sheet</li><li>Claim pack</li><li>Academic report</li><li>Revision plan</li>
    </ul>
    <p class="lead" style="margin-top:1.2rem;font-size:.9rem">Documents are generated from the information stored in your Book and remain accessible through your account. The samples above are illustrative demo data, not a real customer.</p>
  </section>

'''
s = s[:start] + new_top + s[end:]

# ---------------------------------------------------------------- 3. approval band replaces the old "the yes"
start = s.index('  <section class="areas" id="gate">')
end = s.index('  <section class="areas" id="files">')
approval = '''  <section class="band2 tint" id="approval">
    <p class="eyebrow">Your information. Your decision.</p>
    <h2 class="h2">Your AI can prepare the work. You decide what goes out.</h2>
    <p class="lead">Sangati lets your AI work with your records, create files and prepare tasks. But when something needs to leave your private record system, it stops and asks you first.</p>
    <div class="panels">
      <div class="panel in">
        <h3>Can happen without asking</h3>
        <ul>
          <li>Reading your stored records.</li>
          <li>Organising information.</li>
          <li>Updating records.</li>
          <li>Creating documents.</li>
          <li>Preparing drafts.</li>
        </ul>
        <p class="fine">These operations are recorded and can be undone from your account page.</p>
      </div>
      <div class="panel out">
        <h3>Needs your approval</h3>
        <ul>
          <li>Sending a message to someone.</li>
          <li>Calling an outside service with your key.</li>
          <li>Any supported action involving movement of money.</li>
        </ul>
        <p class="fine">You approve the specific action before it happens.</p>
      </div>
    </div>
    <div class="appr">
      <div class="apprcard">
        <p class="k">Approval request</p>
        <dl>
          <dt>Action</dt><dd>Send WhatsApp message</dd>
          <dt>Recipient</dt><dd>+91 90000 00011</dd>
          <dt>Message</dt><dd>Your invoice is ready. Please review the attached statement.</dd>
          <dt>Permission</dt><dd>One action only</dd>
          <dt>Expiry</dt><dd>10 minutes</dd>
        </dl>
        <div class="apprbtns">
          <button class="btn btn-pri" id="appryes" type="button">Approve once</button>
          <button class="btn btn-sec" id="apprno" type="button">Decline</button>
        </div>
        <p class="apprmsg" id="apprmsg" role="status" aria-live="polite"></p>
        <p class="apprnote">This is an illustrative approval. Nothing is sent.</p>
      </div>
      <div class="card">
        <h3>One approval, one act</h3>
        <p>An approval is tied to the exact words, the exact recipient and the exact tool. It can be used once and it expires after ten minutes. Changing the words requires a new approval.</p>
        <p class="fine" style="margin-top:.8rem">Try it: approve once, then approve again.</p>
      </div>
    </div>
    <p class="closing">You stay in control, without having to do every little thing yourself.</p>
  </section>

'''
s = s[:start] + approval + s[end:]

# ---------------------------------------------------------------- 4. seven areas replace the old 02/03 bands
start = s.index('  <section class="areas" id="files">')
end = s.index('  <section class="areas" id="price">')
areas = '''  <section class="band2" id="areas">
    <p class="eyebrow">One connected system</p>
    <h2 class="h2">Different parts of your life. One place to work with them.</h2>
    <p class="lead">Choose the areas you need. Your AI gets access to the tools included in those areas.</p>
    <div class="areas7">
      <div class="a"><span class="name">Business</span><span class="docs">Invoices, customers, enquiries, stock, suppliers and business documents.</span><span class="count"><span class="c1">8 tools</span><span class="c2">52 actions</span></span></div>
      <div class="a"><span class="name">Finance</span><span class="docs">Bills, spending, cash flow, GST records, receivables, loans and savings.</span><span class="count"><span class="c1">12 tools</span><span class="c2">56 actions</span></span></div>
      <div class="a"><span class="name">Time</span><span class="docs">Calendar, tasks, weekly plans, focus blocks and meeting preparation.</span><span class="count"><span class="c1">8 tools</span><span class="c2">27 actions</span></span></div>
      <div class="a"><span class="name">Health</span><span class="docs">Appointments, records, medicines, symptoms, vaccines and claims.</span><span class="count"><span class="c1">10 tools</span><span class="c2">38 actions</span></span></div>
      <div class="a"><span class="name">People</span><span class="docs">Contacts, birthdays, messages, relationships and promises.</span><span class="count"><span class="c1">9 tools</span><span class="c2">34 actions</span></span></div>
      <div class="a"><span class="name">Everyday</span><span class="docs">Household bills, documents, renewals, subscriptions, parcels and everyday tasks.</span><span class="count"><span class="c1">16 tools</span><span class="c2">71 actions</span></span></div>
      <div class="a"><span class="name">Education</span><span class="docs">Syllabi, past papers, marks, reports, examinations and revision plans.</span><span class="count"><span class="c1">5 tools</span><span class="c2">33 actions</span></span></div>
    </div>
    <p style="margin-top:1.6rem"><a class="btn btn-sec" href="#inventory">Explore all the tools</a></p>
  </section>

'''
s = s[:start] + areas + s[end:]

p.write_text(s)
print("rebrand layer applied", len(s))
