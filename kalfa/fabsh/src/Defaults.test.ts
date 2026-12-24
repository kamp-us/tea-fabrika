import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Context, Duration, Schema } from "effect";

import {
  check,
  checkArgs,
  checkGiven,
  checkScript,
  inspectScript,
  read,
  type ScriptFile,
  Step,
  valueText,
} from "./index.ts";
import { checks, from, identifier, integer, refusal, success } from "./Line.test-support.ts";

const folder = "/packs/example";
const blank = {
  args: {},
  inputs: {},
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
};
const nothing = Schema.Struct({});
const age = {
  operation: "maxAge",
  version: "3",
  input: nothing,
  answer: Schema.Duration,
  events: {},
};
type Offer = NonNullable<Program.Declaration["provides"]>[number];
type Selection = ScriptFile["programs"] extends ReadonlyMap<string, infer C> ? C : never;
const select = (declaration: Program.Declaration, version = "v1"): Selection => ({
  declaration,
  version,
  room: "sample",
  registration: folder + "/" + declaration.name,
});
const config = (...provides: Offer[]) =>
  select(Program.make("config", { ...blank, provides }), "A");
const review = select(
  Program.make("review", { ...blank, args: { age: Schema.Duration, count: Schema.Int } }),
);
const file = (
  source: string,
  actors: ScriptFile["actors"] = new Map([["config", config(age)]]),
  programs: ScriptFile["programs"] = new Map([["review", review]]),
  name = "task",
): ScriptFile => ({
  name,
  source,
  handle: { path: folder + "/" + name, revision: "r1" },
  programs,
  actors,
});
const task = `use @config
from . use review
args --count
     --age = @config.maxAge
review --age $age --count $count as r`;

// D1. Plant: drop the type when a default follows it, and `both` is red.
it.prop(
  "D1 property: an argument keeps its type, its default, both or neither, and the same line reads back from what was kept",
  {
    arg: identifier,
    program: identifier,
    field: identifier,
    actor: identifier,
    operation: identifier,
    gap: from(" ", "  ", "\t"),
    behind: from("", " --last", "\n     --last other.type = @other.answer"),
  },
  ({ arg, program, field, actor, operation, gap, behind }) => {
    const type = gap + program + "." + field;
    const asks = gap + "=" + gap + "@" + actor + "." + operation;
    /** The argument as a person writes it, from what the reading kept. */
    const print = (source: string) => {
      const [line] = read(source, "script").nodes;
      if (line?._tag !== "args") throw new Error("not an args line");
      const { name, type, default: from } = line.items[0]!;
      const typed = type ? `${gap}${type.program.text}.${type.field.text}` : "";
      const asked = from ? `${gap}=${gap}@${from.actor.text}.${from.field.text}` : "";
      return "args --" + name.text + typed + asked;
    };
    for (const [form, written] of Object.entries({
      type,
      default: asks,
      both: type + asks,
      neither: "",
    })) {
      const line = "args --" + arg + written;
      expect(read(line + behind, "script").faults, form).toEqual([]);
      expect(print(line + behind), form).toBe(line);
      expect(read(line + behind, "script").nodes[0], form).toMatchObject({
        items: { length: behind ? 2 : 1 },
      });
    }
    for (const bad of [
      gap + "=",
      gap + "= " + program + "." + field,
      gap + "= @" + actor,
      type + gap + "=",
      type + type,
      asks + type,
      asks + asks,
    ])
      expect(read("args --" + arg + bad, "script").faults, bad).toHaveLength(1);
  },
  checks,
);

