// LB2, M1 and JO1: what the Cloudflare runner stands on in the core and on the Ledger (ticket 2146). The file sits with the journal on the
// Ledger, since M1 and JO1 run on it. `labelled` runs every program with its args; a life's journal
// keeps the inbox revision each message came from, folded into its Model; and a journal on the Ledger opened again with an open id it holds is
// that open again and appends nothing. Every law runs in memory on every pull request: the memory journal, or the journal on the memory Ledger.
import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { Arbitrary, Cause, Context, DateTime, Effect, Exit, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { Journal, Process, Program, State } from "./index.ts";
import { deliverEncoded } from "./internal/delivery.ts";
import { labelled } from "./internal/Labelled.test-support.ts";
import { openLedgerJournal } from "./internal/ledger.ts";
import { bootLife } from "./internal/process.ts";
import {
  entriesOf,
  journalOn,
  memoryLedger,
  standIn,
  takenOverOf,
} from "./JournalLedger.test-support.ts";
import { ProgramUnavailable } from "./JournalLedger.ts";
import { between, pick } from "./laws/support.test-support.ts";

const SEED = 214602;

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

// ---- LB2: labelled with args

const Args = Schema.Struct({ label: Schema.String, since: Schema.DateTimeUtcFromString });

type Args = typeof Args.Type;

/** What each body read of its args, in the order they ran: `init` first, then each step. */
const argsProgram = (seen: Array<{ readonly body: string; readonly args: Args }>) =>
  Program.make("args-reader", { args: Args }).pipe(
    Program.inputs(Schema.Finite, (n, { args }) =>
      Effect.sync(() => {
        seen.push({ body: `step ${n}`, args });
      }),
    ),
    Program.init(({ args }) =>
      Effect.sync(() => {
        seen.push({ body: "init", args });
      }),
    ),
  );

const drawnArgs = Arbitrary.all({
  label: Arbitrary.schema(Schema.String),
  since: between(0, 4_000_000_000_000),
});

// LB2. Plant: pass `undefined` for args in `labelled` (init and every step read none).
it.effect.prop(
  "LB2 property: through labelled, the init and every step read exactly the args the run was given, in their decoded form",
  { drawn: drawnArgs, steps: between(0, 4) },
  ({ drawn, steps }) =>
    Effect.gen(function* () {
      const args: Args = { label: drawn.label, since: DateTime.makeUnsafe(drawn.since) };
      const seen: Array<{ readonly body: string; readonly args: Args }> = [];
      const messages = Array.from({ length: steps }, (_, index) => index);

      yield* Stream.runDrain(labelled(argsProgram(seen), args)(Stream.fromIterable(messages))).pipe(
        Effect.provide(Journal.layerMemory),
      );

      expect(
        seen.map((one) => one.body),
        "init first, then each step",
      ).toEqual(["init", ...messages.map((n) => `step ${n}`)]);

      for (const one of seen) {
        expect(one.args.label, `${one.body} read the label`).toBe(drawn.label);
        expect(DateTime.isDateTime(one.args.since), `${one.body} read a DateTime`).toBe(true);
        expect(DateTime.toEpochMillis(one.args.since), `${one.body} read the time`).toBe(
          drawn.since,
        );
      }
    }),
  check(30),
);

// ---- M1 and JO1: a life on the journal

const Add = Schema.TaggedStruct("add", { n: Schema.Int });

const Arm = Schema.TaggedStruct("arm", { after: Schema.Int });

const Sum = State.make("sum", { schema: Schema.Int, defaultValue: () => 0 });

/** A program that adds, sets timers and counts its timeouts. */
const adder = Program.make("adder").pipe(
  Program.inputs(Schema.Union([Add, Arm, Process.Timeout]), function* (message) {
    switch (message._tag) {
      case "add":
        yield* Sum.update((sum) => sum + message.n);

        return;
      case "arm":
        yield* Process.startTimer(`${message.after} millis`);

        return;
      case "timeout":
        yield* Sum.update((sum) => sum + 1000);
    }
  }),
);

const parts = { args: undefined, hasArgs: false } as const;

/** An empty context, typed as one that holds what an erased life needs. */
const empty: Context.Context<unknown> = Context.makeUnsafe<unknown>(new Map());

/** A life's work with its erased requirements said met: the law gives the scope and the services the adder uses. */
const closed = <A, E>(effect: Effect.Effect<A, E, unknown>): Effect.Effect<A, E> =>
  effect.pipe(Effect.updateContext((given: Context.Context<never>) => Context.merge(empty, given)));

const self = { name: Process.Name.make("adder:1"), pid: Process.Pid.make("pid-1") };

/** One event of a drawn script: a plain message, an encoded one from an inbox revision, or the clock moved on. */
type Move =
  | { readonly _tag: "plain"; readonly n: number }
  | { readonly _tag: "inbox"; readonly n: number; readonly revision: number }
  | { readonly _tag: "arm"; readonly after: number }
  | { readonly _tag: "advance"; readonly millis: number };

/** One of the arbitraries, picked evenly. */
const oneOf = <A>(choices: ReadonlyArray<Arbitrary.Arbitrary<A>>): Arbitrary.Arbitrary<A> =>
  Arbitrary.flatMap(pick(choices), (choice) => choice);

const moves: Arbitrary.Arbitrary<ReadonlyArray<Move>> = Arbitrary.array(
  oneOf([
    Arbitrary.map(between(1, 9), (n): Move => ({ _tag: "plain", n })),
    Arbitrary.map(
      Arbitrary.all({ n: between(1, 9), revision: between(1, 40) }),
      ({ n, revision }): Move => ({
        _tag: "inbox",
        n,
        revision,
      }),
    ),
    Arbitrary.map(between(0, 500), (after): Move => ({ _tag: "arm", after })),
    Arbitrary.map(between(0, 600), (millis): Move => ({ _tag: "advance", millis })),
  ]),
  { minLength: 1, maxLength: 10 },
);

const unavailable = (reason: ProgramUnavailable["reason"]) => new ProgramUnavailable({ reason });

/** The program's own parts, as the runner hands them to `bootLife`. */
const partsOf = Effect.promise(() => import("./internal/parts.ts")).pipe(
  Effect.map((module) => module.partsOf(adder)),
);

/** Each move, given to the life in order: a message as one step, an advance as the clock moving and the due timers firing. */
const play = (
  life: Effect.Success<ReturnType<typeof bootLife>>,
  script: ReadonlyArray<Move>,
  label: string,
) =>
  Effect.gen(function* () {
    const cursors: Array<number> = [];
    let index = 0;

    for (const move of script) {
      index += 1;

      switch (move._tag) {
        case "plain":
          yield* life.handle(Add.make({ n: move.n }));
          break;
        case "inbox":
          yield* life.handle(
            deliverEncoded(
              { _tag: "add", n: move.n },
              { id: `${label}-${index}`, metadata: {}, inbox: move.revision },
            ),
          );
          break;
        case "arm":
          yield* life.handle(Arm.make({ after: move.after }));
          break;
        case "advance":
          yield* TestClock.adjust(move.millis);
          yield* Stream.runDrain(life.pending);
          break;
      }

      cursors.push(life.cursor());
    }

    return cursors;
  });

/** The largest revision taken after each move: the cursor the Model must hold. */
const expectedCursors = (script: ReadonlyArray<Move>) => {
  let largest = 0;

  return script.map((move) => {
    if (move._tag === "inbox") {
      largest = Math.max(largest, move.revision);
    }

    return largest;
  });
};

// M1. Plant: fold `inbox` as the last message's value, from a `fired` too, so a timeout clears it (an advance after an inbox message reads 0);
// write `inbox: 0` on a plain message (the plain run's journal holds the key).
it.effect.prop(
  "M1 property: a log written with no inbox key reads with no cursor; a run that reads a plain stream never writes the key; a life given encoded messages from an inbox holds the largest revision taken after every move, timeouts and plain messages between them, and a new life on the same journal reads it back",
  { script: moves, plain: Arbitrary.array(between(1, 9), { minLength: 1, maxLength: 4 }) },
  ({ script, plain }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const journal = journalOn(ledger);
      const adderParts = yield* partsOf;

      yield* Stream.runDrain(adder()(Stream.fromIterable(plain.map((n) => Add.make({ n }))))).pipe(
        Effect.provide(journal),
      );

      const plainEntries = yield* entriesOf(ledger, "journal/adder");

      expect(
        JSON.stringify(plainEntries.map((entry) => entry.body)),
        "a plain run never writes the key",
      ).not.toContain('"inbox"');

      const before = yield* Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* Effect.flatMap(Journal, (service) => service.open("adder")).pipe(
            Effect.provide(journal),
          );
          const life = yield* closed(
            bootLife(adderParts, parts, opened, { self, ready: Effect.void }),
          );

          return life.cursor();
        }),
      );

      expect(before, "a log with no inbox key reads with no cursor").toBe(0);

      const opened = yield* openLedgerJournal(ledger, "adder:1", "open-1", 5, unavailable);
      const cursors = yield* Effect.scoped(
        Effect.flatMap(
          closed(bootLife(adderParts, parts, opened, { self, ready: Effect.void })),
          (life) => closed(play(life, script, "m1")),
        ),
      );

      expect(cursors, "the largest revision taken, after every move").toEqual(
        expectedCursors(script),
      );

      const again = yield* Effect.scoped(
        Effect.map(
          closed(bootLife(adderParts, parts, opened, { self, ready: Effect.void })),
          (life) => life.cursor(),
        ),
      );

      expect(again, "a new life reads the cursor back from the journal").toBe(
        expectedCursors(script).at(-1),
      );
    }).pipe(Effect.scoped),
  check(30),
);

