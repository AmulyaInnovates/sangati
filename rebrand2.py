import pathlib, re
p = pathlib.Path("public/index.html"); s = p.read_text()

# ---- inventory section before #connect, carrying the live totals
inv = '''  <section class="band2 tint" id="inventory">
    <p class="eyebrow">Look under the hood</p>
    <h2 class="h2">A lot of useful capability, organised simply.</h2>
    <p class="lead">Sangati's tools are grouped into areas so your AI can use the capabilities that matter to you. Every figure below is read from the live inventory.</p>
    <div class="proof2">
      <div class="cell"><p class="v">68</p><p class="k">tools · 311 actions</p></div>
      <div class="cell"><p class="v">7</p><p class="k">areas</p></div>
      <div class="cell"><p class="v">311</p><p class="k">actions in total</p></div>
      <div class="cell"><p class="v">7</p><p class="k">areas to choose from</p></div>
    </div>
    <ul class="bars" aria-label="Actions per area, counted from the build" style="margin-top:1.6rem">
      <li><span class="bn">Business</span><span class="bt"><span class="bf" style="width:73.2%"></span></span><span class="bv">52</span></li>
      <li><span class="bn">Finance</span><span class="bt"><span class="bf" style="width:78.9%"></span></span><span class="bv">56</span></li>
      <li><span class="bn">Time</span><span class="bt"><span class="bf" style="width:38.0%"></span></span><span class="bv">27</span></li>
      <li><span class="bn">Health</span><span class="bt"><span class="bf" style="width:53.5%"></span></span><span class="bv">38</span></li>
      <li><span class="bn">People</span><span class="bt"><span class="bf" style="width:47.9%"></span></span><span class="bv">34</span></li>
      <li><span class="bn">Everyday</span><span class="bt"><span class="bf" style="width:100.0%"></span></span><span class="bv">71</span></li>
      <li><span class="bn">Education</span><span class="bt"><span class="bf" style="width:46.5%"></span></span><span class="bv">33</span></li>
    </ul>
    <p style="margin-top:1.4rem"><button class="browseopen" id="browsebtn" type="button">Browse all 68 tools</button></p>
  </section>

'''
s = s.replace('  <section class="areas" id="connect">', inv + '  <section class="areas" id="connect">', 1)

# ---- pricing: brief copy
s = s.replace('<p class="label"><span class="lno">04</span>the seven areas</p>\n    <p class="askonce">Pick how much of your life it holds.</p>',
              '<p class="label">Simple, area-based pricing</p>\n    <p class="askonce">Start with what you need. Add more when you want.</p>\n    <p class="hint">Choose how many areas you want access to. The monthly price depends on the number of areas, not which ones you choose.</p>', 1)
s = s.replace('<p class="hint">Payment is not open yet. Nothing is charged here, no card details are taken, and the price above is the one approved for launch.</p>',
              '<p class="hint">Payment is not open yet. Nothing is charged here, no card details are taken, and the prices shown are the approved launch prices.</p>', 1)

# ---- connect + setup labels and copy
s = s.replace('<p class="label"><span class="lno">05</span>connect</p>\n    <p class="askonce">Your work is scattered. One URL holds it.</p>',
              '<p class="label">Work with the AI you already use</p>\n    <p class="askonce">Keep using your AI. Give it more to work with.</p>', 1)
s = s.replace('<p class="label"><span class="lno">06</span>set up in one URL</p>\n    <p class="askonce">Pick your client. Copy the line. Paste it.</p>',
              '<p class="label">Set up in one URL</p>\n    <p class="askonce">Pick your client. Copy the address. Paste it.</p>', 1)
s = s.replace('aria-describedby="connectwhy">Connect Sangati MCP</button>', 'aria-describedby="connectwhy">Copy connection address</button>', 1)
s = s.replace('>copies the address<', '>your Sangati account connector<', 1)

