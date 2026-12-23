// AN2: no other program asks with `Program.ask`, since only one that answers once ends on a refusal. AN1: every program of this pack that answers once ends on every answer its provider can give. A new program file is read as it is found.
import { expect, it } from "@effect/vitest";
import { Journal, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Duration, Effect, Result, Schema, Stream } from "effect";

const modules = import.meta.glob(["./*.fab.ts", "./*/*.fab.ts"]);
const count = runsFor({ fast: 3, full: 12 });
/** These ask an unavailable provider without an end today: https://github.com/kamp-us/tea-fabrika/issues/4327. */
const endless = ["check_plan", "reserve", "unassign_ticket", "verify_landing"];

/** Its answer comes later, in a message of its own, and not from the call. Law R6 in `work/read_change_request.test.ts` holds this rule for it. */
const later = "read_change_request";

type Run = (
  args: unknown,
) => (input: Stream.Stream<unknown>) => Stream.Stream<unknown, unknown, Journal>;
const sample = <S extends Schema.Top>(schema: S, count: number) =>
  Arbitrary.sampleEffect(Arbitrary.schema(schema), { count });

/** A program that answers once has at least one event, and every event is final. */
const finalsOf = (declaration: Program.Declaration) =>
  Object.values(declaration.events).map(
    (event) => Schema.resolveAnnotations(event)?.final === true,
  );
const texts = import.meta.glob(["./*.fab.ts", "./*/*.fab.ts"], {
  query: "?raw",
  import: "default",
});

// Plant: call `Program.ask` in `ci`, and it would stay open on a refusal.
it.effect("AN2 only a program that answers once uses `Program.ask`", () =>
  Effect.gen(function* () {
    const asking: string[] = [];
    for (const [path, load] of Object.entries(modules)) {
      const { declaration } = yield* Effect.promise(load);
      const text = yield* Effect.promise(texts[path]!);
      if (!text.includes("Program.ask")) continue;
      asking.push(declaration.name);
      expect(new Set(finalsOf(declaration)), path).toEqual(new Set([true]));
    }
    expect(asking.toSorted()).toEqual([
      "assign_ticket",
      "drop_criterion",
      "file_ticket",
      "read_ticket",
      "record_evidence",
      "reopen_criterion",
    ]);
  }),
);

for (const [path, load] of Object.entries(modules))
  it.effect("AN1 " + path + " ends on every answer, if it answers once", () =>
    Effect.gen(function* () {
      const { declaration, implementation } = yield* Effect.promise(load);
      const { inputs, args, needs, name } = declaration;
      const finals = finalsOf(declaration);
      // A program with an event that is not final goes on after one, so nothing here is asked of it.
      if (!finals.includes(true)) return;
      expect(finals, "a program with some final events needs a law of its own").not.toContain(
        false,
      );
      expect(needs).toHaveLength(1);
      if (name === later) return;
      const { service, contract } = needs[0]!;
      const answer = contract.answer as Schema.TaggedUnion<Record<string, Schema.Struct<{}>>>;
      const program = Result.getOrThrow(
        Program.bind({ declaration, implementation } as never) as unknown as Result.Result<
          Run,
          never
        >,
      );
      for (const tag of Object.keys(answer.cases)) {
        if (tag === "unavailable" && endless.includes(name)) continue;
        for (const value of yield* sample(answer.cases[tag]!, count))
          for (const [input, schema] of Object.entries(inputs)) {
            const [data] = yield* sample(schema, 1);
            const [given] = yield* sample(Schema.Struct(args), 1);
            const calls: unknown[] = [];
            const message = (id: string) =>
              Program.deliver({ _tag: input, data }, { id: Program.DeliveryId.make(id) });
            yield* Stream.make(message("first"), message("second")).pipe(
              Object.keys(args).length ? program(given) : (program as () => ReturnType<Run>)(),
              Stream.runDrain,
              Effect.provideService(
                service as never,
                {
                  contract,
                  call: (request: unknown) =>
                    Effect.sync(() => {
                      calls.push(request);
                      return value;
                    }),
                } as never,
              ),
              Effect.provideService(Program.AskWait, Duration.zero),
              Effect.provide(Journal.layerMemory),
            );
            // Only a program that is over leaves the second message alone.
            expect(calls, input + " " + JSON.stringify(value)).toHaveLength(1);
          }
      }
    }),
  );
