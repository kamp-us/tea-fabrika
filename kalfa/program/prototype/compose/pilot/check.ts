// PROTOTYPE, throwaway, never merged. The route checker for programs by different people: a line plus published
// declarations (JSON, any language) to diagnostics, flow data and, for a script, the script's own declaration.
// Pure: no Effect, no handlers, nothing loaded but JSON. The strategy (fits.ts) is a switch, so one line can be
// checked five ways and the answers compared.
import { type Expr, type Gate, type Mapping, parse, type Route, type Span, type Step, type Target, type Word } from "./parse.ts";
import { fits, isError, type Mismatch, type Strategy } from "../fits.ts";
import { type Loaded, RESERVED } from "../published.ts";
import { type Field, show, type Ty } from "../ty.ts";

export interface Diagnostic {
  readonly code: string;
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly span: Span;
  readonly hint?: string;
}

export interface Arm {
  readonly step: string;
  readonly kase: string;
  readonly ty: Ty;
}

/** One route the checker could resolve, whatever it decided about it: what a run would send, from where, to where. */
export interface Resolved {
  readonly from: ReadonlyArray<Arm>;
  readonly to:
    | { readonly _tag: "input"; readonly step: string; readonly input: string; readonly ty: Ty; readonly program: Loaded }
    | { readonly _tag: "end"; readonly end: "done" | "stopped" };
  readonly map?: Mapping;
  readonly join: boolean;
  /** What the route sends: the mapped value, or the answer's own value. */
  readonly value: Ty;
  readonly span: Span;
}

/** Where a route sends, and how it builds what it sends: a mapping as plain data, for the runner to apply. */
export interface Send {
  readonly to: string;
  readonly map?: Readonly<Record<string, unknown>>;
  /** The route's cap (`changes max 2`). */
  readonly max?: number;
  /** A send to a family: the answer's list that names the keys. */
  readonly each?: ReadonlyArray<string>;
}

export interface FlowData {
  readonly start: string;
  readonly uses: Readonly<Record<string, string>>;
  /** A script's declared args (tryout 3). */
  readonly args?: Readonly<Record<string, string>>;
  readonly steps: Readonly<Record<string, { readonly run: string; readonly args: Readonly<Record<string, unknown>>; readonly family?: string; readonly on: Readonly<Record<string, ReadonlyArray<Send>>> }>>;
  /** Count gates, `all of` over a family and races (tryout 3). */
  readonly gates: ReadonlyArray<{
    readonly name: string;
    readonly kind: "count" | "all" | "first";
    readonly n?: number;
    readonly of: ReadonlyArray<string>;
    readonly answer?: string;
    readonly stopOpen: boolean;
    readonly on: Readonly<Record<string, ReadonlyArray<Send>>>;
  }>;
  readonly joins: ReadonlyArray<{ readonly when: ReadonlyArray<string>; readonly key: string; readonly to: ReadonlyArray<Send> }>;
}

const exprData = (e: Expr): unknown => {
  switch (e._tag) {
    case "path":
      return { path: e.parts.map((p) => ("each" in p ? "[]" : p.text)) };
    case "var":
      return { arg: e.name.text };
    case "text":
      return { text: e.word.text };
    case "number":
      return { number: Number(e.word.text) };
    case "list":
      return { list: e.items.map(exprData) };
    case "record":
      return { record: mapData(e.map) };
  }
};

const mapData = (map: Mapping): Record<string, unknown> => Object.fromEntries(map.fields.map((f) => [f.name.text, exprData(f.expr)]));

export interface Checked {
  readonly diagnostics: ReadonlyArray<Diagnostic>;
  readonly routes: ReadonlyArray<Resolved>;
  readonly flow?: FlowData;
  /** What a script made of this line would take and answer. */
  readonly vars: Readonly<Record<string, Ty>>;
  readonly ends: Readonly<Record<"done" | "stopped", ReadonlyArray<{ readonly ty: Ty; readonly span: Span }>>>;
}

export interface Options {
  readonly strategy: Strategy;
  /** An answer no route takes is an error, not a warning (survey lesson 1). */
  readonly strictAnswers?: boolean;
  /** The line is a script, so `done` and `stopped` are its answers and each needs one shape. */
  readonly script?: boolean;
  /** Severity of an answer on a card that no route takes. D14: "error" for a card's own answers. */
  readonly unrouted?: "warning" | "error";
  /** `required`: a script's `$name` must be on its `args` line (D15). */
  readonly argsLine?: "required" | "off";
  /** How a family key is written in the step's args: `bare` (`--by owner`) or `dollar` (`--by $owner`). C26, D29. */
  readonly keySign?: "bare" | "dollar";
  /** What a gate's `met` carries: `shared` fields plus `answers`, or a record `keyed` by step name. C25, D28. */
  readonly gatePayload?: "shared" | "keyed";
}

/** D32: warnings are shown only when a line has no errors. */
export const visible = (ds: ReadonlyArray<Diagnostic>): ReadonlyArray<Diagnostic> => {
  // three tiers, one at a time: errors about what the line says, then errors about what it leaves out, then warnings
  const late = (d: Diagnostic) => d.code === "flow/unrouted-answer" || d.code === "flow/unrouted-limit";
  const errors = ds.filter((d) => d.severity === "error");
  const first = errors.filter((d) => !late(d));
  return first.length ? first : errors.length ? errors : ds;
};

// ── words ──────────────────────────────────────────────────────────────────

const distance = (a: string, b: string): number => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
};

const closest = (word: string, options: ReadonlyArray<string>): string | undefined =>
  options.filter((o) => distance(word, o) <= 2).sort((x, y) => distance(word, x) - distance(word, y))[0];

const didYouMean = (word: string, options: ReadonlyArray<string>) => {
  const c = closest(word, options);
  return c ? ` Did you mean \`${c}\`?` : "";
};

const list = (xs: ReadonlyArray<string>) => (xs.length === 0 ? "nothing" : xs.map((x) => `\`${x}\``).join(", "));

const rough = (ty: Ty): string => (ty.k === "array" ? `${rough(ty.items)}[]` : ty.k);

