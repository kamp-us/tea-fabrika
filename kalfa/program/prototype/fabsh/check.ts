// PROTOTYPE, throwaway, never merged. fabsh's checker: a parsed line plus the programs' declarations, to flow data or
// to problems. Pure: it reads only declarations (args schema, inputs by tag, output fields), never a handler.
// Each problem names its column range, what was expected and what was found, at the route, with both ends named.
import { Exit, Schema } from "effect";
import type * as Program from "../variant-a-program.ts";
import type { Line, Problem, Route, Span, Step, Target, Word } from "./parse.ts";

export interface FlowRoute {
  readonly to: ReadonlyArray<string>;
  readonly max?: number;
}

export interface FlowStep {
  readonly run: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly watch: string | null;
  readonly on: Readonly<Record<string, FlowRoute>>;
}

export interface Flow {
  readonly start: string;
  readonly steps: Readonly<Record<string, FlowStep>>;
  readonly joins: ReadonlyArray<{ readonly when: ReadonlyArray<string>; readonly to: ReadonlyArray<string>; readonly max?: number }>;
}

export type Checked =
  | { readonly _tag: "ok"; readonly flow: Flow; readonly warnings: ReadonlyArray<Problem> }
  | { readonly _tag: "problems"; readonly problems: ReadonlyArray<Problem>; readonly warnings: ReadonlyArray<Problem> };

// ── schema helpers: read a declaration's shapes ────────────────────────────

/** The fields of a tagged struct, without `_tag`. */
const fieldsOf = (schema: any): Record<string, any> => {
  const { _tag, ...rest } = schema?.fields ?? {};
  return rest;
};

/** The kind of a field's schema, enough to compare two fields: String, Number, Array<String> and so on. */
const kind = (ast: any): string =>
  ast?._tag === "Arrays" ? `Array<${(ast.rest ?? []).map(kind).join(" | ")}>` : String(ast?._tag);

const shape = (schema: any): string =>
  `{ ${Object.entries(fieldsOf(schema))
    .map(([k, f]) => `${k}: ${kind(f.ast)}`)
    .join(", ")} }`;

/** The output fields of a program whose schema is a tagged union, each with its cases. */
const answerFields = (decl: Program.Any): Array<{ field: string; cases: Record<string, any> }> =>
  Object.entries(decl.schemas.outputs)
    .filter(([, s]) => (s as any).cases !== undefined)
    .map(([field, s]) => ({ field, cases: (s as any).cases }));

const findCase = (decl: Program.Any, kase: string) =>
  answerFields(decl).flatMap(({ field, cases }) => (kase in cases ? [{ field, schema: cases[kase] }] : []));

/** The tag a program's output field starts in: progress, by the prototype's rule, never an answer. */
const startTag = (decl: Program.Any, field: string): string | undefined =>
  (decl.outputs as Record<string, any>)[field]?.defaultValue()?._tag;

// ── words for problems ─────────────────────────────────────────────────────

const distance = (a: string, b: string): number => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
};

const suggest = (word: string, options: ReadonlyArray<string>): string => {
  const close = options.filter((o) => distance(word, o) <= 2).sort((x, y) => distance(word, x) - distance(word, y));
  return close.length ? ` Did you mean \`${close[0]}\`?` : "";
};

const oneOf = (options: ReadonlyArray<string>, mark = "`") =>
  options.length === 0 ? "nothing" : `one of ${options.map((o) => `${mark}${o}${mark}`).join(", ")}`;

const valueOf = (raw: string): unknown => (/^\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw);

// ── the checker ────────────────────────────────────────────────────────────

