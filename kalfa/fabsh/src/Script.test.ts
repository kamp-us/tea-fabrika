import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Result, Schema } from "effect";

import { checkScript, inspectScript, Step, type ScriptFile } from "./index.ts";
import { checks, declare, identifier, refusal, success, ticket } from "./Line.test-support.ts";

const handle = { path: "/packs/example/task", revision: "r1" };
const folder = "/packs/example";
const file = (source: string, declarations: readonly Program.Declaration[]): ScriptFile => ({
  name: "task",
  source,
  handle,
  actors: new Map(),
  programs: new Map(
    declarations.map((declaration) => [
      declaration.name,
      { declaration, version: "1", room: "sample", registration: folder + "/" + declaration.name },
    ]),
  ),
});
const blank = {
  args: {},
  inputs: {},
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [],
};
const input = Schema.Struct({ notes: Schema.String }).annotate({ actions: ["write"] });
const Commit = Schema.String.annotate({ identifier: "Commit" });
const Branch = Schema.String.annotate({ identifier: "Branch" });

it.prop(
  "S1 checks the whole file and the exact selection before launch",
  { name: identifier, ticket },
  ({ name, ticket }) => {
    const source = `from . use ${name}
args --ticket
inputs repair writer.fix
${name} --ticket $ticket as writer`;
    const declaration = declare(name, { ticket: Schema.Int }, { fix: input });
    const valid = file(source, [declaration]);
    const args = { ticket };
    const result = success(checkScript(valid, args));
    expect(result.steps[0]?.args).toEqual(args);
    expect(result.declaration.inputs.repair).toBe(input);
    for (const last of [
      "@writer: unknown -> event",
      "@writer: other ->",
      "inputs repair writer.fix",
      "inputs fix writer.missing",
      "inputs x none.fix",
      "inputs x writer/path.fix",
      "use @writer",
      `${name} --ticket 2 as writer`,
      `from . use ${name}`,
    ]) {
      const bad = refusal(checkScript({ ...valid, source: source + "\n" + last }, args));
      expect(bad.range.source).toEqual(handle);
      expect(
        Math.max(bad.range.start, ...bad.related.map((r) => r.start)),
        last,
      ).toBeGreaterThanOrEqual(source.length);
    }
    const selected = valid.programs.get(name)!;
    for (const override of [
      { registration: "/bin/" + name },
      { registration: folder + "/other" },
      { version: "" },
      { room: "" },
      { declaration: { ...declaration } },
    ])
      refusal(
        checkScript({ ...valid, programs: new Map([[name, { ...selected, ...override }]]) }, args),
      );
    for (const changed of [
      source.replace(" as writer", ""),
      source.replace("from .", "from .."),
      source.slice(source.indexOf("args")),
      source + "\nuse @svc\ninputs x svc.fix",
    ])
      refusal(checkScript({ ...valid, source: changed }, args));
    for (const supplied of [{}, { ticket, extra: 1 }, { ticket: "1" }])
      refusal(checkScript(valid, supplied));
  },
  checks,
);

