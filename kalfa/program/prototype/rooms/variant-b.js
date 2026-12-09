// PROTOTYPE, never merged: three ways rooms could hold what a flow summons.
// variant-b.js: "fork links". A forked room keeps a live link to its parent: a name not found here is looked up in the
// parent, then its parent, up to #project, at the moment it is used, and a local name hides a parent's. The look is a
// plain terminal: who, ps and jobs are words you type, and the only thing on screen you did not ask for is the dim
// hint under the prompt that says where each name in the line will land.
// Rooms, lookup, holes and borrowing live here. Checking, running and sending go through window.Flow (core.js).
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

  const TASK = [
    ['summon review --by @scout in #land-7', ''],
    ['cd #land-7', ''],
    ['summon ci', ''],
    ['land --ticket 7 as t7', ''],
    ['@ci check --head 3fa9c1e', 'borrowed: does t7 count it?'],
    ['cd #bug-9', ''],
    ['@ci check --head 3fa9c1e', 'which ci, if any?'],
    ['build --ticket 9 as b { pushed -> ??? within 1h, stuck -> stopped } &', ''],
    ['j1 1', 'pick from the hole'],
    ['summon ci', 'a second ci, local to #bug-9'],
    ['cd #project', ''],
    ['@ci status', 'the teammate\'s view: which ci?'],
    ['cd #land-7', ''],
    ['dismiss ci', 'refused while t7 borrows it'],
    ['stop t7', 'then the leftover work'],
  ];
  const AWKWARD = [
    ['#land-7 @ci check', 'no head given: fabsh fills t7\'s head, so t7 counts it'],
    ['invite @pat', 'a teammate joins after #land-7/t7 was forked'],
    ['#land-7/t7 who', 'does t7\'s room see @pat?'],
    ['build --ticket 9 as b { pushed -> ??? within 1h, stuck -> stopped } &', 'a second hole job'],
    ['awkward j2 repeat-push', 'the same answer twice while the hole is open'],
    ['wait 1h', 'the hole runs out of time'],
    ['build --ticket 9 as b { pushed -> ???, stuck -> stopped }', 'a hole with no time limit'],
  ];

  const CSS = `
  .vb { --bg:#0b0c0e; --ink:#e6e7ea; --faint:#a9adb5; --dim:#7a7e88; --line:#24262b; --accent:#9eb1ff; --bad:#ff9592; --warn:#ffca16; --good:#71d083;
    --c-program:#b494ff; --c-step:#e08cf0; --c-input:#ffa359; --c-answer:#5ecc71; --c-flag:#ffb77a; --c-value:#4cccb9;
    --c-keyword:#ff678d; --c-op:#08c0ef; --c-punct:#8b8d98; --c-comment:#6f7177; --c-field:#ffcf8a; --c-type:#e08cf0;
    --c-job:#ffca16; --c-verb:#ff678d; --c-agent:#7ce2fe; --c-process:#4cccb9; --c-person:#f5a6c8; --c-room:#9eb1ff; --c-hole:#ffca16;
    height:100%; display:grid; grid-template-rows:minmax(0,1fr) auto auto; background:var(--bg); color:var(--ink); font:14px/1.5 var(--sans); }
  .vb code, .vb .mono { font-family:var(--mono); font-variant-ligatures:none; font-size:12.5px; }
  .vb-scroll { overflow:auto; padding:14px 18px 6px; min-height:0; }
  .vb-scroll > div { margin:0 0 2px; }
  .vb-typed { font:13px/1.6 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; margin-top:8px !important; cursor:pointer; font-variant-ligatures:none; }
  .vb-typed:hover { background:#14161a; }
  .vb-ps { color:var(--c-room); user-select:none; }
  .vb-ps .d { color:var(--dim); }
  .vb-out { color:var(--faint); padding-left:14px; font-size:13.5px; }
  .vb-out.did { color:var(--ink); }
  .vb-out.did::before { content:'+ '; color:var(--dim); font-family:var(--mono); }
  .vb-out.bad { color:var(--bad); }
  .vb-out.bad::before { content:'refused: '; font-weight:600; }
  .vb-ev { padding-left:14px; font-size:13.5px; color:var(--faint); display:grid; grid-template-columns:52px 1fr; gap:8px; }
  .vb-ev .t { font:11.5px/1.9 var(--mono); color:var(--dim); text-align:right; }
  .vb-ev.loud { color:var(--ink); }
  .vb-ev.bad { color:var(--bad); }
  .vb-tbl { padding-left:14px; display:grid; gap:0 14px; font-size:13px; margin:2px 0 4px; }
  .vb-tbl .h { color:var(--dim); font-size:12px; }
  .vb-tbl > span { color:var(--faint); }
  .vb-tbl .c { font-family:var(--mono); font-size:12.5px; color:var(--ink); white-space:nowrap; }
  .vb-fill { cursor:pointer; font-family:var(--mono); font-size:12.5px; color:var(--ink); }
  .vb-fill:hover { text-decoration:underline; }
  .vb-help { padding-left:14px; font-size:13px; color:var(--faint); }
  .vb-help ol { margin:2px 0 6px; padding-left:22px; }
  .vb-help li .why { color:var(--dim); margin-left:10px; }
  .vb-prompt { display:grid; grid-template-columns:auto 1fr; gap:8px; padding:6px 18px 2px; border-top:1px solid var(--line); align-items:start; }
  .vb-prompt .vb-ps { font:13px/1.6 var(--mono); white-space:pre; }
  .vb-box { position:relative; }
  .vb-box pre, .vb-box textarea { margin:0; padding:0; border:0; font:13px/1.6 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; tab-size:2; letter-spacing:0; }
  .vb-box pre { min-height:1.6em; color:var(--ink); }
  .vb-box textarea { position:absolute; inset:0; width:100%; height:100%; resize:none; overflow:hidden; background:transparent; color:transparent; caret-color:var(--ink); outline:none; }
  .vb-box textarea::selection { background:rgba(158,177,255,.35); color:transparent; }
  .vb-hint { padding:0 18px 10px 18px; font-size:12.5px; color:var(--dim); min-height:62px; }
  .vb-hint > div { white-space:pre-wrap; overflow-wrap:anywhere; }
  .vb-hint code { font-size:12px; color:var(--faint); }
  .vb-hint .bad { color:#d98a88; }
  .vb-hint .bad code { color:#e9a9a7; }
  .vb-hint .warn { color:#c9a84a; }
  .vb-hint .run { margin-top:2px; }
  .r-program { color:var(--c-program); } .r-step { color:var(--c-step); } .r-input { color:var(--c-input); } .r-answer { color:var(--c-answer); }
  .r-flag { color:var(--c-flag); } .r-value { color:var(--c-value); } .r-keyword { color:var(--c-keyword); } .r-op { color:var(--c-op); }
  .r-punct { color:var(--c-punct); } .r-comment { color:var(--c-comment); font-style:italic; } .r-field { color:var(--c-field); } .r-type { color:var(--c-type); }
  .r-job { color:var(--c-job); } .r-verb { color:var(--c-verb); font-weight:600; } .r-agent { color:var(--c-agent); } .r-text { color:var(--ink); }
  .r-process { color:var(--c-process); font-weight:600; } .r-person { color:var(--c-person); } .r-room { color:var(--c-room); font-weight:600; }
  .r-hole { color:var(--bg); background:var(--c-hole); border-radius:3px; font-weight:700; }
  .r-new-name { color:var(--ink); text-decoration:underline dotted var(--dim); text-underline-offset:3px; }
  .r-unknown { color:var(--bad); text-decoration:underline wavy var(--bad); text-underline-offset:3px; }
  .e-error { text-decoration:underline wavy var(--bad); text-underline-offset:3px; }
  .e-warning { text-decoration:underline dotted var(--warn); text-underline-offset:3px; }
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

  // ── the world: rooms, their members, jobs, and the clock ──
  class World {
    constructor(F) {
      this.F = F;
      this.t = 0;
      this.seed = 42;
      this.rooms = [];
      this.project = this.makeRoom('project', null, 'room', '@everyone');
      for (const [n, k] of [['owner', 'person'], ['alex', 'person'], ['sam', 'person'], ['scout', 'agent']]) this.project.members.set(n, { kind: k, name: n, joined: 0, room: this.project });
      this.makeRoom('land-7', this.project, 'room', '@alex');
      this.makeRoom('bug-9', this.project, 'room', '@sam');
      this.here = this.project;
      this.jobs = new Map();
      this.unnamed = 0;
      this.lanes = [];
      this.listeners = [];
      this.log = [];
      this.fresh = [];
      this.clockOn = false;
    }

    // ── rooms and names ──
    makeRoom(name, parent, kind, by) {
      const r = { name, parent, kind, by, made: this.t, members: new Map(), job: null };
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
    chainText(room) { return this.chain(room).map((r) => `\`${this.path(r)}\``).join(' → '); }
    findRoom(ref, from) {
      from = from || this.here;
      if (ref === '..') return from.parent || null;
      if (!/^#[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/.test(ref)) return null;
      const parts = ref.slice(1).split('/');
      let r = parts[0] === 'project' ? this.project : this.rooms.find((x) => x.name === parts[0]) || null;
      for (const p of parts.slice(1)) { if (!r) return null; r = this.rooms.find((x) => x.parent === r && x.name === p) || null; }
      return r;
    }
    roomNames() { return this.rooms.map((r) => this.path(r)); }
    // A name not found here is looked up in the parent, then its parent, up to #project, now.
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
      const elsewhere = this.rooms.filter((r) => !chain.includes(r) && r.members.has(name)).map((r) => r.members.get(name));
      return { m: null, elsewhere };
    }
    whereWords(R) {
      if (!R.m) return 'reaches nothing';
      if (R.depth === 0) return 'here';
      return `found ${R.depth === 1 ? 'one room' : R.depth + ' rooms'} up, in \`${this.path(R.room)}\``;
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
    round(job) { const s = job.run.state(); return s.round ? s.round.value : null; }

    // ── output: entries the screen appends, each with its plain text for a harness ──
    on(fn) { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter((x) => x !== fn); }; }
    push(entry) { entry.seq = this.log.length + 1; this.log.push(entry); this.fresh.push(entry); }
    out(s, cls) { this.push({ kind: 'out', cls: cls || '', html: prose(s), text: plain(s) }); }
    did(s) { this.out(s, 'did'); }
    bad(s) { this.out(s, 'bad'); }
    ev(s, cls) { this.push({ kind: 'ev', t: this.t, cls: cls || '', html: prose(s), text: plain(s) }); }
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
      }
      this.notify();
    }

    // ── lanes: one input to a program, outside every run, its answer back to whoever asked ──
    lane({ program, input, argText, step, value, proc, forWhat, onAnswer }) {
      const c = this.F.check(`${program}.${input}${argText ? ' ' + argText : ''} as ${step}`, this.env());
      if (!c.flow) return { ok: false, diagnostics: c.diagnostics };
      const run = this.F.run(c.flow, {}, { name: step, seed: this.seed++ });
      const r = run.send(step, input, value, { by: '@' + ME });
      if (!r.ok) return r;
      const L = { run, proc, step, input, value: r.value, forWhat, onAnswer };
      run.on((s, fresh) => { for (const ev of fresh) if (ev.kind === 'answer' && ev.mark !== 'dropped') onAnswer(ev, L); });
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
        if (!m) { problems.push({ name, at: x.at, msg: `\`@${name}\` reaches nothing from \`${this.path(from)}\`: not in ${this.chain(from).map((r) => '`' + this.path(r) + '`').join(' or ')}${x.R.elsewhere.length ? `. ${x.R.elsewhere.map((e) => '`' + this.at(e) + '`').join(' and ')} ${x.R.elsewhere.length === 1 ? 'is' : 'are'} in a room beside or under you; names look up, never across or down` : ''}` }); continue; }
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
      const job = { name, room, run, binds: binds || {}, holes: new Map((holes || []).map((h) => [h.step, { ...h, open: false, asked: 0, value: null, deadline: null, options: [], picked: null, reply: null }])), line, made: this.t, ended: false, leftover: [] };
      room.job = job;
      for (const [s, st] of Object.entries(run.flow.steps)) {
        if (job.binds[s] || job.holes.has(s)) continue;
        room.members.set(s, { kind: 'step', name: s, program: st.program, job, room, joined: this.t });
      }
      this.jobs.set(name, job);
      run.on((s, fresh) => this.fromJob(job, fresh));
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
            if (ev.case === 'timeout') this.ev(`${tag}: \`???\` ran out of time (${hole.within}) with nobody picking, so ${job.name} goes to stopped`, 'bad');
            continue;
          }
          const v = fmtV(F, ev.value);
          const p = job.binds[ev.step];
          const toHole = ev.mark === 'routed' && (ev.to || []).map((x) => x.split('.')[0]).find((x) => job.holes.has(x));
          if (toHole) { this.openHole(job, job.holes.get(toHole), ev); continue; }
          if (ev.mark === 'routed') {
            const cap = ev.cap ? `; it counts against ${job.name}'s cap, ${ev.cap.used} of max ${ev.cap.max}` : '';
            this.ev(`${tag}: ${this.who(job, ev.step)} answered \`${ev.case}${v}\` → ${(ev.to || []).map((x) => this.target(job, x)).join(' and ')}${p ? ` (borrowed, working for ${job.name})` : ''}${cap}`, 'loud');
          } else if (ev.mark === 'late') {
            this.ev(`${tag}: ${this.who(job, ev.step)} answered \`${ev.case}${v}\`: not for ${job.name}. ${job.name}'s head is \`${this.round(job)}\`, so it is recorded and not counted`);
          } else if (ev.mark === 'dropped') {
            const h = [...job.holes.values()].find((x) => x.open && x.from === ev.step && x.answer === ev.case);
            if (h) this.ev(`${tag}: ${this.who(job, ev.step)} sent \`${ev.case}${v}\` again while \`???\` is open. It is the same answer, so it is dropped by key: the hole asks you once`);
            else if (p && job.run.status !== 'running') this.ev(`${this.who(job, ev.step)} answered \`${ev.case}${v}\` for ${job.name} after ${job.name} ended: leftover work, recorded, going nowhere`);
            else this.ev(`${tag}: ${this.who(job, ev.step)} answered \`${ev.case}${v}\`; dropped: ${this.clean(job, ev.why)}`);
          } else this.ev(`${tag}: ${this.who(job, ev.step)} answered \`${ev.case}${v}\`; ${this.clean(job, ev.why)}`, 'bad');
          if (p) p.last = `${ev.case}${v} for ${job.name}`;
        } else if (ev.kind === 'end') {
          job.ended = true;
          for (const h of job.holes.values()) h.open = false;
          const picked = [...job.holes.values()].find((h) => h.picked);
          const timedOut = [...job.holes.values()].find((h) => job.run.end && new RegExp(`^${h.step}\\.timeout`).test(job.run.end.why));
          const dropped = /; (\d+) sends? on the way (was|were) dropped$/.exec(ev.says);
          job.endWords = picked && ev.end === 'done' ? `\`???\` was filled with \`${picked.picked.label}\`, and its answer came back to you` : timedOut ? `\`???\` ran out of time (${timedOut.within})` : this.clean(job, job.run.end ? job.run.end.why : ev.end);
          this.ev(`${tag} ${ev.end === 'done' ? 'is done' : 'stopped'}: ${job.endWords}${dropped ? `; ${dropped[1]} ${dropped[1] === '1' ? 'send' : 'sends'} on the way to its own steps ${dropped[1] === '1' ? 'was' : 'were'} dropped` : ''}`, ev.end === 'done' ? 'loud' : 'bad');
        } else if (ev.kind === 'fact' || ev.kind === 'inject' || ev.kind === 'declaration' || ev.kind === 'restart') {
          this.ev(`${tag}: ${this.clean(job, ev.says)}`);
        } else if (ev.kind === 'send') {
          this.ev(`${tag}: you sent ${this.who(job, ev.step)} \`${ev.input} ${F.fmt(ev.value)}\`${ev.filled && Object.keys(ev.filled).length ? ` (${Object.keys(ev.filled).join(', ')} filled from ${job.name}'s round)` : ''}`);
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
    openHole(job, hole, ev) {
      const F = this.F;
      const v = fmtV(F, ev.value);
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
      this.ev(`\`${job.name}\` stopped at \`???\`: ${this.who(job, ev.step)} answered \`${ev.case}${v}\`. You started ${job.name}, so you pick where it goes. Each target fits \`${ev.case} ${ty}\`:`, 'loud');
      this.raw(`<div class="vb-tbl" style="grid-template-columns:auto auto 1fr">${opts.map((o, i) => `<span class="vb-fill c" data-fill="${esc(`${job.name} ${i + 1}`)}">${esc(`${job.name} ${i + 1}`)}</span><span class="c">${esc(o.label)}</span><span>${prose(o.note)}</span>`).join('')}</div>`, opts.map((o, i) => `  ${job.name} ${i + 1}  ${o.label}  ${plain(o.note)}`).join('\n'));
      if (beside.length) this.out(`Not offered, since a name looks up and never across: ${beside.map((m) => `\`${this.at(m)}\``).join(', ')}, in ${beside.length === 1 ? 'a room' : 'rooms'} not above \`${this.path(job.room)}\`.`);
      this.out(`You have ${hole.within || '1h'}; then ${job.name} stops. Type \`${job.name} 1\` to pick the first.`);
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
      const r = this.lane({ program: o.kind === 'borrow' ? o.proc.program : o.program, input: o.input, argText: o.kind === 'borrow' ? o.proc.argText : o.argText, step, value: hole.value, proc: o.kind === 'borrow' ? o.proc : null, forWhat: job.name, onAnswer: after });
      if (!r.ok) { this.bad(`could not start it: ${r.diagnostics.map((d) => d.message).join('; ')}`); return; }
      if (o.kind === 'new') {
        job.room.members.set(step, { kind: 'step', name: step, program: o.program, job, room: job.room, joined: this.t, lane: r.lane });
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
      for (const l of left) {
        if (l.outside) { this.out(`\`${this.at(l.proc)}\`: \`${l.what}\` is still coming. It goes nowhere when it lands.`); continue; }
        job.leftover.push(l);
        const res = this.lane({ program: l.proc.program, input: l.input, argText: l.proc.argText, step: l.proc.name, value: l.value, proc: l.proc, forWhat: `${job.name} (ended)`, onAnswer: (ev) => {
          const v = fmtV(F, ev.value);
          l.done = true;
          l.proc.last = `${ev.case}${v} for ${job.name}, after it ended`;
          this.ev(`\`${this.at(l.proc)}\` finished \`${l.input} ${F.fmt(l.value)}\` for ${job.name}: \`${ev.case}${v}\`. ${job.name} has ended, so the answer is recorded and goes nowhere`);
        } });
        this.out(`\`${this.at(l.proc)}\` \`${l.input} ${F.fmt(l.value)}\`${res.ok ? '' : ' (could not follow it)'}: it finishes, and its answer goes nowhere.`);
      }
    }

    // ── reading a line: roles, problems, the hint under the prompt, and what Enter does ──
    read(text, here) {
      here = here || this.here;
      const W = words(text);
      if (!W.length) return this.res('empty');
      const w0 = W[0];
      const one = !text.includes('\n');
      if (w0.text.startsWith('#') && W.length > 1 && one) return this.readIn(text, W, here);
      const fn = {
        cd: this.readCd, who: this.readWho, ps: this.readPs, jobs: this.readJobs, ls: this.readLs, summon: this.readSummon,
        dismiss: this.readDismiss, fork: this.readFork, invite: this.readInvite, wait: this.readWait, clock: this.readClock,
        help: this.readHelp, clear: this.readClear, stop: this.readStop, awkward: this.readAwkward,
      }[w0.text];
      if (fn && one) return fn.call(this, text, W, here);
      if (w0.text.startsWith('@') && one) return this.readAt(text, W, here);
      if (/^j\d+$/.test(w0.text) && W[1] && /^\d+$/.test(W[1].text) && this.jobs.has(w0.text)) return this.readPick(text, W, here);
      return this.readFlow(text, here);
    }
    res(kind, more) { return { kind, spans: [], diags: [], hints: [], exec: null, ...more }; }
    extra(W, k, r, why) { for (const w of W.slice(k)) { r.spans.push(sp(w, 'unknown', { reason: why })); r.diags.push(D('syntax', 'error', w.from, w.to, why)); } }

    // `#land-7 @ci status`: the rest of the line, read as if typed in that room
    readIn(text, W, here) {
      const r = this.res('in');
      const room = this.findRoom(W[0].text, here);
      if (!room) {
        r.spans.push(sp(W[0], 'unknown'));
        r.diags.push(D('unknown-room', 'error', W[0].from, W[0].to, `there is no room \`${W[0].text}\`. The rooms: ${this.roomNames().map((n) => '`' + n + '`').join(', ')}`));
        return r;
      }
      const off = W[1].from;
      const sub = this.read(text.slice(off), room);
      const shift = (x) => ({ ...x, from: x.from + off, to: x.to + off, ...(x.fix ? { fix: { ...x.fix, from: x.fix.from + off, to: x.fix.to + off } } : {}) });
      r.spans = [sp(W[0], 'room', { info: `read the rest as if typed in ${this.path(room)}` }), ...sub.spans.map(shift)];
      r.diags = sub.diags.map(shift);
      r.hints = [{ s: `the rest runs as if you typed it in \`${this.path(room)}\`; names look up from there: ${this.chainText(room)}` }, ...sub.hints];
      r.kind = sub.kind;
      if (sub.exec) r.exec = () => sub.exec();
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
      r.hints.push({ s: `→ \`${this.path(room)}\`${room.parent ? `, linked up to ${this.chain(room).slice(1).map((x) => '`' + this.path(x) + '`').join(' → ')}` : ', the top room'}. ${this.namesLine(room)}` });
      r.exec = () => { this.here = room; this.did(room.parent ? `you are in \`${this.path(room)}\`. A name not found here is looked up in ${this.chain(room).slice(1).map((x) => '`' + this.path(x) + '`').join(', then ')}` : 'you are in `#project`, the top room. A name not found here reaches nothing: names look up, never down'); };
      return r;
    }
    namesLine(room) {
      const parts = [];
      const seen = new Set();
      for (const x of this.chain(room)) {
        const ns = [...x.members.values()].filter((m) => !seen.has(m.name));
        const hidden = [...x.members.values()].filter((m) => seen.has(m.name));
        ns.forEach((m) => seen.add(m.name));
        if (ns.length || hidden.length) parts.push(`${x === room ? 'here' : 'from `' + this.path(x) + '`'}: ${ns.map((m) => '`@' + m.name + '`').join(' ')}${hidden.length ? `${ns.length ? ' ' : ''}(${hidden.map((m) => '`@' + m.name + '`').join(' ')} hidden)` : ''}`);
      }
      return parts.length ? `Names ${parts.join('; ')}.` : 'No names.';
    }

    readWho(text, W, here) {
      const r = this.res('who');
      r.spans.push(sp(W[0], 'verb'));
      this.extra(W, 1, r, 'who takes nothing; to ask about another room, write `#room who`');
      r.hints.push({ s: `lists every name \`@name\` reaches from \`${this.path(here)}\`, and where each one is found` });
      r.exec = () => {
        const rows = [];
        for (const x of this.chain(here)) {
          for (const m of x.members.values()) {
            const R = this.resolve(here, m.name);
            const hidden = R.m !== m;
            let state = '';
            if (m.kind === 'program') state = this.busy(m).length ? `working for ${this.busy(m).join(', ')}` : 'idle';
            else if (m.kind === 'step') { const st = m.job.run.steps[m.name]; state = st ? st.status : m.lane && !m.lane.run.quiet() ? 'working' : 'answered'; }
            const late = here.made < m.joined && x !== here ? `joined at ${clock(m.joined)}, after \`${this.path(here)}\` was made; the link is live, so it is reached here` : '';
            rows.push([`@${m.name}`, plain(this.kindWords(m)), hidden ? `hidden: \`${this.at(R.m)}\` is closer` : x === here ? 'local' : `found in \`${this.path(x)}\``, [state, late].filter(Boolean).join('; ')]);
          }
        }
        this.out(`who in \`${this.path(here)}\`; names are looked up ${this.chainText(here)}:`);
        this.table(['name', 'what', 'where', 'now'], rows);
        const below = this.rooms.filter((x) => x.parent === here);
        if (below.length) this.out(`Under you, not reached by name from here: ${below.map((x) => '`' + this.path(x) + '`').join(', ')}.`);
      };
      return r;
    }
    table(head, rows) {
      const html = `<div class="vb-tbl" style="grid-template-columns:${head.map((h, i) => (i === head.length - 1 ? '1fr' : 'auto')).join(' ')}">${head.map((h) => `<span class="h">${esc(h)}</span>`).join('')}${rows.map((row) => row.map((c, i) => (i === 0 ? `<span class="c">${esc(c)}</span>` : `<span>${prose(c)}</span>`)).join('')).join('')}</div>`;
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
        if (procs.length) this.table(['where', 'program', 'now', 'borrowed by'], procs.map((p) => {
          const u = this.users(p);
          const left = [...this.jobs.values()].flatMap((j) => j.leftover.filter((l) => l.proc === p && !l.done).map(() => j.name));
          return [this.at(p), `\`${p.program} ${p.version}${p.argText ? ' ' + p.argText : ''}\`, by @${p.by}, since ${clock(p.since)}`, `${this.busy(p).length ? 'working for ' + this.busy(p).join(', ') : 'idle'}${left.length ? `; leftover for ${left.join(', ')}` : ''}${p.last ? `; last \`${p.last}\`` : ''}`, u.length ? u.map((x) => `${x.job.name} (\`${x.routes.join('`, `')}\`)`).join('; ') : 'nobody'];
        }));
        const jobs = [...this.jobs.values()];
        if (jobs.length) {
          this.out('Runs, each a room:');
          this.table(['room', 'line', 'now', 'owns, borrows'], jobs.map((j) => [this.path(j.room), `\`${j.line}\``, this.jobNow(j), `owns ${[...j.room.members.values()].filter((m) => m.kind === 'step').map((m) => '`@' + m.name + '`').join(' ') || 'nothing'}${Object.keys(j.binds).length ? `; borrows ${Object.values(j.binds).map((p) => '`' + this.at(p) + '`').join(' ')}` : ''}`]));
        }
      };
      return r;
    }
    jobNow(j) {
      const s = j.run.state();
      const hole = [...j.holes.values()].find((h) => h.open);
      if (hole) return `waiting at \`???\` for you, ${clock(Math.max(0, hole.deadline - this.t))} left`;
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
      r.hints.push({ s: 'lists the jobs you started and the room each run lives in' });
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
        const below = this.rooms.filter((x) => x.parent === here);
        this.out(below.length ? `Under \`${this.path(here)}\`: ${below.map((x) => `\`${this.path(x)}\`${x.kind === 'run' ? ` (the run ${x.job.name})` : ''}`).join(', ')}.` : `Nothing is under \`${this.path(here)}\`.`);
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
      const local = room.members.get(name);
      if (local) {
        r.diags.push(D('name-taken', 'error', prog.from, W[W.length - 1].to, `\`${this.path(room)}\` already has \`@${name}\`: ${this.kindWords(local)}. One room, one \`@${name}\``, { hint: `name it: \`summon ${prog.text} as ${name}2\`, or dismiss the other` }));
        r.hints.push({ s: `\`@${name}\` → \`${this.at(local)}\`, already there`, bad: true });
        return r;
      }
      const up = room.parent ? this.resolve(room.parent, name) : { m: null };
      if (up.m && up.m.kind !== 'program') {
        r.diags.push(D('name-taken', 'error', prog.from, W[W.length - 1].to, `\`@${name}\` is ${this.kindWords(up.m)}, \`${this.at(up.m)}\`. A program by that name would hide them for everyone under \`${this.path(room)}\``));
        return r;
      }
      const argText = text.slice(prog.to, probeTo).trim();
      r.hints.push({ s: `starts \`${d.name} ${d.version}${argText ? ' ' + argText : ''}\` in \`${this.path(room)}\`, as \`${this.path(room)}/@${name}\`. \`@${name}\` reaches it from \`${this.path(room)}\` and every room under it` });
      if (up.m) r.hints.push({ s: `it hides \`${this.at(up.m)}\` for \`${this.path(room)}\` and the rooms under it`, warn: true });
      const below = this.rooms.filter((x) => x !== room && this.chain(x).includes(room) && x.members.has(name));
      if (below.length) r.hints.push({ s: `${below.map((x) => '`' + this.at(x.members.get(name)) + '`').join(', ')} still wins in ${below.length === 1 ? 'its room' : 'their rooms'}: a closer name hides this one`, warn: true });
      const runsBelow = [...this.jobs.values()].filter((j) => j.run.status === 'running' && this.chain(j.room).includes(room) && j.binds[name]);
      if (runsBelow.length) r.hints.push({ s: `${runsBelow.map((j) => j.name).join(', ')} bound \`@${name}\` when ${runsBelow.length === 1 ? 'it' : 'they'} started, to \`${this.at(runsBelow[0].binds[name])}\`, and keep${runsBelow.length === 1 ? 's' : ''} it`, warn: true });
      r.exec = () => {
        const m = { kind: 'program', name, program: d.name, version: d.version, argText, room, by: ME, since: this.t, joined: this.t, last: null };
        room.members.set(name, m);
        this.did(`started \`${d.name} ${d.version}${argText ? ' ' + argText : ''}\` in \`${this.path(room)}\`: \`${this.at(m)}\`. It runs until \`dismiss ${name}\`${up.m ? `. It hides \`${this.at(up.m)}\` from \`${this.path(room)}\` down` : ''}`);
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
      if (R.m.kind !== 'program') { r.diags.push(D('not-summoned', 'error', n.from, n.to, R.m.kind === 'step' ? `\`${this.at(R.m)}\` is ${R.m.job.name}'s own step; \`stop ${R.m.job.name}\` ends it` : `\`${this.at(R.m)}\` is ${this.kindWords(R.m)}; nobody dismisses ${R.m.kind === 'person' ? 'a person' : 'an agent here'}`)); return r; }
      if (R.depth > 0) {
        r.diags.push(D('not-here', 'error', n.from, n.to, `\`@${name}\` here is \`${this.at(R.m)}\`, found in a room above. Dismiss it there, where every room under it loses it`, { hint: `\`${this.path(R.room)} dismiss ${name}\`` }));
        r.hints.push({ s: `\`@${name}\` → \`${this.at(R.m)}\` (${plain(this.whereWords(R))})`, bad: true });
        return r;
      }
      const u = this.users(R.m);
      if (u.length) {
        r.diags.push(D('still-routed', 'error', n.from, n.to, `\`${this.at(R.m)}\` stays: ${u.map((x) => `${x.job.name} borrows it (\`${x.routes.join('`, `')}\`)`).join('; ')}. Stop ${u.map((x) => x.job.name).join(' and ')} first, or wait until ${u.length === 1 ? 'it ends' : 'they end'}`, { hint: `\`stop ${u[0].job.name}\`` }));
        r.hints.push({ s: `\`@${name}\` → \`${this.at(R.m)}\`, and dismissing it is refused: ${u.map((x) => x.job.name).join(', ')} still route${u.length === 1 ? 's' : ''} to it`, bad: true });
        return r;
      }
      const after = here.parent ? this.resolve(here.parent, name) : { m: null };
      r.hints.push({ s: `ends \`${this.at(R.m)}\`${after.m ? `; then \`@${name}\` from here reaches \`${this.at(after.m)}\`` : `; then \`@${name}\` reaches nothing from here`}` });
      r.exec = () => { here.members.delete(name); this.did(`dismissed \`${this.at(R.m)}\`${after.m ? `. \`@${name}\` here now finds \`${this.at(after.m)}\`` : ''}`); };
      return r;
    }

    readFork(text, W, here) {
      const r = this.res('fork');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      if (!n || !/^#[a-z][a-z0-9-]*$/.test(n.text)) { if (n) r.spans.push(sp(n, 'unknown')); r.diags.push(D('missing-room', 'error', n ? n.from : W[0].to, n ? n.to : W[0].to, 'fork a new room: `fork #name`, lower case')); return r; }
      this.extra(W, 2, r, 'fork takes one new room name');
      const taken = this.rooms.find((x) => x.name === n.text.slice(1));
      r.spans.push(sp(n, taken ? 'unknown' : 'room'));
      if (taken) { r.diags.push(D('room-taken', 'error', n.from, n.to, `\`${this.path(taken)}\` exists already; a room name is used once`)); return r; }
      const path = here === this.project ? n.text : `${this.path(here)}/${n.text.slice(1)}`;
      r.hints.push({ s: `makes \`${path}\`, linked to \`${this.path(here)}\`: a name not found there is looked up in ${this.chain(here).map((x) => '`' + this.path(x) + '`').join(', then ')}, live` });
      r.exec = () => { const room = this.makeRoom(n.text.slice(1), here, 'room', '@' + ME); this.did(`made \`${this.path(room)}\`, linked to \`${this.path(here)}\`. It has no names of its own yet`); };
      return r;
    }

    readInvite(text, W, here) {
      const r = this.res('invite');
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      if (!n || !/^@[a-z][a-z0-9-]*$/.test(n.text)) { r.diags.push(D('missing-name', 'error', n ? n.from : W[0].to, n ? n.to : W[0].to, 'invite whom? `invite @pat`')); return r; }
      this.extra(W, 2, r, 'invite takes one person');
      const name = n.text.slice(1);
      const taken = this.project.members.get(name);
      r.spans.push(sp(n, taken ? 'unknown' : 'person'));
      if (taken) { r.diags.push(D('name-taken', 'error', n.from, n.to, `\`${this.at(taken)}\` is in the project already`)); return r; }
      r.hints.push({ s: `puts \`@${name}\` in \`#project\`, as joining the project does. Every room links up to \`#project\`, so every room, runs too, reaches \`@${name}\` at once` });
      r.exec = () => { this.project.members.set(name, { kind: 'person', name, joined: this.t, room: this.project }); this.did(`\`#project/@${name}\` joined the project at ${clock(this.t)}. Rooms made before now reach \`@${name}\` too: they look it up through their link`); };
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
      r.hints.push({ s: 'prints the words and the task; click a line to put it at the prompt' });
      r.exec = () => {
        const li = (xs) => `<ol>${xs.map(([l, why]) => `<li><span class="vb-fill" data-fill="${esc(l)}">${esc(l)}</span>${why ? `<span class="why">${esc(why)}</span>` : ''}</li>`).join('')}</ol>`;
        this.raw(`<div class="vb-help">Rooms link to their parent. <code>@name</code> is looked up here, then in each room above, up to <code>#project</code>, when you use it; a name here hides one above. Words: <code>cd</code>, <code>who</code>, <code>ps</code>, <code>jobs</code>, <code>ls</code>, <code>summon prog [in #room] [as name]</code>, <code>dismiss name</code>, <code>fork #room</code>, <code>invite @person</code>, <code>@name input --field value</code>, <code>#room line</code>, <code>stop job</code>, <code>job N</code> to fill a hole, <code>wait 5m</code>, <code>clock on|off</code>, <code>awkward job case</code>, <code>clear</code>. Tab completes a name, or applies a fix. Click a line to put it at the prompt.<br>The task:${li(TASK)}The awkward cases, after the task:${li(AWKWARD)}</div>`, ['the task:', ...TASK.map(([l]) => '  ' + l), 'the awkward cases:', ...AWKWARD.map(([l]) => '  ' + l)].join('\n'));
      };
      return r;
    }
    readClear(text, W, here) {
      const r = this.res('clear');
      r.spans.push(sp(W[0], 'verb'));
      r.hints.push({ s: 'clears the scrollback' });
      r.exec = () => this.push({ kind: 'clear', html: '', text: '' });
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

    readAt(text, W, here) {
      const F = this.F;
      const r = this.res('at');
      const w0 = W[0];
      const name = w0.text.slice(1);
      const R = this.resolve(here, name);
      r.spans.push(sp(w0, this.roleOf(R.m), { info: R.m ? `${this.at(R.m)}: ${plain(this.whereWords(R))}` : undefined }));
      if (!R.m) {
        const msg = `\`@${name}\` reaches nothing from \`${this.path(here)}\`: not in ${this.chain(here).map((x) => '`' + this.path(x) + '`').join(' or ')}`;
        r.diags.push(D('reaches-nothing', 'error', w0.from, w0.to, msg, { hint: R.elsewhere.length ? `${R.elsewhere.map((m) => '`' + this.at(m) + '`').join(' and ')} ${R.elsewhere.length === 1 ? 'is' : 'are'} in a room beside or under you. Names look up, never down or across; say the room: \`${this.path(R.elsewhere[0].room)} ${text.trim()}\`` : null }));
        r.hints.push({ s: `\`@${name}\` → nothing.${R.elsewhere.length ? ` Not reached from here: ${R.elsewhere.map((m) => '`' + this.at(m) + '`').join(', ')}` : ''}`, bad: true });
        for (const w of W.slice(1)) r.spans.push(sp(w, 'text'));
        return r;
      }
      const m = R.m;
      const head = `\`@${name}\` → \`${this.at(m)}\` (${plain(this.whereWords(R))}${R.hides.length ? `; it hides ${R.hides.map((x) => '`' + this.at(x) + '`').join(', ')}` : ''})`;
      if (m.kind === 'person' || m.kind === 'agent') {
        for (const w of W.slice(1)) r.spans.push(sp(w, 'text'));
        const said = text.slice(w0.to).trim();
        r.hints.push({ s: `${head}: ${said ? `a message to ${m.kind === 'person' ? 'a person' : 'an agent'}'s inbox` : 'type a message after the name'}` });
        if (!said) return r;
        r.exec = () => this.did(`your message waits in \`${this.at(m)}\`'s inbox. Nothing runs; ${m.kind === 'person' ? 'they answer when they can' : 'it answers when its turn ends'}`);
        return r;
      }
      const inTok = W[1];
      if (!inTok || inTok.text === 'status') {
        if (inTok) r.spans.push(sp(inTok, 'keyword'));
        r.hints.push({ s: `${head}: reads its state` });
        this.extra(W, 2, r, 'status takes nothing');
        r.exec = () => {
          if (m.kind === 'step') { const st = m.job.run.steps[m.name]; this.did(`\`${this.at(m)}\`: ${m.program}, ${st ? st.status + (st.case ? ', ' + st.case : '') : 'answered'}`); return; }
          const u = this.users(m);
          this.did(`\`${this.at(m)}\` is \`${m.program} ${m.version}${m.argText ? ' ' + m.argText : ''}\`, ${this.busy(m).length ? 'working for ' + this.busy(m).join(', ') : 'idle'}; ${u.length ? `borrowed by ${u.map((x) => x.job.name).join(', ')}` : 'no run borrows it'}${m.last ? `; last \`${m.last}\`` : ''}. From \`${this.path(here)}\`, \`@${name}\` reaches it ${R.depth === 0 ? 'here' : `one room up or more, in \`${this.path(R.room)}\``}`);
        };
        return r;
      }
      const d = F.describe(m.program);
      const inp = d.inputs[inTok.text];
      if (!inp || inp.sentBy) {
        r.spans.push(sp(inTok, 'unknown'));
        const ins = Object.keys(d.inputs).filter((k) => !d.inputs[k].sentBy);
        r.diags.push(D('unknown-input', 'error', inTok.from, inTok.to, `\`${this.at(m)}\` runs ${m.program}; its inputs: ${ins.map((x) => '`' + x + '`').join(', ')}, or \`status\``));
        r.hints.push({ s: head });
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
      if (r.diags.length) { r.hints.push({ s: head }); return r; }
      if (m.kind === 'step') {
        const job = m.job;
        r.hints.push({ s: `${head}: sends to ${job.name}'s own step; its answer takes ${job.name}'s routes` });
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
      r.hints.push({ s: `${head}: sends \`${inTok.text} ${F.fmt(value)}\`${filled ? `, its head filled from ${filled}'s round` : ''}` });
      for (const u of notFor) r.hints.push({ s: `${u.job.name} borrows it, and ${this.round(u.job) ? `${u.job.name}'s head is \`${this.round(u.job)}\`` : `${u.job.name} has no head yet`}: this check is not for ${u.job.name}, so the answer comes back to you only and counts against nothing`, warn: true });
      for (const u of into) r.hints.push({ s: `${u.job.name} borrows it and its head is \`${value.head}\`: the answer goes to ${u.job.name}'s routes and counts against its caps`, warn: true });
      if (!users.length) r.hints.push({ s: 'no run borrows it now: its answer comes back to you' });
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
      for (const [n, m] of Object.entries(B.binds)) r.hints.push({ s: `\`@${n}\` → \`${this.at(m)}\` (${plain(this.whereWords(this.resolve(here, n)))}); bound when the run starts, borrowed, not owned` });
      for (const p of B.problems) r.hints.push({ s: `\`@${p.name}\` → nothing`, bad: true });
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
      r.hints.push({ s: `forks \`${path}\` under \`${this.path(here)}\`, with ${own.map((s) => '`@' + s + '`').join(' ')}${H.holes.length ? `. \`???\` stops ${name} when ${H.holes.map((h) => `${holeFrom(h)} answers ${h.answer}`).join(', ')}, and asks you; you have ${H.holes.map((h) => h.within).join(', ')}` : ''}` });
      r.exec = () => {
        if (!flow.lone || !flow.name) this.unnamed++;
        const holes = H.holes.map((h) => ({ ...h, from: holeFrom(h) }));
        const x = this.startJob({ flow, name, from: here, binds: B.binds, holes, line: text.trim() });
        if (!x.ok) { this.bad(x.message); return; }
        this.did(`[${this.jobs.size}] ${name}: forked \`${this.path(x.job.room)}\` with ${[...x.job.room.members.keys()].map((n) => '`@' + n + '`').join(' ')}${holes.length ? '. At `???` it stops and asks you' : ''}`);
      };
      return r;
    }

    readLand(text, r, st, name, here) {
      const F = this.F;
      const L = this.bindNames(LAND_SRC, here);
      const path = here === this.project ? `#${name}` : `${this.path(here)}/${name}`;
      if (L.problems.length) {
        for (const p of L.problems) r.diags.push(D('reaches-nothing', 'error', 0, text.length, `land routes to \`@${p.name}\`, and from \`${path}\` it reaches nothing`, { whole: true, hint: `summon it first: \`summon ${p.name}${p.name === 'review' ? ' --by @scout' : ''}\`` }));
        for (const p of L.problems) r.hints.push({ s: `land's \`@${p.name}\` → nothing from \`${path}\``, bad: true });
        return r;
      }
      r.hints.push({ s: `forks \`${path}\` under \`${this.path(here)}\`. land looks up from there, now: ${Object.entries(L.binds).map(([n, m]) => `\`@${n}\` → \`${this.at(m)}\``).join(', ')}. It owns \`@b\` and \`@ok\` and borrows the rest` });
      const args = Object.fromEntries(Object.entries(st.args).map(([k, x]) => [k, x.value]));
      r.exec = () => {
        const full = rewrite(LAND_SRC, L.reps).text;
        const lc = F.check(full, this.env());
        if (!lc.flow) { this.bad(`land did not check: ${lc.diagnostics.filter((g) => g.severity === 'error').map((g) => g.message).join('; ')}`); return; }
        const x = this.startJob({ flow: lc.flow, name, from: here, binds: L.binds, line: text.trim(), args });
        if (!x.ok) { this.bad(x.message); return; }
        this.did(`[${this.jobs.size}] ${name}: forked \`${this.path(x.job.room)}\`, a run of land. Its own steps: ${[...x.job.room.members.keys()].map((n) => '`' + this.path(x.job.room) + '/@' + n + '`').join(', ')}. Borrowed, looked up now: ${Object.entries(L.binds).map(([n, m]) => `\`@${n}\` = \`${this.at(m)}\``).join(', ')}`);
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
    F.define('land', LAND_OWNED);
    root.innerHTML = `
      <div class="vb">
        <div class="vb-scroll" role="log" aria-label="scrollback"></div>
        <div class="vb-prompt"><span class="vb-ps" aria-hidden="true"></span><div class="vb-box"><pre aria-hidden="true"></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" rows="1" aria-label="the prompt"></textarea></div></div>
        <div class="vb-hint" aria-live="polite"></div>
      </div>`;
    const $ = (s) => root.querySelector(s);
    const scroll = $('.vb-scroll');
    const input = $('textarea');
    const hl = $('.vb-box pre');
    const ps = $('.vb-prompt .vb-ps');
    const hint = $('.vb-hint');
    const W = new World(F);
    W.clockOn = true;
    const history = [];
    let hIndex = 0;
    let draft = '';

    const promptText = () => `${W.path(W.here)} $`;
    const append = (e) => {
      if (e.kind === 'clear') { scroll.innerHTML = ''; return; }
      const stick = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
      const el = document.createElement('div');
      if (e.kind === 'typed') { el.className = 'vb-typed'; el.dataset.fill = e.line; el.title = 'click to put this line back at the prompt'; el.innerHTML = e.html; }
      else if (e.kind === 'ev') { el.className = `vb-ev ${e.cls}`; el.innerHTML = `<span class="t">${clock(e.t)}</span><span>${e.html}</span>`; }
      else if (e.kind === 'raw') el.innerHTML = e.html;
      else { el.className = `vb-out ${e.cls}`; el.innerHTML = e.html; }
      scroll.appendChild(el);
      while (scroll.children.length > 1500) scroll.removeChild(scroll.firstChild);
      if (stick) scroll.scrollTop = scroll.scrollHeight;
    };

    const hintHtml = (h) => `<div class="${h.bad ? 'bad' : h.warn ? 'warn' : ''}">${prose(h.s)}</div>`;
    const statusLine = () => {
      const live = [...W.jobs.values()].filter((j) => j.run.status === 'running');
      const parts = live.map((j) => {
        const open = [...j.holes.values()].find((h) => h.open);
        const borrows = [...new Set(Object.values(j.binds))];
        return `\`${j.name}\` in \`${W.path(j.room)}\` ${open ? `waits at \`???\` for you, ${clock(Math.max(0, open.deadline - W.t))} left` : 'running'}${borrows.length ? `, borrows ${borrows.map((p) => '`' + W.at(p) + '`').join(' ')}` : ''}`;
      });
      for (const l of W.lanes.filter((x) => /\(ended\)/.test(x.forWhat))) parts.push(`\`${W.at(l.proc)}\` still working for ${l.forWhat}`);
      return `Running: ${parts.length ? parts.join(' · ') : 'nothing'}. It is ${clock(W.t)}${W.clockOn ? '' : ', clock stopped'}.`;
    };
    const sync = () => {
      const text = input.value;
      const a = W.read(text);
      hl.innerHTML = paint(text, a.spans) + '\n';
      ps.innerHTML = [esc(promptText()), ...text.split('\n').slice(1).map(() => `<span class="d">${' '.repeat(Math.max(1, promptText().length - 1))}&gt;</span>`)].join('\n');
      const rows = [];
      if (!text.trim()) rows.push({ s: `You are in \`${W.path(W.here)}\`${W.here.parent ? `, linked up to ${W.chain(W.here).slice(1).map((x) => '`' + W.path(x) + '`').join(' → ')}` : ', the top room'}. ${W.namesLine(W.here)}` });
      rows.push(...a.hints);
      for (const g of a.diags.filter((x) => x.severity !== 'note').slice(0, 3)) rows.push({ s: `${g.severity}: ${g.message}${g.hint ? ` (${g.hint})` : ''}${g.fix ? `. Tab applies the fix: \`${g.fix.text.trim()}\`` : ''}`, bad: g.severity === 'error', warn: g.severity === 'warning' });
      if (text.trim() && !a.diags.some((x) => x.severity === 'error') && a.exec) rows.push({ s: 'Enter runs it.' });
      hint.innerHTML = rows.map(hintHtml).join('') + `<div class="run">${prose(statusLine())}</div>`;
      return a;
    };

    const unsub = W.on((fresh) => { for (const e of fresh) append(e); sync(); });

    const enter = () => {
      const text = input.value;
      const room = W.here;
      if (text.trim()) {
        if (history[history.length - 1] !== text) history.push(text);
        hIndex = history.length;
        draft = '';
      }
      const a = W.read(text);
      W.push({ kind: 'typed', line: text, html: `<span class="vb-ps">${esc(`${W.path(room)} $`)}</span> ${paint(text, a.spans)}`, text: `${W.path(room)} $ ${text}` });
      input.value = '';
      if (text.trim()) {
        const errs = a.diags.filter((g) => g.severity === 'error');
        if (errs.length) for (const g of errs) W.bad(`${g.message}${g.hint ? ` (${g.hint})` : ''}`);
        else if (a.exec) a.exec();
        else W.bad('there is nothing to run');
      }
      W.notify();
    };

    const complete = () => {
      const text = input.value;
      const at = input.selectionStart;
      const a = W.read(text);
      const fix = a.diags.find((g) => g.fix);
      if (fix) { input.value = text.slice(0, fix.fix.from) + fix.fix.text + text.slice(fix.fix.to); sync(); return; }
      const m = /[@#][\w/-]*$|[\w-]+$/.exec(text.slice(0, at));
      const pre = m ? m[0] : '';
      let items = [];
      if (pre.startsWith('@')) { const seen = new Set(); for (const x of W.chain(W.here)) for (const n of x.members.keys()) if (!seen.has(n)) { seen.add(n); items.push('@' + n); } }
      else if (pre.startsWith('#')) items = W.roomNames();
      else items = ['cd', 'who', 'ps', 'jobs', 'ls', 'summon', 'dismiss', 'fork', 'invite', 'wait', 'clock', 'help', 'clear', 'stop', 'awkward', ...F.programs().map((p) => p.name)];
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
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && history.length) {
        const before = input.value.slice(0, input.selectionStart);
        const after = input.value.slice(input.selectionEnd);
        if (e.key === 'ArrowUp' && before.includes('\n')) return;
        if (e.key === 'ArrowDown' && after.includes('\n')) return;
        e.preventDefault();
        if (hIndex === history.length) draft = input.value;
        hIndex = Math.max(0, Math.min(history.length, hIndex + (e.key === 'ArrowUp' ? -1 : 1)));
        input.value = hIndex === history.length ? draft : history[hIndex];
        sync();
      }
    };
    const onInput = () => sync();
    const onClick = (e) => {
      const f = e.target.closest('[data-fill]');
      if (!f) return;
      input.value = f.dataset.fill;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      sync();
    };
    const onUp = (e) => { if (!e.target.closest('[data-fill]') && !String(window.getSelection && window.getSelection())) input.focus(); };
    input.addEventListener('keydown', onKey);
    input.addEventListener('input', onInput);
    scroll.addEventListener('click', onClick);
    root.addEventListener('mouseup', onUp);

    W.out('fabsh, variant B: fork links. A room keeps a live link to the room it came from, so `@name` is looked up here, then in each room above, up to `#project`, at the moment you use it. The dim lines under the prompt say where each name lands before you press Enter. Type `help` for the words and the task.');
    W.notify();
    sync();
    input.focus();
    const timer = setInterval(() => { if (W.clockOn) W.tick(); }, 1000);

    root.__roomsB = W; // for a test harness: the world behind the screen
    return () => {
      clearInterval(timer);
      unsub();
      for (const j of W.jobs.values()) if (j.run.status === 'running') j.run.stop('the page switched variants');
      input.removeEventListener('keydown', onKey);
      input.removeEventListener('input', onInput);
      scroll.removeEventListener('click', onClick);
      root.removeEventListener('mouseup', onUp);
      style.remove();
      delete root.__roomsB;
    };
  };

  window.Variants = window.Variants || {};
  window.Variants.B = { name: 'fork links', mount, World };
})();