/** The types of a journal stream's entries, in order. */
const typesOf = (entries: ReadonlyArray<{ readonly type: string }>) =>
  entries.map((entry) => entry.type);

// JO1. Plant: mint a fresh id on every open in `openOn` (a reopen appends `opened` again, and the older open is taken over).
it.effect.prop(
  "JO1 property: openLedgerJournal with an id the log holds appends nothing and owns the journal, its saves kept; with a new id it appends opened:<n+1>; a newer open of another id takes the first over at its next save, which is refused with TakenOver and writes nothing",
  { opens: between(1, 3), reopen: between(0, 2), saves: between(1, 3), newer: pick([false, true]) },
  ({ opens, reopen, saves, newer }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const stream = "journal/jo:1";
      const ids = Array.from({ length: opens }, (_, index) => `open-${index + 1}`);

      for (const id of ids) {
        yield* openLedgerJournal(ledger, "jo:1", id, 5, unavailable);
      }

      const opened = typesOf(yield* entriesOf(ledger, stream));

      expect(opened, "each new id appends one open").toEqual(ids.map(() => "opened"));
      expect(
        (yield* entriesOf(ledger, stream)).map((entry) => entry.id),
        "counted 1, 2, ...",
      ).toEqual(ids.map((_, index) => EntryId.make(`opened:${index + 1}`)));

      const newest = ids.at(-1) ?? "open-1";
      const chosen = ids[Math.min(reopen, ids.length - 1)] ?? newest;
      const place = yield* openLedgerJournal(ledger, "jo:1", newest, 5, unavailable);
      const headAfterReopen = (yield* entriesOf(ledger, stream)).length;

      expect(headAfterReopen, "a reopen of a held id appends nothing").toBe(opens);

      if (newer) {
        yield* openLedgerJournal(ledger, "jo:1", "open-newer", 5, unavailable);
      }

      const adderParts = yield* partsOf;
      const exit = yield* Effect.exit(
        Effect.scoped(
          Effect.flatMap(
            closed(bootLife(adderParts, parts, place, { self, ready: Effect.void })),
            (life) =>
              closed(
                Effect.forEach(
                  Array.from({ length: saves }, (_, index) => index + 1),
                  (n) => life.handle(Add.make({ n })),
                ),
              ),
          ),
        ),
      );
      const after = yield* entriesOf(ledger, stream);

      if (newer) {
        expect(
          Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "saved",
          "the older open is refused",
        ).toContain("TakenOver");
        expect(
          after.filter((entry) => entry.type === "message"),
          "and writes nothing",
        ).toEqual([]);
        expect(after.at(-1)?.id, "the newer open is the last open").toBe(
          EntryId.make(`opened:${opens + 1}`),
        );
      } else {
        expect(Exit.isSuccess(exit), "the reopened newest open owns the journal").toBe(true);
        expect(
          after.filter((entry) => entry.type === "confirmed").length,
          "every step confirmed",
        ).toBe(saves);
        expect(
          typesOf(after).filter((type) => type === "opened").length,
          "and no open beside the first ones",
        ).toBe(opens);
      }

      // A reopen of an older id the log holds appends nothing either: it is that open, which a newer one took over.
      if (chosen !== newest) {
        const count = (yield* entriesOf(ledger, stream)).length;

        yield* openLedgerJournal(ledger, "jo:1", chosen, 5, unavailable);
        expect((yield* entriesOf(ledger, stream)).length, "an older held id appends nothing").toBe(
          count,
        );
      }
    }).pipe(Effect.scoped),
  check(30),
);

