// What a check really does, against the steps it counts. It counts calls and copies, so no clock can decide it.
import { Session } from "node:inspector";

import { expect, it, vi } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Result, Schema } from "effect";
import { afterAll, beforeAll } from "vitest";

import { type ScriptFile, Step } from "./index.ts";
import { allWork } from "./internal/work.ts";
import { from, integer, refusal, success } from "./Line.test-support.ts";
import { checkArgs, inspectWithin } from "./Script.ts";

type Choice = ScriptFile["programs"] extends ReadonlyMap<string, infer C> ? C : never;
type Inspected = Result.Result.Success<ReturnType<typeof inspectWithin>>;
type Widths = Readonly<
  Record<"args" | "inputs" | "events" | "fields" | "needs" | "actions", number>
>;

const session = new Session();
let copied = 0;
const whole = structuredClone;
const sizeOf = (value: unknown): number => {
  if (typeof value === "string") return 1 + value.length / 100;
  if (typeof value !== "object" || value === null) return 1;
  return Object.entries(value).reduce((sum, [key, item]) => sum + sizeOf(key) + sizeOf(item), 1);
};
beforeAll(() => {
  session.connect();
  session.post("Profiler.enable");
  session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
  // A copy is one call, however much it copies.
  vi.stubGlobal("structuredClone", (value: unknown) => {
    copied += sizeOf(value);
    return whole(value);
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  session.post("Profiler.stopPreciseCoverage");
  session.disconnect();
});
/** How often any function was called since the last look, here or in a library. */
function calls() {
  let sum = 0;
  session.post("Profiler.takePreciseCoverage", (error, answer) => {
    if (error) throw error;
    for (const { url, functions } of answer.result)
      if (url !== import.meta.url)
        for (const { functionName, ranges } of functions)
          // A mutation run calls these of its own at nearly every statement. The check does none of that work.
          if (!functionName.startsWith("__mutator")) sum += ranges[0]?.count ?? 0;
  });
  return sum;
}
function measured<A>(run: () => A) {
  calls();
  copied = 0;
  const result = run();
  const more = copied;
  return { result, real: calls() + more };
}

const each = <A>(count: number, make: (i: number) => A) =>
  Array.from({ length: count }, (_, i) => make(i));
const record = <A>(count: number, name: string, make: (i: number) => A) =>
  Object.fromEntries(each(count, (i) => [name + i, make(i)]));
const pick = (declaration: Program.Declaration): Choice => ({
  declaration,
  version: "v1",
  registration: "/sample/" + declaration.name,
  room: "sample",
});
const big = (widths: Widths) => {
  const payload = Schema.Struct(record(widths.fields, "f", () => Schema.String));
  return pick(
    Program.make("k", {
      args: {
        s: Schema.optionalKey(Step),
        ...record(widths.args, "a", () => Schema.optionalKey(Schema.String)),
      },
      inputs: record(widths.inputs, "i", () => payload.annotate({ actions: [] })),
      events: record(widths.events, "e", () => payload),
      outputs: {},
      startup: { actions: each(widths.actions, (i) => "act" + i) },
      needs: each(widths.needs, (i) => {
        const contract = {
          role: "r" + i,
          path: ["go"],
          operation: "go",
          version: "1",
          input: payload,
          answer: Schema.Int,
          events: {},
        } as const;
        return { service: Context.Service<object, never>("cost-test/" + i), contract } as never;
      }),
    }),
  );
};
const script = (name: string, body: string, choice: Choice): ScriptFile => ({
  name,
  source: `from . use ${choice.declaration.name}\n${body}`,
  handle: { path: "/sample/" + name, revision: "v1" },
  programs: new Map([[choice.declaration.name, choice]]),
  actors: new Map(),
});
const heard = (step: string, events: number) =>
  each(events, (i) => `@${step}: e${i} -> e${i}`).join("\n");
/** A script that starts the program once and passes everything on. */
const caller = (
  choice: Choice,
  widths: Widths,
  says: (step: string) => string = (step) => heard(step, widths.events),
): ScriptFile => {
  const { args, inputs } = widths;
  const pass = each(args, (i) => ` --a${i} $a${i}`).join("");
  return script(
    choice.declaration.name === "m" ? "n" : "m",
    [
      ...(args ? ["args " + each(args, (i) => "--a" + i).join("\n     ")] : []),
      ...(inputs ? ["inputs " + each(inputs, (i) => `i${i} b.i${i}`).join("\n       ")] : []),
      `${choice.declaration.name}${pass} as b`,
      says("b"),
    ].join("\n"),
    choice,
  );
};
/** The script as a step of another. */
const called = ({ declaration, paths, uses }: Inspected): Choice => ({
  ...pick(declaration),
  paths,
  uses,
});
const lines = {
  bare: (p: string) => p,
  named: (p: string, i: number) => `${p} as s${i}`,
  heard: (p: string, i: number, w: Widths) => `${p} as s${i}\n${heard("s" + i, w.events)}`,
  given: (p: string, _: number, w: Widths) => p + each(w.args, (i) => ` --a${i} word`).join(""),
  nested: (p: string) => `${p} --s (${p} --s (${p}))`,
  again: (_: string, i: number, w: Widths) => `@w: e${i % Math.max(1, w.events)} -> x${i % 7}`,
  blank: () => "",
  refused: () => "@",
  capped: () => `@w: e0 -> @w.i0 max 2 then -> x`,
  lent: (p: string, i: number) => `use @u${i}\n${p} with { r0: @u${i} } as s${i}`,
  input: (_: string, i: number) => `inputs g${i} w.i0`,
  text: (_: string, i: number) => "// " + "x".repeat(i % 200),
  broken: () => "worker {",
} satisfies Record<string, (program: string, i: number, widths: Widths) => string>;
type Kind = keyof typeof lines;
interface Draw {
  readonly widths: Widths;
  /** Leave out the one step whose events are all heard. */
  readonly alone?: boolean;
  readonly behind: boolean;
  readonly parts: readonly { readonly kind: Kind; readonly count: number }[];
}
function drawn({ widths, behind, parts, alone }: Draw) {
  let choice = big(widths);
  if (behind) {
    const result = bounded(caller(choice, widths));
    if (Result.isFailure(result)) return;
    choice = called(result.success);
  }
  const { name } = choice.declaration;
  bounded(
    script(
      "drawn",
      [
        ...(alone ? [] : [`${name} as w`, heard("w", widths.events)]),
        ...parts.flatMap(({ kind, count }) => each(count, (i) => lines[kind](name, i, widths))),
      ].join("\n"),
      choice,
    ),
  );
}

// The most calls that one step may stand for. The files below reach about 18, and a step then takes near 100 ns. The rest is
// what a check pays however small its file is.
const PER_STEP = 45;
const ONCE = 30_000;
// The same for the search for a fix alone, which reaches about 5. With the lines it reads left uncounted it reaches 14.
const SEARCH_PER_STEP = 10;
function bounded(file: ScriptFile) {
  const work = allWork();
  const all = allWork();
  const { result, real } = measured(() => inspectWithin(file, work));
  const steps = all.left - work.left + (all.proof - work.proof);
  expect(real).toBeGreaterThan(0);
  expect(real, `${steps} steps`).toBeLessThan(ONCE + PER_STEP * steps);
  if (Result.isFailure(result)) return result;
  // A start reads the arguments of each step again, and builds nothing that the check of its file did not count.
  const start = measured(() => checkArgs(result.success, {}));
  expect(start.real, `a start, ${steps} steps`).toBeLessThan(ONCE + PER_STEP * steps);
  return result;
}
const none: Widths = { args: 0, inputs: 1, events: 0, fields: 1, needs: 0, actions: 0 };
it.each<[string, Draw]>([
  [
    "many starts of a step with many fields",
    {
      widths: { ...none, inputs: 1, events: 1, fields: 3000 },
      behind: true,
      parts: [{ kind: "bare", count: 600 }],
    },
  ],
  [
    "one line again and again",
    {
      widths: { ...none, events: 100 },
      behind: true,
      alone: true,
      parts: [{ kind: "bare", count: 20_000 }],
    },
  ],
  [
    "many lines that nobody can read",
    { widths: none, behind: false, parts: [{ kind: "refused", count: 4000 }] },
  ],
  [
    "many starts of a step with many arguments",
    {
      widths: { ...none, args: 1000 },
      behind: false,
      parts: [{ kind: "bare", count: 200 }],
    },
  ],
  [
    "many starts of a step with many needs",
    {
      widths: { ...none, needs: 50, fields: 20 },
      behind: false,
      parts: [{ kind: "bare", count: 200 }],
    },
  ],
  [
    "many starts of a step with many actions",
    {
      widths: { ...none, actions: 2000 },
      behind: false,
      parts: [{ kind: "bare", count: 200 }],
    },
  ],
])("the work of a check grows with the steps it counts: %s", (_, draw) => drawn(draw));

const width = Arbitrary.map(integer(0, 4), (n) => [0, 1, 7, 60, 400][n]!);
const kinds = Object.keys(lines) as [Kind, ...Kind[]];
// Both laws draw the same cases, and each checks those of its own kind. So together they check every case once.
for (const kind of ["native", "script"] as const) {
  it.prop(
    `the work of a check grows with the steps it counts, whatever its file says, with a ${kind} program`,
    [
      Arbitrary.all([width, width, width, width, integer(0, 20), width]),
      from("native", "script"),
      from("heard", "alone"),
      Arbitrary.array(Arbitrary.all([from(...kinds), integer(1, 400)]), {
        minLength: 1,
        maxLength: 4,
      }),
    ],
    ([[args, inputs, events, fields, needs, actions], by, first, parts]) => {
      if (by !== kind) return;
      drawn({
        widths: {
          args,
          inputs,
          events,
          fields: Math.min(fields, 40_000 / (1 + events + inputs)) | 0,
          needs,
          actions,
        },
        alone: first === "alone",
        behind: by === "script" && events > 0 && fields > 0,
        parts: parts.map(([kind, count]) => ({ kind, count })),
      });
    },
    { arbitrary: { runs: runsFor({ fast: 40, full: 250 }) } },
  );
}

it.each([
  [8, 100],
  [30, 100],
])(
  "the search for a fix grows with the steps it counts: %i steps on its way, %i lines beside it",
  (steps, beside) => {
    const step = Program.make("k", {
      args: {},
      inputs: { go: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }) },
      events: { a: Schema.Struct({ commit: Schema.String }) },
      outputs: {},
      startup: { actions: [] },
      needs: [],
    });
    const next = (i: number) => (i + 1 < steps ? `@p${i + 1}.go { notes: commit }` : "pushed");
    const spent = (input: string) => {
      const file = script(
        "chain",
        [
          `inputs ${input} p0.go`,
          ...each(steps, (i) => `k as p${i}`),
          "k as other",
          ...each(steps, (i) => `@p${i}: a -> seen max 2 then -> ${next(i)}`),
          "@other: a -> seen",
          ...each(beside, () => "@other: a -> seen"),
        ].join("\n"),
        pick(step),
      );
      const work = allWork();
      const { result, real } = measured(() => inspectWithin(file, work));
      return { result, real, counted: allWork().left - work.left };
    };
    // Under another name the same input owes nothing, so what is left between the two is the search alone.
    spent("open");
    const [open, fix] = [spent("open"), spent("fix")];
    // The short way is found. The long one uses up the work inside the search.
    if (steps < 30) success(fix.result);
    else expect(refusal(fix.result).code).toBe("fix");
    const counted = fix.counted - open.counted;
    expect(counted).toBeGreaterThan(0);
    expect(fix.real - open.real).toBeLessThan(SEARCH_PER_STEP * counted);
  },
);