it.prop(
  "S2 one argument type fits all uses, including nested starts",
  { ticket, name: identifier },
  ({ ticket, name }) => {
    const narrow = Schema.Int.check(Schema.isGreaterThan(0));
    const either = Schema.Union([narrow, Schema.String]);
    const programs = [
      declare("one", { n: narrow }),
      declare("two", { n: either }),
      declare("later", { step: Step }),
    ];
    const calls = [`one --n $${name}`, `two --n $${name}`, `later --step (one --n $${name})`];
    const args = { [name]: ticket };
    for (const order of [calls, calls.toReversed()]) {
      const source = `from . use one, two, later\nargs --${name}\n` + order.join("\n");
      const valid = file(source, programs);
      expect(success(inspectScript(valid)).declaration.args[name]).toBe(narrow);
      for (const call of [
        "one --n invalid",
        "one",
        "later --step (one)",
        "later --step (one --n 0)",
      ])
        refusal(inspectScript({ ...valid, source: source + "\n" + call }));
      const checked = success(checkScript(valid, args));
      expect(checked.steps.find((s) => s.program.name === "later")?.args.step).toMatchObject({
        args: { n: ticket },
      });
      success(
        checkScript(
          { ...valid, source: source.replace("--" + name, "--" + name + " one.n") },
          args,
        ),
      );
      for (const change of [
        source.replace("--" + name, "--" + name + " two.n"),
        source + "\none --n $missing",
        source + "\nlater --step (one --n 0)",
        source + "\none --n 1 --n 2",
        source + "\none",
        source + "\nargs --" + name,
      ])
        refusal(checkScript({ ...valid, source: change }, args));
      for (const value of [-ticket, "a", 0]) refusal(checkScript(valid, { [name]: value }));
      refusal(
        inspectScript(
          file(source, [programs[0]!, declare("two", { n: Schema.String }), programs[2]!]),
        ),
      );
    }
    const transformed = declare("wire", { n: Schema.NumberFromString });
    success(checkScript(file("from . use wire\nwire --n 7", [transformed]), {}));
    refusal(
      checkScript(
        file("from . use wire\nwire --n 7", [
          declare("wire", { n: Schema.NumberFromString.check(Schema.isLessThan(7)) }),
        ]),
        {},
      ),
    );
  },
  checks,
);

it.prop(
  "S4 every route supplies all cases of its own promise",
  { head: identifier },
  ({ head }) => {
    const edit = Program.make("edit", {
      ...blank,
      events: {
        pushed: Schema.Struct({ [head]: Commit, extra: Schema.String }),
        stuck: Schema.Struct({}),
      },
    });
    const verify = Program.make("verify", {
      ...blank,
      inputs: { check: Schema.Struct({ commit: Commit }).annotate({ actions: [] }) },
      events: { passed: Schema.Struct({ commit: Commit, detail: Schema.Int }) },
    });
    const source = `from . use edit, verify
outputs done { commit }
        stopped {}
edit as writer
verify as checks
@writer: pushed -> @checks.check { commit: ${head} }
@writer: pushed -> notice {}
@writer: stuck -> stopped!
@checks: passed -> done!`;
    const run = (text: string, first = edit) => inspectScript(file(text, [first, verify]));
    const { declaration } = success(run(source));
    const description = success(Program.inspect(declaration));
    expect(description.events.done).toMatchObject({
      final: true,
      fields: { commit: { type: "Commit" } },
    });
    expect(description.events.notice).toEqual({ type: "Struct", fields: {} });
    expect(description.events.stopped?.fields).toEqual({});
    expect(Object.keys(description.events.done?.fields ?? {})).toEqual(["commit"]);
    const clash = refusal(run(source + "\n@checks: passed -> stopped!"));
    expect(clash.related).toHaveLength(1);
    const mapping = `{ commit: ${head} }`;
    for (const replacement of [
      "{}",
      "",
      "{ commit: extra }",
      `{ other: ${head} }`,
      "{ commit: absent }",
      `{ commit: ${head}, commit: ${head} }`,
    ])
      refusal(run(source.replace(mapping, replacement)));
    for (const changed of [
      source.replace(/@writer: stuck.*\n/u, ""),
      source.replace("stuck", "missing"),
      source.replace("stopped!", "done!"),
      source.replace("done!", "missing!"),
      source.replace("notice {}", "done"),
      source.replace("done!", "done"),
      source.replace("notice {}", "ended"),
      source.replace("notice {}", "@writer.fix"),
    ])
      refusal(run(changed));
    for (const type of [
      Branch,
      Schema.String.annotate({ identifier: "Commit" }),
      Schema.Union([Commit, Branch]),
      Schema.optionalKey(Commit),
    ])
      refusal(
        inspectScript(
          file(source, [
            Program.make("edit", {
              ...blank,
              events: { ...edit.events, pushed: Schema.Struct({ [head]: type }) },
            }),
            verify,
          ]),
        ),
      );
    const fallback = source.replace(mapping, mapping + " max 1 then -> missing!");
    expect(refusal(run(fallback)).range.start).toBe(fallback.indexOf("missing!"));
    success(run(fallback.replace("missing!", "stopped!")));
    const bare = success(inspectScript(file("from . use idle\nidle", [declare("idle")])));
    expect(bare.declaration.events).toEqual({});
    refusal(inspectScript(file("from . use idle\noutputs done {}\nidle", [declare("idle")])));
  },
  checks,
);