// JO2. Measure through ready, before any more input. A quiet wake asks for a replay. An empty
// engine log also needs a probe before tea can write birth.
it.effect.prop(
  "JO2 property: a boot reads the prefix once, recovers the inbox cursor and lets only the latest open save",
  {
    prior: between(0, 2),
    inputs: Arbitrary.array(between(1, 9), { minLength: 1, maxLength: 4 }),
    revision: between(1, 40),
  },
  ({ prior, inputs, revision }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const stream = "journal/adder:1";
      const adderParts = yield* partsOf;
      for (let index = 0; index < prior; index += 1) {
        yield* openLedgerJournal(ledger, "adder:1", `prior-${index}`, 5, unavailable);
      }

      const boot = (id: string, cursor: number, fresh: boolean) =>
        Effect.gen(function* () {
          const prefix = yield* entriesOf(ledger, stream);
          const records = prefix.filter((entry) => entry.type !== "opened").length;
          const head = prefix.length + Number(fresh);
          const stand = standIn(ledger);
          const place = yield* openLedgerJournal(stand.service, "adder:1", id, 5, unavailable);
          const life = yield* closed(
            bootLife(adderParts, parts, place, { self, ready: Effect.void }),
          );
          const reads = stand.calls.filter((call) => call.kind === "read");

          expect(life.cursor()).toBe(cursor);
          expect(reads.map(({ after, rows, records }) => [after, rows, records])).toEqual([
            [0, prefix.length, records],
            [head, 0, 0],
            ...(records === 0 ? [[head, 0, 0]] : []),
          ]);
          expect(typesOf((yield* entriesOf(ledger, stream)).slice(prefix.length))).toEqual([
            ...(fresh ? ["opened"] : []),
            ...(records === 0 ? ["birth"] : []),
          ]);
          return life;
        });

      const script = inputs.map((n): Move => ({ _tag: "inbox", n, revision }));
      yield* Effect.scoped(
        Effect.flatMap(boot("a", 0, true), (life) => closed(play(life, script, "wake"))),
      );
      yield* Effect.scoped(boot("a", revision, false));
      yield* Effect.scoped(boot("b", revision, true));

      const before = yield* entriesOf(ledger, stream);
      const exit = yield* Effect.exit(
        Effect.scoped(
          Effect.flatMap(boot("a", revision, false), (life) =>
            closed(life.handle(Add.make({ n: 1 }))),
          ),
        ),
      );
      expect(takenOverOf(exit)).toEqual({ open: prior + 1, newest: prior + 2 });
      expect(yield* entriesOf(ledger, stream)).toEqual(before);
    }).pipe(Effect.scoped),
  check(15),
);
