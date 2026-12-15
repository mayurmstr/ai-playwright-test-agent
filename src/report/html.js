/** Self-contained HTML dashboard (no external assets). */
const esc = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
const ms = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${n}ms`);

/** Expected / actual / diff thumbnails for a visual step (only what exists). */
function visualBlock(v) {
  if (!v) return '';
  const img = (label, src) => (src ? `<figure><figcaption>${label}</figcaption><a href="${esc(src)}" target="_blank"><img class="shot" src="${esc(src)}" loading="lazy" alt="${label}"></a></figure>` : '');
  const status = v.status === 'mismatch' ? 'fail' : v.status === 'compared' ? 'pass' : 'new';
  const pct = v.ratio != null ? ` · ${(v.ratio * 100).toFixed(3)}% of pixels differ (limit ${(v.threshold * 100).toFixed(3)}%)` : '';
  const file = v.baseline ? ` · ${String(v.baseline).split(/[\\/]/).pop()}` : '';
  return `<div class="visual"><span class="badge visual-${status}">${esc(v.status)}</span><span class="muted small">${esc(pct)}${esc(file)}</span>
    <div class="shots">${img('Expected', v.expected)}${img('Actual', v.actual)}${img('Diff', v.diff)}</div></div>`;
}

/** Violations table for an accessibility step; full data is in results.json. */
function a11yBlock(a) {
  if (!a || !a.violations?.length) return '';
  const rows = a.violations.map((v) => `<li><span class="badge impact-${esc(v.impact)}">${esc(v.impact)}</span><a href="${esc(v.helpUrl)}" target="_blank"><code>${esc(v.id)}</code></a> · ${esc(v.help)} <span class="muted">(${v.nodes.length} node${v.nodes.length === 1 ? '' : 's'})</span></li>`).join('');
  return `<details class="a11y"><summary class="small">${a.violations.length} accessibility violation(s): ${a.failing} failing, ${a.ignored} below the ${esc(a.level)} level</summary><ul>${rows}</ul></details>`;
}

/** Status and truncated body of an API step. */
function apiBlock(r) {
  if (!r) return '';
  return `<details class="api"><summary class="small"><code>${esc(r.method)} ${esc(r.url)}</code> → <b>${esc(r.status)}</b></summary><pre class="body">${esc(r.body)}</pre></details>`;
}

export function toHtml(run, summary) {
  const { tests, steps, ai } = summary;
  const passRate = tests.total ? Math.round((tests.passed / tests.total) * 100) : 0;
  const card = (label, value, cls = '') => `<div class="card ${cls}"><div class="value">${value}</div><div class="label">${label}</div></div>`;
  const badge = (s) => (s ? `<span class="badge ${esc(s)}">${s === 'ai' ? 'AI' : esc(s)}</span>` : '');

  const testRows = run.results.map((t, i) => {
    const stepRows = t.steps.map((s) => `
      <tr class="${s.status}">
        <td>${s.index}</td>
        <td>${s.setup ? '<span class="muted">setup · </span>' : ''}${esc(s.text)}
          ${s.error ? `<pre class="error">${esc(s.error)}</pre>` : ''}
          ${s.reasoning ? `<div class="muted small">AI: ${esc(s.reasoning)}</div>` : ''}
          ${s.note && !s.api && !s.visual && !s.a11y ? `<div class="muted small">${esc(s.note)}</div>` : ''}
          ${s.stored ? `<div class="muted small">stored ${esc(JSON.stringify(s.stored))}</div>` : ''}
          ${apiBlock(s.api)}${visualBlock(s.visual)}${a11yBlock(s.a11y)}
          ${s.screenshot ? `<a href="${esc(s.screenshot)}" target="_blank"><img class="shot" src="${esc(s.screenshot)}" loading="lazy" alt="screenshot"></a>` : ''}</td>
        <td><code>${esc(s.type || '')}</code></td>
        <td>${badge(s.source)}${s.healed ? '<span class="badge healed">healed</span>' : ''}</td>
        <td><code class="loc">${esc(s.locator || '')}</code>${s.healedFrom ? `<div class="muted small">was ${esc(s.healedFrom)}</div>` : ''}</td>
        <td>${s.durationMs != null ? ms(s.durationMs) : ''}</td>
        <td class="status">${s.status}</td>
      </tr>`).join('');
    return `
    <details class="test ${t.status}" ${t.status === 'failed' ? 'open' : ''} data-status="${t.status}" data-name="${esc(`${t.suite} ${t.name} ${t.tags.join(' ')}`.toLowerCase())}">
      <summary>
        <span class="dot"></span>
        <span class="title">${esc(t.suite)} › ${esc(t.name)}</span>
        ${t.tags.map((g) => `<span class="tag">${esc(g)}</span>`).join('')}
        ${t.attempt ? `<span class="badge flaky">attempt ${t.attempt + 1}</span>` : ''}
        <span class="right">${ms(t.durationMs)}</span>
      </summary>
      <table><thead><tr><th>#</th><th>Step</th><th>Action</th><th>Resolved by</th><th>Locator</th><th>Time</th><th>Status</th></tr></thead><tbody>${stepRows}</tbody></table>
      ${t.trace ? `<p class="small">Trace: <a href="${esc(t.trace)}">${esc(t.trace)}</a> · open with <code>npx playwright show-trace ${esc(t.trace)}</code></p>` : ''}
    </details>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AI Playwright Test Agent – Report</title>
