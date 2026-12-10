// PROTOTYPE, never merged: fabsh's workbench. One room, one flow, built by hand next to a fake person and a fake agent.
// Everything lives in memory. The brain's whole state is the plain object S, so "restart the brain" is a real
// round trip through JSON. Nothing here is a design for the real shell; it exists to feel the rules.
(() => {
  'use strict';

  const ROOM = '/project/kamp-us/land-7';
  const PROJECT = '/project/kamp-us';
  const ME = 'owner';
  // ?speed=8 runs the clock and the fake actors faster, so a check can walk every case quickly.
  const SPEED = Math.max(0.25, Number(new URLSearchParams(location.search).get('speed')) || 1);

  // ── what each program declares: its arguments, its inputs, and the answers it is always in one of ──
  // busy: the step is working by itself. idle: it waits for an input. Every other answer rests, and a
  // resting answer that no edge takes is a hole.
  const P = {
    build: { args: { ticket: 'number' }, inputs: { fix: ['notes'] }, answers: { working: [], pushed: ['head'], stuck: [] }, busy: ['working'], idle: [], first: 'working', rate: 0.04 },
    review: { args: { by: 'who' }, inputs: { check: ['head'] }, answers: { waiting: [], reviewing: [], approved: ['head'], changes: ['notes'] }, busy: ['reviewing'], idle: ['waiting'], first: 'waiting', rate: 0.03 },
    ci: { args: {}, inputs: { check: ['head'] }, answers: { waiting: [], running: [], green: ['sha'], red: ['failed', 'log'] }, busy: ['running'], idle: ['waiting'], first: 'waiting', rate: 0.012 },
    fmt: { args: {}, inputs: { fix: ['log'] }, answers: { waiting: [], fixed: [] }, busy: [], idle: ['waiting'], first: 'waiting', rate: 0.008 },
    deploy: { args: {}, inputs: { run: ['head'] }, answers: { waiting: [], deployed: ['head'] }, busy: [], idle: ['waiting'], first: 'waiting', rate: 0.01 },
    tracker: { args: {}, inputs: { select: ['issue'] }, answers: { selected: ['issue'] }, busy: [], idle: [], first: 'selected', rate: 0 },
    ticket: { args: {}, inputs: { show: ['issue'] }, answers: { showing: ['issue'] }, busy: [], idle: [], first: 'showing', rate: 0 },
  };
  const SAMPLE_ARG = { ticket: '7', by: '@scout' };
  const WORDS = ['ps', 'edges', 'stop', 'release', 'save', 'help', 'y', 'n'];

  // ── the brain's state: plain data, nothing else ──
  const fresh = () => ({
    clock: 0, seq: 0, nextPid: 41, nextId: 1,
    people: {
      owner: { kind: 'person', here: true },
      ada: { kind: 'person', here: true },
      scout: { kind: 'agent', of: 'owner', here: true },
      fabrikalfa: { kind: 'agent', of: null, here: true },
    },
    steps: [], names: {}, edges: [], holes: [], jobs: [], log: [], reviews: {}, headTicket: {}, sent: [],
    counts: { commands: 0, refused: 0, words: 0 },
  });
  let S = fresh();
  let down = false; // true while the brain restarts

  // ── small helpers ──
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const stamp = () => new Date().toTimeString().slice(0, 8);
  const money = (n) => `$${n.toFixed(2)}`;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;
  const val = (v) => (/^[\w.@/-]+$/.test(String(v)) ? String(v) : `"${v}"`);
  const showFields = (f) => { const ks = Object.keys(f || {}); return ks.length ? ` { ${ks.map((k) => `${k}: ${val(f[k])}`).join(', ')} }` : ''; };
  const showDecl = (fs) => (fs.length ? `{ ${fs.join(', ')} }` : 'nothing');
  const ans = (name, fields) => `\`${name}${showFields(fields)}\``;
  const mkHead = (ticket, n) => ((Math.imul(ticket + 3, 2654435761) ^ Math.imul(n, 40503 * 977)) >>> 0).toString(16).padStart(8, '0').slice(0, 6);
  const lev = (a, b) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  };
  const nearest = (w, options) => {
    let best = null; let bd = 99;
    for (const o of options) { const d = o.startsWith(w) && w.length >= 2 ? 0.5 : lev(w, o); if (d < bd) { bd = d; best = o; } }
    return best && bd <= (w.length > 5 ? 2 : 1) ? best : null;
  };

  // ── who is here, and what a name refers to ──
  const canAct = (who) => { const p = S.people[who]; return !!p && p.here && (!p.of || S.people[p.of].here); };
  const whyNot = (who) => { const p = S.people[who]; return p && !p.here ? `${who} is no longer in ${PROJECT}` : `${p.of}, whose agent ${who} is, is no longer in ${PROJECT}`; };
  const byPid = (pid) => S.steps.find((s) => s.pid === pid);
  const top = () => S.steps.filter((s) => !s.parent);
  const label = (s) => s.name || s.pid;
  const resolve = (ref) => { const n = S.names[ref]; if (n) return byPid(n.pid) || null; const s = byPid(ref); return s && !s.parent ? s : null; };
  const kindOf = (name) => { const p = S.people[name]; if (p) return p.here ? p.kind : 'gone'; return resolve(name) ? 'process' : null; };
  const declOf = (s) => {
    if (!s.kids) return P[s.prog];
    const a = P[byPid(s.kids[0]).prog]; const z = P[byPid(s.kids[s.kids.length - 1]).prog];
    return { inputs: a.inputs, answers: z.answers, busy: z.busy, idle: z.idle };
  };
  const rests = (s, name) => { const d = declOf(s); return !d.busy.includes(name) && !d.idle.includes(name); };
  const fit = (answerFields, inputFields) => inputFields.every((f) => answerFields.includes(f));
  const pick = (fields, names) => Object.fromEntries(names.map((n) => [n, fields[n]]));
  const spentOf = (s) => (s.kids ? s.kids.reduce((n, k) => n + byPid(k).spent, 0) : s.spent);
  const isBusy = (s) => (s.kids ? s.kids.some((k) => byPid(k).busy) : s.busy);
  const edgeText = (e) => `@${e.from.ref}: ${e.answer} -> @${e.to.ref}.${e.input}`;
  // every input in the room that an answer of this step would fit
  const fitsFor = (s, answer) => {
    const af = declOf(s).answers[answer] || []; const out = [];
    for (const t of top()) { if (t === s || t.ended) continue; for (const [input, f] of Object.entries(declOf(t).inputs)) if (fit(af, f)) out.push({ step: t, input }); }
    return out;
  };
  const fitsText = (list) => (list.length ? `fits: ${list.map((x) => `\`@${label(x.step)}.${x.input}\``).join(', ')}` : 'fits: nothing in the room yet');
  const freeName = (base) => { if (!S.names[base] && !S.people[base]) return base; for (let i = 2; ; i++) if (!S.names[base + i]) return base + i; };

  // ── the room's log. Each line is rendered when it is written, so a later rename never rewrites the past ──
  let dirty = true;
  const hl = (s, live) => String(s).split(/(@[A-Za-z][\w-]*(?:\.\d+)?|--[\w-]+|->|\||\/project\/[\w/-]+)/g).map((t, i) => {
    if (i % 2 === 0) return esc(t);
    if (t[0] === '@') { const k = kindOf(t.slice(1)); return `<span class="${k ? `r-${k}` : live ? 'r-unknown' : ''}">${esc(t)}</span>`; }
    if (t[0] === '/') return `<span class="r-room">${esc(t)}</span>`;
    return `<span class="${t.startsWith('--') ? 'r-flag' : 'r-op'}">${esc(t)}</span>`;
  }).join('');
  const rich = (s) => String(s).split('`').map((t, i) => (i % 2 ? `<code>${hl(t)}</code>` : esc(t))).join('');
  const whoClass = (who) => { const k = kindOf(who); return k ? `r-${k}` : ''; };
  const log = (e) => {
    const who = e.who || 'fabsh';
    let body;
    if (e.k === 'typed') body = hl(e.line);
    else if (e.k === 'say') body = `<span class="r-op">#</span>${rich(e.line.slice(1)).replace(/(^|[\s(])@([A-Za-z][\w-]*)/g, (m, pre, n) => { const k = kindOf(n); return k ? `${pre}<span class="r-${k}">@${n}</span>` : m; })}`;
    else if (e.k === 'no') body = `<span class="lab">refused</span> ${rich(e.text)}${e.fix ? `\n<span class="lab2">${esc(e.fixNote || 'this line would work')}</span>  <code class="fixline">${hl(e.fix)}</code>` : ''}`;
    else if (e.k === 'table') body = `<table class="tbl">${e.head ? `<tr>${e.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>` : ''}${e.rows.map((r) => `<tr>${r.map((c) => (typeof c === 'string' ? `<td>${hl(c)}</td>` : `<td class="${c.c}"${c.span ? ` colspan="${c.span}"` : ''}>${hl(c.t)}</td>`)).join('')}</tr>`).join('')}</table>`;
    else if (e.k === 'file') body = `<div class="fab"><div class="fn">${esc(e.name)}</div><pre>${hl(e.text)}</pre></div>`;
    else body = rich(e.text);
    S.log.push({ k: e.k, t: stamp(), who, wc: e.k === 'hole' ? '' : whoClass(who), html: body });
    dirty = true;
  };
  const out = (text) => log({ k: 'out', text });

  // ── steps, answers, edges, holes ──
  const work = (s, ms, then, data) => S.jobs.push({ at: S.clock + ms, pid: s.pid, then, data });
  const cancel = (s) => { S.jobs = S.jobs.filter((j) => j.pid !== s.pid); };
  const dropHoles = (pid) => { S.holes = S.holes.filter((h) => h.pid !== pid); };
  const note = (t, text) => log({ k: 'ev', who: label(t), text });

  function newStep(prog, args, text, who, parent) {
    const s = { pid: `kamp.${S.nextPid++}`, name: null, prog, args, text, by: who, at: stamp(), answer: null, entry: 0, busy: false, spent: 0, ended: false, parent: parent || null, kids: null, pipes: null, mem: {} };
    S.steps.push(s);
    return s;
  }

  // A step enters an answer. It is always in exactly one.
  function enter(s, name, fields = {}, o = {}) {
    const was = s.answer && s.answer.name;
    s.answer = { name, fields }; s.entry = ++S.seq; s.busy = P[s.prog].busy.includes(name);
    let e = s; // the step the room sees: a pipe's last step speaks for the pipe
    if (s.parent) {
      const par = byPid(s.parent); const i = par.kids.indexOf(s.pid);
      if (i < par.kids.length - 1) {
        const pipe = par.pipes[i]; const next = byPid(par.kids[i + 1]);
        if (!o.quiet && pipe.answer === name) ON[next.prog][pipe.input](next, pick(fields, P[next.prog].inputs[pipe.input]), par);
        return;
      }
      par.answer = { name, fields: { ...fields } }; par.entry = s.entry; e = par;
    }
    if (o.quiet) return;
    dropHoles(e.pid);
    if (!o.silent) log({ k: 'ev', who: label(e), text: `${ans(name, fields)}${was && was !== name ? `  was ${was}` : ''}` });
    settle(e);
  }

  // Every wired edge that listens to this answer fires. If none takes it, and the step rests there, it is a hole.
  function settle(s) {
    let took = false;
    for (const e of S.edges.slice()) if (e.state === 'wired' && e.from.pid === s.pid && e.answer === s.answer.name) took = fire(e, s) || took;
    if (!took && !s.ended && rests(s, s.answer.name)) openHole(s);
  }

  // An edge fires once for each time its step enters the answer, with its author's rights, checked now.
  function fire(e, s) {
    if (e.firedEntry === s.entry) return e.lastOk;
    e.firedEntry = s.entry; e.lastOk = false;
    const text = edgeText(e);
    if (!canAct(e.by)) {
      e.refused = whyNot(e.by);
      log({ k: 'no', who: 'edge', text: `\`${text}\` did not fire. ${e.by} wired it, and ${e.refused}. An edge fires with its author's rights, checked when it fires. It stays wired.`, fix: text, fixNote: 'to take it over, wire it yourself' });
      return false;
    }
    const t = byPid(e.to.pid);
    if (!t || t.ended) {
      e.refused = `${e.to.ref} has ended`;
      log({ k: 'no', who: 'edge', text: `\`${text}\` did not fire: ${e.refused}.` });
      return false;
    }
    const fields = pick(s.answer.fields, declOf(t).inputs[e.input]);
    e.fired++; e.refused = null; e.lastOk = true;
    log({ k: 'ev', who: 'edge', text: `\`${text}\` fired as ${e.by}${e.yesBy ? ` (yes by ${e.yesBy})` : ''}: ${label(t)} got \`${e.input}${showFields(fields)}\`` });
    if (S.holes.some((h) => h.pid === s.pid)) { dropHoles(s.pid); out(`Hole closed: the edge took ${label(s)}'s \`${e.answer}\`.`); }
    deliver(t, e.input, fields);
    return true;
  }

  function deliver(t, input, fields) {
    const k = t.kids ? byPid(t.kids[0]) : t;
    ON[k.prog][input](k, fields, t);
  }

  function openHole(s) {
    S.holes.push({ id: S.nextId++, pid: s.pid, answer: s.answer.name, fields: s.answer.fields, entry: s.entry, at: stamp() });
    log({ k: 'hole', who: 'hole', text: `${label(s)} answered ${ans(s.answer.name, s.answer.fields)} and nothing takes it. It waits for anyone here. ${fitsText(fitsFor(s, s.answer.name))}` });
  }

  // An edge wired late fires at once only if its step is still in that answer.
  function fireLate(e) {
    const s = byPid(e.from.pid);
    if (!s || s.ended) return out(`${e.from.ref} has ended, so this edge has nothing to listen to.`);
    if (s.answer.name !== e.answer) return out(`${label(s)} is in \`${s.answer.name}\` now, so the edge fires the next time ${label(s)} answers \`${e.answer}\`.`);
    out(`${label(s)} is still in \`${e.answer}\`, so the edge fires now, once.`);
    e.firedEntry = null;
    fire(e, s);
  }

  // ── the fake programs. Deterministic, so every case can be repeated ──
  const START = {
    build: (s, o) => { s.mem = { pushes: 0 }; enter(s, 'working', {}, o); work(s, 3000, 'push'); },
    review: (s, o) => { s.mem = { verdicts: {} }; enter(s, 'waiting', {}, o); },
    ci: (s, o) => { s.mem = { runs: 0 }; enter(s, 'waiting', {}, o); },
    fmt: (s, o) => enter(s, 'waiting', {}, o),
    deploy: (s, o) => enter(s, 'waiting', {}, o),
    tracker: (s, o) => enter(s, 'selected', { issue: 7 }, o),
    ticket: (s, o) => enter(s, 'showing', { issue: o.quiet ? 'none' : 7 }, o),
  };
  const ON = {
    build: { fix: (s, f) => { s.mem.notes = f.notes; cancel(s); enter(s, 'working'); work(s, 3000, 'push'); } },
    review: { check: (s, f, t) => {
      if (s.mem.verdicts[f.head]) return note(t, `already answered \`${s.mem.verdicts[f.head]}\` for head \`${f.head}\`, so there is nothing new to review`);
      if (s.busy && s.mem.current === f.head) return note(t, `is already reviewing head \`${f.head}\``);
      cancel(s); s.mem.current = f.head; enter(s, 'reviewing'); work(s, 2500, 'verdict', { head: f.head });
    } },
    ci: { check: (s, f, t) => {
      if (s.busy && s.mem.current === f.head) return note(t, `is already running on head \`${f.head}\``);
      cancel(s); s.mem.current = f.head; enter(s, 'running'); work(s, 2500, 'result', { head: f.head });
    } },
    fmt: { fix: (s, f, t) => { cancel(s); s.busy = true; note(t, 'is fixing the format'); work(s, 1500, 'fixed'); } },
    deploy: { run: (s, f, t) => {
      if (s.mem.done === f.head) return note(t, `already deployed head \`${f.head}\``);
      if (s.busy && s.mem.current === f.head) return note(t, `is already deploying head \`${f.head}\``);
      cancel(s); s.busy = true; s.mem.current = f.head; note(t, `is deploying head \`${f.head}\``); work(s, 2000, 'deployed', { head: f.head });
    } },
    tracker: { select: (s, f, t) => (String(s.answer.fields.issue) === String(f.issue) ? note(t, `already has issue ${f.issue} selected`) : enter(s, 'selected', { issue: f.issue })) },
    ticket: { show: (s, f, t) => (String(s.answer.fields.issue) === String(f.issue) ? note(t, `is already showing issue ${f.issue}`) : enter(s, 'showing', { issue: f.issue })) },
  };
  const DONE = {
    push: (s) => {
      const n = ++s.mem.pushes;
      if (Number(s.args.ticket) === 13) return enter(s, 'stuck');
      const h = mkHead(Number(s.args.ticket), n); S.headTicket[h] = s.args.ticket;
      enter(s, 'pushed', { head: h });
    },
    // the first review of a ticket answers changes, the next approved
    verdict: (s, d) => {
      const tk = S.headTicket[d.head] || 'other'; const n = (S.reviews[tk] = (S.reviews[tk] || 0) + 1);
      const name = n === 1 ? 'changes' : 'approved'; s.mem.verdicts[d.head] = name;
      enter(s, name, n === 1 ? { notes: 'rename fetchAll' } : { head: d.head });
    },
    // the first ci run answers red, the next green
    result: (s, d) => { const n = ++s.mem.runs; if (n === 1) enter(s, 'red', { failed: 'lint', log: 'lint.log' }); else enter(s, 'green', { sha: d.head }); },
    fixed: (s) => enter(s, 'fixed'),
    deployed: (s, d) => { s.mem.done = d.head; enter(s, 'deployed', { head: d.head }); },
  };

  function tick(dt) {
    if (down) return;
    S.clock += dt;
    for (const s of S.steps) if (s.busy && !s.ended) s.spent += (P[s.prog].rate * dt) / 1000;
    for (;;) {
      const due = S.jobs.filter((j) => j.at <= S.clock).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      S.jobs.splice(S.jobs.indexOf(due), 1);
      const s = byPid(due.pid);
      if (s && !s.ended) DONE[due.then](s, due.data);
    }
  }

  // After a restart, an edge fires only if it has not yet fired for the answer its step is in.
  function reconcile() {
    let n = 0;
    for (const s of top()) {
      if (s.ended || !s.answer) continue;
      for (const e of S.edges) if (e.state === 'wired' && e.from.pid === s.pid && e.answer === s.answer.name && e.firedEntry !== s.entry) { fire(e, s); n++; }
    }
    return n;
  }

  // ── reading a line. plan() changes nothing: it says what the line would do, or why it is refused and
  //    which line would work. Enter runs the plan; the dim line under the prompt only shows it. ──
  const no = (why, fix, code, fixNote) => ({ ok: false, why, fix: fix || null, code: code || null, fixNote: fixNote || null });
  const ok = (hint, run) => ({ ok: true, hint, run });
  const lex = (s) => {
    const toks = []; const re = /"([^"]*)"?|'([^']*)'?|(->)|(\|)|([^\s|"']+)/g; let m;
    while ((m = re.exec(s))) toks.push({ raw: m[0], v: m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[0], q: m[1] !== undefined || m[2] !== undefined });
    return toks;
  };
  const flagsOf = (toks) => {
    const flags = []; const rest = [];
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t.q || !t.v.startsWith('--')) { rest.push(t); continue; }
      const n = toks[i + 1];
      if (n && (n.q || !n.v.startsWith('--'))) { flags.push({ k: t.v.slice(2), v: n.v, raw: n.raw }); i++; } else flags.push({ k: t.v.slice(2), v: null, raw: '' });
    }
    return { flags, rest };
  };
  // given flags, repaired to the declared ones: a near miss is moved over, a missing one gets a sample
  const repair = (flags, need, sample) => {
    const r = {};
    for (const f of flags) if (need.includes(f.k) && f.raw) r[f.k] = f.raw;
    for (const f of flags) if (!need.includes(f.k)) { const near = nearest(f.k, need) || need.find((k) => r[k] == null); if (near && r[near] == null && f.raw) r[near] = f.raw; }
    for (const k of need) if (r[k] == null) r[k] = sample(k);
    return need.map((k) => `--${k} ${r[k]}`).join(' ');
  };
  const sampleField = (f) => {
    if (f === 'head') { for (const s of top().slice().reverse()) if (s.answer && s.answer.fields.head) return s.answer.fields.head; return mkHead(7, 1); }
    return f === 'issue' ? '7' : '"…"';
  };
  const aKind = (name) => (S.people[name].kind === 'agent' ? 'an agent' : 'a person');
  const stepsList = () => { const l = top().filter((s) => !s.ended).map((s) => `\`${label(s)}\``); return l.length ? `Steps here: ${l.join(', ')}.` : 'No step runs here yet.'; };
  const inputsList = (d) => Object.entries(d.inputs).map(([k, f]) => `\`${k} ${showDecl(f)}\``).join(', ');
  const answersList = (d) => Object.entries(d.answers).map(([k, f]) => `\`${k}${f.length ? ` ${showDecl(f)}` : ''}\``).join(', ');
  const exampleEdge = () => {
    for (const s of top()) { if (s.ended) continue; for (const a of Object.keys(declOf(s).answers)) { const f = fitsFor(s, a)[0]; if (f) return `@${label(s)}: ${a} -> @${label(f.step)}.${f.input}`; } }
    return null;
  };
  const byHand = (h, x) => `@${label(x.step)} ${x.input} ${declOf(x.step).inputs[x.input].map((f) => `--${f} ${val(h.fields[f])}`).join(' ')}`;

  function plan0(raw, who) {
    const line = raw.trim();
    if (!line) return no('nothing was typed.');
    if (line[0] === '#') return planWords(line, who);
    const toks = lex(line);
    if (line[0] === '@') return /^@[^\s:]*\s*:/.test(line) || toks.some((t) => !t.q && t.v.includes('->')) ? planEdge(line, who) : planCommand(line, who);
    if (toks.some((t) => !t.q && t.v === '|')) return planPipe(toks, who);
    const w = toks[0].v;
    if (SHELL[w]) return SHELL[w](toks.slice(1), who);
    if (P[w]) return planStart(toks, who);
    const near = nearest(w, [...Object.keys(P), ...WORDS]);
    return no(`\`${w}\` is not a program or a word the shell knows${near ? `. Did you mean \`${near}\`?` : ''}. A plain line is never a message: words for the room start with \`#\`.`, near ? [near, ...toks.slice(1).map((t) => t.raw)].join(' ') : `# ${line}`, 'unknown', near ? null : 'to say it to the room');
  }
  // "Refusals teach": a refusal only shows a line that plan() itself accepts.
  function plan(raw, who) {
    const p = plan0(raw, who);
    if (p.ok || !p.fix) return p;
    let f = p.fix;
    for (let i = 0; i < 3 && f; i++) { const q = plan0(f, who); if (q.ok) break; f = q.fix; if (i === 2) f = null; }
    p.fix = f;
    return p;
  }

  function readCall(toks, allowAs) {
    let name = null; let body = toks;
    const ai = toks.findIndex((t) => !t.q && t.v === 'as');
    if (ai >= 0) {
      const head = toks.slice(0, ai).map((t) => t.raw).join(' ');
      if (!allowAs) return no('`as` names the whole pipe, so it goes once, at the end of the line.');
      if (ai !== toks.length - 2 || ai === 0) return no('`as` takes one name and ends the line, like `build --ticket 7 as b`.', head ? `${head} as ${toks[ai + 1] ? toks[ai + 1].v : freeName('b')}` : null);
      name = toks[ai + 1].v; body = toks.slice(0, ai);
    }
    const prog = body[0].v; const d = P[prog]; const tail = name ? ` as ${name}` : '';
    if (!d) { const near = nearest(prog, Object.keys(P)); return no(`\`${prog}\` is not a program here. Programs: ${Object.keys(P).join(', ')}.`, near ? [near, ...body.slice(1).map((t) => t.raw)].join(' ') + tail : null); }
    const need = Object.keys(d.args);
    const { flags, rest } = flagsOf(body.slice(1));
    const fixed = [prog, repair(flags, need, (k) => SAMPLE_ARG[k])].filter(Boolean).join(' ') + tail;
    const takes = need.length ? need.map((k) => `\`--${k}${k === 'by' ? ' @who' : ' N'}\``).join(', ') : 'no arguments';
    if (rest.length) return no(`\`${rest.map((t) => t.raw).join(' ')}\` is left over. \`${prog}\` takes ${takes}.`, fixed);
    const bad = flags.find((f) => !need.includes(f.k));
    if (bad) return no(`\`${prog}\` has no \`--${bad.k}\`. It takes ${takes}.`, fixed);
    const args = {};
    for (const k of need) {
      const f = flags.find((x) => x.k === k);
      if (!f || !f.raw) return no(`\`${prog}\` needs \`--${k}\`. It takes ${takes}.`, fixed);
      if (d.args[k] === 'number' && !/^\d+$/.test(f.v)) return no(`\`--${k}\` is a number, and \`${f.raw}\` is not one.`, [prog, repair([], need, (x) => SAMPLE_ARG[x])].join(' ') + tail);
      if (d.args[k] === 'who') {
        const n = f.v.replace(/^@/, '');
        if (f.v[0] !== '@' || !S.people[n]) return no(`\`--${k}\` names someone in the room, like \`@scout\` or \`@ada\`. \`${f.raw}\` is no one here.`, [prog, `--${k} @scout`].join(' ') + tail);
        if (!S.people[n].here) return no(`${n} is no longer in ${PROJECT}.`, [prog, `--${k} @scout`].join(' ') + tail);
      }
      args[k] = f.v;
    }
    return { ok: true, prog, args, name, text: [prog, ...need.map((k) => `--${k} ${args[k]}`)].join(' ') };
  }

  function checkName(name, text, base) {
    if (name == null) return null;
    const valid = /^[a-z][a-z0-9_-]*$/.test(name);
    const other = `${text} as ${freeName(valid && !S.people[name] ? name : base)}`;
    if (!valid) return no(`\`${name}\` cannot be a name. A name starts with a small letter, then small letters, digits, \`-\` or \`_\`.`, other);
    if (S.people[name]) return no(`\`${name}\` is ${aKind(name)} in this room, so \`@${name}\` already means them.`, other);
    const h = S.names[name];
    if (h) {
      const st = byPid(h.pid);
      return no(`the name \`${name}\` is taken. ${h.by} holds it since ${h.since}${st ? `, for \`${st.text}\` (\`${st.pid}\`${st.ended ? ', which has ended' : ''})` : ''}. Names are first come, first served, and a name stays taken until someone types \`release ${name}\`.`, other, 'name', `this line would work (or free the name first: release ${name})`);
    }
    return null;
  }
  const takeName = (s, name, who) => { if (name) { s.name = name; S.names[name] = { by: who, since: stamp(), pid: s.pid }; } };
  // a new step may be what an open hole was waiting for
  function newFits(s) {
    for (const h of S.holes) {
      const hs = byPid(h.pid); if (hs === s) continue;
      const mine = fitsFor(hs, h.answer).filter((x) => x.step === s);
      if (mine.length) log({ k: 'hole', who: 'hole', text: `${label(hs)}'s \`${h.answer}\` now ${fitsText(mine)}. Once, by hand: \`${byHand(h, mine[0])}\`. Always: \`@${label(hs)}: ${h.answer} -> @${label(s)}.${mine[0].input}\`` });
    }
  }

  function planStart(toks, who) {
    const c = readCall(toks, true);
    if (!c.ok) return c;
    const bad = checkName(c.name, c.text, c.prog[0]);
    if (bad) return bad;
    return ok(`starts \`${c.text}\` as a step of the room's flow${c.name ? `, named ${c.name}` : ', with no name: it will be reached by its process id'}. It begins in ${P[c.prog].first}.`, () => {
      const s = newStep(c.prog, c.args, c.text, who);
      takeName(s, c.name, who);
      out(`${label(s)} started by ${who}: \`${c.text}\`, process \`${s.pid}\`, in \`${P[c.prog].first}\`.${c.name ? '' : ` It has no name, so it is reached as \`@${s.pid}\`.`}`);
      START[c.prog](s, { silent: true });
      newFits(s);
    });
  }

  function planPipe(toks, who) {
    const segs = [[]];
    for (const t of toks) if (!t.q && t.v === '|') segs.push([]); else segs[segs.length - 1].push(t);
    if (segs.some((s) => !s.length)) return no('a pipe needs a program on each side of `|`.', 'tracker | ticket as board');
    const calls = [];
    for (let i = 0; i < segs.length; i++) {
      const c = readCall(segs[i], i === segs.length - 1);
      if (!c.ok) return no(c.why, c.fix ? segs.map((sg, j) => (j === i ? c.fix : sg.map((t) => t.raw).join(' '))).join(' | ') : null);
      calls.push(c);
    }
    const name = calls[calls.length - 1].name; const text = calls.map((c) => c.text).join(' | ');
    const pipes = [];
    for (let i = 0; i < calls.length - 1; i++) {
      const a = P[calls[i].prog]; const b = P[calls[i + 1].prog]; let found = null;
      for (const [an, af] of Object.entries(a.answers)) for (const [inp, f] of Object.entries(b.inputs)) if (!found && af.length && fit(af, f)) found = { answer: an, input: inp };
      if (!found) return no(`\`${calls[i].prog} | ${calls[i + 1].prog}\` does not fit, so nothing started. ${calls[i + 1].prog} takes ${inputsList(b)}, and nothing ${calls[i].prog} answers carries that: it answers ${answersList(a)}.`, text === 'tracker | ticket' ? null : `tracker | ticket as ${freeName('board')}`, 'fit', 'a pipe that fits');
      pipes.push(found);
    }
    const bad = checkName(name, text, 'p');
    if (bad) return bad;
    return ok(`starts a small flow as one step${name ? `, named ${name}` : ''}: ${calls.map((c, i) => c.prog + (pipes[i] ? ` (${pipes[i].answer} -> ${pipes[i].input})` : '')).join(' | ')}. It takes what ${calls[0].prog} takes and answers what ${calls[calls.length - 1].prog} answers.`, () => {
      const par = newStep('pipe', {}, text, who); par.kids = []; par.pipes = pipes;
      const kids = calls.map((c) => { const k = newStep(c.prog, c.args, c.text, who, par.pid); par.kids.push(k.pid); return k; });
      takeName(par, name, who);
      out(`${label(par)} started by ${who}: \`${text}\`, a pipe of ${kids.length} as one step, process \`${par.pid}\`.${name ? '' : ` It has no name, so it is reached as \`@${par.pid}\`.`}`);
      for (let i = kids.length - 1; i >= 1; i--) START[kids[i].prog](kids[i], { quiet: true });
      START[kids[0].prog](kids[0], { silent: true });
      newFits(par);
    });
  }

  function planCommand(line, who) {
    const m = line.match(/^@(\S+)\s*(.*)$/);
    if (!m) return no('a command reads `@step input --field value`.', exampleEdge() ? null : 'build --ticket 7 as b');
    const ref = m[1]; const toks = lex(m[2]);
    const t = resolve(ref);
    if (!t) {
      if (S.people[ref]) return no(`${ref} is ${aKind(ref)}, not a step. A line that starts with \`@name\` sends an input to a step. Words for ${ref} start with \`#\`.`, `# @${ref} ${m[2] || 'take a look'}`, 'person');
      const near = nearest(ref, top().map(label));
      return no(`there is no step \`${ref}\` in this room. ${stepsList()} Nothing was sent.`, near ? `@${near} ${m[2]}`.trim() : null);
    }
    const d = declOf(t); const inputs = Object.keys(d.inputs);
    const sample = (inp) => `@${ref} ${inp} ${repair([], d.inputs[inp], sampleField)}`;
    if (t.ended) return no(`${label(t)} has ended, so nothing can be sent to it.${t.name ? ` Its name stays taken until someone types \`release ${t.name}\`.` : ''}`);
    if (!toks.length) return no(`say which input to send. ${label(t)} (\`${t.text}\`) takes ${inputsList(d)}.`, sample(inputs[0]));
    const input = toks[0].v;
    if (!d.inputs[input]) { const near = nearest(input, inputs) || inputs[0]; return no(`${label(t)} (\`${t.text}\`) has no input \`${input}\`. It takes ${inputsList(d)}. Nothing was sent.`, sample(near)); }
    const need = d.inputs[input];
    const { flags, rest } = flagsOf(toks.slice(1));
    const fixed = `@${ref} ${input} ${repair(flags, need, sampleField)}`;
    if (rest.length) {
      const last = flags[flags.length - 1];
      const joined = last && last.v != null ? `@${ref} ${input} ${repair(flags.map((f) => (f === last ? { ...f, raw: `"${[last.v, ...rest.map((r) => r.v)].join(' ')}"` } : f)), need, sampleField)}` : fixed;
      return no(`\`${rest.map((r) => r.raw).join(' ')}\` is left over. A value with spaces goes in quotes. Nothing was sent.`, joined);
    }
    const bad = flags.find((f) => !need.includes(f.k));
    if (bad) return no(`${label(t)}'s \`${input}\` takes ${showDecl(need)}, and there is no \`--${bad.k}\`. The line is checked against what ${label(t)} declares before it is sent, so nothing was sent.`, fixed, 'flag');
    const missing = need.filter((k) => !flags.some((f) => f.k === k && f.v));
    if (missing.length) return no(`${label(t)}'s \`${input}\` needs ${showDecl(need)}, and ${missing.map((k) => `\`--${k}\``).join(', ')} is missing. Nothing was sent.`, fixed);
    const fields = Object.fromEntries(need.map((k) => [k, flags.find((f) => f.k === k).v]));
    const takes = holesTaken(t, input, fields);
    return ok(`sends ${input}${showFields(fields)} to ${label(t)} (${t.text}, ${t.pid}). It fits what ${label(t)} declares.${takes.length ? ` It takes the hole: ${takes.map((h) => `${label(byPid(h.pid))}'s ${h.answer}`).join(', ')}.` : ''}`, () => {
      S.counts.commands++;
      const key = JSON.stringify([t.pid, input, fields]);
      const earlier = S.sent.find((x) => x.key === key && x.by !== who);
      out(`Sent \`${input}${showFields(fields)}\` to ${label(t)} as ${who}.${earlier ? ` ${earlier.by} sent the same at ${earlier.at}. A hole is not a lock, so this one went too.` : ''}`);
      S.sent.push({ key, by: who, at: stamp() }); if (S.sent.length > 40) S.sent.shift();
      for (const h of holesTaken(t, input, fields)) { S.holes = S.holes.filter((x) => x !== h); out(`Hole closed: ${who} took ${label(byPid(h.pid))}'s \`${h.answer}\` by hand.`); }
      deliver(t, input, fields);
    });
  }
  // the holes a command by hand takes: the ones it matches value for value, or else the oldest it fits
  function holesTaken(t, input, fields) {
    const cands = S.holes.filter((h) => { const hs = byPid(h.pid); return hs !== t && fitsFor(hs, h.answer).some((x) => x.step === t && x.input === input); });
    const exact = cands.filter((h) => declOf(t).inputs[input].every((f) => String(h.fields[f]) === String(fields[f])));
    return exact.length ? exact : cands.slice(0, 1);
  }

  function planEdge(line, who) {
    const example = exampleEdge();
    const m = line.match(/^@(\S+?)\s*:\s*([A-Za-z_]\w*)\s*->\s*@(\S+)\.([A-Za-z_]\w*)\s*$/);
    if (!m) {
      const g = line.match(/^@([^\s:]+)\s*:?\s*([A-Za-z_]\w*)?\s*(?:-*>?)?\s*@?([^\s.]+(?:\.\d+)?)?/) || [];
      const from = g[1] && resolve(g[1]); let fix = example;
      if (from) {
        const a = g[2] && declOf(from).answers[g[2]] ? g[2] : Object.keys(declOf(from).answers).find((x) => fitsFor(from, x).length);
        const fl = a ? fitsFor(from, a) : []; const want = fl.find((x) => label(x.step) === g[3]) || fl[0];
        if (want) fix = `@${label(from)}: ${a} -> @${label(want.step)}.${want.input}`;
      }
      return no('an edge reads `@step: answer -> @step.input`. When the first step enters that answer, the input is sent to the second.', fix);
    }
    const [, fr, answer, tr, input] = m;
    const from = resolve(fr);
    if (!from) {
      if (S.people[fr]) return no(`${fr} is ${aKind(fr)}. An edge listens to a step's answer.`, example);
      const near = nearest(fr, top().map(label));
      return no(`there is no step \`${fr}\` in this room. ${stepsList()} Nothing was wired.`, near ? `@${near}: ${answer} -> @${tr}.${input}` : example);
    }
    const fd = declOf(from);
    if (!fd.answers[answer]) return no(`${label(from)} (\`${from.text}\`) never answers \`${answer}\`. It answers ${answersList(fd)}. Nothing was wired.`, `@${fr}: ${nearest(answer, Object.keys(fd.answers)) || Object.keys(fd.answers).find((a) => rests(from, a))} -> @${tr}.${input}`);
    const to = resolve(tr);
    if (!to) {
      if (S.people[tr]) return no(`${tr} is ${aKind(tr)}. An edge sends an input to a step; it cannot send to a person.`, example);
      const near = nearest(tr, top().map(label));
      return no(`there is no step \`${tr}\` in this room. ${stepsList()} Nothing was wired.`, near ? `@${fr}: ${answer} -> @${near}.${input}` : example);
    }
    const td = declOf(to);
    if (!td.inputs[input]) return no(`${label(to)} (\`${to.text}\`) has no input \`${input}\`. It takes ${inputsList(td)}. Nothing was wired.`, `@${fr}: ${answer} -> @${tr}.${nearest(input, Object.keys(td.inputs)) || Object.keys(td.inputs)[0]}`);
    if (to.ended) return no(`${label(to)} has ended, so an edge into it would never land. Nothing was wired.`);
    if (!fit(fd.answers[answer], td.inputs[input])) {
      const missing = td.inputs[input].filter((f) => !fd.answers[answer].includes(f));
      const takers = fitsFor(from, answer);
      const givers = [];
      for (const s of top()) { if (s === to || s.ended) continue; for (const [a, af] of Object.entries(declOf(s).answers)) if (fit(af, td.inputs[input])) givers.push({ step: s, answer: a }); }
      const isWired = (f, a, t, i) => S.edges.some((e) => e.from.pid === f.pid && e.answer === a && e.to.pid === t.pid && e.input === i);
      const tk = takers.find((x) => !isWired(from, answer, x.step, x.input)); const gv = givers.find((x) => !isWired(x.step, x.answer, to, input));
      const fix = tk ? `@${label(from)}: ${answer} -> @${label(tk.step)}.${tk.input}` : gv ? `@${label(gv.step)}: ${gv.answer} -> @${label(to)}.${input}` : null;
      return no(`this edge does not fit, so nothing was wired and nothing ran. ${label(from)}'s \`${answer}\` carries ${showDecl(fd.answers[answer])}, and ${label(to)}'s \`${input}\` needs ${showDecl(td.inputs[input])}: ${missing.map((x) => `\`${x}\``).join(', ')} would be missing.${takers.length ? ` What takes \`${answer}\` here: ${takers.map((x) => `\`@${label(x.step)}.${x.input}\``).join(', ')}.` : ` Nothing in the room takes \`${answer}\` yet.`}${givers.length ? ` What fits ${label(to)}'s \`${input}\`: ${givers.map((x) => `\`@${label(x.step)}: ${x.answer}\``).join(', ')}.` : ''}`, fix, 'fit', tk ? `an edge from ${answer} that fits` : `an edge into ${input} that fits`);
    }
    const agent = S.people[who].kind === 'agent';
    const text = `@${label(from)}: ${answer} -> @${label(to)}.${input}`;
    const same = S.edges.find((e) => e.from.pid === from.pid && e.answer === answer && e.to.pid === to.pid && e.input === input);
    if (same && same.state === 'proposed') {
      if (agent) return ok(`${same.by} already proposes this edge; it waits for a yes`, () => out(`${same.by} already proposes \`${text}\`. It is one edge, and it waits for a yes.`));
      return ok(`${same.by} proposed this edge; wiring it yourself makes it yours, with no yes needed`, () => {
        const old = same.by; same.by = who; same.state = 'wired'; same.at = stamp();
        out(`${old} had proposed this edge. ${who} wired it, so it is ${who}'s and needs no yes. Wired by ${who}: when ${label(from)} answers \`${answer}\`, ${label(to)} gets \`${input}\`.`);
        fireLate(same);
      });
    }
    if (same && (canAct(same.by) || agent)) return ok(`this edge is already wired by ${same.by}; it stays one edge`, () => out(`This edge is already wired: ${same.by === who ? `${who} wired it at ${same.at}` : `${same.by} wired it first, at ${same.at}`}. Wired twice, it is still one edge, and it fires as ${same.by}.`));
    if (same) return ok(`${same.by} wired this edge and can no longer fire it; wiring it again makes it yours`, () => {
      const old = same.by; same.by = who; same.yesBy = null; same.at = stamp(); same.refused = null;
      out(`${old} wired this edge first, and ${whyNot(old)}. It is ${who}'s now, and it fires as ${who}.`);
      fireLate(same);
    });
    const inIt = !from.ended && from.answer.name === answer;
    return ok(agent ? `${who} proposes this edge. An agent's edge waits for a person's yes.` : `wires an edge as ${who}: when ${label(from)} answers ${answer}, ${label(to)} gets ${input}${showDecl(td.inputs[input]) === 'nothing' ? '' : ` ${showDecl(td.inputs[input])}`}. ${inIt ? `${label(from)} is in ${answer} now, so it fires at once.` : `${label(from)} is in ${from.answer.name}, so it fires the next time ${label(from)} answers ${answer}.`}`, () => {
      const e = { id: S.nextId++, from: { ref: label(from), pid: from.pid }, answer, to: { ref: label(to), pid: to.pid }, input, by: who, yesBy: null, at: stamp(), state: agent ? 'proposed' : 'wired', firedEntry: null, fired: 0, refused: null, lastOk: false };
      S.edges.push(e);
      if (agent) return out(`${who} proposes the edge \`${text}\`. ${who} is an agent, so it needs a person's yes: \`y\` wires it, \`n\` drops it. Nothing fires until then.`);
      out(`Wired by ${who}: when ${label(from)} answers \`${answer}\`, ${label(to)} gets \`${input}\`. It is a standing order from ${who}, and fires with ${who}'s rights.`);
      fireLate(e);
    });
  }

  function mentionsOf(text) {
    const names = [];
    text.replace(/(^|[\s(,])@([A-Za-z][\w.-]*)/g, (_, pre, n) => {
      n = n.replace(/[.\-_]+$/, '');
      if (!S.people[n] && !resolve(n) && n.includes('.') && resolve(n.slice(0, n.lastIndexOf('.')))) n = n.slice(0, n.lastIndexOf('.'));
      if (!names.some((x) => x.name === n)) names.push({ name: n, kind: kindOf(n) });
      return _;
    });
    return names;
  }
  function planWords(line, who) {
    const text = line.slice(1).trim();
    if (!text) return no('say something after `#`.', '# hello');
    const ms = mentionsOf(text).filter((x) => x.name !== who);
    const hears = ms.filter((x) => x.kind === 'person' || x.kind === 'agent').map((x) => `${x.name} (${x.kind})`);
    const deaf = ms.filter((x) => x.kind === 'process').map((x) => x.name);
    return ok(`says this to the room. ${hears.length ? `${hears.join(' and ')} ${hears.length === 1 ? 'hears' : 'hear'} a mention.` : 'No one is mentioned.'}${deaf.length ? ` ${deaf.join(', ')} ${deaf.length === 1 ? 'is a program and does' : 'are programs and do'} not take mentions.` : ''}`, () => {
      S.counts.words++;
      if (S.people[who].kind === 'person') hear(who, text, ms);
    });
  }

  // ── the shell's own words ──
  const answerText = (s) => (s.ended ? `ended (was ${s.answer.name})` : `${s.answer.name}${showFields(s.answer.fields)}`);
  const stateOf = (e) => (e.state === 'proposed' ? 'waits for a yes' : e.refused ? 'wired, refused last time' : 'wired');
  const authorOf = (e) => `${e.by}${e.yesBy ? `, yes by ${e.yesBy}` : ''}${!canAct(e.by) ? ' (removed)' : ''}`;
  const removeStep = (s) => { const gone = [s.pid, ...(s.kids || [])]; S.steps = S.steps.filter((x) => !gone.includes(x.pid)); const dead = S.edges.filter((e) => gone.includes(e.from.pid) || gone.includes(e.to.pid)); S.edges = S.edges.filter((e) => !dead.includes(e)); return dead; };

  function showPs(tree) {
    const steps = top();
    if (!steps.length) return out('Nothing runs here yet. Start a step: `build --ticket 7 as b`.');
    const rows = [];
    if (tree) rows.push([{ t: ROOM, c: 'ink', span: 6 }]);
    steps.forEach((s, i) => {
      const last = i === steps.length - 1;
      rows.push([{ t: `${tree ? (last ? '└─ ' : '├─ ') : ''}${s.name || '-'}`, c: 'ink' }, s.pid, s.text, { t: answerText(s), c: 'ink wrap' }, s.by, money(spentOf(s))]);
      if (tree && s.kids) s.kids.forEach((k, j) => { const kid = byPid(k); rows.push([`${last ? '   ' : '│  '}${j === s.kids.length - 1 ? '└─ ' : '├─ '}`, kid.pid, kid.text, { t: answerText(kid), c: 'wrap' }, '', money(kid.spent)]); });
    });
    log({ k: 'table', head: tree ? null : ['name', 'process', 'program', 'answer', 'by', 'spent'], rows });
  }
  function showEdges() {
    if (!S.edges.length) return out('No edges are wired. Every answer waits for a person.');
    log({ k: 'table', head: ['edge', 'wired by', 'state', 'fired'], rows: S.edges.map((e) => [{ t: edgeText(e), c: 'ink' }, authorOf(e), stateOf(e), String(e.fired)]) });
  }
  function showSave(file, steps, who) {
    const pids = steps.map((s) => s.pid);
    const es = S.edges.filter((e) => e.state === 'wired' && pids.includes(e.from.pid) && pids.includes(e.to.pid));
    out(`\`${file}\` would hold ${plural(steps.length, 'step')} and ${plural(es.length, 'edge')}, in the same words as the prompt. Nothing was written: this prototype keeps everything in memory.`);
    log({ k: 'file', name: file, text: [...steps.map((s) => `${s.text} as ${s.name}`), ...es.map(edgeText)].join('\n') });
    const open = [];
    for (const s of steps) for (const a of Object.keys(declOf(s).answers)) if (rests(s, a) && !es.some((e) => e.from.pid === s.pid && e.answer === a)) open.push([{ t: `@${s.name}: ${a}`, c: 'ink' }, { t: declOf(s).answers[a].length ? `carries ${showDecl(declOf(s).answers[a])}` : 'carries nothing', c: 'words' }]);
    if (open.length) { out(`${plural(open.length, 'answer')} still ${open.length === 1 ? 'has' : 'have'} no edge. A run will wait for a person at each of these:`); log({ k: 'table', rows: open }); } else out('Every answer of these steps has an edge, so a run would not wait for a person.');
    const outside = S.edges.filter((e) => e.state === 'wired' && pids.includes(e.from.pid) !== pids.includes(e.to.pid));
    const asked = S.edges.filter((e) => e.state === 'proposed' && (pids.includes(e.from.pid) || pids.includes(e.to.pid)));
    const others = es.filter((e) => e.by !== who);
    const left = [];
    if (outside.length) left.push(`${outside.map((e) => `\`${edgeText(e)}\``).join(', ')} (one end is not in the list)`);
    if (asked.length) left.push(`${asked.map((e) => `\`${edgeText(e)}\``).join(', ')} (proposed, no yes yet)`);
    left.push(`${plural(S.counts.commands, 'one-off command')}, ${plural(S.counts.refused, 'refused line')} and ${plural(S.counts.words, '# line')}`);
    out(`Left out: ${left.join('; ')}. \`save\` records what stands, and leaves out how the room got there.${others.length ? ` ${plural(others.length, 'edge')} in the file ${others.length === 1 ? 'was' : 'were'} wired by ${[...new Set(others.map((e) => e.by))].join(' and ')}; a file does not say who wired an edge, so a run wires them as whoever runs it.` : ''}`);
  }
  function showHelp() {
    out('Every line is a program call. There are no modes, and a plain line is never a message.');
    log({ k: 'table', head: ['you type', 'it means'], rows: [
      ['build --ticket 7 as b', { t: 'start a program as a step of the room\'s flow, named b', c: 'words' }],
      ['build --ticket 8', { t: 'the same with no name; it is reached by its process id', c: 'words' }],
      ['@b fix --notes "rename it"', { t: 'send input fix to step b, checked against what b declares', c: 'words' }],
      ['@b: pushed -> @r.check', { t: 'wire an edge: when b answers pushed, send check to r', c: 'words' }],
      ['# heads up, @ada take a look', { t: 'words to the room; @name inside is a mention', c: 'words' }],
      ['tracker | ticket as board', { t: 'a pipe: a small flow added as one step', c: 'words' }],
      ['ps    ps --tree    edges', { t: 'what runs, and what is wired', c: 'words' }],
      ['stop b    release b', { t: 'end a step; free a name, which ends the edges that listen to it', c: 'words' }],
      ['save land.fab b r c', { t: 'show the file that would record these steps and their edges', c: 'words' }],
      ['y    n', { t: 'answer an agent\'s proposed edge', c: 'words' }],
    ] });
    out('Programs, with the inputs each takes and the answers it is always in one of. `build --ticket 13` gets stuck.');
    log({ k: 'table', head: ['program', 'inputs', 'answers'], rows: Object.entries(P).map(([k, d]) => [{ t: [k, ...Object.keys(d.args).map((a) => `--${a} ${a === 'by' ? '@who' : 'N'}`)].join(' '), c: 'ink' }, Object.entries(d.inputs).map(([i, f]) => `${i} ${showDecl(f)}`).join(', '), Object.entries(d.answers).map(([a, f]) => `${a}${f.length ? ` ${showDecl(f)}` : ''}`).join(', ')]) });
    out('Keys: Enter runs the line. Tab completes a name, or takes the line a refusal showed. Up and Down recall your lines. Esc clears.');
  }

  const SHELL = {
    ps: (toks) => {
      const tree = toks.length === 1 && toks[0].v === '--tree';
      if (toks.length && !tree) return no('`ps` lists the steps. `ps --tree` shows them under the room, with what is inside each pipe.', 'ps --tree');
      return ok(tree ? 'shows the room, its steps, and what is inside each pipe' : 'lists the steps of the room\'s flow', () => showPs(tree));
    },
    edges: (toks) => (toks.length ? no('`edges` takes nothing.', 'edges') : ok('lists the edges: who wired each, its state, and how often it fired', showEdges)),
    help: (toks) => (toks.length ? no('`help` takes nothing.', 'help') : ok('lists the kinds of line and the programs', showHelp)),
    stop: (toks, who) => {
      const live = top().filter((s) => !s.ended);
      if (toks.length !== 1) return no('`stop` takes one step.', live.length ? `stop ${label(live[0])}` : null);
      const s = resolve(toks[0].v);
      if (!s) { const near = nearest(toks[0].v, live.map(label)); return no(`there is no step \`${toks[0].v}\` in this room. ${stepsList()}`, near ? `stop ${near}` : null); }
      if (s.ended) return no(`${label(s)} has already ended. Its name stays taken until someone releases it.`, `release ${s.name}`, null, 'to free the name');
      return ok(`ends ${label(s)} (${s.text}). ${s.name ? 'Its name stays taken until someone releases it.' : ''}`, () => {
        s.ended = true; s.busy = false; cancel(s); dropHoles(s.pid);
        for (const k of s.kids || []) { const kid = byPid(k); kid.ended = true; kid.busy = false; cancel(kid); }
        if (s.name) return out(`${s.name} was stopped by ${who}. The name \`${s.name}\` stays taken by ${S.names[s.name].by} until someone types \`release ${s.name}\`. Its edges stay wired and have nothing to listen to.`);
        const dead = removeStep(s);
        out(`${s.pid} was stopped by ${who}. It had no name, so nothing is left of it.${dead.length ? ` ${plural(dead.length, 'edge')} ended with it: ${dead.map((e) => `\`${edgeText(e)}\``).join(', ')}.` : ''}`);
      });
    },
    release: (toks, who) => {
      const held = Object.keys(S.names);
      if (toks.length !== 1) return no('`release` takes one name.', held.length ? `release ${held[0]}` : null);
      const name = toks[0].v; const h = S.names[name];
      if (!h) { const near = nearest(name, held); return no(`nothing holds the name \`${name}\`. ${held.length ? `Names held: ${held.map((n) => `\`${n}\` (${S.names[n].by})`).join(', ')}.` : 'No names are held.'}`, near ? `release ${near}` : null); }
      return ok(`frees the name ${name}, held by ${h.by} since ${h.since}, and ends the edges that listen to it`, () => {
        const s = byPid(h.pid);
        const gone = S.edges.filter((e) => e.from.ref === name || e.to.ref === name); const texts = gone.map((e) => `\`${edgeText(e)}\``);
        S.edges = S.edges.filter((e) => !gone.includes(e)); delete S.names[name];
        if (s) { s.name = null; if (s.ended) removeStep(s); }
        out(`\`${name}\` was released by ${who}. ${h.by} held it since ${h.since}. ${s && !s.ended ? `Its step keeps running, and is now reached as \`@${s.pid}\`.` : 'Its step had ended.'} ${gone.length ? `${plural(gone.length, 'edge')} that listened to ${name} ended: ${texts.join(', ')}.` : 'No edge listened to it.'} The name is free.`);
      });
    },
    save: (toks, who) => {
      const named = top().filter((s) => s.name).map((s) => s.name);
      if (toks.length < 2) return no('`save` takes a file name and the steps to record, like `save land.fab b r c`.', named.length ? `save ${toks[0] && /\.fab$/.test(toks[0].v) ? toks[0].v : 'land.fab'} ${named.join(' ')}` : null);
      const file = toks[0].v; const refs = toks.slice(1).map((t) => t.v);
      if (!/^[\w-]+\.fab$/.test(file)) return no(`\`${file}\` is not a flow file. Its name ends in \`.fab\`.`, `save ${file.replace(/\.\w*$/, '').replace(/[^\w-]/g, '') || 'land'}.fab ${refs.join(' ')}`);
      const good = refs.filter((r) => S.names[r] && byPid(S.names[r].pid));
      const bad = refs.find((r) => !good.includes(r));
      if (bad) return no(`${byPid(bad) ? `\`${bad}\` is a process id. A saved edge needs a name to point at, so \`save\` takes named steps` : `there is no step named \`${bad}\` here, so it cannot be recorded`}. ${named.length ? `Named steps: ${named.map((n) => `\`${n}\``).join(', ')}.` : 'No step has a name yet.'} Nothing was saved.`, good.length ? `save ${file} ${good.join(' ')}` : named.length ? `save ${file} ${named.join(' ')}` : null);
      const steps = [...new Set(good)].map((r) => byPid(S.names[r].pid));
      return ok(`shows the file ${file} would hold: ${plural(steps.length, 'step line')}, the edges among them, and the answers that still have no edge`, () => showSave(file, steps, who));
    },
    y: (toks, who) => {
      const e = S.edges.find((x) => x.state === 'proposed');
      if (!e) return no('nothing waits for a yes. `y` answers an agent\'s proposed edge.', null);
      return ok(`says yes to ${e.by}'s edge ${edgeText(e)}. It takes effect at once.`, () => {
        e.state = 'wired'; e.yesBy = who; e.at = stamp();
        out(`Yes by ${who}. \`${edgeText(e)}\` is wired by ${e.by}${S.people[e.by].of ? `, an agent of ${S.people[e.by].of}` : ''}.`);
        fireLate(e);
      });
    },
    n: (toks, who) => {
      const e = S.edges.find((x) => x.state === 'proposed');
      if (!e) return no('nothing waits for a yes. `n` drops an agent\'s proposed edge.', null);
      return ok(`drops ${e.by}'s proposed edge ${edgeText(e)}`, () => { S.edges = S.edges.filter((x) => x !== e); out(`No by ${who}. ${e.by}'s edge \`${edgeText(e)}\` was dropped. Nothing was wired.`); });
    },
  };

  // Enter: the line is written to the room first, then it runs or is refused.
  function submit(raw, who) {
    const line = raw.trim();
    if (!line) return null;
    log({ k: line[0] === '#' ? 'say' : 'typed', who, line });
    if (!canAct(who)) { log({ k: 'no', text: `${whyNot(who)}, so the line was refused and nothing ran.` }); dirty = true; return no('not here'); }
    const p = plan(line, who);
    if (!p.ok) { S.counts.refused++; log({ k: 'no', text: p.why, fix: p.fix, fixNote: p.fixNote }); if (who === ME) ui.fixLine = p.fix; return p; }
    if (who === ME) ui.fixLine = null;
    p.run();
    dirty = true;
    return p;
  }

  // ── the other two in the room. They type through the same submit() as the owner, so every rule holds for them ──
  const typing = new Map();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms / SPEED));
  const up = async () => { while (down) await sleep(60); };
  const setTyping = (n, on) => { if (on) typing.set(n, S.people[n].kind); else typing.delete(n); renderTyping(); };

  // A # line was saved to the room. Now every @name in it hears a mention.
  function hear(who, text, ms) {
    const list = [];
    for (const m of ms) {
      if (m.kind === 'process') {
        const s = resolve(m.name); const d = declOf(s); const i = Object.keys(d.inputs)[0];
        out(`${m.name} is a program (\`${s.text}\`), and a program does not take mentions. To send it an input: \`@${m.name} ${i} ${repair([], d.inputs[i], sampleField)}\`.`);
      } else if (m.kind === 'gone') out(`${m.name} is no longer in ${PROJECT}, so the mention reaches no one.`);
      else if (!m.kind) out(`No one here answers to \`@${m.name}\`. Here: ${Object.keys(S.people).filter(canAct).join(', ')}.`);
      else list.push(m.name);
    }
    if (!list.length) return;
    converse(list, /\bwhen\b[\s\S]*\bhave\b/i.test(text) ? 'task' : /\?/.test(text) ? 'question' : 'words', text);
  }

  // Everyone mentioned shows as typing or thinking at once. They answer one at a time, in the order named.
  async function converse(list, kind, text) {
    const said = new Set();
    for (const n of list) setTyping(n, true);
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      await sleep(i === 0 ? 1800 : 1500); await up();
      if (!canAct(n)) { setTyping(n, false); continue; }
      if (S.people[n].kind === 'person') { setTyping(n, false); submit(kind === 'question' ? '# reading the flow panel now, give me a minute' : '# on it', n); flush(); continue; }
      if (kind === 'task') { await agentTask(n, text); setTyping(n, false); flush(); continue; }
      setTyping(n, false);
      if (kind === 'question') {
        const all = facts(); const first = said.size === 0;
        const later = list.slice(i + 1).some((x) => S.people[x].kind === 'agent');
        const mine = first && later ? all.filter(([k]) => k === 'steps' || k === 'holes') : all.filter(([k]) => !said.has(k));
        for (const [k] of mine) said.add(k);
        submit(`# ${first ? '' : 'To add to that: '}${mine.map((x) => x[1]).join(' ') || 'nothing to add.'}`, n);
      } else submit('# here. Ask me how the room is doing, or give me a task like: when r answers changes, have b fix it', n);
      flush();
    }
  }

  // What is true in the room right now. An agent's answer is built from these, so it cannot be wrong about the room.
  function facts() {
    const steps = top().filter((s) => !s.ended); const f = [];
    f.push(['steps', steps.length ? `${plural(steps.length, 'step')} in the flow: ${steps.map((s) => `${label(s)} (${s.kids ? 'a pipe' : s.prog}) is in ${s.answer.name}`).join(', ')}.` : 'Nothing runs here yet.']);
    f.push(['holes', S.holes.length ? `${plural(S.holes.length, 'hole')} ${S.holes.length === 1 ? 'waits' : 'wait'} for someone: ${S.holes.map((h) => { const s = byPid(h.pid); const fl = fitsFor(s, h.answer); return `${label(s)}'s ${h.answer}, which fits ${fl.length ? fl.map((x) => `${label(x.step)}'s ${x.input}`).join(' or ') : 'nothing here'}`; }).join('; ')}.` : 'No hole is open.']);
    const total = S.steps.reduce((n, s) => n + s.spent, 0); const paid = steps.filter((s) => spentOf(s) >= 0.005);
    f.push(['spent', paid.length ? `${money(total)} spent so far: ${paid.map((s) => `${label(s)} ${money(spentOf(s))}`).join(', ')}.` : 'Nothing has been spent yet.']);
    const wired = S.edges.filter((e) => e.state === 'wired');
    f.push(['edges', wired.length ? `${plural(wired.length, 'edge')} ${wired.length === 1 ? 'is' : 'are'} wired: ${wired.map((e) => `from ${e.from.ref}'s ${e.answer} to ${e.to.ref}'s ${e.input}, by ${e.by}, fired ${e.fired === 1 ? 'once' : `${e.fired} times`}`).join('; ')}.` : 'No edge is wired, so every answer waits for a person.']);
    const asked = S.edges.filter((e) => e.state === 'proposed');
    if (asked.length) f.push(['asked', `${plural(asked.length, 'proposed edge')} ${asked.length === 1 ? 'waits' : 'wait'} for a yes: ${asked.map((e) => `from ${e.from.ref}'s ${e.answer} to ${e.to.ref}'s ${e.input}, by ${e.by}`).join('; ')}.`]);
    const dead = wired.filter((e) => !canAct(e.by));
    if (dead.length) f.push(['dead', `${[...new Set(dead.map((e) => e.by))].join(' and ')} was removed, so ${plural(dead.length, 'edge')} of theirs will be refused the next time ${dead.length === 1 ? 'it fires' : 'they fire'}.`]);
    return f;
  }

  // A task for an agent: "when ci goes red, have b fix it". The agent types an edge line like anyone else.
  // If the shell refuses it, the agent reads the refusal and proposes the edge that does fit.
  async function agentTask(n, text) {
    const m = text.match(/\bwhen\s+@?([\w.-]+?)(?:'s)?\s+(?:goes|answers|says|is|turns|gets|hits|returns|reports)\s+@?(\w+)\s*,?\s*(?:then\s+)?have\s+@?([\w.-]+)\s+(\w+)/i);
    if (!m) return submit('# I wire edges. Say it like this: when r answers changes, have b fix it', n);
    const [, fw, answer, tw, input] = m;
    // a word names a step, or a program with one step here; a program that needs no arguments, scout may start
    const find = (w) => resolve(w) || top().find((x) => !x.ended && x.prog === w);
    const missing = [fw, tw].find((w) => !find(w) && !(P[w] && !Object.keys(P[w].args).length));
    if (missing) return submit(`# there is no step called ${missing} here, so I have nothing to wire. Start it, then ask me again.`, n);
    const stepFor = async (w) => {
      if (find(w)) return find(w);
      const name = freeName(w[0]); submit(`${w} as ${name}`, n); flush(); await sleep(900); await up();
      return resolve(name);
    };
    const from = await stepFor(fw); const to = await stepFor(tw);
    const p = submit(`@${label(from)}: ${answer} -> @${label(to)}.${input}`, n); flush();
    if (p.ok || p.code !== 'fit') return;
    await sleep(1600); await up();
    let takers = fitsFor(from, answer);
    if (!takers.length) {
      const af = declOf(from).answers[answer];
      const prog = Object.keys(P).find((k) => !Object.keys(P[k].args).length && k !== from.prog && Object.values(P[k].inputs).some((f) => af.length && fit(af, f)));
      if (!prog) return submit(`# the shell refused that edge, and no program I know takes what ${answer} carries. I have nothing to propose.`, n);
      submit(`${prog} as ${freeName(prog[0])}`, n); flush();
      await sleep(900); await up();
      takers = fitsFor(from, answer);
    }
    const t = takers[0];
    submit(`# the shell refused that one: ${label(to)}'s ${input} needs ${showDecl(declOf(to).inputs[input])}, and ${answer} carries ${showDecl(declOf(from).answers[answer])}. ${label(t.step)}'s ${t.input} does take it, so I propose this edge instead.`, n); flush();
    await sleep(700); await up();
    submit(`@${label(from)}: ${answer} -> @${label(t.step)}.${t.input}`, n);
  }

  // ── the director's strip: make ada and scout act, close the pane, restart the brain ──
  const $ = (id) => document.getElementById(id);
  const dnote = (t) => { $('director-note').textContent = t; };
  async function act(who, line) {
    setTyping(who, true); await sleep(1300); await up(); setTyping(who, false);
    const p = submit(line, who); flush();
    return p;
  }
  const adaHere = () => { if (S.people.ada.here) return true; dnote('ada is not in the project. Add her back first.'); return false; };
  const director = {
    'd-ada-r': () => { if (adaHere()) { dnote('ada starts a review and takes the name r. Now try: review --by @scout as r'); act('ada', 'review --by @ada as r'); } },
    'd-ada-deploy': async () => {
      if (!adaHere()) return;
      dnote('ada wires onto b, a step she did not start. That is allowed.');
      if (!resolve('deploy')) await act('ada', 'deploy as deploy');
      await act('ada', '@b: pushed -> @deploy.run');
    },
    'd-ada-same': () => {
      if (!adaHere()) return;
      const e = S.edges.filter((x) => x.state === 'wired' && x.by === ME).pop();
      if (!e) return dnote('You have not wired an edge yet. Wire one, like @b: pushed -> @r.check, then press this.');
      dnote('ada types the edge you already wired.'); act('ada', edgeText(e));
    },
    'd-ada-hole': () => {
      if (!adaHere()) return;
      const h = S.holes.find((x) => fitsFor(byPid(x.pid), x.answer).length);
      if (!h) return dnote(S.holes.length ? 'The open holes fit no input in the room, so there is no command for ada to send.' : 'No hole is open.');
      const line = byHand(h, fitsFor(byPid(h.pid), h.answer)[0]);
      dnote(`ada sends the command you would: ${line}`); act('ada', line);
    },
    'd-ada-out': () => {
      const p = S.people.ada; p.here = !p.here;
      const hers = S.edges.filter((e) => e.by === 'ada' && e.state === 'wired');
      if (!p.here) {
        log({ k: 'rule', text: `ada was removed from ${PROJECT}` });
        out(`${hers.length ? `Her ${plural(hers.length, 'edge')} ${hers.length === 1 ? 'stays' : 'stay'} wired: ${hers.map((e) => `\`${edgeText(e)}\``).join(', ')}. ${hers.length === 1 ? 'It' : 'Each'} will be refused the next time it would fire, because an edge fires with its author's rights.` : 'She had wired no edge.'} Her steps keep running, and her names stay taken until someone releases them.`);
      } else { log({ k: 'rule', text: `ada is back in ${PROJECT}` }); if (hers.length) out(`Her ${plural(hers.length, 'edge')} will fire again, from the next firing on.`); }
      $('d-ada-out').textContent = p.here ? 'is removed from the project' : 'is added back';
      dnote(p.here ? 'ada is back.' : 'ada is out. Make b push again to see her edge refused: @b fix --notes "again"');
      flush();
    },
    'd-scout': async () => {
      dnote('scout looks for an answer and an input that fit, and proposes the edge.');
      setTyping('scout', true); await sleep(1500); await up(); setTyping('scout', false);
      submit(candidateEdge() || '# I see nothing to wire yet. Start two steps whose answer and input fit, like build and review.', 'scout'); flush();
    },
    'd-close': () => {
      if (!ui.open) return;
      log({ k: 'rule', text: 'the pane was closed' }); ui.closedAt = S.log.length; ui.open = false;
      stage.innerHTML = '<div class="closed" id="closed"><div><b>The pane is closed.</b>The room is not: its steps, edges and holes live in the brain, and keep running.<br>Reopen the pane from the strip below.</div></div>';
      $('d-close').disabled = true; $('d-open').disabled = false; dnote('The pane is closed. Everything keeps running.');
    },
    'd-open': () => {
      if (ui.open) return;
      const n = S.log.length - ui.closedAt;
      log({ k: 'rule', text: `the pane was reopened. ${plural(n, 'line')} landed while it was closed; the room kept running` });
      ui.open = true; $('d-close').disabled = false; $('d-open').disabled = true; dnote('The pane is back.');
      mount();
    },
    'd-brain': () => {
      if (down) return;
      log({ k: 'rule', text: 'the brain is restarting' });
      const before = S.edges.reduce((n, e) => n + e.fired, 0);
      const record = JSON.stringify(S); // all the brain knows goes through this string, and nothing else survives
      down = true; dnote('The brain is down for a moment.'); flush();
      setTimeout(() => {
        S = JSON.parse(record); down = false;
        const again = reconcile();
        const live = top().filter((s) => !s.ended).length;
        out(`The brain is back. ${plural(live, 'step')}, ${plural(S.edges.length, 'edge')} and ${plural(S.holes.length, 'hole')} came back from the room's record. ${again ? `${plural(again, 'edge')} fired, for an answer the brain had not yet handled.` : `No edge fired again: each edge fires once for each answer, and all ${before} firings were already on record.`}`);
        dnote('The brain is back.'); flush();
      }, 1000 / SPEED);
    },
    'd-reset': () => location.reload(),
  };
  // the edge scout would propose: first for an open hole, then for any answer and input that fit and are not wired
  function candidateEdge() {
    const wiredAs = (s, a, x) => S.edges.some((e) => e.from.pid === s.pid && e.answer === a && e.to.pid === x.step.pid && e.input === x.input);
    for (const h of S.holes) { const s = byPid(h.pid); const x = fitsFor(s, h.answer).find((y) => !wiredAs(s, h.answer, y)); if (x) return `@${label(s)}: ${h.answer} -> @${label(x.step)}.${x.input}`; }
    for (const s of top()) { if (s.ended) continue; for (const a of Object.keys(declOf(s).answers)) { const x = fitsFor(s, a).find((y) => y.step !== s && !wiredAs(s, a, y)); if (x) return `@${label(s)}: ${a} -> @${label(x.step)}.${x.input}`; } }
    return null;
  }

  // ── the pane ──
  const ui = { open: true, history: [], hi: 0, draft: '', fixLine: null, shown: 0, closedAt: 0, offered: null, sig: null, flash: {} };
  const stage = $('stage');
  let input = null;

  function mount() {
    stage.innerHTML = `<div class="wb">
      <section class="wb-room" aria-label="the room">
        <header class="wb-bar"><b>fabsh</b><code class="r-room">${ROOM}</code><span class="wb-sub">one room, one flow, built by everyone in it</span></header>
        <div class="wb-log" id="room" role="log" aria-label="the room's log"></div>
        <div class="wb-typing" id="typing" aria-live="polite"></div>
        <div class="wb-prompt"><span class="wb-ps" aria-hidden="true"><span class="r-room">${ROOM}</span> $</span><div class="wb-box"><pre aria-hidden="true"></pre><textarea id="prompt" rows="1" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-label="the prompt of ${ROOM}" aria-describedby="hint"></textarea></div></div>
        <div class="wb-under"><div id="hint"></div></div>
      </section>
      <aside class="wb-flow" id="flow" aria-label="the room's flow"></aside>
    </div>`;
    input = $('prompt'); ui.shown = 0; ui.sig = null;
    input.addEventListener('input', () => { ui.offered = null; paint(); });
    input.addEventListener('keydown', onKey);
    stage.querySelector('.wb').addEventListener('mouseup', () => { if (!String(getSelection())) input.focus(); });
    flush(true); renderTyping(); paint();
    input.focus();
  }

  const setLine = (v) => { input.value = v; input.setSelectionRange(v.length, v.length); ui.offered = null; paint(); };
  function onKey(ev) {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const v = input.value;
      if (!v.trim() || down) return;
      ui.history.push(v); ui.hi = ui.history.length; input.value = ''; ui.offered = null;
      submit(v, ME); flush(true); paint();
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (ui.hi === ui.history.length) ui.draft = input.value;
      if (ui.hi > 0) setLine(ui.history[--ui.hi]);
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (ui.hi < ui.history.length) { ui.hi++; setLine(ui.hi === ui.history.length ? ui.draft : ui.history[ui.hi]); }
    } else if (ev.key === 'Tab') { ev.preventDefault(); onTab(); } else if (ev.key === 'Escape') setLine('');
  }

  // Tab completes the name under the cursor. On an empty prompt, or a line with nothing to complete, it takes
  // the line a refusal showed.
  function complete(before) {
    const tok = before.match(/(\S*)$/)[1]; const head = before.slice(0, before.length - tok.length);
    const live = top().filter((s) => !s.ended);
    const starts = (list) => list.filter((x) => x.startsWith(tok));
    let m;
    if (before[0] === '#') return tok[0] === '@' ? { tok, options: starts(Object.keys(S.people).filter((n) => canAct(n) && n !== ME).map((n) => `@${n}`)), after: ' ' } : null;
    if (tok.startsWith('--')) {
      if ((m = head.match(/^@(\S+)\s+(\w+)\s/)) && resolve(m[1]) && declOf(resolve(m[1])).inputs[m[2]]) return { tok, options: starts(declOf(resolve(m[1])).inputs[m[2]].map((f) => `--${f}`)), after: ' ' };
      const prog = (head.split('|').pop().trim().split(/\s+/)[0]) || '';
      return P[prog] ? { tok, options: starts(Object.keys(P[prog].args).map((a) => `--${a}`)), after: ' ' } : null;
    }
    if (tok[0] === '@' && /--by\s+$/.test(head)) return { tok, options: starts(Object.keys(S.people).filter(canAct).map((n) => `@${n}`)), after: ' ' };
    if (!head.trim()) return tok[0] === '@' ? { tok, options: starts(live.map((s) => `@${label(s)}`)), after: '' } : { tok, options: starts([...Object.keys(P), ...WORDS.filter((w) => w.length > 1)]), after: ' ' };
    if ((m = head.match(/^@([^\s:]+)\s*:\s*$/)) && resolve(m[1])) { const s = resolve(m[1]); return { tok, options: starts(Object.keys(declOf(s).answers).filter((a) => rests(s, a))), after: ' -> @' }; }
    if (tok[0] === '@' && (m = head.match(/^@([^\s:]+)\s*:\s*(\w+)\s*->\s*$/))) {
      const from = resolve(m[1]); const dot = tok.lastIndexOf('.'); const t = dot > 0 && resolve(tok.slice(1, dot));
      if (t) return { tok, options: starts(Object.keys(declOf(t).inputs).map((i) => `@${label(t)}.${i}`)), after: '' };
      const fl = from ? fitsFor(from, m[2]).map((x) => `@${label(x.step)}.${x.input}`) : [];
      return { tok, options: starts(fl).length ? starts(fl) : starts(live.map((s) => `@${label(s)}.`)), after: '' };
    }
    if ((m = head.match(/^@(\S+)\s+$/)) && resolve(m[1])) return { tok, options: starts(Object.keys(declOf(resolve(m[1])).inputs)), after: ' --' };
    if (/^(stop|save\s+\S+(\s+\S+)*)\s+$/.test(head)) return { tok, options: starts(live.filter((s) => head.startsWith('stop') || s.name).map(label)), after: ' ' };
    if (/^release\s+$/.test(head)) return { tok, options: starts(Object.keys(S.names)), after: ' ' };
    if (/^ps\s+$/.test(head)) return { tok, options: starts(['--tree']), after: '' };
    return null;
  }
  function onTab() {
    const v = input.value; const pos = input.selectionStart;
    if (!v.trim()) { if (ui.fixLine) setLine(ui.fixLine); return; }
    const c = complete(v.slice(0, pos));
    if (c && c.options.length) {
      let ins = c.options[0];
      if (c.options.length > 1) { while (!c.options.every((o) => o.startsWith(ins))) ins = ins.slice(0, -1); } else ins += c.after;
      const next = v.slice(0, pos - c.tok.length) + ins + v.slice(pos);
      input.value = next; const at = pos - c.tok.length + ins.length; input.setSelectionRange(at, at);
      ui.offered = c.options.length > 1 ? c.options : null; paint();
      return;
    }
    const p = plan(v, ME);
    if (!p.ok && p.fix) setLine(p.fix);
  }

  // the prompt's colors, and the dim line under it that says what Enter would do
  function paint() {
    if (!ui.open) return;
    const v = input.value;
    stage.querySelector('.wb-box pre').innerHTML = v ? hl(v, true) + (v.endsWith('\n') ? ' ' : '') : ' ';
    const h = $('hint'); let html;
    const asked = S.edges.find((e) => e.state === 'proposed');
    if (ui.offered) html = `Tab: ${ui.offered.map((o) => `<code>${esc(o)}</code>`).join('  ')}`;
    else if (down) html = 'The brain is restarting. Enter waits until it is back.';
    else if (!v.trim()) html = asked ? `${esc(asked.by)}'s edge <code>${hl(edgeText(asked))}</code> waits for a yes: <code>y</code> wires it, <code>n</code> drops it.` : ui.fixLine ? `Tab takes the line that would work: <code>${hl(ui.fixLine)}</code>` : 'Enter runs the line. Tab completes a name. Up and Down recall your lines. <code>help</code> lists every kind of line.';
    else { const p = plan(v, ME); html = p.ok ? `Enter ${rich(p.hint)}` : `Not yet: ${rich(p.why.split(/(?<=\.)\s/)[0])}${p.fix ? ` Tab: <code>${hl(p.fix)}</code>` : ''}`; }
    h.innerHTML = html;
  }

  function renderTyping() {
    const el = $('typing'); if (!el) return;
    const part = (kind, verb) => { const ns = [...typing].filter(([, k]) => k === kind).map(([n]) => `<span class="r-${kind}">${n}</span>`); return ns.length ? `${ns.length > 1 ? `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]} are` : `${ns[0]} is`} ${verb}<span class="dots">…</span>` : ''; };
    el.innerHTML = [part('person', 'typing'), part('agent', 'thinking')].filter(Boolean).join(' &nbsp; ');
  }

  function renderLog(force) {
    const el = $('room'); if (!el) return;
    let html = '';
    for (; ui.shown < S.log.length; ui.shown++) { const e = S.log[ui.shown]; html += `<div class="ln ${e.k}"><span class="t">${e.t}</span><span class="w ${e.wc}">${esc(e.who)}</span><div class="b">${e.html}</div></div>`; }
    if (!html) return;
    // follow the log, unless the reader has scrolled up to read
    const follow = force || el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    el.insertAdjacentHTML('beforeend', html);
    if (follow) el.scrollTop = el.scrollHeight;
  }

  const answerHtml = (s) => {
    if (s.ended) return `ended <span class="lab2">(was ${esc(s.answer.name)})</span>`;
    const n = s.answer.name; const d = declOf(s);
    const cls = d.busy.includes(n) ? 's-busy' : n === 'stuck' || n === 'red' ? 's-bad' : ['green', 'approved', 'deployed', 'fixed'].includes(n) ? 's-good' : '';
    return `<span class="${cls}">${esc(n)}</span>${esc(showFields(s.answer.fields))}${isBusy(s) && !d.busy.includes(n) ? ' <span class="s-busy">at work</span>' : ''}`;
  };
  const whoHtml = (n) => `<span class="${whoClass(n)}">${esc(n)}</span>`;

  // The flow panel is drawn from the brain's state every time, so it cannot drift from it. A row that changed flashes.
  function renderFlow() {
    const el = $('flow'); if (!el) return;
    const sig = {}; const now = Date.now();
    const row = (key, signature, cls, attrs, inner) => {
      sig[key] = signature;
      if (ui.sig && ui.sig[key] !== signature) ui.flash[key] = now + 1500;
      return `<div class="row ${cls}${ui.flash[key] > now ? ' flash' : ''}" ${attrs}>${inner}</div>`;
    };
    const steps = top(); const live = steps.filter((s) => !s.ended);
    const total = S.steps.reduce((n, s) => n + s.spent, 0);
    const wired = S.edges.filter((e) => e.state === 'wired'); const asked = S.edges.filter((e) => e.state === 'proposed');
    let h = `<h2>The room's flow <small>spent <span id="total">${money(total)}</span> · brain ${down ? 'restarting' : 'up'}</small></h2>`;
    h += `<p class="here">here: ${Object.entries(S.people).map(([n, p]) => (p.here ? `${whoHtml(n)}${n === ME ? ' (you)' : p.kind === 'agent' ? ` (agent${p.of ? ` of ${p.of}` : ''})` : ''}` : `<span class="r-gone">${n}</span> (removed)`)).join(', ')}</p>`;
    h += `<h3>Steps <span>${live.length}</span></h3>`;
    if (!steps.length) h += '<p class="none">No step yet. Start one: <code>build --ticket 7 as b</code></p>';
    for (const s of steps) {
      const hold = s.name ? S.names[s.name] : null;
      h += row(`s${s.pid}`, `${s.name}|${answerText(s)}|${isBusy(s)}|${S.holes.some((x) => x.pid === s.pid)}`, `step${s.ended ? ' ended' : ''}`, `data-step="${esc(label(s))}" data-pid="${s.pid}" data-answer="${esc(s.ended ? 'ended' : s.answer.name)}" data-by="${s.by}"`,
        `<div class="l1"><span class="${s.ended ? '' : 'r-process'}">${esc(label(s))}</span><span class="a">${answerHtml(s)}${S.holes.some((x) => x.pid === s.pid) ? ' <span class="h">hole</span>' : ''}</span><span class="sp" data-spent="${s.pid}">${money(spentOf(s))}</span></div>`
        + `<div class="l2"><code>${hl(s.text)}</code> · <code>${s.pid}</code> · started by ${whoHtml(s.by)}${hold && hold.by !== s.by ? ` · name held by ${whoHtml(hold.by)}` : ''}${s.name ? '' : ' · no name'}${s.ended ? ` · name stays taken since ${hold.since}` : ''}</div>`
        + (s.kids ? s.kids.map((k, j) => { const kid = byPid(k); return `<div class="kid">${j === s.kids.length - 1 ? '└─' : '├─'} ${esc(kid.text)} · ${kid.pid} · ${esc(answerText(kid))}</div>`; }).join('') : ''));
    }
    h += `<h3>Holes <span>${S.holes.length}</span></h3>`;
    if (!S.holes.length) h += '<p class="none">No hole. A hole is an answer nothing takes; it waits here for anyone.</p>';
    for (const x of S.holes) {
      const s = byPid(x.pid); const fl = fitsFor(s, x.answer);
      h += row(`h${x.id}`, `${fl.map((f) => label(f.step) + f.input).join()}`, 'hole', `data-hole="${esc(label(s))}.${esc(x.answer)}"`,
        `<div class="l1"><span>${esc(label(s))} answered <code>${esc(x.answer + showFields(x.fields))}</code>, and nothing takes it</span></div>`
        + `<div class="fits">${rich(fitsText(fl))}</div>`
        + (fl.length ? `<div class="l2">once, by hand: <code>${hl(byHand(x, fl[0]))}</code><br>always: <code>${hl(`@${label(s)}: ${x.answer} -> @${label(fl[0].step)}.${fl[0].input}`)}</code></div>` : '<div class="l2">It waits for anyone in the room. Start a step that takes it, or answer it by hand.</div>'));
    }
    if (asked.length) {
      h += `<h3>Waits for a yes <span>${asked.length}</span></h3>`;
      for (const e of asked) h += row(`a${e.id}`, 'asked', 'ask', `data-asked="${esc(edgeText(e))}" data-by="${e.by}"`, `<div class="l1"><span>${hl(edgeText(e))}</span></div><div class="l2">proposed by ${whoHtml(e.by)}, an agent. Not wired: <code>y</code> wires it, <code>n</code> drops it.</div>`);
    }
    h += `<h3>Edges <span>${wired.length}</span></h3>`;
    if (!wired.length) h += `<p class="none">No edge yet. An edge is a standing order: <code>@b: pushed -&gt; @r.check</code></p>`;
    for (const e of wired) h += row(`e${e.id}`, `${e.by}|${e.fired}|${e.refused}|${canAct(e.by)}`, 'edge', `data-edge="${esc(edgeText(e))}" data-by="${e.by}" data-state="${esc(stateOf(e))}" data-fired="${e.fired}"`,
      `<div class="l1"><span>${hl(edgeText(e))}</span></div><div class="l2">wired by ${whoHtml(e.by)}${e.yesBy ? `, yes by ${whoHtml(e.yesBy)}` : ''}${canAct(e.by) ? '' : ' (removed)'} · fired ${e.fired}${e.refused ? ` · refused last time: ${esc(e.refused)}` : !canAct(e.by) ? ' · will be refused when it fires' : ''}</div>`);
    el.innerHTML = h;
    ui.sig = sig;
  }
  function paintSpent() {
    for (const el of stage.querySelectorAll('[data-spent]')) { const s = byPid(el.dataset.spent); if (s) { const t = money(spentOf(s)); if (el.textContent !== t) el.textContent = t; } }
    const tot = $('total'); if (tot) tot.textContent = money(S.steps.reduce((n, s) => n + s.spent, 0));
  }
  function flush(force) {
    if (!ui.open) return;
    renderLog(force); renderFlow(); paint(); dirty = false;
  }

  // ── start ──
  for (const [id, fn] of Object.entries(director)) {
    $(id).addEventListener('mousedown', (ev) => ev.preventDefault()); // the prompt keeps the focus
    $(id).addEventListener('click', () => { fn(); if (ui.open && input) input.focus(); });
  }
  out(`This is the room \`${ROOM}\`. It has one flow, and everyone here builds it together: you, ada (a person) and scout (your agent).`);
  out('Start a step with `build --ticket 7 as b`. `help` lists every kind of line. The buttons under the pane make ada and scout act.');
  mount();
  setInterval(() => { tick(100 * SPEED); if (!ui.open) return; if (dirty) flush(); else paintSpent(); }, 100);
  window.fabsh = { state: () => S, submit: (line, who) => { const p = submit(line, who || ME); flush(); return p; } };
})();