const meaningOf = (ty: Ty): string | undefined => (ty.k === "string" || ty.k === "number" ? ty.meaning : undefined);

// ── type-directed search: the paths in a value that could fill a field ──────

interface Candidate {
  readonly text: string;
  readonly ty: Ty;
  readonly last: string;
}

const pathsIn = (ty: Ty, prefix = "", depth = 0): Array<Candidate> => {
  if (ty.k !== "object" || depth > 2) return [];
  const out: Array<Candidate> = [];
  for (const [name, f] of Object.entries(ty.fields)) {
    if (f.optional) continue;
    const text = prefix ? `${prefix}.${name}` : name;
    out.push({ text, ty: f.ty, last: name });
    if (f.ty.k === "object") out.push(...pathsIn(f.ty, text, depth + 1));
    if (f.ty.k === "array" && f.ty.items.k === "object") {
      for (const c of pathsIn(f.ty.items, `${text}[]`, depth + 1)) out.push({ ...c, ty: { k: "array", items: c.ty } });
    }
  }
  return out;
};

/**
 * Fills each field the input needs from paths in the value: a hint, never applied. It picks a path only when something
 * decides it: the same name, the one path with the same meaning, or the only path that fits. Otherwise it lists the
 * choices and leaves `???`, since a guess between two strings that fit is how case 4c's wrong mapping gets written.
 */
