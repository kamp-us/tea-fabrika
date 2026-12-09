// PROTOTYPE, never merged: three ways rooms could hold what a flow summons.
//
// variant-c.js: rooms as a file tree. B's live lookup is underneath (a name not found here is looked up in the room
// above, at the moment you use it), but nothing is implicit: `cd`, `ls`, `pwd` and `tree` walk the rooms, and any name
// can be written as a path, room first, then the member: `#land-7/@ci`, `../@ci`, `#land-7/t7/@b`. The look is a shell
// in tmux: one prompt over a scrollback, a live `tree` and `ps` beside it, and a status line. Every run goes through
// window.Flow (core.js); the room tree, name lookup, holes and borrowing live in this file.
(function () {
  'use strict';

  const ME = '@owner';
  const HOLE_STEP = /^h\d+$/;
  const VERBS = new Set(['cd', 'ls', 'pwd', 'tree', 'who', 'ps', 'jobs', 'summon', 'dismiss', 'stop', 'join', 'sleep', 'pause', 'resume', 'repeat', 'help', 'clear', 'cat', 'fork']);
  const KEYWORDS = new Set(['in', 'as', 'within', 'by', 'max', 'args', 'all', 'of', 'status']);
  const ENDS = new Set(['done', 'stopped']);
  const KIND_ROLE = { person: 'person', agent: 'agent', program: 'process', step: 'step' };

  const LAND = [
    '// land: one ticket, from first push to a yes from you. Saved before this demo.',
    'args --ticket number',
    'build --ticket $ticket as b    { pushed by head -> @review.check, stuck -> stopped }',
    '@review                        { approved -> @ci.check, changes max 2 -> b.fix }',
    '@ci                            { green -> a.question { text: "merge it?" }, red max 3 -> b.fix { head: sha, notes: [log] } }',
    'ask.question --who @owner as a { yes -> done, no -> stopped }',
  ].join('\n');

  // The task from the brief, written the way this variant needs it: explicit `cd` lines, paths where a name is far.
  const TASK = [
    'summon review --by @scout in #land-7',
    'cd #land-7',
    'summon ci',
    'land --ticket 7 as t7',
    '@ci check --head 3fa9c1e',
    'cd #bug-9',
    '@ci check --head 3fa9c1e',
    'build --ticket 9 as b { pushed -> ??? within 1h, stuck -> stopped } &',
    'j1 1',
    'summon ci',
    'cd #project',
    '@ci status',
    'cd #land-7',
    'dismiss ci',
    'stop t7',
  ];
  const AWKWARD = [
    { line: 'join @pat', why: 'a teammate joins after t7 was forked' },
    { line: 'ls #land-7/t7', why: 'does t7\'s room see @pat?' },
    { line: 'repeat #land-7/@ci', why: 'ci sends the same answer twice while a hole is open' },
    { line: '#land-7/@ci status', why: 'the far ci, by its path' },
    { line: 'sleep 1h', why: 'let an hour pass: an open hole runs out' },
    { line: 'tree', why: 'print the room tree here' },
  ];

  // ── small helpers ─────────────────────────────────────────────────────────────────────────────────────────

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  const durTicks = (s) => {
    const m = /^(\d+)(ms|s|m|h|d)$/.exec(s || '');
    if (!m) return null;
    const n = Number(m[1]);
    return Math.max(1, { ms: Math.ceil(n / 60000), s: Math.ceil(n / 60), m: n, h: n * 60, d: n * 1440 }[m[2]]);
  };
  const mins = (n) => (n >= 60 && n % 60 === 0 ? `${n / 60}h` : n >= 60 ? `${Math.floor(n / 60)}h ${n % 60}m` : `${n}m`);
  const lit = (v) => {
    if (Array.isArray(v)) return { list: v.map(lit) };
    if (v && typeof v === 'object') return { record: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, lit(x)])) };
    if (typeof v === 'number') return { number: v };
    return { text: String(v) };
  };
  const evalExpr = (e, value) => {
    if (!e) return undefined;
    if (e.path) {
      let cur = [value];
      let listy = false;
      for (const p of e.path) {
        if (p === '[]') { cur = cur.flatMap((x) => (Array.isArray(x) ? x : [])); listy = true; } else cur = cur.map((x) => (x == null ? undefined : x[p]));
      }
      return listy ? cur : cur[0];
    }
    if (e.text !== undefined) return e.text;
    if (e.number !== undefined) return e.number;
    if (e.list) return e.list.map((x) => evalExpr(x, value));
    if (e.record) return Object.fromEntries(Object.entries(e.record).map(([k, x]) => [k, evalExpr(x, value)]));
    return undefined;
  };
  const evalMap = (m, value) => (m ? Object.fromEntries(Object.entries(m).map(([k, e]) => [k, evalExpr(e, value)])) : value);
  const tokens = (text) => {
    const out = [];
    const re = /("[^"\n]*"?)|(\S+)/g;
    let m;
    while ((m = re.exec(text))) out.push({ text: m[0], from: m.index, to: m.index + m[0].length });
    return out;
  };

  // ── the world: rooms, members, jobs and the clock. No DOM, so a node harness can drive it line by line. ─────

  const makeWorld = (Flow, opts) => {
    opts = opts || {};
    const w = {
      t: 0, paused: false, jobs: new Map(), lanes: [], fresh: [], listeners: [], changed: new Set(), jobSeq: 0, inExec: false,
      laneSeed: opts.laneSeed || 11, seed: opts.seed || 42, jSeed: opts.jSeed || 2,
    };
    const touch = (id) => { if (w.inExec) w.changed.add(id); };
    const DESC = new Map();
    const desc = (p) => { if (!DESC.has(p)) DESC.set(p, Flow.describe(p)); return DESC.get(p); };
    const isScript = (p) => { const d = Flow.describe(p); return !!(d && d.script); };
    const answersOf = (p) => Object.keys(desc(p).answers);
    const inputsOf = (p) => Object.entries(desc(p).inputs).filter(([, x]) => !x.sentBy).map(([n]) => n);

    // rooms and members
    let roomSeq = 0;
    const mkRoom = (name, parent, more) => {
      const r = { id: ++roomSeq, name, parent, children: [], members: new Map(), made: w.t, kind: 'room', ...more };
      if (parent) parent.children.push(r);
      return r;
    };
    const addMember = (room, m) => { const x = { room, since: w.t, ...m }; room.members.set(x.name, x); return x; };
    w.root = mkRoom('project', null);
    addMember(w.root, { name: 'owner', kind: 'person', note: 'you' });
    addMember(w.root, { name: 'alex', kind: 'person' });
    addMember(w.root, { name: 'sam', kind: 'person' });
    addMember(w.root, { name: 'scout', kind: 'agent' });
    mkRoom('land-7', w.root);
    mkRoom('bug-9', w.root);
    w.cwd = w.root;

    const chainOf = (r) => { const out = []; for (let x = r; x; x = x.parent) out.unshift(x); return out; };
    const pathOf = (r) => (r === w.root ? '#project' : '#' + chainOf(r).slice(1).map((x) => x.name).join('/'));
    const mpath = (m) => `${pathOf(m.room)}/@${m.name}`;
    const allRooms = () => { const out = []; const walk = (r) => { out.push(r); r.children.forEach(walk); }; walk(w.root); return out; };
    const allMembers = () => allRooms().flatMap((r) => [...r.members.values()]);
    const isAbove = (a, b) => chainOf(b).includes(a);
    const upText = (n) => (n === 0 ? 'here' : `${plural(n, 'room')} up`);
    w.pathOf = pathOf;
    w.mpath = mpath;
    w.chainOf = chainOf;

    const roomAt = (spec, from) => {
      if (spec == null || spec === '') return { room: from };
      let cur;
      let segs;
      if (spec.startsWith('#')) { cur = w.root; segs = spec.slice(1).split('/'); if (segs[0] === 'project') segs.shift(); } else { cur = from; segs = spec.split('/'); }
      for (const s of segs) {
        if (s === '.') continue;
        if (s === '') return { error: `\`${spec}\` has an empty part` };
        if (s === '..') { if (!cur.parent) return { error: '`#project` is the top room; nothing is above it' }; cur = cur.parent; continue; }
        const next = cur.children.find((c) => c.name === s);
        if (!next) {
          const elsewhere = allRooms().filter((r) => r.name === s && r !== cur).map(pathOf);
          return { error: `\`${pathOf(cur)}\` has no room \`${s}\``, hint: elsewhere.length ? `Did you mean ${elsewhere.map((p) => '`' + p + '`').join(' or ')}?` : `Rooms in ${pathOf(cur)}: ${cur.children.map((c) => '`' + c.name + '`').join(', ') || 'none'}.` };
        }
        cur = next;
      }
      return { room: cur };
    };
    w.roomAt = roomAt;

    // A name, bare or as a path. Bare: here, then each room above, live. A path: exactly that room.
    const resolve = (ref, from) => {
      const m = /^(?:(.*)\/)?@([A-Za-z0-9_-]*)$/.exec(ref);
      if (!m) return { error: `\`${ref}\` is not a name; a name is \`@name\` or a path like \`#land-7/@ci\`` };
      const [, spec, name] = m;
      if (!name) return { error: '`@` who? a name follows it' };
      if (spec != null) {
        // a path typed on a line is read from where you typed it, even when the line forks a run room below
        const r = roomAt(spec, from.virtual ? from.parent : from);
        if (r.error) return { ...r, name, spec };
        const mem = r.room.members.get(name);
        if (!mem) {
          const has = [...r.room.members.keys()].map((n) => '`@' + n + '`');
          return { error: `\`${pathOf(r.room)}\` has no \`@${name}\``, hint: has.length ? `It has ${has.join(', ')}.` : 'It has no members of its own.', name, spec, room: r.room };
        }
        return { member: mem, how: 'path', name, spec, room: r.room, up: null, hidden: [] };
      }
      let found = null;
      let up = 0;
      const hidden = [];
      for (let r = from, k = 0; r; r = r.parent, k++) {
        const mem = r.members.get(name);
        if (mem) { if (!found) { found = mem; up = k; } else hidden.push(mem); }
      }
      const elsewhere = allMembers().filter((x) => x.name === name && !isAbove(x.room, from));
      if (!found) {
        return {
          error: `\`@${name}\` reaches nothing from \`${pathOf(from)}\`: no \`@${name}\` here${from.parent ? ' or in any room above' : ', and nothing is above #project'}`,
          hint: elsewhere.length ? `${elsewhere.length === 1 ? 'One lives' : elsewhere.length + ' live'} off your path: ${elsewhere.map((x) => '`' + mpath(x) + '`').join(', ')}. Write the path you mean.` : null,
          name, elsewhere,
        };
      }
      return { member: found, how: up === 0 ? 'here' : 'above', up, hidden, elsewhere, name };
    };
    w.resolve = resolve;
    const howText = (res, from) => {
      if (res.how === 'path') return 'by its path';
      if (res.how === 'here') return `here, in \`${pathOf(from)}\``;
      return `found ${upText(res.up)}, in \`${pathOf(res.member.room)}\``;
    };
    const resHint = (ref, res, from) => {
      if (res.error) return { tone: 'bad', text: `\`${ref} -> nothing\`: ${res.error.replace(/^`[^`]*` /, '')}.${res.hint ? ' ' + res.hint : ''}` };
      const hid = res.hidden && res.hidden.length ? ` It hides ${res.hidden.map((x) => '`' + mpath(x) + '`').join(', ')}.` : '';
      return { tone: 'ok', text: `\`${ref} -> ${mpath(res.member)}\` ${howText(res, from)}.${hid}` };
    };

    // output
    const emit = (item) => { w.fresh.push({ t: w.t, ...item }); };
    const say = (text, tone) => emit({ kind: 'say', text, tone: tone || 'ok' });
    const ev = (job, text, tone) => emit({ kind: 'event', job, text, tone: tone || '' });
    const flush = () => { const f = w.fresh; w.fresh = []; for (const fn of w.listeners.slice()) fn(f); };
    w.on = (fn) => { w.listeners.push(fn); return () => { w.listeners = w.listeners.filter((x) => x !== fn); }; };
    const env = () => ({
      jobs: Object.fromEntries([...w.jobs].map(([n, j]) => [n, j.run])),
      people: allMembers().filter((m) => m.kind === 'person' || m.kind === 'agent').map((m) => '@' + m.name),
      agents: ['@scout'], me: ME,
    });

    // ── who works for whom ──
    const runningJobs = () => [...w.jobs.values()].filter((j) => j.run.status === 'running');
    const borrowersOf = (m) => runningJobs().filter((j) => Object.values(j.bindings).includes(m));
    const stepFor = (job, m) => Object.keys(job.bindings).find((s) => job.bindings[s] === m);
    const routesTo = (job, m) => {
      const s = stepFor(job, m);
      return job.run.flow.routes.filter((r) => !HOLE_STEP.test(r.from) && r.sends.some((x) => x.to === s)).map((r) => `${nameIn(job, r.from)}.${r.answer} -> ${mpath(m)}.${r.sends.find((x) => x.to === s).input}`);
    };
    const workOf = (m) => {
      const out = [];
      for (const j of runningJobs()) {
        const s = stepFor(j, m);
        const st = s && j.run.steps[s];
        const msg = st && (st.work ? st.lastInput : st.inbox[0]);
        if (msg) out.push({ for: j.name, what: `${msg.input} ${Flow.fmt(msg.value)}` });
      }
      for (const l of w.lanes) if (l.member === m && l.run.status === 'running') out.push({ for: l.for ? `${l.for}, which ended` : 'you', what: `${l.input} ${Flow.fmt(l.value)}`, leftover: !!l.for });
      return out;
    };
    const memberAnn = (m) => {
      if (m.kind === 'person') return `person${m.note ? ', ' + m.note : ''}${m.joined ? `, joined the project at tick ${m.since}` : ''}`;
      if (m.kind === 'agent') return 'agent';
      if (m.kind === 'step') {
        const j = w.jobs.get(m.job);
        const st = j && j.run.steps[m.name];
        return `step of ${m.job}, runs ${m.program}${st ? `, ${st.status}${st.case ? ' ' + st.case : ''}` : ''}`;
      }
      const work = workOf(m);
      return `program ${m.program} ${m.version}${m.argText ? ' ' + m.argText : ''}, ${work.length ? work.map((x) => `working for ${x.for}`).join(', ') : 'idle'}`;
    };

    // ── names inside a job ──
    const nameIn = (job, step) => (HOLE_STEP.test(step) ? `hole ${step.slice(1)}` : job.bindings[step] ? mpath(job.bindings[step]) : '@' + step);
    const targetIn = (job, to) => {
      if (ENDS.has(to) || to === 'you') return to;
      const [s, i] = to.split('.');
      return HOLE_STEP.test(s) ? `hole ${s.slice(1)}` : `${nameIn(job, s)}.${i}`;
    };
    const holeWords = (s) => String(s).replace(/\bh(\d+)\b(\.question)?/g, 'hole $1');

    // ── flows: paths, `@name` and holes, rewritten into the owned form core.js reads ──
    const SCAN = /(\/\/[^\n]*)|("[^"\n]*"?)|(\?\?\?)((?:[ \t]+within[ \t]+[0-9]+[a-z]*)?)|((?:#[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*\/|(?:\.\.?\/)+(?:[a-z0-9][a-z0-9-]*\/)*|(?:[a-z0-9][a-z0-9-]*\/)+)?@[A-Za-z0-9_-]*)(?:\.([A-Za-z_][A-Za-z0-9_]*))?|(->)|(\{)|(\})|(&)|(\n)|(;)|(--[A-Za-z0-9_-]+)/g;
    const declOfMember = (m, input) => `${m.program}${input ? '.' + input : ''}${m.argText ? ' ' + m.argText : ''} as ${m.name}`;

    const prepFlow = (text, room) => {
      const refs = [];
      const holes = [];
      const amps = [];
      let depth = 0;
      let atStart = true;
      let prev = null;
      let last = 0;
      SCAN.lastIndex = 0;
      let m;
      while ((m = SCAN.exec(text))) {
        if (/\S/.test(text.slice(last, m.index))) { atStart = false; prev = 'word'; }
        last = m.index + m[0].length;
        if (m[1]) continue;
        if (m[2]) { atStart = false; prev = 'word'; continue; }
        if (m[3]) {
          const within = m[4] ? m[4].trim().split(/\s+/)[1] : null;
          holes.push({ from: m.index, to: m.index + 3, end: last, within, ok: prev === '->' || prev === '&' });
          atStart = false; prev = 'word'; continue;
        }
        if (m[5] !== undefined) {
          const role = prev === '->' || prev === '&' ? 'target' : atStart && depth === 0 ? 'head' : prev === 'flag' ? 'value' : 'other';
          refs.push({ text: m[5], from: m.index, to: m.index + m[5].length, input: m[6] || null, role });
          atStart = false; prev = 'word'; continue;
        }
        if (m[7]) { prev = '->'; continue; }
        if (m[8]) { depth++; prev = '{'; atStart = false; continue; }
        if (m[9]) { depth = Math.max(0, depth - 1); prev = '}'; continue; }
        if (m[10]) { amps.push({ from: m.index, depth }); prev = '&'; continue; }
        if (m[11]) { if (depth === 0) atStart = true; continue; }
        if (m[12]) { if (depth === 0) atStart = true; prev = ';'; continue; }
        if (m[13]) { prev = 'flag'; atStart = false; continue; }
      }
      const diags = [];
      const spans = [];
      const reps = [];
      const hiddenLines = [];
      const hints = [];
      const names = new Map();
      // background: a last `&` at the top level
      let bg = false;
      const lastAmp = amps[amps.length - 1];
      if (lastAmp && lastAmp.depth === 0 && !/\S/.test(text.slice(lastAmp.from + 1))) {
        bg = true;
        reps.push({ from: lastAmp.from, to: lastAmp.from + 1, text: '', kind: 'amp' });
        spans.push({ from: lastAmp.from, to: lastAmp.from + 1, role: 'op', info: '& runs it in the background. Here every run is a job in its own room, so the prompt is yours either way' });
      }
      for (const r of refs) {
        const at = r.text.lastIndexOf('@');
        const roomPart = at > 0 ? { from: r.from, to: r.from + at } : null;
        const handle = { from: r.from + at, to: r.to };
        if (r.role === 'value') {
          const res = resolve(r.text, room);
          if (roomPart) { reps.push({ from: r.from, to: r.to, text: '@' + r.text.slice(at + 1), kind: 'value', ref: r }); spans.push({ ...roomPart, role: 'room' }); }
          spans.push({ ...handle, role: res.member ? KIND_ROLE[res.member.kind] : 'unknown', info: res.member ? mpath(res.member) : res.error, err: res.member ? null : 'error' });
          if (res.error) diags.push({ severity: 'error', from: r.from, to: r.to, message: res.error, hint: res.hint });
          continue;
        }
        if (r.role === 'other') {
          diags.push({ severity: 'error', from: r.from, to: r.to, message: 'a name goes at the start of a line, after `->` or `&`, or after a flag' });
          spans.push({ from: r.from, to: r.to, role: 'unknown', err: 'error' });
          continue;
        }
        const res = resolve(r.text, room);
        r.res = res;
        let bad = null;
        if (res.error) bad = { message: res.error, hint: res.hint };
        else if (res.member.kind === 'person' || res.member.kind === 'agent') bad = { message: `\`${mpath(res.member)}\` is ${res.member.kind === 'person' ? 'a person' : 'an agent'}; a flow asks a person through ask: \`ask.question --who @${res.member.name} as a\`` };
        else if (res.member.kind === 'step') bad = { message: `\`${mpath(res.member)}\` is a step of ${res.member.job}; only ${res.member.job} routes to its own steps` };
        else if (names.has(res.member.name) && names.get(res.member.name).member !== res.member) {
          bad = { message: `two different \`@${res.member.name}\` on one line: \`${mpath(names.get(res.member.name).member)}\` and \`${mpath(res.member)}\`. A run names its steps by plain name, so one run cannot hold both` };
        }
        if (roomPart) spans.push({ ...roomPart, role: 'room', info: res.room ? pathOf(res.room) : res.error, err: res.error && !res.room ? 'error' : null });
        spans.push({ ...handle, role: bad ? 'unknown' : KIND_ROLE[res.member.kind], info: bad ? bad.message : `${mpath(res.member)}, ${howText(res, room).replace(/`/g, '')}; borrowed, not owned`, err: bad ? 'error' : null });
        if (bad) {
          diags.push({ severity: 'error', from: r.from, to: r.to, message: bad.message, hint: bad.hint });
          reps.push({ from: r.from, to: r.to, text: r.text.slice(at + 1) || 'x', kind: 'ref', ref: r, bad: true });
          continue;
        }
        const nm = res.member.name;
        if (!names.has(nm)) { names.set(nm, { member: res.member, refs: [], head: null, input: null, res }); hints.push(resHint(r.text, res, room)); }
        const e = names.get(nm);
        e.refs.push(r);
        if (r.role === 'head' && !e.head) e.head = r;
        if (r.input && !e.input) e.input = r.input;
      }
      for (const e of names.values()) {
        const input = e.input || inputsOf(e.member.program)[0];
        for (const r of e.refs) {
          if (r === e.head) reps.push({ from: r.from, to: r.to + (r.input ? r.input.length + 1 : 0), text: declOfMember(e.member, input), kind: 'ref', ref: r });
          else reps.push({ from: r.from, to: r.to, text: e.member.name, kind: 'ref', ref: r });
        }
        if (!e.head) hiddenLines.push({ text: declOfMember(e.member, input), rep: { from: e.refs[0].from, to: e.refs[0].to, kind: 'ref', ref: e.refs[0] } });
      }
      holes.forEach((h, i) => {
        const n = i + 1;
        h.n = n;
        spans.push({ from: h.from, to: h.to, role: 'hole', info: `hole ${n}: when this answer comes, the job stops here and asks you where it goes` });
        if (!h.ok) diags.push({ severity: 'error', from: h.from, to: h.to, message: 'a hole `???` stands where a target goes, after `->`' });
        if (!h.within) {
          diags.push({ severity: 'error', from: h.from, to: h.to, message: 'a hole needs a time limit: if nobody picks, the job has to know when to give up.', hint: 'Add `within 1h`; when it runs out, the job stops.', fix: { from: h.to, to: h.to, text: ' within 1h' } });
        } else if (!durTicks(h.within)) diags.push({ severity: 'error', from: h.to, to: h.end, message: `\`${h.within}\` is not a duration, like \`30m\` or \`1h\`` });
        reps.push({ from: h.from, to: h.to, text: `h${n}.question { text: "hole ${n}" }${h.within ? '' : ' within 1h'}`, kind: 'hole', hole: h });
        hiddenLines.push({ text: `ask.question --who ${ME} as h${n} { yes -> stopped, no -> stopped, timeout -> stopped }`, rep: { from: h.from, to: h.to, kind: 'hole', hole: h } });
      });
      // the owned-form text core.js reads, and how to map its positions back
      reps.sort((a, b) => a.from - b.from);
      let eng = '';
      let s = 0;
      const segs = [];
      for (const r of reps) {
        if (r.from > s) { segs.push({ s, t: eng.length, len: r.from - s, same: true }); eng += text.slice(s, r.from); }
        segs.push({ s: r.from, sTo: r.to, t: eng.length, len: r.text.length, same: false, rep: r });
        eng += r.text;
        s = r.to;
      }
      if (s < text.length) { segs.push({ s, t: eng.length, len: text.length - s, same: true }); eng += text.slice(s); }
      const hidden = [];
      for (const h of hiddenLines) { const add = '\n' + h.text; hidden.push({ t: eng.length, len: add.length, rep: h.rep }); eng += add; }
      const back = (p, end) => {
        for (const g of segs) {
          const inside = end ? p > g.t && p <= g.t + g.len : p >= g.t && p < g.t + g.len;
          if (!inside && !(g.len === 0 && p === g.t)) continue;
          if (g.same) return { at: g.s + (p - g.t) };
          return { at: end ? g.sTo : g.s, rep: g.rep };
        }
        for (const h of hidden) if (p >= h.t && p <= h.t + h.len) return { at: end ? h.rep.to : h.rep.from, rep: h.rep, hidden: true };
        const lastSeg = segs[segs.length - 1];
        return { at: lastSeg ? (lastSeg.same ? lastSeg.s + lastSeg.len : lastSeg.sTo) : 0 };
      };
      return { text, eng, back, refs, holes, names, bg, diags, spans, hints };
    };
    w.prepFlow = prepFlow;

    // core's read of the rewritten text, mapped back onto what the person typed
    const checkPrepped = (P) => {
      const E = env();
      const c = Flow.check(P.eng, E);
      const roles = Flow.roles(P.eng, E);
      const spans = [];
      for (const sp of roles) {
        const a = P.back(sp.from, false);
        const b = P.back(sp.to, true);
        if (a.rep || b.rep || a.hidden) continue;
        spans.push({ ...sp, from: a.at, to: b.at });
      }
      const diags = [];
      for (const d of c.diagnostics || []) {
        const a = P.back(d.from, false);
        const b = P.back(Math.max(d.to, d.from), true);
        const rep = a.rep || b.rep;
        if (rep && rep.bad) continue;
        if (rep && P.diags.some((x) => x.severity === 'error' && x.from === rep.from)) continue;
        const md = { ...d, from: a.at, to: Math.max(a.at, b.at), message: holeWords(d.message), hint: d.hint ? holeWords(d.hint) : d.hint };
        if (d.fix) {
          const fa = P.back(d.fix.from, false);
          const fb = P.back(d.fix.to, true);
          if (fa.rep || fb.rep) delete md.fix; else md.fix = { ...d.fix, from: fa.at, to: Math.max(fa.at, fb.at) };
        }
        diags.push(md);
      }
      return { c, spans: [...spans, ...P.spans].sort((p, q) => p.from - q.from), diags: [...diags, ...P.diags].sort((p, q) => p.from - q.from) };
    };

    // ── holes: what fits, from the line and from every declaration ──
    const fmtArg = (v) => (typeof v === 'number' ? String(v) : /^@/.test(String(v)) ? v : JSON.stringify(v));
    const bodyOf = (s) => {
      const args = Object.entries(s.args || {}).map(([k, x]) => `--${k} ${'value' in x ? fmtArg(x.value) : '$' + x.arg}`);
      return `${s.program}${args.length ? ' ' + args.join(' ') : ''}`;
    };
    const optionWords = (o, ctx) => {
      const map = o.mapText ? ' ' + o.mapText : '';
      if (o.end) return { target: o.end, note: `ends ${ctx.name} as ${o.end}` };
      const c = o.cand;
      if (c.kind === 'summoned' && c.reach) return { target: `@${c.member.name}.${o.input}${map}`, note: `borrow \`@${c.member.name} -> ${mpath(c.member)}\`, ${howText(c.reach, ctx.room).replace(/`/g, '')}; not owned` };
      if (c.kind === 'summoned') return { target: `${mpath(c.member)}.${o.input}${map}`, note: `borrow the ${c.program} summoned in \`${pathOf(c.member.room)}\`. It is not above \`${pathOf(ctx.room)}\`, so only its path reaches it` };
      if (c.kind === 'bound') return { target: `${mpath(c.member)}.${o.input}${map}`, note: 'already on this line, borrowed' };
      if (c.kind === 'line') return { target: `${c.step}.${o.input}${map}`, note: `already on this line, owned by ${ctx.name}` };
      return { target: `${c.program}.${o.input}${map}`, note: `start a new \`${c.body}\`, owned by ${ctx.name}, as \`${ctx.roomPath}/@${c.program}\`` };
    };
    const holeTargets = (ctx, from, answer) => {
      const fromStep = ctx.steps[from];
      const cands = [];
      for (const [name, s] of Object.entries(ctx.steps)) {
        if (name === from || HOLE_STEP.test(name)) continue;
        const body = bodyOf(s);
        if (body.includes('$')) continue;
        cands.push({ kind: ctx.bindings[name] ? 'bound' : 'line', step: name, body, program: s.program, member: ctx.bindings[name] || null });
      }
      const bound = new Set(Object.values(ctx.bindings));
      for (const m of allMembers()) {
        if (m.kind !== 'program' || bound.has(m)) continue;
        const r = resolve('@' + m.name, ctx.room);
        cands.push({ kind: 'summoned', member: m, reach: r.member === m ? r : null, body: `${m.program}${m.argText ? ' ' + m.argText : ''}`, program: m.program });
      }
      for (const p of Flow.programs()) {
        if (p.script || p.host === 'person' || p.host === 'acp' || p.host === 'fabsh') continue;
        const flags = [];
        let ok = true;
        for (const [k, ty] of Object.entries(p.args)) { if (ty === 'person') flags.push(`--${k} ${ME}`); else ok = false; }
        if (ok) cands.push({ kind: 'new', program: p.name, body: `${p.name}${flags.length ? ' ' + flags.join(' ') : ''}` });
      }
      const text = cands.map((c, i) => `${c.body} as o${i}`).join('\n') + `\n${bodyOf(fromStep)} as src { ${answer} -> `;
      let items = [];
      try { items = Flow.complete(text, text.length).items; } catch (e) { items = []; }
      const out = [];
      for (const it of items) {
        const mm = /^o(\d+)\.(\w+)$/.exec(it.label);
        if (!mm) continue;
        out.push({ cand: cands[Number(mm[1])], input: mm[2], mapText: it.insert.slice(it.label.length).trim(), fit: it.fit });
      }
      const rank = (o) => (o.cand.kind === 'summoned' ? (o.cand.reach ? 0 : 1) : o.cand.kind === 'bound' ? 2 : o.cand.kind === 'line' ? 3 : 4);
      out.sort((a, b) => rank(a) - rank(b) || (a.cand.member && b.cand.member ? mpath(a.cand.member).localeCompare(mpath(b.cand.member)) : 0));
      for (const e of ['stopped', 'done']) out.push({ end: e });
      return out.map((o, i) => ({ ...o, n: i + 1, ...optionWords(o, ctx) }));
    };

    // ── jobs: a run is a room ──
    const DECLS = {};
    const declFor = (flow, program) => {
      if (!DECLS[program]) DECLS[program] = Flow.run(clone(flow), {}, { name: 'probe' }).decls[program];
      return DECLS[program];
    };
    // core.js runs a flow it read once; a hole adds a route after the run started, so these two reach into the run.
    const addStep = (run, name, program, args, flowWithIt) => {
      run.decls[program] = run.decls[program] || declFor(flowWithIt, program);
      run.flow.steps[name] = { program, version: run.decls[program].version, input: null, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, { value: v }])), timeout: null };
      run.steps[name] = { name, program, args: { ...args }, status: 'idle', case: null, value: null, inbox: [], work: null, handled: 0, owed: 0, journal: 0, flags: {}, child: null, childState: null, childSeen: 0, question: null };
    };
    const setRoute = (run, from, answer, sends, text) => {
      run.flow.routes = run.flow.routes.filter((r) => !(r.from === from && r.answer === answer));
      run.flow.routes.push({ id: `${from}.${answer}`, from, answer, max: null, by: null, text: text || `${answer} -> ...`, sends, status: 'ok' });
    };
    const borrowedWork = (job) => {
      const out = [];
      for (const [s, m] of Object.entries(job.bindings)) {
        const st = job.run.steps[s];
        const msg = st && (st.work ? st.lastInput : st.inbox[0]);
        if (msg) out.push({ step: s, member: m, input: msg.input, value: msg.value, case: st.case });
      }
      const onWay = job.run.pending.filter((p) => job.bindings[p.to]).map((p) => ({ member: job.bindings[p.to], input: p.input, value: p.value }));
      return { work: out, onWay };
    };

    const startJob = (o) => {
      const room = mkRoom(o.name, o.home, { kind: 'run', job: o.name });
      let run;
      try { run = Flow.run(clone(o.flow), o.args || {}, { name: o.name, seed: o.seed }); } catch (e) { room.parent.children.pop(); return { error: e.message }; }
      const job = {
        name: o.name, room, home: o.home, run, typed: o.typed, program: o.program || null, bindings: o.bindings, owned: o.owned,
        holes: [], line: o.line || null, started: w.t, ended: null, leftover: [], heard: [], snap: null, bg: o.bg,
      };
      for (const s of o.owned) addMember(room, { name: s, kind: 'step', program: run.flow.steps[s].program, job: o.name });
      for (const h of o.holes || []) {
        const r = run.flow.routes.find((x) => x.sends.some((y) => y.to === 'h' + h.n));
        job.holes.push({ n: h.n, step: 'h' + h.n, from: r.from, answer: r.answer, within: h.within || '1h', ticks: durTicks(h.within || '1h'), state: 'armed', queue: [], value: null, options: null });
      }
      job.unsub = run.on((s, fresh) => onRun(job, fresh));
      w.jobs.set(o.name, job);
      touch(pathOf(room));
      return { job };
    };

    const onRun = (job, fresh) => {
      for (const e of fresh) {
        if (e.kind === 'start' || e.kind === 'arrive' || e.kind === 'inject' || e.kind === 'stop') continue;
        if (e.kind === 'progress') {
          if (HOLE_STEP.test(e.step) && e.case === 'waiting') holeAsks(job, e.step);
          continue;
        }
        if (e.kind === 'fact') { ev(job.name, holeWords(e.says).replace(/@owner is away; (\S+) passes with no reply/, '$1 passed and you did not pick.'), 'dim'); continue; }
        if (e.kind === 'send') { ev(job.name, `you sent \`${nameIn(job, e.step)}.${e.input} ${Flow.fmt(e.value)}\`${e.filled && Object.keys(e.filled).length ? ` (${Object.keys(e.filled).join(', ')} filled from ${job.name}'s round)` : ''}.`); continue; }
        if (e.kind === 'reply') { if (!HOLE_STEP.test(e.step)) ev(job.name, `you answered \`${nameIn(job, e.step)}\`: \`${e.answer}\`.`); continue; }
        if (e.kind === 'end') { jobEnded(job, e, fresh); continue; }
        if (e.kind !== 'answer') continue;
        if (HOLE_STEP.test(e.step)) {
          const h = job.holes.find((x) => x.step === e.step);
          if (e.case === 'timeout' && h) { h.state = 'timed out'; ev(job.name, `hole ${h.n}, \`${nameIn(job, h.from)}.${h.answer} -> ???\`, ran out: nobody picked within ${h.within}. The job goes to \`stopped\`.`, 'bad'); }
          continue;
        }
        const holeTo = (e.to || []).map((x) => x.split('.')[0]).find((x) => HOLE_STEP.test(x));
        if (e.mark === 'routed' && holeTo) { const h = job.holes.find((x) => x.step === holeTo); if (h) h.queue.push(e.value); }
        const mem = job.bindings[e.step];
        const heard = e.note && /^heard: /.test(e.note) ? e.note.slice(7) : null;
        if (mem && e.case !== 'error') {
          if (!heard) mem.last = { case: e.case, value: e.value, job: job.name, step: e.step };
          job.heard.push({ member: mem, case: e.case, value: e.value, mark: e.mark, heard, cap: e.cap, t: w.t, again: e.note === 'the same answer again' });
        }
        ev(job.name, answerLine(job, e, heard, holeTo), e.mark === 'late' || e.mark === 'dropped' ? 'dim' : e.mark === 'unrouted' ? 'bad' : '');
        if (mem && !heard && e.case !== 'error' && e.note !== 'the same answer again') broadcast(mem, e.case, e.value, `${mpath(mem)} answered ${job.name}`, job);
      }
    };
    const answerLine = (job, e, heard, holeTo) => {
      const who = nameIn(job, e.step);
      const v = `${e.case}${e.value && Object.keys(e.value).length ? ' ' + Flow.fmt(e.value) : ''}`;
      const cap = e.cap ? `, ${e.cap.used} of max ${e.cap.max}` : '';
      const again = e.note === 'the same answer again' ? ' again' : '';
      if (heard) {
        const src = heard.replace(/^.*answered /, '');
        const about = /about (\S+),/.exec(String(e.why || ''));
        if (e.mark === 'late') return `${job.name} heard \`${who}\` answer \`${v}\` (for ${src}): not for ${job.name}. It is about ${about ? about[1] : 'another head'}, and ${job.name}'s head is ${job.run.round.value}, so ${job.name} records it and does not count it.`;
        if (e.mark === 'routed') return `${job.name} heard \`${who}\` answer \`${v}\` (for ${src}), and it is about ${job.name}'s own head, so ${job.name} counts it: sent to ${e.to.map((x) => '`' + targetIn(job, x) + '`').join(' and ')}${cap}.`;
        return `${job.name} heard \`${who}\` answer \`${v}\` (for ${src}): ${e.mark}, ${holeWords(e.why || '')}.`;
      }
      if (e.mark === 'routed' && holeTo) return `\`${who}\` answered \`${v}\`${again}. That route is a hole, so ${job.name} stops there and asks you.`;
      if (e.mark === 'routed') return `\`${who}\` answered \`${v}\`${again}, sent to ${e.to.map((x) => '`' + targetIn(job, x) + '`').join(' and ')}${cap}.`;
      if (e.mark === 'late') return `\`${who}\` answered \`${v}\`${again}: late, ${e.why}.`;
      if (e.mark === 'dropped') return `\`${who}\` answered \`${v}\`${again}: dropped, ${holeWords(e.why || '')}.${holeTo || /same answer/.test(e.why || '') ? ' An open hole asks once.' : ''}`;
      return `\`${who}\` answered \`${v}\`${again}: nothing takes it (${holeWords(e.why || '')}).`;
    };

    // A summoned program is one process: what it answers reaches every run that borrows it. A run with `by head` keeps
    // an answer only when it is about its current head; a run without a key cannot tell, so it hears only its own sends.
    const broadcast = (mem, kase, value, src, fromJob) => {
      for (const j of borrowersOf(mem)) {
        if (j === fromJob) continue;
        const step = stepFor(j, mem);
        if (!j.run.flow.key) { j.heard.push({ member: mem, case: kase, value, mark: 'deaf', heard: src, t: w.t }); continue; }
        if (j.run.round.value == null) { ev(j.name, `${j.name} heard \`${mpath(mem)}\` answer \`${kase} ${Flow.fmt(value)}\` (${src.replace(/^.*answered /, 'for ')}): not for ${j.name}, which has no head yet.`, 'dim'); j.heard.push({ member: mem, case: kase, value, mark: 'late', heard: src, t: w.t }); continue; }
        j.run.outside.push({ at: j.run.t + 1, step, case: kase, value: { ...value }, note: `heard: ${src}`, late: true });
      }
    };

    const holeCtx = (job) => ({
      name: job.name, room: job.room, roomPath: pathOf(job.room), bindings: job.bindings,
      steps: Object.fromEntries(Object.entries(job.run.flow.steps).filter(([n]) => !HOLE_STEP.test(n))),
    });
    const holeAsks = (job, step) => {
      const h = job.holes.find((x) => x.step === step);
      if (!h) return;
      h.value = h.queue.length ? h.queue.shift() : h.value;
      h.state = 'asking';
      h.openedAt = w.t;
      h.deadline = w.t + h.ticks;
      h.options = holeTargets(holeCtx(job), h.from, h.answer);
      emit({ kind: 'ask', job: job.name, text: `\`${nameIn(job, h.from)}\` answered \`${h.answer} ${Flow.fmt(h.value)}\`. Hole ${h.n}, \`${nameIn(job, h.from)}.${h.answer} -> ???\`, asks you where it goes. Pick within ${h.within}, by tick ${h.deadline}:`, options: h.options, pick: `${job.name} 1` });
    };
    const newHole = (job, from, answer, within, flowWithAsk) => {
      const n = job.holes.length + 1;
      const step = 'h' + n;
      addStep(job.run, step, 'ask', { who: ME }, flowWithAsk);
      job.run.flow.steps[step].timeout = within;
      setRoute(job.run, from, answer, [{ to: step, input: 'question', map: { text: { text: `hole ${n}` } }, within }], `${answer} -> ??? within ${within}`);
      for (const a of ['yes', 'no', 'timeout']) setRoute(job.run, step, a, [{ end: 'stopped', map: null }], `${a} -> stopped`);
      const h = { n, step, from, answer, within, ticks: durTicks(within), state: 'armed', queue: [], value: null, options: null };
      job.holes.push(h);
      return h;
    };
    const askFlow = () => Flow.check(`ask.question --who ${ME} as o { yes -> stopped, no -> stopped }`).flow;

    const applyPick = (job, h, opt) => {
      const run = job.run;
      let send;
      let added = null;
      if (opt.end) send = { end: opt.end, map: null };
      else {
        const c = opt.cand;
        const fromS = run.flow.steps[h.from];
        const routes = [`${h.answer} -> o.${opt.input}${opt.mapText ? ' ' + opt.mapText : ''}`, ...answersOf(fromS.program).filter((a) => a !== h.answer).map((a) => `${a} -> stopped`)];
        const text = `${c.body} as o { ${answersOf(c.program).map((a) => `${a} -> stopped`).join(', ')} }\n${bodyOf(fromS)} as src { ${routes.join(', ')} }`;
        const synth = Flow.check(text);
        const r = synth.flow && synth.flow.routes.find((x) => x.from === 'src' && x.answer === h.answer);
        if (!r) return { error: `core.js would not take \`${opt.target}\` here: ${(synth.diagnostics || []).map((d) => d.message).join('; ')}` };
        let stepName;
        if (c.kind === 'line' || c.kind === 'bound') stepName = c.step;
        else {
          const base = c.kind === 'summoned' ? c.member.name : c.program;
          stepName = base;
          for (let k = 2; run.steps[stepName]; k++) stepName = `${base}-${k}`;
          const args = c.kind === 'summoned' ? { ...(c.member.args || {}) } : Object.fromEntries((c.body.match(/--\w+ \S+/g) || []).map((x) => x.slice(2).split(' ')));
          addStep(run, stepName, c.program, args, synth.flow);
          added = { name: stepName, program: c.program, member: c.kind === 'summoned' ? c.member : null, body: c.body };
          if (added.member) job.bindings[stepName] = c.member;
          else { job.owned.push(stepName); addMember(job.room, { name: stepName, kind: 'step', program: c.program, job: job.name }); }
        }
        send = { ...r.sends[0], to: stepName, within: null };
      }
      const val = send.end ? h.value : evalMap(send.map, h.value);
      setRoute(run, h.from, h.answer, [send], `${h.answer} -> ${opt.target}`);
      setRoute(run, h.step, 'yes', [send.end ? { end: send.end, map: lit(val).record || null } : { to: send.to, input: send.input, map: lit(val).record, within: null }], 'yes -> the pick');
      const newHoles = [];
      if (added) for (const a of answersOf(added.program)) newHoles.push(newHole(job, added.name, a, h.within, askFlow()));
      h.state = 'filled';
      h.filled = opt.target;
      if (job.line && added) {
        const head = added.member ? mpath(added.member) : `${added.body} as ${added.name}`;
        job.line.push({ text: `\n${head} { ` });
        newHoles.forEach((x, i) => { job.line.push({ text: `${i ? ', ' : ''}${x.answer} -> ` }); job.line.push({ hole: x.n }); });
        job.line.push({ text: ' }' });
      }
      const r = run.reply(h.step, 'yes', { as: ME });
      if (!r.ok) return { error: r.diagnostics[0].message };
      touch(pathOf(job.room));
      if (added && added.member) touch(mpath(added.member));
      return { send, val, added, newHoles };
    };

    const jobEnded = (job, e, fresh) => {
      job.ended = { kind: e.end, why: e.says, t: w.t };
      job.room.ended = true;
      for (const h of job.holes) if (h.state === 'asking' || h.state === 'armed') h.state = h.state === 'asking' ? 'closed, the job ended' : 'never reached';
      const answered = new Set(fresh.filter((x) => x.kind === 'answer').map((x) => x.step));
      const snap = job.snap || { work: [], onWay: [] };
      const raw = (job.run.end && job.run.end.why) || '';
      const hm = /^h(\d+)\.timeout went to/.exec(raw);
      const why = hm ? `nobody picked for hole ${hm[1]} within ${job.holes[Number(hm[1]) - 1].within}` : holeWords(raw);
      ev(job.name, `${job.name} ${e.end === 'done' ? 'is done' : 'stopped'}: ${why}. Its own steps ${job.owned.map((s) => '`@' + s + '`').join(', ') || 'none'} stopped with it; its room \`${pathOf(job.room)}\` stays, marked ended.`, e.end === 'done' ? 'ok' : 'bad');
      const borrowed = [...new Set(Object.values(job.bindings))];
      const left = snap.work.filter((x) => !answered.has(x.step));
      for (const m of borrowed) {
        const mine = left.filter((x) => x.member === m);
        if (!mine.length && snap.onWay.some((x) => x.member === m)) continue;
        if (!mine.length) { job.leftover.push({ member: m, text: `had nothing in hand for ${job.name}`, state: 'none' }); continue; }
        for (const x of mine) {
          const lane = callProgram(m, x.input, x.value, job.name);
          job.leftover.push({ member: m, text: `is still working on \`${x.input} ${Flow.fmt(x.value)}\` for ${job.name}; it finishes, and ${job.name} will not take the answer`, state: 'working', lane });
        }
      }
      for (const x of snap.onWay) job.leftover.push({ member: x.member, text: `never got \`${x.input} ${Flow.fmt(x.value)}\`: it was on its way and was dropped`, state: 'dropped' });
      if (borrowed.length) ev(job.name, `Leftover on borrowed programs: ${job.leftover.map((l) => `\`${mpath(l.member)}\` ${l.text}`).join('; ')}. ${borrowed.map((m) => '`' + mpath(m) + '`').join(' and ')} ${borrowed.length === 1 ? 'stays' : 'stay'} up: summoned, not ${job.name}'s.`, 'dim');
      touch(pathOf(job.room));
    };

    // A call by hand: the program checks it for you, in a lane of its own, and every borrower hears the answer.
    const callProgram = (m, input, value, forJob) => {
      const line = `${m.program}.${input}${m.argText ? ' ' + m.argText : ''} as ${m.name}`;
      const c = Flow.check(line);
      const run = Flow.run(clone(c.flow), {}, { name: m.name, seed: w.laneSeed++ });
      run.send(m.name, input, value, { by: ME });
      const lane = { member: m, run, input, value, for: forJob || null };
      lane.unsub = run.on((s, fresh) => onLane(lane, fresh));
      w.lanes.push(lane);
      return lane;
    };
    const onLane = (lane, fresh) => {
      for (const e of fresh) {
        if (e.kind !== 'answer') continue;
        const m = lane.member;
        const v = `${e.case} ${Flow.fmt(e.value)}`;
        m.last = { case: e.case, value: e.value, for: lane.for || 'you' };
        if (lane.for) {
          const j = w.jobs.get(lane.for);
          const l = j && j.leftover.find((x) => x.lane === lane);
          if (l) { l.state = 'answered'; l.text = `finished the check it had for ${lane.for}: \`${v}\`. Nobody takes it`; }
          ev(lane.for, `\`${mpath(m)}\` finished the check it had for ${lane.for}: \`${v}\`. ${lane.for} has ended, so nobody takes it.`, 'dim');
        } else ev(null, `\`${mpath(m)}\` answered you: \`${v}\`.`, 'you');
        broadcast(m, e.case, e.value, `${mpath(m)} answered ${lane.for ? lane.for + ', which ended' : 'you'}`, null);
      }
    };

    // ── the clock: one tick is one minute ──
    const tickOnce = () => {
      w.t++;
      for (const j of w.jobs.values()) {
        if (j.run.quiet()) continue;
        j.snap = borrowedWork(j);
        j.run.tick();
      }
      for (const l of w.lanes) if (!l.run.quiet()) l.run.tick();
      w.lanes = w.lanes.filter((l) => !l.run.quiet());
      for (const j of runningJobs()) {
        for (const h of j.holes) {
          if (h.state !== 'asking' || w.t < h.deadline) continue;
          j.snap = borrowedWork(j);
          j.run.inject({ type: 'person-away', step: h.step });
          if (j.run.status !== 'running') break;
        }
      }
    };
    w.tick = () => { tickOnce(); flush(); };
    w.alive = () => runningJobs().length > 0 || w.lanes.length > 0;

    // ── reading a line: colors, the resolution hint, diagnostics, and what Enter would do ──
    const span = (t, role, more) => ({ from: t.from, to: t.to, role, ...more });
    const refSpans = (t, res) => {
      const at = t.text.lastIndexOf('@');
      const out = [];
      if (at > 0) out.push({ from: t.from, to: t.from + at, role: 'room', err: res.error && !res.room ? 'error' : null });
      out.push({ from: t.from + at, to: t.to, role: res.member ? KIND_ROLE[res.member.kind] : 'unknown', err: res.member ? null : 'error', info: res.member ? mpath(res.member) : res.error });
      return out;
    };
    const roomSpan = (t, r) => span(t, r.error ? 'unknown' : 'room', { err: r.error ? 'error' : null, info: r.error || pathOf(r.room) });
    const bad = (spans, message, hint, fix) => ({ ok: false, spans, hints: [{ tone: 'bad', text: message + (hint ? ` ${hint}` : '') }], diags: [{ severity: 'error', message, hint, fix }], fix });
    const extra = (toks, k, spans) => { for (const t of toks.slice(k)) spans.push(span(t, 'unknown', { err: 'error' })); return toks.length > k; };

    const readVerb = (text, toks) => {
      const v = toks[0].text;
      const spans = [span(toks[0], 'verb')];
      const R = (o) => ({ kind: v, ok: true, spans, hints: [], ...o });
      switch (v) {
        case 'cd': {
          const a = toks[1];
          const r = a ? roomAt(a.text, w.cwd) : { room: w.root };
          if (a) spans.push(roomSpan(a, r));
          if (extra(toks, 2, spans)) return bad(spans, '`cd` takes one room.');
          if (r.error) return bad(spans, r.error + '.', r.hint);
          const above = chainOf(r.room).slice(0, -1).reverse();
          return R({
            hints: [{ tone: 'ok', text: `\`cd ${a ? a.text : ''}\` -> \`${pathOf(r.room)}\`${r.room.kind === 'run' ? `, the room of the run ${r.room.job}` : ''}. ${above.length ? `Rooms above it: ${above.map((x) => '`' + pathOf(x) + '`').join(', ')}.` : 'It is the top room.'}` }],
            run: () => {
              w.cwd = r.room;
              touch(pathOf(r.room));
              say(`You are in \`${pathOf(r.room)}\`. A bare \`@name\` resolves here first${above.length ? `, then in ${above.map((x) => '`' + pathOf(x) + '`').join(', then ')}` : ''}. Anything else takes its path.`);
            },
          });
        }
        case 'pwd':
          return R({ hints: [{ tone: 'ok', text: 'prints where you are, and the rooms above' }], run: () => say(`\`${pathOf(w.cwd)}\`, inside ${chainOf(w.cwd).slice(0, -1).reverse().map((r) => '`' + pathOf(r) + '`').join(', inside ') || 'nothing: it is the top room'}`) });
        case 'ls': {
          const a = toks[1];
          const r = a ? roomAt(a.text, w.cwd) : { room: w.cwd };
          if (a) spans.push(roomSpan(a, r));
          if (r.error) return bad(spans, r.error + '.', r.hint);
          return R({ hints: [{ tone: 'ok', text: `lists \`${pathOf(r.room)}\`: its own members, what it sees from the rooms above, and its rooms` }], run: () => emit({ kind: 'block', title: `ls ${pathOf(r.room)}`, rows: lsRows(r.room) }) });
        }
        case 'tree': return R({ hints: [{ tone: 'ok', text: 'prints every room with its members, runs and what they borrow; the pane on the right shows it live' }], run: () => emit({ kind: 'block', title: 'tree', rows: treeRows() }) });
        case 'who': return R({ hints: [{ tone: 'ok', text: `lists the people and agents a bare name reaches from \`${pathOf(w.cwd)}\`` }], run: () => emit({ kind: 'block', title: `who, from ${pathOf(w.cwd)}`, rows: namesRows(w.cwd).filter((x) => x.kind === 'person' || x.kind === 'agent') }) });
        case 'ps': return R({ hints: [{ tone: 'ok', text: 'what is running, who borrows what, and leftover work; the pane on the right shows it live' }], run: () => emit({ kind: 'block', title: 'ps', rows: psRows() }) });
        case 'jobs': return R({ hints: [{ tone: 'ok', text: 'lists the jobs' }], run: () => emit({ kind: 'block', title: 'jobs', rows: psRows().filter((x) => x.sec === 'jobs') }) });
        case 'help': return R({ hints: [{ tone: 'ok', text: 'lists the words' }], run: () => say(HELP) });
        case 'clear': return R({ hints: [{ tone: 'ok', text: 'clears the scrollback' }], run: () => emit({ kind: 'clear' }) });
        case 'pause': return R({ hints: [{ tone: 'ok', text: 'stops the clock; `resume` starts it, `sleep 10m` moves it by hand' }], run: () => { w.paused = true; say('The clock is paused. Nothing moves until `resume` or `sleep`.'); } });
        case 'resume': return R({ hints: [{ tone: 'ok', text: 'starts the clock again: one tick a second, one tick is one minute' }], run: () => { w.paused = false; say('The clock runs again.'); } });
        case 'fork': return bad(spans, 'There is no bare `fork` here: a run forks its own room. `land --ticket 7 as t7` makes `#land-7/t7` under the room you are in.');
        case 'cat': {
          const a = toks[1];
          if (!a || a.text !== 'land') { if (a) spans.push(span(a, 'unknown', { err: 'error' })); return bad(spans, '`cat land` shows the one saved script; nothing else is saved.'); }
          spans.push(span(a, 'program'));
          return R({ hints: [{ tone: 'ok', text: 'shows the saved script `land`' }], run: () => emit({ kind: 'code', title: 'cat land', text: LAND }) });
        }
        case 'sleep': {
          const a = toks[1];
          const n = a && durTicks(a.text);
          if (a) spans.push(span(a, n ? 'value' : 'unknown', { err: n ? null : 'error' }));
          if (!n) return bad(spans, '`sleep` takes a time, like `10m` or `1h`.');
          return R({ hints: [{ tone: 'ok', text: `lets ${mins(n)} pass now: ${plural(n, 'tick')}` }], run: () => { for (let i = 0; i < n; i++) tickOnce(); say(`${mins(n)} passed. It is tick ${w.t}.`); } });
        }
        case 'join': {
          const a = toks[1];
          if (!a || !/^@[a-z][a-z0-9-]*$/.test(a.text)) { if (a) spans.push(span(a, 'unknown', { err: 'error' })); return bad(spans, '`join @name` adds a teammate to `#project`.'); }
          const taken = allMembers().find((m) => m.name === a.text.slice(1));
          spans.push(span(a, taken ? 'unknown' : 'person', { err: taken ? 'error' : null }));
          if (taken) return bad(spans, `\`${mpath(taken)}\` already has that name.`);
          const later = allRooms().filter((r) => r !== w.root);
          return R({
            hints: [{ tone: 'ok', text: `adds \`${a.text}\` to \`#project\`. Rooms link to their parents, so every room below sees \`${a.text}\` at once: ${later.map((r) => '`' + pathOf(r) + '`').join(', ')}.` }],
            run: () => {
              const m = addMember(w.root, { name: a.text.slice(1), kind: 'person', joined: true });
              touch(mpath(m));
              const older = later.filter((r) => r.made < w.t);
              say(`\`${mpath(m)}\` joined the project at tick ${w.t}. ${older.length ? `${older.map((r) => '`' + pathOf(r) + '`').join(', ')} ${older.length === 1 ? 'was' : 'were'} made before that, and ${older.length === 1 ? 'it sees' : 'they see'} \`${a.text}\` anyway: a room keeps a live link to its parent, nothing is copied.` : ''}`);
            },
          });
        }
        case 'summon': return readSummon(text, toks, spans);
        case 'dismiss': {
          const a = toks[1];
          if (!a) return bad(spans, '`dismiss` which name?');
          const ref = a.text.includes('@') ? a.text : '@' + a.text;
          const res = resolve(ref, w.cwd);
          if (a.text.includes('@')) spans.push(...refSpans(a, res)); else spans.push(span(a, res.member ? KIND_ROLE[res.member.kind] : 'unknown', { err: res.member ? null : 'error' }));
          if (res.error) return bad(spans, res.error + '.', res.hint);
          const m = res.member;
          const hint = resHint(ref, res, w.cwd);
          if (m.kind !== 'program') return { ...bad(spans, `\`${mpath(m)}\` is ${m.kind === 'step' ? `a step of ${m.job}; \`stop ${m.job}\` ends it` : m.kind === 'person' ? 'a person; nobody dismisses a person' : 'an agent, a member of the project'}.`), hints: [hint, { tone: 'bad', text: `refused: \`${mpath(m)}\` is not summoned` }] };
          const by = borrowersOf(m);
          if (by.length) {
            const msg = `\`${mpath(m)}\` stays: ${by.map((j) => `${j.name} routes to it (${routesTo(j, m).map((x) => '`' + x + '`').join(', ')})`).join(', and ')}. Stop ${by.map((j) => j.name).join(' and ')} first, or wait until ${by.length === 1 ? 'it ends' : 'they end'}.`;
            return { kind: 'dismiss', ok: false, spans, hints: [hint, { tone: 'bad', text: `refused now: ${msg}` }], diags: [{ severity: 'error', message: msg }] };
          }
          return R({
            hints: [hint, { tone: 'ok', text: `ends \`${mpath(m)}\`; nothing routes to it now` }],
            run: () => {
              for (const l of w.lanes) if (l.member === m && l.run.status === 'running') l.run.stop('it was dismissed');
              m.room.members.delete(m.name);
              touch(pathOf(m.room));
              const next = resolve('@' + m.name, w.cwd);
              say(`\`${mpath(m)}\` is dismissed. From \`${pathOf(w.cwd)}\`, \`@${m.name}\` now ${next.member ? `reaches \`${mpath(next.member)}\`` : 'reaches nothing'}.`);
            },
          });
        }
        case 'stop': {
          const a = toks[1];
          const j = a && w.jobs.get(a.text);
          if (a) spans.push(span(a, j ? 'job' : 'unknown', { err: j ? null : 'error' }));
          if (!j) return bad(spans, a ? `There is no job \`${a.text}\`.` : '`stop` which job?', w.jobs.size ? `Jobs: ${[...w.jobs.keys()].map((x) => '`' + x + '`').join(', ')}.` : null);
          if (j.run.status !== 'running') return bad(spans, `${j.name} has already ended (${j.run.status}).`);
          const snap = borrowedWork(j);
          const borrowed = [...new Set(Object.values(j.bindings))];
          const left = borrowed.map((m) => { const x = snap.work.filter((y) => y.member === m); return x.length ? `\`${mpath(m)}\` is working on \`${x[0].input} ${Flow.fmt(x[0].value)}\` for ${j.name}: that becomes leftover work` : `\`${mpath(m)}\` has nothing in hand for ${j.name}`; });
          return R({
            hints: [{ tone: 'ok', text: `stops ${j.name}: ends its own ${j.owned.map((s) => '`@' + s + '`').join(', ')}.${borrowed.length ? ` Borrowed: ${left.join('; ')}.` : ''}` }],
            run: () => { j.snap = borrowedWork(j); j.run.stop(`stopped by ${ME}`); },
          });
        }
        case 'repeat': {
          const a = toks[1];
          if (!a) return bad(spans, '`repeat <path>` makes a summoned program send its last answer again: an awkward case.');
          const res = resolve(a.text, w.cwd);
          spans.push(...refSpans(a, res));
          if (res.error) return bad(spans, res.error + '.', res.hint);
          const m = res.member;
          if (m.kind !== 'program' || !m.last) return bad(spans, `\`${mpath(m)}\` has no answer to repeat yet.`);
          const v = `${m.last.case} ${Flow.fmt(m.last.value)}`;
          const j = m.last.job && w.jobs.get(m.last.job);
          return R({
            hints: [resHint(a.text, res, w.cwd), { tone: 'ok', text: `awkward case: \`${mpath(m)}\` sends \`${v}\` again${j ? `, to ${j.name}` : ''}, and every borrower hears it` }],
            run: () => {
              say(`Awkward case: \`${mpath(m)}\` sends \`${v}\` a second time.`, 'note');
              if (j && j.run.status === 'running') j.run.outside.push({ at: j.run.t + 1, step: m.last.step, case: m.last.case, value: { ...m.last.value }, note: 'the same answer again' });
              broadcast(m, m.last.case, m.last.value, `${mpath(m)} answered ${m.last.job || 'you'}, again`, j || null);
            },
          });
        }
        default: return bad(spans, `\`${v}\` is not a word here.`);
      }
    };

    const readSummon = (text, toks, spans) => {
      const p = toks[1];
      if (!p) return bad(spans, '`summon` what? a program, like `ci`.');
      const d = Flow.describe(p.text);
      const progs = Flow.programs().filter((x) => !x.script && x.host !== 'person' && x.host !== 'acp').map((x) => '`' + x.name + '`');
      if (!d || d.script || d.host === 'person') {
        spans.push(span(p, 'unknown', { err: 'error' }));
        extra(toks, 2, spans);
        return bad(spans, !d ? `There is no program \`${p.text}\`.` : d.script ? `\`${p.text}\` is a script; it runs as a flow: \`${p.text} --ticket 7 as t7\`.` : 'ask is how a flow asks a person; it is not summoned.', `Programs: ${progs.join(', ')}.`);
      }
      spans.push(span(p, 'program', { info: `${d.name} ${d.version}, by ${d.by}` }));
      // `in` first, so a person flag resolves from the room the program starts in
      let target = w.cwd;
      let targetTok = null;
      const inAt = toks.findIndex((t, i) => i > 1 && t.text === 'in');
      if (inAt > 0 && toks[inAt + 1]) { const r = roomAt(toks[inAt + 1].text, w.cwd); if (r.room) target = r.room; }
      const args = {};
      const argParts = [];
      const hints = [];
      let name = d.name;
      const errs = [];
      for (let k = 2; k < toks.length; k++) {
        const t = toks[k];
        if (/^--/.test(t.text)) {
          const f = t.text.slice(2);
          const ty = d.args[f];
          const val = toks[k + 1];
          spans.push(span(t, ty ? 'flag' : 'unknown', { err: ty ? null : 'error' }));
          if (!ty) { errs.push(`${d.name} has no flag \`--${f}\`; its flags: ${Object.keys(d.args).map((x) => '`--' + x + '`').join(', ') || 'none'}.`); continue; }
          if (!val) { errs.push(`\`--${f}\` needs a value (${ty}).`); continue; }
          k++;
          if (ty === 'person') {
            const res = resolve(val.text, target);
            spans.push(...refSpans(val, res));
            if (res.error) errs.push(res.error + '.');
            else { if (res.member.kind !== 'person' && res.member.kind !== 'agent') errs.push(`\`--${f}\` takes a person or an agent; \`${mpath(res.member)}\` is a ${res.member.kind}.`); hints.push(resHint(val.text, res, target)); }
            args[f] = '@' + val.text.slice(val.text.lastIndexOf('@') + 1);
          } else {
            spans.push(span(val, 'value'));
            args[f] = /^\d+$/.test(val.text) ? Number(val.text) : val.text.replace(/^"|"$/g, '');
          }
          argParts.push(`--${f} ${args[f]}`);
        } else if (t.text === 'as') {
          spans.push(span(t, 'keyword'));
          const n = toks[k + 1];
          if (!n) { errs.push('`as` what? a new name, like `ci`.'); continue; }
          k++;
          const okName = /^[a-z][a-z0-9-]*$/.test(n.text);
          spans.push(span(n, okName ? 'new-name' : 'unknown', { err: okName ? null : 'error' }));
          if (!okName) errs.push('a name is lower case letters, digits and dashes.');
          name = n.text;
        } else if (t.text === 'in') {
          spans.push(span(t, 'keyword', { info: 'in: which room it starts in; without it, the room you are in' }));
          const n = toks[k + 1];
          if (!n) { errs.push('`in` which room?'); continue; }
          k++;
          const r = roomAt(n.text, w.cwd);
          spans.push(roomSpan(n, r));
          if (r.error) { errs.push(r.error + '.' + (r.hint ? ' ' + r.hint : '')); continue; }
          targetTok = n;
          hints.push({ tone: 'ok', text: `\`in ${n.text}\` -> \`${pathOf(r.room)}\`` });
        } else { spans.push(span(t, 'unknown', { err: 'error' })); errs.push(`\`${t.text}\` does not belong here: \`summon <program> [--flag value] [as name] [in #room]\`.`); }
      }
      for (const f of (d.published.args.required || [])) if (!(f in args)) errs.push(`${d.name} needs \`--${f}\` (${d.args[f]}).`);
      const taken = target.members.get(name);
      if (taken) errs.push(`\`${pathOf(target)}\` already has \`@${name}\` (${memberAnn(taken)}). \`dismiss ${mpath(taken)}\` first, or name this one: \`as ${name}-2\`.`);
      if (errs.length) return { kind: 'summon', ok: false, spans, hints: [...hints, ...errs.map((e) => ({ tone: 'bad', text: e }))], diags: errs.map((e) => ({ severity: 'error', message: e })) };
      const p2 = `${pathOf(target)}/@${name}`;
      const above = target.parent ? resolve('@' + name, target.parent) : { error: true };
      const notes = [];
      if (!above.error) notes.push(`It hides \`${mpath(above.member)}\` for \`${pathOf(target)}\` and the rooms below it.`);
      const others = allMembers().filter((m) => m.name === name && !isAbove(m.room, target));
      if (others.length) notes.push(`${others.map((m) => '`' + mpath(m) + '`').join(', ')} ${others.length === 1 ? 'lives' : 'live'} elsewhere and ${others.length === 1 ? 'is' : 'are'} not touched.`);
      const keep = runningJobs().filter((j) => isAbove(target, j.room) && j.bindings[name] && j.bindings[name].room !== target);
      if (keep.length) notes.push(`${keep.map((j) => j.name).join(' and ')} ${keep.length === 1 ? 'keeps' : 'keep'} \`${mpath(keep[0].bindings[name])}\`: a run binds a name when it makes the route.`);
      hints.unshift({ tone: 'ok', text: `\`summon ${d.name}\` starts ${d.name} ${d.version}${argParts.length ? ' ' + argParts.join(' ') : ''} as \`${p2}\`${targetTok ? '' : ', in the room you are in'}. From \`${pathOf(target)}\` and the rooms below it, \`@${name}\` reaches it. ${notes.join(' ')}` });
      return {
        kind: 'summon', ok: true, spans, hints,
        run: () => {
          const m = addMember(target, { name, kind: 'program', program: d.name, version: d.version, args, argText: argParts.join(' '), by: ME });
          touch(mpath(m));
          say(`\`${mpath(m)}\` is up: ${d.name} ${d.version}${m.argText ? ' ' + m.argText : ''}, summoned by ${ME} at tick ${w.t}. From \`${pathOf(target)}\` and below, \`@${name}\` reaches it; from anywhere, \`${mpath(m)}\` does. ${notes.join(' ')}`);
        },
      };
    };

    const readRef = (text, toks) => {
      const h = toks[0];
      const res = resolve(h.text, w.cwd);
      const spans = refSpans(h, res);
      const rest = toks.slice(1);
      if (res.error) {
        for (const t of rest) spans.push(span(t, 'text'));
        return { kind: 'call', ok: false, spans, hints: [resHint(h.text, res, w.cwd)], diags: [{ severity: 'error', message: res.error + '.', hint: res.hint }] };
      }
      const m = res.member;
      const hint = resHint(h.text, res, w.cwd);
      if (m.kind === 'person' || m.kind === 'agent') {
        for (const t of rest) spans.push(span(t, 'text'));
        const words = text.slice(h.to).trim();
        if (m.name === ME.slice(1)) return bad(spans, '`@owner` is you.');
        return { kind: 'message', ok: true, spans, hints: [hint, { tone: 'ok', text: words ? `a message to \`${mpath(m)}\`; ${m.kind === 'person' ? 'a person runs no program, so nothing is called' : 'this prototype does not run agents'}` : 'type the words after the name' }], run: () => say(`Your message waits for \`${mpath(m)}\`. Nothing was called.`) };
      }
      const second = toks[1];
      if (!second || second.text === 'status') {
        if (second) spans.push(span(second, 'keyword'));
        extra(toks, 2, spans);
        return { kind: 'status', ok: true, spans, hints: [hint, { tone: 'ok', text: `reads \`${mpath(m)}\`` }], run: () => emit({ kind: 'block', title: `${mpath(m)}`, rows: statusRows(m) }) };
      }
      const job = m.kind === 'step' ? w.jobs.get(m.job) : null;
      const prog = m.program;
      if (job && prog === 'ask' && (second.text === 'yes' || second.text === 'no')) {
        spans.push(span(second, 'answer'));
        return { kind: 'reply', ok: true, spans, hints: [hint, { tone: 'ok', text: `answers ${job.name}'s question as ${ME}` }], run: () => { const r = job.run.reply(m.name, second.text, { as: ME }); if (!r.ok) say(r.diagnostics[0].message, 'bad'); } };
      }
      const ins = inputsOf(prog);
      if (!ins.includes(second.text)) {
        spans.push(span(second, 'unknown', { err: 'error' }));
        return { ...bad(spans, `\`${mpath(m)}\` runs ${prog}; the word after it is one of its inputs (${ins.map((x) => '`' + x + '`').join(', ')}) or \`status\`.`), hints: [hint, { tone: 'bad', text: `\`${second.text}\` is not an input of ${prog}: ${ins.map((x) => '`' + x + '`').join(', ')}, or \`status\`` }] };
      }
      spans.push(span(second, 'input'));
      const schema = desc(prog).published.inputs[second.text].schema;
      const value = {};
      const errs = [];
      for (let k = 2; k < toks.length; k++) {
        const t = toks[k];
        if (!/^--/.test(t.text)) { spans.push(span(t, 'unknown', { err: 'error' })); errs.push(`a field goes like \`--head 3fa9c1e\`; \`${t.text}\` is not one.`); continue; }
        const f = t.text.slice(2);
        const prop = schema.properties[f];
        spans.push(span(t, prop ? 'flag' : 'unknown', { err: prop ? null : 'error' }));
        const val = toks[k + 1];
        if (!prop) { errs.push(`\`${second.text}\` has no field \`${f}\`; its fields: ${Object.keys(schema.properties).map((x) => '`--' + x + '`').join(', ')}.`); continue; }
        if (!val) { errs.push(`\`--${f}\` needs a value.`); continue; }
        k++;
        spans.push(span(val, 'value'));
        const raw = val.text.replace(/^"|"$/g, '');
        value[f] = prop.type === 'array' ? [raw] : prop.type === 'integer' ? Number(raw) : raw;
      }
      for (const f of schema.required || []) if (!(f in value) && !(job && schema.properties[f].format)) errs.push(`\`${second.text}\` needs \`--${f}\`.`);
      if (job && job.run.status !== 'running') errs.push(`${job.name} has ended; its steps take nothing more.`);
      if (errs.length) return { kind: 'call', ok: false, spans, hints: [hint, ...errs.map((e) => ({ tone: 'bad', text: e }))], diags: errs.map((e) => ({ severity: 'error', message: e })) };
      if (job) {
        return { kind: 'call', ok: true, spans, hints: [hint, { tone: 'ok', text: `sends \`${second.text} ${Flow.fmt(value)}\` to ${job.name}'s own step; ${job.name}'s routes take the answer` }], run: () => { const r = job.run.send(m.name, second.text, value, { by: ME }); if (!r.ok) say(r.diagnostics[0].message, 'bad'); } };
      }
      const by = borrowersOf(m);
      const heads = by.map((j) => {
        if (!j.run.flow.key) return `${j.name} borrows it too, but its line has no \`by head\`, so it hears only answers to its own sends`;
        const cur = j.run.round.value;
        const about = value.head;
        return cur == null ? `${j.name} borrows it and has no head yet, so this is not for ${j.name}` : about === cur ? `${j.name} borrows it, and ${about} is ${j.name}'s head now, so ${j.name} would count the answer` : `${j.name} borrows it and hears its answers, but this is about ${about} and ${j.name}'s head is ${cur}: not for ${j.name}`;
      });
      return {
        kind: 'call', ok: true, spans,
        hints: [hint, { tone: 'ok', text: `sends \`${second.text} ${Flow.fmt(value)}\` to \`${mpath(m)}\`; its answer comes back to you.${heads.length ? ' ' + heads.join('. ') + '.' : ' Nothing borrows it now.'}` }],
        run: () => { callProgram(m, second.text, value, null); touch(mpath(m)); say(`Sent \`${second.text} ${Flow.fmt(value)}\` to \`${mpath(m)}\`. It answers you${by.length ? `; ${by.map((j) => j.name).join(' and ')} ${by.length === 1 ? 'hears' : 'hear'} the answer too` : ''}.`); },
      };
    };

    const readPick = (text, toks) => {
      const j = w.jobs.get(toks[0].text);
      const spans = [span(toks[0], 'job'), span(toks[1], 'value')];
      const h = j.holes.find((x) => x.state === 'asking');
      if (!h) return bad(spans, `${j.name} has no hole asking now.`, j.holes.length ? `Its holes: ${j.holes.map((x) => `hole ${x.n} ${x.state}`).join(', ')}.` : null);
      const n = Number(toks[1].text);
      const opt = h.options[n - 1];
      if (!opt) return bad(spans, `Hole ${h.n} has options 1 to ${h.options.length}.`);
      return {
        kind: 'pick', ok: true, spans,
        hints: [{ tone: 'ok', text: `fills hole ${h.n} of ${j.name}: \`${nameIn(j, h.from)}.${h.answer} -> ${opt.target}\`. The ${h.answer} it holds, \`${Flow.fmt(h.value)}\`, goes there now. ${opt.note.replace(/^./, (c) => c.toUpperCase())}.` }],
        run: () => {
          const r = applyPick(j, h, opt);
          if (r.error) { say(r.error, 'bad'); return; }
          const nh = r.newHoles.length ? ` ${r.added.member ? `\`${mpath(r.added.member)}\`` : `\`@${r.added.name}\``}'s answers on this line are new holes: ${r.newHoles.map((x) => `\`${x.answer} -> ???\``).join(', ')}, each within ${h.within}.` : '';
          say(`Hole ${h.n} of ${j.name} is filled: \`${nameIn(j, h.from)}.${h.answer} -> ${opt.target}\`. ${opt.end ? `${j.name} ends as ${opt.end}.` : `The ${h.answer} it held goes there now as \`${Flow.fmt(r.val)}\`.`}${r.added && r.added.member ? ` ${j.name} borrows \`${mpath(r.added.member)}\` from now on.` : r.added ? ` \`${pathOf(j.room)}/@${r.added.name}\` is new, owned by ${j.name}.` : ''}${nh}`);
        },
      };
    };

    // The room a run will fork, before it exists: its names are looked up from there, so `@ci` reads "1 room up".
    const runRoomToBe = (name) => ({ name, parent: w.cwd, members: new Map(), children: [], made: w.t, kind: 'run', virtual: true });
    const readFlow = (text) => {
      const P = prepFlow(text, runRoomToBe(`j${w.jobSeq + 1}`));
      const K = checkPrepped(P);
      const c = K.c;
      const errors = K.diags.filter((d) => d.severity === 'error');
      const hints = [...P.hints];
      const out = (o) => ({ kind: 'flow', spans: K.spans, diags: K.diags, fix: (K.diags.find((d) => d.fix) || {}).fix, ...o });
      if (c.kind !== 'flow' && c.kind !== 'empty') return out({ ok: false, hints: [{ tone: 'bad', text: `\`${text.trim().split(/\s+/)[0]}\` is not a word here. \`help\` lists the words.` }], diags: [{ severity: 'error', message: `\`${text.trim().split(/\s+/)[0]}\` is not a word here. \`help\` lists the words.` }] });
      for (const d of errors) hints.push({ tone: 'bad', text: d.message + (d.hint ? ` ${d.hint}` : '') });
      for (const d of K.diags.filter((x) => x.severity === 'warning')) hints.push({ tone: 'warn', text: d.message });
      if (errors.length || !c.flow) return out({ ok: false, hints });
      const flow = c.flow;
      const first = Object.values(flow.steps)[0];
      // a saved script, run by name: its names bind now, from the room it forks
      if (flow.lone && isScript(first.program)) {
        const name = flow.name || first.program;
        if (w.jobs.has(name) || w.cwd.children.some((r) => r.name === name)) return out({ ok: false, hints: [{ tone: 'bad', text: `\`${pathOf(w.cwd)}/${name}\` exists already. Name this run another way: \`as ${name}-2\`.` }] });
        const S = prepFlow(LAND, runRoomToBe(name));
        const SK = checkPrepped(S);
        const sErr = SK.diags.filter((d) => d.severity === 'error');
        if (sErr.length || !SK.c.flow) {
          const msgs = sErr.map((d) => `land routes to a name that reaches nothing here: ${d.message}${d.hint ? ' ' + d.hint : ''}`);
          return out({ ok: false, hints: [...S.hints, ...msgs.map((x) => ({ tone: 'bad', text: x }))], diags: msgs.map((x) => ({ severity: 'error', message: x })) });
        }
        const args = Object.fromEntries(Object.entries(first.args).map(([k, x]) => [k, x.value]));
        const bindings = Object.fromEntries([...S.names].map(([n, e]) => [n, e.member]));
        const owned = Object.keys(SK.c.flow.steps).filter((s) => !bindings[s]);
        const room = `${pathOf(w.cwd)}/${name}`;
        return out({
          ok: true,
          hints: [{ tone: 'ok', text: `forks \`${room}\`, a new room under \`${pathOf(w.cwd)}\`, and runs land in it. Its own steps ${owned.map((s) => '`@' + s + '`').join(', ')} become members there. land's names bind now, looked up from \`${room}\`:` }, ...S.hints.map((x) => ({ ...x, text: x.text + ' Borrowed, not owned.' }))],
          run: () => {
            const r = startJob({ name, home: w.cwd, flow: SK.c.flow, args, seed: w.seed, typed: text, program: 'land', bindings, owned });
            if (r.error) { say(r.error, 'bad'); return; }
            say(`Started ${name} in \`${pathOf(r.job.room)}\`. It owns ${owned.map((s) => '`@' + s + '`').join(', ')}, members of that room. It borrows ${Object.values(bindings).map((m) => '`' + mpath(m) + '`').join(' and ')}: it routes to them and does not own them.`);
          },
        });
      }
      const name = `j${w.jobSeq + 1}`;
      const bindings = Object.fromEntries([...P.names].map(([n, e]) => [n, e.member]));
      const owned = Object.keys(flow.steps).filter((s) => !bindings[s] && !HOLE_STEP.test(s));
      const room = `${pathOf(w.cwd)}/${name}`;
      const ctx = { name, room: runRoomToBe(name), roomPath: room, bindings, steps: Object.fromEntries(Object.entries(flow.steps).filter(([n]) => !HOLE_STEP.test(n))) };
      for (const hh of P.holes) {
        const r = flow.routes.find((x) => x.sends.some((y) => y.to === 'h' + hh.n));
        const opts2 = holeTargets(ctx, r.from, r.answer);
        hints.push({ tone: 'ok', text: `hole ${hh.n}: when \`${r.from}\` answers \`${r.answer}\`, ${name} stops there and asks you, within ${hh.within}. You pick then. Fits now: ${opts2.slice(0, 3).map((o) => '`' + o.target + '`').join(', ')}, and ${opts2.length - 3} more.` });
      }
      hints.unshift({ tone: 'ok', text: `forks \`${room}\` and runs this line there as job ${name}. Own steps: ${owned.map((s) => '`@' + s + '`').join(', ')}.${P.bg ? '' : ' (`&` is optional here: every run is a job in its own room.)'}` });
      return out({
        ok: true, hints,
        run: () => {
          w.jobSeq++;
          const segs = [];
          let s = 0;
          for (const hh of P.holes) { segs.push({ text: text.slice(s, hh.from) }); segs.push({ hole: hh.n }); s = hh.end; }
          segs.push({ text: text.slice(s) });
          const r = startJob({ name, home: w.cwd, flow, args: {}, seed: w.jSeed, typed: text, bindings, owned, holes: P.holes, line: segs, bg: P.bg });
          if (r.error) { say(r.error, 'bad'); return; }
          say(`Started ${name} in \`${pathOf(r.job.room)}\`: own steps ${owned.map((x) => '`@' + x + '`').join(', ')}.${P.holes.length ? ` ${plural(P.holes.length, 'hole')} on the line: ${name} asks you when ${P.holes.length === 1 ? 'it is' : 'each is'} reached.` : ''}`);
        },
      });
    };

    w.read = (text) => {
      if (!text.trim()) return { kind: 'empty', ok: false, spans: [], hints: [], diags: [] };
      const toks = tokens(text);
      const first = toks[0].text;
      if (VERBS.has(first) && !text.includes('{')) return readVerb(text, toks);
      if (/^(?:.*\/)?@/.test(first) && !text.includes('{')) return readRef(text, toks);
      if (w.jobs.has(first) && toks.length === 2 && /^\d+$/.test(toks[1].text)) return readPick(text, toks);
      return readFlow(text);
    };

    w.exec = (text) => {
      const a = w.read(text);
      w.changed = new Set();
      emit({ kind: 'echo', room: pathOf(w.cwd), text, spans: a.spans });
      if (a.kind === 'empty') { flush(); return a; }
      if (!a.ok) {
        const ds = (a.diags || []).filter((d) => d.severity === 'error');
        const msgs = ds.length ? ds.map((d) => d.message + (d.hint ? ` ${d.hint}` : '')) : (a.hints || []).filter((x) => x.tone === 'bad').map((x) => x.text);
        for (const m of msgs.length ? msgs : ['It does not run.']) say(m, 'bad');
        flush();
        return a;
      }
      w.inExec = true;
      try { a.run(); } finally { w.inExec = false; }
      flush();
      return a;
    };

    // ── what the panes and the blocks print ──
    const visFrom = (m, from) => {
      if (!isAbove(m.room, from)) return { tag: 'by path only', tone: 'off' };
      const r = resolve('@' + m.name, from);
      if (r.member !== m) return { tag: `hidden by ${mpath(r.member)}`, tone: 'off' };
      return m.room === from ? { tag: 'here', tone: 'here' } : { tag: `@${m.name} reaches it from here`, tone: 'seen' };
    };
    const order = { person: 0, agent: 1, program: 2, step: 3 };
    const memberRow = (m, g) => {
      const vis = visFrom(m, w.cwd);
      const tags = [[vis.tag, vis.tone]];
      const by = m.kind === 'program' ? borrowersOf(m) : [];
      if (by.length) tags.push([`borrowed by ${by.map((j) => j.name).join(', ')}`, 'borrow']);
      if (w.changed.has(mpath(m))) tags.push(['changed by your last line', 'new']);
      return { g, code: '@' + m.name, kind: m.kind, ann: memberAnn(m), tags };
    };
    const holeState = (h) => {
      if (h.state === 'asking') return `asks you, ${mins(Math.max(0, h.deadline - w.t))} left`;
      if (h.state === 'armed') return `waits for ${h.answer}; asks you then, within ${h.within}`;
      if (h.state === 'filled') return 'filled by you';
      return h.state;
    };
    const treeRows = () => {
      const rows = [];
      const walk = (room, prefix, isLast, isRoot) => {
        const g = isRoot ? '' : prefix + (isLast ? '└─ ' : '├─ ');
        const job = room.kind === 'run' ? w.jobs.get(room.job) : null;
        const tags = [];
        if (room === w.cwd) tags.push(['you are here', 'here']);
        else if (isAbove(room, w.cwd)) tags.push(['above you', 'seen']);
        else tags.push(['by path only', 'off']);
        if (w.changed.has(pathOf(room))) tags.push(['changed by your last line', 'new']);
        rows.push({ g, code: pathOf(room), kind: 'room', ann: job ? `run ${job.name}${job.program ? ' of ' + job.program : ''}, ${job.run.status}, forked at tick ${room.made}` : room === w.root ? 'the top room; every teammate is a member here' : `room, made at tick ${room.made}`, tags, here: room === w.cwd });
        const cp = isRoot ? '' : prefix + (isLast ? '   ' : '│  ');
        const entries = [];
        for (const m of [...room.members.values()].sort((a, b) => order[a.kind] - order[b.kind])) entries.push({ m });
        if (job) {
          for (const [s, m] of Object.entries(job.bindings)) entries.push({ text: `borrows \`@${s} -> ${mpath(m)}\`${m.room.members.get(m.name) === m ? '' : ', dismissed since'}`, tone: 'borrow' });
          for (const h of job.holes) entries.push({ text: `hole ${h.n}: \`${nameIn(job, h.from)}.${h.answer} -> ${h.state === 'filled' ? h.filled : '???'}\``, ann: holeState(h), tone: h.state === 'asking' ? 'ask' : '' });
          for (const l of job.leftover) if (l.state !== 'none') entries.push({ text: `leftover: \`${mpath(l.member)}\` ${l.text}`, ann: '', tone: 'dim' });
        }
        for (const ch of room.children) entries.push({ room: ch });
        entries.forEach((e, i) => {
          const last = i === entries.length - 1;
          if (e.room) walk(e.room, cp, last, false);
          else if (e.m) rows.push(memberRow(e.m, cp + (last ? '└─ ' : '├─ ')));
          else rows.push({ g: cp + (last ? '└─ ' : '├─ '), rich: e.text, ann: e.ann || '', tags: e.tone === 'ask' ? [['asks you', 'ask']] : e.tone === 'borrow' ? [['not owned', 'borrow']] : [], tone: e.tone });
        });
      };
      walk(w.root, '', true, true);
      return rows;
    };
    const namesRows = (from) => {
      const rows = [];
      const seen = new Set();
      for (let r = from; r; r = r.parent) {
        for (const m of [...r.members.values()].sort((a, b) => order[a.kind] - order[b.kind])) {
          if (seen.has(m.name)) { rows.push({ g: '', code: mpath(m), kind: m.kind, ann: `hidden from here by a closer \`@${m.name}\``, tags: [['hidden', 'off']] }); continue; }
          seen.add(m.name);
          const up = chainOf(from).length - chainOf(r).length;
          const late = m.joined && m.since > from.made && from !== w.root;
          rows.push({ g: '', code: `@${m.name} -> ${mpath(m)}`, kind: m.kind, ann: `${m.kind}${late ? `; joined at tick ${m.since}, after this room was made at tick ${from.made}, and seen anyway` : ''}`, tags: [[up === 0 ? 'here' : `${upText(up)}`, up === 0 ? 'here' : 'seen']] });
        }
      }
      const far = allMembers().filter((m) => !isAbove(m.room, from));
      if (far.length) rows.push({ g: '', rich: `by path only: ${far.map((m) => '`' + mpath(m) + '`').join(', ')}`, ann: '', tags: [], tone: 'dim' });
      return rows;
    };
    const lsRows = (room) => {
      const rows = [];
      for (const m of [...room.members.values()].sort((a, b) => order[a.kind] - order[b.kind])) rows.push({ g: '', code: '@' + m.name, kind: m.kind, ann: memberAnn(m), tags: [['in this room', 'here']] });
      for (let r = room.parent; r; r = r.parent) {
        for (const m of r.members.values()) {
          if (resolve('@' + m.name, room).member !== m) continue;
          const late = m.joined && m.since > room.made;
          rows.push({ g: '', code: '@' + m.name, kind: m.kind, ann: `${memberAnn(m)}${late ? `; joined after this room was made (tick ${room.made}), seen live` : ''}`, tags: [[`from ${pathOf(r)}`, 'seen']] });
        }
      }
      const job = room.kind === 'run' ? w.jobs.get(room.job) : null;
      if (job) for (const [s, m] of Object.entries(job.bindings)) rows.push({ g: '', rich: `borrows \`@${s} -> ${mpath(m)}\``, ann: '', tags: [['not owned', 'borrow']] });
      for (const ch of room.children) rows.push({ g: '', code: pathOf(ch), kind: 'room', ann: ch.kind === 'run' ? `run ${ch.job}, ${w.jobs.get(ch.job).run.status}` : 'room', tags: [['a room below', 'off']] });
      if (!rows.length) rows.push({ g: '', rich: 'nothing here, and nothing above', ann: '', tags: [] });
      return rows;
    };
    const statusRows = (m) => {
      const rows = [{ g: '', code: mpath(m), kind: m.kind, ann: memberAnn(m), tags: [] }];
      if (m.kind === 'program') {
        const by = borrowersOf(m);
        rows.push({ g: '  ', rich: by.length ? `borrowed by ${by.map((j) => `${j.name}: ${routesTo(j, m).map((x) => '`' + x + '`').join(', ')}`).join('; ')}` : 'nothing borrows it now', ann: '', tags: [] });
        rows.push({ g: '  ', rich: m.last ? `last answer: \`${m.last.case} ${Flow.fmt(m.last.value)}\`, for ${m.last.job || m.last.for || 'you'}` : 'no answer yet', ann: '', tags: [] });
      }
      return rows;
    };
    const psRows = () => {
      const rows = [];
      const jobs = [...w.jobs.values()];
      if (!jobs.length) rows.push({ sec: 'jobs', g: '', rich: 'no jobs yet. A flow you run becomes one, in a room of its own.', ann: '', tags: [] });
      for (const j of jobs) {
        const st = j.run.state();
        const asking = j.holes.find((h) => h.state === 'asking');
        rows.push({ sec: 'jobs', g: '', code: j.name, kind: 'job', ann: `\`${pathOf(j.room)}\`, ${st.status}${st.status === 'running' ? `, tick ${st.tick}` : ''}${st.round && st.round.value ? `, head ${st.round.value} (round ${st.round.n})` : ''}`, tags: asking ? [[`asks you: hole ${asking.n}, ${mins(Math.max(0, asking.deadline - w.t))} left`, 'ask']] : st.status === 'running' ? [['running', 'run']] : [[st.status, 'off']] });
        const own = j.owned.map((s) => { const x = st.steps.find((y) => y.name === s); return `\`@${s}\` ${x ? x.status : ''}`; });
        rows.push({ sec: 'jobs', g: '   ', rich: `owns ${own.join(', ')}${Object.keys(j.bindings).length ? `; borrows ${Object.values(j.bindings).map((m) => '`' + mpath(m) + '`').join(', ')}` : ''}`, ann: '', tags: [] });
        if (j.line) rows.push({ sec: 'jobs', g: '   ', rich: `the line now: \`${j.line.map((x) => (x.hole ? (j.holes[x.hole - 1].state === 'filled' ? j.holes[x.hole - 1].filled : `??? within ${j.holes[x.hole - 1].within}`) : x.text.replace(/\s*&\s*$/, ''))).join('').replace(/\n/g, ' ⏎ ')}\``, ann: '', tags: [] });
        if (j.holes.length) rows.push({ sec: 'jobs', g: '   ', rich: j.holes.map((h) => `hole ${h.n} \`${nameIn(j, h.from)}.${h.answer}\`: ${holeState(h)}`).join('; '), ann: '', tags: [] });
        if (Object.keys(j.bindings).length && !j.run.flow.key) rows.push({ sec: 'jobs', g: '   ', rich: `its line has no \`by head\`, so ${j.name} hears only answers to its own sends`, ann: '', tags: [], tone: 'dim' });
        const byM = new Map();
        for (const x of j.heard) { if (!byM.has(x.member)) byM.set(x.member, []); byM.get(x.member).push(x); }
        for (const [m, xs] of byM) {
          const head = (x) => `${x.case} ${(x.value && (x.value.sha || x.value.head)) || ''}`.trim();
          const counted = xs.filter((x) => x.mark === 'routed');
          const notFor = xs.filter((x) => x.mark === 'late');
          const dropped = xs.filter((x) => x.mark === 'dropped');
          const deaf = xs.filter((x) => x.mark === 'deaf');
          const parts = [];
          if (counted.length) parts.push(`${counted.length} counted (${counted.map((x) => `${head(x)}${x.cap ? `, ${x.cap.used} of max ${x.cap.max}` : ''}`).join('; ')})`);
          if (notFor.length) parts.push(`${notFor.length} not for ${j.name} (${notFor.map(head).join('; ')})`);
          if (dropped.length) parts.push(`${dropped.length} dropped (${dropped.map(head).join('; ')})`);
          if (deaf.length) parts.push(`${deaf.length} not heard (${deaf.map(head).join('; ')})`);
          rows.push({ sec: 'jobs', g: '   ', rich: `answers from \`${mpath(m)}\`: ${parts.join(', ')}`, ann: '', tags: [] });
        }
        if (st.caps.length) rows.push({ sec: 'jobs', g: '   ', rich: `caps: ${st.caps.map((c) => `\`${holeWords(c.route)}\` ${c.used} of ${c.max}`).join(', ')}`, ann: '', tags: [] });
        for (const l of j.leftover) rows.push({ sec: 'jobs', g: '   ', rich: `leftover: \`${mpath(l.member)}\` ${l.text}`, ann: '', tags: l.state === 'working' ? [['still working', 'ask']] : [] });
      }
      const progs = allMembers().filter((m) => m.kind === 'program');
      for (const m of progs) {
        const by = borrowersOf(m);
        const work = workOf(m);
        rows.push({ sec: 'programs', g: '', code: mpath(m), kind: 'program', ann: `${m.program} ${m.version}${m.argText ? ' ' + m.argText : ''}, ${work.length ? work.map((x) => `working for ${x.for} (${x.what})`).join(', ') : 'idle'}`, tags: by.length ? [[`borrowed by ${by.map((j) => j.name).join(', ')}`, 'borrow']] : [['nothing borrows it', 'off']] });
      }
      if (!progs.length) rows.push({ sec: 'programs', g: '', rich: 'nothing summoned yet', ann: '', tags: [] });
      return rows;
    };
    w.treeRows = treeRows;
    w.namesRows = namesRows;
    w.psRows = psRows;
    w.status = () => {
      const jobs = [...w.jobs.values()].map((j) => {
        const asking = j.holes.find((h) => h.state === 'asking');
        if (asking) return { text: `${j.name} asks you: hole ${asking.n}, ${mins(Math.max(0, asking.deadline - w.t))} left`, tone: 'ask' };
        const nb = new Set(Object.values(j.bindings)).size;
        return { text: `${j.name} ${j.run.status}${j.run.status === 'running' && nb ? `, borrows ${nb}` : ''}`, tone: j.run.status === 'running' ? 'run' : 'off' };
      });
      return { chain: chainOf(w.cwd).map(pathOf), jobs, t: w.t, paused: w.paused };
    };
    w.kindOf = (refText) => {
      const res = resolve(refText, w.cwd);
      if (res.member) return KIND_ROLE[res.member.kind];
      const name = refText.slice(refText.lastIndexOf('@') + 1);
      const any = allMembers().find((m) => m.name === name);
      return any ? KIND_ROLE[any.kind] : name === 'pat' ? 'person' : 'process';
    };
    w.isJob = (n) => w.jobs.has(n);
    w.dispose = () => { for (const j of w.jobs.values()) j.unsub(); for (const l of w.lanes) l.unsub(); w.listeners = []; };

    // land as core.js reads it, so `land --ticket 7 as t7` checks. Each run binds @review and @ci again, from its room.
    Flow.define('land', LAND
      .replace(/^@review\s+\{/m, 'review.check --by @scout as review {')
      .replace(/^@ci\s+\{/m, 'ci.check as ci {')
      .replace(/@review\.check/g, 'review.check')
      .replace(/@ci\.check/g, 'ci.check'));
    return w;
  };

  const HELP = 'Words: `cd #land-7`, `cd ..`, `ls`, `pwd`, `tree`, `who`, `ps`, `jobs`. `summon ci [--flag value] [as name] [in #room]` starts a program in a room, like `touch` makes a file. `dismiss @ci`. `@ci check --head 3fa9c1e` calls a program; `@ci status` reads it. A flow line runs as a job in a room of its own: `land --ticket 7 as t7`, or `build --ticket 9 as b { pushed -> ??? within 1h, stuck -> stopped } &`. `j1 2` picks option 2 for j1\'s open hole. `stop t7`. `join @pat`. `sleep 30m`, `pause`, `resume`. `repeat #land-7/@ci` is an awkward case. `cat land`. A path is room first, then the member: `#land-7/@ci`, `../@ci`, `#land-7/t7/@b`.';

  // ── drawing ───────────────────────────────────────────────────────────────────────────────────────────────

  const CSS = `
  .vc { --bg:#0d0e10; --pane:#111214; --sunk:#0a0b0c; --ink:#e6e7ea; --faint:#aeb2ba; --dim:#7d818b; --line:#2b2d31; --accent:#9eb1ff;
    --ok:#71d083; --bad:#ff9592; --warn:#ffca16; --tmux:#1f4a31; --tmux-ink:#d6f5df; --tmux-hi:#3a8a58;
    --c-room:#7aa7ff; --c-person:#f5a6c8; --c-agent:#7ce2fe; --c-process:#4cccb9; --c-step:#e08cf0; --c-hole:#ffca16; --c-job:#ffca16;
    --c-program:#b494ff; --c-input:#ffa359; --c-answer:#5ecc71; --c-flag:#ffb77a; --c-value:#8fd6c9; --c-keyword:#ff678d; --c-op:#08c0ef;
    --c-punct:#8b8d98; --c-comment:#6f7177; --c-field:#ffcf8a; --c-type:#e08cf0; --c-verb:#ff678d; --c-unknown:#ff9592;
    height:100%; display:grid; grid-template-rows:minmax(0,1fr) auto; background:var(--bg); color:var(--ink); font:13.5px/1.5 var(--sans); }
  .vc code, .vc pre { font-family:var(--mono); font-variant-ligatures:none; }
  .vc code { font-size:12.5px; }
  .vc-main { display:grid; grid-template-columns:minmax(0,1fr) 470px; min-height:0; }
  .vc-pane { display:grid; grid-template-rows:auto minmax(0,1fr); min-height:0; border:1px solid var(--line); }
  .vc-pane.active { border-color:var(--tmux-hi); }
  .vc-ptitle { font:11.5px var(--mono); color:var(--dim); padding:3px 10px; border-bottom:1px solid var(--line); display:flex; gap:10px; align-items:baseline; white-space:nowrap; overflow:hidden; }
  .vc-pane.active > .vc-ptitle { color:var(--tmux-ink); }
  .vc-ptitle .what { font:11.5px var(--sans); color:var(--dim); overflow:hidden; text-overflow:ellipsis; }
  .vc-shell { display:grid; grid-template-rows:auto minmax(0,1fr) auto; min-height:0; }
  .vc-task { padding:6px 12px; border-bottom:1px solid var(--line); display:grid; gap:4px; font-size:12px; color:var(--faint); }
  .vc-task .row { display:flex; flex-wrap:wrap; gap:4px; align-items:center; }
  .vc-task .lbl { width:96px; color:var(--dim); flex:none; }
  .vc-task .nums, .vc-task .awk { display:flex; flex-wrap:wrap; gap:4px; }
  .vc-task button { font:11.5px var(--mono); color:var(--ink); background:var(--pane); border:1px solid var(--line); border-radius:5px; padding:0 6px; min-height:21px; cursor:pointer; }
  .vc-task button.done { color:var(--dim); }
  .vc-task button.next { border-color:var(--accent); }
  .vc-task button:hover { border-color:var(--dim); }
  .vc-task button:disabled { cursor:default; color:var(--dim); }
  .vc button:focus-visible, .vc textarea:focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
  .vc-scroll { overflow:auto; padding:8px 12px 10px; min-height:0; }
  .vc-echo { display:flex; gap:8px; margin-top:8px; }
  .vc-echo .ps { font:12.5px/1.55 var(--mono); color:var(--c-room); white-space:pre; flex:none; }
  .vc-echo pre { margin:0; font-size:12.5px; line-height:1.55; white-space:pre-wrap; overflow-wrap:anywhere; }
  .vc-say { margin:2px 0 0; padding-left:10px; border-left:2px solid var(--line); color:var(--ink); font-size:13px; }
  .vc-say.bad { border-color:var(--bad); }
  .vc-say.note { border-color:var(--warn); }
  .vc-ev { font-size:12.5px; color:var(--faint); margin:1px 0 0; display:grid; grid-template-columns:36px 34px 1fr; gap:6px; }
  .vc-ev .t { font:11px var(--mono); color:var(--dim); text-align:right; padding-top:2px; }
  .vc-ev .who { font:11.5px var(--mono); color:var(--c-job); padding-top:1px; }
  .vc-ev.dim .msg { color:var(--dim); }
  .vc-ev.bad .msg { color:var(--bad); }
  .vc-ev.ok .msg { color:var(--ok); }
  .vc-ev.you .msg { color:var(--ink); }
  .vc-ask { margin:6px 0 4px; border:1px solid var(--warn); border-radius:8px; padding:6px 10px; background:#1d1a0d; }
  .vc-ask .head { font-size:13px; }
  .vc-ask ol { margin:4px 0; padding:0; list-style:none; display:grid; gap:1px; }
  .vc-ask li { display:grid; grid-template-columns:22px minmax(170px,auto) 1fr; gap:8px; font-size:12.5px; color:var(--faint); }
  .vc-ask li .n { font:12px var(--mono); color:var(--c-hole); text-align:right; }
  .vc-ask .how { font-size:12.5px; color:var(--faint); }
  .vc-block { margin:3px 0 2px; border-left:2px solid var(--line); padding:2px 0 2px 10px; }
  .vc-block .title { font:11.5px var(--mono); color:var(--dim); }
  .vc-codeblock { margin:3px 0; font-size:12.5px; line-height:1.55; white-space:pre-wrap; }
  .vc-row { display:flex; gap:7px; align-items:baseline; font-size:12.5px; line-height:1.5; flex-wrap:wrap; }
  .vc-row .g { font:12.5px var(--mono); color:#4b4e57; white-space:pre; }
  .vc-row .code { font:12.5px var(--mono); white-space:nowrap; }
  .vc-row .ann { color:var(--faint); font-size:12px; }
  .vc-row.here { background:#17203a; border-radius:4px; }
  .vc-row.dim .ann, .vc-row.dim .rich { color:var(--dim); }
  .vc-row .rich { color:var(--faint); font-size:12px; }
  .vc-tag { font:600 10.5px/1.45 var(--sans); border:1px solid currentColor; border-radius:4px; padding:0 4px; white-space:nowrap; }
  .vc-tag.here { color:var(--accent); } .vc-tag.seen { color:var(--ok); } .vc-tag.off { color:var(--dim); } .vc-tag.borrow { color:var(--c-process); }
  .vc-tag.new { color:var(--warn); } .vc-tag.ask { color:var(--c-hole); } .vc-tag.bad { color:var(--bad); } .vc-tag.run { color:var(--c-job); }
  .vc-prompt { border-top:1px solid var(--line); padding:6px 12px 8px; background:var(--sunk); }
  .vc-line { display:flex; gap:8px; align-items:flex-start; }
  .vc-line .ps { font:13px/1.6 var(--mono); color:var(--c-room); white-space:pre; flex:none; user-select:none; }
  .vc-box { position:relative; flex:1; }
  .vc-box pre, .vc-box textarea { margin:0; padding:0; border:0; font:13px/1.6 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; letter-spacing:0; tab-size:2; }
  .vc-box pre { min-height:1.6em; }
  .vc-box textarea { position:absolute; inset:0; width:100%; height:100%; resize:none; overflow:hidden; background:transparent; color:transparent; caret-color:var(--ink); outline:none; }
  .vc-box textarea::selection { background:rgba(158,177,255,.35); color:transparent; }
  .vc-hints { margin:4px 0 0; display:grid; gap:1px; max-height:150px; overflow:auto; }
  .vc-hint { font-size:12.5px; color:var(--dim); display:flex; gap:6px; align-items:baseline; }
  .vc-hint .w { font:600 10.5px var(--sans); text-transform:uppercase; letter-spacing:.04em; flex:none; width:58px; }
  .vc-hint.bad .w { color:var(--bad); } .vc-hint.warn .w { color:var(--warn); } .vc-hint.bad { color:var(--faint); }
  .vc-keys { font-size:11.5px; color:var(--dim); margin-top:3px; }
  .vc-side { display:grid; grid-template-rows:minmax(0,58fr) minmax(0,42fr); min-height:0; }
  .vc-side .body { overflow:auto; padding:6px 10px 10px; min-height:0; }
  .vc-side h4 { margin:8px 0 2px; font:600 11px var(--sans); text-transform:uppercase; letter-spacing:.05em; color:var(--dim); }
  .vc-side h4:first-child { margin-top:0; }
  .vc-legend { font-size:11.5px; color:var(--dim); margin:0 0 4px; }
  .vc-status { display:flex; align-items:center; background:var(--tmux); color:var(--tmux-ink); font:12px/24px var(--mono); white-space:nowrap; overflow:hidden; }
  .vc-status > span { padding:0 10px; }
  .vc-status .sess { background:var(--tmux-hi); color:#06140b; font-weight:700; }
  .vc-status .where b { color:#fff; }
  .vc-status .job { border-left:1px solid #2f6a47; }
  .vc-status .job.ask { background:#5a4a10; color:#ffe9a6; }
  .vc-status .job.off { color:#8fb39c; }
  .vc-status .right { margin-left:auto; color:#b9e4c6; }
  .r-room { color:var(--c-room); } .r-person { color:var(--c-person); } .r-agent { color:var(--c-agent); } .r-process { color:var(--c-process); font-weight:600; }
  .r-step { color:var(--c-step); } .r-hole { color:var(--c-hole); font-weight:700; } .r-job { color:var(--c-job); } .r-program { color:var(--c-program); }
  .r-input { color:var(--c-input); } .r-answer { color:var(--c-answer); } .r-flag { color:var(--c-flag); } .r-value { color:var(--c-value); }
  .r-keyword { color:var(--c-keyword); } .r-op { color:var(--c-op); } .r-punct { color:var(--c-punct); } .r-comment { color:var(--c-comment); font-style:italic; }
  .r-field { color:var(--c-field); } .r-type { color:var(--c-type); } .r-verb { color:var(--c-verb); font-weight:600; } .r-text { color:var(--ink); }
  .r-new-name { color:var(--ink); text-decoration:underline dotted var(--dim); text-underline-offset:3px; }
  .r-unknown { color:var(--c-unknown); text-decoration:underline wavy var(--c-unknown); text-underline-offset:3px; }
  .e-error { text-decoration:underline wavy var(--bad); text-underline-offset:3px; }
  .e-warning { text-decoration:underline dotted var(--warn); text-underline-offset:3px; }
  `;

  const paint = (text, spans) => {
    let out = '';
    let at = 0;
    for (const s of [...(spans || [])].sort((a, b) => a.from - b.from)) {
      if (s.from < at || s.to <= s.from) continue;
      out += esc(text.slice(at, s.from));
      const cls = `r-${s.role}${s.err && s.role !== 'unknown' ? ' e-' + s.err : ''}`;
      const tip = s.reason || s.info;
      out += `<span class="${cls}"${tip ? ` title="${esc(tip)}"` : ''}>${esc(text.slice(s.from, s.to))}</span>`;
      at = s.to;
    }
    return out + esc(text.slice(at));
  };

  // A light colorer for code inside fabsh's sentences, so every line in the scrollback is colored too.
  const SNIP = /(?:(#[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*|\.\.(?:\/\.\.)*|\.|[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*)\/)?(@[A-Za-z0-9_-]+)|(#[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*)|(\?\?\?)|(->)|(--[A-Za-z0-9_-]+)|("[^"]*")|(\b\d+(?:ms|s|m|h|d)\b|\b[0-9a-f]{7}\b|\b\d+\b)|\b([a-z][a-z0-9_-]*)\.([a-z][a-z0-9_]*)\b|\b([a-z][a-z0-9_-]*)\b|([{}()[\],.:&|$⏎])/g;
  const snip = (s, w, Flow) => {
    let out = '';
    let at = 0;
    const cls = (c, t) => `<span class="r-${c}">${esc(t)}</span>`;
    SNIP.lastIndex = 0;
    let m;
    while ((m = SNIP.exec(s))) {
      out += esc(s.slice(at, m.index));
      at = m.index + m[0].length;
      if (m[2]) { out += (m[1] !== undefined ? cls('room', m[1] + '/') : '') + cls(w.kindOf((m[1] !== undefined ? m[1] + '/' : '') + m[2]), m[2]); continue; }
      if (m[3]) { out += cls('room', m[3]); continue; }
      if (m[4]) { out += cls('hole', m[4]); continue; }
      if (m[5]) { out += cls('op', m[5]); continue; }
      if (m[6]) { out += cls('flag', m[6]); continue; }
      if (m[7] || m[8]) { out += cls('value', m[7] || m[8]); continue; }
      if (m[9]) { out += cls(Flow.describe(m[9]) ? 'program' : 'step', m[9]) + cls('punct', '.') + cls('input', m[10]); continue; }
      if (m[11]) {
        const t = m[11];
        const c = VERBS.has(t) ? 'verb' : KEYWORDS.has(t) || ENDS.has(t) ? 'keyword' : w.isJob(t) ? 'job' : Flow.describe(t) ? 'program' : /^(pushed|stuck|approved|changes|green|red|yes|no|timeout|merged|refused)$/.test(t) ? 'answer' : /^(check|fix|merge|question)$/.test(t) ? 'input' : 'text';
        out += cls(c, t);
        continue;
      }
      out += cls('punct', m[12]);
    }
    return out + esc(s.slice(at));
  };
  // core reads a last `&` as "and send to one more target", so it would keep the line open; here a last `&` with every
  // brace closed means "in the background", and the line is whole.
  const needsMore = (Flow, t) => t.includes('{') && Flow.needsMore(t.replace(/&\s*$/, ''));
  const rich = (s, w, Flow) => String(s).split('`').map((part, i) => (i % 2 ? `<code>${snip(part, w, Flow)}</code>` : esc(part))).join('');

  const mount = (root, Flow) => {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const w = makeWorld(Flow);
    root.innerHTML = `
      <div class="vc">
        <div class="vc-main">
          <section class="vc-pane active" aria-label="the shell">
            <div class="vc-ptitle"><span>0: fabsh</span><span class="what">one prompt; a run forks a room; any name can be a path</span></div>
            <div class="vc-shell">
              <div class="vc-task" aria-label="the task and the awkward cases; each button only fills the prompt">
                <div class="row"><span class="lbl">The task</span><span class="nums"></span></div>
                <div class="row"><span class="lbl">Next line</span><button type="button" data-next></button></div>
                <div class="row"><span class="lbl">Awkward cases</span><span class="awk"></span></div>
              </div>
              <div class="vc-scroll" role="log" aria-live="polite"></div>
              <div class="vc-prompt">
                <div class="vc-line"><span class="ps" aria-hidden="true"></span><div class="vc-box"><pre aria-hidden="true"></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" rows="1" aria-label="the line"></textarea></div></div>
                <div class="vc-hints" aria-live="polite"></div>
                <div class="vc-keys">Enter runs the line. A <code>{</code> left open continues it on the next line. Tab puts a suggested fix into the line. Up and Down walk the history.</div>
              </div>
            </div>
          </section>
          <div class="vc-side">
            <section class="vc-pane" aria-label="the room tree, live">
              <div class="vc-ptitle"><span>1: watch tree</span><span class="what">every room and member, and what each name reaches from where you are</span></div>
              <div class="body" data-tree></div>
            </section>
            <section class="vc-pane" aria-label="what is running, live">
              <div class="vc-ptitle"><span>2: watch ps</span><span class="what">jobs, what they borrow, whose answers count, leftover work</span></div>
              <div class="body" data-ps></div>
            </section>
          </div>
        </div>
        <div class="vc-status" aria-label="status line"></div>
      </div>`;
    const $ = (s) => root.querySelector(s);
    const input = $('textarea');
    const hl = $('.vc-box pre');
    const psEl = $('.vc-line .ps');
    const hintsEl = $('.vc-hints');
    const scroll = $('.vc-scroll');
    const treeEl = $('[data-tree]');
    const psPane = $('[data-ps]');
    const statusEl = $('.vc-status');
    const R = (s) => rich(s, w, Flow);
    const history = [];
    let hIndex = 0;
    let draft = '';
    let taskAt = 0;
    let lastRead = null;

    const tagHtml = (t) => `<span class="vc-tag ${esc(t[1])}">${esc(t[0])}</span>`;
    const rowHtml = (r) => {
      const code = r.code ? `<span class="code">${snip(r.code, w, Flow)}</span>` : '';
      const richPart = r.rich ? `<span class="rich">${R(r.rich)}</span>` : '';
      return `<div class="vc-row${r.here ? ' here' : ''}${r.tone === 'dim' ? ' dim' : ''}">${r.g ? `<span class="g">${esc(r.g)}</span>` : ''}${code}${richPart}${r.ann ? `<span class="ann">${R(r.ann)}</span>` : ''}${(r.tags || []).map(tagHtml).join('')}</div>`;
    };

    const nearBottom = () => scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
    const append = (html) => {
      const stick = nearBottom();
      const el = document.createElement('div');
      el.innerHTML = html;
      while (el.firstChild) scroll.appendChild(el.firstChild);
      while (scroll.children.length > 1500) scroll.removeChild(scroll.firstChild);
      if (stick) scroll.scrollTop = scroll.scrollHeight;
    };
    const itemHtml = (it) => {
      switch (it.kind) {
        case 'echo': {
          const lines = it.text.split('\n');
          const ps = [`${it.room} $`, ...lines.slice(1).map(() => ' '.repeat(it.room.length) + ' >')].join('\n');
          return `<div class="vc-echo"><span class="ps">${esc(ps)}</span><pre>${paint(it.text, it.spans)}</pre></div>`;
        }
        case 'say': return `<div class="vc-say ${esc(it.tone)}">${it.tone === 'bad' ? '<span class="vc-tag bad">error</span> ' : it.tone === 'note' ? '<span class="vc-tag new">note</span> ' : ''}${R(it.text)}</div>`;
        case 'event': return `<div class="vc-ev ${esc(it.tone)}"><span class="t">t${it.t}</span><span class="who">${esc(it.job || 'you')}</span><span class="msg">${R(it.text)}</span></div>`;
        case 'ask': return `<div class="vc-ask" role="group" aria-label="a hole asks you"><div class="head"><span class="vc-tag ask">${esc(it.job)} asks you</span> ${R(it.text)}</div><ol>${it.options.map((o) => `<li><span class="n">${o.n}</span><code>${snip(o.target, w, Flow)}</code><span>${R(o.note)}</span></li>`).join('')}</ol><div class="how">Type <code>${snip(it.pick, w, Flow)}</code> to pick option 1, or another number. Until then ${esc(it.job)} waits at the hole.</div></div>`;
        case 'block': return `<div class="vc-block"><div class="title">${esc(it.title)}</div>${it.rows.map(rowHtml).join('')}</div>`;
        case 'code': return `<div class="vc-block"><div class="title">${esc(it.title)}</div><pre class="vc-codeblock">${paint(it.text, w.read(it.text).spans)}</pre></div>`;
        default: return '';
      }
    };

    const renderPanes = () => {
      treeEl.innerHTML = `<h4>Names from ${esc(w.pathOf(w.cwd))}</h4><p class="vc-legend">A bare name looks here, then in each room above, live. Anything else needs its path. Nothing is copied into a room.</p>${w.namesRows(w.cwd).map(rowHtml).join('')}<h4>The room tree</h4>${w.treeRows().map(rowHtml).join('')}`;
      const rows = w.psRows();
      psPane.innerHTML = `<h4>Jobs</h4>${rows.filter((r) => r.sec === 'jobs').map(rowHtml).join('')}<h4>Summoned programs</h4>${rows.filter((r) => r.sec === 'programs').map(rowHtml).join('')}`;
      const s = w.status();
      statusEl.innerHTML = `<span class="sess">[rooms]</span><span class="where">you are in <b>${esc(s.chain[s.chain.length - 1])}</b>${s.chain.length > 1 ? ` (in ${esc(s.chain.slice(0, -1).join(' › '))})` : ''}</span>${s.jobs.map((j) => `<span class="job ${esc(j.tone)}">${esc(j.text)}</span>`).join('')}<span class="right">tick ${s.t}, 1 tick = 1 min, clock ${s.paused ? 'paused' : w.alive() ? 'running' : 'idle'}</span>`;
    };

    const renderTask = () => {
      $('.nums').innerHTML = TASK.map((l, i) => `<button type="button" data-task="${i}" class="${i < taskAt ? 'done' : i === taskAt ? 'next' : ''}" title="${esc(l)}" aria-label="task line ${i + 1}: ${esc(l)}">${i + 1}</button>`).join('');
      const nx = $('[data-next]');
      nx.innerHTML = taskAt < TASK.length ? `${taskAt + 1}. ${snip(TASK[taskAt], w, Flow)}` : 'the task is done; try the awkward cases';
      nx.disabled = taskAt >= TASK.length;
      $('.awk').innerHTML = AWKWARD.map((a, i) => `<button type="button" data-awk="${i}" title="${esc(a.why)}">${snip(a.line, w, Flow)}</button>`).join('');
    };

    const sync = () => {
      const text = input.value;
      const a = w.read(text);
      lastRead = a;
      hl.innerHTML = paint(text, a.spans) + '\n';
      const room = w.pathOf(w.cwd);
      psEl.textContent = [`${room} $`, ...text.split('\n').slice(1).map(() => ' '.repeat(room.length) + ' >')].join('\n');
      const more = needsMore(Flow, text);
      let hints = a.hints || [];
      if (more) hints = [{ tone: 'ok', text: 'a `{` is still open, so Enter starts a new line' }, ...hints.filter((x) => x.tone !== 'bad')];
      if (!text.trim()) hints = [{ tone: 'ok', text: `You are in \`${room}\`. Type a line, or take the next line of the task above. \`help\` lists the words.` }];
      if (a.fix && !more) hints.push({ tone: 'ok', text: `Tab puts the fix into the line: \`${(text.slice(0, a.fix.from) + a.fix.text + text.slice(a.fix.to)).trim()}\`` });
      hintsEl.innerHTML = hints.map((h) => `<div class="vc-hint ${esc(h.tone)}"><span class="w">${h.tone === 'bad' ? 'error' : h.tone === 'warn' ? 'warning' : 'reads as'}</span><span>${R(h.text)}</span></div>`).join('');
    };
    const setText = (t) => { input.value = t; input.setSelectionRange(t.length, t.length); sync(); };

    const unsub = w.on((fresh) => {
      for (const it of fresh) {
        if (it.kind === 'clear') { scroll.innerHTML = ''; continue; }
        append(itemHtml(it));
      }
      renderPanes();
      sync();
    });

    const enter = () => {
      const text = input.value;
      if (!text.trim()) return;
      if (history[history.length - 1] !== text) history.push(text);
      hIndex = history.length;
      draft = '';
      if (taskAt < TASK.length && text.trim() === TASK[taskAt]) taskAt++;
      input.value = '';
      w.exec(text);
      renderTask();
      sync();
    };
    const onKey = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const t = input.value;
        if (e.shiftKey || needsMore(Flow, t)) {
          const at = input.selectionStart;
          const before = t.slice(0, at);
          const indent = needsMore(Flow, before) ? '  ' : '';
          input.value = before + '\n' + indent + t.slice(input.selectionEnd);
          input.setSelectionRange(at + 1 + indent.length, at + 1 + indent.length);
          sync();
          return;
        }
        enter();
        return;
      }
      if (e.key === 'Tab') {
        if (lastRead && lastRead.fix) { e.preventDefault(); const f = lastRead.fix; const t = input.value; setText(t.slice(0, f.from) + f.text + t.slice(f.to)); }
        return;
      }
      if (e.key === 'c' && e.ctrlKey) { e.preventDefault(); setText(''); return; }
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
    input.addEventListener('keydown', onKey);
    input.addEventListener('input', sync);
    const taskBox = $('.vc-task');
    const onTaskClick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.task != null) setText(TASK[Number(b.dataset.task)]);
      else if (b.hasAttribute('data-next') && taskAt < TASK.length) setText(TASK[taskAt]);
      else if (b.dataset.awk != null) setText(AWKWARD[Number(b.dataset.awk)].line);
      input.focus();
    };
    taskBox.addEventListener('click', onTaskClick);

    const timer = setInterval(() => { if (!w.paused && w.alive()) w.tick(); }, 1000);

    append(`<div class="vc-say">${R('A shell over a tree of rooms. You start in `#project`, the top room, where every teammate is a member. `cd` moves you. A bare `@name` resolves where you are, then in each room above; any name can also be written as a path, room first: `#land-7/@ci`. The panes on the right are a live `tree` and `ps`. The buttons above only fill the prompt.')}</div>`);
    renderTask();
    renderPanes();
    sync();
    input.focus();

    return () => {
      clearInterval(timer);
      unsub();
      w.dispose();
      input.removeEventListener('keydown', onKey);
      input.removeEventListener('input', sync);
      taskBox.removeEventListener('click', onTaskClick);
      style.remove();
    };
  };

  window.Variants = window.Variants || {};
  window.Variants.C = { name: 'rooms as a file tree', mount, makeWorld, TASK };
})();
