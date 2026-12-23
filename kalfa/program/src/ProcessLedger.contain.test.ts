// KC1 to KC7: a program at fault itself, by a new state that does not fit in one Ledger entry, or by its init. Nothing of the step is saved, the
// program ends or is held with its defect, and everything else in the project runs, now and after each reopen.
import { expect, it } from "@effect/vitest";
import { RemoteLedger, StorageFailed } from "@kalfa/ledger";
import { Arbitrary, Effect, Exit, Option, Redacted, Schema, Stream } from "effect";

import { check } from "./InboxLedger.test-support.ts";
import { type Process, Program, State } from "./index.ts";
import { memoryLedger } from "./JournalLedger.test-support.ts";
import { InboxLedger } from "./ledger.ts";
import { between, nameOf, policyOf, settle, until } from "./Process.test-support.ts";
import { on, ready, recover, rows } from "./ProcessLedger.recover.test-support.ts";

const LIMIT = 30_000;
const depth = check(6);
const Kept = State.make("kept", { schema: Schema.String, defaultValue: () => "" });
const NAMES = { grower: nameOf("grower"), other: nameOf("other") };

/** A program that keeps every message whole, and one that only counts. `seen` has what each took. */
const lab = Effect.fnUntraced(function* (supervised: boolean) {
  const seen = { grower: [] as string[], other: [] as string[] };
  const keeper = Program.make("grower").pipe(
    Program.inputs(Schema.String, function* (text) {
      yield* Kept.update((kept) => kept + text);
      seen.grower.push(text);
    }),
  );
  const grower = supervised ? keeper.pipe(Program.supervise({ restart: policyOf(1) })) : keeper;
  const other = Program.make("other").pipe(
    Program.inputs(Schema.String, (text) => Effect.sync(() => void seen.other.push(text))),
  );
  const ledger = yield* memoryLedger({ limits: { bytes: LIMIT } });
  const open = <A, E, R>(
    use: (p: Process["Service"]) => Effect.Effect<A, E, R>,
    over = ledger,
    ...more: readonly Program.Any[]
  ) => on(over, Effect.flatMap(recover(grower, other, ...more), use));
  /** The other program takes a message, which shows that the project is open and running. */
  const runs = Effect.fnUntraced(function* (p: Process["Service"], id: string) {
    yield* p.send(NAMES.other, id, { id });
    yield* until(() => seen.other.includes(id), "the other program takes " + id);
  });
  const start = open((p) =>
    Effect.gen(function* () {
      const it = ready(yield* p.startChild({ name: NAMES.grower, program: grower }, { id: "g" }));
      ready(yield* p.startChild({ name: NAMES.other, program: other }, { id: "o" }));
      return it;
    }),
  );
  return { ledger, seen, grower, other, open, runs, start };
});

/** Many small messages, or a few and then one large one. Together they pass what an entry can hold of the state. */
const growth = {
  small: Arbitrary.map(between(300, 1_500), (size) =>
    Array.from({ length: Math.ceil(20_000 / size) }, () => "x".repeat(size)),
  ),
  large: Arbitrary.map(between(1, 5), (count) => [
    ...Array.from({ length: count }, () => "small"),
    "x".repeat(16_000),
  ]),
};

for (const [shape, messages] of Object.entries(growth))
  for (const supervised of [true, false])
    it.effect.prop(
      `KC1 property: a state that grows too large by ${shape} messages, in a program ${supervised ? "with" : "without"} a restart policy, leaves every other program running, now and after two reopens`,
      { messages },
      ({ messages }) =>
        Effect.gen(function* () {
          const f = yield* lab(supervised);
          yield* f.start;
          yield* f.open((p) =>
            Effect.gen(function* () {
              for (const [n, text] of messages.entries())
                yield* Effect.exit(p.send(NAMES.grower, text, { id: "m" + n }));
              yield* settle();
              yield* f.runs(p, "during");
            }),
          );
          for (const again of ["second", "third"]) yield* f.open((p) => f.runs(p, again));
        }).pipe(Effect.scoped),
      depth,
    );