const suggestMapping = (
  value: Ty,
  input: Ty,
  strategy: Strategy,
  joinArms?: ReadonlyArray<Arm>,
  only?: ReadonlySet<string>,
): { readonly text: string; readonly open: boolean; readonly choices: ReadonlyArray<string> } | undefined => {
  if (input.k !== "object") return undefined;
  const candidates =
    joinArms === undefined ? pathsIn(value) : joinArms.flatMap((a) => pathsIn(a.ty).map((c) => ({ ...c, text: `${a.step}.${c.text}` })));
  const parts: Array<string> = [];
  const choices: Array<string> = [];
  let open = false;
  for (const [name, f] of Object.entries(input.fields)) {
    if (only ? !only.has(name) : f.optional) continue;
    const want = f.ty;
    const fit = (ty: Ty, w: Ty) => fits(ty, w, strategy).every((m) => !isError(m));
    const found = [
      ...candidates.filter((c) => fit(c.ty, want)).map((c) => ({ ...c, out: c.text })),
      ...(want.k === "array" ? candidates.filter((c) => fit(c.ty, want.items)).map((c) => ({ ...c, out: `[${c.text}]` })) : []),
    ];
    const byName = found.filter((c) => c.last === name);
    const byMeaning = meaningOf(want) === undefined ? [] : found.filter((c) => meaningOf(c.ty) === meaningOf(want));
    const pick = byName.length === 1 ? byName[0] : byMeaning.length === 1 ? byMeaning[0] : found.length === 1 ? found[0] : undefined;
    if (pick) {
      parts.push(pick.out === name ? name : `${name}: ${pick.out}`);
      continue;
    }
    open = true;
    parts.push(`${name}: ???`);
    if (found.length) choices.push(`for ${name}, pick one of ${found.slice(0, 4).map((c) => `\`${c.out}\``).join(", ")}`);
    else if (want.k === "string" && want.values) choices.push(`${name} takes ${want.values.map((v) => JSON.stringify(v)).join(" or ")}${f.optional ? ", or leave it out" : ""}`);
  }
  return parts.length ? { text: `{ ${parts.join(", ")} }`, open, choices } : undefined;
};

// ── the checker ────────────────────────────────────────────────────────────

export const check = (text: string, programs: ReadonlyMap<string, Loaded>, options: Options): Checked => {
  const { strategy } = options;
  const diagnostics: Array<Diagnostic> = [];
  const routes: Array<Resolved> = [];
  const vars = new Map<string, Array<{ ty: Ty; span: Span }>>();
  const ends: { done: Array<{ ty: Ty; span: Span }>; stopped: Array<{ ty: Ty; span: Span }> } = { done: [], stopped: [] };
  const say = (code: string, severity: Diagnostic["severity"], span: Span, message: string, hint?: string) =>
    diagnostics.push({ code, severity, span, message, ...(hint ? { hint } : {}) });
  const empty = { diagnostics, routes, vars: {}, ends };

  const parsed = parse(text);
  if (parsed._tag === "failed") {
    for (const p of parsed.problems) say("flow/syntax", "error", p.span, p.message.startsWith("expected") || p.message.startsWith("a character") ? `${p.message}; found ${p.found}` : p.message, p.hint);
    return empty;
  }
  const line = parsed.line;

  // 1. steps, by name
  const steps = new Map<string, { step: Step; prog: Loaded | undefined; name: Word }>();
  const allSteps = line.statements.flatMap((s) => (s._tag === "chain" ? s.steps : []));
  for (const statement of line.statements) {
    if (statement._tag === "chain" && statement.steps.length > 1) {
      say("flow/pipe", "error", statement.steps[1]!.span, "this check reads routes in braces only; write `a { answer -> b.input }`");
    }
  }
  for (const step of allSteps) {
    const name = step.as ?? step.program;
    const prog = programs.get(step.program.text);
    if (prog === undefined) {
      say("flow/unknown-program", "error", step.program.span, `there is no program \`${step.program.text}\`.${didYouMean(step.program.text, [...programs.keys()])}`, `the programs you have: ${list([...programs.keys()])}`);
    }
    if (steps.has(name.text)) {
      say("flow/duplicate-step", "error", name.span, `two steps are named \`${name.text}\`; name one with \`as\``);
      continue;
    }
    steps.set(name.text, { step, prog, name });
  }

  // 2. args: each value must fit its arg; a `$name` takes the arg's type
  const constrain = (name: string, ty: Ty, span: Span) => {
    const seen = vars.get(name) ?? [];
    seen.push({ ty, span });
    vars.set(name, seen);
  };
  const literal = (w: Word): Ty =>
    /^\d+(\.\d+)?$/.test(w.text)
      ? { k: "number", integer: !w.text.includes("."), min: Number(w.text), max: Number(w.text) }
      : { k: "string", values: [w.text] };
  const flowSteps: Record<string, { run: string; args: Record<string, unknown>; family?: string; on: Record<string, Array<Send>> }> = {};
  const familyKeys = new Map<string, Ty>();
  const capped: Array<{ name: string; span: Span; kase: string }> = [];
  const limitRouted = new Set<string>();
  for (const [name, { step, prog }] of steps) {
    if (prog === undefined) continue;
    const args: Record<string, unknown> = {};
    for (const arg of step.args) {
      const field = prog.args[arg.name.text];
      if (field === undefined) {
        say("flow/unknown-arg", "error", arg.name.span, `${prog.pub.program} takes no \`--${arg.name.text}\`.${didYouMean(arg.name.text, Object.keys(prog.args)).replace("`", "`--")}`, `its args: ${list(Object.keys(prog.args).map((a) => `--${a}`))}`);
        continue;
      }
      const keyName = step.key?.text;
      if (keyName !== undefined && (arg.value.text === keyName || arg.value.text === `$${keyName}`)) {
        const dollar = arg.value.text.startsWith("$");
        if (((options.keySign ?? "bare") === "bare") === dollar) {
          say("flow/family-key-sign", "error", arg.value.span, dollar ? `\`$${keyName}\` reads a script's arg; a family key is written without \`$\`` : `\`${keyName}\` is the family key; write it with \`$\``, `write \`--${arg.name.text} ${dollar ? keyName : `$${keyName}`}\``);
        }
        familyKeys.set(name, field.ty);
        args[arg.name.text] = { key: keyName };
        continue;
      }
      if (arg.value.text.startsWith("$")) {
        constrain(arg.value.text.slice(1), field.ty, arg.value.span);
        args[arg.name.text] = arg.value.text;
        continue;
      }
      const errors = fits(literal(arg.value), field.ty, "S3").filter(isError);
      if (errors.length) {
        say("flow/arg-kind", "error", arg.value.span, `\`--${arg.name.text}\` of ${prog.pub.program} takes ${show(field.ty)}; \`${arg.value.text}\` is not one`);
      }
      args[arg.name.text] = /^\d+(\.\d+)?$/.test(arg.value.text) ? Number(arg.value.text) : arg.value.text;
    }
    const missing = Object.entries(prog.args).filter(([a, f]) => !f.optional && !step.args.some((x) => x.name.text === a));
    if (missing.length) say("flow/missing-arg", "error", step.program.span, `${prog.pub.program} needs ${list(missing.map(([a]) => `--${a}`))}`);
    if (step.key !== undefined && !familyKeys.has(name)) {
      say("flow/family-key-unused", "error", step.key.span, `${name} is a family over \`${step.key.text}\`, but no arg of it reads \`${step.key.text}\``, `write the key where it goes: \`${prog.pub.program} --${Object.keys(prog.args)[0] ?? "by"} ${(options.keySign ?? "bare") === "bare" ? "" : "$"}${step.key.text} as ${name}[${step.key.text}]\``);
    }
    flowSteps[name] = { run: `${prog.pub.program}@${prog.pub.version}`, args, ...(step.key ? { family: step.key.text } : {}), on: {} };
  }

  // 2b. gates: `2 of (r1, r2, r3).approved as q`, `all of (r[*]).approved as q`, `first of (r1, r2) as w`
  const flowGates: Array<{ name: string; kind: "count" | "all" | "first"; n?: number; of: Array<string>; answer?: string; stopOpen: boolean; gate: Gate; on?: Record<string, Array<Send>> }> = [];
  const consumed = new Set<string>();
  const brokenGates = new Set<string>();
  const sharedFields = (tys: ReadonlyArray<Ty>): Record<string, Field> => {
    const first = tys[0];
    if (first === undefined || first.k !== "object") return {};
    const out: Record<string, Field> = {};
    for (const [n, f] of Object.entries(first.fields)) {
      if (f.optional) continue;
      const same = tys.every((t) => {
        const g = t.k === "object" ? t.fields[n] : undefined;
        return g !== undefined && !g.optional && fits(f.ty, g.ty, "S5").every((m) => !isError(m)) && fits(g.ty, f.ty, "S5").every((m) => !isError(m));
      });
      if (same) out[n] = f;
    }
    return out;
  };
  const obj = (fields: Record<string, Field>): Ty => ({ k: "object", fields, closed: false });
  for (const g of line.statements.filter((s): s is Gate => s._tag === "gate")) {
    if (g.as === undefined) continue;
    const gname = g.as.text;
    if (steps.has(gname)) {
      say("flow/duplicate-step", "error", g.as.span, `two steps are named \`${gname}\``);
      continue;
    }
    const kind = g.count.text === "all" ? "all" : g.count.text === "first" ? "first" : "count";
    const n = kind === "count" ? Number(g.count.text) : undefined;
    const members: Array<{ name: string; prog: Loaded }> = [];
    for (const m of g.members) {
      const e = steps.get(m.name.text);
      if (e === undefined) {
        say("flow/unknown-step", "error", m.name.span, `there is no step \`${m.name.text}\` on this line.${didYouMean(m.name.text, [...steps.keys()])}`);
        continue;
      }
      if (m.all && e.step.key === undefined) say("flow/gate-family", "error", m.name.span, `${m.name.text} is one step, not a family; \`[*]\` is for \`as ${m.name.text}[key]\` steps`, `list it as \`${m.name.text}\``);
      if (!m.all && e.step.key !== undefined) say("flow/gate-family", "error", m.name.span, `${m.name.text} is a family; a gate waits for all of it: \`all of (${m.name.text}[*])\``);
      if (e.prog) members.push({ name: m.name.text, prog: e.prog });
    }
    if (kind === "all" && !g.members.every((m) => m.all)) say("flow/gate-family", "error", g.count.span, "`all of` waits for a whole family: `all of (r[*]).approved as q { ... }`");
    if (kind === "count" && (!Number.isInteger(n) || n! < 1 || n! > members.length)) {
      say("flow/gate-count", "error", g.count.span, `a gate of ${g.members.length} steps cannot wait for ${g.count.text}`, `use a count from 1 to ${g.members.length}; to wait for every one use a block \`{ a.x & b.x -> ... }\``);
    }
    if (kind !== "first" && g.answer === undefined) {
      brokenGates.add(gname);
      const common = Object.keys(members[0]?.prog.answers ?? {}).filter((a) => members.every((m) => m.prog.answers[a]?.field !== undefined && m.prog.answers[a]!.field !== "run"));
      say("flow/gate-answer", "error", g.as.span, `a gate counts one answer: \`${kind === "all" ? "all of (r[*])" : `${g.count.text} of (${g.members.map((m) => m.name.text).join(", ")})`}.${common[0] ?? "approved"}\``, common.length ? `answers they all give: ${list(common)}` : undefined);
    }
    if (kind === "first" && g.answer !== undefined) say("flow/gate-answer", "error", g.answer.span, "a race takes the first answer of any kind; leave out `.answer`", "first of (r1, r2) as w { approved -> ..., changes -> ... }");
    if (g.stopOpen !== undefined && kind !== "first") say("flow/stop-open", "error", g.stopOpen, "`stop open` belongs to a race: `first of (...) as w stop open { ... }`");
    if (g.stopOpen !== undefined) {
      for (const m of members) {
        if (m.prog.inputs.drop === undefined) {
          say("flow/stop-needs-withdraw-input", "error", g.stopOpen, `${m.name} (${m.prog.pub.program}) has no input \`drop\`, so \`stop open\` cannot ask it to drop its work`, `its inputs: ${list(Object.keys(m.prog.inputs))}; leave out \`stop open\`, and its later answer is ignored`);
        }
      }
    }
    // what the gate answers
    const own = (m: { prog: Loaded }) => Object.entries(m.prog.answers).filter(([, a]) => a.field !== "run");
    const answers: Record<string, { field: string; ty: Ty }> = {};
    if (kind === "first") {
      for (const m of members) for (const [k, a] of own(m)) answers[k] ??= { field: "gate", ty: a.ty };
    } else {
      const counted = members.flatMap((m) => (g.answer && m.prog.answers[g.answer.text] ? [{ name: m.name, ty: m.prog.answers[g.answer.text]!.ty }] : []));
      for (const m of members) {
        if (g.answer && m.prog.answers[g.answer.text] === undefined) say("flow/unknown-answer", "error", g.answer.span, `${m.name} (${m.prog.pub.program}) never answers \`${g.answer.text}\`.${didYouMean(g.answer.text, Object.keys(m.prog.answers))}`, `its answers: ${list(own(m).map(([k]) => k))}`);
      }
      const item = counted[0]?.ty ?? obj({});
      const met =
        (options.gatePayload ?? "shared") === "shared"
          ? obj({ ...sharedFields(counted.map((c) => c.ty)), answers: { ty: { k: "array", items: item }, optional: false } })
          : obj(Object.fromEntries(counted.map((c) => [c.name, { ty: c.ty, optional: kind === "count" && n! < counted.length }])));
      answers.met = { field: "gate", ty: met };
      answers.unmet = { field: "gate", ty: obj({ answers: { ty: { k: "array", items: obj({}) }, optional: false } }) };
      if (kind === "all") answers.empty = { field: "gate", ty: obj({}) };
    }
    for (const m of members) for (const [k] of own(m)) consumed.add(`${m.name}.${k}`);
    const synthetic: Loaded = {
      pub: { program: `${kind} of`, by: "fabsh", version: "0", host: "fabsh", args: { schema: {}, defs: {} }, inputs: {}, outputs: {} },
      args: {},
      inputs: {},
      answers: { ...answers, ...Object.fromEntries(Object.entries(RESERVED).map(([k, ty]) => [k, { field: "run", ty }])) },
      progress: [],
      problems: [],
    };
    steps.set(gname, { step: { program: g.count, args: [], routes: g.routes, span: g.span }, prog: synthetic, name: g.as });
    flowGates.push({ name: gname, kind, ...(n !== undefined ? { n } : {}), of: g.members.map((m) => (m.all ? `${m.name.text}[*]` : m.name.text)), ...(g.answer ? { answer: g.answer.text } : {}), stopOpen: g.stopOpen !== undefined, gate: g });
  }

  // 3. an answer of a step on the line
  const answerOf = (stepName: string, kase: Word): Arm | undefined => {
    const entry = steps.get(stepName);
    if (entry?.prog === undefined) return undefined;
    const answer = entry.prog.answers[kase.text];
    if (answer === undefined) {
      if (entry.prog.progress.includes(kase.text)) {
        say("flow/progress-not-answer", "error", kase.span, `\`${kase.text}\` is progress in ${entry.prog.pub.program}, not an answer: no route takes it`, `its answers: ${list(Object.keys(entry.prog.answers))}`);
      } else {
        const names = Object.keys(entry.prog.answers);
        say("flow/unknown-answer", "error", kase.span, `${stepName} (${entry.prog.pub.program}) never answers \`${kase.text}\`.${didYouMean(kase.text, names)}`, `its answers: ${list(names)}`);
      }
      return undefined;
    }
    return { step: stepName, kase: kase.text, ty: answer.ty };
  };

  // 4. a mapping's type: each field from a path in the value, a `$name`, or a literal
  const typeOfExpr = (e: Expr, arms: ReadonlyArray<Arm>, join: boolean, need: Ty | undefined): { ty: Ty; optional: boolean } | undefined => {
    switch (e._tag) {
      case "text":
        // with no input to read it against (an end's mapping), a text is a string, not the one value it spells
        return { ty: need === undefined ? { k: "string" } : { k: "string", values: [e.word.text] }, optional: false };
      case "number":
        return { ty: need === undefined ? { k: "number", integer: !e.word.text.includes(".") } : literal(e.word), optional: false };
      case "var":
        constrain(e.name.text, need ?? { k: "opaque", why: "a `$name` with no field to take its type from" }, e.span);
        return { ty: need ?? { k: "opaque", why: "unknown" }, optional: false };
      case "record": {
        const r = typeOfMapping(e.map, arms, join, need);
        return r.failed.length ? undefined : { ty: r.ty, optional: false };
      }
      case "list": {
        const items = e.items.map((x) => typeOfExpr(x, arms, join, need?.k === "array" ? need.items : undefined));
        if (items.some((x) => x === undefined)) return undefined;
        const kinds = new Set(items.map((x) => rough(x!.ty)));
        if (kinds.size > 1) {
          say("flow/mapping-list", "error", e.span, `a list's items must be one kind; these are ${[...kinds].join(", ")}`);
          return undefined;
        }
        return { ty: { k: "array", items: items.length === 1 ? items[0]!.ty : { k: "or", of: items.map((x) => x!.ty) } }, optional: items.some((x) => x!.optional) };
      }
      case "path": {
        let parts = [...e.parts];
        let cur: Ty;
        let label: string;
        if (join) {
          const head = parts[0] as Word;
          const arm = arms.find((a) => a.step === head.text);
          if (arm === undefined) {
            say("flow/mapping-path", "error", head.span, `in a join, a path starts with one of its steps: ${list(arms.map((a) => a.step))}`);
            return undefined;
          }
          cur = arm.ty;
          label = `${arm.step}.${arm.kase}`;
          parts = parts.slice(1);
        } else {
          cur = arms[0]!.ty;
          label = `${arms[0]!.step}.${arms[0]!.kase}`;
        }
        let each = 0;
        let optional = false;
        let walked = "";
        for (const part of parts) {
          if ("each" in part) {
            if (cur.k !== "array") {
              say("flow/mapping-path", "error", part.each, `\`[]\` reads each item of a list; ${walked || label} is ${show(cur)}`);
              return undefined;
            }
            cur = cur.items;
            each++;
            walked += "[]";
            continue;
          }
          if (cur.k !== "object") {
            say("flow/mapping-path", "error", part.span, `${walked || label} is ${show(cur)}, which has no fields`);
            return undefined;
          }
          const f: Field | undefined = cur.fields[part.text];
          const gate = !join && walked === "" ? flowGates.find((g) => g.name === arms[0]!.step) : undefined;
          if (f === undefined && gate !== undefined && gate.of.some((o) => o.replace("[*]", "") === part.text)) {
            say("flow/gate-path", "error", part.span, `${part.text} may not be one of the steps that answered, so ${label} has no \`${part.text}\` of its own`, `read a field every counted answer has: ${list(Object.keys(cur.fields).filter((k) => k !== "answers"))}; or \`answers\`, the list of them`);
            return undefined;
          }
          if (f === undefined) {
            const names = Object.keys(cur.fields);
            say("flow/mapping-path", "error", part.span, `${walked ? `${label} ${walked}` : label} has no field \`${part.text}\`.${didYouMean(part.text, names)}`, `its fields: ${list(names)}`);
            return undefined;
          }
          if (f.optional) {
            if (each > 0) {
              say("flow/mapping-path", "error", part.span, `\`${part.text}\` may be missing in some items, so the list would have holes`);
              return undefined;
            }
            optional = true;
          }
          cur = f.ty;
          walked = walked ? `${walked}.${part.text}` : part.text;
        }
        for (let n = 0; n < each; n++) cur = { k: "array", items: cur };
        return { ty: cur, optional };
      }
    }
  };

  const typeOfMapping = (map: Mapping, arms: ReadonlyArray<Arm>, join: boolean, need: Ty | undefined): { ty: Ty; failed: ReadonlyArray<string> } => {
    const fields: Record<string, Field> = {};
    const failed: Array<string> = [];
    for (const { name, expr } of map.fields) {
      if (name.text in fields) {
        say("flow/mapping-twice", "error", name.span, `the mapping gives \`${name.text}\` twice`);
        continue;
      }
      const want = need?.k === "object" ? need.fields[name.text]?.ty : undefined;
      const r = typeOfExpr(expr, arms, join, want);
      if (r === undefined) {
        failed.push(name.text);
        continue;
      }
      fields[name.text] = { ty: r.ty, optional: r.optional };
      // a mapping that takes another field while the value has its own field of this name: maybe two are swapped
      const own = !join && arms[0]!.ty.k === "object" ? arms[0]!.ty.fields[name.text] : undefined;
      if (own !== undefined && expr._tag === "path" && expr.parts.length === 1 && (expr.parts[0] as Word).text !== name.text) {
        say("flow/mapping-swap", "warning", expr.span, `\`${name.text}\` takes \`${(expr.parts[0] as Word).text}\`, and the value has its own \`${name.text}\``, `if that is meant, keep it; if not, write \`${name.text}\` alone`);
      }
    }
    return { ty: { k: "object", fields, closed: false }, failed };
  };

  // 5. a route: resolve its target, type what it sends, and check that it fits
  const sendTo = (t: Target, arms: ReadonlyArray<Arm>, join: boolean, route: Route): Send | undefined => {
    if (t.map && (strategy === "S1" || strategy === "S2" || strategy === "S3")) {
      say("flow/no-mapping", "error", t.map.span, `${strategy} has no mapping: a route sends the answer as it is`);
      return undefined;
    }
    const plain = arms[0]!.ty;
    if (t._tag === "end") {
      const mapped = t.map ? typeOfMapping(t.map, arms, join, undefined) : undefined;
      if (mapped?.failed.length) return undefined;
      const value = mapped?.ty ?? plain;
      ends[t.word.text as "done" | "stopped"].push({ ty: value, span: t.span });
      routes.push({ from: arms, to: { _tag: "end", end: t.word.text as "done" | "stopped" }, ...(t.map ? { map: t.map } : {}), join, value, span: route.span });
      return { to: t.word.text, ...(t.map ? { map: mapData(t.map) } : {}), ...(route.max ? { max: Number(route.max.text) } : {}) };
    }
    const target = steps.get(t.step.text);
    if (target === undefined) {
      say("flow/unknown-step", "error", t.step.span, `there is no step \`${t.step.text}\` on this line.${didYouMean(t.step.text, [...steps.keys()])}`);
      return undefined;
    }
    if (target.prog === undefined) return undefined;
    const input = target.prog.inputs[t.input.text];
    if (input === undefined) {
      const names = Object.keys(target.prog.inputs);
      say("flow/unknown-input", "error", t.input.span, `${t.step.text} (${target.prog.pub.program}) has no input \`${t.input.text}\`.${didYouMean(t.input.text, names)}`, `its inputs: ${list(names)}`);
      return undefined;
    }
    const to = `${t.step.text}.${t.input.text}`;
    // a family is sent to with the list that names its keys; a plain step is not
    let each: ReadonlyArray<string> | undefined;
    if (target.step.key !== undefined && t.each === undefined) {
      say("flow/family-send", "error", t.step.span, `${t.step.text} is a family, one step per key; say which keys`, `write \`${t.step.text}[owners].${t.input.text}\`, with \`owners\` a list in the answer`);
    }
    if (target.step.key === undefined && t.each !== undefined) {
      say("flow/family-send", "error", t.each.span, `${t.step.text} is one step, not a family`, `write \`${t.step.text}.${t.input.text}\`, or declare it with \`as ${t.step.text}[key]\``);
    }
    if (target.step.key !== undefined && t.each !== undefined) {
      const listed = typeOfExpr(t.each, arms, join, undefined);
      const keyTy = familyKeys.get(t.step.text);
      if (listed !== undefined && listed.ty.k !== "array") say("flow/family-send", "error", t.each.span, `\`${t.step.text}[...]\` needs a list of keys; this is ${show(listed.ty)}`, `lists in ${arms[0]!.step}.${arms[0]!.kase}: ${list(Object.entries(arms[0]!.ty.k === "object" ? arms[0]!.ty.fields : {}).filter(([, f]) => f.ty.k === "array").map(([k]) => k))}`);
      else if (listed !== undefined && listed.ty.k === "array" && keyTy !== undefined) {
        const bad = fits(listed.ty.items, keyTy, "S5").filter(isError);
        if (bad.length) say("flow/family-key", "error", t.each.span, `each key must be ${show(keyTy)} (what ${t.step.text} reads); this list holds ${show(listed.ty.items)}`);
      }
      each = t.each._tag === "path" ? t.each.parts.map((x) => ("each" in x ? "[]" : x.text)) : undefined;
    }
    if (t.map && input.k === "object") {
      for (const f of t.map.fields) {
        if (input.fields[f.name.text] === undefined) {
          say("flow/unknown-field", "error", f.name.span, `${to} has no field \`${f.name.text}\`.${didYouMean(f.name.text, Object.keys(input.fields))}`, `its fields: ${list(Object.keys(input.fields))}; the mapping sends exactly the fields the input has`);
        }
      }
    }
    const mapped = t.map ? typeOfMapping(t.map, arms, join, input) : undefined;
    const value = mapped?.ty ?? plain;
    // resolved even when part of its mapping does not type, so a test can still run it and see what arrives
    routes.push({
      from: arms,
      to: { _tag: "input", step: t.step.text, input: t.input.text, ty: input, program: target.prog },
      ...(t.map ? { map: t.map } : {}),
      join,
      value,
      span: route.span,
    });
    const from = join ? arms.map((a) => `${a.step}.${a.kase}`).join(" & ") : `${arms[0]!.step}.${arms[0]!.kase}`;
    // a field whose mapping did not type was reported already; the rest of the route is still checked
    const failed = new Set(mapped?.failed ?? []);
    const found: Array<Mismatch> = fits(value, input, strategy).filter((m) => !failed.has(m.path.split(/[.[(]/)[0]!));
    const errors = found.filter(isError);
    if (errors.length) {
      const code = errors.some((m) => m.kind === "meaning") ? "flow/route-meaning" : errors.some((m) => m.kind === "name") ? "flow/route-name" : errors.some((m) => m.kind === "unreadable") ? "flow/route-unreadable" : "flow/route-shape";
      const canMap = strategy === "S4" || strategy === "S5";
      const failing = new Set(errors.map((m) => m.path.split(/[.[(]/)[0]!).filter((x) => x !== ""));
      const hint = canMap ? suggestMapping(join ? { k: "object", fields: {}, closed: false } : plain, input, strategy, join ? arms : undefined, t.map ? failing : undefined) : undefined;
      const optionalOnly = errors.every((m) => m.says.endsWith("may leave it out"));
      const hintText = optionalOnly
        ? `${[...failing].join(", ")} may be missing in ${from}, and nothing in a line can fill a missing value: ask its author to make it required, or put a program between them that does`
        : hint === undefined
          ? canMap
            ? undefined
            : `${strategy} cannot map fields: put a program between them that converts the value`
          : !hint.open
            ? `map it: \`${to} ${hint.text}\``
            : errors.some((m) => m.kind === "meaning") && hint.choices.length === 0
              ? `nothing in ${from} means what ${to} needs; put a program between them that converts it`
              : `map it: \`${to} ${hint.text}\`${hint.choices.length ? `; ${hint.choices.join("; ")}` : `; nothing in ${from} fits a ???`}`;
      say(code, "error", route.span, `${from} does not fit ${to}: ${errors.map((m) => m.says).join("; ")}`, hintText);
    }
    for (const w of found.filter((m) => m.kind === "refine")) {
      say("flow/route-refine", "warning", route.span, `${from} -> ${to}: ${w.says}`, `${t.step.text} checks it when the message arrives; a value that fails stops the route with an error that names this route`);
    }
    for (const w of found.filter((m) => m.kind === "unchecked")) say("flow/route-unchecked", "warning", route.span, `${from} -> ${to}: ${w.says}`);
    return { to, ...(t.map ? { map: mapData(t.map) } : {}), ...(route.max ? { max: Number(route.max.text) } : {}), ...(each ? { each } : {}) };
  };

  // 6. routes in a step's braces, then join blocks
  const routed = new Set<string>();
  const joins: Array<FlowData["joins"][number]> = [];
  for (const statement of line.statements) {
    if (statement._tag === "chain") {
      for (const step of statement.steps) {
        const name = (step.as ?? step.program).text;
        if (steps.get(name)?.step !== step || steps.get(name)?.prog === undefined) continue;
        for (const route of step.routes) {
          const arm = answerOf(name, route.when[0]!.case);
          if (arm === undefined) continue;
          routed.add(`${name}.${arm.kase}`);
          if (arm.kase === "limit") limitRouted.add(name);
          if (route.max) capped.push({ name, span: route.span, kase: arm.kase });
          const to = route.to.map((t) => sendTo(t, [arm], false, route)).filter((x): x is Send => x !== undefined);
          flowSteps[name]!.on[arm.kase] = to;
        }
      }
      continue;
    }
    if (statement._tag === "gate") {
      const g = flowGates.find((x) => x.gate === statement);
      if (g === undefined) continue;
      g.on = {};
      if (brokenGates.has(g.name)) {
        for (const route of statement.routes) routed.add(`${g.name}.${route.when[0]!.case.text}`);
        continue;
      }
      for (const route of statement.routes) {
        const arm = answerOf(g.name, route.when[0]!.case);
        if (arm === undefined) continue;
        routed.add(`${g.name}.${arm.kase}`);
        if (arm.kase === "limit") limitRouted.add(g.name);
        g.on[arm.kase] = route.to.map((t) => sendTo(t, [arm], false, route)).filter((x): x is Send => x !== undefined);
      }
      continue;
    }
    if (statement._tag === "args") continue;
    for (const route of statement.routes) {
      const arms: Array<Arm> = [];
      for (const w of route.when) {
        if (w.step === undefined) continue;
        if (!steps.has(w.step.text)) {
          say("flow/unknown-step", "error", w.step.span, `there is no step \`${w.step.text}\` on this line.${didYouMean(w.step.text, [...steps.keys()])}`);
          continue;
        }
        const arm = answerOf(w.step.text, w.case);
        if (arm) arms.push(arm);
      }
      if (arms.length !== route.when.length) continue;
      for (const a of arms) routed.add(`${a.step}.${a.kase}`);
      // the join keeps answers by push: it needs the field in each arm that names the push
      let key: string | undefined;
      if (strategy === "S5") {
        const meaningsIn = (ty: Ty) =>
          ty.k === "object" ? Object.entries(ty.fields).flatMap(([n, f]) => (meaningOf(f.ty) && !f.optional ? [{ n, m: meaningOf(f.ty)! }] : [])) : [];
        const per = arms.map((a) => meaningsIn(a.ty));
        const shared = [...new Set(per[0]!.map((x) => x.m))].filter((m) => per.every((fs) => fs.filter((x) => x.m === m).length === 1));
        if (shared.length === 1) key = arms.map((a, i) => `${a.step}.${per[i]!.find((x) => x.m === shared[0])!.n}`).join(" = ");
        else {
          say("flow/join-key", "error", route.span, shared.length === 0 ? "a join keeps answers by push, and no meaning is in every arm once" : `a join keeps answers by one meaning, and every arm has ${list(shared)}`, "give each arm's push field a meaning, such as `git.commit`");
        }
      } else {
        const lacking = arms.filter((a) => a.ty.k !== "object" || a.ty.fields.head === undefined);
        if (lacking.length) {
          say("flow/join-key", "error", route.span, `a join keeps answers by push, and reads each arm's \`head\`; ${lacking.map((a) => `${a.step}.${a.kase}`).join(", ")} has no head`, `${strategy} cannot say which field is the push in each arm`);
        } else key = arms.map((a) => `${a.step}.head`).join(" = ");
      }
      const to = route.to.map((t) => sendTo(t, arms, true, route)).filter((x): x is Send => x !== undefined);
      if (key) joins.push({ when: arms.map((a) => `${a.step}.${a.kase}`), key, to });
    }
  }

  // 7. answers no route takes (D14: an error for the card's own answers when `unrouted` says so; D27: a cap with no `limit`)
  for (const [name, { prog, step }] of steps) {
    if (prog === undefined) continue;
    for (const [kase, a] of Object.entries(prog.answers)) {
      if (a.field === "run" || routed.has(`${name}.${kase}`) || consumed.has(`${name}.${kase}`)) continue;
      const stoppedTy = ends.stopped[0]?.ty;
      const fill = options.script && stoppedTy ? suggestMapping(a.ty, stoppedTy, "S5") : undefined;
      const fix = `add \`${kase} -> stopped${fill ? ` ${fill.text}` : ""}\`, which does what the run does now, said out loud`;
      say("flow/unrouted-answer", options.unrouted ?? (options.strictAnswers ? "error" : "warning"), (step.as ?? step.program).span, `no route takes ${name}.${kase}; when it comes, the run stops there`, fix);
    }
  }
  for (const c of capped) {
    if (!limitRouted.has(c.name)) {
      say("flow/unrouted-limit", "warning", c.span, `\`${c.kase} max\` has no route for \`limit\`; when the fixes run out the run stops there`, `add \`limit -> stopped\` to ${c.name}`);
      limitRouted.add(c.name);
    }
  }

  // 7b. D6: two routes from branches of one `&` split into one step run it twice; a join is a block or a gate
  {
    const edges = new Map<string, Array<{ to: string; span: Span }>>();
    for (const r of routes) {
      if (r.join) continue;
      const to = r.to._tag === "input" ? r.to.step : r.to.end === "done" ? "done" : undefined;
      if (to === undefined) continue;
      const from = r.from[0]!.step;
      edges.set(from, [...(edges.get(from) ?? []), { to, span: r.span }]);
    }
    for (const statement of line.statements) {
      if (statement._tag !== "chain") continue;
      for (const step of statement.steps) {
        const source = (step.as ?? step.program).text;
        for (const route of step.routes) {
          const heads = route.to.flatMap((t) => (t._tag === "input" ? [t.step.text] : []));
          if (heads.length < 2) continue;
          const reach = heads.map((h) => {
            const seen = new Map<string, Span>();
            const queue = [h];
            seen.set(h, route.span);
            while (queue.length) {
              const at = queue.shift()!;
              for (const e of edges.get(at) ?? []) {
                if (seen.has(e.to)) continue;
                seen.set(e.to, e.span);
                // a route back into the split's own step is a target too (two `changes -> b.fix` run b.fix twice), but is not followed
                if (e.to !== source) queue.push(e.to);
              }
            }
            return seen;
          });
          const reported = new Set<string>();
          for (let a = 0; a < reach.length; a++) {
            for (let b = a + 1; b < reach.length; b++) {
              for (const [s, span] of reach[b]!) {
                if (!reach[a]!.has(s) || reported.has(s)) continue;
                reported.add(s);
                const down = [s];
                while (down.length) for (const e of edges.get(down.pop()!) ?? []) if (!reported.has(e.to)) (reported.add(e.to), down.push(e.to));
                say("flow/merge-after-split", "error", span, `${s} is reached from ${heads[a]} and from ${heads[b]}, which start at the same \`&\` (${source}.${route.when[0]!.case.text}); two routes into one step run it twice`, `to wait for both, use a block \`{ ${heads[a]}.<answer> & ${heads[b]}.<answer> -> ... }\`; to take whichever comes first, use \`first of (${heads[a]}, ${heads[b]}) as w { ... }\``);
              }
            }
          }
        }
      }
    }
  }

  // 8. a `$name` must have one type wherever it is used, and (D15) be on the `args` line when there is one
  const TYPES: Record<string, Ty> = { integer: { k: "number", integer: true }, number: { k: "number", integer: false }, string: { k: "string" }, boolean: { k: "boolean" } };
  const declared = new Map<string, { ty: Ty; span: Span }>();
  const argLines = line.statements.filter((s) => s._tag === "args");
  for (const s of argLines) {
    if (s._tag !== "args") continue;
    for (const a of s.args) {
      const ty = TYPES[a.type.text];
      if (ty === undefined) say("flow/arg-type", "error", a.type.span, `\`${a.type.text}\` is not an arg type`, "an arg type is integer, number, string or boolean");
      else if (declared.has(a.name.text)) say("flow/arg-twice", "error", a.name.span, `the args line names \`--${a.name.text}\` twice`);
      else declared.set(a.name.text, { ty, span: a.name.span });
    }
  }
  const varTypes: Record<string, Ty> = {};
  for (const [name, uses] of vars) {
    const first = uses[0]!;
    for (const other of uses.slice(1)) {
      const a = fits(first.ty, other.ty, "S3").filter(isError);
      const b = fits(other.ty, first.ty, "S3").filter(isError);
      if (a.length || b.length) {
        say("flow/var-kind", "error", other.span, `\`$${name}\` is ${show(first.ty)} at column ${first.span[0] + 1} and ${show(other.ty)} here; one name, one type`);
      }
    }
    const decl = declared.get(name);
    if (decl === undefined && (argLines.length > 0 || (options.argsLine === "required" && options.script))) {
      say("flow/arg-undeclared", "error", first.span, `\`$${name}\` is not on the args line`, argLines.length ? `add \`--${name} ${first.ty.k === "number" ? (first.ty.integer ? "integer" : "number") : "string"}\` to the args line` : `start the line with \`args --${name} ${first.ty.k === "number" ? (first.ty.integer ? "integer" : "number") : "string"} ;\``);
    }
    if (decl !== undefined) {
      const a = fits(decl.ty, first.ty, "S3").filter(isError);
      if (a.length) say("flow/var-kind", "error", first.span, `\`$${name}\` is declared ${show(decl.ty)}, and here it must be ${show(first.ty)}`);
    }
    varTypes[name] = decl?.ty ?? first.ty;
  }
  // with `$` for both, a family key and a script arg of one name would be two things in one spelling: refuse it
  if ((options.keySign ?? "bare") === "dollar") {
    for (const { step } of steps.values()) {
      if (step.key !== undefined && declared.has(step.key.text)) {
        say("flow/key-shadows-arg", "error", step.key.span, `\`$${step.key.text}\` is the script's arg and also this family's key; one name, two things`, `rename the key: \`as ${(step.as ?? step.program).text}[${step.key.text}_]\`, or the arg`);
      }
    }
  }
  for (const [name, d] of declared) {
    if (!vars.has(name)) say("flow/arg-unused", "warning", d.span, `\`--${name}\` is on the args line and no step reads \`$${name}\``);
    varTypes[name] ??= d.ty;
  }

  // 9. a script's ends: each has one shape, so a script that uses this one knows what it gets
  for (const end of options.script ? (["done", "stopped"] as const) : []) {
    const all = ends[end];
    for (const other of all.slice(1)) {
      const a = fits(all[0]!.ty, other.ty, "S5").filter(isError);
      const b = fits(other.ty, all[0]!.ty, "S5").filter(isError);
      if (a.length || b.length) {
        say("flow/end-shape", "error", other.span, `this route ends the run with ${show(other.ty)}, and another ends it with ${show(all[0]!.ty)}; \`${end}\` has one shape`, `map both to one shape: \`${end} { ... }\``);
      }
    }
  }

  const start = allSteps[0];
  const uses = Object.fromEntries([...steps.values()].flatMap(({ prog }) => (prog ? [[prog.pub.program, prog.pub.version]] : [])));
  const flow: FlowData | undefined = start
    ? {
        start: (start.as ?? start.program).text,
        uses,
        ...(declared.size ? { args: Object.fromEntries([...declared].map(([k, v]) => [k, show(v.ty)])) } : {}),
        steps: flowSteps,
        gates: flowGates.map(({ gate: _g, on, ...rest }) => ({ ...rest, on: on ?? {} })),
        joins,
      }
    : undefined;
  return { diagnostics, routes, ...(flow ? { flow } : {}), vars: varTypes, ends };
};

/** Prints a diagnostic under its line, with a caret, the way a compiler does. */
export const render = (text: string, d: Diagnostic): string => {
  const [from, to] = d.span;
  const lineStart = text.lastIndexOf("\n", from - 1) + 1;
  const lineEnd = text.indexOf("\n", from) === -1 ? text.length : text.indexOf("\n", from);
  const shown = text.slice(lineStart, lineEnd);
  const width = Math.max(1, Math.min(to, lineEnd) - from);
  return [
    `${d.severity} ${d.code} at column ${from - lineStart + 1}: ${d.message}`,
    `  ${shown}`,
    `  ${" ".repeat(from - lineStart)}${"^".repeat(width)}`,
    ...(d.hint ? [`  hint: ${d.hint}`] : []),
  ].join("\n");
};
