// PROTOTYPE, never merged: five ways fabsh could write, run and steer a flow.
//
// variant-d.js: "Fill the holes". Typed holes, as in Agda, Idris or Hazel, in a structured editor: each route that
// still needs a target is a `???` hole, a hole offers only what fits, nothing runs while anything is open, a running job
// is one status line, and you steer it from a small keyboard palette. Every word goes through window.Flow (core.js).
(function () {
  'use strict';

  const ME = '@owner';
  const PEOPLE = ['@owner', '@scout'];
  const AGENTS = ['@scout'];
  const HOLE = '???';
  // While the engine reads the text, each hole stands in as `stopped`: a target that always parses and always fits.
  // The engine has no hole of its own, and a bare `?` breaks its reading of the rest of a block.
  const FILL = 'stopped';

  // ── pure helpers: no DOM. The node check in the scratchpad drives these too. ─────────────────────────────────────

  /** Holes are three `?` tokens in a row, as the engine's own roles split them, so a `???` in a string is not one. */
  const findHoles = (Flow, text) => {
    if (!text.includes(HOLE)) return [];
    const spans = Flow.roles(text);
    const out = [];
    for (let k = 0; k + 2 < spans.length; k++) {
      const [a, b, c] = [spans[k], spans[k + 1], spans[k + 2]];
      if (a.text === '?' && b.text === '?' && c.text === '?' && b.from === a.to && c.from === b.to) {
        out.push({ from: a.from, to: c.to });
        k += 2;
      }
    }
    return out;
  };

  /** Puts reps[i] in place of hole i, and keeps a map between the two texts' positions. */
  const replaceHoles = (text, holes, reps) => {
    let out = '';
    let at = 0;
    const segs = [];
    holes.forEach((h, i) => {
      out += text.slice(at, h.from);
      const nfrom = out.length;
      out += reps[i];
      segs.push({ from: h.from, to: h.to, nfrom, nto: out.length });
      at = h.to;
    });
    out += text.slice(at);
    const toOrig = (p) => {
      let d = 0;
      for (const s of segs) {
        if (p <= s.nfrom) break;
        if (p < s.nto) return Math.min(s.to, s.from + (p - s.nfrom));
        d = s.to - s.nto;
      }
      return p + d;
    };
    const toNew = (p) => {
      let d = 0;
      for (const s of segs) {
        if (p <= s.from) break;
        if (p < s.to) return Math.min(s.nto, s.nfrom + (p - s.from));
        d = s.nto - s.to;
      }
      return p + d;
    };
    return { text: out, toOrig, toNew };
  };

  const allStandIn = (text, holes) => replaceHoles(text, holes, holes.map(() => FILL));
  const standInsBut = (holes, k, rep) => holes.map((_, i) => (i === k ? rep : FILL));

  const mapDiag = (d, S) => {
    const m = { ...d, from: S.toOrig(d.from), to: S.toOrig(d.to) };
    if (d.fix) m.fix = { ...d.fix, from: S.toOrig(d.fix.from), to: S.toOrig(d.fix.to) };
    return m;
  };

  /** One reading of the editor: its holes, the engine's check with each hole standing in, and what is still open. */
  const study = (Flow, text, env) => {
    const holes = findHoles(Flow, text);
    const S = allStandIn(text, holes);
    const c = Flow.check(S.text, env);
    const inHole = (d) => holes.some((h) => d.from < h.to && Math.max(d.to, d.from + 1) > h.from);
    const diags = c.diagnostics.map((d) => mapDiag(d, S)).filter((d) => !inHole(d));
    const errors = diags.filter((d) => d.severity === 'error');
    return {
      text, holes, kind: c.kind, flow: holes.length ? null : c.flow || null,
      diags, errors, raw: c.diagnostics.filter((d) => d.severity === 'error'),
      loops: errors.filter((d) => d.code === 'cycle-without-cap'),
      unrouted: errors.filter((d) => d.code === 'answer-not-routed'),
      others: errors.filter((d) => d.code !== 'cycle-without-cap' && d.code !== 'answer-not-routed'),
      warnings: diags.filter((d) => d.severity === 'warning'),
    };
  };

  /** What fits in hole k: the engine's completion at that spot, with the hole empty and every other hole standing in. */
  const holeOffer = (Flow, text, holes, k, env) => {
    const T = replaceHoles(text, holes, standInsBut(holes, k, ''));
    const at = T.toNew(holes[k].from);
    const r = Flow.complete(T.text, at, env);
    // the goal: the answer this route starts from, as the engine's roles name it
    const before = Flow.roles(T.text, env).filter((s) => s.to <= at);
    const last = before[before.length - 1];
    const ans = [...before].reverse().find((s) => s.role === 'answer');
    const goal = last && last.text === '->' && ans ? ans.info || ans.text : null;
    return { slot: r.slot, items: r.items, hint: r.hint, goal };
  };

  /** What a fill would leave: the errors the engine finds after it that it did not find before. */
  const fillPreview = (Flow, text, holes, k, insert, env, baseline) => {
    const T = replaceHoles(text, holes, standInsBut(holes, k, insert));
    const c = Flow.check(allStandIn(T.text, findHoles(Flow, T.text)).text, env);
    const seen = new Set(baseline.map((d) => d.code + '|' + d.message));
    return c.diagnostics.filter((d) => d.severity === 'error' && !seen.has(d.code + '|' + d.message));
  };

  /** New rows for a block just opened: one `answer -> ???` per answer that still needs a route. */
  const holeRows = (Flow, text, caret, env) => {
    const S = allStandIn(text, findHoles(Flow, text));
    const r = Flow.complete(S.text, S.toNew(caret), env);
    if (r.slot !== 'answer' || !r.items.length) return null;
    return r.items.map((it) => it.insert + HOLE);
  };

  /** A route that does not fit becomes a hole: its target, from the span after its last `->` to the error's end. */
  const targetSpan = (Flow, text, d) => {
    const spans = Flow.roles(text).filter((s) => s.from >= d.from && s.to <= d.to);
    const arrows = spans.filter((s) => s.text === '->');
    if (!arrows.length) return null;
    const next = spans.find((s) => s.from >= arrows[arrows.length - 1].to);
    return next ? { from: next.from, to: d.to } : null;
  };

  /** The run line, from the engine's own flag completion: each needed flag gets a hole, and so does the job's name. */
  const makeRunLine = (Flow, name, env) => {
    let line = name + ' ';
    const r = Flow.complete(line, line.length, env);
    for (const it of r.items.filter((x) => x.kind === 'flag' && x.note === 'needed')) line += it.insert + HOLE + ' ';
    const as = r.items.find((x) => x.label === 'as');
    return as ? line + as.insert + HOLE : line.trimEnd();
  };

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  const joinWords = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

  /** What stands between the script and a job. Nothing runs until `ok`. */
  const readiness = (Flow, S, ctx) => {
    if (!S || !S.text.trim()) return { ok: false, label: 'Run: write a flow first', why: ['the editor is empty'] };
    if (S.kind !== 'flow') return { ok: false, label: 'Run: this is a shell word, not a flow', why: ['the editor holds flows; steer a job with Ctrl+K'] };
    const parts = [];
    if (S.holes.length) parts.push(plural(S.holes.length, 'hole'));
    if (S.loops.length) parts.push(plural(S.loops.length, 'loop') + ' with no cap');
    if (S.unrouted.length) parts.push(plural(S.unrouted.length, 'answer') + ' with no route');
    if (S.others.length) parts.push(plural(S.others.length, 'error'));
    if (parts.length) return { ok: false, label: `Run: ${joinWords(parts)} left`, why: parts };
    if (!S.flow || !Object.keys(S.flow.steps).length) return { ok: false, label: 'Run: add a step first', why: ['the flow has no step yet'] };
    const running = (n) => ctx.jobs[n] && ctx.jobs[n].status === 'running';
    const args = Object.keys(S.flow.args);
    if (args.length) {
      if (!ctx.saved || ctx.saved.text !== S.text) return { ok: false, label: ctx.saved ? 'Run: save again, the script changed' : 'Run: save the script first', why: [`it takes ${args.map((a) => '--' + a).join(', ')}, so it runs by name once saved`] };
      const t = ctx.runText || '';
      const holes = findHoles(Flow, t);
      if (holes.length) return { ok: false, label: `Run: ${plural(holes.length, 'hole')} in the run line`, why: ['fill the run line'] };
      const c = Flow.check(t, { jobs: ctx.jobs });
      const errs = c.diagnostics.filter((d) => d.severity === 'error');
      if (c.kind !== 'flow' || !c.ok) return { ok: false, label: `Run: the run line has ${plural(errs.length || 1, 'error')}`, why: errs.map((d) => d.message) };
      const name = c.flow.name || Object.keys(c.flow.steps)[0];
      if (running(name)) return { ok: false, label: `Run: ${name} is still running, name it something else`, why: [`a job named ${name} is running`] };
      return { ok: true, label: t.trim(), mono: true, flow: c.flow, name };
    }
    let name = S.flow.name;
    if (!name) { let n = 1; while (running('j' + n)) n++; name = 'j' + n; }
    if (running(name)) return { ok: false, label: `Run: ${name} is still running`, why: [`a job named ${name} is running; change its \`as\``] };
    return { ok: true, label: `as job ${name}`, flow: S.flow, name };
  };

  /** The one-line status of a job: `t7  b:pushed  r:reviewing r1  c:-  caps 0/2 0/3`. */
  const statusParts = (s) => {
    const parts = [];
    const lastCase = (step) => { for (let i = s.trace.length - 1; i >= 0; i--) if (s.trace[i].kind === 'answer' && s.trace[i].step === step) return s.trace[i].case; return null; };
    for (const x of s.steps) {
      let say;
      if (x.status === 'idle') say = '-';
      else if (x.status === 'crashed') say = 'crashed';
      else if (x.status === 'waiting') say = x.waitingFor ? `waiting ${x.waitingFor}` : 'waiting';
      else say = x.case || x.status;
      const round = x.status === 'working' && x.handled ? ` r${x.handled}` : '';
      parts.push({ text: `${x.name}:${say}${round}`, tone: x.status, title: `${x.name} (${x.program} ${x.version}): ${x.status}${x.case ? `, last ${x.case}` : ''}${round ? `, on its input number ${x.handled}` : ''}` });
    }
    for (const g of s.gates) parts.push({ text: `${g.name}:${g.decided ? lastCase(g.name) || 'decided' : `${g.got.length}/${g.members.length}`}`, tone: g.decided ? 'answered' : 'working', title: `gate ${g.name}: has ${g.got.join(', ') || 'nothing'} of ${g.members.join(', ')}` });
    if (s.round) parts.push({ text: `round ${s.round.n}`, tone: 'cap', title: `${s.round.by}: head ${s.round.value || 'none yet'}` });
    if (s.caps.length) parts.push({ text: `caps ${s.caps.map((c) => `${c.used}/${c.max}`).join(' ')}`, tone: s.caps.some((c) => c.left === 0) ? 'warn' : 'cap', title: s.caps.map((c) => `${c.route}: ${c.used} of ${c.max} used`).join('; ') });
    if (s.pending.length) parts.push({ text: `${s.pending.length} on the way`, tone: 'cap', title: s.pending.map((p) => `${p.from} to ${p.to}`).join('; ') });
    const held = Object.keys(s.held || {});
    if (held.length) parts.push({ text: `held ${held.join(' ')}`, tone: 'crashed', title: held.map((h) => `${h}: ${s.held[h]}`).join('; ') });
    return parts;
  };

  const INJECT_SAYS = {
    'ci-rerun': 'CI goes green, reruns, then goes red on the same commit',
    'repeat-push': 'build sends the same push twice',
    'late-approval': 'an approval for an older head arrives late',
    'person-away': 'the asked person never answers',
    'host-restart': 'the host restarts, and ci comes back as 2.0.0',
    'step-crash': 'the busiest step crashes',
  };

  const STARTS = [
    { id: 'first', label: 'land.fabsh, first try', name: 'land', text: (F) => F.samples.firstTry },
    { id: 'blank', label: 'a new script', name: 'land', text: () => '// land.fabsh: one ticket, from first push to done\nargs --ticket number\n\n' },
    { id: 'land', label: 'land.fabsh, fixed', name: 'land', text: (F) => F.samples.land },
    { id: 'keyed', label: 'land2.fabsh: rounds, a gate, an ask', name: 'land2', text: (F) => F.samples.keyed },
    { id: 'pipe', label: 'a pipe, no args', name: 'pipe', text: (F) => F.samples.pipe },
  ];

  // ── the page ─────────────────────────────────────────────────────────────────────────────────────────────────────

  const STYLE = `
  .vd { --bg:#111113; --pane:#18191b; --sunk:#0c0d0e; --ink:#edeef0; --faint:#b0b4ba; --dim:#80838d; --line:#2b2d31;
    --accent:#9eb1ff; --run:#ffca16; --done:#71d083; --back:#ff9592; --warn:#ffca16; --hole:#c4a7ff; --holebg:rgba(180,148,255,.16);
    --c-program:#b494ff; --c-step:#e08cf0; --c-input:#ffa359; --c-answer:#5ecc71; --c-flag:#ffb77a; --c-value:#4cccb9;
    --c-keyword:#ff678d; --c-op:#08c0ef; --c-punct:#8b8d98; --c-comment:#6f7177; --c-field:#ffcf8a; --c-type:#e08cf0;
    --c-job:#ffca16; --c-verb:#ff678d; --c-agent:#4cccb9; --c-text:#edeef0; --c-unknown:#ff9592;
    height:100%; display:grid; grid-template-rows:auto minmax(0,1fr) auto; background:var(--bg); color:var(--ink); font:14px/1.5 var(--sans); position:relative; }
  .vd code, .vd .mono { font-family:var(--mono); font-variant-ligatures:none; font-size:12.5px; }
  .vd button, .vd select, .vd input[type=number], .vd input[type=text] { font:13px var(--sans); color:var(--ink); background:var(--pane); border:1px solid var(--line); border-radius:6px; padding:3px 9px; min-height:28px; }
  .vd button { cursor:pointer; }
  .vd button:hover:not(:disabled) { border-color:var(--dim); }
  .vd button:disabled { opacity:.6; cursor:not-allowed; }
  .vd :focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
  .vd-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }

  .vd-top { display:flex; align-items:center; gap:8px; padding:7px 12px; border-bottom:1px solid var(--line); background:var(--pane); }
  .vd-title { font-weight:600; display:flex; gap:8px; align-items:baseline; margin-right:6px; }
  .vd-title span { font-weight:400; color:var(--faint); font-size:13px; }
  .vd-top label { display:flex; gap:6px; align-items:center; color:var(--faint); font-size:13px; }
  .vd-top select { cursor:pointer; }
  .vd-top input[type=number] { width:58px; }
  .vd-grow { flex:1; }
  .vd-clock { display:flex; gap:6px; align-items:center; padding-left:10px; border-left:1px solid var(--line); }
  .vd-run { font-weight:600 !important; min-width:250px; max-width:420px; text-align:left; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .vd-run.ready { background:#1f3a26 !important; border-color:var(--done) !important; }
  .vd-run .mono { font-weight:500; }

  .vd-main { display:grid; grid-template-columns:minmax(0,1fr) 390px; min-height:0; }
  .vd-left { display:grid; grid-template-rows:minmax(0,1fr) auto; min-height:0; border-right:1px solid var(--line); }
  .vd-edscroll { overflow:auto; min-height:0; padding:10px 0 30px; background:var(--sunk); }
  .vd-ed { display:flex; width:max-content; min-width:100%; min-height:100%; }
  .vd-gutter { color:var(--dim); font:13px/1.6 var(--mono); text-align:right; padding:0 10px 0 12px; user-select:none; white-space:pre; min-width:42px; flex:none; }
  .vd-code { position:relative; flex:1 0 auto; margin-right:16px; }
  .vd-code pre, .vd-code textarea, .vd-line pre, .vd-line textarea { margin:0; padding:0; border:0; font:13px/1.6 var(--mono); white-space:pre; font-variant-ligatures:none; tab-size:2; letter-spacing:0; }
  .vd-code pre { min-height:100%; color:var(--ink); }
  .vd-code textarea, .vd-line textarea { position:absolute; inset:0; width:100%; height:100%; resize:none; overflow:hidden; background:transparent; color:transparent; caret-color:var(--ink); outline:none; }
  .vd-code textarea::selection, .vd-line textarea::selection { background:rgba(158,177,255,.38); color:transparent; }
  .vd .hole { background:var(--holebg); color:var(--hole); border-radius:3px; box-shadow:inset 0 0 0 1px rgba(196,167,255,.55); }
  .vd .hole.on { background:rgba(158,177,255,.30); color:#fff; box-shadow:inset 0 0 0 1.5px var(--accent); }
  .vd .r-program { color:var(--c-program); } .vd .r-step { color:var(--c-step); } .vd .r-input { color:var(--c-input); } .vd .r-answer { color:var(--c-answer); }
  .vd .r-flag { color:var(--c-flag); } .vd .r-value { color:var(--c-value); } .vd .r-keyword { color:var(--c-keyword); } .vd .r-op { color:var(--c-op); }
  .vd .r-punct { color:var(--c-punct); } .vd .r-comment { color:var(--c-comment); font-style:italic; } .vd .r-field { color:var(--c-field); } .vd .r-type { color:var(--c-type); }
  .vd .r-job { color:var(--c-job); } .vd .r-verb { color:var(--c-verb); font-weight:600; } .vd .r-agent { color:var(--c-agent); } .vd .r-text { color:var(--c-text); }
  .vd .r-unknown { color:var(--c-unknown); text-decoration:underline wavy var(--c-unknown); text-underline-offset:3px; }
  .vd .e-error { text-decoration:underline wavy var(--back); text-underline-offset:3px; }
  .vd .e-warning { text-decoration:underline dotted var(--warn); text-underline-offset:3px; }

  .vd-runrow { border-top:1px solid var(--line); background:var(--pane); padding:8px 12px; display:grid; gap:6px; font-size:13px; }
  .vd-runrow .says { color:var(--faint); }
  .vd-runrow .row { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
  .vd-runrow label { display:flex; gap:6px; align-items:center; color:var(--faint); }
  .vd-runrow input[type=text] { width:100px; font-family:var(--mono); font-size:12.5px; }
  .vd-line { position:relative; flex:1; min-width:260px; background:var(--sunk); border:1px solid var(--line); border-radius:6px; padding:4px 8px; overflow:hidden; }
  .vd-line:focus-within { border-color:var(--accent); }
  .vd-linebox { position:relative; }
  .vd-line pre { min-height:1.6em; }

  .vd-side { display:grid; grid-template-rows:auto minmax(0,1fr); min-height:0; background:var(--pane); }
  .vd-sec { padding:10px 12px; overflow:auto; min-height:0; }
  .vd-sec + .vd-sec { border-top:1px solid var(--line); }
  .vd-open { max-height:330px; }
  .vd-sec h3 { margin:0 0 6px; font-size:12px; font-weight:600; text-transform:uppercase; letter-spacing:.04em; color:var(--faint); display:flex; gap:8px; align-items:center; }
  .vd-sec h3 .n { font:600 11px var(--sans); border:1px solid currentColor; border-radius:999px; padding:0 6px; text-transform:none; letter-spacing:0; }
  .vd-sec h3 .n.bad { color:var(--back); } .vd-sec h3 .n.ok { color:var(--done); }
  .vd-sec h3 .sp { flex:1; }
  .vd-sec h3 button { min-height:22px; padding:0 7px; font-size:12px; text-transform:none; letter-spacing:0; }
  .vd-todo { list-style:none; margin:0; padding:0; display:grid; gap:5px; }
  .vd-todo li { border:1px solid var(--line); border-radius:6px; padding:5px 8px; cursor:pointer; background:var(--bg); font-size:13px; }
  .vd-todo li:hover { border-color:var(--dim); }
  .vd-todo li.on { border-color:var(--accent); box-shadow:inset 3px 0 0 var(--accent); }
  .vd-todo li .head { display:flex; gap:6px; align-items:baseline; }
  .vd-todo li .where { color:var(--dim); font-size:12px; margin-left:auto; white-space:nowrap; }
  .vd-todo li pre { margin:3px 0 0; font:12px/1.45 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; }
  .vd-todo li .hint { color:var(--faint); font-size:12.5px; }
  .vd-todo li .acts { display:flex; gap:6px; margin-top:4px; flex-wrap:wrap; }
  .vd-todo li .acts:empty { display:none; }
  .vd-todo li .acts button { min-height:22px; padding:0 7px; font-size:12px; }
  .vd-tag { display:inline-block; font:600 11px/1.4 var(--sans); border:1px solid currentColor; border-radius:4px; padding:0 5px; white-space:nowrap; flex:none; align-self:flex-start; }
  .vd .vd-tag.hole { color:var(--hole); background:transparent; box-shadow:none; }
  .vd-tag.loop, .vd-tag.error, .vd-tag.route, .vd-tag.unrouted, .vd-tag.stopped, .vd-tag.crashed { color:var(--back); }
  .vd-tag.warning, .vd-tag.late, .vd-tag.waiting { color:var(--warn); } .vd-tag.dropped, .vd-tag.note, .vd-tag.idle { color:var(--faint); }
  .vd-tag.routed, .vd-tag.done, .vd-tag.ok, .vd-tag.fits { color:var(--done); } .vd-tag.running, .vd-tag.working { color:var(--run); }
  .vd-tag.map { color:var(--accent); } .vd-tag.end { color:var(--c-keyword); }
  .vd-empty { color:var(--dim); font-size:13px; margin:0; }
  .vd-ins .goal { margin:0 0 8px; font-size:13px; }
  .vd-ins .goal code { color:var(--c-answer); }
  .vd-ins pre.at { margin:0 0 6px; font:12.5px/1.5 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; background:var(--sunk); border:1px solid var(--line); border-radius:6px; padding:4px 8px; }
  .vd-ins .keys { color:var(--dim); font-size:12px; margin:0 0 6px; }
  .vd-cands { list-style:none; margin:0; padding:0; display:grid; gap:4px; }
  .vd-cands li { display:grid; grid-template-columns:18px minmax(0,1fr) auto; gap:2px 8px; padding:5px 8px; border:1px solid var(--line); border-radius:6px; cursor:pointer; background:var(--bg); align-items:baseline; }
  .vd-cands li[aria-selected=true] { border-color:var(--accent); background:#1d2130; }
  .vd-cands li .k { color:var(--dim); font:12px var(--mono); }
  .vd-cands li .lab { font:12.5px var(--mono); overflow-wrap:anywhere; }
  .vd-cands li .note, .vd-cands li .after { grid-column:2 / -1; font-size:12.5px; color:var(--faint); }
  .vd-cands li .after.bad { color:var(--back); }
  .vd-cands li .after.good { color:var(--done); }

  .vd-dock { border-top:1px solid var(--line); background:var(--bg); max-height:340px; display:grid; grid-template-rows:auto minmax(0,1fr); min-height:0; }
  .vd-dockhead { display:flex; gap:10px; align-items:center; padding:5px 12px; font-size:12.5px; color:var(--faint); border-bottom:1px solid var(--line); background:var(--pane); }
  .vd-dockhead b { color:var(--ink); font-weight:600; }
  .vd-dockhead kbd { font:11.5px var(--mono); border:1px solid var(--line); border-bottom-width:2px; border-radius:4px; padding:0 4px; color:var(--ink); }
  .vd-dockhead button { min-height:22px !important; padding:0 8px !important; font-size:12px !important; }
  .vd-msg { margin-left:auto; color:var(--ink); max-width:58%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .vd-msg.bad { color:var(--back); } .vd-msg.ok { color:var(--done); }
  .vd-jobs { overflow:auto; min-height:0; }
  .vd-jobs > .vd-empty { padding:8px 12px; }
  .vd-sl { all:unset; box-sizing:border-box; width:100%; display:flex; gap:14px; align-items:baseline; padding:4px 12px; font:12.5px/1.6 var(--mono); cursor:pointer; border-bottom:1px solid #1d1f23; white-space:nowrap; overflow:hidden; }
  .vd-sl:hover { background:#16171a; }
  .vd-sl:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
  .vd-sl.sel { background:#171a22; box-shadow:inset 3px 0 0 var(--accent); }
  .vd-sl .tw { color:var(--dim); width:10px; }
  .vd-sl .jn { color:var(--c-job); font-weight:600; min-width:28px; }
  .vd-sl .p.working { color:var(--run); } .vd-sl .p.waiting { color:var(--warn); text-decoration:underline dotted; } .vd-sl .p.crashed { color:var(--back); }
  .vd-sl .p.idle { color:var(--dim); } .vd-sl .p.answered, .vd-sl .p.stopped { color:var(--ink); } .vd-sl .p.cap { color:var(--faint); } .vd-sl .p.warn { color:var(--warn); }
  .vd-sl .end { margin-left:auto; display:flex; gap:10px; align-items:baseline; color:var(--dim); font-family:var(--sans); font-size:12.5px; }
  .vd-panel { padding:8px 12px 10px 34px; border-bottom:1px solid var(--line); background:#141518; display:grid; grid-template-columns:minmax(0,1.15fr) minmax(0,1fr); gap:6px 18px; font-size:12.5px; }
  .vd-panel h4 { margin:0 0 2px; font-size:11.5px; text-transform:uppercase; letter-spacing:.04em; color:var(--faint); font-weight:600; }
  .vd-panel .full { grid-column:1 / -1; }
  .vd-panel table { border-collapse:collapse; width:100%; }
  .vd-panel th { text-align:left; color:var(--faint); font-weight:600; padding:1px 8px 1px 0; border-bottom:1px solid var(--line); }
  .vd-panel td { padding:1px 8px 1px 0; vertical-align:top; }
  .vd-panel .kv { display:grid; grid-template-columns:auto minmax(0,1fr); gap:1px 10px; }
  .vd-panel .kv > span:nth-child(odd) { color:var(--faint); }
  .vd-panel .val { color:var(--c-value); }
  .vd-trace { list-style:none; margin:0; padding:0; max-height:120px; overflow:auto; border:1px solid var(--line); border-radius:6px; }
  .vd-trace li { display:grid; grid-template-columns:28px 1fr; gap:6px; padding:1px 6px 1px 0; border-bottom:1px solid #1f2125; }
  .vd-trace li .t { color:var(--dim); font:11.5px var(--mono); text-align:right; }
  .vd-trace li.dim { color:var(--dim); }

  .vd-pal { position:absolute; left:50%; bottom:24px; transform:translateX(-50%); width:680px; max-width:calc(100% - 40px); z-index:20; background:#1b1c20; border:1px solid var(--accent); border-radius:10px; box-shadow:0 14px 48px rgba(0,0,0,.6); padding:8px; display:grid; gap:6px; }
  .vd-pal[hidden] { display:none; }
  .vd-pal .ph { display:flex; gap:8px; align-items:baseline; font-size:12.5px; color:var(--faint); padding:0 4px; }
  .vd-pal .ph b { color:var(--ink); }
  .vd-pal .ph .sp { flex:1; }
  .vd-pal ul { list-style:none; margin:0; padding:0; display:grid; gap:2px; max-height:240px; overflow:auto; }
  .vd-pal li { display:grid; grid-template-columns:30px 130px minmax(0,1fr); gap:8px; padding:4px 6px; border-radius:6px; cursor:pointer; align-items:baseline; font-size:13px; }
  .vd-pal li[aria-selected=true] { background:#262a36; box-shadow:inset 2px 0 0 var(--accent); }
  .vd-pal li .k { font:12px var(--mono); color:var(--dim); }
  .vd-pal li .w { font:12.5px var(--mono); }
  .vd-pal li .d { color:var(--faint); }
  .vd-pal .diag { font-size:12.5px; padding:0 4px; }
  .vd-pal .diag.error { color:var(--back); } .vd-pal .diag.note { color:var(--faint); } .vd-pal .diag.warning { color:var(--warn); }
  `;

  const TEMPLATE = `
  <div class="vd-top">
    <div class="vd-title"><b>fabsh</b><span>fill the holes</span></div>
    <label>start from <select data-act="start" aria-label="start from">${STARTS.map((s) => `<option value="${s.id}">${s.label}</option>`).join('')}</select></label>
    <span class="vd-grow"></span>
    <button type="button" class="vd-run" data-act="run" disabled aria-describedby="vd-runwhy">Run</button>
    <div class="vd-clock" role="group" aria-label="clock">
      <button type="button" data-act="play" aria-pressed="true">pause</button>
      <button type="button" data-act="step" title="one tick for every job">step</button>
      <select data-act="speed" aria-label="clock speed"><option value="1100">slow</option><option value="550" selected>normal</option><option value="160">fast</option></select>
      <label>seed <input type="number" data-act="seed" value="42" aria-label="seed for new jobs"></label>
    </div>
  </div>
  <div class="vd-main">
    <div class="vd-left">
      <div class="vd-edscroll">
        <div class="vd-ed">
          <div class="vd-gutter" aria-hidden="true">1</div>
          <div class="vd-code">
            <pre class="vd-hl" aria-hidden="true"></pre>
            <textarea class="vd-input" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" aria-label="the script" aria-describedby="vd-holesay"></textarea>
          </div>
        </div>
      </div>
      <div class="vd-runrow" aria-label="save and run"></div>
    </div>
    <aside class="vd-side">
      <section class="vd-sec vd-open" aria-label="still open"></section>
      <section class="vd-sec vd-ins" aria-label="the hole"></section>
    </aside>
  </div>
  <div class="vd-dock">
    <div class="vd-dockhead"><b>jobs</b><span>click a line to open it</span><button type="button" data-act="pal"><kbd>Ctrl</kbd>+<kbd>K</kbd> steer: send, answer, stop, inject</button><span class="vd-msg" role="status" aria-live="polite"></span></div>
    <div class="vd-jobs"></div>
  </div>
  <div class="vd-pal" role="dialog" aria-label="steer a job" hidden></div>
  <div class="vd-sr" id="vd-runwhy" aria-live="polite"></div>
  <div class="vd-sr" id="vd-holesay" aria-live="polite"></div>`;

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  /** fabsh's sentences are sans; a `name` inside one is mono. */
  const prose = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');

  const SLOT_SAYS = {
    target: 'inputs this answer fits, best first, then the two ends',
    'target-input': 'inputs of that step this answer fits',
    answer: 'answers with no route yet',
    flag: 'flags this program takes',
    'flag-value': 'values that fit this flag',
    'map-field': 'fields the input needs',
    'map-value': 'fields of the answer that fit',
    'key-field': 'fields to key rounds by',
    program: 'programs',
    statement: 'a program, or a word that starts a line',
    start: 'a program, or a word that starts a line',
    'route-mod': 'what comes after an answer',
    'new-name': 'a new name',
    type: 'types',
    member: 'steps for the gate',
    'member-answer': 'answers of that step',
  };
  const fitWord = (it) => (it.fit === 'map' ? 'with a map' : it.fit === 'warn' ? 'warning' : 'fits');

  function mount(root, Flow) {
    const style = document.createElement('style');
    style.textContent = STYLE;
    document.head.appendChild(style);
    root.classList.add('vd');
    root.innerHTML = TEMPLATE;
    const $ = (s) => root.querySelector(s);

    // ── state ──
    const jobs = new Map(); // name -> { run, unsub, open }
    let selJob = null;
    let playing = true;
    let speed = 550;
    let start = STARTS[0];
    let saved = null; // { name, text }
    let saveName = start.name;
    let runText = null; // the run line's text, kept across saves
    let lastStudy = null;
    let active = null; // the editor whose hole or caret the side panel shows
    let pal = null;

    const env = () => ({ jobs: Object.fromEntries([...jobs].map(([n, j]) => [n, j.run])), agents: AGENTS, people: PEOPLE, me: ME });

    /** Colors from the engine's roles, read with every hole standing in; each hole is drawn as a hole. */
    const paint = (text, holes, focus) => {
      const S = allStandIn(text, holes);
      const spans = Flow.roles(S.text, env());
      const marks = holes.map((h, i) => ({ from: h.from, to: h.to, hole: i }));
      for (const s of spans) {
        const from = S.toOrig(s.from);
        const to = S.toOrig(s.to);
        if (holes.some((h) => from < h.to && to > h.from)) continue;
        marks.push({ from, to, s });
      }
      marks.sort((a, b) => a.from - b.from);
      let out = '';
      let at = 0;
      for (const m of marks) {
        if (m.from < at) continue;
        out += esc(text.slice(at, m.from));
        const t = esc(text.slice(m.from, m.to));
        if (m.hole !== undefined) out += `<span class="hole${m.hole === focus ? ' on' : ''}" title="a hole: something still goes here">${t}</span>`;
        else {
          const cls = `r-${m.s.role}${m.s.err && m.s.role !== 'unknown' ? ' e-' + m.s.err : ''}`;
          const tip = m.s.reason || m.s.info;
          out += `<span class="${cls}"${tip ? ` title="${esc(tip)}"` : ''}>${t}</span>`;
        }
        at = m.to;
      }
      return out + esc(text.slice(at));
    };

    // ── an editor with holes: the script, and the run line ──
    function makeEditor(ta, pre, opts) {
      const ed = { ta, pre, holes: [], focus: -1, pick: 0, released: -1, offer: null, previews: null, caretOffer: null, picking: false, single: !!opts.single };
      ed.text = () => ta.value;
      ed.holeAt = (p) => ed.holes.findIndex((h) => p >= h.from && p <= h.to);
      ed.paint = () => {
        pre.innerHTML = paint(ta.value, ed.holes, active === ed ? ed.focus : -1) + '\n';
        if (opts.onPaint) opts.onPaint(ta.value);
      };
      /** The caret moved. With `grab`, a caret that lands in a hole selects the whole hole, so typing replaces it. */
      ed.caretMoved = (grab) => {
        const p = ta.selectionStart;
        const k = ed.holeAt(p);
        if (k !== ed.focus) { ed.focus = k; ed.pick = 0; ed.offer = null; ed.previews = null; ed.caretOffer = null; if (k !== ed.released) ed.released = -1; }
        if (k === -1) { ed.released = -1; ed.picking = ed.picking && ta.selectionStart === ta.selectionEnd; ed.caretOffer = null; }
        if (grab && k >= 0 && k !== ed.released && ta.selectionStart === ta.selectionEnd) ta.setSelectionRange(ed.holes[k].from, ed.holes[k].to);
        active = ed;
        ed.paint();
        scheduleSide();
      };
      ed.changed = () => {
        ed.holes = findHoles(Flow, ta.value);
        ed.focus = -2; // forces a fresh offer
        ed.picking = false;
        ed.caretMoved(false);
        opts.onChange(ta.value);
      };
      ed.set = (text, a, b) => {
        ta.value = text;
        const x = a == null ? text.length : a;
        ta.setSelectionRange(x, b == null ? x : b);
        ed.changed();
      };
      ed.selectHole = (k) => {
        const h = ed.holes[k];
        if (!h) return;
        ta.focus();
        ta.setSelectionRange(h.from, h.to);
        ed.released = -1;
        ed.caretMoved(false);
        const sc = ta.closest('.vd-edscroll');
        if (sc) {
          const line = ta.value.slice(0, h.from).split('\n').length - 1;
          const y = line * 13 * 1.6;
          if (y < sc.scrollTop || y > sc.scrollTop + sc.clientHeight - 40) sc.scrollTop = Math.max(0, y - 60);
        }
      };
      ed.goHole = (dir) => {
        const n = ed.holes.length;
        if (!n) return false;
        let k;
        if (ed.focus >= 0) k = (ed.focus + dir + n) % n;
        else if (dir > 0) { k = ed.holes.findIndex((h) => h.from >= ta.selectionStart); if (k === -1) k = 0; }
        else { k = -1; ed.holes.forEach((h, i) => { if (h.to <= ta.selectionStart) k = i; }); if (k === -1) k = n - 1; }
        ed.selectHole(k);
        return true;
      };
      ed.ensureOffer = () => {
        if (ed.focus >= 0 && !ed.offer) {
          ed.offer = holeOffer(Flow, ta.value, ed.holes, ed.focus, env());
          // the errors a fill would add, so a candidate that closes an uncapped loop says so before you take it
          if (!ed.single) {
            const base = Flow.check(allStandIn(ta.value, ed.holes).text, env()).diagnostics.filter((d) => d.severity === 'error');
            ed.previews = ed.offer.items.slice(0, 9).map((it) => fillPreview(Flow, ta.value, ed.holes, ed.focus, it.insert, env(), base));
          }
        }
        if (ed.focus < 0 && !ed.caretOffer) {
          const S = allStandIn(ta.value, ed.holes);
          ed.caretOffer = Flow.complete(S.text, S.toNew(ta.selectionStart), env());
        }
      };
      /** Takes a candidate: into the focused hole, or over the word at the caret. */
      ed.take = (it) => {
        const t = ta.value;
        if (ed.focus >= 0 && ed.holes[ed.focus]) {
          const h = ed.holes[ed.focus];
          const end = h.from + it.insert.length;
          ed.set(t.slice(0, h.from) + it.insert + t.slice(h.to), end);
          // straight on to the next hole, the way a structured editor walks its gaps
          if (ed.holes.length) { const n = ed.holes.findIndex((x) => x.from >= end); ed.selectHole(n === -1 ? 0 : n); }
          return;
        }
        const r = ed.caretOffer;
        if (!r) return;
        const S = allStandIn(t, ed.holes);
        const from = S.toOrig(r.from);
        const to = S.toOrig(r.to);
        ed.set(t.slice(0, from) + it.insert + t.slice(to), from + it.insert.length);
      };
      ed.candidates = () => {
        ed.ensureOffer();
        if (ed.focus >= 0) return ed.focus === ed.released ? [] : ed.offer.items;
        return ed.picking && ed.caretOffer ? ed.caretOffer.items.slice(0, 12) : [];
      };

      ta.addEventListener('input', (e) => {
        if (ed.single && ta.value.includes('\n')) { const p = ta.selectionStart; ta.value = ta.value.replace(/\n/g, ' '); ta.setSelectionRange(p, p); }
        if (opts.onType && opts.onType(e)) return;
        ed.changed();
      });
      ta.addEventListener('mouseup', () => ed.caretMoved(true));
      ta.addEventListener('focus', () => { active = ed; ed.caretMoved(false); });
      ta.addEventListener('keyup', (e) => { if (/^(Arrow|Home|End|Page)/.test(e.key)) ed.caretMoved(!e.shiftKey); });
      ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); doRun(); return; }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation();
        const cands = ed.candidates();
        if (cands.length) {
          if (e.key === 'ArrowDown') { e.preventDefault(); ed.pick = (ed.pick + 1) % cands.length; renderSide(); return; }
          if (e.key === 'ArrowUp') { e.preventDefault(); ed.pick = (ed.pick - 1 + cands.length) % cands.length; renderSide(); return; }
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ed.picking = false; ed.take(cands[Math.min(ed.pick, cands.length - 1)]); return; }
          if (ed.focus >= 0 && /^[1-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && Number(e.key) <= cands.length) { e.preventDefault(); ed.take(cands[Number(e.key) - 1]); return; }
          if (e.key === 'Escape') {
            e.preventDefault();
            if (ed.focus < 0) { ed.picking = false; renderSide(); return; }
            ed.released = ed.focus;
            const h = ed.holes[ed.focus];
            ta.setSelectionRange(h.to, h.to);
            renderSide();
            return;
          }
        }
        if (e.key === 'Tab') {
          e.preventDefault();
          if (!ed.goHole(e.shiftKey ? -1 : 1)) say('No hole is left here. Ctrl+Space shows what fits at the caret.');
          return;
        }
        if (e.key === ' ' && e.ctrlKey) { e.preventDefault(); ed.picking = true; ed.pick = 0; ed.caretOffer = null; renderSide(); return; }
        if (e.key === 'Enter') {
          e.preventDefault();
          if (ed.single) { doRun(); return; }
          const t = ta.value;
          const p = ta.selectionStart;
          const before = t.slice(0, p);
          const indent = Flow.needsMore(allStandIn(before, findHoles(Flow, before)).text) ? '  ' : '';
          ed.set(t.slice(0, p) + '\n' + indent + t.slice(ta.selectionEnd), p + 1 + indent.length);
        }
      });
      return ed;
    }

    // ── the script editor ──
    const scriptTa = $('.vd-input');
    const gutter = $('.vd-gutter');
    const script = makeEditor(scriptTa, $('.vd-hl'), {
      onPaint: (text) => { gutter.textContent = text.split('\n').map((_, i) => i + 1).join('\n'); },
      onChange: () => scheduleStudy(),
      // typing `{` after a step opens one hole row per answer that still needs a route
      onType: (e) => {
        if (e.inputType !== 'insertText' || e.data !== '{') return false;
        const t = scriptTa.value;
        const p = scriptTa.selectionStart;
        const rows = holeRows(Flow, t, p, env());
        if (!rows) return false;
        let ins = rows.map((r) => `\n  ${r}`).join('');
        const after = t.slice(0, p) + ins + t.slice(p);
        if (Flow.needsMore(allStandIn(after, findHoles(Flow, after)).text)) ins += '\n}';
        script.set(t.slice(0, p) + ins + t.slice(p), p);
        script.goHole(1);
        say(`${plural(rows.length, 'hole')} opened, one for each answer that still needs a route. Tab walks them.`, 'ok');
        doStudy();
        return true;
      },
    });

    // ── the run line ──
    const runrow = $('.vd-runrow');
    let runLine = null; // an editor, made once the script is saved

    // ── study the script: holes, what is open, whether it can run ──
    let studyTimer = null;
    const scheduleStudy = () => { clearTimeout(studyTimer); studyTimer = setTimeout(doStudy, 90); };
    function doStudy() {
      clearTimeout(studyTimer);
      studyTimer = null;
      lastStudy = study(Flow, scriptTa.value, env());
      renderOpen();
      renderRunRow();
      renderRunButton();
    }
    const ready = () => readiness(Flow, lastStudy, { saved, runText: runLine ? runLine.text() : runText, jobs: env().jobs });

    function renderRunButton() {
      const b = $('[data-act=run]');
      const r = ready();
      b.disabled = !r.ok;
      b.classList.toggle('ready', r.ok);
      b.innerHTML = r.ok ? (r.mono ? `Run <span class="mono">${esc(r.label)}</span>` : `Run ${esc(r.label)}`) : esc(r.label);
      b.title = r.ok ? 'Ctrl+Enter runs it too' : `Nothing runs until every hole is filled and the check is clean. ${r.why.join('; ')}`;
      $('#vd-runwhy').textContent = r.ok ? 'ready to run' : r.label;
    }

    // ── the checklist: what is still open ──
    const lineOf = (text, p) => {
      const a = text.lastIndexOf('\n', p - 1) + 1;
      const z = text.indexOf('\n', p);
      return { from: a, to: z === -1 ? text.length : z, n: text.slice(0, a).split('\n').length };
    };
    /** The line a position sits on, trimmed and painted, with its hole `focusAt` (a position in the text) lit. */
    const snippet = (text, p, focusAt) => {
      const L = lineOf(text, p);
      const whole = text.slice(L.from, L.to);
      const lead = whole.length - whole.trimStart().length;
      const raw = whole.trim();
      const H = findHoles(Flow, raw);
      const lit = focusAt == null ? -1 : H.findIndex((h) => h.from === focusAt - L.from - lead);
      return { html: paint(raw, H, lit), n: L.n };
    };
    const fixLabel = (fix) => fix.text.replace(/^[\s,]+/, '').trim() || 'fix';

    function renderOpen() {
      const S = lastStudy;
      const box = $('.vd-open');
      if (!S) return;
      const text = S.text;
      const rows = [];
      S.holes.forEach((h, i) => {
        const sn = snippet(text, h.from, h.from);
        rows.push(`<li data-hole="${i}" class="${active === script && script.focus === i ? 'on' : ''}"><div class="head"><span class="vd-tag hole">hole</span><span>this route needs a target</span><span class="where">line ${sn.n}</span></div><pre>${sn.html}</pre></li>`);
      });
      const diagRow = (d, tag, words, extra) => {
        const sn = snippet(text, d.from);
        return `<li data-at="${d.from}"><div class="head"><span class="vd-tag ${tag}">${words}</span><span>${prose(d.message)}</span><span class="where">line ${sn.n}</span></div>${d.hint ? `<div class="hint">${prose(d.hint)}</div>` : ''}<div class="acts">${extra || ''}${d.fix ? `<button type="button" data-fix='${esc(JSON.stringify(d.fix))}'>apply <code>${esc(fixLabel(d.fix))}</code></button>` : ''}</div></li>`;
      };
      for (const d of S.unrouted) rows.push(diagRow(d, 'route', 'no route', d.fix ? `<button type="button" data-openholes="${d.fix.from}">open a hole</button>` : ''));
      for (const d of S.loops) rows.push(diagRow(d, 'loop', 'loop, no cap'));
      for (const d of S.others) {
        const span = d.code === 'route-does-not-fit' ? targetSpan(Flow, text, d) : null;
        rows.push(diagRow(d, 'error', d.fix ? 'fix' : 'error', span ? `<button type="button" data-tohole="${span.from},${span.to}">make the target a hole</button>` : ''));
      }
      const warn = S.warnings.map((d) => diagRow(d, 'warning', 'warning')).join('');
      const n = rows.length;
      const head = `<h3>still open <span class="n ${n ? 'bad' : 'ok'}">${n ? `${n} left` : 'nothing'}</span><span class="sp"></span>${S.holes.length ? '<button type="button" data-act="nexthole" title="Tab in the editor">next hole</button>' : ''}</h3>`;
      let body;
      if (!S.text.trim()) body = '<p class="vd-empty">The editor is empty. Pick a start above, or type a step and a <code>{</code>.</p>';
      else if (S.kind !== 'flow') body = `<p class="vd-empty">The editor holds a flow. <code>${esc(S.kind)}</code> is a word for the shell; steer a job with Ctrl+K instead.</p>`;
      else if (!n) body = `<p class="vd-empty">Nothing is open: no hole, no loop without a cap, and the check is clean.${warn ? ' The warnings below do not stop a run.' : ''}</p>`;
      else body = `<ul class="vd-todo">${rows.join('')}</ul>`;
      box.innerHTML = head + body + (warn ? `<h3 style="margin-top:10px">warnings <span class="n">${S.warnings.length}</span></h3><ul class="vd-todo">${warn}</ul>` : '');
    }

    $('.vd-open').addEventListener('click', (e) => {
      const t = scriptTa.value;
      const fx = e.target.closest('button[data-fix]');
      if (fx) {
        const fix = JSON.parse(fx.getAttribute('data-fix'));
        script.set(t.slice(0, fix.from) + fix.text + t.slice(fix.to), fix.from + fix.text.length);
        scriptTa.focus();
        doStudy();
        say(`Applied \`${fixLabel(fix)}\`.`, 'ok');
        return;
      }
      const oh = e.target.closest('button[data-openholes]');
      if (oh) {
        // an unrouted answer becomes a hole: the engine says which answers a new route here could start from
        const at = Number(oh.getAttribute('data-openholes'));
        const rows = holeRows(Flow, t.slice(0, at) + ', ' + t.slice(at), at + 2, env());
        if (!rows) { say('The engine offers no answer to route there.', 'bad'); return; }
        script.set(t.slice(0, at) + rows.map((r) => ', ' + r).join('') + t.slice(at), at);
        script.goHole(1);
        doStudy();
        return;
      }
      const th = e.target.closest('button[data-tohole]');
      if (th) {
        const [a, z] = th.getAttribute('data-tohole').split(',').map(Number);
        script.set(t.slice(0, a) + HOLE + t.slice(z), a);
        script.selectHole(script.holeAt(a));
        doStudy();
        say('The target is a hole now. Its list shows what fits, a map first when one is needed.', 'ok');
        return;
      }
      if (e.target.closest('[data-act=nexthole]')) { script.goHole(1); return; }
      const li = e.target.closest('li');
      if (!li) return;
      if (li.dataset.hole) { script.selectHole(Number(li.dataset.hole)); return; }
      if (li.dataset.at) { const p = Number(li.dataset.at); scriptTa.focus(); scriptTa.setSelectionRange(p, p); script.caretMoved(false); }
    });

    // ── the side panel: the focused hole, or what fits at the caret ──
    let sideTimer = null;
    const scheduleSide = () => { clearTimeout(sideTimer); sideTimer = setTimeout(renderSide, 50); };

    function renderSide() {
      clearTimeout(sideTimer);
      const box = $('.vd-ins');
      if (active !== script && active !== runLine) active = script;
      const ed = active;
      ed.ensureOffer();
      if (ed === script) for (const li of root.querySelectorAll('.vd-open li[data-hole]')) li.classList.toggle('on', Number(li.dataset.hole) === ed.focus);
      const where = ed === script ? 'the script' : 'the run line';
      if (ed.focus >= 0 && ed.offer) {
        const h = ed.holes[ed.focus];
        const o = ed.offer;
        const items = o.items;
        if (ed.pick >= items.length) ed.pick = 0;
        const held = ed.focus === ed.released;
        const sn = snippet(ed.text(), h.from, h.from);
        const goal = o.goal
          ? `<p class="goal">Goal: a target for <code>${esc(o.goal)}</code>. Below: ${esc(SLOT_SAYS[o.slot] || 'what fits')}.</p>`
          : `<p class="goal">${prose(o.hint || (SLOT_SAYS[o.slot] ? `This hole wants ${SLOT_SAYS[o.slot]}.` : 'This hole wants text.'))}${items.length ? '' : ' The hole is selected, so what you type replaces it.'}</p>`;
        const cands = items.map((it, k) => {
          const pv = ed.previews ? ed.previews[k] : null;
          const tag = it.fit ? `<span class="vd-tag ${esc(it.fit)}">${fitWord(it)}</span>` : it.kind === 'keyword' ? '<span class="vd-tag end">ends the run</span>' : '<span></span>';
          const after = pv == null ? '' : pv.length ? `<span class="after bad">then: ${pv.map((d) => prose(d.message)).join('; ')}</span>` : '<span class="after good">then: no new error</span>';
          return `<li role="option" data-k="${k}" aria-selected="${k === ed.pick && !held}"><span class="k">${k < 9 ? k + 1 : ''}</span><span class="lab">${esc(it.insert)}</span>${tag}${it.note ? `<span class="note">${prose(it.note)}</span>` : ''}${after}</li>`;
        }).join('');
        box.innerHTML = `<h3>hole ${ed.focus + 1} of ${ed.holes.length} <span class="n">${esc(where)}, line ${sn.n}</span><span class="sp"></span><button type="button" data-hole="-1">prev</button><button type="button" data-hole="1">next</button></h3>
          <pre class="at">${sn.html}</pre>
          ${goal}
          ${items.length ? `<p class="keys">${held ? 'Let go: the arrows move the caret again. Tab goes to the next hole.' : 'Up and Down pick, Enter or a number takes it, Esc lets go, Tab goes to the next hole.'}</p><ul class="vd-cands" role="listbox" aria-label="what fits this hole">${cands}</ul>` : '<p class="keys">Type it in, then Tab to the next hole.</p>'}`;
        $('#vd-holesay').textContent = `hole ${ed.focus + 1} of ${ed.holes.length}. ${o.goal ? `a target for ${o.goal}` : o.hint || ''}. ${plural(items.length, 'thing')} fit.`;
        return;
      }
      const r = ed.caretOffer;
      const items = r ? r.items.slice(0, 12) : [];
      if (ed.pick >= items.length) ed.pick = 0;
      box.innerHTML = `<h3>at the caret <span class="n">${esc(where)}</span></h3>
        <p class="goal">${ed.holes.length ? `${plural(ed.holes.length, 'hole')} left. Tab jumps to the next one.` : 'No hole is left here.'} ${r && SLOT_SAYS[r.slot] ? `What fits at the caret: ${esc(SLOT_SAYS[r.slot])}.` : ''}</p>
        ${items.length ? `<p class="keys">${ed.picking ? 'Up and Down pick, Enter takes it, Esc closes.' : 'Ctrl+Space picks one with the keys, or click one.'}</p><ul class="vd-cands" role="listbox" aria-label="what fits at the caret">${items.map((it, k) => `<li role="option" data-k="${k}" aria-selected="${ed.picking && k === ed.pick}"><span class="k"></span><span class="lab">${esc(it.label)}</span>${it.fit ? `<span class="vd-tag ${esc(it.fit)}">${fitWord(it)}</span>` : '<span></span>'}${it.note || it.detail ? `<span class="note">${it.detail ? `<code>${esc(it.detail)}</code> ` : ''}${prose(it.note || '')}</span>` : ''}</li>`).join('')}</ul>` : r && r.hint ? `<p class="keys">${prose(r.hint)}</p>` : ''}
        ${ed === script ? '<p class="keys" style="margin-top:8px">Type a step and a <code>{</code>, like <code>build --ticket $ticket as b {</code>, and a hole opens for each answer it still has to route.</p>' : ''}`;
    }

    $('.vd-ins').addEventListener('mousedown', (e) => {
      const ed = active || script;
      const b = e.target.closest('button[data-hole]');
      if (b) { e.preventDefault(); ed.goHole(Number(b.dataset.hole)); return; }
      const li = e.target.closest('.vd-cands li');
      if (!li) return;
      e.preventDefault();
      const items = ed.focus >= 0 && ed.offer ? ed.offer.items : ed.caretOffer ? ed.caretOffer.items : [];
      const it = items[Number(li.dataset.k)];
      if (it) { ed.ta.focus(); ed.take(it); }
    });

    // ── save, and the run line ──
    function renderRunRow() {
      const S = lastStudy;
      const drop = () => { if (runLine) runText = runLine.text(); if (active === runLine) active = script; runLine = null; };
      if (!S || S.kind !== 'flow' || !S.text.trim()) { drop(); runrow.innerHTML = '<div class="says">Write a flow above. When nothing is open, you can run it.</div>'; return; }
      if (S.holes.length || S.errors.length) {
        drop();
        runrow.innerHTML = `<div class="says">Nothing runs while something is open. Fill each hole and clear each error on the right, then ${saved ? 'save it again and ' : ''}run it.</div>`;
        return;
      }
      if (!S.flow || !Object.keys(S.flow.steps).length) { drop(); runrow.innerHTML = '<div class="says">The flow has no step yet. Type one and a <code>{</code>, like <code>build --ticket $ticket as b {</code>.</div>'; return; }
      const args = Object.entries(S.flow.args);
      if (!args.length) { drop(); runrow.innerHTML = `<div class="says">This flow takes no args, so Run starts it as a job${S.flow.name ? ` named <code>${esc(S.flow.name)}</code>` : ''}. Ctrl+Enter runs it from the editor.</div>`; return; }
      const fresh = !!saved && saved.text === S.text;
      if (fresh && runLine && runrow.contains(runLine.ta)) return;
      drop();
      runrow.innerHTML = `
        <div class="says">It is a script: it takes ${args.map(([n, a]) => `<code>--${esc(n)}</code> (${esc(a.type)})`).join(', ')}. Save it, and it is a program you run by name.</div>
        <div class="row">
          <label>save as <input type="text" data-act="name" value="${esc(saveName)}" aria-label="script name" spellcheck="false"></label>
          <button type="button" data-act="save"${fresh ? ' disabled' : ''}>${fresh ? `saved as ${esc(saved.name)}` : saved ? 'save again' : 'save'}</button>
          ${fresh ? `<span class="says">then run</span><div class="vd-line"><div class="vd-linebox"><pre aria-hidden="true"></pre><textarea rows="1" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" aria-label="the run line"></textarea></div></div>` : ''}
        </div>`;
      if (!fresh) return;
      const box = runrow.querySelector('.vd-line');
      runLine = makeEditor(box.querySelector('textarea'), box.querySelector('pre'), { single: true, onChange: (t) => { runText = t; renderRunButton(); } });
      runLine.ta.value = runText && runText.startsWith(saved.name + ' ') ? runText : makeRunLine(Flow, saved.name, env());
      runText = runLine.ta.value;
      runLine.holes = findHoles(Flow, runLine.ta.value);
      runLine.paint();
    }

    runrow.addEventListener('click', (e) => {
      if (!e.target.closest('[data-act=save]')) return;
      saveName = runrow.querySelector('[data-act=name]').value.trim();
      const r = Flow.define(saveName, scriptTa.value);
      if (!r.ok) { say(r.diagnostics.map((d) => d.message).join('; '), 'bad'); return; }
      saved = { name: saveName, text: scriptTa.value };
      say(`Saved \`${saveName}\`, a program now: it answers \`done ${r.program.answers.done}\` or \`stopped ${r.program.answers.stopped}\`. ${r.diagnostics.map((d) => d.message).join(' ')} Fill the run line.`, 'ok');
      doStudy();
      if (runLine && runLine.holes.length) runLine.selectHole(0);
    });
    runrow.addEventListener('input', (e) => { if (e.target.matches('[data-act=name]')) saveName = e.target.value.trim(); });

    // ── running ──
    function doRun() {
      if (studyTimer) doStudy();
      const r = ready();
      if (!r.ok) { say(`Nothing ran. ${r.label.replace(/^Run: /, '')}.`, 'bad'); return; }
      let run;
      try { run = Flow.run(r.flow, {}, { seed: Number($('[data-act=seed]').value) || 42, name: r.name }); } catch (err) { say(err.message, 'bad'); return; }
      const old = jobs.get(r.name);
      if (old) old.unsub();
      const job = { run, unsub: null, open: old ? old.open : false };
      jobs.set(r.name, job);
      job.unsub = run.on(() => renderJob(r.name));
      selJob = r.name;
      renderJobs();
      say(`\`${r.name}\` started. Its line below changes on every tick; click it for the whole state, Ctrl+K to steer it.`, 'ok');
      renderRunButton();
    }

    // ── the dock: one status line per job ──
    const jobsBox = $('.vd-jobs');
    const lineEl = (name) => [...jobsBox.querySelectorAll('.vd-sl')].find((b) => b.dataset.job === name);
    function lineHtml(name, s, open) {
      const parts = statusParts(s);
      return `<span class="tw" aria-hidden="true">${open ? '▾' : '▸'}</span><span class="jn">${esc(name)}</span>${parts.map((p) => `<span class="p ${esc(p.tone)}" title="${esc(p.title)}">${esc(p.text)}</span>`).join('')}<span class="end"><span>tick ${s.tick}</span><span class="vd-tag ${esc(s.status)}">${esc(s.status)}</span></span>`;
    }
    function panelHtml(s) {
      const steps = s.steps.map((x) => `<tr><td><code class="r-step">${esc(x.name)}</code></td><td class="mono">${esc(x.program)} ${esc(x.version)}</td><td><span class="vd-tag ${esc(x.status === 'answered' ? 'note' : x.status)}">${esc(x.status)}</span>${x.waitingFor ? ` for ${esc(x.waitingFor)}` : ''}</td><td class="mono">${esc(x.case || '-')} <span class="val">${esc(x.value && Object.keys(x.value).length ? Flow.fmt(x.value) : '')}</span></td><td class="mono" title="inputs taken / answers owed">${x.handled}/${x.owed}</td><td class="mono">${x.inbox}</td></tr>${x.question ? `<tr><td></td><td colspan="5">asks: ${esc(x.question)}</td></tr>` : ''}`).join('');
      const kv = (pairs) => `<div class="kv">${pairs.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('')}</div>`;
      const trace = s.trace.map((e) => {
        const dim = e.kind === 'progress' || e.kind === 'arrive';
        const mark = e.kind === 'answer' && e.mark ? `<span class="vd-tag ${esc(e.mark)}">${esc(e.mark)}</span> ` : e.kind === 'end' ? `<span class="vd-tag ${esc(e.end)}">${esc(e.end)}</span> ` : e.kind === 'inject' ? '<span class="vd-tag warning">awkward</span> ' : '';
        return `<li class="${dim ? 'dim' : ''}"><span class="t">${e.t}</span><span>${mark}${prose(e.says)}</span></li>`;
      }).join('');
      return `
        <div><h4>steps</h4><table><tr><th>step</th><th>program</th><th>state</th><th>last answer</th><th>took/owes</th><th>inbox</th></tr>${steps}</table></div>
        <div>${kv([
          ['status', `<span class="vd-tag ${esc(s.status)}">${esc(s.status)}</span> at tick ${s.tick}, seed ${s.seed}${s.quiet ? ', nothing more will happen' : ''}`],
          ...(s.end ? [['end', prose(s.end.why)]] : []),
          ['round', s.round ? `<code>${esc(s.round.by)}</code>: round ${s.round.n}, head <code class="val">${esc(s.round.value || 'none yet')}</code>, ${plural(s.round.seen.length, 'head')} seen` : 'no <code>by</code>, so answers are not matched to rounds'],
          ['caps', s.caps.length ? s.caps.map((c) => `<code>${esc(c.route)}</code> ${c.used} of ${c.max}${c.left === 0 ? ' (used up)' : ''}`).join(', ') : 'none'],
          ['on the way', s.pending.length ? s.pending.map((p) => `<code>${esc(p.from)}</code> to <code class="r-input">${esc(p.to)}</code> <code class="val">${esc(Flow.fmt(p.value))}</code> at ${p.at}`).join('<br>') : 'nothing'],
          ...(s.gates.length ? [['gates', s.gates.map((g) => `<code>${esc(g.name)}</code> waits for ${esc(g.members.join(', '))}; has ${esc(g.got.join(', ') || 'nothing')}${g.decided ? ', decided for this round' : ''}`).join('<br>')]] : []),
          ['held', Object.keys(s.held || {}).length ? Object.entries(s.held).map(([id, why]) => `<code>${esc(id)}</code>: ${prose(why)}`).join('<br>') : 'no route held'],
          ['programs', `<code>${esc(Object.entries(s.declarations).map(([n, v]) => `${n} ${v}`).join(', '))}</code>`],
        ])}</div>
        <div class="full"><h4>trace, ${plural(s.trace.length, 'event')}</h4><ul class="vd-trace">${trace}</ul></div>`;
    }
    function renderJob(name) {
      const j = jobs.get(name);
      if (!j) return;
      const s = j.run.state();
      const btn = lineEl(name);
      if (!btn) { renderJobs(); return; }
      btn.innerHTML = lineHtml(name, s, j.open);
      btn.setAttribute('aria-label', `${name}: ${statusParts(s).map((p) => p.text).join(', ')}; ${s.status} at tick ${s.tick}`);
      const panel = btn.nextElementSibling;
      if (j.open && panel && panel.classList.contains('vd-panel')) {
        const tr = panel.querySelector('.vd-trace');
        const atEnd = !tr || tr.scrollHeight - tr.scrollTop - tr.clientHeight < 30;
        panel.innerHTML = panelHtml(s);
        const tr2 = panel.querySelector('.vd-trace');
        if (tr2 && atEnd) tr2.scrollTop = tr2.scrollHeight;
      }
      if (pal && pal.mode === 'answer' && name === selJob) renderPal();
      renderRunButton();
    }
    function renderJobs() {
      if (!jobs.size) { jobsBox.innerHTML = '<p class="vd-empty">No job yet. When one runs, it shows here as one line, like <code>t7  b:pushed  r:reviewing r1  c:-  caps 0/2 0/3</code>, and the line changes on every tick.</p>'; return; }
      jobsBox.innerHTML = [...jobs].map(([name, j]) => `<button type="button" class="vd-sl${name === selJob ? ' sel' : ''}" data-job="${esc(name)}" aria-expanded="${j.open}"></button>${j.open ? `<div class="vd-panel" role="region" aria-label="${esc(name)}, the whole state"></div>` : ''}`).join('');
      for (const name of jobs.keys()) renderJob(name);
    }
    jobsBox.addEventListener('click', (e) => {
      const b = e.target.closest('.vd-sl');
      if (!b) return;
      const name = b.dataset.job;
      const j = jobs.get(name);
      j.open = !j.open;
      selJob = name;
      renderJobs();
      const again = lineEl(name);
      if (again) again.focus();
    });

    // ── the palette: send, answer, stop, inject, by keyboard ──
    const palBox = $('.vd-pal');
    const CMDS = [
      { key: 's', id: 'send', says: 'send an input to a step by hand, like t7.b.fix --notes "rebase"' },
      { key: 'a', id: 'answer', says: `answer an ask as ${ME}, like t8.a yes` },
      { key: 'x', id: 'stop', says: 'stop the job and every step it started' },
      { key: 'i', id: 'inject', says: 'fire an awkward case at the job' },
    ];
    const jobNames = () => [...jobs.keys()];
    const waitingAsk = (run) => run.state().steps.find((x) => x.waitingFor === ME);
    function openPal() {
      if (!jobs.size) { say('There is no job to steer yet. Run one first.', 'bad'); return; }
      if (!selJob || !jobs.has(selJob)) selJob = jobNames()[jobNames().length - 1];
      pal = { mode: 'menu', index: 0, back: document.activeElement };
      renderPal();
    }
    function closePal() {
      if (!pal) return;
      const back = pal.back;
      pal = null;
      palBox.hidden = true;
      palBox.innerHTML = '';
      delete palBox.dataset.mode;
      if (back && root.contains(back)) back.focus();
    }
    function linePrefill(mode) {
      if (mode === 'send') return `${selJob}.`;
      if (mode === 'stop') return `stop ${selJob}`;
      const w = waitingAsk(jobs.get(selJob).run);
      return w ? `${selJob}.${w.name} ` : `${selJob}.`;
    }
    function startMode(mode) {
      pal.mode = mode;
      pal.index = 0;
      delete palBox.dataset.mode;
      renderPal();
      if (mode === 'inject') return;
      const ta = palBox.querySelector('textarea');
      ta.value = linePrefill(mode);
      ta.setSelectionRange(ta.value.length, ta.value.length);
      pal.ci = 0;
      paintPalLine();
    }
    function paintPalLine() {
      const ta = palBox.querySelector('textarea');
      if (!ta) return;
      pal.line = ta.value;
      palBox.querySelector('.vd-line pre').innerHTML = paint(ta.value, [], -1) + '\n';
      const c = Flow.check(ta.value, env());
      const r = Flow.complete(ta.value, ta.selectionStart, env());
      pal.comp = r;
      if (pal.ci >= Math.min(8, r.items.length)) pal.ci = 0;
      const kindOk = ['send', 'reply', 'stop'].includes(c.kind);
      const ds = c.diagnostics.map((d) => `<div class="diag ${esc(d.severity)}">${esc(d.severity)}: ${prose(d.message)}${d.hint ? ` ${prose(d.hint)}` : ''}</div>`).join('');
      let tail = '';
      if (c.kind === 'status') tail = '<div class="diag note">Keep going: name the input to send, or the answer to give.</div>';
      else if (c.kind !== 'empty' && !kindOk) tail = `<div class="diag note">Here a line is a send (<code>${esc(selJob)}.step.input --field value</code>), an answer (<code>${esc(selJob)}.step yes</code>) or <code>stop ${esc(selJob)}</code>.</div>`;
      else if (c.ok && kindOk) tail = `<div class="diag note">Enter: ${c.kind === 'send' ? `send <code>${esc(c.command.step)}.${esc(c.command.input)} ${esc(Flow.fmt(c.command.value))}</code>` : c.kind === 'reply' ? `answer <code>${esc(c.command.answer)}</code> for ${esc(c.command.step)}, as ${ME}` : `stop ${esc(c.command.job)}`}</div>`;
      palBox.querySelector('.pd').innerHTML = ds + tail;
      palBox.querySelector('.pc').innerHTML = r.items.slice(0, 8).map((it, k) => `<li data-k="${k}" aria-selected="${k === pal.ci}"><span class="k">${k === pal.ci ? 'Tab' : ''}</span><span class="w">${esc(it.label)}</span><span class="d">${esc(it.detail || '')}${it.note ? ` ${prose(it.note)}` : ''}</span></li>`).join('') || (r.hint ? `<li><span></span><span></span><span class="d">${prose(r.hint)}</span></li>` : '');
    }
    function renderPal() {
      if (!pal) return;
      palBox.hidden = false;
      const names = jobNames();
      const head = `<div class="ph"><span>steer job</span><b class="mono">${esc(selJob)}</b>${names.length > 1 ? '<span>(Ctrl+J switches)</span>' : ''}<span class="sp"></span><span>${pal.mode === 'menu' ? 'Esc closes' : 'Esc goes back'}</span></div>`;
      if (pal.mode === 'menu' || pal.mode === 'inject') {
        const list = pal.mode === 'menu'
          ? CMDS.map((c, k) => `<li role="option" data-cmd="${c.id}" aria-selected="${k === pal.index}"><span class="k">${c.key}</span><span class="w">${c.id}</span><span class="d">${esc(c.says)}</span></li>`).join('')
          : Flow.injections.map((c, k) => `<li role="option" data-inj="${c}" aria-selected="${k === pal.index}"><span class="k">${k + 1}</span><span class="w">${esc(c)}</span><span class="d">${esc(INJECT_SAYS[c] || '')}</span></li>`).join('');
        const sub = pal.mode === 'inject' ? `<div class="ph"><span>an awkward case for ${esc(selJob)}${jobs.get(selJob).run.status === 'running' ? '' : ', which has ended: most cases do nothing now, and the trace says why'}. A number or Enter fires it.</span></div>` : '<div class="ph"><span>a letter or Enter picks one</span></div>';
        palBox.innerHTML = head + sub + `<ul role="listbox" tabindex="0" aria-label="${pal.mode === 'menu' ? 'commands' : 'awkward cases'}">${list}</ul>`;
        palBox.querySelector('ul').focus();
        return;
      }
      const w = waitingAsk(jobs.get(selJob).run);
      const sub = pal.mode === 'answer' ? (w ? `${w.name} asks ${ME}: ${w.question || 'a question'}` : `nothing in ${selJob} is waiting for ${ME} right now`) : pal.mode === 'send' ? 'type the input by name; Tab takes the marked completion, Enter sends' : 'Enter stops it';
      if (palBox.dataset.mode === pal.mode && palBox.querySelector('textarea')) { palBox.querySelector('.ps').textContent = sub; return; }
      palBox.dataset.mode = pal.mode;
      palBox.innerHTML = head + `<div class="ph"><b>${esc(pal.mode)}</b><span class="ps">${esc(sub)}</span></div>
        <div class="vd-line"><div class="vd-linebox"><pre aria-hidden="true"></pre><textarea rows="1" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" aria-label="${esc(pal.mode)} line"></textarea></div></div>
        <div class="pd" aria-live="polite"></div><ul class="pc" aria-label="what fits"></ul>`;
      palBox.querySelector('textarea').focus();
    }
    function runPalLine() {
      const c = Flow.check(pal.line, env());
      if (!c.ok || !['send', 'reply', 'stop'].includes(c.kind)) { say('That line does not check yet; the palette says why.', 'bad'); return; }
      const cmd = c.command;
      const run = jobs.get(cmd.job).run;
      if (c.kind === 'send') {
        const r = run.send(cmd.step, cmd.input, cmd.value, { by: ME });
        if (!r.ok) { say(`${cmd.step}.${cmd.input} refused it: ${r.diagnostics.map((d) => d.message).join('; ')}`, 'bad'); return; }
        const filled = Object.entries(r.filled || {});
        say(`Sent \`${cmd.step}.${cmd.input} ${Flow.fmt(r.value)}\`${filled.length ? `; ${filled.map(([k, v]) => `\`${k}\` came from the current round, ${v}`).join('; ')}` : ''}. It arrives on the next tick.`, 'ok');
      } else if (c.kind === 'reply') {
        const r = run.reply(cmd.step, cmd.answer, { as: ME });
        if (!r.ok) { say(r.diagnostics[0].message, 'bad'); return; }
        say(`You answered \`${cmd.answer}\` for ${cmd.step}, as ${ME}.`, 'ok');
      } else {
        const r = run.stop('stopped by you');
        if (!r.ok) { say(r.diagnostics[0].message, 'bad'); return; }
        say(`\`${cmd.job}\` stopped.`, 'ok');
      }
      closePal();
    }
    function fireInject(type) {
      const r = jobs.get(selJob).run.inject(type);
      const facts = r.state.trace.filter((e) => e.kind === 'fact');
      say(r.ok ? `Fired \`${type}\` at ${selJob}. Its line and its trace show what it did.` : `\`${type}\` did nothing to ${selJob} now: ${facts.length ? facts[facts.length - 1].says : 'the trace says why'}.`, r.ok ? 'ok' : 'bad');
      closePal();
    }
    palBox.addEventListener('keydown', (e) => {
      if (!pal) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation(); // the variant switcher listens for these
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (pal.mode === 'menu') closePal(); else startMode('menu'); return; }
      if (e.ctrlKey && (e.key === 'j' || e.key === 'J')) {
        e.preventDefault();
        const names = jobNames();
        selJob = names[(names.indexOf(selJob) + 1) % names.length];
        renderJobs();
        startMode(pal.mode);
        return;
      }
      if (pal.mode === 'menu' || pal.mode === 'inject') {
        const n = pal.mode === 'menu' ? CMDS.length : Flow.injections.length;
        if (e.key === 'ArrowDown') { e.preventDefault(); pal.index = (pal.index + 1) % n; renderPal(); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); pal.index = (pal.index - 1 + n) % n; renderPal(); return; }
        if (pal.mode === 'menu') {
          const c = CMDS.find((x) => x.key === e.key.toLowerCase());
          if (c && !e.ctrlKey && !e.metaKey) { e.preventDefault(); startMode(c.id); return; }
          if (e.key === 'Enter') { e.preventDefault(); startMode(CMDS[pal.index].id); }
          return;
        }
        if (/^[1-9]$/.test(e.key) && Number(e.key) <= n) { e.preventDefault(); fireInject(Flow.injections[Number(e.key) - 1]); return; }
        if (e.key === 'Enter') { e.preventDefault(); fireInject(Flow.injections[pal.index]); }
        return;
      }
      const ta = e.target.closest('textarea');
      if (!ta) return;
      const items = pal.comp ? pal.comp.items.slice(0, 8) : [];
      if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); pal.ci = (pal.ci + 1) % items.length; paintPalLine(); return; }
      if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); pal.ci = (pal.ci - 1 + items.length) % items.length; paintPalLine(); return; }
      if (e.key === 'Tab') {
        e.preventDefault();
        const it = items[pal.ci];
        if (!it) return;
        const r = pal.comp;
        ta.value = ta.value.slice(0, r.from) + it.insert + ta.value.slice(r.to);
        ta.setSelectionRange(r.from + it.insert.length, r.from + it.insert.length);
        pal.ci = 0;
        paintPalLine();
        return;
      }
      if (e.key === 'Enter') { e.preventDefault(); runPalLine(); }
    });
    palBox.addEventListener('input', (e) => {
      if (!e.target.matches('textarea')) return;
      if (e.target.value.includes('\n')) e.target.value = e.target.value.replace(/\n/g, ' ');
      pal.ci = 0;
      paintPalLine();
    });
    palBox.addEventListener('keyup', (e) => { if (e.target.matches('textarea') && /^(Arrow(Left|Right)|Home|End)$/.test(e.key)) paintPalLine(); });
    palBox.addEventListener('mousedown', (e) => {
      if (!pal) return;
      const li = e.target.closest('li');
      if (!li) return;
      e.preventDefault();
      if (li.dataset.cmd) { startMode(li.dataset.cmd); return; }
      if (li.dataset.inj) { fireInject(li.dataset.inj); return; }
      if (li.dataset.k !== undefined && pal.comp) {
        pal.ci = Number(li.dataset.k);
        const ta = palBox.querySelector('textarea');
        ta.focus();
        ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      }
    });

    const onKey = (e) => {
      if (!root.isConnected) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); if (pal) closePal(); else openPal(); }
    };
    document.addEventListener('keydown', onKey);

    // ── the dock's one message line ──
    const msg = $('.vd-msg');
    function say(text, tone) {
      msg.className = `vd-msg${tone ? ' ' + tone : ''}`;
      msg.innerHTML = prose(text);
      msg.title = text;
    }

    // ── the top bar and the dock head ──
    root.querySelector('.vd-top').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'run') doRun();
      if (act === 'play') { playing = !playing; b.textContent = playing ? 'pause' : 'play'; b.setAttribute('aria-pressed', String(playing)); say(playing ? 'The clock runs.' : 'The clock is paused. Step moves it one tick.'); }
      if (act === 'step') tickAll();
    });
    $('[data-act=pal]').addEventListener('click', () => { if (pal) closePal(); else openPal(); });
    $('[data-act=speed]').addEventListener('change', (e) => { speed = Number(e.target.value); });
    $('[data-act=start]').addEventListener('change', (e) => {
      start = STARTS.find((s) => s.id === e.target.value) || STARTS[0];
      saveName = start.name;
      saved = null;
      runText = null;
      const text = start.text(Flow);
      script.set(text, start.id === 'blank' ? text.length : 0);
      scriptTa.focus();
      doStudy();
      if (start.id === 'keyed') say('land2 asks @owner before it merges. With seed 42 a review round stops it first; seed 6 reaches the ask quickly.');
      else if (start.id === 'blank') say('Type `build --ticket $ticket as b {` and watch the holes open.');
      else say(`Loaded ${start.label}.`);
    });

    const tickAll = () => { for (const j of jobs.values()) if (!j.run.quiet()) j.run.tick(); };
    let acc = 0;
    let last = performance.now();
    let raf = 0;
    const loop = (now) => {
      acc += now - last;
      last = now;
      if (playing && acc >= speed) { acc = 0; tickAll(); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    // ── hello ──
    script.set(start.text(Flow), 0);
    doStudy();
    renderJobs();
    say('The first try is loaded. The right side lists what is still open; nothing runs until that list is empty.');
    setTimeout(() => scriptTa.focus(), 0);

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(studyTimer);
      clearTimeout(sideTimer);
      document.removeEventListener('keydown', onKey);
      for (const j of jobs.values()) { j.unsub(); if (j.run.status === 'running') j.run.stop('the page switched variants'); }
      style.remove();
      root.classList.remove('vd');
      root.innerHTML = '';
    };
  }

  window.Variants = window.Variants || {};
  window.Variants.D = {
    name: 'Fill the holes',
    mount,
    // the pure parts, for a node check without a page
    _pure: { findHoles, replaceHoles, allStandIn, study, holeOffer, fillPreview, holeRows, targetSpan, makeRunLine, readiness, statusParts, FILL, HOLE },
  };
})();
