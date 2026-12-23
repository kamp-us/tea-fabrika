import { expect, expectTypeOf, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Layer, Result, Schema, Stream } from "effect";

import {
  draws,
  InitRefused,
  makeEntry,
  read,
  Reads,
  success,
  watch,
  Watches,
  WrongKey,
} from "./Declaration.test-support.ts";
import { Journal, Program } from "./index.ts";

const check = { arbitrary: { runs: 30 } };

const invalid = (
  result: Result.Result<unknown, Program.InvalidProgram | InitRefused>,
  reason: Program.InvalidProgram["reason"],
  path: ReadonlyArray<string>,
) => {
  expect(Result.isFailure(result) && Schema.is(Program.InvalidProgram)(result.failure)).toBe(true);
  if (Result.isFailure(result) && Schema.is(Program.InvalidProgram)(result.failure)) {
    expect(result.failure._tag).toBe("InvalidProgram");
    expect(result.failure.reason).toBe(reason);
    expect(result.failure.path).toEqual(path);
  }
};

const blank = {
  args: {},
  inputs: {},
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
};

it.effect.prop(
  "D2 property: inspection exposes only the declared public description",
  { draw: draws },
  ({ draw }) =>
    Effect.sync(() => {
      const entry = makeEntry(draw);
      const { declaration, add, options, secret } = entry;
      const startup = [...draw.startup];
      const actions = [...draw.actions];
      const expected = {
        name: draw.name,
        args: {
          initial: { type: "Int" },
          age: { type: "Duration" },
          positive: { type: "Int" },
          first: { type: "First" },
          second: { type: "Second" },
        },
        inputs: {
          add: {
            type: "Struct",
            fields: { by: { type: "Int" }, cookie: { type: "Literal" } },
            actions,
          },
          toString: { type: "Struct", fields: {}, actions: [] },
        },
        events: { changed: { type: "Struct", fields: { current: { type: "Int" } } } },
        outputs: { total: { type: "Int" } },
        startup: { actions: startup },
        needs: [
          {
            role: "changes",
            path: ["lookup"],
            operation: "read",
            version: "1",
            input: { type: "Struct", fields: { ticket: { type: "Int" } } },
            answer: { type: "Struct", fields: { count: { type: "Int" } } },
            events: { updated: { type: "String" } },
            age: { _tag: "argument", name: "age" },
          },
          {
            role: "changes",
            path: ["verify"],
            operation: "read",
            version: "1",
            input: { type: "Struct", fields: { ticket: { type: "Int" } } },
            answer: { type: "Struct", fields: { count: { type: "Int" } } },
            events: { updated: { type: "String" } },
            age: { _tag: "fixed", value: "3s" },
          },
        ],
      };
      const first = success(Program.inspect(declaration));
      expect(first).toEqual(expected);
      expect(Object.keys(first).toSorted()).toEqual(Object.keys(expected).toSorted());
      expect(JSON.stringify(first)).not.toContain(secret);
      expect(JSON.stringify(first)).not.toContain("declaration-test/");

      draw.startup.push("later");
      draw.actions.push("later");
      Object.assign(options.args, { initial: Schema.String });
      Object.assign(options.inputs, { add: Schema.String, later: Schema.String });
      const suppliedPath = ["side"];
      const side = { ...read, path: suppliedPath, events: { ...read.events } };
      const needs = [{ service: Reads, contract: side }];
      const sideDeclaration = Program.make(draw.name, {
        ...blank,
        args: { age: Schema.Duration },
        needs,
      } as never);
      suppliedPath.push("later");
      Object.assign(side.events, { later: Schema.String });
      needs.length = 0;
      expect(success(Program.inspect(sideDeclaration)).needs).toEqual([
        { ...expected.needs[0], path: ["side"] },
      ]);

      const reused = Program.make(draw.name, { ...blank, inputs: { renamed: add } });
      expect(success(Program.inspect(reused)).inputs.renamed?.actions).toEqual([
        ...actions,
        "later",
      ]);
      expect(declaration.inputs.add).toBe(add);
      success(Program.bind(entry));
      expect(success(Program.inspect(declaration))).toEqual(expected);
      expect(entry.log).toEqual([]);
    }),
  check,
);

