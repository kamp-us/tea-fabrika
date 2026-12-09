// PROTOTYPE, never merged: five ways fabsh could write, run and steer a flow.
//
// core.js: the shared engine, on window.Flow. Pure: no DOM, no timers. Every variant reads the same parse, so colors,
// Tab, carets and did-you-mean never disagree. The API is written down in README.md.
//
// Sections: 1 programs (JSON), 2 types and fit, 3 tokens and parse, 4 check, 5 shell words, 6 roles, complete,
// preview, 7 run, 8 the public object.
(function (global) {
  'use strict';

  // ── 1. the programs, as their authors publish them ────────────────────────────────────────────────────────
  // Plain JSON Schema. `format` is the brand: a string that means something (git.commit, person, duration).
  // `answers` lists which output cases are answers; every other case is progress, which no route takes.
  // An input with `sentBy` is not routable: `runtime` (fabsh sends it) or `asked-person` (only that person).

  const EMPTY = { type: 'object', properties: {}, required: [] };
  const PUBLISHED = [
    {
      program: 'build', by: 'friend A', version: '1.0.0', host: 'typescript',
      args: { type: 'object', properties: { ticket: { type: 'integer' } }, required: ['ticket'] },
      inputs: {
        started: { sentBy: 'runtime', schema: EMPTY },
        fix: { schema: { type: 'object', properties: { head: { type: 'string', format: 'git.commit' }, notes: { type: 'array', items: { type: 'string' } } }, required: ['head', 'notes'] } },
      },
      output: {
        name: 'status', answers: ['pushed', 'stuck'],
        cases: {
          writing: EMPTY,
          pushed: { type: 'object', properties: { head: { type: 'string', format: 'git.commit' } }, required: ['head'] },
          stuck: { type: 'object', properties: { reason: { type: 'string' } }, required: ['reason'] },
        },
      },
    },
    {
      program: 'review', by: 'friend B', version: '1.0.0', host: 'typescript',
      args: { type: 'object', properties: { by: { type: 'string', format: 'person' } }, required: ['by'] },
      inputs: { check: { schema: { type: 'object', properties: { head: { type: 'string', format: 'git.commit' } }, required: ['head'] } } },
      output: {
        name: 'verdict', answers: ['approved', 'changes'],
        cases: {
          reviewing: EMPTY,
          approved: { type: 'object', properties: { head: { type: 'string', format: 'git.commit' } }, required: ['head'] },
          changes: { type: 'object', properties: { head: { type: 'string', format: 'git.commit' }, notes: { type: 'array', items: { type: 'string' } } }, required: ['head', 'notes'] },
        },
      },
    },
    {
      program: 'ci', by: 'friend C (pypi c-ci)', version: '1.0.0', host: 'python',
      args: EMPTY,
      inputs: { check: { schema: { type: 'object', properties: { head: { type: 'string', format: 'git.commit' } }, required: ['head'] } } },
      output: {
        name: 'result', answers: ['green', 'red'],
        cases: {
          running: EMPTY,
          green: { type: 'object', properties: { sha: { type: 'string', format: 'git.commit' } }, required: ['sha'] },
          red: { type: 'object', properties: { sha: { type: 'string', format: 'git.commit' }, failed: { type: 'integer' }, log: { type: 'string' } }, required: ['sha', 'failed', 'log'] },
        },
      },
    },
    {
      program: 'ask', by: 'fabrika', version: '1.0.0', host: 'person',
      args: { type: 'object', properties: { who: { type: 'string', format: 'person' } }, required: ['who'] },
      inputs: {
        question: { schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
        reply: { sentBy: 'asked-person', schema: { type: 'object', properties: { answer: { type: 'string', enum: ['yes', 'no'] } }, required: ['answer'] } },
      },
      output: { name: 'answer', answers: ['yes', 'no'], cases: { waiting: EMPTY, yes: EMPTY, no: EMPTY } },
    },
    {
      program: 'merge', by: 'friend A', version: '1.0.0', host: 'typescript',
      args: EMPTY,
      inputs: { merge: { schema: { type: 'object', properties: { head: { type: 'string', format: 'git.commit' } }, required: ['head'] } } },
      output: {
        name: 'merged', answers: ['merged', 'refused'],
        cases: {
          merged: { type: 'object', properties: { head: { type: 'string', format: 'git.commit' } }, required: ['head'] },
          refused: { type: 'object', properties: { reason: { type: 'string' } }, required: ['reason'] },
        },
      },
    },
  ];

  // ci 2.0.0: what a host restart finds when friend C shipped a new version meanwhile (red.failed became text).
  const CI_V2 = JSON.parse(JSON.stringify(PUBLISHED[2]));
  CI_V2.version = '2.0.0';
  CI_V2.output.cases.red = {
    type: 'object',
    properties: { sha: { type: 'string', format: 'git.commit' }, failed: { type: 'string' }, log: { type: 'string' }, duration: { type: 'string', format: 'duration' } },
    required: ['sha', 'failed', 'log', 'duration'],
  };

  // ── 2. types and fit ──────────────────────────────────────────────────────────────────────────────────────
  // A Ty is { k: 'string'|'number'|'boolean'|'list'|'record'|'any', brand?, integer?, values?, of?, fields? }.

  const readTy = (s) => {
    if (!s) return { k: 'any' };
    const brand = s.format ? { brand: s.format } : {};
    if (Array.isArray(s.enum)) return { k: 'string', values: s.enum.slice(), ...brand };
    switch (s.type) {
      case 'string': return { k: 'string', ...brand };
      case 'integer': return { k: 'number', integer: true, ...brand };
      case 'number': return { k: 'number', integer: false, ...brand };
      case 'boolean': return { k: 'boolean' };
      case 'array': return { k: 'list', of: readTy(s.items) };
      case 'object': {
        const req = new Set(s.required || []);
        const fields = {};
        for (const [n, sub] of Object.entries(s.properties || {})) fields[n] = { ty: readTy(sub), optional: !req.has(n) };
        return { k: 'record', fields };
      }
    }
    return { k: 'any' };
  };

  const writeTy = (t) => {
    const f = t.brand ? { format: t.brand } : {};
    switch (t.k) {
      case 'string': return t.values ? { type: 'string', enum: t.values, ...f } : { type: 'string', ...f };
      case 'number': return { type: t.integer ? 'integer' : 'number', ...f };
      case 'boolean': return { type: 'boolean' };
      case 'list': return { type: 'array', items: writeTy(t.of) };
      case 'record': return {
        type: 'object',
        properties: Object.fromEntries(Object.entries(t.fields).map(([n, x]) => [n, writeTy(x.ty)])),
        required: Object.entries(t.fields).filter(([, x]) => !x.optional).map(([n]) => n),
      };
    }
    return {};
  };

  const RECORD = (fields) => ({ k: 'record', fields: Object.fromEntries(Object.entries(fields).map(([n, ty]) => [n, { ty, optional: false }])) });
  const STR = { k: 'string' };
  const RESERVED = {
    error: RECORD({ message: STR }),
    timeout: RECORD({ after: { k: 'string', brand: 'duration' } }),
  };

  /** A type as a person reads it: `{ head: git.commit, notes: list of string }`. */
  const show = (t) => {
    if (!t) return '?';
    switch (t.k) {
      case 'string': return t.values ? t.values.map((v) => JSON.stringify(v)).join(' | ') : t.brand || 'string';
      case 'number': return (t.integer ? 'integer' : 'number') + (t.brand ? ` ${t.brand}` : '');
      case 'boolean': return 'boolean';
      case 'list': return `list of ${show(t.of)}`;
      case 'record': {
        const fs = Object.entries(t.fields).map(([n, f]) => `${n}${f.optional ? '?' : ''}: ${show(f.ty)}`);
        return fs.length ? `{ ${fs.join(', ')} }` : '{}';
      }
    }
    return 'anything';
  };

  /**
   * Does a value of type `v` fit an input of type `i`? A TypeScript call, structurally: names count, extras are
   * dropped, a brand must match a brand (one-sided is a warning), one value fits a list as a list of one.
   * Returns { errors, warnings, notes }, each error and warning { path, kind, says }.
   */
  const fits = (v, i, labels) => {
    const L = { value: 'the value', input: 'the input', ...(labels || {}) };
    const r = { errors: [], warnings: [], notes: [] };
    walk(v, i, '', r, L);
    return r;
  };

  const at = (p, n) => (p ? `${p}.${n}` : n);
  const whereIs = (p, L) => (p ? p : L.value);

  const walk = (v, i, p, r, L) => {
    if (!v || !i || v.k === 'any' || i.k === 'any') return;
    if (i.k === 'list' && v.k !== 'list') {
      const sub = { errors: [], warnings: [], notes: [] };
      walk(v, i.of, p, sub, L);
      if (sub.errors.length === 0) {
        r.notes.push(`${whereIs(p, L)} is one value, sent as a list of one`);
        r.warnings.push(...sub.warnings);
        r.notes.push(...sub.notes);
        return;
      }
      r.errors.push({ path: p, kind: 'shape', says: `${whereIs(p, L)} is ${show(v)}, and ${L.input} needs ${show(i)}` });
      return;
    }
    if (v.k !== i.k) {
      r.errors.push({ path: p, kind: 'shape', says: `${whereIs(p, L)} is ${show(v)}, and ${L.input} needs ${show(i)}` });
      return;
    }
    switch (i.k) {
      case 'string':
      case 'number': {
        if (i.brand && v.brand && i.brand !== v.brand) {
          r.errors.push({ path: p, kind: 'brand', says: `${whereIs(p, L)} is a ${v.brand}, and ${L.input} needs a ${i.brand}` });
        } else if (i.brand && !v.brand && !(v.values && i.brand === 'person')) {
          r.warnings.push({ path: p, kind: 'brand', says: `${L.input} says ${p || 'it'} is a ${i.brand}; ${whereIs(p, L)} does not say what it is` });
        } else if (v.brand && !i.brand) {
          r.warnings.push({ path: p, kind: 'brand', says: `${whereIs(p, L)} is a ${v.brand}; ${L.input} takes any ${show(i)} and does not say what it means` });
        }
        if (i.k === 'number' && i.integer && !v.integer) {
          r.warnings.push({ path: p, kind: 'refine', says: `${whereIs(p, L)} may have a fraction, and ${L.input} takes whole numbers; it is checked when it arrives` });
        }
        if (i.k === 'string' && i.values) {
          if (!v.values) r.errors.push({ path: p, kind: 'shape', says: `${whereIs(p, L)} may be any text, and ${L.input} takes only ${i.values.join(' or ')}` });
          else {
            const out = v.values.filter((x) => !i.values.includes(x));
            if (out.length) r.errors.push({ path: p, kind: 'shape', says: `${whereIs(p, L)} may be ${out.join(' or ')}, and ${L.input} takes only ${i.values.join(' or ')}` });
          }
        }
        return;
      }
      case 'boolean':
        return;
      case 'list':
        walk(v.of, i.of, `${p}[]`, r, L);
        return;
      case 'record': {
        for (const [n, f] of Object.entries(i.fields)) {
          const vf = v.fields[n];
          const q = at(p, n);
          if (!vf) {
            if (!f.optional) r.errors.push({ path: q, kind: 'missing', says: `${L.input} needs ${q} (${show(f.ty)}), and ${L.value} has no ${q}` });
            continue;
          }
          if (vf.optional && !f.optional) r.errors.push({ path: q, kind: 'shape', says: `${L.input} needs ${q}, and ${L.value} may leave it out` });
          walk(vf.ty, f.ty, q, r, L);
        }
        const extra = Object.keys(v.fields).filter((n) => !(n in i.fields));
        if (extra.length) r.notes.push(`${extra.map((n) => at(p, n)).join(', ')} dropped`);
        return;
      }
    }
  };

  const clean = (t, w) => fits(t, w).errors.length === 0;
  const spotless = (t, w) => {
    const f = fits(t, w);
    return f.errors.length === 0 && f.warnings.length === 0 && !f.notes.some((n) => n.includes('list of one'));
  };

  /** Paths inside an answer that could fill a field: `sha`, `comments[].text`. */
  const pathsIn = (t, prefix, depth) => {
    if (!t || t.k !== 'record' || depth > 2) return [];
    const out = [];
    for (const [n, f] of Object.entries(t.fields)) {
      if (f.optional) continue;
      const text = prefix ? `${prefix}.${n}` : n;
      out.push({ text, ty: f.ty, last: n });
      if (f.ty.k === 'record') out.push(...pathsIn(f.ty, text, depth + 1));
      if (f.ty.k === 'list' && f.ty.of.k === 'record') {
        for (const c of pathsIn(f.ty.of, `${text}[]`, depth + 1)) out.push({ ...c, ty: { k: 'list', of: c.ty } });
      }
    }
    return out;
  };

  /**
   * The mapping a hint writes, never applied by itself. It picks a path only when something decides it: the same
   * name, the one path with the same brand, or the one path that fits cleanly; otherwise it leaves `???` and lists
   * the choices. Returns { text, open, choices, fields } or null.
   */
  const suggestMapping = (value, input) => {
    if (!input || input.k !== 'record') return null;
    const cands = pathsIn(value, '', 0);
    const parts = [];
    const choices = [];
    const fields = {};
    let open = false;
    for (const [name, f] of Object.entries(input.fields)) {
      if (f.optional) continue;
      const want = f.ty;
      const found = [];
      for (const c of cands) {
        if (spotless(c.ty, want) || (clean(c.ty, want) && !(want.k === 'list' && c.ty.k !== 'list'))) found.push({ ...c, out: c.text, spot: spotless(c.ty, want) });
        if (want.k === 'list' && c.ty.k !== 'list' && clean(c.ty, want.of)) found.push({ ...c, out: `[${c.text}]`, spot: spotless(c.ty, want.of) });
      }
      const spot = found.filter((c) => c.spot);
      const byName = found.filter((c) => c.last === name);
      const byBrand = want.brand ? found.filter((c) => c.ty.brand === want.brand) : (want.k === 'list' && want.of.brand ? found.filter((c) => c.ty.brand === want.of.brand) : []);
      const pick = byName.length === 1 ? byName[0] : byBrand.length === 1 ? byBrand[0] : spot.length === 1 ? spot[0] : null;
      if (pick) {
        parts.push(pick.out === name ? name : `${name}: ${pick.out}`);
        fields[name] = pick.out;
        continue;
      }
      open = true;
      parts.push(`${name}: ???`);
      if (found.length) choices.push(`for ${name}, pick one of ${found.slice(0, 4).map((c) => '`' + c.out + '`').join(', ')}`);
      else choices.push(`nothing in the answer fits ${name} (${show(want)})`);
    }
    return parts.length ? { text: `{ ${parts.join(', ')} }`, open, choices, fields } : null;
  };

  // ── words: did-you-mean ───────────────────────────────────────────────────────────────────────────────────

  const distance = (a, b) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  };
  const closest = (word, options) =>
    options.filter((o) => o !== word && distance(word, o) <= 2).sort((x, y) => distance(word, x) - distance(word, y))[0];
  const dym = (word, options, wrap) => {
    const c = closest(word, options);
    return c ? ` Did you mean \`${wrap ? wrap(c) : c}\`?` : '';
  };
  const list = (xs) => (xs.length === 0 ? 'nothing' : xs.map((x) => '`' + x + '`').join(', '));

  // ── the registry: programs by name, scripts included ──────────────────────────────────────────────────────

  const load = (pub) => {
    const argsTy = readTy(pub.args);
    const inputs = {};
    for (const [n, x] of Object.entries(pub.inputs)) inputs[n] = { ty: readTy(x.schema), sentBy: x.sentBy || null };
    const cases = {};
    const answers = [];
    const progress = [];
    for (const [c, s] of Object.entries(pub.output.cases)) {
      cases[c] = readTy(s);
      (pub.output.answers.includes(c) ? answers : progress).push(c);
    }
    return {
      name: pub.program, version: pub.version, by: pub.by, host: pub.host,
      args: argsTy.k === 'record' ? argsTy.fields : {},
      inputs, output: pub.output.name, cases, answers, progress, published: pub, script: null,
    };
  };

  const REG = new Map(PUBLISHED.map((p) => [p.program, load(p)]));
  let regVersion = 0;

  const routableInputs = (decl) => Object.keys(decl.inputs).filter((n) => !decl.inputs[n].sentBy);

  // ── 3. tokens and parse ───────────────────────────────────────────────────────────────────────────────────
  // The grammar, spellings placeholders:
  //   script    = statement ((newline | ";") statement)*          `//` starts a comment
  //   statement = "args" ("--" name type)+ | gate | chain
  //   chain     = step ("|" step)*                                  `a | b`: a's one open answer to b's one input
  //   step      = program ("." input)? ("--" flag value)* ("as" name)? block?
  //   gate      = "all" "of" "(" step "." answer ("," step "." answer)* ")" "as" name block
  //   block     = "{" (route (("," | newline) route)*)? "}"
  //   route     = answer ("by" field)? ("max" N)? "->" target ("&" target)*
  //   target    = ("done" | "stopped" | step "." input) mapping? ("within" duration)?
  //   mapping   = "{" field (":" expr)? ("," field (":" expr)?)* "}"
  //   expr      = path | "$" name | "text" | number | "[" expr ("," expr)* "]" | mapping
  //   path      = name ("." name | "[]")*

  const TOKEN = /(?<nl>[ \t\r]*\n\s*)|(?<ws>[ \t\r]+)|(?<comment>\/\/[^\n]*)|(?<arrow>->)|(?<flag>--[A-Za-z0-9_-]*)|(?<each>\[\])|(?<punct>[|{},;.&:[\]()])|(?<handle>@[A-Za-z0-9_-]*)|(?<var>\$[A-Za-z0-9_]*)|(?<dur>\d+(?:ms|s|m|h|d)(?![A-Za-z0-9_]))|(?<number>\d+(?:\.\d+)?)|(?<word>[A-Za-z_](?:[A-Za-z0-9_]|-(?!>))*)|(?<string>"[^"\n]*"?)|(?<bad>\S)/y;

  const tokenize = (text) => {
    const out = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < text.length) {
      const m = TOKEN.exec(text);
      if (!m) break;
      const kind = Object.keys(m.groups).find((k) => m.groups[k] !== undefined);
      if (kind === 'ws') continue;
      out.push({ kind, text: m[0], from: m.index, to: m.index + m[0].length, role: kind === 'comment' ? 'comment' : null });
    }
    return out;
  };

  const STOP = { stop: true };

  const parse = (text) => {
    const toks = tokenize(text);
    const END = { kind: 'end', text: '', from: text.length, to: text.length };
    const problems = [];
    const offers = [];
    const statements = [];
    let i = 0;
    let depth = 0;
    let sawNl = false;
    let lastTo = 0;

    const skip = () => {
      while (i < toks.length) {
        const t = toks[i];
        if (t.kind === 'comment') { i++; continue; }
        if (t.kind === 'nl' && depth > 0) { sawNl = true; i++; continue; }
        break;
      }
    };
    const peek = () => { skip(); return toks[i] || END; };
    const peekAt = (n) => {
      let j = i;
      let c = 0;
      while (j < toks.length) {
        const t = toks[j];
        if (t.kind === 'comment' || (t.kind === 'nl' && depth > 0)) { j++; continue; }
        if (c === n) return t;
        c++;
        j++;
      }
      return END;
    };
    const take = () => {
      const t = peek();
      if (t === END) return END;
      i++;
      sawNl = false;
      lastTo = t.to;
      if (t.kind === 'punct') {
        if ('{(['.includes(t.text)) depth++;
        else if ('})]'.includes(t.text)) depth = Math.max(0, depth - 1);
      }
      return t;
    };
    const skipNl = () => { while (toks[i] && (toks[i].kind === 'nl' || toks[i].kind === 'comment')) i++; };
    const offer = (slots, ctx) => { if (peek() === END) offers.push({ slots, ctx: ctx || {} }); };
    const isP = (s) => { const t = peek(); return (t.kind === 'punct' || t.kind === 'arrow') && t.text === s; };
    const isW = (s) => { const t = peek(); return t.kind === 'word' && t.text === s; };
    const fail = (expected) => {
      const t = peek();
      const found = t === END ? 'the end of the line' : t.kind === 'nl' ? 'a new line' : '`' + t.text + '`';
      problems.push({ from: t.from, to: t === END ? t.to : t.to, expected, found, message: `fabsh expected ${expected} here, and found ${found}` });
      throw STOP;
    };
    const punct = (s) => { if (!isP(s)) fail('`' + s + '`'); const t = take(); t.role = t.kind === 'arrow' ? 'op' : 'punct'; return t; };
    const word = (expected, role) => { const t = peek(); if (t.kind !== 'word') fail(expected); take(); t.role = role; return t; };
    const kw = () => { const t = take(); t.role = 'keyword'; return t; };
    const value = () => {
      const t = peek();
      if (!['word', 'handle', 'number', 'string', 'var', 'dur'].includes(t.kind)) fail('a value');
      take();
      t.role = 'value';
      if (t.kind === 'string' && (t.text.length < 2 || !t.text.endsWith('"'))) problems.push({ from: t.from, to: t.to, expected: 'a closing `"`', found: 'the end of the text', message: 'this text has no closing `"`' });
      return t;
    };

    const expr = (ctx) => {
      const t = peek();
      if (t.kind === 'var' || t.kind === 'number' || t.kind === 'string') {
        take();
        t.role = 'value';
        return { kind: t.kind === 'var' ? 'var' : t.kind === 'number' ? 'number' : 'text', tok: t, from: t.from, to: t.to };
      }
      if (isP('{')) { const m = mapping(ctx); return { kind: 'record', map: m, from: m.from, to: m.to }; }
      if (isP('[')) {
        const open = punct('[');
        const items = [expr(ctx)];
        while (isP(',')) { punct(','); items.push(expr(ctx)); }
        punct(']');
        return { kind: 'list', items, from: open.from, to: lastTo };
      }
      const first = word('a field of the answer, `$name`, "text", a number or `[`', 'field');
      const parts = [first];
      for (;;) {
        const n = peek();
        if (n.kind === 'each') { take(); n.role = 'punct'; parts.push({ each: true, tok: n }); }
        else if (isP('.')) { punct('.'); parts.push(word('a field name after `.`', 'field')); }
        else break;
      }
      return { kind: 'path', parts, from: first.from, to: lastTo };
    };

    const mapping = (ctx) => {
      const m = { open: punct('{'), fields: [], close: null, from: 0, to: 0 };
      m.from = m.open.from;
      if (isP('}')) { m.close = punct('}'); m.to = lastTo; return m; }
      for (;;) {
        offer(['map-field'], { ...ctx, map: m });
        const name = word('a field name', 'field');
        const f = { name, expr: null };
        m.fields.push(f);
        if (isP(':')) {
          punct(':');
          offer(['map-value'], { ...ctx, field: name.text });
          f.expr = expr(ctx);
        } else f.expr = { kind: 'path', parts: [name], from: name.from, to: name.to, short: true };
        if (isP(',')) { punct(','); continue; }
        break;
      }
      m.close = punct('}');
      m.to = lastTo;
      return m;
    };

    const target = (owner, r) => {
      offer(['target'], { step: owner, answer: r.answer.text });
      const tg = { kind: null, step: null, input: null, end: null, map: null, within: null, from: peek().from, to: 0 };
      r.targets.push(tg);
      const w = peek();
      if (w.kind !== 'word') fail('`done`, `stopped` or step.input');
      if ((w.text === 'done' || w.text === 'stopped') && !(peekAt(1).text === '.')) {
        take();
        w.role = 'keyword';
        tg.kind = 'end';
        tg.end = w;
      } else if (peekAt(1).text !== '.') {
        take();
        const near = closest(w.text, ['done', 'stopped']);
        w.role = 'unknown';
        w.reason = near ? `\`${w.text}\` is not an end. Did you mean \`${near}\`?` : `a target is \`done\`, \`stopped\` or step.input, and \`${w.text}\` has no \`.input\``;
        problems.push({ from: w.from, to: w.to, expected: 'a target', found: '`' + w.text + '`', message: w.reason, fix: near ? { from: w.from, to: w.to, text: near } : undefined });
      } else {
        take();
        w.role = 'step';
        tg.kind = 'input';
        tg.step = w;
        punct('.');
        offer(['target-input'], { step: w.text, from: owner, answer: r.answer.text });
        tg.input = word('an input name after `.`', 'input');
      }
      if (isP('{')) tg.map = mapping({ owner, answer: r.answer.text, target: tg });
      if (isW('within')) {
        tg.withinKw = kw();
        const t = peek();
        if (t.kind !== 'dur') fail('a time like `30m` after `within`');
        take();
        t.role = 'value';
        tg.within = t;
      }
      tg.to = lastTo;
      return tg;
    };

    const route = (owner, block) => {
      offer(['answer'], { step: owner });
      const r = { owner, answer: null, by: null, max: null, arrow: null, targets: [], from: peek().from, to: 0 };
      block.routes.push(r);
      r.answer = word('an answer name', 'answer');
      for (;;) {
        offer(['route-mod'], { step: owner, answer: r.answer.text, route: r });
        if (isW('by') && !r.by) { r.byKw = kw(); offer(['key-field'], { step: owner, answer: r.answer.text }); r.by = word('a field name after `by`', 'field'); continue; }
        if (isW('max') && !r.max) {
          r.maxKw = kw();
          const t = peek();
          if (t.kind !== 'number') fail('a number after `max`');
          take();
          t.role = 'value';
          r.max = t;
          continue;
        }
        break;
      }
      r.arrow = punct('->');
      skipNl();
      target(owner, r);
      while (isP('&')) { const a = take(); a.role = 'op'; skipNl(); target(owner, r); }
      r.to = lastTo;
    };

    const block = (owner) => {
      const b = { open: punct('{'), close: null, routes: [], owner };
      const d = depth;
      if (isP('}')) { b.close = punct('}'); return b; }
      for (;;) {
        if (peek() === END) { offer(['answer'], { step: owner }); problems.push({ from: b.open.from, to: b.open.to, expected: '`}`', found: 'the end', message: 'this `{` has no `}` yet', open: true }); return b; }
        try { route(owner, b); } catch (e) {
          if (e !== STOP) throw e;
          while (!(peek() === END || (depth === d && (isP(',') || isP('}'))))) take();
        }
        if (isP(',')) { punct(','); continue; }
        if (isP('}') && depth === d) { b.close = punct('}'); return b; }
        if (peek() === END) { problems.push({ from: b.open.from, to: b.open.to, expected: '`}`', found: 'the end', message: 'this `{` has no `}` yet', open: true }); return b; }
        if (sawNl) continue;
        try { fail('`,` or `}`'); } catch (e) { if (e !== STOP) throw e; take(); }
      }
    };

    const step = (chain) => {
      const s = { program: null, input: null, flags: [], as: null, block: null, from: peek().from, to: 0 };
      chain.steps.push(s);
      offer(['program'], { first: chain.steps.length === 1 && statements.length === 1 });
      s.program = word('a program name', 'program');
      if (isP('.')) { punct('.'); offer(['input'], { program: s.program.text }); s.input = word('an input name after `.`', 'input'); }
      for (;;) {
        offer(['flag', 'as', 'block', 'pipe'], { program: s.program.text, step: s });
        const t = peek();
        if (t.kind !== 'flag') break;
        take();
        t.role = 'flag';
        const f = { name: t, value: null };
        s.flags.push(f);
        offer(['flag-value'], { program: s.program.text, flag: t.text.slice(2) });
        f.value = value();
      }
      if (isW('as')) { s.asKw = kw(); offer(['new-name'], {}); s.as = word('a name for this step after `as`', 'step'); }
      offer(['block', 'pipe'], { program: s.program.text, step: s });
      if (isP('{')) s.block = block((s.as || s.program).text);
      s.to = lastTo;
    };

    const chain = () => {
      const c = { kind: 'chain', steps: [], pipes: [], from: peek().from };
      statements.push(c);
      step(c);
      while (isP('|')) { const p = take(); p.role = 'op'; c.pipes.push(p); skipNl(); step(c); }
      c.to = lastTo;
    };

    const gate = () => {
      const g = { kind: 'gate', members: [], as: null, block: null, from: peek().from };
      statements.push(g);
      g.allKw = kw();
      if (!isW('of')) fail('`of` after `all`');
      g.ofKw = kw();
      punct('(');
      do {
        if (g.members.length) punct(',');
        offer(['member'], {});
        const st = word('step.answer', 'step');
        punct('.');
        offer(['member-answer'], { step: st.text });
        const an = word('an answer name', 'answer');
        g.members.push({ step: st, answer: an });
      } while (isP(','));
      punct(')');
      if (!isW('as')) fail('`as` and a name: a gate needs a name');
      g.asKw = kw();
      g.as = word('a name for the gate', 'step');
      offer(['block'], {});
      g.block = block(g.as.text);
      g.to = lastTo;
    };

    const argsDecl = () => {
      const a = { kind: 'args', kw: kw(), decls: [], from: 0 };
      a.from = a.kw.from;
      statements.push(a);
      do {
        offer(['arg-flag'], {});
        const t = peek();
        if (t.kind !== 'flag') fail('`--name` and a type');
        take();
        t.role = 'flag';
        offer(['type'], {});
        const ty = word('a type, like `integer`', 'type');
        a.decls.push({ flag: t, type: ty });
      } while (peek().kind === 'flag');
    };

    const statement = () => {
      const t = peek();
      if (t.kind === 'word' && t.text === 'args' && (peekAt(1).kind === 'flag' || peekAt(1) === END)) return argsDecl();
      if (t.kind === 'word' && t.text === 'all' && peekAt(1).text === 'of') return gate();
      return chain();
    };

    let fresh = true;
    for (;;) {
      for (;;) {
        const t = peek();
        if (t.kind === 'nl') { take(); fresh = true; continue; }
        if (t.kind === 'punct' && t.text === ';') { take().role = 'punct'; fresh = true; continue; }
        break;
      }
      if (peek() === END) { if (fresh) offer(['statement'], { first: statements.length === 0 }); break; }
      fresh = false;
      const before = i;
      try {
        statement();
        const t = peek();
        if (!(t === END || t.kind === 'nl' || (t.kind === 'punct' && t.text === ';'))) fail('a new line or `;`');
      } catch (e) {
        if (e !== STOP) throw e;
        while (!(peek() === END || (depth === 0 && (peek().kind === 'nl' || isP(';'))))) take();
      }
      if (i === before) take();
      depth = 0;
    }
    return { text, toks, statements, problems, offers };
  };

  // ── 4. check: one parse, then meaning ─────────────────────────────────────────────────────────────────────

  const TYPE_WORDS = {
    integer: { k: 'number', integer: true },
    number: { k: 'number', integer: false },
    string: { k: 'string' },
    text: { k: 'string' },
    boolean: { k: 'boolean' },
    person: { k: 'string', brand: 'person' },
  };

  const literalType = (tok) => {
    switch (tok.kind) {
      case 'number': return { k: 'number', integer: !tok.text.includes('.') };
      case 'handle': return { k: 'string', brand: 'person', values: [tok.text] };
      case 'dur': return { k: 'string', brand: 'duration' };
      case 'string': return { k: 'string' };
      default: return { k: 'string' };
    }
  };
  const literalValue = (tok) => (tok.kind === 'number' ? Number(tok.text) : tok.kind === 'string' ? tok.text.replace(/^"|"$/g, '') : tok.text);

  const exprData = (e) => {
    switch (e.kind) {
      case 'path': return { path: e.parts.map((p) => (p.each ? '[]' : p.text)) };
      case 'var': return { arg: e.tok.text.slice(1) };
      case 'text': return { text: e.tok.text.replace(/^"|"$/g, '') };
      case 'number': return { number: Number(e.tok.text) };
      case 'list': return { list: e.items.map(exprData) };
      case 'record': return { record: mapData(e.map) };
    }
    return null;
  };
  const mapData = (m) => Object.fromEntries(m.fields.filter((f) => f.expr).map((f) => [f.name.text, exprData(f.expr)]));

  const cache = new Map();

  /** The one analysis every view reads: tokens with roles, diagnostics, steps, edges, and flow data when clean. */
  const analyze = (text) => {
    const hit = cache.get(text);
    if (hit && hit.reg === regVersion) return hit;
    const P = parse(text);
    const D = [];
    const say = (code, severity, span, message, hint, fix) => {
      const d = { code, severity, from: span.from, to: span.to, message };
      if (hint) d.hint = hint;
      if (fix) d.fix = fix;
      D.push(d);
      return d;
    };
    const unknown = (tok, reason) => { if (tok) { tok.role = 'unknown'; tok.reason = reason; } };
    for (const p of P.problems) say('syntax', 'error', p, p.message, p.open ? 'close it with `}`, or keep typing on the next line' : undefined, p.fix);
    const typing = P.problems.some((p) => p.open);

    // args
    let argsStmt = null;
    const argDecls = new Map();
    const inferred = new Map();
    for (const st of P.statements) {
      if (st.kind !== 'args') continue;
      if (argsStmt) say('args-twice', 'error', st.kw, 'a script declares its args once; put them on one `args` line');
      argsStmt = argsStmt || st;
      for (const d of st.decls) {
        const name = d.flag.text.slice(2);
        const ty = TYPE_WORDS[d.type.text];
        if (!ty) {
          const msg = `fabsh knows no type \`${d.type.text}\`.${dym(d.type.text, Object.keys(TYPE_WORDS))}`;
          say('unknown-type', 'error', d.type, msg, `the types: ${list(Object.keys(TYPE_WORDS))}`);
          unknown(d.type, msg);
          continue;
        }
        d.flag.info = `$${name}: ${show(ty)}`;
        argDecls.set(name, { ty, tok: d.flag, typeTok: d.type });
      }
    }
    const varType = (tok, need) => {
      const name = tok.text.slice(1);
      if (argsStmt) {
        const a = argDecls.get(name);
        if (!a) {
          const msg = `this line declares no \`$${name}\`.${dym(name, [...argDecls.keys()], (x) => '$' + x)}`;
          say('unknown-arg', 'error', tok, msg, `its args: ${list([...argDecls.keys()].map((x) => '$' + x))}`);
          unknown(tok, msg);
          return null;
        }
        tok.info = `$${name}: ${show(a.ty)}`;
        return a.ty;
      }
      if (need) {
        if (!inferred.has(name)) inferred.set(name, need);
        tok.info = `$${name}: ${show(inferred.get(name))}, from where it goes`;
        return inferred.get(name);
      }
      return { k: 'any' };
    };

    // steps, by name
    const steps = new Map();
    const chains = P.statements.filter((s) => s.kind === 'chain');
    const gates = P.statements.filter((s) => s.kind === 'gate');
    for (const c of chains) {
      for (const s of c.steps) {
        if (!s.program) continue;
        const nameTok = s.as || s.program;
        const decl = REG.get(s.program.text) || null;
        if (!decl) {
          const msg = `there is no program \`${s.program.text}\`.${dym(s.program.text, [...REG.keys()])}`;
          const c2 = closest(s.program.text, [...REG.keys()]);
          say('unknown-program', 'error', s.program, msg, `programs: ${list([...REG.keys()])}`, c2 ? { from: s.program.from, to: s.program.to, text: c2 } : undefined);
          unknown(s.program, msg);
        } else s.program.info = `${decl.name} ${decl.version}, by ${decl.by}${decl.script ? ', a script' : ''}`;
        if (steps.has(nameTok.text)) {
          say('duplicate-step', 'error', nameTok, `two steps are named \`${nameTok.text}\`; name one with \`as\``);
          continue;
        }
        if (s.as) s.as.info = `step ${s.as.text}, runs ${s.program.text}`;
        steps.set(nameTok.text, { name: nameTok.text, nameTok, kind: 'step', ast: s, chain: c, decl });
      }
    }
    for (const g of gates) {
      if (!g.as) continue;
      if (steps.has(g.as.text)) { say('duplicate-step', 'error', g.as, `two steps are named \`${g.as.text}\``); continue; }
      g.as.info = `gate ${g.as.text}: all of its members`;
      steps.set(g.as.text, { name: g.as.text, nameTok: g.as, kind: 'gate', ast: g, decl: null, members: [] });
    }
    const stepNames = () => [...steps.keys()];

    // which steps a route reaches `within` a time: they answer `timeout` too
    const withinOf = new Map();
    const blocks = [];
    for (const c of chains) for (const s of c.steps) if (s.block && s.program) blocks.push({ owner: (s.as || s.program).text, block: s.block });
    for (const g of gates) if (g.block && g.as) blocks.push({ owner: g.as.text, block: g.block });
    for (const b of blocks) for (const r of b.block.routes) for (const tg of r.targets) if (tg.within && tg.step) withinOf.set(tg.step.text, tg.within.text);

    // the step's own input, flags and args
    for (const S of steps.values()) {
      if (S.kind !== 'step' || !S.decl) continue;
      const s = S.ast;
      const decl = S.decl;
      if (s.input) {
        const inp = decl.inputs[s.input.text];
        if (!inp) {
          const names = Object.keys(decl.inputs);
          const msg = `${decl.name} has no input \`${s.input.text}\`.${dym(s.input.text, names)}`;
          const c2 = closest(s.input.text, names);
          say('unknown-input', 'error', s.input, msg, `its inputs: ${list(names)}`, c2 ? { from: s.input.from, to: s.input.to, text: c2 } : undefined);
          unknown(s.input, msg);
        } else s.input.info = `${s.input.text}: ${show(inp.ty)}`;
      }
      S.args = {};
      for (const f of s.flags) {
        const name = f.name.text.slice(2);
        const a = decl.args[name];
        if (!a) {
          const names = Object.keys(decl.args);
          const msg = `${decl.name} takes no \`--${name}\`.${dym(name, names, (x) => '--' + x)}`;
          const c2 = closest(name, names);
          say('unknown-flag', 'error', f.name, msg, names.length ? `its flags: ${list(names.map((x) => '--' + x))}` : `${decl.name} takes no flags`, c2 ? { from: f.name.from, to: f.name.to, text: '--' + c2 } : undefined);
          unknown(f.name, msg);
          continue;
        }
        f.name.info = `--${name}: ${show(a.ty)}`;
        if (!f.value) continue;
        let vt;
        if (f.value.kind === 'var') {
          vt = varType(f.value, a.ty);
          S.args[name] = { arg: f.value.text.slice(1) };
          if (!vt) continue;
        } else {
          vt = literalType(f.value);
          S.args[name] = { value: literalValue(f.value) };
        }
        const fit = fits(vt, a.ty, { value: f.value.kind === 'var' ? f.value.text : '`' + f.value.text + '`', input: `--${name}` });
        if (fit.errors.length) {
          say('arg-does-not-fit', 'error', f.value, `${decl.name}'s --${name} takes ${show(a.ty)}; ${fit.errors.map((e) => e.says).join('; ')}`);
          f.value.err = 'error';
        }
        for (const w of fit.warnings) {
          const d = argDecls.get(f.value.kind === 'var' ? f.value.text.slice(1) : '');
          const better = d && a.ty.k === 'number' && a.ty.integer && !d.ty.integer;
          say('arg-unchecked', 'warning', f.value, `${decl.name}'s --${name}: ${w.says}`,
            better ? `declare it \`--${name} integer\` on the args line` : undefined,
            better ? { from: d.typeTok.from, to: d.typeTok.to, text: 'integer' } : undefined);
        }
      }
      const missing = Object.entries(decl.args).filter(([n, a]) => !a.optional && !s.flags.some((f) => f.name.text === '--' + n));
      if (missing.length) {
        say('missing-arg', 'error', s.program, `${decl.name} needs ${missing.map(([n, a]) => `--${n} (${show(a.ty)})`).join(', ')}`,
          `add ${missing.map(([n]) => '`--' + n + ' ...`').join(' ')} after \`${s.program.text}\``);
      }
    }

    // gates: their members, and the two answers they make
    const gateOfStep = new Map();
    for (const S of steps.values()) {
      if (S.kind !== 'gate') continue;
      const arms = [];
      for (const m of S.ast.members) {
        const M = steps.get(m.step.text);
        if (!M) {
          const msg = `there is no step \`${m.step.text}\` on this line.${dym(m.step.text, stepNames())}`;
          say('unknown-step', 'error', m.step, msg);
          unknown(m.step, msg);
          continue;
        }
        if (M.kind === 'gate' || !M.decl) continue;
        if (!M.decl.answers.includes(m.answer.text)) {
          const msg = `${M.name} (${M.decl.name}) never answers \`${m.answer.text}\`.${dym(m.answer.text, M.decl.answers)}`;
          say('unknown-answer', 'error', m.answer, msg, `its answers: ${list(M.decl.answers)}`);
          unknown(m.answer, msg);
          continue;
        }
        if (gateOfStep.has(M.name)) say('gate-member-routed', 'error', m.step, `${M.name} is already in gate ${gateOfStep.get(M.name)}; a gate takes every answer of its members`);
        gateOfStep.set(M.name, S.name);
        m.answer.info = `${m.answer.text}: ${show(M.decl.cases[m.answer.text])}`;
        arms.push({ step: M.name, answer: m.answer.text, ty: M.decl.cases[m.answer.text], decl: M.decl });
      }
      S.members = arms;
      const met = { k: 'record', fields: {} };
      for (const a of arms) {
        for (const [n, f] of Object.entries(a.ty.fields || {})) {
          if (met.fields[n] && show(met.fields[n].ty) !== show(f.ty)) {
            say('gate-field-clash', 'error', S.nameTok, `${S.name}'s members both answer \`${n}\`, as ${show(met.fields[n].ty)} and ${show(f.ty)}; \`met\` cannot hold both`);
          }
          met.fields[n] = f;
        }
      }
      // unmet: which member, which answer, and the fields every other answer of every member shares
      const others = arms.flatMap((a) => a.decl.answers.filter((x) => x !== a.answer).map((x) => a.decl.cases[x]));
      const unmet = RECORD({ from: STR, answer: STR });
      if (others.length) {
        for (const [n, f] of Object.entries(others[0].fields || {})) {
          if (n === 'from' || n === 'answer') continue;
          if (others.every((o) => o.fields && o.fields[n] && show(o.fields[n].ty) === show(f.ty))) unmet.fields[n] = f;
        }
      }
      S.answers = { met, unmet };
    }

    const answersOf = (S) => {
      if (S.kind === 'gate') return S.answers || {};
      if (!S.decl) return {};
      const out = {};
      for (const a of S.decl.answers) out[a] = S.decl.cases[a];
      out.error = RESERVED.error;
      if (withinOf.has(S.name)) out.timeout = RESERVED.timeout;
      return out;
    };
    const mustRoute = (S) => {
      if (S.kind === 'gate') return ['met', 'unmet'];
      if (!S.decl) return [];
      return [...S.decl.answers, ...(withinOf.has(S.name) ? ['timeout'] : [])];
    };

    // mappings: the type of what a route sends
    const typeExpr = (e, aTy, need, label) => {
      switch (e.kind) {
        case 'text': return { k: 'string', values: [e.tok.text.replace(/^"|"$/g, '')] };
        case 'number': return literalType(e.tok);
        case 'var': return varType(e.tok, need);
        case 'record': return typeMapping(e.map, aTy, need, label);
        case 'list': {
          const items = e.items.map((x) => typeExpr(x, aTy, need && need.k === 'list' ? need.of : undefined, label));
          if (items.some((x) => !x)) return null;
          const kinds = new Set(items.map((x) => x.k));
          if (kinds.size > 1) { say('map-list-kinds', 'error', e, `a list's items must be one kind; these are ${[...kinds].join(' and ')}`); return null; }
          return { k: 'list', of: items[0] };
        }
        case 'path': {
          let cur = aTy;
          let each = 0;
          let walked = '';
          for (const part of e.parts) {
            if (part.each) {
              if (cur.k !== 'list') { say('unknown-field', 'error', part.tok, `\`[]\` reads each item of a list; ${walked || label} is ${show(cur)}`); return null; }
              cur = cur.of;
              each++;
              walked += '[]';
              continue;
            }
            if (cur.k !== 'record') { say('unknown-field', 'error', part, `${walked || label} is ${show(cur)}, which has no fields`); return null; }
            const f = cur.fields[part.text];
            if (!f) {
              const names = Object.keys(cur.fields);
              const msg = `${walked ? `${label} ${walked}` : label} has no field \`${part.text}\`.${dym(part.text, names)}`;
              const c2 = closest(part.text, names);
              say('unknown-field', 'error', part, msg, `its fields: ${list(names)}`, c2 ? { from: part.from, to: part.to, text: c2 } : undefined);
              unknown(part, msg);
              return null;
            }
            part.info = `${part.text}: ${show(f.ty)}`;
            cur = f.ty;
            walked = walked ? `${walked}.${part.text}` : part.text;
          }
          for (let n = 0; n < each; n++) cur = { k: 'list', of: cur };
          return cur;
        }
      }
      return null;
    };
    const typeMapping = (m, aTy, need, label) => {
      const fields = {};
      let failed = false;
      for (const f of m.fields) {
        if (!f.expr) { failed = true; continue; }
        if (fields[f.name.text]) { say('map-twice', 'error', f.name, `the mapping gives \`${f.name.text}\` twice`); continue; }
        if (need && need.k === 'record' && !(f.name.text in need.fields)) {
          const names = Object.keys(need.fields);
          const msg = `the input has no field \`${f.name.text}\`; an object literal may not add one.${dym(f.name.text, names)}`;
          say('unknown-field', 'error', f.name, msg, `its fields: ${list(names)}`);
          unknown(f.name, msg);
          failed = true;
          continue;
        }
        const want = need && need.k === 'record' && need.fields[f.name.text] ? need.fields[f.name.text].ty : undefined;
        if (f.expr.short && f.expr.parts && f.expr.parts[0] === f.name) f.name.role = 'field';
        const ty = typeExpr(f.expr, aTy, want, label);
        if (!ty) { failed = true; continue; }
        fields[f.name.text] = { ty, optional: false };
      }
      return failed ? null : { k: 'record', fields };
    };

    // routes
    const routed = new Map();
    const edges = [];
    const routes = [];
    const ends = { done: [], stopped: [] };
    let key = null;

    const statusSince = (n) => {
      const ds = D.slice(n);
      return ds.some((d) => d.severity === 'error') ? 'error' : ds.some((d) => d.severity === 'warning') ? 'warn' : 'ok';
    };

    const checkTarget = (S, ans, aTy, r, tg, sends, routeSpan) => {
      const n0 = D.length;
      const edge = { from: S.name, answer: ans, to: null, input: null, max: r.max ? Number(r.max.text) : null, within: tg.within ? tg.within.text : null, by: r.by ? r.by.text : null, map: tg.map ? text.slice(tg.map.from, tg.map.to) : null, status: 'ok', from_: tg.from, to_: tg.to };
      edges.push(edge);
      const label = `${S.name}.${ans}`;
      if (tg.kind === 'end') {
        edge.to = tg.end.text;
        edge.kind = 'end';
        if (tg.within) say('within-on-end', 'error', tg.within, '`within` waits for a step to answer; an end does not answer');
        const value = tg.map ? typeMapping(tg.map, aTy, undefined, label) : aTy;
        if (value) ends[tg.end.text].push({ ty: value, from: label });
        sends.push({ end: tg.end.text, map: tg.map ? mapData(tg.map) : null });
        edge.status = statusSince(n0);
        return;
      }
      if (!tg.step || !tg.input) { edge.status = 'error'; return; }
      edge.to = tg.step.text;
      edge.input = tg.input.text;
      const T = steps.get(tg.step.text);
      if (!T) {
        const msg = `there is no step \`${tg.step.text}\` on this line.${dym(tg.step.text, stepNames())}`;
        const c2 = closest(tg.step.text, stepNames());
        say('unknown-step', 'error', tg.step, msg, `its steps: ${list(stepNames())}`, c2 ? { from: tg.step.from, to: tg.step.to, text: c2 } : undefined);
        unknown(tg.step, msg);
        edge.status = 'error';
        return;
      }
      tg.step.info = T.kind === 'gate' ? `gate ${T.name}` : `step ${T.name}, runs ${T.decl ? T.decl.name : '?'}`;
      if (T.kind === 'gate') {
        say('unknown-input', 'error', tg.input, `${T.name} is a gate; it takes its members' answers and has no inputs`);
        unknown(tg.input, `${T.name} is a gate and has no inputs`);
        edge.status = 'error';
        return;
      }
      if (!T.decl) { edge.status = 'error'; return; }
      const inp = T.decl.inputs[tg.input.text];
      if (!inp) {
        const names = routableInputs(T.decl);
        const msg = `${T.name} (${T.decl.name}) has no input \`${tg.input.text}\`.${dym(tg.input.text, Object.keys(T.decl.inputs))}`;
        const c2 = closest(tg.input.text, names);
        say('unknown-input', 'error', tg.input, msg, `its inputs: ${list(names)}`, c2 ? { from: tg.input.from, to: tg.input.to, text: c2 } : undefined);
        unknown(tg.input, msg);
        edge.status = 'error';
        return;
      }
      tg.input.info = `${tg.input.text}: ${show(inp.ty)}`;
      if (inp.sentBy === 'asked-person') {
        say('reply-not-routable', 'error', { from: tg.step.from, to: tg.input.to }, `only the person ${T.name} asks can send ${T.name}.reply; no route may send it`,
          `the person answers by hand, like \`<job>.${T.name} yes\`; route ${T.name}'s \`yes\` and \`no\` instead`);
        tg.input.err = 'error';
        edge.status = 'error';
        return;
      }
      if (inp.sentBy === 'runtime') {
        say('reply-not-routable', 'error', { from: tg.step.from, to: tg.input.to }, `fabsh sends ${T.name}.${tg.input.text} itself when the run starts; no route may send it`,
          `route to one of ${list(routableInputs(T.decl))}`);
        edge.status = 'error';
        return;
      }
      const value = tg.map ? typeMapping(tg.map, aTy, inp.ty, label) : aTy;
      const to = `${T.name}.${tg.input.text}`;
      if (value) {
        const fit = fits(value, inp.ty, { value: tg.map ? 'the map' : label, input: to });
        edge.notes = fit.notes;
        if (fit.errors.length) {
          const sug = suggestMapping(aTy, inp.ty);
          let hint;
          let fix;
          if (sug && !sug.open) {
            hint = `map it: \`${to} ${sug.text}\``;
            fix = tg.map ? { from: tg.map.from, to: tg.map.to, text: sug.text } : { from: tg.input.to, to: tg.input.to, text: ' ' + sug.text };
          } else if (sug) hint = `map it: \`${to} ${sug.text}\`; ${sug.choices.join('; ')}`;
          else hint = `nothing in ${label} fits; put a program between them that converts it`;
          if (fit.errors.some((e) => e.kind === 'brand') && sug && sug.open) hint = `${label} has nothing that means what ${to} needs; ${hint}`;
          say('route-does-not-fit', 'error', routeSpan(tg), `${label} does not fit ${to}: ${fit.errors.map((e) => e.says).join('; ')}`, hint, fix);
          tg.input.err = 'error';
        }
        for (const w of fit.warnings) say(w.kind === 'brand' ? 'brand-unchecked' : 'refine', 'warning', routeSpan(tg), `${label} -> ${to}: ${w.says}`);
      }
      sends.push({ to: T.name, input: tg.input.text, map: tg.map ? mapData(tg.map) : null, within: tg.within ? tg.within.text : null });
      edge.status = statusSince(n0);
    };

    for (const { owner, block } of blocks) {
      const S = steps.get(owner);
      if (!S) continue;
      for (const r of block.routes) {
        if (!r.answer) continue;
        const ans = r.answer.text;
        const n0 = D.length;
        const routeSpan = (tg) => ({ from: r.answer.from, to: tg ? tg.to : r.to });
        const failTargets = () => { for (const tg of r.targets) edges.push({ from: owner, answer: ans, to: tg.step ? tg.step.text : tg.end ? tg.end.text : null, input: tg.input ? tg.input.text : null, status: 'error', max: null }); };
        if (S.kind === 'step' && !S.decl) { failTargets(); continue; }
        const answers = answersOf(S);
        if (!(ans in answers)) {
          let msg;
          let hint;
          let fix;
          if (S.decl && S.decl.progress.includes(ans)) {
            msg = `\`${ans}\` is progress in ${S.decl.name}, not an answer; progress needs no route`;
            hint = `its answers: ${list(mustRoute(S))}`;
          } else if (ans === 'timeout') {
            msg = `${owner} answers \`timeout\` only when a route into it has \`within\``;
            hint = `add \`within 30m\` after a route into ${owner}`;
          } else {
            const names = Object.keys(answers);
            msg = `${owner}${S.decl ? ` (${S.decl.name})` : ''} never answers \`${ans}\`.${dym(ans, names)}`;
            hint = `its answers: ${list(mustRoute(S))}`;
            const c2 = closest(ans, names);
            if (c2) fix = { from: r.answer.from, to: r.answer.to, text: c2 };
          }
          say('unknown-answer', 'error', r.answer, msg, hint, fix);
          unknown(r.answer, msg);
          failTargets();
          continue;
        }
        r.answer.info = `${ans}: ${show(answers[ans])}`;
        const id = `${owner}.${ans}`;
        if (S.kind === 'step' && gateOfStep.has(owner) && ans !== 'error' && ans !== 'timeout') {
          say('gate-member-routed', 'error', r.answer, `gate ${gateOfStep.get(owner)} takes every answer of ${owner}, so ${id} cannot have a route of its own`,
            `remove this route, or take ${owner} out of \`all of (...)\``);
          r.answer.err = 'error';
          failTargets();
          continue;
        }
        if (routed.has(id)) {
          say('answer-routed-twice', 'error', r.answer, `${id} already has a route; a route takes each answer once`, `send it to two places with \`&\`: \`${ans} -> x.in & y.in\``);
          r.answer.err = 'error';
          continue;
        }
        routed.set(id, r);
        const aTy = answers[ans];
        if (r.by) {
          const f = aTy.k === 'record' ? aTy.fields[r.by.text] : null;
          if (!f) {
            const names = aTy.k === 'record' ? Object.keys(aTy.fields) : [];
            const msg = `${id} has no field \`${r.by.text}\`.${dym(r.by.text, names)}`;
            say('unknown-field', 'error', r.by, msg, `its fields: ${list(names)}`);
            unknown(r.by, msg);
          } else if (key) {
            say('by-twice', 'error', r.by, `rounds are already keyed by ${key.step}.${key.answer}.${key.field}; a flow has one key`);
          } else {
            key = { step: owner, answer: ans, field: r.by.text, brand: f.ty.brand || null };
            r.by.info = `rounds are keyed by ${r.by.text} (${show(f.ty)})`;
            if (!f.ty.brand) say('key-unbranded', 'warning', r.by, `${r.by.text} has no brand, so an answer from another step cannot be matched to its round`, 'key rounds by a field with a brand, such as a git.commit');
          }
        }
        const sends = [];
        for (const tg of r.targets) checkTarget(S, ans, aTy, r, tg, sends, routeSpan);
        routes.push({ id, from: owner, answer: ans, max: r.max ? Number(r.max.text) : null, by: r.by ? r.by.text : null, sends, text: text.slice(r.from, r.to), status: statusSince(n0) });
        for (const tg of r.targets) {
          if (tg.kind === 'input' && steps.has(tg.step && tg.step.text)) {
            const T = steps.get(tg.step.text);
            if (T.kind === 'step') edges.filter((e) => e.from === owner && e.answer === ans && e.to === T.name).forEach((e) => { e.capped = !!r.max; e.route = r; });
          }
        }
      }
    }

    // pipes: `a | b` sends a's one open answer to b's one input
    for (const c of chains) {
      for (let k = 0; k + 1 < c.steps.length; k++) {
        const a = c.steps[k];
        const b = c.steps[k + 1];
        const pipe = c.pipes[k];
        if (!a.program || !b.program || !pipe) continue;
        const A = steps.get((a.as || a.program).text);
        const B = steps.get((b.as || b.program).text);
        if (!A || !B || !A.decl || !B.decl || A.ast !== a || B.ast !== b) continue;
        const open = A.decl.answers.filter((x) => !routed.has(`${A.name}.${x}`));
        const n0 = D.length;
        const edge = { from: A.name, answer: open.length === 1 ? open[0] : '?', to: B.name, input: null, status: 'ok', pipe: true, max: null };
        edges.push(edge);
        if (open.length !== 1) {
          say('pipe-ambiguous', 'error', pipe, open.length === 0
            ? `every answer of ${A.name} already has a route, so \`|\` has nothing to send`
            : `${A.name} has ${open.length} answers no route takes (${list(open)}); \`|\` sends exactly one`,
          open.length > 1 ? `route the others in braces: \`${a.program.text}${a.flags.length ? ' ...' : ''} { ${open.slice(1).map((x) => `${x} -> stopped`).join(', ')} } | ${b.program.text}\`` : undefined);
          edge.status = 'error';
          continue;
        }
        const ins = b.input ? [b.input.text].filter((x) => B.decl.inputs[x]) : routableInputs(B.decl);
        if (ins.length !== 1) {
          say('pipe-ambiguous', 'error', pipe, `${B.name} takes ${ins.length} inputs (${list(routableInputs(B.decl))}); \`|\` needs exactly one`, `name it: \`| ${B.decl.name}.${routableInputs(B.decl)[0]}\``);
          edge.status = 'error';
          continue;
        }
        const ans = open[0];
        const inp = B.decl.inputs[ins[0]];
        const aTy = A.decl.cases[ans];
        edge.input = ins[0];
        const fit = fits(aTy, inp.ty, { value: `${A.name}.${ans}`, input: `${B.name}.${ins[0]}` });
        if (fit.errors.length) {
          const sug = suggestMapping(aTy, inp.ty);
          say('route-does-not-fit', 'error', pipe, `${A.name}.${ans} does not fit ${B.name}.${ins[0]}: ${fit.errors.map((e) => e.says).join('; ')}`,
            sug ? `a pipe cannot map; write it as a route: \`${A.name} { ${ans} -> ${B.name}.${ins[0]} ${sug.text} }\`` : undefined);
        }
        for (const w of fit.warnings) say('brand-unchecked', 'warning', pipe, `${A.name}.${ans} | ${B.name}.${ins[0]}: ${w.says}`);
        edge.status = statusSince(n0);
        edge.notes = fit.notes;
        edge.capped = false;
        routed.set(`${A.name}.${ans}`, { pipe: true });
        routes.push({ id: `${A.name}.${ans}`, from: A.name, answer: ans, max: null, by: null, sends: [{ to: B.name, input: ins[0], map: null, within: null }], text: `${A.name} | ${B.name}`, status: edge.status, pipe: true });
      }
    }

    // gate edges, for cycles and pictures
    for (const S of steps.values()) {
      if (S.kind !== 'gate') continue;
      for (const m of S.members) edges.push({ from: m.step, answer: m.answer, to: S.name, input: null, status: 'ok', member: true, capped: false, max: null });
    }

    // a lone command: one step, no braces, no pipe. Its answers come back to the shell, like a program's output.
    const real = P.statements.filter((s) => s.kind !== 'args');
    const lone = real.length === 1 && real[0].kind === 'chain' && real[0].steps.length === 1 && !real[0].steps[0].block && !argsStmt ? real[0].steps[0] : null;

    // answers no route takes
    for (const S of steps.values()) {
      if (lone || typing) break;
      if (S.kind === 'step' && (!S.decl || gateOfStep.has(S.name))) continue;
      for (const a of mustRoute(S)) {
        if (routed.has(`${S.name}.${a}`)) continue;
        const prog = S.decl ? S.decl.name : 'the gate';
        const isTimeout = a === 'timeout';
        const block = S.ast.block;
        const lastRoute = block && block.routes.length ? block.routes[block.routes.length - 1] : null;
        const fix = block && block.close && lastRoute
          ? { from: lastRoute.to, to: lastRoute.to, text: `, ${a} -> stopped` }
          : block && block.close ? { from: block.close.from, to: block.close.from, text: `${a} -> stopped ` }
          : !block ? { from: S.ast.to, to: S.ast.to, text: ` { ${a} -> stopped }` } : undefined;
        say('answer-not-routed', 'error', S.nameTok,
          isTimeout
            ? `\`within ${withinOf.get(S.name)}\` on a route into ${S.name} adds a \`timeout\` answer, and nothing routes ${S.name}.timeout`
            : `nothing routes ${S.name}.${a}: when ${prog} answers \`${a}\`, the run has nowhere to go`,
          `add \`${a} -> stopped\` to ${S.name}'s braces, or route it to a step`, fix);
        S.nameTok.err = 'error';
      }
    }

    // loops: every loop needs a `max` on some route in it
    const order = [...steps.keys()];
    const loose = edges.filter((e) => e.to && steps.has(e.to) && steps.has(e.from) && !e.capped && e.status !== 'error');
    const adj = new Map(order.map((n) => [n, []]));
    for (const e of loose) adj.get(e.from).push(e);
    const reported = new Set();
    for (const startName of typing ? [] : order) {
      // find a loop through startName using only loose edges
      const path = [];
      const seen = new Set();
      const dfs = (n) => {
        for (const e of adj.get(n) || []) {
          if (e.to === startName) { path.push(e); return true; }
          if (seen.has(e.to) || order.indexOf(e.to) < order.indexOf(startName)) continue;
          seen.add(e.to);
          path.push(e);
          if (dfs(e.to)) return true;
          path.pop();
        }
        return false;
      };
      if (!dfs(startName)) continue;
      const names = [startName, ...path.map((e) => e.to)];
      const sig = [...new Set(names)].sort().join(',');
      if (reported.has(sig)) continue;
      reported.add(sig);
      const blame = [...path].reverse().find((e) => e.route) || path[path.length - 1];
      const r = blame.route;
      const at2 = r ? (r.by || r.answer) : null;
      say('cycle-without-cap', 'error', r ? { from: r.answer.from, to: r.to } : steps.get(startName).nameTok,
        `${names.join(' -> ')} is a loop, and no route in it has a \`max\`, so ${blame.from}.${blame.answer} could go round forever`,
        `put a \`max\` on one route in the loop, like \`${blame.answer} max 2 -> ${blame.to}${blame.input ? '.' + blame.input : ''}\``,
        at2 ? { from: at2.to, to: at2.to, text: ' max 2' } : undefined);
      for (const e of path) e.loop = true;
    }

    // roles: what the parse could not place is unknown, with the reason the parse gave
    for (const t of P.toks) {
      if (t.kind === 'nl') continue;
      if (!t.role) {
        const p = P.problems.find((x) => t.from >= x.from && t.from <= Math.max(x.to, x.from)) || P.problems.find((x) => x.from <= t.from);
        t.role = 'unknown';
        t.reason = t.kind === 'bad' ? `fabsh does not read \`${t.text}\`` : p ? p.message : 'fabsh does not read this here';
      }
    }
    for (const d of D) {
      for (const t of P.toks) {
        if (t.kind === 'nl' || t.kind === 'comment') continue;
        if (t.from >= d.from && t.to <= Math.max(d.to, d.from + 1) && !t.err) t.err = d.severity;
      }
    }

    const errors = D.filter((d) => d.severity === 'error');
    let flow = null;
    if (errors.length === 0 && real.length > 0) {
      const args = {};
      for (const [n, a] of argDecls) args[n] = { ty: a.ty, type: show(a.ty) };
      for (const [n, ty] of inferred) if (!args[n]) args[n] = { ty, type: show(ty) };
      const stepData = {};
      const gateData = {};
      for (const S of steps.values()) {
        if (S.kind === 'gate') {
          gateData[S.name] = { members: S.members.map((m) => ({ step: m.step, answer: m.answer })), answers: { met: S.answers.met, unmet: S.answers.unmet } };
          continue;
        }
        stepData[S.name] = { program: S.decl.name, version: S.decl.version, input: S.ast.input ? S.ast.input.text : null, args: S.args || {}, timeout: withinOf.get(S.name) || null };
      }
      // a step starts with the run when its program takes `started` and the line names no other input for it
      const start = Object.keys(stepData).filter((n) => { const S = steps.get(n); return S.decl.inputs.started && (!S.ast.input || S.ast.input.text === 'started'); });
      flow = {
        text, lone: !!lone, name: lone && lone.as ? lone.as.text : null,
        args, steps: stepData, gates: gateData, routes, key, start,
        ends: { done: ends.done.map((e) => ({ ty: e.ty, from: e.from })), stopped: ends.stopped.map((e) => ({ ty: e.ty, from: e.from })) },
      };
    }
    D.sort((a, b) => a.from - b.from || (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));
    const A = { reg: regVersion, text, P, diagnostics: D, steps, routed, edges, routes, key, flow, lone, argDecls, inferred, withinOf, answersOf, mustRoute, gateOfStep };
    cache.set(text, A);
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return A;
  };

  // ── 5. shell words: the prompt's own lines, read by the same tokens ───────────────────────────────────────
  // `jobs`, `programs`, `help`, `clear`, `stop t7`, `fg t7`, `save land`, `t7`, `t7.b`, `t7.b.fix --notes "x"`,
  // `t7.a yes`, `@scout why?`. Anything else is a flow line. A job name is looked up in env.jobs.

  const VERBS = {
    jobs: 'list the jobs',
    programs: 'list the programs and their types',
    help: 'say what fabsh reads',
    clear: 'clear the scrollback',
    stop: 'stop a job and every step it started: stop t7',
    fg: 'bring a job to the front: fg t7',
    save: 'save the last flow line as a script: save land',
  };

  const sendValue = (flags, inTy, D) => {
    const value = {};
    for (const f of flags) {
      const name = f.name.text.slice(2);
      const fd = inTy.k === 'record' ? inTy.fields[name] : null;
      if (!fd) {
        const names = inTy.k === 'record' ? Object.keys(inTy.fields) : [];
        const msg = `this input has no field \`${name}\`.${dym(name, names, (x) => '--' + x)}`;
        D.push({ code: 'unknown-field', severity: 'error', from: f.name.from, to: f.name.to, message: msg, hint: `its fields: ${list(names.map((x) => '--' + x))}` });
        f.name.role = 'unknown';
        f.name.reason = msg;
        continue;
      }
      f.name.info = `--${name}: ${show(fd.ty)}`;
      if (!f.value) continue;
      const raw = literalValue(f.value);
      const one = fd.ty.k === 'number' || (fd.ty.k === 'list' && fd.ty.of.k === 'number') ? Number(raw) : String(raw);
      if (fd.ty.k === 'list') value[name] = [...(value[name] || []), one];
      else value[name] = one;
    }
    return value;
  };

  const command = (text, env) => {
    env = env || {};
    const jobs = env.jobs || {};
    const toks = tokenize(text).filter((t) => t.kind !== 'comment');
    const D = [];
    const out = (kind, more) => ({ kind, toks, diagnostics: D, ...(more || {}) });
    if (toks.length === 0) return out('empty');
    if (toks.some((t) => t.kind === 'nl')) return out('flow');
    const first = toks[0];
    if (first.kind === 'handle') {
      first.role = 'agent';
      for (const t of toks.slice(1)) t.role = 'text';
      const agents = env.agents || [];
      if (agents.length && !agents.includes(first.text)) {
        const msg = `there is no agent named \`${first.text}\`.${dym(first.text, agents)}`;
        D.push({ code: 'unknown-agent', severity: 'error', from: first.from, to: first.to, message: msg, hint: `summoned here: ${list(agents)}` });
        first.role = 'unknown';
        first.reason = msg;
      }
      return out('message', { agent: first.text, words: text.slice(first.to).trim() });
    }
    if (first.kind !== 'word') return out('flow');
    const rest = toks.slice(1);
    if (first.text in VERBS && !(first.text === 'save' && rest.length === 0 && REG.has('save'))) {
      first.role = 'verb';
      first.info = VERBS[first.text];
      const verb = first.text;
      if (verb === 'stop' || verb === 'fg') {
        const j = rest[0];
        if (!j) {
          if (verb === 'stop') D.push({ code: 'missing-job', severity: 'error', from: first.to, to: first.to, message: 'stop which job?', hint: `the jobs: ${list(Object.keys(jobs))}` });
          return out(verb, { job: null });
        }
        if (!jobs[j.text]) {
          const msg = `there is no job \`${j.text}\`.${dym(j.text, Object.keys(jobs))}`;
          D.push({ code: 'unknown-job', severity: 'error', from: j.from, to: j.to, message: msg, hint: `the jobs: ${list(Object.keys(jobs))}` });
          j.role = 'unknown';
          j.reason = msg;
        } else j.role = 'job';
        for (const t of rest.slice(1)) { t.role = 'unknown'; t.reason = `${verb} takes one job`; }
        return out(verb, { job: j.text });
      }
      if (verb === 'save') {
        const n = rest[0];
        if (!n) { D.push({ code: 'missing-name', severity: 'error', from: first.to, to: first.to, message: 'save it as what? like `save land`' }); return out('save', { name: null }); }
        if (n.kind !== 'word') { n.role = 'unknown'; n.reason = 'a script name is a plain word'; return out('save', { name: null }); }
        n.role = 'program';
        const taken = REG.get(n.text);
        if (taken && !taken.script) {
          const msg = `\`${n.text}\` is already a program by ${taken.by}; pick another name`;
          D.push({ code: 'name-taken', severity: 'error', from: n.from, to: n.to, message: msg });
          n.role = 'unknown';
          n.reason = msg;
        } else n.info = taken ? `replaces your script ${n.text}` : 'a new script name';
        return out('save', { name: n.text });
      }
      for (const t of rest) { t.role = 'unknown'; t.reason = `${verb} takes nothing after it`; }
      return out(verb);
    }
    if (!jobs[first.text]) return out('flow');
    // a job: t7, t7.b, t7.b.fix --notes "x", t7.a yes
    const run = jobs[first.text];
    first.role = 'job';
    first.info = `job ${first.text}`;
    const parts = [first];
    let k = 1;
    while (toks[k] && toks[k].text === '.' && toks[k + 1] && toks[k + 1].kind === 'word') {
      toks[k].role = 'punct';
      parts.push(toks[k + 1]);
      k += 2;
    }
    if (toks[k] && toks[k].text === '.') { toks[k].role = 'punct'; k++; }
    const tail = toks.slice(k);
    if (parts.length === 1) {
      for (const t of tail) { t.role = 'unknown'; t.reason = `\`${first.text}\` alone shows its status; to send, write ${first.text}.step.input`; }
      return out('status', { job: first.text });
    }
    const stepTok = parts[1];
    const S = run.flow.steps[stepTok.text];
    if (!S) {
      const names = Object.keys(run.flow.steps);
      const msg = `${first.text} has no step \`${stepTok.text}\`.${dym(stepTok.text, names)}`;
      D.push({ code: 'unknown-step', severity: 'error', from: stepTok.from, to: stepTok.to, message: msg, hint: `its steps: ${list(names)}` });
      stepTok.role = 'unknown';
      stepTok.reason = msg;
      return out('send', { job: first.text, step: stepTok.text });
    }
    stepTok.role = 'step';
    const decl = run.decls[S.program];
    stepTok.info = `step ${stepTok.text}, runs ${decl.name}`;
    if (parts.length === 2) {
      if (decl.inputs.reply && tail.length) {
        const a = tail[0];
        a.role = 'value';
        if (!['yes', 'no'].includes(a.text)) {
          const msg = `${stepTok.text} takes \`yes\` or \`no\`.${dym(a.text, ['yes', 'no'])}`;
          D.push({ code: 'reply-does-not-fit', severity: 'error', from: a.from, to: a.to, message: msg });
          a.role = 'unknown';
          a.reason = msg;
        }
        for (const t of tail.slice(1)) { t.role = 'unknown'; t.reason = 'a reply is one word, yes or no'; }
        return out('reply', { job: first.text, step: stepTok.text, answer: a.text });
      }
      if (tail.length) {
        for (const t of tail) { t.role = 'unknown'; t.reason = `to send, name the input: ${first.text}.${stepTok.text}.${routableInputs(decl)[0] || 'input'}`; }
        D.push({ code: 'missing-input', severity: 'error', from: tail[0].from, to: tail[tail.length - 1].to, message: `send to which input of ${stepTok.text}? ${decl.inputs.reply ? 'to answer it, write yes or no' : `its inputs: ${list(routableInputs(decl))}`}` });
      }
      return out('status', { job: first.text, step: stepTok.text });
    }
    const inTok = parts[2];
    const inp = decl.inputs[inTok.text];
    if (!inp) {
      const names = routableInputs(decl);
      const msg = `${stepTok.text} (${decl.name}) has no input \`${inTok.text}\`.${dym(inTok.text, Object.keys(decl.inputs))}`;
      D.push({ code: 'unknown-input', severity: 'error', from: inTok.from, to: inTok.to, message: msg, hint: `its inputs: ${list(names)}` });
      inTok.role = 'unknown';
      inTok.reason = msg;
      return out('send', { job: first.text, step: stepTok.text, input: inTok.text });
    }
    inTok.role = 'input';
    inTok.info = `${inTok.text}: ${show(inp.ty)}`;
    if (inp.sentBy) {
      const msg = inp.sentBy === 'asked-person' ? `a reply comes from the asked person; write \`${first.text}.${stepTok.text} yes\`` : `fabsh sends ${inTok.text} itself; nobody sends it by hand`;
      D.push({ code: 'reply-not-routable', severity: 'error', from: inTok.from, to: inTok.to, message: msg });
      inTok.err = 'error';
    }
    // flags
    const flags = [];
    for (let j = 0; j < tail.length; j++) {
      const t = tail[j];
      if (t.kind === 'flag') {
        t.role = 'flag';
        const v = tail[j + 1] && tail[j + 1].kind !== 'flag' ? tail[++j] : null;
        if (v) v.role = 'value';
        flags.push({ name: t, value: v });
      } else { t.role = 'unknown'; t.reason = 'a value comes after a `--field`'; }
    }
    const value = sendValue(flags, inp.ty, D);
    if (inp.ty.k === 'record') {
      for (const [n, f] of Object.entries(inp.ty.fields)) {
        if (f.optional || n in value) continue;
        const cur = f.ty.brand && run.current ? run.current(f.ty.brand) : undefined;
        if (cur !== undefined) D.push({ code: 'filled-from-round', severity: 'note', from: inTok.from, to: inTok.to, message: `${n} left out: fabsh fills it with the current ${f.ty.brand}, ${cur}` });
        else D.push({ code: 'missing-field', severity: 'error', from: inTok.from, to: inTok.to, message: `${stepTok.text}.${inTok.text} needs --${n} (${show(f.ty)})` });
      }
    }
    return out('send', { job: first.text, step: stepTok.text, input: inTok.text, value });
  };

  // ── 6. roles, check, complete, preview ────────────────────────────────────────────────────────────────────

  const ROLE_OF_KIND = { arrow: 'op' };
  const spansOf = (toks) => toks.filter((t) => t.kind !== 'nl').map((t) => {
    const s = { from: t.from, to: t.to, text: t.text, role: t.role || ROLE_OF_KIND[t.kind] || 'unknown' };
    if (t.reason) s.reason = t.reason;
    if (t.info) s.info = t.info;
    if (t.err) s.err = t.err;
    return s;
  });

  const roles = (text, env) => {
    const c = command(text, env);
    if (c.kind !== 'flow' && c.kind !== 'empty') {
      for (const d of c.diagnostics) for (const t of c.toks) if (t.from >= d.from && t.to <= Math.max(d.to, d.from + 1) && !t.err && d.severity !== 'note') t.err = d.severity;
      return spansOf(c.toks);
    }
    return spansOf(analyze(text).P.toks);
  };

  const check = (text, env) => {
    const c = command(text, env);
    if (c.kind === 'empty') return { ok: false, kind: 'empty', diagnostics: [] };
    if (c.kind !== 'flow') {
      const { toks, diagnostics, ...rest } = c;
      return { ok: !diagnostics.some((d) => d.severity === 'error'), diagnostics, command: rest, kind: c.kind };
    }
    const A = analyze(text);
    return { ok: !!A.flow, kind: 'flow', diagnostics: A.diagnostics, flow: A.flow };
  };

  const needsMore = (text) => {
    const P = parse(text);
    if (P.problems.some((p) => p.open)) return true;
    const sig = P.toks.filter((t) => t.kind !== 'nl' && t.kind !== 'comment');
    const last = sig[sig.length - 1];
    return !!last && ['|', '->', '&', ',', '('].includes(last.text);
  };

  // completion items: { label, insert, kind, detail, note, fit, hint? }
  const programItems = (prefix) => {
    const out = [];
    for (const d of REG.values()) {
      out.push({ label: d.name, insert: d.name, kind: 'program', detail: Object.keys(d.args).map((a) => `--${a} ${show(d.args[a].ty)}`).join(' ') || 'no flags', note: `${d.script ? 'your script' : `by ${d.by}`}; answers ${d.answers.join(', ')}` });
      if (prefix.includes('.')) for (const n of routableInputs(d)) out.push({ label: `${d.name}.${n}`, insert: `${d.name}.${n}`, kind: 'input', detail: show(d.inputs[n].ty), note: `start ${d.name} on its ${n} input` });
    }
    return out;
  };

  const rankTargets = (A, from, answer) => {
    const S = A.steps.get(from);
    if (!S) return [];
    const aTy = A.answersOf(S)[answer];
    if (!aTy) return [];
    const out = [];
    for (const T of A.steps.values()) {
      if (T.kind !== 'step' || !T.decl) continue;
      for (const n of routableInputs(T.decl)) {
        const iTy = T.decl.inputs[n].ty;
        const label = `${T.name}.${n}`;
        const f = fits(aTy, iTy, { value: `${from}.${answer}`, input: label });
        if (f.errors.length === 0) {
          const notes = [...f.warnings.map((w) => w.says), ...f.notes];
          out.push({ label, insert: label, kind: 'input', detail: show(iTy), fit: f.warnings.length ? 'warn' : 'fits', rank: f.warnings.length ? 1 : 0, note: f.warnings.length ? `fits, with a warning: ${notes.join('; ')}` : notes.length ? `fits; ${notes.join('; ')}` : 'fits as it is' });
          continue;
        }
        const sug = suggestMapping(aTy, iTy);
        if (sug && !sug.open) {
          const mapped = {};
          for (const [k, p] of Object.entries(sug.fields)) mapped[k] = p;
          const used = new Set(Object.values(sug.fields).map((x) => x.replace(/^\[|\]$/g, '').split(/[.[]/)[0])).size;
          out.push({ label, insert: `${label} ${sug.text}`, kind: 'input', detail: show(iTy), fit: 'map', rank: 2 - used / 100, note: `fits with a map: ${sug.text}; uses ${used} of ${Object.keys(aTy.fields || {}).length} fields of the answer` });
        }
      }
    }
    out.sort((a, b) => a.rank - b.rank);
    out.push({ label: 'done', insert: 'done', kind: 'keyword', detail: 'end', note: 'ends the run: done', rank: 3 });
    out.push({ label: 'stopped', insert: 'stopped', kind: 'keyword', detail: 'end', note: 'ends the run: stopped', rank: 3 });
    return out;
  };

  const itemsFor = (slot, ctx, A, env, prefix) => {
    const out = [];
    switch (slot) {
      case 'statement':
      case 'program': {
        out.push(...programItems(prefix));
        if (slot === 'statement') {
          out.push({ label: 'args', insert: 'args --', kind: 'keyword', detail: 'args --name type', note: 'declare what this script takes' });
          out.push({ label: 'all of', insert: 'all of (', kind: 'keyword', detail: 'all of (a.x, b.y) as g { met -> ..., unmet -> ... }', note: 'a gate: waits for every listed answer' });
        }
        break;
      }
      case 'input': {
        const d = REG.get(ctx.program);
        if (d) for (const n of routableInputs(d)) out.push({ label: n, insert: n, kind: 'input', detail: show(d.inputs[n].ty) });
        break;
      }
      case 'flag': {
        const d = REG.get(ctx.program);
        if (!d) break;
        const given = new Set((ctx.step ? ctx.step.flags : []).map((f) => f.name.text.slice(2)));
        for (const [n, a] of Object.entries(d.args)) if (!given.has(n)) out.push({ label: `--${n}`, insert: `--${n} `, kind: 'flag', detail: show(a.ty), note: a.optional ? 'may be left out' : 'needed' });
        break;
      }
      case 'as': out.push({ label: 'as', insert: 'as ', kind: 'keyword', detail: 'as name', note: 'name this step, so routes can reach it' }); break;
      case 'block': out.push({ label: '{', insert: '{ ', kind: 'punct', detail: '{ answer -> step.input }', note: 'route its answers' }); break;
      case 'pipe': out.push({ label: '|', insert: '| ', kind: 'op', detail: 'a | b', note: "send its one open answer to the next program's one input" }); break;
      case 'flag-value': {
        const d = REG.get(ctx.program);
        const a = d && d.args[ctx.flag];
        if (!a) break;
        for (const [n, x] of A.argDecls) {
          const f = fits(x.ty, a.ty);
          if (f.errors.length === 0) out.push({ label: `$${n}`, insert: `$${n}`, kind: 'value', detail: show(x.ty), fit: f.warnings.length ? 'warn' : 'fits', note: f.warnings.length ? f.warnings[0].says : 'fits' });
        }
        if (a.ty.brand === 'person') for (const p of env.people || ['@owner', '@scout']) out.push({ label: p, insert: p, kind: 'value', detail: 'person', fit: 'fits', note: 'fits' });
        if (!out.length) return { hint: `${ctx.flag} takes ${show(a.ty)}${a.ty.k === 'number' ? ', like 7' : ''}` };
        break;
      }
      case 'new-name': return { hint: 'a new name for this step; there is nothing to complete' };
      case 'answer': {
        const S = A.steps.get(ctx.step);
        if (!S) break;
        const answers = A.answersOf(S);
        const must = A.mustRoute(S);
        for (const a of must) {
          if (A.routed.has(`${S.name}.${a}`)) continue;
          out.push({ label: a, insert: `${a} -> `, kind: 'answer', detail: show(answers[a]), note: a === 'timeout' ? 'comes when the `within` time runs out' : 'not routed yet' });
        }
        if (!out.length && must.length) return { hint: `every answer of ${S.name} already has a route` };
        break;
      }
      case 'route-mod':
        out.push({ label: '->', insert: '-> ', kind: 'op', detail: 'answer -> step.input', note: 'send it' });
        out.push({ label: 'max', insert: 'max ', kind: 'keyword', detail: 'max N', note: 'at most N times; a loop needs one' });
        out.push({ label: 'by', insert: 'by ', kind: 'keyword', detail: 'by field', note: 'key rounds by this field; older answers are late' });
        break;
      case 'target': out.push(...rankTargets(A, ctx.step, ctx.answer)); break;
      case 'target-input': {
        const all = rankTargets(A, ctx.from, ctx.answer).filter((x) => x.label.startsWith(ctx.step + '.'));
        for (const x of all) out.push({ ...x, label: x.label.slice(ctx.step.length + 1), insert: x.insert.slice(ctx.step.length + 1) });
        break;
      }
      case 'map-field': {
        const T = ctx.target && ctx.target.step ? A.steps.get(ctx.target.step.text) : null;
        const inp = T && T.decl && ctx.target.input ? T.decl.inputs[ctx.target.input.text] : null;
        if (!inp || inp.ty.k !== 'record') break;
        const S = A.steps.get(ctx.owner);
        const aTy = S ? A.answersOf(S)[ctx.answer] : null;
        const sug = aTy ? suggestMapping(aTy, inp.ty) : null;
        const given = new Set(ctx.map ? ctx.map.fields.map((f) => f.name.text) : []);
        for (const [n, f] of Object.entries(inp.ty.fields)) {
          if (given.has(n)) continue;
          const pick = sug && sug.fields[n];
          out.push({ label: n, insert: pick && pick !== n ? `${n}: ${pick}` : n, kind: 'field', detail: show(f.ty), note: pick ? `from ${pick}` : 'pick a field of the answer' });
        }
        break;
      }
      case 'map-value': {
        const T = ctx.target && ctx.target.step ? A.steps.get(ctx.target.step.text) : null;
        const inp = T && T.decl && ctx.target.input ? T.decl.inputs[ctx.target.input.text] : null;
        const want = inp && inp.ty.k === 'record' && inp.ty.fields[ctx.field] ? inp.ty.fields[ctx.field].ty : null;
        const S = A.steps.get(ctx.owner);
        const aTy = S ? A.answersOf(S)[ctx.answer] : null;
        if (!want || !aTy) break;
        for (const c of pathsIn(aTy, '', 0)) {
          const f = fits(c.ty, want);
          if (f.errors.length === 0 && !(want.k === 'list' && c.ty.k !== 'list')) out.push({ label: c.text, insert: c.text, kind: 'field', detail: show(c.ty), fit: f.warnings.length ? 'warn' : 'fits', note: f.warnings.length ? f.warnings[0].says : 'fits', rank: f.warnings.length ? 1 : 0 });
          if (want.k === 'list' && c.ty.k !== 'list' && clean(c.ty, want.of)) out.push({ label: `[${c.text}]`, insert: `[${c.text}]`, kind: 'field', detail: `list of ${show(c.ty)}`, fit: spotless(c.ty, want.of) ? 'fits' : 'warn', note: 'one value, as a list of one', rank: spotless(c.ty, want.of) ? 0 : 1 });
        }
        for (const [n, x] of A.argDecls) if (clean(x.ty, want)) out.push({ label: `$${n}`, insert: `$${n}`, kind: 'value', detail: show(x.ty), fit: 'fits', note: 'a script arg', rank: 2 });
        out.sort((a, b) => (a.rank || 0) - (b.rank || 0));
        break;
      }
      case 'key-field': {
        const S = A.steps.get(ctx.step);
        const aTy = S ? A.answersOf(S)[ctx.answer] : null;
        if (aTy && aTy.k === 'record') for (const [n, f] of Object.entries(aTy.fields)) out.push({ label: n, insert: n + ' ', kind: 'field', detail: show(f.ty), note: f.ty.brand ? `a ${f.ty.brand}: other steps' answers are matched by it` : 'no brand: other steps cannot be matched to it' });
        break;
      }
      case 'type': for (const [n, t] of Object.entries(TYPE_WORDS)) out.push({ label: n, insert: n, kind: 'type', detail: show(t) }); break;
      case 'arg-flag': return { hint: 'a new arg: `--name` then its type' };
      case 'member': for (const S of A.steps.values()) if (S.kind === 'step' && S.decl) out.push({ label: S.name, insert: S.name + '.', kind: 'step', detail: S.decl.name }); break;
      case 'member-answer': {
        const S = A.steps.get(ctx.step);
        if (S && S.decl) for (const a of S.decl.answers) out.push({ label: a, insert: a, kind: 'answer', detail: show(S.decl.cases[a]) });
        break;
      }
    }
    return { items: out };
  };

  const complete = (text, cursor, env) => {
    env = env || {};
    if (cursor == null) cursor = text.length;
    const before = text.slice(0, cursor);
    const prefix = /[A-Za-z0-9_.$@-]*$/.exec(before)[0];
    const from = cursor - prefix.length;
    const atStart = before.slice(0, from).trim() === '';
    const jobs = env.jobs || {};
    const result = (slot, items, hint) => {
      const seen = new Set();
      const kept = items.filter((x) => (x.label.startsWith(prefix) || x.insert.startsWith(prefix)) && !seen.has(x.label) && seen.add(x.label));
      return { from, to: cursor, prefix, slot, items: kept, hint: hint || (kept.length ? null : items.length ? `nothing here starts with \`${prefix}\`` : null) };
    };
    // the prompt's own words
    if (!text.includes('\n')) {
      const toks = tokenize(before).filter((t) => t.kind !== 'comment');
      const first = toks[0];
      if (atStart) {
        const items = [];
        for (const [v, what] of Object.entries(VERBS)) items.push({ label: v, insert: v + ' ', kind: 'verb', detail: what });
        for (const j of Object.keys(jobs)) items.push({ label: j, insert: j, kind: 'job', detail: jobs[j].status, note: 'its status; add .step.input to send' });
        if (prefix.includes('.') && jobs[prefix.split('.')[0]]) return jobDotted(prefix, jobs, result);
        const A = analyze('');
        const flowItems = itemsFor('statement', {}, A, env, prefix).items || [];
        for (const a of env.agents || []) items.push({ label: a, insert: a + ' ', kind: 'agent', detail: 'an agent', note: 'the rest of the line goes to it as typed' });
        return result('start', [...flowItems.filter((x) => x.kind !== 'keyword'), ...items, ...flowItems.filter((x) => x.kind === 'keyword')]);
      }
      if (first && first.kind === 'word' && (first.text === 'stop' || first.text === 'fg')) {
        return result('job', Object.keys(jobs).map((j) => ({ label: j, insert: j, kind: 'job', detail: jobs[j].status })));
      }
      if (first && first.kind === 'word' && first.text === 'save') return result('new-name', [], 'a new script name, like `land`');
      if (first && first.kind === 'word' && jobs[first.text]) {
        const c = command(text, env);
        const run = jobs[first.text];
        if (c.kind === 'reply') return result('reply', ['yes', 'no'].map((a) => ({ label: a, insert: a, kind: 'value', detail: `answer as ${env.me || '@owner'}` })));
        if (c.kind === 'status' && c.step && run.decls[run.flow.steps[c.step].program].inputs.reply) {
          return result('reply', ['yes', 'no'].map((a) => ({ label: a, insert: a, kind: 'value', detail: `answer as ${env.me || '@owner'}` })));
        }
        if (c.kind === 'send' && c.input) {
          const S = run.flow.steps[c.step];
          const decl = S && run.decls[S.program];
          const inp = decl && decl.inputs[c.input];
          if (inp && inp.ty.k === 'record') {
            const given = new Set(Object.keys(c.value || {}));
            const items = [];
            for (const [n, f] of Object.entries(inp.ty.fields)) {
              if (given.has(n)) continue;
              const cur = f.ty.brand && run.current ? run.current(f.ty.brand) : undefined;
              items.push({ label: `--${n}`, insert: `--${n} `, kind: 'flag', detail: show(f.ty), note: cur !== undefined ? `left out, it is the current ${f.ty.brand}: ${cur}` : f.optional ? 'may be left out' : 'needed' });
            }
            return result('send-field', items);
          }
        }
        return result('none', []);
      }
    }
    // a flow line: what the parse wanted where the cursor's word begins
    const P = parse(text.slice(0, from));
    const A = analyze(text);
    const items = [];
    let hint = null;
    const slots = [];
    for (const o of P.offers) {
      for (const s of o.slots) {
        slots.push(s);
        const r = itemsFor(s, o.ctx, A, env, prefix);
        if (r.items) items.push(...r.items);
        if (r.hint && !hint) hint = r.hint;
      }
    }
    // the first offer is the slot the cursor is in; keep its items first
    return result(slots[0] || 'none', items, hint);
  };

  const jobDotted = (prefix, jobs, result) => {
    const parts = prefix.split('.');
    const run = jobs[parts[0]];
    if (parts.length === 2) {
      return result('job-step', Object.entries(run.flow.steps).map(([n, s]) => ({ label: `${parts[0]}.${n}`, insert: `${parts[0]}.${n}`, kind: 'step', detail: s.program, note: run.stepStatus ? run.stepStatus(n) : '' })));
    }
    const S = run.flow.steps[parts[1]];
    if (!S) return result('job-step', []);
    const decl = run.decls[S.program];
    return result('job-input', routableInputs(decl).map((n) => ({ label: `${parts[0]}.${parts[1]}.${n}`, insert: `${parts[0]}.${parts[1]}.${n} `, kind: 'input', detail: show(decl.inputs[n].ty), note: 'send by hand' })));
  };

  /** A picture of a line as you type it: steps, gates, ends and routes, each route ok, warn or error. */
  const preview = (text) => {
    const A = analyze(text);
    const nodes = [];
    for (const S of A.steps.values()) {
      if (S.kind === 'gate') {
        nodes.push({ id: S.name, kind: 'gate', label: S.name, members: S.members.map((m) => `${m.step}.${m.answer}`), known: true, answers: ['met', 'unmet'], open: A.mustRoute(S).filter((a) => !A.routed.has(`${S.name}.${a}`)) });
        continue;
      }
      const s = S.ast;
      nodes.push({
        id: S.name, kind: 'step', label: S.name, program: s.program.text, known: !!S.decl, input: s.input ? s.input.text : null,
        args: Object.fromEntries(s.flags.filter((f) => f.value).map((f) => [f.name.text.slice(2), f.value.text])),
        answers: S.decl ? S.decl.answers : [], progress: S.decl ? S.decl.progress : [],
        open: A.lone ? [] : A.mustRoute(S).filter((a) => !A.routed.has(`${S.name}.${a}`) && !A.gateOfStep.has(S.name)),
        timeout: A.withinOf.get(S.name) || null, member: A.gateOfStep.get(S.name) || null,
      });
    }
    const edges = A.edges.map((e) => ({ from: e.from, answer: e.answer, to: e.to, input: e.input, kind: e.member ? 'member' : e.pipe ? 'pipe' : e.kind === 'end' ? 'end' : 'route', max: e.max, within: e.within || null, by: e.by || null, map: e.map || null, status: e.status, loop: !!e.loop, notes: e.notes || [] }));
    for (const e of edges) if (e.kind === 'end' && !nodes.some((n) => n.id === e.to)) nodes.push({ id: e.to, kind: 'end', label: e.to, known: true });
    return { nodes, edges, key: A.key, diagnostics: A.diagnostics };
  };

  // ── 7. run: a step clock over fake programs ───────────────────────────────────────────────────────────────

  const mulberry32 = (a) => () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  /** A value as a person reads it: `{ head: 3f9a2c1, notes: ["rename x"] }`. */
  const fmt = (v) => {
    if (v === undefined) return '';
    if (v === null) return 'null';
    if (Array.isArray(v)) return `[${v.map(fmt).join(', ')}]`;
    if (typeof v === 'object') {
      const ks = Object.keys(v);
      return ks.length ? `{ ${ks.map((k) => `${k}: ${fmt(v[k])}`).join(', ')} }` : '{}';
    }
    if (typeof v === 'string') return /^[0-9a-f]{7}$/.test(v) || /^@/.test(v) || /^\d+[smhd]$/.test(v) ? v : JSON.stringify(v);
    return String(v);
  };

  const evalExpr = (e, value, args) => {
    if (e.path) {
      let cur = [value];
      let listy = false;
      for (const p of e.path) {
        if (p === '[]') { cur = cur.flatMap((x) => (Array.isArray(x) ? x : [])); listy = true; }
        else cur = cur.map((x) => (x == null ? undefined : x[p]));
      }
      return listy ? cur : cur[0];
    }
    if (e.arg !== undefined) return args[e.arg];
    if (e.text !== undefined) return e.text;
    if (e.number !== undefined) return e.number;
    if (e.list) return e.list.map((x) => evalExpr(x, value, args));
    if (e.record) return evalMap(e.record, value, args);
    return undefined;
  };
  const evalMap = (m, value, args) => Object.fromEntries(Object.entries(m).map(([k, e]) => [k, evalExpr(e, value, args)]));

  const typeOfData = (e, aTy, args) => {
    if (e.path) {
      let cur = aTy;
      let each = 0;
      for (const p of e.path) {
        if (p === '[]') { if (cur.k !== 'list') return null; cur = cur.of; each++; continue; }
        if (cur.k !== 'record' || !cur.fields[p]) return null;
        cur = cur.fields[p].ty;
      }
      for (let n = 0; n < each; n++) cur = { k: 'list', of: cur };
      return cur;
    }
    if (e.arg !== undefined) return args[e.arg] ? args[e.arg].ty : { k: 'any' };
    if (e.text !== undefined) return { k: 'string', values: [e.text] };
    if (e.number !== undefined) return { k: 'number', integer: Number.isInteger(e.number) };
    if (e.list) { const t = typeOfData(e.list[0], aTy, args); return t ? { k: 'list', of: t } : null; }
    if (e.record) return typeOfMapData(e.record, aTy, args);
    return null;
  };
  const typeOfMapData = (m, aTy, args) => {
    const fields = {};
    for (const [k, e] of Object.entries(m)) {
      const t = typeOfData(e, aTy, args);
      if (!t) return null;
      fields[k] = { ty: t, optional: false };
    }
    return { k: 'record', fields };
  };

  /** Keeps only what the input takes, and wraps one value as a list of one: what the receiver gets. */
  const projectTo = (v, ty) => {
    if (!ty || ty.k === 'any') return v;
    if (ty.k === 'list') return Array.isArray(v) ? v.map((x) => projectTo(x, ty.of)) : [projectTo(v, ty.of)];
    if (ty.k === 'record') {
      const o = {};
      if (v && typeof v === 'object') for (const n of Object.keys(ty.fields)) if (n in v) o[n] = projectTo(v[n], ty.fields[n].ty);
      return o;
    }
    return v;
  };

  const typeOfValue = (v, brands) => {
    if (Array.isArray(v)) return { k: 'list', of: v.length ? typeOfValue(v[0]) : { k: 'any' } };
    if (v && typeof v === 'object') {
      const fields = {};
      for (const [k, x] of Object.entries(v)) fields[k] = { ty: brands && brands[k] ? { k: 'string', brand: brands[k] } : typeOfValue(x), optional: false };
      return { k: 'record', fields };
    }
    if (typeof v === 'number') return { k: 'number', integer: Number.isInteger(v) };
    if (typeof v === 'boolean') return { k: 'boolean' };
    return { k: 'string' };
  };

  const findBrand = (ty, value, brand) => {
    if (!ty || ty.k !== 'record' || !value) return undefined;
    for (const [n, f] of Object.entries(ty.fields)) if (f.ty.brand === brand && value[n] !== undefined) return value[n];
    return undefined;
  };

  const ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
  const NOTES = [['name the flag --ticket, not --id'], ['split parse() in two', 'add a test for the empty line'], ['the README still says next/']];

  // Fake programs: each input becomes a plan of outputs, each `wait` ticks after the one before.
  const FAKES = {
    build(run, st, msg) {
      return [
        { wait: 0, case: 'writing', value: {} },
        {
          wait: 2,
          make: () => {
            if (msg.input === 'fix' && st.handled >= 4 && run.rng() < 0.5) return { case: 'stuck', value: { reason: 'the same test fails after three fixes' } };
            const out = { case: 'pushed', value: { head: run.hex() } };
            if (st.flags.double) { st.flags.double = false; run.outside.push({ at: run.t + 1, step: st.name, case: 'pushed', value: { ...out.value }, note: 'the same push again' }); }
            if (st.flags.lateAfterPush) {
              const l = st.flags.lateAfterPush;
              st.flags.lateAfterPush = null;
              run.outside.push({ at: run.t + 1, step: l.reviewer, case: 'approved', value: { head: l.head }, note: `an approval for the older head ${l.head}`, late: true, newer: out.value.head });
            }
            return out;
          },
        },
      ];
    },
    review(run, st, msg) {
      return [
        { wait: 0, case: 'reviewing', value: {} },
        {
          wait: 2,
          make: () => {
            const p = [0.7, 0.35, 0.15][Math.min(st.handled - 1, 2)];
            const head = msg.value.head;
            return run.rng() < p ? { case: 'changes', value: { head, notes: NOTES[Math.floor(run.rng() * NOTES.length)] } } : { case: 'approved', value: { head } };
          },
        },
      ];
    },
    ci(run, st, msg) {
      const head = msg.value.head;
      return [
        { wait: 0, case: 'running', value: {} },
        {
          wait: run.rng() < 0.5 ? 2 : 3,
          make: () => {
            if (st.flags.rerun) {
              st.flags.rerun = false;
              run.outside.push({ at: run.t + 1, step: st.name, case: 'running', value: {}, note: 'a rerun' });
              run.outside.push({ at: run.t + 3, step: st.name, case: 'red', value: run.redValue(head, 1), note: 'the rerun' });
              return { case: 'green', value: { sha: head } };
            }
            const p = [0.6, 0.3, 0.1][Math.min(st.handled - 1, 2)];
            if (run.rng() < p) return { case: 'red', value: run.redValue(head, 1 + Math.floor(run.rng() * 3)) };
            return { case: 'green', value: { sha: head } };
          },
        },
      ];
    },
    ask(run, st, msg) {
      st.question = msg.value.text;
      return [{ wait: 0, case: 'waiting', value: {} }];
    },
    merge(run, st, msg) {
      return [{ wait: 1, make: () => ({ case: 'merged', value: { head: msg.value.head } }) }];
    },
  };

  class Run {
    constructor(flow, args, opts) {
      opts = opts || {};
      this.flow = flow;
      this.name = opts.name || 'run';
      this.args = args || {};
      this.seed = opts.seed == null ? 42 : opts.seed;
      this.rng = mulberry32(this.seed);
      this.t = 0;
      this.seq = 0;
      this.sendSeq = 0;
      this.status = 'running';
      this.end = null;
      this.trace = [];
      this.listeners = [];
      this.pending = [];
      this.outside = [];
      this.held = {};
      this.decls = {};
      this.caps = {};
      this.steps = {};
      this.gates = {};
      this.round = { n: 0, value: null, seen: [] };
      this.lastAnswer = {};
      this.latest = {};
      for (const r of flow.routes) if (r.max != null) this.caps[r.id] = { route: r.text, max: r.max, used: 0 };
      for (const [name, s] of Object.entries(flow.steps)) {
        const decl = REG.get(s.program);
        this.decls[s.program] = decl;
        const a = {};
        for (const [k, x] of Object.entries(s.args)) a[k] = 'arg' in x ? this.args[x.arg] : x.value;
        this.steps[name] = { name, program: s.program, args: a, status: 'idle', case: null, value: null, inbox: [], work: null, handled: 0, owed: 0, journal: 0, flags: {}, child: null, childState: null, childSeen: 0, question: null };
      }
      for (const [name, g] of Object.entries(flow.gates || {})) this.gates[name] = { name, members: g.members, types: g.answers, got: {}, decided: false };
      this.log({ kind: 'start', says: `${this.name} started${Object.keys(this.args).length ? ' with ' + fmt(this.args) : ''}` });
      for (const n of flow.start) {
        if (this.decls[flow.steps[n].program].inputs.started) this.pending.push({ id: ++this.sendSeq, from: 'fabsh', to: n, input: 'started', value: {}, at: 1 });
      }
    }

    hex() { let s = ''; for (let k = 0; k < 7; k++) s += '0123456789abcdef'[Math.floor(this.rng() * 16)]; return s; }
    redValue(sha, failed) {
      const log = `ci run ${4800 + Math.floor(this.rng() * 199)}: ${failed} ${failed === 1 ? 'test' : 'tests'} failed in flow.test.ts`;
      return this.decls.ci && this.decls.ci.version === '2.0.0' ? { sha, failed: String(failed), log, duration: '4m' } : { sha, failed, log };
    }
    current(brand) { return this.flow.key && this.flow.key.brand === brand && this.round.value != null ? this.round.value : this.latest[brand]; }
    stepStatus(n) { const s = this.steps[n]; return s ? `${s.status}${s.case ? ', ' + s.case : ''}` : ''; }
    gateOf(name) { return Object.values(this.gates).find((g) => g.members.some((m) => m.step === name)); }
    quiet() { return this.status !== 'running' && this.outside.length === 0; }

    describe(ev) {
      const v = ev.value && Object.keys(ev.value).length ? ' ' + fmt(ev.value) : '';
      switch (ev.kind) {
        case 'progress': return `${ev.step} is ${ev.case}${ev.note ? ` (${ev.note})` : ''}`;
        case 'answer': {
          const head = `${ev.step} answered ${ev.case}${v}${ev.note ? ` (${ev.note})` : ''}`;
          if (ev.mark === 'routed') return `${head}; sent to ${ev.to.join(' and ')}${ev.cap ? `, ${ev.cap.used} of max ${ev.cap.max}` : ''}`;
          return `${head}; ${ev.mark}: ${ev.why}`;
        }
        case 'arrive': return `${ev.step} got ${ev.input}${v} from ${ev.from}`;
        case 'send': return `you sent ${ev.step}.${ev.input}${v}${ev.filled && Object.keys(ev.filled).length ? ` (${Object.keys(ev.filled).join(', ')} filled from the current round)` : ''}`;
        case 'reply': return `${ev.by} answered ${ev.step}: ${ev.answer}`;
        default: return ev.says || ev.kind;
      }
    }
    log(ev) {
      ev.seq = ++this.seq;
      ev.t = this.t;
      if (!ev.says) ev.says = this.describe(ev);
      this.trace.push(ev);
      return ev;
    }
    fact(says, step) { return this.log({ kind: 'fact', step, says }); }
    notify(n0) {
      const fresh = this.trace.slice(n0);
      if (!this.listeners.length) return;
      const s = this.state();
      for (const fn of this.listeners.slice()) fn(s, fresh);
    }
    on(fn) { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter((x) => x !== fn); }; }

    tick() {
      if (this.quiet()) return this.state();
      const n0 = this.trace.length;
      this.t++;
      const due = this.outside.filter((o) => o.at <= this.t);
      this.outside = this.outside.filter((o) => o.at > this.t);
      for (const o of due) this.emit(o.step, o.case, o.value, o);
      if (this.status === 'running') {
        const arrive = this.pending.filter((p) => p.at <= this.t);
        this.pending = this.pending.filter((p) => p.at > this.t);
        for (const p of arrive) this.deliver(p);
        for (const st of Object.values(this.steps)) { if (this.status !== 'running') break; this.advance(st); }
      }
      this.notify(n0);
      return this.state();
    }

    deliver(p) {
      const st = this.steps[p.to];
      if (st.status === 'crashed') {
        this.log({ kind: 'arrive', step: p.to, input: p.input, value: p.value, from: p.from, mark: 'dropped', says: `${p.to} got ${p.input} ${fmt(p.value)} from ${p.from}; dropped: ${p.to} has crashed` });
        return;
      }
      st.inbox.push(p);
      this.log({ kind: 'arrive', step: p.to, input: p.input, value: p.value, from: p.from });
      const g = this.gateOf(p.to);
      if (g && g.decided) { g.got = {}; g.decided = false; }
    }

    advance(st) {
      if (st.status === 'stopped' || st.status === 'crashed') return;
      if (st.child) { this.advanceChild(st); return; }
      if (!st.work && st.inbox.length) {
        const msg = st.inbox.shift();
        st.handled++;
        st.owed++;
        st.lastInput = msg;
        const decl = this.decls[st.program];
        if (decl.script) { this.startChild(st, decl); return; }
        const plan = FAKES[st.program](this, st, msg);
        st.work = { plan, due: this.t + plan[0].wait };
      }
      while (st.work && st.work.plan.length && st.work.due <= this.t && this.status === 'running') {
        const item = st.work.plan.shift();
        const out = item.make ? item.make() : item;
        if (st.work.plan.length) st.work.due = this.t + st.work.plan[0].wait;
        else st.work = null;
        this.emit(st.name, out.case, out.value);
      }
      if (!st.work && st.status === 'working' && this.decls[st.program].progress.includes(st.case)) st.status = 'waiting';
    }

    startChild(st, decl) {
      st.child = new Run(decl.script.flow, st.args, { name: `${this.name}.${st.name}`, seed: Math.floor(this.rng() * 1e9) });
      st.childSeen = 0;
      this.pullChild(st);
      this.emit(st.name, 'running', {});
    }
    pullChild(st) {
      const c = st.child;
      for (const e of c.trace.slice(st.childSeen)) this.log({ kind: 'child', step: st.name, event: e, says: `${st.name} › ${e.says}` });
      st.childSeen = c.trace.length;
    }
    advanceChild(st) {
      st.child.tick();
      this.pullChild(st);
      if (st.child.status !== 'running') {
        const c = st.child;
        st.childState = c.state();
        st.child = null;
        this.emit(st.name, c.status === 'done' ? 'done' : 'stopped', (c.end && c.end.value) || {});
      }
    }

    remember(decl, kase, value) {
      const ty = decl.cases[kase];
      if (!ty || ty.k !== 'record') return;
      for (const [n, f] of Object.entries(ty.fields)) if (f.ty.brand && value[n] !== undefined) this.latest[f.ty.brand] = value[n];
    }

    emit(name, kase, value, o) {
      o = o || {};
      const st = this.steps[name];
      const decl = this.decls[st.program];
      const ev = { kind: 'answer', step: name, case: kase, value, round: this.round.n };
      if (o.note) ev.note = o.note;
      st.journal++;
      if (decl.progress.includes(kase)) {
        st.case = kase;
        st.value = value;
        if (st.status !== 'stopped' && st.status !== 'crashed') st.status = 'working';
        ev.kind = 'progress';
        return this.log(ev);
      }
      if (this.status !== 'running') return this.log({ ...ev, mark: 'dropped', why: 'the run already ended, so it is recorded and not routed' });
      st.case = kase;
      st.value = value;
      st.status = kase === 'error' ? 'crashed' : 'answered';
      this.remember(decl, kase, value);
      const key = this.flow.key;
      if (key) {
        if (name === key.step && kase === key.answer) {
          const kv = value[key.field];
          if (kv === this.round.value) return this.log({ ...ev, mark: 'dropped', why: `${key.field} ${kv} is the round this run already has; dropped by key` });
          this.round = { n: this.round.n + 1, value: kv, seen: [...this.round.seen, kv] };
          ev.round = this.round.n;
          for (const g of Object.values(this.gates)) { g.got = {}; g.decided = false; }
        } else if (this.round.value != null && key.brand) {
          const kv = findBrand(decl.cases[kase] || RESERVED[kase], value, key.brand);
          if (kv !== undefined && kv !== this.round.value) {
            return this.log({ ...ev, mark: 'late', why: `it is about ${kv}, and the current ${key.field} is ${this.round.value}; a late answer is recorded and never routed` });
          }
        }
      } else {
        const j = kase + ' ' + JSON.stringify(value);
        if (this.lastAnswer[name] === j) return this.log({ ...ev, mark: 'dropped', why: 'the same answer with the same value as last time; dropped by key' });
      }
      if (kase !== 'error' && !o.late) {
        if (st.owed <= 0) return this.log({ ...ev, mark: 'dropped', why: `nothing asked ${name} again since its last answer, and a step answers once per input it takes` });
        st.owed--;
      }
      this.lastAnswer[name] = kase + ' ' + JSON.stringify(value);
      const g = this.gateOf(name);
      const out = g && kase !== 'error' && kase !== 'timeout' ? this.toGate(g, name, kase, value, ev) : this.route(name, kase, value, ev);
      if (o.late && !key && this.status === 'running') {
        this.fact(`this approval is about ${value.head}, and ${o.newer ? `the newest push is ${o.newer}` : 'there is a newer push'}; with no \`by head\` on the line, the run cannot tell it is late, so it routed it`, name);
      }
      return out;
    }

    route(name, kase, value, ev) {
      const r = this.flow.routes.find((x) => x.from === name && x.answer === kase);
      if (!r) {
        if (this.flow.lone) {
          this.log({ ...ev, mark: 'routed', to: ['you'] });
          return this.finish('done', { case: kase, ...value }, `${name} answered ${kase}, and a lone command answers to the shell`);
        }
        this.log({ ...ev, mark: 'unrouted', why: `no route takes ${name}.${kase}` });
        return this.finish('stopped', value, kase === 'error' ? `${name} crashed (${value.message}), and no route takes ${name}.error, so the run stops` : `nothing routes ${name}.${kase}, so the run stops`);
      }
      if (this.held[r.id]) {
        this.log({ ...ev, mark: 'unrouted', why: this.held[r.id] });
        return this.finish('stopped', value, `\`${r.text}\` is held: ${this.held[r.id]}`);
      }
      if (r.max != null) {
        const c = this.caps[r.id];
        if (c.used >= c.max) {
          this.log({ ...ev, mark: 'unrouted', why: `max ${c.max} on \`${r.text}\` is used up` });
          return this.finish('stopped', value, `${name}.${kase} came a ${ORD[c.max] || `${c.max + 1}th`} time, and max ${c.max} is used up, so the run stops`);
        }
        c.used++;
      }
      const to = [];
      let end = null;
      for (const s of r.sends) {
        const v = s.map ? evalMap(s.map, value, this.args) : value;
        if (s.end) { to.push(s.end); end = { kind: s.end, value: v }; continue; }
        const T = this.flow.steps[s.to];
        const sent = projectTo(v, this.decls[T.program].inputs[s.input].ty);
        this.pending.push({ id: ++this.sendSeq, from: `${name}.${kase}`, to: s.to, input: s.input, value: sent, at: this.t + 1, within: s.within });
        to.push(`${s.to}.${s.input}`);
      }
      const logged = this.log({ ...ev, mark: 'routed', to, route: r.id, cap: r.max != null ? { used: this.caps[r.id].used, max: r.max } : undefined });
      if (end) this.finish(end.kind, end.value, `${name}.${kase} went to ${end.kind}`);
      return logged;
    }

    toGate(g, member, kase, value, ev) {
      if (g.decided) return this.log({ ...ev, mark: 'dropped', why: `gate ${g.name} already decided for this round` });
      this.log({ ...ev, mark: 'routed', to: [g.name] });
      const want = g.members.find((m) => m.step === member).answer;
      if (kase !== want) {
        g.decided = true;
        return this.gateAnswer(g, 'unmet', { from: member, answer: kase, ...value });
      }
      g.got[member] = value;
      if (g.members.every((m) => m.step in g.got)) {
        g.decided = true;
        return this.gateAnswer(g, 'met', Object.assign({}, ...g.members.map((m) => g.got[m.step])));
      }
      return this.fact(`gate ${g.name} has ${Object.keys(g.got).length} of ${g.members.length}; waiting for ${g.members.filter((m) => !(m.step in g.got)).map((m) => `${m.step}.${m.answer}`).join(', ')}`, g.name);
    }
    gateAnswer(g, kase, value) {
      const v = projectTo(value, g.types[kase]);
      return this.route(g.name, kase, v, { kind: 'answer', step: g.name, case: kase, value: v, round: this.round.n, gate: true });
    }

    finish(kind, value, why) {
      if (this.status !== 'running') return null;
      this.status = kind;
      this.end = { kind, value, why, t: this.t };
      for (const st of Object.values(this.steps)) {
        if (st.status !== 'crashed') st.status = 'stopped';
        st.work = null;
        if (st.child) { st.child.stop('its parent ended'); this.pullChild(st); st.childState = st.child.state(); st.child = null; }
      }
      const n = this.pending.length;
      this.pending = [];
      const with_ = value && Object.keys(value).length ? ` with ${fmt(value)}` : '';
      return this.log({ kind: 'end', end: kind, value, says: `${this.name} ${kind === 'done' ? 'is done' : 'stopped'}${with_}: ${why}${n ? `; ${n} ${n === 1 ? 'send on the way was' : 'sends on the way were'} dropped` : ''}` });
    }

    stop(why) {
      if (this.status !== 'running') return { ok: false, diagnostics: [{ code: 'run-ended', severity: 'error', message: `${this.name} has already ended (${this.status})` }] };
      const n0 = this.trace.length;
      for (const st of Object.values(this.steps)) {
        if (st.status === 'working' || st.status === 'waiting' || st.child) this.log({ kind: 'stop', step: st.name, says: `${st.name} stopped while ${st.case || 'starting'}` });
      }
      this.finish('stopped', {}, why || 'stopped by hand');
      this.notify(n0);
      return { ok: true, diagnostics: [] };
    }

    send(stepName, input, value, opts) {
      opts = opts || {};
      const by = opts.by || '@owner';
      const refuse = (code, message, hint) => ({ ok: false, diagnostics: [{ code, severity: 'error', message, ...(hint ? { hint } : {}) }] });
      if (this.status !== 'running') return refuse('run-ended', `${this.name} has ended (${this.status}); nothing more can be sent`);
      const st = this.steps[stepName];
      if (!st) return refuse('unknown-step', `${this.name} has no step \`${stepName}\`.${dym(stepName, Object.keys(this.steps))}`, `its steps: ${list(Object.keys(this.steps))}`);
      const decl = this.decls[st.program];
      const inp = decl.inputs[input];
      if (!inp) return refuse('unknown-input', `${stepName} (${decl.name}) has no input \`${input}\`.${dym(input, Object.keys(decl.inputs))}`, `its inputs: ${list(routableInputs(decl))}`);
      if (inp.sentBy === 'asked-person') return refuse('reply-not-routable', `${stepName}.reply is the asked person's answer; write \`${this.name}.${stepName} yes\``);
      if (inp.sentBy === 'runtime') return refuse('reply-not-routable', `fabsh sends ${stepName}.${input} itself`);
      if (st.status === 'stopped' || st.status === 'crashed') return refuse('step-ended', `${stepName} has ${st.status}; it takes nothing more`);
      const v = { ...(value || {}) };
      const filled = {};
      const brands = {};
      if (inp.ty.k === 'record') {
        for (const [f, fd] of Object.entries(inp.ty.fields)) {
          if (f in v || fd.optional || !fd.ty.brand) continue;
          const cur = this.current(fd.ty.brand);
          if (cur !== undefined) { v[f] = cur; filled[f] = cur; brands[f] = fd.ty.brand; }
        }
      }
      const fit = fits(typeOfValue(v, brands), inp.ty, { value: 'what you sent', input: `${stepName}.${input}` });
      if (fit.errors.length) return { ok: false, filled, diagnostics: fit.errors.map((e) => ({ code: 'send-does-not-fit', severity: 'error', message: e.says })) };
      const n0 = this.trace.length;
      const sent = projectTo(v, inp.ty);
      this.pending.push({ id: ++this.sendSeq, from: `you (${by})`, to: stepName, input, value: sent, at: this.t + 1 });
      this.log({ kind: 'send', step: stepName, input, value: sent, by, filled, mark: 'routed', to: [`${stepName}.${input}`] });
      this.notify(n0);
      return { ok: true, filled, value: sent, diagnostics: fit.warnings.map((w) => ({ code: 'brand-unchecked', severity: 'warning', message: w.says })) };
    }

    reply(stepName, answer, opts) {
      opts = opts || {};
      const as = opts.as || '@owner';
      const refuse = (code, message) => ({ ok: false, diagnostics: [{ code, severity: 'error', message }] });
      if (this.status !== 'running') return refuse('run-ended', `${this.name} has ended (${this.status})`);
      const st = this.steps[stepName];
      if (!st) return refuse('unknown-step', `${this.name} has no step \`${stepName}\`.${dym(stepName, Object.keys(this.steps))}`);
      const decl = this.decls[st.program];
      if (!decl.inputs.reply) return refuse('not-an-ask', `only an ask step takes a reply; ${stepName} runs ${decl.name}`);
      if (st.args.who !== as) return refuse('not-the-asked-person', `only ${st.args.who} can answer ${stepName}; you are ${as}`);
      if (st.owed <= 0 || st.status !== 'waiting') return refuse('nothing-asked', `${stepName} has not asked anything yet`);
      if (answer !== 'yes' && answer !== 'no') return refuse('reply-does-not-fit', `${stepName} takes yes or no`);
      const n0 = this.trace.length;
      this.log({ kind: 'reply', step: stepName, by: as, answer });
      this.emit(stepName, answer, {});
      this.notify(n0);
      return { ok: true, diagnostics: [] };
    }

    inject(e) {
      const ev = typeof e === 'string' ? { type: e } : e || {};
      const n0 = this.trace.length;
      const find = (prog) => (ev.step && this.steps[ev.step]) || Object.values(this.steps).find((s) => s.program === prog);
      const lastOf = (step, kase) => this.trace.slice().reverse().find((x) => x.kind === 'answer' && x.step === step && x.case === kase);
      this.log({ kind: 'inject', type: ev.type, says: `awkward case: ${ev.type}` });
      let ok = true;
      const no = (says, step) => { this.fact(says, step); ok = false; };
      const live = this.status === 'running';
      switch (ev.type) {
        case 'ci-rerun': {
          const c = find('ci');
          if (!c) { no('this flow has no ci step'); break; }
          if (c.case === 'green') {
            this.fact(`CI reruns ${c.name} on ${c.value.sha}`, c.name);
            this.outside.push({ at: this.t + 1, step: c.name, case: 'running', value: {}, note: 'a rerun' });
            this.outside.push({ at: this.t + 3, step: c.name, case: 'red', value: this.redValue(c.value.sha, 1), note: 'the rerun' });
          } else if (live) {
            c.flags.rerun = true;
            this.fact(`${c.name} will go green on its next check, and then CI reruns it`, c.name);
          } else no(`the run has ended and ${c.name} never went green`, c.name);
          break;
        }
        case 'repeat-push': {
          const b = find('build');
          if (!b) { no('this flow has no build step'); break; }
          if (!live) { no('the run has ended'); break; }
          const last = lastOf(b.name, 'pushed');
          if (last) {
            this.outside.push({ at: this.t + 1, step: b.name, case: 'pushed', value: { ...last.value }, note: 'the same push again' });
            this.fact(`${b.name} sends pushed ${fmt(last.value)} a second time`, b.name);
          } else {
            b.flags.double = true;
            this.fact(`${b.name} has not pushed yet; its first push will come twice`, b.name);
          }
          break;
        }
        case 'late-approval': {
          const b = find('build');
          const r = (ev.reviewer && this.steps[ev.reviewer]) || Object.values(this.steps).find((s) => s.program === 'review');
          if (!b || !r) { no('this flow needs a build step and a review step for a late approval'); break; }
          if (!live) { no('the run has ended'); break; }
          const last = lastOf(b.name, 'pushed');
          if (!last) { no(`${b.name} has not pushed yet, so there is no older head; try again after a push`, b.name); break; }
          b.flags.lateAfterPush = { reviewer: r.name, head: last.value.head };
          b.inbox.push({ id: ++this.sendSeq, from: 'the awkward case', to: b.name, input: 'fix', value: { head: last.value.head, notes: ['one more change'] } });
          this.fact(`${b.name} gets one more fix and pushes a new head; then ${r.name}'s approval for ${last.value.head} arrives`, b.name);
          break;
        }
        case 'person-away': {
          const a = find('ask');
          if (!a) { no('this flow asks nobody'); break; }
          if (!live) { no('the run has ended'); break; }
          if (a.status !== 'waiting') { no(`${a.name} has not asked anything yet, so ${a.args.who} being away changes nothing now`, a.name); break; }
          const within = this.flow.steps[a.name].timeout;
          if (!within) { this.fact(`${a.args.who} is away, and no route into ${a.name} has \`within\`, so ${a.name} keeps waiting`, a.name); break; }
          this.fact(`${a.args.who} is away; ${within} passes with no reply`, a.name);
          this.emit(a.name, 'timeout', { after: within });
          break;
        }
        case 'host-restart': {
          this.log({ kind: 'restart', says: `the host restarted at tick ${this.t}; each step resumes from its journal` });
          for (const st of Object.values(this.steps)) {
            this.fact(`${st.name} resumed from its journal: ${st.journal} ${st.journal === 1 ? 'entry' : 'entries'}, last ${st.case || 'nothing yet'}${st.inbox.length ? `, ${st.inbox.length} waiting in its inbox` : ''}`, st.name);
          }
          if (this.pending.length) this.fact(`${this.pending.length} ${this.pending.length === 1 ? 'send' : 'sends'} on the way ${this.pending.length === 1 ? 'was' : 'were'} in the journal and ${this.pending.length === 1 ? 'is' : 'are'} kept`);
          const ciStep = Object.values(this.steps).find((s) => s.program === 'ci');
          if (ciStep && this.decls.ci.version === '1.0.0') {
            const v2 = load(CI_V2);
            this.decls.ci = v2;
            const broken = [];
            for (const r of this.flow.routes) {
              const from = this.flow.steps[r.from];
              if (!from || from.program !== 'ci') continue;
              const aTy = v2.cases[r.answer] || RESERVED[r.answer];
              for (const s of r.sends) {
                if (s.end) continue;
                const iTy = this.decls[this.flow.steps[s.to].program].inputs[s.input].ty;
                const vTy = s.map ? typeOfMapData(s.map, aTy, this.flow.args) : aTy;
                const f = vTy ? fits(vTy, iTy) : { errors: [{ says: 'it reads a field that is gone' }] };
                if (f.errors.length) {
                  this.held[r.id] = `ci 2.0.0 changed ${r.answer}: ${f.errors.map((x) => x.says).join('; ')}`;
                  broken.push(`\`${r.text}\` no longer fits (${f.errors.map((x) => x.says).join('; ')}), so that route is held`);
                }
              }
            }
            this.log({ kind: 'declaration', program: 'ci', from: '1.0.0', to: '2.0.0', says: `ci changed from 1.0.0 to 2.0.0 while the host was down: red.failed is now text, and red gained duration. ${broken.length ? broken.join('. ') + '.' : 'No route reads failed, so every route still fits, and the run goes on.'}` });
          } else this.fact('no declaration changed while the host was down');
          break;
        }
        case 'step-crash': {
          if (!live) { no('the run has ended'); break; }
          const steps = Object.values(this.steps);
          const st = (ev.step && this.steps[ev.step]) || steps.find((s) => s.status === 'working') || steps.find((s) => s.status !== 'stopped' && s.status !== 'crashed');
          if (!st) { no('no step is running'); break; }
          st.work = null;
          st.inbox = [];
          if (st.child) { st.child.stop(`${st.name} crashed`); st.child = null; }
          this.emit(st.name, 'error', { message: `${st.program} exited: out of memory` });
          break;
        }
        default: no(`there is no awkward case \`${ev.type}\`.${dym(String(ev.type), INJECTIONS)}`);
      }
      this.notify(n0);
      return { ok, state: this.state() };
    }

    state() {
      const key = this.flow.key;
      return JSON.parse(JSON.stringify({
        name: this.name, tick: this.t, status: this.status, end: this.end, seed: this.seed, quiet: this.quiet(),
        round: key ? { by: `${key.step}.${key.answer} by ${key.field}`, n: this.round.n, value: this.round.value, seen: this.round.seen } : null,
        steps: Object.values(this.steps).map((st) => ({
          name: st.name, program: st.program, version: this.decls[st.program].version, args: st.args, status: st.status, case: st.case, value: st.value,
          round: this.round.n, handled: st.handled, owed: st.owed, journal: st.journal, inbox: st.inbox.length,
          waitingFor: this.decls[st.program].inputs.reply && st.status === 'waiting' ? st.args.who : null, question: st.question,
          child: st.child ? st.child.state() : st.childState,
        })),
        gates: Object.values(this.gates).map((g) => ({ name: g.name, members: g.members.map((m) => `${m.step}.${m.answer}`), got: Object.keys(g.got), decided: g.decided })),
        caps: Object.entries(this.caps).map(([id, c]) => ({ id, route: c.route, max: c.max, used: c.used, left: c.max - c.used })),
        pending: this.pending.map((p) => ({ id: p.id, from: p.from, to: `${p.to}.${p.input}`, value: p.value, at: p.at })),
        held: this.held,
        declarations: Object.fromEntries(Object.values(this.decls).map((d) => [d.name, d.version])),
        trace: this.trace,
      }));
    }
  }

  const INJECTIONS = ['ci-rerun', 'repeat-push', 'late-approval', 'person-away', 'host-restart', 'step-crash'];

  const run = (flow, args, opts) => {
    opts = opts || {};
    if (!flow) throw new Error('there is no flow to run; check the line first');
    if (flow.lone) {
      const [name, s] = Object.entries(flow.steps)[0];
      const decl = REG.get(s.program);
      if (decl && decl.script) {
        const a = {};
        for (const [k, x] of Object.entries(s.args)) a[k] = 'arg' in x ? (args || {})[x.arg] : x.value;
        return run(decl.script.flow, a, { ...opts, name: opts.name || flow.name || name });
      }
    }
    const missing = Object.entries(flow.args).filter(([n]) => !args || args[n] === undefined);
    if (missing.length) {
      const err = new Error(`this flow needs ${missing.map(([n, a]) => `--${n} (${a.type})`).join(', ')}`);
      err.code = 'missing-arg';
      throw err;
    }
    return new Run(flow, args || {}, { ...opts, name: opts.name || flow.name || 'run' });
  };

  // ── 8. programs, scripts, samples, the public object ──────────────────────────────────────────────────────

  const describe = (name) => {
    const d = REG.get(name);
    if (!d) return null;
    return {
      name: d.name, version: d.version, by: d.by, host: d.host,
      args: Object.fromEntries(Object.entries(d.args).map(([n, a]) => [n, show(a.ty)])),
      inputs: Object.fromEntries(Object.entries(d.inputs).map(([n, x]) => [n, { type: show(x.ty), sentBy: x.sentBy }])),
      answers: Object.fromEntries(d.answers.map((a) => [a, show(d.cases[a])])),
      progress: d.progress.slice(),
      script: d.script ? d.script.text : null,
      published: JSON.parse(JSON.stringify(d.published)),
    };
  };
  const programs = () => [...REG.keys()].map(describe);

  const common = (tys) => {
    if (!tys.length) return { k: 'record', fields: {} };
    const fields = {};
    for (const [n, f] of Object.entries(tys[0].fields || {})) if (tys.every((t) => t.fields && t.fields[n] && show(t.fields[n].ty) === show(f.ty))) fields[n] = f;
    return { k: 'record', fields };
  };

  const define = (name, text) => {
    const refuse = (code, message, hint) => ({ ok: false, diagnostics: [{ code, severity: 'error', from: 0, to: 0, whole: true, message, ...(hint ? { hint } : {}) }] });
    if (!/^[a-z][a-z0-9-]*$/.test(name || '')) return refuse('bad-name', `a script name is lower case letters, digits and dashes; \`${name}\` is not one`);
    const taken = REG.get(name);
    if (taken && !taken.script) return refuse('name-taken', `\`${name}\` is already a program by ${taken.by}; pick another name`);
    const A = analyze(text);
    if (!A.flow) return { ok: false, diagnostics: A.diagnostics.filter((d) => d.severity === 'error') };
    const notes = [];
    const end = (which) => {
      const shapes = A.flow.ends[which].map((e) => e.ty).filter((t) => t.k === 'record');
      const c = common(shapes);
      if (new Set(shapes.map(show)).size > 1) notes.push({ code: 'end-shape-differs', severity: 'warning', from: 0, to: 0, whole: true, message: `${which} comes with ${shapes.length} shapes (${A.flow.ends[which].map((e) => e.from).join(', ')}); the script answers the fields they share: ${show(c)}` });
      return c;
    };
    const argsTy = { k: 'record', fields: Object.fromEntries(Object.entries(A.flow.args).map(([n, a]) => [n, { ty: a.ty, optional: false }])) };
    const pub = {
      program: name, by: 'you', version: '0.1.0', host: 'fabsh',
      args: writeTy(argsTy),
      inputs: { started: { sentBy: 'runtime', schema: EMPTY } },
      output: { name: 'end', answers: ['done', 'stopped'], cases: { running: EMPTY, done: writeTy(end('done')), stopped: writeTy(end('stopped')) } },
    };
    const decl = load(pub);
    decl.script = { text, flow: A.flow };
    REG.set(name, decl);
    regVersion++;
    cache.clear();
    return { ok: true, diagnostics: notes, program: describe(name) };
  };

  const SAMPLES = {
    firstTry: [
      '// land.fabsh, first try: three mistakes',
      'args --ticket number',
      '',
      'build --ticket $ticket as b    { pushed -> r.check }',
      'review.check --by @scout as r  { approved -> c.check, changes -> b.fix }',
      'ci.check as c                  { green -> done, red max 3 -> b.fix }',
    ].join('\n'),
    land: [
      '// land.fabsh: one ticket, from first push to done',
      'args --ticket number',
      '',
      'build --ticket $ticket as b    { pushed -> r.check, stuck -> stopped }',
      'review.check --by @scout as r  { approved -> c.check, changes max 2 -> b.fix }',
      'ci.check as c                  { green -> done, red max 3 -> b.fix { head: sha, notes: [log] } }',
    ].join('\n'),
    keyed: [
      '// land2.fabsh: rounds by head, two reviewers in a gate, a person says yes',
      'args --ticket integer',
      '',
      'build --ticket $ticket as b    { pushed by head -> r1.check & r2.check, stuck -> stopped }',
      'review.check --by @scout as r1',
      'review.check --by @owner as r2',
      'all of (r1.approved, r2.approved) as g  { met -> c.check, unmet max 2 -> b.fix }',
      'ci.check as c                  { green -> a.question { text: "merge it?" } within 30m, red max 3 -> b.fix { head: sha, notes: [log] } }',
      'ask.question --who @owner as a { yes -> done, no -> stopped, timeout -> stopped }',
    ].join('\n'),
    pipe: 'build --ticket 7 { stuck -> stopped } | review --by @scout { approved -> done, changes max 2 -> build.fix }',
    replyRoute: 'ask --who @owner as a { yes -> done, no -> a.reply }',
  };

  global.Flow = {
    roles, check, complete, preview, needsMore, run, define, describe, programs,
    fits: (v, i, labels) => fits(v, i, labels), show, read: readTy, fmt,
    injections: INJECTIONS.slice(), samples: SAMPLES, verbs: { ...VERBS },
    _analyze: analyze,
  };
})(typeof window !== 'undefined' ? window : globalThis);
