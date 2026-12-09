// PROTOTYPE, never merged: three ways rooms could hold what a flow summons.
// variant-d.js: "workspace". Three panes, and each is the one home of some facts: the room tree on the left (counts
// from other rooms, and "waits for you"), the open room's feed and the prompt in the middle (what lines did, what this
// room's runs did), the members and runs on the right. Clicking a room is `cd`.
//
// The principles this file is designed by. Every choice on screen traces to one of them.
//   1. One home per fact. Where you are: the prompt. What a line did: one line under it. Where a name lands: the dim
//      hint while you type it. Who is here: the member pane. What runs and what it borrows: the run list. Another
//      room: a count in the tree. A fact is never said twice.
//   2. Few primitives, and every other word is written out of them: a path names a room, `@name` names a member, a
//      line that starts with a name is a message to it, a plain line starts a program. `help` holds the model, so
//      lines never explain it.
//   3. A path looks nothing up. Only a bare `@name` is looked up: here, then each room above, never sideways.
//   4. A line answers with a verb and its object. A refusal says what failed and the line that would work.
//   5. Records first, drawing second. `who` and `ps` answer with records that have a schema; the tables and the
//      right pane are two drawings of the same records.
//   6. Gray until it is yours. The accent marks the one thing that waits for you. No boxes and no chips: space and
//      columns group. Mono only for what a person types or reads as code.
//   7. Keyboard and screen reader first. Each pane is a landmark, the tree is one Tab stop, one polite live region
//      says what a line did, and F6 and Shift+Tab always leave the prompt.
//   8. Teach in place, quietly. The next useful line is a dim ghost in the prompt and Tab takes it; an empty room
//      shows what to type.
//
// The words, one per concept: room, member (a person, agent, program or step), run, line, message, own, borrow,
// "waits for you". States: idle, working, waiting, answered, running, done, stopped.
//
// Rooms, lookup, who sees a room, holes and borrowing live here; checking, running and sending go through
// window.Flow (core.js).
(function () {
  'use strict';

  const ME = 'owner';
  const PEOPLE = [['owner', 'person'], ['alex', 'person'], ['sam', 'person'], ['cansirin', 'person'], ['scout', 'agent']];

  // The saved land script: @review and @ci are names, looked up from the run's room when it starts.
  const LAND_SRC = [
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

  // [the room it is typed in, the line]. The ghost in the prompt offers the next one when you are in its room.
  const TASK = [
    ['#', 'summon review --by @scout in land-7'],
    ['#', 'cd land-7'],
    ['#land-7', 'summon ci'],
    ['#land-7', 'land --ticket 7 as t7'],
    ['#land-7', '@ci check --head 3fa9c1e'],
    ['#land-7', 'cd t7'],
    ['#land-7#t7', 'who'],
    ['#land-7#t7', 'ps'],
    ['#land-7#t7', 'cd #bug-9'],
    ['#bug-9', '@ci check --head 3fa9c1e'],
    ['#bug-9', 'build --ticket 9 as b { pushed -> ??? within 1h, stuck -> stopped }'],
    ['#bug-9', 'j1 1'],
    ['#bug-9', 'summon ci'],
    ['#bug-9', 'cd #'],
    ['#', '@ci status'],
    ['#', 'cd land-7'],
    ['#land-7', 'dismiss ci'],
    ['#land-7', 'stop t7'],
  ];
  // The awkward cases, then the invite case.
  const CASES = [
    ['#land-7', 'ps t7'],
    ['#land-7', 'cd #'],
    ['#', 'invite @pat'],
    ['#', 'cd land-7#t7'],
    ['#land-7#t7', 'who'],
    ['#land-7#t7', 'cd #bug-9'],
    ['#bug-9', 'build --ticket 9 as b { pushed -> c.check, stuck -> stopped }; ci.check as c { green -> ??? within 1h, red -> stopped }'],
    ['#bug-9', 'awkward j2 again'],
    ['#bug-9', 'cd j2'],
    ['#bug-9#j2', 'cd ..'],
    ['#bug-9', 'wait 1h'],
    ['#bug-9', 'build --ticket 9 as b { pushed -> ???, stuck -> stopped }'],
    ['#bug-9', 'build --ticket 9 as b { pushed -> ??? within 1h, stuck -> stopped }'],
    ['#bug-9', 'j3 1'],
    ['#bug-9', '#bug-9 can someone look?'],
    ['#bug-9', 'land it when ci is green'],
    ['#bug-9', 'cd #land-7'],
    ['#land-7', 'private'],
    ['#land-7', 'invite @scout'],
    ['#land-7', 'land --ticket 8 as t8'],
    ['#land-7', 'room secret --private'],
    ['#land-7', 'cd t7'],
    ['#land-7#t7', '@cansirin can you look?'],
    ['#land-7#t7', 'invite @cansirin'],
    ['#land-7#t7', 'who'],
  ];

  // What @alex does on his own while the task runs: one line he runs and two messages.
  const SCRIPT = [
    { id: 'alex-run', by: 'alex', room: '#land-7', line: '@ci check --head 5be2a01', when: (W) => { const j = W.jobNamed('t7'); return j && W.t - j.made >= 2; } },
    { id: 'alex-say', by: 'alex', room: '#land-7', line: '#land-7 t7 is moving, @owner', when: (W) => { const j = W.jobNamed('t7'); return j && W.t - j.made >= 6; } },
    { id: 'sam-say', by: 'sam', room: '#bug-9', line: '#bug-9 @owner b pushed, your call', when: (W) => W.jobs.some((j) => j.from.name === 'bug-9' && j.waits) },
  ];

  // word -> [the function that reads it, its usage, the dim hint while it is typed]
  const WORDS = {
    cd: ['readCd', 'cd room'],
    room: ['readRoom', 'room name [--private]'],
    private: ['readPrivate', 'private'],
    invite: ['readInvite', 'invite @name'],
    summon: ['readSummon', 'summon program [--flag value] [as name] [in room]'],
    dismiss: ['readDismiss', 'dismiss name'],
    stop: ['readStop', 'stop run'],
    who: ['readWho', 'who'],
    ps: ['readPs', 'ps [run or @name]'],
    help: ['readHelp', 'help'],
    wait: ['readWait', 'wait 5m'],
    awkward: ['readAwkward', 'awkward run case'],
  };

  const CSS = `
  .vd { height:100%; display:grid; grid-template-columns:208px minmax(0,1fr) 276px; background:var(--pane); color:var(--ink); font:var(--fs-body)/20px var(--sans); }
  .vd code, .vd .m { font-family:var(--mono); font-variant-ligatures:none; }
  .vd :focus-visible { outline:2px solid var(--focus); outline-offset:-2px; }
  .vd-side { background:var(--surface-sunken); padding:var(--s-4) var(--s-2); overflow:auto; min-height:0; }
  .vd-h { font:400 var(--fs-micro)/20px var(--sans); color:var(--faint); margin:0 var(--s-2); }
  .vd-h + * { margin-top:var(--s-1); }
  .vd-side .vd-h ~ .vd-h { margin-top:var(--s-5); }
  .vd-tree { list-style:none; margin:0; padding:0; }
  .vd-tree li { display:flex; gap:var(--s-2); align-items:baseline; padding:0 var(--s-2); border-radius:var(--r-sm); cursor:default; font:var(--fs-body)/var(--s-6) var(--mono); }
  .vd-tree li:hover { background:var(--surface-hover); }
  .vd-tree li[aria-current="true"] { background:var(--surface-selected); }
  .vd-tree .nm { flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .vd-tree .tg, .vd-tree .n { font:var(--fs-micro)/20px var(--sans); color:var(--faint); white-space:nowrap; }
  .vd-tree .w { font:var(--fs-micro)/20px var(--sans); color:var(--turn-text); white-space:nowrap; }
  .vd-key { font-size:var(--fs-micro); color:var(--faint); margin:var(--s-2) var(--s-2) 0; visibility:hidden; }
  .vd-left:focus-within .vd-key { visibility:visible; }
  .vd-mid { display:grid; grid-template-rows:minmax(0,1fr) auto; min-height:0; position:relative; }
  .vd-feed { overflow:auto; min-height:0; padding:var(--s-4) var(--s-5) var(--s-2); display:flex; flex-direction:column; }
  .vd-feed > * { margin:0; flex:none; }
  .vd-feed::before { content:''; flex:1 1 auto; }
  .vd-line, .vd-ev, .vd-rec, .vd-kv { font:var(--fs-body)/20px var(--mono); font-variant-ligatures:none; white-space:pre-wrap; overflow-wrap:anywhere; }
  .vd-feed > .vd-line, .vd-feed > .late { margin-top:var(--s-2); }
  .vd-feed > .late + .late, .vd-feed > .vd-opts.late, .vd-feed > .vd-opts + .late { margin-top:0; }
  .vd-line .by, .vd-say .by { color:var(--faint); }
  .vd-line .ps { color:var(--faint); user-select:none; }
  .vd-say { white-space:pre-wrap; overflow-wrap:anywhere; }
  .vd-feed > .vd-say { margin-top:var(--s-2); }
  .vd-say .by { font-family:var(--mono); }
  .vd-out, .vd-ev, .vd-rec, .vd-kv, .vd-ask, .vd-help { padding-left:var(--s-4); }
  .vd-out { white-space:pre-wrap; overflow-wrap:anywhere; }
  .vd-ev { color:var(--faint); }
  .vd-ev.loud { color:var(--ink); }
  .vd-ask .on { color:var(--turn-text); }
  .vd-opts { display:grid; grid-template-columns:max-content max-content minmax(0,1fr); column-gap:var(--s-4); padding-left:var(--s-4); font:var(--fs-body)/20px var(--mono); font-variant-ligatures:none; }
  .vd-opts .why, .vd-ask .dim { font-family:var(--sans); color:var(--faint); }
  .vd-feed .vd-line .r-hole { color:var(--ink); }
  .vd-rec { border-collapse:collapse; display:block; }
  .vd-rec th { font-weight:400; color:var(--faint); text-align:left; padding:0 var(--s-4) 0 0; }
  .vd-rec td { padding:0 var(--s-4) 0 0; white-space:nowrap; }
  .vd-kv { display:grid; grid-template-columns:max-content minmax(0,1fr); column-gap:var(--s-4); margin:0; }
  .vd-kv dt { color:var(--faint); } .vd-kv dd { margin:0; }
  .vd-help p { margin:0 0 var(--s-2); max-width:68ch; }
  .vd-help dl { display:grid; grid-template-columns:max-content minmax(0,1fr); column-gap:var(--s-4); margin:0 0 var(--s-2); }
  .vd-help dt { font-family:var(--mono); } .vd-help dd { margin:0; color:var(--faint); }
  .vd-empty { color:var(--faint); padding-top:var(--s-2); }
  .vd-empty dl { display:grid; grid-template-columns:max-content minmax(0,1fr); column-gap:var(--s-4); margin:var(--s-2) 0 0; }
  .vd-empty dt { font-family:var(--mono); } .vd-empty dd { margin:0; }
  .vd-prompt { padding:var(--s-3) var(--s-5) var(--s-2); border-top:1px solid var(--line); }
  .vd-ed { display:grid; grid-template-columns:auto minmax(0,1fr) auto; column-gap:1ch; align-items:start; font:var(--fs-body)/20px var(--mono); border-radius:var(--r-sm); }
  .vd-ed:focus-within { outline:2px solid var(--focus); outline-offset:var(--s-1); }
  .vd-ps1 { color:var(--faint); white-space:pre; user-select:none; }
  .vd-box { position:relative; }
  .vd-box pre, .vd-box textarea { margin:0; padding:0; border:0; font:var(--fs-body)/20px var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; tab-size:2; letter-spacing:0; }
  .vd-box pre { min-height:20px; color:var(--ink); }
  .vd-box textarea, .vd .vd-box textarea:focus-visible { position:absolute; inset:0; width:100%; height:100%; resize:none; overflow:hidden; background:transparent; color:transparent; caret-color:var(--ink); outline:none; }
  .vd-box textarea::placeholder { color:var(--faint); opacity:1; }
  .vd-tab { font:var(--fs-micro)/20px var(--sans); color:var(--faint); visibility:hidden; }
  .vd-tab.on { visibility:visible; }
  .vd-hint { font:var(--fs-small)/20px var(--sans); color:var(--faint); height:20px; margin-top:var(--s-1); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .vd-hint .land { font-family:var(--mono); margin-right:var(--s-4); }
  .vd-mem, .vd-runs { list-style:none; margin:0; padding:0 var(--s-2); }
  .vd-mem .at { font:var(--fs-micro)/20px var(--mono); color:var(--faint); margin-top:var(--s-1); }
  .vd-mem .row, .vd-runs .row { display:grid; grid-template-columns:minmax(0,1fr) 56px 64px; column-gap:var(--s-2); }
  .vd-runs .row { grid-template-columns:64px minmax(0,1fr) 64px; }
  .vd-mem .nm, .vd-runs .nm { font-family:var(--mono); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .vd-mem .k, .vd-mem .st, .vd-runs .k, .vd-runs .st { color:var(--faint); font-size:var(--fs-small); white-space:nowrap; }
  .vd-runs li + li { margin-top:var(--s-3); }
  .vd-runs dl { display:grid; grid-template-columns:64px minmax(0,1fr); column-gap:var(--s-2); margin:0; font-size:var(--fs-small); color:var(--faint); }
  .vd-runs dd { margin:0; font-family:var(--mono); overflow-wrap:anywhere; }
  .vd-none { color:var(--faint); font-size:var(--fs-small); padding:0 var(--s-2); margin:0; }
  .vd-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
  .vd .st-running { color:var(--running); } .vd .st-done { color:var(--done); } .vd .st-stopped { color:var(--stuck); }
  .vd .r-program, .vd .r-step, .vd .r-value, .vd .r-answer, .vd .r-verb, .vd .r-text, .vd .r-new-name { color:var(--ink); }
  .vd .r-input, .vd .r-flag, .vd .r-keyword, .vd .r-op, .vd .r-punct, .vd .r-field, .vd .r-type, .vd .r-comment { color:var(--faint); }
  .vd .r-room { color:var(--c-room); } .vd .r-person { color:var(--c-person); } .vd .r-agent { color:var(--c-agent); } .vd .r-process, .vd .r-job { color:var(--c-process); }
  .vd .r-hole { color:var(--c-hole); }
  .vd .r-unknown { color:var(--c-unknown); text-decoration:underline wavy var(--c-unknown); text-underline-offset:3px; }
  .vd .e-error { text-decoration:underline wavy var(--stuck); text-underline-offset:3px; }
  .vd-tree li, .vd-ed { transition:background var(--fast) var(--ease-out); }
  @media (prefers-reduced-motion: reduce) { .vd * { transition:none !important; animation:none !important; scroll-behavior:auto !important; } }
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
      out += `<span class="r-${s.role}${s.err && s.role !== 'unknown' ? ' e-' + s.err : ''}">${esc(text.slice(s.from, s.to))}</span>`;
      at = s.to;
    }
    return out + esc(text.slice(at));
  };
  const clock = (t) => (t >= 60 ? `${Math.floor(t / 60)}h${t % 60 ? `${t % 60}m` : ''}` : `${t}m`);
  const dur = (s) => {
    const m = /^(\d+)(ms|s|m|h|d)$/.exec(s || '');
    if (!m) return null;
    return { ms: 1 / 60000, s: 1 / 60, m: 1, h: 60, d: 1440 }[m[2]] * Number(m[1]);
  };
  const words = (text) => [...text.matchAll(/\S+/g)].map((m) => ({ text: m[0], from: m.index, to: m.index + m[0].length }));
  const sp = (w, role) => ({ from: w.from, to: w.to, text: w.text, role });
  const D = (code, from, to, message, more) => ({ code, severity: 'error', from, to, message, ...more });
  const fieldsOf = (tyText) => [...String(tyText || '').matchAll(/(\w+):/g)].map((m) => m[1]);
  const uniq = (xs) => [...new Set(xs.filter(Boolean))];
  const list = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  const tick = (xs) => xs.map((x) => '`' + x + '`');
  // the one field of an answer a line shows; its whole JSON is in `ps name`
  const short = (v) => (v && (v.head || v.sha) ? ' ' + (v.head || v.sha) : '');
  const NAME = /^[a-z][a-z0-9-]*$/;
  const near = (word, options) => {
    const dist = (a, b) => { const d = [...Array(a.length + 1)].map((_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };
    return options.map((o) => [dist(word, o), o]).filter(([n]) => n <= (word.length > 4 ? 2 : word.length > 2 ? 1 : 0)).sort((a, b) => a[0] - b[0]).map(([, o]) => o)[0] || null;
  };

  // A trailing `&` is allowed and changes nothing: every run here is in the background.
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

  // ── the world: rooms, members, who sees a room, runs and the clock. No DOM, so a node harness can drive it. ──
  class World {
    constructor(F) {
      this.F = F;
      F.define('land', LAND_OWNED);
      this.t = 0;
      this.seed = 1000;
      this.rooms = [];
      this.log = [];
      this.fresh = [];
      this.listeners = [];
      this.top = this.makeRoom('', null);
      for (const [n, k] of PEOPLE) this.top.members.set(n, { kind: k, name: n, room: this.top });
      this.makeRoom('land-7', this.top);
      this.makeRoom('bug-9', this.top);
      this.here = this.top;
      this.jobs = [];
      this.unnamed = 0;
      this.lanes = [];
      this.cur = null;
      this.did = null;
      this.scriptDone = new Set();
      this.plan = TASK.concat(CASES);
      this.planAt = 0;
    }

    // ── rooms and paths. A path looks nothing up. ──
    makeRoom(name, parent) {
      const r = { name, parent, members: new Map(), job: null, feed: [], unread: 0, history: [], draft: '', private: null, try: null, made: this.t };
      this.rooms.push(r);
      return r;
    }
    path(room) {
      const parts = [];
      for (let r = room; r.parent; r = r.parent) parts.unshift(r.name);
      return '#' + parts.join('#');
    }
    chain(room) { const out = []; for (let r = room; r; r = r.parent) out.push(r); return out; }
    children(room) { return this.rooms.filter((x) => x.parent === room); }
    under(room) { return this.rooms.filter((x) => this.chain(x).includes(room)); }
    // the shortest path that works from `from`: a bare name down, `..` one up, the full path anywhere else
    rel(room, from) {
      if (room === from.parent) return '..';
      const up = this.chain(room);
      const i = up.indexOf(from);
      if (i > 0) return up.slice(0, i).reverse().map((r) => r.name).join('#');
      return this.path(room);
    }
    findRoom(ref, from) {
      if (ref === '#') return this.top;
      let r = ref.startsWith('#') ? this.top : from;
      for (const s of (ref.startsWith('#') ? ref.slice(1) : ref).split('#')) {
        if (!r) return null;
        if (s === '..') r = r.parent;
        else if (NAME.test(s)) r = this.children(r).find((x) => x.name === s) || null;
        else return null;
      }
      return r || null;
    }
    jobAt(ref, from) { const r = /^[\w.#-]+$/.test(ref) ? this.findRoom(ref, from) : null; return r && r.job; }
    jobNamed(name) { return this.jobs.find((j) => j.name === name) || null; }

    // ── members and lookup. Only a bare @name is looked up: here, then each room above, never sideways. ──
    resolve(room, name) {
      for (let r = room; r; r = r.parent) {
        const m = r.members.get(name);
        if (m) return { name, m, room: r, lookedUp: true };
      }
      const chain = this.chain(room);
      return { name, m: null, lookedUp: true, elsewhere: this.rooms.filter((r) => !chain.includes(r) && r.members.has(name)).map((r) => r.members.get(name)) };
    }
    // `#land-7@ci`, `t7@b`, `..@ci`: a path to a member. Nothing is looked up.
    member(word, from) {
      const at = word.lastIndexOf('@');
      const name = word.slice(at + 1);
      const room = at === 0 ? from : this.findRoom(word.slice(0, at), from);
      return { name, m: room ? room.members.get(name) || null : null, room, noRoom: !room, pathText: word.slice(0, at) };
    }
    // `@ci` or `ci` is looked up; `..@ci` is a path
    named(word, from) { return /^@?[a-z][\w-]*$/.test(word) ? this.resolve(from, word.replace(/^@/, '')) : word.includes('@') ? this.member(word, from) : { name: word, m: null }; }
    // a member, written the way you would type it from `from`: bare when the lookup reaches it, a path when it does not
    nameOf(m, from) {
      if (this.resolve(from, m.name).m === m) return '@' + m.name;
      return this.rel(m.room, from) + '@' + m.name;
    }
    land(T, here) {
      if (!T.m) return `@${T.name} -> nothing`;
      const where = T.room === here ? 'here' : this.rel(T.room, here);
      const shut = (T.m.kind === 'person' || T.m.kind === 'agent') && !this.sees(T.name, here);
      return `@${T.name} -> ${where}${shut ? ', not in this room' : ''}`;
    }
    roleOf(m) { return !m ? 'unknown' : m.kind === 'program' ? 'process' : m.kind === 'step' ? 'step' : m.kind; }
    env() { return { jobs: {}, agents: ['@scout'], people: [...this.top.members.values()].map((m) => '@' + m.name), me: '@' + ME }; }
    procs() { const out = []; for (const r of this.rooms) for (const m of r.members.values()) if (m.kind === 'program') out.push(m); return out; }

    // ── who sees a room. A room is open (whoever sees its parent sees it) or private (only the names on its list).
    // A room can only narrow: its list is always inside what its parent allows. ──
    sees(name, room, plus) {
      for (const r of this.chain(room)) {
        if (plus && plus.has(r)) continue;
        if (r === this.top ? !r.members.has(name) : r.private && !r.private.has(name)) return false;
      }
      return true;
    }
    // what `invite @name` typed in `room` changes: they join every room on its path
    inviteEffect(name, room) {
      const path = this.chain(room).reverse();
      const joins = path.filter((r) => !this.sees(name, r));
      const plus = new Set(path);
      const off = this.rooms.filter((r) => !path.includes(r));
      const also = off.filter((r) => !this.sees(name, r) && this.sees(name, r, plus));
      const closed = off.filter((r) => !this.sees(name, r, plus) && (!r.parent || path.includes(r.parent) || this.sees(name, r.parent, plus)));
      return { path, joins, also, closed };
    }
    paths(rooms) { return rooms.length > 3 ? `${rooms.length} rooms` : list(tick(rooms.map((r) => this.path(r)))); }

    // ── what a summoned program is doing, and for whom ──
    users(proc) {
      const out = [];
      for (const j of this.jobs) {
        if (j.run.status !== 'running') continue;
        for (const [step, p] of Object.entries(j.binds)) if (p === proc) out.push({ job: j, step });
      }
      return out;
    }
    busy(proc) {
      const out = [];
      for (const j of this.jobs) {
        if (j.run.status !== 'running') continue;
        for (const [step, p] of Object.entries(j.binds)) {
          if (p !== proc) continue;
          const st = j.run.steps[step];
          if (st && (st.work || st.inbox.length || j.run.pending.some((x) => x.to === step))) out.push(j.name);
        }
      }
      for (const l of this.lanes) if (l.proc === proc && !l.run.quiet()) out.push(l.forWhat);
      return uniq(out);
    }
    workedBy(name) { return this.procs().filter((p) => new RegExp(`--by\\s+@${name}\\b`).test(p.argText || '')); }
    round(job) { const s = job.run.state(); return s.round ? s.round.value : null; }
    stateOf(m) {
      if (m.kind === 'person') return '-';
      if (m.kind === 'agent') return this.workedBy(m.name).some((p) => this.busy(p).length) ? 'working' : 'idle';
      if (m.kind === 'program') return this.busy(m).length ? 'working' : 'idle';
      const st = m.job.run.steps[m.name];
      return st ? st.status : m.lane && !m.lane.run.quiet() ? 'working' : 'answered';
    }
    runState(j) { return j.run.status !== 'running' ? j.run.status : j.waits ? 'waiting' : 'running'; }

    // ── records. `who` and `ps` answer with these; a table and the right pane are two drawings of them. ──
    whoRecords(room) {
      const out = [];
      for (const x of this.chain(room)) {
        for (const m of x.members.values()) {
          if (this.resolve(room, m.name).m !== m) continue;
          if ((m.kind === 'person' || m.kind === 'agent') && !this.sees(m.name, room)) continue;
          out.push({ name: '@' + m.name, kind: m.kind, room: this.path(x), state: this.stateOf(m) });
        }
      }
      return out;
    }
    psRecords(room) {
      const out = [];
      const under = this.under(room);
      const progs = this.procs().filter((m) => under.includes(m.room) || this.resolve(room, m.name).m === m);
      for (const m of progs) out.push({ name: m.room === room ? '@' + m.name : this.path(m.room) + '@' + m.name, kind: 'program', state: this.stateOf(m), for: this.busy(m).join(',') || '-', since: clock(this.t - m.since), m });
      for (const j of this.jobs) {
        if (!under.includes(j.room)) continue;
        out.push({ name: j.room === room || j.from === room ? j.name : this.path(j.room), kind: 'run', state: this.runState(j), for: '-', since: clock(this.t - j.made), job: j });
      }
      return out;
    }
    caps(j) { return j.run.state().caps.map((c) => `${c.route.split(/\s/)[0]} ${c.used}/${c.max}`).join('  '); }
    owns(j) { return [...j.room.members.values()].filter((m) => m.kind === 'step'); }
    runDetail(j, here) {
      const rows = [['line', j.line], ['state', this.runState(j)]];
      const head = this.round(j);
      if (head) rows.push(['head', head]);
      rows.push(['owns', this.owns(j).map((m) => this.nameOf(m, here)).join(' ') || '-']);
      rows.push(['borrows', uniq(Object.values(j.binds)).map((p) => this.nameOf(p, here)).join(' ') || '-']);
      const caps = this.caps(j);
      if (caps) rows.push(['caps', caps]);
      if (j.waits && j.run.status === 'running') rows.push(['waits', `${j.waits.words}${j.waits.deadline != null ? `, ${clock(Math.max(0, j.waits.deadline - this.t))} left` : ''}`]);
      const left = j.leftover.filter((l) => !l.done);
      if (left.length) rows.push(['leftover', left.map((l) => `${this.nameOf(l.proc, here)} ${l.input}${short(l.value)}`).join('  ')]);
      if (j.run.status !== 'running' && j.endWhy) rows.push(['end', j.endWhy]);
      return rows;
    }
    procDetail(m) {
      const rows = [['line', `${m.program} ${m.version}${m.argText ? ' ' + m.argText : ''}`], ['room', this.path(m.room)], ['by', '@' + m.by], ['state', this.stateOf(m)]];
      rows.push(['for', this.busy(m).join(' ') || '-']);
      rows.push(['users', this.users(m).map((u) => u.job.name).join(' ') || '-']);
      rows.push(['last', m.last || '-']);
      return rows;
    }

    // ── output. Each entry lands in one room's feed: its one home. ──
    on(fn) { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter((x) => x !== fn); }; }
    push(room, entry) {
      entry.seq = this.log.length + 1;
      entry.room = room;
      entry.late = !this.cur; // not the answer to a line: it came on its own
      if (this.cur && entry.by == null) entry.by = this.by;
      this.log.push(entry);
      this.fresh.push(entry);
      room.feed.push(entry);
      if (room !== this.here) room.unread++;
      return entry;
    }
    out(s, more) { return this.push((more && more.room) || this.cur || this.here, { kind: 'out', html: prose(s), text: plain(s), ...more }); }
    ev(room, s, loud) { return this.push(room, { kind: 'ev', loud: !!loud, html: esc(s), text: s }); }
    notify() {
      const fresh = this.fresh;
      this.fresh = [];
      for (const fn of this.listeners.slice()) fn(fresh);
    }

    // ── the clock: one tick is one pretend minute ──
    tick(n) {
      for (let k = 0; k < (n || 1); k++) {
        this.t += 1;
        for (const j of this.jobs) if (!j.run.quiet()) j.run.tick();
        for (const l of this.lanes) if (!l.run.quiet()) l.run.tick();
        this.lanes = this.lanes.filter((l) => !l.run.quiet());
        for (const j of this.jobs) this.holeClock(j);
        for (const s of SCRIPT) if (!this.scriptDone.has(s.id) && s.when(this)) { this.scriptDone.add(s.id); this.submit(s.line, s.by, this.findRoom(s.room, this.top)); }
      }
      this.notify();
    }

    // ── open a room: `cd`, from a click or the tree's Enter. Moving prints nothing. ──
    open(room) {
      if (!room || room === this.here) return;
      this.here = room;
      room.unread = 0;
      this.did = [];
      this.notify();
    }

    // ── one line, typed by a person in a room. Every line is read the same way, whoever types it. ──
    submit(text, by, room) {
      by = by || ME;
      room = room || this.here;
      const a = this.read(text, room, by);
      if (!text.trim()) return a;
      // a line that only reads answers the person who asked; the room never hears it
      if (by !== ME && ['cd', 'who', 'ps', 'help', 'wait'].includes(a.kind)) return a;
      if (by === ME && room.history[room.history.length - 1] !== text) room.history.push(text);
      const mark = this.log.length;
      const err = a.diags.find((g) => g.severity === 'error');
      const outer = [this.cur, this.by];
      this.cur = room;
      this.by = by;
      // a message to the room you are in is its own line: it shows once, as the message
      if (!(a.mode === 'say' && !err && a.exec && a.sayRoom === room)) this.push(room, { kind: 'line', by, line: text, html: paint(text, a.spans), text: `${by === ME ? '' : '@' + by + ' '}$ ${text}` });
      if (err) this.refuse(err, text);
      else if (a.exec) a.exec();
      else this.out('Nothing to run.');
      [this.cur, this.by] = outer;
      if (by === ME) {
        this.did = this.log.slice(mark).filter((e) => e.kind !== 'line' && e.room === room && e.by === by);
        const last = this.did.filter((e) => e.try).pop();
        room.try = last ? last.try : null;
        const next = this.plan[this.planAt];
        if (next && next[1] === text.trim()) this.planAt++;
        if (this.here !== room) this.here.unread = 0;
      }
      this.notify();
      return a;
    }
    // A refusal: what failed, and the line that would work.
    refuse(g, text) {
      const fixed = g.try || (g.fix ? text.slice(0, g.fix.from) + g.fix.text + text.slice(g.fix.to) : null);
      this.out(`${g.message}${!fixed || g.message.includes('`' + fixed.trim() + '`') ? '' : ` Try: \`${fixed.trim()}\``}`, { err: true, try: fixed ? fixed.trim() : null });
    }
    // the dim line the prompt offers when it is empty: the line the last answer taught, else the task's next line
    ghost() {
      if (this.here.try) return this.here.try;
      const next = this.plan[this.planAt];
      if (!next || next[0] !== this.path(this.here)) return null;
      const m = /^(\S+) (\d+|yes|no)$/.exec(next[1]);
      if (m && this.jobAt(m[1], this.here) && !this.jobAt(m[1], this.here).waits) return null;
      return next[1];
    }

    // ── lanes: one input to a program, outside every run. Its answer comes back to whoever asked, where they asked. ──
    lane({ program, input, argText, step, value, proc, forWhat, onAnswer }) {
      const c = this.F.check(`${program}.${input}${argText ? ' ' + argText : ''} as ${step}`, this.env());
      if (!c.flow) return { ok: false, diagnostics: c.diagnostics };
      const run = this.F.run(c.flow, {}, { name: step, seed: this.seed++ });
      const r = run.send(step, input, value, { by: '@' + ME });
      if (!r.ok) return r;
      const L = { run, proc, step, input, value: r.value, forWhat, onAnswer };
      run.on((s, fresh) => { for (const ev of fresh) if (ev.kind === 'answer' && ev.mark !== 'dropped') { onAnswer(ev, L); this.notify(); } });
      this.lanes.push(L);
      return { ok: true, lane: L, value: r.value };
    }

    // ── a flow's @names: looked up from the room the run starts in, at the moment it starts ──
    bindNames(text, from) {
      const reps = [];
      const binds = {};
      const problems = [];
      const found = new Map();
      const look = (name, a, b) => {
        if (!found.has(name)) found.set(name, { T: this.resolve(from, name), at: [a, b], input: null });
        return found.get(name);
      };
      for (const m of text.matchAll(/(->|&)(\s*)@([a-z][\w-]*)\.([a-z]\w*)/g)) {
        const at = m.index + m[1].length + m[2].length;
        const x = look(m[3], at, at + 1 + m[3].length);
        if (!x.input) x.input = m[4];
        reps.push({ from: at, to: at + 1, text: '', anchor: [at, at + 1 + m[3].length], name: m[3] });
      }
      const heads = [];
      for (const m of text.matchAll(/(^|;)([ \t]*)@([a-z][\w-]*)(?=[ \t]*(\{|$))/gm)) {
        const at = m.index + m[1].length + m[2].length;
        look(m[3], at, at + 1 + m[3].length);
        heads.push({ at, name: m[3] });
      }
      for (const [name, x] of found) {
        const m = x.T.m;
        if (!m) { problems.push({ name, at: x.at, T: x.T, msg: `No \`@${name}\` here or above.` }); continue; }
        if (m.kind !== 'program') { problems.push({ name, at: x.at, T: x.T, msg: `\`@${name}\` is ${m.kind === 'agent' ? 'an agent' : 'a ' + m.kind}; a route goes to a program.` }); continue; }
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
      return { reps, binds, problems, found };
    }

    // ── holes: `???` on a route. Under the hood each is an ask to the person who started the run. ──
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
        if (!w) diags.push(D('hole-needs-within', m.index, m.index + 3, '`???` waits for you, and it needs a time limit.', { fix: { from: m.index + 3, to: m.index + 3, text: ' within 1h' } }));
        holes.push({ step, at: m.index, end: m.index + 3, within: w ? w[1].replace(/[,}]+$/, '') : null, answer: a ? a[1] : null });
        reps.push({ from: m.index, to: m.index + 3, text: `${step}.question { text: "pick where this answer goes" }`, anchor: [m.index, m.index + 3] });
      }
      return { holes, reps, diags };
    }

    // ── a run: a flow that runs in its own room, a child of the room it was started in ──
    startJob({ flow, name, from, binds, holes, line, args }) {
      const room = this.makeRoom(name, from);
      let run;
      try { run = this.F.run(flow, args || {}, { name, seed: 42 + this.jobs.length }); } catch (e) { this.rooms = this.rooms.filter((r) => r !== room); return { ok: false, message: e.message }; }
      const job = { n: this.jobs.length + 1, name, room, from, run, binds: binds || {}, holes: new Map((holes || []).map((h) => [h.step, { ...h, open: false, value: null, deadline: null, options: [], picked: null, reply: null }])), line, made: this.t, waits: null, leftover: [], endWhy: null, endNote: null, byHand: false };
      room.job = job;
      for (const [s, st] of Object.entries(run.flow.steps)) {
        if (job.binds[s] || job.holes.has(s)) continue;
        room.members.set(s, { kind: 'step', name: s, program: st.program, job, room });
      }
      this.jobs.push(job);
      this.ev(room, `@${this.by || ME} started ${line}`);
      run.on((s, fresh) => { this.fromJob(job, fresh); this.notify(); });
      return { ok: true, job };
    }
    // a step of a run, written from the run's own room
    who(job, step) {
      if (job.holes.has(step)) return '???';
      const p = job.binds[step];
      return p ? this.nameOf(p, job.room) : '@' + step;
    }
    target(job, to) {
      const [step, input] = to.split('.');
      return input ? `${this.who(job, step)} ${input}` : step;
    }
    clean(job, s) {
      let out = String(s || '');
      for (const h of job.holes.keys()) out = out.replace(new RegExp(`\\b${h}\\.(question|timeout)\\b`, 'g'), '???').replace(new RegExp(`\\b${h}\\b`, 'g'), '???');
      return out;
    }

    // A run's events print in its own room. The room that started it hears three things: started, waits, ended.
    fromJob(job, fresh) {
      const room = job.room;
      for (const ev of fresh) {
        if (ev.kind === 'answer') {
          const hole = job.holes.get(ev.step);
          if (hole) { if (ev.case === 'timeout') job.endWhy = `??? ran out of time (${hole.within})`; continue; }
          const v = short(ev.value);
          const p = job.binds[ev.step];
          const head = `${this.who(job, ev.step)} ${ev.case}${v}`;
          const toHole = ev.mark === 'routed' && (ev.to || []).map((x) => x.split('.')[0]).find((x) => job.holes.has(x));
          if (p) p.last = `${ev.case} ${this.F.fmt(ev.value)} for ${job.name}`;
          if (toHole) { this.openHole(job, job.holes.get(toHole), ev); continue; }
          if (ev.mark === 'routed') this.ev(room, `${head} -> ${(ev.to || []).map((x) => this.target(job, x)).join(' & ')}${ev.cap ? `  ${ev.case} ${ev.cap.used}/${ev.cap.max}` : ''}`);
          else if (ev.mark === 'late') this.ev(room, `${head}  not for ${job.name}: its head is ${this.round(job)}`);
          else if (ev.mark === 'dropped') {
            const h = [...job.holes.values()].find((x) => x.open && x.from === ev.step && x.answer === ev.case);
            this.ev(room, h ? `${head} again  ??? asks once` : job.run.status !== 'running' ? `${head}  ${job.name} ended: goes nowhere` : `${head}  dropped: ${this.clean(job, ev.why)}`);
          } else this.ev(room, `${head}  ${this.clean(job, ev.why)}`, true);
        } else if (ev.kind === 'end') {
          job.waits = null;
          for (const h of job.holes.values()) h.open = false;
          const picked = [...job.holes.values()].find((h) => h.picked);
          if (!job.endWhy) job.endWhy = picked && ev.end === 'done' ? `??? was ${picked.picked.label}` : this.clean(job, job.run.end ? job.run.end.why : ev.end);
          this.ev(room, `${job.name} ${ev.end}${ev.end === 'done' && !job.endNote ? '' : `: ${job.endNote || job.endWhy}`}`, true);
          if (!job.byHand) this.out(`[${job.n}] ${ev.end} \`${this.rel(room, job.from)}\`${job.endNote ? `: \`${job.endNote}\`` : ev.end === 'stopped' ? `: ${job.endWhy}` : ''}`, { room: job.from, state: ev.end });
        } else if ((ev.kind === 'send' || ev.kind === 'reply') && this.cur === room) continue;
        else if (ev.kind === 'send') this.ev(room, `${ev.by || '@' + ME} sent ${this.who(job, ev.step)} ${ev.input}${short(ev.value)}`);
        else if (ev.kind === 'reply' && !job.holes.has(ev.step)) this.ev(room, `${ev.by} answered ${this.who(job, ev.step)} ${ev.answer}`);
        else if (ev.kind === 'fact' || ev.kind === 'inject' || ev.kind === 'declaration' || ev.kind === 'restart' || (ev.kind === 'arrive' && ev.mark === 'dropped')) this.ev(room, this.clean(job, ev.says));
      }
      // an ask to you that is not a hole: `merge it?`
      const asks = job.run.status === 'running' ? job.run.state().steps.find((s) => s.status === 'waiting' && s.waitingFor === '@' + ME && !job.holes.has(s.name)) : null;
      if (asks && !(job.waits && job.waits.step === asks.name)) this.openAsk(job, asks);
      if (!asks && job.waits && job.waits.kind === 'ask') job.waits = null;
    }
    openAsk(job, st) {
      const name = this.rel(job.room, job.from);
      const ends = (ans) => { const rt = job.run.flow.routes.find((r) => r.from === st.name && r.answer === ans); return rt ? rt.text.split('->').slice(1).join('->').trim() : ''; };
      job.waits = { kind: 'ask', step: st.name, words: `@${st.name} ${st.question}`, deadline: null, answers: ['yes', 'no'] };
      this.ev(job.room, `@${st.name} waits for @${ME}: ${st.question}`, true);
      this.push(job.from, { kind: 'ask', job, head: `[${job.n}] \`${name}\``, what: esc(st.question), opts: ['yes', 'no'].map((a) => [`${name} ${a}`, `-> ${ends(a)}`, '']), sr: `${name} waits for you: ${st.question} Answer ${name} yes or ${name} no`, text: `[${job.n}] ${name} waits for you: ${st.question}\n${['yes', 'no'].map((a) => `  ${`${name} ${a}`.padEnd(name.length + 4)}  -> ${ends(a)}`).join('\n')}` });
    }

    // How an option ranks. A saved script is the evidence for what usually comes next: land sends `pushed` to
    // review, and review's answer to ci. Fitting the type alone ranks last.
    precedent() {
      if (this._prec) return this._prec;
      const edges = [];
      const c = this.F.check(LAND_OWNED, this.env());
      if (c.flow) for (const r of c.flow.routes) for (const s of r.sends) if (c.flow.steps[s.to]) edges.push({ script: 'land', from: c.flow.steps[r.from].program, answer: r.answer, to: c.flow.steps[s.to].program, input: s.input });
      this._prec = edges;
      return edges;
    }
    after(program, answer, to, input) {
      let front = this.precedent().filter((e) => e.from === program && e.answer === answer).map((e) => ({ e, via: null }));
      const seen = new Set();
      for (let d = 1; front.length && d < 6; d++) {
        const hit = front.find((x) => x.e.to === to && x.e.input === input);
        if (hit) return { d, via: hit.via, script: hit.e.script };
        const next = [];
        for (const x of front) { if (seen.has(x.e.to)) continue; seen.add(x.e.to); for (const e of this.precedent()) if (e.from === x.e.to && e.to !== program) next.push({ e, via: x.e.to }); }
        front = next;
      }
      return null;
    }
    fitsProbe(job, hole, program, input, argText) {
      const S = job.run.flow.steps[hole.from];
      const a = Object.entries(S.args).map(([k, x]) => ` --${k} ${'value' in x ? x.value : 1}`).join('');
      const text = `${S.program}${a} as x0 { ${hole.answer} -> x1.${input} }\n${program}.${input}${argText ? ' ' + argText : ''} as x1`;
      return !this.F.check(text, this.env()).diagnostics.some((d) => d.code === 'route-does-not-fit');
    }
    holeOptions(job, hole) {
      const F = this.F;
      const from = job.run.flow.steps[hole.from].program;
      const opts = [];
      const reached = [];
      for (const r of this.chain(job.room)) for (const m of r.members.values()) if (m.kind === 'program' && this.resolve(job.room, m.name).m === m) reached.push(m);
      for (const m of reached) {
        const d = F.describe(m.program);
        for (const [inp, x] of Object.entries(d.inputs)) if (!x.sentBy && this.fitsProbe(job, hole, m.program, inp, m.argText)) opts.push({ kind: 'borrow', proc: m, program: m.program, input: inp, label: `@${m.name}.${inp}` });
      }
      for (const p of F.programs()) {
        if (p.script || p.name === 'ask' || p.host === 'acp') continue;
        const flags = Object.entries(p.args).map(([k, t]) => `--${k} ${t === 'person' ? '@scout' : t === 'integer' || t === 'number' ? '1' : 'x'}`).join(' ');
        for (const [inp, x] of Object.entries(p.inputs)) if (!x.sentBy && this.fitsProbe(job, hole, p.name, inp, flags)) opts.push({ kind: 'new', program: p.name, input: inp, argText: flags, label: `${p.name}.${inp}${flags ? ' ' + flags : ''}` });
      }
      for (const o of opts) {
        o.after = this.after(from, hole.answer, o.program, o.input);
        const why = !o.after ? `fits, but no script sends ${hole.answer} there` : o.after.d === 1 ? `${o.after.script} runs it next` : `${o.after.script} runs it after ${o.after.via}`;
        o.note = `${o.kind === 'borrow' ? 'borrowed' : 'new'}; ${why}`;
      }
      const key = (o) => [o.after ? 0 : 1, o.kind === 'borrow' ? 0 : 1, o.after ? o.after.d : 9];
      opts.sort((a, b) => { const x = key(a); const y = key(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || a.label.localeCompare(b.label); });
      opts.push({ kind: 'end', end: 'done', label: 'done', note: `ends ${job.name}` });
      opts.push({ kind: 'end', end: 'stopped', label: 'stopped', note: `ends ${job.name}` });
      const beside = this.procs().filter((m) => !reached.includes(m) && !this.chain(job.room).includes(m.room) && Object.entries(F.describe(m.program).inputs).some(([inp, x]) => !x.sentBy && this.fitsProbe(job, hole, m.program, inp, m.argText)));
      return { opts, beside };
    }
    openHole(job, hole, ev) {
      const v = short(ev.value);
      if (hole.open) {
        hole.value = ev.value;
        this.ev(job.room, `${this.who(job, ev.step)} ${ev.case}${v} again  ??? asks once and keeps the newest`);
        return;
      }
      hole.open = true;
      hole.from = ev.step;
      hole.answer = ev.case;
      hole.value = ev.value;
      hole.deadline = this.t + (dur(hole.within) || 60);
      const { opts, beside } = this.holeOptions(job, hole);
      hole.options = opts;
      const name = this.rel(job.room, job.from);
      const what = `${name}@${ev.step} ${ev.case}${v} -> ???`;
      job.waits = { kind: 'hole', step: hole.step, hole, words: `@${ev.step} ${ev.case}${v} -> ???`, deadline: hole.deadline };
      this.ev(job.room, `@${ev.step} ${ev.case}${v} -> ???  waits for @${ME}, ${hole.within}`, true);
      const not = beside.length ? `Not offered: ${list(tick(beside.map((m) => this.path(m.room) + '@' + m.name)))}, not above \`${name}\`.` : '';
      this.push(job.from, { kind: 'ask', job, head: `[${job.n}] \`${name}\``, what: `<code>${esc(what)}</code>`, within: hole.within, opts: opts.map((o, i) => [`${name} ${i + 1}`, o.label, o.note]), not, sr: `${name} waits for you: ${what}. ${opts.length} answers: ${opts.map((o, i) => `${name} ${i + 1}, ${o.label}`).join('; ')}`, text: `[${job.n}] ${name} waits for you: ${what}  within ${hole.within}\n${opts.map((o, i) => `  ${name} ${i + 1}  ${o.label.padEnd(26)}${o.note}`).join('\n')}${not ? '\n  ' + plain(not) : ''}` });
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
      const o = hole.options[k - 1];
      const name = this.rel(job.room, job.from);
      hole.open = false;
      hole.picked = o;
      hole.deadline = null;
      job.waits = null;
      this.ev(job.room, `@${this.by} filled ??? with ${o.label}`);
      if (o.kind === 'end') {
        hole.reply = o.end === 'done' ? 'yes' : 'no';
        this.out(`filled \`???\` with \`${o.end}\``);
        this.holeClock(job);
        return;
      }
      let step = o.kind === 'borrow' ? o.proc.name : o.program[0];
      while (o.kind === 'new' && (job.run.flow.steps[step] || job.room.members.has(step))) step += '2';
      const after = (ev) => {
        const who = o.kind === 'borrow' ? this.nameOf(o.proc, job.room) : '@' + step;
        this.ev(job.room, `${who} ${ev.case}${short(ev.value)} -> @${ME}`);
        if (o.kind === 'borrow') o.proc.last = `${ev.case} ${this.F.fmt(ev.value)} for ${job.name}`;
        job.endNote = `${o.kind === 'borrow' ? this.nameOf(o.proc, job.from) : name + '@' + step} ${ev.case}${short(ev.value)}`;
        hole.reply = 'yes';
      };
      const r = this.lane({ program: o.program, input: o.input, argText: o.kind === 'borrow' ? o.proc.argText : o.argText, step, value: hole.value, proc: o.kind === 'borrow' ? o.proc : null, forWhat: job.name, onAnswer: after });
      if (!r.ok) { this.out(`Could not start it: ${r.diagnostics.map((d) => d.message).join('; ')}`, { err: true }); return; }
      if (o.kind === 'new') {
        job.room.members.set(step, { kind: 'step', name: step, program: o.program, job, room: job.room, lane: r.lane });
        this.out(`filled \`???\` with \`${o.label}\`, started \`${name}@${step}\``);
      } else this.out(`filled \`???\` with \`${o.label}\``);
    }
    answerAsk(job, ans) {
      const step = job.waits.step;
      const r = job.run.reply(step, ans, { as: '@' + this.by });
      if (!r.ok) { this.out(r.diagnostics.map((g) => g.message).join('; '), { err: true }); return; }
      this.out(`answered \`${job.room === this.cur ? '' : this.rel(job.room, this.cur)}@${step}\` ${ans}`);
    }

    // stop a run: it ends its own steps. What a borrowed program is still doing for it keeps going: leftover work.
    stopJob(job) {
      const left = [];
      for (const [step, proc] of Object.entries(job.binds)) {
        const st = job.run.steps[step];
        const items = [];
        if (st.work && st.lastInput) items.push(st.lastInput);
        for (const m of st.inbox) items.push(m);
        for (const p of job.run.pending) if (p.to === step) items.push(p);
        for (const m of items) left.push({ proc, input: m.input, value: m.value });
      }
      job.byHand = true;
      job.endWhy = `stopped by @${this.by}`;
      const r = job.run.stop(`stopped by @${this.by}`);
      if (!r.ok) { this.out(r.diagnostics[0].message, { err: true }); return; }
      for (const l of left) {
        job.leftover.push(l);
        this.lane({ program: l.proc.program, input: l.input, argText: l.proc.argText, step: l.proc.name, value: l.value, proc: l.proc, forWhat: job.name, onAnswer: (ev) => {
          l.done = true;
          l.proc.last = `${ev.case} ${this.F.fmt(ev.value)} for ${job.name}, after it ended`;
          this.ev(job.room, `${this.nameOf(l.proc, job.room)} ${ev.case}${short(ev.value)}  ${job.name} ended: goes nowhere`);
        } });
      }
      this.out(`[${job.n}] stopped \`${this.rel(job.room, this.cur)}\`${left.length ? `. Left over: ${left.map((l) => `\`${this.nameOf(l.proc, this.cur)} ${l.input}${short(l.value)}\``).join(', ')}` : ''}`, { state: 'stopped' });
    }

    // ── reading a line. The fabsh rule: a plain line is a program line; a leading @name or #room makes it a message. ──
    read(text, here, by) {
      here = here || this.here;
      by = by || ME;
      const W = words(text);
      if (!W.length) return this.res('empty');
      const w0 = W[0].text;
      const one = !text.includes('\n');
      if (one && w0.startsWith('#')) return w0.includes('@') ? this.readTo(text, W, here, by, this.member(w0, here)) : this.readPost(text, W, here, by);
      if (one && w0.startsWith('@')) return this.readTo(text, W, here, by, this.resolve(here, w0.slice(1)));
      if (one && /^[\w.#-]+@[a-z][\w-]*$/.test(w0)) return this.readTo(text, W, here, by, this.member(w0, here));
      if (one && WORDS[w0]) { const r = this[WORDS[w0][0]](text, W, here, by); r.usage = WORDS[w0][1]; return r; }
      if (one && W.length === 2 && /^(\d+|yes|no)$/.test(W[1].text) && this.jobAt(w0, here)) return this.readAnswer(text, W, here, by, this.jobAt(w0, here));
      if (one && W.length === 2 && /^(\d+|yes|no)$/.test(W[1].text) && /^[\w.#-]+$/.test(w0) && !this.F.describe(w0)) {
        const r = this.res('answer');
        r.spans.push(sp(W[0], 'unknown'));
        const waiting = this.jobs.filter((j) => j.from === here && j.waits && j.run.status === 'running').map((j) => j.name);
        r.diags.push(D('unknown-run', W[0].from, W[0].to, `No run \`${w0}\` here.${waiting.length ? ` Waiting for you here: ${list(tick(waiting))}.` : ''}`));
        return r;
      }
      const dotted = one && /^([a-z][\w-]*)\.([a-z]\w*)/.exec(w0);
      if (dotted && this.jobAt(dotted[1], here)) {
        const r = this.res('flow');
        r.spans.push(sp(W[0], 'unknown'));
        const fixed = `${dotted[1]}@${dotted[2]}${text.slice(dotted[0].length).replace(/^\./, ' ')}`;
        r.diags.push(D('dotted', W[0].from, W[0].to, `A run's step is a member of its room: \`${fixed}\``, { try: fixed }));
        return r;
      }
      return this.readFlow(text, here, by);
    }
    res(kind, more) { return { kind, mode: 'run', spans: [], diags: [], lands: [], usage: '', exec: null, ...more }; }
    extra(W, k, r, why) { for (const w of W.slice(k)) { r.spans.push(sp(w, 'unknown')); r.diags.push(D('syntax', w.from, w.to, why)); } }

    // `#bug-9 anything`: a message posted in that room
    readPost(text, W, here, by) {
      const room = this.findRoom(W[0].text, here);
      const r = this.res('say', { mode: 'say' });
      if (!room) {
        r.spans.push(sp(W[0], 'unknown'));
        r.diags.push(D('unknown-room', W[0].from, W[0].to, `No room \`${W[0].text}\`.`));
        return r;
      }
      r.spans.push(sp(W[0], 'room'));
      const job = room.job;
      // a run that waits for you takes its answer as a message to its room: `j1 1` is short for `#bug-9#j1 1`
      if (job && job.waits && W.length === 2 && /^(\d+|yes|no)$/.test(W[1].text)) return this.readAnswer(text, W, here, by, job);
      return this.readSay(text, W, here, by, room, 1, r, null);
    }
    readSay(text, W, here, by, room, skip, r, to) {
      r.mode = 'say';
      r.kind = 'say';
      r.sayRoom = room;
      const bodyFrom = skip ? (W[1] ? W[1].from : text.length) : 0;
      const body = text.slice(bodyFrom).trim();
      const spans = [];
      const found = [];
      for (const w of W.slice(skip)) {
        const m = /^@([a-z][\w-]*)/.exec(w.text);
        if (!m) { spans.push(sp(w, 'text')); continue; }
        const T = this.resolve(room, m[1]);
        spans.push({ from: w.from, to: w.from + m[0].length, text: m[0], role: this.roleOf(T.m) });
        found.push(T);
      }
      r.spans.push(...spans.filter((s) => !r.spans.some((x) => x.from === s.from)));
      r.lands.push(...found.filter((T) => !r.lands.some((x) => x.name === T.name)));
      if (!body || (to && W.length < 2)) { r.diags.push(D('missing-message', W[0].to, W[0].to, 'A message needs words after the name.')); return r; }
      r.exec = () => {
        this.push(room, { kind: 'say', by, html: paint(text.slice(bodyFrom), spans.map((s) => ({ ...s, from: s.from - bodyFrom, to: s.to - bodyFrom }))), text: `@${by}  ${body}` });
        if (room !== here) this.out(`posted in \`${this.rel(room, here)}\``);
        // reaching a name is not access: a person named here who is not in the room gets an invite offered
        const out = found.find((T) => T.m && (T.m.kind === 'person' || T.m.kind === 'agent') && !this.sees(T.name, room));
        if (!out) return;
        const e = this.inviteEffect(out.name, room);
        const line = room === here ? `invite @${out.name}` : `cd ${this.rel(room, here)}`;
        this.out(`\`@${out.name}\` is not in ${room === here ? 'this room' : '`' + this.path(room) + '`'}, so they will not see this. To let them in${room === here ? '' : `, \`${line}\` and then`}: \`invite @${out.name}\`\nThey join ${this.paths(e.joins)}${e.also.length ? `, also see ${this.paths(e.also)}` : ''}${e.closed.length ? `, and still do not see ${this.paths(e.closed)}` : ''}.`, { try: line, room: here });
      };
      return r;
    }

    // `@ci check --head x`, `t7@b fix`, `@alex look?`: a line that starts with a member is a message to it. A program
    // takes it as an input, a person or agent reads it in this room.
    readTo(text, W, here, by, T) {
      const F = this.F;
      const r = this.res('to');
      const w0 = W[0];
      const m = T.m;
      r.spans.push(sp(w0, this.roleOf(m)));
      if (T.lookedUp) r.lands.push(T);
      if (!m) {
        for (const w of W.slice(1)) r.spans.push(sp(w, 'text'));
        const rest = text.slice(w0.to);
        if (T.noRoom) r.diags.push(D('unknown-room', w0.from, w0.to, `No room \`${T.pathText}\`.`));
        else if (!T.lookedUp) r.diags.push(D('unknown-name', w0.from, w0.to, `No \`@${T.name}\` in \`${this.path(T.room)}\`.`));
        else r.diags.push(this.missing(T, here, w0, (name) => name + rest));
        return r;
      }
      if (m.kind === 'person' || m.kind === 'agent') return this.readSay(text, W, here, by, here, 0, r, m);
      const me = T.lookedUp ? '@' + m.name : w0.text;
      const inTok = W[1];
      if (m.kind === 'program' && (!inTok || inTok.text === 'status')) {
        if (inTok) r.spans.push(sp(inTok, 'input'));
        this.extra(W, 2, r, '`status` takes nothing after it.');
        r.exec = () => this.kv(this.procDetail(m));
        return r;
      }
      const d = F.describe(m.program);
      if (m.kind === 'step' && m.program === 'ask') {
        const job = m.job;
        if (inTok) r.spans.push(sp(inTok, /^(yes|no)$/.test(inTok.text) ? 'answer' : 'unknown'));
        this.extra(W, 2, r, 'An answer is one word.');
        if (!inTok || !/^(yes|no)$/.test(inTok.text)) r.diags.push(D('bad-answer', w0.from, w0.to, `Answer yes or no: \`${me} yes\``, { try: `${me} yes` }));
        else if (!job.waits || job.waits.step !== m.name) r.diags.push(D('not-waiting', w0.from, w0.to, `\`${me}\` is not waiting for an answer.`));
        else r.exec = () => this.answerAsk(job, inTok.text);
        return r;
      }
      const inp = inTok && d.inputs[inTok.text];
      const ins = Object.keys(d.inputs).filter((k) => !d.inputs[k].sentBy);
      if (!inp || inp.sentBy) {
        if (inTok) r.spans.push(sp(inTok, 'unknown'));
        for (const w of W.slice(2)) r.spans.push(sp(w, 'text'));
        const usage = ins.map((k) => `${k}${fieldsOf(d.inputs[k].type).map((f) => ` --${f} value`).join('')}`);
        const sentence = W.length >= 3 && !/(^|\s)--/.test(text);
        const said = `${this.path(here)} ${text.trim()}`;
        r.diags.push(D('unknown-input', w0.from, w0.to, sentence ? `\`${me}\` is a program: it takes ${list(tick(ins))}. To say this to the room: \`${said}\`` : `\`${me}\` takes \`${usage[0] || 'nothing'}\`${m.kind === 'program' ? ' or `status`' : ''}.`, { try: sentence ? said : `${me} ${usage[0] || ''}`.trim().replace(/ value$/, ' ') }));
        return r;
      }
      r.spans.push(sp(inTok, 'input'));
      const fields = fieldsOf(inp.type);
      const value = {};
      for (let k = 2; k < W.length; k++) {
        const w = W[k];
        if (w.text.startsWith('--') && fields.includes(w.text.slice(2)) && W[k + 1]) { r.spans.push(sp(w, 'flag')); r.spans.push(sp(W[k + 1], 'value')); value[w.text.slice(2)] = W[k + 1].text.replace(/^"|"$/g, ''); k++; continue; }
        r.spans.push(sp(w, 'unknown'));
        r.diags.push(D('unknown-field', w.from, w.to, `\`${inTok.text}\` takes ${list(tick(fields.map((f) => `--${f} value`)))}.`));
      }
      if (r.diags.length) return r;
      if (m.kind === 'step') {
        const job = m.job;
        r.exec = () => { const x = job.run.send(m.name, inTok.text, value, { by: '@' + by }); if (!x.ok) this.out(x.diagnostics.map((g) => g.message).join('; '), { err: true }); else this.out(`sent \`${me} ${inTok.text}${short(x.value)}\``); };
        return r;
      }
      const users = this.users(m);
      if (!value.head && fields.includes('head')) {
        const withHead = users.filter((u) => this.round(u.job));
        if (withHead.length === 1) value.head = this.round(withHead[0].job);
        else { r.diags.push(D('missing-field', inTok.from, inTok.to, `\`${inTok.text}\` needs a head: \`${text.trim()} --head \``, { try: `${text.trim()} --head ` })); return r; }
      }
      const into = users.filter((u) => value.head && this.round(u.job) === value.head);
      const notFor = users.filter((u) => !into.includes(u));
      r.exec = () => {
        // the head is the run's own: the answer is the run's, and prints in its room
        for (const u of into) {
          const x = u.job.run.send(u.step, inTok.text, value, { by: '@' + by });
          if (x.ok) this.out(`sent \`${me} ${inTok.text}${short(x.value)}\` for \`${this.rel(u.job.room, here)}\``);
          else this.out(x.diagnostics.map((g) => g.message).join('; '), { err: true });
        }
        if (into.length) return;
        const x = this.lane({ program: m.program, input: inTok.text, argText: m.argText, step: m.name, value, proc: m, forWhat: '@' + by, onAnswer: (ev) => {
          m.last = `${ev.case} ${F.fmt(ev.value)} for @${by}`;
          this.out(`\`${this.nameOf(m, here)} ${ev.case}${short(ev.value)}\`${by === ME ? '' : ` for \`@${by}\``}${notFor.length ? `, not for ${list(tick(notFor.map((u) => this.rel(u.job.room, here))))}` : ''}`, { room: here });
        } });
        if (!x.ok) { this.out(x.diagnostics.map((g) => g.message).join('; '), { err: true }); return; }
        this.out(`sent \`${me} ${inTok.text}${short(x.value)}\``);
      };
      return r;
    }

    // the refusal for a name the lookup does not reach: what failed, and the line that would work
    missing(T, here, w, line) {
      const names = (T.elsewhere || []).map((x) => this.rel(x.room, here) + '@' + x.name);
      if (names.length) return D('reaches-nothing', w.from, w.to, `No \`@${T.name}\` here or above. ${names.length === 1 ? 'There is' : 'There are'} ${list(tick(names))}: \`${line(names[0])}\``, { try: line(names[0]) });
      const d = this.F.describe(T.name);
      if (d && !d.script) return D('reaches-nothing', w.from, w.to, `No \`@${T.name}\` here or above. Start one: \`summon ${T.name}\``, { try: `summon ${T.name}` });
      return D('reaches-nothing', w.from, w.to, `No \`@${T.name}\` here or above. \`who\` lists the names you reach.`);
    }

    // `j1 1`, `t7 yes`: answer the run's open question. Short for a message to the run's room.
    readAnswer(text, W, here, by, job) {
      const r = this.res('answer');
      const name = W[0].text;
      r.spans.push(sp(W[0], W[0].text.startsWith('#') ? 'room' : 'job'));
      const q = job.waits;
      const a = W[1].text;
      if (!q || job.run.status !== 'running') {
        r.spans.push(sp(W[1], 'unknown'));
        r.diags.push(D('not-waiting', W[1].from, W[1].to, `\`${name}\` is not waiting for you${job.run.status === 'running' ? ' yet' : `: it ${job.run.status === 'done' ? 'is done' : 'stopped'}`}. \`ps ${name}\` shows where it is.`));
        return r;
      }
      if (q.kind === 'hole') {
        const o = /^\d+$/.test(a) ? q.hole.options[Number(a) - 1] : null;
        r.spans.push(sp(W[1], o ? 'value' : 'unknown'));
        if (!o) r.diags.push(D('no-option', W[1].from, W[1].to, `Pick 1 to ${q.hole.options.length}: \`${name} 1\``, { try: `${name} 1` }));
        else r.exec = () => this.pick(job, q.hole, Number(a));
        return r;
      }
      const ok = /^(yes|no)$/.test(a);
      r.spans.push(sp(W[1], ok ? 'answer' : 'unknown'));
      if (!ok) r.diags.push(D('bad-answer', W[1].from, W[1].to, `Answer yes or no: \`${name} yes\``, { try: `${name} yes` }));
      else r.exec = () => this.answerAsk(job, a);
      return r;
    }

    readCd(text, W, here) {
      const r = this.res('cd');
      r.spans.push(sp(W[0], 'verb'));
      const a = W[1];
      const room = !a ? this.top : this.findRoom(a.text, here);
      if (a) r.spans.push(sp(a, room ? 'room' : 'unknown'));
      this.extra(W, 2, r, '`cd` takes one room.');
      if (!room) {
        const kids = this.children(here).map((x) => x.name);
        const guess = near(a.text.replace(/^#/, ''), a.text.startsWith('#') ? this.children(this.top).map((x) => x.name) : kids);
        r.diags.push(D('unknown-room', a.from, a.to, a.text === '..' ? '`#` is the top room.' : `No room \`${a.text}\`${a.text.startsWith('#') ? '' : ' here'}.${guess ? '' : kids.length ? ` Rooms here: ${list(tick(kids))}.` : ''}`, guess ? { try: `cd ${a.text.startsWith('#') ? '#' : ''}${guess}` } : {}));
        return r;
      }
      r.exec = () => { this.here = room; room.unread = 0; };
      return r;
    }

    readWho(text, W, here) {
      const r = this.res('who');
      r.spans.push(sp(W[0], 'verb'));
      this.extra(W, 1, r, text.includes('|') ? '`who` hands on records of name, kind, room and state. No program here takes them yet.' : '`who` takes nothing: it lists the room you are in.');
      r.exec = () => this.table('who', ['name', 'kind', 'room', 'state'], this.whoRecords(here));
      return r;
    }
    readPs(text, W, here) {
      const r = this.res('ps');
      r.spans.push(sp(W[0], 'verb'));
      const a = W[1];
      if (!a) { r.exec = () => this.table('ps', ['name', 'kind', 'state', 'for', 'since'], this.psRecords(here)); return r; }
      const pipe = '`ps` hands on records of name, kind, state, for and since. No program here takes them yet.';
      if (a.text === '|') { this.extra(W, 1, r, pipe); return r; }
      this.extra(W, 2, r, text.includes('|') ? pipe : '`ps` takes one name.');
      const job = this.jobAt(a.text, here);
      if (job) { r.spans.push(sp(a, 'job')); r.exec = () => this.kv(this.runDetail(job, here)); return r; }
      const T = this.named(a.text, here);
      if (T.lookedUp) r.lands.push(T);
      r.spans.push(sp(a, T.m && T.m.kind === 'program' ? 'process' : 'unknown'));
      if (T.m && T.m.kind === 'program') { r.exec = () => this.kv(this.procDetail(T.m)); return r; }
      const runs = this.jobs.filter((j) => j.from === here).map((j) => j.name);
      if (T.m) r.diags.push(D('unknown-name', a.from, a.to, `\`${a.text}\` is ${T.m.kind === 'agent' ? 'an agent' : 'a ' + T.m.kind}; \`ps\` takes a run or a program. \`who\` lists members.`, { try: 'who' }));
      else if (T.lookedUp && (a.text.startsWith('@') || (T.elsewhere || []).length)) r.diags.push(this.missing(T, here, a, (name) => `ps ${name}`));
      else r.diags.push(D('unknown-name', a.from, a.to, `No run or program \`${a.text}\` here${runs.length ? `. Runs here: ${list(tick(runs))}` : ''}.`, runs.length === 1 ? { try: `ps ${runs[0]}` } : {}));
      return r;
    }
    table(name, cols, records) {
      const w = cols.map((c) => Math.max(c.length, ...records.map((x) => String(x[c]).length)));
      const row = (cells) => cells.map((c, i) => String(c).padEnd(w[i])).join('  ').trimEnd();
      this.push(this.cur, { kind: 'table', name, cols, records, text: [row(cols.map((c) => c.toUpperCase())), ...records.map((x) => row(cols.map((c) => x[c])))].join('\n'), sr: `${name}: ${records.length} ${records.length === 1 ? 'record' : 'records'}. ${records.map((x) => `${x.name} ${x.kind} ${x.state}`).join(', ')}` });
    }
    kv(rows) {
      const w = Math.max(...rows.map((x) => x[0].length));
      this.push(this.cur, { kind: 'kv', rows, text: rows.map(([k, v]) => `${k.padEnd(w)}  ${v}`).join('\n') });
    }

    readSummon(text, W, here, by) {
      const F = this.F;
      const r = this.res('summon');
      const progs = () => F.programs().filter((p) => !p.script && p.name !== 'ask' && p.host !== 'acp').map((p) => p.name);
      r.spans.push(sp(W[0], 'verb'));
      const prog = W[1];
      if (!prog) { r.diags.push(D('missing-program', W[0].to, W[0].to, `Summon a program: ${list(tick(progs()))}.`)); return r; }
      const iAs = W.findIndex((w, i) => i > 1 && w.text === 'as');
      const iIn = W.findIndex((w, i) => i > 1 && w.text === 'in');
      const ends = [iAs, iIn].filter((i) => i > 0);
      const flagEnd = ends.length ? Math.min(...ends) : W.length;
      const probeTo = flagEnd < W.length ? W[flagEnd - 1].to : text.length;
      const d = F.describe(prog.text);
      let ok = true;
      if (!d || d.script || d.name === 'ask' || d.host === 'acp') {
        ok = false;
        r.spans.push(sp(prog, 'unknown'));
        const guess = near(prog.text, progs());
        r.diags.push(D('unknown-program', prog.from, prog.to, d && d.script ? `\`${prog.text}\` is a script: it runs as a line, \`${prog.text} --ticket 7 as t7\`.` : `No program \`${prog.text}\`. Programs: ${list(tick(progs()))}.`, guess ? { try: text.slice(0, prog.from) + guess + text.slice(prog.to) } : {}));
      } else {
        const probe = text.slice(prog.from, probeTo);
        const c = F.check(probe, this.env());
        for (const s of F.roles(probe, this.env())) r.spans.push({ ...s, from: s.from + prog.from, to: s.to + prog.from });
        for (const g of c.diagnostics) {
          if (g.severity !== 'error') continue;
          r.diags.push({ ...g, from: g.from + prog.from, to: g.to + prog.from, fix: g.fix ? { ...g.fix, from: g.fix.from + prog.from, to: g.fix.to + prog.from } : undefined });
          ok = false;
        }
      }
      let name = prog.text;
      let room = here;
      let k = flagEnd;
      while (k < W.length) {
        const w = W[k];
        const n = W[k + 1];
        if (w.text === 'as') {
          r.spans.push(sp(w, 'keyword'));
          if (!n || !NAME.test(n.text)) { if (n) r.spans.push(sp(n, 'unknown')); r.diags.push(D('bad-name', w.from, n ? n.to : w.to, 'After `as` comes a name: lower case letters, digits and dashes.')); ok = false; } else { name = n.text; r.spans.push(sp(n, 'new-name')); }
        } else if (w.text === 'in') {
          r.spans.push(sp(w, 'keyword'));
          const rm = n ? this.findRoom(n.text, here) : null;
          if (n) r.spans.push(sp(n, rm ? 'room' : 'unknown'));
          if (!rm) { r.diags.push(D('unknown-room', w.from, n ? n.to : w.to, n ? `No room \`${n.text}\` here.` : 'After `in` comes a room.')); ok = false; } else room = rm;
        } else { this.extra(W, k, r, 'After the program and its flags come `as name` and `in room`.'); ok = false; break; }
        k += 2;
      }
      if (!d || !ok) return r;
      const local = room.members.get(name);
      if (local) { r.diags.push(D('name-taken', prog.from, prog.to, `\`@${name}\` is already ${room === here ? 'here' : 'there'}: \`${text.replace(/\s+as\s+\S+/, '').trim()} as ${name}2\``, { try: `${text.replace(/\s+as\s+\S+/, '').trim()} as ${name}2` })); return r; }
      const up = this.resolve(room, name);
      if (up.m && up.m.kind !== 'program') { r.diags.push(D('name-taken', prog.from, prog.to, `\`@${name}\` is ${up.m.kind === 'agent' ? 'an agent' : 'a ' + up.m.kind}, and a program by that name would hide them. Name it: \`${text.replace(/\s+as\s+\S+/, '').trim()} as ${name}2\``, { try: `${text.replace(/\s+as\s+\S+/, '').trim()} as ${name}2` })); return r; }
      r.lands.push({ name, m: { kind: 'program' }, room, lookedUp: true, after: true, front: up.m });
      const argText = text.slice(prog.to, probeTo).trim();
      r.exec = () => {
        const m = { kind: 'program', name, program: d.name, version: d.version, argText, room, by, since: this.t, last: null };
        room.members.set(name, m);
        this.out(`summoned \`${room === here ? '@' + name : this.rel(room, here) + '@' + name}\``);
      };
      return r;
    }

    readDismiss(text, W, here) {
      const r = this.res('dismiss');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      if (!n) { r.diags.push(D('missing-name', W[0].to, W[0].to, 'Dismiss a program: `dismiss ci`')); return r; }
      this.extra(W, 2, r, '`dismiss` takes one name.');
      const T = this.named(n.text, here);
      const m = T.m;
      if (T.lookedUp) r.lands.push(T);
      r.spans.push(sp(n, this.roleOf(m)));
      const bare = n.text.replace(/^@/, '');
      if (!m) { r.diags.push(T.lookedUp ? this.missing(T, here, n, (name) => `dismiss ${name}`) : D('unknown-name', n.from, n.to, `No \`${n.text}\`.`)); return r; }
      if (m.kind === 'step') { const run = this.rel(m.job.room, here); r.diags.push(D('is-step', n.from, n.to, `\`@${m.name}\` is a step of \`${m.job.name}\`. It ends with its run: \`stop ${run}\``, { try: `stop ${run}` })); return r; }
      if (m.kind !== 'program') { r.diags.push(D('not-summoned', n.from, n.to, `\`@${m.name}\` is ${m.kind === 'agent' ? 'an agent' : 'a person'}; \`dismiss\` ends a program.`)); return r; }
      const u = this.users(m);
      if (u.length) {
        const run = this.rel(u[0].job.room, here);
        r.diags.push(D('still-borrowed', n.from, n.to, `${bare} stays: ${list(u.map((x) => x.job.name))} ${u.length === 1 ? 'borrows' : 'borrow'} it. Stop ${u[0].job.name} first: \`stop ${run}\``, { try: `stop ${run}` }));
        return r;
      }
      r.exec = () => { m.room.members.delete(m.name); this.out(`dismissed \`${T.lookedUp ? '@' + m.name : n.text}\``); };
      return r;
    }

    // ── rooms: make one, narrow who sees one, let someone in ──
    readRoom(text, W, here) {
      const r = this.res('room');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      const flag = W[2];
      if (!n || !NAME.test(n.text)) { if (n) r.spans.push(sp(n, 'unknown')); r.diags.push(D('missing-room', n ? n.from : W[0].to, n ? n.to : W[0].to, `A room name is lower case letters, digits and dashes: \`room ${n ? n.text.replace(/^#/, '').toLowerCase().replace(/[^a-z0-9-]/g, '') || 'docs' : 'docs'}\``)); return r; }
      const taken = this.children(here).find((x) => x.name === n.text);
      r.spans.push(sp(n, taken ? 'unknown' : 'new-name'));
      if (flag) r.spans.push(sp(flag, flag.text === '--private' ? 'flag' : 'unknown'));
      if (flag && flag.text !== '--private') r.diags.push(D('unknown-flag', flag.from, flag.to, '`room` takes one flag: `--private`.'));
      this.extra(W, 3, r, '`room` takes a name and `--private`.');
      if (taken) { r.diags.push(D('room-taken', n.from, n.to, `\`${n.text}\` is already a room here: \`cd ${n.text}\``, { try: `cd ${n.text}` })); return r; }
      if (r.diags.length) return r;
      r.exec = () => {
        const room = this.makeRoom(n.text, here);
        if (flag) room.private = new Set([ME]);
        this.out(flag ? `made \`${n.text}\`, private: only you see it` : `made \`${n.text}\``);
      };
      return r;
    }
    readPrivate(text, W, here, by) {
      const r = this.res('private');
      r.spans.push(sp(W[0], 'verb'));
      this.extra(W, 1, r, '`private` takes nothing: it narrows the room you are in.');
      if (r.diags.length) return r;
      if (!here.parent) { r.diags.push(D('is-top', W[0].from, W[0].to, '`#` is the top room: everyone on the team sees it. Make a room for it: `room name --private`')); return r; }
      if (here.private) { r.diags.push(D('is-private', W[0].from, W[0].to, `Already private: ${list([...here.private].map((x) => (x === by ? 'you' : '`@' + x + '`')))} see it. To let someone in: \`invite @name\``)); return r; }
      r.exec = () => {
        const before = [...this.top.members.values()].filter((m) => m.kind !== 'program' && this.sees(m.name, here)).map((m) => m.name);
        here.private = new Set([by]);
        // a room can only narrow: a private room under this one keeps only the names this one still allows
        const narrowed = this.under(here).filter((x) => x !== here && x.private && [...x.private].some((n) => n !== by));
        for (const x of narrowed) x.private = new Set([...x.private].filter((n) => n === by));
        const lost = before.filter((n) => n !== by);
        const blind = uniq(this.procs().filter((p) => this.under(here).includes(p.room)).flatMap((p) => lost.filter((n) => new RegExp(`--by\\s+@${n}\\b`).test(p.argText || '')).map((n) => [p, n]))).map(([p, n]) => ({ p, n }));
        this.out(`only you see this room now; ${lost.length} ${lost.length === 1 ? 'other' : 'others'} lost it${narrowed.length ? `, and ${this.paths(narrowed)} narrowed with it` : ''}`);
        if (blind.length) this.out(`\`${this.nameOf(blind[0].p, here)}\` works by \`@${blind[0].n}\`, who no longer sees it: \`invite @${blind[0].n}\``, { try: `invite @${blind[0].n}` });
      };
      return r;
    }
    readInvite(text, W, here) {
      const r = this.res('invite');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      if (!n || !/^@[a-z][a-z0-9-]*$/.test(n.text)) { if (n) r.spans.push(sp(n, 'unknown')); r.diags.push(D('missing-name', n ? n.from : W[0].to, n ? n.to : W[0].to, 'Invite a person or an agent: `invite @name`')); return r; }
      this.extra(W, 2, r, '`invite` takes one name.');
      const name = n.text.slice(1);
      const T = this.resolve(here, name);
      r.spans.push(sp(n, T.m ? this.roleOf(T.m) : 'person'));
      if (T.m && T.m.kind !== 'person' && T.m.kind !== 'agent') { r.diags.push(D('not-a-person', n.from, n.to, `\`@${name}\` is a ${T.m.kind}; it lives where it was started. \`invite\` takes a person or an agent.`)); return r; }
      if (T.m && this.sees(name, here)) { r.diags.push(D('already-in', n.from, n.to, `\`@${name}\` is already in this room.`)); return r; }
      if (r.diags.length) return r;
      const e = this.inviteEffect(name, here);
      r.effect = `joins ${plain(this.paths(e.joins))}${e.also.length ? `, also sees ${plain(this.paths(e.also))}` : ''}${e.closed.length ? `, not ${plain(this.paths(e.closed))}` : ''}`;
      r.exec = () => {
        // inviting someone into a nested room makes them a member of every room on its path
        if (!this.top.members.has(name)) this.top.members.set(name, { kind: 'person', name, room: this.top });
        for (const x of e.joins) if (x.private) x.private.add(name);
        this.out(`invited \`@${name}\` to ${this.paths(e.joins)}`);
      };
      return r;
    }

    readStop(text, W, here) {
      const r = this.res('stop');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      const job = n && this.jobAt(n.text, here);
      if (n) r.spans.push(sp(n, job ? 'job' : 'unknown'));
      this.extra(W, 2, r, '`stop` takes one run.');
      if (!job) {
        const runs = this.jobs.filter((j) => j.from === here && j.run.status === 'running').map((j) => j.name);
        const mine = here.job && n && n.text === here.name ? this.path(here) : null;
        r.diags.push(D('unknown-run', n ? n.from : W[0].to, n ? n.to : W[0].to, mine ? `A bare name is a room under this one. This room's own path: \`stop ${mine}\`` : `No run ${n ? '`' + n.text + '` ' : ''}here${runs.length ? `. Runs here: ${list(tick(runs))}` : ''}.`, mine ? { try: `stop ${mine}` } : runs.length === 1 ? { try: `stop ${runs[0]}` } : {}));
        return r;
      }
      if (job.run.status !== 'running') { r.diags.push(D('run-ended', n.from, n.to, `\`${n.text}\` already ${job.run.status === 'done' ? 'is done' : 'stopped'}.`)); return r; }
      r.exec = () => this.stopJob(job);
      return r;
    }

    readHelp(text, W) {
      const r = this.res('help');
      r.spans.push(sp(W[0], 'verb'));
      r.exec = () => this.push(this.cur, { kind: 'help', text: 'help: the model and the words', sr: 'help printed in the feed' });
      return r;
    }
    // prototype only: time and the awkward cases
    readWait(text, W) {
      const r = this.res('wait');
      r.spans.push(sp(W[0], 'verb'));
      const a = W[1];
      const n = !a ? 1 : /^\d+$/.test(a.text) ? Number(a.text) : dur(a.text);
      if (a) r.spans.push(sp(a, n ? 'value' : 'unknown'));
      if (!n) { r.diags.push(D('bad-duration', a.from, a.to, 'How long: `wait 5m`', { try: 'wait 5m' })); return r; }
      this.extra(W, 2, r, '`wait` takes one time.');
      r.exec = () => { const room = this.cur; this.tick(Math.ceil(n)); this.out(`${clock(Math.ceil(n))} passed`, { room }); };
      return r;
    }
    readAwkward(text, W, here) {
      const F = this.F;
      const r = this.res('awkward');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      const job = n && this.jobAt(n.text, here);
      if (n) r.spans.push(sp(n, job ? 'job' : 'unknown'));
      const c = W[2];
      const ok = c && (F.injections.includes(c.text) || c.text === 'again');
      if (c) r.spans.push(sp(c, ok ? 'value' : 'unknown'));
      if (!job || !ok) { r.diags.push(D('bad-awkward', W[0].from, W[W.length - 1].to, `\`awkward run case\`. The cases: ${list(tick(['again', ...F.injections]))}.`)); return r; }
      const hole = job.waits && job.waits.hole;
      if (c.text === 'again' && !hole) { r.diags.push(D('bad-awkward', c.from, c.to, `\`again\` repeats the answer a \`???\` waits on, and \`${n.text}\` is not waiting at one.`)); return r; }
      r.exec = () => {
        // `again`: the step that opened the hole sends the same answer once more
        if (c.text === 'again') job.run.outside.push({ at: job.run.t + 1, step: hole.from, case: hole.answer, value: { ...hole.value }, note: 'the same answer again' });
        else job.run.inject({ type: c.text });
        this.out(`made \`${c.text}\` happen in \`${n.text}\``);
      };
      return r;
    }

    // a plain line: a program line. It starts a run, and the run gets its own room.
    readFlow(text, here, by) {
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
      if (H.holes.length && !more) reps.push({ from: text.length, to: text.length, text: H.holes.map((h) => `\nask.question --who @${by} as ${h.step} { yes -> done, no -> stopped${h.within ? ', timeout -> stopped' : ''} }`).join(''), anchor: [H.holes[0].at, H.holes[0].end] });
      const RW = rewrite(text, reps);
      const c = F.check(RW.text, env);
      r.spans = RW.same ? F.roles(text, env) : RW.spans(F.roles(RW.text, env));
      if (amp) r.spans.push({ from: amp.index, to: amp.index + 1, text: '&', role: 'op' });
      for (const h of H.holes) r.spans.push({ from: h.at, to: h.end, text: '???', role: 'hole' });
      for (const x of B.reps) { const [a, b] = x.anchor; r.spans.push({ from: a, to: b, text: text.slice(a, b), role: B.binds[x.name] ? 'process' : 'unknown' }); }
      for (const x of B.found.values()) r.lands.push(x.T);
      const inProblem = (g) => B.problems.some((p) => g.from <= p.at[1] && g.to >= p.at[0]);
      r.diags = (RW.same ? c.diagnostics : RW.diags(c.diagnostics)).filter((g) => g.severity === 'error' && !inProblem(g));
      r.diags.unshift(...H.diags);
      for (const p of B.problems) r.diags.unshift(D('reaches-nothing', p.at[0], p.at[1], p.msg));
      if (more) {
        r.more = true;
        r.diags = r.diags.filter((g) => g.code === 'hole-needs-within');
        return r;
      }
      const W = words(text);
      // a sentence typed as a plain line: say what failed, and offer the message form
      if (r.diags.length && W.length >= 3 && !/[{}]|->|(^|\s)--/.test(text)) {
        const said = `${this.path(here)} ${text.trim()}`;
        const d = F.describe(W[0].text);
        r.diags.unshift(D('sentence', 0, text.length, `${d ? `\`${W[0].text}\` is a program, and this is not a line it reads` : `No program \`${W[0].text}\``}. To say it to the room: \`${said}\``, { try: said }));
        return r;
      }
      if (W.length && !F.describe(W[0].text) && r.diags.some((g) => g.code === 'unknown-program' && g.from === W[0].from)) {
        const guess = near(W[0].text, [...Object.keys(WORDS), ...F.programs().map((p) => p.name)]);
        r.diags = [D('not-a-word', W[0].from, W[0].to, `No program or word \`${W[0].text}\`. \`help\` lists the words.`, { try: guess ? guess + text.slice(W[0].to) : 'help' })];
        return r;
      }
      if (c.kind !== 'flow' && c.kind !== 'empty' && !r.diags.length) { r.diags.push(D('not-a-word', W[0].from, W[0].to, `\`${W[0].text}\` is not a word here. \`help\` lists the words.`, { try: 'help' })); return r; }
      if (c.kind === 'empty' || !c.ok || r.diags.length) return r;
      const flow = c.flow;
      if (Object.keys(flow.args).length) { r.diags.push(D('is-script', 0, text.length, 'A line with `args` is a script. Saving one is not in this prototype.')); return r; }
      const lone = flow.lone ? Object.values(flow.steps)[0] : null;
      const name = flow.lone && flow.name ? flow.name : `j${this.unnamed + 1}`;
      if (this.children(here).some((x) => x.name === name)) { r.diags.push(D('name-taken', 0, text.length, `\`${name}\` is already a room here. Pick another name after \`as\`.`)); return r; }
      if (lone && F.describe(lone.program).script && lone.program === 'land') return this.readLand(text, r, lone, name, here);
      const holeFrom = (h) => { const rt = flow.routes.find((x) => x.sends.some((s) => s.to === h.step)); return rt ? rt.from : '?'; };
      r.exec = () => {
        if (!flow.lone || !flow.name) this.unnamed++;
        const x = this.startJob({ flow, name, from: here, binds: B.binds, holes: H.holes.map((h) => ({ ...h, from: holeFrom(h) })), line: text.trim() });
        if (!x.ok) { this.out(x.message, { err: true }); return; }
        this.out(`[${x.job.n}] started \`${name}\``, { state: 'running' });
      };
      return r;
    }
    readLand(text, r, st, name, here) {
      const F = this.F;
      const L = this.bindNames(LAND_SRC, here);
      for (const x of L.found.values()) r.lands.push(x.T);
      if (L.problems.length) {
        const p = L.problems[0];
        const fix = `summon ${p.name}${p.name === 'review' ? ' --by @scout' : ''}`;
        r.diags.push(D('reaches-nothing', 0, text.length, `land sends to \`@${p.name}\`, and there is none here or above. Start one: \`${fix}\``, { try: fix }));
        return r;
      }
      const args = Object.fromEntries(Object.entries(st.args).map(([k, x]) => [k, x.value]));
      r.exec = () => {
        const lc = F.check(rewrite(LAND_SRC, L.reps).text, this.env());
        if (!lc.flow) { this.out(`land did not check: ${lc.diagnostics.filter((g) => g.severity === 'error').map((g) => g.message).join('; ')}`, { err: true }); return; }
        const x = this.startJob({ flow: lc.flow, name, from: here, binds: L.binds, line: text.trim(), args });
        if (!x.ok) { this.out(x.message, { err: true }); return; }
        this.out(`[${x.job.n}] started \`${name}\``, { state: 'running' });
      };
      return r;
    }
  }

  const HELP = `
    <p>Rooms are places, and the prompt says which one you are in. A path names a room: <code>t7</code> is the room under this one, <code>..</code> is the room above, <code>#land-7#t7</code> starts at the top, and <code>#</code> is the top itself.</p>
    <p>A plain line starts a program here. A line that starts with <code>@name</code> or a <code>#room</code> path is a message to it: a room and a person read it, a program takes it as an input.</p>
    <p><code>@name</code> is looked up here, then in each room above. A path to a member, like <code>#land-7@ci</code> or <code>..@ci</code>, is not looked up.</p>
    <p>A run gets its own room. It owns its steps, and it borrows the programs it found above when it started.</p>
    <dl>
      <dt>cd room</dt><dd>move</dd>
      <dt>room name</dt><dd>make a room here. <code>--private</code>: only you see it</dd>
      <dt>private</dt><dd>only you see this room. A room can narrow, never widen</dd>
      <dt>invite @name</dt><dd>let someone into this room and each room above it</dd>
      <dt>summon program</dt><dd>start a program here. <code>as name</code>, <code>in room</code></dd>
      <dt>dismiss name</dt><dd>end a program</dd>
      <dt>program --flag value as name</dt><dd>start a run</dd>
      <dt>stop run</dt><dd>end a run</dd>
      <dt>run answer</dt><dd>answer a run that waits for you: <code>j1 1</code>, <code>t7 yes</code></dd>
      <dt>who</dt><dd>the members you reach from here</dd>
      <dt>ps</dt><dd>programs and runs. <code>ps t7</code>, <code>ps @ci</code>: one, in full</dd>
      <dt>wait 5m</dt><dd>prototype only: let time pass. <code>awkward run case</code> makes an awkward case happen</dd>
    </dl>
    <p>Tab takes the dim line or completes a name. Up brings a line back. F6 moves between the panes, and Escape comes back to the prompt.</p>`;

  // ── the screen ──
  const mount = (root, F) => {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const W = new World(F);
    root.innerHTML = `
      <div class="vd">
        <nav class="vd-side vd-left" aria-label="rooms">
          <h2 class="vd-h" id="vd-rooms-h">Rooms</h2>
          <ul class="vd-tree" role="tree" aria-labelledby="vd-rooms-h"></ul>
          <p class="vd-key" aria-hidden="true">up and down move, enter opens</p>
        </nav>
        <section class="vd-mid" aria-label="the open room">
          <div class="vd-feed" role="group" aria-label="feed" tabindex="0"></div>
          <div class="vd-prompt">
            <div class="vd-ed"><span class="vd-ps1" aria-hidden="true"></span>
              <div class="vd-box"><pre aria-hidden="true"></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" rows="1" aria-describedby="vd-hint"></textarea></div>
              <span class="vd-tab" aria-hidden="true">tab</span>
            </div>
            <div class="vd-hint" id="vd-hint"></div>
          </div>
          <div class="vd-sr" role="status" aria-live="polite"></div>
        </section>
        <aside class="vd-side vd-right" aria-label="members and runs" tabindex="0">
          <h2 class="vd-h">Members</h2><ul class="vd-mem"></ul>
          <h2 class="vd-h">Runs</h2><div class="vd-runs-in"></div>
        </aside>
      </div>`;
    const $ = (s) => root.querySelector(s);
    const tree = $('.vd-tree');
    const feed = $('.vd-feed');
    const ps1 = $('.vd-ps1');
    const input = $('textarea');
    const hl = $('.vd-box pre');
    const tab = $('.vd-tab');
    const hint = $('.vd-hint');
    const live = $('.vd-sr');
    const right = $('.vd-right');
    const mem = $('.vd-mem');
    const runs = $('.vd-runs-in');
    let hIndex = -1;
    let shown = { room: null, n: 0 };
    let promptRoom = W.here;
    let treeAt = W.path(W.here);
    let hintTimer = null;
    let hintHeard = '';
    let said = '';
    const cache = new Map();
    const set = (el, html) => { if (cache.get(el) === html) return false; cache.set(el, html); el.innerHTML = html; return true; };
    const say = (text) => { if (!text) return; live.textContent = ''; live.textContent = text; said = text; };

    const waitsIn = (r) => W.jobs.some((j) => j.from === r && j.waits && j.run.status === 'running');
    const drawTree = () => {
      const rows = [];
      const walk = (r, level) => {
        const p = W.path(r);
        const cur = r === W.here;
        const waits = !cur && waitsIn(r);
        const n = cur ? 0 : r.unread;
        const label = [r.parent ? r.name : 'top room', r.private ? 'private' : '', waits ? 'waits for you' : '', n ? `${n} new` : '', cur ? 'open' : ''].filter(Boolean).join(', ');
        rows.push(`<li role="treeitem" aria-level="${level}" aria-selected="${cur}" ${cur ? 'aria-current="true"' : ''} tabindex="${p === treeAt ? 0 : -1}" data-path="${esc(p)}" aria-label="${esc(label)}" title="cd ${esc(p)}" style="padding-left:calc(var(--s-2) + ${level - 1} * var(--s-3))"><span class="nm">${esc(r.parent ? r.name : '#')}</span>${r.private ? '<span class="tg">private</span>' : ''}${waits ? '<span class="w">waits for you</span>' : ''}${n ? `<span class="n">${n}</span>` : ''}</li>`);
        for (const c of W.children(r)) walk(c, level + 1);
      };
      walk(W.top, 1);
      const had = tree.contains(document.activeElement);
      if (set(tree, rows.join('')) && had) focusTree();
    };
    const items = () => [...tree.querySelectorAll('[role="treeitem"]')];
    const focusTree = () => { const el = items().find((x) => x.dataset.path === treeAt) || items()[0]; if (el) el.focus(); };
    const moveTree = (path) => { treeAt = path; for (const el of items()) el.tabIndex = el.dataset.path === path ? 0 : -1; cache.delete(tree); focusTree(); };

    const stWord = (s) => `<span class="st${s === 'running' || s === 'done' || s === 'stopped' ? ' st-' + s : ''}">${esc(s)}</span>`;
    const entryHtml = (e) => {
      const who = e.by && e.by !== ME ? `<span class="by">@${esc(e.by)} </span>` : '';
      if (e.kind === 'line') return `<div class="vd-line">${who}<span class="ps">$ </span>${e.html}</div>`;
      if (e.kind === 'say') return `<div class="vd-say"><span class="by">@${esc(e.by)}</span>  ${e.html}</div>`;
      const late = e.late ? ' late' : '';
      if (e.kind === 'ev') return `<div class="vd-ev${e.loud ? ' loud' : ''}${late}">${e.html}</div>`;
      if (e.kind === 'table') return `<table class="vd-rec" aria-label="${esc(e.name)}"><thead><tr>${e.cols.map((c) => `<th scope="col">${esc(c.toUpperCase())}</th>`).join('')}</tr></thead><tbody>${e.records.map((x) => `<tr>${e.cols.map((c) => `<td>${esc(x[c])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      if (e.kind === 'kv') return `<dl class="vd-kv">${e.rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
      if (e.kind === 'help') return `<div class="vd-help">${HELP}</div>`;
      if (e.kind === 'ask') return `<div class="vd-ask${late}" data-ask="${e.seq}">${prose(e.head)} <span class="w">waits for you</span>: ${e.what}${e.within ? ` <span class="dim">within ${esc(e.within)}</span>` : ''}</div><div class="vd-opts">${e.opts.map(([a, b, c]) => `<span>${esc(a)}</span><span>${esc(b)}</span><span class="why">${esc(c)}</span>`).join('')}</div>${e.not ? `<div class="vd-ask"><span class="dim">${prose(e.not)}</span></div>` : ''}`;
      return `<div class="vd-out${late}">${e.html}</div>`;
    };
    const emptyHtml = (r) => {
      const kid = W.children(r)[0];
      const rows = [kid ? [`cd ${kid.name}`, 'move into a room'] : null, ['summon ci', 'start a program here'], [`${W.path(r)} hello`, 'say something to the room'], ['help', 'the words']].filter(Boolean);
      return `<div class="vd-empty">Nothing here yet.<dl>${rows.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join('')}</dl></div>`;
    };
    const drawFeed = () => {
      const r = W.here;
      const stick = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
      if (shown.room !== r || r.feed.length < shown.n) {
        feed.innerHTML = r.feed.length ? r.feed.map(entryHtml).join('') : emptyHtml(r);
        shown = { room: r, n: r.feed.length };
        feed.scrollTop = feed.scrollHeight;
      } else if (r.feed.length > shown.n) {
        const empty = feed.querySelector('.vd-empty');
        if (empty) empty.remove();
        feed.insertAdjacentHTML('beforeend', r.feed.slice(shown.n).map(entryHtml).join(''));
        shown.n = r.feed.length;
        if (stick) feed.scrollTop = feed.scrollHeight;
      }
      feed.setAttribute('aria-label', `feed of ${W.path(r)}`);
      // the accent stays only while the question is open
      for (const el of feed.querySelectorAll('[data-ask]')) {
        const e = W.log[Number(el.dataset.ask) - 1];
        const open = !!(e && e.job.waits && e.job.run.status === 'running' && r.feed.filter((x) => x.kind === 'ask' && x.job === e.job).pop() === e);
        const w = el.querySelector('.w');
        if (w) { w.classList.toggle('on', open); w.textContent = open ? 'waits for you' : 'waited for you'; }
      }
    };
    const drawRight = () => {
      const r = W.here;
      const recs = W.whoRecords(r);
      const rows = [];
      let at = null;
      for (const x of recs) {
        if (x.room !== at) { at = x.room; rows.push(`<li class="at">${esc(at)}</li>`); }
        rows.push(`<li class="row"><span class="nm">${esc(x.name)}</span><span class="k">${esc(x.kind)}</span><span class="st">${esc(x.state)}</span></li>`);
      }
      set(mem, rows.join(''));
      const jobs = W.psRecords(r).filter((x) => x.kind === 'run');
      set(runs, jobs.length ? `<ul class="vd-runs">${jobs.map((x) => {
        // the question itself lives in the feed; the list keeps only how long it will wait
        const d = W.runDetail(x.job, r).filter(([k, v]) => k !== 'line' && k !== 'state' && k !== 'owns' && k !== 'waits' && v !== '-');
        if (x.job.waits && x.job.waits.deadline != null) d.push(['within', clock(Math.max(0, x.job.waits.deadline - W.t))]);
        return `<li><div class="row"><span class="nm">${esc(x.name)}</span>${stWord(x.state)}<span class="st">${esc(x.since)}</span></div><dl>${d.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></li>`;
      }).join('')}</ul>` : '<p class="vd-none">No runs here.</p>');
    };
    const switchPrompt = () => {
      if (promptRoom === W.here) return;
      promptRoom.draft = input.value;
      promptRoom = W.here;
      input.value = W.here.draft || '';
      hIndex = -1;
      treeAt = W.path(W.here);
    };
    const sync = () => {
      const text = input.value;
      const a = W.read(text);
      const p = W.path(W.here);
      hl.innerHTML = paint(text, a.spans) + '\n';
      ps1.textContent = [`${p} $`, ...text.split('\n').slice(1).map(() => ' '.repeat(p.length) + ' >')].join('\n');
      input.setAttribute('aria-label', `line, in ${p}`);
      const ghost = text ? '' : W.ghost() || '';
      input.placeholder = ghost;
      tab.classList.toggle('on', !!ghost);
      const lands = a.lands.map((T) => (T.after ? `@${T.name} -> ${T.room === W.here ? 'here' : W.rel(T.room, W.here)}${T.front ? `, in front of ${W.rel(T.front.room, T.room)}@${T.name}` : ''}` : W.land(T, W.here)));
      // a first word still being typed is not an error yet: show the words it could become
      const starts = /^[a-z-]+$/.test(text) && !WORDS[text] ? [...Object.keys(WORDS).map((k) => [k, WORDS[k][1]]), ...F.programs().filter((x) => x.host !== 'acp' && x.name !== 'ask').map((x) => [x.name, x.name])].filter(([k]) => k.startsWith(text)).map(([, u]) => u) : [];
      const err = starts.length ? null : a.diags.find((g) => g.severity === 'error');
      const tail = !text.trim() ? '' : starts.length ? starts.join('   ') : a.more ? 'a { is open: Enter adds a line' : err ? (err.code === 'reaches-nothing' ? (err.try ? `tab: ${err.try}` : '') : plain(err.message)) : a.effect || a.usage || '';
      hint.innerHTML = `${lands.length ? `<span class="land">${esc(uniq(lands).join('   '))}</span>` : ''}${esc(tail)}`;
      // the hint is said too, once the typing rests, through the same live region
      const heard = text.trim() ? [...uniq(lands), err ? plain(err.message) : a.effect || ''].filter(Boolean).join('. ') : '';
      if (heard !== hintHeard) {
        hintHeard = heard;
        clearTimeout(hintTimer);
        if (heard) hintTimer = setTimeout(() => { if (heard !== said) say(heard); }, 700);
      }
      return a;
    };
    const drawAll = () => { switchPrompt(); drawTree(); drawFeed(); drawRight(); sync(); };

    // What a line did, said once through the one live region. Moving says the new path, since the prompt is its answer.
    const unsub = W.on((fresh) => {
      const before = promptRoom;
      drawAll();
      const mine = W.did;
      W.did = null;
      const heard = [];
      if (mine) {
        for (const e of mine) heard.push(e.sr || e.text);
        if (before !== W.here) heard.push(W.path(W.here));
        else if (!mine.length) heard.push('ok');
      }
      // what came on its own: an answer, a run's one line, a message. A teammate's line is said as theirs.
      for (const e of fresh) {
        if (e.room !== W.here || (mine && mine.includes(e)) || e.by === ME) continue;
        if (e.late ? e.kind === 'out' || e.kind === 'ask' || (e.kind === 'ev' && e.loud) : e.kind === 'say') heard.push(e.sr || e.text);
        else if (e.kind === 'line') heard.push(`@${e.by} ran ${e.line}`);
      }
      say(uniq(heard).join('. '));
    });

    const enter = () => {
      const text = input.value;
      if (!text.trim()) return;
      hIndex = -1;
      input.value = '';
      W.here.draft = '';
      W.submit(text);
    };

    // Tab in the prompt: take the dim line, complete a name, or put in the line a refusal taught. With text in the
    // prompt Tab stays here, as in a shell; an empty prompt with no dim line lets Tab move on. F6 and Shift+Tab
    // always leave.
    const complete = () => {
      const text = input.value;
      if (!text) { const g = W.ghost(); if (!g) return false; input.value = g; sync(); return true; }
      const at = input.selectionStart;
      const m = /[@#][\w#.-]*$|[\w.-]+$/.exec(text.slice(0, at));
      const pre = m ? m[0] : '';
      const first = !/\s/.test(text.slice(0, at).trim()) && !/\s$/.test(text.slice(0, at));
      const verb = text.trim().split(/\s+/)[0];
      let opts = [];
      if (pre.startsWith('@')) opts = W.whoRecords(W.here).map((x) => x.name).concat(verb === 'invite' ? [...W.top.members.values()].filter((x) => x.kind !== 'program').map((x) => '@' + x.name) : []);
      else if (pre.startsWith('#')) opts = W.rooms.map((r) => W.path(r));
      else if (first) opts = [...Object.keys(WORDS), ...F.programs().map((p) => p.name)];
      else if (verb === 'cd' || verb === 'stop' || verb === 'ps') opts = W.children(W.here).filter((r) => verb === 'cd' || r.job).map((r) => r.name).concat(verb === 'cd' ? ['..'] : []);
      else if (verb === 'summon') opts = F.programs().filter((p) => !p.script && p.name !== 'ask' && p.host !== 'acp').map((p) => p.name);
      else if (verb === 'dismiss') opts = W.whoRecords(W.here).filter((x) => x.kind === 'program').map((x) => x.name.slice(1));
      opts = pre ? uniq(opts).filter((x) => x.startsWith(pre) && x !== pre) : [];
      const put = (word, done) => {
        const cut = at - pre.length;
        input.value = text.slice(0, cut) + word + (done ? ' ' : '') + text.slice(at);
        const to = cut + word.length + (done ? 1 : 0);
        input.setSelectionRange(to, to);
        sync();
      };
      if (opts.length === 1) { put(opts[0], true); return true; }
      if (opts.length > 1) {
        let common = opts[0];
        for (const o of opts) while (!o.startsWith(common)) common = common.slice(0, -1);
        if (common.length > pre.length) put(common, false);
        hint.textContent = opts.join('   ');
        say(opts.join(', '));
        return true;
      }
      const fix = W.read(text).diags.find((g) => g.fix || g.try);
      if (fix) { input.value = fix.try || text.slice(0, fix.fix.from) + fix.fix.text + text.slice(fix.fix.to); sync(); }
      return true;
    };

    const panes = () => [items().find((x) => x.tabIndex === 0) || tree, feed, input, right];
    const onKey = (e) => {
      if (e.key === 'Tab' && !e.shiftKey) { if (complete()) e.preventDefault(); return; }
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
    const openPath = (path) => { W.open(W.findRoom(path, W.top)); say(W.path(W.here)); input.focus(); };
    // the tree by keyboard: up and down move, left goes to the room above, right to the first room below, Enter opens
    const onTreeKey = (e) => {
      const all = items();
      const i = all.findIndex((x) => x.dataset.path === treeAt);
      const cur = all[i];
      if (!cur) return;
      const level = Number(cur.getAttribute('aria-level'));
      let to = null;
      if (e.key === 'ArrowDown') to = all[i + 1];
      else if (e.key === 'ArrowUp') to = all[i - 1];
      else if (e.key === 'Home') to = all[0];
      else if (e.key === 'End') to = all[all.length - 1];
      else if (e.key === 'ArrowLeft') to = all.slice(0, i).reverse().find((x) => Number(x.getAttribute('aria-level')) < level);
      else if (e.key === 'ArrowRight') to = all[i + 1] && Number(all[i + 1].getAttribute('aria-level')) > level ? all[i + 1] : null;
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPath(treeAt); return; }
      else return;
      e.preventDefault();
      if (to) moveTree(to.dataset.path);
    };
    const onRootKey = (e) => {
      // left and right belong to the pane that has the focus, never to the page behind it
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation();
      if (e.key === 'F6') {
        e.preventDefault();
        const ps = panes();
        const i = ps.findIndex((p) => p === document.activeElement || p.contains(document.activeElement));
        ps[(i + (e.shiftKey ? -1 : 1) + ps.length) % ps.length].focus();
      } else if (e.key === 'Escape' && document.activeElement !== input) { e.preventDefault(); input.focus(); }
    };
    const onClick = (e) => {
      const o = e.target.closest('[role="treeitem"]');
      if (o && root.contains(o)) { treeAt = o.dataset.path; openPath(o.dataset.path); }
    };
    input.addEventListener('keydown', onKey);
    input.addEventListener('input', onInput);
    tree.addEventListener('keydown', onTreeKey);
    root.addEventListener('keydown', onRootKey);
    root.addEventListener('click', onClick);

    drawAll();
    input.focus();
    const timer = setInterval(() => W.tick(), 1000);

    root.__roomsD = W; // for a test harness: the world behind the screen
    return () => {
      clearInterval(timer);
      clearTimeout(hintTimer);
      unsub();
      for (const j of W.jobs) if (j.run.status === 'running') j.run.stop('the page switched variants');
      input.removeEventListener('keydown', onKey);
      input.removeEventListener('input', onInput);
      tree.removeEventListener('keydown', onTreeKey);
      root.removeEventListener('keydown', onRootKey);
      root.removeEventListener('click', onClick);
      style.remove();
      delete root.__roomsD;
      root.innerHTML = '';
    };
  };

  window.Variants = window.Variants || {};
  window.Variants.D = { name: 'workspace', mount, World, TASK, CASES };
})();