it.effect.prop(
  "D3 property: every map and action list must be complete",
  { draw: draws },
  ({ draw }) =>
    Effect.sync(() => {
      const successOn = (
        inputs: Readonly<Record<string, Schema.Codec<unknown, unknown>>>,
        actions: ReadonlyArray<string>,
      ) => Program.inspect(Program.make(draw.name, { ...blank, inputs, startup: { actions } }));
      const first = Schema.Struct({}).annotate({ actions: draw.actions });
      const second = Schema.String.annotate({ actions: [] });
      expect(Result.isSuccess(successOn({}, []))).toBe(true);
      expect(Result.isSuccess(successOn({ first }, draw.startup))).toBe(true);
      expect(Result.isSuccess(successOn({ first, second }, []))).toBe(true);
      expect(
        Result.isSuccess(
          successOn({ first: Schema.String.annotate({ actions: ["request_build"] }) }, [
            "start_build",
          ]),
        ),
      ).toBe(true);

      for (const key of ["args", "inputs", "events", "outputs", "needs"]) {
        const options: Record<string, unknown> = { ...blank };
        delete options[key];
        invalid(Program.inspect(Program.make(draw.name, options as typeof blank)), "declaration", [
          key,
        ]);
      }
      for (const key of ["args", "inputs", "events", "outputs"]) {
        const field = new Map([[draw.name, first]]);
        invalid(
          Program.inspect(Program.make(draw.name, { ...blank, [key]: field } as typeof blank)),
          "declaration",
          [key],
        );
        expect(
          Result.isSuccess(
            Program.inspect(Program.make(draw.name, { ...blank, [key]: Object.create(null) })),
          ),
        ).toBe(true);
      }
      invalid(
        Program.inspect(
          Program.make(draw.name, {
            ...blank,
            needs: [
              { service: Watches, contract: { ...watch, events: new Map([[draw.name, first]]) } },
            ],
          } as never),
        ),
        "declaration",
        ["needs", "0", "events"],
      );
      for (const actions of [
        undefined,
        draw.delta,
        ["", ...draw.actions],
        [draw.delta, ...draw.startup],
      ]) {
        invalid(
          Program.inspect(
            Program.make(draw.name, { ...blank, startup: { actions } } as typeof blank),
          ),
          "actions",
          ["startup", "actions"],
        );
        const broken = Schema.String.annotate(actions === undefined ? {} : { actions });
        invalid(successOn({ first: broken, second }, []), "actions", [
          "inputs",
          "first",
          "actions",
        ]);
        invalid(successOn({ first, second: broken }, []), "actions", [
          "inputs",
          "second",
          "actions",
        ]);
      }
      const missingStartup: Record<string, unknown> = { ...blank };
      delete missingStartup.startup;
      invalid(Program.inspect(Program.make(draw.name, missingStartup as typeof blank)), "actions", [
        "startup",
        "actions",
      ]);

      for (const age of [
        { _tag: "argument", name: "unknown" },
        { _tag: "argument", name: "notDuration" },
      ] as const) {
        const options = {
          ...blank,
          args: { notDuration: Schema.Int },
          needs: [{ service: Reads, contract: { ...read, age } }],
        };
        invalid(Program.inspect(Program.make(draw.name, options as never)), "declaration", [
          "needs",
          "0",
          "age",
          "name",
        ]);
      }
    }),
  check,
);

