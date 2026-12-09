// PROTOTYPE, never merged: four ways rooms could hold what a flow summons.
//
// variant-c.js: a shell in tmux, where a pane is a plain line kept running. Pane 0 is the shell: a scrollback and one
// prompt. Every other pane is `watch <line>`: it shows what typing that line would print, again after every change.
// Rooms link to their parent and nothing is copied.
//
// PRINCIPLES. Every choice on screen traces to one of these.
//  1. A pane is a line kept running. `watch tree` opens a pane that prints what `tree` prints; `stop 1` closes it. A
//     pane holds nothing a typed line cannot print, so there is no pane-only UI to learn.
//  2. Answers are records, and a table is only how they are drawn. `tree`, `who`, `ps`, `log` and a run's question give
//     records: one per line, one word per field, `-` for empty, a header in capitals. A pipe hands them on.
//  3. Two systems, two marks. `#` marks a room, and a room is reached by its path: nothing is looked up. `@` marks a
//     member, and only a bare `@name` is looked up: here, then each room above, never sideways.
//  4. One home per fact. Where I am: the prompt. What a line did: one line under it. Where a name lands: the dim line,
//     before Enter. Who is here: `who`. What runs, and for whom: `ps`. What is where: `tree`. Another room: a count on
//     the status line. What waits on me: the status line. How it all works: `help`.
//  5. A line answers with what it did, or with the line that would work. Done: a verb and its object. Refused: what
//     failed, then the exact line, which Tab puts at the prompt. A move answers with the prompt alone.
//  6. What the screen prints, the prompt accepts. A member is spelled the shortest way you could type it from here:
//     `@ci`, `..@ci`, a full path only when it lives farther away.
//  7. A room keeps its own events, and nothing moves on its own. A run prints in its own room. The room that started
//     it hears three things, the way bash prints `[1]+ Done`: started, ended, waits on you. Every line takes one
//     minute, so events arrive under the line you just ran and the same lines always give the same screen.
//  8. Gray, with one accent, and the keyboard is the whole interface. Text is gray on the token surfaces, a state is
//     always a word, and the accent marks only what waits on you now. Space and columns group; there are no boxes,
//     pills or badges. Mono is for what you type or read as code, and fabsh's own sentences are sans. The next
//     useful line shows dimly in the prompt. One polite live region says what a line did.
//
// LOOK, added after the screenshots. Things that read as noise here, on top of the brief's list.
//   A focus ring around one row reads as a box: the ring goes around the focused pane, the way tmux marks it.
//   A long last field that runs off a pane hides the fact: it wraps under its own column.
//   A run's notice in dim text gets missed: notices read like answers, a room's other events stay dim.
//   A quiet state (idle, stopped, -) in bright text shouts: only a state that is working takes a color.
//   A name's hue comes from the page's role colors. It marks a kind, not a state, and no state rides on it.
//
// VOCABULARY. One word per thing, the same in the prompt, hints, tables, errors, help and panes.
//   room      a place; `#` is the top room             member    a person, agent, program or step in a room
//   here, .., nothing   where a bare name lands        summon, dismiss   start and end a program
//   run       a started line; it makes its own room    own, borrow       a run owns its steps, borrows programs
//   hole      `???` on a route; the run asks, you pick waiting on you    a run stopped at a question for you
//   sent      a message to a member                    posted            a message to a room
//   invite, outside   make a person a member; not one  pane, watch       a line kept running, and the word for it
//   leftover  work a program still does for an ended run
//
// Rooms, lookup, holes, borrowing, records and panes live here. Checking, running and sending go through window.Flow.
(function () {
  'use strict';

  const ME = 'owner';
  const HOLE_STEP = /^h\d+$/;
  const NAME_RE = /^[a-z][a-z0-9-]*$/;
  const SEG = '(?:\\.\\.|\\.|[a-z0-9][a-z0-9-]*)';
  const PATH = `(?:#(?:${SEG}(?:#${SEG})*)?|${SEG}(?:#${SEG})*)`;
  const ROOM_RE = new RegExp(`^${PATH}$`);
  const REF_RE = new RegExp(`^(${PATH})?@([A-Za-z0-9_-]*)$`);
  const ENDS = new Set(['done', 'stopped']);
  const KIND_ROLE = { person: 'person', agent: 'agent', program: 'process', step: 'step' };
  const MAX_PANES = 3;

  // The saved land script. `@review` and `@ci` are names: each run looks them up from its own room when it starts.
  const LAND = [
    'args --ticket number',
    'build --ticket $ticket as b    { pushed by head -> @review.check, stuck -> stopped }',
    '@review                        { approved -> @ci.check, changes max 2 -> b.fix }',
    '@ci                            { green -> a.question { text: "merge it?" }, red max 3 -> b.fix { head: sha, notes: [log] } }',
    'ask.question --who @owner as a { yes -> done, no -> stopped }',
  ].join('\n');
  // What core.js registers as `land`, so `land --ticket 7 as t7` checks. The hole's ranking reads its routes too.
  const LAND_OWNED = LAND
    .replace(/^@review\s+\{/m, 'review.check --by @scout as review {')
    .replace(/^@ci\s+\{/m, 'ci.check as ci {')
    .replace(/@review\.check/g, 'review.check')
    .replace(/@ci\.check/g, 'ci.check');

  // The walk: the task, then the awkward cases. The prompt shows the next line dimly; Tab takes it.
  const WALK = [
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
    ['#bug-9', 'sleep 3m'],
    ['#bug-9', 'j1 1'],
    ['#bug-9', 'summon ci'],
    ['#bug-9', 'cd #'],
    ['#', '@ci status'],
    ['#', 'cd land-7'],
    ['#land-7', 'dismiss ci'],
    ['#land-7', 'stop t7'],
    ['#land-7', 'ps t7'],
    ['#land-7', 'cd t7'],
    ['#land-7#t7', '@sam can you look at this?'],
    ['#land-7#t7', 'invite sam'],
    ['#land-7#t7', 'cd #'],
    ['#', 'invite pat'],
    ['#', 'who land-7#t7 | where KIND=person'],
    ['#', '#bug-9 can someone look at j1?'],
    ['#', 'cd bug-9'],
    ['#bug-9', 'watch log j1'],
    ['#bug-9', 'j1 2'],
    ['#bug-9', 'sleep 4m'],
    ['#bug-9', 'repeat ci'],
    ['#bug-9', 'sleep 1h'],
    ['#bug-9', 'ps | where KIND=run'],
    ['#bug-9', 'build --ticket 10 as c { pushed -> ???, stuck -> stopped }'],
  ];
  // Words from other shells. Each is answered with the line that works here.
  const ELSEWHERE = {
    ls: ['`ls` is not a word here. Rooms and members', 'tree'],
    pwd: ['`pwd` is not a word here: the prompt says where you are. The rooms under it', 'tree'],
    jobs: ['`jobs` is not a word here. Runs', 'ps | where KIND=run'],
    mkdir: ['`mkdir` is not a word here. To make a room', 'room notes'],
    fork: ['`fork` is not a word here. To make a room', 'room notes'],
    join: ['`join` is not a word here. To make someone a member', 'invite pat'],
    kill: ['`kill` is not a word here. To end a run', 'stop t7'],
    grep: ['`grep` is not a word here. Records filter by field', 'ps | where STATE=working'],
    unwatch: ['`unwatch` is not a word here. To close pane 1', 'stop 1'],
    exit: ['`exit` is not a word here. To go to the top room', 'cd #'],
  };

  // ── small helpers ─────────────────────────────────────────────────────────────────────────────────────────

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const plain = (s) => String(s).replace(/`/g, '');
  const code = (s) => '`' + s + '`';
  const durTicks = (s) => {
    const m = /^(\d+)(ms|s|m|h|d)$/.exec(s || '');
    if (!m) return null;
    const n = Number(m[1]);
    return Math.max(1, { ms: Math.ceil(n / 60000), s: Math.ceil(n / 60), m: n, h: n * 60, d: n * 1440 }[m[2]]);
  };
  // 4h3m, the way the tables write a time: one word.
  const ago = (n) => {
    const d = Math.floor(n / 1440);
    const h = Math.floor((n % 1440) / 60);
    const m = n % 60;
    return d ? `${d}d${h ? h + 'h' : ''}` : h ? `${h}h${m ? m + 'm' : ''}` : `${m}m`;
  };
  const short = (v) => (v && (v.sha || v.head) ? String(v.sha || v.head) : '');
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
  const span = (t, role, more) => ({ from: t.from, to: t.to, role, ...more });

  // ── the world: rooms, members, runs, records and the clock. No DOM, so a node harness can drive it line by line. ──

  const makeWorld = (Flow, opts) => {
    opts = opts || {};
    const w = {
      t: 0, jobs: new Map(), lanes: [], fresh: [], said: [], listeners: [], jobSeq: 0, fix: null, walkAt: 0,
      panes: [{ n: 1, text: 'tree' }, { n: 2, text: 'ps' }],
      laneSeed: opts.laneSeed || 11, seed: opts.seed || 23, jSeed: opts.jSeed || 2,
    };
    const DESC = new Map();
    const desc = (p) => { if (!DESC.has(p)) DESC.set(p, Flow.describe(p)); return DESC.get(p); };
    const isScript = (p) => { const d = Flow.describe(p); return !!(d && d.script); };
    const answersOf = (p) => Object.keys(desc(p).answers);
    const inputsOf = (p) => Object.entries(desc(p).inputs).filter(([, x]) => !x.sentBy).map(([n]) => n);

    // ── rooms and members. A program or a step lives in one room. A person is a member of every room they can see. ──
    let roomSeq = 0;
    const mkRoom = (name, parent, more) => {
      const r = { id: ++roomSeq, name, parent, children: [], members: new Map(), made: w.t, kind: 'room', log: [], unread: 0, ...more };
      if (parent) parent.children.push(r);
      return r;
    };
    const addMember = (room, m) => { const x = { room, since: w.t, ...m }; room.members.set(x.name, x); return x; };
    const people = new Map();
    const mkPerson = (name, kind) => { const p = { name, kind: kind || 'person', rooms: new Set(), since: w.t }; people.set(name, p); return p; };
    // Ruling 4: a member of a room is a member of every room on its path.
    const enter = (p, room) => {
      const added = [];
      for (let r = room; r; r = r.parent) if (!p.rooms.has(r)) { r.members.set(p.name, p); p.rooms.add(r); added.push(r); }
      return added;
    };
    w.root = mkRoom('', null);
    const land7 = mkRoom('land-7', w.root);
    const bug9 = mkRoom('bug-9', w.root);
    for (const [n, k, rooms] of [['owner', 'person', [land7, bug9]], ['alex', 'person', [bug9]], ['sam', 'person', []], ['scout', 'agent', []]]) {
      const p = mkPerson(n, k);
      enter(p, w.root);
      for (const r of rooms) enter(p, r);
    }
    const me = people.get(ME);
    w.cwd = w.root;

    const chainOf = (r) => { const out = []; for (let x = r; x; x = x.parent) out.unshift(x); return out; };
    const pathOf = (r) => '#' + chainOf(r).slice(1).map((x) => x.name).join('#');
    const isAbove = (a, b) => chainOf(b).includes(a);
    const allRooms = () => { const out = []; const walk = (r) => { out.push(r); r.children.forEach(walk); }; walk(w.root); return out; };
    const allProcs = () => allRooms().flatMap((r) => [...r.members.values()].filter((m) => !m.rooms));
    // The room a member counts as living in, seen from a room: its own, or for a person the nearest one on the way up.
    const roomOf = (m, from) => {
      if (!m.rooms) return m.room;
      for (let r = from; r; r = r.parent) if (m.rooms.has(r)) return r;
      return w.root;
    };
    // Principle 6: the shortest spelling the prompt takes from `from`.
    const relRoom = (r, from) => {
      if (r === from) return '.';
      if (r === from.parent) return '..';
      if (isAbove(from, r)) return chainOf(r).slice(chainOf(from).length).map((x) => x.name).join('#');
      return pathOf(r);
    };
    const relMember = (m, from) => {
      const r = roomOf(m, from);
      return (r === from ? '' : relRoom(r, from)) + '@' + m.name;
    };
    const landWord = (r) => (r === w.cwd ? 'here' : r === w.cwd.parent ? '..' : pathOf(r));
    w.pathOf = pathOf;

    // A room path. Nothing is looked up: each part must be a room right there.
    const roomAt = (spec, from) => {
      if (!ROOM_RE.test(spec)) return { error: `${code(spec)} is not a path. A path looks like ${code('land-7')}, ${code('..')} or ${code('#land-7#t7')}` };
      const abs = spec.startsWith('#');
      let cur = abs ? w.root : from;
      for (const s of (abs ? spec.slice(1) : spec).split('#').filter(Boolean)) {
        if (s === '.') continue;
        if (s === '..') { if (!cur.parent) return { error: `nothing is above ${code('#')}` }; cur = cur.parent; continue; }
        const next = cur.children.find((c) => c.name === s);
        if (!next) {
          const other = allRooms().find((r) => r.name === s);
          return { error: `no room ${code(s)} ${cur === w.cwd ? 'here' : 'in ' + code(pathOf(cur))}`, other: other ? pathOf(other) : null };
        }
        cur = next;
      }
      return { room: cur };
    };
    const roomMiss = (r, verb) => (r.other ? { msg: `${r.error}. It is at ${code(r.other)}: ${code(`${verb} ${r.other}`)}`, fix: `${verb} ${r.other}` } : { msg: `${r.error}.`, fix: null });

    // A member. With a path: exactly that room. Bare: here, then each room above, at the moment you use it.
    const resolve = (ref, from) => {
      const m = REF_RE.exec(ref);
      if (!m || !m[2]) return { error: `${code(ref)} is not a name. A name looks like ${code('@ci')}, ${code('..@ci')} or ${code('#land-7@ci')}`, name: '' };
      const [, spec, name] = m;
      if (spec != null) {
        // a path typed on a line is read from where you typed it, even when the line starts a run with a room of its own
        const r = roomAt(spec, from.virtual ? from.parent : from);
        if (r.error) return { error: r.error + '.', name };
        const mem = r.room.members.get(name);
        if (!mem) return { error: `${code(pathOf(r.room))} has no ${code('@' + name)}.`, name };
        return { member: mem, room: r.room, name };
      }
      for (let r = from; r; r = r.parent) {
        const mem = r.members.get(name);
        if (mem) return { member: mem, room: r, name };
      }
      const far = allProcs().filter((x) => x.name === name);
      const base = from.virtual ? from.parent : from;
      return {
        error: `no ${code('@' + name)} here or above.${far.length ? ` ${far.every((x) => isAbove(base, x.room)) ? 'Below' : 'Elsewhere'}: ${far.map((x) => code(relMember(x, base))).join(', ')}` : ''}`,
        name, far,
      };
    };
    const landOf = (ref, res) => `${ref} -> ${res.member ? landWord(res.room) : 'nothing'}`;
    const landHint = (lands) => (lands.length ? lands.map((l) => code(landOf(l.ref, l.res))).join(' · ') : null);

    // ── output. A line's answer goes to the terminal. An event goes to its room's log, and shows live only there. ──
    const emit = (item) => { w.fresh.push(item); };
    const flush = () => {
      const f = w.fresh;
      const said = w.said;
      w.fresh = [];
      w.said = [];
      for (const fn of w.listeners.slice()) fn(f, said);
    };
    w.on = (fn) => { w.listeners.push(fn); return () => { w.listeners = w.listeners.filter((x) => x !== fn); }; };
    const out = (text, tone) => { emit({ kind: 'out', text, tone: tone || 'ok' }); w.said.push(plain(text)); };
    // A line's own answer comes first, even when what it did made events on the way.
    const mark = () => ({ f: w.fresh.length, s: w.said.length });
    const outAt = (at, text) => { w.fresh.splice(at.f, 0, { kind: 'out', text, tone: 'ok' }); w.said.splice(at.s, 0, plain(text)); };
    const whatText = (e, at) => (typeof e.what === 'function' ? e.what(at) : e.what);
    const fromText = (e, at) => (e.from == null ? '' : typeof e.from === 'string' ? e.from : relMember(e.from, at));
    const lineOf = (e, at) => {
      const f = fromText(e, at);
      const t = whatText(e, at);
      if (!f) return t;
      if (typeof e.from === 'string') return `${code(f)} ${t}`;
      return t.startsWith('`') ? '`' + f + ' ' + t.slice(1) : `${code(f)} ${t}`;
    };
    w.lineOf = lineOf;
    const post = (room, from, what, more) => {
      const e = { t: w.t, room, from, what, ...more };
      room.log.push(e);
      if (e.notice) w.said.push(plain(lineOf(e, w.cwd)));
      if (e.mine) return e;
      if (room === w.cwd) { emit({ kind: e.ask ? 'ask' : 'event', e }); if (e.ask) w.jobs.get(e.ask).askSeen = true; else if (!e.notice) w.said.push(plain(lineOf(e, w.cwd))); } else room.unread++;
      return e;
    };
    const env = () => ({
      jobs: Object.fromEntries([...w.jobs].map(([n, j]) => [n, j.run])),
      people: [...people.keys()].map((n) => '@' + n), agents: ['@scout'], me: '@' + ME,
    });

    // ── who works for whom ──
    const runningJobs = () => [...w.jobs.values()].filter((j) => j.run.status === 'running');
    const borrowersOf = (m) => runningJobs().filter((j) => Object.values(j.bindings).includes(m));
    const stepFor = (job, m) => Object.keys(job.bindings).find((s) => job.bindings[s] === m);
    const workOf = (m) => {
      const out2 = [];
      for (const j of runningJobs()) {
        const s = stepFor(j, m);
        const st = s && j.run.steps[s];
        const msg = st && (st.work ? st.lastInput : st.inbox[0]);
        if (msg) out2.push({ for: j.name, input: msg.input, value: msg.value });
      }
      for (const l of w.lanes) if (l.member === m && l.run.status === 'running') out2.push({ for: l.for || 'you', input: l.input, value: l.value, leftover: !!l.for });
      return out2;
    };
    const mref = (job, step) => job.bindings[step] || job.room.members.get(step);
    const targetIn = (job, to, at) => {
      if (ENDS.has(to)) return to;
      const [s, i] = to.split('.');
      if (HOLE_STEP.test(s)) return '???';
      const m = mref(job, s);
      return `${m ? relMember(m, at) : '@' + s}.${i}`;
    };
    const holeWords = (s) => String(s).replace(/\bh(\d+)\b(\.question)?/g, 'hole $1');

    // ── flows: paths, `@name` and holes, rewritten into the owned form core.js reads ──
    const REFSRC = `(?:#(?:${SEG}(?:#${SEG})*)?|${SEG}(?:#${SEG})*)?@[A-Za-z0-9_-]*`;
    const SCAN = new RegExp(`(\\/\\/[^\\n]*)|("[^"\\n]*"?)|(\\?\\?\\?)((?:[ \\t]+within[ \\t]+[A-Za-z0-9]+)?)|(${REFSRC})(?:\\.([A-Za-z_][A-Za-z0-9_]*))?|(->)|(\\{)|(\\})|(&)|(\\n)|(;)|(--[A-Za-z0-9_-]+)`, 'g');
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
      const lands = [];
      const names = new Map();
      // a last `&` at the top level: bash's "in the background". Every run is in the background here, so it is dropped.
      const lastAmp = amps[amps.length - 1];
      if (lastAmp && lastAmp.depth === 0 && !/\S/.test(text.slice(lastAmp.from + 1))) {
        reps.push({ from: lastAmp.from, to: lastAmp.from + 1, text: '', kind: 'amp' });
        spans.push({ from: lastAmp.from, to: lastAmp.from + 1, role: 'op' });
      }
      for (const r of refs) {
        const at = r.text.lastIndexOf('@');
        const roomPart = at > 0 ? { from: r.from, to: r.from + at } : null;
        const handle = { from: r.from + at, to: r.to };
        const res = resolve(r.text, room);
        r.res = res;
        if (r.role === 'value') {
          if (roomPart) { reps.push({ from: r.from, to: r.to, text: '@' + r.text.slice(at + 1), kind: 'value', ref: r }); spans.push({ ...roomPart, role: 'room' }); }
          spans.push({ ...handle, role: res.member ? KIND_ROLE[res.member.kind] : 'unknown', err: res.member ? null : 'error' });
          if (res.error) diags.push({ severity: 'error', from: r.from, to: r.to, message: res.error });
          else lands.push({ ref: r.text, res });
          continue;
        }
        if (r.role === 'other') {
          diags.push({ severity: 'error', from: r.from, to: r.to, message: 'a name goes at the start of a line, after `->`, or after a flag.' });
          spans.push({ from: r.from, to: r.to, role: 'unknown', err: 'error' });
          continue;
        }
        let bad = null;
        if (res.error) bad = { message: res.error, miss: res };
        else if (res.member.kind === 'person' || res.member.kind === 'agent') bad = { message: `${code('@' + res.member.name)} is ${res.member.kind === 'person' ? 'a person' : 'an agent'}. A run asks a person through ask: ${code(`ask.question --who @${res.member.name} as a`)}` };
        else if (res.member.kind === 'step') bad = { message: `${code(r.text)} is a step of ${res.member.job}; only ${res.member.job} routes to it.` };
        else if (names.has(res.member.name) && names.get(res.member.name).member !== res.member) bad = { message: `two different ${code('@' + res.member.name)} on one line. A run names its steps by plain name, so it can hold one.` };
        if (roomPart) spans.push({ ...roomPart, role: 'room' });
        spans.push({ ...handle, role: bad ? 'unknown' : KIND_ROLE[res.member.kind], err: bad ? 'error' : null });
        if (bad) {
          diags.push({ severity: 'error', from: r.from, to: r.to, message: bad.message, miss: bad.miss });
          reps.push({ from: r.from, to: r.to, text: r.text.slice(at + 1) || 'x', kind: 'ref', ref: r, bad: true });
          if (res.error) lands.push({ ref: r.text, res });
          continue;
        }
        const nm = res.member.name;
        if (!names.has(nm)) { names.set(nm, { member: res.member, refs: [], head: null, input: null, res }); lands.push({ ref: r.text, res }); }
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
        spans.push({ from: h.from, to: h.to, role: 'hole' });
        if (!h.ok) diags.push({ severity: 'error', from: h.from, to: h.to, message: 'a hole `???` goes where a target goes, after `->`.' });
        if (!h.within) diags.push({ severity: 'error', from: h.from, to: h.to, message: 'a hole needs a time limit, so the run knows when to give up', fix: { from: h.to, to: h.to, text: ' within 1h' } });
        else if (!durTicks(h.within)) diags.push({ severity: 'error', from: h.to, to: h.end, message: `${code(h.within)} is not a time. A time looks like ${code('30m')} or ${code('1h')}.` });
        reps.push({ from: h.from, to: h.to, text: `h${n}.question { text: "hole ${n}" }${h.within ? '' : ' within 1h'}`, kind: 'hole', hole: h });
        hiddenLines.push({ text: `ask.question --who @${ME} as h${n} { yes -> stopped, no -> stopped, timeout -> stopped }`, rep: { from: h.from, to: h.to, kind: 'hole', hole: h } });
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
      return { text, eng, back, refs, holes, names, diags, spans, lands };
    };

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

    // ── holes: what fits, and in what order ──
    // Glue: core.js says which inputs fit an answer's type, and nothing about what usually comes next. The saved
    // script does: how many routes land walks from this answer to a program's input. Fewer comes first.
    let landFlow = null;
    const precedent = (program, answer) => {
      if (!landFlow) landFlow = Flow.check(LAND_OWNED, env()).flow;
      const depth = new Map();
      if (!landFlow) return depth;
      let front = landFlow.routes.filter((r) => landFlow.steps[r.from].program === program && r.answer === answer);
      const seen = new Set();
      for (let d = 1; front.length && d < 8; d++) {
        const next = [];
        for (const r of front) {
          for (const s of r.sends) {
            if (s.end) continue;
            const key = `${landFlow.steps[s.to].program}.${s.input}`;
            if (!depth.has(key)) depth.set(key, d);
            if (!seen.has(s.to)) { seen.add(s.to); next.push(...landFlow.routes.filter((x) => x.from === s.to)); }
          }
        }
        front = next;
      }
      return depth;
    };
    const fmtArg = (v) => (typeof v === 'number' ? String(v) : /^@/.test(String(v)) ? v : JSON.stringify(v));
    const bodyOf = (s) => {
      const args = Object.entries(s.args || {}).map(([k, x]) => `--${k} ${'value' in x ? fmtArg(x.value) : '$' + x.arg}`);
      return `${s.program}${args.length ? ' ' + args.join(' ') : ''}`;
    };
    // Order: 0 a step already on the line, 1 a program a bare name reaches, 2 a new one the run would own, 3 an end.
    // Inside a group, what land does sooner after this answer comes first. A program no bare name reaches is not offered.
    const holeTargets = (ctx, from, answer) => {
      const fromStep = ctx.steps[from];
      const cands = [];
      for (const [name, s] of Object.entries(ctx.steps)) {
        if (name === from || HOLE_STEP.test(name)) continue;
        const body = bodyOf(s);
        if (body.includes('$')) continue;
        cands.push({ kind: 'line', step: name, body, program: s.program, member: ctx.bindings[name] || ctx.room.members.get(name) || null });
      }
      const bound = new Set(Object.values(ctx.bindings));
      for (const m of allProcs()) {
        if (m.kind !== 'program' || bound.has(m)) continue;
        const r = resolve('@' + m.name, ctx.room);
        cands.push({ kind: r.member === m ? 'reach' : 'far', member: m, body: `${m.program}${m.argText ? ' ' + m.argText : ''}`, program: m.program });
      }
      for (const p of Flow.programs()) {
        if (p.script || p.host === 'person' || p.host === 'acp' || p.host === 'fabsh') continue;
        const flags = [];
        let ok = true;
        for (const [k, ty] of Object.entries(p.args)) { if (ty === 'person') flags.push(`--${k} @${ME}`); else ok = false; }
        if (ok) cands.push({ kind: 'new', program: p.name, body: `${p.name}${flags.length ? ' ' + flags.join(' ') : ''}` });
      }
      const text = cands.map((c, i) => `${c.body} as o${i}`).join('\n') + `\n${bodyOf(fromStep)} as src { ${answer} -> `;
      let items = [];
      try { items = Flow.complete(text, text.length).items; } catch (e) { items = []; }
      const depth = precedent(fromStep.program, answer);
      const fit = [];
      for (const it of items) {
        const mm = /^o(\d+)\.(\w+)$/.exec(it.label);
        if (!mm) continue;
        const cand = cands[Number(mm[1])];
        fit.push({ cand, input: mm[2], mapText: it.insert.slice(it.label.length).trim(), depth: depth.get(`${cand.program}.${mm[2]}`) || 99 });
      }
      const group = { line: 0, reach: 1, new: 2 };
      const offered = fit.filter((o) => o.cand.kind !== 'far').sort((a, b) => group[a.cand.kind] - group[b.cand.kind] || a.depth - b.depth);
      for (const e of ['done', 'stopped']) offered.push({ end: e });
      return { options: offered.map((o, i) => ({ ...o, n: i + 1 })), far: fit.filter((o) => o.cand.kind === 'far').map((o) => o.cand.member) };
    };
    const optTarget = (o, at) => {
      if (o.end) return o.end;
      const c = o.cand;
      const map = o.mapText ? ' ' + o.mapText : '';
      if (c.kind === 'new') return `${c.program}.${o.input}${map}`;
      return `${c.member ? relMember(c.member, at) : '@' + c.step}.${o.input}${map}`;
    };
    const optWhy = (o, job, answer) => {
      if (o.end) return `ends ${job.name}`;
      const first = o.cand.kind === 'line' ? 'on this line' : o.cand.kind === 'reach' ? 'runs now' : `new, ${job.name} owns it`;
      return `${first} · ${o.depth === 1 ? 'land does this next' : o.depth < 99 ? 'land does this later' : `no saved line does this after ${answer}`}`;
    };

    // ── runs: a run makes its own room ──
    const DECLS = {};
    const declFor = (flow, program) => {
      if (!DECLS[program]) DECLS[program] = Flow.run(clone(flow), {}, { name: 'probe' }).decls[program];
      return DECLS[program];
    };
    // Glue: core.js runs a flow it read once. A hole adds a route after the run started, so these two reach into the run.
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
      const work = [];
      for (const [s, m] of Object.entries(job.bindings)) {
        const st = job.run.steps[s];
        const msg = st && (st.work ? st.lastInput : st.inbox[0]);
        if (msg) work.push({ step: s, member: m, input: msg.input, value: msg.value });
      }
      const onWay = job.run.pending.filter((p) => job.bindings[p.to]).map((p) => ({ member: job.bindings[p.to], input: p.input, value: p.value }));
      return { work, onWay };
    };

    const startJob = (o) => {
      const room = mkRoom(o.name, o.home, { kind: 'run', job: o.name });
      let run;
      try { run = Flow.run(clone(o.flow), o.args || {}, { name: o.name, seed: o.seed }); } catch (e) { room.parent.children.pop(); return { error: e.message }; }
      enter(me, room);
      const job = {
        name: o.name, room, home: o.home, run, typed: o.typed, bindings: o.bindings, owned: o.owned,
        holes: [], line: o.line || null, started: w.t, ended: null, leftover: [], heard: [], snap: null, asking: null, askSeen: false, byStop: false,
      };
      for (const s of o.owned) addMember(room, { name: s, kind: 'step', program: run.flow.steps[s].program, job: o.name });
      for (const h of o.holes || []) {
        const r = run.flow.routes.find((x) => x.sends.some((y) => y.to === 'h' + h.n));
        job.holes.push({ n: h.n, step: 'h' + h.n, from: r.from, answer: r.answer, within: h.within || '1h', ticks: durTicks(h.within || '1h'), state: 'armed', queue: [], value: null, options: null, far: [] });
      }
      job.unsub = run.on((s, fresh) => onRun(job, fresh));
      w.jobs.set(o.name, job);
      return { job };
    };

    const val = (e) => { const s = short(e.value); return e.case + (s ? ' ' + s : ''); };
    const answerWhat = (job, e, heard, holeTo, at) => {
      const v = val(e);
      const cap = e.cap ? ` (${e.cap.used}/${e.cap.max})` : '';
      if (heard && e.mark === 'late') return `${code(v)}: not for ${job.name}`;
      if (e.mark === 'routed') return `${code(`${v} -> ${holeTo ? '???' : e.to.map((x) => targetIn(job, x, at)).join(' & ')}`)}${cap}`;
      if (e.mark === 'late') return `${code(v)}: late`;
      if (e.mark === 'dropped') return `${code(v)} again: dropped${holeTo || /same answer/.test(e.why || '') || e.note === 'the same answer again' ? ', an open hole asks once' : ''}`;
      return `${code(v)}: nothing takes it`;
    };
    const onRun = (job, fresh) => {
      for (const e of fresh) {
        if (e.kind === 'progress') {
          if (e.case !== 'waiting' || job.run.flow.steps[e.step].program !== 'ask') continue;
          if (HOLE_STEP.test(e.step)) holeAsks(job, e.step); else personAsked(job, e.step);
          continue;
        }
        if (e.kind === 'end') { jobEnded(job, e, fresh); continue; }
        if (e.kind !== 'answer') continue;
        if (HOLE_STEP.test(e.step)) {
          const h = job.holes.find((x) => x.step === e.step);
          if (e.case === 'timeout' && h) h.state = 'ran out';
          continue;
        }
        const holeTo = (e.to || []).map((x) => x.split('.')[0]).find((x) => HOLE_STEP.test(x));
        if (e.mark === 'routed' && holeTo) { const h = job.holes.find((x) => x.step === holeTo); if (h) h.queue.push(e.value); }
        const mem = job.bindings[e.step];
        const heard = e.note && /^heard: /.test(e.note) ? e.note.slice(7) : null;
        if (mem && e.case !== 'error') {
          if (!heard) mem.last = { case: e.case, value: e.value, job: job.name, step: e.step };
          job.heard.push({ member: mem, case: e.case, value: e.value, mark: e.mark, heard, t: w.t });
        }
        if (job.asking && job.asking.step === e.step) job.asking = null;
        post(job.room, mref(job, e.step) || `@${e.step}`, (at) => answerWhat(job, e, heard, holeTo, at));
        if (mem && !heard && e.case !== 'error' && e.note !== 'the same answer again') broadcast(mem, e.case, e.value, `${mem.name} answered ${job.name}`, job);
      }
    };

    // A summoned program is one process: what it answers reaches every run that borrows it. A run with `by head` keeps
    // an answer only when it is about its current head; a run without a key cannot tell, so it hears only its own sends.
    const broadcast = (mem, kase, value, src, fromJob) => {
      for (const j of borrowersOf(mem)) {
        if (j === fromJob) continue;
        const step = stepFor(j, mem);
        if (!j.run.flow.key) { j.heard.push({ member: mem, case: kase, value, mark: 'deaf', heard: src, t: w.t }); continue; }
        if (j.run.round.value == null) {
          post(j.room, mem, `${code(val({ case: kase, value }))}: not for ${j.name}`);
          j.heard.push({ member: mem, case: kase, value, mark: 'late', heard: src, t: w.t });
          continue;
        }
        j.run.outside.push({ at: j.run.t + 1, step, case: kase, value: { ...value }, note: `heard: ${src}`, late: true });
      }
    };

    // ── what a run asks: a hole, or a question from an ask step. Both are answered through the run's name. ──
    const holeCtx = (job) => ({
      name: job.name, room: job.room, bindings: job.bindings,
      steps: Object.fromEntries(Object.entries(job.run.flow.steps).filter(([n]) => !HOLE_STEP.test(n))),
    });
    const openAsk = (job) => {
      if (job.run.status !== 'running') return null;
      const h = job.holes.find((x) => x.state === 'asking');
      if (h) return { hole: h };
      return job.asking ? { question: job.asking } : null;
    };
    const holeHead = (h) => `waiting on you: ${code(`${h.answer} -> ???`)}${h.state === 'asking' ? `, ${ago(Math.max(0, h.deadline - w.t))} left` : ''}`;
    const askHead = (job) => {
      const a = openAsk(job);
      return !a ? '' : a.question ? `waiting on you: ${a.question.text}` : holeHead(a.hole);
    };
    const holeAsks = (job, step) => {
      const h = job.holes.find((x) => x.step === step);
      if (!h) return;
      h.value = h.queue.length ? h.queue.shift() : h.value;
      h.state = 'asking';
      h.deadline = w.t + h.ticks;
      const t = holeTargets(holeCtx(job), h.from, h.answer);
      h.options = t.options;
      h.far = t.far;
      job.askSeen = false;
      post(job.home, `[${job.name}]`, () => holeHead(h), { notice: true, ask: job.name });
    };
    const personAsked = (job, step) => {
      const st = job.run.steps[step];
      job.asking = { step, text: st.question || 'yes or no?' };
      job.askSeen = false;
      post(job.room, mref(job, step), `asks ${code(st.args.who || '@' + ME)}: ${job.asking.text}`);
      post(job.home, `[${job.name}]`, `waiting on you: ${job.asking.text}`, { notice: true, ask: job.name });
    };
    const newHole = (job, from, answer, within, flowWithAsk) => {
      const n = job.holes.length + 1;
      const step = 'h' + n;
      addStep(job.run, step, 'ask', { who: '@' + ME }, flowWithAsk);
      job.run.flow.steps[step].timeout = within;
      setRoute(job.run, from, answer, [{ to: step, input: 'question', map: { text: { text: `hole ${n}` } }, within }], `${answer} -> ??? within ${within}`);
      for (const a of ['yes', 'no', 'timeout']) setRoute(job.run, step, a, [{ end: 'stopped', map: null }], `${a} -> stopped`);
      const h = { n, step, from, answer, within, ticks: durTicks(within), state: 'armed', queue: [], value: null, options: null, far: [] };
      job.holes.push(h);
      return h;
    };
    const askFlow = () => Flow.check(`ask.question --who @${ME} as o { yes -> stopped, no -> stopped }`).flow;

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
        if (!r) return { error: `the engine does not take that pick: ${(synth.diagnostics || []).map((d) => d.message).join('; ')}` };
        let stepName;
        if (c.kind === 'line') stepName = c.step;
        else {
          const base = c.kind === 'reach' ? c.member.name : c.program;
          stepName = base;
          for (let k = 2; run.steps[stepName]; k++) stepName = `${base}-${k}`;
          const args = c.kind === 'reach' ? { ...(c.member.args || {}) } : Object.fromEntries((c.body.match(/--\w+ \S+/g) || []).map((x) => x.slice(2).split(' ')));
          addStep(run, stepName, c.program, args, synth.flow);
          added = { name: stepName, program: c.program, member: c.kind === 'reach' ? c.member : null, body: c.body };
          if (added.member) job.bindings[stepName] = c.member;
          else { job.owned.push(stepName); addMember(job.room, { name: stepName, kind: 'step', program: c.program, job: job.name }); }
        }
        send = { ...r.sends[0], to: stepName, within: null };
      }
      const v = send.end ? h.value : evalMap(send.map, h.value);
      const target = optTarget(opt, w.cwd);
      setRoute(run, h.from, h.answer, [send], `${h.answer} -> ${target}`);
      setRoute(run, h.step, 'yes', [send.end ? { end: send.end, map: lit(v).record || null } : { to: send.to, input: send.input, map: lit(v).record, within: null }], 'yes -> the pick');
      const newHoles = [];
      if (added) for (const a of answersOf(added.program)) newHoles.push(newHole(job, added.name, a, h.within, askFlow()));
      h.state = 'filled';
      h.filled = target;
      if (job.line && added) {
        const head = added.member ? '@' + added.member.name : `${added.body} as ${added.name}`;
        job.line.push({ text: `; ${head} { ` });
        newHoles.forEach((x, i) => { job.line.push({ text: `${i ? ', ' : ''}${x.answer} -> ` }); job.line.push({ hole: x.n }); });
        job.line.push({ text: ' }' });
      }
      const r = run.reply(h.step, 'yes', { as: '@' + ME });
      if (!r.ok) return { error: r.diagnostics[0].message };
      return { target };
    };

    const jobEnded = (job, e, fresh) => {
      job.ended = { kind: e.end, t: w.t };
      job.asking = null;
      for (const h of job.holes) if (h.state === 'asking' || h.state === 'armed') h.state = 'closed';
      const answered = new Set(fresh.filter((x) => x.kind === 'answer').map((x) => x.step));
      const snap = job.snap || { work: [], onWay: [] };
      const raw = (job.run.end && job.run.end.why) || '';
      const hm = /^h(\d+)\.timeout went to/.exec(raw);
      const word = e.end === 'done' ? 'done' : 'stopped';
      const why = job.byStop || word === 'done' || /^h\d+\./.test(raw) && !hm ? '' : hm ? `: nobody picked within ${job.holes[Number(hm[1]) - 1].within}` : raw ? `: ${code(raw.replace(' went to ', ' -> '))}` : '';
      post(job.room, null, `${job.name} ${word}${job.byStop ? ` by ${code('@' + ME)}` : why}`, { mine: job.byStop });
      for (const x of snap.work.filter((y) => !answered.has(y.step))) {
        const lane = callProgram(x.member, x.input, x.value, job.name, job.room);
        job.leftover.push({ member: x.member, input: x.input, value: x.value, state: 'working', lane });
        post(job.room, x.member, `still works on ${code(`${x.input} ${short(x.value)}`.trim())}: leftover`);
      }
      for (const x of snap.onWay) {
        job.leftover.push({ member: x.member, input: x.input, value: x.value, state: 'dropped' });
        post(job.room, x.member, `never got ${code(`${x.input} ${short(x.value)}`.trim())}: dropped`);
      }
      if (!job.byStop) post(job.home, `[${job.name}]`, `${word}${why}`, { notice: true });
    };

    // A send by hand: the program works on it in a lane of its own, and every run that borrows it hears the answer.
    const callProgram = (m, input, value, forJob, room) => {
      const c = Flow.check(`${m.program}.${input}${m.argText ? ' ' + m.argText : ''} as ${m.name}`);
      const run = Flow.run(clone(c.flow), {}, { name: m.name, seed: w.laneSeed++ });
      run.send(m.name, input, value, { by: '@' + ME });
      const lane = { member: m, run, input, value, for: forJob || null, room };
      lane.unsub = run.on((s, fresh) => onLane(lane, fresh));
      w.lanes.push(lane);
      return lane;
    };
    const onLane = (lane, fresh) => {
      for (const e of fresh) {
        if (e.kind !== 'answer') continue;
        const m = lane.member;
        m.last = { case: e.case, value: e.value, for: lane.for || 'you' };
        if (lane.for) {
          const j = w.jobs.get(lane.for);
          const l = j && j.leftover.find((x) => x.lane === lane);
          if (l) l.state = 'answered';
          post(lane.room, m, `${code(val(e))}: ${lane.for} ended, nothing takes it`);
        } else post(lane.room, m, code(val(e)));
        broadcast(m, e.case, e.value, `${m.name} answered ${lane.for || 'you'}`, null);
      }
    };

    // ── the clock: one tick is one minute, and every line takes one ──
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

    // ── records: what `tree`, `who`, `ps`, `log` and a run's question answer with. A table is only how they are drawn. ──
    const SCHEMA = {
      tree: ['NAME', 'KIND', 'BORROWS'], who: ['NAME', 'KIND', 'ROOM', 'STATE'], ps: ['NAME', 'KIND', 'STATE', 'FOR', 'SINCE'],
      detail: ['KEY', 'VALUE'], log: ['AGO', 'FROM', 'WHAT'], ask: ['PICK', 'TARGET', 'WHY'], count: ['COUNT'],
    };
    const openAskOf = (j) => openAsk(j);
    const runState = (j) => (j.run.status === 'running' ? (openAskOf(j) ? 'waiting' : 'running') : j.run.status);
    const stateOf = (m) => {
      if (m.kind === 'program') {
        const work = workOf(m);
        return !work.length ? 'idle' : work.every((x) => x.leftover) ? 'leftover' : 'working';
      }
      if (m.kind === 'step') {
        const j = w.jobs.get(m.job);
        const st = j && j.run.steps[m.name];
        return !j ? '-' : j.run.status !== 'running' ? j.run.status : st ? st.status : '-';
      }
      return '-';
    };
    const forOf = (m) => (m.kind === 'program' ? [...new Set(workOf(m).map((x) => x.for))].join(',') || '-' : '-');
    const refIn = (room, name, from) => (room === from ? '' : relRoom(room, from)) + '@' + name;

    // who: what a bare `@name` reaches from a room. Nearest first; a name hidden by a nearer one is not listed.
    const whoRecords = (from) => {
      const order = { step: 0, program: 1, agent: 2, person: 3 };
      const rows = [];
      const seen = new Set();
      for (let r = from; r; r = r.parent) {
        for (const m of [...r.members.values()].sort((a, b) => order[a.kind] - order[b.kind])) {
          if (seen.has(m.name)) continue;
          seen.add(m.name);
          rows.push({ NAME: '@' + m.name, KIND: m.kind, ROOM: pathOf(r), STATE: stateOf(m), _path: pathOf(r) + '@' + m.name });
        }
      }
      return { cols: SCHEMA.who, rows };
    };
    // ps: every program and every run, and who each one works for now.
    const psRecords = () => {
      const rows = [];
      for (const m of allProcs().filter((x) => x.kind === 'program')) rows.push({ NAME: relMember(m, w.cwd), KIND: 'program', STATE: stateOf(m), FOR: forOf(m), SINCE: ago(w.t - m.since), _path: pathOf(m.room) + '@' + m.name, _t: m.since });
      for (const j of w.jobs.values()) rows.push({ NAME: j.name, KIND: 'run', STATE: runState(j), FOR: '-', SINCE: ago(w.t - j.started), _path: pathOf(j.room), _t: j.started });
      rows.sort((a, b) => a._t - b._t);
      return { cols: SCHEMA.ps, rows, empty: `nothing runs yet · ${code('summon ci')}` };
    };
    const psTarget = (text) => {
      if (w.jobs.has(text)) return { job: w.jobs.get(text) };
      const res = resolve(text.includes('@') ? text : '@' + text, w.cwd);
      return res.member ? { member: res.member, res } : { error: NAME_RE.test(text) ? `no run ${code(text)}, and ${res.error}` : res.error, res };
    };
    const lineNow = (j) => (j.line ? j.line.map((x) => (x.hole ? (j.holes[x.hole - 1].state === 'filled' ? j.holes[x.hole - 1].filled : `??? within ${j.holes[x.hole - 1].within}`) : x.text)).join('') : j.typed).replace(/\s*&\s*$/, '').replace(/\s*\n\s*/g, ' ');
    const psDetail = (d) => {
      const rows = [];
      const kv = (k, v) => rows.push({ KEY: k, VALUE: v == null || v === '' ? '-' : String(v) });
      if (d.job) {
        const j = d.job;
        const st = j.run.state();
        kv('line', lineNow(j));
        kv('room', pathOf(j.room));
        kv('state', runState(j));
        kv('since', ago(w.t - j.started));
        if (j.run.flow.key) kv('head', (st.round && st.round.value) || '-');
        kv('owns', j.owned.map((s) => '@' + s).join(' '));
        kv('borrows', [...new Set(Object.values(j.bindings))].map((m) => relMember(m, w.cwd)).join(' '));
        if (st.caps.length) kv('caps', st.caps.map((c) => `${String(c.id).replace(/^.*\./, '')} ${c.used}/${c.max}`).join('  '));
        for (const x of j.heard.filter((y) => y.mark === 'late' || y.mark === 'deaf')) kv('heard', `${relMember(x.member, w.cwd)} ${val(x)}: not for ${j.name}`);
        if (openAskOf(j)) kv('asks', plain(askHead(j)).replace(/^waiting on you: /, ''));
        for (const l of j.leftover) kv('leftover', `${relMember(l.member, w.cwd)} ${l.input} ${short(l.value)} ${l.state}`.replace(/\s+/g, ' '));
      } else {
        const m = d.member;
        kv('kind', m.kind);
        if (m.kind === 'program') {
          kv('line', `summon ${m.program}${m.argText ? ' ' + m.argText : ''}${m.name !== m.program ? ' as ' + m.name : ''}`);
          kv('room', pathOf(m.room));
          kv('state', stateOf(m));
          kv('for', forOf(m));
          kv('since', ago(w.t - m.since));
          kv('borrowed-by', borrowersOf(m).map((j) => j.name).join(' '));
          kv('last', m.last ? `${m.last.case} ${Flow.fmt(m.last.value)} for ${m.last.job || m.last.for}` : '-');
        } else if (m.kind === 'step') {
          const j = w.jobs.get(m.job);
          const st = j.run.steps[m.name];
          kv('line', `${m.program}${Object.entries(st.args || {}).map(([k, v]) => ` --${k} ${v}`).join('')}`);
          kv('run', m.job);
          kv('room', pathOf(m.room));
          kv('state', stateOf(m));
          kv('last', st.case && st.case !== 'waiting' ? `${st.case} ${Flow.fmt(st.value || {})}` : '-');
        } else kv('rooms', [...m.rooms].map(pathOf).join(' '));
      }
      return { cols: SCHEMA.detail, rows, kv: true };
    };
    // tree: the rooms under a room, each with its members, and what each run borrows. It leaves you out: you are a
    // member of every room it shows.
    const treeRecords = (top) => {
      const order = { person: 0, agent: 1, program: 2, step: 3 };
      const rows = [];
      const walk = (room, depth) => {
        for (const m of [...room.members.values()].filter((x) => x !== me).sort((a, b) => order[a.kind] - order[b.kind])) {
          rows.push({ NAME: refIn(room, m.name, w.cwd), KIND: m.kind, BORROWS: '-', _label: '@' + m.name, _depth: depth, _path: pathOf(room) + '@' + m.name });
        }
        for (const ch of room.children) {
          const j = ch.kind === 'run' ? w.jobs.get(ch.job) : null;
          const b = j ? [...new Set(Object.values(j.bindings))].map((m) => relMember(m, w.cwd)).join(',') : '';
          rows.push({ NAME: relRoom(ch, w.cwd), KIND: ch.kind, BORROWS: b || '-', _label: ch.name, _depth: depth, _path: pathOf(ch) });
          walk(ch, depth + 1);
        }
      };
      walk(top, 0);
      return { cols: SCHEMA.tree, rows, tree: true, empty: `nothing here yet · ${code('summon ci')} · ${code('room notes')}` };
    };
    // log: a room's own events. Reading them clears the room's count.
    const logRecords = (room) => {
      const rows = room.log.slice(-30).map((e) => ({ AGO: ago(w.t - e.t), FROM: fromText(e, w.cwd) || '-', WHAT: plain(whatText(e, w.cwd)) }));
      room.unread = 0;
      for (const e of room.log) if (e.ask && w.jobs.get(e.ask)) w.jobs.get(e.ask).askSeen = true;
      return { cols: SCHEMA.log, rows, empty: 'nothing happened here yet' };
    };
    // what a run asks now: one record per answer you can give.
    const askRecords = (job) => {
      const a = openAskOf(job);
      if (!a) return { cols: SCHEMA.ask, rows: [], empty: `${job.name} asks nothing now · ${code('ps ' + job.name)}` };
      job.askSeen = true;
      if (a.question) {
        const rows = ['yes', 'no'].map((x) => {
          const r = job.run.flow.routes.find((y) => y.from === a.question.step && y.answer === x);
          return { PICK: `${job.name} ${x}`, TARGET: r ? r.sends.map((s) => s.end || targetIn(job, `${s.to}.${s.input}`, w.cwd)).join('&') : '-', WHY: '-' };
        });
        return { cols: SCHEMA.ask, rows };
      }
      const h = a.hole;
      const rows = h.options.map((o) => ({ PICK: `${job.name} ${o.n}`, TARGET: optTarget({ ...o, mapText: '' }, w.cwd), WHY: optWhy(o, job, h.answer) }));
      const note = h.far.length ? `not offered: ${h.far.map((m) => code(relMember(m, w.cwd))).join(' ')} · no bare name reaches ${h.far.length === 1 ? 'it' : 'them'} from ${job.name}` : null;
      return { cols: SCHEMA.ask, rows, note };
    };
    w.askBlock = (name) => { const j = w.jobs.get(name); return j && openAskOf(j) ? askRecords(j) : null; };

    // One record per line, one word per field, `-` for empty, a header in capitals. The last field may hold more words.
    const draw = (t) => {
      if (!t.rows.length) return { head: null, lines: [], empty: t.filtered ? 'no records' : t.empty || 'no records', note: null };
      const asTree = t.tree && !t.filtered;
      const cell = (r, c, i) => (i === 0 && asTree ? '  '.repeat(r._depth) + r._label : String(r[c]));
      const widths = t.cols.map((c, i) => Math.max(t.kv ? 0 : c.length, ...t.rows.map((r) => cell(r, c, i).length)));
      const pad = (s, i) => (i === t.cols.length - 1 ? s : s.padEnd(widths[i] + 2));
      // the cell that names the record reads first; a state keeps its word, and the drawing may color it
      const MAIN = new Set(['NAME', 'PICK', 'VALUE', 'FROM', 'COUNT']);
      const kind = (r, c) => (c === 'STATE' || (t.kv && c === 'VALUE' && r.KEY === 'state') ? 'st-' + String(r[c]) : MAIN.has(c) ? 'name' : '');
      return {
        head: t.kv ? null : t.cols.map((c, i) => pad(c, i)),
        lines: t.rows.map((r) => t.cols.map((c, i) => ({ s: pad(cell(r, c, i), i), k: kind(r, c) }))),
        // where the last field starts, so a long one wraps under itself
        hang: widths.slice(0, -1).reduce((n, x) => n + x + 2, 0),
        empty: null, note: t.note || null,
      };
    };
    w.draw = draw;

    // ── a line that only reads: a source, then filters after `|` ──
    const applyOp = (t, o) => {
      if (o.count) return { cols: SCHEMA.count, rows: [{ COUNT: String(t.rows.length) }] };
      const v = o.value.toLowerCase();
      const hit = (r) => {
        const xs = [String(r[o.field]), ...(o.field === 'NAME' ? [r._path, r._label] : [])].filter(Boolean).map((x) => x.toLowerCase());
        return o.op === '~' ? xs.some((x) => x.includes(v)) : o.op === '=' ? xs.includes(v) : !xs.includes(v);
      };
      return { ...t, rows: t.rows.filter(hit), filtered: true, note: null };
    };
    const readPipe = (text, off) => {
      off = off || 0;
      const spans = [];
      const parts = [];
      let s = 0;
      for (let i = 0; i <= text.length; i++) {
        if (i < text.length && text[i] !== '|') continue;
        parts.push({ from: s, text: text.slice(s, i) });
        if (i < text.length) spans.push({ from: off + i, to: off + i + 1, role: 'op' });
        s = i + 1;
      }
      const stages = parts.map((p) => tokens(p.text).map((t) => ({ text: t.text, from: off + p.from + t.from, to: off + p.from + t.to })));
      const fail = (msg, fix) => ({ ok: false, kind: 'read', spans, error: [msg], fix: fix || null });
      const src = stages[0];
      if (!src.length) return fail(`a line that reads starts with ${code('tree')}, ${code('who')}, ${code('ps')} or ${code('log')}`);
      const word = src[0].text;
      const job = w.jobs.get(word);
      spans.push(span(src[0], job ? 'job' : 'verb'));
      for (const t of src.slice(2)) spans.push(span(t, 'unknown', { err: 'error' }));
      const arg = src[1];
      let schema;
      let get;
      if (word === 'tree' || word === 'who' || word === 'log') {
        if (src.length > 2) return fail(`${code(word)} takes one room: ${code(`${word} land-7`)}`);
        let room = null;
        if (arg) {
          // a run's name stands for its room, from anywhere, the way `stop t7` and `ps t7` take it
          const byRun = word === 'log' && w.jobs.get(arg.text);
          const r = byRun && roomAt(arg.text, w.cwd).error ? { room: byRun.room } : roomAt(arg.text, w.cwd);
          spans.push(span(arg, r.error ? 'unknown' : byRun ? 'job' : 'room', { err: r.error ? 'error' : null }));
          if (r.error) { const x = roomMiss(r, word); return fail(x.msg, x.fix); }
          room = r.room;
        }
        schema = SCHEMA[word];
        get = () => (word === 'tree' ? treeRecords : word === 'who' ? whoRecords : logRecords)(room || w.cwd);
      } else if (word === 'ps') {
        if (src.length > 2) return fail(`${code('ps')} takes one name: ${code('ps t7')}`);
        if (arg) {
          const d = psTarget(arg.text);
          spans.push(...(d.job ? [span(arg, 'job')] : nameSpans(arg, d.res)));
          if (d.error) return fail(d.error);
          schema = SCHEMA.detail;
          get = () => psDetail(d);
        } else { schema = SCHEMA.ps; get = psRecords; }
      } else if (job) {
        schema = SCHEMA.ask;
        get = () => askRecords(job);
      } else return fail(`${code(word)} does not give records. These do: ${code('tree')} ${code('who')} ${code('ps')} ${code('log')}`);
      const ops = [];
      for (const st of stages.slice(1)) {
        if (!st.length) return fail(`a filter goes after ${code('|')}: ${code('where STATE=working')} or ${code('count')}`);
        const f = st[0].text;
        if (f === 'count') {
          spans.push(span(st[0], 'verb'));
          for (const t of st.slice(1)) spans.push(span(t, 'unknown', { err: 'error' }));
          if (st.length > 1) return fail(`${code('count')} takes nothing after it`);
          ops.push({ count: true });
          schema = SCHEMA.count;
          continue;
        }
        if (f !== 'where') {
          spans.push(span(st[0], 'unknown', { err: 'error' }));
          return fail(`${code(f)} is not a filter. After ${code('|')}: ${code('where STATE=working')} or ${code('count')}`);
        }
        spans.push(span(st[0], 'verb'));
        const m = /^([A-Za-z-]+)(!=|=|~)(.+)$/.exec(st.slice(1).map((t) => t.text).join(''));
        if (!m) return fail(`${code('where')} takes a field and a value: ${code(`where ${schema[1] || schema[0]}=x`)}`);
        const field = m[1].toUpperCase();
        for (const t of st.slice(1)) spans.push(span(t, schema.includes(field) ? 'value' : 'unknown', { err: schema.includes(field) ? null : 'error' }));
        if (!schema.includes(field)) return fail(`no field ${code(m[1])} there. Its fields: ${schema.map(code).join(' ')}`);
        ops.push({ field, op: m[2], value: m[3] });
      }
      const table = () => { let t = get(); for (const o of ops) t = applyOp(t, o); return t; };
      const run = () => {
        const t = table();
        emit({ kind: 'table', table: t, label: text.trim() });
        w.said.push(t.rows.length ? `${text.trim()}: ${t.rows.length} ${t.rows.length === 1 ? 'record' : 'records'}` : plain(t.filtered ? 'no records' : t.empty || 'no records'));
      };
      return { ok: true, kind: 'read', spans, hint: null, table, run };
    };
    w.table = (text) => { const a = readPipe(text); return a.ok ? a.table() : { error: a.error[0] }; };

    // ── reading a line: colors, the dim line, and what Enter would do ──
    const bad = (spans, msg, fix) => ({ ok: false, spans, error: [].concat(msg), fix: fix || null });
    const good = (spans, o) => ({ ok: true, spans, hint: null, ...o });
    const rest = (toks, k, spans) => { for (const t of toks.slice(k)) spans.push(span(t, 'unknown', { err: 'error' })); };
    const refSpans = (t, res) => {
      const at = t.text.lastIndexOf('@');
      const o = [];
      if (at > 0) o.push({ from: t.from, to: t.from + at, role: 'room' });
      o.push({ from: t.from + at, to: t.to, role: res && res.member ? KIND_ROLE[res.member.kind] : 'unknown', err: res && res.member ? null : 'error' });
      return o;
    };
    const nameArg = (t) => (t.text.includes('@') ? t.text : '@' + t.text);
    function nameSpans(t, res) { return t.text.includes('@') ? refSpans(t, res) : [span(t, res && res.member ? KIND_ROLE[res.member.kind] : 'unknown', { err: res && res.member ? null : 'error' })]; }
    // What an invite opens and what stays closed (ruling 4).
    const inviteOffer = (p, room) => {
      const has = p ? p.rooms : new Set();
      const adds = chainOf(room).filter((r) => !has.has(r)).reverse();
      const closed = allRooms().filter((r) => !has.has(r) && !adds.includes(r)).map(pathOf);
      return { adds, closed, closedText: closed.length ? closed.slice(0, 3).map(code).join(' ') + (closed.length > 3 ? ` and ${closed.length - 3} more` : '') : 'nothing' };
    };

    const readSummon = (text, toks, spans) => {
      const p = toks[1];
      if (!p) return bad(spans, `${code('summon')} takes a program: ${code('summon ci')}`, 'summon ci');
      const d = Flow.describe(p.text);
      const progs = Flow.programs().filter((x) => !x.script && x.host !== 'person' && x.host !== 'acp').map((x) => x.name);
      if (!d || d.script || d.host === 'person') {
        spans.push(span(p, 'unknown', { err: 'error' }));
        rest(toks, 2, spans);
        if (d && d.script) return bad(spans, `${code(p.text)} is a saved line. It runs by its name: ${code(`${p.text} --ticket 7 as t7`)}`, `${p.text} --ticket 7 as t7`);
        return bad(spans, `no program ${code(p.text)}. Programs: ${progs.map(code).join(' ')}`);
      }
      spans.push(span(p, 'program'));
      // `in` first, so a name after a flag is looked up from the room the program starts in
      let target = w.cwd;
      const inAt = toks.findIndex((t, i) => i > 1 && t.text === 'in');
      if (inAt > 0 && toks[inAt + 1]) { const r = roomAt(toks[inAt + 1].text, w.cwd); if (r.room) target = r.room; }
      const args = {};
      const argParts = [];
      const lands = [];
      let name = d.name;
      const errs = [];
      for (let k = 2; k < toks.length; k++) {
        const t = toks[k];
        if (/^--/.test(t.text)) {
          const f = t.text.slice(2);
          const ty = d.args[f];
          const v = toks[k + 1];
          spans.push(span(t, ty ? 'flag' : 'unknown', { err: ty ? null : 'error' }));
          if (!ty) { errs.push([`${d.name} has no flag ${code('--' + f)}. Its flags: ${Object.keys(d.args).map((x) => code('--' + x)).join(' ') || 'none'}`]); continue; }
          if (!v) { errs.push([`${code('--' + f)} takes a value: ${code(`--${f} ${ty === 'person' ? '@scout' : '7'}`)}`]); continue; }
          k++;
          if (ty === 'person') {
            const res = resolve(v.text.includes('@') ? v.text : '@' + v.text, target);
            spans.push(...nameSpans(v, res));
            if (res.error) errs.push([res.error]);
            else {
              if (res.member.kind !== 'person' && res.member.kind !== 'agent') errs.push([`${code('--' + f)} takes a person or an agent, and ${code(v.text)} is a ${res.member.kind}.`]);
              lands.push({ ref: v.text, res });
            }
            args[f] = '@' + v.text.slice(v.text.lastIndexOf('@') + 1);
          } else {
            spans.push(span(v, 'value'));
            args[f] = /^\d+$/.test(v.text) ? Number(v.text) : v.text.replace(/^"|"$/g, '');
          }
          argParts.push(`--${f} ${args[f]}`);
        } else if (t.text === 'as') {
          spans.push(span(t, 'keyword'));
          const n = toks[k + 1];
          if (!n) { errs.push([`${code('as')} takes a new name: ${code('as ci-2')}`]); continue; }
          k++;
          const okName = NAME_RE.test(n.text);
          spans.push(span(n, okName ? 'new-name' : 'unknown', { err: okName ? null : 'error' }));
          if (!okName) errs.push(['a name is lower case letters, digits and dashes.']);
          name = n.text;
        } else if (t.text === 'in') {
          spans.push(span(t, 'keyword'));
          const n = toks[k + 1];
          if (!n) { errs.push([`${code('in')} takes a room: ${code('in land-7')}`]); continue; }
          k++;
          const r = roomAt(n.text, w.cwd);
          spans.push(span(n, r.error ? 'unknown' : 'room', { err: r.error ? 'error' : null }));
          if (r.error) errs.push([r.error + (r.other ? `. It is at ${code(r.other)}` : '.')]);
        } else { spans.push(span(t, 'unknown', { err: 'error' })); errs.push([`${code(t.text)} does not go there. The form: ${code('summon <program> [--flag value] [as name] [in room]')}`]); }
      }
      for (const f of (d.published.args.required || [])) if (!(f in args)) errs.push([`${d.name} needs ${code('--' + f)}: ${code(`${text.trim()} --${f} ${d.args[f] === 'person' ? '@scout' : '7'}`)}`, `${text.trim()} --${f} ${d.args[f] === 'person' ? '@scout' : '7'}`]);
      if (target.members.get(name)) errs.push([`${code('@' + name)} is already ${target === w.cwd ? 'here' : 'there'}. Name this one: ${code(`${text.trim()} as ${name}-2`)}`, `${text.trim()} as ${name}-2`]);
      if (errs.length) return bad(spans, errs[0][0], errs[0][1]);
      return good(spans, {
        hint: landHint(lands),
        run: () => {
          const m = addMember(target, { name, kind: 'program', program: d.name, version: d.version, args, argText: argParts.join(' ') });
          out(`summoned ${code(relMember(m, w.cwd))}`);
        },
      });
    };

    const readVerb = (text, toks) => {
      const v = toks[0].text;
      const spans = [span(toks[0], 'verb')];
      const a = toks[1];
      switch (v) {
        case 'cd': {
          if (toks.length > 2) { rest(toks, 2, spans); return bad(spans, `${code('cd')} takes one path: ${code('cd land-7')}`); }
          const r = a ? roomAt(a.text, w.cwd) : { room: w.root };
          if (a) spans.push(span(a, r.error ? 'unknown' : 'room', { err: r.error ? 'error' : null }));
          if (r.error) { const x = roomMiss(r, 'cd'); return bad(spans, x.msg, x.fix); }
          // the prompt is the answer; a screen reader hears the same thing in words
          return good(spans, { run: () => { w.cwd = r.room; w.said.push(`in ${pathOf(r.room)}`); } });
        }
        case 'room': {
          if (!a || toks.length > 2) { rest(toks, 1, spans); return bad(spans, `${code('room')} takes one new name: ${code('room notes')}`, 'room notes'); }
          const okName = NAME_RE.test(a.text);
          const taken = okName && w.cwd.children.find((c) => c.name === a.text);
          spans.push(span(a, okName && !taken ? 'new-name' : 'unknown', { err: okName && !taken ? null : 'error' }));
          if (!okName) return bad(spans, `a room's name is lower case letters, digits and dashes: ${code('room notes')}`, 'room notes');
          if (taken) return bad(spans, `${code(a.text)} is already a room here. To go there: ${code('cd ' + a.text)}`, 'cd ' + a.text);
          return good(spans, { run: () => { const r = mkRoom(a.text, w.cwd); enter(me, r); out(`made ${code(a.text)}`); } });
        }
        case 'summon': return readSummon(text, toks, spans);
        case 'dismiss': {
          if (!a || toks.length > 2) { rest(toks, 2, spans); return bad(spans, `${code('dismiss')} takes one name: ${code('dismiss ci')}`); }
          const ref = nameArg(a);
          const res = resolve(ref, w.cwd);
          spans.push(...nameSpans(a, res));
          if (res.error) return bad(spans, res.error);
          const m = res.member;
          const nm = a.text.replace(/^.*@/, '');
          if (m.kind === 'step') return bad(spans, `${nm} is a step of ${m.job}. To end the run: ${code('stop ' + m.job)}`, 'stop ' + m.job);
          if (m.kind !== 'program') return bad(spans, `${nm} is ${m.kind === 'person' ? 'a person' : 'an agent'}. Only a summoned program is dismissed.`);
          const by = borrowersOf(m);
          if (by.length) return bad(spans, `${nm} stays: ${by.map((j) => j.name).join(' and ')} ${by.length === 1 ? 'borrows' : 'borrow'} it. Stop ${by[0].name} first: ${code('stop ' + by[0].name)}`, 'stop ' + by[0].name);
          return good(spans, {
            hint: landHint([{ ref, res }]),
            run: () => {
              const shown = relMember(m, w.cwd);
              for (const l of w.lanes) if (l.member === m && l.run.status === 'running') l.run.stop('it was dismissed');
              for (const j of w.jobs.values()) for (const l of j.leftover) if (l.member === m && l.state === 'working') l.state = 'dropped';
              m.room.members.delete(m.name);
              out(`dismissed ${code(shown)}`);
            },
          });
        }
        case 'invite': {
          if (!a || toks.length > 2) { rest(toks, 2, spans); return bad(spans, `${code('invite')} takes one name: ${code('invite sam')}`); }
          const ref = nameArg(a);
          const nm = ref.slice(ref.lastIndexOf('@') + 1);
          const res = /^@/.test(ref) ? resolve(ref, w.cwd) : { error: `${code('invite')} takes a bare name: ${code('invite ' + nm)}` };
          if (!/^@/.test(ref)) { spans.push(span(a, 'unknown', { err: 'error' })); return bad(spans, res.error, 'invite ' + nm); }
          const p = res.member || null;
          if (p && !p.rooms) { spans.push(...nameSpans(a, { member: null })); return bad(spans, `${nm} is a ${p.kind}, and it lives in one room. To start one here: ${code('summon ' + (p.program || nm))}`); }
          if (!p && !NAME_RE.test(nm)) { spans.push(span(a, 'unknown', { err: 'error' })); return bad(spans, 'a name is lower case letters, digits and dashes.'); }
          const namesake = !p && allProcs().find((x) => x.name === nm);
          if (namesake) { spans.push(span(a, 'unknown', { err: 'error' })); return bad(spans, `${nm} is a ${namesake.kind} in ${code(pathOf(namesake.room))}. A person takes a name nothing else has.`); }
          spans.push(p ? nameSpans(a, res)[0] : span(a, 'new-name'));
          if (p && p.rooms.has(w.cwd)) return bad(spans, `${nm} is already a member here.`);
          const offer = inviteOffer(p, w.cwd);
          const also = offer.adds.slice(1);
          return good(spans, {
            hint: `${code(`@${nm} -> ${p ? landWord(res.room) : 'nothing'}`)} · ${p ? '' : 'new to the project · '}${also.length ? `will also see ${also.map((r) => code(pathOf(r))).join(' ')} · ` : ''}stays closed: ${offer.closedText}`,
            run: () => {
              const q = p || mkPerson(nm, 'person');
              const added = enter(q, w.cwd);
              out(`invited ${nm} to ${added.map((r) => code(pathOf(r))).join(' and ')}`);
            },
          });
        }
        case 'stop': {
          if (!a || toks.length > 2) { rest(toks, 2, spans); return bad(spans, `${code('stop')} takes a run or a pane: ${code('stop t7')}, ${code('stop 1')}`); }
          if (/^\d+$/.test(a.text)) {
            const pane = w.panes.find((x) => x.n === Number(a.text));
            spans.push(span(a, pane ? 'value' : 'unknown', { err: pane ? null : 'error' }));
            if (!pane) return bad(spans, `no pane ${a.text}.${w.panes.length ? ` Panes: ${w.panes.map((x) => x.n).join(' ')}` : ` To open one: ${code('watch tree')}`}`, w.panes.length ? null : 'watch tree');
            return good(spans, { run: () => { w.panes = w.panes.filter((x) => x !== pane); out(`closed pane ${pane.n}`); } });
          }
          const j = w.jobs.get(a.text);
          spans.push(span(a, j ? 'job' : 'unknown', { err: j ? null : 'error' }));
          if (!j) return bad(spans, `no run ${code(a.text)}.${w.jobs.size ? ` Runs: ${[...w.jobs.keys()].map(code).join(' ')}` : ''}`);
          if (j.run.status !== 'running') return bad(spans, `${j.name} already ended: ${j.run.status}.`);
          return good(spans, { run: () => { const at = mark(); j.byStop = true; j.snap = borrowedWork(j); j.run.stop(`stopped by @${ME}`); outAt(at, `stopped ${j.name}`); } });
        }
        case 'watch': {
          const at = text.indexOf('watch') + 5;
          const inner = text.slice(at);
          if (!inner.trim()) return bad(spans, `${code('watch')} takes a line that only reads: ${code('watch who')}`, 'watch who');
          const r = readPipe(inner, at);
          spans.push(...r.spans);
          if (!r.ok) return bad(spans, r.error, r.fix);
          const line = inner.trim().replace(/\s+/g, ' ');
          const same = w.panes.find((x) => x.text === line);
          if (same) return bad(spans, `pane ${same.n} already watches that.`);
          if (w.panes.length >= MAX_PANES) return bad(spans, `no space for a pane more. Close one first: ${code('stop ' + w.panes[0].n)}`, 'stop ' + w.panes[0].n);
          return good(spans, {
            run: () => {
              let n = 1;
              while (w.panes.some((x) => x.n === n)) n++;
              w.panes.push({ n, text: line });
              w.panes.sort((x, y) => x.n - y.n);
              out(`opened pane ${n}`);
            },
          });
        }
        case 'help': return good(spans, { run: () => { emit({ kind: 'help' }); w.said.push('help is printed'); } });
        case 'clear': return good(spans, { run: () => emit({ kind: 'clear' }) });
        case 'sleep': {
          const n = a && durTicks(a.text);
          if (a) spans.push(span(a, n ? 'value' : 'unknown', { err: n ? null : 'error' }));
          if (!n || toks.length > 2) return bad(spans, `${code('sleep')} takes a time: ${code('sleep 10m')}`, 'sleep 10m');
          return good(spans, { ticks: n, hint: `lets ${ago(n)} pass`, run: () => {} });
        }
        case 'cat': {
          if (!a || a.text !== 'land') { if (a) spans.push(span(a, 'unknown', { err: 'error' })); return bad(spans, `one line is saved: ${code('cat land')}`, 'cat land'); }
          spans.push(span(a, 'program'));
          return good(spans, { run: () => emit({ kind: 'code', text: LAND }) });
        }
        case 'repeat': {
          // not a word of the shell: a way to make a program send its last answer twice, for the awkward case
          if (!a) return bad(spans, `${code('repeat')} takes a program: ${code('repeat ci')}`);
          const ref = nameArg(a);
          const res = resolve(ref, w.cwd);
          spans.push(...nameSpans(a, res));
          if (res.error) return bad(spans, res.error);
          const m = res.member;
          if (m.kind !== 'program' || !m.last) return bad(spans, `${a.text} has no answer to send again yet.`);
          const j = m.last.job && w.jobs.get(m.last.job);
          return good(spans, {
            hint: landHint([{ ref, res }]),
            run: () => {
              out(`${code(relMember(m, w.cwd))} sends ${code(val(m.last))} again`);
              if (j && j.run.status === 'running') j.run.outside.push({ at: j.run.t + 1, step: m.last.step, case: m.last.case, value: { ...m.last.value }, note: 'the same answer again' });
              broadcast(m, m.last.case, m.last.value, `${m.name} answered again`, j || null);
            },
          });
        }
        default: return bad(spans, `${code(v)} is not a word here. ${code('help')} lists the words`, 'help');
      }
    };

    // A line that starts with a member: the rest is sent to it (the fabsh rule). `at` is the room it is said in.
    const readSend = (text, toks, at, off) => {
      const h = toks[0];
      const res = resolve(h.text, at);
      const spans = refSpans(h, res);
      const words = text.slice(h.to - (off || 0)).trim();
      for (const t of toks.slice(1)) spans.push(span(t, 'text'));
      if (res.error) return bad(spans, res.error);
      const m = res.member;
      const land = landHint([{ ref: h.text, res }]);
      const shown = () => relMember(m, w.cwd);
      if (m.kind === 'person' || m.kind === 'agent') {
        if (m === me) return bad(spans, `${code('@' + ME)} is you.`);
        if (!words) return bad(spans, `say something after the name: ${code(`${h.text} can you look?`)}`);
        const inside = m.rooms.has(at);
        const offer = inviteOffer(m, at);
        const inviteLine = at === w.cwd ? `invite ${m.name}` : null;
        return good(spans, {
          hint: inside ? land : `${land} · outside ${at === w.cwd ? 'this room' : code(pathOf(at))}${inviteLine ? ` · ${code(inviteLine)}` : ''}`,
          run: () => {
            post(at, me, `${code('@' + m.name)} ${words}`, { mine: true });
            if (inside) { out(`sent to ${code('@' + m.name)}${at === w.cwd ? '' : ` in ${code(pathOf(at))}`}`); return; }
            out(`sent, but ${m.name} is outside ${at === w.cwd ? 'this room' : code(pathOf(at))} and cannot read it.${inviteLine ? ` Invite them: ${code(inviteLine)}` : ` Invite them from there: ${code('cd ' + pathOf(at))}`}`);
            out(`${m.name} would see ${offer.adds.map((r) => code(pathOf(r))).join(' and ')}. Stays closed: ${offer.closedText}`);
            w.fix = inviteLine || 'cd ' + pathOf(at);
          },
        });
      }
      const second = toks[1];
      const job = m.kind === 'step' ? w.jobs.get(m.job) : null;
      const prog = m.program;
      const nm = m.name;
      if (job && prog === 'ask' && second && (second.text === 'yes' || second.text === 'no')) return bad(spans, `a run's question is answered through the run: ${code(`${job.name} ${second.text}`)}`, `${job.name} ${second.text}`);
      const ins = inputsOf(prog);
      if (!second || !ins.includes(second.text)) {
        if (second) spans[spans.length - (toks.length - 1)] = span(second, 'unknown', { err: 'error' });
        const psLine = /^@/.test(h.text) ? `ps ${nm}` : `ps ${h.text}`;
        return bad(spans, `${second ? `${code(second.text)} is not an input of ${nm}. ` : ''}${nm} takes ${ins.map(code).join(' ')}. To read ${nm}: ${code(psLine)}`, psLine);
      }
      spans[spans.length - (toks.length - 1)] = span(second, 'input');
      const schema = desc(prog).published.inputs[second.text].schema;
      const value = {};
      const errs = [];
      for (let k = 2; k < toks.length; k++) {
        const t = toks[k];
        const si = spans.length - (toks.length - k);
        if (!/^--/.test(t.text)) { spans[si] = span(t, 'unknown', { err: 'error' }); errs.push(`a field goes like ${code('--head 3fa9c1e')}, and ${code(t.text)} is not one.`); continue; }
        const f = t.text.slice(2);
        const prop = schema.properties[f];
        spans[si] = span(t, prop ? 'flag' : 'unknown', { err: prop ? null : 'error' });
        const v = toks[k + 1];
        if (!prop) { errs.push(`${code(second.text)} has no field ${code('--' + f)}. Its fields: ${Object.keys(schema.properties).map((x) => code('--' + x)).join(' ')}`); continue; }
        if (!v) { errs.push(`${code('--' + f)} takes a value.`); continue; }
        k++;
        spans[si + 1] = span(v, 'value');
        const raw = v.text.replace(/^"|"$/g, '');
        value[f] = prop.type === 'array' ? [raw] : prop.type === 'integer' ? Number(raw) : raw;
      }
      for (const f of schema.required || []) if (!(f in value) && !(job && schema.properties[f].format)) errs.push(`${code(second.text)} needs ${code('--' + f)}: ${code(`${text.trim()} --${f} 3fa9c1e`)}`);
      if (job && job.run.status !== 'running') errs.push(`${job.name} already ended, and its steps take nothing more.`);
      if (errs.length) return bad(spans, errs[0]);
      return good(spans, {
        hint: land,
        run: () => {
          if (job) { const r = job.run.send(m.name, second.text, value, { by: '@' + ME }); if (!r.ok) { out(r.diagnostics[0].message, 'bad'); return; } } else callProgram(m, second.text, value, null, at);
          out(`sent ${code(second.text)} to ${code(shown())}`);
        },
      });
    };

    // A line that starts with a room path: the rest is said there (the fabsh rule).
    const readPost = (text, toks) => {
      const h = toks[0];
      const r = roomAt(h.text, w.cwd);
      const spans = [span(h, r.error ? 'unknown' : 'room', { err: r.error ? 'error' : null })];
      for (const t of toks.slice(1)) spans.push(span(t, 'text'));
      if (r.error) return bad(spans, r.error + (r.other ? `. It is at ${code(r.other)}` : '.'));
      const words = text.slice(h.to).trim();
      if (!words) return bad(spans, `a path alone says nothing. To go there: ${code('cd ' + h.text)}`, 'cd ' + h.text);
      if (REF_RE.test(toks[1].text)) {
        const inner = readSend(text.slice(toks[1].from), toks.slice(1), r.room, toks[1].from);
        return { ...inner, spans: [spans[0], ...inner.spans] };
      }
      return good(spans, { run: () => { post(r.room, me, words, { mine: true }); out(`posted to ${code(h.text)}`); } });
    };

    // A line that starts with a run's name: bare, it prints what the run asks; with a word, it answers.
    const readAnswer = (text, toks) => {
      const j = w.jobs.get(toks[0].text);
      const spans = [span(toks[0], 'job'), span(toks[1], 'value')];
      rest(toks, 2, spans);
      const a = openAskOf(j);
      const pick = toks[1].text;
      if (toks.length > 2) return bad(spans, `one answer at a time: ${code(`${j.name} ${pick}`)}`, `${j.name} ${pick}`);
      if (j.run.status !== 'running') return bad(spans, `${j.name} already ended: ${j.run.status}.`);
      if (!a) return bad(spans, `${j.name} asks nothing now. To read it: ${code('ps ' + j.name)}`, 'ps ' + j.name);
      if (a.question) {
        if (pick !== 'yes' && pick !== 'no') return bad(spans, `${j.name} asks: ${a.question.text} Answer ${code(j.name + ' yes')} or ${code(j.name + ' no')}`, j.name + ' yes');
        const to = askRecords(j).rows.find((x) => x.PICK === `${j.name} ${pick}`);
        return good(spans, { hint: code(`${pick} -> ${to ? to.TARGET : '-'}`), run: () => { const at = mark(); const r = j.run.reply(a.question.step, pick, { as: '@' + ME }); if (!r.ok) { out(r.diagnostics[0].message, 'bad'); return; } j.asking = null; outAt(at, `answered ${j.name}: ${pick}`); } });
      }
      const h = a.hole;
      const opt = /^\d+$/.test(pick) ? h.options[Number(pick) - 1] : null;
      if (!opt) return bad(spans, `${j.name} has options 1 to ${h.options.length}: ${code(j.name + ' 1')}. To see them: ${code(j.name)}`, j.name);
      const target = optTarget({ ...opt, mapText: '' }, w.cwd);
      return good(spans, {
        hint: code(`${h.answer} -> ${target}`),
        run: () => {
          const at = mark();
          const r = applyPick(j, h, opt);
          if (r.error) { out(r.error, 'bad'); return; }
          outAt(at, `picked ${code(target)} for ${code(h.answer)}`);
        },
      });
    };

    // A plain line is a program line: it starts a run, and the run makes its own room under here.
    const runRoomToBe = (name) => ({ name, parent: w.cwd, members: new Map(), children: [], kind: 'run', virtual: true });
    const readFlow = (text) => {
      const first = text.trim().split(/\s+/)[0];
      const P = prepFlow(text, runRoomToBe(`j${w.jobSeq + 1}`));
      const K = checkPrepped(P);
      const c = K.c;
      const spans = K.spans;
      const errors = K.diags.filter((d) => d.severity === 'error');
      if (errors.length || !c.flow) {
        if (!Flow.describe(first.split('.')[0]) && !/^[@#]/.test(first)) return bad(spans.length ? [{ from: text.indexOf(first), to: text.indexOf(first) + first.length, role: 'unknown', err: 'error' }, ...spans.filter((x) => x.from >= text.indexOf(first) + first.length)] : spans, `${code(first)} is not a word here. ${code('help')} lists the words`, 'help');
        // this file's own reading of names and holes speaks before the engine's reading of the rewritten text
        const d = errors.find((x) => P.diags.includes(x)) || errors[0] || { message: 'this line does not run.' };
        const fixed = d.fix ? (text.slice(0, d.fix.from) + d.fix.text + text.slice(d.fix.to)).trim() : null;
        const msg = String(d.message).replace(/[.:]\s*$/, '');
        return bad(spans, fixed ? `${msg}: ${code(fixed)}` : msg + (d.hint ? `. ${String(d.hint).replace(/^./, (ch) => ch.toUpperCase())}` : '.'), fixed);
      }
      const flow = c.flow;
      const head = Object.values(flow.steps)[0];
      // a saved line, run by name: its names are looked up now, from the room the run makes
      if (flow.lone && isScript(head.program)) {
        const name = flow.name || head.program;
        if (w.jobs.has(name) || w.cwd.children.some((r) => r.name === name)) {
          const other = /\bas\s+\S+/.test(text) ? text.trim().replace(/\bas\s+\S+/, `as ${name}-2`) : `${text.trim()} as ${name}-2`;
          return bad(spans, `${code(name)} is taken. Name this run another way: ${code(other)}`, other);
        }
        const S = prepFlow(LAND, runRoomToBe(name));
        const SK = checkPrepped(S);
        const sErr = SK.diags.filter((d) => d.severity === 'error');
        if (sErr.length || !SK.c.flow) {
          const d = sErr[0] || { message: 'it does not check.' };
          const missing = d.miss && d.miss.name && !(d.miss.far || []).length ? `summon ${d.miss.name}` : null;
          return { ...bad(spans, `${head.program} needs ${d.miss ? code('@' + d.miss.name) : 'more'}: ${d.message}${missing ? ` Start one: ${code(missing)}` : ''}`, missing), hintLands: S.lands };
        }
        const args = Object.fromEntries(Object.entries(head.args).map(([k, x]) => [k, x.value]));
        const bindings = Object.fromEntries([...S.names].map(([n, e]) => [n, e.member]));
        const owned = Object.keys(SK.c.flow.steps).filter((s) => !bindings[s]);
        return good(spans, {
          hint: landHint(S.lands),
          run: () => {
            const r = startJob({ name, home: w.cwd, flow: SK.c.flow, args, seed: w.seed, typed: text.trim(), bindings, owned });
            if (r.error) { out(r.error, 'bad'); return; }
            out(`${code(`[${name}]`)} started`);
          },
        });
      }
      const name = `j${w.jobSeq + 1}`;
      const bindings = Object.fromEntries([...P.names].map(([n, e]) => [n, e.member]));
      const owned = Object.keys(flow.steps).filter((s) => !bindings[s] && !HOLE_STEP.test(s));
      return good(spans, {
        hint: landHint(P.lands),
        run: () => {
          const segs = [];
          let s = 0;
          for (const hh of P.holes) { segs.push({ text: text.slice(s, hh.from) }); segs.push({ hole: hh.n }); s = hh.end; }
          segs.push({ text: text.slice(s) });
          const r = startJob({ name, home: w.cwd, flow, args: {}, seed: w.jSeed, typed: text.trim(), bindings, owned, holes: P.holes, line: segs });
          if (r.error) { out(r.error, 'bad'); return; }
          w.jobSeq++;
          out(`${code(`[${name}]`)} started`);
        },
      });
    };

    const VERBS = new Set(['cd', 'room', 'summon', 'dismiss', 'invite', 'stop', 'watch', 'help', 'clear', 'sleep', 'cat', 'repeat']);
    const SOURCES = new Set(['tree', 'who', 'ps', 'log']);
    w.read = (text) => {
      if (!text.trim()) return { kind: 'empty', ok: true, spans: [], hint: null, run: () => {} };
      const toks = tokens(text);
      const first = toks[0].text;
      const braces = text.includes('{');
      if (first.includes('@') && REF_RE.test(first) && !braces) return readSend(text, toks, w.cwd, 0);
      if (first.startsWith('#') && ROOM_RE.test(first) && !braces) return readPost(text, toks);
      if (SOURCES.has(first) && !braces) return readPipe(text, 0);
      if (VERBS.has(first) && !braces) return readVerb(text, toks);
      if (w.jobs.has(first) && !braces) return toks.length === 1 || toks[1].text.startsWith('|') ? readPipe(text, 0) : readAnswer(text, toks);
      if (!braces && !Flow.describe(first) && ROOM_RE.test(first)) {
        // the fabsh rule: only a leading `#room` or `@name` makes a message, so a relative path gets the line that works
        const r = roomAt(first, w.cwd);
        if (r.room && r.room !== w.cwd) {
          const said = text.slice(toks[0].to).trim();
          const line = said ? `${pathOf(r.room)} ${said}` : `cd ${first}`;
          return bad([span(toks[0], 'room', { err: 'error' })], said ? `a line to a room starts with ${code('#')}: ${code(line)}` : `${code(first)} is a room. To go there: ${code(line)}`, line);
        }
      }
      if (ELSEWHERE[first] && !braces) return bad([span(toks[0], 'unknown', { err: 'error' })], `${ELSEWHERE[first][0]}: ${code(ELSEWHERE[first][1])}`, ELSEWHERE[first][1]);
      return readFlow(text);
    };

    // Enter. The line answers, then one minute passes, and what happened in this room prints under it.
    w.exec = (text) => {
      const a = w.read(text);
      emit({ kind: 'echo', prompt: pathOf(w.cwd), text, spans: a.spans });
      w.fix = null;
      if (!a.ok) { for (const m of a.error.slice(0, 2)) out(m, 'bad'); w.fix = a.fix || null; } else a.run();
      for (let i = 0; i < (a.ticks || 1); i++) tickOnce();
      if (WALK[w.walkAt] && text.trim() === WALK[w.walkAt][1]) w.walkAt++;
      flush();
      return a;
    };

    // ── the status line: each run with its state word, and a count for each other room where something happened ──
    w.status = () => ({
      runs: [...w.jobs.values()].filter((j) => j.run.status === 'running' || (j.room.unread && j.room !== w.cwd)).map((j) => ({ name: j.name, state: runState(j), news: j.room === w.cwd ? 0 : j.room.unread })),
      rooms: allRooms().filter((r) => r !== w.cwd && r.unread && r.kind !== 'run').map((r) => ({ path: relRoom(r, w.cwd), news: r.unread })),
    });
    // The next useful line, shown dimly in the empty prompt. Tab takes it.
    w.ghost = () => {
      if (w.fix) return { line: w.fix, why: 'tab takes the line that works' };
      // what else is worth a line now: a run that asked while you were elsewhere, or events you have not read here
      const asking = [...w.jobs.values()].find((j) => openAskOf(j) && !j.askSeen);
      const note = asking ? `${asking.name} is waiting on you · ${code(asking.name)}` : w.cwd.unread ? `${w.cwd.unread} new here · ${code('log')}` : '';
      const step = WALK[w.walkAt];
      if (!step) return asking ? { line: asking.name, why: note } : w.cwd.unread ? { line: 'log', why: note } : null;
      if (step[0] !== pathOf(w.cwd)) return { line: `cd ${step[0]}`, why: note || 'the walk goes on there' };
      const m = /^([a-z][a-z0-9-]*) (\d+|yes|no)$/.exec(step[1]);
      if (m && w.jobs.has(m[1]) && !openAskOf(w.jobs.get(m[1]))) return { line: '', why: `${m[1]} has not asked yet · enter lets a minute pass` };
      return { line: step[1], why: note || (w.walkAt === 0 ? 'tab takes the dim line · enter runs it · help lists the words' : '') };
    };
    w.here = () => pathOf(w.cwd);
    w.dispose = () => { for (const j of w.jobs.values()) j.unsub(); for (const l of w.lanes) l.unsub(); w.listeners = []; };

    Flow.define('land', LAND_OWNED);
    return w;
  };

  // `help` is where the model gets explained, so no other line explains it. A row is a line you can type and a few words.
  const HELP = [
    ['Move'],
    ['cd land-7 · cd .. · cd #bug-9 · cd #', 'go to a room by its path. Nothing is looked up. `#` alone is the top room.'],
    ['room notes', 'make a room under here.'],
    ['Members'],
    ['summon ci [as name] [in room]', 'start a program here.'],
    ['dismiss ci', 'end it. Refused while a run borrows it.'],
    ['invite sam', 'make a person a member here and in each room above.'],
    ['@ci check --head 3fa9c1e', 'send to a member. A bare `@name` is looked up here, then in each room above.'],
    ['..@ci · t7@b · #land-7@ci', 'a member by its path. Nothing is looked up.'],
    ['#land-7#t7 can someone look?', 'post to a room.'],
    ['Runs'],
    ['land --ticket 7 as t7', 'start a run. A run makes its own room, owns its steps and borrows the programs it names.'],
    ['build --ticket 9 { pushed -> ??? within 1h }', '`???` is a hole: when the answer comes, the run asks you where it goes.'],
    ['j1 · j1 1 · t7 yes', 'what a run asks you, and your answer.'],
    ['stop t7', 'end a run.'],
    ['Read'],
    ['tree · who · ps · ps t7 · log', 'records. `tree`, `who` and `log` take a room, `ps` takes a name.'],
    ['ps | where STATE=working | count', 'a pipe hands the records on. `=` is, `!=` is not, `~` holds.'],
    ['Panes'],
    ['watch who · stop 1', 'keep a reading line running in a pane, and close it.'],
    ['Time'],
    ['sleep 10m', 'every line takes one minute. This lets more pass.'],
    ['How a hole ranks'],
    [null, 'First a step already on the line, then a program a bare name reaches, then a new one the run would own, then `done` and `stopped`. In each group, what the saved line `land` does sooner comes first. `cat land` prints it.'],
  ];

  // ── drawing ───────────────────────────────────────────────────────────────────────────────────────────────

  const CSS = `
  .vc { height:100%; display:grid; grid-template-rows:minmax(0,1fr) auto; background:var(--surface); color:var(--text-primary); font:var(--fs-body)/var(--s-5) var(--font); }
  .vc code, .vc-mono { font-family:var(--mono); font-variant-ligatures:none; font-size:inherit; }
  .vc-main { display:grid; grid-template-columns:minmax(0,1fr) 420px; min-height:0; }
  .vc-main.solo { grid-template-columns:minmax(0,1fr); }
  .vc-shell { min-height:0; overflow:auto; padding:var(--s-4) var(--s-5); scrollbar-width:thin; border-top-left-radius:var(--r-xl); }
  .vc-shell:focus-within, .vc-pane:focus-visible { outline:2px solid var(--focus); outline-offset:-2px; }
  .vc-l { min-height:var(--s-5); white-space:pre-wrap; overflow-wrap:anywhere; }
  .vc-echo { display:flex; gap:var(--s-2); font-family:var(--mono); }
  .vc-ps { color:var(--text-faint); white-space:pre; flex:none; font-family:var(--mono); user-select:none; }
  .vc-out, .vc-ev, .vc-t, .vc-help { padding-left:var(--s-4); }
  .vc-ev, .vc-hint, .vc-status, .vc-ptitle, .vc-help .w { color:var(--text-faint); }
  .vc-t { font-family:var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; }
  .vc-tr { min-height:var(--s-5); padding-left:var(--hang); text-indent:calc(0px - var(--hang)); }
  .vc-tr.head, .vc-tr .c { color:var(--text-faint); }
  .vc-tr .c.name { color:var(--text-primary); }
  .vc-tr .c.on { color:var(--running); }
  .vc-tr .c.done { color:var(--done); }
  .vc-help { display:grid; grid-template-columns:max-content minmax(0,1fr); column-gap:var(--s-5); }
  .vc-help .h { grid-column:1 / -1; color:var(--text-faint); margin-top:var(--s-2); }
  .vc-help .k { font-family:var(--mono); white-space:pre; }
  .vc-help .w.wide { grid-column:1 / -1; }
  .vc-prompt { display:flex; gap:var(--s-2); align-items:flex-start; }
  .vc-box { position:relative; flex:1; }
  .vc-box pre, .vc-box textarea { margin:0; padding:0; border:0; font:var(--fs-body)/var(--s-5) var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; letter-spacing:0; tab-size:2; }
  .vc-box pre { min-height:var(--s-5); }
  .vc-box textarea { position:absolute; inset:0; width:100%; height:100%; resize:none; overflow:hidden; background:transparent; color:transparent; caret-color:var(--text-primary); outline:none; }
  .vc-box textarea::placeholder { color:var(--text-faint); opacity:1; }
  .vc-box textarea::selection { background:var(--surface-selected); color:transparent; }
  .vc-hint { min-height:var(--s-5); padding-left:var(--s-4); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .vc-side { display:grid; grid-auto-rows:minmax(0,1fr); min-height:0; border-left:1px solid var(--border-faint); }
  .vc-pane { min-height:0; overflow:auto; padding:var(--s-3) var(--s-4); font-size:var(--fs-small); scrollbar-width:thin; }
  .vc-pane + .vc-pane { border-top:1px solid var(--border-faint); }
  .vc-pane .vc-t, .vc-pane .vc-ev { padding-left:0; }
  .vc-ptitle { font-family:var(--mono); white-space:pre; margin-bottom:var(--s-1); }
  .vc-status { display:flex; gap:var(--s-5); align-items:center; min-height:var(--s-8); padding:0 var(--s-5); border-top:1px solid var(--border-faint); font-size:var(--fs-small); white-space:nowrap; overflow:hidden; }
  .vc-status .wait { color:var(--turn-text); }
  .vc-live { position:absolute; width:1px; height:1px; margin:-1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
  .vc .r-room { color:var(--c-room); } .vc .r-person { color:var(--c-person); } .vc .r-agent { color:var(--c-agent); } .vc .r-process, .vc .r-job { color:var(--c-process); }
  .vc .r-keyword, .vc .r-op, .vc .r-punct, .vc .r-flag, .vc .r-field, .vc .r-type, .vc .r-comment, .vc .r-input { color:var(--text-faint); }
  .vc .r-hole { font-weight:600; }
  .vc .r-new-name { text-decoration:underline dotted var(--text-faint); text-underline-offset:3px; }
  .vc .r-unknown, .vc .e-error { text-decoration:underline wavy var(--stuck); text-underline-offset:3px; }
  @media (prefers-reduced-motion: reduce) { .vc, .vc * { transition:none !important; animation:none !important; scroll-behavior:auto !important; } }
  `;

  const paint = (text, spans) => {
    let o = '';
    let at = 0;
    for (const s of [...(spans || [])].sort((a, b) => a.from - b.from)) {
      if (s.from < at || s.to <= s.from) continue;
      o += esc(text.slice(at, s.from));
      o += `<span class="r-${esc(s.role)}${s.err && s.role !== 'unknown' ? ' e-' + esc(s.err) : ''}">${esc(text.slice(s.from, s.to))}</span>`;
      at = s.to;
    }
    return o + esc(text.slice(at));
  };
  // fabsh's own sentences are sans; what sits between backticks is code, in mono.
  const rich = (s) => String(s == null ? '' : s).split('`').map((part, i) => (i % 2 ? `<code>${esc(part)}</code>` : esc(part))).join('');
  const QUIET = new Set(['idle', 'answered', 'waiting', 'stopped', 'closed', '-', '']);
  const stateClass = (k) => (k === 'name' ? 'name' : !k.startsWith('st-') ? '' : k === 'st-done' ? 'done' : QUIET.has(k.slice(3)) ? '' : 'on');

  const mount = (root, Flow) => {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const w = makeWorld(Flow);
    const uid = 'vc' + Math.random().toString(36).slice(2, 8);
    root.innerHTML = `
      <div class="vc">
        <div class="vc-main">
          <section class="vc-shell" aria-label="pane 0: the shell">
            <div class="vc-back"></div>
            <div class="vc-prompt"><span class="vc-ps" aria-hidden="true"></span><div class="vc-box"><pre aria-hidden="true"></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" rows="1" aria-describedby="${uid}"></textarea></div></div>
            <div class="vc-hint" id="${uid}"></div>
          </section>
          <div class="vc-side"></div>
        </div>
        <div class="vc-status" role="group" aria-label="status line"></div>
        <div class="vc-live" aria-live="polite" aria-atomic="true"></div>
      </div>`;
    const $ = (s) => root.querySelector(s);
    const main = $('.vc-main');
    const shell = $('.vc-shell');
    const back = $('.vc-back');
    const input = $('textarea');
    const hl = $('.vc-box pre');
    const psEl = $('.vc-prompt .vc-ps');
    const hintEl = $('.vc-hint');
    const side = $('.vc-side');
    const statusEl = $('.vc-status');
    const live = $('.vc-live');
    const history = [];
    let hIndex = 0;
    let draft = '';
    let lastRead = null;
    let ghost = '';
    let saidFlip = false;

    const tableHtml = (t, label) => {
      if (t.error) return `<div class="vc-l vc-ev">${rich(t.error)}</div>`;
      const d = w.draw(t);
      if (d.empty) return `<div class="vc-l vc-ev">${rich(d.empty)}</div>`;
      const head = d.head ? `<div class="vc-tr head" role="row">${d.head.map((h) => `<span role="columnheader">${esc(h)}</span>`).join('')}</div>` : '';
      const rows = d.lines.map((cells) => `<div class="vc-tr" role="row">${cells.map((c) => `<span role="cell" class="c ${stateClass(c.k)}">${esc(c.s)}</span>`).join('')}</div>`).join('');
      return `<div class="vc-t" role="table" aria-label="${esc(label)}" style="--hang:${d.hang}ch">${head}${rows}</div>${d.note ? `<div class="vc-l vc-ev">${rich(d.note)}</div>` : ''}`;
    };
    const helpHtml = () => `<div class="vc-help">${HELP.map(([k, v]) => (v == null ? `<div class="h">${esc(k)}</div>` : k == null ? `<div class="w wide">${rich(v)}</div>` : `<div class="k">${esc(k)}</div><div class="w">${rich(v)}</div>`)).join('')}</div>`;
    const itemHtml = (it) => {
      switch (it.kind) {
        case 'echo': {
          const lines = it.text.split('\n');
          const ps = [`${it.prompt} $`, ...lines.slice(1).map(() => ' '.repeat(it.prompt.length) + ' >')].join('\n');
          return `<div class="vc-l vc-echo"><span class="vc-ps">${esc(ps)}</span><span class="vc-in">${paint(it.text, it.spans)}</span></div>`;
        }
        case 'out': return `<div class="vc-l vc-out">${rich(it.text)}</div>`;
        case 'event': return `<div class="vc-l ${it.e.notice ? 'vc-out' : 'vc-ev'}">${rich(w.lineOf(it.e, w.cwd))}</div>`;
        case 'ask': {
          const t = w.askBlock(it.e.ask);
          return `<div class="vc-l vc-out">${rich(w.lineOf(it.e, w.cwd))}</div>${t ? tableHtml(t, `what ${it.e.ask} asks`) : ''}`;
        }
        case 'table': return tableHtml(it.table, it.label);
        case 'help': return helpHtml();
        case 'code': return `<div class="vc-t">${esc(it.text)}</div>`;
        default: return '';
      }
    };

    const renderPanes = () => {
      const tops = new Map([...side.children].map((el) => [el.dataset.n, el.scrollTop]));
      main.classList.toggle('solo', !w.panes.length);
      side.innerHTML = w.panes.map((p) => `<section class="vc-pane" tabindex="0" data-n="${p.n}" aria-label="pane ${p.n}: watch ${esc(p.text)}"><div class="vc-ptitle">${p.n}  watch ${esc(p.text)}</div>${tableHtml(w.table(p.text), `watch ${p.text}`)}</section>`).join('');
      for (const el of side.children) if (tops.has(el.dataset.n)) el.scrollTop = tops.get(el.dataset.n);
    };
    const renderStatus = () => {
      const s = w.status();
      const parts = [
        ...s.runs.map((r) => `<span><code>${esc(r.name)}</code> <span${r.state === 'waiting' ? ' class="wait"' : ''}>${r.state === 'waiting' ? 'waiting on you' : esc(r.state)}</span>${r.news ? ` · ${r.news} new` : ''}</span>`),
        ...s.rooms.map((r) => `<span><code>${esc(r.path)}</code> ${r.news} new</span>`),
      ];
      statusEl.innerHTML = parts.length ? parts.join('') : '<span>no runs</span>';
    };
    const say = (text) => {
      saidFlip = !saidFlip;
      live.textContent = text + (saidFlip ? '' : ' ');
    };

    // core reads a last `&` as "one more target" and would keep the line open; here it only means "in the background"
    const needsMore = (t) => t.includes('{') && Flow.needsMore(t.replace(/&\s*$/, ''));
    const sync = () => {
      const text = input.value;
      const a = w.read(text);
      lastRead = a;
      hl.innerHTML = paint(text, a.spans) + '\n';
      const here = w.here();
      psEl.textContent = [`${here} $`, ...text.split('\n').slice(1).map(() => ' '.repeat(here.length) + ' >')].join('\n');
      input.setAttribute('aria-label', `fabsh line, in room ${here}`);
      const g = text.trim() ? null : w.ghost();
      ghost = g && g.line ? g.line : '';
      input.placeholder = ghost;
      let hint = '';
      if (!text.trim()) hint = g ? g.why : '';
      else if (needsMore(text)) hint = '`{` is open · enter adds a line';
      else if (!a.ok) hint = a.error[0] + (a.fix ? ' · tab' : '');
      else hint = a.hint || '';
      hintEl.innerHTML = rich(hint);
    };
    const setText = (t) => { input.value = t; input.setSelectionRange(t.length, t.length); sync(); };

    const unsub = w.on((fresh, said) => {
      for (const it of fresh) {
        if (it.kind === 'clear') { back.innerHTML = ''; continue; }
        back.insertAdjacentHTML('beforeend', itemHtml(it));
      }
      while (back.children.length > 1200) back.removeChild(back.firstChild);
      renderPanes();
      renderStatus();
      // one polite region: what the line did, then what happened here, cut short when a lot did
      if (said.length) say(said.slice(0, 4).join('. ') + (said.length > 4 ? `. And ${said.length - 4} more lines` : ''));
    });

    const enter = () => {
      const text = input.value;
      if (text.trim() && history[history.length - 1] !== text) history.push(text);
      hIndex = history.length;
      draft = '';
      input.value = '';
      w.exec(text);
      sync();
      shell.scrollTop = shell.scrollHeight;
    };
    const onKey = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const t = input.value;
        if (e.shiftKey || needsMore(t)) {
          const at = input.selectionStart;
          const before = t.slice(0, at);
          const indent = needsMore(before) ? '  ' : '';
          input.value = before + '\n' + indent + t.slice(input.selectionEnd);
          input.setSelectionRange(at + 1 + indent.length, at + 1 + indent.length);
          sync();
          return;
        }
        enter();
        return;
      }
      if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
        // Tab takes a line only when one is offered; with nothing offered it moves focus, so the prompt is no trap
        const take = !input.value.trim() ? ghost : lastRead && !lastRead.ok && lastRead.fix ? lastRead.fix : '';
        if (!take || take === input.value) return;
        e.preventDefault();
        setText(take);
        say(`line: ${take}`);
        return;
      }
      if (e.key === 'Escape' || (e.key === 'c' && e.ctrlKey)) { if (input.value) { e.preventDefault(); setText(''); } return; }
      if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); shell.scrollTop += (e.key === 'PageUp' ? -1 : 1) * Math.round(shell.clientHeight * 0.8); return; }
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
    // a pane scrolls with the arrow keys; keep the left and right keys from switching the variant under it
    const onSideKey = (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation(); };
    const onShellClick = () => { const sel = window.getSelection && window.getSelection(); if (!sel || sel.isCollapsed) input.focus(); };
    input.addEventListener('keydown', onKey);
    input.addEventListener('input', sync);
    side.addEventListener('keydown', onSideKey);
    shell.addEventListener('click', onShellClick);

    renderPanes();
    renderStatus();
    sync();
    input.focus();

    return () => {
      unsub();
      w.dispose();
      input.removeEventListener('keydown', onKey);
      input.removeEventListener('input', sync);
      side.removeEventListener('keydown', onSideKey);
      shell.removeEventListener('click', onShellClick);
      style.remove();
    };
  };

  window.Variants = window.Variants || {};
  window.Variants.C = { name: 'panes are commands', mount, makeWorld, WALK };
})();
