// PROTOTYPE, never merged: fabsh's workbench, the calm take. The rules are the ones in ../workbench. What changed
// is how much fabsh says: the log is what happened, the panel is what is true now, and each fact shows once.
// Everything lives in memory. The brain's whole state is the plain object S, so "restart the brain" is a real
// round trip through JSON.
(() => {
  'use strict';

  const ROOM = '/project/kamp-us/land-7';
  const ME = 'owner';
  const params = new URLSearchParams(location.search);
  // ?speed=8 runs the clock and the fake actors faster. ?font=mix brings back sans for fabsh's own sentences.
  const SPEED = Math.max(0.25, Number(params.get('speed')) || 1);
  document.documentElement.classList.toggle('font-mix', params.get('font') === 'mix');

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
  const WORDS = ['ps', 'edges', 'why', 'stop', 'release', 'save', 'help', 'y', 'n'];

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
  });
  let S = fresh();
  let down = false; // true while the brain restarts

  // ── small helpers ──
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const hhmm = (ts) => new Date(ts || Date.now()).toTimeString().slice(0, 5);
  const money = (n) => `$${n.toFixed(2)}`;
  const count = (n, one, many) => `${n === 1 ? 'one' : n} ${n === 1 ? one : many || `${one}s`}`;
  const cap = (t) => t[0].toUpperCase() + t.slice(1);
  const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
  const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  const val = (v) => (/^[\w.@/-]+$/.test(String(v)) ? String(v) : `"${v}"`);
  // the long form, with field names, for ps and why. The short form, values only, for the log and the panel.
  const full = (name, f) => { const ks = Object.keys(f || {}); return ks.length ? `${name} { ${ks.map((k) => `${k}: ${val(f[k])}`).join(', ')} }` : name; };
  const short = (name, f, extra) => [name, ...Object.values(f || {}).map(val), ...(extra ? [extra] : [])].join(' ');
  const decl = (fs) => (fs.length ? `{ ${fs.join(', ')} }` : '');
  const flagsFor = (fs) => fs.map((f) => `--${f}`).join(' ');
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
  const freeName = (base) => { if (!S.names[base] && !S.people[base]) return base; for (let i = 2; ; i++) if (!S.names[base + i]) return base + i; };
  const byHand = (h, x) => `@${label(x.step)} ${x.input} ${declOf(x.step).inputs[x.input].map((f) => `--${f} ${val(h.fields[f])}`).join(' ')}`;

  // ── the room's log: what happened, one short line each. A line is drawn when it is written, so a later
  //    rename never rewrites the past. A line may carry a `why`: the longer story, shown only when asked. ──
  let dirty = true;
  let cur = null; // the typed line that is running now; a short note about it goes on the same line
  const hl = (s, live) => String(s).split(/(@[A-Za-z][\w-]*(?:\.\d+)?|--[\w-]+|->|\||\/project\/[\w/-]+)/g).map((t, i) => {
    if (i % 2 === 0) return esc(t);
    if (t[0] === '@') { const k = kindOf(t.slice(1)); return `<span class="${k ? `r-${k}` : live ? 'r-unknown' : ''}">${esc(t)}</span>`; }
    if (t[0] === '/') return `<span class="r-room">${esc(t)}</span>`;
    return `<span class="${t.startsWith('--') ? 'r-flag' : 'r-op'}">${esc(t)}</span>`;
  }).join('');
  const rich = (s) => String(s).split('`').map((t, i) => (i % 2 ? `<code>${hl(t)}</code>` : esc(t))).join('');
  const whoClass = (who) => { const k = kindOf(who); return k ? `r-${k}` : ''; };
  const push = (k, who, html, why) => { const e = { k, ts: Date.now(), who: who || '', wc: who && who !== ME ? whoClass(who) : '', html, why: why || null }; S.log.push(e); dirty = true; return e; };
  const typed = (who, line) => Object.assign(push(line[0] === '#' ? 'say' : 'typed', who, line[0] === '#' ? `<span class="r-op">#</span>${rich(line.slice(1)).replace(/(^|[\s(])@([A-Za-z][\w-]*)/g, (m, pre, n) => { const k = kindOf(n); return k ? `${pre}<span class="r-${k}">@${n}</span>` : m; })}` : hl(line)), { line });
  // fabsh speaks: on the typed line itself when there is one, else on a line of its own
  const tell = (text, why) => {
    if (cur && !cur.noted) { cur.noted = true; cur.html += `<span class="nt">  ${rich(text)}</span>`; if (why) cur.why = why; dirty = true; return cur; }
    return push('note', '', rich(text), why);
  };
  const refuse = (msg, fix, why) => push('no', '', `<span class="x">✗</span> ${rich(msg)}${fix ? `\n<span class="q">try</span>  <code class="fixline">${hl(fix)}</code>` : ''}`, why);
  const table = (head, rows) => push('table', '', `<table class="tbl">${head ? `<tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>` : ''}${rows.map((r) => `<tr>${r.map((c) => (typeof c === 'string' ? `<td>${hl(c)}</td>` : `<td class="${c.c}"${c.span ? ` colspan="${c.span}"` : ''}>${hl(c.t)}</td>`)).join('')}</tr>`).join('')}</table>`);
  const causeText = (c) => `← ${c.from} ${c.answer}, as ${c.by}${c.yesBy ? ` with ${c.yesBy}'s yes` : ''}${c.late ? ', right away' : ''}`;
  const LATE = 'An edge wired late fires right away only when its step is still in that answer. Otherwise it waits for the next time.';
  // something happened to a step: `b  pushed 2a9d5f`, and what woke it if an edge did
  // If it lands under a typed line that has nothing to do with this step, it stands apart from that line.
  const ev = (s, text, cause) => {
    const prev = S.log[S.log.length - 1];
    const apart = !cur && prev && prev.line && !prev.line.split(/[^\w.-]+/).includes(label(s));
    return push(apart ? 'ev apart' : 'ev', label(s), `${esc(text)}${cause ? `<span class="nt">  ${esc(causeText(cause))}</span>` : ''}`, cause && cause.late ? LATE : null);
  };

  // ── steps, answers, edges, holes ──
  const work = (s, ms, done, data) => S.jobs.push({ at: S.clock + ms, pid: s.pid, done, data });
  const cancel = (s) => { S.jobs = S.jobs.filter((j) => j.pid !== s.pid); };
  const dropHoles = (pid) => { S.holes = S.holes.filter((h) => h.pid !== pid); };
  // a step says something that is not an answer: by an edge it is a line, by hand it is a note on the typed line
  const said = (t, text, cause) => { if (cause) ev(t, text, cause); else if (cause === undefined) tell(`${label(t)} ${text}`); };

  function newStep(prog, args, text, who, parent) {
    const s = { pid: `kamp.${S.nextPid++}`, name: null, prog, args, text, by: who, at: Date.now(), since: Date.now(), answer: null, entry: 0, busy: false, spent: 0, ended: false, parent: parent || null, kids: null, pipes: null, mem: {} };
    S.steps.push(s);
    return s;
  }

  // A step enters an answer. It is always in exactly one. o.cause is the edge that woke it; undefined means a
  // person did it by hand or the step did it itself, null means the pipe it lives in did.
  function enter(s, name, fields = {}, o = {}) {
    s.answer = { name, fields }; s.entry = ++S.seq; s.busy = P[s.prog].busy.includes(name); s.since = Date.now();
    let e = s; // the step the room sees: a pipe's last step speaks for the pipe
    if (s.parent) {
      const par = byPid(s.parent); const i = par.kids.indexOf(s.pid);
      if (i < par.kids.length - 1) {
        const pipe = par.pipes[i]; const next = byPid(par.kids[i + 1]);
        if (!o.quiet && pipe.answer === name) ON[next.prog][pipe.input](next, pick(fields, P[next.prog].inputs[pipe.input]), par, null);
        return;
      }
      par.answer = { name, fields: { ...fields } }; par.entry = s.entry; par.since = s.since; e = par;
    }
    if (o.quiet) return;
    dropHoles(e.pid);
    // An answer a step rests in is news. A step getting busy is news only when an edge woke it.
    const line = rests(e, name) || o.cause ? ev(e, short(name, fields, o.show), o.cause) : null;
    if (settle(e) && line) { line.html += `  <span class="o" data-h="${S.holes[S.holes.length - 1].id}" title="nothing took this answer">-&gt; ?</span>`; line.why = { step: e.pid }; }
  }

  // Every wired edge that listens to this answer fires. If none takes it, and the step rests there, it is a hole.
  function settle(s) {
    let took = false;
    for (const e of S.edges.slice()) if (e.state === 'wired' && e.from.pid === s.pid && e.answer === s.answer.name) took = fire(e, s) || took;
    if (took || s.ended || !rests(s, s.answer.name)) return false;
    S.holes.push({ id: S.nextId++, pid: s.pid, answer: s.answer.name, fields: s.answer.fields, entry: s.entry });
    return true;
  }

  // An edge fires once for each time its step enters the answer, with its author's rights, checked now.
  // It prints nothing itself: the step it wakes says what woke it.
  function fire(e, s, late) {
    if (e.firedEntry === s.entry) return e.lastOk;
    e.firedEntry = s.entry; e.lastOk = false;
    const t = byPid(e.to.pid);
    const nope = (reason, why) => { e.refused = reason; push('ev', e.to.ref, `<span class="x">refused</span><span class="nt">  ${esc(`← ${label(s)} ${e.answer}. ${reason}`)}</span>`, why); return false; };
    if (!canAct(e.by)) return nope(`${e.by} wired it, and ${e.by} is out of the project`, `An edge fires with its author's rights, checked each time it fires. ${e.by} is out, so this one is refused every time. It stays wired. To take it over, wire it yourself: \`${edgeText(e)}\``);
    if (!t || t.ended) return nope(`${e.to.ref} has ended`, `The edge is still wired, and its target is gone. \`release ${e.to.ref}\` ends it.`);
    const fields = pick(s.answer.fields, declOf(t).inputs[e.input]);
    e.fired++; e.refused = null; e.lastOk = true;
    dropHoles(s.pid);
    deliver(t, e.input, fields, { from: label(s), answer: e.answer, by: e.by, yesBy: e.yesBy, late: !!late });
    return true;
  }

  function deliver(t, input, fields, cause) {
    const k = t.kids ? byPid(t.kids[0]) : t;
    ON[k.prog][input](k, fields, t, cause);
  }

  // An edge wired late fires right away only if its step is still in that answer.
  function fireLate(e) {
    const s = byPid(e.from.pid);
    if (!s || s.ended || s.answer.name !== e.answer) return;
    e.firedEntry = null;
    fire(e, s, true);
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
    build: { fix: (s, f, t, cause) => { s.mem.notes = f.notes; cancel(s); enter(s, 'working', {}, { cause }); work(s, 3000, 'push'); } },
    review: { check: (s, f, t, cause) => {
      if (s.mem.verdicts[f.head]) return said(t, `already said ${s.mem.verdicts[f.head]} for ${f.head}`, cause);
      if (s.busy && s.mem.current === f.head) return said(t, `is already on ${f.head}`, cause);
      cancel(s); s.mem.current = f.head; enter(s, 'reviewing', {}, { cause, show: f.head }); work(s, 2500, 'verdict', { head: f.head });
    } },
    ci: { check: (s, f, t, cause) => {
      if (s.busy && s.mem.current === f.head) return said(t, `is already on ${f.head}`, cause);
      cancel(s); s.mem.current = f.head; enter(s, 'running', {}, { cause, show: f.head }); work(s, 2500, 'result', { head: f.head });
    } },
    fmt: { fix: (s, f, t, cause) => { cancel(s); s.busy = true; if (cause) ev(t, `got fix ${val(f.log)}`, cause); work(s, 1500, 'fixed'); } },
    deploy: { run: (s, f, t, cause) => {
      if (s.mem.done === f.head) return said(t, `already deployed ${f.head}`, cause);
      if (s.busy && s.mem.current === f.head) return said(t, `is already on ${f.head}`, cause);
      cancel(s); s.busy = true; s.mem.current = f.head; if (cause) ev(t, `got run ${f.head}`, cause); work(s, 2000, 'deployed', { head: f.head });
    } },
    tracker: { select: (s, f, t, cause) => (String(s.answer.fields.issue) === String(f.issue) ? said(t, `already has issue ${f.issue}`, cause) : enter(s, 'selected', { issue: f.issue }, { cause })) },
    ticket: { show: (s, f, t, cause) => (String(s.answer.fields.issue) === String(f.issue) ? said(t, `already shows issue ${f.issue}`, cause) : enter(s, 'showing', { issue: f.issue }, { cause })) },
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
      if (s && !s.ended) DONE[due.done](s, due.data);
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
  //    which line would work. Enter runs the plan; the dim line under the prompt only shows it.
  //    A refusal has a short message, the line to try, and `more`: the rule behind it, for `why`. ──
  const no = (msg, fix, code, more) => ({ ok: false, msg, fix: fix || null, code: code || null, more: more || null });
  const ok = (hint, run) => ({ ok: true, hint, run });
  const out = (text) => push('note', '', rich(text));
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
  const stepsHere = () => { const l = top().filter((s) => !s.ended).map((s) => `\`${label(s)}\``); return l.length ? `Steps here: ${l.join(', ')}.` : 'Nothing runs here yet.'; };
  const takes = (d) => Object.entries(d.inputs).map(([k, f]) => `\`${k} ${flagsFor(f)}\``).join(', ');
  const answersOf = (d) => Object.keys(d.answers).map((k) => `\`${k}\``).join(', ');
  const DECLARED = 'fabsh checks a command against what the step declares before it sends anything. A refused line sends nothing.';
  const exampleEdge = () => {
    for (const s of top()) { if (s.ended) continue; for (const a of Object.keys(declOf(s).answers)) { const f = fitsFor(s, a)[0]; if (f) return `@${label(s)}: ${a} -> @${label(f.step)}.${f.input}`; } }
    return null;
  };

  function plan0(raw, who) {
    const line = raw.trim();
    if (!line) return no('nothing typed');
    if (line[0] === '#') return planWords(line, who);
    const toks = lex(line);
    if (line[0] === '@') return /^@[^\s:]*\s*:/.test(line) || toks.some((t) => !t.q && t.v.includes('->')) ? planEdge(line, who) : planCommand(line, who);
    if (toks.some((t) => !t.q && t.v === '|')) return planPipe(toks, who);
    const w = toks[0].v;
    if (SHELL[w]) return SHELL[w](toks.slice(1), who);
    if (P[w]) return planStart(toks, who);
    const near = nearest(w, [...Object.keys(P), ...WORDS]);
    const more = 'A plain line is never a message, and there are no modes. Every line is a program call, an input, an edge or a shell word. Words for the room start with `#`.';
    return near ? no(`\`${w}\` isn't a program or a shell word. Did you mean \`${near}\`?`, [near, ...toks.slice(1).map((t) => t.raw)].join(' '), 'unknown', more) : no(`\`${w}\` isn't a program or a shell word. To say it to the room, start with \`#\`.`, `# ${line}`, 'unknown', more);
  }
  // A refusal only offers a line that plan() itself accepts.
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
      if (!allowAs) return no('`as` names the whole pipe. Put it once, at the end.');
      if (ai !== toks.length - 2 || ai === 0) return no('`as` takes one name and ends the line.', head ? `${head} as ${toks[ai + 1] ? toks[ai + 1].v : freeName('b')}` : null);
      name = toks[ai + 1].v; body = toks.slice(0, ai);
    }
    const prog = body[0].v; const d = P[prog]; const tail = name ? ` as ${name}` : '';
    if (!d) { const near = nearest(prog, Object.keys(P)); return no(`\`${prog}\` isn't a program here. \`help programs\` lists them.`, near ? [near, ...body.slice(1).map((t) => t.raw)].join(' ') + tail : null); }
    const need = Object.keys(d.args);
    const { flags, rest } = flagsOf(body.slice(1));
    const fixed = [prog, repair(flags, need, (k) => SAMPLE_ARG[k])].filter(Boolean).join(' ') + tail;
    const wants = need.length ? `It takes ${need.map((k) => `\`--${k}${k === 'by' ? ' @who' : ' N'}\``).join(', ')}.` : 'It takes no arguments.';
    if (rest.length) return no(`Not sure what \`${rest.map((t) => t.raw).join(' ')}\` is for. ${wants}`, fixed);
    const bad = flags.find((f) => !need.includes(f.k));
    if (bad) return no(`\`${prog}\` has no \`--${bad.k}\`. ${wants}`, fixed);
    const args = {};
    for (const k of need) {
      const f = flags.find((x) => x.k === k);
      if (!f || !f.raw) return no(`\`${prog}\` needs \`--${k}\`.`, fixed);
      if (d.args[k] === 'number' && !/^\d+$/.test(f.v)) return no(`\`--${k}\` wants a number, and \`${f.raw}\` isn't one.`, [prog, repair([], need, (x) => SAMPLE_ARG[x])].join(' ') + tail);
      if (d.args[k] === 'who') {
        const n = f.v.replace(/^@/, '');
        if (f.v[0] !== '@' || !S.people[n]) return no(`Nobody here is \`${f.raw}\`. \`--${k}\` wants someone in the room.`, [prog, `--${k} @scout`].join(' ') + tail);
        if (!S.people[n].here) return no(`${n} is out of the project.`, [prog, `--${k} @scout`].join(' ') + tail);
      }
      args[k] = f.v;
    }
    return { ok: true, prog, args, name, text: [prog, ...need.map((k) => `--${k} ${args[k]}`)].join(' ') };
  }

  const NAMES = 'Names are first come, first served. A name stays taken until someone releases it, even after its step has ended. Releasing a name also ends the edges that listen to it.';
  function checkName(name, text, base) {
    if (name == null) return null;
    const valid = /^[a-z][a-z0-9_-]*$/.test(name);
    const other = `${text} as ${freeName(valid && !S.people[name] ? name : base)}`;
    if (!valid) return no(`\`${name}\` can't be a name. Use small letters, digits, \`-\` or \`_\`, starting with a letter.`, other);
    if (S.people[name]) return no(`${name} is ${aKind(name)} here, so \`@${name}\` already means them.`, other);
    const h = S.names[name];
    if (!h) return null;
    const st = byPid(h.pid);
    return no(`\`${name}\` is taken. ${h.by} has had it since ${hhmm(h.since)}${st && st.ended ? ', and its step has ended' : ''}. \`release ${name}\` frees it.`, other, 'name', `${NAMES}${st ? ` ${h.by} holds it for \`${st.text}\`, process \`${st.pid}\`.` : ''}`);
  }
  const takeName = (s, name, who) => { if (name) { s.name = name; S.names[name] = { by: who, since: Date.now(), pid: s.pid }; } };

  function planStart(toks, who) {
    const c = readCall(toks, true);
    if (!c.ok) return c;
    const bad = checkName(c.name, c.text, c.prog[0]);
    if (bad) return bad;
    return ok(c.name ? `starts \`${c.text}\` as ${c.name}` : `starts \`${c.text}\` with no name, so you reach it by its process id`, () => {
      const s = newStep(c.prog, c.args, c.text, who);
      takeName(s, c.name, who);
      START[c.prog](s, {});
    });
  }

  function planPipe(toks, who) {
    const segs = [[]];
    for (const t of toks) if (!t.q && t.v === '|') segs.push([]); else segs[segs.length - 1].push(t);
    if (segs.some((s) => !s.length)) return no('A pipe needs a program on both sides of `|`.', 'tracker | ticket as board');
    const calls = [];
    for (let i = 0; i < segs.length; i++) {
      const c = readCall(segs[i], i === segs.length - 1);
      if (!c.ok) return no(c.msg, c.fix ? segs.map((sg, j) => (j === i ? c.fix : sg.map((t) => t.raw).join(' '))).join(' | ') : null);
      calls.push(c);
    }
    const name = calls[calls.length - 1].name; const text = calls.map((c) => c.text).join(' | ');
    const pipes = [];
    for (let i = 0; i < calls.length - 1; i++) {
      const a = P[calls[i].prog]; const b = P[calls[i + 1].prog]; let found = null;
      for (const [an, af] of Object.entries(a.answers)) for (const [inp, f] of Object.entries(b.inputs)) if (!found && af.length && fit(af, f)) found = { answer: an, input: inp };
      if (!found) return no(`\`${calls[i].prog} | ${calls[i + 1].prog}\` doesn't fit. ${calls[i + 1].prog} takes ${takes(b)}, and ${calls[i].prog} never answers with that.`, text === 'tracker | ticket' ? null : `tracker | ticket as ${freeName('board')}`, 'fit', `A pipe joins one program's answer to the next one's input, and the answer has to carry every field the input needs. ${calls[i].prog} answers ${Object.entries(a.answers).map(([k, f]) => `\`${k}${f.length ? ` ${decl(f)}` : ''}\``).join(', ')}.`);
      pipes.push(found);
    }
    const bad = checkName(name, text, 'p');
    if (bad) return bad;
    return ok(`starts \`${text}\` as one step${name ? `, ${name}` : ''}. It takes what ${calls[0].prog} takes and answers what ${calls[calls.length - 1].prog} answers.`, () => {
      const par = newStep('pipe', {}, text, who); par.kids = []; par.pipes = pipes;
      const kids = calls.map((c) => { const k = newStep(c.prog, c.args, c.text, who, par.pid); par.kids.push(k.pid); return k; });
      takeName(par, name, who);
      for (let i = kids.length - 1; i >= 1; i--) START[kids[i].prog](kids[i], { quiet: true });
      START[kids[0].prog](kids[0], {});
    });
  }

  function planCommand(line, who) {
    const m = line.match(/^@(\S+)\s*(.*)$/);
    if (!m) return no('A command reads `@step input --field value`.', exampleEdge() ? null : 'build --ticket 7 as b');
    const ref = m[1]; const toks = lex(m[2]);
    const t = resolve(ref);
    if (!t) {
      if (S.people[ref]) return no(`${ref} is ${aKind(ref)}, not a step. To talk to ${ref}, start the line with \`#\`.`, `# @${ref} ${m[2] || 'take a look'}`, 'person', 'A line that starts with `@name` sends an input to a step. People and agents hear `#` lines that mention them.');
      const near = nearest(ref, top().map(label));
      return no(`No step \`${ref}\` here.`, near ? `@${near} ${m[2]}`.trim() : null, null, stepsHere());
    }
    const d = declOf(t); const inputs = Object.keys(d.inputs);
    const sample = (inp) => `@${ref} ${inp} ${repair([], d.inputs[inp], sampleField)}`;
    if (t.ended) return no(`${label(t)} has ended, so there's nothing to send to.`, null, null, t.name ? `Its name stays taken until someone types \`release ${t.name}\`.` : null);
    if (!toks.length) return no(`Send ${label(t)} what? It takes ${takes(d)}.`, sample(inputs[0]));
    const input = toks[0].v;
    if (!d.inputs[input]) { const near = nearest(input, inputs) || inputs[0]; return no(`${label(t)} has no \`${input}\`. It takes ${takes(d)}.`, sample(near), null, DECLARED); }
    const need = d.inputs[input];
    const { flags, rest } = flagsOf(toks.slice(1));
    const fixed = `@${ref} ${input} ${repair(flags, need, sampleField)}`;
    if (rest.length) {
      const last = flags[flags.length - 1];
      const joined = last && last.v != null ? `@${ref} ${input} ${repair(flags.map((f) => (f === last ? { ...f, raw: `"${[last.v, ...rest.map((r) => r.v)].join(' ')}"` } : f)), need, sampleField)}` : fixed;
      return no('A value with spaces needs quotes.', joined);
    }
    const bad = flags.find((f) => !need.includes(f.k));
    if (bad) return no(`\`${input}\` has no \`--${bad.k}\`. ${label(t)} takes ${flagsFor(need).split(' ').map((x) => `\`${x}\``).join(', ')}.`, fixed, 'flag', `${DECLARED} ${label(t)} is \`${t.text}\`, and its \`${input}\` takes ${decl(need)}.`);
    const missing = need.filter((k) => !flags.some((f) => f.k === k && f.v));
    if (missing.length) return no(`\`${input}\` needs ${missing.map((k) => `\`--${k}\``).join(', ')}.`, fixed, null, DECLARED);
    const fields = Object.fromEntries(need.map((k) => [k, flags.find((f) => f.k === k).v]));
    const taken = holesTaken(t, input, fields);
    return ok(`sends ${label(t)} \`${short(input, fields)}\`${taken.length ? `, which answers the hole on ${taken.map((h) => `${label(byPid(h.pid))} ${h.answer}`).join(', ')}` : ''}`, () => {
      const key = JSON.stringify([t.pid, input, fields]);
      const earlier = S.sent.find((x) => x.key === key && x.by !== who);
      const mine = holesTaken(t, input, fields);
      S.holes = S.holes.filter((x) => !mine.includes(x));
      // quiet when it just works. fabsh speaks when someone already sent this, or when someone else did it.
      const notes = [];
      if (earlier) notes.push(`${earlier.by} sent the same at ${hhmm(earlier.at)}`);
      if (who !== ME && mine.length) notes.push(`took the hole on ${mine.map((h) => `${label(byPid(h.pid))} ${h.answer}`).join(', ')}`);
      else if (who !== ME && t.by === ME) notes.push(`into your ${label(t)}`);
      if (notes.length) tell(notes.join(', '), earlier ? 'A hole is not a lock. Anyone here can answer it, so two people can send the same input. The step decides what to do with the second one.' : 'A hole waits for anyone in the room. Whoever sends an input that fits it has answered it.');
      S.sent.push({ key, by: who, at: Date.now() }); if (S.sent.length > 40) S.sent.shift();
      deliver(t, input, fields);
    });
  }
  // the holes a command by hand answers: the ones it matches value for value, or else the oldest it fits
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
      return no('An edge reads `@step: answer -> @step.input`.', fix, null, 'When the first step enters that answer, the second step gets the input. `help edges` has the rest.');
    }
    const [, fr, answer, tr, input] = m;
    const from = resolve(fr);
    if (!from) {
      if (S.people[fr]) return no(`${fr} is ${aKind(fr)}. An edge listens to a step.`, example);
      const near = nearest(fr, top().map(label));
      return no(`No step \`${fr}\` here.`, near ? `@${near}: ${answer} -> @${tr}.${input}` : example, null, stepsHere());
    }
    const fd = declOf(from);
    if (!fd.answers[answer]) return no(`${label(from)} never answers \`${answer}\`. It answers ${answersOf(fd)}.`, `@${fr}: ${nearest(answer, Object.keys(fd.answers)) || Object.keys(fd.answers).find((a) => rests(from, a))} -> @${tr}.${input}`);
    const to = resolve(tr);
    if (!to) {
      if (S.people[tr]) return no(`${tr} is ${aKind(tr)}. An edge sends to a step.`, example);
      const near = nearest(tr, top().map(label));
      return no(`No step \`${tr}\` here.`, near ? `@${fr}: ${answer} -> @${near}.${input}` : example, null, stepsHere());
    }
    const td = declOf(to);
    if (!td.inputs[input]) return no(`${label(to)} has no \`${input}\`. It takes ${takes(td)}.`, `@${fr}: ${answer} -> @${tr}.${nearest(input, Object.keys(td.inputs)) || Object.keys(td.inputs)[0]}`);
    if (to.ended) return no(`${label(to)} has ended, so an edge into it would never land.`);
    if (!fit(fd.answers[answer], td.inputs[input])) {
      const missing = td.inputs[input].filter((f) => !fd.answers[answer].includes(f));
      const takers = fitsFor(from, answer);
      const givers = [];
      for (const s of top()) { if (s === to || s.ended) continue; for (const [a, af] of Object.entries(declOf(s).answers)) if (fit(af, td.inputs[input])) givers.push({ step: s, answer: a }); }
      const isWired = (f, a, t, i) => S.edges.some((e) => e.from.pid === f.pid && e.answer === a && e.to.pid === t.pid && e.input === i);
      const tk = takers.find((x) => !isWired(from, answer, x.step, x.input)); const gv = givers.find((x) => !isWired(x.step, x.answer, to, input));
      const fix = tk ? `@${label(from)}: ${answer} -> @${label(tk.step)}.${tk.input}` : gv ? `@${label(gv.step)}: ${gv.answer} -> @${label(to)}.${input}` : null;
      const carries = fd.answers[answer].length ? `carries ${list(fd.answers[answer])}` : 'carries nothing';
      return no(`Doesn't fit. \`${answer}\` ${carries}, and ${label(to)}'s \`${input}\` needs ${list(missing)}.`, fix, 'fit',
        `An edge hands the answer's fields to the input, so the answer has to carry every field the input needs. Nothing was wired. ${takers.length ? `What takes \`${answer}\` here: ${takers.map((x) => `\`@${label(x.step)}.${x.input}\``).join(', ')}.` : `Nothing here takes \`${answer}\` yet.`}${givers.length ? ` What fits ${label(to)}'s \`${input}\`: ${givers.map((x) => `\`@${label(x.step)}: ${x.answer}\``).join(', ')}.` : ''}`);
    }
    const agent = S.people[who].kind === 'agent';
    const same = S.edges.find((e) => e.from.pid === from.pid && e.answer === answer && e.to.pid === to.pid && e.input === input);
    const ONE = 'The same edge wired twice is one edge. It keeps its first author and fires with that author\'s rights.';
    if (same && same.state === 'proposed') {
      if (agent) return ok(`${same.by} already proposes this`, () => tell(`${same.by} already proposes this`, ONE));
      return ok(`${same.by} proposed this. Wire it yourself and it's yours, no yes needed.`, () => {
        const old = same.by; same.by = who; same.state = 'wired'; same.at = Date.now();
        tell(`${old} proposed this. It's ${who === ME ? 'yours' : `${who}'s`} now, no yes needed`, 'An agent\'s edge waits for a person\'s yes. A person who wires the same edge becomes its author, and a person\'s edge takes effect at once.');
        fireLate(same);
      });
    }
    if (same && (canAct(same.by) || agent)) return ok(`already wired, ${same.by === who ? 'by you' : `${same.by}'s`}. Still one edge.`, () => tell(same.by === who ? `already wired, since ${hhmm(same.at)}` : `already wired. It's ${same.by}'s, since ${hhmm(same.at)}, and still one edge`, ONE));
    if (same) return ok(`${same.by} wired this and is out of the project. Wire it again and it's yours.`, () => {
      const old = same.by; same.by = who; same.yesBy = null; same.at = Date.now(); same.refused = null;
      tell(`${old} wired this and is out, so it's ${who === ME ? 'yours' : `${who}'s`} now`, `${ONE} When that author can no longer fire it, wiring it again takes it over.`);
      fireLate(same);
    });
    const inIt = !from.ended && from.answer.name === answer;
    return ok(agent ? `${who} proposes this edge. It waits for a yes.` : `when ${label(from)} answers ${answer}, ${label(to)} gets ${input}. ${inIt ? `${label(from)} is in ${answer} now, so it fires right away.` : `${label(from)} is in ${from.answer.name}, so it fires next time.`}`, () => {
      const e = { id: S.nextId++, from: { ref: label(from), pid: from.pid }, answer, to: { ref: label(to), pid: to.pid }, input, by: who, yesBy: null, at: Date.now(), state: agent ? 'proposed' : 'wired', firedEntry: null, fired: 0, refused: null, lastOk: false };
      S.edges.push(e);
      if (agent) return tell('proposed', `${who} is an agent, and an agent's edge needs a person's yes before it does anything. \`y\` wires it, \`n\` drops it.`);
      // someone else wiring onto a step you started is worth a word
      const yours = who !== ME ? [from, to].filter((s) => s.by === ME).map(label) : [];
      if (yours.length) tell(`on your ${list(yours)}`, 'Anyone in the room may wire onto a step someone else started. The edge is theirs. It fires with their rights, and the panel shows who wired it.');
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
    if (!text) return no('Say something after `#`.', '# hello');
    const ms = mentionsOf(text).filter((x) => x.name !== who);
    const hears = ms.filter((x) => x.kind === 'person' || x.kind === 'agent').map((x) => x.name);
    const deaf = ms.filter((x) => x.kind === 'process').map((x) => x.name);
    return ok(`says it to the room${hears.length ? `. ${list(hears)} ${hears.length === 1 ? 'hears' : 'hear'} it.` : ''}${deaf.length ? ` ${list(deaf)} ${deaf.length === 1 ? 'is a program and won\'t' : 'are programs and won\'t'}.` : ''}`, () => {
      if (S.people[who].kind === 'person') hear(who, text, ms);
    });
  }

  // ── the shell's own words ──
  const stateOf = (e) => (e.state === 'proposed' ? 'proposed' : e.refused ? 'refused last time' : 'wired');
  const authorOf = (e) => `${e.by}${e.yesBy ? `, ${e.yesBy}'s yes` : ''}${!canAct(e.by) ? ', out' : ''}`;
  const removeStep = (s) => { const gone = [s.pid, ...(s.kids || [])]; S.steps = S.steps.filter((x) => !gone.includes(x.pid)); const dead = S.edges.filter((e) => gone.includes(e.from.pid) || gone.includes(e.to.pid)); S.edges = S.edges.filter((e) => !dead.includes(e)); return dead; };
  const answerLong = (s) => (s.ended ? `ended (was ${s.answer.name})` : full(s.answer.name, s.answer.fields));

  function showPs(tree) {
    const steps = top();
    if (!steps.length) return tell('nothing runs here yet');
    const rows = [];
    if (tree) rows.push([{ t: ROOM, c: 'ink', span: 6 }]);
    steps.forEach((s, i) => {
      const last = i === steps.length - 1;
      rows.push([{ t: `${tree ? (last ? '└─ ' : '├─ ') : ''}${s.name || '-'}`, c: 'ink' }, s.pid, s.text, { t: answerLong(s), c: 'ink wrap' }, s.by, money(spentOf(s))]);
      if (tree && s.kids) s.kids.forEach((k, j) => { const kid = byPid(k); rows.push([`${last ? '   ' : '│  '}${j === s.kids.length - 1 ? '└─ ' : '├─ '}`, kid.pid, kid.text, { t: answerLong(kid), c: 'wrap' }, '', money(kid.spent)]); });
    });
    table(tree ? null : ['name', 'process', 'program', 'answer', 'by', 'spent'], rows);
  }
  function showEdges() {
    if (!S.edges.length) return tell('no edges yet');
    table(['edge', 'by', 'state', 'fired'], S.edges.map((e) => [{ t: edgeText(e), c: 'ink' }, authorOf(e), stateOf(e), String(e.fired)]));
  }
  function showSave(file, steps) {
    const pids = steps.map((s) => s.pid);
    const es = S.edges.filter((e) => e.state === 'wired' && pids.includes(e.from.pid) && pids.includes(e.to.pid));
    push('file', '', `<div class="fab"><div class="fn">${esc(file)}</div><pre>${hl([...steps.map((s) => `${s.text} as ${s.name}`), ...es.map(edgeText)].join('\n'))}</pre></div>`);
    const open = [];
    for (const s of steps) for (const a of Object.keys(declOf(s).answers)) if (rests(s, a) && !es.some((e) => e.from.pid === s.pid && e.answer === a)) open.push(`\`@${s.name}: ${a}\``);
    out(open.length ? `No edge yet for ${open.join(', ')}. A run stops for a person at each.` : 'Every answer has an edge, so a run never stops for a person.');
    for (const e of S.edges) {
      const a = pids.includes(e.from.pid); const b = pids.includes(e.to.pid);
      if (a !== b) out(`Left out \`${edgeText(e)}\`, because ${a ? e.to.ref : e.from.ref} isn't in the list.`);
      else if (a && e.state === 'proposed') out(`Left out \`${edgeText(e)}\`, because it's only proposed.`);
    }
  }

  const HELP = {
    edges: [
      'An edge is a standing order from whoever wired it. It fires every time its step enters that answer.',
      'It fires with its author\'s rights, checked each time. If the author leaves the project, the edge stays wired and gets refused.',
      'Wire it while the step is already in that answer and it fires right away, once. Otherwise it waits for the next time.',
      'The answer has to carry every field the input needs, or fabsh refuses the edge. The same edge wired twice is one edge. An agent\'s edge waits for a person\'s `y`.',
    ],
    holes: [
      'A hole is an answer no edge takes. The log marks it with `-> ?`, an edge with nowhere to go yet. The panel says what would take it.',
      'It waits for anyone in the room, and it isn\'t a lock. Two people can both answer it.',
      'Answer it once by hand, or wire an edge so it never waits again. `why b` gives you both lines.',
    ],
    names: [
      'First come, first served. A name stays taken after its step ends, until someone types `release`.',
      'Releasing a name ends the edges that listen to it.',
      'A step with no name goes by its process id, like `@kamp.44`.',
    ],
    agents: [
      'A `#` line goes to the room first. Then every `@name` in it hears it.',
      'Ask a question and the agents you named answer one at a time, in that order. The second only adds what the first left out.',
      'Give scout a task, like `# @scout when r answers changes, have b fix it`, and it proposes an edge. Nothing fires until you type `y`.',
      'A program doesn\'t take mentions. Send it an input.',
    ],
    save: [
      '`save land.fab b r c` shows the file it would write. The step lines come first, then the edges between those steps, in the words you would type.',
      'Then it lists the answers that still have no edge. A run stops for a person at each one.',
      'Typos, refused lines and one-off commands aren\'t in it. The file can\'t say who wired an edge either, so a run wires them all as whoever runs it.',
    ],
    keys: ['Enter runs the line. Tab completes a name, or takes the line a refusal offered. Up and Down recall your lines. Esc clears.'],
  };
  function showHelp(topic) {
    if (topic === 'programs') {
      table(['program', 'takes', 'answers'], Object.entries(P).map(([k, d]) => [{ t: [k, ...Object.keys(d.args).map((a) => `--${a} ${a === 'by' ? '@who' : 'N'}`)].join(' '), c: 'ink' }, Object.entries(d.inputs).map(([i, f]) => `${i} ${decl(f)}`).join(', '), { t: Object.entries(d.answers).map(([a, f]) => `${a}${f.length ? ` ${decl(f)}` : ''}`).join(', '), c: 'wrap' }]));
      return out('A step is always in exactly one of its answers. `build --ticket 13` gets stuck, if you want to see that.');
    }
    if (topic) return HELP[topic].forEach(out);
    table(null, [
      [{ t: 'build --ticket 7 as b', c: 'ink' }, { t: 'start a program as a step called b', c: 'words' }],
      [{ t: 'build --ticket 8', c: 'ink' }, { t: 'no name, so you reach it by its process id', c: 'words' }],
      [{ t: '@b fix --notes "rename it"', c: 'ink' }, { t: 'send b an input', c: 'words' }],
      [{ t: '@b: pushed -> @r.check', c: 'ink' }, { t: 'an edge: when b answers pushed, r gets check', c: 'words' }],
      [{ t: '# @scout how are we doing?', c: 'ink' }, { t: 'talk to the room, and to anyone you name', c: 'words' }],
      [{ t: 'tracker | ticket as board', c: 'ink' }, { t: 'a pipe, added as one step', c: 'words' }],
      [{ t: 'ps   ps --tree   edges', c: 'ink' }, { t: 'what runs, and what is wired', c: 'words' }],
      [{ t: 'why   why b', c: 'ink' }, { t: 'the longer story, about the last thing or about b', c: 'words' }],
      [{ t: 'stop b   release b', c: 'ink' }, { t: 'end a step, free a name', c: 'words' }],
      [{ t: 'save land.fab b r c', c: 'ink' }, { t: 'show the file that would rebuild this', c: 'words' }],
      [{ t: 'y   n', c: 'ink' }, { t: 'answer an agent\'s proposed edge', c: 'words' }],
    ]);
    out('A line that works says nothing back. The panel shows what changed. More: `help edges`, `help holes`, `help names`, `help agents`, `help save`, `help programs`, `help keys`.');
  }

  // why: what fabsh left out of the log, said on request
  const edgeStory = (e) => `\`${edgeText(e)}\`, ${e.by}'s${e.yesBy ? ` with ${e.yesBy}'s yes` : ''}, ${e.state === 'proposed' ? 'proposed' : e.refused ? `refused because ${e.refused}` : e.fired ? `fired ${times(e.fired)}` : 'not fired yet'}`;
  function holeStory(s) {
    const hole = S.holes.find((h) => h.pid === s.pid);
    if (!hole) return out(s.ended ? `${label(s)} has ended.` : `That hole on ${label(s)} is closed. ${label(s)} is in \`${s.answer.name}\` now.`);
    const fl = fitsFor(s, hole.answer);
    if (fl.length) out(`Nothing takes ${label(s)}'s \`${hole.answer}\`, so it waits for anyone here. Once, by hand: \`${byHand(hole, fl[0])}\`. Every time: \`@${label(s)}: ${hole.answer} -> @${label(fl[0].step)}.${fl[0].input}\`.`);
    else out(`Nothing takes ${label(s)}'s \`${hole.answer}\`, and no input in the room fits it yet. It waits until one shows up or ${label(s)} moves on.`);
  }
  function whyStep(s) {
    const d = declOf(s); const a = s.answer.name;
    out(`\`${label(s)}\` is \`${s.text}\`, process \`${s.pid}\`, started by ${s.by}. ${s.ended ? `It ended in \`${a}\`` : `In \`${full(a, s.answer.fields)}\` since ${hhmm(s.since)}`}, ${money(spentOf(s))} so far.`);
    if (S.holes.some((h) => h.pid === s.pid)) holeStory(s);
    else if (!s.ended && d.busy.includes(a)) out(`It's working. Nobody needs to do anything.`);
    else if (!s.ended && d.idle.includes(a)) out(`It waits for an input. It takes ${takes(d)}.`);
    const es = S.edges.filter((e) => e.from.pid === s.pid || e.to.pid === s.pid);
    if (es.length) out(`Edges on it: ${es.map(edgeStory).join('; ')}.`);
    const h = s.name && S.names[s.name];
    if (h && (h.by !== s.by || s.ended)) out(`${h.by} holds the name \`${s.name}\` since ${hhmm(h.since)}. \`release ${s.name}\` frees it.`);
  }
  // bare why: the last thing fabsh said in words since your last line, with whatever else it said in that same
  // burst. A hole's `-> ?` only when it said nothing in words, since `why r` and the panel already cover a hole.
  function marked(who) {
    let from = 0;
    S.log.forEach((e, i) => { if (e.who === who && e.line && !/^why\b/.test(e.line)) from = i; });
    const isWords = (e) => typeof e.why === 'string';
    let at = S.log.length - 1;
    while (at >= from && !isWords(S.log[at])) at--;
    if (at < from) { const e = S.log.slice(from).reverse().find((x) => x.why) || S.log.slice().reverse().find((x) => x.why); return e ? [e.why] : []; }
    while (at > from && !S.log[at].line && S.log[at].k !== 'rule') at--;
    return [...new Set(S.log.slice(at).filter(isWords).map((e) => e.why))];
  }
  function showWhy(w) {
    if (typeof w === 'string') return out(w);
    const s = byPid(w.step);
    if (s) holeStory(s); else out('That step is gone.');
  }

  const SHELL = {
    ps: (toks) => {
      const tree = toks.length === 1 && toks[0].v === '--tree';
      if (toks.length && !tree) return no('It\'s `ps` or `ps --tree`.', 'ps --tree');
      return ok(tree ? 'shows the steps under the room, with what\'s inside each pipe' : 'lists the steps, with process ids and who started them', () => showPs(tree));
    },
    edges: (toks) => (toks.length ? no('`edges` takes nothing.', 'edges') : ok('lists the edges, with who wired each and how often it fired', showEdges)),
    help: (toks) => {
      const topics = [...Object.keys(HELP), 'programs'];
      if (toks.length > 1 || (toks.length && !topics.includes(toks[0].v))) { const near = toks.length === 1 && nearest(toks[0].v, topics); return no(`No help on that. Topics: ${topics.join(', ')}.`, near ? `help ${near}` : 'help'); }
      return ok(toks.length ? `explains ${toks[0].v}` : 'the short list of lines', () => showHelp(toks[0] && toks[0].v));
    },
    why: (toks, who) => {
      if (toks.length > 1) return no('`why` takes one step, or nothing.', 'why');
      if (!toks.length) {
        const ws = marked(who);
        if (!ws.length) return no('Nothing to explain yet. `why b` tells you about a step.', top().length ? `why ${label(top()[0])}` : null);
        return ok('the longer story behind what fabsh just said or marked', () => ws.forEach(showWhy));
      }
      const s = resolve(toks[0].v);
      if (!s) { const near = nearest(toks[0].v, top().map(label)); return no(`No step \`${toks[0].v}\` here.`, near ? `why ${near}` : null, null, stepsHere()); }
      return ok(`how ${label(s)} got here and what it waits for`, () => whyStep(s));
    },
    stop: (toks, who) => {
      const live = top().filter((s) => !s.ended);
      if (toks.length !== 1) return no('Stop which step?', live.length ? `stop ${label(live[0])}` : null);
      const s = resolve(toks[0].v);
      if (!s) { const near = nearest(toks[0].v, live.map(label)); return no(`No step \`${toks[0].v}\` here.`, near ? `stop ${near}` : null, null, stepsHere()); }
      if (s.ended) return no(`${label(s)} already ended. \`release ${s.name}\` frees the name.`, `release ${s.name}`, null, NAMES);
      return ok(`ends ${label(s)}${s.name ? '. Its name stays taken until someone releases it.' : ''}`, () => {
        s.ended = true; s.busy = false; cancel(s); dropHoles(s.pid);
        for (const k of s.kids || []) { const kid = byPid(k); kid.ended = true; kid.busy = false; cancel(kid); }
        const dead = s.name ? [] : removeStep(s);
        const notes = [];
        if (who !== ME && s.by === ME) notes.push('that was yours');
        if (dead.length) notes.push(`${count(dead.length, 'edge')} went with it`);
        if (notes.length) tell(notes.join(', '), dead.length ? `It had no name, so nothing is left of it, and the edges on it ended: ${dead.map((e) => `\`${edgeText(e)}\``).join(', ')}.` : 'Anyone in the room may stop a step.');
      });
    },
    release: (toks, who) => {
      const held = Object.keys(S.names);
      if (toks.length !== 1) return no('Release which name?', held.length ? `release ${held[0]}` : null);
      const name = toks[0].v; const h = S.names[name];
      if (!h) { const near = nearest(name, held); return no(`Nothing holds \`${name}\`.`, near ? `release ${near}` : null, null, held.length ? `Names held: ${held.map((n) => `\`${n}\` is ${S.names[n].by}'s`).join(', ')}.` : 'No names are held.'); }
      return ok(`frees ${name}, which ${h.by} has had since ${hhmm(h.since)}. Edges that listen to it end.`, () => {
        const s = byPid(h.pid);
        const gone = S.edges.filter((e) => e.from.ref === name || e.to.ref === name); const texts = gone.map((e) => `\`${edgeText(e)}\``);
        S.edges = S.edges.filter((e) => !gone.includes(e)); delete S.names[name];
        if (s) { s.name = null; if (s.ended) removeStep(s); }
        const notes = [];
        if (who !== ME && h.by === ME) notes.push('that was yours');
        if (gone.length) notes.push(`${count(gone.length, 'edge')} went with it`);
        if (s && !s.ended) notes.push(`still running, now @${s.pid}`);
        if (notes.length) tell(notes.join(', '), `${NAMES}${gone.length ? ` Ended: ${texts.join(', ')}.` : ''}${s && !s.ended ? ' A step with no name goes by its process id.' : ''}`);
      });
    },
    save: (toks) => {
      const named = top().filter((s) => s.name).map((s) => s.name);
      if (toks.length < 2) return no('`save` takes a file and the steps to record.', named.length ? `save ${toks[0] && toks[0].v.endsWith('.fab') ? toks[0].v : 'land.fab'} ${named.join(' ')}` : null, null, HELP.save.join(' '));
      const file = toks[0].v; const refs = toks.slice(1).map((t) => t.v);
      if (!/^[\w-]+\.fab$/.test(file)) return no(`\`${file}\` isn't a flow file. The name ends in \`.fab\`.`, `save ${file.replace(/\.\w*$/, '').replace(/[^\w-]/g, '') || 'land'}.fab ${refs.join(' ')}`);
      const good = refs.filter((r) => S.names[r] && byPid(S.names[r].pid));
      const bad = refs.find((r) => !good.includes(r));
      if (bad) return no(byPid(bad) ? `\`${bad}\` has no name, and a saved edge needs a name to point at.` : `No step named \`${bad}\` here.`, good.length ? `save ${file} ${good.join(' ')}` : named.length ? `save ${file} ${named.join(' ')}` : null, null, named.length ? `Named steps: ${named.map((n) => `\`${n}\``).join(', ')}.` : 'No step has a name yet.');
      const steps = [...new Set(good)].map((r) => byPid(S.names[r].pid));
      return ok(`shows what ${file} would hold. It writes nothing, since this prototype keeps everything in memory.`, () => showSave(file, steps));
    },
    y: (toks, who) => {
      const e = S.edges.find((x) => x.state === 'proposed');
      if (!e) return no('Nothing is waiting for a yes.', null, null, '`y` and `n` answer an agent\'s proposed edge, oldest first.');
      return ok(`wires ${e.by}'s \`${edgeText(e)}\``, () => { e.state = 'wired'; e.yesBy = who; e.at = Date.now(); fireLate(e); });
    },
    n: () => {
      const e = S.edges.find((x) => x.state === 'proposed');
      if (!e) return no('Nothing is waiting for a yes.', null, null, '`y` and `n` answer an agent\'s proposed edge, oldest first.');
      return ok(`drops ${e.by}'s \`${edgeText(e)}\``, () => { S.edges = S.edges.filter((x) => x !== e); });
    },
  };

  // Enter: the line is written to the room first, then it runs or is refused. A line that works adds nothing.
  function submit(raw, who) {
    const line = raw.trim();
    if (!line) return null;
    const entry = typed(who, line);
    if (!canAct(who)) { refuse(`${who} is out of the project.`); return no('not here'); }
    const p = plan(line, who);
    if (!p.ok) { refuse(p.msg, p.fix, p.more || 'There is no more to that one. `help` lists what a line can be.'); if (who === ME) ui.fixLine = p.fix; return p; }
    if (who === ME) ui.fixLine = null;
    cur = entry.k === 'typed' ? entry : null;
    try { p.run(); } finally { cur = null; }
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
    const heard = [];
    for (const m of ms) {
      if (m.kind === 'process') { const s = resolve(m.name); const d = declOf(s); const i = Object.keys(d.inputs)[0]; push('note', '', rich(`${m.name} is a program, so it doesn't hear that. To send it something: \`@${m.name} ${i} ${repair([], d.inputs[i], sampleField)}\``), HELP.agents.join(' ')); }
      else if (m.kind === 'gone') push('note', '', rich(`${m.name} is out of the project and won't hear that.`));
      else if (!m.kind) push('note', '', rich(`Nobody here is \`@${m.name}\`.`), `Here: ${Object.keys(S.people).filter(canAct).join(', ')}.`);
      else heard.push(m.name);
    }
    if (heard.length) converse(heard, /\bwhen\b[\s\S]*\bhave\b/i.test(text) ? 'task' : /\?/.test(text) ? 'question' : 'words', text);
  }

  // Everyone mentioned shows as typing or thinking at once. They answer one at a time, in the order named.
  async function converse(names, kind, text) {
    const told = new Set();
    for (const n of names) setTyping(n, true);
    for (let i = 0; i < names.length; i++) {
      const n = names[i];
      await sleep(i === 0 ? 1800 : 1500); await up();
      if (!canAct(n)) { setTyping(n, false); continue; }
      if (S.people[n].kind === 'person') { setTyping(n, false); submit(kind === 'question' ? '# looking now' : '# on it', n); flush(); continue; }
      if (kind === 'task') { await agentTask(n, text); setTyping(n, false); flush(); continue; }
      setTyping(n, false);
      if (kind === 'question') {
        const all = facts(); const first = told.size === 0;
        const later = names.slice(i + 1).some((x) => S.people[x].kind === 'agent');
        const mine = first && later ? all.filter(([k]) => k === 'steps' || k === 'holes') : all.filter(([k]) => !told.has(k));
        for (const [k] of mine) told.add(k);
        const words = mine.map((x) => x[1]).join(' ');
        submit(`# ${first ? words : words ? `also, ${/^[A-Z][a-z]/.test(words) ? words[0].toLowerCase() + words.slice(1) : words}` : 'nothing to add'}`, n);
      } else submit('# I\'m here. Ask how the room is doing, or give me something like "when r answers changes, have b fix it"', n);
      flush();
    }
  }

  // What is true in the room right now. An agent's answer is built from these, so it can't be wrong about the room.
  const DOING = { working: 'is working', pushed: 'pushed', stuck: 'is stuck', waiting: 'is waiting', reviewing: 'is reviewing', approved: 'approved', changes: 'wants changes', running: 'is running', green: 'is green', red: 'is red', fixed: 'is done fixing', deployed: 'deployed', selected: 'has an issue picked', showing: 'is showing an issue' };
  function facts() {
    const steps = top().filter((s) => !s.ended); const f = [];
    f.push(['steps', steps.length ? `${count(steps.length, 'step')}. ${steps.map((s) => `${label(s)} ${DOING[s.answer.name]}`).join(', ')}.` : 'Nothing is running yet.']);
    f.push(['holes', S.holes.length ? `${cap(count(S.holes.length, 'hole'))}: ${S.holes.map((h) => { const s = byPid(h.pid); const fl = fitsFor(s, h.answer); return `${label(s)}'s ${h.answer}, ${fl.length ? `which ${fl.map((x) => `${label(x.step)}'s ${x.input}`).join(' or ')} would take` : 'which nothing here takes'}`; }).join('; ')}.` : 'No holes.']);
    const total = S.steps.reduce((n, s) => n + s.spent, 0); const paid = steps.filter((s) => spentOf(s) >= 0.005);
    f.push(['spent', paid.length ? `${money(total)} so far, ${list(paid.map((s) => `${label(s)} ${money(spentOf(s))}`))}.` : 'Nothing spent yet.']);
    const wired = S.edges.filter((e) => e.state === 'wired');
    f.push(['edges', wired.length ? `${cap(count(wired.length, 'edge'))}: ${wired.map((e) => `${e.from.ref} ${e.answer} to ${e.to.ref} ${e.input}, ${e.by}'s, ${e.fired ? `fired ${times(e.fired)}` : 'not fired yet'}`).join('; ')}.` : 'No edges, so every answer waits for a person.']);
    const asked = S.edges.filter((e) => e.state === 'proposed');
    if (asked.length) f.push(['asked', `${cap(count(asked.length, 'edge'))} ${asked.length === 1 ? 'waits' : 'wait'} for a yes: ${asked.map((e) => `${e.from.ref} ${e.answer} to ${e.to.ref} ${e.input}`).join('; ')}.`]);
    const dead = wired.filter((e) => !canAct(e.by));
    if (dead.length) f.push(['dead', `${list([...new Set(dead.map((e) => e.by))])} is out, so ${dead.length === 1 ? 'that edge' : `${dead.length} of those edges`} won't fire.`]);
    return f;
  }

  // A task for an agent: "when ci goes red, have b fix it". The agent checks the edge the way the prompt's dim
  // line does, before typing anything. If it would not fit, the agent says so and proposes the one that does.
  async function agentTask(n, text) {
    const m = text.match(/\bwhen\s+@?([\w.-]+?)(?:'s)?\s+(?:goes|answers|says|is|turns|gets|hits|returns|reports)\s+@?(\w+)\s*,?\s*(?:then\s+)?have\s+@?([\w.-]+)\s+(\w+)/i);
    if (!m) return submit('# I can wire edges. Say it like "when r answers changes, have b fix it"', n);
    const [, fw, answer, tw, input] = m;
    // a word names a step, or a program with one step here; a program that needs no arguments, the agent may start
    const find = (w) => resolve(w) || top().find((x) => !x.ended && x.prog === w);
    const missing = [fw, tw].find((w) => !find(w) && !(P[w] && !Object.keys(P[w].args).length));
    if (missing) return submit(`# there's no ${missing} here. Start it and ask me again`, n);
    const stepFor = async (w) => {
      if (find(w)) return find(w);
      const name = freeName(w[0]); submit(`${w} as ${name}`, n); flush(); await sleep(900); await up();
      return resolve(name);
    };
    const from = await stepFor(fw); const to = await stepFor(tw);
    const asked = `@${label(from)}: ${answer} -> @${label(to)}.${input}`;
    const p = plan(asked, n);
    if (p.ok || p.code !== 'fit') return submit(asked, n);
    const af = declOf(from).answers[answer]; const need = declOf(to).inputs[input].filter((f) => !af.includes(f));
    let takers = fitsFor(from, answer); let started = '';
    if (!takers.length) {
      const prog = Object.keys(P).find((k) => !Object.keys(P[k].args).length && k !== from.prog && Object.values(P[k].inputs).some((f) => af.length && fit(af, f)));
      if (!prog) return submit(`# ${label(to)}'s ${input} needs ${list(need)}, and ${answer} doesn't carry ${need.length === 1 ? 'it' : 'them'}. Nothing I know takes ${answer}, so I have no edge to offer`, n);
      const name = freeName(prog[0]); submit(`${prog} as ${name}`, n); flush();
      await sleep(900); await up();
      takers = fitsFor(from, answer); started = `, so I started ${name}`;
    }
    const t = takers[0];
    submit(`# ${label(to)}'s ${input} needs ${list(need)}, and ${answer} doesn't carry ${need.length === 1 ? 'it' : 'them'}. ${t.step.prog} takes what ${answer} does carry${started}. How about this instead?`, n); flush();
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
  const adaHere = () => { if (S.people.ada.here) return true; dnote('ada is out of the project. Add her back first.'); return false; };
  const director = {
    'd-ada-r': () => { if (adaHere()) { dnote('ada takes r. Now try it yourself: review --by @scout as r'); act('ada', 'review --by @ada as r'); } },
    'd-ada-deploy': async () => {
      if (!adaHere()) return;
      dnote('ada wires onto b, a step she didn\'t start.');
      if (!resolve('deploy')) await act('ada', 'deploy as deploy');
      await act('ada', '@b: pushed -> @deploy.run');
    },
    'd-ada-same': () => {
      if (!adaHere()) return;
      const e = S.edges.filter((x) => x.state === 'wired' && x.by === ME).pop();
      if (!e) return dnote('Wire an edge first, like @b: pushed -> @r.check. Then press this.');
      dnote('ada types the edge you already wired.'); act('ada', edgeText(e));
    },
    'd-ada-hole': () => {
      if (!adaHere()) return;
      const h = S.holes.find((x) => fitsFor(byPid(x.pid), x.answer).length);
      if (!h) return dnote(S.holes.length ? 'No input in the room fits the open holes, so ada has nothing to send.' : 'No hole is open.');
      const line = byHand(h, fitsFor(byPid(h.pid), h.answer)[0]);
      dnote(`ada sends what you would: ${line}`); act('ada', line);
    },
    'd-ada-out': () => {
      const p = S.people.ada; p.here = !p.here;
      const hers = S.edges.filter((e) => e.by === 'ada' && e.state === 'wired');
      push('rule', '', p.here ? 'ada is back in the project' : 'ada was removed from the project', p.here ? 'Her edges fire again the next time their steps answer.' : `${hers.length ? `Her ${hers.length === 1 ? 'edge stays' : 'edges stay'} wired, and ${hers.length === 1 ? 'it gets' : 'each gets'} refused the next time it would fire, because an edge fires with its author's rights.` : 'She had wired no edge.'} Her steps keep running and her names stay taken.`);
      $('d-ada-out').textContent = p.here ? 'is removed from the project' : 'is added back';
      dnote(p.here ? 'ada is back.' : 'ada is out. Make b push again to see her edge refused: @b fix --notes "again"');
      flush();
    },
    'd-scout': async () => {
      dnote('scout looks for an answer and an input that fit, and proposes the edge.');
      setTyping('scout', true); await sleep(1500); await up(); setTyping('scout', false);
      submit(candidateEdge() || '# nothing to wire yet. I need two steps where one\'s answer fits the other\'s input', 'scout'); flush();
    },
    'd-close': () => {
      if (!ui.open) return;
      ui.gap = push('rule', '', 'pane closed'); ui.closedAt = S.log.length; ui.open = false;
      stage.innerHTML = '<div class="closed" id="closed"><div>The pane is closed. The room keeps running.</div></div>';
      $('d-close').disabled = true; $('d-open').disabled = false; dnote('The pane is closed. Everything keeps running.');
    },
    'd-open': () => {
      if (ui.open) return;
      const n = S.log.length - ui.closedAt; const gap = S.log[ui.closedAt - 1];
      if (gap && gap.k === 'rule') gap.html = n ? `pane closed, ${count(n, 'line')} since` : 'pane closed and reopened, nothing happened';
      ui.open = true; $('d-close').disabled = false; $('d-open').disabled = true; dnote('The pane is back.');
      mount();
    },
    'd-brain': () => {
      if (down) return;
      const record = JSON.stringify(S); // all the brain knows goes through this string, and nothing else survives
      down = true; dnote('The brain is down for a moment.'); flush();
      setTimeout(() => {
        S = JSON.parse(record); down = false;
        const again = reconcile();
        const live = top().filter((s) => !s.ended).length;
        push('rule', '', `brain restarted. ${count(live, 'step')}, ${count(S.edges.length, 'edge')} and ${count(S.holes.length, 'hole')} came back${again ? `, and ${count(again, 'edge')} fired for an answer it hadn't handled yet` : ', and nothing fired twice'}`, 'The brain reads the room back from its record. Each edge remembers the last answer it fired for, so a restart doesn\'t fire it again.');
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
  const ui = { open: true, history: [], hi: 0, draft: '', fixLine: null, shown: 0, lastTime: '', closedAt: 0, offered: null, sig: null, flash: {} };
  const stage = $('stage');
  let input = null;

  function mount() {
    stage.innerHTML = `<div class="wb">
      <section class="wb-room" aria-label="the room">
        <div class="wb-log" id="room" role="log" aria-label="the room's log"></div>
        <div class="wb-typing" id="typing" aria-live="polite"></div>
        <div class="wb-prompt"><span class="wb-ps" aria-hidden="true"><span class="r-room">${ROOM}</span> $</span><div class="wb-box"><pre aria-hidden="true"></pre><textarea id="prompt" rows="1" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-label="the prompt of ${ROOM}" aria-describedby="hint"></textarea></div></div>
        <div class="wb-under"><div id="hint"></div></div>
      </section>
      <aside class="wb-flow" id="flow" aria-label="the room's flow, as it is now"></aside>
    </div>`;
    input = $('prompt'); ui.shown = 0; ui.sig = null; ui.lastTime = '';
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
  // the line a refusal offered.
  function complete(before) {
    const tok = before.match(/(\S*)$/)[1]; const head = before.slice(0, before.length - tok.length);
    const live = top().filter((s) => !s.ended);
    const starts = (xs) => xs.filter((x) => x.startsWith(tok));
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
    if (/^(stop|why|save\s+\S+(\s+\S+)*)\s+$/.test(head)) return { tok, options: starts(live.filter((s) => !head.startsWith('save') || s.name).map(label)), after: ' ' };
    if (/^release\s+$/.test(head)) return { tok, options: starts(Object.keys(S.names)), after: ' ' };
    if (/^help\s+$/.test(head)) return { tok, options: starts([...Object.keys(HELP), 'programs']), after: '' };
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

  // the prompt's colors, and the one dim line under it that says what Enter would do
  function paint() {
    if (!ui.open) return;
    const v = input.value;
    stage.querySelector('.wb-box pre').innerHTML = v ? hl(v, true) + (v.endsWith('\n') ? ' ' : '') : ' ';
    const asked = S.edges.find((e) => e.state === 'proposed');
    let html = '';
    if (ui.offered) html = ui.offered.map((o) => `<code>${esc(o)}</code>`).join('  ');
    else if (down) html = 'the brain is restarting';
    else if (v.trim()) { const p = plan(v, ME); html = p.ok ? rich(p.hint) : `${rich(p.msg)}${p.fix ? ` Tab: <code>${hl(p.fix)}</code>` : ''}`; }
    else if (asked) html = `<code>y</code> or <code>n</code> for ${esc(asked.by)}'s <code>${hl(edgeText(asked))}</code>`;
    else if (ui.fixLine) html = 'Tab takes that line';
    else if (!ui.history.length) html = 'try <code>build --ticket 7 as b</code>, or <code>help</code>. Tab completes.';
    $('hint').innerHTML = html;
  }

  function renderTyping() {
    const el = $('typing'); if (!el) return;
    const part = (kind, verb) => { const ns = [...typing].filter(([, k]) => k === kind).map(([n]) => `<span class="r-${kind}">${n}</span>`); return ns.length ? `${ns.length > 1 ? `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]} are` : `${ns[0]} is`} ${verb}<span class="dots">…</span>` : ''; };
    el.innerHTML = [part('person', 'typing'), part('agent', 'thinking')].filter(Boolean).join(' &nbsp; ');
  }

  // The time shows once a minute, on the first line of that minute. Each line keeps its exact time for a hover.
  function renderLog(force) {
    const el = $('room'); if (!el) return;
    let html = '';
    for (; ui.shown < S.log.length; ui.shown++) {
      const e = S.log[ui.shown]; const t = hhmm(e.ts); const show = t !== ui.lastTime && e.k !== 'table' && e.k !== 'file';
      if (show) ui.lastTime = t;
      html += `<div class="ln ${e.k}" data-i="${ui.shown}" title="${new Date(e.ts).toTimeString().slice(0, 8)}"><span class="w ${e.wc}">${esc(e.who)}</span><div class="b">${e.html}</div><span class="tm">${show ? t : ''}</span></div>`;
    }
    if (!html) return;
    // follow the log, unless the reader has scrolled up to read
    const follow = force || el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    el.insertAdjacentHTML('beforeend', html);
    if (follow) el.scrollTop = el.scrollHeight;
  }
  // A hole's sign in the log keeps the accent only while the hole is open. The line itself never changes.
  function paintSigns() {
    const open = new Set(S.holes.map((h) => String(h.id)));
    for (const el of stage.querySelectorAll('#room .o[data-h]')) el.classList.toggle('shut', !open.has(el.dataset.h));
  }

  const answerHtml = (s) => {
    if (s.ended) return `ended${s.name ? ', name held' : ''}`;
    const n = s.answer.name; const d = declOf(s);
    const cls = d.busy.includes(n) ? 's-busy' : n === 'stuck' || n === 'red' ? 's-bad' : ['green', 'approved', 'deployed', 'fixed'].includes(n) ? 's-good' : '';
    return `<span class="${cls}">${esc(n)}</span>${esc(short('', s.answer.fields))}${isBusy(s) && !d.busy.includes(n) ? ', <span class="s-busy">at work</span>' : ''}`;
  };
  const whoHtml = (n) => `<span class="${whoClass(n)}">${esc(n)}</span>`;

  // The panel is what is true now, drawn from the brain's state every time. One line for a step, one more under
  // it when its answer is a hole, one line for an edge. Only the part that changed blinks, once.
  function renderFlow() {
    const el = $('flow'); if (!el) return;
    const sig = {}; const now = Date.now();
    // The panel is redrawn whole, so a blink that has started carries on from where it was instead of starting over.
    // The return value closes the class attribute it sits in and opens a style attribute.
    const chg = (key, signature) => { sig[key] = signature; if (ui.sig && ui.sig[key] !== signature) ui.flash[key] = now; const age = now - (ui.flash[key] || -1e9); return age < 900 ? ` chg" style="animation-delay:-${age}ms` : ''; };
    const steps = top();
    const total = S.steps.reduce((n, s) => n + s.spent, 0);
    let h = `<div class="fh"><span>flow</span><span class="q">${down ? 'brain restarting  ' : ''}<span id="total">${money(total)}</span></span></div>`;
    h += `<div class="here q">${Object.entries(S.people).map(([n, p]) => (p.here ? whoHtml(n) : `<span class="r-gone">${n}</span> out`)).join('  ')}</div>`;
    if (!steps.length) h += '<div class="none">no steps yet</div>';
    for (const s of steps) {
      const hole = S.holes.find((x) => x.pid === s.pid); const fl = hole ? fitsFor(s, hole.answer) : [];
      const hold = s.name ? S.names[s.name] : null;
      h += `<div class="st${s.ended ? ' ended' : ''}" data-step="${esc(label(s))}" data-pid="${s.pid}" data-answer="${esc(s.ended ? 'ended' : s.answer.name)}" data-by="${s.by}" title="${esc(`${s.text} · ${s.pid} · started by ${s.by}${hold && hold.by !== s.by ? ` · name held by ${hold.by}` : ''}`)}">`
        + `<span class="${s.ended ? '' : 'r-process'}">${esc(label(s))}</span><span class="an${chg(`s${s.pid}`, `${s.ended}|${short(s.answer.name, s.answer.fields)}`)}">${answerHtml(s)}</span>`
        + `<span class="by">${s.by === ME ? '' : whoHtml(s.by)}</span><span class="sp" data-spent="${s.pid}">${money(spentOf(s))}</span>`
        + (hole ? `<div class="ho${chg(`h${s.pid}`, fl.map((f) => label(f.step) + f.input).join())}" data-hole="${esc(label(s))}.${esc(hole.answer)}">-&gt; ? ${fl.length ? `fits ${fl.map((x) => `<code>${hl(`@${label(x.step)}.${x.input}`)}</code>`).join(' ')}` : 'nothing here takes it yet'}</div>` : '')
        + '</div>';
    }
    if (S.edges.length) h += '<div class="sh">edges</div>';
    for (const e of S.edges) {
      const out = !canAct(e.by);
      if (e.state === 'proposed') h += `<div class="ed" data-asked="${esc(edgeText(e))}" data-by="${e.by}"><span>${hl(edgeText(e))}</span><span class="by">${whoHtml(e.by)}</span><span class="ct${chg(`e${e.id}`, 'proposed')}">y/n?</span></div>`;
      else h += `<div class="ed" data-edge="${esc(edgeText(e))}" data-by="${e.by}" data-state="${esc(stateOf(e))}" data-fired="${e.fired}" title="${esc(`wired by ${authorOf(e)} at ${hhmm(e.at)}`)}"><span>${hl(edgeText(e))}</span><span class="by">${whoHtml(e.by)}${e.yesBy ? `<span class="q">+${esc(e.yesBy)}</span>` : ''}${out ? '<span class="q"> out</span>' : ''}</span><span class="ct${chg(`e${e.id}`, `${e.by}|${e.fired}|${e.refused}`)}">${e.refused ? '<span class="x">refused</span>' : e.fired ? `×${e.fired}` : ''}</span></div>`;
    }
    el.innerHTML = h;
    ui.sig = sig;
  }
  function paintSpent() {
    for (const el of stage.querySelectorAll('[data-spent]')) { const s = byPid(el.dataset.spent); if (s) { const t = money(spentOf(s)); if (el.textContent !== t) el.textContent = t; } }
    const tot = $('total'); if (tot) tot.textContent = money(S.steps.reduce((n, s) => n + s.spent, 0));
  }
  function flush(force) {
    if (!ui.open) return;
    renderLog(force); paintSigns(); renderFlow(); paint(); dirty = false;
  }

  // ── start ──
  for (const [id, fn] of Object.entries(director)) {
    $(id).addEventListener('mousedown', (ev) => ev.preventDefault()); // the prompt keeps the focus
    $(id).addEventListener('click', () => { fn(); if (ui.open && input) input.focus(); });
  }
  mount();
  setInterval(() => { tick(100 * SPEED); if (!ui.open) return; if (dirty) flush(); else paintSpent(); }, 100);
  window.fabsh = { state: () => S, submit: (line, who) => { const p = submit(line, who || ME); flush(); return p; } };
})();
