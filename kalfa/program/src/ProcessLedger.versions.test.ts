// A program's own words are no part of its contract, so they never hold a live service back from its next version (ticket 4350). The other laws of a
// version change run in `@kalfa/os`.
import { expect, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";

import { Process, Program } from "./index.ts";
import { memoryLedger } from "./JournalLedger.test-support.ts";
import { ProcessLedger } from "./ledger.ts";
import { on, place, ready } from "./ProcessLedger.recover.test-support.ts";

/** A check of our own, the same function at every load, as one from a module both versions import is. */
const positive = Schema.makeFilter((value: { readonly count: number }) => value.count > 0);
const plain = () => Schema.Struct({ count: Schema.Int });
/** The words function is new at each call, as it is at each load of a program. */
const said = <S extends Schema.Codec<unknown, unknown>>(event: S, text = "told") =>
  Program.say(event, () => ({ _tag: "notice", text }));

/** Starts a service on the first version, then asks to move it to the second, as the host does between two messages. */
const move = Effect.fnUntraced(function* (
  from: Schema.Codec<unknown, unknown>,
  to: Schema.Codec<unknown, unknown>,
) {
  const load = (told: Schema.Codec<unknown, unknown>) => {
    const declaration = Program.make("listener", {
      args: { seed: Schema.Int },
      inputs: {},
      outputs: {},
      events: { told },
      startup: { actions: [] },
      needs: [],
    });
    const implementation = Program.implement(declaration, {
      inputs: {},
      outputs: () => Effect.succeed({}),
    });
    return Program.supervise(Result.getOrThrow(Program.bind({ declaration, implementation })), {
      restart: ProcessLedger.restartAfter([]),
    });
  };
  const [first, next] = [load(from), load(to)];
  const versions = new Map([
    [first, "1"],
    [next, "2"],
  ]);
  const ledger = yield* memoryLedger();
  const name = Process.Name.make("listener");
  return yield* on(
    ledger,
    Effect.gen(function* () {
      const service = yield* ProcessLedger.recover({
        place,
        programs: [first, next],
        versions,
        installation: {
          waiting: new Set(),
          resolve: (start) => (start.version === "2" ? next : first),
          accepts: () => true,
          build: (program) => (program === next ? "2" : "1"),
        },
      });
      const { id } = ready(
        yield* service.startChild(
          { name, program: first, role: "root", version: "1", args: { seed: 1 } },
          { id: "start" },
        ),
      );
      let answer: boolean | undefined;
      const offered = yield* service.change({
        name,
        id,
        from: "1",
        to: "2",
        program: next,
        decide: (check) =>
          check.fits([], 0).pipe(
            Effect.map((fits) => {
              answer = fits;
              return fits ? "selected" : "refused";
            }),
          ),
      });
      expect(offered).toBe(true);
      return answer ? "selected" : "refused";
    }),
  );
});

// Plant: leave the words in the comparison.
it.effect("C1 two loads of a program with room words on its events: the change is selected", () =>
  Effect.gen(function* () {
    expect(yield* move(said(plain()), said(plain()))).toBe("selected");
  }),
);

it.effect("C2 a version that changes only its words is selected", () =>
  Effect.gen(function* () {
    expect(yield* move(said(plain()), said(plain(), "said otherwise"))).toBe("selected");
    expect(yield* move(plain(), said(plain()))).toBe("selected");
    expect(yield* move(said(plain()), plain())).toBe("selected");
    const nested = (event: Schema.Codec<unknown, unknown>) => Schema.Struct({ inner: event });
    expect(yield* move(nested(said(plain())), nested(said(plain())))).toBe("selected");
  }),
);

// Words put on a schema with a check sit on the check. Plant: leave them out of the schema's own annotations alone.
it.effect("C3 words on an event with a check are left out as well", () =>
  Effect.gen(function* () {
    const builtIn = () => plain().check(Schema.isMaxProperties(3));
    expect(yield* move(said(builtIn()), said(builtIn()))).toBe("selected");
    const own = () => plain().check(positive);
    expect(yield* move(said(own()), said(own()))).toBe("selected");
    expect(yield* move(own(), said(own()))).toBe("selected");
    // A later check comes after the words.
    const later = () => said(own()).check(Schema.isMaxProperties(3));
    expect(yield* move(later(), later())).toBe("selected");
  }),
);

// A program can put one schema on an output and in an event. Plant: keep what it says it waits for in the comparison.
it.effect("C5 a version that changes only what it says it waits for is selected", () =>
  Effect.gen(function* () {
    const waits = (schema: Schema.Codec<unknown, unknown>, text = "a push") =>
      Program.sayWait(schema, () => [text]);
    const nested = (schema: Schema.Codec<unknown, unknown>) => Schema.Struct({ inner: schema });
    for (const at of [plain, () => said(plain()), () => plain().check(Schema.isMaxProperties(3))])
      for (const inside of [(one: Schema.Codec<unknown, unknown>) => one, nested]) {
        expect(yield* move(inside(waits(at())), inside(waits(at())))).toBe("selected");
        expect(yield* move(inside(waits(at())), inside(waits(at(), "a person")))).toBe("selected");
        expect(yield* move(inside(at()), inside(waits(at())))).toBe("selected");
        expect(yield* move(inside(waits(at())), inside(at()))).toBe("selected");
      }
    const text = Schema.Struct({ count: Schema.String });
    expect(yield* move(waits(plain()), waits(text))).toBe("refused");
  }),
);

// Plant: leave every annotation out of the comparison; leave the events out of it.
it.effect("C4 a version with words that changes what an event is stays refused", () =>
  Effect.gen(function* () {
    const text = Schema.Struct({ count: Schema.String });
    expect(yield* move(said(plain()), said(text))).toBe("refused");
    expect(yield* move(said(plain()), said(plain().annotate({ final: true })))).toBe("refused");
    const own = plain().check(positive);
    expect(yield* move(said(own), said(own.annotate({ final: true })))).toBe("refused");
    expect(yield* move(said(own), said(plain()))).toBe("refused");
  }),
);
