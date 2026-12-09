// PROTOTYPE, never merged: three ways rooms could hold what a flow summons.
// variant-a.js: "fork copies". A forked room gets a copy of its parent's members at that moment, then lives on its own,
// like unix fork() or a git branch. A name resolves only in the room you are in. It looks like a chat room: one message
// per line, and each summoned thing posts as a member. The engine (core.js, window.Flow and Flow.summon) checks, runs,
// sends and summons; this file owns the room tree, the copies, name lookup, holes and the extra coloring.
(function () {
  'use strict';

  const ME = '@owner';
  const ROOT_PEOPLE = ['@owner', '@alex', '@sam'];
  const ROOT_AGENTS = ['@scout'];

  // land.fabsh, the saved script `land` runs. It routes to @review and @ci, which it does not own.
  const LAND = [
    '// land.fabsh: one ticket from first push to merge. @review and @ci are borrowed, never owned',
    'args --ticket number',
    'build --ticket $ticket as b  { pushed by head -> @review.check, stuck -> stopped }',
    '@review                     { approved -> @ci.check, changes max 2 -> b.fix }',
    '@ci                         { green -> @owner.question { text: "merge it?" } within 1d, red max 3 -> b.fix { head: sha, notes: [log] } }',
    '@owner                      { yes -> done, no -> stopped, timeout -> stopped }',
  ].join('\n');

  // The task, line by line, as buttons that only fill the prompt. `sleep` is the one way time moves here.
  const TASK = [
    { line: 'summon review --by @scout in #land-7', room: '#project', note: 'start review in another room' },
    { line: 'cd #land-7', room: '#project' },
    { line: 'summon ci', room: '#land-7', note: 'like touch: it starts here' },
    { line: 'land --ticket 7 as t7', room: '#land-7', note: 'forks #land-7/t7, a copy' },
    { line: 'sleep 9m', room: '#land-7', note: 'let t7 push and review' },
    { line: '@ci check --head 3fa9c1e', room: '#land-7', note: 'borrowed: does t7 count it?' },
    { line: 'sleep 3m', room: '#land-7' },
    { line: 'cd #bug-9', room: '#land-7' },
    { line: '@ci check --head 3fa9c1e', room: '#bug-9', note: 'which ci, if any?' },
    { line: 'build --ticket 9 as b { pushed -> ??? within 1h, stuck -> stopped } &', room: '#bug-9', note: 'a hole' },
    { line: 'sleep 4m', room: '#bug-9', note: 'b pushes; the hole asks' },
    { line: 'j1 1', room: '#bug-9', note: 'pick from the hole' },
    { line: 'summon ci', room: '#bug-9', note: 'a second ci, here only' },
    { line: 'cd #project', room: '#bug-9' },
    { line: '@ci status', room: '#project', note: "the teammate's view" },
    { line: 'cd #land-7', room: '#project' },
    { line: 'dismiss ci', room: '#land-7', note: 'refused while t7 borrows it' },
    { line: 'stop t7', room: '#land-7', note: 'then the leftover work' },
    { line: 'sleep 3m', room: '#land-7', note: 'the leftover finishes' },
  ];
  const AWKWARD = [
    { label: 'a late teammate', lines: ['#project invite @pat', '#land-7/t7 @pat are you here?'], note: '@pat joins after t7 forked' },
    { label: 'two cis, from the top', lines: ['#project @ci status', '#land-7 @ci status', '#bug-9 @ci status'] },
    { label: 'green twice at a hole', lines: ['#bug-9 ci.check as c { green -> ??? within 1h, red -> stopped } &', '#bug-9 j2.c.check --head a1f3c9e', '#bug-9 j2.c.check --head a1f3c9e', 'sleep 6m'], note: 'after `summon ci` in #bug-9' },
    { label: 'a hole with no time', lines: ['build --ticket 9 as b { pushed -> ???, stuck -> stopped } &'] },
    { label: 'a hole times out', lines: ['#bug-9 build --ticket 9 as b { pushed -> ??? within 30m, stuck -> stopped } &', 'sleep 40m'] },
  ];

  // ── small helpers ──
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const prose = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
  const clock = (t) => (t < 60 ? `${t}m` : `${Math.floor(t / 60)}h${t % 60 ? String(t % 60).padStart(2, '0') + 'm' : ''}`);
  const ticksOf = (d) => {
    const m = /^(\d+)(s|m|h|d)?$/.exec(String(d || ''));
    if (!m) return null;
    const n = Number(m[1]);
    return { s: Math.max(1, Math.ceil(n / 60)), m: n, h: n * 60, d: n * 1440 }[m[2] || 'm'];
  };
  const andList = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  const at0 = (text, w) => (w ? text.indexOf(w) : text.length);

  // A line rewritten for the engine, with every position mapped back to what the person typed.
  const rewrite = (orig, edits) => {
    const es = edits.slice().sort((a, b) => a.from - b.from);
    let out = '';
    let s = 0;
    const segs = [];
    for (const e of es) {
      if (e.from > s) { segs.push({ o: s, n: out.length, len: e.from - s, same: true }); out += orig.slice(s, e.from); }
      segs.push({ o: e.from, oTo: e.to, n: out.length, len: e.text.length, same: false, tail: !!e.tail });
      out += e.text;
      s = Math.max(s, e.to);
    }
    if (s < orig.length) { segs.push({ o: s, n: out.length, len: orig.length - s, same: true }); out += orig.slice(s); }
    const back = (p, end) => {
      for (const g of segs) {
        const inside = end ? p > g.n && p <= g.n + g.len : p >= g.n && p < g.n + g.len;
        if (!inside) continue;
        if (g.same) return { at: g.o + (p - g.n) };
        return { at: end ? g.oTo : g.o, edit: true, tail: g.tail };
      }
      const last = segs[segs.length - 1];
      return { at: orig.length, edit: !!(last && !last.same && p > last.n), tail: !!(last && last.tail && p > last.n) };
    };
    return { text: out, back };
  };
  const mapSpans = (spans, rw) => (spans || []).flatMap((sp) => {
    const a = rw.back(sp.from, false);
    const b = rw.back(sp.to, true);
    if (a.edit || b.edit) return [];
    return [{ ...sp, from: a.at, to: b.at }];
  });
  const mapDiag = (g, rw) => {
    const a = rw.back(g.from, false);
    const b = rw.back(Math.max(g.to, g.from), true);
    const m = { ...g, from: a.at, to: Math.max(a.at, b.at), tail: a.tail };
    if (g.fix) {
      const fa = rw.back(g.fix.from, false);
      const fb = rw.back(g.fix.to, true);
      if (fa.edit || fb.edit) delete m.fix;
      else m.fix = { ...g.fix, from: fa.at, to: Math.max(fa.at, fb.at) };
    }
    return m;
  };
  const shift = (xs, d) => xs.map((x) => ({ ...x, from: x.from + d, to: x.to + d, ...(x.fix ? { fix: { ...x.fix, from: x.fix.from + d, to: x.fix.to + d } } : {}) }));
  // Mine replace whatever the engine said for the same letters.
  const merge = (base, mine) => {
    const out = base.filter((s) => !mine.some((m) => s.from < m.to && m.from < s.to));
    return [...out, ...mine].sort((a, b) => a.from - b.from);
  };
  const handlesIn = (text) => {
    const out = [];
    const re = /"[^"\n]*"?|(@[a-z][a-z0-9_-]*)/gi;
    let m;
    while ((m = re.exec(text))) if (m[1]) out.push({ text: m[1], from: m.index, to: m.index + m[1].length });
    return out;
  };

  // ── the world: rooms, copies, lookup, runs, holes. No DOM, so a node harness can drive it. ──
  class World {
    constructor(F, opts) {
      opts = opts || {};
      this.F = F;
      this.t = 0;
      this.seed = opts.seed == null ? 39 : opts.seed; // 39: the task shows a late answer, leftover work and a clean pick
      this.seq = 0;
      this.jseq = 0;
      this.jobs = new Map();
      this.lanes = [];
      this.leftovers = [];
      this.handSends = [];
      this.rooms = [];
      this.listeners = [];
      this.last = null;
      const T = (this.T = F.summon.table({ me: ME, people: [...ROOT_PEOPLE, ...ROOT_AGENTS] }));
      // The engine's table keeps one name space; here each room has its own. Before every read the table is pointed at
      // the room's own map, and these four are answered by the world, which knows which room's @ci a run holds.
      T.routers = (name) => this.routersOf(T.procs.get(name)).map((j) => j.name);
      T.refresh = () => {};
      T.fromJob = () => {};
      T.fromLane = () => {};
      const root = (this.root = this.makeRoom('project', null, 'root'));
      for (const p of ROOT_PEOPLE) root.members.set(p, { name: p, kind: 'person', origin: 'here', home: root, at: 0, note: p === ME ? 'you; joined the project' : 'joined the project' });
      for (const a of ROOT_AGENTS) root.members.set(a, { name: a, kind: 'agent', origin: 'here', home: root, at: 0, note: 'an agent; joined the project' });
      this.here = root;
      // `land` is a saved script. Checking it needs a @review and a @ci, so it is saved against stand-ins; each run binds
      // the real ones again, from its own room, at the moment it starts.
      const keep = T.procs;
      T.procs = new Map([
        ['review', { name: 'review', kind: 'program', program: 'review', version: '1.0.0', argText: '--by @scout', state: 'idle' }],
        ['ci', { name: 'ci', kind: 'program', program: 'ci', version: '1.0.0', argText: '', state: 'idle' }],
      ]);
      const d = T.define('land', LAND);
      T.procs = keep;
      if (!d.ok) throw new Error('land did not save: ' + JSON.stringify(d.diagnostics));
      this.post(root, { kind: 'sys', says: 'This is #project. Every teammate is a member here, because joining the project puts them here. Rooms below it were forked from it: each got a copy of its members at that moment.' });
      this.enter('fork #land-7');
      this.enter('fork #bug-9');
    }

    on(fn) { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter((x) => x !== fn); }; }
    changed() { for (const fn of this.listeners.slice()) fn(); }

    // ── rooms ──
    makeRoom(name, parent, made) {
      const r = { name, parent, children: [], members: new Map(), procs: new Map(), log: [], unread: 0, at: this.t, made, job: null };
      r.path = !parent ? '#project' : parent.parent ? `${parent.path}/${name}` : `#${name}`;
      this.rooms.push(r);
      if (parent) parent.children.push(r);
      return r;
    }
    fork(parent, name, made) {
      const r = this.makeRoom(name, parent, made);
      for (const [n, m] of parent.members) {
        if (m.kind === 'step') continue;
        r.members.set(n, { ...m, origin: 'copy', from: parent, at: this.t, home: m.origin === 'copy' ? m.home : parent, src: m.origin === 'copy' ? m.src : m });
      }
      r.procs = new Map(parent.procs);
      return r;
    }
    unmake(r) {
      this.rooms = this.rooms.filter((x) => x !== r);
      if (r.parent) r.parent.children = r.parent.children.filter((x) => x !== r);
    }
    findRoom(text, from) {
      const s = String(text || '').trim();
      if (s === '..') return from.parent || null;
      if (!s.startsWith('#')) return null;
      const exact = this.rooms.find((r) => r.path === s);
      if (exact) return exact;
      const leaf = this.rooms.filter((r) => '#' + r.name === s);
      return leaf.length === 1 ? leaf[0] : null;
    }
    above(r) { const out = []; for (let p = r.parent; p; p = p.parent) out.unshift(p); return out; }
    isAbove(a, b) { for (let p = b.parent; p; p = p.parent) if (p === a) return true; return false; }
    linkBelow(a, b) { let x = b; while (x && x.parent !== a) x = x.parent; return x; }
    peopleOf(r) { return [...r.members.values()].filter((m) => m.kind === 'person' || m.kind === 'agent').map((m) => m.name); }
    view(r) { this.T.procs = r.procs; this.T.people = this.peopleOf(r); }
    visibleJobs(r) { return [...this.jobs.values()].filter((j) => j.home === r || j.room === r); }
    env(r) { return { jobs: Object.fromEntries(this.visibleJobs(r).map((j) => [j.name, j.run])), agents: [], people: this.peopleOf(r), me: ME }; }

    // ── names ──
    pathOf(r, m) { return `${r.path}/${m.name}`; }
    resolve(r, name) {
      const m = r.members.get(name);
      return m ? { m, path: this.pathOf(r, m) } : null;
    }
    // Where a name lives instead, and why this room has no copy of it.
    whyNot(r, name) {
      const homes = this.rooms.filter((x) => x !== r && x.members.has(name) && x.members.get(name).origin === 'here');
      const why = [];
      const below = [];
      const across = [];
      for (const h of homes) {
        const m = h.members.get(name);
        const where = this.pathOf(h, m);
        const was = m.kind === 'program' || m.kind === 'agent' ? 'was summoned' : m.kind === 'step' ? 'became a step' : 'joined';
        if (this.isAbove(h, r)) {
          const link = this.linkBelow(h, r);
          why.push({ where, room: h, says: `${where} ${was} at ${clock(m.at)}, after ${link.path} was copied from ${h.path} at ${clock(link.at)}${link !== r ? `, and ${r.path} copied it in turn` : ''}. A copy never updates` });
        } else if (this.isAbove(r, h)) below.push({ where, room: h });
        else across.push({ where, room: h });
      }
      if (below.length) why.push({ where: below[0].where, room: below[0].room, rooms: below.map((x) => x.room), says: `${andList(below.map((x) => x.where))} ${below.length === 1 ? 'is in a room' : 'are in rooms'} below this one. Copies only go down, at the fork, so nothing below is seen from here` });
      if (across.length) why.push({ where: across[0].where, room: across[0].room, rooms: across.map((x) => x.room), says: `${andList(across.map((x) => x.where))} ${across.length === 1 ? 'is in another room' : 'are in other rooms'}. Rooms are copies, so nothing is looked up across them` });
      return why;
    }
    describeMember(r, m) {
      const P = m.proc;
      const what = m.kind === 'program' ? `${P.program} ${P.version}${P.argText ? ' ' + P.argText : ''}` : m.kind === 'step' ? `${m.job.name}'s step, ${m.program}` : m.kind;
      if (m.origin === 'copy') return `${what}; a copy of ${this.pathOf(m.home, m.src)}, made when ${r.path} forked at ${clock(m.at)}${m.proc ? ', the same running program' : ''}`;
      if (m.kind === 'program') return `${what}; summoned here at ${clock(m.at)}`;
      if (m.kind === 'step') return `${what}; owned by ${m.job.name}${m.picked ? ', started by your pick' : ''}`;
      return `${what}; ${m.note || 'a member here'}`;
    }
    hint(r, h) {
      const name = h.text;
      const res = this.resolve(r, name);
      if (res) {
        const P = res.m.proc;
        const by = P ? this.routersOf(P) : [];
        return { ok: true, name, to: res.path, says: `${this.describeMember(r, res.m)}${P ? `; ${this.procState(P).says}${by.length ? `; borrowed by ${andList(by.map((j) => j.name))}` : ''}` : ''}` };
      }
      const why = this.whyNot(r, name);
      return { ok: false, name, to: `nothing in ${r.path}`, says: why.length ? why.map((w) => w.says).join('. ') : `nobody is ${name} anywhere`, there: why.flatMap((w) => (w.rooms || [w.room]).filter((x) => x.made !== 'run').map((x) => x.path)) };
    }

    // ── what a program is doing now, read from every run and lane that holds it ──
    routersOf(proc) {
      if (!proc) return [];
      return [...this.jobs.values()].filter((j) => j.run.status === 'running' && Object.values(j.bound).includes(proc));
    }
    stepOf(job, proc) { return Object.keys(job.bound).find((n) => job.bound[n] === proc); }
    openInputs(job, step) {
      const queue = [];
      for (const ev of job.run.trace) {
        if (ev.step !== step) continue;
        if (ev.kind === 'arrive' && ev.mark !== 'dropped') queue.push(ev);
        if (ev.kind === 'answer') queue.shift();
      }
      return queue;
    }
    procState(proc) {
      if (proc.gone) return { word: 'gone', says: 'dismissed' };
      for (const j of this.routersOf(proc)) {
        const s = this.stepOf(j, proc);
        if (this.openInputs(j, s).length) return { word: 'working', says: `working for ${j.name}` };
      }
      if (this.lanes.some((l) => l.proc === proc && l.run.status === 'running')) return { word: 'working', says: 'working for you' };
      const lo = this.leftovers.find((l) => l.proc === proc && !l.finished);
      if (lo) return { word: 'leftover', says: `still on leftover work for ${lo.job.name}, which ended` };
      return { word: 'idle', says: 'idle' };
    }
    homeOf(proc) { return this.rooms.find((r) => [...r.members.values()].some((m) => m.proc === proc && m.origin === 'here')); }
    procPath(proc) {
      const h = this.homeOf(proc);
      return h ? `${h.path}/@${proc.name}` : `@${proc.name}`;
    }

    // ── the scrollback: each room is a chat ──
    post(r, msg) {
      const m = { seq: ++this.seq, t: this.t, ...msg };
      r.log.push(m);
      if (r !== this.here) r.unread++;
      return m;
    }

    // ── reading a line ──
    read(text, room) {
      room = room || this.here;
      const out = { text, room, kind: 'empty', spans: [], diags: [], hints: [], will: [] };
      if (!text.trim()) return out;
      const pm = /^(\s*)(#[A-Za-z0-9/_.-]+)(\s+)(?=\S)/.exec(text);
      if (pm) {
        const from = pm[1].length;
        const to = from + pm[2].length;
        const target = this.findRoom(pm[2], room);
        const sp = { from, to, text: pm[2], role: 'room' };
        if (!target) {
          sp.role = 'unknown';
          sp.reason = `there is no room ${pm[2]}`;
          out.diags.push({ code: 'unknown-room', severity: 'error', from, to, message: `there is no room ${pm[2]}`, hint: `rooms: ${this.rooms.map((r) => r.path).join(', ')}` });
          out.spans.push(sp);
          out.kind = 'bad';
          return out;
        }
        sp.info = `${target.path}: this line is said there, as if you stood in it`;
        const sub = this.readBody(text.slice(pm[0].length), target);
        const d = pm[0].length;
        return { ...sub, text, prefix: target, room: target, spans: [sp, ...shift(sub.spans, d)], diags: shift(sub.diags, d), hints: [{ ok: true, name: pm[2], to: target.path, says: target === room ? 'this room' : `said in ${target.path}, without going there; names resolve there` }, ...sub.hints], body: sub.body, bodyAt: d };
      }
      return { ...this.readBody(text, room), bodyAt: 0 };
    }

    readBody(text, room) {
      const out = { text, body: text, room, kind: 'empty', spans: [], diags: [], hints: [], will: [] };
      const lead = /^\s*/.exec(text)[0].length;
      const words = text.trim().split(/\s+/);
      const w0 = words[0];
      const at = (i) => { let p = lead; for (let k = 0; k < i; k++) p = text.indexOf(words[k], p) + words[k].length; return text.indexOf(words[i], p); };
      const word = (i, role, more) => { const f = at(i); return { from: f, to: f + words[i].length, text: words[i], role, ...more }; };
      const bad = (code, i, message, hint) => { const s = word(i, 'unknown', { reason: message }); out.spans.push(s); out.diags.push({ code, severity: 'error', from: s.from, to: s.to, message, hint }); };
      const single = !text.includes('\n');

      if (single && w0 === 'cd') {
        out.kind = 'cd';
        out.spans.push(word(0, 'shell', { info: 'go to a room' }));
        if (!words[1]) { out.target = this.root; out.hints.push({ ok: true, name: 'cd', to: '#project', says: 'the top room' }); return out; }
        const r = this.findRoom(words[1], room);
        if (!r) { bad('unknown-room', 1, `there is no room ${words[1]}`, `rooms: ${this.rooms.map((x) => x.path).join(', ')}`); return out; }
        out.spans.push(word(1, 'room'));
        out.target = r;
        out.hints.push({ ok: true, name: words[1], to: r.path, says: r.made === 'run' ? `the room of the run ${r.job.name}, forked from ${r.parent.path} at ${clock(r.at)}` : r.parent ? `forked from ${r.parent.path} at ${clock(r.at)}; ${plural(r.members.size, 'member')}` : 'the top room' });
        for (let i = 2; i < words.length; i++) bad('syntax', i, 'cd takes one room');
        return out;
      }
      if (single && ['ls', 'who', 'ps', 'jobs', 'help', 'pwd'].includes(w0)) {
        out.kind = w0 === 'who' ? 'ls' : w0 === 'jobs' ? 'ps' : w0;
        out.spans.push(word(0, 'shell'));
        for (let i = 1; i < words.length; i++) bad('syntax', i, `${w0} takes nothing`);
        out.will.push({ ls: `list who and what is in ${room.path}`, ps: 'list every run, where it lives and what it borrows', help: 'list the words', pwd: `say where you are: ${room.path}` }[out.kind]);
        return out;
      }
      if (single && w0 === 'sleep') {
        out.kind = 'sleep';
        out.spans.push(word(0, 'shell', { info: 'let time pass; nothing else moves the clock here' }));
        const n = ticksOf(words[1]);
        if (!words[1] || n == null) { if (words[1]) bad('bad-time', 1, 'a time like `5m` or `1h`'); else out.diags.push({ code: 'missing-time', severity: 'error', from: text.length, to: text.length, message: 'sleep how long? like `5m` or `1h`' }); return out; }
        out.spans.push(word(1, 'value'));
        out.ticks = n;
        out.will.push(`let ${clock(n)} pass, from ${clock(this.t)} to ${clock(this.t + n)}`);
        return out;
      }
      if (single && w0 === 'fork') {
        out.kind = 'fork';
        out.spans.push(word(0, 'verb', { info: 'make a room below this one, with a copy of its members' }));
        const nm = words[1];
        if (!nm || !/^#[a-z][a-z0-9-]*$/.test(nm)) { if (nm) bad('bad-room', 1, 'a new room is `#` and lower case letters, digits and dashes'); else out.diags.push({ code: 'missing-room', severity: 'error', from: text.length, to: text.length, message: 'fork what? like `fork #spike`' }); return out; }
        if (room.children.some((c) => '#' + c.name === nm)) { bad('room-taken', 1, `${room.path} already has a room ${nm}`); return out; }
        out.spans.push(word(1, 'room', { info: 'a new room' }));
        out.name = nm.slice(1);
        const path = room.parent ? `${room.path}/${out.name}` : nm;
        out.hints.push({ ok: true, name: nm, to: path, says: `new; it copies ${plural(room.members.size, 'member')} of ${room.path} now, and never sees a later change there` });
        return out;
      }
      if (single && w0 === 'invite') {
        out.kind = 'invite';
        out.spans.push(word(0, 'verb', { info: 'a person joins this room' }));
        const nm = words[1];
        if (!nm || !/^@[a-z][a-z0-9-]*$/.test(nm)) { if (nm) bad('bad-name', 1, 'a person is `@` and a lower case name'); else out.diags.push({ code: 'missing-name', severity: 'error', from: text.length, to: text.length, message: 'invite who? like `invite @pat`' }); return out; }
        if (room.members.has(nm)) { bad('member-already', 1, `${nm} is already a member of ${room.path}`); return out; }
        out.spans.push(word(1, 'person'));
        out.name = nm;
        const below = this.rooms.filter((r) => this.isAbove(room, r));
        out.hints.push({ ok: true, name: nm, to: `${room.path}/${nm}`, says: below.length ? `joins ${room.path} only. ${andList(below.map((r) => r.path))} were copied earlier and will not see ${nm}` : `joins ${room.path}` });
        return out;
      }
      // `j1 1`: pick an option from a job's hole
      if (single && /^j\d+$/.test(w0) && words.length === 2 && /^\d+$/.test(words[1])) {
        out.kind = 'pick';
        const job = this.visibleJobs(room).find((j) => j.name === w0);
        if (!job) { bad('unknown-job', 0, `no job ${w0} here.${this.jobs.has(w0) ? ` ${w0} lives in ${this.jobs.get(w0).home.path}; names resolve only in the room you are in` : ''}`); return out; }
        out.spans.push(word(0, 'job'));
        const hole = job.holes.find((h) => h.status === 'open');
        if (!hole) { bad('no-hole', 1, `${w0} is not stopped at a hole${job.holes.length ? ` (its hole is ${job.holes[0].status})` : ''}`); return out; }
        const n = Number(words[1]);
        const opt = hole.options[n - 1];
        if (!opt) { bad('no-option', 1, `${w0}'s hole has options 1 to ${hole.options.length}`); return out; }
        out.spans.push(word(1, 'value'));
        out.job = job;
        out.hole = hole;
        out.opt = opt;
        out.hints.push({ ok: true, name: `${w0} ${n}`, to: opt.label, says: opt.says });
        out.will.push(`send ${hole.step}'s ${hole.answer} ${this.F.fmt(hole.held.value)} to ${opt.label}`);
        return out;
      }
      if (single && /^@/.test(w0)) return this.readAt(text, room, out, words, word);
      if (single && w0 === 'summon') return this.readSummon(text, room, out);
      // everything else is the engine's: dismiss, flows, scripts, stop, sends like t7.b.fix
      return this.readEngine(text, room, out);
    }

    readAt(text, room, out, words, word) {
      const name = words[0];
      const res = this.resolve(room, name);
      const h = this.hint(room, { text: name });
      out.hints.push(h);
      if (!res) {
        out.kind = 'bad';
        const sp = word(0, 'unknown', { reason: `${name} reaches nothing in ${room.path}` });
        out.spans.push(sp);
        for (let i = 1; i < words.length; i++) out.spans.push(word(i, 'text'));
        out.diags.push({ code: 'unknown-name', severity: 'error', from: sp.from, to: sp.to, message: `${name} reaches nothing here: ${room.path} has no member ${name}. ${h.says}.`, hint: h.there.length ? `say it where one lives: ${h.there.slice(0, 2).map((x) => `\`${x} ${text.trim()}\``).join(' or ')}, or \`cd ${h.there[0]}\`` : `members here: ${[...room.members.keys()].join(', ')}` });
        return out;
      }
      const m = res.m;
      if (words.length === 1 || (words.length === 2 && words[1] === 'status')) {
        out.kind = 'status';
        out.m = m;
        out.spans.push(word(0, m.kind === 'program' ? 'process' : m.kind === 'step' ? 'step' : m.kind, { info: `${res.path}: ${h.says}` }));
        if (words[1]) out.spans.push(word(1, 'shell'));
        out.will.push(`read ${res.path}: what it is, what it is doing, who borrows it`);
        return out;
      }
      // a step of the run whose room this is: `@b fix --notes x` is the engine's `t7.b.fix --notes x`
      if (m.kind === 'step') {
        const job = m.job;
        const sp0 = word(0, 'step', { info: `${res.path}: ${h.says}` });
        const restAt = at0(text, words[1]);
        const r = this.engine(text, room, [{ from: sp0.from, to: restAt, text: `${job.name}.${m.step}.` }]);
        return { ...out, ...r, spans: merge(r.spans, [sp0]), hints: out.hints };
      }
      if (m.kind === 'person' || m.kind === 'agent') {
        out.kind = 'message';
        out.m = m;
        out.spans.push(word(0, 'person'));
        const f = at0(text, words[1]);
        out.spans.push({ from: f, to: text.length, text: text.slice(f), role: 'text' });
        out.words = text.slice(f).trim();
        out.will.push(`a message to ${res.path}'s inbox; ${m.kind === 'agent' ? 'an agent answers when it takes its next turn' : 'a person answers when they answer'}`);
        return out;
      }
      // a summoned program: the engine reads `@ci check --head x` against ci's inputs
      const r = this.engine(text, room, []);
      this.explainBorrow(r.diags, text, room);
      const j = this.routersOf(m.proc)[0];
      if (j && r.kind === 'call') {
        const st = j.run.state();
        const head = r.command && r.command.value && r.command.value.head;
        r.will = [`send ${res.path} ${r.command.input} ${this.F.fmt(r.command.value)}`, j.run.flow.key && st.round && st.round.value ? (head === st.round.value ? `the answer goes to ${j.name} and counts: it is about ${j.name}'s head` : `the answer goes to ${j.name}, which records it as late and does not count it: ${head} is not ${j.name}'s head ${st.round.value}`) : `the answer goes to ${j.name}'s routes and counts against its caps`];
      }
      return { ...out, ...r, hints: out.hints, m };
    }

    readSummon(text, room, out) {
      const edits = [];
      const mine = [];
      let target = room;
      const inM = /\s+in\s+(#[A-Za-z0-9/_.-]+)\s*$/.exec(text);
      let body = text;
      if (inM) {
        const kwAt = inM.index + inM[0].indexOf('in');
        const rAt = inM.index + inM[0].lastIndexOf(inM[1]);
        mine.push({ from: kwAt, to: kwAt + 2, text: 'in', role: 'keyword', info: 'in which room it starts' });
        const r = this.findRoom(inM[1], room);
        if (!r) {
          mine.push({ from: rAt, to: rAt + inM[1].length, text: inM[1], role: 'unknown', reason: `there is no room ${inM[1]}` });
          out.diags.push({ code: 'unknown-room', severity: 'error', from: rAt, to: rAt + inM[1].length, message: `there is no room ${inM[1]}`, hint: `rooms: ${this.rooms.map((x) => x.path).join(', ')}` });
        } else { mine.push({ from: rAt, to: rAt + inM[1].length, text: inM[1], role: 'room' }); target = r; }
        edits.push({ from: inM.index, to: text.length, text: '' });
        body = text.slice(0, inM.index);
      }
      const toks = body.trim().split(/\s+/);
      let named = null;
      if (toks.length >= 2 && !/\bas\b/.test(body) && /^[a-z]/.test(toks[1]) && this.F.describe(toks[1])) {
        named = toks[1];
        edits.push({ from: body.length, to: body.length, text: ` as ${named}` });
      }
      const r = this.engine(text, target, edits);
      const res = { ...out, ...r, spans: merge(r.spans, mine), diags: [...out.diags, ...r.diags], target, room: target, body: text, bodyAt: 0, sumFrom: target !== room ? room : null };
      const nm = r.command && r.command.name;
      if (nm) {
        const ex = target.members.get('@' + nm);
        res.hints = [{ ok: !ex, name: '@' + nm, to: `${target.path}/@${nm}`, says: ex ? `taken: ${this.describeMember(target, ex)}` : `new: starts in ${target.path}${target !== room ? `, not here in ${room.path}` : ''}, like \`touch\` makes a file in one folder${named ? `. No \`as\`, so it takes the name ${named}` : ''}` }];
        const kids = this.rooms.filter((x) => this.isAbove(target, x));
        if (kids.length && !ex) res.hints.push({ ok: true, name: 'below', to: andList(kids.map((k) => k.path)), says: 'forked earlier; they keep the copy they got and will not see it' });
      }
      return res;
    }

    // The engine's read of a line, in a room's name space, with holes and a trailing `&` rewritten first.
    readEngine(text, room, out) {
      const edits = [];
      const mine = [];
      const holes = [];
      const hidden = [];
      const amp = /\s*&\s*$/.exec(text);
      const balanced = (text.match(/{/g) || []).length === (text.match(/}/g) || []).length;
      if (amp && balanced && !/->\s*$/.test(text.slice(0, amp.index))) {
        const a = text.lastIndexOf('&');
        mine.push({ from: a, to: a + 1, text: '&', role: 'op', info: 'run it as a job, in the background' });
        edits.push({ from: amp.index, to: text.length, text: '' });
      }
      const re = /\?\?\?/g;
      let m;
      while ((m = re.exec(text))) {
        const hi = m.index;
        const id = `hole${holes.length + 1}`;
        const before = text.slice(0, hi);
        const rm = /([A-Za-z_][\w-]*)(?:\s+by\s+\w+)?(?:\s+max\s+\d+)?\s*->\s*$/.exec(before);
        let depth = 0;
        let open = -1;
        for (let k = hi - 1; k >= 0; k--) { if (text[k] === '}') depth++; else if (text[k] === '{') { if (depth === 0) { open = k; break; } depth--; } }
        const head = open >= 0 ? text.slice(Math.max(text.lastIndexOf('\n', open) + 1, text.lastIndexOf(';', open) + 1), open).trim() : '';
        const asM = /\bas\s+([a-z][\w-]*)\s*$/.exec(head);
        const progW = (head.split(/\s+/)[0] || '').split('.')[0];
        const step = asM ? asM[1] : progW.replace(/^@/, '');
        const program = progW.startsWith('@') ? (room.procs.get(progW.slice(1)) || {}).program : progW;
        const wm = /^\?\?\?(\s+within\s+(\S+?))?(?=[\s,}]|$)/.exec(text.slice(hi));
        const within = wm && wm[2] ? wm[2] : null;
        const answer = rm ? rm[1] : null;
        mine.push({ from: hi, to: hi + 3, text: '???', role: 'hole', info: `a hole: when ${step}.${answer || '?'} comes, this job stops here and asks you where it goes` });
        if (!within) {
          out.diags.push({ code: 'hole-without-within', severity: 'error', from: hi, to: hi + 3, message: 'a hole needs `within`: how long the job waits for you before it goes to stopped. Without it, a job could wait for ever', hint: 'add `within 1h`', fix: { from: hi + 3, to: hi + 3, text: ' within 1h' } });
        }
        const hole = { id, step, answer, program, within: within || '1h', ticks: ticksOf(within || '1h') || 60, options: [], excluded: [], status: 'waiting', asked: 0, dropped: 0, held: null };
        this.holeOptions(hole, text, room, hidden);
        holes.push(hole);
        // a hole with no `within` is refused above; the rewrite still gets one, so the engine says nothing twice
        edits.push({ from: hi, to: hi + 3, text: `${id}.question { text: "${step}.${answer}: where to?" }${within ? '' : ' within 1h'}` });
      }
      if (holes.length) {
        const tail = [...holes.map((h) => `ask --who ${ME} as ${h.id} { yes -> done, no -> stopped, timeout -> stopped }`), ...hidden.map((x) => x.line)];
        edits.push({ from: text.length, to: text.length, text: '\n' + tail.join('\n'), tail: true });
      }
      const r = this.engine(text, room, edits);
      const res = { ...out, ...r, spans: merge(r.spans, mine), diags: [...out.diags, ...r.diags.filter((g) => !(holes.length && g.code === 'end-shape-differs'))], holes, hidden };
      res.hints = [];
      // what the line will reach, before Enter
      const seen = new Set();
      for (const h of handlesIn(text)) { if (seen.has(h.text)) continue; seen.add(h.text); res.hints.push(this.hint(room, h)); }
      if (r.kind === 'flow' && r.flow && r.flow.lone) {
        const s = Object.values(r.flow.steps)[0];
        const sc = this.T.scripts.get(s.program);
        const nm = r.flow.name || s.program;
        if (sc) {
          const path = room.parent ? `${room.path}/${nm}` : `#${nm}`;
          res.hints.unshift({ ok: true, name: nm, to: path, says: `a new room: the run forks ${room.path} now and copies its ${plural(room.members.size, 'member')}` });
          for (const u of handlesIn(sc.source).map((x) => x.text)) {
            if (seen.has(u)) continue;
            seen.add(u);
            const hh = this.hint(room, { text: u });
            hh.says = `${s.program} names ${u}: ${hh.ok ? `${nm} gets a copy of ${hh.to}${room.members.get(u).proc ? ', the same running program' : ''}` : hh.says}`;
            res.hints.push(hh);
          }
        }
      }
      if (r.kind === 'flow' && r.flow && !r.flow.lone) {
        const nm = `j${this.jseq + 1}`;
        res.hints.unshift({ ok: true, name: nm, to: room.parent ? `${room.path}/${nm}` : `#${nm}`, says: `runs as the job ${nm}, in a new room forked from ${room.path}` });
      }
      for (const hole of holes) res.hints.push({ ok: true, hole: true, name: '???', to: `asks ${ME} within ${hole.within}`, says: `when ${hole.step} answers ${hole.answer}, the job stops and lists what fits: ${hole.options.map((o, i) => `${i + 1} ${o.label}`).join(', ')}` });
      for (const g of res.diags) {
        const t = text.slice(g.from, g.to);
        if ((g.code === 'unknown-name' || g.code === 'not-summoned') && t.startsWith('@')) {
          const hh = this.hint(room, { text: t });
          if (!hh.ok) { g.message = `${t} reaches nothing in ${room.path}. ${hh.says}`; if (hh.there.length) g.hint = `summon one here, or run it in ${hh.there[0]}`; }
        }
        const j = this.jobs.get(t);
        if (j && !this.visibleJobs(room).includes(j)) g.message = `${t} is a run in ${j.home.path}, and names resolve only in the room you are in`;
      }
      for (const g of res.diags) {
        if (g.code !== 'still-routed') continue;
        const p = room.procs.get(r.command && r.command.name);
        const js = p ? this.routersOf(p) : [];
        if (js.length) {
          g.message = `${room.path}/@${p.name} stays: ${andList(js.map((j) => `${j.name} borrows it through its copy ${j.room.path}/@${this.stepOf(j, p)} (${(j.routes[this.stepOf(j, p)] || []).join(', ')})`))}. Dismissing it would pull it out from under a running flow`;
          g.hint = `\`stop ${js[0].name}\` first, or wait until it ends`;
        }
      }
      this.explainBorrow(res.diags, text, room);
      if (r.kind === 'stop' && r.command && r.command.job) {
        const j = this.jobs.get(r.command.job);
        if (j) {
          res.hints.unshift({ ok: true, name: j.name, to: j.room.path, says: `${j.run.status}; started in ${j.home.path} at ${clock(j.at)}` });
          const lo = this.leftoverOf(j, false);
          if (lo.length) res.will.push(`leave work behind on borrowed programs: ${lo.map((l) => `${l.path} ${l.what}`).join('; ')}`);
        }
      }
      return res;
    }

    // The engine warns that a borrowed program's answer goes to the run; say what the run will do with it.
    explainBorrow(diags, text, room) {
      for (const g of diags) {
        if (g.code !== 'answer-goes-to-flow') continue;
        const p = room.procs.get(text.slice(g.from + 1, g.to));
        const j = p && this.routersOf(p)[0];
        if (!j) continue;
        const st = j.run.state();
        const key = j.run.flow.key;
        g.message = `${j.name} borrows this @${p.name} right now (its copy ${j.room.path}/@${this.stepOf(j, p)} is the same program), so the answer to your line goes to ${j.name}'s routes. ${key ? `${j.name} keys rounds by ${key.field}${st.round && st.round.value ? `, now ${st.round.value}` : ', and has no head yet, so it would take this one'}: an answer about another head is late, recorded and not counted` : `${j.name} has no \`by\`, so it cannot tell your answer from its own`}`;
        g.hint = `to keep it apart, summon a second one under another name, like \`summon ${p.program} as ${p.program}-mine\``;
      }
    }

    // Every target that fits `step.answer`: steps on the line, programs here, and programs from their declarations.
    holeOptions(hole, text, room, hidden) {
      const F = this.F;
      const decl = hole.program ? F.describe(hole.program) : null;
      const caseSchema = decl && hole.answer ? decl.published.output.cases[hole.answer] : null;
      if (!caseSchema) return;
      const ans = F.read(caseSchema);
      hole.shape = F.show(ans);
      const fitsInput = (prog, input) => {
        const i = F.describe(prog).published.inputs[input];
        const r = F.fits(ans, F.read(i.schema));
        return r.errors.length ? r.errors[0].says : null;
      };
      const routable = (prog) => Object.entries(F.describe(prog).published.inputs).filter(([, i]) => !i.sentBy).map(([n]) => n);
      const onLine = [];
      const stepRe = /(?:^|[\n;}])\s*([a-z][\w-]*)(?:\.[a-z]\w*)?((?:\s+--[\w-]+\s+\S+)*)\s+as\s+([a-z][\w-]*)/g;
      let m;
      while ((m = stepRe.exec(text))) onLine.push({ program: m[1], name: m[3] });
      const taken = new Set([...onLine.map((s) => s.name), ...[...room.members.keys()].map((n) => n.slice(1))]);
      for (const s of onLine) {
        if (!F.describe(s.program)) continue;
        for (const input of routable(s.program)) {
          const no = fitsInput(s.program, input);
          if (no) hole.excluded.push({ label: `${s.name}.${input}`, says: no });
          else hole.options.push({ kind: 'step', label: `${s.name}.${input}`, step: s.name, input, says: `${s.name} is on your line; the job sends ${hole.answer} there and goes on by your routes` });
        }
      }
      for (const [n, p] of room.procs) {
        if (p.kind !== 'program' || p.gone) continue;
        for (const input of routable(p.program)) {
          const no = fitsInput(p.program, input);
          if (no) hole.excluded.push({ label: `@${n}.${input}`, says: no });
          else hole.options.push({ kind: 'member', label: `@${n}.${input}`, proc: p, input, says: `${room.path}/@${n}, summoned here; borrowed, so the job hands ${hole.answer} over and ends, and @${n}'s answer comes back to you` });
        }
      }
      const progs = F.programs().filter((p) => !p.script && p.name !== 'ask' && p.host !== 'acp');
      const opts = [];
      for (const p of progs) {
        for (const input of routable(p.name)) {
          const no = fitsInput(p.name, input);
          if (no) { if (!onLine.some((s) => s.program === p.name)) hole.excluded.push({ label: `${p.name}.${input}`, says: no }); continue; }
          const d = F.describe(p.name);
          const args = [];
          let blocked = null;
          for (const [a, ty] of Object.entries(d.args)) {
            if (/person/.test(ty)) { const who = [...room.members.values()].find((x) => x.kind === 'agent'); if (who) args.push(`--${a} ${who.name}`); else blocked = `needs --${a}, and no agent is here`; } else blocked = `needs --${a}`;
          }
          if (blocked) { hole.excluded.push({ label: `${p.name}.${input}`, says: blocked }); continue; }
          let nm = p.name;
          while (taken.has(nm)) nm += '2';
          taken.add(nm);
          const answers = Object.keys(d.answers);
          const ends = answers.map((a, i) => `${a} -> ${i === 0 ? 'done' : 'stopped'}`).join(', ');
          hidden.push({ name: nm, line: `${p.name}.${input}${args.length ? ' ' + args.join(' ') : ''} as ${nm} { ${ends} }` });
          opts.push({ kind: 'own', label: `${p.name}.${input}${args.length ? ' ' + args.join(' ') : ''}`, step: nm, input, program: p.name, ends, says: `not on your line: the job starts its own ${p.name} and owns it. Its answer ends the job (${ends})`, order: args.length });
        }
      }
      opts.sort((a, b) => a.order - b.order);
      hole.options.push(...opts);
      hole.options.push({ kind: 'end', label: 'done', end: 'done', says: `the job ends done, with ${hole.answer}'s value` });
      hole.options.push({ kind: 'end', label: 'stopped', end: 'stopped', says: 'the job ends stopped' });
    }

    // The engine reads the rewritten line in the room's name space; spans and carets come back to what was typed.
    engine(text, room, edits) {
      this.view(room);
      const rw = rewrite(text, edits);
      const c = this.T.check(rw.text, this.env(room));
      const diags = (c.diagnostics || []).map((g) => mapDiag(g, rw)).filter((g) => !g.tail || g.severity === 'error');
      for (const g of diags) if (g.tail) { g.from = 0; g.to = text.length; g.message = `under the hood: ${g.message}`; delete g.fix; }
      return { kind: c.kind, c, spans: mapSpans(c.spans, rw), diags, flow: c.flow, command: c.command, will: (c.expansion || []).flatMap((x) => x.items.map((i) => i.text)).slice(0, 4), engineText: rw.text };
    }

    // ── doing a line ──
    enter(text) {
      const here = this.here;
      const a = this.read(text, here);
      if (a.kind === 'empty') return { ok: true };
      const said = a.prefix || (a.sumFrom ? null : null);
      this.post(here, { kind: 'typed', who: ME, line: text, spans: a.spans, room: said && said !== here ? said.path : null });
      if (said && said !== here) this.post(said, { kind: 'typed', who: ME, line: a.body, spans: shift(a.spans, -a.bodyAt).filter((s) => s.from >= 0), from: here.path });
      const errors = a.diags.filter((g) => g.severity === 'error');
      if (errors.length) {
        this.post(here, { kind: 'refused', says: errors.map((g) => g.message + (g.hint ? ` (${g.hint.replace(/`/g, '')})` : '')).join(' ') });
        this.last = { ok: false, text, says: errors[0].message };
        this.changed();
        return { ok: false, a, diagnostics: errors };
      }
      let r;
      try { r = this.act(a, here); } catch (e) { r = { ok: false, says: String((e && e.message) || e) }; this.post(here, { kind: 'refused', says: r.says }); }
      this.last = { ok: r.ok !== false, text, says: r.says || '' };
      this.changed();
      return r;
    }

    act(a, here) {
      const R = a.room;
      const say = (says, more) => { this.post(R, { kind: 'result', says, ...more }); if (R !== here) this.post(here, { kind: 'result', says: `in ${R.path}: ${says}`, ...more }); return { ok: true, says }; };
      const refuse = (diags) => { const says = diags.map((g) => g.message).join(' '); this.post(here, { kind: 'refused', says }); return { ok: false, says }; };
      switch (a.kind) {
        case 'cd': {
          const r = a.target;
          this.here = r;
          r.unread = 0;
          this.post(r, { kind: 'arrive', says: `You are in ${r.path} now${r.parent ? `, below ${this.above(r).map((x) => x.path).join(' / ')}` : ''}. A name resolves only here: ${plural(r.members.size, 'member')}.` });
          return { ok: true, says: `in ${r.path}` };
        }
        case 'pwd': return say(`${R.path}${R.parent ? `, below ${this.above(R).map((x) => x.path).join(' / ')}` : ''}`);
        case 'ls': return say(`${R.path} has ${plural(R.members.size, 'member')}:`, { block: 'ls', rows: this.lsRows(R) });
        case 'ps': return say(`${plural(this.jobs.size, 'run')}:`, { block: 'ps', rows: this.psRows() });
        case 'help': return say('Words: `cd #room`, `ls`, `ps`, `pwd`, `sleep 5m`, `fork #name`, `invite @name`, `summon <program> [in #room]`, `dismiss <name>`, `@name ...`, `#room <line>` (say it there), a flow line, a script like `land --ticket 7 as t7`, `stop <run>`, `j1 2` (pick from a hole).');
        case 'sleep': {
          for (let i = 0; i < a.ticks; i++) this.tick();
          return { ok: true, says: `now ${clock(this.t)}` };
        }
        case 'fork': {
          const r = this.fork(R, a.name, 'fork');
          this.post(r, { kind: 'fork', says: `${r.path} was forked from ${R.path} at ${clock(this.t)}. It copied ${plural(r.members.size, 'member')}: ${[...r.members.keys()].join(' ')}. From now on it lives on its own.` });
          return say(`forked ${r.path}: a copy of ${plural(r.members.size, 'member')}. A change here no longer reaches it.`);
        }
        case 'invite': {
          R.members.set(a.name, { name: a.name, kind: 'person', origin: 'here', home: R, at: this.t, note: `joined ${R.path} at ${clock(this.t)}` });
          const below = this.rooms.filter((r) => this.isAbove(R, r));
          return say(`${a.name} joined ${R.path}.${below.length ? ` ${andList(below.map((r) => r.path))} ${below.length === 1 ? 'was' : 'were'} copied before, so ${a.name} is not in ${below.length === 1 ? 'it' : 'them'}.` : ''}`);
        }
        case 'message': return say(`your words wait in ${this.pathOf(R, a.m)}'s inbox. ${a.m.kind === 'agent' ? 'It is an agent member, not something summoned, so no program ran.' : 'A person runs no program, so nothing was called.'}`);
        case 'status': return say(this.statusOf(R, a.m));
        case 'summon': {
          this.view(R);
          const r = this.T.exec(a.c);
          if (!r.ok) return refuse(r.diagnostics);
          const p = r.proc;
          R.members.set('@' + p.name, { name: '@' + p.name, kind: p.kind === 'agent' ? 'agent' : 'program', proc: p, origin: 'here', home: R, at: this.t, by: ME });
          const kids = this.rooms.filter((x) => this.isAbove(R, x));
          this.post(R, { kind: 'join', who: '@' + p.name, whoKind: 'program', says: `joined ${R.path}: ${p.program} ${p.version}${p.argText ? ' ' + p.argText : ''}, summoned by ${ME}${R !== here ? ` from ${here.path}` : ''}. Rooms forked from ${R.path} after now get a copy of me${kids.length ? `; ${andList(kids.map((k) => k.path))}, forked before, do not` : ''}.` });
          if (R !== here) this.post(here, { kind: 'result', says: `started ${R.path}/@${p.name}. It is not a member of ${here.path}.` });
          return { ok: true, says: `${R.path}/@${p.name} is up` };
        }
        case 'dismiss': {
          this.view(R);
          const p = R.procs.get(a.command.name);
          const r = this.T.exec(a.c);
          if (!r.ok) return refuse(r.diagnostics);
          p.gone = true;
          R.members.delete('@' + a.command.name);
          const copies = this.rooms.filter((x) => x !== R && [...x.members.values()].some((m) => m.proc === p && m.origin === 'copy'));
          return say(`${R.path}/@${a.command.name} is dismissed, after ${plural(p.handled, 'input')}.${copies.length ? ` ${andList(copies.map((x) => x.path))} still ${copies.length === 1 ? 'has' : 'have'} a copy of the name; it now points at nothing.` : ''}`);
        }
        case 'call': return this.call(a, R, here);
        case 'flow': return this.start(a, R, here);
        case 'send': {
          const j = this.jobs.get(a.command.job);
          const cmd = a.command;
          const r = j.run.send(cmd.step, cmd.input, cmd.value || {}, { by: ME });
          if (!r.ok) return refuse(r.diagnostics);
          return say(`sent ${j.name}.${cmd.step} ${cmd.input} ${this.F.fmt(r.value)}; it arrives in a minute.`);
        }
        case 'stop': return this.stop(this.jobs.get(a.command.job), here);
        case 'pick': return this.pick(a.job, a.hole, a.opt, here);
        default: return refuse([{ message: `this prototype has no handling for \`${a.kind}\` lines` }]);
      }
    }

    statusOf(R, m) {
      const path = this.pathOf(R, m);
      if (m.kind === 'program') {
        const p = m.proc;
        const st = this.procState(p);
        const by = this.routersOf(p);
        const copies = this.rooms.filter((x) => x !== R && [...x.members.values()].some((y) => y.proc === p && y.origin === 'copy'));
        return `${path}: ${p.program} ${p.version}${p.argText ? ' ' + p.argText : ''}, ${m.origin === 'copy' ? `a copy of ${this.procPath(p)}` : `summoned here at ${clock(m.at)}`}. ${st.says}; ${plural(p.handled, 'input')} so far. ${by.length ? `Borrowed by ${andList(by.map((j) => `${j.name} (${j.room.path})`))}.` : 'No run borrows it now.'}${copies.length ? ` Copies of the name: ${andList(copies.map((x) => x.path))}.` : ''}`;
      }
      if (m.kind === 'step') return `${path}: ${m.job.name}'s step, ${m.program}, ${this.stepState(m)}.`;
      return `${path}: ${this.describeMember(R, m)}.`;
    }

    call(a, R, here) {
      const name = a.command.name;
      const p = R.procs.get(name);
      const input = a.command.input;
      const value = a.command.value;
      const by = this.routersOf(p);
      const refuse = (diags) => { const says = diags.map((g) => g.message).join(' '); this.post(here, { kind: 'refused', says }); return { ok: false, says }; };
      if (by.length) {
        const job = by[0];
        const step = this.stepOf(job, p);
        const r = job.run.send(step, input, value, { by: ME });
        if (!r.ok) return refuse(r.diagnostics);
        this.handSends.push({ job, step, key: r.value.head, room: here, at: this.t });
        const says = `sent ${R.path}/@${name} ${input} ${this.F.fmt(r.value)}. ${job.name} borrows this @${name} right now (its copy in ${job.room.path} is the same program), so the answer goes to ${job.name}'s routes, and ${job.name} decides if it counts.`;
        this.post(job.room, { kind: 'quiet', who: ME, whoKind: 'person', says: `sent @${name} ${input} ${this.F.fmt(r.value)} by hand, from ${here.path}` });
        this.post(here, { kind: 'result', says });
        return { ok: true, says };
      }
      const line = `${p.program}.${input}${p.argText ? ' ' + p.argText : ''} as ${name}`;
      const c = this.F.check(line, { people: this.peopleOf(R), me: ME, agents: [], jobs: {} });
      if (!c.flow) return refuse(c.diagnostics);
      const lane = this.F.run(c.flow, {}, { name, seed: this.seed + 100 + this.lanes.length });
      const r = lane.send(name, input, value, { by: ME });
      if (!r.ok) return refuse(r.diagnostics);
      this.addLane({ name, proc: p, run: lane, room: here, home: R });
      const says = `sent ${R.path}/@${name} ${input} ${this.F.fmt(r.value)}. No run borrows it, so its answer comes back to you here.`;
      this.post(here, { kind: 'result', says });
      return { ok: true, says };
    }

    addLane(L) {
      L.run.on((s, fresh) => this.fromLane(L, fresh));
      this.lanes.push(L);
    }
    fromLane(L, fresh) {
      for (const ev of fresh) {
        if (ev.kind === 'arrive') L.proc.handled++;
        if (ev.kind !== 'answer' && ev.kind !== 'progress') continue;
        const m = { kind: ev.kind === 'progress' ? 'quiet' : 'event', who: '@' + L.name, whoKind: 'program', tag: L.room === L.home ? null : `${L.home.path}/@${L.name}`, says: ev.kind === 'progress' ? `is ${ev.case}` : `answered you: ${ev.case} ${this.F.fmt(ev.value)}` };
        this.post(L.room, m);
        if (L.home !== L.room) this.post(L.home, { ...m, tag: null });
      }
    }

    start(a, R, here) {
      const flow = a.flow;
      const lone = flow.lone;
      const name = lone ? flow.name || Object.values(flow.steps)[0].program : `j${this.jseq + 1}`;
      const refuse = (says) => { this.post(here, { kind: 'refused', says }); return { ok: false, says }; };
      if (this.jobs.has(name) && this.jobs.get(name).run.status === 'running') return refuse(`a run named ${name} is still running`);
      if (R.children.some((c) => c.name === name)) return refuse(`${R.path} already has a room ${name}; name the run with \`as\``);
      // the fork: a copy of R's members, now; the run binds its borrowed names from that copy
      const room = this.fork(R, name, 'run');
      this.view(room);
      const seed = this.seed + [...name].reduce((s, ch) => s + ch.charCodeAt(0), 0);
      const r = this.T.start(a.c, { name, seed });
      if (!r.ok) { this.unmake(room); return refuse(r.diagnostics.map((g) => g.message).join(' ')); }
      if (!lone) this.jseq++;
      const job = r.job;
      job.at = this.t;
      job.room = room;
      job.home = R;
      job.starter = ME;
      job.holes = a.holes || [];
      job.hidden = new Set([...(a.holes || []).map((h) => h.id), ...(a.hidden || []).map((x) => x.name)]);
      job.bound = {};
      job.leftover = null;
      for (const n of Object.keys(job.borrowed)) job.bound[n] = room.procs.get(n);
      room.job = job;
      this.jobs.set(name, job);
      for (const [sn, s] of Object.entries(job.run.flow.steps)) {
        if (job.borrowed[sn] || job.hidden.has(sn)) continue;
        const key = '@' + sn;
        if (room.members.has(key)) { room.members.get(key).asks = `${name} asks ${key} through its own ask step`; continue; }
        room.members.set(key, { name: key, kind: 'step', origin: 'here', home: room, at: this.t, job, step: sn, program: s.program });
      }
      job.run.on((s, fresh) => this.fromRun(job, fresh));
      const copied = [...room.members.values()].filter((m) => m.origin === 'copy');
      const bnd = Object.keys(job.bound).map((n) => `@${n} is ${this.procPath(job.bound[n])}`);
      this.post(room, { kind: 'fork', says: `${room.path} was forked from ${R.path} at ${clock(this.t)} for the run ${name}. It copied ${plural(copied.length, 'member')}: ${copied.map((m) => m.name).join(' ')}. Its own steps: ${[...room.members.values()].filter((m) => m.kind === 'step').map((m) => m.name).join(' ') || 'none'}.${bnd.length ? ` Borrowed, never owned: ${bnd.join(', ')}.` : ''}` });
      const says = `${name} started, in a new room ${room.path}. ${bnd.length ? `It borrows ${andList(bnd)}: copies of the names, the same running programs. ` : ''}A change to ${R.path} after now does not reach it.${job.holes.length ? ` It has ${plural(job.holes.length, 'hole')}: when ${job.holes.map((h) => `${h.step} answers ${h.answer}`).join(', ')}, it stops and asks you.` : ''}`;
      this.post(R, { kind: 'result', says });
      if (R !== here) this.post(here, { kind: 'result', says });
      return { ok: true, says, job };
    }

    memberLabel(job, step) {
      if (job.bound[step]) return { who: '@' + step, whoKind: 'program', tag: `copy of ${this.procPath(job.bound[step])}` };
      if (job.holes.some((x) => x.id === step)) return { who: '???', whoKind: 'hole', tag: `${job.name}'s hole` };
      if (job.hidden.has(step)) return { who: '@' + step, whoKind: 'step', tag: `${job.name}'s own, from your pick` };
      return { who: '@' + step, whoKind: 'step', tag: null };
    }

    fromRun(job, fresh) {
      const F = this.F;
      const R = job.room;
      for (const ev of fresh) {
        if (ev.kind === 'start') continue;
        const p = ev.step && job.bound[ev.step];
        if (p && ev.kind === 'arrive' && ev.mark !== 'dropped') p.handled++;
        if (p && ev.kind === 'answer') p.last = `${ev.case} ${F.fmt(ev.value)} for ${job.name}`;
        const isHole = ev.step && job.holes.some((h) => h.id === ev.step);
        if (isHole) continue;
        const hole = ev.kind === 'answer' && job.holes.find((h) => ev.to && ev.to.includes(`${h.id}.question`));
        if (hole) { this.openHole(job, hole, ev); continue; }
        if (ev.kind === 'answer' && ev.mark === 'dropped') {
          const h = job.holes.find((x) => x.step === ev.step && x.answer === ev.case && x.status === 'open');
          if (h) {
            h.dropped++;
            const msg = { kind: 'event', ...this.memberLabel(job, ev.step), says: `answered ${ev.case} ${F.fmt(ev.value)} again. Dropped by key: the same answer with the same value. The hole asked once and does not ask again.` };
            this.post(R, msg);
            if (job.home !== R) this.post(job.home, { ...msg, tag: `in ${R.path}` });
            continue;
          }
        }
        if (ev.step && job.hidden.has(ev.step) && ev.kind === 'arrive') continue;
        let msg = null;
        const L = ev.step ? this.memberLabel(job, ev.step) : { who: 'fabsh', whoKind: 'sys' };
        switch (ev.kind) {
          case 'progress': msg = { kind: 'quiet', ...L, says: `is ${ev.case}` }; break;
          case 'arrive': msg = { kind: 'quiet', ...L, says: `got ${ev.input} ${F.fmt(ev.value)} from ${ev.from.replace(/^you \((@\w+)\)$/, '$1')}` }; break;
          case 'send': break;
          case 'answer': {
            const v = `${ev.case}${ev.value && Object.keys(ev.value).length ? ' ' + F.fmt(ev.value) : ''}`;
            if (ev.mark === 'routed') {
              const to = (ev.to || []).map((x) => (job.bound[x.split('.')[0]] ? '@' + x : x));
              msg = { kind: 'event', ...L, says: `${v} -> ${to.join(' and ')}${ev.cap ? `, ${ev.cap.used} of max ${ev.cap.max}` : ''}${p ? `. It counts for ${job.name}` : ''}` };
            } else if (ev.mark === 'late') {
              const st = job.run.state();
              msg = { kind: 'event', late: true, ...L, says: `${v}. Not for ${job.name}: it is about ${ev.value.sha || ev.value.head}, and ${job.name}'s head is ${st.round && st.round.value}. Recorded, not routed, and not counted against any cap.` };
            } else if (ev.mark === 'dropped') msg = { kind: 'quiet', ...L, says: `${v}; dropped: ${ev.why}` };
            else msg = { kind: 'event', bad: true, ...L, says: `${v}; nothing takes it: ${ev.why}` };
            const hs = this.handSends.find((x) => x.job === job && x.step === ev.step && (ev.value.sha === x.key || ev.value.head === x.key) && !x.done);
            if (hs) { hs.done = true; if (hs.room !== R) this.post(hs.room, { ...msg, tag: `${this.procPath(p)}, answering your line at ${clock(hs.at)}` }); }
            break;
          }
          case 'reply': msg = { kind: 'event', who: ev.by, whoKind: 'person', says: `answered ${ev.step}: ${ev.answer}` }; break;
          case 'end': {
            const em = { kind: 'end', who: 'fabsh', whoKind: 'sys', says: ev.says.replace(/\bhole\d+\.(\w+)/g, "the hole's $1").replace(/\bhole\d+\b/g, 'the hole') };
            this.post(R, em);
            if (job.home !== R) this.post(job.home, { ...em });
            for (const h of job.holes) if (h.status === 'open' || h.status === 'waiting') h.status = h.status === 'open' ? 'closed' : 'never opened';
            this.endLeftover(job);
            break;
          }
          case 'fact': case 'stop': case 'inject': case 'restart': case 'declaration':
            if (ev.step && job.hidden.has(ev.step)) break;
            msg = { kind: 'quiet', who: 'fabsh', whoKind: 'sys', says: ev.says.replace(/\bhole\d+\.(\w+)/g, "the hole's $1").replace(/\bhole\d+\b/g, 'the hole') };
            break;
          default: break;
        }
        if (msg) this.post(R, msg);
      }
      this.changed();
    }

    openHole(job, hole, ev) {
      const F = this.F;
      if (hole.status === 'open') {
        hole.asked++;
        hole.held = { step: ev.step, case: ev.case, value: ev.value };
        this.post(job.room, { kind: 'hole', who: '???', whoKind: 'hole', says: `${ev.step} answered ${ev.case} ${F.fmt(ev.value)} while the hole was open. It is a new value, so the hole now holds this one instead.` });
        return;
      }
      hole.status = 'open';
      hole.asked++;
      hole.held = { step: ev.step, case: ev.case, value: ev.value };
      hole.openedAt = this.t;
      hole.due = this.t + hole.ticks;
      const msg = {
        kind: 'hole', who: '???', whoKind: 'hole', job: job.name,
        says: `${job.name} stopped at the hole. ${ev.step} answered ${ev.case} ${F.fmt(ev.value)}, and your line leaves it open. ${ME}, where should it go? Type \`${job.name} <number>\`. It waits until ${clock(hole.due)} (within ${hole.within}), then ${job.name} goes to stopped.`,
        options: hole.options.map((o, i) => ({ n: i + 1, label: o.label, says: o.says, line: `${job.name} ${i + 1}` })),
        excluded: hole.excluded,
      };
      this.post(job.room, msg);
      if (job.home !== job.room) this.post(job.home, { ...msg, tag: `from ${job.room.path}` });
      if (this.here !== job.home && this.here !== job.room) this.post(this.here, { ...msg, tag: `from ${job.room.path}` });
    }

    pick(job, hole, opt, here) {
      const F = this.F;
      const v = hole.held.value;
      const refuse = (diags) => { const says = diags.map((g) => g.message).join(' '); this.post(here, { kind: 'refused', says }); return { ok: false, says }; };
      let says;
      if (opt.kind === 'step' || opt.kind === 'own') {
        const r = job.run.send(opt.step, opt.input, v, { by: ME });
        if (!r.ok) return refuse(r.diagnostics);
        if (opt.kind === 'own') job.room.members.set('@' + opt.step, { name: '@' + opt.step, kind: 'step', origin: 'here', home: job.room, at: this.t, job, step: opt.step, program: opt.program, picked: true });
        says = opt.kind === 'own'
          ? `${job.name} goes on: ${hole.step}'s ${hole.answer} ${F.fmt(v)} goes to a new ${opt.program}, ${job.room.path}/@${opt.step}, which ${job.name} owns. Its answer ends ${job.name} (${opt.ends}).`
          : `${job.name} goes on: ${hole.step}'s ${hole.answer} ${F.fmt(v)} goes to ${opt.label}, on your line.`;
      } else if (opt.kind === 'member') {
        const ask = job.run.reply(hole.id, 'yes', { as: ME });
        if (!ask.ok) return refuse(ask.diagnostics);
        const p = opt.proc;
        const c = F.check(`${p.program}.${opt.input}${p.argText ? ' ' + p.argText : ''} as ${p.name}`, { people: this.peopleOf(job.home), me: ME, agents: [], jobs: {} });
        const lane = F.run(c.flow, {}, { name: p.name, seed: this.seed + 200 + this.lanes.length });
        lane.send(p.name, opt.input, v, { by: ME });
        this.addLane({ name: p.name, proc: p, run: lane, room: here, home: job.home });
        says = `${job.name} handed ${hole.answer} ${F.fmt(v)} to ${job.home.path}/@${p.name}, which it does not own, and ended done. @${p.name}'s answer comes back to you.`;
      } else {
        const ask = job.run.reply(hole.id, opt.end === 'done' ? 'yes' : 'no', { as: ME });
        if (!ask.ok) return refuse(ask.diagnostics);
        says = `${job.name} goes to ${opt.end}, as you picked.`;
      }
      hole.status = 'picked';
      hole.pick = opt.label;
      this.post(job.room, { kind: 'result', says: `You filled the hole with ${opt.label}. ${says}` });
      if (here !== job.room) this.post(here, { kind: 'result', says: `You filled ${job.name}'s hole with ${opt.label}. ${says}` });
      return { ok: true, says };
    }

    // What is still working for a run on programs it borrowed: inputs taken and not answered yet.
    leftoverOf(job, ended) {
      const out = [];
      const st = job.run.state();
      for (const [n, p] of Object.entries(job.bound)) {
        for (const ev of this.openInputs(job, n)) {
          const key = ev.value && (ev.value.head || ev.value.sha);
          const mine = st.round && key === st.round.value;
          out.push({ job, proc: p, step: n, path: this.procPath(p), what: `${ev.input} ${this.F.fmt(ev.value)}`, why: mine ? `${job.name}'s own head` : /^you/.test(ev.from) ? `sent by hand; not for ${job.name}` : `for ${job.name}` });
        }
        if (!ended) for (const q of st.pending.filter((x) => x.to.startsWith(n + '.'))) out.push({ job, proc: p, step: n, path: this.procPath(p), what: `${q.to.split('.')[1]} ${this.F.fmt(q.value)} on the way`, why: 'dropped at the stop', onWay: true });
      }
      return out;
    }

    stop(job, here) {
      job.pendingLeft = this.leftoverOf(job, false);
      const r = job.run.stop(`stopped by ${ME}`);
      if (!r.ok) { job.pendingLeft = null; const says = r.diagnostics.map((g) => g.message).join(' '); this.post(here, { kind: 'refused', says }); return { ok: false, says }; }
      return { ok: true, says: `${job.name} stopped` };
    }

    endLeftover(job) {
      const lo = job.pendingLeft || this.leftoverOf(job, true);
      job.pendingLeft = null;
      const kept = Object.keys(job.bound).map((n) => this.procPath(job.bound[n]));
      job.leftover = lo;
      const working = lo.filter((l) => !l.onWay);
      for (const l of working) { l.due = this.t + 2; l.finished = false; this.leftovers.push(l); }
      const parts = [];
      if (kept.length) parts.push(`${job.name} borrowed ${andList(kept)}; they stay up, since ${job.name} never owned them.`);
      if (working.length) parts.push(`Still working for ${job.name}: ${working.map((l) => `${l.path} on ${l.what} (${l.why})`).join('; ')}. When it finishes, nothing takes the answer.`);
      else if (kept.length) parts.push('Nothing borrowed was busy for it, so nothing is left over.');
      const onWay = lo.filter((l) => l.onWay);
      if (onWay.length) parts.push(`${plural(onWay.length, 'send')} on the way to ${andList([...new Set(onWay.map((l) => l.path))])} ${onWay.length === 1 ? 'was' : 'were'} dropped.`);
      if (!parts.length) return;
      const msg = { kind: 'leftover', who: 'fabsh', whoKind: 'sys', says: parts.join(' ') };
      this.post(job.room, msg);
      if (job.home !== job.room) this.post(job.home, { ...msg });
    }

    tick() {
      this.T.tick();
      this.t = this.T.t;
      for (const l of this.lanes) if (!l.run.quiet()) l.run.tick();
      this.lanes = this.lanes.filter((l) => !l.run.quiet());
      for (const job of this.jobs.values()) {
        if (job.run.status !== 'running') continue;
        for (const h of job.holes) {
          if (h.status !== 'open' || this.t < h.due) continue;
          h.status = 'timed out';
          this.post(job.room, { kind: 'hole', who: '???', whoKind: 'hole', says: `${h.within} passed and nobody picked. The hole is an ask under the hood, so it answers timeout, and ${job.name} goes to stopped.` });
          if (job.home !== job.room) this.post(job.home, { kind: 'hole', who: '???', whoKind: 'hole', tag: `from ${job.room.path}`, says: `${job.name}'s hole timed out after ${h.within}; ${job.name} goes to stopped.` });
          job.run.inject({ type: 'person-away', step: h.id });
        }
      }
      for (const l of this.leftovers) {
        if (l.finished || this.t < l.due) continue;
        l.finished = true;
        const home = this.homeOf(l.proc);
        const msg = { kind: 'event', who: '@' + l.step, whoKind: 'program', tag: l.path, says: `finished the leftover ${l.what}. ${l.job.name} has ended, so nothing takes the answer; it is recorded and dropped.` };
        this.post(l.job.room, msg);
        if (home && home !== l.job.room) this.post(home, { ...msg });
      }
      this.changed();
    }

    // ── what panels and `ls` / `ps` read ──
    lsRows(r) {
      return [...r.members.values()].map((m) => ({ name: m.name, path: this.pathOf(r, m), kind: m.kind, origin: m.origin, says: this.describeMember(r, m), state: m.proc ? this.procState(m.proc).says : m.kind === 'step' ? this.stepState(m) : '' }));
    }
    stepState(m) {
      const s = m.job.run.state().steps.find((x) => x.name === m.step);
      return s ? `${s.status}${s.case ? ', ' + s.case : ''}` : '';
    }
    psRows() {
      return [...this.jobs.values()].map((j) => {
        const st = j.run.state();
        return {
          name: j.name, path: j.room.path, status: st.status, at: j.at, end: st.end,
          head: st.round ? st.round.value : null,
          own: st.steps.filter((s) => !j.bound[s.name] && (!j.hidden.has(s.name) || j.room.members.has('@' + s.name))).map((s) => ({ name: s.name, status: s.status, case: s.case, ask: s.program === 'ask' })),
          borrowed: Object.keys(j.bound).map((n) => ({ name: n, path: this.procPath(j.bound[n]), state: st.steps.find((s) => s.name === n) })),
          caps: st.caps, holes: j.holes, leftover: j.leftover,
          asks: st.steps.filter((s) => s.waitingFor && !j.hidden.has(s.name)).map((s) => `${s.waitingFor}: ${s.question}`),
        };
      });
    }
  }

  // ── the screen ──
  const CSS = `
  .va { --bg:#111113; --pane:#18191b; --sunk:#0c0d0e; --ink:#edeef0; --faint:#b0b4ba; --dim:#80838d; --line:#2b2d31;
    --accent:#9eb1ff; --run:#ffca16; --done:#71d083; --back:#ff9592; --warn:#ffca16; --copy:#a1c4ff;
    --c-program:#b494ff; --c-step:#e08cf0; --c-input:#ffa359; --c-answer:#5ecc71; --c-flag:#ffb77a; --c-value:#4cccb9;
    --c-keyword:#ff678d; --c-op:#08c0ef; --c-punct:#8b8d98; --c-comment:#6f7177; --c-field:#ffcf8a; --c-type:#e08cf0;
    --c-job:#ffca16; --c-verb:#ff678d; --c-agent:#7ce2fe; --c-process:#4cccb9; --c-person:#f5a6c8; --c-text:#edeef0; --c-unknown:#ff9592;
    --c-room:#9eb1ff; --c-hole:#ffa057; --c-shell:#ff8dcc;
    height:100%; display:grid; grid-template-rows:auto 1fr; background:var(--bg); color:var(--ink); font:14px/1.45 var(--sans); position:relative; }
  .va code, .va .mono { font-family:var(--mono); font-variant-ligatures:none; font-size:12.5px; }
  .va button { font:12.5px var(--sans); color:var(--ink); background:var(--pane); border:1px solid var(--line); border-radius:6px; padding:1px 8px; min-height:24px; cursor:pointer; text-align:left; }
  .va button:hover { border-color:var(--dim); }
  .va button:focus-visible, .va textarea:focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
  .va-top { display:flex; align-items:baseline; gap:12px; padding:7px 14px; border-bottom:1px solid var(--line); background:var(--pane); }
  .va-top b { font-weight:600; }
  .va-top .rule { color:var(--faint); font-size:13px; margin-right:auto; }
  .va-top .clock { font:12.5px var(--mono); color:var(--ink); white-space:nowrap; }
  .va-top .clock span { font:12px var(--sans); color:var(--dim); margin-left:6px; }
  .va-main { display:grid; grid-template-columns:236px 1fr 318px; min-height:0; }
  .va-side { border-right:1px solid var(--line); overflow:auto; padding:10px 8px 70px; min-height:0; }
  .va-side h3, .va-right h3 { margin:14px 0 5px; font-size:11.5px; text-transform:uppercase; letter-spacing:.05em; color:var(--faint); font-weight:600; }
  .va-side h3:first-child, .va-right h3:first-child { margin-top:0; }
  .va-tree { list-style:none; margin:0; padding:0; }
  .va-tree li button { width:100%; display:grid; grid-template-columns:1fr auto; gap:0 4px; border-color:transparent; background:transparent; padding:2px 6px; }
  .va-tree li button[aria-current=true] { background:#1f2433; border-color:#3a4568; }
  .va-tree .nm { font:12.5px var(--mono); color:var(--c-room); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .va-tree .nm em { font:italic 11px var(--sans); color:var(--ink); margin-left:4px; }
  .va-tree .meta { font-size:11.5px; color:var(--dim); }
  .va-tree .meta .new { color:var(--ink); background:#2a3350; border-radius:8px; padding:0 5px; }
  .va-tree .sub { grid-column:1 / -1; font-size:11px; color:var(--dim); }
  .va-tree .sub.run { color:var(--run); }
  .va-task { list-style:none; margin:0; padding:0; }
  .va-task li { margin:0 0 2px; }
  .va-task button { width:100%; display:block; padding:2px 6px; border-color:transparent; background:transparent; }
  .va-task button:hover { border-color:var(--line); }
  .va-task .ln { font:11.5px var(--mono); color:var(--ink); white-space:pre-wrap; overflow-wrap:anywhere; }
  .va-task .why { font-size:11px; color:var(--dim); }
  .va-task .where { font:11px var(--mono); color:var(--dim); }
  .va-task li.done .where::before { content:'ran  '; color:var(--done); font-family:var(--sans); }
  .va-task li.next button { border-color:#3a4568; background:#1a1f2d; }
  .va-task li.next .where::before { content:'next  '; color:var(--accent); font-family:var(--sans); }
  .va-center { display:grid; grid-template-rows:auto 1fr auto; min-height:0; border-right:1px solid var(--line); }
  .va-where { padding:8px 14px 7px; border-bottom:1px solid var(--line); }
  .va-crumbs { font:13px var(--mono); }
  .va-crumbs .up { color:var(--dim); } .va-crumbs .sep { color:#5a5d66; margin:0 5px; } .va-crumbs .cur { color:var(--c-room); font-weight:600; }
  .va-crumbs .lbl { font:12px var(--sans); color:var(--dim); margin-right:6px; }
  .va-where .says { font-size:12.5px; color:var(--faint); margin-top:1px; }
  .va-log { overflow:auto; padding:6px 14px 10px; min-height:0; }
  .va-msg { display:grid; grid-template-columns:38px 112px 1fr; gap:8px; padding:2px 0; align-items:baseline; }
  .va-msg .t { font:11px var(--mono); color:var(--dim); text-align:right; }
  .va-msg .who { font:600 12.5px var(--mono); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .va-msg .who small { display:block; font:400 10.5px var(--sans); color:var(--dim); white-space:normal; line-height:1.2; }
  .va-msg .body { font-size:13px; color:var(--ink); overflow-wrap:anywhere; }
  .va-msg .body .tag { font-size:11px; color:var(--copy); border:1px solid #33415e; border-radius:4px; padding:0 4px; margin-right:6px; }
  .va-msg .line { font:12.5px/1.5 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; margin:0; display:inline; }
  .va-msg.typed { margin-top:8px; }
  .va-msg.quiet .body { color:var(--dim); font-size:12.5px; }
  .va-msg.quiet .who { opacity:.75; }
  .va-msg.result .body { color:var(--faint); }
  .va-msg.result .body::before { content:'done: '; color:var(--done); font-weight:600; }
  .va-msg.refused .body { color:var(--back); }
  .va-msg.refused .body::before { content:'refused: '; font-weight:600; }
  .va-msg.sys .body, .va-msg.fork .body, .va-msg.arrive .body, .va-msg.join .body { color:var(--faint); font-size:12.5px; }
  .va-msg.fork .body::before { content:'fork: '; color:var(--copy); font-weight:600; }
  .va-msg.join .body::before { content:'joined: '; color:var(--done); font-weight:600; }
  .va-msg.arrive { margin-top:10px; border-top:1px dashed var(--line); padding-top:6px; }
  .va-msg.end .body { font-weight:600; }
  .va-msg.end .body::before { content:'ended: '; }
  .va-msg.leftover .body { color:var(--warn); }
  .va-msg.leftover .body::before { content:'leftover: '; font-weight:600; }
  .va-msg.hole { background:#21180f; border-left:3px solid var(--c-hole); padding-left:4px; margin:4px 0; }
  .va-msg.hole .body::before { content:'hole: '; color:var(--c-hole); font-weight:600; }
  .va-msg.late .body::before { content:'late: '; color:var(--warn); font-weight:600; }
  .va-msg.bad .body { color:var(--back); }
  .va-opts { list-style:none; margin:4px 0 0; padding:0; }
  .va-opts li { display:grid; grid-template-columns:minmax(150px,auto) 1fr; gap:8px; align-items:baseline; margin:2px 0; }
  .va-opts button { font:12px var(--mono); }
  .va-opts .s { font-size:12px; color:var(--faint); }
  .va-opts .x { color:var(--dim); font-size:12px; grid-column:1 / -1; }
  .va-block { border:1px solid var(--line); border-radius:6px; padding:4px 8px; margin:3px 0; font-size:12.5px; color:var(--faint); }
  .va-block div { padding:1px 0; }
  .who-person { color:var(--c-person); } .who-agent { color:var(--c-agent); } .who-program { color:var(--c-process); } .who-step { color:var(--c-step); }
  .who-sys { color:var(--faint); } .who-hole { color:var(--c-hole); }
  .va-prompt { border-top:1px solid var(--line); padding:8px 14px 10px; background:var(--sunk); max-height:330px; overflow:auto; }
  .va-ed { display:grid; grid-template-columns:auto 1fr; gap:8px; align-items:start; }
  .va-ps1 { font:13px/1.6 var(--mono); color:var(--c-room); white-space:nowrap; user-select:none; }
  .va-box { position:relative; }
  .va-box pre, .va-box textarea { margin:0; padding:0; border:0; font:13px/1.6 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; letter-spacing:0; tab-size:2; }
  .va-box pre { min-height:1.6em; color:var(--ink); }
  .va-box textarea { position:absolute; inset:0; width:100%; height:100%; resize:none; overflow:hidden; background:transparent; color:transparent; caret-color:var(--ink); outline:none; }
  .va-box textarea::selection { background:rgba(158,177,255,.35); color:transparent; }
  .va-under { margin-top:5px; min-height:20px; }
  .va-res { font:12px/1.5 var(--mono); color:var(--dim); display:grid; grid-template-columns:auto 1fr; gap:0 10px; }
  .va-res .to { white-space:nowrap; color:#a6adbb; }
  .va-res .to.none { color:var(--back); }
  .va-res .to.none b { font:600 12px var(--sans); }
  .va-res .says { font:12px/1.5 var(--sans); color:var(--dim); }
  .va-will { font-size:12px; color:var(--dim); margin-top:2px; }
  .va-will code { font-size:11.5px; }
  .va-diag { font-size:12.5px; margin-top:3px; border-left:2px solid var(--back); padding-left:8px; color:var(--ink); }
  .va-diag.warning { border-color:var(--warn); } .va-diag.note { border-color:var(--line); color:var(--faint); }
  .va-diag .sev { font-weight:600; margin-right:4px; } .va-diag.error .sev { color:var(--back); } .va-diag.warning .sev { color:var(--warn); }
  .va-diag .hint { color:var(--faint); }
  .va-diag button { margin-left:6px; min-height:19px; padding:0 6px; font-size:11.5px; }
  .va-keys { font-size:11.5px; color:var(--dim); margin-top:4px; }
  .va-right { overflow:auto; padding:10px 12px 70px; min-height:0; background:var(--pane); }
  .va-right .lead { font-size:12px; color:var(--dim); margin:0 0 4px; }
  .va-right .grp { font-size:11.5px; color:var(--dim); margin:6px 0 1px; }
  .va-mem { display:grid; grid-template-columns:auto 1fr; gap:0 8px; padding:3px 0; border-bottom:1px solid #222327; align-items:baseline; }
  .va-mem .nm { font:600 12.5px var(--mono); }
  .va-mem .kind { font-size:11px; color:var(--dim); }
  .va-mem .org { grid-column:1 / -1; font-size:11.5px; color:var(--faint); }
  .va-mem .org.copy::before { content:'copy '; color:var(--copy); font-weight:600; }
  .va-mem .org.here::before { content:'here '; color:var(--done); font-weight:600; }
  .va-mem .st { grid-column:1 / -1; font-size:11.5px; color:var(--dim); }
  .va-mem .st.working { color:var(--run); } .va-mem .st.leftover { color:var(--warn); }
  .va-job { border:1px solid var(--line); border-radius:7px; padding:5px 8px; margin:0 0 6px; background:var(--bg); font-size:12px; }
  .va-job.here { border-color:#3a4568; }
  .va-job .top { display:flex; gap:6px; align-items:baseline; flex-wrap:wrap; }
  .va-job .nm { font:600 12.5px var(--mono); color:var(--c-job); }
  .va-job .path { font:11.5px var(--mono); color:var(--c-room); }
  .va-job .stt { font-size:11px; border:1px solid currentColor; border-radius:4px; padding:0 4px; }
  .va-job .stt.running { color:var(--run); } .va-job .stt.done { color:var(--done); } .va-job .stt.stopped { color:var(--back); }
  .va-job .row { color:var(--faint); margin-top:2px; }
  .va-job .row b { color:var(--ink); font-weight:500; }
  .va-job .bor { color:var(--copy); }
  .va-job .left { color:var(--warn); }
  .va-job .hole { color:var(--c-hole); }
  .va-empty { color:var(--dim); font-size:12px; }
  .va-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); }
  .r-program { color:var(--c-program); } .r-step { color:var(--c-step); } .r-input { color:var(--c-input); } .r-answer { color:var(--c-answer); }
  .r-flag { color:var(--c-flag); } .r-value { color:var(--c-value); } .r-keyword { color:var(--c-keyword); } .r-op { color:var(--c-op); }
  .r-punct { color:var(--c-punct); } .r-comment { color:var(--c-comment); font-style:italic; } .r-field { color:var(--c-field); } .r-type { color:var(--c-type); }
  .r-job { color:var(--c-job); } .r-verb { color:var(--c-verb); font-weight:600; } .r-agent { color:var(--c-agent); } .r-text { color:var(--c-text); }
  .r-process { color:var(--c-process); font-weight:600; } .r-person { color:var(--c-person); } .r-new-name { color:var(--ink); text-decoration:underline dotted var(--dim); text-underline-offset:3px; }
  .r-room { color:var(--c-room); font-weight:600; } .r-shell { color:var(--c-shell); font-weight:600; }
  .r-hole { color:#1a1206; background:var(--c-hole); border-radius:3px; font-weight:700; }
  .r-unknown { color:var(--c-unknown); text-decoration:underline wavy var(--c-unknown); text-underline-offset:3px; }
  .e-error { text-decoration:underline wavy var(--back); text-underline-offset:3px; }
  .e-warning { text-decoration:underline dotted var(--warn); text-underline-offset:3px; }
  `;

  const paint = (text, spans) => {
    let out = '';
    let at = 0;
    for (const s of (spans || []).slice().sort((a, b) => a.from - b.from)) {
      if (s.from < at || s.to > text.length) continue;
      out += esc(text.slice(at, s.from));
      const cls = `r-${s.role}${s.err && s.role !== 'unknown' ? ' e-' + s.err : ''}`;
      const tip = s.reason || s.info;
      out += `<span class="${cls}"${tip ? ` title="${esc(tip)}"` : ''}>${esc(text.slice(s.from, s.to))}</span>`;
      at = s.to;
    }
    return out + esc(text.slice(at));
  };
  const KIND_WORD = { person: 'person', agent: 'agent', program: 'program', step: 'run step', hole: 'hole', sys: 'fabsh' };

  const mount = (root, Flow) => {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const W = new World(Flow);
    root.innerHTML = `
      <div class="va">
        <div class="va-top">
          <b>fabsh rooms</b>
          <span class="rule">A, fork copies: a forked room gets a copy of its parent's members at that moment. A name resolves only in the room you are in.</span>
          <span class="clock"></span>
        </div>
        <div class="va-main">
          <nav class="va-side" aria-label="rooms and the task"></nav>
          <section class="va-center" aria-label="the room you are in">
            <header class="va-where"></header>
            <div class="va-log" role="log" aria-label="this room's messages"></div>
            <div class="va-prompt">
              <div class="va-ed"><span class="va-ps1" aria-hidden="true"></span>
                <div class="va-box"><pre aria-hidden="true"></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" rows="1" aria-label="the prompt line"></textarea></div>
              </div>
              <div class="va-under"></div>
              <div class="va-keys">Enter runs the line. A <code>{</code> left open, or Shift+Enter, goes on to the next line. Up and Down walk the history. Time moves only on <code>sleep</code>.</div>
            </div>
          </section>
          <aside class="va-right" aria-label="who is here and what is running"></aside>
        </div>
        <div class="va-sr" aria-live="polite"></div>
      </div>`;
    const $ = (s) => root.querySelector(s);
    const side = $('.va-side');
    const where = $('.va-where');
    const log = $('.va-log');
    const ps1 = $('.va-ps1');
    const pre = $('.va-box pre');
    const ta = $('.va-box textarea');
    const under = $('.va-under');
    const right = $('.va-right');
    const clockEl = $('.va-top .clock');
    const sr = $('.va-sr');
    const history = [];
    let hi = -1;
    const ran = new Set();

    const fill = (line) => { ta.value = line; ta.focus(); ta.setSelectionRange(line.length, line.length); drawPrompt(); };

    const drawSide = () => {
      const rows = [];
      const walk = (r, depth) => {
        const job = r.job;
        const st = job ? job.run.status : null;
        const hole = job && job.holes.find((h) => h.status === 'open');
        rows.push(`<li><button type="button" data-cd="${esc(r.path)}" ${r === W.here ? 'aria-current="true"' : ''} style="padding-left:${6 + depth * 14}px" title="fills the prompt with: cd ${esc(r.path)}">
          <span class="nm">${esc(r === W.root ? '#project' : '#' + r.name)}${r === W.here ? '<em>you are here</em>' : ''}</span>
          <span class="meta">${r.unread ? `<span class="new">${r.unread} new</span>` : `${r.members.size}`}</span>
          ${job ? `<span class="sub ${st === 'running' ? 'run' : ''}">run ${esc(job.name)}: ${esc(st)}${hole ? ', waiting at a hole' : ''}</span>` : r.parent ? `<span class="sub">copied from ${esc(r.parent.path)} at ${clock(r.at)}</span>` : '<span class="sub">every teammate is here</span>'}
        </button></li>`);
        for (const c of r.children) walk(c, depth + 1);
      };
      walk(W.root, 0);
      const nextI = TASK.findIndex((x, i) => !ran.has(i));
      side.innerHTML = `
        <h3>Rooms</h3>
        <ul class="va-tree">${rows.join('')}</ul>
        <h3>The task</h3>
        <p class="va-empty" style="margin:0 0 4px">Each one fills the prompt; Enter runs it.</p>
        <ol class="va-task">${TASK.map((x, i) => `<li class="${i === nextI ? 'next' : ran.has(i) ? 'done' : ''}"><button type="button" data-task="${i}"><span class="where">${esc(x.room)} $</span> <span class="ln">${paint(x.line, W.read(x.line, W.findRoom(x.room, W.root) || W.here).spans)}</span>${x.note ? `<div class="why">${esc(x.note)}</div>` : ''}</button></li>`).join('')}</ol>
        <h3>Awkward cases</h3>
        <ol class="va-task">${AWKWARD.map((x, i) => `<li><div class="why" style="padding:4px 6px 0">${esc(x.label)}${x.note ? `: ${prose(x.note)}` : ''}</div>${x.lines.map((l, k) => `<button type="button" data-awk="${i}.${k}"><span class="ln">${paint(l, W.read(l, W.here).spans)}</span></button>`).join('')}</li>`).join('')}</ol>`;
    };

    const whoCell = (m) => {
      const k = m.whoKind || 'sys';
      return `<span class="who who-${k}">${esc(m.who || 'fabsh')}<small>${esc(KIND_WORD[k] || '')}</small></span>`;
    };
    const drawLog = () => {
      const r = W.here;
      log.innerHTML = r.log.map((m) => {
        let body;
        if (m.kind === 'typed') body = `${m.room ? `<span class="tag">said in ${esc(m.room)}</span>` : m.from ? `<span class="tag">said from ${esc(m.from)}</span>` : ''}<pre class="line">${paint(m.line, m.spans)}</pre>`;
        else {
          body = `${m.tag ? `<span class="tag">${esc(m.tag)}</span>` : ''}${prose(m.says)}`;
          if (m.block === 'ls') body += `<div class="va-block">${m.rows.map((x) => `<div><code class="who-${x.kind}">${esc(x.path)}</code> ${esc(x.kind)}, <b>${x.origin === 'copy' ? 'copy' : 'here'}</b>: ${esc(x.says)}${x.state ? `; ${esc(x.state)}` : ''}</div>`).join('')}</div>`;
          if (m.block === 'ps') body += m.rows.length ? `<div class="va-block">${m.rows.map((x) => `<div><code class="r-job">${esc(x.name)}</code> <code class="r-room">${esc(x.path)}</code> ${esc(x.status)}${x.head ? `, head ${esc(x.head)}` : ''}. Borrows: ${x.borrowed.map((b) => `<code>@${esc(b.name)}</code> = <code>${esc(b.path)}</code>`).join(', ') || 'nothing'}</div>`).join('')}</div>` : '';
          if (m.options) body += `<ul class="va-opts">${m.options.map((o) => `<li><button type="button" data-fill="${esc(o.line)}" title="fills the prompt with: ${esc(o.line)}">${o.n}  ${esc(o.label)}</button><span class="s">${esc(o.says)}</span></li>`).join('')}${m.excluded && m.excluded.length ? `<li><span class="x">Not offered, since they do not fit: ${m.excluded.map((x) => `<code>${esc(x.label)}</code> (${esc(x.says)})`).join('; ')}</span></li>` : ''}</ul>`;
        }
        const cls = ['va-msg', m.kind, m.late ? 'late' : '', m.bad ? 'bad' : ''].join(' ');
        return `<div class="${cls}"><span class="t">${clock(m.t)}</span>${m.kind === 'typed' ? whoCell({ who: m.who, whoKind: 'person' }) : whoCell(m)}<div class="body">${body}</div></div>`;
      }).join('');
      log.scrollTop = log.scrollHeight;
    };

    const drawWhere = () => {
      const r = W.here;
      const up = W.above(r);
      where.innerHTML = `<div class="va-crumbs"><span class="lbl">You are in</span>${up.map((x) => `<span class="up">${esc(x === W.root ? '#project' : '#' + x.name)}</span><span class="sep">/</span>`).join('')}<span class="cur">${esc(r === W.root ? '#project' : '#' + r.name)}</span></div>
        <div class="says">${r.parent ? `${r.made === 'run' ? `The room of the run <code>${esc(r.job.name)}</code>. ` : ''}Copied from <code>${esc(r.parent.path)}</code> at ${clock(r.at)}, then on its own. Nothing is looked up in ${up.length > 1 ? 'the rooms above' : 'the room above'}.` : 'The top room. Every teammate is a member here.'}</div>`;
      ps1.textContent = `${r.path} $`;
    };

    const drawRight = () => {
      const r = W.here;
      const groups = { person: [], agent: [], program: [], step: [] };
      for (const m of r.members.values()) (groups[m.kind] || groups.person).push(m);
      const mem = (m) => {
        const st = m.proc ? W.procState(m.proc) : null;
        const by = m.proc ? W.routersOf(m.proc) : [];
        const org = m.origin === 'copy' ? `of ${W.pathOf(m.home, m.src)}, made at ${clock(m.at)}` : m.kind === 'program' ? `summoned here at ${clock(m.at)}` : m.kind === 'step' ? `${m.job.name}'s own step${m.picked ? ', from your pick' : ''}` : m.note || '';
        return `<div class="va-mem"><span class="nm who-${m.kind}">${esc(m.name)}</span><span class="kind">${esc(m.kind === 'program' ? `program, ${m.proc.program} ${m.proc.version}` : m.kind === 'step' ? `run step, ${m.program}` : m.kind)}</span>
          <span class="org ${m.origin}">${esc(org)}</span>
          ${st ? `<span class="st ${st.word}">${esc(st.says)}${by.length ? `; borrowed by ${esc(andList(by.map((j) => j.name)))}` : ''}</span>` : ''}
          ${m.kind === 'step' ? `<span class="st">${esc(W.stepState(m))}</span>` : ''}
          ${m.asks ? `<span class="st">${esc(m.asks)}</span>` : ''}</div>`;
      };
      const sec = (title, xs) => (xs.length ? `<div class="grp">${title}</div>${xs.map(mem).join('')}` : '');
      const jobs = W.psRows();
      const job = (x) => {
        const j = W.jobs.get(x.name);
        const lo = x.leftover ? x.leftover.filter((l) => !l.onWay) : null;
        return `<div class="va-job ${j.room === r || j.home === r ? 'here' : ''}"><div class="top"><span class="nm">${esc(x.name)}</span><span class="path">${esc(x.path)}</span><span class="stt ${esc(x.status)}">${esc(x.status)}</span></div>
          ${x.head ? `<div class="row">head <b class="mono">${esc(x.head)}</b>: only answers about it count</div>` : ''}
          <div class="row">owns: ${x.own.map((s) => `<code>@${esc(s.name)}</code>${s.ask ? ' (its ask)' : ''} ${esc(s.status)}`).join(', ') || 'nothing'}</div>
          ${x.borrowed.length ? `<div class="row bor">borrows: ${x.borrowed.map((b) => `<code>@${esc(b.name)}</code> = <code>${esc(b.path)}</code>${b.state && x.status === 'running' ? ` (${esc(b.state.status)})` : ''}`).join(', ')}</div>` : ''}
          ${x.caps.length ? `<div class="row">caps: ${x.caps.map((c) => `<code>${esc(c.route.split('->')[0].trim())}</code> ${c.used} of ${c.max}`).join(', ')}</div>` : ''}
          ${x.asks.length && x.status === 'running' ? `<div class="row">waits on ${esc(x.asks.join('; '))}</div>` : ''}
          ${x.holes.map((h) => `<div class="row hole">hole on ${esc(h.step)}.${esc(h.answer)}: ${esc(h.status)}${h.status === 'open' ? `, until ${clock(h.due)}; asked ${h.asked}, repeats dropped ${h.dropped}` : ''}${h.pick ? `, filled with ${esc(h.pick)}` : ''}</div>`).join('')}
          ${lo ? `<div class="row left">${lo.length ? `leftover: ${lo.map((l) => `${esc(l.path)} ${esc(l.what)}, ${esc(l.why)}${l.finished ? '; finished, dropped' : '; still working'}`).join('; ')}` : 'no leftover work'}</div>` : ''}
          ${x.end ? `<div class="row">${esc(x.end.why.replace(/\bhole\d+\.(\w+)/g, "the hole's $1").replace(/\bhole\d+\b/g, 'the hole'))}</div>` : ''}</div>`;
      };
      const mine = jobs.filter((x) => { const j = W.jobs.get(x.name); return j.room === r || j.home === r; });
      const other = jobs.filter((x) => !mine.includes(x));
      const procs = [];
      for (const rr of W.rooms) for (const m of rr.members.values()) if (m.proc && m.origin === 'here') procs.push({ room: rr, m });
      right.innerHTML = `
        <h3>Who is here, in ${esc(r.path)}</h3>
        <p class="lead">Only these names resolve here. <b style="color:var(--done)">here</b> means joined or started in this room. <b style="color:var(--copy)">copy</b> means copied in when this room forked.</p>
        ${sec('People', groups.person)}${sec('Agents', groups.agent)}${sec('Programs', groups.program)}${sec('Run steps', groups.step)}
        <h3>Running</h3>
        ${mine.length ? mine.map(job).join('') : '<p class="va-empty">No run lives in this room.</p>'}
        ${other.length ? `<div class="grp">In other rooms</div>${other.map(job).join('')}` : ''}
        <h3>Every summoned program</h3>
        ${procs.length ? procs.map(({ room: rr, m }) => { const st = W.procState(m.proc); const by = W.routersOf(m.proc); const copies = W.rooms.filter((x) => x !== rr && [...x.members.values()].some((y) => y.proc === m.proc && y.origin === 'copy')); return `<div class="va-mem"><span class="nm who-program">${esc(rr.path)}/${esc(m.name)}</span><span class="kind">${esc(st.says)}</span><span class="org">${by.length ? `borrowed by ${esc(andList(by.map((j) => j.name)))}` : 'borrowed by no run'}${copies.length ? `; its name was copied into ${esc(andList(copies.map((x) => x.path)))}` : ''}</span></div>`; }).join('') : '<p class="va-empty">Nothing is summoned yet.</p>'}`;
      clockEl.innerHTML = `${clock(W.t)}<span>time moves only on <code>sleep</code></span>`;
    };

    let pending = null;
    const drawUnder = (a) => {
      if (!a.text.trim()) { under.innerHTML = `<div class="va-will">Names resolve in <code>${esc(W.here.path)}</code> only. Type a line; what each name reaches shows here before you press Enter.</div>`; under._diags = []; return; }
      const res = a.hints.length ? `<div class="va-res">${a.hints.map((h) => `<span class="to ${h.ok ? '' : 'none'}">${esc(h.name)} -&gt; ${h.ok ? esc(h.to) : `<b>reaches nothing</b> in ${esc(a.room.path)}`}</span><span class="says">${prose(h.says || '')}</span>`).join('')}</div>` : '';
      const will = a.will.length ? `<div class="va-will">Enter will: ${a.will.map((x) => prose(x)).join('; ')}</div>` : '';
      const diags = a.diags.map((g, i) => `<div class="va-diag ${g.severity}"><span class="sev">${g.severity}</span>${prose(g.message)}${g.hint ? ` <span class="hint">${prose(g.hint)}</span>` : ''}${g.fix ? `<button type="button" data-fix="${i}">fill the fix</button>` : ''}</div>`).join('');
      under.innerHTML = res + will + diags;
      under._diags = a.diags;
    };
    const drawPrompt = () => {
      const text = ta.value;
      const a = W.read(text, W.here);
      pre.innerHTML = paint(text, a.spans) + (text.endsWith('\n') ? ' ' : '');
      clearTimeout(pending);
      if (!text.trim()) drawUnder(a);
      else pending = setTimeout(() => drawUnder(a), 50);
    };

    const drawAll = () => { drawWhere(); drawLog(); drawSide(); drawRight(); drawPrompt(); };

    const submit = () => {
      const text = ta.value;
      if (!text.trim()) return;
      history.push(text);
      hi = -1;
      const before = W.here.path;
      const k = TASK.findIndex((x, i) => !ran.has(i) && x.line === text.trim() && x.room === before);
      const r = W.enter(text);
      if (k >= 0) ran.add(k);
      ta.value = '';
      sr.textContent = W.last ? `${W.last.ok ? 'done' : 'refused'}: ${W.last.says}` : '';
      drawAll();
    };

    ta.addEventListener('input', () => { hi = -1; drawPrompt(); });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        const t = ta.value;
        const trailingAmp = /&\s*$/.test(t) && (t.match(/{/g) || []).length === (t.match(/}/g) || []).length;
        if (Flow.needsMore(t) && !trailingAmp) return; // a `{` left open: Enter goes on to the next line
        e.preventDefault();
        submit();
        return;
      }
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !ta.value.includes('\n')) {
        if (!history.length) return;
        e.preventDefault();
        if (e.key === 'ArrowUp') hi = hi < 0 ? history.length - 1 : Math.max(0, hi - 1);
        else hi = hi < 0 ? -1 : hi + 1;
        if (hi >= history.length) hi = -1;
        fill(hi < 0 ? '' : history[hi]);
      }
      if (e.key === 'Escape') { ta.value = ''; drawPrompt(); }
    });
    const onClick = (e) => {
      const b = e.target.closest('button');
      if (!b || !root.contains(b)) return;
      if (b.dataset.cd) fill(`cd ${b.dataset.cd}`);
      else if (b.dataset.task) fill(TASK[Number(b.dataset.task)].line);
      else if (b.dataset.awk) { const [i, k] = b.dataset.awk.split('.').map(Number); fill(AWKWARD[i].lines[k]); }
      else if (b.dataset.fill) fill(b.dataset.fill);
      else if (b.dataset.fix && under._diags) {
        const g = under._diags[Number(b.dataset.fix)];
        if (g && g.fix) fill(ta.value.slice(0, g.fix.from) + g.fix.text + ta.value.slice(g.fix.to));
      }
    };
    root.addEventListener('click', onClick);
    drawAll();
    ta.focus();
    return () => {
      clearTimeout(pending);
      root.removeEventListener('click', onClick);
      for (const j of W.jobs.values()) if (j.run.status === 'running') j.run.stop('the page switched variants');
      style.remove();
      root.innerHTML = '';
    };
  };

  window.Variants = window.Variants || {};
  window.Variants.A = { name: 'fork copies', mount, World, TASK, AWKWARD };
})();