// D2. Plants: skip each guard in turn, and its row is red.
it("D2 scenario: a default is refused where it stands when nobody can answer it, and each fault names its own reason", () => {
  const inspected = success(inspectScript(file(task)));
  expect(inspected.defaults).toEqual([
    { arg: "age", role: "config", operation: "maxAge", answer: Schema.Duration },
  ]);
  // Each job brings the role's program, so the file loads without one, and says the same as with one.
  const alone = success(inspectScript(file(task, new Map())));
  expect(alone.defaults).toEqual(inspected.defaults);
  expect(Object.keys(alone.declaration.args)).toEqual(Object.keys(inspected.declaration.args));
  expect(alone.uses).toEqual([
    expect.objectContaining({ role: "config", choice: { _tag: "outstanding" } }),
  ]);
  const actors = (...provides: Offer[]) => new Map([["config", config(...provides)]]);
  const event = Schema.Struct({});
  for (const [fault, script, explanation] of [
    [
      "no use line",
      file(task.replace("use @config\n", "")),
      'Add "use @config" to this script, so --age can ask it.',
    ],
    [
      "no use line and no program",
      file(task.replace("use @config\n", ""), new Map()),
      'Add "use @config" to this script, so --age can ask it.',
    ],
    [
      "unknown operation",
      file(task, actors({ ...age, operation: "minAge" })),
      "@config does not answer maxAge, so --age cannot ask for it.",
    ],
    [
      "two versions of the operation",
      file(task, actors(age, { ...age, version: "4" })),
      "@config answers maxAge in more than one version, so --age cannot choose one.",
    ],
    [
      "an input",
      file(task, actors({ ...age, input: Schema.Struct({ ticket: Schema.Int }) })),
      "maxAge of @config needs an input, so --age cannot ask for it.",
    ],
    [
      "events",
      file(task, actors({ ...age, events: { event } })),
      "maxAge of @config also sends events, so --age cannot ask for it.",
    ],
    [
      "wrong answer type",
      file(task, actors({ ...age, answer: Schema.String })),
      "@config answers maxAge with Text, and --age needs Duration.",
    ],
    [
      "wrong answer type, with no name",
      file(task, actors({ ...age, answer: Schema.Struct({ seconds: Schema.Int }) })),
      "The answer of @config to maxAge does not fit --age.",
    ],
    [
      "an answer that may be missing",
      file(task, actors({ ...age, answer: Schema.UndefinedOr(Schema.Duration) })),
      "The answer of @config to maxAge does not fit --age.",
    ],
  ] as const) {
    const refused = refusal(inspectScript(script));
    expect(refused.explanation, fault).toBe(explanation);
    const { start, end } = refused.range;
    expect(script.source.slice(start, end), fault).toBe("@config.maxAge");
  }
});

it("D2 scenario: a default fits the type written before it, not only the calls", () => {
  const other = select(Program.make("other", { ...blank, args: { n: Schema.Int } }));
  const programs = new Map([
    ["review", review],
    ["other", other],
  ]);
  const typed = (type: string) =>
    file(
      task
        .replace("use review", "use review, other")
        .replace("--age = ", `--age ${type} = `)
        .replace("--count\n", "--count other.n\n"),
      undefined,
      programs,
    );
  expect(success(inspectScript(typed("review.age"))).defaults).toHaveLength(1);
  refusal(inspectScript(typed("other.n")));
});

// D3, the values of one start. Plants: leave the omitted name out of the full check's list; check nothing when a default is omitted.
it.prop(
  "D3 property: only a start may leave a default out; what it gives is checked, a wrong value never falls back, and nothing runs with a hole",
  { seconds: integer(1, 999), count: integer(1, 99) },
  ({ seconds, count }) => {
    const script = file(task);
    const inspected = success(inspectScript(script));
    const given = { count, age: Duration.seconds(seconds) };
    const full = success(checkArgs(inspected, given));
    expect(full.steps.map((step) => step.args)).toEqual([given]);
    expect(success(checkGiven(inspected, given)).steps).toEqual(full.steps);
    const open = success(checkGiven(inspected, { count }));
    expect(open.steps).toEqual([undefined]);
    expect(open.encoded).toEqual({ count });
    refusal(checkArgs(inspected, { count }));
    refusal(checkScript(script, { count }));
    for (const wrong of [
      { count, age: seconds },
      { count, age: undefined },
      { count, age: seconds + "sec" },
      { age: given.age },
      { count: "x" },
      { count, more: 1 },
    ])
      refusal(checkGiven(inspected, wrong));
  },
  checks,
);