it.effect.prop(
  "D4 property: bind checks the exact pair and every own handler before setup",
  { draw: draws },
  ({ draw }) =>
    Effect.sync(() => {
      const entry = makeEntry(draw);
      const { declaration, implementation, options, setup, log } = entry;
      const other = Program.make(draw.name, options);
      const changed = Program.make(draw.name, {
        ...options,
        args: { ...options.args, initial: Schema.String },
      });
      const checkPair = (pair: unknown) => Program.bind(pair as typeof entry);
      expect(Result.isSuccess(checkPair(entry))).toBe(true);
      for (const pair of [
        { declaration },
        { declaration: other, implementation },
        { declaration: changed, implementation },
        { declaration, implementation: { ...implementation } },
        { declaration: { ...declaration }, implementation },
      ]) {
        invalid(checkPair(pair), "implementation", ["implementation"]);
      }
      for (const [inputs, key] of [
        [{ add: setup.inputs.add }, "toString"],
        [
          Object.assign(Object.create({ toString: setup.inputs.toString }), {
            add: setup.inputs.add,
          }),
          "toString",
        ],
        [{ ...setup.inputs, toString: 42 }, "toString"],
        [{ ...setup.inputs, extra: () => Effect.void }, "extra"],
      ] as const) {
        invalid(
          checkPair({
            declaration,
            implementation: Program.implement(declaration, { ...setup, inputs } as never),
          }),
          "handler",
          ["inputs", key],
        );
      }
      invalid(
        checkPair({
          declaration,
          implementation: Program.implement(declaration, {
            init: setup.init,
            inputs: setup.inputs,
          } as never),
        }),
        "handler",
        ["outputs"],
      );
      expect(log).toEqual([]);
    }),
  check,
);

it.effect.prop(
  "D5 property: reject malformed starts before the journal, input or callbacks",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const entry = makeEntry(draw);
      const { args, input, liveRead, liveWatch, log } = entry;
      const start = success(Program.bind(entry));
      const journal = Layer.succeed(Journal, { open: () => Effect.die("opened journal") });
      const readers = Layer.succeed(Reads, liveRead(0));
      const watchers = (provider: unknown) =>
        Layer.succeed(Watches, provider as Watches["Service"]);
      const normal = Layer.mergeAll(journal, readers, watchers(liveWatch));
      const pulls = Stream.fromEffect(
        Effect.sync(() => {
          log.push("pulled input");
          return input;
        }),
      );
      const missing = { ...args } as Partial<typeof args>;
      delete missing.initial;
      for (const value of [
        missing,
        { ...args, extra: true },
        { ...args, initial: "wrong" },
        { ...args, positive: 0 },
      ]) {
        const failed = yield* pulls.pipe(
          start(value as typeof args),
          Stream.runDrain,
          Effect.provide(normal),
          Effect.result,
        );
        invalid(failed, "args", ["args"]);
      }
      const zero = Program.make(draw.name, blank);
      const zeroStart = success(
        Program.bind({
          declaration: zero,
          implementation: Program.implement(zero, { inputs: {} }),
        }),
      );
      const failedZero = yield* Stream.empty.pipe(
        (zeroStart as unknown as (value: object) => ReturnType<typeof zeroStart>)({}),
        Stream.runDrain,
        Effect.provide(journal),
        Effect.result,
      );
      invalid(failedZero, "args", ["args"]);

      for (const providers of [
        Layer.mergeAll(journal, readers),
        Layer.mergeAll(journal, readers, Layer.succeed(WrongKey, liveWatch)),
        Layer.mergeAll(journal, readers, watchers({ contract: watch })),
        ...[
          { version: "2" },
          { input: Schema.Struct({ other: Schema.Int }) },
          { answer: Schema.Struct({ other: Schema.Int }) },
          { events: { updated: Schema.Int } },
          {},
        ].map((change) =>
          Layer.mergeAll(
            journal,
            readers,
            watchers({ ...liveWatch, contract: { ...watch, ...change } }),
          ),
        ),
      ]) {
        const refused = yield* pulls.pipe(
          start(args),
          Stream.runDrain,
          Effect.provide(providers as typeof normal),
          Effect.result,
        );
        invalid(refused, "service", ["needs", "1"]);
      }
      expect(log).toEqual([]);

      class ReadProvider implements Program.Provider<typeof read> {
        readonly contract = read;
        readonly reader = liveRead(0);
        call(input: typeof read.input.Type) {
          return this.reader.call(input);
        }
      }
      const classLayer = Layer.mergeAll(
        Journal.layerMemory,
        Layer.succeed(Reads, new ReadProvider()),
        watchers(liveWatch),
      );
      const shown = yield* Stream.make(input).pipe(
        start(args),
        Stream.runCollect,
        Effect.provide(classLayer),
      );
      expect(shown).toEqual([{ total: draw.start + draw.delta }]);
      expect(log).toEqual([
        ["init", draw.start],
        ["add", expect.any(String)],
        ["call", draw.delta],
        ["outputs", draw.start + draw.delta],
      ]);
    }),
  check,
);