const commit = Schema.Struct({ commit: Schema.String });
const go = { go: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }) };
const plain = (name: string, inputs: Partial<typeof go>, events: number) =>
  pick(
    Program.make(name, {
      args: {},
      inputs,
      events: record(events, "a", () => commit),
      outputs: {},
      startup: { actions: [] },
      needs: [],
    }),
  );
const quiet = plain("quiet", go, 0);
const worker = plain("worker", go, 1);
const using = (name: string, programs: readonly Choice[], body: readonly string[]) => ({
  name,
  source: [`from . use ${programs.map((p) => p.declaration.name).join(", ")}`, ...body].join("\n"),
  handle: { path: "/sample/" + name, revision: "v1" },
  programs: new Map(programs.map((p) => [p.declaration.name, p])),
  actors: new Map(),
});
const inputsTo = (count: number, step: string) =>
  each(count, (i) => `${i ? "       " : "inputs "}g${i} ${step}.go`);
it.each<[string, number, (beside: number, inputs: number) => ScriptFile]>([
  [
    "events",
    300,
    (events, inputs) =>
      using(
        "top",
        [quiet, plain("talks", {}, events)],
        [
          ...inputsTo(inputs, "s"),
          "quiet as s",
          "talks as t",
          ...each(events, (i) => `@t: a${i} -> x${i}`),
        ],
      ),
  ],
  [
    "called scripts that can end before it",
    100,
    (children, inputs) => {
      const last = using("last", [worker], ["outputs z { commit }", "worker as w", "@w: a0 -> z!"]);
      const kid = using(
        "kid",
        [worker, called(success(inspectWithin(last, allWork())))],
        [
          "inputs go w.go",
          "worker as w",
          "@w: a0 -> x max 3 then -> y",
          ...each(children, (i) => `last as c${i}\n@c${i}: z -> x`),
        ],
      );
      return using(
        "top",
        [quiet, called(success(inspectWithin(kid, allWork())))],
        [
          ...inputsTo(inputs, "k"),
          "quiet as s",
          "kid as k",
          "@k: x -> @s.go { notes: commit }",
          "@k: y -> y",
        ],
      );
    },
  ],
])("one more public input takes the same work, however many %s there are", (_, many, make) => {
  const more = (beside: number) => {
    const spent = (inputs: number) => {
      const file = make(beside, inputs);
      const work = allWork();
      const { result, real } = measured(() => inspectWithin(file, work));
      success(result);
      return { real, counted: allWork().left - work.left };
    };
    // What a first check does once only is no part of it.
    spent(100);
    const [few, all] = [spent(100), spent(600)];
    return { real: all.real - few.real, counted: all.counted - few.counted };
  };
  const [little, much] = [more(1), more(many)];
  expect(much.counted).toBe(little.counted);
  expect(much.real).toBeLessThan(1.05 * little.real);
});

