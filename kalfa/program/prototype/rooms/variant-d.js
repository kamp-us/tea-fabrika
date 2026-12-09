// PROTOTYPE, never merged: three ways rooms could hold what a flow summons.
// variant-d.js: "workspace". A team-chat workspace: a room tree on the left, the open room's own feed and one prompt in
// the middle, its members on the right. A room is where you run things, the way a folder is where a coding agent runs:
// open a room and every line you type runs in it. The model is B's, per name: a room keeps a live link to its parent,
// a name not found here is looked up above, up to #project, and a name defined here hides the same name above for that
// name only. Talk vs run follows the fabsh rule: a plain line is a program line; only a leading @name or #room makes it
// a message. Rooms, lookup, holes, borrowing and room keeping live here; checking, running and sending go through
// window.Flow (core.js).
(function () {
  'use strict';

  const ME = 'owner';

  // The saved land script, in this variant's form: @review and @ci are names, looked up from the run's own room when
  // it starts. build and the ask are the run's own steps.
  const LAND_SRC = [
    '// land: one ticket from first push to a merge question. @review and @ci are looked up when it starts',
    'args --ticket integer',
    'build --ticket $ticket as b     { pushed by head -> @review.check, stuck -> stopped }',
    '@review                         { approved -> @ci.check, changes max 2 -> b.fix }',
    '@ci                             { green -> ok.question { text: "merge it?" } within 1d, red max 3 -> b.fix { head: sha, notes: [log] } }',
    'ask.question --who @owner as ok { yes -> done, no -> stopped, timeout -> stopped }',
  ].join('\n');
  // What the engine registers as `land`, so `land --ticket 7 as t7` colors and checks. Each run re-reads LAND_SRC.
  const LAND_OWNED = [
    'args --ticket integer',
    'build --ticket $ticket as b       { pushed by head -> review.check, stuck -> stopped }',
    'review.check --by @scout as review { approved -> ci.check, changes max 2 -> b.fix }',
    'ci.check as ci                    { green -> ok.question { text: "merge it?" } within 1d, red max 3 -> b.fix { head: sha, notes: [log] } }',
    'ask.question --who @owner as ok   { yes -> done, no -> stopped, timeout -> stopped }',
  ].join('\n');

  // [room the line is typed in, line, why]. Buttons only fill the prompt.
  const TASK = [
    ['#project', 'summon review --by @scout in #land-7', ''],
    ['#project', 'cd #land-7', 'or click #land-7 in the tree'],
    ['#land-7', 'summon ci', ''],
    ['#land-7', 'land --ticket 7 as t7', ''],
    ['#land-7', '@ci check --head 3fa9c1e', 'borrowed: does t7 count it?'],
    ['#land-7', 'cd #bug-9', ''],
    ['#bug-9', '@ci check --head 3fa9c1e', 'which ci, if any?'],
    ['#bug-9', 'build --ticket 9 as b { pushed -> ??? within 1h, stuck -> stopped } &', ''],
    ['#bug-9', 'j1 1', 'pick from the hole'],
    ['#bug-9', 'summon ci', 'a second ci, local to #bug-9'],
    ['#bug-9', 'cd #project', ''],
    ['#project', '@ci status', 'the teammate\'s view: which ci?'],
    ['#project', 'cd #land-7', ''],
    ['#land-7', 'dismiss ci', 'refused while t7 borrows it'],
    ['#land-7', 'stop t7', 'then the leftover work'],
  ];
  const MORE = [
    ['#land-7', 'archive #land-7', 'while t7 runs and borrows its ci'],
    ['#land-7', 'kick @scout', 'while review is mid-check: scout is found above'],
    ['#project', 'kick @scout', 'the same, in the room scout belongs to'],
    ['#land-7', 'land it when ci is green', 'a sentence typed as a plain line'],
    ['#land-7', '#land-7 land it when ci is green', 'the same, as a message'],
    ['#land-7', '@alex can you watch t7?', 'a message to a person'],
    ['#land-7', '@ci is flaky today', 'a sentence that starts with a program'],
    ['#project', 'room #docs', 'a new room under the one you are in'],
    ['#project', 'summon ci in #project', 'a project ci: rooms with their own keep theirs'],
    ['#project', 'invite @pat', 'pat joins after t7 was forked'],
    ['#land-7', 'invite @pat', 'changes nothing: pat is reached already'],
    ['#bug-9', '@ci status', 'after pat joined: still its own ci'],
    ['#land-7', 'archive #land-7', 'after stop t7 and the leftover'],
    ['#bug-9', 'build --ticket 9 as b { pushed -> ??? within 1h, stuck -> stopped } &', 'a second hole job'],
    ['#bug-9', 'awkward j2 repeat-push', 'the same answer twice while the hole is open'],
    ['#bug-9', 'wait 1h', 'the hole runs out of time'],
    ['#bug-9', 'build --ticket 9 as b { pushed -> ???, stuck -> stopped }', 'a hole with no time limit'],
  ];

  // What @alex does on his own while the task runs: one line he runs and two messages.
  const SCRIPT = [
    { id: 'alex-run', by: 'alex', room: '#land-7', line: '@ci status', when: (W) => { const j = W.jobs.get('t7'); return j && W.t - j.made >= 2; } },
    { id: 'alex-say', by: 'alex', room: '#land-7', line: '#land-7 t7 is moving, @owner. I will keep an eye on ci from here', when: (W) => { const j = W.jobs.get('t7'); return j && W.t - j.made >= 5; } },
    { id: 'alex-hole', by: 'alex', room: '#bug-9', line: '#bug-9 @owner b pushed on bug 9, your call where it goes', when: (W) => [...W.jobs.values()].some((j) => j.from.name === 'bug-9' && [...j.holes.values()].some((h) => h.open)) },
  ];

  const WORDS = ['cd', 'who', 'ps', 'jobs', 'ls', 'summon', 'dismiss', 'room', 'invite', 'kick', 'archive', 'wait', 'clock', 'help', 'clear', 'stop', 'awkward'];
  const READ_ONLY = ['cd', 'who', 'ps', 'jobs', 'ls', 'help', 'clear', 'wait', 'clock'];

  const CSS = `
  .vd { height:100%; display:grid; grid-template-columns:236px minmax(0,1fr) 292px; background:var(--pane); color:var(--ink); font:var(--fs-body)/1.5 var(--sans); }
  .vd code, .vd .mono { font-family:var(--mono); font-variant-ligatures:none; font-size:.92em; }
  .vd button { all:unset; cursor:pointer; box-sizing:border-box; }
  .vd button:focus-visible { outline:2px solid var(--focus, var(--border-strong)); outline-offset:-2px; }
  .vd-h { font-size:var(--fs-micro); color:var(--faint); text-transform:uppercase; letter-spacing:.06em; margin:var(--s-4) var(--s-3) var(--s-1); }
  .vd-left { border-right:1px solid var(--line); background:var(--surface-sunken); display:grid; grid-template-rows:auto auto minmax(0,1fr); min-height:0; }
  .vd-proj { padding:var(--s-3) var(--s-3) 0; }
  .vd-proj b { font:600 var(--fs-head)/1.3 var(--sans); }
  .vd-proj div { font-size:var(--fs-small); color:var(--faint); }
  .vd-tree { list-style:none; margin:0; padding:0 var(--s-2); }
  .vd-tree li button { display:grid; grid-template-columns:max-content minmax(0,1fr); gap:var(--s-2); width:100%; padding:3px var(--s-2); border-radius:var(--r-sm); align-items:baseline; }
  .vd-tree li button:hover { background:var(--surface-hover); }
  .vd-tree li button[aria-current="true"] { background:var(--surface-selected); }
  .vd-tree .nm { font:var(--fs-body)/1.4 var(--mono); color:var(--ink); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .vd-tree .nm .g { color:var(--faint); }
  .vd-tree .nm.unread { font-weight:600; }
  .vd-tree .nm.arch { color:var(--faint); text-decoration:line-through; }
  .vd-tree .marks { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:2px 4px; font-size:var(--fs-micro); color:var(--faint); white-space:nowrap; }
  .vd-tree .sub { grid-column:1 / -1; font-size:var(--fs-micro); color:var(--faint); padding-left:2px; }
  .vd-mk { border:1px solid var(--border-faint); border-radius:var(--r-sm); padding:0 4px; line-height:1.5; }
  .vd-mk.running { color:var(--running); border-color:currentColor; }
  .vd-mk.running::before { content:''; display:inline-block; width:5px; height:5px; border-radius:50%; background:currentColor; margin-right:3px; vertical-align:1px; animation:vd-pulse 1.6s ease-in-out infinite; }
  @keyframes vd-pulse { 50% { opacity:.25; } }
  .vd-mk.done { color:var(--done); border-color:currentColor; }
  .vd-mk.stopped { color:var(--stuck); border-color:currentColor; }
  .vd-mk.waits { color:var(--turn-text); border-color:currentColor; font-weight:600; }
  .vd-try { overflow:auto; min-height:0; padding:0 var(--s-2) var(--s-6); border-top:1px solid var(--line); }
  .vd-try ol { margin:0; padding:0; list-style:none; }
  .vd-try li button { display:block; width:100%; padding:2px var(--s-2); border-radius:var(--r-sm); }
  .vd-try li button:hover { background:var(--surface-hover); }
  .vd-try .ln { font:var(--fs-micro)/1.5 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; }
  .vd-try .ln .w { color:var(--faint); }
  .vd-try .why { display:block; font-size:var(--fs-micro); color:var(--faint); }
  .vd-mid { display:grid; grid-template-rows:auto minmax(0,1fr) auto; min-height:0; }
  .vd-where { padding:var(--s-3) var(--s-4) var(--s-2); border-bottom:1px solid var(--line); }
  .vd-crumbs { font:var(--fs-head)/1.3 var(--mono); display:flex; flex-wrap:wrap; gap:2px; align-items:baseline; }
  .vd-crumbs button { color:var(--faint); } .vd-crumbs button:hover { color:var(--ink); text-decoration:underline; }
  .vd-crumbs .sep { color:var(--faint); }
  .vd-crumbs .cur { font-weight:600; color:var(--ink); }
  .vd-crumbs .lbl { font:var(--fs-small) var(--sans); color:var(--faint); margin-right:var(--s-2); }
  .vd-where .says { font-size:var(--fs-small); color:var(--faint); margin-top:2px; }
  .vd-feed { overflow:auto; padding:var(--s-2) var(--s-4) var(--s-3); min-height:0; }
  .vd-feed > .vd-empty { color:var(--faint); font-size:var(--fs-small); padding:var(--s-4) 0; }
  .vd-msg { display:grid; grid-template-columns:64px minmax(0,1fr); gap:0 var(--s-3); margin-top:var(--s-3); }
  .vd-msg .who { font:600 var(--fs-small)/1.6 var(--mono); text-align:right; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .vd-msg .who small { display:block; font:var(--fs-micro) var(--sans); color:var(--faint); font-weight:400; }
  .vd-msg .body { min-width:0; }
  .vd-msg .line { font:var(--fs-body)/1.6 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; cursor:pointer; }
  .vd-msg .line:hover { background:var(--surface-hover); }
  .vd-msg .line .ps { color:var(--faint); user-select:none; }
  .vd-msg .talk { font-size:var(--fs-prose); line-height:1.5; white-space:pre-wrap; overflow-wrap:anywhere; }
  .vd-msg .talk .to { font-size:var(--fs-micro); color:var(--faint); margin-left:var(--s-2); }
  .vd-msg.mine .who { color:var(--c-person); }
  .vd-out { margin-left:calc(64px + var(--s-3)); font-size:var(--fs-small); color:var(--faint); }
  .vd-out.did { color:var(--ink); }
  .vd-out.bad { color:var(--ink); }
  .vd-out.bad::before { content:'refused: '; color:var(--stuck); font-weight:600; }
  .vd-ev { margin-left:calc(64px + var(--s-3)); font-size:var(--fs-small); color:var(--faint); display:grid; grid-template-columns:40px minmax(0,1fr); gap:var(--s-2); }
  .vd-ev .t { font:var(--fs-micro)/1.9 var(--mono); color:var(--faint); text-align:right; }
  .vd-ev.loud { color:var(--ink); }
  .vd-ev.bad .b::before { content:'stopped: '; color:var(--stuck); font-weight:600; }
  .vd-ev.ask { color:var(--ink); }
  .vd-ev.ask .b::before { content:'waits for you: '; color:var(--turn-text); font-weight:600; }
  .vd-ev.notice .b::before { content:'run: '; color:var(--faint); font-weight:600; }
  .vd-tbl { margin-left:calc(64px + var(--s-3)); display:grid; gap:0 var(--s-3); font-size:var(--fs-small); margin-top:2px; margin-bottom:4px; color:var(--faint); }
  .vd-tbl .h { color:var(--faint); font-size:var(--fs-micro); }
  .vd-tbl .c { font-family:var(--mono); color:var(--ink); white-space:nowrap; }
  .vd-fill { cursor:pointer; } .vd-fill:hover { text-decoration:underline; }
  .vd-help { margin-left:calc(64px + var(--s-3)); font-size:var(--fs-small); color:var(--faint); }
  .vd-last { border-top:1px solid var(--line); padding:var(--s-1) var(--s-4); font-size:var(--fs-small); color:var(--faint); background:var(--surface-sunken); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .vd-last .lbl { margin-right:var(--s-2); }
  .vd-prompt { border-top:1px solid var(--line); padding:var(--s-2) var(--s-4) var(--s-2); background:var(--surface-raised); }
  .vd-ed { display:grid; grid-template-columns:auto auto minmax(0,1fr); gap:var(--s-2); align-items:start; }
  .vd-mode { font-size:var(--fs-micro); line-height:1.5; margin-top:3px; border:1px solid var(--border); border-radius:var(--r-sm); padding:0 5px; color:var(--faint); min-width:46px; text-align:center; }
  .vd-mode.say { border-style:dashed; color:var(--ink); }
  .vd-ps1 { font:var(--fs-body)/1.6 var(--mono); color:var(--c-room); white-space:pre; user-select:none; }
  .vd-box { position:relative; }
  .vd-box pre, .vd-box textarea { margin:0; padding:0; border:0; font:var(--fs-body)/1.6 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; tab-size:2; letter-spacing:0; }
  .vd-box pre { min-height:1.6em; color:var(--ink); }
  .vd-box textarea { position:absolute; inset:0; width:100%; height:100%; resize:none; overflow:hidden; background:transparent; color:transparent; caret-color:var(--ink); outline:none; }
  .vd-hint { font-size:var(--fs-small); color:var(--faint); min-height:52px; margin-top:var(--s-1); }
  .vd-hint > div { white-space:pre-wrap; overflow-wrap:anywhere; }
  .vd-hint .res { font-family:var(--mono); font-size:var(--fs-micro); }
  .vd-hint .bad::before { content:'error: '; color:var(--stuck); font-weight:600; }
  .vd-hint .warn::before { content:'note: '; color:var(--ink); font-weight:600; }
  .vd-hint .go { color:var(--ink); }
  .vd-right { border-left:1px solid var(--line); overflow:auto; min-height:0; padding:0 var(--s-2) var(--s-6); background:var(--surface-sunken); }
  .vd-right .lead { font-size:var(--fs-micro); color:var(--faint); margin:0 var(--s-3) var(--s-2); }
  .vd-mem { padding:var(--s-1) var(--s-3); border-radius:var(--r-sm); }
  .vd-mem:hover { background:var(--surface-hover); }
  .vd-mem .top { display:flex; gap:var(--s-2); align-items:baseline; flex-wrap:wrap; }
  .vd-mem .nm { font:600 var(--fs-small) var(--mono); }
  .vd-mem .where { font-size:var(--fs-micro); color:var(--faint); }
  .vd-mem .where b { font-weight:600; color:var(--ink); }
  .vd-mem .hides { font:var(--fs-micro) var(--mono); color:var(--faint); }
  .vd-mem .st { font-size:var(--fs-micro); color:var(--faint); }
  .vd-mem .new { font-size:var(--fs-micro); border:1px solid var(--border-strong); border-radius:var(--r-sm); padding:0 4px; color:var(--ink); }
  .vd-run { margin:0 var(--s-3) var(--s-2); padding:var(--s-1) var(--s-2); border:1px solid var(--border-faint); border-radius:var(--r); font-size:var(--fs-micro); color:var(--faint); background:var(--surface-card); }
  .vd-run .top { display:flex; gap:var(--s-2); align-items:baseline; }
  .vd-run .nm { font:600 var(--fs-small) var(--mono); color:var(--c-job); }
  .vd-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); }
  .vd .r-program { color:var(--c-program); } .vd .r-step { color:var(--c-step); } .vd .r-input { color:var(--c-input); } .vd .r-answer { color:var(--c-answer); }
  .vd .r-flag { color:var(--c-flag); } .vd .r-value { color:var(--c-value); } .vd .r-keyword { color:var(--c-keyword); } .vd .r-op { color:var(--c-op); }
  .vd .r-punct { color:var(--c-punct); } .vd .r-comment { color:var(--c-comment); font-style:italic; } .vd .r-field { color:var(--c-field); } .vd .r-type { color:var(--c-type); }
  .vd .r-job { color:var(--c-job); } .vd .r-verb { color:var(--c-verb); font-weight:600; } .vd .r-agent { color:var(--c-agent); } .vd .r-text { color:var(--c-text); }
  .vd .r-process { color:var(--c-process); font-weight:600; } .vd .r-person { color:var(--c-person); } .vd .r-room { color:var(--c-room); font-weight:600; }
  .vd .r-hole { color:var(--surface-sunken); background:var(--c-hole); border-radius:3px; font-weight:700; }
  .vd .r-new-name { color:var(--ink); text-decoration:underline dotted var(--faint); text-underline-offset:3px; }
  .vd .r-unknown { color:var(--c-unknown); text-decoration:underline wavy var(--c-unknown); text-underline-offset:3px; }
  .vd .e-error { text-decoration:underline wavy var(--stuck); text-underline-offset:3px; }
  .vd .e-warning { text-decoration:underline dotted var(--faint); text-underline-offset:3px; }
  .vd .k-person { color:var(--c-person); } .vd .k-agent { color:var(--c-agent); } .vd .k-program { color:var(--c-process); } .vd .k-step { color:var(--c-step); } .vd .k-run { color:var(--c-job); } .vd .k-sys { color:var(--faint); }
  `;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // fabsh's sentences: plain words, with `code` for what a person types or reads as code
  const prose = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
  const plain = (s) => String(s).replace(/`([^`]+)`/g, '$1');
  const paint = (text, spans) => {
    let out = '';
    let at = 0;
    for (const s of (spans || []).slice().sort((a, b) => a.from - b.from)) {
      if (s.from < at || s.to <= s.from) continue;
      out += esc(text.slice(at, s.from));
      const cls = `r-${s.role}${s.err && s.role !== 'unknown' ? ' e-' + s.err : ''}`;
      const tip = s.reason || s.info;
      out += `<span class="${cls}"${tip ? ` title="${esc(tip)}"` : ''}>${esc(text.slice(s.from, s.to))}</span>`;
      at = s.to;
    }
    return out + esc(text.slice(at));
  };
  const clock = (t) => (t >= 60 ? `${Math.floor(t / 60)}h${t % 60 ? ` ${t % 60}m` : ''}` : `${t}m`);
  const dur = (s) => {
    const m = /^(\d+)(ms|s|m|h|d)$/.exec(s || '');
    if (!m) return null;
    return { ms: 1 / 60000, s: 1 / 60, m: 1, h: 60, d: 1440 }[m[2]] * Number(m[1]);
  };
  const words = (text) => [...text.matchAll(/\S+/g)].map((m) => ({ text: m[0], from: m.index, to: m.index + m[0].length }));
  const sp = (w, role, more) => ({ from: w.from, to: w.to, text: w.text, role, ...more });
  const D = (code, severity, from, to, message, more) => ({ code, severity, from, to, message, ...more });
  const fieldsOf = (tyText) => [...String(tyText || '').matchAll(/(\w+):/g)].map((m) => m[1]);
  const fmtV = (F, v) => (v && Object.keys(v).length ? ' ' + F.fmt(v) : '');
  const uniq = (xs) => [...new Set(xs.filter(Boolean))];
  const list = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

  // A trailing `&` sends a line to the background, unless it is the `&` of a route that goes on.
  const bgAmp = (F, text) => {
    const m = /&\s*$/.exec(text);
    if (!m || /(->|&|,|\(|\|)\s*&\s*$/.test(text)) return null;
    return F.needsMore(text.slice(0, m.index)) ? null : m;
  };

  // Replace parts of a line for the engine, and map every engine position back to what the person typed.
  const rewrite = (text, reps) => {
    reps = reps.slice().sort((a, b) => a.from - b.from || a.to - b.to);
    let out = '';
    let s = 0;
    const segs = [];
    for (const r of reps) {
      if (r.from > s) { segs.push({ s, t: out.length, len: r.from - s, same: true }); out += text.slice(s, r.from); }
      segs.push({ s: r.from, t: out.length, len: r.text.length, same: false, anchor: r.anchor || [r.from, r.to] });
      out += r.text;
      s = Math.max(s, r.to);
    }
    if (s < text.length) { segs.push({ s, t: out.length, len: text.length - s, same: true }); out += text.slice(s); }
    const back = (p, end) => {
      for (const g of segs) {
        const inside = end ? p > g.t && p <= g.t + g.len : p >= g.t && p < g.t + g.len;
        if (!inside) continue;
        if (g.same) return { at: g.s + (p - g.t) };
        return { at: end ? g.anchor[1] : g.anchor[0], rep: true };
      }
      return { at: text.length, rep: true };
    };
    const spans = (xs) => xs.map((x) => { const a = back(x.from, false); const b = back(x.to, true); return a.rep || b.rep ? null : { ...x, from: a.at, to: b.at }; }).filter(Boolean);
    const diags = (xs) => xs.map((g) => {
      const a = back(g.from, false);
      const b = back(Math.max(g.to, g.from), true);
      const m = { ...g, from: a.at, to: Math.max(a.at, b.at) };
      if (g.fix) {
        const fa = back(g.fix.from, false);
        const fb = back(g.fix.to, true);
        if (fa.rep || fb.rep) delete m.fix;
        else m.fix = { ...g.fix, from: fa.at, to: Math.max(fa.at, fb.at) };
      }
      return m;
    });
    return { text: out, same: !reps.length, spans, diags };
  };

  // ── the world: rooms with their own feeds, members, jobs, and the clock. No DOM, so a node harness can drive it. ──
  class World {
    constructor(F) {
      this.F = F;
      F.define('land', LAND_OWNED);
      this.t = 0;
      this.seed = 42;
      this.rooms = [];
      this.lineNo = 0;
      this.project = this.makeRoom('project', null, 'room', '@everyone');
      for (const [n, k] of [['owner', 'person'], ['alex', 'person'], ['sam', 'person'], ['scout', 'agent']]) this.project.members.set(n, { kind: k, name: n, joined: 0, room: this.project, line: 0 });
      this.makeRoom('land-7', this.project, 'room', '@alex');
      this.makeRoom('bug-9', this.project, 'room', '@sam');
      this.here = this.project;
      this.jobs = new Map();
      this.unnamed = 0;
      this.lanes = [];
      this.listeners = [];
      this.log = [];
      this.fresh = [];
      this.ctx = null;
      this.capture = null;
      this.lastLine = null;
      this.scriptDone = new Set();
      this.clockOn = false;
    }

    // ── rooms and names ──
    makeRoom(name, parent, kind, by) {
      const r = { name, parent, kind, by, made: this.t, members: new Map(), job: null, feed: [], unread: 0, mentions: 0, history: [], draft: '', archived: null, line: this.lineNo };
      this.rooms.push(r);
      return r;
    }
    path(room) {
      if (room === this.project) return '#project';
      const parts = [];
      for (let r = room; r && r !== this.project; r = r.parent) parts.unshift(r.name);
      return '#' + parts.join('/');
    }
    at(m) { return `${this.path(m.room)}/@${m.name}`; }
    chain(room) { const out = []; for (let r = room; r; r = r.parent) out.push(r); return out; }
    chainText(room) { return this.chain(room).map((r) => `\`${this.path(r)}\``).join(' -> '); }
    children(room) { return this.rooms.filter((x) => x.parent === room); }
    under(room) { return this.rooms.filter((x) => this.chain(x).includes(room)); }
    findRoom(ref, from) {
      from = from || this.here;
      if (ref === '..') return from.parent || null;
      if (!/^#[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/.test(ref)) return null;
      const parts = ref.slice(1).split('/');
      let r = parts[0] === 'project' ? this.project : this.rooms.find((x) => x.name === parts[0]) || null;
      for (const p of parts.slice(1)) { if (!r) return null; r = this.rooms.find((x) => x.parent === r && x.name === p) || null; }
      return r;
    }
    roomNames() { return this.rooms.filter((r) => !r.archived).map((r) => this.path(r)); }
    // A name not found here is looked up in the parent, then its parent, up to #project, now. A name here hides the
    // same name above, for that name only.
    resolve(room, name) {
      let depth = 0;
      for (let r = room; r; r = r.parent, depth++) {
        const m = r.members.get(name);
        if (!m) continue;
        const hides = [];
        for (let q = r.parent; q; q = q.parent) if (q.members.has(name)) hides.push(q.members.get(name));
        return { m, room: r, depth, hides };
      }
      const chain = this.chain(room);
      const elsewhere = this.rooms.filter((r) => !chain.includes(r) && !r.archived && r.members.has(name)).map((r) => r.members.get(name));
      return { m: null, elsewhere };
    }
    whereWords(R) {
      if (!R.m) return 'reaches nothing';
      if (R.depth === 0) return 'here';
      return `found in \`${this.path(R.room)}\``;
    }
    // `@ci -> #land-7/@ci (here; hides #project/@ci)`: the one shape every resolution is shown in
    arrow(name, R) {
      if (!R.m) return `\`@${name} -> nothing\``;
      return `\`@${name} -> ${this.at(R.m)}\` (${R.depth === 0 ? 'here' : 'found in `' + this.path(R.room) + '`'}${R.hides.length ? `; hides ${R.hides.map((x) => '`' + this.at(x) + '`').join(', ')}` : ''})`;
    }
    kindWords(m) {
      if (m.kind === 'person') return 'a person';
      if (m.kind === 'agent') return 'an agent';
      if (m.kind === 'program') return `the program \`${m.program} ${m.version}${m.argText ? ' ' + m.argText : ''}\``;
      if (m.kind === 'step') return `${m.job.name}'s step, \`${m.program}\``;
      return m.kind;
    }
    roleOf(m) { return !m ? 'unknown' : m.kind === 'program' ? 'process' : m.kind; }
    people() { return [...this.project.members.values()].filter((m) => m.kind === 'person').map((m) => '@' + m.name); }
    env() {
      return { jobs: Object.fromEntries([...this.jobs].map(([n, j]) => [n, j.run])), agents: ['@scout'], people: [...this.people(), '@scout'], me: '@' + ME };
    }
    procs() { const out = []; for (const r of this.rooms) for (const m of r.members.values()) if (m.kind === 'program') out.push(m); return out; }

    // ── what a summoned program is doing, and for whom ──
    users(proc) {
      const out = [];
      for (const j of this.jobs.values()) {
        if (j.run.status !== 'running') continue;
        for (const [step, p] of Object.entries(j.binds)) {
          if (p !== proc) continue;
          const routes = j.run.flow.routes.filter((r) => r.sends.some((s) => s.to === step)).map((r) => `${r.from}.${r.answer} -> @${step}.${r.sends.find((s) => s.to === step).input}`);
          out.push({ job: j, step, routes });
        }
      }
      return out;
    }
    busy(proc) {
      const out = [];
      for (const j of this.jobs.values()) {
        if (j.run.status !== 'running') continue;
        for (const [step, p] of Object.entries(j.binds)) {
          if (p !== proc) continue;
          const st = j.run.steps[step];
          if (st && (st.work || st.inbox.length || j.run.pending.some((x) => x.to === step))) out.push(j.name);
        }
      }
      for (const l of this.lanes) if (l.proc === proc && !l.run.quiet()) out.push(l.forWhat);
      return [...new Set(out)];
    }
    // programs that do their work through this agent (`--by @scout`)
    workedBy(name) { return this.procs().filter((p) => new RegExp(`--by\\s+@${name}\\b`).test(p.argText || '')); }
    round(job) { const s = job.run.state(); return s.round ? s.round.value : null; }

    // ── output: each entry lands in one or more rooms' feeds ──
    on(fn) { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter((x) => x !== fn); }; }
    withRooms(rooms, fn) { const prev = this.ctx; this.ctx = uniq(rooms); try { return fn(); } finally { this.ctx = prev; } }
    push(entry) {
      entry.seq = this.log.length + 1;
      entry.t = this.t;
      entry.rooms = uniq(entry.rooms || this.ctx || [this.here]);
      this.log.push(entry);
      this.fresh.push(entry);
      if (this.capture) this.capture.push(entry);
      for (const r of entry.rooms) {
        r.feed.push(entry);
        if (r !== (this.viewing || this.here)) { r.unread++; if (entry.mentions && entry.mentions.includes(ME) && entry.by !== ME) r.mentions++; }
      }
    }
    out(s, cls) { this.push({ kind: 'out', cls: cls || '', html: prose(s), text: plain(s) }); }
    did(s) { this.out(s, 'did'); }
    bad(s) { this.out(s, 'bad'); }
    ev(s, cls, rooms) { this.push({ kind: 'ev', cls: cls || '', html: prose(s), text: plain(s), rooms }); }
    raw(html, text) { this.push({ kind: 'raw', html, text }); }
    notify() {
      const fresh = this.fresh;
      this.fresh = [];
      for (const fn of this.listeners.slice()) fn(fresh);
    }

    // ── the clock: one tick is one pretend minute ──
    tick(n) {
      for (let k = 0; k < (n || 1); k++) {
        this.t += 1;
        for (const j of this.jobs.values()) if (!j.run.quiet()) j.run.tick();
        for (const l of this.lanes) if (!l.run.quiet()) l.run.tick();
        this.lanes = this.lanes.filter((l) => !l.run.quiet());
        for (const j of this.jobs.values()) this.holeClock(j);
        for (const s of SCRIPT) if (!this.scriptDone.has(s.id) && s.when(this)) { this.scriptDone.add(s.id); this.submit(s.line, s.by, this.findRoom(s.room)); }
      }
      this.notify();
    }

    // ── open a room: the same as `cd #room`, without a line in any feed ──
    open(room) {
      if (!room) return;
      const from = this.here;
      this.here = room;
      room.unread = 0;
      room.mentions = 0;
      this.lastLine = { by: ME, room: from, line: `cd ${this.path(room)}`, clicked: true, outs: [{ cls: 'did', text: `opened ${this.path(room)}` }] };
      this.notify();
    }

    // ── one line, typed by a person in a room. Every line is read the same way, whoever types it ──
    submit(text, by, room) {
      by = by || ME;
      room = room || this.here;
      const a = this.read(text, room, by);
      const mem = this.project.members.get(by);
      if (mem) mem.seen = { room, t: this.t };
      if (text.trim() && by === ME) {
        if (room.history[room.history.length - 1] !== text) room.history.push(text);
      }
      this.lineNo++;
      const capture = [];
      this.capture = capture;
      const viewing = this.viewing;
      if (by === ME) this.viewing = room;
      this.withRooms([room], () => {
        const errs = a.diags.filter((g) => g.severity === 'error');
        if (a.mode !== 'say' || errs.length || !a.exec) this.push({ kind: 'typed', by, line: text, html: paint(text, a.spans), text: `${this.path(room)} $ ${text}`, ps: `${this.path(room)} $` });
        if (!text.trim()) return;
        if (errs.length) for (const g of errs) this.bad(`${g.message}${g.hint ? ` (${g.hint})` : ''}`);
        else if (a.exec) a.exec();
        else this.bad('there is nothing to run');
      });
      this.capture = null;
      this.viewing = viewing;
      if (by === ME) this.lastLine = { by, room, line: text, mode: a.mode, outs: capture.filter((e) => e.kind !== 'typed' && e.kind !== 'say').map((e) => ({ cls: e.cls || e.kind, text: e.text })), said: capture.find((e) => e.kind === 'say') };
      if (this.here !== room && by === ME) { this.here.unread = 0; this.here.mentions = 0; }
      this.notify();
      return a;
    }

    // ── lanes: one input to a program, outside every run, its answer back to whoever asked, in the room they asked ──
    lane({ program, input, argText, step, value, proc, forWhat, onAnswer, rooms }) {
      const c = this.F.check(`${program}.${input}${argText ? ' ' + argText : ''} as ${step}`, this.env());
      if (!c.flow) return { ok: false, diagnostics: c.diagnostics };
      const run = this.F.run(c.flow, {}, { name: step, seed: this.seed++ });
      const r = run.send(step, input, value, { by: '@' + ME });
      if (!r.ok) return r;
      const origin = rooms || this.ctx || [this.here];
      const L = { run, proc, step, input, value: r.value, forWhat, onAnswer };
      run.on((s, fresh) => { for (const ev of fresh) if (ev.kind === 'answer' && ev.mark !== 'dropped') this.withRooms(origin, () => onAnswer(ev, L)); });
      this.lanes.push(L);
      return { ok: true, lane: L, value: r.value };
    }

    // ── a flow's @names: looked up from the room the run will live under, at the moment it starts ──
    bindNames(text, from) {
      const reps = [];
      const binds = {};
      const problems = [];
      const found = new Map();
      const look = (name, a, b) => {
        if (!found.has(name)) found.set(name, { R: this.resolve(from, name), at: [a, b], input: null });
        return found.get(name);
      };
      for (const m of text.matchAll(/(->|&)(\s*)@([a-z][\w-]*)\.([a-z]\w*)/g)) {
        const at = m.index + m[1].length + m[2].length;
        const x = look(m[3], at, at + 1 + m[3].length);
        if (!x.input) x.input = m[4];
        reps.push({ from: at, to: at + 1, text: '', anchor: [at, at + 1 + m[3].length], name: m[3] });
      }
      const heads = [];
      for (const m of text.matchAll(/^([ \t]*)@([a-z][\w-]*)(?=[ \t]*(\{|$))/gm)) {
        const at = m.index + m[1].length;
        look(m[2], at, at + 1 + m[2].length);
        heads.push({ at, name: m[2] });
      }
      for (const [name, x] of found) {
        const m = x.R.m;
        if (!m) { problems.push({ name, at: x.at, msg: `\`@${name}\` reaches nothing from \`${this.path(from)}\`: not in ${this.chain(from).map((r) => '`' + this.path(r) + '`').join(' or ')}${x.R.elsewhere.length ? `. ${x.R.elsewhere.map((e) => '`' + this.at(e) + '`').join(' and ')} ${x.R.elsewhere.length === 1 ? 'is' : 'are'} in a room beside or under it; names look up, never across or down` : ''}` }); continue; }
        if (m.kind !== 'program') { problems.push({ name, at: x.at, msg: `\`@${name}\` is ${this.kindWords(m)}; a flow here routes only to summoned programs` }); continue; }
        binds[name] = m;
      }
      for (const h of heads) {
        const m = binds[h.name];
        const x = found.get(h.name);
        const d = m ? this.F.describe(m.program) : null;
        const input = x.input || (d ? Object.keys(d.inputs).find((k) => !d.inputs[k].sentBy) : 'check');
        const repl = m ? `${m.program}.${input}${m.argText ? ' ' + m.argText : ''} as ${h.name}` : h.name;
        reps.push({ from: h.at, to: h.at + 1 + h.name.length, text: repl, anchor: [h.at, h.at + 1 + h.name.length], name: h.name, head: true });
      }
      return { reps, binds, problems };
    }

    // ── holes: `???` on a route. Under the hood each is an ask to the person who started the job ──
    holeReps(text) {
      const holes = [];
      const reps = [];
      const diags = [];
      let n = 0;
      for (const m of text.matchAll(/\?\?\?/g)) {
        n++;
        const step = `hole${n}`;
        const w = /^\s+within\s+(\S+)/.exec(text.slice(m.index + 3));
        const a = /([a-z]\w*)(?:\s+by\s+\w+)?(?:\s+max\s+\d+)?\s*->\s*$/.exec(text.slice(0, m.index));
        if (!w) diags.push(D('hole-needs-within', 'error', m.index, m.index + 3, '`???` asks you, and an ask with no time limit can wait forever, so a hole needs `within`', { hint: 'add `within 1h`: when the time runs out, the job stops', fix: { from: m.index + 3, to: m.index + 3, text: ' within 1h' } }));
        holes.push({ step, at: m.index, end: m.index + 3, within: w ? w[1].replace(/[,}]+$/, '') : null, answer: a ? a[1] : null });
        reps.push({ from: m.index, to: m.index + 3, text: `${step}.question { text: "pick where this answer goes" }`, anchor: [m.index, m.index + 3] });
      }
      return { holes, reps, diags };
    }

    // ── a job: a flow run, living in its own room under the room it was started in ──
    startJob({ flow, name, from, binds, holes, line, args }) {
      const room = this.makeRoom(name, from, 'run', '@' + ME);
      let run;
      try { run = this.F.run(flow, args || {}, { name, seed: this.seed++ }); } catch (e) { this.rooms = this.rooms.filter((r) => r !== room); return { ok: false, message: e.message }; }
      const job = { name, room, from, run, binds: binds || {}, holes: new Map((holes || []).map((h) => [h.step, { ...h, open: false, asked: 0, value: null, deadline: null, options: [], picked: null, reply: null }])), line, made: this.t, ended: false, leftover: [] };
      room.job = job;
      for (const [s, st] of Object.entries(run.flow.steps)) {
        if (job.binds[s] || job.holes.has(s)) continue;
        room.members.set(s, { kind: 'step', name: s, program: st.program, job, room, joined: this.t, line: this.lineNo });
      }
      this.jobs.set(name, job);
      run.on((s, fresh) => this.withRooms([job.room], () => this.fromJob(job, fresh)));
      this.ev(`@owner started \`${line}\` from \`${this.path(from)}\`. This room is the run: its own steps are members here${Object.keys(job.binds).length ? `, and it borrows ${Object.values(job.binds).map((p) => '`' + this.at(p) + '`').join(' and ')}` : ''}.`, 'notice', [room]);
      return { ok: true, job };
    }
    who(job, step) {
      const p = job.binds[step];
      if (p) return `\`${this.at(p)}\``;
      if (job.holes.has(step)) return '`???`';
      return `\`${this.path(job.room)}/@${step}\``;
    }
    target(job, to) {
      const [step, input] = to.split('.');
      if (!input) return `\`${step}\``;
      if (job.holes.has(step)) return '`???`';
      return `${this.who(job, step)} ${input}`;
    }
    clean(job, s) {
      let out = String(s || '');
      for (const h of job.holes.keys()) out = out.replace(new RegExp(`\\b${h}\\.question\\b`, 'g'), '???').replace(new RegExp(`\\b${h}\\b`, 'g'), '???');
      for (const [n, p] of Object.entries(job.binds)) out = out.replace(new RegExp(`(^|[\\s(])${n}\\.`, 'g'), `$1${this.at(p)}.`);
      return out;
    }

    fromJob(job, fresh) {
      const F = this.F;
      for (const ev of fresh) {
        const tag = `\`${job.name}\``;
        if (ev.kind === 'answer') {
          const hole = job.holes.get(ev.step);
          if (hole) {
            if (ev.case === 'timeout') this.ev(`${tag}: \`???\` ran out of time (${hole.within}) with nobody picking, so ${job.name} goes to stopped`, 'bad', [job.room, job.from]);
            continue;
          }
          const v = fmtV(F, ev.value);
          const p = job.binds[ev.step];
          const toHole = ev.mark === 'routed' && (ev.to || []).map((x) => x.split('.')[0]).find((x) => job.holes.has(x));
          if (toHole) { this.openHole(job, job.holes.get(toHole), ev); continue; }
          if (ev.mark === 'routed') {
            const cap = ev.cap ? `; it counts against ${job.name}'s cap, ${ev.cap.used} of max ${ev.cap.max}` : '';
            this.ev(`${tag}: ${this.who(job, ev.step)} answered \`${ev.case}${v}\` -> ${(ev.to || []).map((x) => this.target(job, x)).join(' and ')}${p ? ` (borrowed, working for ${job.name})` : ''}${cap}`, 'loud');
          } else if (ev.mark === 'late') {
            this.ev(`${tag}: ${this.who(job, ev.step)} answered \`${ev.case}${v}\`: not for ${job.name}. ${job.name}'s head is \`${this.round(job)}\`, so it is recorded and not counted`);
          } else if (ev.mark === 'dropped') {
            const h = [...job.holes.values()].find((x) => x.open && x.from === ev.step && x.answer === ev.case);
            if (h) this.ev(`${tag}: ${this.who(job, ev.step)} sent \`${ev.case}${v}\` again while \`???\` is open. It is the same answer, so it is dropped by key: the hole asks you once`, '', [job.room, job.from]);
            else if (p && job.run.status !== 'running') this.ev(`${this.who(job, ev.step)} answered \`${ev.case}${v}\` for ${job.name} after ${job.name} ended: leftover work, recorded, going nowhere`);
            else this.ev(`${tag}: ${this.who(job, ev.step)} answered \`${ev.case}${v}\`; dropped: ${this.clean(job, ev.why)}`);
          } else this.ev(`${tag}: ${this.who(job, ev.step)} answered \`${ev.case}${v}\`; ${this.clean(job, ev.why)}`, 'bad');
          if (p) p.last = `${ev.case}${v} for ${job.name}`;
        } else if (ev.kind === 'end') {
          job.ended = true;
          job.endedAt = this.t;
          for (const h of job.holes.values()) h.open = false;
          const picked = [...job.holes.values()].find((h) => h.picked);
          const timedOut = [...job.holes.values()].find((h) => job.run.end && new RegExp(`^${h.step}\\.timeout`).test(job.run.end.why));
          const dropped = /; (\d+) sends? on the way (was|were) dropped$/.exec(ev.says);
          job.endWords = picked && ev.end === 'done' ? `\`???\` was filled with \`${picked.picked.label}\`, and its answer came back to you` : timedOut ? `\`???\` ran out of time (${timedOut.within})` : this.clean(job, job.run.end ? job.run.end.why : ev.end);
          this.ev(`${tag} ${ev.end === 'done' ? 'is done' : 'stopped'}: ${job.endWords}${dropped ? `; ${dropped[1]} ${dropped[1] === '1' ? 'send' : 'sends'} on the way to its own steps ${dropped[1] === '1' ? 'was' : 'were'} dropped` : ''}`, ev.end === 'done' ? 'loud' : 'bad', [job.room, job.from]);
        } else if (ev.kind === 'fact' || ev.kind === 'inject' || ev.kind === 'declaration' || ev.kind === 'restart') {
          this.ev(`${tag}: ${this.clean(job, ev.says)}`);
        } else if (ev.kind === 'send') {
          this.ev(`${tag}: @owner sent ${this.who(job, ev.step)} \`${ev.input} ${F.fmt(ev.value)}\`${ev.filled && Object.keys(ev.filled).length ? ` (${Object.keys(ev.filled).join(', ')} filled from ${job.name}'s round)` : ''}`);
        } else if (ev.kind === 'reply' && !job.holes.has(ev.step)) {
          this.ev(`${tag}: ${ev.by} answered ${this.who(job, ev.step)}: \`${ev.answer}\``);
        } else if (ev.kind === 'arrive' && ev.mark === 'dropped') {
          this.ev(`${tag}: ${this.clean(job, ev.says)}`);
        }
      }
      this.notify();
    }

    // Every target that fits the answer, looked up now: summoned programs reachable from the job's room, then any
    // program from its declaration, then the two ends. The engine decides each fit.
    fitsProbe(job, hole, program, input, argText) {
      const S = job.run.flow.steps[hole.from];
      const a = Object.entries(S.args).map(([k, x]) => ` --${k} ${'value' in x ? x.value : 1}`).join('');
      const text = `${S.program}${a} as x0 { ${hole.answer} -> x1.${input} }\n${program}.${input}${argText ? ' ' + argText : ''} as x1`;
      const c = this.F.check(text, this.env());
      return !c.diagnostics.some((d) => d.code === 'route-does-not-fit');
    }
    holeOptions(job, hole) {
      const F = this.F;
      const opts = [];
      const seen = new Set();
      const chain = this.chain(job.room);
      for (const r of chain) {
        for (const m of r.members.values()) {
          if (m.kind !== 'program' || seen.has(m.name)) continue;
          seen.add(m.name);
          const d = F.describe(m.program);
          for (const [inp, x] of Object.entries(d.inputs)) if (!x.sentBy && this.fitsProbe(job, hole, m.program, inp, m.argText)) opts.push({ kind: 'borrow', proc: m, input: inp, label: `@${m.name}.${inp}`, note: `\`${this.at(m)}\`, ${this.whereWords(this.resolve(job.room, m.name))}; borrowed, it keeps running after ${job.name}` });
        }
      }
      const beside = this.procs().filter((m) => !chain.includes(m.room));
      const fresh = [];
      for (const p of F.programs()) {
        if (p.script || p.name === 'ask' || p.host === 'acp') continue;
        const flags = Object.entries(p.args).map(([k, t]) => `--${k} ${t === 'person' ? '@scout' : t === 'integer' || t === 'number' ? '1' : 'x'}`).join(' ');
        for (const [inp, x] of Object.entries(p.inputs)) if (!x.sentBy && this.fitsProbe(job, hole, p.name, inp, flags)) fresh.push({ kind: 'new', program: p.name, input: inp, argText: flags, label: `${p.name}.${inp}${flags ? ' ' + flags : ''}`, note: `not on the line: a new ${p.name} ${p.version} that ${job.name} starts and owns, read from its declaration` });
      }
      fresh.sort((a, b) => a.label.localeCompare(b.label));
      opts.push(...fresh);
      opts.push({ kind: 'end', end: 'done', label: 'done', note: `${job.name} ends done` });
      opts.push({ kind: 'end', end: 'stopped', label: 'stopped', note: `${job.name} ends stopped` });
      return { opts, beside };
    }
    // The ask lands where the job lives and where it was started from: the person who started it is likely there.
    openHole(job, hole, ev) {
      const F = this.F;
      const v = fmtV(F, ev.value);
      this.withRooms([job.room, job.from], () => {
        if (hole.open) {
          hole.value = ev.value;
          this.ev(`\`${job.name}\`: ${this.who(job, ev.step)} answered \`${ev.case}${v}\` again, with a new value, while \`???\` is open. The hole keeps the newest and does not ask again`);
          return;
        }
        hole.open = true;
        hole.asked++;
        hole.from = ev.step;
        hole.answer = ev.case;
        hole.value = ev.value;
        hole.deadline = this.t + (dur(hole.within) || 60);
        const { opts, beside } = this.holeOptions(job, hole);
        hole.options = opts;
        const ty = F.describe(job.run.flow.steps[ev.step].program).answers[ev.case];
        this.push({ kind: 'ev', cls: 'ask', html: prose(`\`${job.name}\` stopped at \`???\`: ${this.who(job, ev.step)} answered \`${ev.case}${v}\`. You started ${job.name}, so you pick where it goes. Each target fits \`${ev.case} ${ty}\`:`), text: `${job.name} stopped at ???: you pick`, mentions: [ME], by: job.name });
        this.raw(`<div class="vd-tbl" style="grid-template-columns:auto auto 1fr">${opts.map((o, i) => `<span class="vd-fill c" data-fill="${esc(`${job.name} ${i + 1}`)}" title="fills the prompt">${esc(`${job.name} ${i + 1}`)}</span><span class="c">${esc(o.label)}</span><span>${prose(o.note)}</span>`).join('')}</div>`, opts.map((o, i) => `  ${job.name} ${i + 1}  ${o.label}  ${plain(o.note)}`).join('\n'));
        if (beside.length) this.out(`Not offered, since a name looks up and never across: ${beside.map((m) => `\`${this.at(m)}\``).join(', ')}, in ${beside.length === 1 ? 'a room' : 'rooms'} not above \`${this.path(job.room)}\`.`);
        this.out(`You have ${hole.within || '1h'}; then ${job.name} stops. Type \`${job.name} 1\` to pick the first.`);
      });
    }
    holeClock(job) {
      for (const h of job.holes.values()) {
        const st = job.run.steps[h.step];
        if (h.reply && st && st.status === 'waiting' && job.run.status === 'running') {
          const r = job.run.reply(h.step, h.reply, { as: '@' + ME });
          if (r.ok) h.reply = null;
        }
        if (h.open && h.deadline != null && this.t >= h.deadline && job.run.status === 'running' && st && st.status === 'waiting') {
          h.open = false;
          job.run.inject({ type: 'person-away', step: h.step });
        }
      }
    }
    pick(job, hole, k) {
      const F = this.F;
      const o = hole.options[k - 1];
      hole.open = false;
      hole.picked = o;
      hole.deadline = null;
      if (o.kind === 'end') {
        hole.reply = o.end === 'done' ? 'yes' : 'no';
        this.did(`\`???\` is filled with \`${o.end}\`: ${job.name} ends ${o.end}`);
        this.holeClock(job);
        return;
      }
      let step = o.kind === 'borrow' ? o.proc.name : o.program[0];
      while (o.kind === 'new' && (job.run.flow.steps[step] || job.room.members.has(step))) step += '2';
      const after = (ev) => {
        const v = fmtV(F, ev.value);
        this.ev(`\`${job.name}\`: ${o.kind === 'borrow' ? `\`${this.at(o.proc)}\`` : `\`${this.path(job.room)}/@${step}\``} answered \`${ev.case}${v}\`. Nothing on the line routes its answers, so they come back to you, and ${job.name} ends done`, 'loud');
        if (o.kind === 'borrow') o.proc.last = `${ev.case}${v} for ${job.name}`;
        hole.reply = 'yes';
      };
      const r = this.lane({ program: o.kind === 'borrow' ? o.proc.program : o.program, input: o.input, argText: o.kind === 'borrow' ? o.proc.argText : o.argText, step, value: hole.value, proc: o.kind === 'borrow' ? o.proc : null, forWhat: job.name, onAnswer: after, rooms: [job.room, job.from] });
      if (!r.ok) { this.bad(`could not start it: ${r.diagnostics.map((d) => d.message).join('; ')}`); return; }
      if (o.kind === 'new') {
        job.room.members.set(step, { kind: 'step', name: step, program: o.program, job, room: job.room, joined: this.t, lane: r.lane, line: this.lineNo });
        this.did(`\`???\` is filled with \`${o.label}\`: started \`${this.path(job.room)}/@${step}\`, a new ${o.program} that ${job.name} owns, and sent it \`${o.input} ${F.fmt(r.value)}\``);
      } else this.did(`\`???\` is filled with \`${o.label}\`: sent \`${this.at(o.proc)}\` \`${o.input} ${F.fmt(r.value)}\` for ${job.name}, which borrows it and does not own it`);
    }

    // stop a job; what its borrowed programs are still doing for it keeps going, and is shown as leftover work
    stopJob(job) {
      const F = this.F;
      const left = [];
      for (const [step, proc] of Object.entries(job.binds)) {
        const st = job.run.steps[step];
        const items = [];
        if (st.work && st.lastInput) items.push(st.lastInput);
        for (const m of st.inbox) items.push(m);
        for (const p of job.run.pending) if (p.to === step) items.push(p);
        for (const o of job.run.outside) if (o.step === step) left.push({ proc, what: `${o.case}${o.note ? ` (${o.note})` : ''}`, outside: true });
        for (const m of items) left.push({ proc, input: m.input, value: m.value });
      }
      const own = Object.keys(job.run.flow.steps).filter((s) => !job.binds[s] && !job.holes.has(s));
      this.did(`stopping ${job.name}: it ends its own steps ${own.map((s) => `\`${this.path(job.room)}/@${s}\``).join(', ')}`);
      const r = job.run.stop(`stopped by @${ME}`);
      if (!r.ok) { this.bad(r.diagnostics[0].message); return; }
      const procs = [...new Set(Object.values(job.binds))];
      if (!left.length) { this.out(procs.length ? `Nothing left over: ${procs.map((p) => `\`${this.at(p)}\``).join(' and ')} ${procs.length === 1 ? 'was' : 'were'} idle for ${job.name}. ${procs.length === 1 ? 'It stays' : 'They stay'} up: borrowed, not ${job.name}'s.` : `${job.name} borrowed nothing.`); return; }
      this.out(`Leftover work: still running for ${job.name}, on programs it borrowed and does not own:`);
      const rooms = uniq([...(this.ctx || [this.here]), job.room]);
      for (const l of left) {
        if (l.outside) { this.out(`\`${this.at(l.proc)}\`: \`${l.what}\` is still coming. It goes nowhere when it lands.`); continue; }
        job.leftover.push(l);
        const res = this.lane({ program: l.proc.program, input: l.input, argText: l.proc.argText, step: l.proc.name, value: l.value, proc: l.proc, forWhat: `${job.name} (ended)`, rooms, onAnswer: (ev) => {
          const v = fmtV(F, ev.value);
          l.done = true;
          l.proc.last = `${ev.case}${v} for ${job.name}, after it ended`;
          this.ev(`\`${this.at(l.proc)}\` finished \`${l.input} ${F.fmt(l.value)}\` for ${job.name}: \`${ev.case}${v}\`. ${job.name} has ended, so the answer is recorded and goes nowhere`);
        } });
        this.out(`\`${this.at(l.proc)}\` \`${l.input} ${F.fmt(l.value)}\`${res.ok ? '' : ' (could not follow it)'}: it finishes, and its answer goes nowhere.`);
      }
    }

    // ── reading a line: talk or run, roles, problems, the hint under the prompt, and what Enter does ──
    // The fabsh rule: a plain line is a program line; only a leading @name or #room makes it a message.
    read(text, here, by) {
      here = here || this.here;
      by = by || ME;
      const W = words(text);
      if (!W.length) return this.res('empty');
      const w0 = W[0];
      const one = !text.includes('\n');
      let r;
      if (w0.text.startsWith('#') && one) r = this.readRoomMsg(text, W, here, by);
      else if (w0.text.startsWith('@') && one) {
        const R = this.resolve(here, w0.text.slice(1));
        r = R.m && (R.m.kind === 'person' || R.m.kind === 'agent') ? this.readSay(text, W, here, by, here, 0, R) : this.readAt(text, W, here);
      } else if (here.archived && !READ_ONLY.includes(w0.text)) {
        r = this.res('archived');
        r.spans.push(sp(w0, 'unknown'));
        r.diags.push(D('archived', 'error', w0.from, w0.to, `\`${this.path(here)}\` is archived: you can read it, and \`cd\` out. Nothing runs here`));
      } else {
        const fn = {
          cd: this.readCd, who: this.readWho, ps: this.readPs, jobs: this.readJobs, ls: this.readLs, summon: this.readSummon,
          dismiss: this.readDismiss, room: this.readRoom, invite: this.readInvite, kick: this.readKick, archive: this.readArchive,
          wait: this.readWait, clock: this.readClock, help: this.readHelp, clear: this.readClear, stop: this.readStop, awkward: this.readAwkward,
        }[w0.text];
        if (fn && one) r = fn.call(this, text, W, here);
        else if (/^j\d+$/.test(w0.text) && W[1] && /^\d+$/.test(W[1].text) && this.jobs.has(w0.text)) r = this.readPick(text, W, here);
        else r = this.readFlow(text, here);
      }
      // A run line that does not read, and looks like a sentence: offer the message form, never guess it.
      if (r.mode !== 'say' && W.length >= 3 && one && !/[{}]|->|(^|\s)--/.test(text) && (w0.text.startsWith('@') ? r.diags.some((g) => g.code === 'unknown-input') : !w0.text.startsWith('#') && r.diags.some((g) => g.severity === 'error'))) {
        r.diags.push(D('maybe-talk', 'note', 0, 0, `if this is a sentence for the room, a message starts with the room: \`${this.path(here)} ${text.trim()}\``, { fix: { from: 0, to: 0, text: this.path(here) + ' ' } }));
      }
      return r;
    }
    res(kind, more) { return { kind, mode: 'run', spans: [], diags: [], hints: [], exec: null, ...more }; }
    extra(W, k, r, why) { for (const w of W.slice(k)) { r.spans.push(sp(w, 'unknown', { reason: why })); r.diags.push(D('syntax', 'error', w.from, w.to, why)); } }

    // @mentions inside a message: colored by what they reach from the room the message goes to
    mentionSpans(text, room, skip) {
      const spans = [];
      const found = [];
      for (const w of words(text)) {
        if (skip && w.from < skip) continue;
        const m = /^@([a-z][\w-]*)/.exec(w.text);
        if (!m) { spans.push(sp(w, 'text')); continue; }
        const R = this.resolve(room, m[1]);
        spans.push({ from: w.from, to: w.from + 1 + m[1].length, text: '@' + m[1], role: this.roleOf(R.m), info: R.m ? this.at(R.m) : 'reaches nothing' });
        if (w.text.length > m[0].length) spans.push({ from: w.from + m[0].length, to: w.to, text: w.text.slice(m[0].length), role: 'text' });
        found.push({ name: m[1], R });
      }
      return { spans, found };
    }
    // `#bug-9 anything`: a message posted in that room. `@alex anything`: a message to a person or agent, posted here.
    readRoomMsg(text, W, here, by) {
      const room = this.findRoom(W[0].text, here);
      if (!room) {
        const r = this.res('say', { mode: 'say' });
        r.spans.push(sp(W[0], 'unknown'));
        r.diags.push(D('unknown-room', 'error', W[0].from, W[0].to, `there is no room \`${W[0].text}\`. The rooms: ${this.roomNames().map((n) => '`' + n + '`').join(', ')}`));
        return r;
      }
      return this.readSay(text, W, here, by, room, 1, null);
    }
    readSay(text, W, here, by, room, skipWords, addressed) {
      const r = this.res('say', { mode: 'say' });
      if (skipWords) r.spans.push(sp(W[0], 'room', { info: `a message posted in ${this.path(room)}` }));
      const bodyFrom = skipWords ? (W[1] ? W[1].from : text.length) : 0;
      const body = text.slice(bodyFrom).trim();
      const M = this.mentionSpans(text, room, bodyFrom);
      r.spans.push(...M.spans);
      if (room.archived) { r.diags.push(D('archived', 'error', W[0].from, W[0].to, `\`${this.path(room)}\` is archived: nobody posts there`)); return r; }
      if (!body || (addressed && W.length < 2)) { r.diags.push(D('missing-message', 'error', W[0].to, W[0].to, addressed ? `a message to \`@${addressed.m.name}\` needs words after the name` : `a message to \`${this.path(room)}\` needs words after the room`)); return r; }
      r.hints.push({ s: `a message${addressed ? ` to \`@${addressed.m.name}\`` : ''}, posted in \`${this.path(room)}\`${room !== here ? `; you stay in \`${this.path(here)}\`` : ''}. Nothing runs.`, go: true });
      for (const f of M.found) r.hints.push({ s: `${this.arrow(f.name, f.R)}${f.R.m ? (f.R.m.kind === 'program' ? ': named, not sent; to send it an input, start the line with it' : f.R.m.name === by ? '' : ': gets a mention') : ': nobody by that name here or above, so nobody gets a mention'}`, res: true, warn: !f.R.m });
      r.exec = () => {
        this.push({ kind: 'say', by, html: paint(text.slice(bodyFrom), M.spans.map((s) => ({ ...s, from: s.from - bodyFrom, to: s.to - bodyFrom }))), text: body, mentions: M.found.filter((f) => f.R.m && f.R.m.kind === 'person').map((f) => f.name), rooms: [room], to: addressed ? addressed.m.name : null });
      };
      return r;
    }

    readCd(text, W, here) {
      const r = this.res('cd');
      r.spans.push(sp(W[0], 'verb'));
      const a = W[1];
      const room = !a ? this.project : this.findRoom(a.text, here);
      if (a) r.spans.push(sp(a, room ? 'room' : 'unknown'));
      this.extra(W, 2, r, 'cd takes one room');
      if (!room) {
        r.diags.push(D('unknown-room', 'error', a.from, a.to, a.text === '..' ? '`#project` is the top room; there is nothing above it' : `there is no room \`${a.text}\`. The rooms: ${this.roomNames().map((n) => '`' + n + '`').join(', ')}`));
        return r;
      }
      r.hints.push({ s: `opens \`${this.path(room)}\`, the same as clicking it in the tree${room.parent ? `. Names not found there are looked up in ${this.chain(room).slice(1).map((x) => '`' + this.path(x) + '`').join(' -> ')}` : ', the top room'}.` });
      r.exec = () => { this.here = room; room.unread = 0; room.mentions = 0; this.did(`opened \`${this.path(room)}\`${room.archived ? ', archived: read only' : ''}`); };
      return r;
    }

    // the member list, as data: every name reached from a room, where it is found, and what it hides
    membersView(room) {
      const rows = [];
      for (const x of this.chain(room)) {
        for (const m of x.members.values()) {
          const R = this.resolve(room, m.name);
          if (R.m !== m) continue;
          rows.push({ m, from: x, local: x === room, hides: R.hides, doing: this.doing(m, room) });
        }
      }
      return rows;
    }
    doing(m, room) {
      if (m.kind === 'person') {
        if (m.name === ME) return `you, in \`${this.path(this.here)}\``;
        const late = room.made < m.joined && m.room !== room ? `joined at ${clock(m.joined)}, after \`${this.path(room)}\` was made; the link is live, so it is reached here` : '';
        return [m.seen ? `last line in \`${this.path(m.seen.room)}\` at ${clock(m.seen.t)}` : 'no lines yet', late].filter(Boolean).join('; ');
      }
      if (m.kind === 'agent') {
        const ps = this.workedBy(m.name);
        if (!ps.length) return 'idle';
        return ps.map((p) => { const b = this.busy(p); return `works \`${this.at(p)}\`: ${b.length ? 'busy for ' + b.join(', ') : 'idle'}`; }).join('; ');
      }
      if (m.kind === 'program') {
        const u = this.users(m);
        const b = this.busy(m);
        const left = [...this.jobs.values()].flatMap((j) => j.leftover.filter((l) => l.proc === m && !l.done).map(() => j.name));
        return [b.length ? 'working for ' + b.join(', ') : 'idle', u.length ? `borrowed by ${u.map((x) => x.job.name).join(', ')}` : '', left.length ? `leftover for ${uniq(left).join(', ')}` : '', m.last ? `last \`${m.last}\`` : ''].filter(Boolean).join('; ');
      }
      if (m.kind === 'step') { const st = m.job.run.steps[m.name]; return st ? st.status + (st.case ? `, last \`${st.case}\`` : '') : m.lane && !m.lane.run.quiet() ? 'working' : 'answered'; }
      return '';
    }

    readWho(text, W, here) {
      const r = this.res('who');
      r.spans.push(sp(W[0], 'verb'));
      this.extra(W, 1, r, 'who takes nothing; open the room to ask about it');
      r.hints.push({ s: `lists every name reached from \`${this.path(here)}\`, and where each one is found. The list on the right shows the same, live` });
      r.exec = () => {
        const rows = this.membersView(here).map((x) => [`@${x.m.name}`, plain(this.kindWords(x.m)), `${x.local ? 'here' : 'found in `' + this.path(x.from) + '`'}${x.hides.length ? `; hides ${x.hides.map((h) => '`' + this.at(h) + '`').join(', ')}` : ''}`, x.doing]);
        this.out(`who in \`${this.path(here)}\`; names are looked up ${this.chainText(here)}:`);
        this.table(['name', 'what', 'where', 'now'], rows);
      };
      return r;
    }
    table(head, rows) {
      const html = `<div class="vd-tbl" style="grid-template-columns:${head.map((h, i) => (i === head.length - 1 ? '1fr' : 'auto')).join(' ')}">${head.map((h) => `<span class="h">${esc(h)}</span>`).join('')}${rows.map((row) => row.map((c, i) => (i === 0 ? `<span class="c">${esc(c)}</span>` : `<span>${prose(c)}</span>`)).join('')).join('')}</div>`;
      this.raw(html, rows.map((row) => '  ' + row.map(plain).join('  |  ')).join('\n'));
    }

    readPs(text, W, here) {
      const r = this.res('ps');
      r.spans.push(sp(W[0], 'verb'));
      this.extra(W, 1, r, 'ps takes nothing');
      r.hints.push({ s: 'lists every summoned program and every run in the project, what each is doing, and who borrows what' });
      r.exec = () => {
        const procs = this.procs();
        this.out(procs.length ? 'Summoned programs:' : 'Nothing is summoned.');
        if (procs.length) this.table(['where', 'program', 'now'], procs.map((p) => [this.at(p), `\`${p.program} ${p.version}${p.argText ? ' ' + p.argText : ''}\`, by @${p.by}, since ${clock(p.since)}`, this.doing(p, p.room)]));
        const jobs = [...this.jobs.values()];
        if (jobs.length) {
          this.out('Runs, each a room:');
          this.table(['room', 'line', 'now'], jobs.map((j) => [this.path(j.room), `\`${j.line}\``, this.jobNow(j)]));
        }
      };
      return r;
    }
    jobNow(j) {
      const s = j.run.state();
      const hole = [...j.holes.values()].find((h) => h.open);
      if (hole) return `waits at \`???\` for you, ${clock(Math.max(0, hole.deadline - this.t))} left`;
      const pick = [...j.holes.values()].find((h) => h.picked && h.picked.kind !== 'end' && s.status === 'running');
      if (pick) return `running: \`???\` became \`${pick.picked.label}\`, waiting for its answer`;
      if (s.status !== 'running') return `${s.status}${j.endWords ? `: ${j.endWords}` : s.end ? `: ${this.clean(j, s.end.why)}` : ''}`;
      const caps = s.caps.map((c) => `\`${c.route.split('->')[0].trim()}\` ${c.used} of ${c.max}`).join(', ');
      const busy = s.steps.filter((x) => x.status === 'working' || x.status === 'waiting').map((x) => `${j.binds[x.name] ? '`' + this.at(j.binds[x.name]) + '`' : '`@' + x.name + '`'} ${x.status}`);
      return `running${s.round ? (s.round.value ? `, head \`${s.round.value}\`` : ', no head yet') : ''}${busy.length ? `; ${busy.join(', ')}` : ''}${caps ? `; caps ${caps}` : ''}`;
    }

    readJobs(text, W, here) {
      const r = this.res('jobs');
      r.spans.push(sp(W[0], 'verb'));
      this.extra(W, 1, r, 'jobs takes nothing');
      r.hints.push({ s: 'lists the jobs and the room each run lives in' });
      r.exec = () => {
        const jobs = [...this.jobs.values()];
        if (!jobs.length) { this.out('No jobs.'); return; }
        this.table(['job', 'room', 'now'], jobs.map((j, i) => [`[${i + 1}] ${j.name}`, `\`${this.path(j.room)}\``, this.jobNow(j)]));
      };
      return r;
    }

    readLs(text, W, here) {
      const r = this.res('ls');
      r.spans.push(sp(W[0], 'verb'));
      this.extra(W, 1, r, 'ls takes nothing');
      r.hints.push({ s: `lists the rooms under \`${this.path(here)}\`. Names in them are not reached from here` });
      r.exec = () => {
        const below = this.children(here);
        this.out(below.length ? `Under \`${this.path(here)}\`: ${below.map((x) => `\`${this.path(x)}\`${x.kind === 'run' ? ` (the run ${x.job.name})` : ''}${x.archived ? ' (archived)' : ''}`).join(', ')}.` : `Nothing is under \`${this.path(here)}\`.`);
      };
      return r;
    }

    readSummon(text, W, here) {
      const F = this.F;
      const r = this.res('summon');
      const progs = () => F.programs().filter((p) => !p.script && p.name !== 'ask').map((p) => '`' + p.name + '`').join(', ');
      r.spans.push(sp(W[0], 'verb', { info: 'start a program in a room; it runs until dismiss' }));
      const prog = W[1];
      if (!prog) { r.diags.push(D('missing-program', 'error', W[0].to, W[0].to, 'summon what? a program, like `ci`')); r.hints.push({ s: `programs: ${progs()}` }); return r; }
      const iAs = W.findIndex((w, i) => i > 1 && w.text === 'as');
      const iIn = W.findIndex((w, i) => i > 1 && w.text === 'in');
      const ends = [iAs, iIn].filter((i) => i > 0);
      const flagEnd = ends.length ? Math.min(...ends) : W.length;
      const probeTo = flagEnd < W.length ? W[flagEnd - 1].to : text.length;
      const d = F.describe(prog.text);
      let ok = true;
      if (!d || d.script || d.name === 'ask') {
        ok = false;
        r.spans.push(sp(prog, 'unknown'));
        const msg = !d ? `there is no program \`${prog.text}\`` : d.script ? `\`${prog.text}\` is a script; a script runs as a flow: \`${prog.text} --ticket 7 as t7\`` : 'ask is how a flow asks a person, and it answers once; it is not summoned';
        r.diags.push(D('unknown-program', 'error', prog.from, prog.to, msg, { hint: `programs: ${progs()}` }));
      } else {
        const probe = text.slice(prog.from, probeTo);
        const c = F.check(probe, this.env());
        for (const s of F.roles(probe, this.env())) r.spans.push({ ...s, from: s.from + prog.from, to: s.to + prog.from });
        for (const g of c.diagnostics) {
          if (g.severity === 'note') continue;
          r.diags.push({ ...g, from: g.from + prog.from, to: g.to + prog.from, fix: g.fix ? { ...g.fix, from: g.fix.from + prog.from, to: g.fix.to + prog.from } : undefined });
          if (g.severity === 'error') ok = false;
        }
      }
      let name = prog.text;
      let room = here;
      let k = flagEnd;
      while (k < W.length) {
        const w = W[k];
        if (w.text === 'as') {
          r.spans.push(sp(w, 'keyword', { info: 'the name @name reaches' }));
          const n = W[k + 1];
          if (!n) { r.diags.push(D('missing-name', 'error', w.to, w.to, 'as what? a lower case name, like `ci`')); ok = false; k++; continue; }
          name = n.text;
          const good = /^[a-z][a-z0-9-]*$/.test(n.text);
          r.spans.push(sp(n, good ? 'new-name' : 'unknown'));
          if (!good) { r.diags.push(D('bad-name', 'error', n.from, n.to, 'a name is lower case letters, digits and dashes')); ok = false; }
          k += 2;
        } else if (w.text === 'in') {
          r.spans.push(sp(w, 'keyword', { info: 'the room it starts in' }));
          const n = W[k + 1];
          const rm = n ? this.findRoom(n.text, here) : null;
          if (n) r.spans.push(sp(n, rm ? 'room' : 'unknown'));
          if (!rm) { r.diags.push(D('unknown-room', 'error', n ? n.from : w.to, n ? n.to : w.to, n ? `there is no room \`${n.text}\`. The rooms: ${this.roomNames().map((x) => '`' + x + '`').join(', ')}` : 'in which room?')); ok = false; } else room = rm;
          k += 2;
        } else { this.extra(W, k, r, 'after the program and its flags come `as name` and `in #room`'); ok = false; break; }
      }
      if (!d || !ok) return r;
      if (room.archived) { r.diags.push(D('archived', 'error', prog.from, W[W.length - 1].to, `\`${this.path(room)}\` is archived; nothing starts there`)); return r; }
      const local = room.members.get(name);
      if (local) {
        r.diags.push(D('name-taken', 'error', prog.from, W[W.length - 1].to, `\`${this.path(room)}\` already has \`@${name}\`: ${this.kindWords(local)}. One room, one \`@${name}\``, { hint: `name it: \`summon ${prog.text} as ${name}2\`, or dismiss the other` }));
        r.hints.push({ s: `\`@${name} -> ${this.at(local)}\`, already there`, bad: true, res: true });
        return r;
      }
      const up = room.parent ? this.resolve(room.parent, name) : { m: null };
      if (up.m && up.m.kind !== 'program') {
        r.diags.push(D('name-taken', 'error', prog.from, W[W.length - 1].to, `\`@${name}\` is ${this.kindWords(up.m)}, \`${this.at(up.m)}\`. A program by that name would hide them for everyone under \`${this.path(room)}\``));
        return r;
      }
      const argText = text.slice(prog.to, probeTo).trim();
      r.hints.push({ s: `starts \`${d.name} ${d.version}${argText ? ' ' + argText : ''}\` in \`${this.path(room)}\`, as \`${this.path(room)}/@${name}\`. \`@${name}\` reaches it from \`${this.path(room)}\` and every room under it` });
      if (up.m) r.hints.push({ s: `\`@${name} -> ${this.path(room)}/@${name}\` (here; hides \`${this.at(up.m)}\`), for \`${this.path(room)}\` and the rooms under it. Every other name keeps following the link up`, warn: true, res: true });
      const below = this.rooms.filter((x) => x !== room && this.chain(x).includes(room) && x.members.has(name));
      if (below.length) r.hints.push({ s: `${below.map((x) => '`' + this.at(x.members.get(name)) + '`').join(', ')} still ${below.length === 1 ? 'wins in its room' : 'win in their rooms'}: a closer name hides this one`, warn: true });
      const runsBelow = [...this.jobs.values()].filter((j) => j.run.status === 'running' && this.chain(j.room).includes(room) && j.binds[name]);
      if (runsBelow.length) r.hints.push({ s: `${runsBelow.map((j) => j.name).join(', ')} bound \`@${name}\` when ${runsBelow.length === 1 ? 'it' : 'they'} started, to \`${this.at(runsBelow[0].binds[name])}\`, and keep${runsBelow.length === 1 ? 's' : ''} it`, warn: true });
      r.exec = () => {
        const m = { kind: 'program', name, program: d.name, version: d.version, argText, room, by: ME, since: this.t, joined: this.t, last: null, line: this.lineNo };
        room.members.set(name, m);
        this.did(`started \`${d.name} ${d.version}${argText ? ' ' + argText : ''}\` in \`${this.path(room)}\`: \`${this.at(m)}\`. It runs until \`dismiss ${name}\`${up.m ? `. It hides \`${this.at(up.m)}\` from \`${this.path(room)}\` down, for \`@${name}\` only` : ''}`);
      };
      return r;
    }

    readDismiss(text, W, here) {
      const r = this.res('dismiss');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      if (!n) { r.diags.push(D('missing-name', 'error', W[0].to, W[0].to, 'dismiss which name?')); return r; }
      this.extra(W, 2, r, 'dismiss takes one name');
      const name = n.text.replace(/^@/, '');
      const R = this.resolve(here, name);
      r.spans.push(sp(n, this.roleOf(R.m)));
      if (!R.m) { r.diags.push(D('unknown-name', 'error', n.from, n.to, `\`@${name}\` reaches nothing from \`${this.path(here)}\``)); return r; }
      if (R.m.kind !== 'program') { r.diags.push(D('not-summoned', 'error', n.from, n.to, R.m.kind === 'step' ? `\`${this.at(R.m)}\` is ${R.m.job.name}'s own step; \`stop ${R.m.job.name}\` ends it` : `\`${this.at(R.m)}\` is ${this.kindWords(R.m)}; \`kick\` removes a member, \`dismiss\` ends a program`)); return r; }
      if (R.depth > 0) {
        r.diags.push(D('not-here', 'error', n.from, n.to, `\`@${name}\` here is \`${this.at(R.m)}\`, found in a room above. Dismiss it there, where every room under it loses it`, { hint: `\`cd ${this.path(R.room)}\` first` }));
        r.hints.push({ s: this.arrow(name, R), bad: true, res: true });
        return r;
      }
      const u = this.users(R.m);
      if (u.length) {
        r.diags.push(D('still-routed', 'error', n.from, n.to, `\`${this.at(R.m)}\` stays: ${u.map((x) => `${x.job.name} borrows it (\`${x.routes.join('`, `')}\`)`).join('; ')}. Stop ${u.map((x) => x.job.name).join(' and ')} first, or wait until ${u.length === 1 ? 'it ends' : 'they end'}`, { hint: `\`stop ${u[0].job.name}\`` }));
        r.hints.push({ s: `${this.arrow(name, R)}: dismissing it is refused, ${u.map((x) => x.job.name).join(', ')} still route${u.length === 1 ? 's' : ''} to it`, bad: true, res: true });
        return r;
      }
      const after = here.parent ? this.resolve(here.parent, name) : { m: null };
      r.hints.push({ s: `ends \`${this.at(R.m)}\`${after.m ? `; then \`@${name}\` from here reaches \`${this.at(after.m)}\`` : `; then \`@${name}\` reaches nothing from here`}` });
      r.exec = () => { here.members.delete(name); this.did(`dismissed \`${this.at(R.m)}\`${after.m ? `. \`@${name}\` here now finds \`${this.at(after.m)}\`` : ''}`); };
      return r;
    }

    // ── room keeping: room, invite, kick, archive ──
    readRoom(text, W, here) {
      const r = this.res('room');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      if (!n || !/^#[a-z][a-z0-9-]*$/.test(n.text)) { if (n) r.spans.push(sp(n, 'unknown')); r.diags.push(D('missing-room', 'error', n ? n.from : W[0].to, n ? n.to : W[0].to, 'make a room under this one: `room #name`, lower case')); return r; }
      this.extra(W, 2, r, 'room takes one new room name');
      const taken = this.rooms.find((x) => x.name === n.text.slice(1));
      r.spans.push(sp(n, taken ? 'unknown' : 'new-name'));
      if (taken) { r.diags.push(D('room-taken', 'error', n.from, n.to, `\`${this.path(taken)}\` exists already; a room name is used once`)); return r; }
      const path = here === this.project ? n.text : `${this.path(here)}/${n.text.slice(1)}`;
      r.hints.push({ s: `makes \`${path}\` under \`${this.path(here)}\`, linked up: a name not found there is looked up in ${this.chain(here).map((x) => '`' + this.path(x) + '`').join(', then ')}, live` });
      r.exec = () => { const room = this.makeRoom(n.text.slice(1), here, 'room', '@' + ME); this.did(`made \`${this.path(room)}\`, linked to \`${this.path(here)}\`. It has no names of its own yet: everyone in \`${this.path(here)}\` is reached there`); };
      return r;
    }

    readInvite(text, W, here) {
      const r = this.res('invite');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      if (!n || !/^@[a-z][a-z0-9-]*$/.test(n.text)) { r.diags.push(D('missing-name', 'error', n ? n.from : W[0].to, n ? n.to : W[0].to, 'invite whom? `invite @pat`')); return r; }
      this.extra(W, 2, r, 'invite takes one person');
      const name = n.text.slice(1);
      const local = here.members.get(name);
      const R = this.resolve(here, name);
      r.spans.push(sp(n, R.m ? this.roleOf(R.m) : 'person'));
      if (local) { r.diags.push(D('name-taken', 'error', n.from, n.to, `\`${this.at(local)}\` is a member here already`)); return r; }
      if (R.m) {
        r.hints.push({ s: `${this.arrow(name, R)}: already reached here. Inviting changes nothing`, warn: true, res: true });
        r.exec = () => this.out(`Nothing changed: \`@${name}\` is reached in \`${this.path(here)}\` already, found in \`${this.path(R.room)}\`.`);
        return r;
      }
      if (here === this.project) r.hints.push({ s: `puts \`@${name}\` in \`#project\`, as joining the project does. Every room links up to \`#project\`, so every room, runs too, reaches \`@${name}\` at once` });
      else r.hints.push({ s: `makes \`@${name}\` a member of \`${this.path(here)}\` only: reached here and in the rooms under it, not in \`#project\` or rooms beside` });
      r.exec = () => {
        here.members.set(name, { kind: 'person', name, joined: this.t, room: here, line: this.lineNo });
        this.did(here === this.project ? `\`#project/@${name}\` joined the project at ${clock(this.t)}. Rooms made before now reach \`@${name}\` too: they look it up through their link` : `\`${this.path(here)}/@${name}\` joined \`${this.path(here)}\` only`);
      };
      return r;
    }

    readKick(text, W, here) {
      const r = this.res('kick');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      if (!n || !/^@[a-z][a-z0-9-]*$/.test(n.text)) { r.diags.push(D('missing-name', 'error', n ? n.from : W[0].to, n ? n.to : W[0].to, 'kick whom? `kick @pat`')); return r; }
      this.extra(W, 2, r, 'kick takes one member');
      const name = n.text.slice(1);
      const R = this.resolve(here, name);
      r.spans.push(sp(n, this.roleOf(R.m)));
      if (!R.m) { r.diags.push(D('unknown-name', 'error', n.from, n.to, `\`@${name}\` reaches nothing from \`${this.path(here)}\``)); return r; }
      if (R.m.kind === 'program') { r.diags.push(D('is-program', 'error', n.from, n.to, `\`${this.at(R.m)}\` is a program: \`dismiss ${name}\` ends it`)); return r; }
      if (R.m.kind === 'step') { r.diags.push(D('is-step', 'error', n.from, n.to, `\`${this.at(R.m)}\` is ${R.m.job.name}'s own step: \`stop ${R.m.job.name}\` ends it`)); return r; }
      if (name === ME) { r.diags.push(D('is-you', 'error', n.from, n.to, 'you cannot kick yourself')); return r; }
      r.hints.push({ s: this.arrow(name, R), res: true });
      if (R.depth > 0) {
        r.diags.push(D('found-above', 'error', n.from, n.to, `\`@${name}\` is not a member of \`${this.path(here)}\`: it is found in \`${this.path(R.room)}\`. A room reaches every name above it, so \`${this.path(here)}\` cannot keep \`@${name}\` out on its own. Kick it in \`${this.path(R.room)}\`, and it leaves every room under it`, { hint: `\`cd ${this.path(R.room)}\` first` }));
        return r;
      }
      const ps = this.workedBy(name);
      if (ps.length) {
        const busy = ps.filter((p) => this.busy(p).length || this.users(p).length);
        r.diags.push(D('works-for', 'error', n.from, n.to, busy.length
          ? `${busy.map((p) => `\`${this.at(p)}\` runs \`--by @${name}\` and is ${this.busy(p).length ? 'mid-check for ' + this.busy(p).join(', ') : 'borrowed by ' + this.users(p).map((u) => u.job.name).join(', ')}`).join('; ')}. Kicking \`@${name}\` would leave that work with nobody to do it`
          : `${ps.map((p) => '`' + this.at(p) + '`').join(', ')} ${ps.length === 1 ? 'runs' : 'run'} \`--by @${name}\`. Dismiss ${ps.length === 1 ? 'it' : 'them'} first`, { hint: busy.length ? `${uniq(busy.flatMap((p) => this.users(p).map((u) => u.job.name))).map((x) => '`stop ' + x + '`').join(', ') || 'wait'}, then \`dismiss\` it` : null }));
        return r;
      }
      const below = this.under(here).filter((x) => x !== here && !x.archived);
      r.hints.push({ s: `removes \`${this.at(R.m)}\`${below.length ? `; ${below.length === 1 ? 'the room' : 'the ' + below.length + ' rooms'} under \`${this.path(here)}\` lose \`@${name}\` too, unless one has its own` : ''}` });
      r.exec = () => { here.members.delete(name); this.did(`kicked \`${this.at(R.m)}\``); };
      return r;
    }

    readArchive(text, W, here) {
      const r = this.res('archive');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      const room = n ? this.findRoom(n.text, here) : null;
      if (n) r.spans.push(sp(n, room ? 'room' : 'unknown'));
      if (!room) { r.diags.push(D('missing-room', 'error', n ? n.from : W[0].to, n ? n.to : W[0].to, n ? `there is no room \`${n.text}\`` : 'archive which room? `archive #land-7`')); return r; }
      this.extra(W, 2, r, 'archive takes one room');
      if (room === this.project) { r.diags.push(D('is-project', 'error', n.from, n.to, '`#project` is the top room; it is never archived')); return r; }
      if (room.archived) { r.diags.push(D('archived', 'error', n.from, n.to, `\`${this.path(room)}\` is archived already`)); return r; }
      const sub = this.under(room);
      const why = [];
      for (const j of this.jobs.values()) if (j.run.status === 'running' && sub.includes(j.room)) why.push(`${j.name} runs in \`${this.path(j.room)}\`${Object.keys(j.binds).length ? ` and borrows ${uniq(Object.values(j.binds)).map((p) => '`' + this.at(p) + '`').join(' and ')}` : ''}`);
      for (const p of this.procs().filter((x) => sub.includes(x.room))) {
        for (const u of this.users(p)) if (!sub.includes(u.job.room)) why.push(`${u.job.name}, outside it, borrows \`${this.at(p)}\``);
        const left = this.lanes.filter((l) => l.proc === p && !l.run.quiet());
        if (left.length) why.push(`\`${this.at(p)}\` is still working for ${uniq(left.map((l) => l.forWhat)).join(', ')}`);
      }
      const progs = this.procs().filter((x) => sub.includes(x.room));
      if (why.length) {
        r.diags.push(D('in-use', 'error', n.from, n.to, `\`${this.path(room)}\` stays: ${uniq(why).join('; ')}. Archiving it would end what they use`, { hint: why.some((w) => / runs in /.test(w)) ? `\`stop ${[...this.jobs.values()].find((j) => j.run.status === 'running' && sub.includes(j.room)).name}\` first` : 'wait until the work is done' }));
        return r;
      }
      r.hints.push({ s: `archives \`${this.path(room)}\`${sub.length > 1 ? ` and the rooms under it (${sub.filter((x) => x !== room).map((x) => '`' + this.path(x) + '`').join(', ')})` : ''}${progs.length ? `; it dismisses ${progs.map((p) => '`' + this.at(p) + '`').join(', ')}` : ''}. Its feed stays readable; nothing runs there and nobody posts` });
      r.exec = () => {
        for (const p of progs) p.room.members.delete(p.name);
        for (const x of sub) x.archived = this.t;
        if (sub.includes(this.here)) this.here = room.parent;
        this.did(`archived \`${this.path(room)}\`${sub.length > 1 ? ` and ${sub.length - 1} ${sub.length === 2 ? 'room' : 'rooms'} under it` : ''}${progs.length ? `; dismissed ${progs.map((p) => '`' + this.at(p) + '`').join(', ')}` : ''}`);
      };
      return r;
    }

    readWait(text, W, here) {
      const r = this.res('wait');
      r.spans.push(sp(W[0], 'verb'));
      const a = W[1];
      const n = !a ? 1 : /^\d+$/.test(a.text) ? Number(a.text) : dur(a.text);
      if (a) r.spans.push(sp(a, n ? 'value' : 'unknown'));
      if (!n) { r.diags.push(D('bad-duration', 'error', a.from, a.to, 'wait how long? `wait 5m`, `wait 1h`')); return r; }
      this.extra(W, 2, r, 'wait takes one time');
      r.hints.push({ s: `lets ${clock(Math.ceil(n))} pass, one minute per tick` });
      r.exec = () => { this.tick(Math.ceil(n)); this.did(`${clock(Math.ceil(n))} passed; it is ${clock(this.t)}`); };
      return r;
    }
    readClock(text, W, here) {
      const r = this.res('clock');
      r.spans.push(sp(W[0], 'verb'));
      const a = W[1];
      if (!a || !['on', 'off'].includes(a.text)) { if (a) r.spans.push(sp(a, 'unknown')); r.diags.push(D('bad-clock', 'error', a ? a.from : W[0].to, a ? a.to : W[0].to, '`clock on` or `clock off`')); return r; }
      r.spans.push(sp(a, 'value'));
      r.hints.push({ s: a.text === 'on' ? 'time moves by itself, one minute a second' : 'time moves only with `wait`' });
      r.exec = () => { this.clockOn = a.text === 'on'; this.did(a.text === 'on' ? 'the clock runs: one minute a second' : 'the clock is stopped; `wait 5m` moves it'); };
      return r;
    }
    readHelp(text, W, here) {
      const r = this.res('help');
      r.spans.push(sp(W[0], 'verb'));
      r.hints.push({ s: 'prints the words' });
      r.exec = () => {
        this.raw(`<div class="vd-help">A plain line runs in the room you are in. Only a line that starts with <code>@name</code> or <code>#room</code> is a message: <code>#land-7 lunch?</code> posts in #land-7, <code>@alex look?</code> posts here to alex, and <code>@ci check</code> sends ci an input. Words: <code>cd</code>, <code>who</code>, <code>ps</code>, <code>jobs</code>, <code>ls</code>, <code>summon prog [in #room] [as name]</code>, <code>dismiss name</code>, <code>room #new</code>, <code>invite @person</code>, <code>kick @person</code>, <code>archive #room</code>, <code>stop job</code>, <code>job N</code> to fill a hole, <code>wait 5m</code>, <code>clock on|off</code>, <code>awkward job case</code>, <code>clear</code>. Tab completes a name or applies a fix. The task is on the left; click a line to put it at the prompt.</div>`, 'help');
      };
      return r;
    }
    readClear(text, W, here) {
      const r = this.res('clear');
      r.spans.push(sp(W[0], 'verb'));
      r.hints.push({ s: `clears \`${this.path(here)}\`'s feed on your screen` });
      r.exec = () => { here.feed = []; here.cleared = (here.cleared || 0) + 1; };
      return r;
    }

    readStop(text, W, here) {
      const r = this.res('stop');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      const job = n && this.jobs.get(n.text);
      if (n) r.spans.push(sp(n, job ? 'job' : 'unknown'));
      this.extra(W, 2, r, 'stop takes one job');
      if (!job) { r.diags.push(D('unknown-job', 'error', n ? n.from : W[0].to, n ? n.to : W[0].to, `stop which job? ${[...this.jobs.keys()].map((x) => '`' + x + '`').join(', ') || 'there are none'}`)); return r; }
      if (job.run.status !== 'running') { r.diags.push(D('job-ended', 'error', n.from, n.to, `${job.name} has already ${job.run.status === 'done' ? 'ended done' : 'stopped'}`)); return r; }
      const procs = [...new Set(Object.values(job.binds))];
      r.hints.push({ s: `ends ${job.name}'s own steps in \`${this.path(job.room)}\`${procs.length ? `; ${procs.map((p) => '`' + this.at(p) + '`').join(' and ')} stay up, borrowed, and finish what they are doing for ${job.name}` : ''}` });
      r.exec = () => this.stopJob(job);
      return r;
    }

    readAwkward(text, W, here) {
      const F = this.F;
      const r = this.res('awkward');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      const job = n && this.jobs.get(n.text);
      if (n) r.spans.push(sp(n, job ? 'job' : 'unknown'));
      const c = W[2];
      const ok = c && F.injections.includes(c.text);
      if (c) r.spans.push(sp(c, ok ? 'value' : 'unknown'));
      if (!job || !ok) { r.diags.push(D('bad-awkward', 'error', W[0].from, W[W.length - 1].to, `\`awkward <job> <case>\`; the cases: ${F.injections.map((x) => '`' + x + '`').join(', ')}`)); return r; }
      r.hints.push({ s: `makes the awkward case \`${c.text}\` happen in ${job.name}` });
      r.exec = () => { job.run.inject({ type: c.text }); };
      return r;
    }

    // `@ci check --head x`: a message to a program is an input it takes, so it runs
    readAt(text, W, here) {
      const F = this.F;
      const r = this.res('at');
      const w0 = W[0];
      const name = w0.text.slice(1);
      const R = this.resolve(here, name);
      r.spans.push(sp(w0, this.roleOf(R.m), { info: R.m ? `${this.at(R.m)}: ${plain(this.whereWords(R))}` : undefined }));
      if (!R.m) {
        const msg = `\`@${name}\` reaches nothing from \`${this.path(here)}\`: not in ${this.chain(here).map((x) => '`' + this.path(x) + '`').join(' or ')}`;
        r.diags.push(D('reaches-nothing', 'error', w0.from, w0.to, msg, { hint: R.elsewhere.length ? `${R.elsewhere.map((m) => '`' + this.at(m) + '`').join(' and ')} ${R.elsewhere.length === 1 ? 'is' : 'are'} in a room beside or under you. Names look up, never down or across: open that room first` : null }));
        r.hints.push({ s: `\`@${name} -> nothing\`.${R.elsewhere.length ? ` Not reached from here: ${R.elsewhere.map((m) => '`' + this.at(m) + '`').join(', ')}` : ''}`, bad: true, res: true });
        for (const w of W.slice(1)) r.spans.push(sp(w, 'text'));
        return r;
      }
      const m = R.m;
      const head = this.arrow(name, R);
      const inTok = W[1];
      if (!inTok || inTok.text === 'status') {
        if (inTok) r.spans.push(sp(inTok, 'keyword'));
        r.hints.push({ s: `${head}: reads its state`, res: true });
        this.extra(W, 2, r, 'status takes nothing');
        r.exec = () => {
          if (m.kind === 'step') { const st = m.job.run.steps[m.name]; this.did(`\`${this.at(m)}\`: ${m.program}, ${st ? st.status + (st.case ? ', ' + st.case : '') : 'answered'}`); return; }
          this.did(`\`${this.at(m)}\` is \`${m.program} ${m.version}${m.argText ? ' ' + m.argText : ''}\`: ${this.doing(m, here)}. From \`${this.path(here)}\`, \`@${name}\` reaches it ${R.depth === 0 ? 'here' : `in \`${this.path(R.room)}\``}${R.hides.length ? `, and it hides ${R.hides.map((x) => '`' + this.at(x) + '`').join(', ')}` : ''}`);
        };
        return r;
      }
      const d = F.describe(m.program);
      const inp = d.inputs[inTok.text];
      if (!inp || inp.sentBy) {
        r.spans.push(sp(inTok, 'unknown'));
        for (const w of W.slice(2)) r.spans.push(sp(w, 'text'));
        const ins = Object.keys(d.inputs).filter((k) => !d.inputs[k].sentBy);
        r.diags.push(D('unknown-input', 'error', inTok.from, inTok.to, `a line that starts with \`@${name}\` sends it an input. \`${this.at(m)}\` runs ${m.program}; its inputs: ${ins.map((x) => '`' + x + '`').join(', ')}, or \`status\``));
        r.hints.push({ s: head, res: true });
        return r;
      }
      r.spans.push(sp(inTok, 'input', { info: `${inTok.text}: ${inp.type}` }));
      const fields = fieldsOf(inp.type);
      const value = {};
      for (let k = 2; k < W.length; k++) {
        const w = W[k];
        if (w.text.startsWith('--') && fields.includes(w.text.slice(2)) && W[k + 1]) { r.spans.push(sp(w, 'flag')); r.spans.push(sp(W[k + 1], 'value')); value[w.text.slice(2)] = W[k + 1].text.replace(/^"|"$/g, ''); k++; continue; }
        r.spans.push(sp(w, 'unknown'));
        r.diags.push(D('unknown-field', 'error', w.from, w.to, `${inTok.text} takes ${fields.map((f) => '`--' + f + ' value`').join(', ')}`));
      }
      if (r.diags.length) { r.hints.push({ s: head, res: true }); return r; }
      if (m.kind === 'step') {
        const job = m.job;
        r.hints.push({ s: `${head}: sends to ${job.name}'s own step; its answer takes ${job.name}'s routes`, res: true });
        r.exec = () => { const x = job.run.send(m.name, inTok.text, value, { by: '@' + ME }); if (!x.ok) this.bad(x.diagnostics.map((g) => g.message).join('; ')); };
        return r;
      }
      const users = this.users(m);
      let filled = null;
      if (!value.head && fields.includes('head')) {
        const withHead = users.filter((u) => this.round(u.job));
        if (withHead.length === 1) { value.head = this.round(withHead[0].job); filled = withHead[0].job.name; }
      }
      const into = users.filter((u) => value.head && this.round(u.job) === value.head);
      const notFor = users.filter((u) => !into.includes(u));
      r.hints.push({ s: `${head}: sends \`${inTok.text} ${F.fmt(value)}\`${filled ? `, its head filled from ${filled}'s round` : ''}`, res: true });
      for (const u of notFor) r.hints.push({ s: `${u.job.name} borrows it, and ${this.round(u.job) ? `${u.job.name}'s head is \`${this.round(u.job)}\`` : `${u.job.name} has no head yet`}: this check is not for ${u.job.name}, so the answer comes back to you only and counts against nothing`, warn: true });
      for (const u of into) r.hints.push({ s: `${u.job.name} borrows it and its head is \`${value.head}\`: the answer goes to ${u.job.name}'s routes and counts against its caps`, warn: true });
      if (!users.length) r.hints.push({ s: 'no run borrows it now: its answer comes back to you, in this room' });
      if (fields.includes('head') && !value.head) { r.diags.push(D('missing-field', 'error', inTok.from, inTok.to, `${inTok.text} needs \`--head\`, and no run that borrows it has a head to fill it from`)); return r; }
      r.exec = () => {
        for (const u of into) {
          const x = u.job.run.send(u.step, inTok.text, value, { by: '@' + ME });
          if (x.ok) this.did(`sent \`${this.at(m)}\` \`${inTok.text} ${F.fmt(x.value)}\` inside ${u.job.name}: the head matches, so ${u.job.name}'s routes take the answer`);
          else this.bad(x.diagnostics.map((g) => g.message).join('; '));
        }
        if (into.length) return;
        const x = this.lane({ program: m.program, input: inTok.text, argText: m.argText, step: m.name, value, proc: m, forWhat: 'you', onAnswer: (ev) => {
          const v = fmtV(F, ev.value);
          m.last = `${ev.case}${v} for you`;
          this.ev(`\`${this.at(m)}\` answered you: \`${ev.case}${v}\`.${notFor.length ? ` ${notFor.map((u) => `Not for ${u.job.name}: ${this.round(u.job) ? `its head is \`${this.round(u.job)}\`` : 'it has no head'}, so ${u.job.name} did not count it`).join('. ')}.` : ''}`, 'loud');
        } });
        if (!x.ok) { this.bad(x.diagnostics.map((g) => g.message).join('; ')); return; }
        this.did(`sent \`${this.at(m)}\` \`${inTok.text} ${F.fmt(x.value)}\` for you${notFor.length ? `; not for ${notFor.map((u) => u.job.name).join(', ')}` : ''}`);
      };
      return r;
    }

    readPick(text, W, here) {
      const r = this.res('pick');
      const job = this.jobs.get(W[0].text);
      r.spans.push(sp(W[0], 'job'));
      const k = Number(W[1].text);
      const hole = [...job.holes.values()].find((h) => h.open);
      this.extra(W, 2, r, 'a pick is one number');
      if (!hole) {
        r.spans.push(sp(W[1], 'unknown'));
        const was = [...job.holes.values()].find((h) => h.picked);
        r.diags.push(D('no-hole', 'error', W[1].from, W[1].to, !job.holes.size ? `${job.name} has no \`???\`` : was ? `${job.name}'s \`???\` is filled already, with \`${was.picked.label}\`` : job.run.status !== 'running' ? `${job.name} has ended` : `${job.name} has not reached its \`???\` yet`));
        return r;
      }
      const o = hole.options[k - 1];
      r.spans.push(sp(W[1], o ? 'value' : 'unknown'));
      if (!o) { r.diags.push(D('no-option', 'error', W[1].from, W[1].to, `pick 1 to ${hole.options.length}`)); return r; }
      r.hints.push({ s: o.kind === 'end' ? `fills \`???\` with \`${o.end}\`: ${job.name} ends ${o.end}` : o.kind === 'new' ? `fills \`???\` with \`${o.label}\`: starts \`${this.path(job.room)}/@${o.program[0]}\` and sends it ${hole.from}'s \`${hole.answer}\`. Its answers come back to you, then ${job.name} ends` : `fills \`???\` with \`${o.label}\`: sends to \`${this.at(o.proc)}\`, borrowed. Its answer comes back to you, then ${job.name} ends` });
      r.exec = () => this.pick(job, hole, k);
      return r;
    }

    readFlow(text, here) {
      const F = this.F;
      const env = this.env();
      const r = this.res('flow');
      const amp = bgAmp(F, text);
      const more = !amp && F.needsMore(text);
      const reps = [];
      if (amp) reps.push({ from: amp.index, to: amp.index + 1, text: '', anchor: [amp.index, amp.index + 1] });
      const H = this.holeReps(text);
      reps.push(...H.reps);
      const B = this.bindNames(text, here);
      reps.push(...B.reps);
      if (H.holes.length && !more) reps.push({ from: text.length, to: text.length, text: H.holes.map((h) => `\nask.question --who @${ME} as ${h.step} { yes -> done, no -> stopped${h.within ? ', timeout -> stopped' : ''} }`).join(''), anchor: [H.holes[0].at, H.holes[0].end] });
      const RW = rewrite(text, reps);
      const c = F.check(RW.text, env);
      r.spans = RW.same ? F.roles(text, env) : RW.spans(F.roles(RW.text, env));
      if (amp) r.spans.push({ from: amp.index, to: amp.index + 1, text: '&', role: 'op', info: 'runs in the background; every flow here is a job anyway' });
      for (const h of H.holes) r.spans.push({ from: h.at, to: h.end, text: '???', role: 'hole', info: 'a hole: the job stops here and asks you where this answer goes' });
      for (const x of B.reps) {
        const [a, b] = x.anchor;
        const m = B.binds[x.name];
        r.spans.push({ from: a, to: b, text: text.slice(a, b), role: m ? 'process' : 'unknown', info: m ? this.at(m) : 'reaches nothing' });
      }
      const inProblem = (g) => B.problems.some((p) => g.from <= p.at[1] && g.to >= p.at[0]);
      r.diags = (RW.same ? c.diagnostics : RW.diags(c.diagnostics)).filter((g) => !inProblem(g));
      r.diags.push(...H.diags);
      for (const p of B.problems) r.diags.push(D('reaches-nothing', 'error', p.at[0], p.at[1], p.msg));
      for (const [n, m] of Object.entries(B.binds)) r.hints.push({ s: `${this.arrow(n, this.resolve(here, n))}; bound when the run starts, borrowed, not owned`, res: true });
      for (const p of B.problems) r.hints.push({ s: `\`@${p.name} -> nothing\``, bad: true, res: true });
      r.kind = c.kind;
      if (more) {
        r.hints.push({ s: 'a `{` is open: Enter adds a line' });
        r.diags = r.diags.filter((g) => g.code !== 'syntax' && !H.holes.some((h) => g.from <= h.end && g.to >= h.at && g.code !== 'hole-needs-within'));
        return r;
      }
      // shell words the engine reads: t7.b.fix --notes "x", t7.ok yes, t7, programs
      if (c.kind !== 'flow' && c.kind !== 'empty') return this.engineWord(text, c, r, here);
      if (c.kind === 'empty') return r;
      if (!c.ok || r.diags.some((g) => g.severity === 'error')) return r;
      const flow = c.flow;
      if (Object.keys(flow.args).length) { r.hints.push({ s: 'it takes args, so it is a script; saving scripts is not in this prototype', bad: true }); return r; }
      if (flow.lone) {
        const st = Object.values(flow.steps)[0];
        const d = F.describe(st.program);
        const name = flow.name || st.program;
        if (this.jobs.has(name) || this.rooms.some((x) => x.name === name)) { r.diags.push(D('name-taken', 'error', 0, text.length, `\`${name}\` is taken: ${this.jobs.has(name) ? 'a job' : 'a room'} has that name`, { whole: true })); return r; }
        if (d && d.script && st.program === 'land') return this.readLand(text, r, st, name, here);
      }
      const name = flow.lone && flow.name ? flow.name : `j${this.unnamed + 1}`;
      const path = here === this.project ? `#${name}` : `${this.path(here)}/${name}`;
      const own = Object.keys(flow.steps).filter((s) => !B.binds[s] && !H.holes.some((h) => h.step === s));
      const holeFrom = (h) => { const rt = flow.routes.find((x) => x.sends.some((s) => s.to === h.step)); return rt ? rt.from : '?'; };
      r.hints.push({ s: `makes the run room \`${path}\` under \`${this.path(here)}\`, with ${own.map((s) => '`@' + s + '`').join(' ')}${H.holes.length ? `. \`???\` stops ${name} when ${H.holes.map((h) => `${holeFrom(h)} answers ${h.answer}`).join(', ')}, and asks you; you have ${H.holes.map((h) => h.within).join(', ')}` : ''}` });
      r.exec = () => {
        if (!flow.lone || !flow.name) this.unnamed++;
        const holes = H.holes.map((h) => ({ ...h, from: holeFrom(h) }));
        const x = this.startJob({ flow, name, from: here, binds: B.binds, holes, line: text.trim() });
        if (!x.ok) { this.bad(x.message); return; }
        this.did(`[${this.jobs.size}] ${name}: made the run room \`${this.path(x.job.room)}\` with ${[...x.job.room.members.keys()].map((n) => '`@' + n + '`').join(' ')}${holes.length ? '. At `???` it stops and asks you' : ''}`);
      };
      return r;
    }

    readLand(text, r, st, name, here) {
      const F = this.F;
      const L = this.bindNames(LAND_SRC, here);
      const path = here === this.project ? `#${name}` : `${this.path(here)}/${name}`;
      if (L.problems.length) {
        for (const p of L.problems) r.diags.push(D('reaches-nothing', 'error', 0, text.length, `land routes to \`@${p.name}\`, and from \`${path}\` it reaches nothing`, { whole: true, hint: `summon it first: \`summon ${p.name}${p.name === 'review' ? ' --by @scout' : ''}\`` }));
        for (const p of L.problems) r.hints.push({ s: `land's \`@${p.name} -> nothing\` from \`${path}\``, bad: true, res: true });
        return r;
      }
      r.hints.push({ s: `makes the run room \`${path}\` under \`${this.path(here)}\`. It owns \`@b\` and \`@ok\` and borrows the rest, looked up now:` });
      for (const n of Object.keys(L.binds)) r.hints.push({ s: this.arrow(n, this.resolve(here, n)), res: true });
      const args = Object.fromEntries(Object.entries(st.args).map(([k, x]) => [k, x.value]));
      r.exec = () => {
        const full = rewrite(LAND_SRC, L.reps).text;
        const lc = F.check(full, this.env());
        if (!lc.flow) { this.bad(`land did not check: ${lc.diagnostics.filter((g) => g.severity === 'error').map((g) => g.message).join('; ')}`); return; }
        const x = this.startJob({ flow: lc.flow, name, from: here, binds: L.binds, line: text.trim(), args });
        if (!x.ok) { this.bad(x.message); return; }
        this.did(`[${this.jobs.size}] ${name}: made the run room \`${this.path(x.job.room)}\`, a run of land. Its own steps: ${[...x.job.room.members.keys()].map((n) => '`@' + n + '`').join(', ')}. Borrowed, looked up now: ${Object.entries(L.binds).map(([n, m]) => `\`@${n}\` = \`${this.at(m)}\``).join(', ')}`);
      };
      return r;
    }

    engineWord(text, c, r, here) {
      const F = this.F;
      const cmd = c.command || {};
      const job = cmd.job ? this.jobs.get(cmd.job) : null;
      r.spans = F.roles(text, this.env());
      r.diags = c.diagnostics;
      if (!c.ok) return r;
      switch (c.kind) {
        case 'send':
          r.hints.push({ s: `sends \`${job.name}.${cmd.step}\` (\`${this.path(job.room)}/@${cmd.step}\`) \`${cmd.input}\`; its answer takes ${job.name}'s routes` });
          r.exec = () => { const x = job.run.send(cmd.step, cmd.input, cmd.value, { by: '@' + ME }); if (!x.ok) this.bad(x.diagnostics.map((g) => g.message).join('; ')); };
          return r;
        case 'reply':
          r.hints.push({ s: `answers \`${this.path(job.room)}/@${cmd.step}\`: \`${cmd.answer}\`` });
          r.exec = () => { const x = job.run.reply(cmd.step, cmd.answer, { as: '@' + ME }); if (!x.ok) this.bad(x.diagnostics.map((g) => g.message).join('; ')); };
          return r;
        case 'status':
          r.hints.push({ s: `reads ${cmd.job}${cmd.step ? '.' + cmd.step : ''}` });
          r.exec = () => this.did(`${job.name}: ${plain(this.jobNow(job))}`);
          return r;
        case 'programs':
          r.hints.push({ s: 'lists the programs and their inputs' });
          r.exec = () => this.table(['program', 'version', 'inputs'], F.programs().filter((p) => !p.script).map((p) => [p.name, p.version, Object.entries(p.inputs).filter(([, x]) => !x.sentBy).map(([k, x]) => `\`${k} ${x.type}\``).join(', ') || 'none']));
          return r;
        default:
          r.hints.push({ s: `\`${c.kind}\` is not a word in this variant; \`help\` lists them`, bad: true });
          return r;
      }
    }
  }

  // ── the screen ──
  const mount = (root, F) => {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const W = new World(F);
    W.clockOn = true;
    root.innerHTML = `
      <div class="vd">
        <nav class="vd-left" aria-label="rooms">
          <div class="vd-proj"><b>#project</b><div>D, workspace. A room links up to its parent; a name here hides the same name above.</div></div>
          <div><div class="vd-h">Rooms</div><ul class="vd-tree"></ul></div>
          <div class="vd-try"><div class="vd-h">The task, then more</div><div class="vd-try-in"></div></div>
        </nav>
        <section class="vd-mid" aria-label="the open room">
          <header class="vd-where"></header>
          <div class="vd-feed" role="log" aria-label="this room's feed"></div>
          <div>
            <div class="vd-last" aria-live="polite"></div>
            <div class="vd-prompt">
              <div class="vd-ed"><span class="vd-mode" aria-live="polite"></span><span class="vd-ps1" aria-hidden="true"></span>
                <div class="vd-box"><pre aria-hidden="true"></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" rows="1" aria-label="the prompt"></textarea></div>
              </div>
              <div class="vd-hint" aria-live="polite"></div>
            </div>
          </div>
        </section>
        <aside class="vd-right" aria-label="members of the open room"></aside>
      </div>`;
    const $ = (s) => root.querySelector(s);
    const tree = $('.vd-tree');
    const tryEl = $('.vd-try-in');
    const where = $('.vd-where');
    const feed = $('.vd-feed');
    const last = $('.vd-last');
    const mode = $('.vd-mode');
    const ps1 = $('.vd-ps1');
    const input = $('textarea');
    const hl = $('.vd-box pre');
    const hint = $('.vd-hint');
    const right = $('.vd-right');
    let hIndex = -1;
    let shown = { room: null, n: 0, cleared: 0 };
    let promptRoom = W.here;

    const nm = (r) => (r === W.project ? '#project' : r.kind === 'run' ? r.name : '#' + r.name);

    const drawTree = () => {
      const rows = [];
      const walk = (r, depth) => {
        const job = r.job;
        const st = job ? job.run.status : null;
        const waits = [...W.jobs.values()].some((j) => (j.room === r || j.from === r) && [...j.holes.values()].some((h) => h.open));
        const marks = [];
        if (job) marks.push(`<span class="vd-mk ${st}">${st}</span>`);
        if (waits) marks.push('<span class="vd-mk waits">waits for you</span>');
        if (r.mentions) marks.push(`<span class="vd-mk">@you</span>`);
        if (r.unread && r !== W.here) marks.push(`<span>${r.unread} new</span>`);
        if (r.archived != null) marks.push('<span>archived</span>');
        const sub = job ? `run of <code>${esc(job.line.length > 26 ? job.line.slice(0, 25) + '…' : job.line)}</code>` : '';
        rows.push(`<li><button type="button" data-open="${esc(W.path(r))}" ${r === W.here ? 'aria-current="true"' : ''} style="padding-left:${6 + depth * 14}px" title="opens ${esc(W.path(r))}, the same as cd ${esc(W.path(r))}">
          <span class="nm ${r.unread && r !== W.here ? 'unread' : ''} ${r.archived != null ? 'arch' : ''}">${job ? '<span class="g">run </span>' : ''}${esc(nm(r))}</span>
          <span class="marks">${marks.join('')}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</button></li>`);
        for (const c of W.children(r)) walk(c, depth + 1);
      };
      walk(W.project, 0);
      tree.innerHTML = rows.join('');
    };
    const drawTry = () => {
      const item = ([room, line, why]) => { const rm = W.findRoom(room, W.project) || W.here; return `<li><button type="button" data-fill="${esc(line)}" title="fills the prompt"><span class="ln"><span class="w">${esc(room)} $ </span>${paint(line, W.read(line, rm).spans)}</span>${why ? `<span class="why">${esc(why)}</span>` : ''}</button></li>`; };
      tryEl.innerHTML = `<ol>${TASK.map(item).join('')}</ol><div class="vd-h">Room keeping, talk, awkward cases</div><ol>${MORE.map(item).join('')}</ol>`;
    };
    const drawWhere = () => {
      const r = W.here;
      const up = W.chain(r).slice(1).reverse();
      const job = r.job;
      const says = r.archived != null ? `Archived at ${clock(r.archived)}. Read only: nothing runs here and nobody posts.`
        : r === W.project ? 'The top room. Every teammate is a member here. A name not found in a room below is looked up here.'
        : job ? `The room of the run <code>${esc(job.name)}</code> (<code>${esc(job.line)}</code>), started by @owner in <code>${esc(W.path(job.from))}</code>. Its steps are members here. Names it borrowed were looked up when it started.`
        : `Linked to <code>${esc(W.path(r.parent))}</code>: a name not found here is looked up there${r.parent !== W.project ? ', then above' : ''}. A name defined here hides the same name above, for that name only.`;
      where.innerHTML = `<div class="vd-crumbs"><span class="lbl">You are in</span>${up.map((x) => `<button type="button" data-open="${esc(W.path(x))}" title="opens ${esc(W.path(x))}">${esc(nm(x))}</button><span class="sep">/</span>`).join('')}<span class="cur">${esc(nm(r))}</span></div><div class="says">${says}</div>`;
    };
    const entryHtml = (e) => {
      if (e.kind === 'typed') return `<div class="vd-msg ${e.by === ME ? 'mine' : ''}"><span class="who k-person">@${esc(e.by)}<small>${clock(e.t)}, ran</small></span><div class="body"><div class="line" data-fill="${esc(e.line)}" title="click to put this line back at the prompt"><span class="ps">${esc(e.ps)} </span>${e.html}</div></div></div>`;
      if (e.kind === 'say') return `<div class="vd-msg ${e.by === ME ? 'mine' : ''}"><span class="who k-person">@${esc(e.by)}<small>${clock(e.t)}, said</small></span><div class="body"><div class="talk">${e.html}</div></div></div>`;
      if (e.kind === 'ev') return `<div class="vd-ev ${e.cls}"><span class="t">${clock(e.t)}</span><span class="b">${e.html}</span></div>`;
      if (e.kind === 'raw') return e.html;
      return `<div class="vd-out ${e.cls}">${e.html}</div>`;
    };
    const drawFeed = () => {
      const r = W.here;
      const stick = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
      if (shown.room !== r || (r.cleared || 0) !== shown.cleared || r.feed.length < shown.n) {
        feed.innerHTML = r.feed.length ? r.feed.map(entryHtml).join('') : `<div class="vd-empty">Nothing here yet. A line you type runs in <code>${esc(W.path(r))}</code>.</div>`;
        shown = { room: r, n: r.feed.length, cleared: r.cleared || 0 };
        feed.scrollTop = feed.scrollHeight;
        return;
      }
      if (r.feed.length > shown.n) {
        const empty = feed.querySelector('.vd-empty');
        if (empty) empty.remove();
        feed.insertAdjacentHTML('beforeend', r.feed.slice(shown.n).map(entryHtml).join(''));
        shown.n = r.feed.length;
        if (stick) feed.scrollTop = feed.scrollHeight;
      }
    };
    const drawRight = () => {
      const r = W.here;
      const rows = W.membersView(r);
      const groups = [['People', 'person'], ['Agents', 'agent'], ['Programs', 'program'], ['Run steps', 'step']];
      const mem = (x) => `<div class="vd-mem"><div class="top"><span class="nm k-${x.m.kind}">@${esc(x.m.name)}</span><span class="where">${x.local ? '<b>here</b>' : `from <code>${esc(W.path(x.from))}</code>`}</span>${x.m.line === W.lineNo && W.lineNo > 0 ? '<span class="new">new</span>' : ''}</div>
        ${x.hides.length ? `<div class="hides">${esc(`@${x.m.name} -> ${W.at(x.m)} (here; hides ${x.hides.map((h) => W.at(h)).join(', ')})`)}</div>` : ''}
        <div class="st">${prose(x.doing)}</div></div>`;
      const live = [...W.jobs.values()].filter((j) => j.run.status === 'running' || W.lanes.some((l) => l.forWhat === `${j.name} (ended)`));
      right.innerHTML = `<div class="vd-h">Members of ${esc(W.path(r))}</div>
        <p class="lead"><b>here</b> means a member of this room. <b>from #room</b> means found by looking up the link. A name here hides the same name above, for that name only.</p>
        ${groups.map(([title, k]) => { const xs = rows.filter((x) => x.m.kind === k); return xs.length ? `<div class="vd-h">${title}</div>${xs.map(mem).join('')}` : ''; }).join('')}
        <div class="vd-h">Running in the project</div>
        ${live.length ? live.map((j) => `<div class="vd-run"><div class="top"><span class="nm">${esc(j.name)}</span><code>${esc(W.path(j.room))}</code></div><div>${prose(j.run.status === 'running' ? W.jobNow(j) : 'stopped; borrowed programs still finishing its leftover work')}</div>${Object.keys(j.binds).length ? `<div>borrows ${uniq(Object.values(j.binds)).map((p) => `<code>${esc(W.at(p))}</code>`).join(', ')}</div>` : ''}</div>`).join('') : '<p class="lead">Nothing runs.</p>'}
        <p class="lead">It is ${clock(W.t)}${W.clockOn ? '' : ', clock stopped'}.</p>`;
    };
    const drawLast = () => {
      const L = W.lastLine;
      if (!L) { last.innerHTML = '<span class="lbl">Last line:</span>none yet. A plain line runs here; a line that starts with <code>@name</code> or <code>#room</code> is a message.'; return; }
      const what = L.said ? `posted in <code>${esc(W.path(L.said.rooms[0]))}</code>` : L.outs.length ? L.outs.slice(0, 2).map((o) => `${o.cls === 'bad' ? 'refused: ' : ''}${esc(o.text)}`).join('; ') : 'nothing yet';
      last.innerHTML = `<span class="lbl">Last line, in <code>${esc(W.path(L.room))}</code>:</span><code>${esc(L.line)}</code>${L.clicked ? ' (clicked)' : ''} -> ${what}`;
      last.title = L.outs.map((o) => o.text).join('\n');
    };
    const switchPrompt = () => {
      if (promptRoom === W.here) return;
      promptRoom.draft = input.value;
      promptRoom = W.here;
      input.value = W.here.draft || '';
      hIndex = -1;
    };
    const hintRow = (h) => `<div class="${h.bad ? 'bad' : h.warn ? 'warn' : ''} ${h.res ? 'res' : ''} ${h.go ? 'go' : ''}">${prose(h.s)}</div>`;
    const sync = () => {
      const text = input.value;
      const a = W.read(text);
      hl.innerHTML = paint(text, a.spans) + '\n';
      const say = a.mode === 'say';
      mode.className = `vd-mode ${say ? 'say' : ''}`;
      mode.textContent = !text.trim() ? 'runs' : say ? 'message' : 'runs';
      ps1.textContent = [`${W.path(W.here)} $`, ...text.split('\n').slice(1).map(() => ' '.repeat(Math.max(1, W.path(W.here).length)) + '>')].join('\n');
      const rows = [];
      if (!text.trim()) rows.push({ s: W.here.archived != null ? `\`${W.path(W.here)}\` is archived: read only.` : `A line runs in \`${W.path(W.here)}\`. Start it with \`@name\` or \`#room\` to send a message instead.` });
      else if (!say) rows.push({ s: a.kind === 'at' ? `runs: a message to a program is an input it takes, in \`${W.path(W.here)}\`.` : `runs in \`${W.path(W.here)}\`.`, go: true });
      rows.push(...a.hints);
      for (const g of a.diags.filter((x) => x.severity !== 'note').slice(0, 3)) rows.push({ s: `${g.message}${g.hint ? ` (${g.hint})` : ''}${g.fix ? `. Tab applies the fix: \`${g.fix.text.trim()}\`` : ''}`, bad: g.severity === 'error', warn: g.severity === 'warning' });
      for (const g of a.diags.filter((x) => x.severity === 'note' && x.code === 'maybe-talk')) rows.push({ s: `${g.message}. Tab puts \`${g.fix.text.trim()}\` in front` });
      if (text.trim() && !a.diags.some((x) => x.severity === 'error') && a.exec) rows.push({ s: say ? 'Enter posts it.' : 'Enter runs it.' });
      hint.innerHTML = rows.map(hintRow).join('');
      return a;
    };
    const drawAll = () => { switchPrompt(); drawTree(); drawWhere(); drawFeed(); drawRight(); drawLast(); sync(); };

    const unsub = W.on(() => drawAll());

    const enter = () => {
      const text = input.value;
      if (!text.trim()) return;
      hIndex = -1;
      input.value = '';
      W.here.draft = '';
      W.submit(text);
    };

    const complete = () => {
      const text = input.value;
      const at = input.selectionStart;
      const a = W.read(text);
      const fix = a.diags.find((g) => g.fix && g.severity !== 'note') || a.diags.find((g) => g.fix);
      if (fix) { input.value = text.slice(0, fix.fix.from) + fix.fix.text + text.slice(fix.fix.to); sync(); return; }
      const m = /[@#][\w/-]*$|[\w-]+$/.exec(text.slice(0, at));
      const pre = m ? m[0] : '';
      let items = [];
      if (pre.startsWith('@')) { const seen = new Set(); for (const x of W.chain(W.here)) for (const n of x.members.keys()) if (!seen.has(n)) { seen.add(n); items.push('@' + n); } }
      else if (pre.startsWith('#')) items = W.roomNames();
      else items = [...WORDS, ...F.programs().map((p) => p.name)];
      items = [...new Set(items)].filter((x) => x.startsWith(pre) && x !== pre);
      if (items.length === 1) {
        const cut = at - pre.length;
        input.value = text.slice(0, cut) + items[0] + ' ' + text.slice(at);
        input.setSelectionRange(cut + items[0].length + 1, cut + items[0].length + 1);
        sync();
        return;
      }
      if (items.length) hint.insertAdjacentHTML('afterbegin', `<div>${prose(items.map((x) => '`' + x + '`').join(' '))}</div>`);
    };

    const onKey = (e) => {
      if (e.key === 'Tab') { e.preventDefault(); complete(); return; }
      if (e.key === 'Enter') {
        const t = input.value;
        e.preventDefault();
        if (e.shiftKey || (!bgAmp(F, t) && F.needsMore(t))) {
          const at = input.selectionStart;
          input.value = t.slice(0, at) + '\n  ' + t.slice(input.selectionEnd);
          input.setSelectionRange(at + 3, at + 3);
          sync();
          return;
        }
        enter();
        return;
      }
      if (e.key === 'c' && e.ctrlKey) { e.preventDefault(); input.value = ''; sync(); return; }
      const hist = W.here.history;
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && hist.length) {
        const before = input.value.slice(0, input.selectionStart);
        const after = input.value.slice(input.selectionEnd);
        if (e.key === 'ArrowUp' && before.includes('\n')) return;
        if (e.key === 'ArrowDown' && after.includes('\n')) return;
        e.preventDefault();
        if (hIndex < 0) { W.here.draft = input.value; hIndex = hist.length; }
        hIndex = Math.max(0, Math.min(hist.length, hIndex + (e.key === 'ArrowUp' ? -1 : 1)));
        input.value = hIndex === hist.length ? W.here.draft : hist[hIndex];
        if (hIndex === hist.length) hIndex = -1;
        sync();
      }
    };
    const onInput = () => { hIndex = -1; sync(); };
    const onClick = (e) => {
      const o = e.target.closest('[data-open]');
      if (o && root.contains(o)) { W.open(W.findRoom(o.dataset.open, W.project)); input.focus(); return; }
      const f = e.target.closest('[data-fill]');
      if (!f || !root.contains(f)) return;
      input.value = f.dataset.fill;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      sync();
    };
    input.addEventListener('keydown', onKey);
    input.addEventListener('input', onInput);
    root.addEventListener('click', onClick);

    W.withRooms([W.project], () => W.out('fabsh, variant D: a workspace. Open a room and every line you type runs in it. A line that starts with `@name` or `#room` is a message. A name not found in a room is looked up in the rooms above it; a name a room defines hides the same name above, for that name only. The task is on the left; `help` lists the words.'));
    W.project.unread = 0;
    drawTry();
    drawAll();
    input.focus();
    const timer = setInterval(() => { if (W.clockOn) W.tick(); }, 1000);

    root.__roomsD = W; // for a test harness: the world behind the screen
    return () => {
      clearInterval(timer);
      unsub();
      for (const j of W.jobs.values()) if (j.run.status === 'running') j.run.stop('the page switched variants');
      input.removeEventListener('keydown', onKey);
      input.removeEventListener('input', onInput);
      root.removeEventListener('click', onClick);
      style.remove();
      delete root.__roomsD;
      root.innerHTML = '';
    };
  };

  window.Variants = window.Variants || {};
  window.Variants.D = { name: 'workspace', mount, World, TASK, MORE, SCRIPT };
})();