// D11, one value for every step. Plant: keep the optional mark of a called script's argument beside a step that requires it.
it("D11 scenario: a value may go to a called script that has its own default and to a step that requires it, in any order and spelling", () => {
  const needing = (name: string): readonly [string, Selection] => [
    name,
    select(Program.make(name, { ...blank, args: { age: Schema.Duration } })),
  ];
  const programs = new Map([needing("review")]);
  for (const [name, args] of [
    ["withd", "use @config\nargs --age = @config.maxAge"],
    ["plain", "args --age"],
  ] as const) {
    const source = `from . use review\n${args}\nreview --age $age`;
    const { declaration, uses, paths } = success(
      inspectScript(file(source, undefined, new Map([needing("review")]), name)),
    );
    programs.set(name, { ...select(declaration, "r1"), uses, paths });
  }
  const given = { age: Duration.seconds(45) };
  for (const required of ["review", "plain"])
    for (const steps of [
      ["withd", required],
      [required, "withd"],
    ])
      for (const type of ["", " withd.age", ` ${required}.age`])
        for (const asked of ["", " = @config.maxAge"]) {
          const source = [
            "use @config",
            "from . use withd, " + required,
            `args --age${type}${asked}`,
            ...steps.map((step, i) => `${step} --age $age as s${i}`),
          ].join("\n");
          const inspected = success(inspectScript(file(source, undefined, programs)));
          expect(inspected.fields.get("age")?.ast, source).toBe(Schema.Duration.ast);
          expect(success(checkArgs(inspected, given)).steps.map((s) => s.args)).toEqual([
            given,
            given,
          ]);
          // Only a default of its own lets a start leave it out.
          if (asked)
            expect(success(checkGiven(inspected, {})).steps).toEqual([undefined, undefined]);
          else refusal(checkGiven(inspected, {}));
        }
});

// D11, an argument with no default. Plants: keep the optional mark when only optional arguments use the value; take off one mark of two.
it("D11 scenario: an argument written with no default must be given, also when only a called script with a default or a program's optional argument takes it", () => {
  const review = select(Program.make("review", { ...blank, args: { age: Schema.Duration } }));
  const callee = (name: string, source: string, programs: ScriptFile["programs"]): Selection => {
    const { declaration, uses, paths } = success(
      inspectScript(file(source, undefined, programs, name)),
    );
    return { ...select(declaration, "r1"), uses, paths };
  };
  const native = (age: Program.Declaration["args"][string]) =>
    select(Program.make("land", { ...blank, args: { age } }));
  const line = (source: string, programs: ScriptFile["programs"]) =>
    check(source, "exec", {
      programs,
      actors: new Map(),
    });
  const missing = refusal(line("review", new Map([["review", review]])));
  expect(missing.explanation).toBe("Supply the required arguments.");
  const scripted = callee(
    "land",
    "use @config\nfrom . use review\nargs --age = @config.maxAge\nreview --age $age",
    new Map([["review", review]]),
  );
  const given = { age: Duration.seconds(45) };
  for (const land of [
    scripted,
    native(Schema.optionalKey(Schema.Duration)),
    native(Schema.mutableKey(Schema.optionalKey(Schema.Duration))),
  ])
    for (const type of ["", " land.age", " review.age"]) {
      const programs = new Map([
        ["land", land],
        ["review", review],
      ]);
      const source = `from . use land, review\nargs --age${type}\nland --age $age as i`;
      const free = success(inspectScript(file(source, undefined, programs, "free")));
      expect(free.fields.get("age")?.ast).toBe(Schema.Duration.ast);
      expect(success(checkArgs(free, given)).steps.map((step) => step.args)).toEqual([given]);
      const called = new Map([["free", callee("free", source, programs)]]);
      // At its own start, and in a script that calls it, before anything runs.
      expect(refusal(line("free", called)).explanation).toBe(missing.explanation);
      const outer = refusal(inspectScript(file("from . use free\nfree as f", undefined, called)));
      expect(outer.explanation).toBe(missing.explanation);
      const plain = success(
        inspectScript(
          file("from . use review\nargs --age\nreview --age $age", undefined, programs),
        ),
      );
      expect(refusal(checkArgs(free, {})).explanation).toBe(
        refusal(checkArgs(plain, {})).explanation,
      );
    }
});