it.effect.prop(
  "D6 property: a bound entry runs only the selected input and preserves delivery and host context",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const entry = makeEntry(draw);
      const { args, setup, input, id, live, log } = entry;
      const start = success(Program.bind(entry));
      // Even a later edit to the author’s record cannot change checked callbacks.
      Object.assign(setup.inputs, { add: () => Effect.die("changed handler") });
      Object.assign(setup, {
        init: () => Effect.die("changed init"),
        outputs: () => Effect.die("changed outputs"),
      });
      for (const [initial, by, offset] of [
        [draw.start, draw.delta, 0],
        [draw.start, draw.delta, draw.offset],
        [0, 0, 0],
      ] as const) {
        log.length = 0;
        const total = initial + by + offset;
        const cleared = total === 0 ? 0 : -total;
        const shown = yield* Stream.make(
          Program.deliver({ ...input, data: { ...input.data, by } }, { id }),
          {
            _tag: "toString",
            data: {},
          } as const,
        ).pipe(start({ ...args, initial }), Stream.runCollect, Effect.provide(live(offset)));
        expect(shown).toEqual([{ total }, { total: cleared }]);
        expect(log).toEqual([
          ["init", initial],
          ["add", id],
          ["call", by],
          ["outputs", total],
          "toString",
          ["outputs", cleared],
        ]);
      }

      for (const value of [
        { _tag: "unknown", data: input.data },
        { ...input, data: { ...input.data, by: "wrong" } },
      ]) {
        log.length = 0;
        const failed = yield* Stream.make(value as typeof input).pipe(
          start(args),
          Stream.runDrain,
          Effect.provide(live(0)),
          Effect.exit,
        );
        expect(Exit.isFailure(failed) && Cause.hasDies(failed.cause)).toBe(true);
        expect(log).toEqual([["init", draw.start]]);
      }

      log.length = 0;
      const failedInit = yield* Stream.make(input).pipe(
        start({ ...args, initial: 100 }),
        Stream.runDrain,
        Effect.provide(live(0)),
        Effect.result,
      );
      if (Result.isSuccess(failedInit)) throw new Error("expected failed init");
      expect(Schema.is(InitRefused)(failedInit.failure)).toBe(true);
      expect(log).toEqual([["init", 100]]);

      yield* Effect.scoped(
        Effect.gen(function* () {
          log.length = 0;
          const saved = yield* Layer.build(Journal.layerMemory);
          const working = Layer.succeed(Reads, entry.liveRead(0));
          const stopped = Layer.succeed(Reads, {
            contract: read,
            call: () => Effect.die("cut off before the step could commit"),
          });
          const spare = Layer.succeed(Watches, entry.liveWatch);
          const interrupted = yield* Stream.make(Program.deliver(input, { id })).pipe(
            start(args),
            Stream.runDrain,
            Effect.provide(Layer.merge(stopped, spare)),
            Effect.provideContext(saved),
            Effect.exit,
          );
          expect(Exit.isFailure(interrupted) && Cause.hasDies(interrupted.cause)).toBe(true);
          const recovered = yield* Stream.empty.pipe(
            start(args),
            Stream.runCollect,
            Effect.provide(Layer.merge(working, spare)),
            Effect.provideContext(saved),
          );
          const total = draw.start + draw.delta;
          expect(recovered).toEqual([{ total }]);
          expect(log).toEqual([
            ["init", draw.start],
            ["add", id],
            ["add", id],
            ["call", draw.delta],
            ["outputs", total],
          ]);
        }),
      );

      const small = Program.make(draw.name, {
        ...blank,
        inputs: { only: Schema.Struct({}).annotate({ actions: [] }) },
      });
      const made = Program.implement(small, {
        inputs: {
          only: () =>
            Effect.sync(() => {
              log.push("only");
            }),
        },
      });
      const one = success(Program.bind({ declaration: small, implementation: made }));
      yield* Stream.make({ _tag: "only", data: {} } as const).pipe(
        one(),
        Stream.runDrain,
        Effect.provide(Journal.layerMemory),
      );
      expect(log.at(-1)).toBe("only");
    }),
  check,
);

