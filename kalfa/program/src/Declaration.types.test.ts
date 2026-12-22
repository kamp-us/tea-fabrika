import { expectTypeOf, it } from "@effect/vitest";
import { Context, Duration, Effect, Result, Schema, Stream } from "effect";

import { InitRefused, read, Reads, Total, watch, Watches } from "./Declaration.test-support.ts";
import { Journal, Program, State, Tool } from "./index.ts";
import type { ChildSpec, RequirementsOf } from "./Process.ts";

class Extra extends Context.Service<Extra, number>()("declaration-test/extra") {}

const useExtra = () => Effect.asVoid(Extra);

it("D1 type: author callbacks, service layers and the stream agree with the declaration", () => {
  const spec = {
    args: { initial: Schema.Int, age: Schema.Duration },
    inputs: {
      add: Schema.Struct({ by: Schema.Int }).annotate({ actions: [] }),
      clear: Schema.Struct({}).annotate({ actions: [] }),
    },
    outputs: { total: Schema.Int },
    events: { changed: Schema.Int },
    startup: { actions: [] },
    needs: [
      { service: Reads, contract: read },
      { service: Watches, contract: watch },
    ],
  } as const;
  const declaration = Program.make("counter", spec);
  const implementation = Program.implement(declaration, {
    init: ({ args }) => {
      expectTypeOf(args.initial).toEqualTypeOf<number>();
      return args.initial === 0 ? Effect.fail(new InitRefused()) : Total.set(args.initial);
    },
    inputs: {
      add: ({ by }, { args }) =>
        Effect.gen(function* () {
          expectTypeOf(by).toEqualTypeOf<number>();
          expectTypeOf(args.initial).toEqualTypeOf<number>();
          const service = yield* Reads;
          const answer = yield* service.call({ ticket: by });
          expectTypeOf(answer).toEqualTypeOf<{ readonly count: number }>();
          yield* Program.Step;
          yield* Total.update((total) => total + answer.count);
        }),
      clear: () => Total.set(0),
    },
    outputs: () => Effect.map(Total, (total) => ({ total })),
  });
  const named = Program.bind({ declaration, implementation }, { name: "/packs/test/counter" });
  if (Result.isFailure(named)) throw named.failure;
  const result = Program.bind({ declaration, implementation });
  if (Result.isFailure(result)) throw result.failure;
  const program = result.success;
  const stream = Stream.make({ _tag: "add", data: { by: 1 } } as const).pipe(
    program({ initial: 1, age: Duration.seconds(3) }),
  );
  expectTypeOf(stream).toEqualTypeOf<
    Stream.Stream<
      { readonly total: number },
      Program.InvalidProgram | InitRefused,
      Journal | Reads | Watches
    >
  >();
  expectTypeOf<RequirementsOf<typeof program>>().toEqualTypeOf<Reads | Watches>();

  expectTypeOf<RequirementsOf<typeof named.success>>().toEqualTypeOf<Reads | Watches>();
  expectTypeOf(named.success).toEqualTypeOf<
    typeof program extends Program.Program<
      "counter",
      infer A,
      infer M,
      infer O,
      infer E,
      infer R,
      infer I
    >
      ? Program.Program<"/packs/test/counter", A, M, O, E, R, I>
      : never
  >();

  const entry = { declaration, implementation };
  const conditional = (options: { readonly name: "/packs/test/counter" } | undefined) =>
    Program.bind(entry, options);
  expectTypeOf<Result.Result.Success<ReturnType<typeof conditional>>>().toEqualTypeOf<
    typeof program extends Program.Program<
      "counter",
      infer A,
      infer M,
      infer O,
      infer E,
      infer R,
      infer I
    >
      ? Program.Program<"counter" | "/packs/test/counter", A, M, O, E, R, I>
      : never
  >();
  expectTypeOf(Program.bind(entry, undefined)).toEqualTypeOf<ReturnType<typeof omitted>>();
  function omitted() {
    return Program.bind(entry);
  }

  const negative = () => {
    type S =
      typeof implementation extends Program.Implementation<typeof declaration, infer Setup>
        ? Setup
        : never;
    // @ts-expect-error A qualified registration must supply its name at runtime.
    Program.bind<typeof declaration, S, "/packs/test/counter">(entry);

    const { events: _events, ...missingMap } = spec;
    // @ts-expect-error The event map is required.
    Program.make("missing", missingMap);
    // @ts-expect-error No provider type can change the contract expected by this key.
    Program.make("wrong-key", { ...spec, needs: [{ service: Reads, contract: watch }] });
    Program.implement(declaration, {
      // @ts-expect-error Each input needs its own handler.
      inputs: { add: () => Effect.void },
      outputs: () => Effect.succeed({ total: 0 }),
    });
    Program.implement(declaration, {
      inputs: {
        // @ts-expect-error An input callback's argument is determined by its schema.
        add: ({ by }: { by: string }) => Effect.asVoid(Effect.succeed(by)),
        clear: () => Effect.void,
      },
      outputs: () => Effect.succeed({ total: 0 }),
    });
    Program.implement(declaration, {
      inputs: { add: () => Effect.void, clear: () => Effect.void },
      // @ts-expect-error A projection must show the declared output type.
      outputs: () => Effect.succeed({ total: "wrong" }),
    });
    Program.implement(declaration, {
      inputs: { add: () => Effect.void, clear: () => Effect.void },
      // @ts-expect-error A projection can read states, and only read states.
      // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
      outputs: () => Effect.as(Total.set(0), { total: 0 }),
    });
    Program.implement(declaration, {
      inputs: {
        // @ts-expect-error A helper's service requirement must also appear in the declaration.
        // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
        add: useExtra,
        clear: () => Effect.void,
      },
      outputs: () => Effect.succeed({ total: 0 }),
    });
    Program.implement(declaration, {
      // @ts-expect-error Init's service requirements must also appear in the declaration.
      // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
      init: useExtra,
      inputs: { add: () => Effect.void, clear: () => Effect.void },
      outputs: () => Effect.succeed({ total: 0 }),
    });
    const withJournal = Stream.runDrain(stream).pipe(Effect.provide(Journal.layerMemory));
    // @ts-expect-error The memory journal alone leaves the declared services unsupplied.
    // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
    Effect.runPromise(withJournal);
  };
  expectTypeOf(negative).toEqualTypeOf<() => void>();

  const CountText = State.make("total", { schema: Schema.String, defaultValue: () => "" });
  const conflict = Program.implement(declaration, {
    inputs: { add: () => Total.set(1), clear: () => CountText.set("") },
    outputs: () => Effect.map(Total, (total) => ({ total })),
  });
  expectTypeOf(Program.bind({ declaration, implementation: conflict })).toEqualTypeOf<
    Result.Result<Program.StateClash<"total">, Program.InvalidProgram>
  >();
});

