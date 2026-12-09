// PROTOTYPE, never merged: five ways fabsh could write, run and steer a flow.
//
// variant-e.js: "summon and @ as shell expansions". Like `set -x`, every line shows what it expands to as you type: a
// program start, a send, or the ACP calls an agent line makes. `summon` starts any program or agent as a named process
// that outlives every flow, `@name` reaches it, and a flow can route to `@ci.check` without owning it. The run shows as a
// wire of expanded calls, and a process list shows what is summoned, what each job owns, and who routes where.
// Every line goes through window.Flow (core.js) and Flow.summon (its block for variant E).
(function () {
  'use strict';

  const ME = '@owner';
  const PEOPLE = ['@owner', '@scout'];

  const CSS = `
  .ve { --bg:#111113; --pane:#18191b; --sunk:#0c0d0e; --ink:#edeef0; --faint:#b0b4ba; --dim:#80838d; --line:#2b2d31;
    --accent:#9eb1ff; --run:#ffca16; --done:#71d083; --back:#ff9592; --warn:#ffca16; --own:#9eb1ff; --borrow:#4cccb9;
    --c-program:#b494ff; --c-step:#e08cf0; --c-input:#ffa359; --c-answer:#5ecc71; --c-flag:#ffb77a; --c-value:#4cccb9;
    --c-keyword:#ff678d; --c-op:#08c0ef; --c-punct:#8b8d98; --c-comment:#6f7177; --c-field:#ffcf8a; --c-type:#e08cf0;
    --c-job:#ffca16; --c-verb:#ff678d; --c-agent:#7ce2fe; --c-process:#4cccb9; --c-person:#f5a6c8; --c-text:#edeef0; --c-unknown:#ff9592;
    height:100%; display:grid; grid-template-rows:auto 1fr; background:var(--bg); color:var(--ink); font:14px/1.5 var(--sans); }
  .ve code, .ve .mono { font-family:var(--mono); font-variant-ligatures:none; font-size:12.5px; }
  .ve button, .ve select, .ve input { font:13px var(--sans); color:var(--ink); background:var(--pane); border:1px solid var(--line); border-radius:6px; padding:2px 9px; min-height:26px; cursor:pointer; }
  .ve button:hover { border-color:var(--dim); }
  .ve button:disabled { opacity:.4; cursor:default; }
  .ve button:focus-visible, .ve select:focus-visible, .ve input:focus-visible, .ve [tabindex]:focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
  .ve-bar { display:flex; align-items:center; gap:8px; padding:6px 14px; border-bottom:1px solid var(--line); background:var(--pane); }
  .ve-title { font-weight:600; margin-right:auto; }
  .ve-title span { font-weight:400; color:var(--faint); font-size:13px; margin-left:8px; }
  .ve-bar label { display:flex; gap:6px; align-items:center; color:var(--faint); font-size:13px; }
  .ve-bar input[type=number] { width:60px; cursor:text; }
  .ve-tick { font:12.5px var(--mono); color:var(--faint); min-width:64px; text-align:right; }
  .ve-main { display:grid; grid-template-columns:1fr 420px; min-height:0; }
  .ve-left { display:grid; grid-template-rows:minmax(0,56fr) minmax(0,44fr); min-height:0; border-right:1px solid var(--line); }
  .ve-write { overflow:auto; padding:10px 16px 12px; min-height:0; }
  .ve-h { display:flex; align-items:baseline; gap:10px; margin:0 0 6px; }
  .ve-h h3 { margin:0; font-size:12px; text-transform:uppercase; letter-spacing:.05em; color:var(--faint); font-weight:600; }
  .ve-h .sub { color:var(--dim); font-size:12.5px; }
  .ve-try { display:flex; flex-wrap:wrap; gap:5px; margin:0 0 8px; }
  .ve-try button { font-size:12px; min-height:22px; padding:0 8px; }
  .ve-try .n { color:var(--dim); margin-right:4px; }
  .ve-ed { position:relative; border:1px solid var(--line); border-radius:8px; background:var(--sunk); padding:7px 10px 7px 64px; }
  .ve-ed:focus-within { border-color:var(--accent); }
  .ve-ps { position:absolute; left:10px; top:7px; color:var(--accent); font:13px/1.6 var(--mono); white-space:pre; user-select:none; }
  .ve-box { position:relative; }
  .ve-box pre, .ve-box textarea { margin:0; padding:0; border:0; font:13px/1.6 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; tab-size:2; letter-spacing:0; }
  .ve-box pre { min-height:1.6em; color:var(--ink); }
  .ve-box textarea { position:absolute; inset:0; width:100%; height:100%; resize:none; overflow:hidden; background:transparent; color:transparent; caret-color:var(--ink); outline:none; }
  .ve-box textarea::selection { background:rgba(158,177,255,.35); color:transparent; }
  .ve-keys { color:var(--dim); font-size:12px; margin:4px 0 0 2px; }
  .ve-menu { margin:6px 0 0; border:1px solid var(--line); border-radius:8px; background:var(--pane); overflow:hidden; }
  .ve-menu .head { padding:4px 10px; font-size:12px; color:var(--faint); border-bottom:1px solid var(--line); }
  .ve-mi { display:grid; grid-template-columns:minmax(120px,auto) 1fr; gap:12px; padding:3px 10px; cursor:pointer; font-size:13px; }
  .ve-mi[aria-selected=true] { background:#25304d; }
  .ve-mi .d { color:var(--faint); }
  .ve-x { margin:10px 0 0; }
  .ve-xl { margin:0 0 6px; }
  .ve-xl > pre { margin:0; font:12.5px/1.55 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; }
  .ve-xl .ln { color:var(--dim); user-select:none; display:inline-block; width:22px; }
  .ve-exp { margin:0 0 0 22px; font:12px/1.55 var(--mono); color:var(--dim); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; }
  .ve-exp .plus { color:#5a5d66; user-select:none; }
  .ve-exp.borrowed { color:#7fb8ae; }
  .ve-exp.end { color:#a6b0c8; }
  .ve-tag { display:inline-block; font:600 10.5px/1.45 var(--sans); border:1px solid currentColor; border-radius:4px; padding:0 4px; margin-left:6px; vertical-align:1px; text-transform:lowercase; }
  .ve-tag.notowned, .ve-tag.summoned { color:var(--borrow); }
  .ve-tag.owned { color:var(--own); }
  .ve-tag.error, .ve-tag.unrouted, .ve-tag.stopped, .ve-tag.crashed { color:var(--back); }
  .ve-tag.warning, .ve-tag.late, .ve-tag.asking { color:var(--warn); }
  .ve-tag.note, .ve-tag.dropped, .ve-tag.idle, .ve-tag.ready { color:var(--faint); }
  .ve-tag.routed, .ve-tag.done, .ve-tag.ok { color:var(--done); }
  .ve-tag.running, .ve-tag.working, .ve-tag.waiting { color:var(--run); }
  .ve-diag { margin:3px 0 6px 22px; border-left:2px solid var(--line); padding:1px 0 2px 10px; font-size:13px; }
  .ve-diag.error { border-color:var(--back); }
  .ve-diag.warning { border-color:var(--warn); }
  .ve-diag pre { margin:2px 0; font:12px/1.4 var(--mono); white-space:pre; overflow-x:auto; color:var(--faint); font-variant-ligatures:none; }
  .ve-diag pre .caret { color:var(--back); }
  .ve-diag.warning pre .caret { color:var(--warn); }
  .ve-diag .hint { color:var(--faint); }
  .ve-diag .code { color:var(--dim); font-size:11.5px; }
  .ve-diag button { margin-left:8px; min-height:20px; padding:0 7px; font-size:12px; }
  .ve-ok { color:var(--faint); font-size:13px; margin:6px 0 0; }
  .ve-wire { border-top:1px solid var(--line); display:grid; grid-template-rows:auto 1fr; min-height:0; }
  .ve-wire .ve-h { padding:6px 16px 0; }
  .ve-wire label { margin-left:auto; color:var(--faint); font-size:12.5px; display:flex; gap:5px; align-items:center; }
  .ve-rows { overflow:auto; padding:4px 16px 14px; min-height:0; }
  .ve-row { display:grid; grid-template-columns:38px 44px 1fr; gap:8px; align-items:baseline; padding:1px 0; border-bottom:1px solid #1c1d21; }
  .ve-row .t { color:var(--dim); font:11.5px var(--mono); text-align:right; }
  .ve-row .who { color:var(--c-job); font:11.5px var(--mono); overflow:hidden; text-overflow:ellipsis; }
  .ve-row .call { font:12px/1.5 var(--mono); color:var(--ink); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; }
  .ve-row .call .from { color:var(--dim); }
  .ve-row .says { font-size:12.5px; color:var(--faint); }
  .ve-row.quiet .call, .ve-row.quiet .says { color:var(--dim); }
  .ve-row.end { background:#15201a; }
  .ve-row.end .says { color:var(--ink); font-weight:600; }
  .ve-row.typed { margin-top:6px; border-bottom:0; }
  .ve-row.typed .call { color:var(--ink); }
  .ve-row.typed .who { color:var(--accent); }
  .ve-row.result .says { color:var(--ink); }
  .ve-row.bad .says { color:var(--back); }
  .ve-ps-pane { overflow:auto; padding:10px 14px 18px; background:var(--pane); min-height:0; }
  .ve-ps-pane h4 { margin:12px 0 4px; font-size:12px; text-transform:uppercase; letter-spacing:.04em; color:var(--faint); }
  .ve-ps-pane h4:first-child { margin-top:0; }
  .ve-ps-pane .lead { color:var(--dim); font-size:12.5px; margin:0 0 6px; }
  .ve-proc { border:1px solid var(--line); border-radius:8px; padding:6px 9px; margin:0 0 6px; background:var(--bg); }
  .ve-proc .top { display:flex; align-items:baseline; gap:6px; flex-wrap:wrap; }
  .ve-proc .nm { font:600 13px var(--mono); }
  .ve-proc .nm.process { color:var(--c-process); } .ve-proc .nm.agent { color:var(--c-agent); }
  .ve-proc .what { font:12px var(--mono); color:var(--faint); }
  .ve-proc .facts, .ve-job .facts { font-size:12.5px; color:var(--faint); margin-top:2px; }
  .ve-proc .facts b { color:var(--ink); font-weight:500; }
  .ve-proc .rt { font:11.5px var(--mono); color:#7fb8ae; margin-top:2px; }
  .ve-job { border:1px solid var(--line); border-radius:8px; padding:6px 9px; margin:0 0 6px; cursor:pointer; }
  .ve-job[aria-current=true] { border-color:var(--accent); }
  .ve-job .top { display:flex; align-items:baseline; gap:6px; }
  .ve-job .nm { font:600 13px var(--mono); color:var(--c-job); }
  .ve-job .what { font:12px var(--mono); color:var(--faint); }
  .ve-steps { width:100%; border-collapse:collapse; font-size:12.5px; margin-top:4px; }
  .ve-steps td { padding:1px 8px 1px 0; vertical-align:top; }
  .ve-steps .mono { font-size:12px; }
  .ve-kv { display:grid; grid-template-columns:96px 1fr; gap:2px 8px; font-size:12.5px; margin:0; }
  .ve-kv dt { color:var(--faint); }
  .ve-kv dd { margin:0; }
  .ve-cases { display:flex; flex-wrap:wrap; gap:5px; }
  .ve-cases button { font:12px var(--mono); min-height:22px; padding:0 7px; }
  .ve-empty { color:var(--dim); font-size:12.5px; }
  .r-program { color:var(--c-program); } .r-step { color:var(--c-step); } .r-input { color:var(--c-input); } .r-answer { color:var(--c-answer); }
  .r-flag { color:var(--c-flag); } .r-value { color:var(--c-value); } .r-keyword { color:var(--c-keyword); } .r-op { color:var(--c-op); }
  .r-punct { color:var(--c-punct); } .r-comment { color:var(--c-comment); font-style:italic; } .r-field { color:var(--c-field); } .r-type { color:var(--c-type); }
  .r-job { color:var(--c-job); } .r-verb { color:var(--c-verb); font-weight:600; } .r-agent { color:var(--c-agent); } .r-text { color:var(--c-text); }
  .r-process { color:var(--c-process); font-weight:600; } .r-person { color:var(--c-person); } .r-new-name { color:var(--ink); text-decoration:underline dotted var(--dim); text-underline-offset:3px; }
  .r-unknown { color:var(--c-unknown); text-decoration:underline wavy var(--c-unknown); text-underline-offset:3px; }
  .e-error { text-decoration:underline wavy var(--back); text-underline-offset:3px; }
  .e-warning { text-decoration:underline dotted var(--warn); text-underline-offset:3px; }
  `;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const prose = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
  const paint = (text, spans) => {
    let out = '';
    let at = 0;
    for (const s of spans || []) {
      if (s.from < at) continue;
      out += esc(text.slice(at, s.from));
      const cls = `r-${s.role}${s.err && s.role !== 'unknown' ? ' e-' + s.err : ''}`;
      const tip = s.reason || s.info;
      out += `<span class="${cls}"${tip ? ` title="${esc(tip)}"` : ''}>${esc(text.slice(s.from, s.to))}</span>`;
      at = s.to;
    }
    return out + esc(text.slice(at));
  };

  const TRY = (Flow) => [
    { n: 1, label: 'first try', text: Flow.samples.firstTry },
    { n: 2, label: 'summon review as scout', text: Flow.summon.samples.lines[0] },
    { n: 3, label: 'summon review', text: Flow.summon.samples.lines[1] },
    { n: 4, label: 'summon ci', text: Flow.summon.samples.lines[2] },
    { n: 5, label: 'summon an agent', text: Flow.summon.samples.lines[3] },
    { n: 6, label: 'land, summoned', text: Flow.summon.samples.land },
    { n: 7, label: 'save land', text: 'save land' },
    { n: 8, label: 'run it', text: 'land --ticket 7 as t7' },
    { n: 9, label: 'send b.fix', text: 't7.b.fix --notes "split parse() in two"' },
    { n: 10, label: '@ci by hand', text: '@ci check --head a1f3' },
    { n: 11, label: 'dismiss ci', text: 'dismiss ci' },
    { n: 12, label: 'answer the ask', text: 't7.owner yes' },
    { n: 13, label: 'prompt the agent', text: '@writer push the fix for #7, ask @scout if unsure' },
    { n: 14, label: 'stop t7', text: 'stop t7' },
  ];

  const mount = (root, Flow) => {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    root.innerHTML = `
      <div class="ve">
        <div class="ve-bar">
          <div class="ve-title">fabsh<span>every line shows what it expands to; summoned processes outlive every flow</span></div>
          <button type="button" data-act="play" aria-pressed="true">Pause</button>
          <button type="button" data-act="step">Step</button>
          <label>Speed <select data-act="speed"><option value="900">slow</option><option value="550" selected>normal</option><option value="220">fast</option></select></label>
          <label title="119, not 42: the summoned land draws its random numbers in another order, and 119 reaches the ask even after the hand sends">Seed <input type="number" data-act="seed" value="119" min="1"></label>
          <span class="ve-tick" aria-live="off">tick 0</span>
        </div>
        <div class="ve-main">
          <div class="ve-left">
            <section class="ve-write" aria-label="write a line">
              <div class="ve-h"><h3>Write</h3><span class="sub">Each step fills the line; Enter runs it.</span></div>
              <div class="ve-try" role="list"></div>
              <div class="ve-ed">
                <span class="ve-ps" aria-hidden="true">fabsh$</span>
                <div class="ve-box"><pre aria-hidden="true"></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="the line" rows="1"></textarea></div>
              </div>
              <div class="ve-keys">Enter runs a one-line command. A flow of several lines runs with Ctrl+Enter. Tab completes. Up and Down walk the history.</div>
              <div class="ve-menu" hidden></div>
              <div class="ve-x" aria-live="polite"></div>
            </section>
            <section class="ve-wire" aria-label="the wire: every line and every run event as the call it makes">
              <div class="ve-h"><h3>Wire</h3><span class="sub">What ran, as the calls it made.</span><label><input type="checkbox" data-act="every" checked> every event</label></div>
              <div class="ve-rows"></div>
            </section>
          </div>
          <aside class="ve-ps-pane" aria-label="processes and the run state"></aside>
        </div>
      </div>`;
    const $ = (s) => root.querySelector(s);
    const input = $('textarea');
    const hl = $('.ve-box pre');
    const gutter = $('.ve-ps');
    const xray = $('.ve-x');
    const menu = $('.ve-menu');
    const rows = $('.ve-rows');
    const pane = $('.ve-ps-pane');
    const tickEl = $('.ve-tick');

    const T = Flow.summon.table({ me: ME, people: PEOPLE });
    let selected = null;
    let playing = true;
    let speed = 550;
    let every = true;
    const history = [];
    let hIndex = 0;
    let draft = '';
    let menuState = null;
    let timer = null;

    // ── the line and its expansion ──
    const sync = () => {
      const text = input.value;
      const c = T.check(text);
      hl.innerHTML = paint(text, c.spans) + '\n';
      gutter.textContent = ['fabsh$', ...text.split('\n').slice(1).map(() => '     >')].join('\n');
      renderX(text, c);
    };

    const diagHtml = (text, d) => {
      if (d.whole) return `<div class="ve-diag ${d.severity}"><span class="ve-tag ${d.severity}">${d.severity}</span> ${prose(d.message)} <span class="code mono">${esc(d.code)}</span>${d.hint ? `<div class="hint">${prose(d.hint)}</div>` : ''}</div>`;
      const ls = text.lastIndexOf('\n', d.from - 1) + 1;
      const nl = text.indexOf('\n', d.from);
      const le = nl === -1 ? text.length : nl;
      const col = d.from - ls;
      const width = Math.max(1, Math.min(d.to, le) - d.from);
      const caret = d.severity === 'note' ? '' : `<pre>${esc(text.slice(ls, le))}\n<span class="caret">${' '.repeat(col)}${'^'.repeat(width)}</span></pre>`;
      const fix = d.fix ? `<button type="button" data-fix='${esc(JSON.stringify(d.fix))}'>apply: ${esc(d.fix.text.replace(/^[\s,]+/, '').trim().split('\n').pop() || 'remove it')}</button>` : '';
      return `<div class="ve-diag ${d.severity}"><span class="ve-tag ${d.severity}">${d.severity}</span> ${prose(d.message)} <span class="code mono">${esc(d.code)}, column ${col + 1}</span>${caret}${d.hint || fix ? `<div class="hint">${d.hint ? prose(d.hint) : ''}${fix}</div>` : ''}</div>`;
    };

    const expHtml = (it) => {
      const cls = it.kind === 'borrowed' ? 'borrowed' : it.kind === 'end' ? 'end' : '';
      const tag = it.kind === 'borrowed' ? '<span class="ve-tag notowned">not owned</span>' : '';
      return `<div class="ve-exp ${cls}"><span class="plus">+ </span>${esc(it.text)}${tag}</div>`;
    };

    const renderX = (text, c) => {
      if (!text.trim()) { xray.innerHTML = '<p class="ve-ok">Type a line, or pick a step above. Under each line you will see what it expands to.</p>'; return; }
      const lines = text.split('\n');
      const starts = [];
      let o = 0;
      for (const l of lines) { starts.push(o); o += l.length + 1; }
      const lineOf = (p) => { let i = 0; while (i + 1 < starts.length && starts[i + 1] <= p) i++; return i; };
      const byLine = lines.map(() => []);
      const more = c.kind === 'flow' && Flow.needsMore(text);
      for (const d of c.diagnostics || []) {
        if (more && d.code === 'syntax') continue;
        byLine[d.whole ? 0 : lineOf(d.from)].push(d);
      }
      const exp = lines.map(() => []);
      for (const e of c.expansion || []) for (const it of e.items) (exp[e.line] || exp[0]).push(it);
      const spans = c.spans || [];
      let html = '';
      lines.forEach((l, i) => {
        const from = starts[i];
        const to = from + l.length;
        const sp = spans.filter((s) => s.from >= from && s.to <= to).map((s) => ({ ...s, from: s.from - from, to: s.to - from }));
        if (!l.trim() && !exp[i].length && !byLine[i].length) return;
        html += `<div class="ve-xl"><pre><span class="ln">${lines.length > 1 ? i + 1 : ''}</span>${paint(l, sp)}</pre>${exp[i].map(expHtml).join('')}${byLine[i].map((d) => diagHtml(text, d)).join('')}</div>`;
      });
      const errors = (c.diagnostics || []).filter((d) => d.severity === 'error').length;
      let tail = '';
      if (more) tail = '<p class="ve-ok">A <code>{</code> is still open, so Enter starts a new line.</p>';
      else if (c.ok && c.kind === 'flow' && c.flow && Object.keys(c.flow.args).length) tail = `<p class="ve-ok"><span class="ve-tag ok">ok</span> it checks, and it takes ${Object.entries(c.flow.args).map(([n, a]) => `<code>--${esc(n)}</code> (${esc(a.type)})`).join(', ')}, so it is a script. Ctrl+Enter keeps it; then <code>save land</code>, then <code>land --ticket 7 as t7</code>.</p>`;
      else if (c.ok) tail = `<p class="ve-ok"><span class="ve-tag ok">ok</span> ${text.includes('\n') ? 'Ctrl+Enter runs it.' : 'Enter runs it.'}</p>`;
      else if (errors) tail = `<p class="ve-ok">${errors} ${errors === 1 ? 'error' : 'errors'}; it does not run until ${errors === 1 ? 'it is' : 'they are'} fixed.</p>`;
      xray.innerHTML = html + tail;
    };

    const closeMenu = () => { menuState = null; menu.hidden = true; menu.innerHTML = ''; };
    const setText = (text, caret) => {
      input.value = text;
      const at = caret == null ? text.length : caret;
      input.setSelectionRange(at, at);
      closeMenu();
      sync();
    };

    // ── the wire ──
    const nearBottom = () => rows.scrollHeight - rows.scrollTop - rows.clientHeight < 60;
    const row = (t, who, call, says, cls) => {
      const stick = nearBottom();
      const el = document.createElement('div');
      el.className = `ve-row ${cls || ''}`;
      el.innerHTML = `<span class="t">${t == null ? '' : 't' + t}</span><span class="who">${esc(who || '')}</span><div>${call ? `<div class="call">${call}</div>` : ''}${says ? `<div class="says">${says}</div>` : ''}</div>`;
      rows.appendChild(el);
      while (rows.children.length > 1200) rows.removeChild(rows.firstChild);
      if (stick) rows.scrollTop = rows.scrollHeight;
      return el;
    };
    const typed = (text, c) => {
      const exps = [];
      for (const e of c.expansion || []) for (const it of e.items) exps.push(it);
      const multi = text.includes('\n');
      const shown = multi ? `${esc(text.split('\n').find((l) => l.trim() && !l.trim().startsWith('//')) || text.split('\n')[0])} <span class="from">(${text.split('\n').length} lines)</span>` : paint(text, c.spans);
      row(T.t, 'you', `${shown}${exps.length && !multi ? '\n' + exps.map((x) => `<span class="from">+ ${esc(x.text)}</span>`).join('\n') : ''}`, '', 'typed');
    };
    const result = (says, tone) => row(null, '', '', prose(says), `result ${tone || ''}`);

    const QUIET = new Set(['progress', 'arrive']);
    const evRow = (e) => {
      if (e.kind === 'job') {
        const ev = e.ev;
        const job = T.job(e.job);
        const borrowed = job ? job.borrowed : {};
        const nm = (s) => (borrowed[s] ? '@' + s : s);
        const quiet = QUIET.has(ev.kind) || (ev.kind === 'child' && QUIET.has(ev.event.kind));
        if (quiet && !every) return;
        let call = '';
        const v = ev.value && Object.keys(ev.value).length ? ' ' + Flow.fmt(ev.value) : '';
        if (ev.kind === 'answer') {
          const tag = `<span class="ve-tag ${esc(ev.mark || '')}">${esc(ev.mark || '')}</span>`;
          if (ev.mark === 'routed' && ev.to) {
            call = ev.to.map((to) => {
              const [st, inp] = to.split('.');
              if (!inp) return `${esc(to)}<span class="from">  ← ${esc(nm(ev.step))}.${esc(ev.case)}</span>`;
              const target = borrowed[st] ? `send ${esc(st)} ${esc(inp)}<span class="ve-tag notowned">not owned</span>` : `send ${esc(e.job)}.${esc(st)} ${esc(inp)}`;
              return `${target}<span class="from">  ← ${esc(nm(ev.step))}.${esc(ev.case)}${esc(v)}${ev.cap ? `, ${ev.cap.used} of max ${ev.cap.max}` : ''}</span>`;
            }).join('\n') + tag;
          } else call = `${esc(nm(ev.step))}.${esc(ev.case)}${esc(v)}${tag}`;
        } else if (ev.kind === 'progress') call = `${esc(nm(ev.step))} ${esc(ev.case)}`;
        else if (ev.kind === 'arrive') call = `${esc(nm(ev.step))} ← ${esc(ev.input)}${esc(v)}${ev.mark === 'dropped' ? '<span class="ve-tag dropped">dropped</span>' : ''}`;
        else if (ev.kind === 'send') call = `send ${esc(e.job)}.${esc(ev.step)} ${esc(ev.input)}${esc(v)}<span class="from">  by ${esc(ev.by)}</span>`;
        else if (ev.kind === 'reply') call = `reply ${esc(e.job)}.${esc(ev.step)} ${esc(ev.answer)}<span class="from">  as ${esc(ev.by)}</span>`;
        else if (ev.kind === 'inject') call = `awkward case ${esc(ev.type)}`;
        else if (ev.kind === 'end') call = `${esc(ev.end)}<span class="ve-tag ${esc(ev.end)}">${esc(ev.end)}</span>`;
        row(e.t, e.job, call, prose(ev.says), `${quiet ? 'quiet' : ''} ${ev.kind === 'end' ? 'end' : ''}`);
        return;
      }
      if (e.kind === 'lane') {
        const ev = e.ev;
        const quiet = QUIET.has(ev.kind);
        if (quiet && !every) return;
        row(e.t, '@' + e.name, ev.kind === 'answer' ? `${esc(e.name)}.${esc(ev.case)} ${esc(Flow.fmt(ev.value))}<span class="ve-tag routed">to you</span>` : '', prose(ev.says), quiet ? 'quiet' : '');
        return;
      }
      if (e.kind === 'end') { row(e.t, e.job, '', prose(e.says), 'end'); return; }
      row(e.t, e.name ? '@' + e.name : e.job || '', '', prose(e.says), e.ask ? 'bad' : '');
    };

    // ── the process list and the run state ──
    const procHtml = (p) => {
      const routes = Object.entries(p.routes || {});
      const cost = p.kind === 'agent' ? (p.cost == null ? 'cost not reported' : `$${p.cost.toFixed(2)} so far`) : null;
      return `<div class="ve-proc">
        <div class="top"><span class="nm ${p.kind === 'agent' ? 'agent' : 'process'}">@${esc(p.name)}</span><span class="what">${esc(p.what)}${p.argText ? ' ' + esc(p.argText) : ''}</span><span class="ve-tag summoned">summoned</span><span class="ve-tag ${esc(p.state)}">${esc(p.state)}${p.for ? ' for ' + esc(p.for) : ''}</span></div>
        <div class="facts">${p.kind === 'agent' ? 'agent' : 'program'}, by ${esc(p.by)}, since tick ${p.since}${p.kind === 'agent' ? `, ${p.turns} ${p.turns === 1 ? 'turn' : 'turns'}, <b>${esc(cost)}</b>, session <code>${esc(p.session)}</code>${p.queue ? `, ${p.queue} waiting` : ''}` : `, handled ${p.handled}`}${p.last ? `; last: <code>${esc(p.last)}</code>` : ''}${p.crash ? `; crashed ${esc(p.crash)}` : ''}${p.asking ? `; asks to run <code>${esc(p.asking.tool)}</code>: <code>allow ${esc(p.name)}</code> or <code>reject ${esc(p.name)}</code>` : ''}</div>
        <div class="facts">${routes.length ? `Routed by ${routes.map(([j]) => `<b>${esc(j)}</b>`).join(', ')} right now, so <code>dismiss ${esc(p.name)}</code> is refused.` : 'No flow routes to it now.'}</div>
        ${routes.map(([j, rs]) => rs.map((r) => `<div class="rt">${esc(j)}: ${esc(r)}</div>`).join('')).join('')}
      </div>`;
    };

    const renderPane = () => {
      const s = T.state();
      tickEl.textContent = `tick ${s.t}`;
      let html = '<h4>Summoned</h4><p class="lead">Started by <code>summon</code>, outside every flow. A flow routes to them and never owns them; only <code>dismiss</code> ends one.</p>';
      html += s.procs.length ? s.procs.map(procHtml).join('') : '<p class="ve-empty">Nothing summoned yet. Try steps 2 to 5.</p>';
      html += '<h4>Jobs</h4>';
      if (!s.jobs.length) html += '<p class="ve-empty">No jobs yet. A flow you run becomes one.</p>';
      for (const j of s.jobs) {
        const job = T.job(j.name);
        const st = job.run.state();
        const steps = st.steps.map((x) => {
          const b = j.borrowed.includes(x.name);
          return `<tr><td><code class="${b ? 'r-process' : 'r-step'}">${b ? '@' : ''}${esc(x.name)}</code></td><td><span class="ve-tag ${b ? 'notowned' : 'owned'}">${b ? 'not owned' : 'owned'}</span></td><td class="mono">${esc(x.program)} ${esc(x.version)}</td><td>${esc(x.status)}${x.case ? `, <code>${esc(x.case)}</code>` : ''}${x.waitingFor ? `, waiting for ${esc(x.waitingFor)}: "${esc(x.question || '')}"` : ''}</td><td class="mono">${x.handled}/${x.owed}${x.inbox ? ` +${x.inbox}` : ''}</td></tr>`;
        }).join('');
        html += `<div class="ve-job" data-job="${esc(j.name)}" aria-current="${j.name === selected}" tabindex="0">
          <div class="top"><span class="nm">${esc(j.name)}</span><span class="ve-tag ${esc(st.status)}">${esc(st.status)}</span><span class="what">tick ${st.tick}</span>${st.status === 'running' ? `<button type="button" data-stop="${esc(j.name)}" style="margin-left:auto">stop ${esc(j.name)}</button>` : ''}</div>
          <table class="ve-steps"><tr><td colspan="5" style="color:var(--faint)">step, owner, program, status, handled/owed</td></tr>${steps}</table>
          ${st.end ? `<div class="facts">${prose(st.end.why)}</div>` : ''}
          ${st.end && j.borrowed.length ? `<div class="facts">At ${esc(st.end.kind)}, ${esc(j.name)} stopped ${esc(j.owned.join(', '))}. ${j.borrowed.map((n) => '<code>@' + esc(n) + '</code>').join(' and ')} kept running: summoned, not owned. In the owned form, <code>review.check as r</code> and <code>ci.check as c</code>, it would have stopped them too.</div>` : ''}
        </div>`;
      }
      const job = selected && T.job(selected);
      if (job) {
        const st = job.run.state();
        const kv = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`;
        html += `<h4>${esc(selected)}: run state</h4><dl class="ve-kv">`;
        html += kv('round', st.round ? `${esc(st.round.by)}: ${st.round.n}${st.round.value ? `, <code>${esc(st.round.value)}</code>` : ''}` : 'no key; the same answer twice is dropped');
        html += kv('caps', st.caps.length ? st.caps.map((c) => `<code>${esc(c.route)}</code> ${c.used} of ${c.max}`).join('<br>') : 'none');
        html += kv('on the way', st.pending.length ? st.pending.map((p) => `<code>${esc(p.from)}</code> to <code>${esc(p.to)}</code> <code>${esc(Flow.fmt(p.value))}</code>, tick ${p.at}`).join('<br>') : 'nothing');
        html += kv('held', Object.keys(st.held).length ? Object.entries(st.held).map(([k, v]) => `<code>${esc(k)}</code>: ${esc(v)}`).join('<br>') : 'nothing');
        html += kv('gates', st.gates.length ? st.gates.map((g) => `${esc(g.name)}: ${g.got.length} of ${g.members.length}${g.decided ? ', decided' : ''}`).join('<br>') : 'none');
        html += kv('versions', Object.entries(st.declarations).map(([k, v]) => `<code>${esc(k)} ${esc(v)}</code>`).join(', '));
        html += kv('owns', esc(Object.keys(job.run.flow.steps).filter((n) => !job.borrowed[n]).join(', ') || 'nothing'));
        html += kv('borrows', Object.keys(job.borrowed).length ? Object.keys(job.borrowed).map((n) => `<code>@${esc(n)}</code>`).join(', ') : 'nothing');
        html += '</dl><h4>Awkward cases</h4><div class="ve-cases">';
        html += Flow.injections.map((x) => `<button type="button" data-inj="${esc(x)}">${esc(x)}</button>`).join('');
        html += '</div>';
      }
      pane.innerHTML = html;
    };
    const unsub = T.on((state, fresh) => { for (const e of fresh) evRow(e); renderPane(); });

    // ── doing a line ──
    const enter = () => {
      const text = input.value;
      if (!text.trim()) return;
      if (history[history.length - 1] !== text) history.push(text);
      hIndex = history.length;
      draft = '';
      const c = T.check(text);
      typed(text, c);
      setText('');
      if (!c.ok && c.kind !== 'flow') {
        for (const d of c.diagnostics.filter((x) => x.severity === 'error')) result(`${d.message}${d.hint ? ` (${d.hint})` : ''}`, 'bad');
        return;
      }
      const cmd = c.command || {};
      switch (c.kind) {
        case 'summon': case 'dismiss': case 'call': case 'prompt': case 'permission': case 'message': {
          const r = T.exec(c);
          if (!r.ok) for (const d of r.diagnostics) result(d.message, 'bad');
          for (const d of (c.diagnostics || []).filter((x) => x.severity === 'warning')) result(d.message, 'bad');
          return;
        }
        case 'status': {
          if (cmd.name) return T.exec(c);
          return result(`${cmd.job}${cmd.step ? '.' + cmd.step : ''}: ${T.job(cmd.job).run.state().status}`);
        }
        case 'summoned': {
          const s = T.state();
          return result(s.procs.length ? s.procs.map((p) => `@${p.name}: ${p.what}, ${p.state}${p.routedBy.length ? `, routed by ${p.routedBy.join(', ')}` : ''}`).join('; ') : 'Nothing is summoned.');
        }
        case 'help':
          return result('fabsh reads flows, `summon <program or agent> as <name>`, `dismiss <name>`, `@name input --field value` for a summoned program, `@name words` for an agent, `allow` or `reject` an agent\'s ask, `save <name>`, `<job>.<step>.<input> --field value`, `<job>.<step> yes`, `stop <job>`, `fg <job>`, `jobs`, `programs` and `summoned`.');
        case 'clear': rows.innerHTML = ''; return undefined;
        case 'programs': return result(Flow.programs().map((p) => `\`${p.name}\` ${p.version} (${p.host})`).join(', '));
        case 'jobs': return result(T.state().jobs.map((j) => `\`${j.name}\` ${j.status}`).join(', ') || 'No jobs yet.');
        case 'fg': if (cmd.job) { selected = cmd.job; renderPane(); return result(`\`${cmd.job}\` is the job on the right now.`); } return undefined;
        case 'stop': {
          const r = T.job(cmd.job).run.stop('stopped by you');
          if (!r.ok) result(r.diagnostics[0].message, 'bad');
          return undefined;
        }
        case 'send': {
          const r = T.job(cmd.job).run.send(cmd.step, cmd.input, cmd.value, { by: ME });
          if (!r.ok) for (const d of r.diagnostics) result(`${cmd.step}.${cmd.input} refused it: ${d.message}`, 'bad');
          return undefined;
        }
        case 'reply': {
          const r = T.job(cmd.job).run.reply(cmd.step, cmd.answer, { as: ME });
          if (!r.ok) result(r.diagnostics[0].message, 'bad');
          return undefined;
        }
        case 'save': {
          if (!T.lastFlow) return result('There is no flow to save yet. Write one, then Ctrl+Enter.', 'bad');
          const r = T.define(cmd.name, T.lastFlow.text);
          if (!r.ok) { for (const d of r.diagnostics) result(`\`${cmd.name}\` was not saved: ${d.message}`, 'bad'); return undefined; }
          const p = r.program;
          const b = Object.keys(r.borrowed || {});
          result(`Saved \`${p.name}\`. It takes ${Object.entries(p.args).map(([n, t]) => `\`--${n}\` (${t})`).join(', ') || 'nothing'}.${b.length ? ` It routes to ${b.map((n) => '`@' + n + '`').join(' and ')}; each is bound when it runs, to what is summoned then.` : ''} Run it: \`${p.name} --ticket 7 as t7\`.`, 'result');
          for (const d of r.diagnostics) result(d.message);
          return undefined;
        }
        case 'flow': {
          T.remember(c, text);
          if (!c.ok) { result(`${c.diagnostics.filter((d) => d.severity === 'error').length} errors, so it does not run. Each is under its line in Write, with its fix; Up brings the text back.`, 'bad'); return undefined; }
          if (Object.keys(c.flow.args).length) return result(`It checks, and it takes ${Object.keys(c.flow.args).map((n) => '`--' + n + '`').join(', ')}, so it is a script: \`save land\`, then \`land --ticket 7 as t7\`.`);
          const r = T.start(c, { seed: Number($('[data-act=seed]').value) || 119 });
          if (!r.ok) { for (const d of r.diagnostics) result(`${d.message}${d.hint ? `: \`${d.hint}\`` : ''}`, 'bad'); return undefined; }
          selected = r.job.name;
          renderPane();
          return undefined;
        }
        default: return undefined;
      }
    };

    // ── completion ──
    const take = (it, r) => {
      const t = input.value;
      setText(t.slice(0, r.from) + it.insert + t.slice(r.to), r.from + it.insert.length);
      input.focus();
    };
    const drawMenu = () => {
      const { r, i } = menuState;
      menu.hidden = false;
      menu.innerHTML = `<div class="head">${esc(r.slot)}: ${r.items.length} ${r.items.length === 1 ? 'choice' : 'choices'}. Up and Down pick, Enter or Tab takes, Escape closes.</div>${r.items.slice(0, 12).map((it, k) => `<div class="ve-mi" role="option" aria-selected="${k === i}" data-k="${k}"><span class="mono r-${esc(it.kind)}">${esc(it.label)}</span><span class="d">${esc([it.detail, it.note].filter(Boolean).join('; '))}</span></div>`).join('')}`;
    };
    const openMenu = () => {
      const r = T.complete(input.value, input.selectionStart);
      if (!r.items.length) { menu.hidden = false; menu.innerHTML = `<div class="head">${prose(r.hint || 'nothing to complete here')}</div>`; menuState = null; return; }
      if (r.items.length === 1) { take(r.items[0], r); return; }
      menuState = { r, i: 0 };
      drawMenu();
    };

    // ── keys and clicks ──
    const onKey = (e) => {
      if (menuState) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = Math.min(menuState.r.items.length, 12); menuState.i = (menuState.i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; drawMenu(); return; }
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); take(menuState.r.items[menuState.i], menuState.r); return; }
        if (e.key === 'Escape') { e.preventDefault(); closeMenu(); return; }
      }
      if (e.key === 'Escape') { closeMenu(); return; }
      if (e.key === 'Tab') { e.preventDefault(); openMenu(); return; }
      if (e.key === 'Enter') {
        e.preventDefault();
        const t = input.value;
        if (e.ctrlKey || e.metaKey) { enter(); return; }
        if (e.shiftKey || t.includes('\n') || Flow.needsMore(t)) {
          const at = input.selectionStart;
          const indent = Flow.needsMore(t.slice(0, at)) ? '  ' : '';
          setText(t.slice(0, at) + '\n' + indent + t.slice(input.selectionEnd), at + 1 + indent.length);
          return;
        }
        enter();
        return;
      }
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && history.length) {
        const before = input.value.slice(0, input.selectionStart);
        const after = input.value.slice(input.selectionEnd);
        if (e.key === 'ArrowUp' && before.includes('\n')) return;
        if (e.key === 'ArrowDown' && after.includes('\n')) return;
        e.preventDefault();
        if (hIndex === history.length) draft = input.value;
        hIndex = Math.max(0, Math.min(history.length, hIndex + (e.key === 'ArrowUp' ? -1 : 1)));
        setText(hIndex === history.length ? draft : history[hIndex]);
      }
    };
    const onInput = () => { closeMenu(); sync(); };
    input.addEventListener('keydown', onKey);
    input.addEventListener('input', onInput);
    menu.addEventListener('mousedown', (e) => {
      const el = e.target.closest('.ve-mi');
      if (!el || !menuState) return;
      e.preventDefault();
      take(menuState.r.items[Number(el.dataset.k)], menuState.r);
    });
    xray.addEventListener('click', (e) => {
      const b = e.target.closest('[data-fix]');
      if (!b) return;
      const f = JSON.parse(b.dataset.fix);
      const t = input.value;
      setText(t.slice(0, f.from) + f.text + t.slice(f.to), f.from + f.text.length);
      input.focus();
    });
    const tryBox = $('.ve-try');
    const tries = TRY(Flow);
    tryBox.innerHTML = tries.map((x) => `<button type="button" role="listitem" data-try="${x.n}"><span class="n">${x.n}</span>${esc(x.label)}</button>`).join('');
    tryBox.addEventListener('click', (e) => {
      const b = e.target.closest('[data-try]');
      if (!b) return;
      setText(tries.find((y) => String(y.n) === b.dataset.try).text);
      input.focus();
    });
    pane.addEventListener('click', (e) => {
      const stop = e.target.closest('[data-stop]');
      if (stop) { setText(`stop ${stop.dataset.stop}`); input.focus(); return; }
      const inj = e.target.closest('[data-inj]');
      if (inj && selected) {
        const r = T.job(selected).run.inject(inj.dataset.inj);
        if (!r.ok) result(`${inj.dataset.inj} could not apply now; the wire says why.`, 'bad');
        return;
      }
      const j = e.target.closest('[data-job]');
      if (j) { selected = j.dataset.job; renderPane(); }
    });
    pane.addEventListener('keydown', (e) => {
      const j = e.target.closest('[data-job]');
      if (j && e.target === j && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); selected = j.dataset.job; renderPane(); }
    });

    // ── the clock ──
    const playBtn = $('[data-act=play]');
    const schedule = () => {
      clearInterval(timer);
      timer = playing ? setInterval(() => { if (!T.quiet()) T.tick(); }, speed) : null;
    };
    playBtn.addEventListener('click', () => {
      playing = !playing;
      playBtn.textContent = playing ? 'Pause' : 'Play';
      playBtn.setAttribute('aria-pressed', String(playing));
      schedule();
    });
    $('[data-act=step]').addEventListener('click', () => T.tick());
    $('[data-act=speed]').addEventListener('change', (e) => { speed = Number(e.target.value); schedule(); });
    $('[data-act=every]').addEventListener('change', (e) => { every = e.target.checked; });

    result('Every line shows what it expands to, under it, before you run it. Start with step 1, or with the summon lines (2 to 5), then the summoned land (6 to 8).');
    sync();
    renderPane();
    schedule();
    input.focus();

    return () => {
      clearInterval(timer);
      unsub();
      T.dispose();
      input.removeEventListener('keydown', onKey);
      input.removeEventListener('input', onInput);
      style.remove();
    };
  };

  window.Variants = window.Variants || {};
  window.Variants.E = { name: 'summon and @ as expansions', mount };
})();