// The uses decide what a running script waits for. Plants: mark a role that an edge names; mark one that a step was handed; leave out what a called script asks.
it("D9 scenario: a role is needed only until its defaults are read when nothing else uses it, through each script that hands it on", () => {
  const nested = (name: string, script: ScriptFile): readonly [string, Selection] => {
    const { declaration, uses, paths } = success(
      inspectScript({ ...script, name, handle: { path: folder + "/" + name, revision: "r1" } }),
    );
    return [name, { ...select(declaration, "r1"), uses, paths }];
  };
  const once = (script: ScriptFile) =>
    success(inspectScript(script)).uses.map((use) => [
      use.path.length,
      use.role,
      "once" in use && use.once === true,
    ]);
  expect(once(file(task))).toEqual([[0, "config", true]]);
  // A plain `use` line with no default waits for its role as before.
  expect(
    once(file("use @config\nfrom . use review\nargs --age --count\n" + task.split("\n")[4])),
  ).toEqual([[0, "config", false]]);
  // An edge listens to the role for as long as the script runs.
  const events = { changed: nothing };
  const source = Program.make("config", { ...blank, provides: [age], events });
  const heard = new Map([["config", select(source, "A")]]);
  expect(once(file(task + "\n@config: changed -> seen {}", heard))).toEqual([[0, "config", false]]);
  // A step that was handed the role may use it at any time, also a step inside another step's argument.
  const worker = select(Program.make("worker", { ...blank, args: { by: Program.ActorName } }));
  const schedule = select(Program.make("schedule", { ...blank, args: { step: Step } }));
  const handed = new Map([
    ["review", review],
    ["worker", worker],
    ["schedule", schedule],
  ]);
  for (const start of ["worker --by @config as w", "schedule --step (worker --by @config) as w"])
    expect(
      once(
        file(
          task.replace("use review", "use review, worker, schedule") + "\n" + start,
          undefined,
          handed,
        ),
      ),
      start,
    ).toEqual([[0, "config", false]]);
  const inner = new Map([nested("inner", file(task))]);
  const call = (binding: string, own: string) =>
    file(`${own}from . use inner\ninner --count 1${binding} as i`, undefined, inner);
  expect(once(call("", ""))).toEqual([[1, "config", true]]);
  expect(once(call("", "use @config\n"))).toEqual([
    [0, "config", true],
    [1, "config", true],
  ]);
  const watch = { ...age, role: "config", path: ["age"] } as const;
  class Ages extends Context.Service<Ages, Program.Provider<typeof watch>>()("defaults/ages") {}
  const reader = select(
    Program.make("reader", { ...blank, needs: [{ service: Ages, contract: watch }] as const }),
  );
  const both = file(
    task.replace("use review", "use review, reader") + "\nreader as w",
    undefined,
    new Map([
      ["review", review],
      ["reader", reader],
    ]),
  );
  // The step's own operation is still needed, and so is the role it is asked from.
  expect(once(both)).toEqual([
    [0, "config", false],
    [1, "config", false],
  ]);
});

// D11, the binding of a called script's role. Plant: skip the check at a `with`.
it("D11 scenario: a called script's default asks whom its caller chose, and a choice that cannot answer is refused at the `with`", () => {
  const inspected = success(inspectScript(file(task, undefined, undefined, "inner")));
  const inner = {
    ...select(inspected.declaration, "r1"),
    uses: inspected.uses,
    paths: inspected.paths,
  };
  const call = (other: Offer, step = "") =>
    file(
      `use @other\nfrom . use inner, helper\n${step}inner --count 1 with { config: @${step ? "h" : "other"} } as i`,
      new Map([
        ["config", config(age)],
        ["other", select(Program.make("other", { ...blank, provides: [other] }))],
      ]),
      new Map([
        ["inner", inner],
        ["helper", select(Program.make("helper", { ...blank, provides: [age] }))],
      ]),
    );
  success(inspectScript(call(age)));
  expect(refusal(inspectScript(call({ ...age, answer: Schema.Int }))).explanation).toBe(
    "@other answers maxAge with Number, and --age needs Duration.",
  );
  // The project accepts answers for its own programs, never for a step of a script.
  expect(refusal(inspectScript(call(age, "helper as h\n"))).explanation).toBe(
    "@h is a step of this script, so --age cannot ask it for the project's maxAge.",
  );
});

// D10, the value as a person reads and types it. Plant: print whole seconds as minutes.
it.prop(
  "D10 property: a value a person is shown reads back in a line as the same value",
  { seconds: integer(1, 9999), count: integer(-99, 99), word: identifier },
  ({ seconds, count, word }) => {
    const programs = new Map([
      [
        "review",
        select(
          Program.make("review", {
            ...blank,
            args: { age: Schema.Duration, count: Schema.Int, word: Schema.String },
          }),
        ),
      ],
    ]);
    const args = { age: Duration.seconds(seconds), count, word };
    const line =
      "review " +
      Object.entries(args)
        .map(([name, value]) => `--${name} ${valueText(value)}`)
        .join(" ");
    const checked = success(check(line, "exec", { programs, actors: new Map() }));
    expect(checked).toMatchObject({ _tag: "start", start: { args } });
    expect(valueText(Duration.minutes(5))).toBe("5min");
    expect(valueText(Duration.seconds(30))).toBe("30sec");
  },
  checks,
);