export const check = (line: Line, programs: ReadonlyMap<string, Program.Any>): Checked => {
  const problems: Array<Problem> = [];
  const warnings: Array<Problem> = [];
  const problem = (span: Span, message: string, expected: string, found: string) =>
    problems.push({ span, message, expected, found });

  // 1. every step, by its name: `as name`, or the program's name
  const steps = new Map<string, { step: Step; decl: Program.Any | undefined; name: Word }>();
  const allSteps = line.statements.flatMap((s) => (s._tag === "chain" ? s.steps : []));
  for (const step of allSteps) {
    const name = step.as ?? step.program;
    const decl = programs.get(step.program.text);
    if (decl === undefined) {
      problem(
        step.program.span,
        `there is no program \`${step.program.text}\`.${suggest(step.program.text, [...programs.keys()])}`,
        oneOf([...programs.keys()]),
        `\`${step.program.text}\``,
      );
    }
    if (steps.has(name.text)) {
      const first = steps.get(name.text)!.name;
      problem(
        name.span,
        `two steps are named \`${name.text}\`; the first is at column ${first.span[0] + 1}`,
        "a name no other step on the line has",
        `\`${name.text}\` again`,
      );
      continue;
    }
    steps.set(name.text, { step, decl, name });
  }

  // 2. inputs and args of each step
  const flowSteps: Record<string, { run: string; args: Record<string, unknown>; watch: string | null; on: Record<string, FlowRoute> }> = {};
  for (const [name, { step, decl }] of steps) {
    if (decl === undefined) continue;
    if (step.input !== undefined && !(step.input.text in decl.schemas.inputs)) {
      const inputs = Object.keys(decl.schemas.inputs);
      problem(
        step.input.span,
        `${decl.name} has no input \`${step.input.text}\`.${suggest(step.input.text, inputs)}`,
        `an input of ${decl.name}: ${oneOf(inputs)}`,
        `\`${step.input.text}\``,
      );
    }
    const argFields = Object.keys((decl.schemas.args as any).fields ?? {});
    const args: Record<string, unknown> = {};
    for (const arg of step.args) {
      if (!argFields.includes(arg.name.text)) {
        problem(
          arg.name.span,
          `${decl.name} takes no arg \`--${arg.name.text}\`.${suggest(arg.name.text, argFields).replace("`", "`--")}`,
          `an arg of ${decl.name}: ${oneOf(argFields.map((a) => `--${a}`))}`,
          `\`--${arg.name.text}\``,
        );
        continue;
      }
      args[arg.name.text] = valueOf(arg.value.text);
    }
    const decoded = Schema.decodeUnknownExit(decl.schemas.args as any)(args);
    if (Exit.isFailure(decoded)) {
      const bad = step.args.find((a) => argFields.includes(a.name.text) && typeof valueOf(a.value.text) !== kindOfArg(decl, a.name.text));
      const missing = argFields.filter((f) => !(f in args));
      if (bad) {
        problem(
          bad.value.span,
          `\`--${bad.name.text}\` of ${decl.name} must be a ${kindOfArg(decl, bad.name.text)}`,
          `a ${kindOfArg(decl, bad.name.text)}`,
          `\`${bad.value.text}\``,
        );
      } else if (missing.length) {
        problem(step.program.span, `${decl.name} needs ${oneOf(missing.map((m) => `--${m}`))}`, missing.map((m) => `--${m}`).join(" "), "nothing");
      }
    }
    const watch = decl.main?.split(".")[0] ?? null;
    flowSteps[name] = { run: decl.name, args, watch, on: {} };
  }

  // 3. a target: an end, or an input of a step on the line; and the value that arrives there must fit it
  const resolveTarget = (t: Target, from: { stepName: string; field: string; kase: string; schema: any }, at: Span): string | undefined => {
    if (t._tag === "end") return t.word.text;
    const target = steps.get(t.step.text);
    if (target === undefined) {
      problem(t.step.span, `there is no step \`${t.step.text}\` on this line.${suggest(t.step.text, [...steps.keys()])}`, oneOf([...steps.keys()]), `\`${t.step.text}\``);
      return undefined;
    }
    if (target.decl === undefined) return undefined;
    const input = target.decl.schemas.inputs[t.input.text];
    if (input === undefined) {
      const inputs = Object.keys(target.decl.schemas.inputs).filter((i) => i !== "started");
      problem(
        t.input.span,
        `${t.step.text} (${target.decl.name}) has no input \`${t.input.text}\`.${suggest(t.input.text, inputs)}`,
        `an input of ${target.decl.name}: ${oneOf(inputs)}`,
        `\`${t.input.text}\``,
      );
      return undefined;
    }
    const need = fieldsOf(input);
    const have = fieldsOf(from.schema);
    const misses = Object.entries(need).filter(([k, f]) => !(k in have) || kind(have[k].ast) !== kind(f.ast));
    if (misses.length) {
      problem(
        at,
        `${from.stepName}.${from.kase} does not fit ${t.step.text}.${t.input.text}: ${misses
          .map(([k, f]) => (k in have ? `${k} is ${kind(have[k].ast)}, not ${kind(f.ast)}` : `it has no ${k}`))
          .join("; ")}`,
        `${t.step.text}.${t.input.text} takes ${shape(input)}`,
        `${from.stepName}.${from.kase} gives ${shape(from.schema)}`,
      );
    }
    return `${t.step.text}.${t.input.text}`;
  };

  const caseOf = (stepName: string, kase: Word) => {
    const entry = steps.get(stepName);
    if (entry?.decl === undefined) return undefined;
    const found = findCase(entry.decl, kase.text);
    if (found.length === 0) {
      const cases = answerFields(entry.decl).flatMap(({ cases }) => Object.keys(cases));
      problem(
        kase.span,
        `${stepName} (${entry.decl.name}) never answers \`${kase.text}\`.${suggest(kase.text, cases)}`,
        `an answer of ${entry.decl.name}: ${oneOf(cases)}`,
        `\`${kase.text}\``,
      );
      return undefined;
    }
    return { stepName, field: found[0]!.field, kase: kase.text, schema: found[0]!.schema };
  };

  const capOf = (route: Route): number | undefined => {
    if (route.max === undefined) return undefined;
    const n = Number(route.max.text);
    if (!Number.isInteger(n) || n < 1) problem(route.max.span, "`max` must be a whole number of at least 1", "1, 2, 3 and so on", `\`${route.max.text}\``);
    return n;
  };

  // 4. routes: `|`, a step's braces, and join blocks
  const routed = new Set<string>();
  const joins: Array<Flow["joins"][number]> = [];
  for (const statement of line.statements) {
    if (statement._tag === "chain") {
      statement.steps.forEach((step, i) => {
        const name = (step.as ?? step.program).text;
        const entry = steps.get(name);
        if (entry?.decl === undefined || entry.step !== step) return;
        // `|`: the left step's declared main answer goes to the named input of the right step
        const next = statement.steps[i + 1];
        // a step whose name was already taken is reported once, above; `|` into it would only repeat that
        if (next !== undefined && steps.get((next.as ?? next.program).text)?.step === next) {
          const main = entry.decl.main;
          const nextName = next.as ?? next.program;
          if (main === undefined) {
            problem(step.span, `${entry.decl.name} declares no main answer, so \`|\` after it carries nothing`, "a program that declares a main answer", entry.decl.name);
          } else if (next.input === undefined) {
            problem(nextName.span, `\`|\` must name the input it lands on, as \`${next.program.text}.<input>\``, `${next.program.text}.<input>`, `\`${next.program.text}\``);
          } else {
            const [field, kase] = main.split(".") as [string, string];
            const from = { stepName: name, field, kase, schema: (entry.decl.schemas.outputs[field] as any).cases[kase] };
            const pipe = { _tag: "input", step: nextName, input: next.input, span: [nextName.span[0], next.input.span[1]] } as const;
            const to = resolveTarget(pipe, from, [step.span[0], next.input.span[1]]);
            if (to) {
              flowSteps[name]!.on[kase] = { to: [to] };
              routed.add(`${name}.${kase}`);
            }
          }
        }
        for (const route of step.routes) {
          const from = caseOf(name, route.when[0]!.case);
          if (from === undefined) continue;
          const to = route.to.map((t) => resolveTarget(t, from, route.span)).filter((t): t is string => t !== undefined);
          const max = capOf(route);
          flowSteps[name]!.on[from.kase] = { to, ...(max ? { max } : {}) };
          routed.add(`${name}.${from.kase}`);
        }
      });
    } else {
      for (const route of statement.routes) {
        const from = route.when.map((w) => {
          if (w.step === undefined) return undefined;
          if (!steps.has(w.step.text)) {
            problem(w.step.span, `there is no step \`${w.step.text}\` on this line.${suggest(w.step.text, [...steps.keys()])}`, oneOf([...steps.keys()]), `\`${w.step.text}\``);
            return undefined;
          }
          return caseOf(w.step.text, w.case);
        });
        if (from.some((f) => f === undefined)) continue;
        // a join sends the first answer's value; every target must fit it
        const to = route.to.map((t) => resolveTarget(t, from[0]!, route.span)).filter((t): t is string => t !== undefined);
        const max = capOf(route);
        for (const f of from) routed.add(`${f!.stepName}.${f!.kase}`);
        joins.push({ when: from.map((f) => `${f!.stepName}.${f!.kase}`), to, ...(max ? { max } : {}) });
      }
    }
  }

  // 5. answers no route takes: a warning, since which cases are answers and which are progress is still open
  for (const [name, { decl, step }] of steps) {
    if (decl === undefined) continue;
    const watched = new Set([decl.main?.split(".")[0], ...[...routed].filter((r) => r.startsWith(`${name}.`)).map((r) => findCase(decl, r.split(".")[1]!)[0]?.field)]);
    for (const { field, cases } of answerFields(decl)) {
      if (!watched.has(field)) continue;
      for (const kase of Object.keys(cases)) {
        if (kase === startTag(decl, field) || routed.has(`${name}.${kase}`)) continue;
        warnings.push({
          span: (step.as ?? step.program).span,
          message: `no route takes ${name}.${kase}; if it is an answer, the run stops there unseen`,
          expected: `a route for ${name}.${kase}, or ${kase} marked as progress`,
          found: "no route",
        });
      }
    }
  }

  const start = allSteps[0];
  if (problems.length || start === undefined) return { _tag: "problems", problems, warnings };
  return { _tag: "ok", flow: { start: (start.as ?? start.program).text, steps: flowSteps, joins }, warnings };
};

const kindOfArg = (decl: Program.Any, arg: string): string => {
  const f = (decl.schemas.args as any).fields?.[arg];
  return f?.ast?._tag === "Number" ? "number" : "string";
};