it.prop(
  "D9 shared fields preserve positive integers and text containing a non-space",
  { n: Schema.Number, text: Schema.String },
  ({ n, text }) => {
    expectTypeOf<typeof Program.PositiveInt.Type>().toEqualTypeOf<number>();
    expectTypeOf<typeof Program.NonBlankString.Type>().toEqualTypeOf<string>();
    for (const value of [n, 0, -1, 1, 0.5, Number.MAX_SAFE_INTEGER, 2 ** 53, "1"])
      expect(Schema.is(Program.PositiveInt)(value)).toBe(
        typeof value === "number" && Number.isSafeInteger(value) && value > 0,
      );
    for (const value of [text, "", " ", "\t\n", " a ", "☃", 1])
      expect(Schema.is(Program.NonBlankString)(value)).toBe(
        typeof value === "string" && /\S/u.test(value),
      );
  },
  check,
);

const hex = Schema.Literals([..."0123456789abcdef"]);
// Plants: take a short id; take capitals; leave out the end of the pattern; drop the identifier.
it.prop(
  "D9 a commit id is 40 lowercase hex digits with nothing around them, and is shown as commit",
  { digits: Schema.Array(hex).check(Schema.isMinLength(40), Schema.isMaxLength(40)) },
  ({ digits }) => {
    expectTypeOf<typeof Program.CommitId.Type>().toEqualTypeOf<string>();
    const id = digits.join("");
    const is = Schema.is(Program.CommitId);
    expect(is(id)).toBe(true);
    const wrong = [
      id.slice(1),
      id + "0",
      " " + id,
      id + "\n",
      "g" + id.slice(1),
      "A" + id.slice(1),
    ];
    for (const value of [...wrong, "", 1, null, undefined])
      expect(is(value), String(value)).toBe(false);
    const { args } = success(
      Program.inspect(
        Program.make("sample", {
          args: { commit: Program.CommitId },
          inputs: {},
          events: {},
          outputs: {},
          startup: { actions: [] },
          needs: [],
        }),
      ),
    );
    expect(args).toEqual({ commit: { type: "commit" } });
  },
  check,
);

// Plants: take an empty list; take any text as an item; want a non-empty list by its type.
it.prop(
  "D9 a list of commit ids holds at least one, and nothing but full ids, and its type is any list",
  {
    ids: Schema.Array(Schema.Array(hex).check(Schema.isMinLength(40), Schema.isMaxLength(40))),
    at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
  },
  ({ ids: drawn, at }) => {
    expectTypeOf<typeof Program.CommitIds.Type>().toEqualTypeOf<ReadonlyArray<string>>();
    const ids = drawn.map((digits) => digits.join(""));
    const is = Schema.is(Program.CommitIds);
    expect(is(ids)).toBe(ids.length > 0);
    for (const wrong of ["", "a".repeat(39), "g".repeat(40), 1, null])
      expect(is([...ids.slice(0, at), wrong, ...ids.slice(at)]), String(wrong)).toBe(false);
  },
  check,
);

