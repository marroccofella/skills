import {checkLimit} from '../docs/momm/limit-demo.mjs';
export function overviewBody({esc,eyebrow,definition,version,s,snapshot,status,brandBadge}) {
  const chips = checkLimit(false).map(({value,expected,actual})=>{
    const ok=expected===actual;
    return `<span role="listitem" data-limit data-pass="${ok}">${ok?'✓':'✕'} ${value} · ${actual?'allow':'block'}</span>`;
  }).join('');
  const link = `releases/${esc(version)}.html`;
  const highlights = {'1.18.4':'Setup Center previews eligible CLI updates after installation, shows progress by provider and guides you through recovering saved reviewer settings.'};
  const stage=status?.stable?.version===version?'Released':status?.candidate?.version===version?'Under test':null;
  const updates = stage && Object.hasOwn(highlights,version) ?
    `<aside class="what-changed" aria-label="What changed in ${esc(version)}"><div><strong>${esc(version)} · ${stage}</strong><p>${esc(highlights[version])}</p></div><a href="${link}">Read the version notes →</a></aside>` : '';
  return `<section class="hero"><div>${eyebrow("MIXTURE OF MODEL MODALITY")}
    <a class="release-pill" href="${link}">${esc(version)} version notes ↗</a>
    <h1>Give your AI agent<br><span>a review team.</span></h1>
    <p class="lead">MOMM is an open-source Agent Skill. Your coding agent writes the change. Other models challenge it. Your agent tests their claims and records each decision in a private ledger.</p>
    <div class="actions"><a class="button primary" href="install.html">Install MOMM <span aria-hidden="true">→</span></a><a class="button" href="updates.html">Upgrade safely</a></div>
    <p class="micro share">Start with one signed-in reviewer. Selected providers receive your review input. <a href="reference.html#privacy">What gets shared?</a></p></div>
    <div class="lab" data-limit-demo>
      <div class="lab-head"><span><i aria-hidden="true"></i> Interactive example</span><span>Local only</span></div>
      <div class="lab-body">
        <p class="lab-note">Review a boundary check</p>
        <p class="lab-rule">Allow up to 100 requests, including 100.</p>
        <div class="lab-code"><code><span>const</span> allow = n =&gt; n <span data-operator>&lt;</span> <span class="literal">100</span>;</code></div>
        <div class="lab-tests" role="list" aria-label="Boundary checks">${chips}</div>
        <div class="lab-result"><strong data-score>2/3 passed</strong><span data-detail>The rule allows 100, but the code blocks it.</span></div>
        <div class="lab-bottom"><button type="button" hidden>Try the fix →</button><a href="evidence.html#real-review">See a real review ↗</a></div>
        <span class="lab-sr" role="status"></span>
      </div>
    </div></section>
    <div class="route-strip"><div><strong>Choose your reviewers</strong><small>CLI routes, not fixed model IDs.</small></div><div class="reviewers">${['codex','claude','antigravity','copilot','grok'].map(r=>brandBadge(r)).join('')}</div></div>
    <section class="quickstart" aria-labelledby="quick-heading">
      <div class="quick-top"><div>${eyebrow('FIRST REVIEW')}<h2 id="quick-heading">Start with a small change.</h2></div><a href="#walkthrough">Watch the walkthrough ↓</a></div>
      <div class="quick-grid">
        <article><span>01 / Setup</span><h3>Connect a reviewer</h3><p>Open Setup Center. Check installed tools and verify a login with a harmless sentence. Keep your project files out of setup.</p><a href="start.html">Get started →</a></article>
        <article><span>02 / Review</span><h3>Choose what to share</h3><p>Select a small diff or document and the reviewers allowed to see it. Your agent stays in control of edits.</p><a href="#architecture-library">Explore the workflow ↓</a></article>
        <article><span>03 / Evidence</span><h3>Check the decision</h3><p>Reproduce a finding before fixing it. Open your private ledger to see the test, the decision and the reason.</p><a href="replay.html">Replay two real defects →</a></article>
      </div>
      <div class="upgrade-row"><div><h3>Already using MOMM?</h3><p>Preview the signed update first. Keep your private ledger and permissions in place. Provider CLI updates are separate.</p></div><a href="https://github.com/marroccofella/skills/blob/main/momm/references/downloads.md">Verify a download ↗</a></div>
      ${updates}
    </section>
    <section class="principles"><article><span class="number">01</span><h2>One writer</h2><p>Your current agent, the governor, applies changes. Reviewer replies are treated as untrusted input.</p></article><article><span class="number">02</span><h2>Independent checks</h2><p>Inspect missed reviews, conflicting verdicts and claims that failed testing.</p></article><article><span class="number">03</span><h2>Private records</h2><p>Your team controls its ledger. The public example is a separate, sanitized export.</p></article></section>
    <section class="split-section"><div>${eyebrow("PROJECT EVIDENCE")}<h2>What did reviewers catch?</h2><p>A reviewer spotted a process supervisor bug. Another reported a critical issue that testing ruled out. Read both decisions and the evidence behind them.</p><a class="text-link" href="evidence.html#real-review">Inspect the accepted fix and rejected claim →</a></div><div class="proof-card"><span class="proof-label">PROJECT DEVELOPMENT SNAPSHOT · ${snapshot}</span><div class="stat-trio"><div><strong>${s.runs}</strong><span>recorded runs</span></div><div><strong>${s.stored_reports}</strong><span>stored reports</span></div><div><strong>${s.dispositions}</strong><span>decision records</span></div></div><p>These historical counts describe MOMM’s own development. They cannot measure reviewer accuracy or user adoption.</p><a href="evidence.html">Read the definitions and limitations →</a></div></section>
    <section class="boundary">${eyebrow("PRIVACY")}<h2>What leaves your machine?</h2><p>Selected providers receive the review input through their CLIs. Redaction can miss confidential material. Share only what you have permission to send.</p><p>The daily version check requests a public manifest and never downloads code. Disable it with <code>NO_UPDATE_CHECK=1</code> or <code>DO_NOT_TRACK=1</code>.</p><p>${esc(definition)}</p><a class="text-link" href="reference.html#privacy">Review the privacy controls →</a></section>
    <section class="cta"><div><h2>Ready for a second opinion?</h2><p>Choose the signed stable release in the install guide. Then try a small review.</p></div><a class="button primary" href="install.html">Install MOMM →</a></section>`;

}