<style>
:root{--bg:#0f1117;--panel:#171a23;--line:#262a36;--text:#e6e8ee;--muted:#8b91a1;--green:#3fb950;--red:#f85149;--amber:#d29922;--violet:#a371f7;--blue:#58a6ff}
@media (prefers-color-scheme: light){:root{--bg:#f6f7f9;--panel:#fff;--line:#e3e5ea;--text:#1c1f26;--muted:#646b7a}}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;background:var(--bg);color:var(--text)}
header{padding:24px 32px;border-bottom:1px solid var(--line)}h1{margin:0;font-size:20px}.muted{color:var(--muted)}.small{font-size:12px}
main{padding:24px 32px;max-width:1400px;margin:auto}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:20px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px}.card .value{font-size:24px;font-weight:600}.card .label{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.04em}
.card.pass .value{color:var(--green)}.card.fail .value{color:var(--red)}.card.ai .value{color:var(--violet)}
.bar{height:8px;border-radius:4px;background:var(--red);overflow:hidden;margin:4px 0 20px}.bar>div{height:100%;background:var(--green)}
.toolbar{display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap}.toolbar input{flex:1;min-width:200px;padding:8px 10px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--text)}
.toolbar button{padding:8px 12px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--text);cursor:pointer}.toolbar button.active{border-color:var(--blue);color:var(--blue)}
details.test{background:var(--panel);border:1px solid var(--line);border-radius:10px;margin-bottom:8px}
summary{padding:12px 16px;cursor:pointer;display:flex;align-items:center;gap:8px;list-style:none}summary::-webkit-details-marker{display:none}
.dot{width:10px;height:10px;border-radius:50%;background:var(--green);flex:none}.failed .dot{background:var(--red)}.title{font-weight:600}.right{margin-left:auto;color:var(--muted)}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:8px 12px;border-top:1px solid var(--line);text-align:left;vertical-align:top}th{color:var(--muted);font-weight:500}
tr.failed td{background:rgba(248,81,73,.08)}tr.skipped td{opacity:.5}td.status{text-transform:capitalize}tr.failed td.status{color:var(--red)}tr.passed td.status{color:var(--green)}
.badge,.tag{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;margin-right:4px;border:1px solid var(--line)}
.badge.rule{color:var(--blue)}.badge.cache{color:var(--green)}.badge.ai{color:var(--violet);border-color:var(--violet)}.badge.healed,.badge.flaky{color:var(--amber);border-color:var(--amber)}.tag{color:var(--muted)}
a{color:var(--blue)}code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}.loc{word-break:break-all}
pre.error{white-space:pre-wrap;color:var(--red);background:rgba(248,81,73,.08);padding:8px;border-radius:6px;margin:6px 0 0;font-size:12px}
img.shot{max-width:320px;border:1px solid var(--line);border-radius:6px;margin-top:6px;display:block}
.visual{margin-top:6px}.shots{display:flex;gap:10px;flex-wrap:wrap}.shots figure{margin:0}.shots figcaption{font-size:11px;color:var(--muted);margin-top:4px}.shots img.shot{max-width:260px}
.badge.visual-pass{color:var(--green);border-color:var(--green)}.badge.visual-fail{color:var(--red);border-color:var(--red)}.badge.visual-new{color:var(--blue);border-color:var(--blue)}
.badge.impact-critical,.badge.impact-serious{color:var(--red);border-color:var(--red)}.badge.impact-moderate{color:var(--amber);border-color:var(--amber)}.badge.impact-minor{color:var(--muted)}
details.a11y ul{margin:6px 0 0;padding-left:18px}details.a11y li{margin:2px 0}details.a11y summary,details.api summary{padding:4px 0;display:block;cursor:pointer}
pre.body{white-space:pre-wrap;word-break:break-all;max-height:200px;overflow:auto;background:rgba(127,127,127,.08);padding:8px;border-radius:6px;margin:4px 0 0;font-size:12px}
</style></head><body>
<header><h1>AI Playwright Test Agent</h1><div class="muted">${esc(run.startedAt.toISOString())} · ${esc(run.browser)} · ${ms(summary.durationMs)}</div></header>
<main>
<div class="cards">
${card('Tests', tests.total)}${card('Passed', tests.passed, 'pass')}${card('Failed', tests.failed, tests.failed ? 'fail' : '')}${card('Flaky', tests.flaky)}
${card('Steps', steps.total)}${card('Rule-resolved', steps.bySource.rule)}${card('From cache', steps.bySource.cache)}${card('AI-resolved', steps.bySource.ai, 'ai')}${card('Healed', steps.healed)}
${ai ? card(`AI cost · ${esc(ai.model)}`, `$${ai.estimatedCostUsd.toFixed(4)}`, 'ai') : ''}
</div>
<div class="muted small">Pass rate ${passRate}%</div><div class="bar"><div style="width:${passRate}%"></div></div>
<div class="toolbar"><input id="q" placeholder="Filter by suite, test or tag…">
<button data-f="all" class="active">All</button><button data-f="failed">Failed</button><button data-f="passed">Passed</button></div>
${testRows}
</main>
<script>
let filter='all';const q=document.getElementById('q');
function apply(){const t=q.value.toLowerCase();document.querySelectorAll('details.test').forEach(d=>{d.style.display=(filter==='all'||d.dataset.status===filter)&&d.dataset.name.includes(t)?'':'none'})}
q.oninput=apply;document.querySelectorAll('[data-f]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-f]').forEach(x=>x.classList.remove('active'));b.classList.add('active');filter=b.dataset.f;apply()});
</script>
</body></html>
`;
}
