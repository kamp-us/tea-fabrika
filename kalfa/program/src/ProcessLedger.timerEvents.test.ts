// Whose word an event is that a step publishes when its timer fires: the word of whoever asked for that timer, as the saved history gives it.
import { expect, it } from "@effect/vitest";
import { type Entry, Ledger } from "@kalfa/ledger";
import { Arbitrary, Effect, Option, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Process, Program, State } from "./index.ts";
import { between, pick, SEED } from "./laws/support.test-support.ts";
import { ProcessLedger } from "./ledger.ts";
import { nameOf } from "./Process.test-support.ts";
import { run, settle, starter, world } from "./ProcessLedger.acting.test-support.ts";
import { ready } from "./ProcessLedger.recover.test-support.ts";
import { entriesOf } from "./ProcessLedger.test-support.ts";

/** One asker's timers: how long each one waits after the one before it fired. */
const Chain = Schema.Struct({ by: Schema.String, waits: Schema.Array(Schema.Int) });
/** `left` counts the timers that still follow. A word said straight from a message has none. */
const Said = Schema.Struct({ by: Schema.String, left: Schema.NullOr(Schema.Int) });
type Said = typeof Said.Type;
const declaration = Program.make("asks", {
  args: {},
  inputs: { go: Chain.annotate({ actions: [] }) },
  events: { said: Said },
  outputs: {},
  startup: { actions: [] },
  needs: [],
});
const Chains = State.make("chains", {
  schema: Schema.Record(Schema.String, Chain),
  defaultValue: () => ({}),
});
const arm = Effect.fnUntraced(function* ({ by, waits }: typeof Chain.Type) {
  const [first, ...rest] = waits;
  if (first === undefined) return;
  const ref = yield* Process.startTimer(first);
  yield* Chains.set({ ...(yield* Chains), [ref]: { by, waits: rest } });
});
/** What each word says of itself, and whom a reader hears it from. */
const heardIn = Effect.fnUntraced(function* (
  {
    name,
    id,
    program,
  }: Pick<Parameters<typeof ProcessLedger.publications>[1], "name" | "id" | "program">,
  seen: (row: Entry) => Entry = (row) => row,
) {
  const { read } = yield* (yield* Ledger).transaction((tx) => ({
    read: ProcessLedger.publications(
      {
        ...tx,
        read: (...given) => {
          const page = tx.read(...given);
          return { ...page, entries: page.entries.map(seen) };
        },
      },
      { name, id, version: "v1", program },
    ),
  }));
  return Option.getOrThrow(yield* read).events.map(({ event, metadata }) => ({
    ...Schema.decodeUnknownSync(Schema.Struct({ data: Said }))(event).data,
    named: metadata,
  }));
});
type Heard = Said & { readonly named: Program.Metadata };
const sorted = (words: readonly Heard[]) => {
  const key = ({ by, left }: Said) => by + " " + (left ?? "straight");
  return words.toSorted((a, b) => key(a).localeCompare(key(b)));
};
/** Every word says itself who asked for it, so a reader's name for it can be checked against the word alone. */
const asks = (init: readonly number[]) =>
  Result.getOrThrow(
    Program.bind({
      declaration,
      implementation: Program.implement(declaration, {
        init: () => arm({ by: starter.sender, waits: init }),
        inputs: {
          go: (chain) =>
            Effect.andThen(
              Program.emit(declaration, "said", { by: chain.by, left: null }),
              arm(chain),
            ),
        },
        timeout: ({ ref }) =>
          Effect.gen(function* () {
            const chain = (yield* Chains)[ref]!;
            yield* Program.emit(declaration, "said", { by: chain.by, left: chain.waits.length });
            yield* arm(chain);
          }),
      }),
    }),
  );

const waits = (minLength: number) => Arbitrary.array(between(1, 3), { minLength, maxLength: 3 });
const draws = {
  init: waits(0),
  chains: Arbitrary.array(Arbitrary.all({ at: between(0, 2), waits: waits(1) }), {
    minLength: 0,
    maxLength: 3,
  }),
  /** The host goes down at this tick, for so many ticks. */
  cuts: Arbitrary.array(Arbitrary.all({ at: between(0, 11), away: pick([0, 1, 3]) }), {
    minLength: 0,
    maxLength: 3,
  }),
};
const classes = [
  "two chains interleaved",
  "two people in one process",
  "a chain of the start beside one of a message",
  "restart before firing",
  "restart while a timer falls due",
  "restart before reading",
  "chain of 3",
  "chain of 3 of the start",
];