for (const supervised of [true, false])
  it.effect.prop(
    `KC2 property: a program ${supervised ? "with" : "without"} a restart policy whose new state is too large ends with its defect on record, keeps nothing of the step, and takes no new message`,
    { messages: growth.small },
    ({ messages }) =>
      Effect.gen(function* () {
        const f = yield* lab(supervised);
        const { id } = yield* f.start;
        yield* f.open((p) =>
          Effect.gen(function* () {
            for (const [n, text] of messages.entries())
              yield* Effect.exit(p.send(NAMES.grower, text, { id: "m" + n }));
            yield* settle(2_000);
          }),
        );
        const facts = yield* rows(f.ledger, NAMES.grower);
        expect(facts.some(({ body }) => JSON.stringify(body).includes('"defect"'))).toBe(true);
        expect(facts.at(-1)?.body).toMatchObject({ id });
        yield* f.open((p) =>
          Effect.gen(function* () {
            expect(Option.isNone(yield* p.whereis(NAMES.grower))).toBe(true);
            expect(
              Exit.isFailure(yield* Effect.exit(p.send(NAMES.grower, "x", { id: "late" }))),
            ).toBe(true);
          }),
        );
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "KC3 property: a file whose program already died this way before opens, and what waits for the others is delivered once",
  { messages: growth.large },
  ({ messages }) =>
    Effect.gen(function* () {
      const f = yield* lab(false);
      yield* f.start;
      yield* f.open((p) =>
        Effect.gen(function* () {
          for (const [n, text] of messages.entries())
            yield* Effect.exit(p.send(NAMES.grower, text, { id: "m" + n }));
          yield* settle();
          yield* p.send(NAMES.other, "waits", { id: "waits" });
        }),
      );
      for (const again of ["second", "third"]) yield* f.open((p) => f.runs(p, again));
      expect(f.seen.other.filter((text) => text === "waits")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

// KC4 guards the open alone, beside KC3: no open goes on past a store it cannot read. Whose fault a death is, is held by R7, DE3 and DE4.
it.effect("KC4 a storage failure still stops the open", () =>
  Effect.gen(function* () {
    const f = yield* lab(false);
    yield* f.start;
    const broken = RemoteLedger.of({
      ...f.ledger,
      read: (stream, after, options) =>
        stream.startsWith("journal/") && stream !== InboxLedger.streamOf(NAMES.grower)
          ? Stream.fail(new StorageFailed({ cause: Redacted.make("down") }))
          : f.ledger.read(stream, after, options),
    });
    expect(Exit.isFailure(yield* Effect.exit(f.open(() => Effect.void, broken)))).toBe(true);
    yield* f.open((p) => f.runs(p, "after"));
  }).pipe(Effect.scoped),
);

for (const supervised of [true, false])
  it.effect.prop(
    `KC5 property: a program ${supervised ? "with" : "without"} a restart policy whose first record is too large by itself does not start, says so on record, and leaves every other program running, now and after two reopens`,
    { size: between(31_000, 60_000) },
    ({ size }) =>
      Effect.gen(function* () {
        const f = yield* lab(false);
        yield* f.start;
        const born = Program.make("born").pipe(
          Program.init(() => Kept.set("x".repeat(size))),
          Program.inputs(Schema.String, () => Effect.void),
        );
        const large = supervised ? born.pipe(Program.supervise({ restart: policyOf(1) })) : born;
        const name = nameOf("born");
        yield* f.open(
          (p) =>
            Effect.gen(function* () {
              const answer = yield* Effect.exit(
                p.startChild({ name, program: large }, { id: "born" }),
              );
              if (Exit.isSuccess(answer)) expect(answer.value._tag).not.toBe("started");
              yield* f.runs(p, "during");
            }),
          f.ledger,
          large,
        );
        const facts = yield* rows(f.ledger, name);
        expect(JSON.stringify(facts.map(({ body }) => body))).toContain('"defect"');
        for (const again of ["second", "third"])
          yield* f.open((p) => f.runs(p, again), f.ledger, large);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "KC6 property: a flow whose own step grows too large sees that step end with its defect, and the flow and every other program run on, now and after two reopens",
  { messages: growth.small },
  ({ messages }) =>
    Effect.gen(function* () {
      const f = yield* lab(false);
      const took: string[] = [];
      const flow = Program.make("flow").pipe(
        Program.inputs(Schema.String, (text) => Effect.sync(() => void took.push(text))),
      );
      const name = nameOf("flow");
      const step = nameOf("flow/step");
      const flowRuns = Effect.fnUntraced(function* (p: Process["Service"], id: string) {
        yield* p.send(name, id, { id });
        yield* until(() => took.includes(id), "the flow takes " + id);
      });
      yield* f.open(
        (p) =>
          Effect.gen(function* () {
            ready(yield* p.startChild({ name: NAMES.other, program: f.other }, { id: "o" }));
            const { pid } = ready(
              yield* p.startChild(
                { name, program: flow, role: "flow", room: "public" },
                { id: "f" },
              ),
            );
            const caller = { name, pid };
            ready(yield* p.startChild({ name: step, program: f.grower }, { id: "s", caller }));
            for (const [n, text] of messages.entries())
              yield* Effect.exit(p.send(step, text, { id: "m" + n }));
            yield* settle();
            yield* f.runs(p, "during");
            yield* flowRuns(p, "during");
          }),
        f.ledger,
        flow,
      );
      const facts = yield* rows(f.ledger, step);
      expect(JSON.stringify(facts.map(({ body }) => body))).toContain('"defect"');
      for (const again of ["second", "third"])
        yield* f.open((p) => Effect.andThen(f.runs(p, again), flowRuns(p, again)), f.ledger, flow);
    }).pipe(Effect.scoped),
  depth,
);

// KC7. Plant: let a start that dies before it is ready fail the open, as a lost host does.
for (const at of ["its first start", "an open after a stop cut it"] as const)
  for (const supervised of [true, false])
    it.effect(
      `KC7 a program ${supervised ? "with" : "without"} a restart policy whose init throws at ${at} does not start, says so on record, and leaves every other program running, now and after two reopens`,
      () =>
        Effect.gen(function* () {
          const f = yield* lab(false);
          yield* f.start;
          let hold = at !== "its first start";
          let threw = 0;
          const body = Program.make("born").pipe(
            Program.init(() => {
              if (hold) return Effect.never;
              threw += 1;
              throw new TypeError("boom");
            }),
            Program.inputs(Schema.String, () => Effect.void),
          );
          const born = supervised ? body.pipe(Program.supervise({ restart: policyOf(1) })) : body;
          const name = nameOf("born");
          const types = Effect.map(rows(f.ledger, name), (facts) => facts.map(({ type }) => type));
          yield* f.open(
            (p) =>
              Effect.gen(function* () {
                yield* Effect.forkChild(p.startChild({ name, program: born }, { id: "born" }));
                yield* f.runs(p, "during");
                yield* settle(500);
              }),
            f.ledger,
            born,
          );
          if (hold) {
            expect(yield* types).toEqual(["starting"]);
            hold = false;
          }
          for (const again of ["second", "third"])
            yield* f.open(
              (p) =>
                Effect.gen(function* () {
                  yield* f.runs(p, again);
                  yield* settle(500);
                  expect(Option.isNone(yield* p.whereis(name))).toBe(true);
                }),
              f.ledger,
              born,
            );
          expect(threw).toBe(supervised ? 2 : 1);
          const facts = yield* rows(f.ledger, name);
          expect(facts.map(({ type }) => type)).toEqual(["starting", "answered", "released"]);
          expect(JSON.stringify(facts[1]!.body)).toContain('"TypeError"');
        }).pipe(Effect.scoped),
    );