it.prop(
  "S5 list routes preserve the minimum length and every item type",
  { field: identifier, n: ticket },
  ({ field, n }) => {
    const source = `from . use read, write
read as a
write as b
@a: ready -> @b.save`;
    const route = (from: Schema.Codec<unknown, unknown>, to: Schema.Codec<unknown, unknown>) =>
      inspectScript(
        file(source, [
          Program.make("read", { ...blank, events: { ready: Schema.Struct({ items: from }) } }),
          Program.make("write", {
            ...blank,
            inputs: { save: Schema.Struct({ items: to }).annotate({ actions: [] }) },
          }),
        ]),
      );
    const item = () =>
      Schema.Struct({ [field]: Schema.NonEmptyString, parts: Schema.Array(Schema.Int) });
    success(route(Schema.Array(item()), Schema.Array(item())));
    success(route(Schema.NonEmptyArray(item()), Schema.Array(item())));
    success(route(Schema.NonEmptyArray(item()), Schema.NonEmptyArray(item())));
    refusal(route(Schema.Array(item()), Schema.NonEmptyArray(item())));
    const pair = () => Schema.Tuple([item(), Schema.Int]);
    success(route(Schema.Tuple([]), Schema.Tuple([])));
    success(route(Schema.Tuple([item()]), Schema.Tuple([item()])));
    success(route(pair(), pair()));
    for (const wrong of [
      Schema.Tuple([]),
      Schema.Tuple([item()]),
      Schema.Tuple([item(), Schema.String]),
      Schema.Tuple([item(), Schema.optionalKey(Schema.Int)]),
      Schema.mutable(pair()),
      pair().annotate({ description: field }),
      pair().pipe(Schema.brand("Pair")),
      pair().check(Schema.isMinLength(n)),
    ]) {
      refusal(route(wrong, pair()));
      refusal(route(pair(), wrong));
    }
    const list = Schema.Array(Schema.Int);
    const checked = list.check(Schema.isMinLength(n));
    success(route(checked, checked));
    for (const wrong of [
      Schema.Array(Schema.String),
      Schema.Tuple([Schema.Int]),
      Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Int]),
      Schema.TupleWithRest(Schema.Tuple([]), [Schema.Int, Schema.Int]),
      Schema.TupleWithRest(Schema.Tuple([]), [Schema.Int.pipe(Schema.brand("Distance"))]),
      Schema.TupleWithRest(Schema.Tuple([]), [Schema.Int]),
      Schema.mutable(list),
      list.annotate({ description: field }),
      list.pipe(Schema.brand("Count")),
      checked,
    ]) {
      refusal(route(list, wrong));
      refusal(route(wrong, list));
      refusal(route(Schema.Struct({ list: wrong }), Schema.Struct({ list })));
      refusal(route(Schema.Struct({ list }), Schema.Struct({ list: wrong })));
    }
    const branded = list.pipe(Schema.brand("Same"));
    success(route(branded, branded));
    refusal(route(branded, list.pipe(Schema.brand("Same"))));
    refusal(route(Schema.Array(Schema.Int.pipe(Schema.brand("Item"))), list));
    refusal(route(Schema.Struct({ list }), Schema.Struct({ list: branded })));
    const other = () => Schema.Int.check(Schema.isGreaterThan(n)).annotate({ identifier: field });
    refusal(route(Schema.Array(other()), Schema.Array(other())));
  },
  checks,
);