// T1. Plants: give a timer's event the metadata of its own step, which is empty; name the asker of the oldest timer; or always name the starter.
for (const guarded of [true, false]) {
  const reached = new Set<string>();
  const title =
    "T1 property: each event from a timer names whoever asked for that timer, " +
    (guarded ? "under a guard" : "and nobody where no guard knows an asker");
  it.effect.prop(
    title,
    draws,
    ({ init, chains, cuts }) =>
      run(
        Effect.gen(function* () {
          const program = asks(init);
          const versions = new Map<Program.Any, string>([[program, "v1"]]);
          const { open, tell } = yield* world([program], guarded, undefined, undefined, versions);
          let host = yield* open;
          const name = nameOf("asks");
          const child = { name, program, version: "v1" };
          const { id } = ready(yield* host.p.startChild(child, { id: "asks" }));
          const heard = heardIn({ name, id, program });
          const askers = chains.map((chain, i) => ({ ...chain, by: "person" + i }));
          const words = ({ by, waits }: typeof Chain.Type): Said[] =>
            waits.map((_, i) => ({ by, left: waits.length - 1 - i }));
          const timed = [{ by: starter.sender, waits: init }, ...askers].flatMap(words);
          for (let tick = 0; tick < 24; tick++) {
            for (const { at, by, waits } of askers)
              if (at === tick) yield* tell(name, by, { _tag: "go", data: { by, waits } });
            yield* settle;
            for (const { away } of cuts.filter(({ at }) => at === tick)) {
              const before = yield* heard;
              const fired = before.filter(({ left }) => left !== null).length;
              yield* host.close;
              yield* TestClock.adjust(away);
              expect(yield* heard, "a closed host says nothing").toEqual(before);
              host = yield* open;
              yield* settle;
              if (fired < timed.length) reached.add("restart before firing");
              if (fired > 0) reached.add("restart before reading");
              if ((yield* heard).length > before.length)
                reached.add("restart while a timer falls due");
            }
            yield* TestClock.adjust(1);
          }
          yield* settle;
          const all = yield* heard;
          const straight = askers.map(({ by }): Said => ({ by, left: null }));
          const want = [
            ...straight.map((word) => ({ ...word, named: { sender: word.by } })),
            ...timed.map((word) => ({ ...word, named: guarded ? { sender: word.by } : {} })),
          ];
          expect(sorted(all)).toEqual(sorted(want));
          const order = all.flatMap(({ by, left }) => (left === null ? [] : [by]));
          if (order.some((by, i) => order[i + 1] !== by && order.includes(by, i + 2)))
            reached.add("two chains interleaved");
          if (askers.length > 1) reached.add("two people in one process");
          if (askers.length && init.length)
            reached.add("a chain of the start beside one of a message");
          if (askers.some(({ waits }) => waits.length === 3)) reached.add("chain of 3");
          if (init.length === 3) reached.add("chain of 3 of the start");
        }),
      ),
    { arbitrary: { runs: 40, seed: SEED } },
  );
  it(title + ": the draws reach every class", () => {
    expect([...reached].toSorted()).toEqual(classes.toSorted());
  });
}

/** A saved row as an older build wrote it, which kept no asker beside the steps of these timers. */
const unasked = (row: Entry, refs: ReadonlySet<string>): Entry => ({
  ...row,
  body: JSON.parse(JSON.stringify(row.body), (_key, value) => {
    const step = Schema.is(TimerStep)(value) && refs.has(value.id.slice("timer:".length));
    if (!step) return value;
    const { source: _source, ...rest } = value;
    return rest;
  }),
});
const TimerStep = Schema.Struct({
  _tag: Schema.Literal("step"),
  id: Schema.String.check(Schema.isStartingWith("timer:")),
  source: Schema.Json,
});
const Fired = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      _tag: Schema.Literal("step_ok"),
      cmd: TimerStep,
      value: Schema.Struct({ events: Schema.Tuple([Schema.Struct({ data: Said })]) }),
    }),
  }),
});

// T2. Plant: look the asker up in the older rows of the journal, where the message or the start behind the timer still is.
it.effect(
  "T2 property: a saved timer's step that names no asker gives an event of nobody, whichever steps those are and whoever set the timer",
  () =>
    run(
      Effect.gen(function* () {
        const waits = [1, 1, 1];
        const program = asks(waits);
        const versions = new Map<Program.Any, string>([[program, "v1"]]);
        const { ledger, open, tell } = yield* world(
          [program],
          true,
          undefined,
          undefined,
          versions,
        );
        const { p } = yield* open;
        const name = nameOf("asks");
        const { id } = ready(yield* p.startChild({ name, program, version: "v1" }, { id: "asks" }));
        yield* tell(name, "person", { _tag: "go", data: { by: "person", waits } });
        for (let tick = 0; tick < 6; tick++) yield* Effect.andThen(settle, TestClock.adjust(1));
        yield* settle;
        const rows = yield* entriesOf(ledger, "journal/" + name + "#" + id);
        const timers = rows.flatMap(({ body }) => {
          if (!Schema.is(Fired)(body)) return [];
          const { cmd, value } = body.record.msg;
          return [{ ref: cmd.id.slice("timer:".length), word: value.events[0].data }];
        });
        expect(timers.map(({ word }) => word.by + word.left).toSorted()).toEqual(
          ["person", starter.sender].flatMap((by) => [0, 1, 2].map((left) => by + left)),
        );
        for (let some = 0; some < 2 ** timers.length; some++) {
          const old = new Set(timers.flatMap(({ ref }, i) => (some & (1 << i) ? [ref] : [])));
          const heard = yield* heardIn({ name, id, program }, (row) => unasked(row, old));
          expect(sorted(heard)).toEqual(
            sorted([
              { by: "person", left: null, named: { sender: "person" } },
              ...timers.map(({ ref, word }) => ({
                ...word,
                named: old.has(ref) ? {} : { sender: word.by },
              })),
            ]),
          );
        }
      }),
    ),
);
