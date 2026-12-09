// PROTOTYPE, never merged: five ways fabsh could write, run and steer a flow.
//
// variant-a.js: "Classic shell with jobs". The bash and fish model, done well: a scrollback and a prompt line. You type
// a flow, it is colored and checked as you type, Tab completes from what the cursor expects, Enter runs it as a job,
// and its events print as log lines while you keep the prompt. Every word goes through window.Flow (core.js).
(function () {
  'use strict';

  const ME = '@owner';
  const AGENTS = ['@scout'];
  const PEOPLE = ['@owner', '@scout'];

  const CSS = `
  .va { --bg:#111113; --pane:#18191b; --sunk:#0c0d0e; --ink:#edeef0; --faint:#b0b4ba; --dim:#80838d; --line:#2b2d31;
    --accent:#9eb1ff; --run:#ffca16; --done:#71d083; --back:#ff9592; --warn:#ffca16;
    --c-program:#b494ff; --c-step:#e08cf0; --c-input:#ffa359; --c-answer:#5ecc71; --c-flag:#ffb77a; --c-value:#4cccb9;
    --c-keyword:#ff678d; --c-op:#08c0ef; --c-punct:#8b8d98; --c-comment:#6f7177; --c-field:#ffcf8a; --c-type:#e08cf0;
    --c-job:#ffca16; --c-verb:#ff678d; --c-agent:#4cccb9; --c-text:#edeef0; --c-unknown:#ff9592;
    display:grid; grid-template-rows:auto auto 1fr auto; background:var(--bg); color:var(--ink); font:14px/1.5 var(--sans); }
  .va code, .va .mono { font-family:var(--mono); font-variant-ligatures:none; font-size:12.5px; }
  .va button, .va select, .va input { font:13px var(--sans); color:var(--ink); background:var(--pane); border:1px solid var(--line); border-radius:6px; padding:3px 9px; min-height:28px; cursor:pointer; }
  .va button:hover { border-color:var(--dim); }
  .va button:disabled { opacity:.4; cursor:default; }
  .va button:focus-visible, .va select:focus-visible, .va input:focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
  .va-bar, .va-cases { display:flex; align-items:center; gap:8px; padding:7px 14px; border-bottom:1px solid var(--line); background:var(--pane); flex-wrap:wrap; }
  .va-title { font-weight:600; margin-right:auto; display:flex; gap:10px; align-items:baseline; }
  .va-title span { font-weight:400; color:var(--faint); font-size:13px; }
  .va-lbl { color:var(--faint); font-size:13px; }
  .va-bar label { display:flex; gap:6px; align-items:center; color:var(--faint); font-size:13px; }
  .va-bar input[type=number] { width:64px; cursor:text; }
  .va-cases { background:var(--bg); }
  .va-cases b { color:var(--c-job); font-family:var(--mono); font-weight:500; }
  .va-body { display:grid; grid-template-columns:1fr 400px; min-height:0; }
  .va-body.closed { grid-template-columns:1fr 40px; }
  .va-term { overflow:auto; padding:12px 16px 24px; min-height:0; }
  .va-scroll > * { margin:0 0 4px; }
  .va-cmd { display:flex; gap:10px; margin-top:10px !important; }
  .va-cmd .va-ps { color:var(--dim); font-family:var(--mono); font-size:13px; white-space:pre; line-height:1.55; }
  .va-cmd pre { margin:0; font:13px/1.55 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; }
  .va-say { color:var(--ink); max-width:80ch; }
  .va-say.dim { color:var(--faint); }
  .va-say.bad { color:var(--back); }
  .va-say.ok { color:var(--done); }
  .va-badge { display:inline-block; font:600 11px/1.4 var(--sans); text-transform:lowercase; border:1px solid currentColor; border-radius:4px; padding:0 5px; margin-right:6px; vertical-align:1px; }
  .va-badge.error, .va-badge.unrouted, .va-badge.stopped { color:var(--back); }
  .va-badge.warning, .va-badge.late { color:var(--warn); }
  .va-badge.note, .va-badge.dropped { color:var(--faint); }
  .va-badge.routed, .va-badge.done, .va-badge.ok { color:var(--done); }
  .va-badge.running { color:var(--run); }
  .va-diag { border-left:2px solid var(--line); padding:2px 0 4px 10px; margin:4px 0 8px !important; }
  .va-diag.error { border-color:var(--back); }
  .va-diag.warning { border-color:var(--warn); }
  .va-diag pre { margin:3px 0; font:12.5px/1.45 var(--mono); white-space:pre; overflow-x:auto; color:var(--faint); font-variant-ligatures:none; }
  .va-diag pre .caret { color:var(--back); }
  .va-diag.warning pre .caret { color:var(--warn); }
  .va-diag .msg { max-width:88ch; }
  .va-diag .hint { color:var(--faint); max-width:88ch; }
  .va-diag .code { color:var(--dim); font-size:12px; }
  .va-diag button { margin-left:8px; min-height:22px; padding:0 7px; font-size:12px; }
  .va-ev { display:grid; grid-template-columns:auto 34px 1fr; gap:8px; align-items:baseline; font-size:13.5px; }
  .va-ev .job { color:var(--c-job); font:12.5px var(--mono); }
  .va-ev .tick { color:var(--dim); font:12px var(--mono); text-align:right; }
  .va-ev.dim .say { color:var(--dim); }
  .va-ev .val { color:var(--c-value); }
  .va-ev.end .say { font-weight:600; }
  .va-ev.child .say { color:var(--faint); }
  .va-table { border-collapse:collapse; margin:4px 0 8px; font-size:13px; }
  .va-table th { text-align:left; font-weight:600; color:var(--faint); padding:2px 12px 2px 0; border-bottom:1px solid var(--line); }
  .va-table td { padding:2px 12px 2px 0; vertical-align:top; }
  .va-promptwrap { margin-top:10px; }
  .va-prompt { display:flex; gap:10px; }
  .va-gutter { color:var(--accent); font:13px/1.55 var(--mono); white-space:pre; user-select:none; }
  .va-editor { position:relative; flex:1; }
  .va-editor pre, .va-editor textarea { margin:0; padding:0; border:0; font:13px/1.55 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; tab-size:2; letter-spacing:0; }
  .va-editor pre { min-height:1.55em; color:var(--ink); }
  .va-editor textarea { position:absolute; inset:0; width:100%; height:100%; resize:none; overflow:hidden; background:transparent; color:transparent; caret-color:var(--ink); outline:none; }
  .va-editor textarea::selection { background:rgba(158,177,255,.35); color:transparent; }
  .va-live { margin:6px 0 0 62px; }
  .va-live .note { color:var(--faint); font-size:13px; }
  .va-menu { margin:6px 0 0 62px; border:1px solid var(--line); border-radius:8px; background:var(--pane); max-width:760px; overflow:hidden; }
  .va-menu .head { padding:5px 10px; font-size:12px; color:var(--faint); border-bottom:1px solid var(--line); }
  .va-mi { display:grid; grid-template-columns:minmax(120px,auto) minmax(0,1fr) auto; gap:4px 12px; padding:4px 10px; cursor:pointer; align-items:baseline; }
  .va-mi[aria-selected=true] { background:#22252d; box-shadow:inset 2px 0 0 var(--accent); }
  .va-mi .lab { font:13px var(--mono); }
  .va-mi .det { font:12px var(--mono); color:var(--dim); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .va-mi .note { grid-column:1 / -1; font-size:12.5px; color:var(--faint); margin-top:-2px; }
  .va-mi .fit { font:600 11px var(--sans); border:1px solid currentColor; border-radius:4px; padding:0 5px; }
  .va-mi .fit.fits { color:var(--done); } .va-mi .fit.warn { color:var(--warn); } .va-mi .fit.map { color:var(--accent); }
  .r-program { color:var(--c-program); } .r-step { color:var(--c-step); } .r-input { color:var(--c-input); } .r-answer { color:var(--c-answer); }
  .r-flag { color:var(--c-flag); } .r-value { color:var(--c-value); } .r-keyword { color:var(--c-keyword); } .r-op { color:var(--c-op); }
  .r-punct { color:var(--c-punct); } .r-comment { color:var(--c-comment); font-style:italic; } .r-field { color:var(--c-field); } .r-type { color:var(--c-type); }
  .r-job { color:var(--c-job); } .r-verb { color:var(--c-verb); font-weight:600; } .r-agent { color:var(--c-agent); } .r-text { color:var(--c-text); }
  .r-unknown { color:var(--c-unknown); text-decoration:underline wavy var(--c-unknown); text-underline-offset:3px; }
  .e-error { text-decoration:underline wavy var(--back); text-underline-offset:3px; }
  .e-warning { text-decoration:underline dotted var(--warn); text-underline-offset:3px; }
  .va-state { border-left:1px solid var(--line); background:var(--pane); display:grid; grid-template-rows:auto 1fr; min-height:0; }
  .va-state > button { border:0; border-bottom:1px solid var(--line); border-radius:0; text-align:left; font-weight:600; background:transparent; padding:8px 12px; }
  .va-body.closed .va-state > button { writing-mode:vertical-rl; border-bottom:0; padding:12px 8px; }
  .va-body.closed .va-statebody { display:none; }
  .va-statebody { overflow-y:auto; overflow-x:hidden; padding:10px 12px 20px; font-size:13px; min-height:0; }
  .va-statebody h4 { margin:12px 0 4px; font-size:12px; text-transform:uppercase; letter-spacing:.04em; color:var(--faint); }
  .va-statebody h4:first-child { margin-top:0; }
  .va-statebody .row { display:flex; gap:8px; align-items:baseline; flex-wrap:wrap; }
  .va-statebody .empty { color:var(--dim); }
  .va-trace { list-style:none; margin:0; padding:0 4px 0 0; max-height:300px; overflow:auto; border:1px solid var(--line); border-radius:6px; }
  .va-trace li { display:grid; grid-template-columns:26px 1fr; gap:6px; padding:2px 0; border-bottom:1px solid #1f2125; }
  .va-trace li .t { color:var(--dim); font:11.5px var(--mono); text-align:right; }
  .va-trace li.fresh { background:rgba(158,177,255,.08); }
  .va-trace li.dim { color:var(--dim); }
  .va-statebody details { margin-top:12px; }
  .va-statebody details pre { font:11.5px/1.4 var(--mono); white-space:pre-wrap; color:var(--faint); }
  .va-foot { padding:5px 14px; border-top:1px solid var(--line); font-size:12.5px; color:var(--faint); display:flex; gap:14px; flex-wrap:wrap; background:var(--pane); }
  .va-foot b { color:var(--ink); font-weight:600; }
  .va-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
  `;

  const TEMPLATE = `
  <div class="va-bar">
    <div class="va-title"><b>fabsh</b><span>a shell pane, ~/tea-fabrika</span></div>
    <span class="va-lbl">clock</span>
    <button type="button" data-act="play" aria-pressed="true">pause</button>
    <button type="button" data-act="step" title="one tick for every job">step</button>
    <select data-act="speed" aria-label="clock speed"><option value="1100">slow</option><option value="550" selected>normal</option><option value="160">fast</option></select>
    <label>seed <input type="number" data-act="seed" value="42" aria-label="seed for new jobs"></label>
    <label><input type="checkbox" data-act="every"> print every event</label>
  </div>
  <div class="va-cases" role="group" aria-label="awkward cases">
    <span class="va-lbl">awkward cases for <b data-fg>no job yet</b>:</span>
    <button type="button" data-inj="ci-rerun">CI reruns</button>
    <button type="button" data-inj="repeat-push">same push twice</button>
    <button type="button" data-inj="late-approval">late approval</button>
    <button type="button" data-inj="person-away">person away</button>
    <button type="button" data-inj="host-restart">host restart</button>
    <button type="button" data-inj="step-crash">a step crashes</button>
  </div>
  <div class="va-body">
    <div class="va-term">
      <div class="va-scroll" role="log" aria-label="scrollback"></div>
      <div class="va-promptwrap">
        <div class="va-prompt">
          <div class="va-gutter" aria-hidden="true">fabsh$</div>
          <div class="va-editor">
            <pre class="va-hl" aria-hidden="true"></pre>
            <textarea class="va-input" rows="1" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-label="fabsh prompt" aria-describedby="va-live"></textarea>
          </div>
        </div>
        <div class="va-menu" role="listbox" aria-label="completions" hidden></div>
        <div class="va-live" id="va-live" aria-live="polite"></div>
      </div>
    </div>
    <aside class="va-state" aria-label="run state">
      <button type="button" data-act="state" aria-expanded="true">state of the job</button>
      <div class="va-statebody"></div>
    </aside>
  </div>
  <div class="va-foot"></div>`;

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  /** fabsh's sentences are sans; a `name` inside one is mono. */
  const prose = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');

  const SLOT_SAYS = {
    start: 'a program, a word of the shell, or a job',
    statement: 'a program, or a word that starts a line',
    program: 'programs',
    target: 'inputs this answer fits, best first',
    'target-input': 'inputs of that step this answer fits, best first',
    answer: 'answers with no route yet',
    flag: 'flags this program takes',
    'flag-value': 'values that fit this flag',
    'map-field': 'fields the input needs',
    'map-value': 'fields of the answer that fit, best first',
    'key-field': 'fields of the answer to key rounds by',
    'job-step': 'steps of this job',
    'job-input': 'inputs you can send by hand',
    'send-field': 'fields of this input',
    reply: 'your answer',
    job: 'jobs',
    type: 'types',
    'route-mod': 'what comes after an answer',
  };

  function mount(root, Flow) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    root.classList.add('va');
    root.innerHTML = TEMPLATE;
    const $ = (s) => root.querySelector(s);
    const term = $('.va-term');
    const scroll = $('.va-scroll');
    const input = $('.va-input');
    const hl = $('.va-hl');
    const gutter = $('.va-gutter');
    const live = $('.va-live');
    const menu = $('.va-menu');
    const stateBody = $('.va-statebody');
    const foot = $('.va-foot');
    const body = $('.va-body');

    // ── the shell's own state ──
    const jobs = new Map(); // name -> { n, run, unsub, text }
    let jobN = 0;
    let fg = null;
    let playing = true;
    let speed = 550;
    let every = false;
    let lastFlowText = null;
    const history = [Flow.samples.keyed, Flow.samples.land, Flow.samples.firstTry];
    let hIndex = history.length;
    let draft = '';
    let menuState = null; // { result, index }
    let liveTimer = null;
    let stateOpen = true;
    let lastSeen = 0;

    const env = () => ({ jobs: Object.fromEntries([...jobs].map(([n, j]) => [n, j.run])), agents: AGENTS, people: PEOPLE, me: ME });

    // ── painting a line from its roles ──
    const paint = (text, spans) => {
      let out = '';
      let at = 0;
      for (const s of spans) {
        if (s.from < at) continue;
        out += esc(text.slice(at, s.from));
        const cls = `r-${s.role}${s.err && s.role !== 'unknown' ? ' e-' + s.err : ''}`;
        const tip = s.reason || s.info;
        out += `<span class="${cls}"${tip ? ` title="${esc(tip)}"` : ''}>${esc(text.slice(s.from, s.to))}</span>`;
        at = s.to;
      }
      return out + esc(text.slice(at));
    };

    const nearBottom = () => term.scrollHeight - term.scrollTop - term.clientHeight < 80;
    const toBottom = () => { term.scrollTop = term.scrollHeight; };
    const add = (html, cls) => {
      const stick = nearBottom();
      const el = document.createElement('div');
      if (cls) el.className = cls;
      el.innerHTML = html;
      scroll.appendChild(el);
      while (scroll.children.length > 900) scroll.removeChild(scroll.firstChild);
      if (stick) toBottom();
      return el;
    };
    const say = (text, tone) => add(prose(text), `va-say${tone ? ' ' + tone : ''}`);

    const diagHtml = (text, d, withFix) => {
      const lineStart = text.lastIndexOf('\n', d.from - 1) + 1;
      const nl = text.indexOf('\n', d.from);
      const lineEnd = nl === -1 ? text.length : nl;
      const shown = text.slice(lineStart, lineEnd);
      const col = d.from - lineStart;
      const width = Math.max(1, Math.min(d.to, lineEnd) - d.from);
      const lineNo = text.slice(0, lineStart).split('\n').length;
      const multi = text.includes('\n');
      const where = multi ? `line ${lineNo}, column ${col + 1}` : `column ${col + 1}`;
      if (d.whole) return `<div class="va-diag ${d.severity}"><div class="msg"><span class="va-badge ${d.severity}">${d.severity}</span>${prose(d.message)} <span class="code mono">${esc(d.code)}</span></div>${d.hint ? `<div class="hint">${prose(d.hint)}</div>` : ''}</div>`;
      const caret = d.severity === 'note' ? '' : `\n<span class="caret">${' '.repeat(col)}${'^'.repeat(width)}</span>`;
      const fix = withFix && d.fix ? `<button type="button" data-fix='${esc(JSON.stringify(d.fix))}'>apply: ${esc(d.fix.text.replace(/^[\s,]+/, '').trim() || 'fix')}</button>` : '';
      return `<div class="va-diag ${d.severity}">
        <div class="msg"><span class="va-badge ${d.severity}">${d.severity}</span>${prose(d.message)} <span class="code mono">${esc(d.code)}, ${where}</span></div>
        ${shown.trim() ? `<pre>${esc(shown)}${caret}</pre>` : ''}
        ${d.hint ? `<div class="hint">${prose(d.hint)}${fix}</div>` : fix ? `<div class="hint">${fix}</div>` : ''}
      </div>`;
    };

    // ── the prompt ──
    const syncPrompt = () => {
      const text = input.value;
      hl.innerHTML = paint(text, Flow.roles(text, env())) + '\n';
      const lines = text.split('\n').length;
      gutter.textContent = ['fabsh$', ...Array.from({ length: lines - 1 }, () => '     >')].join('\n');
    };

    const renderLive = () => {
      const text = input.value;
      if (!text.trim()) { live.innerHTML = ''; return; }
      const c = Flow.check(text, env());
      let ds = c.diagnostics;
      const more = c.kind === 'flow' && Flow.needsMore(text);
      if (more) ds = ds.filter((d) => d.code !== 'syntax' || d.from < text.trimEnd().length - 1);
      ds = ds.filter((d) => !(more && d.code === 'syntax' && /has no `}` yet/.test(d.message)));
      const head = more ? '<div class="note">The line goes on: a <code>{</code> is still open, so Enter starts a new line. Shift+Enter always does.</div>' : '';
      const shown = ds.slice(0, 4).map((d) => diagHtml(text, d, true)).join('');
      const rest = ds.length > 4 ? `<div class="note">and ${ds.length - 4} more</div>` : '';
      const okNote = !ds.length && c.ok && c.kind === 'flow' ? `<div class="note"><span class="va-badge ok">ok</span>the line checks. ${c.flow && Object.keys(c.flow.args).length ? `It takes ${Object.entries(c.flow.args).map(([n, a]) => `<code>--${esc(n)}</code> (${esc(a.type)})`).join(', ')}, so it is a script: save it, then run it.` : 'Enter runs it as a job.'}</div>` : '';
      live.innerHTML = head + shown + rest + okNote;
      if (nearBottom()) toBottom();
    };
    const scheduleLive = () => { clearTimeout(liveTimer); liveTimer = setTimeout(renderLive, 220); };

    const setText = (text, caret) => {
      input.value = text;
      const at = caret == null ? text.length : caret;
      input.setSelectionRange(at, at);
      syncPrompt();
      scheduleLive();
    };

    live.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-fix]');
      if (!b) return;
      const fix = JSON.parse(b.getAttribute('data-fix'));
      const t = input.value;
      setText(t.slice(0, fix.from) + fix.text + t.slice(fix.to), fix.from + fix.text.length);
      renderLive();
      input.focus();
    });

    // ── completion ──
    const closeMenu = () => { menuState = null; menu.hidden = true; menu.innerHTML = ''; };
    const renderMenu = () => {
      if (!menuState) return closeMenu();
      const { result, index } = menuState;
      menu.hidden = false;
      const items = result.items.slice(0, 12);
      menu.innerHTML = `<div class="head">${esc(SLOT_SAYS[result.slot] || 'what fits here')}. Up and Down pick, Tab or Enter takes it, Esc closes.</div>` +
        items.map((it, k) => `<div class="va-mi" role="option" id="va-mi-${k}" data-k="${k}" aria-selected="${k === index}">
          <span class="lab r-${esc(it.kind || 'text')}">${esc(it.label)}</span>
          <span class="det">${esc(it.insert !== it.label ? it.insert : it.detail || '')}</span>
          ${it.fit ? `<span class="fit ${esc(it.fit)}">${it.fit === 'map' ? 'with a map' : it.fit === 'warn' ? 'warning' : 'fits'}</span>` : '<span></span>'}
          ${it.note || (it.insert !== it.label && it.detail) ? `<span class="note">${it.insert !== it.label && it.detail ? `<code>${esc(it.detail)}</code> ` : ''}${prose(it.note || '')}</span>` : ''}
        </div>`).join('') + (result.items.length > 12 ? `<div class="head">and ${result.items.length - 12} more; keep typing to narrow</div>` : '');
      input.setAttribute('aria-activedescendant', `va-mi-${index}`);
      if (nearBottom()) toBottom();

    };
    const takeItem = (it) => {
      const r = menuState ? menuState.result : null;
      const t = input.value;
      const from = r ? r.from : input.selectionStart;
      const to = r ? r.to : input.selectionStart;
      closeMenu();
      setText(t.slice(0, from) + it.insert + t.slice(to), from + it.insert.length);
    };
    const openMenu = (fromTab) => {
      const t = input.value;
      const r = Flow.complete(t, input.selectionStart, env());
      if (!r.items.length) {
        closeMenu();
        if (fromTab) { menu.hidden = false; menu.innerHTML = `<div class="head">${prose(r.hint || 'nothing to complete here')}</div>`; }
        return;
      }
      if (fromTab && r.items.length === 1 && r.items[0].insert !== r.prefix) { menuState = { result: r, index: 0 }; takeItem(r.items[0]); return; }
      menuState = { result: r, index: 0 };
      renderMenu();
    };
    menu.addEventListener('mousedown', (e) => {
      const el = e.target.closest('.va-mi');
      if (!el || !menuState) return;
      e.preventDefault();
      takeItem(menuState.result.items[Number(el.dataset.k)]);
      input.focus();
    });

    // ── running a line ──
    const echo = (text) => add(`<span class="va-ps" aria-hidden="true">${['fabsh$', ...text.split('\n').slice(1).map(() => '     >')].join('\n')}</span><pre>${paint(text, Flow.roles(text, env()))}</pre>`, 'va-cmd');

    const jobLabel = (name) => `[${jobs.get(name).n}]`;
    const setFg = (name) => {
      fg = name;
      $('[data-fg]').textContent = name || 'no job yet';
      renderState();
      renderFoot();
    };

    const evHtml = (name, e) => {
      const j = `<span class="job">${esc(name)}</span><span class="tick">${e.t}</span>`;
      if (e.kind === 'answer') {
        const v = e.value && Object.keys(e.value).length ? ` <code class="val">${esc(Flow.fmt(e.value))}</code>` : '';
        const note = e.note ? ` <span class="dim">(${esc(e.note)})</span>` : '';
        const where = e.mark === 'routed'
          ? `, sent to ${e.to.map((x) => `<code class="${x === 'done' || x === 'stopped' ? 'r-keyword' : 'r-input'}">${esc(x)}</code>`).join(' and ')}${e.cap ? `, ${e.cap.used} of max ${e.cap.max}` : ''}`
          : `: ${prose(e.why || '')}`;
        return `${j}<span class="say"><span class="va-badge ${esc(e.mark)}">${esc(e.mark)}</span><code class="r-step">${esc(e.step)}</code> answered <code class="r-answer">${esc(e.case)}</code>${v}${note}${where}</span>`;
      }
      if (e.kind === 'end') return `${j}<span class="say"><span class="va-badge ${esc(e.end)}">${esc(e.end)}</span>${prose(e.says)}</span>`;
      if (e.kind === 'inject') return `${j}<span class="say"><span class="va-badge warning">awkward</span>${prose(e.says)}</span>`;
      return `${j}<span class="say">${prose(e.says)}</span>`;
    };
    const quietKinds = new Set(['progress', 'arrive']);
    const printEvent = (name, e) => {
      if (e.kind === 'start') return;
      const quiet = quietKinds.has(e.kind) || (e.kind === 'child' && quietKinds.has(e.event.kind));
      if (quiet && !every) return;
      add(evHtml(name, e), `va-ev ${e.kind}${quiet ? ' dim' : ''}`);
    };

    const startJob = (flow, text) => {
      const named = flow.name;
      const name = named || `j${jobN + 1}`;
      const old = jobs.get(name);
      if (old && old.run.status === 'running') {
        say(`A job named \`${name}\` is still running. Stop it with \`stop ${name}\`, or name this one with \`as\`.`, 'bad');
        return;
      }
      let run;
      try { run = Flow.run(flow, {}, { seed: Number($('[data-act=seed]').value) || 42, name }); } catch (e) { say(e.message, 'bad'); return; }
      if (old) old.unsub();
      jobN++;
      const entry = { n: jobN, run, text, unsub: null };
      jobs.set(name, entry);
      entry.unsub = run.on((state, fresh) => {
        for (const e of fresh) printEvent(name, e);
        if (name === fg) renderState(fresh.length);
        renderFoot();
      });
      const what = flow.lone ? Object.values(flow.steps)[0].program : 'a flow';
      const steps = Object.entries(run.flow.steps).map(([n, s]) => `\`${n}\` (${s.program})`).join(', ');
      say(`${jobLabel(name)} \`${name}\` started: ${what === 'a flow' ? '' : `${what}, `}steps ${steps}. Its events print here as the clock ticks; the prompt stays yours.`, 'ok');
      setFg(name);
    };

    const printJobs = () => {
      if (!jobs.size) return say('No jobs yet. Type a flow and press Enter, or press Up for the first try.', 'dim');
      const rows = [...jobs].map(([n, j]) => {
        const s = j.run.state();
        const steps = s.steps.map((x) => `${x.name} ${x.case || x.status}`).join(', ');
        return `<tr><td class="mono">${jobLabel(n)}${n === fg ? '+' : ''}</td><td><code class="r-job">${esc(n)}</code></td><td><span class="va-badge ${esc(s.status)}">${esc(s.status)}</span></td><td class="mono">tick ${s.tick}</td><td class="mono">${esc(steps)}</td></tr>`;
      }).join('');
      add(`<table class="va-table"><tr><th></th><th>job</th><th>state</th><th>clock</th><th>steps</th></tr>${rows}</table>`);
    };

    const printStatus = (name, stepName) => {
      const s = jobs.get(name).run.state();
      const steps = s.steps.filter((x) => !stepName || x.name === stepName);
      const rows = steps.map((x) => `<tr><td><code class="r-step">${esc(x.name)}</code></td><td class="mono">${esc(x.program)} ${esc(x.version)}</td><td>${esc(x.status)}${x.waitingFor ? `, waiting for ${esc(x.waitingFor)}` : ''}</td><td class="mono">${esc(x.case || '')} ${esc(x.value && Object.keys(x.value).length ? Flow.fmt(x.value) : '')}</td><td class="mono">${x.inbox}</td></tr>`).join('');
      add(`<div class="va-say"><code class="r-job">${esc(name)}</code> is <span class="va-badge ${esc(s.status)}">${esc(s.status)}</span> at tick ${s.tick}${s.round ? `, round ${s.round.n} (head ${esc(s.round.value || 'none yet')})` : ''}${s.end ? `. ${prose(s.end.why)}` : ''}</div>
        <table class="va-table"><tr><th>step</th><th>program</th><th>state</th><th>last output</th><th>inbox</th></tr>${rows}</table>
        ${!stepName && s.caps.length ? `<div class="va-say dim">caps: ${s.caps.map((c) => `<code>${esc(c.id)}</code> ${c.used} of ${c.max} used`).join(', ')}</div>` : ''}`);
    };

    const printPrograms = () => {
      const rows = Flow.programs().map((p) => `<tr><td><code class="r-program">${esc(p.name)}</code></td><td>${esc(p.by)}, ${esc(p.host)}</td><td class="mono">${esc(Object.entries(p.args).map(([n, t]) => `--${n} ${t}`).join(' ') || '')}</td><td class="mono">${esc(Object.entries(p.inputs).filter(([, i]) => !i.sentBy).map(([n, i]) => `${n} ${i.type}`).join('; '))}</td><td class="mono">${esc(Object.entries(p.answers).map(([n, t]) => `${n} ${t === '{}' ? '' : t}`).join(' | '))}</td></tr>`).join('');
      add(`<table class="va-table"><tr><th>program</th><th>by</th><th>flags</th><th>inputs</th><th>answers</th></tr>${rows}</table>`);
    };

    const printHelp = () => {
      add(`<div class="va-say">fabsh reads a flow, or one of its own words. Tab completes from what the cursor expects; Up and Down walk the history (three sample scripts are in it).</div>
      <table class="va-table">
        <tr><td><code>build --ticket 7 as b { pushed -> r.check, stuck -> stopped } ...</code></td><td>a flow: checked as you type; Enter runs it as a job</td></tr>
        <tr><td><code>save land</code></td><td>save the last flow line as a script called land</td></tr>
        <tr><td><code>land --ticket 7 as t7</code></td><td>run a script; a script is a program</td></tr>
        <tr><td><code>jobs</code>, <code>t7</code>, <code>t7.b</code></td><td>the jobs; one job's status; one step's status</td></tr>
        <tr><td><code>t7.b.fix --notes "rebase it"</code></td><td>send an input by hand; head comes from the current round when left out</td></tr>
        <tr><td><code>t7.a yes</code></td><td>answer an ask, as ${ME}</td></tr>
        <tr><td><code>stop t7</code>, <code>fg t7</code>, Ctrl-C</td><td>stop a job; bring one forward; Ctrl-C stops the foreground job when the prompt is empty</td></tr>
        <tr><td><code>programs</code>, <code>clear</code></td><td>the programs and their types; clear the scrollback</td></tr>
        <tr><td><code>@scout why?</code></td><td>a message to an agent (pretend here)</td></tr>
      </table>`);
    };

    const printDiags = (text, ds) => {
      const errors = ds.filter((d) => d.severity === 'error').length;
      say(errors ? `fabsh found ${errors} ${errors === 1 ? 'problem' : 'problems'} in this line, so nothing ran.` : 'fabsh has warnings for this line.', errors ? 'bad' : undefined);
      for (const d of ds) add(diagHtml(text, d, false));
    };

    const submit = () => {
      const text = input.value;
      closeMenu();
      clearTimeout(liveTimer);
      live.innerHTML = '';
      setText('');
      if (!text.trim()) { add('<span class="va-ps">fabsh$</span><pre></pre>', 'va-cmd'); return; }
      if (history[history.length - 1] !== text) history.push(text);
      hIndex = history.length;
      draft = '';
      echo(text);
      const c = Flow.check(text, env());
      const cmd = c.command || {};
      if (c.kind !== 'flow' && c.diagnostics.some((d) => d.severity === 'error')) return printDiags(text, c.diagnostics);
      switch (c.kind) {
        case 'help': return printHelp();
        case 'clear': scroll.innerHTML = ''; return;
        case 'programs': return printPrograms();
        case 'jobs': return printJobs();
        case 'status': return printStatus(cmd.job, cmd.step);
        case 'fg': {
          if (!cmd.job) return say(fg ? `The foreground job is \`${fg}\`.` : 'There is no foreground job.');
          setFg(cmd.job);
          return say(`\`${cmd.job}\` is the foreground job; the state panel and the awkward cases follow it.`);
        }
        case 'stop': {
          const r = jobs.get(cmd.job).run.stop('stopped by you');
          if (!r.ok) say(r.diagnostics[0].message, 'bad');
          return;
        }
        case 'save': {
          if (!lastFlowText) return say('There is no flow line to save yet. Type one first.', 'bad');
          const r = Flow.define(cmd.name, lastFlowText);
          if (!r.ok) { say(`\`${cmd.name}\` was not saved: the last flow line has problems.`, 'bad'); for (const d of r.diagnostics) add(diagHtml(lastFlowText, d, false)); return; }
          const p = r.program;
          const takes = Object.entries(p.args).map(([n, t]) => `\`--${n}\` (${t})`).join(', ') || 'nothing';
          say(`Saved \`${p.name}\`, a script, so a program like any other. It takes ${takes}, and answers \`done ${p.answers.done}\` or \`stopped ${p.answers.stopped}\`. Run it: \`${p.name}${Object.keys(p.args).map((n) => ` --${n} 7`).join('')} as t7\`.`, 'ok');
          for (const d of r.diagnostics) add(diagHtml(lastFlowText, d, false));
          return;
        }
        case 'send': {
          const r = jobs.get(cmd.job).run.send(cmd.step, cmd.input, cmd.value, { by: ME });
          if (!r.ok) { for (const d of r.diagnostics) say(`${cmd.step}.${cmd.input} refused it: ${d.message}`, 'bad'); return; }
          const filled = Object.entries(r.filled || {});
          say(`Sent \`${cmd.step}.${cmd.input} ${Flow.fmt(r.value)}\`.${filled.length ? ` ${filled.map(([k, v]) => `\`${k}\` came from the current round: ${v}`).join('; ')}.` : ''} It arrives on the next tick.`, 'ok');
          for (const d of r.diagnostics) say(d.message, 'dim');
          return;
        }
        case 'reply': {
          const r = jobs.get(cmd.job).run.reply(cmd.step, cmd.answer, { as: ME });
          if (!r.ok) say(r.diagnostics[0].message, 'bad');
          return;
        }
        case 'message':
          return say(`In fabsh this line goes to ${cmd.agent}'s inbox exactly as typed, and the agent works behind you. Agents are pretend in this prototype.`, 'dim');
        case 'flow': {
          lastFlowText = text;
          if (!c.ok) return printDiags(text, c.diagnostics);
          const warns = c.diagnostics.filter((d) => d.severity === 'warning');
          const args = Object.entries(c.flow.args);
          if (args.length) {
            for (const d of warns) add(diagHtml(text, d, false));
            return say(`This line checks, and it is a script: it takes ${args.map(([n, a]) => `\`--${n}\` (${a.type})`).join(', ')}, so it cannot run as typed. Save it with \`save land\`, then run \`land ${args.map(([n]) => `--${n} 7`).join(' ')} as t7\`.`);
          }
          for (const d of warns) add(diagHtml(text, d, false));
          return startJob(c.flow, text);
        }
      }
      return undefined;
    };

    // ── keys ──
    input.addEventListener('input', () => {
      syncPrompt();
      scheduleLive();
      if (menuState) openMenu(false);
      hIndex = history.length;
    });
    input.addEventListener('keydown', (e) => {
      const t = input.value;
      const caret = input.selectionStart;
      if (menuState) {
        const n = Math.min(12, menuState.result.items.length);
        if (e.key === 'ArrowDown') { e.preventDefault(); menuState.index = (menuState.index + 1) % n; return renderMenu(); }
        if (e.key === 'ArrowUp') { e.preventDefault(); menuState.index = (menuState.index - 1 + n) % n; return renderMenu(); }
        if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); return takeItem(menuState.result.items[menuState.index]); }
        if (e.key === 'Escape') { e.preventDefault(); return closeMenu(); }
      }
      if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); return openMenu(true); }
      if (e.key === 'Escape') { closeMenu(); return undefined; }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.shiftKey || Flow.needsMore(t)) {
          const indent = Flow.needsMore(t.slice(0, caret)) ? '  ' : '';
          setText(t.slice(0, caret) + '\n' + indent + t.slice(input.selectionEnd), caret + 1 + indent.length);
          return undefined;
        }
        return submit();
      }
      if (e.key === 'c' && e.ctrlKey && !e.metaKey) {
        if (input.selectionStart !== input.selectionEnd && !/Mac/.test(navigator.platform)) return undefined;
        e.preventDefault();
        closeMenu();
        if (t) { echo(t + '^C'); setText(''); live.innerHTML = ''; return undefined; }
        if (fg && jobs.get(fg).run.status === 'running') { echo('^C'); jobs.get(fg).run.stop('stopped by Ctrl-C'); return undefined; }
        echo('^C');
        say('There is no running foreground job to stop.', 'dim');
        return undefined;
      }
      const firstLine = !t.slice(0, caret).includes('\n');
      const lastLine = !t.slice(caret).includes('\n');
      if (e.key === 'ArrowUp' && firstLine && !e.shiftKey) {
        if (hIndex === 0) return undefined;
        e.preventDefault();
        if (hIndex === history.length) draft = t;
        hIndex--;
        setText(history[hIndex]);
        return undefined;
      }
      if (e.key === 'ArrowDown' && lastLine && !e.shiftKey && hIndex < history.length) {
        e.preventDefault();
        hIndex++;
        setText(hIndex === history.length ? draft : history[hIndex]);
      }
      return undefined;
    });
    input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) closeMenu(); }, 150));
    term.addEventListener('mouseup', () => { if (!window.getSelection().toString()) input.focus(); });

    // ── the state panel: the foreground job, whole, on every change ──
    function renderState(freshCount) {
      if (!stateOpen) return;
      if (!fg || !jobs.has(fg)) {
        stateBody.innerHTML = '<p class="empty">No job yet. When one runs, its whole state shows here and changes as the clock ticks: every step, the round, the caps, the sends on the way, and the full trace.</p>';
        return;
      }
      const s = jobs.get(fg).run.state();
      const fresh = typeof freshCount === 'number' ? freshCount : 0;
      const steps = s.steps.map((x) => `<tr><td><code class="r-step">${esc(x.name)}</code></td><td class="mono">${esc(x.program)}</td><td>${esc(x.status)}</td><td class="mono">${esc(x.case || '')}</td><td class="mono">${x.handled}/${x.owed}</td><td class="mono">${x.inbox}</td></tr>${x.value && Object.keys(x.value).length ? `<tr><td></td><td colspan="5" class="mono" style="color:var(--c-value)">${esc(Flow.fmt(x.value))}</td></tr>` : ''}${x.waitingFor ? `<tr><td></td><td colspan="5">waiting for ${esc(x.waitingFor)}: ${esc(x.question || '')}</td></tr>` : ''}`).join('');
      const caps = s.caps.length ? s.caps.map((c) => `<div class="row"><code>${esc(c.route)}</code><span>${c.used} used, ${c.left} left</span></div>`).join('') : '<p class="empty">no route here has a max</p>';
      const pending = s.pending.length ? s.pending.map((p) => `<div class="row"><code>${esc(p.from)}</code> to <code class="r-input">${esc(p.to)}</code> <code style="color:var(--c-value)">${esc(Flow.fmt(p.value))}</code> <span>at tick ${p.at}</span></div>`).join('') : '<p class="empty">nothing on the way</p>';
      const gates = s.gates.length ? s.gates.map((g) => `<div class="row"><code class="r-step">${esc(g.name)}</code> waits for ${esc(g.members.join(', '))}; has ${esc(g.got.join(', ') || 'nothing')}${g.decided ? ', decided' : ''}</div>`).join('') : '';
      const held = Object.entries(s.held || {}).map(([id, why]) => `<div class="row"><code>${esc(id)}</code> held: ${prose(why)}</div>`).join('');
      const trace = s.trace.map((e, k) => {
        const dim = e.kind === 'progress' || e.kind === 'arrive';
        const isFresh = k >= s.trace.length - fresh && fresh > 0;
        const mark = e.mark && e.kind === 'answer' ? `<span class="va-badge ${esc(e.mark)}">${esc(e.mark)}</span>` : e.kind === 'end' ? `<span class="va-badge ${esc(e.end)}">${esc(e.end)}</span>` : '';
        return `<li class="${dim ? 'dim' : ''}${isFresh ? ' fresh' : ''}"><span class="t">${e.t}</span><span>${mark}${prose(e.says)}</span></li>`;
      }).join('');
      const keep = stateBody.scrollTop;
      stateBody.innerHTML = `
        <h4>job</h4>
        <div class="row"><code class="r-job">${esc(s.name)}</code><span class="va-badge ${esc(s.status)}">${esc(s.status)}</span><span>tick ${s.tick}</span><span>seed ${s.seed}</span></div>
        ${s.end ? `<p>${prose(s.end.why)}</p>` : ''}
        <h4>round</h4>
        ${s.round ? `<div class="row"><span>keyed by <code>${esc(s.round.by)}</code>; round ${s.round.n}, head <code style="color:var(--c-value)">${esc(s.round.value || 'none yet')}</code></span></div><div class="row"><span>heads seen: <code>${esc(s.round.seen.join(', ') || 'none')}</code></span></div>` : '<p class="empty">no <code>by</code> on the line, so answers are not matched to rounds</p>'}
        <h4>steps</h4>
        <table class="va-table"><tr><th>step</th><th>program</th><th>state</th><th>last</th><th title="inputs taken / answers owed">took/owes</th><th>inbox</th></tr>${steps}</table>
        ${gates ? `<h4>gates</h4>${gates}` : ''}
        <h4>caps</h4>${caps}
        <h4>sends on the way</h4>${pending}
        ${held ? `<h4>held routes</h4>${held}` : ''}
        <h4>declarations</h4><div class="row"><code>${esc(Object.entries(s.declarations).map(([n, v]) => `${n} ${v}`).join(', '))}</code></div>
        <h4>trace, ${s.trace.length} events</h4>
        <ul class="va-trace">${trace}</ul>
        <details><summary>the state as data</summary><pre>${esc(JSON.stringify({ ...s, trace: `${s.trace.length} events, listed above` }, null, 2))}</pre></details>`;
      const list = stateBody.querySelector('.va-trace');
      if (list) list.scrollTop = list.scrollHeight;
      stateBody.scrollTop = keep;
    }

    function renderFoot() {
      const j = fg && jobs.get(fg);
      const s = j ? j.run.state() : null;
      const running = [...jobs.values()].filter((x) => x.run.status === 'running').length;
      foot.innerHTML = `<span>foreground: <b>${s ? esc(fg) : 'none'}</b>${s ? `, ${esc(s.status)}, tick ${s.tick}` : ''}</span><span>${jobs.size} ${jobs.size === 1 ? 'job' : 'jobs'}, ${running} running</span><span>clock ${playing ? 'running' : 'paused'}</span><span>Tab completes, Up brings back history, Ctrl-C stops the foreground job</span>`;
      for (const b of root.querySelectorAll('[data-inj]')) b.disabled = !s;
    }

    // ── the bar ──
    let acc = 0;
    let last = performance.now();
    let raf = 0;
    const loop = (now) => {
      acc += now - last;
      last = now;
      if (playing && acc >= speed) {
        acc = 0;
        for (const j of jobs.values()) if (!j.run.quiet()) j.run.tick();
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    root.addEventListener('click', (e) => {
      const b = e.target.closest('button, input[type=checkbox]');
      if (!b || !root.contains(b)) return;
      const act = b.dataset.act;
      if (act === 'play') { playing = !playing; b.textContent = playing ? 'pause' : 'play'; b.setAttribute('aria-pressed', String(playing)); renderFoot(); }
      if (act === 'step') { for (const j of jobs.values()) if (!j.run.quiet()) j.run.tick(); }
      if (act === 'every') every = b.checked;
      if (act === 'state') { stateOpen = !stateOpen; body.classList.toggle('closed', !stateOpen); b.setAttribute('aria-expanded', String(stateOpen)); b.textContent = stateOpen ? 'state of the job' : 'state'; renderState(); }
      if (b.dataset.inj && fg) {
        const r = jobs.get(fg).run.inject(b.dataset.inj);
        if (!r.ok) say(`That awkward case did nothing for \`${fg}\` right now; the trace says why.`, 'dim');
      }
      if (b.tagName === 'BUTTON') input.focus();
    });
    $('[data-act=speed]').addEventListener('change', (e) => { speed = Number(e.target.value); });

    // ── hello ──
    say('fabsh, the shell. Type a flow and it is colored and checked as you type; Tab completes; Enter runs a clean line as a job.');
    say('Press Up to bring back land.fabsh as first typed (it has three mistakes), Up again for the fixed one, and once more for one with rounds, a gate and an ask. Type `help` for every word.', 'dim');
    renderState();
    renderFoot();
    syncPrompt();
    setTimeout(() => input.focus(), 0);

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(liveTimer);
      for (const j of jobs.values()) { j.unsub(); if (j.run.status === 'running') j.run.stop('the page switched variants'); }
      style.remove();
      root.classList.remove('va');
      root.innerHTML = '';
    };
  }

  window.Variants = window.Variants || {};
  window.Variants.A = { name: 'Classic shell with jobs', mount };
})();