it("D7 type: callable overloads and typed child requirements remain available", () => {
  const without = Program.make("without");
  const withArgs = Program.make("with", { args: Schema.Int });
  expectTypeOf(without).toEqualTypeOf<
    Program.Program<"without", never, never, never, never, never>
  >();
  expectTypeOf(withArgs).toEqualTypeOf<
    Program.Program<"with", number, never, never, never, never>
  >();
  const declaration = Program.make("entry", {
    args: { age: Schema.Duration },
    inputs: {},
    events: {},
    outputs: {},
    startup: { actions: [] },
    needs: [{ service: Reads, contract: read }],
  });
  const binding = Program.bind({
    declaration,
    implementation: Program.implement(declaration, { inputs: {} }),
  });
  if (Result.isFailure(binding)) throw binding.failure;
  expectTypeOf(binding.success).toExtend<Program.Plain>();
  expectTypeOf<ChildSpec<typeof binding.success>["args"]>().toEqualTypeOf<{
    readonly age: typeof Schema.Duration.Type;
  }>();
  expectTypeOf<RequirementsOf<typeof binding.success>>().toEqualTypeOf<Reads>();
});

it("D9 type: a provider's call has no failure, so a typed helper and a tool with no listed failure take it as it is", () => {
  const ask = (
    service: typeof Reads.Service,
    ticket: number,
  ): Effect.Effect<{ readonly count: number }> => service.call({ ticket });
  expectTypeOf(ask).returns.toEqualTypeOf<Effect.Effect<{ readonly count: number }>>();
  const tool = Tool.make("ask", {
    parameters: Schema.Int,
    success: Schema.Struct({ count: Schema.Int }),
    execute: (ticket) => Reads.use((service) => service.call({ ticket })),
  });
  expectTypeOf<Effect.Error<ReturnType<typeof tool>>>().toEqualTypeOf<never>();
});

const other = { ...read, operation: "other" } as const;
class Wide extends Context.Service<
  Wide,
  Program.Provider<typeof read> & {
    readonly more?: Program.Provider<typeof watch>;
    readonly last?: Program.Provider<typeof other>;
  }