// S5, for a field that may be left out. Each row's answer is what the required field gives, and the law holds the required field to it too.
// Plants: compare the marked copy of the type as it is; drop its checks, names, brands or whole context together with the mark.
it.prop(
  "S5 a field that may be left out takes exactly what the same field takes when it is required",
  { field: identifier, n: ticket },
  ({ field, n }) => {
    type Type = Schema.Codec<unknown, unknown>;
    const source = `from . use read, write
read as a
write as b
@a: ready -> @b.save`;
    const taken = (from: Type, to: Type) =>
      Result.isSuccess(
        inspectScript(
          file(source, [
            Program.make("read", { ...blank, events: { ready: Schema.Struct({ items: from }) } }),
            Program.make("write", {
              ...blank,
              inputs: { save: Schema.Struct({ items: to }).annotate({ actions: [] }) },
            }),
          ]),
        ),
      );
    const item = () =>
      Schema.Struct({ [field]: Schema.NonEmptyString, parts: Schema.Array(Schema.Int) });
    const pair = () => Schema.Tuple([item(), Schema.Int]);
    const list = Schema.Array(Schema.Int);
    const atLeast = () => list.check(Schema.isMinLength(n));
    const above = () => Schema.Int.check(Schema.isGreaterThan(n));
    const named = () => Schema.String.annotate({ identifier: field });
    const both = () => above().annotate({ identifier: field });
    const coded = () => Schema.NumberFromString.check(Schema.isGreaterThan(n));
    const noted = () => list.pipe(Schema.annotateKey({ description: field }));
    const name = named();
    const number = above();
    // A brand is kept beside the type, so inside a struct even a type's own brand is refused.
    const brands: Type[] = [
      list.pipe(Schema.brand("Same")),
      Schema.Int.pipe(Schema.brand("Same")),
      Schema.String.pipe(Schema.brand("Same")),
    ];
    const good: [Type, Type][] = [
      [Schema.Array(item()), Schema.Array(item())],
      [Schema.NonEmptyArray(item()), Schema.Array(item())],
      [Schema.NonEmptyArray(item()), Schema.NonEmptyArray(item())],
      [Schema.Tuple([]), Schema.Tuple([])],
      [Schema.Tuple([item()]), Schema.Tuple([item()])],
      [pair(), pair()],
      [item(), item()],
      [list, Schema.Union([list, Schema.String])],
      [Schema.Literal(field), Schema.String],
      ...[
        list,
        Schema.String,
        atLeast(),
        above(),
        named(),
        both(),
        coded(),
        noted(),
        Schema.mutable(list),
        Schema.mutableKey(list),
        list.annotate({ description: field }),
        Schema.Array(both()),
      ].map((same): [Type, Type] => [same, same]),
    ];
    const bad: [Type, Type][] = [
      [Schema.Array(item()), Schema.NonEmptyArray(item())],
      ...[
        Schema.Tuple([]),
        Schema.Tuple([item()]),
        Schema.Tuple([item(), Schema.String]),
        Schema.Tuple([item(), Schema.optionalKey(Schema.Int)]),
        Schema.mutable(pair()),
        pair().annotate({ description: field }),
        pair().pipe(Schema.brand("Pair")),
        pair().check(Schema.isMinLength(n)),
      ].flatMap((wrong): [Type, Type][] => [
        [wrong, pair()],
        [pair(), wrong],
      ]),
      ...[
        Schema.Array(Schema.String),
        Schema.Tuple([Schema.Int]),
        Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Int]),
        Schema.TupleWithRest(Schema.Tuple([]), [Schema.Int, Schema.Int]),
        Schema.TupleWithRest(Schema.Tuple([]), [Schema.Int.pipe(Schema.brand("Distance"))]),
        Schema.TupleWithRest(Schema.Tuple([]), [Schema.Int]),
        Schema.Array(Schema.Int.pipe(Schema.brand("Item"))),
        Schema.mutable(list),
        Schema.mutableKey(list),
        noted(),
        list.annotate({ description: field }),
        list.pipe(Schema.brand("Count")),
        atLeast(),
      ].flatMap((wrong): [Type, Type][] => [
        [wrong, list],
        [list, wrong],
      ]),
      // Two types made alike are two types, whatever they are called.
      ...[atLeast, above, named, both, coded, () => Schema.Array(both())].map(
        (make): [Type, Type] => [make(), make()],
      ),
      [list.pipe(Schema.brand("Same")), list.pipe(Schema.brand("Same"))],
      // The type itself, with something more asked of the field.
      [name, name.check(Schema.isMinLength(n))],
      [number, number.check(Schema.isLessThan(n + 9))],
      ...[name, number].flatMap((own): [Type, Type][] => [
        [own, own.annotate({ description: field })],
        [own, Schema.mutableKey(own)],
        [own, own.pipe(Schema.annotateKey({ description: field }))],
        [own, own.pipe(Schema.brand("Own"))],
      ]),
    ];
    const inside = (type: Type) => Schema.Struct({ inner: type });
    const holds = (from: Type, to: Type, fits: boolean, nested: boolean, row: string) => {
      const left = Schema.optionalKey(to);
      expect(taken(from, to), row + ", required").toBe(fits);
      expect(taken(from, left), row).toBe(fits);
      expect(taken(inside(from), inside(to)), row + ", required in a struct").toBe(nested);
      expect(taken(inside(from), inside(left)), row + ", in a struct").toBe(nested);
      // The other way round nothing changes: a value that may be missing never fills a field that must be there.
      expect(taken(Schema.optionalKey(from), to), row + ", from a missing value").toBe(false);
    };
    for (const [n, [from, to]] of good.entries()) holds(from, to, true, true, `good ${n}`);
    for (const [n, [from, to]] of bad.entries()) holds(from, to, false, false, `bad ${n}`);
    for (const [n, own] of brands.entries()) holds(own, own, true, false, `brand ${n}`);
    // A brand put on after the mark is another type too.
    for (const own of [name, number, list]) {
      const left = Schema.optionalKey(own);
      for (const from of [own, left])
        expect(taken(from, left.pipe(Schema.brand("Own"))), "a brand on the mark").toBe(false);
    }
  },
  checks,
);

