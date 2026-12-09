// PROTOTYPE, never merged: three ways rooms could hold what a flow summons.
// variant-b.js: a plain terminal. One scrollback, one prompt, and at most two dim lines under the prompt: a hint
// while you type, and a status line. Rooms link to their parent and nothing is copied.
//
// PRINCIPLES. Every choice on screen traces to one of these.
//  1. Two systems, two marks. `#` marks a room, and a room is reached by its path: nothing is looked up. `@` marks a
//     member, and only a bare `@name` is looked up: here, then each room above, never sideways. Every other word is a
//     verb over a path or a member.
//  2. One home per fact. Where I am: the prompt. What a line did: one line under it. Where a name lands: the hint,
//     before Enter. Who is here: `who`. What runs and who borrows what: `ps`. Another room: a count on the status
//     line. How it all works: `help`. No line says what another home already says.
//  3. A line answers with what it did, or with the line that would work. Done: a verb and its object. Refused: what
//     failed, then the exact line to type, which Tab puts at the prompt. A move answers with the prompt alone.
//  4. What the screen prints, the prompt accepts. A member is spelled the shortest way you could type it from here:
//     `@ci`, `..@ci`, a full path only when it lives farther away.
//  5. Answers are records, and the table is only a drawing. `who`, `ps`, `ls` and `log` give records with a schema:
//     one per line, one word per field, `-` for empty, a header in capitals. A pipe hands the records on.
//  6. A room keeps its own events. A run prints in its own room. The room that started it hears three things, the way
//     bash prints `[1]+ Done`: started, ended, waits on you. Any other room is a count.
//  7. Gray, with one accent. Text is gray on the token surfaces, a state is always a word, and the accent marks only
//     what waits on you now. No boxes, pills or badges: space and columns group. Mono is for what you type or read as
//     code, and fabsh's own sentences are sans.
//  8. The keyboard is the whole interface, and it teaches in place. The dim line under the prompt shows the next
//     useful line, the words that match, or where a name lands. One polite live region says what a line did.
//
// VOCABULARY. One word per thing, the same in the prompt, hints, tables, errors and help.
//   room     a place; `#` is the top room            member   a person, agent, program, run or step in a room
//   here, .., nothing   where a bare name lands       summon, dismiss   start and end a program
//   run      a started line; it has its own room      own, borrow       a run owns its steps and borrows programs
//   hole     `???` on a route; the run asks, you pick invite, outside   make a person a member; not a member here
//   sent     a message to a member                    posted            a message to a room
//
// Rooms, lookup, holes and borrowing live here. Checking, running and sending go through window.Flow (core.js).
(function () {
  'use strict';

  const ME = 'owner';
  const NAME = /^[a-z][a-z0-9-]*$/;
  const SEG = '(?:\\.\\.|[a-z0-9][a-z0-9-]*)';
  const REL = new RegExp(`^${SEG}(?:#${SEG})*$`);

  // The saved land script. @review and @ci are names, looked up from the room the run starts in, when it starts.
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
  // Glue: a program's declaration does not say whether it changes anything. The hole's ranking needs that.
  const WRITES = { merge: 'changes main' };
  // Words from other shells, each answered with the word that works here.
  const TEACH = {
    pwd: ['The prompt shows where you are.', null],
    mkdir: ['A room is made with `room`:', 'room x'],
    fork: ['A room is made with `room`:', 'room x'],
    jobs: ['Runs are listed by `ps`:', 'ps'],
    join: ['`cd` moves you, and `invite` makes someone a member.', null],
    programs: ['`summon` and Tab list the programs:', 'summon '],
  };
  const HELP_MODEL = [
    'Rooms nest. `#` is the top room, `#land-7#t7` is t7 inside land-7, and the prompt shows where you are. A room links to the room above it; nothing is copied.',
    '`@name` is a member: a person, an agent, a program, a run or a run\'s step. A bare `@ci` is looked up here, then in each room above, never sideways. `..@ci` and `#land-7@ci` name the room, so nothing is looked up.',
    'A plain line starts a run. A run gets its own room and prints there. It owns the steps it starts and borrows the programs it finds by name. `???` on a route is a hole: the run stops there and asks you.',
  ];
  const HELP_LINES = [
    ['cd land-7', 'move: a name goes down, `..` up, `#land-7#t7` from the top, `#` is the top'],
    ['room x', 'make a room under here'],
    ['ls', 'the rooms under here'],
    ['who', 'the members a bare `@name` reaches from here'],
    ['ps', 'what runs here and above, and who borrows it'],
    ['ps t7', 'one member in detail'],
    ['log', 'what happened in this room'],
    ['summon ci', 'start a program here; add `as name`, `in path`'],
    ['dismiss ci', 'end a program'],
    ['land --ticket 7 as t7', 'a plain line starts a run'],
    ['build --ticket 9 { pushed -> ??? within 1h, stuck -> stopped }', 'a run with a hole'],
    ['j1 1', 'pick option 1 where run j1 asks; `t7 yes` answers a question'],
    ['stop t7', 'end a run'],
    ['@ci check --head 3fa9c1e', 'send a program an input'],
    ['@alex can you look?', 'a message to a member, in this room'],
    ['#land-7#t7 can someone look?', 'a message to a room'],
    ['invite sam', 'make a person a member here, and of every room above'],
    ['who | where kind=program | get name', 'a pipe hands records on: `where`, `get`, `count`, `json`'],
    ['clock off', 'stop time; `wait 5m` moves it; `clock on` runs a minute a second'],
    ['clear', 'empty the scrollback'],
  ];
  const HELP_KEYS = 'Keys: Enter runs the line. Tab completes, applies a fix, or takes the dim line under the prompt. Up and Down walk your lines. Esc clears the line. Page Up and Page Down scroll.';

  const CSS = `
  .vb { height:100%; overflow:auto; padding:var(--s-4) var(--s-5) var(--s-10); background:var(--surface); color:var(--text-primary); font:var(--fs-body)/var(--s-5) var(--font); }
  .vb code, .vb-mono { font-family:var(--mono); font-variant-ligatures:none; }
  .vb-l { min-height:var(--s-5); white-space:pre-wrap; overflow-wrap:anywhere; }
  .vb-typed { font-family:var(--mono); font-variant-ligatures:none; color:var(--text-primary); }
  .vb-ps { color:var(--text-faint); user-select:none; }
  .vb-out, .vb-ev { padding-left:var(--s-4); color:var(--text-faint); }
  .vb-ev { font-family:var(--mono); font-variant-ligatures:none; }
  .vb-wait, .vb-wait code { color:var(--turn-text); }
  .vb-t { border-collapse:collapse; margin:0 0 0 var(--s-4); font:var(--fs-body)/var(--s-5) var(--mono); font-variant-ligatures:none; color:var(--text-faint); }
  .vb-t th, .vb-t td { padding:0 var(--s-4) 0 0; text-align:left; font-weight:400; white-space:pre; vertical-align:top; }
  .vb-t td.vb-words { font-family:var(--font); white-space:normal; }
  .vb-prompt { display:grid; grid-template-columns:auto 1fr; column-gap:1ch; font:var(--fs-body)/var(--s-5) var(--mono); margin:var(--s-2) calc(-1 * var(--s-2)) 0; padding:var(--s-1) var(--s-2); border-radius:var(--r); }
  .vb-prompt:focus-within { outline:2px solid var(--focus); outline-offset:0; }
  .vb-prompt .vb-ps { white-space:pre; }
  .vb-box { position:relative; }
  .vb-box pre, .vb-box textarea { margin:0; padding:0; border:0; font:inherit; white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; tab-size:2; letter-spacing:0; }
  .vb-box pre { min-height:var(--s-5); color:var(--text-primary); }
  .vb-box textarea { position:absolute; inset:0; width:100%; height:100%; resize:none; overflow:hidden; background:transparent; color:transparent; caret-color:var(--text-primary); outline:none; }
  .vb-box textarea::selection { background:var(--surface-selected); color:transparent; }
  .vb-under { margin-top:var(--s-1); font-size:var(--fs-small); color:var(--text-faint); }
  .vb-under > div { height:var(--s-5); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .vb-sr { position:absolute; width:1px; height:1px; margin:-1px; padding:0; overflow:hidden; clip-path:inset(50%); white-space:nowrap; border:0; }
  .r-program { color:var(--c-program); } .r-step { color:var(--c-step); } .r-input { color:var(--c-input); } .r-answer { color:var(--c-answer); }
  .r-flag { color:var(--c-flag); } .r-value { color:var(--c-value); } .r-keyword { color:var(--c-keyword); } .r-op { color:var(--c-op); }
  .r-punct { color:var(--c-punct); } .r-comment { color:var(--c-comment); } .r-field { color:var(--c-field); } .r-type { color:var(--c-type); }
  .r-verb { color:var(--c-verb); } .r-text, .r-job, .r-agent, .r-process, .r-person, .r-room { color:var(--c-text); }
  .r-hole { color:var(--c-hole); } .vb-typed .r-hole { color:var(--c-text); }
  .r-new-name { color:var(--c-text); }
  .r-unknown { color:var(--c-unknown); text-decoration:underline wavy var(--c-unknown); text-underline-offset:3px; }
  .e-error { text-decoration:underline wavy var(--c-unknown); text-underline-offset:3px; }
  @media (prefers-reduced-motion: reduce) { .vb, .vb * { scroll-behavior:auto !important; transition:none !important; animation:none !important; } }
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
  const span = (t) => { const h = Math.floor(t / 60); const m = t % 60; return h ? `${h}h${m ? m + 'm' : ''}` : `${m}m`; }; // how long: 4h3m
  const stamp = (t) => `${Math.floor(t / 60)}h${String(t % 60).padStart(2, '0')}m`; // when: 0h04m
  const dur = (s) => {
    const m = /^(\d+)(ms|s|m|h|d)$/.exec(s || '');
    if (!m) return null;
    return { ms: 1 / 60000, s: 1 / 60, m: 1, h: 60, d: 1440 }[m[2]] * Number(m[1]);
  };
  const words = (text) => [...text.matchAll(/\S+/g)].map((m) => ({ text: m[0], from: m.index, to: m.index + m[0].length }));
  const sp = (w, role, more) => ({ from: w.from, to: w.to, text: w.text, role, ...more });
  const fieldsOf = (tyText) => [...String(tyText || '').matchAll(/(\w+):\s*([\w.]+)?/g)].map((m) => ({ name: m[1], type: m[2] || 'value' }));
  const fmtV = (F, v) => (v && Object.keys(v).length ? ' ' + F.fmt(v) : '');
  // In an event line a long value keeps its first field; the whole value is in `ps <name>`, under `last`.
  const fmtShort = (F, v) => {
    const full = fmtV(F, v);
    if (full.length <= 44) return full;
    const k = Object.keys(v)[0];
    return ` ${F.fmt({ [k]: v[k] }).replace(/\s*\}$/, ', … }')}`;
  };
  const textTable = (head, rows) => {
    const all = head ? [head, ...rows] : rows;
    const wide = all[0].map((_, i) => Math.max(...all.map((row) => String(row[i]).length)));
    return all.map((row) => row.map((c, i) => (i === row.length - 1 ? String(c) : String(c).padEnd(wide[i]))).join('  ')).join('\n');
  };

  // A trailing `&` is accepted and means nothing new: every run is in the background already.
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

  // ── the world: rooms, their members, runs, and the clock ──
  class World {
    constructor(F) {
      this.F = F;
      this.t = 0;
      this.seed = 42;
      this.rooms = [];
      this.jobs = [];
      this.lanes = [];
      this.listeners = [];
      this.fresh = [];
      this.unnamed = 0;
      this.clockOn = false;
      this.fix = null;
      this.top = this.makeRoom('', null);
      for (const [n, k] of [[ME, 'person'], ['alex', 'person'], ['sam', 'person'], ['scout', 'agent']]) this.join(this.top, { kind: k, name: n });
      this.me = this.top.members.get(ME);
      const land = this.makeRoom('land-7', this.top);
      const bug = this.makeRoom('bug-9', this.top);
      land.access.add('alex').add('scout');
      bug.access.add('sam');
      this.here = this.top;
      this.verbs = {
        cd: this.readCd, room: this.readRoom, who: this.readRecords, ps: this.readRecords, ls: this.readRecords, log: this.readRecords,
        summon: this.readSummon, dismiss: this.readDismiss, invite: this.readInvite, stop: this.readStop, wait: this.readWait,
        clock: this.readClock, awkward: this.readAwkward, help: this.readHelp, clear: this.readClear,
      };
    }

    // ── rooms: a tree, reached by path. Nothing here is looked up ──
    makeRoom(name, parent) {
      const r = { name, parent, members: new Map(), access: new Set([ME]), log: [], unseen: 0, made: this.t };
      this.rooms.push(r);
      return r;
    }
    chain(room) { const out = []; for (let r = room; r; r = r.parent) out.push(r); return out; }
    kids(room) { return this.rooms.filter((x) => x.parent === room); }
    kid(room, name) { return this.rooms.find((x) => x.parent === room && x.name === name) || null; }
    abs(room) {
      const parts = [];
      for (let r = room; r.parent; r = r.parent) parts.unshift(r.name);
      return '#' + parts.join('#');
    }
    // a room, spelled from another room: here, .., a name below, or the path from the top
    roomName(room, from) {
      from = from || this.here;
      if (room === from) return 'here';
      if (room === from.parent) return '..';
      if (this.chain(room).includes(from)) {
        const parts = [];
        for (let r = room; r !== from; r = r.parent) parts.unshift(r.name);
        return parts.join('#');
      }
      return this.abs(room);
    }
    path(text, from) {
      from = from || this.here;
      if (text === '#') return this.top;
      let r = from;
      let rest = text;
      if (text.startsWith('#')) { r = this.top; rest = text.slice(1); }
      if (!REL.test(rest)) return null;
      for (const seg of rest.split('#')) {
        r = seg === '..' ? r.parent : this.kid(r, seg);
        if (!r) return null;
      }
      return r;
    }

    // ── members: found by name. Only a bare name is looked up: here, then each room above ──
    join(room, m) {
      m.room = room;
      m.since = this.t;
      room.members.set(m.name, m);
      if (m.kind === 'person' || m.kind === 'agent') room.access.add(m.name);
      return m;
    }
    lookup(room, name) {
      for (let r = room; r; r = r.parent) {
        const m = r.members.get(name);
        if (!m) continue;
        const hides = [];
        for (let q = r.parent; q; q = q.parent) if (q.members.has(name)) hides.push(q.members.get(name));
        return { m, room: r, hides };
      }
      return { m: null, room: null, hides: [] };
    }
    // members by that name that a bare name does not reach from here: below first, then sideways
    near(name, from) {
      const chain = this.chain(from);
      const out = this.rooms.filter((r) => !chain.includes(r) && r.members.has(name)).map((r) => r.members.get(name));
      return out.sort((a, b) => Number(this.chain(b.room).includes(from)) - Number(this.chain(a.room).includes(from)));
    }
    // `@ci`, `ci`, `..@ci`, `t7@b`, `#land-7@ci`
    addr(text, from) {
      const i = text.lastIndexOf('@');
      const name = text.slice(i + 1);
      const p = i < 0 ? '' : text.slice(0, i);
      if (!NAME.test(name)) return null;
      if (!p) { const L = this.lookup(from, name); return { name, bare: true, m: L.m, room: L.room, hides: L.hides }; }
      const room = this.path(p, from);
      return { name, bare: false, room, pathText: p, m: room ? room.members.get(name) || null : null, hides: [] };
    }
    landWord(room, from) { return !room ? 'nothing' : this.roomName(room, from); }
    // a member, spelled the shortest way you could type it from here
    spell(m, from) {
      from = from || this.here;
      if (this.lookup(from, m.name).m === m) return '@' + m.name;
      return `${this.roomName(m.room, from)}@${m.name}`;
    }
    // the same, as it is written after a verb or in a sentence: `ci`, `..@ci`
    say(m, from) { return this.spell(m, from).replace(/^@/, ''); }
    roleOf(m) { return !m ? 'unknown' : m.kind === 'program' ? 'process' : m.kind === 'run' ? 'job' : m.kind; }
    env() {
      const people = [...this.top.members.values()].filter((m) => m.kind === 'person' || m.kind === 'agent').map((m) => '@' + m.name);
      return { jobs: {}, agents: ['@scout'], people, me: '@' + ME };
    }
    procs() { const out = []; for (const r of this.rooms) for (const m of r.members.values()) if (m.kind === 'program') out.push(m); return out; }

    // ── what a program is doing, and for whom ──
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
          if (st && (st.work || st.inbox.length || j.run.pending.some((x) => x.to === step))) out.push(j);
        }
      }
      for (const l of this.lanes) if (l.proc === proc && !l.run.quiet()) out.push(l.job || 'you');
      return [...new Set(out)];
    }
    round(job) { const s = job.run.state(); return s.round ? s.round.value : null; }
    waiting(job) {
      if (job.run.status !== 'running') return null;
      const hole = [...job.holes.values()].find((h) => h.open);
      if (hole) return { hole };
      if (job.ask && job.run.steps[job.ask.step] && job.run.steps[job.ask.step].status === 'waiting') return { ask: job.ask };
      return null;
    }
    runState(job) { return job.run.status !== 'running' ? job.run.status : this.waiting(job) ? 'waiting' : 'running'; }
    stateOf(m, here) {
      if (m.kind === 'program') return this.busy(m).length ? 'working' : 'idle';
      if (m.kind === 'run') return this.runState(m.job);
      if (m.kind === 'step') { const st = m.job.run.steps[m.name]; return st ? st.status : m.lane && !m.lane.run.quiet() ? 'working' : 'idle'; }
      return here.access.has(m.name) ? '-' : 'outside';
    }

    // ── output. The terminal prints what a typed line answers, and the events of the room you are in ──
    on(fn) { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter((x) => x !== fn); }; }
    notify() {
      const fresh = this.fresh;
      this.fresh = [];
      if (this.capture) this.capture.push(...fresh);
      for (const fn of this.listeners.slice()) fn(fresh);
    }
    out(s, more) { this.fresh.push({ kind: 'out', html: prose(s), text: plain(s), ...more }); }
    table(cols, rows) {
      const head = cols.map((c) => c.toUpperCase());
      const body = rows.map((row) => cols.map((c) => String(row[c] == null || row[c] === '' ? '-' : row[c])));
      this.fresh.push({ kind: 'table', head, rows: body, text: textTable(head, body), sr: `${rows.length} ${rows.length === 1 ? 'record' : 'records'}` });
    }
    pairs(rows) { this.fresh.push({ kind: 'pairs', rows, text: textTable(null, rows), sr: `${rows.length} lines` }); }
    refuse(err) {
      const one = `${plain(err.msg)} ${err.fix || ''}`.length <= 96;
      if (one || !err.fix) this.out(`${err.msg}${err.fix ? ` \`${err.fix}\`` : ''}`);
      else { this.out(err.msg); this.out(`\`${err.fix}\``); }
      this.fix = err.fix || null;
    }
    // An event belongs to a room. It prints now if you are there; anywhere else it is one more on that room's count.
    event(room, e, quiet) {
      e.t = this.t;
      room.log.push(e);
      if (quiet) return;
      if (room === this.here) this.print(e);
      else room.unseen++;
    }
    eventText(e) { return typeof e.what === 'function' ? e.what((m) => this.spell(m)) : e.what; }
    print(e) {
      if (e.live) {
        this.out(e.live(this.say(e.from)), { wait: e.wait || null, loud: true });
        if (e.rows) this.options(e);
        return;
      }
      const from = e.from ? this.spell(e.from) : '-';
      const what = this.eventText(e);
      this.fresh.push({ kind: 'ev', text: `${stamp(e.t)}  ${from.padEnd(8)}  ${what}`, wait: e.wait || null });
    }
    options(e) {
      const n = this.say(e.from);
      const rows = e.rows.map((o, i) => [`${n} ${i + 1}`, o.label, o.why]);
      this.fresh.push({ kind: 'opts', rows, text: textTable(null, rows), loud: true, sr: `${rows.length} options. ps ${n} reads them` });
      if (e.beside.length) this.out(`not offered: ${e.beside.map((m) => '`' + this.say(m) + '`').join(', ')}. ${e.beside.length === 1 ? 'It is' : 'They are'} not here or above.`);
    }
    // The three things the room that started a run hears. `echo` prints it as the typed line's own answer.
    notice(job, short, live, more) {
      const e = { from: job.member, what: short, live: (n) => `[${job.n}]${more && more.end ? '+' : ''} ${live(n)}`, ...more };
      const echo = more && more.echo;
      this.event(job.home, e, echo);
      if (echo) this.print(e);
    }

    // ── the clock: one tick is one pretend minute ──
    tick(n) {
      for (let k = 0; k < (n || 1); k++) {
        this.t += 1;
        for (const j of this.jobs) if (!j.run.quiet()) j.run.tick();
        for (const l of this.lanes) if (!l.run.quiet()) l.run.tick();
        this.lanes = this.lanes.filter((l) => !l.run.quiet());
        for (const j of this.jobs) this.holeClock(j);
      }
      this.notify();
    }

    // ── lanes: one input to a program, outside every run, its answer back to whoever asked ──
    lane({ program, input, argText, step, value, proc, job, onAnswer }) {
      const c = this.F.check(`${program}.${input}${argText ? ' ' + argText : ''} as ${step}`, this.env());
      if (!c.flow) return { ok: false, diagnostics: c.diagnostics };
      const run = this.F.run(c.flow, {}, { name: step, seed: this.seed++ });
      const r = run.send(step, input, value, { by: '@' + ME });
      if (!r.ok) return r;
      const L = { run, proc, step, input, value: r.value, job: job || null };
      run.on((s, fresh) => { for (const ev of fresh) if (ev.kind === 'answer' && ev.mark !== 'dropped') onAnswer(ev, L); });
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
        if (!found.has(name)) found.set(name, { L: this.lookup(from, name), at: [a, b], input: null });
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
        const m = x.L.m;
        if (!m) { problems.push({ name, at: x.at, nothing: true }); continue; }
        if (m.kind !== 'program') { problems.push({ name, at: x.at, kind: m.kind }); continue; }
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

    // ── holes: `???` on a route. Under the hood each is an ask to the person who started the run ──
    holeReps(text) {
      const holes = [];
      const reps = [];
      let n = 0;
      for (const m of text.matchAll(/\?\?\?/g)) {
        n++;
        const step = `hole${n}`;
        const w = /^\s+within\s+(\S+)/.exec(text.slice(m.index + 3));
        const a = /([a-z]\w*)(?:\s+by\s+\w+)?(?:\s+max\s+\d+)?\s*->\s*$/.exec(text.slice(0, m.index));
        holes.push({ step, at: m.index, end: m.index + 3, within: w ? w[1].replace(/[,}]+$/, '') : null, answer: a ? a[1] : null });
        reps.push({ from: m.index, to: m.index + 3, text: `${step}.question { text: "pick where this answer goes" }`, anchor: [m.index, m.index + 3] });
      }
      return { holes, reps };
    }

    // ── a run: a started line. It is a member of the room it started in, and it has a room of its own ──
    startRun({ flow, name, from, binds, holes, line, args }) {
      const room = this.makeRoom(name, from);
      let run;
      try { run = this.F.run(flow, args || {}, { name, seed: this.seed++ }); } catch (e) { this.rooms = this.rooms.filter((r) => r !== room); return { ok: false, message: e.message }; }
      const job = { n: this.jobs.length + 1, name, room, home: from, run, binds: binds || {}, line, made: this.t, ask: null, why: null, byHand: false, leftover: [] };
      job.holes = new Map((holes || []).map((h) => [h.step, { ...h, open: false, value: null, deadline: null, options: [], beside: [], picked: null, reply: null }]));
      job.member = this.join(from, { kind: 'run', name, job });
      for (const [s, st] of Object.entries(run.flow.steps)) {
        if (job.binds[s] || job.holes.has(s)) continue;
        this.join(room, { kind: 'step', name: s, program: st.program, job });
      }
      this.jobs.push(job);
      run.on((s, fresh) => this.fromRun(job, fresh));
      return { ok: true, job };
    }
    stepMember(job, step) { return job.binds[step] || job.room.members.get(step) || null; }
    target(job, to, s) {
      const [step, input] = to.split('.');
      if (!input) return step;
      if (job.holes.has(step)) return '???';
      const m = this.stepMember(job, step);
      return `${m ? s(m) : step} ${input}`;
    }
    clean(job, text) {
      let out = String(text || '');
      for (const h of job.holes.keys()) out = out.replace(new RegExp(`\\b${h}\\.question\\b`, 'g'), '???').replace(new RegExp(`\\b${h}\\b`, 'g'), '???');
      return out;
    }

    fromRun(job, fresh) {
      const F = this.F;
      const own = job.room;
      for (const ev of fresh) {
        const from = ev.step ? this.stepMember(job, ev.step) : null;
        if (ev.kind === 'progress') {
          const st = job.run.steps[ev.step];
          if (ev.case !== 'waiting' || !st || st.program !== 'ask' || job.holes.has(ev.step)) continue;
          const mine = st.args.who === '@' + ME;
          if (mine) job.ask = { step: ev.step, text: st.question };
          this.event(own, { from, what: `asks ${st.args.who}: ${st.question}`, wait: mine ? job : null });
          if (mine) this.notice(job, `asks you: ${st.question}`, (n) => `\`${n}\` asks you: ${st.question} Answer \`${n} yes\` or \`${n} no\`.`, { wait: job });
        } else if (ev.kind === 'answer') {
          const hole = job.holes.get(ev.step);
          if (hole) { if (ev.case === 'timeout') job.why = `\`???\` got no pick within ${hole.within}`; continue; }
          const p = job.binds[ev.step];
          if (p) p.last = `${ev.case}${fmtV(F, ev.value)} for ${job.name}`;
          else if (from) from.last = `${ev.case}${fmtV(F, ev.value)}`;
          const v = fmtShort(F, ev.value);
          const toHole = ev.mark === 'routed' && (ev.to || []).map((x) => x.split('.')[0]).find((x) => job.holes.has(x));
          if (toHole) { this.openHole(job, job.holes.get(toHole), ev, from); continue; }
          let tail;
          if (ev.mark === 'routed') tail = (s) => ` -> ${(ev.to || []).map((x) => this.target(job, x, s)).join(' & ')}${ev.cap ? `  ${ev.case} ${ev.cap.used}/${ev.cap.max}` : ''}`;
          else if (ev.mark === 'late') tail = () => `  not counted: the head is ${this.round(job)}`;
          else if (/already ended/.test(ev.why || '')) tail = () => `  not routed: ${job.name} ended`;
          else if (ev.mark === 'dropped') tail = () => (/by key/.test(ev.why || '') ? '  dropped: a repeat' : `  dropped: ${this.clean(job, ev.why)}`);
          else tail = () => `  not routed: ${this.clean(job, ev.why)}`;
          this.event(own, { from, what: (s) => `${ev.case}${v}${tail(s)}` });
        } else if (ev.kind === 'end') {
          for (const h of job.holes.values()) h.open = false;
          job.ask = null;
          const why = job.byHand ? '' : job.why || (ev.end === 'stopped' ? this.clean(job, job.run.end ? job.run.end.why : '') : '');
          this.event(own, { from: job.member, what: `${ev.end}${why ? `: ${plain(why)}` : ''}` }, job.byHand);
          this.notice(job, ev.end, (n) => `${ev.end} \`${n}\`${why ? `: ${why}` : ''}`, { end: true, echo: job.byHand });
        } else if (ev.kind === 'send') {
          this.event(own, { from: this.me, what: (s) => `${ev.input} ${F.fmt(ev.value)} -> ${from ? s(from) : ev.step}` }, true);
        } else if (ev.kind === 'reply' && !job.holes.has(ev.step)) {
          this.event(own, { from: this.me, what: (s) => `${ev.answer} -> ${from ? s(from) : ev.step}` }, true);
        } else if (ev.kind === 'fact' || ev.kind === 'inject' || ev.kind === 'declaration' || ev.kind === 'restart') {
          this.event(own, { from: null, what: this.clean(job, ev.says) });
        }
      }
      this.notify();
    }

    // What saved scripts do after an answer: `build.pushed` goes to review.check at once, to ci.check one step on.
    precedent(program, answer) {
      const out = new Map();
      const c = this.F.check(LAND_OWNED, this.env());
      if (!c.flow) return out;
      const prog = (s) => (c.flow.steps[s] ? c.flow.steps[s].program : null);
      let level = c.flow.routes.filter((r) => prog(r.from) === program && r.answer === answer);
      for (let d = 0; d < 4 && level.length; d++) {
        const next = [];
        for (const r of level) for (const s of r.sends) {
          const key = `${prog(s.to)}.${s.input}`;
          if (!prog(s.to) || out.has(key)) continue;
          out.set(key, d);
          next.push(...c.flow.routes.filter((x) => x.from === s.to));
        }
        level = next;
      }
      return out;
    }
    fitsProbe(job, hole, program, input, argText) {
      const S = job.run.flow.steps[hole.from];
      const a = Object.entries(S.args).map(([k, x]) => ` --${k} ${'value' in x ? x.value : 1}`).join('');
      const text = `${S.program}${a} as x0 { ${hole.answer} -> x1.${input} }\n${program}.${input}${argText ? ' ' + argText : ''} as x1`;
      const c = this.F.check(text, this.env());
      return !c.diagnostics.some((d) => d.code === 'route-does-not-fit');
    }
    // The options, ranked. A fit is only the entry ticket. First what you already reach, then a new one the run would
    // own; inside each, what a saved script does straight after this answer comes first. A program that changes
    // things, offered where no script puts it, goes last of the programs. Then the two ends.
    holeOptions(job, hole) {
      const F = this.F;
      const from = job.run.flow.steps[hole.from].program;
      const seen = this.precedent(from, hole.answer);
      const why = (o) => {
        const d = seen.get(`${o.program}.${o.input}`);
        o.poor = Boolean(WRITES[o.program]) && d !== 0;
        o.step = d == null ? 9 : d;
        const lead = o.kind === 'borrow' ? 'you reach it' : `new, ${job.name} would own it`;
        const rank = o.poor ? `${WRITES[o.program]} before anything has checked it` : d === 0 ? `land sends ${hole.answer} here` : d != null ? `land runs it later, not straight after ${hole.answer}` : `no saved script sends ${hole.answer} here`;
        o.why = `${lead}; ${rank}`;
        return o;
      };
      const opts = [];
      const names = new Set();
      const chain = this.chain(job.room);
      for (const r of chain) for (const m of r.members.values()) {
        if (m.kind !== 'program' || names.has(m.name)) continue;
        names.add(m.name);
        const d = F.describe(m.program);
        for (const [inp, x] of Object.entries(d.inputs)) if (!x.sentBy && this.fitsProbe(job, hole, m.program, inp, m.argText)) opts.push(why({ kind: 'borrow', proc: m, program: m.program, input: inp, label: `@${m.name}.${inp}` }));
      }
      for (const p of F.programs()) {
        if (p.script || p.name === 'ask' || p.host === 'acp') continue;
        const flags = Object.entries(p.args).map(([k, t]) => `--${k} ${t === 'person' ? '@scout' : t === 'integer' || t === 'number' ? '1' : 'x'}`).join(' ');
        for (const [inp, x] of Object.entries(p.inputs)) if (!x.sentBy && this.fitsProbe(job, hole, p.name, inp, flags)) opts.push(why({ kind: 'new', program: p.name, input: inp, argText: flags, label: `${p.name}.${inp}${flags ? ' ' + flags : ''}` }));
      }
      const key = (o) => [o.poor ? 1 : 0, o.kind === 'borrow' ? 0 : 1, o.step];
      opts.sort((a, b) => { const x = key(a); const y = key(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || a.label.localeCompare(b.label); });
      opts.push({ kind: 'end', end: 'done', label: 'done', why: `ends ${job.name}` });
      opts.push({ kind: 'end', end: 'stopped', label: 'stopped', why: `ends ${job.name}` });
      return { opts, beside: this.procs().filter((m) => !chain.includes(m.room)) };
    }
    openHole(job, hole, ev, from) {
      const v = fmtV(this.F, ev.value);
      if (hole.open) {
        hole.value = ev.value;
        this.event(job.room, { from, what: `${ev.case}${v} -> ???  the open question takes this newer one` });
        return;
      }
      hole.open = true;
      hole.from = ev.step;
      hole.answer = ev.case;
      hole.value = ev.value;
      hole.deadline = this.t + (dur(hole.within) || 60);
      const { opts, beside } = this.holeOptions(job, hole);
      hole.options = opts;
      hole.beside = beside;
      this.event(job.room, { from, what: `${ev.case}${v} -> ???` });
      this.notice(job, `asks you: ${ev.case} -> ???`, (n) => `\`${n}\` asks you, within ${hole.within}: \`${ev.case}${v} -> ???\``, { wait: job, rows: opts, beside });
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
      this.out(`filled \`???\` with \`${o.label}\``);
      if (o.kind === 'end') {
        hole.reply = o.end === 'done' ? 'yes' : 'no';
        this.holeClock(job);
        return;
      }
      let step = o.kind === 'borrow' ? o.proc.name : o.program[0];
      while (o.kind === 'new' && (job.run.flow.steps[step] || job.room.members.has(step))) step += '2';
      let member = o.kind === 'borrow' ? o.proc : null;
      const r = this.lane({
        program: o.program, input: o.input, argText: o.kind === 'borrow' ? o.proc.argText : o.argText, step, value: hole.value, proc: member, job,
        onAnswer: (ev) => {
          const v = fmtV(F, ev.value);
          member.last = `${ev.case}${v}${o.kind === 'borrow' ? ` for ${job.name}` : ''}`;
          this.event(job.room, { from: member, what: `${ev.case}${v} -> you` });
          hole.reply = 'yes';
        },
      });
      if (!r.ok) { this.out(`could not start it: ${r.diagnostics.map((d) => d.message).join('; ')}`); return; }
      if (o.kind === 'new') member = this.join(job.room, { kind: 'step', name: step, program: o.program, job, lane: r.lane });
      else job.binds[step] = job.binds[step] || member;
      this.event(job.room, { from: this.stepMember(job, hole.from), what: (s) => `${hole.answer}${fmtV(F, r.value)} -> ${s(member)} ${o.input}` });
    }

    // Stop a run. What its borrowed programs are still doing for it keeps going: leftover work.
    stopRun(job) {
      const left = [];
      for (const [step, proc] of Object.entries(job.binds)) {
        const st = job.run.steps[step];
        if (!st) continue;
        const items = [];
        if (st.work && st.lastInput) items.push(st.lastInput);
        for (const m of st.inbox) items.push(m);
        for (const p of job.run.pending) if (p.to === step) items.push(p);
        for (const m of items) left.push({ proc, input: m.input, value: m.value });
      }
      job.byHand = true;
      const r = job.run.stop(`stopped by @${ME}`);
      if (!r.ok) { this.out(r.diagnostics[0].message); return; }
      for (const l of left) {
        job.leftover.push(l);
        this.lane({ program: l.proc.program, input: l.input, argText: l.proc.argText, step: l.proc.name, value: l.value, proc: l.proc, job, onAnswer: (ev) => {
          const v = fmtV(this.F, ev.value);
          l.done = true;
          l.proc.last = `${ev.case}${v} for ${job.name}`;
          this.event(l.proc.room, { from: l.proc, what: `${ev.case}${v}  not routed: ${job.name} ended` });
        } });
      }
      const procs = [...new Set(left.map((l) => l.proc))];
      if (procs.length) this.out(`${procs.map((p) => '`' + this.say(p) + '`').join(' and ')} still ${procs.length === 1 ? 'works' : 'work'} for \`${this.say(job.member)}\`: \`ps ${this.say(procs[0])}\``);
    }

    // ── records: what who, ps, ls and log answer with. The table is only how they are drawn ──
    records(W, here, r) {
      const verb = W[0].text;
      r.spans.push(sp(W[0], 'verb'));
      if (verb === 'ps' && W[1]) {
        if (W[2]) return this.fail(r, '`ps` takes one name:', `ps ${W[1].text}`);
        const m = this.ref(W[1], here, r, 'ps');
        if (!m) return null;
        if (m.kind === 'person' || m.kind === 'agent') return this.fail(r, `\`${this.say(m, here)}\` is ${m.kind === 'person' ? 'a person' : 'an agent'}. \`ps\` shows what runs; people are in`, 'who');
        return { cols: ['key', 'value'], rows: this.detail(m, here).map(([key, value]) => ({ key, value })), pairs: true };
      }
      if (W[1]) return this.fail(r, `\`${verb}\` takes nothing:`, verb);
      if (verb === 'who') {
        const rows = [];
        for (const x of this.chain(here)) for (const m of x.members.values()) rows.push({ name: this.spell(m, here), kind: m.kind, room: this.abs(x), state: this.stateOf(m, here) });
        return { cols: ['name', 'kind', 'room', 'state'], rows };
      }
      if (verb === 'ps') {
        const rows = [];
        for (const x of this.chain(here)) for (const m of x.members.values()) {
          if (m.kind !== 'program' && m.kind !== 'run') continue;
          const forWhom = m.kind === 'program' ? [...new Set([...this.users(m).map((u) => u.job), ...this.jobs.filter((j) => j.leftover.some((l) => l.proc === m && !l.done))])].map((j) => this.say(j.member, here)).join(',') : '';
          rows.push({ name: this.spell(m, here), kind: m.kind, state: this.stateOf(m, here), for: forWhom, since: span(this.t - m.since) });
        }
        return { cols: ['name', 'kind', 'state', 'for', 'since'], rows };
      }
      if (verb === 'ls') return { cols: ['room'], rows: this.kids(here).map((k) => ({ room: k.name })) };
      return { cols: ['time', 'from', 'event'], rows: here.log.map((e) => ({ time: stamp(e.t), from: e.from ? this.spell(e.from, here) : '-', event: plain(this.eventText(e)) })), log: true };
    }
    detail(m, here) {
      const F = this.F;
      const s = (x) => this.spell(x, here);
      if (m.kind === 'program') {
        const forWhom = [...new Set([...this.users(m).map((u) => u.job), ...this.jobs.filter((j) => j.leftover.some((l) => l.proc === m && !l.done))])];
        return [['line', m.line], ['room', this.abs(m.room)], ['by', '@' + m.by], ['state', this.stateOf(m, here)], ['for', forWhom.map((j) => this.say(j.member, here)).join(' ') || '-'], ['since', span(this.t - m.since)], ['last', m.last || '-']];
      }
      if (m.kind === 'step') {
        const st = m.job.run.steps[m.name];
        return [['line', `${m.program}${st ? Object.entries(st.args).map(([k, v]) => ` --${k} ${v}`).join('') : ''}`], ['room', this.abs(m.room)], ['run', this.say(m.job.member, here)], ['state', this.stateOf(m, here)], ['last', m.last || '-']];
      }
      const job = m.job;
      const state = job.run.state();
      const rows = [['line', job.line], ['room', this.abs(job.room)], ['state', this.runState(job)]];
      if (state.round) rows.push(['head', state.round.value || '-']);
      rows.push(['owns', [...job.room.members.values()].filter((x) => x.kind === 'step').map(s).join(' ') || '-']);
      rows.push(['borrows', [...new Set(Object.values(job.binds))].map(s).join(' ') || '-']);
      if (state.caps.length) rows.push(['caps', state.caps.map((c) => `${c.route.split(/\s/)[0]} ${c.used}/${c.max}`).join('  ')]);
      const w = this.waiting(job);
      const n = this.say(m, here);
      if (w && w.ask) rows.push(['asks', w.ask.text], ['answer', `${n} yes  ${n} no`]);
      if (w && w.hole) {
        rows.push(['asks', `${w.hole.answer}${fmtV(F, w.hole.value)} -> ???`], ['left', span(Math.max(0, w.hole.deadline - this.t))]);
        w.hole.options.forEach((o, i) => rows.push([`${n} ${i + 1}`, `${o.label}  ${o.why}`]));
      }
      const picked = [...job.holes.values()].find((h) => h.picked);
      if (picked) rows.push(['???', picked.picked.label]);
      const left = job.leftover.filter((l) => !l.done);
      if (left.length) rows.push(['leftover', left.map((l) => `${s(l.proc)} ${l.input} ${F.fmt(l.value)}`).join('  ')]);
      return rows;
    }

    // ── reading a line: its colors, its problem, the hint under the prompt, and what Enter does ──
    fail(r, msg, fix) { if (!r.err) r.err = { msg, fix: fix || null }; return null; }
    // A member written after a verb or at the start of a line: `ci`, `@ci`, `..@ci`, `#land-7@ci`
    ref(w, here, r, verb, rest) {
      const a = this.addr(w.text, here);
      if (!a) { r.spans.push(sp(w, 'unknown')); return this.fail(r, `\`${w.text}\` is not a name. A name is written \`ci\`, \`..@ci\` or \`#land-7@ci\`.`); }
      r.spans.push(sp(w, this.roleOf(a.m)));
      const line = (name) => `${verb ? verb + ' ' : ''}${verb ? name.replace(/^@/, '') : name.includes('@') ? name : '@' + name}${rest || ''}`;
      if (a.bare) r.hint.push(`${w.text} -> ${this.landWord(a.room, here)}`);
      if (a.m) return a.m;
      if (!a.bare) return this.fail(r, a.room ? `no \`${a.name}\` in \`${this.abs(a.room)}\`.` : `no room \`${a.pathText}\` from here.`);
      r.nothing = true;
      const near = this.near(a.name, here);
      if (!near.length) return this.fail(r, `\`${a.name}\`: nothing here or above.`);
      // the line that would work: the same line with the nearest one named, followed to a line that runs
      let fix = line(this.spell(near[0], here));
      for (let k = 0; k < 2; k++) { const x = this.read(fix, here); if (x.err && x.err.fix) fix = x.err.fix; else break; }
      return this.fail(r, `\`${a.name}\`: nothing here or above. In other rooms: ${near.map((m) => '`' + this.spell(m, here) + '`').join(', ')}. Try:`, fix);
    }

    read(text, here) {
      here = here || this.here;
      const W = words(text);
      const r = { spans: [], err: null, hint: [], exec: null, nothing: false };
      if (!W.length) return r;
      const w0 = W[0];
      if (!text.includes('\n')) {
        if (['who', 'ps', 'ls', 'log'].includes(w0.text) && text.includes('|')) return this.readPipe(text, here, r);
        if (w0.text.includes('@')) return this.readAt(text, W, here, r);
        if (w0.text.startsWith('#')) return this.readPost(text, W, here, r);
        const fn = this.verbs[w0.text];
        if (fn) return fn.call(this, text, W, here, r) || r;
        if (TEACH[w0.text]) { r.spans.push(sp(w0, 'unknown')); this.fail(r, TEACH[w0.text][0], TEACH[w0.text][1]); return r; }
        if (W.length > 1 && NAME.test(w0.text)) { const L = this.lookup(here, w0.text); if (L.m && L.m.kind === 'run') return this.readAt(text, W, here, r); }
        const room = this.F.describe(w0.text) ? null : this.path(w0.text, here);
        if (room && W.length === 1) { r.spans.push(sp(w0, 'room')); this.fail(r, `\`${w0.text}\` is a room. To go there:`, `cd ${w0.text}`); return r; }
        if (room) { r.spans.push(sp(w0, 'room')); this.fail(r, 'A message to a room starts with `#`, from the top:', `${this.abs(room)}${text.slice(w0.to)}`); return r; }
      }
      return this.readFlow(text, here, r);
    }

    readCd(text, W, here, r) {
      r.spans.push(sp(W[0], 'verb'));
      const a = W[1];
      if (W[2]) return this.fail(r, '`cd` takes one path:', `cd ${a.text}`);
      const room = a ? this.path(a.text, here) : this.top;
      if (a) r.spans.push(sp(a, room ? 'room' : 'unknown'));
      if (!room) {
        if (a.text === '..') return this.fail(r, '`#` is the top room. Nothing is above it.');
        const last = a.text.split('#').pop();
        const far = this.rooms.find((x) => x.parent && x.name === last);
        const kids = this.kids(here).map((k) => '`' + k.name + '`');
        if (far) return this.fail(r, `no room \`${a.text}\` ${a.text.startsWith('#') ? 'from the top' : 'here'}. The nearest:`, `cd ${this.roomName(far, here)}`);
        return this.fail(r, `no room \`${a.text}\` ${a.text.startsWith('#') ? 'from the top' : 'here'}. ${kids.length ? `Rooms here: ${kids.join(', ')}.` : 'No rooms are under here.'}`);
      }
      r.exec = () => { this.here.unseen = 0; this.here = room; return `in ${this.abs(room)}`; };
    }
    readRoom(text, W, here, r) {
      r.spans.push(sp(W[0], 'verb'));
      const a = W[1];
      if (!a || W[2] || !NAME.test(a.text)) { if (a) r.spans.push(sp(a, 'unknown')); return this.fail(r, 'A room takes one name, in lower case:', 'room x'); }
      const taken = this.kid(here, a.text);
      r.spans.push(sp(a, taken ? 'unknown' : 'room'));
      if (taken) return this.fail(r, `\`${a.text}\` is a room here already:`, `cd ${a.text}`);
      r.exec = () => { this.makeRoom(a.text, here); this.out(`made \`${a.text}\``); };
    }
    readRecords(text, W, here, r) {
      const rec = this.records(W, here, r);
      if (!rec) return;
      r.exec = () => this.draw(rec, W[0].text, here);
    }
    draw(rec, verb, here) {
      if (rec.pairs) { this.pairs(rec.rows.map((x) => [x.key, x.value])); return; }
      if (rec.log) here.unseen = 0;
      if (!rec.rows.length) { this.out({ who: 'nobody', ps: 'nothing runs here or above', ls: 'no rooms under here', log: 'nothing has happened here' }[verb] || 'no records'); return; }
      this.table(rec.cols, rec.rows);
    }
    // `who | where kind=program | get name`: the records go on, not the drawing
    readPipe(text, here, r) {
      const parts = [];
      let at = 0;
      for (const seg of text.split('|')) { parts.push({ text: seg, from: at }); at += seg.length + 1; }
      const W0 = words(parts[0].text);
      let rec = this.records(W0, here, r);
      const steps = [];
      for (const p of parts.slice(1)) {
        const W = words(p.text).map((w) => ({ ...w, from: w.from + p.from, to: w.to + p.from }));
        r.spans.push({ from: p.from - 1, to: p.from, text: '|', role: 'op' });
        if (!W.length) { this.fail(r, 'After `|` comes `where`, `get`, `count` or `json`:', `${text.trim()} count`); continue; }
        r.spans.push(sp(W[0], ['where', 'get', 'count', 'json'].includes(W[0].text) ? 'verb' : 'unknown'));
        for (const w of W.slice(1)) r.spans.push(sp(w, 'value'));
        const arg = W[1] ? W[1].text : '';
        const cols = rec ? rec.cols : [];
        const field = arg.split(/!?=/)[0];
        if (W[0].text === 'where' && /^\w+!?=.+$/.test(arg) && (!rec || cols.includes(field))) steps.push((x) => ({ ...x, rows: x.rows.filter((row) => (String(row[field] || '-') === arg.split(/!?=/)[1]) !== arg.includes('!=')) }));
        else if (W[0].text === 'get' && (!rec || cols.includes(arg))) steps.push((x) => ({ lines: x.rows.map((row) => String(row[arg] || '-')) }));
        else if (W[0].text === 'count' && !arg) steps.push((x) => ({ lines: [String((x.rows || x.lines).length)] }));
        else if (W[0].text === 'json' && !arg) steps.push((x) => ({ lines: (x.rows || []).map((row) => JSON.stringify(row)) }));
        else if (['where', 'get'].includes(W[0].text)) this.fail(r, `\`${W[0].text}\` takes a field${W[0].text === 'where' ? ' and a value' : ''}. The fields: ${cols.map((c) => '`' + c + '`').join(', ')}.`, `${text.slice(0, p.from).trim()} ${W[0].text === 'where' ? `where ${cols[1] || cols[0]}=x` : `get ${cols[0]}`}`);
        else this.fail(r, 'After `|` comes `where`, `get`, `count` or `json`:', `${text.slice(0, p.from).trim()} count`);
      }
      if (!rec || r.err) return r;
      r.exec = () => {
        let x = rec;
        for (const f of steps) { if (x.lines) { this.out('`count` and `get` end a pipe: they hand on lines, not records.'); return; } x = f(x); }
        if (x.lines) { this.fresh.push({ kind: 'lines', text: x.lines.join('\n'), sr: `${x.lines.length} lines` }); return; }
        this.draw({ ...x, pairs: false, log: false }, W0[0].text, here);
      };
      return r;
    }

    readSummon(text, W, here, r) {
      const F = this.F;
      const progs = () => F.programs().filter((p) => !p.script && p.name !== 'ask' && p.host !== 'acp').map((p) => p.name);
      r.spans.push(sp(W[0], 'verb'));
      const prog = W[1];
      if (!prog) return this.fail(r, `Summon a program: ${progs().map((p) => '`' + p + '`').join(', ')}.`, `summon ${progs().includes('ci') ? 'ci' : progs()[0]}`);
      const iAs = W.findIndex((w, i) => i > 1 && w.text === 'as');
      const iIn = W.findIndex((w, i) => i > 1 && w.text === 'in');
      const ends = [iAs, iIn].filter((i) => i > 0);
      const flagEnd = ends.length ? Math.min(...ends) : W.length;
      const probeTo = flagEnd < W.length ? W[flagEnd - 1].to : text.length;
      const d = F.describe(prog.text);
      if (!d || d.script || d.name === 'ask' || d.host === 'acp') {
        r.spans.push(sp(prog, 'unknown'));
        if (d && d.script) return this.fail(r, `\`${prog.text}\` is a script. A script starts as a run:`, `${prog.text} --ticket 7 as t7`);
        return this.fail(r, `no program \`${prog.text}\`. Programs: ${progs().map((p) => '`' + p + '`').join(', ')}.`);
      }
      const probe = text.slice(prog.from, probeTo);
      const c = F.check(probe, this.env());
      for (const s of F.roles(probe, this.env())) r.spans.push({ ...s, from: s.from + prog.from, to: s.to + prog.from });
      const bad = c.diagnostics.find((g) => g.severity === 'error');
      if (bad) {
        // the line that would work: the engine's own fix, or the flags the program still needs
        const need = Object.entries(d.args).filter(([k]) => !probe.includes(`--${k}`)).map(([k, t]) => ` --${k} ${t === 'person' ? '@scout' : t === 'integer' || t === 'number' ? '1' : 'x'}`).join('');
        this.fail(r, `${bad.message}:`.replace(/[.:]+:$/, ':'), bad.fix ? text.slice(0, prog.from + bad.fix.from) + bad.fix.text + text.slice(prog.from + bad.fix.to) : bad.code === 'missing-arg' && need ? text.slice(0, prog.to) + need + text.slice(prog.to) : null);
      }
      let name = prog.text;
      let room = here;
      for (let k = flagEnd; k < W.length; k += 2) {
        const w = W[k];
        const n = W[k + 1];
        if (w.text === 'as') {
          r.spans.push(sp(w, 'keyword'));
          if (n) r.spans.push(sp(n, NAME.test(n.text) ? 'new-name' : 'unknown'));
          if (!n || !NAME.test(n.text)) return this.fail(r, 'After `as` comes a name, in lower case:', `${text.slice(0, w.to).trim()} ci2`);
          name = n.text;
        } else if (w.text === 'in') {
          r.spans.push(sp(w, 'keyword'));
          const rm = n ? this.path(n.text, here) : null;
          if (n) r.spans.push(sp(n, rm ? 'room' : 'unknown'));
          if (!rm) return this.fail(r, n ? `no room \`${n.text}\` from here.` : 'After `in` comes a path:', n ? null : `${text.slice(0, w.to).trim()} ${this.kids(here)[0] ? this.kids(here)[0].name : '..'}`);
          room = rm;
        } else { for (const x of W.slice(k)) r.spans.push(sp(x, 'unknown')); return this.fail(r, 'After the program and its flags come `as name` and `in path`:', `summon ${prog.text}`); }
      }
      if (r.err) return;
      const local = room.members.get(name);
      if (local) return this.fail(r, `\`${name}\` is taken ${room === here ? 'here' : 'there'}. Give it a name:`, `${text.trim().replace(/\s+as\s+\S+/, '')} as ${name}2`);
      const up = room.parent ? this.lookup(room.parent, name) : { m: null };
      if (up.m && up.m.kind !== 'program') return this.fail(r, `\`${name}\` is ${up.m.kind === 'person' ? 'a person' : up.m.kind === 'agent' ? 'an agent' : 'a ' + up.m.kind} above. Give it a name:`, `${text.trim().replace(/\s+as\s+\S+/, '')} as ${name}2`);
      const argText = text.slice(prog.to, probeTo).trim();
      const at = room === here ? `@${name}` : `${this.roomName(room, here)}@${name}`;
      r.hint.push(`new ${at}${room === here ? ' here' : ''}${up.m ? `, hides ${this.spell(up.m, room).replace(/^@/, '..@')}` : ''}`);
      r.exec = () => {
        const m = this.join(room, { kind: 'program', name, program: d.name, version: d.version, argText, by: ME, last: null, line: text.trim() });
        this.out(`summoned \`${this.say(m, here)}\``);
      };
    }

    readDismiss(text, W, here, r) {
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      if (!n || W[2]) return this.fail(r, '`dismiss` takes one name:', `dismiss ${n ? n.text : 'ci'}`);
      const m = this.ref(n, here, r, 'dismiss');
      if (!m) return;
      const name = this.say(m, here);
      if (m.kind === 'step' || m.kind === 'run') { const j = this.say(m.job.member, here); return this.fail(r, m.kind === 'run' ? `\`${name}\` is a run. A run is stopped:` : `\`${name}\` is a step of \`${j}\`. It ends with its run:`, `stop ${j}`); }
      if (m.kind !== 'program') return this.fail(r, `\`${name}\` is ${m.kind === 'person' ? 'a person' : 'an agent'}. \`dismiss\` ends a program.`);
      const u = this.users(m);
      if (u.length) { const j = u.map((x) => this.say(x.job.member, here)); return this.fail(r, `\`${name}\` stays: ${j.map((x) => '`' + x + '`').join(' and ')} ${j.length === 1 ? 'borrows' : 'borrow'} it. Stop ${j.length === 1 ? j[0] : 'them'} first:`, `stop ${j[0]}`); }
      r.exec = () => { m.room.members.delete(m.name); this.out(`dismissed \`${name}\``); };
    }

    // What an invite here would open to someone, and what stays closed
    inviteView(name, here) {
      const path = this.chain(here).filter((x) => x.parent);
      const also = path.filter((x) => x !== here && !x.access.has(name));
      const closed = [];
      for (const x of path) for (const k of this.kids(x)) if (!path.includes(k) && !k.access.has(name)) closed.push(k);
      return { also, closed };
    }
    inviteWords(name, here) {
      const v = this.inviteView(name, here);
      const list = (xs) => xs.slice(0, 3).map((x) => '`' + this.abs(x) + '`').join(', ') + (xs.length > 3 ? ` and ${xs.length - 3} more` : '');
      return [v.also.length ? `\`${name}\` would also see ${list(v.also)}.` : '', v.closed.length ? `Closed to \`${name}\`: ${list(v.closed)}.` : ''].filter(Boolean).join(' ');
    }
    readInvite(text, W, here, r) {
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      const name = n ? n.text.replace(/^@/, '') : '';
      if (!n || W[2] || !NAME.test(name)) { if (n) r.spans.push(sp(n, 'unknown')); return this.fail(r, '`invite` takes one person:', 'invite sam'); }
      const L = this.lookup(here, name);
      r.spans.push(sp(n, L.m ? this.roleOf(L.m) : here === this.top ? 'new-name' : 'unknown'));
      if (!L.m) {
        if (here !== this.top) { r.nothing = true; r.hint.push(`${n.text} -> nothing`); return this.fail(r, `\`${name}\`: nothing here or above. A new person joins at the top:`, 'cd #'); }
        r.hint.push(`new person @${name}, in the top room`);
        r.exec = () => { this.join(this.top, { kind: 'person', name }); this.out(`invited \`${name}\``); };
        return;
      }
      if (L.m.kind !== 'person' && L.m.kind !== 'agent') return this.fail(r, `\`${name}\` is a ${L.m.kind}. \`invite\` takes a person.`);
      if (here.access.has(name)) return this.fail(r, `\`${name}\` is a member here already.`);
      r.hint.push(plain(this.inviteWords(name, here)) || `${name} -> ${this.landWord(L.room, here)}`);
      r.exec = () => { for (const x of this.chain(here)) x.access.add(name); this.out(`invited \`${name}\``); };
    }

    readStop(text, W, here, r) {
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      if (!n || W[2]) return this.fail(r, '`stop` takes one run:', `stop ${n ? n.text : 't7'}`);
      const m = this.ref(n, here, r, 'stop');
      if (!m) return;
      const name = this.say(m, here);
      if (m.kind === 'program') return this.fail(r, `\`${name}\` is a program. A program is dismissed:`, `dismiss ${name}`);
      if (m.kind === 'step') return this.fail(r, `\`${name}\` is a step. Its run is stopped:`, `stop ${this.say(m.job.member, here)}`);
      if (m.kind !== 'run') return this.fail(r, `\`${name}\` is ${m.kind === 'person' ? 'a person' : 'an agent'}. \`stop\` ends a run.`);
      if (m.job.run.status !== 'running') return this.fail(r, `\`${name}\` has ended already: ${m.job.run.status}.`);
      r.exec = () => this.stopRun(m.job);
    }

    readWait(text, W, here, r) {
      r.spans.push(sp(W[0], 'verb'));
      const a = W[1];
      const n = !a ? 1 : /^\d+$/.test(a.text) ? Number(a.text) : dur(a.text);
      if (a) r.spans.push(sp(a, n ? 'value' : 'unknown'));
      if (!n || W[2]) return this.fail(r, '`wait` takes a time:', 'wait 5m');
      r.exec = () => { this.tick(Math.ceil(n)); this.out(`waited ${span(Math.ceil(n))}`); };
    }
    readClock(text, W, here, r) {
      r.spans.push(sp(W[0], 'verb'));
      const a = W[1];
      if (!a || W[2] || !['on', 'off'].includes(a.text)) { if (a) r.spans.push(sp(a, 'unknown')); return this.fail(r, 'The clock is on or off:', `clock ${this.clockOn ? 'off' : 'on'}`); }
      r.spans.push(sp(a, 'value'));
      r.exec = () => { this.clockOn = a.text === 'on'; this.out(a.text === 'on' ? 'clock on' : 'clock off'); };
    }
    readAwkward(text, W, here, r) {
      const F = this.F;
      r.spans.push(sp(W[0], 'verb'));
      const n = W[1];
      const c = W[2];
      if (!n || !c || W[3] || !F.injections.includes(c.text)) return this.fail(r, `\`awkward\` takes a run and a case: ${F.injections.map((x) => '`' + x + '`').join(', ')}.`);
      const m = this.ref(n, here, r, 'awkward', ` ${c.text}`);
      r.spans.push(sp(c, 'value'));
      if (!m) return;
      if (m.kind !== 'run') return this.fail(r, `\`${n.text}\` is not a run.`);
      r.exec = () => { m.job.run.inject({ type: c.text }); this.out(`made \`${c.text}\` happen in \`${this.say(m, here)}\``); };
    }
    readHelp(text, W, here, r) {
      r.spans.push(sp(W[0], 'verb'));
      if (W[1]) return this.fail(r, '`help` takes nothing:', 'help');
      r.exec = () => {
        for (const s of HELP_MODEL) this.out(s);
        this.fresh.push({ kind: 'opts', rows: HELP_LINES.map(([a, b]) => [a, b]), text: textTable(null, HELP_LINES.map(([a, b]) => [a, plain(b)])) });
        this.out(HELP_KEYS);
        return 'help: the model in three lines, then the words';
      };
    }
    readClear(text, W, here, r) {
      r.spans.push(sp(W[0], 'verb'));
      r.exec = () => { this.fresh.push({ kind: 'clear', text: '' }); return 'cleared'; };
    }

    // `#land-7#t7 can someone look?`: a message to a room
    readPost(text, W, here, r) {
      const w0 = W[0];
      const room = this.path(w0.text, here);
      r.spans.push(sp(w0, room ? 'room' : 'unknown'));
      for (const w of W.slice(1)) r.spans.push(sp(w, 'text'));
      if (!room) return this.fail(r, `no room \`${w0.text}\`. From the top: ${this.kids(this.top).map((k) => '`#' + k.name + '`').join(', ')}.`) || r;
      const said = text.slice(w0.to).trim();
      if (!said) return this.fail(r, `\`${w0.text}\` is a room. To go there:`, `cd ${w0.text}`) || r;
      r.exec = () => { this.event(room, { from: this.me, what: said }, true); this.out(room === here ? 'posted here' : `posted to \`${this.roomName(room, here)}\``); };
      return r;
    }

    // `@name words`: a message to a member. What it means depends on what the member is.
    readAt(text, W, here, r) {
      const F = this.F;
      const w0 = W[0];
      const m = this.ref(w0, here, r, null, text.slice(w0.to));
      for (const w of W.slice(1)) r.spans.push(sp(w, 'text'));
      if (!m) return r;
      const name = this.say(m, here);
      const said = text.slice(w0.to).trim();
      if (m.kind === 'person' || m.kind === 'agent') {
        if (!said) { this.fail(r, 'Say something after the name:', `${w0.text} can you look?`); return r; }
        r.exec = () => {
          this.event(here, { from: this.me, what: `@${m.name} ${said}` }, true);
          if (here.access.has(m.name)) { this.out(`posted for \`${name}\``); return; }
          this.out(`posted, and \`${name}\` is outside this room. To let ${name} in: \`invite ${name}\``);
          const more = this.inviteWords(m.name, here);
          if (more) this.out(more);
          this.fix = `invite ${name}`;
        };
        return r;
      }
      if (m.kind === 'run' || (m.kind === 'step' && m.program === 'ask')) return this.readAnswer(m, name, W, here, r);
      // a program, or a run's own step: the first word is the input, the flags are its fields
      const d = F.describe(m.program);
      const ins = Object.keys(d.inputs).filter((k) => !d.inputs[k].sentBy);
      const usage = (k) => `${w0.text} ${k}${fieldsOf(d.inputs[k].type).map((f) => ` --${f.name} <${f.name}>`).join('')}`;
      const inTok = W[1];
      const inp = inTok ? d.inputs[inTok.text] : null;
      if (!inp || inp.sentBy) {
        if (inTok) r.spans[r.spans.length - W.length + 1] = sp(inTok, 'unknown');
        const state = inTok && ['status', 'state', 'ps'].includes(inTok.text);
        this.fail(r, `${inTok ? `\`${name}\` has no input \`${inTok.text}\`.` : `\`${name}\` takes an input.`} It takes \`${ins.map(usage).join('`, `')}\`.${state ? ' For its state:' : ''}`, state ? `ps ${name}` : null);
        return r;
      }
      const fields = fieldsOf(inp.type).map((f) => f.name);
      const value = {};
      const spans = [sp(inTok, 'input')];
      for (let k = 2; k < W.length; k++) {
        const w = W[k];
        if (w.text.startsWith('--') && fields.includes(w.text.slice(2)) && W[k + 1]) { spans.push(sp(w, 'flag'), sp(W[k + 1], 'value')); value[w.text.slice(2)] = W[k + 1].text.replace(/^"|"$/g, ''); k++; continue; }
        spans.push(sp(w, 'unknown'));
        this.fail(r, `\`${inTok.text}\` takes ${fields.map((f) => '`--' + f + '`').join(', ')}:`, usage(inTok.text));
      }
      r.spans = [r.spans[0], ...spans];
      if (r.err) return r;
      if (m.kind === 'step') {
        r.exec = () => {
          const x = m.job.run.send(m.name, inTok.text, value, { by: '@' + ME });
          this.out(x.ok ? `sent to \`${name}\`` : x.diagnostics.map((g) => g.message).join('; '));
        };
        return r;
      }
      const users = this.users(m);
      let filled = null;
      if (!value.head && fields.includes('head')) {
        const withHead = users.filter((u) => this.round(u.job));
        if (withHead.length === 1) { value.head = this.round(withHead[0].job); filled = withHead[0].job; }
      }
      if (fields.includes('head') && !value.head) { this.fail(r, `\`${inTok.text}\` needs a head:`, `${usage(inTok.text)}`); return r; }
      const into = users.filter((u) => value.head && this.round(u.job) === value.head);
      const notFor = users.filter((u) => !into.includes(u));
      const jn = (u) => this.say(u.job.member, here);
      if (into.length) r.hint.push(`for ${into.map(jn).join(', ')}${filled ? `, head ${value.head}` : ''}`);
      else if (notFor.length) r.hint.push(`not for ${notFor.map(jn).join(', ')}`);
      r.exec = () => {
        for (const u of into) {
          const x = u.job.run.send(u.step, inTok.text, value, { by: '@' + ME });
          this.out(x.ok ? `sent to \`${name}\`, for \`${jn(u)}\`${filled ? `: head ${value.head}` : ''}` : x.diagnostics.map((g) => g.message).join('; '));
        }
        if (into.length) return;
        const x = this.lane({ program: m.program, input: inTok.text, argText: m.argText, step: m.name, value, proc: m, onAnswer: (ev) => {
          m.last = `${ev.case}${fmtV(F, ev.value)} for ${ME}`;
          this.event(here, { from: m, what: `${ev.case}${fmtShort(F, ev.value)}` });
        } });
        if (!x.ok) { this.out(x.diagnostics.map((g) => g.message).join('; ')); return; }
        this.out(`sent to \`${name}\`${notFor.length ? `. Not for ${notFor.map((u) => `\`${jn(u)}\`: ${this.round(u.job) ? `its head is ${this.round(u.job)}` : 'it has no head yet'}`).join(', ')}` : ''}`);
      };
      return r;
    }
    // A message to a run, or to a step that asks: your answer to what it asks
    readAnswer(m, name, W, here, r) {
      const job = m.job;
      const w = this.waiting(job);
      const a = W[1];
      const ask = w && w.ask && (m.kind === 'run' || m.name === w.ask.step) ? w.ask : null;
      const hole = w && w.hole && m.kind === 'run' ? w.hole : null;
      if (!ask && !hole) { this.fail(r, `\`${name}\` asks nothing now. For its state:`, `ps ${this.say(job.member, here)}`); return r; }
      if (W[2]) { this.fail(r, 'An answer is one word:', `${W[0].text} ${a.text}`); return r; }
      if (hole) {
        const k = a && /^\d+$/.test(a.text) ? Number(a.text) : 0;
        const o = hole.options[k - 1];
        if (a) r.spans[r.spans.length - 1] = sp(a, o ? 'value' : 'unknown');
        if (!o) { this.fail(r, `\`${name}\` asks for a pick, 1 to ${hole.options.length}:`, `${W[0].text} 1`); return r; }
        r.hint.push(`fills ??? with ${o.label}`);
        r.exec = () => this.pick(job, hole, k);
        return r;
      }
      const ok = a && ['yes', 'no'].includes(a.text);
      if (a) r.spans[r.spans.length - 1] = sp(a, ok ? 'value' : 'unknown');
      if (!ok) { this.fail(r, `\`${name}\` asks: ${ask.text} Answer yes or no:`, `${W[0].text} yes`); return r; }
      r.exec = () => {
        this.out(`answered \`${name}\`: ${a.text}`);
        const x = job.run.reply(ask.step, a.text, { as: '@' + ME });
        if (!x.ok) this.out(x.diagnostics.map((g) => g.message).join('; '));
      };
      return r;
    }

    // A plain line is a program line: it starts a run.
    readFlow(text, here, r) {
      const F = this.F;
      const env = this.env();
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
      if (amp) r.spans.push({ from: amp.index, to: amp.index + 1, text: '&', role: 'op' });
      for (const h of H.holes) r.spans.push({ from: h.at, to: h.end, text: '???', role: 'hole' });
      for (const x of B.reps) {
        const [a, b] = x.anchor;
        r.spans.push({ from: a, to: b, text: text.slice(a, b), role: B.binds[x.name] ? 'process' : 'unknown' });
      }
      for (const [n, m] of Object.entries(B.binds)) r.hint.push(`@${n} -> ${this.landWord(m.room, here)}`);
      for (const p of B.problems) {
        r.hint.push(`@${p.name} -> ${p.nothing ? 'nothing' : this.landWord(this.lookup(here, p.name).room, here)}`);
        if (p.nothing) { r.nothing = true; this.fail(r, `\`${p.name}\`: nothing here or above. Start it first:`, `summon ${p.name}`); } else this.fail(r, `\`${p.name}\` is a ${p.kind}. A route goes to a program.`);
      }
      if (more) { r.hint.push('{ is open: Enter adds a line'); r.err = null; return r; }
      const noLimit = H.holes.find((h) => !h.within);
      if (noLimit) { this.fail(r, '`???` asks you, and a question needs a time limit:', text.slice(0, noLimit.end) + ' within 1h' + text.slice(noLimit.end)); return r; }
      const inProblem = (g) => B.problems.some((p) => g.from <= p.at[1] && g.to >= p.at[0]);
      const diags = (RW.same ? c.diagnostics : RW.diags(c.diagnostics)).filter((g) => g.severity === 'error' && !inProblem(g));
      if (diags.length) {
        const g = diags[0];
        const w0 = words(text)[0];
        if (g.code === 'unknown-program' && g.from <= w0.from) this.fail(r, `no program or word \`${w0.text}\`. The words:`, 'help');
        else this.fail(r, `${g.message}${g.hint && !g.fix ? ` (${g.hint})` : ''}`, g.fix ? text.slice(0, g.fix.from) + g.fix.text + text.slice(g.fix.to) : null);
        return r;
      }
      if (r.err) return r;
      if (c.kind !== 'flow' || !c.flow) { this.fail(r, `\`${text.trim().split(/\s+/)[0]}\` is not a word here. The words:`, 'help'); return r; }
      const flow = c.flow;
      if (Object.keys(flow.args).length) { this.fail(r, 'A line with `args` is a script, and this prototype does not save scripts.'); return r; }
      const lone = flow.lone ? Object.values(flow.steps)[0] : null;
      const name = flow.lone && flow.name ? flow.name : `j${this.unnamed + 1}`;
      if (F.describe(name)) { this.fail(r, `\`${name}\` is a program's name. Give the run another name:`, `${text.trim().replace(/\s+as\s+\S+\s*$/, '')} as ${name}1`); return r; }
      if (here.members.has(name) || this.kid(here, name)) { this.fail(r, `\`${name}\` is taken here. Give the run a name:`, `${text.trim().replace(/\s+as\s+\S+\s*$/, '')} as ${name}2`); return r; }
      if (lone && F.describe(lone.program) && F.describe(lone.program).script && lone.program === 'land') return this.readLand(text, r, lone, name, here);
      const holeFrom = (h) => { const rt = flow.routes.find((x) => x.sends.some((s) => s.to === h.step)); return rt ? rt.from : '?'; };
      for (const h of H.holes) r.hint.push(`??? asks you when ${holeFrom(h)} answers ${h.answer}`);
      r.exec = () => {
        if (!flow.lone || !flow.name) this.unnamed++;
        const x = this.startRun({ flow, name, from: here, binds: B.binds, holes: H.holes.map((h) => ({ ...h, from: holeFrom(h) })), line: text.trim() });
        if (!x.ok) { this.out(x.message); return; }
        this.notice(x.job, 'started', (n) => `started \`${n}\``, { echo: true });
      };
      return r;
    }
    readLand(text, r, st, name, here) {
      const F = this.F;
      const L = this.bindNames(LAND_SRC, here);
      for (const [n, m] of Object.entries(L.binds)) r.hint.push(`@${n} -> ${this.landWord(m.room, here)}`);
      for (const p of L.problems) r.hint.push(`@${p.name} -> nothing`);
      if (L.problems.length) {
        const p = L.problems[0];
        r.nothing = true;
        this.fail(r, `land needs \`${p.name}\`, and there is nothing by that name here or above. Start it first:`, `summon ${p.name}${p.name === 'review' ? ' --by @scout' : ''}`);
        return r;
      }
      const args = Object.fromEntries(Object.entries(st.args).map(([k, x]) => [k, x.value]));
      r.exec = () => {
        const lc = F.check(rewrite(LAND_SRC, L.reps).text, this.env());
        if (!lc.flow) { this.out(`land did not check: ${lc.diagnostics.filter((g) => g.severity === 'error').map((g) => g.message).join('; ')}`); return; }
        const x = this.startRun({ flow: lc.flow, name, from: here, binds: L.binds, line: text.trim(), args });
        if (!x.ok) { this.out(x.message); return; }
        this.notice(x.job, 'started', (n) => `started \`${n}\``, { echo: true });
      };
      return r;
    }

    // ── what the two dim lines under the prompt say ──
    // The next useful line for an empty prompt: Tab takes it.
    suggestion() {
      if (this.fix) return { line: this.fix, note: '' };
      if (this.here.unseen) return { line: 'log', note: `${this.here.unseen} new here` };
      if (!this.here.members.size && !this.kids(this.here).length && !this.here.log.length) return { line: 'summon ci', note: 'this room is empty' };
      return null;
    }
    status() {
      const running = this.jobs.filter((j) => j.run.status === 'running');
      const waits = running.filter((j) => this.waiting(j)).map((j) => this.say(j.member));
      const news = this.rooms.filter((x) => x !== this.here && x.unseen).map((x) => ({ room: this.roomName(x), n: x.unseen }));
      return { running: running.length, waits, news, clock: `${stamp(this.t)}${this.clockOn ? '' : ', clock off'}` };
    }
    // what Tab offers for the word under the cursor
    candidates(text, at) {
      const before = text.slice(0, at);
      const pre = (/\S*$/.exec(before) || [''])[0];
      const prior = words(before.slice(0, before.length - pre.length));
      const prev = prior.length ? prior[prior.length - 1].text : '';
      const here = this.here;
      const names = () => { const seen = new Set(); const out = []; for (const x of this.chain(here)) for (const n of x.members.keys()) if (!seen.has(n)) { seen.add(n); out.push(n); } return out; };
      const progs = this.F.programs().filter((p) => p.host !== 'acp' && p.name !== 'ask').map((p) => p.name);
      let items;
      if (prev === '|') items = ['where', 'get', 'count', 'json'];
      else if (pre.startsWith('#')) items = this.rooms.map((x) => this.abs(x));
      else if (pre.includes('@')) { const a = pre.slice(0, pre.lastIndexOf('@')); const room = a ? this.path(a, here) : null; items = (a ? (room ? [...room.members.keys()] : []) : names()).map((n) => `${a}@${n}`); }
      else if (prev === 'cd' || prev === 'in') items = [...this.kids(here).map((k) => k.name), '..'];
      else if (['dismiss', 'stop', 'ps', 'invite', 'awkward'].includes(prev)) items = names();
      else if (prev === 'summon') items = progs.filter((p) => !this.F.describe(p).script);
      else if (!prior.length) items = [...Object.keys(this.verbs), ...progs, ...names().filter((n) => here.members.get(n) && here.members.get(n).kind === 'run')];
      else items = [];
      return { pre, items: [...new Set(items)].filter((x) => x.startsWith(pre) && x !== pre) };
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
        <div class="vb-log"></div>
        <div class="vb-prompt"><span class="vb-ps" aria-hidden="true"></span><div class="vb-box"><pre aria-hidden="true"></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" rows="1" aria-describedby="vb-hint"></textarea></div></div>
        <div class="vb-under"><div class="vb-hint" id="vb-hint"></div><div class="vb-status"></div></div>
        <div class="vb-sr" role="status" aria-live="polite"></div>
      </div>`;
    const $ = (s) => root.querySelector(s);
    const pane = $('.vb');
    const log = $('.vb-log');
    const input = $('textarea');
    const hl = $('.vb-box pre');
    const ps = $('.vb-prompt .vb-ps');
    const hint = $('.vb-hint');
    const status = $('.vb-status');
    const sr = $('.vb-sr');
    const W = new World(F);
    W.clockOn = true;
    const history = [];
    let hIndex = 0;
    let draft = '';
    let offered = null; // what Tab last listed, until the next key
    let started = false;
    let hintTimer = null;
    let lastSaid = '';

    const promptText = () => `${W.abs(W.here)} $`;
    const announce = (text) => {
      if (!text) return;
      sr.textContent = text === lastSaid ? text + ' ' : text;
      lastSaid = sr.textContent;
    };
    const toBottom = () => { pane.scrollTop = pane.scrollHeight; };
    const tableEl = (head, rows, wordsLast) => {
      const t = document.createElement('table');
      t.className = 'vb-t';
      t.innerHTML = `${head ? `<thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>` : ''}<tbody>${rows.map((row) => `<tr>${row.map((c, i) => (i === 0 && !head ? `<th scope="row">${esc(c)}</th>` : `<td${wordsLast && i === row.length - 1 ? ' class="vb-words"' : ''}>${wordsLast && i === row.length - 1 ? prose(c) : esc(c)}</td>`)).join('')}</tr>`).join('')}</tbody>`;
      return t;
    };
    const append = (e) => {
      if (e.kind === 'clear') { log.innerHTML = ''; return; }
      let el;
      if (e.kind === 'table') el = tableEl(e.head, e.rows, false);
      else if (e.kind === 'pairs') el = tableEl(null, e.rows, false);
      else if (e.kind === 'opts') el = tableEl(null, e.rows, true);
      else {
        el = document.createElement('div');
        if (e.kind === 'typed') { el.className = 'vb-l vb-typed'; el.innerHTML = e.html; }
        else if (e.kind === 'ev' || e.kind === 'lines') { el.className = 'vb-l vb-ev'; el.textContent = e.text; }
        else { el.className = 'vb-l vb-out'; el.innerHTML = e.html; }
      }
      if (e.wait) { el.classList.add('vb-wait'); el.waitsOn = e.wait; }
      log.appendChild(el);
      while (log.children.length > 1500) log.removeChild(log.firstChild);
    };
    // the accent marks only what waits on you now: a question that is answered goes gray
    const settle = () => { for (const el of log.querySelectorAll('.vb-wait')) if (!W.waiting(el.waitsOn)) el.classList.remove('vb-wait'); };

    const hintFor = (text, a) => {
      if (offered) return { html: offered.map((x) => `<code>${esc(x)}</code>`).join('  '), text: offered.join(', ') };
      if (!text.trim()) {
        const s = W.suggestion() || (started ? null : { line: 'help', note: '' });
        return s ? { html: `Tab  <code>${esc(s.line)}</code>${s.note ? `  ${esc(s.note)}` : ''}`, text: `Tab: ${s.line}${s.note ? `, ${s.note}` : ''}`, line: s.line } : { html: '', text: '' };
      }
      if (a.err) {
        const c = W.candidates(text, text.length);
        if (c.items.length) return { html: c.items.slice(0, 8).map((x) => `<code>${esc(x)}</code>`).join('  '), text: c.items.slice(0, 8).join(', ') };
      }
      if (a.err && !a.nothing) return { html: `${prose(a.err.msg)}${a.err.fix ? ` <code>${esc(a.err.fix)}</code>` : ''}`, text: `${plain(a.err.msg)} ${a.err.fix || ''}` };
      return { html: a.hint.map((h) => `<code>${esc(h)}</code>`).join('   '), text: a.hint.join(', ') };
    };
    let shownHint = { html: '', text: '' };
    const sync = () => {
      const text = input.value;
      const a = W.read(text);
      hl.innerHTML = paint(text, a.spans) + '\n';
      ps.innerHTML = [esc(promptText()), ...text.split('\n').slice(1).map(() => `${' '.repeat(Math.max(1, promptText().length - 1))}&gt;`)].join('\n');
      input.setAttribute('aria-label', `prompt, in ${W.abs(W.here)}`);
      shownHint = hintFor(text, a);
      hint.innerHTML = shownHint.html;
      const s = W.status();
      status.innerHTML = [
        s.running ? `${s.running} running` : 'nothing running',
        s.waits.length ? `<span class="vb-wait"><code>${s.waits.map(esc).join('</code>, <code>')}</code> ${s.waits.length === 1 ? 'waits' : 'wait'} on you</span>` : '',
        ...s.news.map((x) => `<code>${esc(x.room)}</code> ${x.n} new`),
        esc(s.clock),
      ].filter(Boolean).join('  ·  ');
      settle();
      return a;
    };
    // a hint is said once typing rests, so a screen reader hears where a name lands before Enter
    const sayHintSoon = () => {
      clearTimeout(hintTimer);
      hintTimer = setTimeout(() => { if (input.value.trim() && shownHint.text) announce(shownHint.text); }, 700);
    };

    const unsub = W.on((fresh) => {
      const stick = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 80;
      for (const e of fresh) append(e);
      const loud = fresh.filter((e) => e.loud).map((e) => e.sr || e.text);
      if (loud.length && !W.capture) announce(loud.join('. '));
      sync();
      if (stick) toBottom();
    });

    const enter = () => {
      const text = input.value;
      const a = W.read(text);
      clearTimeout(hintTimer);
      offered = null;
      W.fresh.push({ kind: 'typed', html: `<span class="vb-ps">${esc(promptText())}</span> ${paint(text, a.spans)}`, text: `${promptText()} ${text}` });
      input.value = '';
      if (!text.trim()) { W.notify(); toBottom(); return; }
      if (history[history.length - 1] !== text) history.push(text);
      hIndex = history.length;
      draft = '';
      started = true;
      W.fix = null;
      W.notify();
      W.capture = [];
      let said = null;
      if (a.err) W.refuse(a.err);
      else if (a.exec) said = a.exec();
      else W.refuse({ msg: 'Nothing to run. The words:', fix: 'help' });
      W.notify();
      const made = W.capture;
      W.capture = null;
      const first = made.find((e) => e.kind !== 'ev') || made[0];
      if (typeof said !== 'string') said = first ? (first.sr ? `${text.trim().split(/\s+/)[0]}: ${first.sr}` : made.filter((e) => e.kind === 'out').map((e) => e.text).join(' ') || first.text) : 'done';
      announce(said);
      toBottom();
    };

    const complete = () => {
      const text = input.value;
      const a = W.read(text);
      const at = input.selectionStart;
      const c = W.candidates(text, at);
      if (!c.items.length && a.err && a.err.fix) { input.value = a.err.fix; input.setSelectionRange(input.value.length, input.value.length); sync(); announce(input.value); return; }
      if (c.items.length === 1) {
        const cut = at - c.pre.length;
        input.value = text.slice(0, cut) + c.items[0] + ' ' + text.slice(at);
        input.setSelectionRange(cut + c.items[0].length + 1, cut + c.items[0].length + 1);
        sync();
        return;
      }
      if (c.items.length) { offered = c.items.slice(0, 12); sync(); announce(offered.join(', ')); }
    };

    const onKey = (e) => {
      const had = offered;
      offered = null;
      if (e.key === 'Tab' && !e.shiftKey) {
        // Tab completes when there is something to complete. On an empty line with no dim line to take, it moves focus.
        if (!input.value.trim()) {
          if (!shownHint.line) { if (had) sync(); return; }
          e.preventDefault();
          input.value = shownHint.line;
          input.setSelectionRange(input.value.length, input.value.length);
          W.fix = null;
          sync();
          announce(input.value);
          return;
        }
        e.preventDefault();
        complete();
        return;
      }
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
      if (e.key === 'Escape' || (e.key === 'c' && e.ctrlKey)) { e.preventDefault(); input.value = ''; W.fix = null; started = true; sync(); return; }
      if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); log.innerHTML = ''; return; }
      if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); pane.scrollTop += (e.key === 'PageUp' ? -1 : 1) * Math.max(40, pane.clientHeight - 60); return; }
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
        return;
      }
      if (had) sync();
    };
    const onInput = () => { sync(); toBottom(); sayHintSoon(); };
    const onUp = () => { if (!String(window.getSelection && window.getSelection())) input.focus(); };
    input.addEventListener('keydown', onKey);
    input.addEventListener('input', onInput);
    root.addEventListener('mouseup', onUp);

    sync();
    input.focus();
    const timer = setInterval(() => { if (W.clockOn) W.tick(); }, 1000);

    root.__roomsB = W; // for a test harness: the world behind the screen
    return () => {
      clearInterval(timer);
      clearTimeout(hintTimer);
      unsub();
      for (const j of W.jobs) if (j.run.status === 'running') j.run.stop('the page switched variants');
      input.removeEventListener('keydown', onKey);
      input.removeEventListener('input', onInput);
      root.removeEventListener('mouseup', onUp);
      style.remove();
      delete root.__roomsB;
    };
  };

  window.Variants = window.Variants || {};
  window.Variants.B = { name: 'plain terminal', mount, World };
})();
