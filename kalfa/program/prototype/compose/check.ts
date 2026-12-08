// PROTOTYPE, throwaway, never merged. The route checker for programs by different people: a line plus published
// declarations (JSON, any language) to diagnostics, flow data and, for a script, the script's own declaration.
// Pure: no Effect, no handlers, nothing loaded but JSON. The strategy (fits.ts) is a switch, so one line can be
// checked five ways and the answers compared.
import { type Expr, type Mapping, parse, type Route, type Span, type Step, type Target, type Word } from "../fabsh/parse.ts";
import { fits, isError, type Mismatch, type Strategy } from "./fits.ts";
import type { Loaded } from "./published.ts";
import { type Field, show, type Ty } from "./ty.ts";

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
}

export interface FlowData {
  readonly start: string;
  readonly uses: Readonly<Record<string, string>>;
  readonly steps: Readonly<Record<string, { readonly run: string; readonly args: Readonly<Record<string, unknown>>; readonly on: Readonly<Record<string, ReadonlyArray<Send>>> }>>;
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
}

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
    for (const p of parsed.problems) say("flow/syntax", "error", p.span, `${p.message}; found ${p.found}`);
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
  const flowSteps: Record<string, { run: string; args: Record<string, unknown>; on: Record<string, Array<Send>> }> = {};
  for (const [name, { step, prog }] of steps) {
    if (prog === undefined) continue;
    const args: Record<string, unknown> = {};
    for (const arg of step.args) {
      const field = prog.args[arg.name.text];
      if (field === undefined) {
        say("flow/unknown-arg", "error", arg.name.span, `${prog.pub.program} takes no \`--${arg.name.text}\`.${didYouMean(arg.name.text, Object.keys(prog.args)).replace("`", "`--")}`, `its args: ${list(Object.keys(prog.args).map((a) => `--${a}`))}`);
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
    flowSteps[name] = { run: `${prog.pub.program}@${prog.pub.version}`, args, on: {} };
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
        return { ty: { k: "string", values: [e.word.text] }, optional: false };
      case "number":
        return { ty: literal(e.word), optional: false };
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
      return { to: t.word.text, ...(t.map ? { map: mapData(t.map) } : {}) };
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
    const to = `${t.step.text}.${t.input.text}`;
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
    return { to, ...(t.map ? { map: mapData(t.map) } : {}) };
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
          const to = route.to.map((t) => sendTo(t, [arm], false, route)).filter((x): x is Send => x !== undefined);
          flowSteps[name]!.on[arm.kase] = to;
        }
      }
      continue;
    }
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

  // 7. answers no route takes
  for (const [name, { prog, step }] of steps) {
    if (prog === undefined) continue;
    for (const [kase, a] of Object.entries(prog.answers)) {
      if (a.field === "run" || routed.has(`${name}.${kase}`)) continue;
      say("flow/unrouted-answer", options.strictAnswers ? "error" : "warning", (step.as ?? step.program).span, `no route takes ${name}.${kase}; when it comes, the run stops there`);
    }
  }

  // 8. a `$name` must have one type wherever it is used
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
    varTypes[name] = first.ty;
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
  const flow = start ? { start: (start.as ?? start.program).text, uses, steps: flowSteps, joins } : undefined;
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