it.prop(
  "O5 checks both cap branches, refills and overlapping endings before launch",
  { ticket },
  ({ ticket }) => {
    const job = Program.make("job", {
      ...blank,
      inputs: { fix: input },
      events: { pass: Schema.Struct({ notes: Schema.String }), again: Schema.Struct({}) },
    });
    const count = (ticket % 4) + 1;
    const check = (...lines: string[]) =>
      inspectScript(
        file(
          [
            "from . use job",
            "outputs done {}",
            "job as work",
            "job as peer",
            "@work: again -> fresh",
            "@peer: pass -> fresh",
            "@peer: again -> done!",
            ...lines.map((line) => "@work: pass -> " + line),
          ].join("\n"),
          [job],
        ),
      );
    success(check("@work.fix max " + count + " then -> done!"));
    const last = " max " + count + " per @work: again then -> ";
    const primary = "done!" + last + "notice";
    const fallback = "notice" + last + "done!";
    const always = primary.replace("again", "pass");
    const never = fallback.replace("again", "pass");
    for (const pair of [
      [primary, fallback],
      [fallback, primary],
      [never, never],
      [never, "done!"],
      ["done!", never],
      [never, fallback],
      [fallback, never],
    ])
      success(check(...pair));
    success(check("done!" + last + "done!"));
    success(check("done!" + last + "@work.fix"));
    for (const [a, b] of [
      [fallback, fallback],
      [always, fallback],
      [fallback, never.replace("@work", "@peer")],
      [always, always],
      [primary, primary],
      [primary, "done!"],
      [fallback, "done!"],
      [primary, fallback.replace(" per @work: again", "")],
      [primary.replace("max " + count, "max " + (count + 1)), fallback],
    ] as const)
      for (const pair of [
        [a, b],
        [b, a],
      ]) {
        const fault = refusal(check(...pair));
        expect(fault.related).toHaveLength(1);
        expect(fault.related[0]!.start).toBeLessThan(fault.range.start);
      }
    for (const bad of [
      primary.replace("@work", "@other"),
      primary.replace("again", "absent"),
      "done!" + last + "notice { notes: missing }",
      "notice" + last + "@work.fix",
      "@work.fix" + last + "done!",
      "done!" + last + "? -> @work.fix",
    ])
      refusal(check(bad));
  },
  checks,
);