it("one long value given to many steps of a start draws on the work, however few steps name it", () => {
  const file = script(
    "many",
    "args --v\n" + each(3000, () => "k --a0 $v").join("\n"),
    big({ ...none, args: 1 }),
  );
  const inspected = success(inspectWithin(file, allWork()));
  success(checkArgs(inspected, { v: "word" }));
  expect(refusal(checkArgs(inspected, { v: "x".repeat(300_000) }))).toMatchObject({
    code: "size",
    range: { start: 0, end: file.source.length },
  });
});

it("steps inside steps can start, or are refused for their size, however deep they are", () => {
  const nest = (depth: number) =>
    script("deep", "k" + " --s (k".repeat(depth) + ")".repeat(depth), big(none));
  for (const depth of [1, 10, 100, 200])
    success(checkArgs(success(inspectWithin(nest(depth), allWork())), {}));
  for (const depth of [1000, 5000, 40_000])
    expect(refusal(inspectWithin(nest(depth), allWork())).code).toBe("size");
});

it("a long name draws on the work in each script that reads it again, also where no text says it", () => {
  const spent = (length: number) => {
    const long = "x".repeat(length);
    const step = (choice: Choice, says: string) =>
      called(
        success(
          inspectWithin(
            caller(choice, none, () => says),
            allWork(),
          ),
        ),
      );
    const low = step(big({ ...none, events: 1 }), `@b: e0 -> ${long}`);
    const middle = step(low, `@b: ${long} -> e0`);
    const work = allWork();
    const top = script("top", "n as a\nn as b\n@a: e0 -> x\n@b: e0 -> x", middle);
    success(inspectWithin(top, work));
    return allWork().left - work.left;
  };
  expect(spent(10_000) - spent(10)).toBeGreaterThan(2 * 100);
});