it.prop(
  "D9 an actor's name fits only as a record that holds a non-empty name, with the whole process it means or none, and is shown as ActorName",
  { name: Schema.String, to: Schema.Array(Schema.String).check(Schema.isMinLength(4)) },
  ({ name, to: [process = "", id = "", computer = "", room = ""] }) => {
    expectTypeOf<typeof Program.ActorName.Type>().toEqualTypeOf<{
      readonly name: string;
      readonly to?: {
        readonly name: string;
        readonly id: string;
        readonly computer: string;
        readonly room: string;
      };
    }>();
    const whole = { name: "p" + process, id: "i" + id, computer: "c" + computer, room: "r" + room };
    expect(Schema.is(Program.ActorName)({ name, to: whole })).toBe(name !== "");
    for (const key of ["name", "id", "computer", "room"] as const) {
      const { [key]: _, ...partial } = whole;
      for (const to of [partial, { ...whole, [key]: "" }, { ...whole, [key]: 1 }])
        expect(Schema.is(Program.ActorName)({ name: "scribe", to })).toBe(false);
    }
    for (const to of [undefined, null, "scribe", {}, []])
      expect(Schema.is(Program.ActorName)({ name: "scribe", to })).toBe(false);
    expect(Schema.is(Program.ActorName)({ name })).toBe(name !== "");
    for (const value of [name, "scribe", "@scribe", "", {}, { name: 1 }, null, undefined])
      expect(Schema.is(Program.ActorName)(value)).toBe(false);
    expect(Program.ActorName.ast.annotations?.identifier).toBe("ActorName");
  },
  check,
);

// D10. Plants: leave out the check of a member's contract; leave the members out of what inspection shows.
it.effect.prop(
  "D10 property: each optional member is checked and shown as a contract, and the author's own contract is kept",
  { draw: draws, name: Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z]{1,6}$/u))) },
  ({ draw, name: drawn }) =>
    Effect.sync(() => {
      const name = "x" + drawn;
      const made = (optional: unknown) =>
        Program.make(draw.name, {
          ...blank,
          args: { age: Schema.Duration },
          needs: [{ service: Reads, contract: read, optional }],
        } as never);
      const other = { ...read, operation: "other" };
      const declaration = made({ [name]: other, last: read });
      const [need] = (declaration as Program.Declaration).needs;
      expect(need?.optional?.[name]).toBe(other);
      const [shown] = success(Program.inspect(declaration)).needs;
      const { optional, ...plain } = shown!;
      expect(optional).toEqual({ [name]: { ...plain, operation: "other" }, last: plain });
      expect(success(Program.inspect(made(undefined))).needs).toEqual([plain]);
      expect(success(Program.inspect(made({}))).needs).toEqual([plain]);

      for (const [change, field] of [
        [{ role: "" }, "role"],
        [{ path: "x" }, "path"],
        [{ operation: undefined }, "operation"],
        [{ version: 1 }, "version"],
        [{ input: {} }, "input"],
        [{ answer: undefined }, "answer"],
        [{ events: [] }, "events"],
      ] as const)
        invalid(
          Program.inspect(made({ last: read, [name]: { ...read, ...change } })),
          "declaration",
          ["needs", "0", "optional", name, field],
        );
      for (const wrong of [null, 1, [], new Map(), { contract: read }, { call: read }])
        invalid(Program.inspect(made(wrong)), "declaration", ["needs", "0", "optional"]);
    }),
  check,
);
