// PROTOTYPE, never merged: five ways fabsh could write, run and steer a flow.
// variant-b.js: "Live blocks", the Warp and Jupyter model: each line you send becomes a block that stays and updates in place.
(function () {
  'use strict';

  const ME = '@owner';
  const AGENTS = ['@scout'];
  const PEOPLE = ['@owner', '@scout'];

  const CSS = `
  .vb { --bg:#111113; --card:#18191b; --card2:#1d1e21; --sunk:#0c0d0e; --ink:#edeef0; --faint:#b0b4ba; --dim:#80838d; --line:#2b2d31; --line2:#363a3f;
    --accent:#9eb1ff; --run:#ffca16; --done:#71d083; --back:#ff9592; --warn:#ffca16;
    --c-program:#b494ff; --c-step:#e08cf0; --c-input:#ffa359; --c-answer:#5ecc71; --c-flag:#ffb77a; --c-value:#4cccb9;
    --c-keyword:#ff678d; --c-op:#08c0ef; --c-punct:#8b8d98; --c-comment:#6f7177; --c-field:#ffcf8a; --c-type:#e08cf0;
    --c-job:#ffca16; --c-verb:#ff678d; --c-agent:#4cccb9; --c-text:#edeef0; --c-unknown:#ff9592;
    display:grid; grid-template-rows:auto 1fr auto; background:var(--bg); color:var(--ink); font:14px/1.5 var(--sans); }
  .vb code, .vb .mono { font-family:var(--mono); font-variant-ligatures:none; font-size:12.5px; }
  .vb button, .vb select, .vb input, .vb textarea.field { font:13px var(--sans); color:var(--ink); background:var(--card2); border:1px solid var(--line2); border-radius:6px; padding:2px 9px; min-height:26px; }
  .vb button { cursor:pointer; }
  .vb button:hover:not(:disabled) { border-color:var(--dim); }
  .vb button:disabled { opacity:.4; cursor:default; }
  .vb button.primary { background:#2a3352; border-color:#4a5a92; }
  .vb button.small, .vb select.small { min-height:22px; padding:0 7px; font-size:12px; }
  .vb :focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
  .vb input[type=number] { width:70px; }
  .vb-top { display:flex; align-items:center; gap:12px; padding:7px 16px; border-bottom:1px solid var(--line); background:var(--card); }
  .vb-top b { font-weight:600; }
  .vb-top .sub { color:var(--faint); font-size:13px; margin-right:auto; }
  .vb-top .count { color:var(--faint); font-size:13px; }
  .vb-list { overflow-y:auto; min-height:0; padding:14px 16px 20px; display:flex; flex-direction:column; gap:12px; }
  .vb-blk { border:1px solid var(--line); border-radius:10px; background:var(--card); position:relative; flex:none; }
  .vb-blk.run { border-left:3px solid var(--run); }
  .vb-blk.run.done { border-left-color:var(--done); }
  .vb-blk.run.stopped { border-left-color:var(--back); }
  .vb-blk.draft { border-left:3px solid var(--accent); }
  .vb-blk.draft.bad { border-left-color:var(--back); }
  .vb-blk.info { border-left:3px solid var(--line2); }
  .vb-blk.flash { box-shadow:0 0 0 2px var(--accent); transition:box-shadow .2s; }
  .vb-head { display:flex; align-items:center; gap:8px; padding:6px 10px 6px 8px; border-bottom:1px solid var(--line); flex-wrap:wrap; position:relative; }
  .vb-blk.collapsed .vb-head { border-bottom:0; }
  .vb-n { font:12px var(--mono); color:var(--dim); min-width:30px; }
  .vb-kind { font-size:12px; color:var(--faint); }
  .vb-name { font:600 13.5px var(--mono); }
  .vb-name.job { color:var(--c-job); }
  .vb-meta { color:var(--faint); font-size:13px; }
  .vb-head .grow { flex:1; }
  .vb-body { padding:8px 12px 10px; }
  .vb-blk.collapsed .vb-body { display:none; }
  .vb-sum { display:none; padding:0 12px 7px 46px; font-size:13px; color:var(--faint); }
  .vb-blk.collapsed .vb-sum { display:block; }
  .vb-badge { display:inline-block; font:600 11px/1.45 var(--sans); border:1px solid currentColor; border-radius:4px; padding:0 5px; white-space:nowrap; }
  .vb-badge.error, .vb-badge.unrouted, .vb-badge.stopped, .vb-badge.crashed { color:var(--back); }
  .vb-badge.warning, .vb-badge.late, .vb-badge.awkward, .vb-badge.waiting { color:var(--warn); }
  .vb-badge.note, .vb-badge.dropped, .vb-badge.idle, .vb-badge.dim { color:var(--faint); }
  .vb-badge.routed, .vb-badge.done, .vb-badge.ok, .vb-badge.answered { color:var(--done); }
  .vb-badge.running, .vb-badge.working { color:var(--run); }
  .vb-badge.draft, .vb-badge.saved, .vb-badge.you { color:var(--accent); }
  .vb-line { margin:0; font:13px/1.55 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; background:var(--sunk); border:1px solid var(--line); border-radius:6px; padding:6px 10px; }
  .vb-small { font-size:12.5px; color:var(--faint); }
  .vb-p { margin:6px 0; max-width:90ch; }
  .vb-p.bad { color:var(--back); }
  .vb-p.ok { color:var(--done); }
  /* the editor: a colored pre under a clear textarea */
  .vb-ed { position:relative; }
  .vb-ed-row { display:flex; background:var(--sunk); border:1px solid var(--line); border-radius:6px; }
  .vb-ed.prompt .vb-ed-row { background:transparent; border:0; }
  .vb-ed-gut { margin:0; padding:6px 8px 6px 10px; color:var(--dim); font:13px/1.55 var(--mono); text-align:right; user-select:none; border-right:1px solid var(--line); white-space:pre; }
  .vb-ed.prompt .vb-ed-gut { border:0; color:var(--accent); padding:0 10px 0 0; }
  .vb-ed-area { position:relative; flex:1; }
  .vb-ed-area pre, .vb .vb-ed-area textarea { margin:0; padding:6px 10px; border:0; font:13px/1.55 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; tab-size:2; letter-spacing:0; }
  .vb-ed.prompt .vb-ed-area pre, .vb .vb-ed.prompt .vb-ed-area textarea { padding:0; }
  .vb-ed-area pre { min-height:1.55em; color:var(--ink); }
  .vb .vb-ed-area textarea { position:absolute; inset:0; width:100%; height:100%; resize:none; overflow:hidden; background:transparent; color:transparent; caret-color:var(--ink); outline:none; border-radius:0; min-height:0; }
  .vb-ed-area textarea::selection { background:rgba(158,177,255,.35); color:transparent; }
  .vb-ed-area:focus-within { box-shadow:0 0 0 1px var(--accent); border-radius:5px; }
  .vb-ed.prompt .vb-ed-area:focus-within { box-shadow:none; }
  .vb-menu { position:absolute; left:40px; right:0; z-index:30; border:1px solid var(--line2); border-radius:8px; background:#1b1c1f; max-width:760px; overflow:hidden; box-shadow:0 8px 28px rgba(0,0,0,.5); top:100%; margin-top:4px; }
  .vb-ed.prompt .vb-menu { top:auto; bottom:100%; margin:0 0 6px; }
  .vb-menu .head { padding:5px 10px; font-size:12px; color:var(--faint); border-bottom:1px solid var(--line); }
  .vb-mi { display:grid; grid-template-columns:minmax(120px,auto) minmax(0,1fr) auto; gap:2px 12px; padding:4px 10px; cursor:pointer; align-items:baseline; }
  .vb-mi[aria-selected=true] { background:#25283a; box-shadow:inset 2px 0 0 var(--accent); }
  .vb-mi .lab { font:13px var(--mono); }
  .vb-mi .det { font:12px var(--mono); color:var(--dim); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .vb-mi .note { grid-column:1 / -1; font-size:12.5px; color:var(--faint); }
  .vb-mi .fit { font:600 11px var(--sans); border:1px solid currentColor; border-radius:4px; padding:0 5px; }
  .vb-mi .fit.fits { color:var(--done); } .vb-mi .fit.warn { color:var(--warn); } .vb-mi .fit.map { color:var(--accent); }
  .vb .r-program { color:var(--c-program); } .vb .r-step { color:var(--c-step); } .vb .r-input { color:var(--c-input); } .vb .r-answer { color:var(--c-answer); }
  .vb .r-flag { color:var(--c-flag); } .vb .r-value { color:var(--c-value); } .vb .r-keyword { color:var(--c-keyword); } .vb .r-op { color:var(--c-op); }
  .vb .r-punct { color:var(--c-punct); } .vb .r-comment { color:var(--c-comment); font-style:italic; } .vb .r-field { color:var(--c-field); } .vb .r-type { color:var(--c-type); }
  .vb .r-job { color:var(--c-job); } .vb .r-verb { color:var(--c-verb); font-weight:600; } .vb .r-agent { color:var(--c-agent); } .vb .r-text { color:var(--c-text); }
  .vb .r-unknown { color:var(--c-unknown); text-decoration:underline wavy var(--c-unknown); text-underline-offset:3px; }
  .vb .e-error { text-decoration:underline wavy var(--back); text-underline-offset:3px; }
  .vb .e-warning { text-decoration:underline dotted var(--warn); text-underline-offset:3px; }
  .vb .val { color:var(--c-value); }
  /* draft cards */
  .vb-cards { display:flex; flex-direction:column; gap:6px; margin-top:8px; }
  .vb-card { border:1px solid var(--line); border-left:3px solid var(--back); border-radius:6px; padding:6px 10px; background:var(--card2); }
  .vb-card.warning { border-left-color:var(--warn); }
  .vb-card.note { border-left-color:var(--line2); }
  .vb-card .msg { display:flex; gap:8px; align-items:baseline; }
  .vb-card .where { color:var(--dim); font-size:12px; margin-left:auto; white-space:nowrap; }
  .vb-card pre { margin:4px 0; font:12.5px/1.45 var(--mono); white-space:pre; overflow-x:auto; color:var(--faint); cursor:pointer; }
  .vb-card pre .caret { color:var(--back); }
  .vb-card.warning pre .caret { color:var(--warn); }
  .vb-card .hint { color:var(--faint); font-size:13px; display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
  .vb-foot { margin-top:10px; padding-top:8px; border-top:1px dashed var(--line); display:flex; flex-direction:column; gap:6px; }
  .vb-row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
  .vb-row label { display:flex; gap:5px; align-items:center; font-size:13px; color:var(--faint); }
  .vb-row input[type=text] { width:110px; font-family:var(--mono); font-size:12.5px; }
  /* run block */
  .vb-ask { display:flex; gap:10px; align-items:center; flex-wrap:wrap; border:1px solid var(--warn); border-radius:8px; padding:8px 12px; margin:8px 0; background:rgba(255,202,22,.06); }
  .vb-ask .q { font-weight:600; }
  .vb-ask button { min-width:64px; }
  .vb-grid { display:grid; grid-template-columns:minmax(0,1fr) 300px; gap:14px; margin-top:8px; }
  .vb-tbl { width:100%; border-collapse:collapse; font-size:13px; }
  .vb-tbl th { text-align:left; font-weight:600; font-size:12px; color:var(--faint); padding:3px 10px 3px 0; border-bottom:1px solid var(--line); white-space:nowrap; }
  .vb-tbl td { padding:4px 10px 4px 0; vertical-align:top; border-bottom:1px solid #202226; }
  .vb-tbl tr.gate td:first-child code { color:var(--c-keyword); }
  .vb-tbl .v { display:block; color:var(--c-value); font:12px var(--mono); word-break:break-word; }
  .vb-cap { display:block; white-space:nowrap; }
  .vb-cap.out { color:var(--back); }
  .vb-now h5 { margin:0 0 3px; font-size:11.5px; text-transform:uppercase; letter-spacing:.05em; color:var(--faint); font-weight:600; }
  .vb-now section { margin-bottom:10px; font-size:13px; }
  .vb-now .empty { color:var(--dim); }
  .vb-now ul { list-style:none; margin:0; padding:0; }
  .vb-now li { padding:1px 0; }
  .vb-bar { display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-top:8px; padding-top:8px; border-top:1px dashed var(--line); }
  .vb-bar .lbl { color:var(--faint); font-size:13px; }
  .vb-form { margin-top:8px; border:1px solid var(--line2); border-radius:8px; padding:8px 12px; background:var(--card2); }
  .vb-form h4 { margin:0 0 6px; font-size:13.5px; font-weight:600; display:flex; gap:8px; align-items:baseline; flex-wrap:wrap; }
  .vb-form .fld { display:grid; grid-template-columns:120px minmax(0,1fr); gap:4px 10px; align-items:start; margin:5px 0; }
  .vb-form .fld > span { font:12.5px var(--mono); color:var(--c-field); padding-top:4px; }
  .vb-form .fld input[type=text], .vb-form .fld textarea { width:100%; font:12.5px var(--mono); }
  .vb-form .fld textarea { min-height:44px; resize:vertical; }
  .vb-form .fld .why { grid-column:2; font-size:12px; color:var(--faint); margin-top:-2px; }
  .vb-notes { list-style:none; margin:8px 0 0; padding:0; font-size:13px; }
  .vb-notes:empty { display:none; }
  .vb-notes li { padding:1px 0; color:var(--faint); }
  .vb-notes li .t { font:11.5px var(--mono); color:var(--dim); margin-right:6px; }
  .vb-notes li.bad { color:var(--back); }
  .vb-end { margin-top:8px; padding:6px 10px; border-radius:6px; border:1px solid var(--line2); }
  .vb-end.done { border-color:var(--done); }
  .vb-end.stopped { border-color:var(--back); }
  .vb-trace { margin-top:8px; }
  .vb-trace summary, .vb-data summary { cursor:pointer; font-size:13px; color:var(--faint); }
  .vb-trace ol { list-style:none; margin:6px 0 0; padding:0; max-height:220px; overflow:auto; border:1px solid var(--line); border-radius:6px; }
  .vb-trace li { display:grid; grid-template-columns:30px 78px minmax(0,1fr); gap:6px; padding:2px 6px; border-bottom:1px solid #1f2125; font-size:12.5px; align-items:baseline; }
  .vb-trace li .t { color:var(--dim); font:11.5px var(--mono); text-align:right; }
  .vb-trace li.quiet { color:var(--dim); }
  .vb-trace li.fresh { background:rgba(158,177,255,.08); }
  .vb-data { margin-top:4px; }
  .vb-data pre { font:11.5px/1.4 var(--mono); white-space:pre-wrap; color:var(--faint); max-height:260px; overflow:auto; }
  .vb-pop { position:absolute; right:8px; top:100%; z-index:40; min-width:300px; max-width:380px; border:1px solid var(--line2); border-radius:8px; background:#1b1c1f; box-shadow:0 10px 30px rgba(0,0,0,.55); padding:4px 0; }
  .vb-pop .sec { padding:6px 12px 2px; font-size:11.5px; text-transform:uppercase; letter-spacing:.05em; color:var(--dim); }
  .vb-pop button { all:unset; display:block; width:100%; box-sizing:border-box; padding:5px 12px; cursor:pointer; font:13px var(--sans); color:var(--ink); }
  .vb-pop button:hover, .vb-pop button:focus { background:#25283a; outline:none; }
  .vb-pop button[aria-disabled=true] { color:var(--dim); cursor:default; }
  .vb-pop button .d { display:block; font-size:12px; color:var(--faint); }
  .vb-info table { border-collapse:collapse; font-size:13px; }
  .vb-info td, .vb-info th { padding:2px 14px 2px 0; text-align:left; vertical-align:top; }
  .vb-info th { color:var(--faint); font-weight:600; font-size:12px; border-bottom:1px solid var(--line); }
  .vb-prompt { border-top:1px solid var(--line); background:var(--card); padding:8px 16px 8px; }
  .vb-starters { display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-bottom:6px; }
  .vb-starters .lbl { color:var(--faint); font-size:12.5px; }
  .vb-plive { margin-top:5px; font-size:13px; color:var(--faint); min-height:1.5em; display:flex; gap:8px; align-items:baseline; flex-wrap:wrap; }
  .vb-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
  `;

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  /** fabsh's sentences are sans; a `name` inside one is mono. */
  const prose = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
  const badge = (cls, word) => `<span class="vb-badge ${esc(cls)}">${esc(word || cls)}</span>`;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;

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
    member: 'steps for the gate',
    'member-answer': 'answers of that step',
    'route-mod': 'what comes after an answer',
  };

  const CASES = {
    'ci-rerun': ['CI reruns', 'CI goes green, then a rerun says red on the same sha.'],
    'repeat-push': ['the same push twice', 'build sends the same pushed twice; the second should be dropped.'],
    'late-approval': ['a late approval', 'build pushes a new head, then an approval for the old head arrives.'],
    'person-away': ['the person is away', 'the asked person never answers.'],
    'host-restart': ['the host restarts', 'every step resumes from its journal, and ci comes back as 2.0.0.'],
    'step-crash': ['a step crashes', 'the busiest step answers error.'],
  };

  const STARTERS = [
    { key: 'firstTry', label: 'land, first try', note: 'three mistakes', name: 'land', seed: 42 },
    { key: 'land', label: 'land, fixed', note: 'one warning', name: 'land', seed: 42 },
    { key: 'keyed', label: 'land2: rounds, a gate, an ask', note: 'seed 6 reaches the ask', name: 'land2', seed: 6 },
    { key: 'pipe', label: 'a pipe', note: 'runs as it is', name: 'piped', seed: 42 },
  ];

  const SPEEDS = [['slow', 1100], ['normal', 550], ['fast', 160]];

  function mount(root, Flow) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    root.classList.add('vb');
    root.innerHTML = `
      <div class="vb-top">
        <b>fabsh</b><span class="sub">live blocks, ~/tea-fabrika. Each line you send becomes a block that stays and keeps updating.</span>
        <span class="count" data-count></span>
        <button type="button" data-act="pauseall">pause every clock</button>
        <button type="button" data-act="collapseall">collapse every block</button>
      </div>
      <div class="vb-list" role="feed" aria-label="blocks"></div>
      <div class="vb-prompt">
        <div class="vb-starters" role="group" aria-label="start a draft from a sample">
          <span class="lbl">start a draft from:</span>
          ${STARTERS.map((s, k) => `<button type="button" class="small" data-starter="${k}" title="${esc(s.note)}">${esc(s.label)}</button>`).join('')}
        </div>
        <div data-prompt></div>
        <div class="vb-plive" id="vb-plive" aria-live="polite"></div>
      </div>
      <div class="vb-sr" aria-live="polite" data-say></div>`;
    const $ = (s) => root.querySelector(s);
    const list = $('.vb-list');
    const plive = $('.vb-plive');
    const srSay = $('[data-say]');
    const count = $('[data-count]');

    // ── state ──
    const blocks = []; // every block, in order
    let blockN = 0;
    const jobs = new Map(); // job name -> its newest run block
    let lastDraft = null;
    let raf = 0;
    let lastNow = performance.now();
    const timers = new Set();
    const history = [];
    let hIndex = 0;
    let hDraft = '';
    let openPop = null;
    let walking = false; // true while Up or Down puts history into the prompt

    const env = () => ({ jobs: Object.fromEntries([...jobs].map(([n, b]) => [n, b.run])), agents: AGENTS, people: PEOPLE, me: ME });
    const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; };
    const clearLater = (id) => { clearTimeout(id); timers.delete(id); };
    let sayTimer = 0;
    const announce = (text) => { srSay.textContent = ''; clearLater(sayTimer); sayTimer = later(() => { srSay.textContent = text.replace(/`/g, ''); }, 30); };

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
    const painted = (text) => paint(text, Flow.roles(text, env()));

    // ── the editor: shared by the prompt and every draft block ──
    let edN = 0;
    function makeEditor(o) {
      const id = `vb-ed-${++edN}`;
      const box = document.createElement('div');
      box.className = `vb-ed${o.prompt ? ' prompt' : ''}`;
      box.innerHTML = `
        <div class="vb-ed-row">
          <pre class="vb-ed-gut" aria-hidden="true"></pre>
          <div class="vb-ed-area">
            <pre class="vb-ed-hl" aria-hidden="true"></pre>
            <textarea rows="1" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-label="${esc(o.label)}" aria-autocomplete="list" aria-controls="${id}-menu"></textarea>
          </div>
        </div>
        <div class="vb-menu" id="${id}-menu" role="listbox" aria-label="completions" hidden></div>`;
      const ta = box.querySelector('textarea');
      const hl = box.querySelector('.vb-ed-hl');
      const gut = box.querySelector('.vb-ed-gut');
      const menu = box.querySelector('.vb-menu');
      if (o.describedBy) ta.setAttribute('aria-describedby', o.describedBy);
      let ms = null; // { result, index }

      const sync = () => {
        const text = ta.value;
        hl.innerHTML = painted(text) + '\n';
        const n = text.split('\n').length;
        gut.textContent = o.prompt ? ['fabsh$', ...Array.from({ length: n - 1 }, () => '     >')].join('\n') : Array.from({ length: n }, (_, k) => String(k + 1)).join('\n');
      };
      const closeMenu = () => { ms = null; menu.hidden = true; menu.innerHTML = ''; ta.removeAttribute('aria-activedescendant'); };
      const renderMenu = () => {
        if (!ms) return closeMenu();
        const { result, index } = ms;
        const items = result.items.slice(0, 10);
        menu.hidden = false;
        menu.innerHTML = `<div class="head">${esc(SLOT_SAYS[result.slot] || 'what fits here')}. Up and Down pick, Tab or Enter takes it, Esc closes.</div>` +
          items.map((it, k) => `<div class="vb-mi" role="option" id="${id}-o${k}" data-k="${k}" aria-selected="${k === index}">
            <span class="lab r-${esc(it.kind || 'text')}">${esc(it.label)}</span>
            <span class="det">${esc(it.insert !== it.label ? it.insert : it.detail || '')}</span>
            ${it.fit ? `<span class="fit ${esc(it.fit)}">${it.fit === 'map' ? 'with a map' : it.fit === 'warn' ? 'warning' : 'fits'}</span>` : '<span></span>'}
            ${it.note ? `<span class="note">${prose(it.note)}</span>` : ''}
          </div>`).join('') + (result.items.length > 10 ? `<div class="head">and ${result.items.length - 10} more; keep typing to narrow</div>` : '');
        ta.setAttribute('aria-activedescendant', `${id}-o${index}`);
        return undefined;
      };
      const set = (text, caret) => {
        ta.value = text;
        const at = caret == null ? text.length : caret;
        ta.setSelectionRange(at, at);
        sync();
        if (o.onInput) o.onInput(text);
      };
      const take = (it) => {
        const r = ms ? ms.result : null;
        const t = ta.value;
        const from = r ? r.from : ta.selectionStart;
        const to = r ? r.to : ta.selectionStart;
        closeMenu();
        set(t.slice(0, from) + it.insert + t.slice(to), from + it.insert.length);
      };
      const open = (fromTab) => {
        const r = Flow.complete(ta.value, ta.selectionStart, env());
        if (!r.items.length) {
          closeMenu();
          if (fromTab) { menu.hidden = false; menu.innerHTML = `<div class="head">${prose(r.hint || 'nothing to complete here')}</div>`; }
          return;
        }
        ms = { result: r, index: 0 };
        if (fromTab && r.items.length === 1 && r.items[0].insert !== r.prefix) { take(r.items[0]); return; }
        renderMenu();
      };
      menu.addEventListener('mousedown', (e) => {
        const el = e.target.closest('.vb-mi');
        if (!el || !ms) return;
        e.preventDefault();
        take(ms.result.items[Number(el.dataset.k)]);
        ta.focus();
      });
      ta.addEventListener('input', () => { sync(); if (o.onInput) o.onInput(ta.value); if (ms) open(false); });
      ta.addEventListener('blur', () => later(() => { if (document.activeElement !== ta) closeMenu(); }, 150));
      ta.addEventListener('keydown', (e) => {
        if (ms) {
          const n = Math.min(10, ms.result.items.length);
          if (e.key === 'ArrowDown') { e.preventDefault(); ms.index = (ms.index + 1) % n; renderMenu(); return; }
          if (e.key === 'ArrowUp') { e.preventDefault(); ms.index = (ms.index - 1 + n) % n; renderMenu(); return; }
          if (e.key === 'Tab' || (e.key === 'Enter' && !e.metaKey && !e.ctrlKey)) { e.preventDefault(); take(ms.result.items[ms.index]); return; }
          if (e.key === 'Escape') { e.preventDefault(); closeMenu(); return; }
        }
        // Tab completes when there is text before the caret; on an empty line it moves focus as usual.
        if (e.key === 'Tab' && !e.shiftKey && ta.value.slice(0, ta.selectionStart).trim()) { e.preventDefault(); open(true); return; }
        if (e.key === 'Escape' && !menu.hidden) { closeMenu(); return; }
        if (o.onKey && o.onKey(e, ta)) return;
        if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          if (o.prompt && !e.shiftKey && !Flow.needsMore(ta.value)) { o.onSubmit(ta.value); return; }
          const t = ta.value;
          const c = ta.selectionStart;
          const indent = Flow.needsMore(t.slice(0, c)) ? '  ' : '';
          set(t.slice(0, c) + '\n' + indent + t.slice(ta.selectionEnd), c + 1 + indent.length);
        }
      });
      sync();
      return {
        el: box, ta, set, sync, closeMenu,
        get: () => ta.value,
        focusAt: (at) => { ta.focus(); ta.setSelectionRange(at, at); },
      };
    }

    // ── blocks: the frame every block shares ──
    const reveal = (b) => {
      if (b.collapsed) setCollapsed(b, false);
      b.el.scrollIntoView({ block: 'nearest' });
      b.el.classList.add('flash');
      later(() => b.el.classList.remove('flash'), 900);
    };

    function newBlock(kind, label) {
      const b = { id: ++blockN, kind, collapsed: false };
      const el = document.createElement('article');
      el.className = `vb-blk ${kind}`;
      el.setAttribute('aria-label', `block ${b.id}, ${label}`);
      el.innerHTML = `
        <div class="vb-head">
          <span class="vb-n" aria-hidden="true">[${b.id}]</span>
          <span class="vb-kind">${esc(kind)}</span>
          <span data-title></span>
          <span class="grow"></span>
          <span data-tools class="vb-row"></span>
          <button type="button" class="small" data-b="collapse" aria-expanded="true" title="collapse or expand this block">collapse</button>
          <button type="button" class="small" data-b="menu" aria-haspopup="menu" aria-expanded="false" title="what this block can do">more</button>
        </div>
        <div class="vb-sum" data-sum></div>
        <div class="vb-body"></div>`;
      b.el = el;
      b.title = el.querySelector('[data-title]');
      b.tools = el.querySelector('[data-tools]');
      b.sum = el.querySelector('[data-sum]');
      b.body = el.querySelector('.vb-body');
      b.menuBtn = el.querySelector('[data-b=menu]');
      b.colBtn = el.querySelector('[data-b=collapse]');
      b.colBtn.addEventListener('click', () => setCollapsed(b, !b.collapsed));
      b.menuBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePop(b); });
      list.appendChild(el);
      blocks.push(b);
      later(() => { list.scrollTop = list.scrollHeight; }, 0);
      renderCount();
      return b;
    }

    function setCollapsed(b, on) {
      b.collapsed = on;
      b.el.classList.toggle('collapsed', on);
      b.colBtn.textContent = on ? 'expand' : 'collapse';
      b.colBtn.setAttribute('aria-expanded', String(!on));
      if (b.renderSum) b.renderSum();
    }

    function removeBlock(b) {
      if (b.kind === 'run' && b.run.status === 'running') return;
      if (openPop && openPop.b === b) closePop();
      if (b.dispose) b.dispose();
      b.el.remove();
      blocks.splice(blocks.indexOf(b), 1);
      if (lastDraft === b) lastDraft = [...blocks].reverse().find((x) => x.kind === 'draft') || null;
      renderCount();
      refreshLiveInfos();
    }

    // the block menu: a small popover of actions
    function closePop() {
      if (!openPop) return;
      openPop.pop.remove();
      openPop.b.menuBtn.setAttribute('aria-expanded', 'false');
      openPop = null;
    }
    function togglePop(b) {
      const was = openPop && openPop.b === b;
      closePop();
      if (was) return;
      const items = b.menu();
      const pop = document.createElement('div');
      pop.className = 'vb-pop';
      pop.setAttribute('role', 'menu');
      pop.setAttribute('aria-label', `block ${b.id} actions`);
      pop.innerHTML = items.map((it, k) => (it.section
        ? `<div class="sec" role="presentation">${esc(it.section)}</div>`
        : `<button type="button" role="menuitem" data-k="${k}"${it.disabled ? ' aria-disabled="true"' : ''}>${esc(it.label)}${it.note ? `<span class="d">${prose(it.note)}</span>` : ''}</button>`)).join('');
      pop.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-k]');
        if (!btn) return;
        e.stopPropagation();
        const it = items[Number(btn.dataset.k)];
        if (it.disabled) return;
        closePop();
        b.menuBtn.focus();
        it.act();
      });
      pop.addEventListener('keydown', (e) => {
        const bs = [...pop.querySelectorAll('button')];
        const k = bs.indexOf(document.activeElement);
        if (e.key === 'ArrowDown') { e.preventDefault(); bs[(k + 1) % bs.length].focus(); }
        if (e.key === 'ArrowUp') { e.preventDefault(); bs[(k - 1 + bs.length) % bs.length].focus(); }
        if (e.key === 'Escape') { e.preventDefault(); closePop(); b.menuBtn.focus(); }
      });
      b.el.querySelector('.vb-head').appendChild(pop);
      b.menuBtn.setAttribute('aria-expanded', 'true');
      openPop = { b, pop };
      pop.scrollIntoView({ block: 'nearest' });
      const first = pop.querySelector('button');
      if (first) first.focus();
    }
    const onDocClick = (e) => { if (openPop && !openPop.pop.contains(e.target)) closePop(); };
    document.addEventListener('click', onDocClick);

    function note(b, text, bad) {
      if (b.addNote) b.addNote(text, bad);
      announce(text);
    }
    const copyText = (text, b, what) => {
      const fallback = () => {
        const t = document.createElement('textarea');
        t.value = text;
        root.appendChild(t);
        t.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        t.remove();
        note(b, ok ? `Copied ${what}.` : `The browser would not copy ${what}; select it by hand.`, !ok);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => note(b, `Copied ${what}.`), fallback);
      else fallback();
    };

    const renderCount = () => {
      const runs = blocks.filter((b) => b.kind === 'run' && b.run);
      const live = runs.filter((b) => b.run.status === 'running').length;
      count.textContent = `${plural(blocks.length, 'block')}, ${plural(runs.length, 'run')}, ${live} running`;
    };

    // ── a diagnostic as a card ──
    const cardHtml = (text, d, k) => {
      let where = '';
      let snippet = '';
      if (!d.whole && typeof d.from === 'number') {
        const lineStart = text.lastIndexOf('\n', d.from - 1) + 1;
        const nl = text.indexOf('\n', d.from);
        const lineEnd = nl === -1 ? text.length : nl;
        const shown = text.slice(lineStart, lineEnd);
        const col = d.from - lineStart;
        const width = Math.max(1, Math.min(d.to, lineEnd) - d.from);
        const lineNo = text.slice(0, lineStart).split('\n').length;
        where = text.includes('\n') ? `line ${lineNo}, column ${col + 1}` : `column ${col + 1}`;
        const caret = d.severity === 'note' ? '' : `\n<span class="caret">${' '.repeat(col)}${'^'.repeat(width)}</span>`;
        if (shown.trim()) snippet = `<pre data-goto="${k}" title="put the caret here">${esc(shown)}${caret}</pre>`;
      }
      const fixWord = d.fix ? d.fix.text.replace(/^[\s,]+/, '').trim() : '';
      return `<div class="vb-card ${esc(d.severity)}">
        <div class="msg">${badge(d.severity)}<span>${prose(d.message)}</span><span class="where"><span class="mono">${esc(d.code)}</span>${where ? `, ${where}` : ''}</span></div>
        ${snippet}
        ${d.hint || d.fix ? `<div class="hint">${d.hint ? `<span>${prose(d.hint)}</span>` : ''}${d.fix ? `<button type="button" class="small primary" data-fix="${k}">Apply: <code>${esc(fixWord || 'remove it')}</code></button>` : ''}</div>` : ''}
      </div>`;
    };

    const freeScriptName = () => {
      const mine = new Set(blocks.filter((b) => b.kind === 'draft' && b.saved).map((b) => b.saved.name));
      if (!mine.has('land')) return 'land';
      for (let k = 2; ; k++) if (!mine.has(`land${k}`)) return `land${k}`;
    };
    const freeJobName = () => {
      for (let k = 7; ; k++) if (!jobs.has(`t${k}`)) return `t${k}`;
    };

    // ── a draft block: the line, its errors as cards, and what to do once it checks ──
    function makeDraft(text, opts) {
      opts = opts || {};
      const b = newBlock('draft', 'a draft line');
      lastDraft = b;
      b.text = text;
      b.saved = null; // { name, text, program }
      b.diags = [];
      b.check = null;
      b.footKey = '';
      b.suggest = { name: opts.name || freeScriptName(), seed: opts.seed == null ? 42 : opts.seed };
      b.notes = [];
      b.body.innerHTML = `
        <div data-ed></div>
        <p class="vb-small" data-more hidden>A <code>{</code> is still open, so Enter starts a new line here.</p>
        <div class="vb-cards" data-cards></div>
        <div class="vb-foot" data-foot></div>
        <ul class="vb-notes" data-notes></ul>`;
      const cards = b.body.querySelector('[data-cards]');
      const foot = b.body.querySelector('[data-foot]');
      const more = b.body.querySelector('[data-more]');
      const notesEl = b.body.querySelector('[data-notes]');
      let tmr = 0;
      b.addNote = (t, bad) => {
        b.notes.push({ t, bad });
        b.notes = b.notes.slice(-3);
        notesEl.innerHTML = b.notes.map((n) => `<li class="${n.bad ? 'bad' : ''}">${prose(n.t)}</li>`).join('');
      };
      b.renderSum = () => {
        const first = (b.text.split('\n').find((l) => l.trim() && !l.trim().startsWith('//')) || '').trim();
        const errors = b.diags.filter((d) => d.severity === 'error').length;
        b.sum.innerHTML = `<code>${esc(first.slice(0, 90))}${first.length > 90 ? '...' : ''}</code>${errors ? `, ${plural(errors, 'error')}` : ''}${b.saved ? `, saved as <code>${esc(b.saved.name)}</code>` : ''}`;
      };
      b.ed = makeEditor({
        label: `draft ${b.id}: the line. Tab completes, Ctrl+Enter saves or runs it`,
        onInput: (t) => { b.text = t; lastDraft = b; clearLater(tmr); tmr = later(recheck, 180); },
        onKey: (e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); clearLater(tmr); recheck(); primary(); return true; }
          return false;
        },
      });
      b.body.querySelector('[data-ed]').appendChild(b.ed.el);
      b.ed.set(text);
      clearLater(tmr);

      const argsOf = () => (b.check && b.check.flow ? Object.entries(b.check.flow.args) : []);
      const errorCount = () => b.diags.filter((d) => d.severity === 'error').length;

      function recheck() {
        const t = b.text;
        const c = Flow.check(t, env());
        const open = Flow.needsMore(t);
        let ds = c.diagnostics;
        if (open) ds = ds.filter((d) => !(d.code === 'syntax' && (d.from >= t.trimEnd().length - 1 || /has no `}` yet/.test(d.message))));
        const rank = { error: 0, warning: 1, note: 2 };
        ds = ds.map((d, k) => [d, k]).sort((x, y) => (rank[x[0].severity] - rank[y[0].severity]) || x[1] - y[1]).map(([d]) => d);
        b.check = c;
        b.diags = ds;
        more.hidden = !open;
        const errors = errorCount();
        const warns = ds.filter((d) => d.severity === 'warning').length;
        const fixes = ds.filter((d) => d.fix).length;
        cards.innerHTML = ds.map((d, k) => cardHtml(t, d, k)).join('') +
          (fixes > 1 ? `<div class="vb-row"><button type="button" class="small" data-fixall>Apply every fix (${fixes})</button><span class="vb-small">One at a time, checking again after each.</span></div>` : '');
        b.el.classList.toggle('bad', errors > 0);
        const saved = b.saved && b.saved.text === t;
        const w = warns ? ' ' + badge('warning', plural(warns, 'warning')) : '';
        b.title.innerHTML = errors ? badge('error', plural(errors, 'error')) + w
          : saved ? badge('saved', `saved as ${b.saved.name}`) + w
            : c.kind === 'flow' && c.ok ? badge('ok', 'checks') + w
              : c.kind !== 'flow' && c.kind !== 'empty' ? badge('note', `a shell word: ${c.kind}`) : badge('draft', 'draft');
        renderFoot();
        b.renderSum();
      }
      b.recheck = recheck;

      function renderFoot() {
        const c = b.check;
        const saved = b.saved && b.saved.text === b.text;
        const mode = !b.text.trim() ? 'empty' : c.kind !== 'flow' ? 'word' : errorCount() ? 'errors' : saved ? 'saved' : argsOf().length ? 'script' : 'runnable';
        const key = `${mode}|${argsOf().map(([n, a]) => n + a.type).join(',')}|${b.saved ? b.saved.name + ':' + b.saved.text.length : ''}`;
        if (key === b.footKey) { if (mode === 'saved') updateRunPreview(); return; }
        b.footKey = key;
        if (mode === 'empty') { foot.innerHTML = '<p class="vb-small">Type a flow here.</p>'; return; }
        if (mode === 'word') { foot.innerHTML = '<p class="vb-small">This is a word of the shell, not a flow. Type it at the prompt at the bottom.</p>'; return; }
        if (mode === 'errors') {
          foot.innerHTML = `<p class="vb-small">Fix the errors above to save or run it. Each card's Apply button writes its fix into the line.${b.saved ? ` You saved an earlier text as <code>${esc(b.saved.name)}</code>; that one still runs.` : ''}</p>`;
          return;
        }
        if (mode === 'runnable') {
          foot.innerHTML = `<div class="vb-row"><span>It checks, and it takes no args, so it runs as it is.</span>
            <label>seed <input type="number" data-seed value="${b.suggest.seed}" aria-label="seed for the run"></label>
            <button type="button" class="primary" data-run>Run it as a block</button><span class="vb-small">or Ctrl+Enter in the line</span></div>`;
          return;
        }
        if (mode === 'script') {
          const takes = argsOf().map(([n, a]) => `<code>--${esc(n)}</code> (${esc(a.type)})`).join(', ');
          foot.innerHTML = `<div class="vb-row"><span>It checks. It takes ${takes}, so it is a script: save it, then run it by name.</span></div>
            <div class="vb-row"><label>save as <input type="text" data-name value="${esc(b.suggest.name)}" aria-label="script name"></label>
            <button type="button" class="primary" data-save>Save as a script</button><span class="vb-small">or Ctrl+Enter in the line, or <code>save ${esc(b.suggest.name)}</code> at the prompt</span></div>
            <div data-savediags></div>`;
          return;
        }
        // saved: the run form
        const p = b.saved.program;
        const takes = Object.entries(p.args).map(([n, t]) => `<code>--${esc(n)}</code> (${esc(t)})`).join(', ') || 'nothing';
        const isNum = (t) => /^(number|integer)/.test(t);
        foot.innerHTML = `<p class="vb-p ok">Saved as <code>${esc(p.name)}</code>, a program like any other. It takes ${takes}, and answers <code>done ${esc(p.answers.done)}</code> or <code>stopped ${esc(p.answers.stopped)}</code>.</p>
          <div class="vb-row">
            <span>Run it:</span>
            ${Object.entries(p.args).map(([n, t]) => `<label><code>--${esc(n)}</code> <input type="${isNum(t) ? 'number' : 'text'}" data-arg="${esc(n)}" value="${isNum(t) ? 7 : ''}" aria-label="--${esc(n)}, ${esc(t)}"></label>`).join('')}
            <label>as <input type="text" data-job value="${esc(freeJobName())}" aria-label="run name"></label>
            <label>seed <input type="number" data-seed value="${b.suggest.seed}" aria-label="seed for the run"></label>
            <button type="button" class="primary" data-runline>Run</button><span class="vb-small">or Ctrl+Enter in the line</span>
          </div>
          <pre class="vb-line" data-preview aria-label="the line it runs"></pre>
          <div data-rundiags></div>`;
        updateRunPreview();
      }

      const runLine = () => {
        const p = b.saved.program;
        const parts = [p.name];
        for (const [n, t] of Object.entries(p.args)) {
          const v = (foot.querySelector(`[data-arg="${n}"]`) || {}).value || '';
          if (v === '') continue;
          parts.push(`--${n}`, /^(number|integer)/.test(t) || /^[@$]?[A-Za-z0-9_.-]+$/.test(v) ? v : `"${v.replace(/"/g, "'")}"`);
        }
        const job = ((foot.querySelector('[data-job]') || {}).value || '').trim();
        if (job) parts.push('as', job);
        return parts.join(' ');
      };
      function updateRunPreview() {
        const pre = foot.querySelector('[data-preview]');
        if (!pre) return;
        const line = runLine();
        pre.innerHTML = painted(line);
        const c = Flow.check(line, env());
        foot.querySelector('[data-rundiags]').innerHTML = c.diagnostics.filter((d) => d.severity !== 'note').map((d, k) => cardHtml(line, { ...d, fix: null }, k)).join('');
      }

      function save(nameArg) {
        const name = (nameArg || (foot.querySelector('[data-name]') || {}).value || b.suggest.name).trim();
        const r = Flow.define(name, b.text);
        if (!r.ok) {
          const box = foot.querySelector('[data-savediags]');
          if (box) box.innerHTML = r.diagnostics.map((d, k) => cardHtml(b.text, d, k)).join('');
          note(b, `\`${name}\` was not saved: ${r.diagnostics[0] ? r.diagnostics[0].message : 'the line has problems'}.`, true);
          return false;
        }
        b.saved = { name, text: b.text, program: r.program };
        b.suggest.name = name;
        b.footKey = '';
        recheck();
        note(b, `Saved as \`${name}\`. Run it from this block, or type \`${name} ${Object.keys(r.program.args).map((n) => `--${n} 7`).join(' ')} as ${freeJobName()}\` at the prompt.`);
        for (const d of r.diagnostics) note(b, `Saved, with a warning: ${d.message}.`);
        for (const x of blocks) if (x.kind === 'draft' && x !== b) x.recheck();
        const run = foot.querySelector('[data-runline]');
        if (run) run.focus();
        return true;
      }
      b.save = save;

      function primary() {
        const c = b.check;
        if (!c || c.kind !== 'flow') return;
        if (errorCount()) { note(b, 'It has errors, so it cannot save or run yet.', true); return; }
        if (b.saved && b.saved.text === b.text) { runSaved(); return; }
        if (argsOf().length) { save(); return; }
        const seed = Number((foot.querySelector('[data-seed]') || {}).value) || 42;
        const r = startRun(b.text, c.flow, { seed, name: c.flow.name || null, warnings: b.diags });
        if (!r.ok) note(b, r.why, true);
        else note(b, `Started as block [${r.block.id}].`);
      }
      function runSaved() {
        const line = runLine();
        const c = Flow.check(line, env());
        if (!c.ok || c.kind !== 'flow') { note(b, `\`${line}\` does not check: ${(c.diagnostics.find((d) => d.severity === 'error') || {}).message || 'it is not a flow'}.`, true); updateRunPreview(); return; }
        const seed = Number((foot.querySelector('[data-seed]') || {}).value) || 42;
        const r = startRun(line, c.flow, { seed, warnings: c.diagnostics });
        if (!r.ok) { note(b, r.why, true); return; }
        note(b, `Started \`${line}\` as block [${r.block.id}].`);
        const job = foot.querySelector('[data-job]');
        if (job) { job.value = freeJobName(); delete job.dataset.typed; updateRunPreview(); }
      }

      b.body.addEventListener('click', (e) => {
        const fx = e.target.closest('[data-fix]');
        if (fx) {
          const d = b.diags[Number(fx.dataset.fix)];
          if (!d || !d.fix) return;
          const t = b.text;
          b.ed.set(t.slice(0, d.fix.from) + d.fix.text + t.slice(d.fix.to), d.fix.from + d.fix.text.length);
          clearLater(tmr);
          recheck();
          b.ed.focusAt(d.fix.from + d.fix.text.length);
          announce(`Applied. ${plural(errorCount(), 'error')} left.`);
          return;
        }
        if (e.target.closest('[data-fixall]')) { applyAll(); return; }
        const go = e.target.closest('[data-goto]');
        if (go) { const d = b.diags[Number(go.dataset.goto)]; if (d) b.ed.focusAt(d.from); return; }
        if (e.target.closest('[data-save]')) { save(); return; }
        if (e.target.closest('[data-run]')) { primary(); return; }
        if (e.target.closest('[data-runline]')) runSaved();
      });
      const applyAll = () => {
        let n = 0;
        let t = b.text;
        for (let k = 0; k < 12; k++) {
          const c = Flow.check(t, env());
          const d = c.diagnostics.find((x) => x.fix && x.severity === 'error') || c.diagnostics.find((x) => x.fix);
          if (!d) break;
          t = t.slice(0, d.fix.from) + d.fix.text + t.slice(d.fix.to);
          n++;
        }
        b.ed.set(t);
        clearLater(tmr);
        recheck();
        b.ed.ta.focus();
        note(b, `Applied ${plural(n, 'fix', 'fixes')}. ${errorCount() ? `${plural(errorCount(), 'error')} left.` : 'It checks now.'}`);
      };
      b.body.addEventListener('input', (e) => {
        if (e.target.matches('[data-job]')) e.target.dataset.typed = '1';
        if (e.target.matches('[data-arg],[data-job]')) updateRunPreview();
      });
      // when a run takes the suggested name, suggest the next free one, unless the person typed a name
      b.jobTaken = () => {
        const job = foot.querySelector('[data-job]');
        if (!job || job.dataset.typed) { updateRunPreview(); return; }
        const taken = jobs.get(job.value.trim());
        if (taken && taken.run.status === 'running') job.value = freeJobName();
        updateRunPreview();
      };
      b.body.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || !e.target.matches('.vb-foot input')) return;
        e.preventDefault();
        if (e.target.matches('[data-name]')) save();
        else primary();
      });

      b.menu = () => [
        { label: 'Apply every fix', disabled: !b.diags.some((d) => d.fix), act: applyAll },
        { label: 'Copy the line', act: () => copyText(b.text, b, 'the line') },
        { label: 'Copy it to the prompt', note: 'to send a changed copy from there', act: () => { prompt.set(b.text); prompt.ta.focus(); renderPromptLive(); } },
        { label: b.collapsed ? 'Expand' : 'Collapse', act: () => setCollapsed(b, !b.collapsed) },
        { label: 'Remove this block', act: () => removeBlock(b) },
      ];
      b.dispose = () => clearLater(tmr);
      recheck();
      if (opts.focus !== false) {
        const firstErr = b.diags.find((d) => d.severity === 'error');
        later(() => b.ed.focusAt(firstErr ? firstErr.from : b.text.length), 0);
      }
      return b;
    }

    // ── a run block: the whole run, live, with its own clock and controls ──
    function startRun(text, flow, opts) {
      opts = opts || {};
      const name = opts.name || flow.name || `j${blockN + 1}`;
      const old = jobs.get(name);
      if (old && old.run.status === 'running' && !opts.replace) return { ok: false, why: `A run named \`${name}\` is still going in block [${old.id}]. Stop it there, or pick another name with \`as\`.` };
      if (old && old.run.status === 'running') old.run.stop('stopped for a rerun');
      let run;
      try { run = Flow.run(flow, {}, { seed: opts.seed == null ? 42 : opts.seed, name }); } catch (e) { return { ok: false, why: e.message }; }
      const b = makeRunBlock(text, flow, run, name);
      jobs.set(name, b);
      if (old) old.renderAll();
      for (const d of opts.warnings || []) if (d.severity === 'warning') note(b, `Started with a warning: ${d.message}`);
      for (const x of blocks) if (x.kind === 'draft' && x.jobTaken) x.jobTaken();
      announce(`Block ${b.id}: ${name} started.`);
      renderCount();
      refreshLiveInfos();
      return { ok: true, block: b };
    }

    function makeRunBlock(text, flow, run, name) {
      const b = newBlock('run', `run ${name}`);
      b.text = text;
      b.run = run;
      b.name = name;
      b.seed = run.seed;
      b.playing = true;
      b.speed = 550;
      b.acc = 0;
      b.notes = [];
      b.form = null; // { sd, ty, fields, dirty }
      b.askKey = null;
      b.quiet = false;
      const rf = run.flow; // for a saved script, the script's own flow: steps b, r, c
      const lone = flow.lone ? Object.values(flow.steps)[0] : null;
      const script = lone ? Flow.describe(lone.program) : null;
      const capsOf = {};
      for (const r of rf.routes) if (r.max != null) (capsOf[r.from] = capsOf[r.from] || []).push(r);
      const sendable = [];
      for (const [sn, s] of Object.entries(rf.steps)) {
        const d = Flow.describe(s.program);
        for (const [inp, x] of Object.entries(d.inputs)) if (!x.sentBy) sendable.push({ step: sn, input: inp, type: x.type, program: s.program });
      }

      b.title.innerHTML = `<span class="vb-name job">${esc(name)}</span> <span data-st></span> <span class="vb-meta" data-tick></span>`;
      b.tools.innerHTML = `
        <button type="button" class="small" data-c="play" aria-pressed="true" title="pause or play this run's clock">pause</button>
        <button type="button" class="small" data-c="step" title="one tick of this run">step</button>
        <select class="small" data-c="speed" aria-label="clock speed for ${esc(name)}">${SPEEDS.map(([w, ms]) => `<option value="${ms}"${ms === 550 ? ' selected' : ''}>${w}</option>`).join('')}</select>
        <button type="button" class="small" data-c="stop" title="stop this run">stop</button>`;
      b.body.innerHTML = `
        <pre class="vb-line" data-line></pre>
        ${script && script.script ? `<details class="vb-small" style="margin-top:4px"><summary>the script <code>${esc(script.name)}</code> it runs</summary><pre class="vb-line" style="margin-top:4px">${painted(script.script)}</pre></details>` : ''}
        <div data-ask></div>
        <div class="vb-grid">
          <div><table class="vb-tbl" aria-label="steps of ${esc(name)}"><thead><tr><th>step</th><th>program</th><th>state</th><th>round</th><th>last answer</th><th>caps used and left</th><th>inputs</th></tr></thead><tbody data-steps></tbody></table></div>
          <div class="vb-now" data-now></div>
        </div>
        <div class="vb-end" data-end hidden></div>
        <div class="vb-bar" role="group" aria-label="send by hand">
          <span class="lbl">send by hand, as ${ME}:</span>
          ${sendable.map((s, k) => `<button type="button" class="small" data-send="${k}" title="${esc(`${s.step}.${s.input} ${s.type}`)}"><code>${esc(s.step)}.${esc(s.input)}</code></button>`).join('') || '<span class="vb-small">no step here takes an input by hand</span>'}
        </div>
        <div data-form></div>
        <ul class="vb-notes" data-notes aria-label="what you did here"></ul>
        <details class="vb-trace" data-trace>
          <summary data-tsum>trace</summary>
          <label class="vb-small" style="display:flex;gap:6px;align-items:center;margin-top:4px"><input type="checkbox" data-quiet> show progress and arrivals too</label>
          <ol data-tlist></ol>
        </details>
        <details class="vb-data" data-data><summary>the state as data</summary><pre data-json></pre></details>`;
      const q = (s) => b.el.querySelector(s);
      const stEl = q('[data-st]');
      const tickEl = q('[data-tick]');
      const askEl = q('[data-ask]');
      const stepsEl = q('[data-steps]');
      const nowEl = q('[data-now]');
      const endEl = q('[data-end]');
      const formEl = q('[data-form]');
      const notesEl = q('[data-notes]');
      const tsum = q('[data-tsum]');
      const tlist = q('[data-tlist]');
      const dataEl = q('[data-data]');
      const jsonEl = q('[data-json]');
      const playBtn = q('[data-c=play]');
      const stepBtn = q('[data-c=step]');
      const stopBtn = q('[data-c=stop]');
      q('[data-line]').innerHTML = painted(text);

      b.addNote = (t, bad) => {
        b.notes.push({ t, bad, tick: b.run.state().tick });
        b.notes = b.notes.slice(-4);
        notesEl.innerHTML = b.notes.map((n) => `<li class="${n.bad ? 'bad' : ''}"><span class="t">tick ${n.tick}</span>${prose(n.t)}</li>`).join('');
      };

      const lastAnswers = (s) => {
        const out = {};
        for (const e of s.trace) if (e.kind === 'answer') out[e.step] = e;
        return out;
      };
      const stateWord = (x) => {
        if (x.status === 'waiting' && x.waitingFor) return ['waiting', `waiting for ${x.waitingFor}`];
        if (x.status === 'working' || x.status === 'waiting') return [x.status, `${x.status}: ${x.case || 'starting'}`];
        if (x.status === 'answered') return ['answered', `answered ${x.case}`];
        return [x.status, x.status];
      };

      function renderAll(fresh) {
        const s = b.run.state();
        const running = s.status === 'running';
        b.el.classList.toggle('done', s.status === 'done');
        b.el.classList.toggle('stopped', s.status === 'stopped');
        const replaced = jobs.has(b.name) && jobs.get(b.name) !== b;
        stEl.innerHTML = badge(s.status) + (replaced ? ' ' + badge('dim', 'a newer run has this name') : '');
        tickEl.textContent = `tick ${s.tick}${s.round ? `, round ${s.round.n}` : ''}, seed ${s.seed}${running ? (b.playing ? ', clock running' : ', clock paused') : ''}`;
        playBtn.disabled = s.quiet;
        stepBtn.disabled = s.quiet;
        stopBtn.disabled = !running;
        playBtn.textContent = b.playing ? 'pause' : 'play';
        playBtn.setAttribute('aria-pressed', String(b.playing));

        // asks, as buttons; drawn again only when the ask changes, so focus stays on them
        const asks = running ? s.steps.filter((x) => x.waitingFor) : [];
        const askKey = asks.map((x) => `${x.name}|${x.waitingFor}|${x.question}`).join(';');
        if (askKey !== b.askKey) {
          b.askKey = askKey;
          askEl.innerHTML = asks.map((x) => (x.waitingFor === ME
            ? `<div class="vb-ask" role="group" aria-label="${esc(x.name)} asks you">${badge('waiting', 'asks you')}<span><code class="r-step">${esc(x.name)}</code> asks ${esc(x.waitingFor)}: <span class="q">${esc(x.question || '')}</span></span>
                <button type="button" class="primary" data-reply="${esc(x.name)}" data-ans="yes">Yes</button><button type="button" data-reply="${esc(x.name)}" data-ans="no">No</button>
                <span class="vb-small">the same as typing <code>${esc(b.name)}.${esc(x.name)} yes</code></span></div>`
            : `<div class="vb-ask">${badge('waiting', 'asks someone else')}<span><code class="r-step">${esc(x.name)}</code> asks ${esc(x.waitingFor)}: ${esc(x.question || '')}. You are ${ME}, so only ${esc(x.waitingFor)} can answer.</span></div>`)).join('');
          const mine = asks.find((x) => x.waitingFor === ME);
          if (mine) announce(`${b.name}: ${mine.name} asks you: ${mine.question}. Yes and No buttons are in block ${b.id}.`);
        }

        // the steps, live
        const last = lastAnswers(s);
        const capById = Object.fromEntries(s.caps.map((c) => [c.id, c]));
        const capCell = (n) => (capsOf[n] || []).map((r) => {
          const c = capById[r.id];
          return c ? `<span class="vb-cap${c.left === 0 ? ' out' : ''}"><code class="r-answer">${esc(r.answer)}</code> ${c.used} of ${c.max} used, ${c.left} left${c.left === 0 ? ' (used up)' : ''}</span>` : '';
        }).join('') || '<span class="vb-small">no max</span>';
        const lastCell = (n) => {
          const e = last[n];
          if (!e) return '<span class="vb-small">none yet</span>';
          return `${badge(e.mark || 'dim', e.mark || 'answer')} <code class="r-answer">${esc(e.case)}</code>${e.value && Object.keys(e.value).length ? `<span class="v">${esc(Flow.fmt(e.value))}</span>` : ''}`;
        };
        const roundCell = (n) => (last[n] ? `<span class="mono">${last[n].round}</span>${s.round && last[n].round !== s.round.n ? ' <span class="vb-small">(older)</span>' : ''}` : '<span class="vb-small">none</span>');
        const declared = Object.fromEntries(Flow.programs().map((p) => [p.name, p.version]));
        let rows = s.steps.map((x) => {
          const [cls, word] = stateWord(x);
          const changed = declared[x.program] && declared[x.program] !== x.version;
          return `<tr><td><code class="r-step">${esc(x.name)}</code></td>
            <td><code class="r-program">${esc(x.program)}</code> <span class="mono vb-small">${esc(x.version)}</span>${changed ? ` ${badge('warning', 'new version')}` : ''}</td>
            <td>${badge(cls, word)}${x.child ? `<span class="vb-small"> its script is at tick ${x.child.tick}</span>` : ''}</td>
            <td>${roundCell(x.name)}</td><td>${lastCell(x.name)}</td><td>${capCell(x.name)}</td>
            <td class="vb-small">took ${x.handled}, owes ${x.owed}${x.inbox ? `, <b>${x.inbox} waiting</b>` : ''}</td></tr>`;
        }).join('');
        rows += s.gates.map((g) => `<tr class="gate"><td><code>${esc(g.name)}</code></td><td><span class="vb-small">a gate on <code>${esc(g.members.join(', '))}</code></span></td>
          <td>${g.decided ? badge('answered', 'decided') : badge(g.got.length ? 'working' : 'idle', `has ${g.got.length} of ${g.members.length}`)}</td>
          <td>${roundCell(g.name)}</td><td>${lastCell(g.name)}</td><td>${capCell(g.name)}</td><td></td></tr>`).join('');
        stepsEl.innerHTML = rows;

        // now: the round, sends on the way, held routes, versions
        const changedDecls = Object.entries(s.declarations).filter(([n, v]) => declared[n] && declared[n] !== v);
        const held = Object.entries(s.held || {});
        nowEl.innerHTML = `
          <section><h5>round</h5>${s.round ? `<div>round <b>${s.round.n}</b>, head <code class="val">${esc(s.round.value || 'none yet')}</code></div><div class="vb-small">keyed by <code>${esc(s.round.by)}</code>; heads seen: <code>${esc(s.round.seen.join(', ') || 'none')}</code></div>` : '<div class="empty">No <code>by</code> on the line, so answers are not grouped in rounds.</div>'}</section>
          <section><h5>sends on the way, ${s.pending.length}</h5>${s.pending.length ? `<ul>${s.pending.map((p) => `<li><code>${esc(p.from)}</code> to <code class="r-input">${esc(p.to)}</code> <code class="val">${esc(Flow.fmt(p.value))}</code> <span class="vb-small">arrives at tick ${p.at}</span></li>`).join('')}</ul>` : '<div class="empty">nothing on the way</div>'}</section>
          ${held.length ? `<section><h5>held routes</h5><ul>${held.map(([id, why]) => `<li>${badge('error', 'held')} <code>${esc(id)}</code>: ${prose(why)}</li>`).join('')}</ul></section>` : ''}
          <section><h5>programs</h5><div class="mono vb-small">${esc(Object.entries(s.declarations).map(([n, v]) => `${n} ${v}`).join(', '))}</div>${changedDecls.map(([n, v]) => `<div>${badge('warning', 'changed')} <code>${esc(n)}</code> is ${esc(v)} in this run; it was published as ${esc(declared[n])}</div>`).join('')}</section>`;

        // the end
        endEl.hidden = !s.end;
        if (s.end) {
          endEl.className = `vb-end ${s.end.kind}`;
          endEl.innerHTML = `${badge(s.end.kind)} <span>${prose(`${s.name} ${s.end.kind === 'done' ? 'is done' : 'stopped'} at tick ${s.end.t}: ${s.end.why}.`)}</span>${s.end.value && Object.keys(s.end.value).length ? ` <code class="val">${esc(Flow.fmt(s.end.value))}</code>` : ''}`;
        }

        // the send buttons follow the run
        for (const btn of b.el.querySelectorAll('[data-send]')) {
          const sd = sendable[Number(btn.dataset.send)];
          const st = s.steps.find((x) => x.name === sd.step);
          btn.disabled = !running || !st || st.status === 'stopped' || st.status === 'crashed';
        }
        if (b.form) refreshForm();

        // the trace
        const marks = { routed: 0, late: 0, dropped: 0, unrouted: 0 };
        for (const e of s.trace) if (e.kind === 'answer' && e.mark in marks) marks[e.mark]++;
        tsum.textContent = `trace, ${plural(s.trace.length, 'event')}; answers: ${Object.entries(marks).map(([m, n]) => `${n} ${m}`).join(', ')}`;
        const nf = fresh ? fresh.length : 0;
        const stick = tlist.scrollHeight - tlist.scrollTop - tlist.clientHeight < 30;
        tlist.innerHTML = s.trace.map((e, k) => {
          const inner = e.kind === 'child' ? e.event : e;
          const quiet = inner.kind === 'progress' || inner.kind === 'arrive' || inner.kind === 'start';
          if (quiet && !b.quiet) return '';
          const tag = inner.kind === 'answer' ? badge(inner.mark || 'dim', inner.mark || 'answer')
            : inner.kind === 'end' ? badge(inner.end) : inner.kind === 'inject' ? badge('awkward', 'awkward') : inner.kind === 'send' ? badge('you', 'you sent')
              : inner.kind === 'reply' ? badge('you', 'reply') : inner.kind === 'declaration' ? badge('warning', 'new version') : inner.kind === 'restart' ? badge('warning', 'restart')
                : inner.kind === 'fact' ? badge('note', 'fact') : inner.kind === 'stop' ? badge('stopped', 'stop') : badge('dim', inner.kind === 'arrive' ? 'arrived' : inner.kind);
          return `<li class="${quiet ? 'quiet' : ''}${nf && k >= s.trace.length - nf ? ' fresh' : ''}"><span class="t">${e.t}</span><span>${tag}</span><span>${prose(e.says)}</span></li>`;
        }).join('');
        if (stick) tlist.scrollTop = tlist.scrollHeight;
        if (dataEl.open) jsonEl.textContent = JSON.stringify({ ...s, trace: `${s.trace.length} events, listed in the trace` }, null, 2);
        b.renderSum(s);
        renderCount();
      }
      b.renderAll = renderAll;

      b.renderSum = (s) => {
        s = s || b.run.state();
        const mine = s.status === 'running' && s.steps.some((x) => x.waitingFor === ME);
        b.sum.innerHTML = `${s.steps.map((x) => `<code class="r-step">${esc(x.name)}</code> ${esc(stateWord(x)[1])}`).join(', ')}${s.pending.length ? `; ${plural(s.pending.length, 'send')} on the way` : ''}${s.end ? `; ${prose(s.end.why)}` : ''}${mine ? '; <b>it asks you</b>, expand to answer' : ''}`;
      };

      // the send-by-hand form: a field per field of the input's type, prefilled where the engine can fill it
      function openForm(k) {
        const sd = sendable[k];
        const ty = Flow.read(Flow.describe(sd.program).published.inputs[sd.input].schema);
        const fields = ty.k === 'record' ? Object.entries(ty.fields) : [];
        b.form = { sd, ty, fields, dirty: {} };
        formEl.innerHTML = `<form class="vb-form" aria-label="send ${esc(sd.step)}.${esc(sd.input)} by hand">
          <h4>Send <code class="r-step">${esc(sd.step)}</code>.<code class="r-input">${esc(sd.input)}</code> by hand <code class="vb-small">${esc(Flow.show(ty))}</code></h4>
          ${fields.map(([n, f]) => `<div class="fld"><span>${esc(n)}${f.optional ? '?' : ''}</span>${fieldInput(n, f.ty)}<div class="why" data-why="${esc(n)}">${esc(Flow.show(f.ty))}</div></div>`).join('') || '<p class="vb-small">This input takes no fields.</p>'}
          <div class="vb-row"><button type="submit" class="primary">Send</button><button type="button" data-cancel>Cancel</button><span class="vb-small">It arrives on the next tick.</span></div>
          <div class="vb-small" style="margin-top:6px">The same as typing at the prompt:</div>
          <pre class="vb-line" data-eq></pre>
          <div data-fdiags></div>
        </form>`;
        const form = formEl.querySelector('form');
        form.addEventListener('input', (e) => { const n = e.target.dataset.f; if (n) b.form.dirty[n] = true; updateEq(); });
        form.addEventListener('submit', (e) => { e.preventDefault(); submitForm(); });
        form.querySelector('[data-cancel]').addEventListener('click', () => { b.form = null; formEl.innerHTML = ''; });
        refreshForm();
        const first = [...form.querySelectorAll('[data-f]')].find((x) => !x.value) || form.querySelector('[data-f]');
        if (first) first.focus();
      }
      const fieldInput = (n, ty) => {
        const a = `data-f="${esc(n)}" aria-label="${esc(n)}, ${esc(Flow.show(ty))}"`;
        if (ty.k === 'string' && ty.values) return `<select ${a}>${ty.values.map((v) => `<option>${esc(v)}</option>`).join('')}</select>`;
        if (ty.k === 'number') return `<input type="number" ${ty.integer ? 'step="1"' : 'step="any"'} ${a}>`;
        if (ty.k === 'boolean') return `<input type="checkbox" ${a}>`;
        if (ty.k === 'list') return `<textarea class="field" ${a} placeholder="one per line"></textarea>`;
        return `<input type="text" ${a}>`;
      };
      function refreshForm() {
        const f = b.form;
        if (!f) return;
        for (const [n, fd] of f.fields) {
          if (!fd.ty.brand) continue;
          const cur = b.run.current(fd.ty.brand);
          const inp = formEl.querySelector(`[data-f="${n}"]`);
          const why = formEl.querySelector(`[data-why="${n}"]`);
          if (!f.dirty[n] && inp && document.activeElement !== inp) inp.value = cur == null ? '' : cur;
          if (why) {
            why.innerHTML = cur == null ? `${esc(Flow.show(fd.ty))}. Nothing to fill it from yet: no answer has carried a ${esc(fd.ty.brand)}.`
              : f.dirty[n] ? `${esc(Flow.show(fd.ty))}. You changed it; the current round has <code>${esc(cur)}</code>.`
                : `${esc(Flow.show(fd.ty))}. This is the current round's; leave it and fabsh fills it from the round. A head you type is sent as plain text, so the engine warns it may not be a ${esc(fd.ty.brand)}.`;
          }
        }
        updateEq();
      }
      const formValue = () => {
        const v = {};
        for (const [n, fd] of b.form.fields) {
          const inp = formEl.querySelector(`[data-f="${n}"]`);
          if (!inp) continue;
          if (fd.ty.k === 'boolean') { v[n] = inp.checked; continue; }
          const raw = inp.value;
          if (fd.ty.k === 'list') {
            const items = raw.split('\n').map((x) => x.trim()).filter(Boolean);
            if (items.length) v[n] = fd.ty.of && fd.ty.of.k === 'number' ? items.map(Number) : items;
            continue;
          }
          if (raw.trim() === '') continue;
          // a prefilled brand the person left alone is left out, so the engine fills it from the round, brand and all
          if (fd.ty.brand && !b.form.dirty[n]) continue;
          v[n] = fd.ty.k === 'number' ? Number(raw) : raw.trim();
        }
        return v;
      };
      const eqLine = (v) => {
        const sd = b.form.sd;
        const word = (x) => (typeof x === 'number' || /^[@$]?[A-Za-z0-9_.-]+$/.test(String(x)) ? String(x) : `"${String(x).replace(/"/g, "'")}"`);
        const parts = [`${b.name}.${sd.step}.${sd.input}`];
        for (const [n, x] of Object.entries(v)) for (const one of Array.isArray(x) ? x : [x]) parts.push(`--${n}`, word(one));
        return parts.join(' ');
      };
      function updateEq() {
        if (!b.form) return;
        const line = eqLine(formValue());
        formEl.querySelector('[data-eq]').innerHTML = painted(line);
        const c = Flow.check(line, env());
        formEl.querySelector('[data-fdiags]').innerHTML = c.diagnostics.map((d) => `<div class="vb-p ${d.severity === 'error' ? 'bad' : 'vb-small'}">${badge(d.severity)} ${prose(d.message)}</div>`).join('');
      }
      function submitForm() {
        const f = b.form;
        const r = b.run.send(f.sd.step, f.sd.input, formValue(), { by: ME });
        if (!r.ok) {
          formEl.querySelector('[data-fdiags]').innerHTML = r.diagnostics.map((d) => `<div class="vb-p bad">${badge('error')} ${prose(d.message)}</div>`).join('');
          announce(`Not sent: ${r.diagnostics[0].message}`);
          return;
        }
        b.form = null;
        formEl.innerHTML = '';
        sentNote(f.sd.step, f.sd.input, r, 'from this block');
        const btn = b.el.querySelector('[data-send]');
        if (btn) btn.focus();
      }
      const sentNote = (step, input, r, where) => {
        const filled = Object.entries(r.filled || {});
        note(b, `You sent \`${step}.${input} ${Flow.fmt(r.value)}\` ${where}.${filled.length ? ` ${filled.map(([k, v]) => `\`${k}\` came from the current round: ${v}`).join('; ')}.` : ''} It arrives on the next tick.`);
        for (const d of r.diagnostics) note(b, d.message);
      };
      b.sentNote = sentNote;

      function inject(type) {
        const r = b.run.inject(type);
        const label = (CASES[type] || [type])[0];
        if (!r.ok) {
          const fact = r.state.trace.slice().reverse().find((e) => e.kind === 'fact');
          note(b, `${label}: it did nothing now. ${fact ? fact.says : ''}`, true);
        } else note(b, `Fired ${label}. The table and the trace show what it did.`);
      }
      function rerun(seed) {
        const c = Flow.check(b.text, env());
        if (!c.ok || c.kind !== 'flow') { note(b, `The line no longer checks, so it cannot rerun: ${(c.diagnostics.find((d) => d.severity === 'error') || {}).message || 'it is not a flow'}`, true); return; }
        const r = startRun(b.text, c.flow, { seed, name: b.name, replace: true });
        if (!r.ok) { note(b, r.why, true); return; }
        note(b, `Ran again as block [${r.block.id}] with seed ${seed}.`);
        setCollapsed(b, true);
        reveal(r.block);
      }

      b.menu = () => {
        const s = b.run.state();
        const running = s.status === 'running';
        return [
          { section: 'awkward cases' },
          ...Flow.injections.map((t) => ({ label: (CASES[t] || [t])[0], note: (CASES[t] || ['', ''])[1], act: () => inject(t) })),
          { section: 'this block' },
          { label: 'Rerun, same seed', note: `seed ${b.seed}${running ? '; stops this run first' : ''}`, act: () => rerun(b.seed) },
          { label: 'Rerun, new seed', note: `seed ${b.seed + 1}${running ? '; stops this run first' : ''}`, act: () => rerun(b.seed + 1) },
          { label: 'Copy the line', act: () => copyText(b.text, b, 'the line') },
          { label: 'Copy the state as data', act: () => copyText(JSON.stringify(b.run.state(), null, 2), b, 'the state') },
          { label: 'Stop the run', disabled: !running, act: () => stopRun(b, 'stopped by you, from the block') },
          { label: b.collapsed ? 'Expand' : 'Collapse', act: () => setCollapsed(b, !b.collapsed) },
          { label: 'Remove this block', disabled: running, note: running ? 'stop it first' : '', act: () => removeBlock(b) },
        ];
      };

      b.tools.addEventListener('click', (e) => {
        const c = e.target.closest('[data-c]');
        if (!c) return;
        if (c.dataset.c === 'play') { b.playing = !b.playing; renderAll(); }
        if (c.dataset.c === 'step' && !b.run.quiet()) b.run.tick();
        if (c.dataset.c === 'stop') stopRun(b, 'stopped by you, from the block');
      });
      b.tools.querySelector('[data-c=speed]').addEventListener('change', (e) => { b.speed = Number(e.target.value); });
      b.body.addEventListener('click', (e) => {
        const rep = e.target.closest('[data-reply]');
        if (rep) {
          const r = b.run.reply(rep.dataset.reply, rep.dataset.ans, { as: ME });
          if (!r.ok) note(b, r.diagnostics[0].message, true);
          else note(b, `You answered ${rep.dataset.reply}: ${rep.dataset.ans}.`);
          return;
        }
        const sb = e.target.closest('[data-send]');
        if (sb) openForm(Number(sb.dataset.send));
      });
      q('[data-quiet]').addEventListener('change', (e) => { b.quiet = e.target.checked; renderAll(); });
      dataEl.addEventListener('toggle', () => { if (dataEl.open) renderAll(); });

      b.unsub = run.on((s, fresh) => {
        renderAll(fresh);
        for (const e of fresh) {
          if (e.kind === 'answer' && e.mark && e.mark !== 'routed') announce(`${b.name}: ${e.says}`);
          if (e.kind === 'end') announce(`${b.name}: ${e.says}`);
        }
        refreshLiveInfos();
      });
      b.dispose = () => {
        b.unsub();
        if (b.run.status === 'running') b.run.stop('the page switched variants');
        if (jobs.get(b.name) === b) jobs.delete(b.name);
      };
      renderAll();
      return b;
    }

    function stopRun(b, why) {
      const r = b.run.stop(why);
      if (!r.ok) note(b, r.diagnostics[0].message, true);
      else note(b, 'Stopped. Every step it started has ended; sends on the way were dropped.');
      renderCount();
    }

    // ── info blocks: help, programs, jobs, a message ──
    const liveInfos = new Set();
    function refreshLiveInfos() { for (const b of liveInfos) b.render(); }
    function makeInfo(label, html, opts) {
      const b = newBlock('info', label);
      b.title.innerHTML = `<span class="vb-name">${esc(label)}</span>`;
      b.body.classList.add('vb-info');
      b.render = typeof html === 'function' ? () => { b.body.innerHTML = html(); } : null;
      if (b.render) { liveInfos.add(b); b.render(); } else b.body.innerHTML = html;
      b.renderSum = () => { b.sum.textContent = (opts && opts.sum) || label; };
      b.renderSum();
      b.addNote = () => {};
      b.menu = () => [
        { label: b.collapsed ? 'Expand' : 'Collapse', act: () => setCollapsed(b, !b.collapsed) },
        { label: 'Copy the text', act: () => copyText(b.body.innerText, b, 'the text') },
        { label: 'Remove this block', act: () => removeBlock(b) },
      ];
      b.dispose = () => liveInfos.delete(b);
      return b;
    }

    const helpHtml = () => `
      <p class="vb-p">Each line you send becomes a block. A flow with mistakes, or one that takes args, becomes a <b>draft block</b>: fix it there, with an Apply button on each error, then save and run it from the same block. A flow that runs as it is becomes a <b>run block</b>: the whole run, live, with its own clock, its asks, its sends by hand and its awkward cases (under <b>more</b>). The prompt stays at the bottom for new lines.</p>
      <table>
        <tr><td><code>build --ticket 7 as b { pushed -> done, stuck -> stopped }</code></td><td>a flow</td></tr>
        <tr><td><code>save land</code></td><td>save the newest draft as a script called land (the draft's own Save button does the same)</td></tr>
        <tr><td><code>land --ticket 7 as t7</code></td><td>run a saved script as a new run block</td></tr>
        <tr><td><code>t7</code>, <code>fg t7</code></td><td>show the run block for t7</td></tr>
        <tr><td><code>t7.b.fix --notes "rebase it"</code></td><td>send by hand; head comes from the current round when left out</td></tr>
        <tr><td><code>t8.a yes</code></td><td>answer an ask, as ${ME}</td></tr>
        <tr><td><code>stop t7</code></td><td>stop a run</td></tr>
        <tr><td><code>jobs</code>, <code>programs</code>, <code>help</code>, <code>clear</code></td><td>a live list of runs; the programs and their types; this; remove every block that is not running</td></tr>
        <tr><td><code>@scout why?</code></td><td>a message to an agent (pretend here)</td></tr>
      </table>
      <p class="vb-small">Keys: Tab completes; Enter sends the prompt line, or starts a new line while a <code>{</code> is open; Shift+Enter always starts a new line; Up and Down walk what you sent; Ctrl+C clears the prompt; in a draft, Ctrl+Enter saves or runs it.</p>`;

    const programsHtml = () => `<table><tr><th>program</th><th>by</th><th>flags</th><th>inputs</th><th>answers</th></tr>${Flow.programs().map((p) => `<tr><td><code class="r-program">${esc(p.name)}</code> <span class="mono vb-small">${esc(p.version)}</span></td><td>${esc(p.by)}, ${esc(p.host)}</td><td class="mono">${esc(Object.entries(p.args).map(([n, t]) => `--${n} ${t}`).join(' '))}</td><td class="mono">${esc(Object.entries(p.inputs).filter(([, i]) => !i.sentBy).map(([n, i]) => `${n} ${i.type}`).join('; '))}</td><td class="mono">${esc(Object.entries(p.answers).map(([n, t]) => `${n} ${t === '{}' ? '' : t}`).join(' | '))}</td></tr>`).join('')}</table>`;

    const jobsHtml = () => {
      const runs = blocks.filter((b) => b.kind === 'run');
      if (!runs.length) return '<p class="vb-small">No runs yet. This list updates as runs start and change.</p>';
      return `<table><tr><th>block</th><th>run</th><th>state</th><th>clock</th><th>steps</th></tr>${runs.map((b) => {
        const s = b.run.state();
        return `<tr><td class="mono">[${b.id}]</td><td><code class="r-job">${esc(b.name)}</code>${jobs.get(b.name) === b ? '' : ' <span class="vb-small">(older)</span>'}</td><td>${badge(s.status)}</td><td class="mono">tick ${s.tick}</td><td>${s.steps.map((x) => `<code class="r-step">${esc(x.name)}</code> ${esc(x.case || x.status)}`).join(', ')}</td></tr>`;
      }).join('')}</table><p class="vb-small">This list stays live. Type a run's name, like <code>t7</code>, to jump to its block.</p>`;
    };

    // ── the prompt: always at the bottom ──
    const prompt = makeEditor({
      prompt: true,
      label: 'fabsh prompt: type a flow or a word, Enter makes a block',
      describedBy: 'vb-plive',
      onInput: () => { if (!walking) hIndex = history.length; schedulePromptLive(); },
      onSubmit: (t) => submit(t),
      onKey: (e, ta) => {
        const t = ta.value;
        const caret = ta.selectionStart;
        if (e.key === 'ArrowUp' && !e.shiftKey && !t.slice(0, caret).includes('\n')) {
          if (hIndex === 0) return true;
          e.preventDefault();
          if (hIndex === history.length) hDraft = t;
          hIndex--;
          walking = true;
          prompt.set(history[hIndex]);
          walking = false;
          renderPromptLive();
          return true;
        }
        if (e.key === 'ArrowDown' && !e.shiftKey && !t.slice(caret).includes('\n') && hIndex < history.length) {
          e.preventDefault();
          hIndex++;
          walking = true;
          prompt.set(hIndex === history.length ? hDraft : history[hIndex]);
          walking = false;
          renderPromptLive();
          return true;
        }
        if (e.key === 'c' && e.ctrlKey && !e.metaKey && t && ta.selectionStart === ta.selectionEnd) { e.preventDefault(); prompt.set(''); renderPromptLive(); return true; }
        return false;
      },
    });
    $('[data-prompt]').appendChild(prompt.el);

    let pTimer = 0;
    function schedulePromptLive() { clearLater(pTimer); pTimer = later(renderPromptLive, 150); }
    function renderPromptLive() {
      const text = prompt.get();
      if (!text.trim()) { plive.innerHTML = 'Type a flow, or a word like <code>help</code>. Enter makes a block. Tab completes.'; return; }
      const c = Flow.check(text, env());
      const errs = c.diagnostics.filter((d) => d.severity === 'error');
      const cmd = c.command || {};
      if (c.kind === 'flow') {
        if (Flow.needsMore(text)) { plive.innerHTML = 'A <code>{</code> is still open, so Enter starts a new line. Shift+Enter always does.'; return; }
        if (errs.length) { plive.innerHTML = `${badge('error', plural(errs.length, 'error'))} <span>Enter turns it into a draft block, where each error has its fix.</span>`; return; }
        if (c.flow && Object.keys(c.flow.args).length) { plive.innerHTML = `${badge('ok', 'checks')} <span>It takes args, so it is a script. Enter makes a draft block where you save it and run it.</span>`; return; }
        plive.innerHTML = `${badge('ok', 'checks')} <span>Enter runs it as a new block.</span>`;
        return;
      }
      if (errs.length) { plive.innerHTML = `${badge('error')} <span>${prose(errs[0].message)}</span>${errs[0].hint ? ` <span class="vb-small">${prose(errs[0].hint)}</span>` : ''}`; return; }
      const jb = cmd.job && jobs.get(cmd.job);
      const notes = c.diagnostics.filter((d) => d.severity !== 'error').map((d) => prose(d.message)).join(' ');
      const says = {
        help: 'Enter adds a block that says what fabsh reads.',
        programs: 'Enter adds a block with every program and its types.',
        jobs: 'Enter adds a live list of runs.',
        clear: 'Enter removes every block that is not running.',
        status: jb ? `Enter shows block [${jb.id}].` : '',
        fg: jb ? `Enter shows block [${jb.id}].` : 'fg needs a run name, like <code>fg t7</code>.',
        stop: jb ? `Enter stops <code>${esc(cmd.job)}</code> in block [${jb.id}].` : '',
        save: lastDraft ? `Enter saves draft [${lastDraft.id}] as <code>${esc(cmd.name || '')}</code>.` : 'There is no draft to save yet.',
        send: jb ? `Enter sends <code>${esc(cmd.step)}.${esc(cmd.input)} ${esc(Flow.fmt(cmd.value || {}))}</code> to <code>${esc(cmd.job)}</code> in block [${jb.id}]. ${notes}` : '',
        reply: jb ? `Enter answers <code>${esc(cmd.step)}</code> as ${ME}: ${esc(cmd.answer)}.` : '',
        message: `It goes to ${esc(cmd.agent || '')}'s inbox exactly as typed. Agents are pretend here.`,
      };
      plive.innerHTML = says[c.kind] || '';
    }

    function submit(text) {
      prompt.closeMenu();
      if (!text.trim()) return;
      const c = Flow.check(text, env());
      const cmd = c.command || {};
      const errs = c.diagnostics.filter((d) => d.severity === 'error');
      if (c.kind !== 'flow' && errs.length) { renderPromptLive(); announce(errs[0].message); return; }
      if (history[history.length - 1] !== text) history.push(text);
      hIndex = history.length;
      hDraft = '';
      const done = () => { prompt.set(''); hIndex = history.length; renderPromptLive(); };
      const jb = cmd.job && jobs.get(cmd.job);
      switch (c.kind) {
        case 'flow': {
          if (c.ok && !Object.keys(c.flow.args).length) {
            const r = startRun(text, c.flow, { seed: 42, name: c.flow.name || null, warnings: c.diagnostics });
            if (!r.ok) { plive.innerHTML = `${badge('error')} ${prose(r.why)}`; return; }
            done();
            return;
          }
          done();
          makeDraft(text);
          return;
        }
        case 'help': makeInfo('help', helpHtml()); done(); return;
        case 'programs': makeInfo('programs', programsHtml()); done(); return;
        case 'jobs': makeInfo('jobs, live', jobsHtml); done(); return;
        case 'clear':
          for (const b of blocks.slice()) if (!(b.kind === 'run' && b.run.status === 'running')) removeBlock(b);
          done();
          return;
        case 'status':
        case 'fg':
          if (!jb) { plive.innerHTML = 'Name a run, like <code>fg t7</code>.'; return; }
          reveal(jb);
          done();
          return;
        case 'stop': stopRun(jb, 'stopped by you, from the prompt'); reveal(jb); done(); return;
        case 'save': {
          if (!lastDraft) { plive.textContent = 'There is no draft to save yet. Send a flow first, or start from a sample above.'; return; }
          const d = lastDraft;
          d.recheck();
          if (d.diags.some((x) => x.severity === 'error')) note(d, `\`save ${cmd.name}\` from the prompt: this draft still has errors.`, true);
          else d.save(cmd.name);
          reveal(d);
          done();
          return;
        }
        case 'send': {
          const r = jb.run.send(cmd.step, cmd.input, cmd.value, { by: ME });
          if (!r.ok) note(jb, `\`${text}\` from the prompt was refused: ${r.diagnostics.map((d) => d.message).join('; ')}`, true);
          else jb.sentNote(cmd.step, cmd.input, r, 'from the prompt');
          reveal(jb);
          done();
          return;
        }
        case 'reply': {
          const r = jb.run.reply(cmd.step, cmd.answer, { as: ME });
          if (!r.ok) note(jb, `\`${text}\` from the prompt: ${r.diagnostics[0].message}`, true);
          else note(jb, `You answered ${cmd.step}: ${cmd.answer}, from the prompt.`);
          reveal(jb);
          done();
          return;
        }
        case 'message':
          makeInfo(`to ${cmd.agent}`, `<pre class="vb-line">${painted(text)}</pre><p class="vb-p">In fabsh this goes to ${esc(cmd.agent)}'s inbox exactly as typed, and the agent works behind you. Agents are pretend in this prototype.</p>`);
          done();
          return;
        default:
          done();
      }
    }

    // ── the top bar and the starters ──
    root.addEventListener('click', (e) => {
      const st = e.target.closest('[data-starter]');
      if (st) {
        const s = STARTERS[Number(st.dataset.starter)];
        makeDraft(Flow.samples[s.key], { name: s.name, seed: s.seed });
        return;
      }
      const a = e.target.closest('[data-act]');
      if (!a) return;
      if (a.dataset.act === 'pauseall') {
        const runs = blocks.filter((b) => b.kind === 'run');
        const anyPlaying = runs.some((b) => b.playing && !b.run.quiet());
        for (const b of runs) { b.playing = !anyPlaying; b.renderAll(); }
        a.textContent = anyPlaying ? 'play every clock' : 'pause every clock';
      }
      if (a.dataset.act === 'collapseall') {
        const anyOpen = blocks.some((b) => !b.collapsed);
        for (const b of blocks) setCollapsed(b, anyOpen);
        a.textContent = anyOpen ? 'expand every block' : 'collapse every block';
      }
    });

    // ── one clock loop; each run block keeps its own pace ──
    const loop = (now) => {
      const dt = now - lastNow;
      lastNow = now;
      for (const b of blocks.slice()) {
        if (b.kind !== 'run' || !b.run || !b.playing || b.run.quiet()) continue;
        b.acc += dt;
        if (b.acc >= b.speed) { b.acc = 0; b.run.tick(); }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    // ── hello ──
    makeInfo('welcome', `${helpHtml()}<p class="vb-p">Start with <b>land, first try</b> above the prompt: it opens as a draft block with three mistakes. Fix them, save it as <code>land</code>, then run it as <code>t7</code> from the same block.</p>`, { sum: 'welcome: what blocks are and the words fabsh reads' });
    renderPromptLive();
    later(() => prompt.ta.focus(), 0);

    return () => {
      cancelAnimationFrame(raf);
      for (const id of timers) clearTimeout(id);
      timers.clear();
      document.removeEventListener('click', onDocClick);
      for (const b of blocks.slice()) if (b.dispose) b.dispose();
      style.remove();
      root.classList.remove('vb');
      root.innerHTML = '';
    };
  }

  window.Variants = window.Variants || {};
  window.Variants.B = { name: 'Live blocks', mount };
})();