# ---- FAQ: the brief's thirteen
start = s.index('  <section class="faq" id="faq">')
end = s.index('  <section class="close">')
faq = '''  <section class="band2" id="faq">
    <p class="eyebrow">Good questions</p>
    <h2 class="h2">A few things worth knowing.</h2>
    <div class="faqlist">
    <details><summary>What exactly is Sangati?</summary><p>Sangati is a hosted service that gives your AI assistant access to your private records and useful tools. It helps your AI work with your information, create documents and prepare supported actions.</p></details>
    <details><summary>Do I need to stop using ChatGPT or Claude?</summary><p>No. Sangati is designed to work with the AI assistant you already use. It adds records and tools to that assistant through a compatible connection.</p></details>
    <details><summary>Does Sangati have its own chatbot?</summary><p>No. You continue the conversation in your connected AI client. Sangati provides the tools and records that the AI can use.</p></details>
    <details><summary>What is the Book?</summary><p>The Book is the private record space associated with your Sangati account. Your connected tools read and write information there, and documents can be created from those records.</p></details>
    <details><summary>Does every action need approval?</summary><p>No. Work inside your Book, such as reading records, updating them or creating documents, does not need an external approval. Actions that leave the Book require your explicit approval.</p></details>
    <details><summary>Can the AI send a message without asking?</summary><p>No. A message sent to another person requires your approval. The approval is tied to the exact message, recipient and tool, can be used once and expires after ten minutes.</p></details>
    <details><summary>Can one approval be reused?</summary><p>No. One approval covers one action. Once it is used, it cannot be used again. A changed message or recipient requires a new approval.</p></details>
    <details><summary>Can Sangati transfer money?</summary><p>No. Sangati is not a payment processor. It can prepare a payment link, but a person must open and use that link.</p></details>
    <details><summary>What happens to my records?</summary><p>Each account has its own private Book. Sangati uses hosted storage with account-level separation. Its product documentation describes encryption at rest and an account-visible activity record.</p></details>
    <details><summary>Which areas can I choose?</summary><p>Business, Finance, Time, Health, People, Everyday and Education. You can choose the areas that match your needs.</p></details>
    <details><summary>How much does it cost?</summary><p>Monthly pricing starts at ₹99 for one area and reaches ₹559 for all seven areas. The price depends on the number of areas selected.</p></details>
    <details><summary>Can I pay right now?</summary><p>Not yet. Payment is not open. The pricing selector is a preview and does not charge you or take card details.</p></details>
    <details><summary>Which AI clients can connect?</summary><p>The verified connection paths include the ChatGPT and Claude apps, Claude Code and REST clients using a key. Other client formats are documented separately and should not be treated as tested integrations.</p></details>
    </div>
  </section>

'''
s = s[:start] + faq + s[end:]

# ---- final CTA + footer
start = s.index('  <section class="close">')
end = s.index('\n</div>', start)
close = '''  <section class="band2 tint" id="start">
    <h2 class="h2">Let your AI do more of the work.</h2>
    <p class="lead">Give your AI the records, tools and context to help you get things done. You stay in control of what goes out.</p>
    <p class="acts" style="display:flex;gap:.7rem;margin-top:1.4rem;flex-wrap:wrap"><a class="btn btn-pri" href="#onechoice">Explore Sangati</a><a class="btn btn-sec" href="#how">See how it works</a></p>
  </section>

  <footer class="foot2">
    <div class="wrap">
      <div class="grid">
        <div>
          <p class="mark">Sangati</p>
          <p class="tag">A little more help. A lot more done.</p>
          <p class="lead" style="font-size:.9rem;margin-top:.7rem">A hosted AI-agent ecosystem that helps your AI work with your records, create useful outputs and prepare supported actions with your permission.</p>
        </div>
        <div><h4>Sections</h4><ul><li><a href="#how">How it works</a></li><li><a href="#what">What you can do</a></li><li><a href="#areas">Areas</a></li><li><a href="#price">Pricing</a></li><li><a href="#faq">FAQs</a></li></ul></div>
        <div><h4>Account</h4><ul><li><a href="/account">Sign in</a></li><li><a href="/account">Dashboard</a></li></ul></div>
        <div><h4>Technical</h4><ul><li><a href="#setup">Connection guide</a></li><li><a href="#connect">Account connector</a></li></ul></div>
      </div>
      <p class="legal">© Sangati. All rights reserved.</p>
    </div>
  </footer>
'''
s = s[:start] + close + s[end:]

# ---- the approval demonstration script
appr = '''<script>
// The approval demonstration: one act, one use, then refused. It changes nothing
// outside the page; it is here so the rule is shown rather than described.
(function () {
  var yes = document.getElementById('appryes');
  var no = document.getElementById('apprno');
  var msg = document.getElementById('apprmsg');
  if (!yes || !msg) return;
  var used = false;
  yes.addEventListener('click', function () {
    if (used) {
      msg.className = 'apprmsg no';
      msg.textContent = 'This approval has already been used. A new approval is required.';
      return;
    }
    used = true;
    msg.className = 'apprmsg ok';
    msg.textContent = 'Approved. This approval has been used.';
    yes.textContent = 'Approve again';
  });
  if (no) no.addEventListener('click', function () {
    msg.className = 'apprmsg no';
    msg.textContent = 'Declined. Nothing was sent, and the request cannot be used.';
  });
})();
</script>
</body>'''
s = s.replace('</body>', appr, 1)

p.write_text(s)
print("sections applied", len(s))