>()("declaration-test/wide") {}

it("D11 type: a need lists exactly the optional members of its service, each with its own contract", () => {
  const blank = { args: {}, inputs: {}, events: {}, outputs: {}, startup: { actions: [] } };
  const args = { age: Schema.Duration };
  const wide = { service: Wide, contract: read } as const;
  const good = Program.make("good", {
    ...blank,
    args,
    needs: [{ ...wide, optional: { more: watch, last: other } }],
  });
  expectTypeOf(good.name).toEqualTypeOf<"good">();

  // Needs in one plain array, some with members and some without, are each judged alone.
  const mixed = [
    { ...wide, optional: { more: watch, last: other } },
    { service: Watches, contract: watch },
  ];
  expectTypeOf(
    Program.make("mixed", { ...blank, args, needs: mixed }).name,
  ).toEqualTypeOf<"mixed">();

  const needs = {
    none: [wide],
    some: [{ ...wide, optional: { more: watch } }],
    swapped: [{ ...wide, optional: { more: other, last: watch } }],
    extra: [{ ...wide, optional: { more: watch, last: other, none: other } }],
    plain: [{ service: Reads, contract: read, optional: { more: watch } }],
  } as const;
  const negative = () => {
    // @ts-expect-error A member no need lists would be dropped.
    Program.make("none", { ...blank, args, needs: needs.none });
    // @ts-expect-error Every member has to be listed.
    Program.make("some", { ...blank, args, needs: needs.some });
    // @ts-expect-error Each member has its own contract.
    Program.make("swapped", { ...blank, args, needs: needs.swapped });
    // @ts-expect-error The service has no such member.
    Program.make("extra", { ...blank, args, needs: needs.extra });
    // @ts-expect-error A service with no optional member lists none.
    Program.make("plain", { ...blank, args, needs: needs.plain });
  };
  expectTypeOf(negative).toEqualTypeOf<() => void>();

  type More = Program.Provider<typeof watch>;
  class Maybe extends Context.Service<
    Maybe,
    Program.Provider<typeof read> & { readonly more: More | undefined }
  >()("declaration-test/maybe") {}
  class Either extends Context.Service<
    Either,
    Program.Provider<typeof read> | (Program.Provider<typeof read> & { readonly more: More })
  >()("declaration-test/either") {}
  class Sometimes extends Context.Service<
    Sometimes,
    Program.Provider<typeof read> & ({ readonly more: More } | { readonly more?: More })
  >()("declaration-test/sometimes") {}
  const loose = {
    sometimes: [{ service: Sometimes, contract: read }],
    known: [{ service: Sometimes, contract: read, optional: { more: watch } }],
    maybe: [{ service: Maybe, contract: read }],
    listed: [{ service: Maybe, contract: read, optional: { more: watch } }],
    either: [{ service: Either, contract: read }],
  } as const;
  expectTypeOf(
    Program.make("listed", { ...blank, args, needs: loose.listed }).name,
  ).toEqualTypeOf<"listed">();
  expectTypeOf(
    Program.make("known", { ...blank, args, needs: loose.known }).name,
  ).toEqualTypeOf<"known">();
  const missed = () => {
    // @ts-expect-error A member that one shape of a service may leave out is optional.
    Program.make("sometimes", { ...blank, args, needs: loose.sometimes });
    // @ts-expect-error A member that may be undefined is as optional as one that may be absent.
    Program.make("maybe", { ...blank, args, needs: loose.maybe });
    // @ts-expect-error A member only some of a service's shapes have cannot be listed, so it is refused.
    Program.make("either", { ...blank, args, needs: loose.either });
  };
  expectTypeOf(missed).toEqualTypeOf<() => void>();

  class Required extends Context.Service<
    Required,
    Program.Provider<typeof read> & { readonly more: Program.Provider<typeof watch> }
  >()("declaration-test/required") {}
  // A member every host has is no optional one. Startup refuses a provider it cannot pass on.
  const kept = [{ service: Required, contract: read }] as const;
  expectTypeOf(Program.make("kept", { ...blank, args, needs: kept }).name).toEqualTypeOf<"kept">();
  const counted = [{ service: Required, contract: read, optional: { more: watch } }] as const;
  const required = () =>
    // @ts-expect-error A host may leave out every member but `call`, so a program cannot count on one.
    Program.make("required", { ...blank, args, needs: counted });
  expectTypeOf(required).toBeFunction();
});
