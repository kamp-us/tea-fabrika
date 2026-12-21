// L1 to L12, L14, L17 and O5 to O7: the journal on the ledger. A process keeps its log on the Ledger stream `journal/<name>`, one entry per record under an id
// built from the record's own key, each appended with the revision the journal just read. A conflict is read again and decided again, up to a bound;
// a Ledger failure ends the life as `ProgramUnavailable`, and a refusal ends it as the refusal. They run in memory on every pull request, on
// `@kalfa/ledger/memory`, through the stand-in of `JournalLedger.test-support.ts`.
import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import {
  Arbitrary,
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schema,
  Stream,
} from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestConsole } from "effect/testing";

import { Journal } from "./Journal.ts";
import {
  conflicts,
  countCalls,
  entriesOf,
  expectedOf,
  failures,
  growing,
  journalOn,
  memoryLedger,
  names,
  oneName,
  onLedger,
  onMemory,
  placeOf,
  shapeOf,
  spots,
  standIn,
  streamsOf,
  takenOverOf,
  unavailable,
} from "./JournalLedger.test-support.ts";
import {
  after,
  before,
  counting,
  cut,
  defectOf,
  draws,
  FIRST,
  fold,
  kept,
  later,
  live,
  makeWorld,
  type Move,
  pick,
  between,
  refusals,
  runsOf,
  SEED,
  shown,
  subject,
  tracing,
  typed,
} from "./laws/support.test-support.ts";
import { JournalLedger } from "./ledger.ts";
import { suite } from "./ProgramTest.test-support.ts";

/** An open's entry body, read as far as its id. */
const OpenBody = Schema.Struct({ record: Schema.Struct({ id: Schema.String }) });

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** The messages of one drawn life that runs to its end: the drawn steps, then one that ends well and one that fails typed. */
const whole = (draw: Parameters<typeof before>[0]): ReadonlyArray<Move> => [
  ...before(draw),
  ...typed(draw, draw.before.length),
];

/** The ids of the messages whose body ran at least once, in their order. */
const ranOf = (world: Parameters<typeof runsOf>[0], messages: ReadonlyArray<Move>) =>
  messages.filter((message) => runsOf(world, "counting", message.id) > 0);

/**
 * The Ledger reads one engine reload makes, from the reload's first read: one when the log holds none of the engine's records, else three.
 * The counts are tea 0.40.1's, not this package's: its reload probes the log, a read after the highest position and nothing more on an empty
 * log, else that read, the newest record, and the whole log, since this package's logs carry no checkpoint pointer. The journal makes exactly
 * one Ledger read for each engine read, so a journal that reads the Ledger more than the engine asks breaks this count. A tea bump that
 * changes the probe moves this function. The first read can be an empty suffix on a nonempty log. A claim has its own single retry read.
 */
const reloadReads = (
  first: { readonly hasRecords: boolean } | undefined,
  claim = false,
): ReadonlyArray<string> =>
  Array.from({ length: !claim && first?.hasRecords ? 3 : 1 }, () => "read");

/** The kinds of the Ledger calls from `from` up to the first that is not a read, that one included. */
const readsThenNext = (
  calls: ReadonlyArray<{ readonly kind: string }>,
  from: number,
): ReadonlyArray<string> => {
  const kinds = calls.slice(from).map((call) => call.kind);
  const next = kinds.findIndex((kind) => kind !== "read");

  return next === -1 ? kinds : kinds.slice(0, next + 1);
};

/** The defect a life ended with, as `ProgramUnavailable`, when it is one. */
const unavailableOf = (exit: Exit.Exit<unknown, unknown>) => unavailable(defectOf(exit));

// L1. Plant: key every place `journal/` and drop the name, and J5 is red; give the journal each entry's `position` as its `seq`, and J5 is red;
// read the stream from `after + 1`, and J1 is red.
suite(
  "ledger journal",
  { journal: () => JournalLedger.layer().pipe(Layer.provide(MemoryLedger.layer())) },
  { runs: 30 },
);

// L2. Plant: key the stream by a count of opens, and (a) is red, life 2 starts empty; key it by a random id per build, and (a) is red.
it.effect.prop(
  "L2 property: a process comes back after the Layer is rebuilt: life 1 runs through the program on one build of the journal and is cut inside step k (a) or between steps (b); life 2 runs through the program on a new build over the same ledger, runs step k's body once more and no earlier body again (a), or no body before its first new message (b), and its outputs and the values kept equal a plain fold",
  { draw: draws },
  ({ draw }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const world = yield* makeWorld;
        const program = counting(world)();
        const first = before(draw);
        const k = subject(draw, first.length, "wait");
        const sent = draw.inside ? [...first, k] : first;
        const next = later(draw, k.id + 1);

        yield* cut(program, world, journalOn(ledger), sent);

        const second = yield* live(program, journalOn(ledger), next);
        const from = after(first);
        const recovered = fold(from, k, 2).after;
        const shows = draw.inside ? [recovered, ...shown(next, recovered)] : shown(next, from);

        expect(
          first.map((message) => runsOf(world, "counting", message.id)),
          "no body before step k ran again",
        ).toEqual(first.map(() => 1));
        expect(
          runsOf(world, "counting", k.id),
          "step k's body ran once more after a cut inside it",
        ).toBe(draw.inside ? 2 : 0);
        expect(second.outputs, "life 2 shows what a plain fold gives").toEqual(shows);
        expect(Exit.isSuccess(second.exit), "life 2 ends well").toBe(true);
        expect(yield* kept(yield* placeOf(ledger, "counting")), "and the ledger keeps it").toEqual(
          draw.inside ? after(next, recovered) : after(next, from),
        );
      }),
    ),
  check(100),
);

// L3. Plant: name the stream `<name>/journal`, and it is red, `streams("journal/")` misses them; drop the prefix, and it is red; join with `:`,
// and it is red on the pairs.
it.effect.prop(
  "L3 property: one name, one stream, kind first: for every drawn set of process names, each run once on one ledger, the ledger holds exactly the stream journal/<name> for each name, and listing the prefix journal/ gives the same list",
  { drawn: names },
  ({ drawn }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const world = yield* makeWorld;
        const message = before({ ...emptyDraw, before: [{ ops: [], ending: "ok" }] });

        for (const name of drawn) {
          const life = yield* live(counting(world, name)(), journalOn(ledger), message);

          expect(Exit.isSuccess(life.exit), `the process ${JSON.stringify(name)} ends well`).toBe(
            true,
          );
        }

        const streams = drawn.map((name) => `journal/${name}`).toSorted();

        expect(yield* streamsOf(ledger, ""), "one stream for each name, and no other").toEqual(
          streams,
        );
        expect(yield* streamsOf(ledger, "journal/"), "every one under journal/").toEqual(streams);
      }),
    ),
  check(30),
);

/** A draw with nothing in it, for a law that needs one plain message. */
const emptyDraw = {
  before: [],
  middle: [],
  later: [[]],
  base: 0,
  value: 1,
  always: false,
  inside: false,
  same: false,
} satisfies Parameters<typeof before>[0];

// L4. Plant: build the id from the name and the revision, and it is red; give every message the id `message`, and it is red (`IdReused`, the life
// dies); build an open's id from a random value, and it is red.
it.effect.prop(
  "L4 property: each entry's id is its record's key and kind: for every drawn run under a drawn name, cut inside step k and started again, every entry on the stream has the id the plan's table gives from its own body, an open's being opened:<count>, so none holds the process name, each id appears once, each entry's type is its record's tag, and each of the two lives' opens is one entry",
  { draw: draws, name: oneName },
  ({ draw, name }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const world = yield* makeWorld;
        const program = counting(world, name)();
        const first = before(draw);
        const k = subject(draw, first.length, "wait");

        yield* cut(program, world, journalOn(ledger), [...first, k]);

        const second = yield* live(program, journalOn(ledger), later(draw, k.id + 1));
        const entries = [...(yield* entriesOf(ledger, `journal/${name}`))];

        expect(Exit.isSuccess(second.exit), "life 2 ends well").toBe(true);
        expect(entries.length, "the stream holds the lives' records").toBeGreaterThan(first.length);
        expect(
          entries.map((entry) => ({ id: entry.id, type: entry.type })),
          "each id and type the table gives",
        ).toEqual(entries.map((entry) => expectedOf(entry.body)));
        expect(new Set(entries.map((entry) => entry.id)).size, "each id once").toBe(entries.length);
        expect(
          entries.filter((entry) => entry.type === "opened").map((entry) => entry.id),
          "one open for each life's build, counted from 1",
        ).toEqual(["opened:1", "opened:2"]);
      }),
    ),
  check(30),
);

// L5. Plant: answer a `Placed` at another revision as appended (the check in `placed`, internal/ledger.ts), and (e) is red: the engine's order
// check ends the life. The resend half (d) is a scenario of the Ledger's own promise, that the same entry sent twice gets the first answer: the
// stand-in repeats the very same call, so no plant on the journal's side reaches it; L4 holds the ids.
it.effect.prop(
  "L5 property: a resent append gets the first answer: for every drawn run with append k sent to the ledger twice (d), or kept nowhere and answered with the Placed of the stream's last entry, as a resend whose first answer sits elsewhere (e), the journal reads again where it must, the life ends well, the stream holds each id once, its revisions run from 1 with no gap, and the outputs and the values kept equal a plain fold",
  { draw: draws, spot: spots, elsewhere: pick([true, false]) },
  ({ draw, spot, elsewhere }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const messages = whole(draw);
        const clean = yield* countCalls((ledger) =>
          Effect.flatMap(makeWorld, (world) =>
            live(counting(world)(), journalOn(ledger), messages),
          ),
        );
        const ledger = yield* memoryLedger();
        const at = spot % clean.appends;
        const stand = standIn(
          ledger,
          elsewhere ? { _tag: "Elsewhere", at } : { _tag: "Resent", at },
        );
        const life = yield* live(counting(yield* makeWorld)(), journalOn(stand.service), messages);
        const entries = [...(yield* entriesOf(ledger, "journal/counting"))];

        expect(Exit.isSuccess(life.exit), "the life ends well").toBe(true);
        expect(new Set(entries.map((entry) => entry.id)).size, "each id once").toBe(entries.length);
        expect(
          entries.map((entry) => entry.revision),
          "revisions from 1, no gap",
        ).toEqual(entries.map((_, index) => index + 1));
        expect(life.outputs, "the outputs a plain fold gives").toEqual(shown(messages, FIRST));
        expect(yield* kept(yield* placeOf(ledger, "counting")), "and the values kept").toEqual(
          after(messages),
        );

        if (elsewhere) {
          const k =
            stand.calls.flatMap((call, index) => (call.kind === "append" ? [index] : []))[at] ?? -1;

          expect(
            readsThenNext(stand.calls, k + 1),
            "after the answer from elsewhere, one engine reload's reads, then the append again",
          ).toEqual([...reloadReads(stand.calls[k + 1], at === 0), "append"]);
        }
      }),
    ),
  check(40),
);

// L6. Plant: append with no `expectedRevision`, and it is red; send the head plus one, and it is red (every save conflicts). Batching two records
// in one Ledger call is held by the type of `RemoteLedger.append`, which takes one entry.
it.effect.prop(
  "L6 property: a save is one entry, appended with the revision just read: for every drawn run over two lives, cut inside step k, each append carries an expectedRevision equal to the revision of the journal's last read or last Placed on that stream, and every entry life 1 kept is unchanged after life 2",
  { draw: draws },
  ({ draw }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const stand = standIn(ledger);
        const world = yield* makeWorld;
        const program = counting(world)();
        const first = before(draw);
        const k = subject(draw, first.length, "wait");

        yield* cut(program, world, journalOn(stand.service), [...first, k]);

        const kept1 = shapeOf(yield* entriesOf(ledger, "journal/counting"));

        yield* live(program, journalOn(stand.service), later(draw, k.id + 1));

        const kept2 = shapeOf(yield* entriesOf(ledger, "journal/counting"));
        const appends = stand.calls.filter((call) => call.kind === "append");

        expect(appends.length, "the lives appended").toBeGreaterThan(0);
        expect(
          appends.map((call) => call.expectedRevision),
          "each append names the head the journal last saw",
        ).toEqual(appends.map((call) => call.seen));
        expect(kept2.slice(0, kept1.length), "life 2 rewrote nothing life 1 kept").toEqual(kept1);
      }),
    ),
  check(30),
);

// L7. Plant: retry without reading again (resend the same bytes), and it is red on the read; no bound, and it is red, the life never fails; stop at
// the bound minus one, and it is red; report the conflict to the `ErrorReporter`, and it is red.
it.effect.prop(
  "L7 property: a conflict is read again, decided again and bounded: with c conflicts in a row at append k, when c is under the bound every body ran once, the reporter heard only the typed errors, the outputs and values equal a plain fold, and after each conflict the journal read the stream before it appended again; when c reaches the bound the life ends with the defect ProgramUnavailable whose reason is a RevisionConflict, nothing of that save is kept, and a life on a rebuilt layer recovers",
  { draw: draws, spot: spots, drawn: conflicts },
  ({ draw, spot, drawn }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const messages = whole(draw);
        const clean = yield* countCalls((ledger) =>
          Effect.flatMap(makeWorld, (world) =>
            live(counting(world)(), journalOn(ledger), messages),
          ),
        );
        const at = spot % clean.appends;
        const ledger = yield* memoryLedger();
        const stand = standIn(ledger, { _tag: "Conflicts", at, times: drawn.times });
        const settings = { conflicts: drawn.bound };
        const world = yield* makeWorld;
        const one = yield* live(counting(world)(), journalOn(stand.service, settings), messages);
        const failed = messages
          .filter((message) => message.ending === "fail")
          .map((message) => message.id);

        if (drawn.times < drawn.bound) {
          const answers = stand.calls.map((call) => call.answer);

          expect(Exit.isSuccess(one.exit), "the life ends well").toBe(true);
          expect(
            messages.map((message) => runsOf(world, "counting", message.id)),
            "every body ran once",
          ).toEqual(messages.map(() => 1));
          expect(refusals(one.heard), "the reporter heard the typed errors").toEqual(failed);
          expect(one.heard.length, "and nothing else").toBe(failed.length);
          expect(one.outputs, "the outputs a plain fold gives").toEqual(shown(messages, FIRST));
          expect(yield* kept(yield* placeOf(ledger, "counting")), "and the values kept").toEqual(
            after(messages),
          );
          expect(
            answers.flatMap((answer, index) =>
              answer === "RevisionConflict" ? [readsThenNext(stand.calls, index + 1)] : [],
            ),
            "after each conflict, one engine reload's reads, then the append again",
          ).toEqual(
            answers.flatMap((answer, index) =>
              answer === "RevisionConflict"
                ? [[...reloadReads(stand.calls[index + 1], at === 0), "append"]]
                : [],
            ),
          );
        } else {
          const reason = Option.map(unavailableOf(one.exit), (error) => error.reason._tag);

          expect(reason, "the life ends with ProgramUnavailable, for a conflict").toEqual(
            Option.some("RevisionConflict"),
          );
          expect(
            (yield* entriesOf(ledger, "journal/counting")).length,
            "nothing of that save is kept",
          ).toBe(at);

          const next = later(draw, messages.length);
          // The troubled ledger is done with: a conflict left over would start the next life's count.
          const two = yield* live(counting(world)(), journalOn(ledger, settings), next);

          expect(Exit.isSuccess(two.exit), "a life on a rebuilt layer ends well").toBe(true);
          expect(
            yield* kept(yield* placeOf(ledger, "counting")),
            "and keeps what a plain fold gives",
          ).toEqual(after([...ranOf(world, messages), ...next]));
        }
      }),
    ),
  check(40),
);

it.effect.prop(
  "L7 property, won: a conflict the journal's own write won, append k kept and then answered RevisionConflict, ends that save with nothing more written: the stream holds that id once, every body ran once, and the outputs and values equal a plain fold",
  { draw: draws, spot: spots },
  ({ draw, spot }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const messages = whole(draw);
        const clean = yield* countCalls((ledger) =>
          Effect.flatMap(makeWorld, (world) =>
            live(counting(world)(), journalOn(ledger), messages),
          ),
        );
        const ledger = yield* memoryLedger();
        const stand = standIn(ledger, { _tag: "Won", at: spot % clean.appends });
        const world = yield* makeWorld;
        const one = yield* live(counting(world)(), journalOn(stand.service), messages);
        const entries = [...(yield* entriesOf(ledger, "journal/counting"))];

        expect(Exit.isSuccess(one.exit), "the life ends well").toBe(true);
        expect(new Set(entries.map((entry) => entry.id)).size, "each id once").toBe(entries.length);
        expect(
          messages.map((message) => runsOf(world, "counting", message.id)),
          "every body ran once",
        ).toEqual(messages.map(() => 1));
        expect(one.outputs, "the outputs a plain fold gives").toEqual(shown(messages, FIRST));
        expect(yield* kept(yield* placeOf(ledger, "counting")), "and the values kept").toEqual(
          after(messages),
        );
      }),
    ),
  check(30),
);

// L8. Plant: retry a failure, and it is red, a call after `BadRow`; leave the engine's `StoreFailed` as the defect, and it is red, the defect is
// not `ProgramUnavailable`; wrap only append failures, and it is red on a read.
it.effect.prop(
  "L8 property: a Ledger failure ends the life as ProgramUnavailable: for every drawn failure at call k, on a read or an append, kept first or not, the life ends with the defect ProgramUnavailable whose reason is the very failure the Ledger gave, the life makes no Ledger call after it, and a life on a rebuilt layer then runs to what a plain fold gives",
  { draw: draws, spot: spots, drawn: failures },
  ({ draw, spot, drawn }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const messages = whole(draw);
        const clean = yield* countCalls((ledger) =>
          Effect.flatMap(makeWorld, (world) =>
            live(counting(world)(), journalOn(ledger), messages),
          ),
        );
        const count = drawn.kind === "read" ? clean.reads : clean.appends;
        const ledger = yield* memoryLedger();
        const stand = standIn(ledger, { _tag: "Fails", at: spot % count, ...drawn });
        const world = yield* makeWorld;
        const one = yield* live(counting(world)(), journalOn(stand.service), messages);
        const calls = stand.calls.length;
        const reason = Option.map(unavailableOf(one.exit), (error) => error.reason);

        expect(reason, "the life ends with ProgramUnavailable, holding the very failure").toEqual(
          Option.some(stand.given[0]),
        );
        expect(Option.getOrUndefined(reason) === stand.given[0], "the same object").toBe(true);
        expect(
          Option.getOrUndefined(unavailableOf(one.exit))?.cause === stand.given[0],
          "and its cause, so a printed error shows what is under it",
        ).toBe(true);
        expect(stand.calls.at(-1)?.answer, "and no Ledger call after it").toBe(drawn.failure);

        const next = later(draw, messages.length);
        const two = yield* live(counting(world)(), journalOn(stand.service), next);

        expect(stand.calls.length, "the next life reads the ledger again").toBeGreaterThan(calls);
        expect(Exit.isSuccess(two.exit), "a life on a rebuilt layer ends well").toBe(true);
        expect(
          yield* kept(yield* placeOf(ledger, "counting")),
          "and keeps what a plain fold gives",
        ).toEqual(after([...ranOf(world, messages), ...next]));
      }),
    ),
  check(40),
);

// L9. Plant: retry a refusal, and it is red on the call count; swallow it and go on, and it is red.
it.effect.prop(
  "L9 property: a refusal is a defect, not ProgramUnavailable: a step that writes a state larger than the ledger keeps ends the life with the TooBig the Ledger gave as its defect, the refused append is the life's last Ledger call, and nothing of that save is kept",
  {
    size: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1_500, maximum: 4_000 }))),
  },
  ({ size }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* memoryLedger({ limits: { bytes: 1_200 } });
        const stand = standIn(ledger);
        const exit = yield* Stream.make(1, size).pipe(
          growing(),
          Stream.runDrain,
          Effect.provide(journalOn(stand.service)),
          Effect.exit,
        );
        const defect = defectOf(exit);
        const answers = stand.calls.map((call) => call.answer);
        const entries = [...(yield* entriesOf(ledger, "journal/growing"))];

        expect(
          Schema.is(Schema.Struct({ _tag: Schema.Literal("TooBig") }))(defect),
          "the life ends with TooBig",
        ).toBe(true);
        expect(Option.isNone(unavailable(defect)), "and not ProgramUnavailable").toBe(true);
        expect(
          answers.filter((answer) => answer === "TooBig"),
          "the refusal came once",
        ).toEqual(["TooBig"]);
        expect(answers.at(-1), "as the life's last Ledger call").toBe("TooBig");
        expect(
          entries.filter((entry) => JSON.stringify(entry.body).includes("x".repeat(size))),
          "nothing of that save is kept",
        ).toEqual([]);
      }),
    ),
  check(10),
);

// L10. Plant: skip an entry the journal cannot read, and it is red: a step runs.
it.effect.prop(
  "L10 property: a foreign entry is found at boot: with an entry another writer put on journal/<name>, with a body that is no frame of the journal, after a drawn first life, the next life ends with a defect before its first step and never tries to append anything but its open",
  { draw: draws, note: Arbitrary.schema(Schema.Json) },
  ({ draw, note }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const world = yield* makeWorld;
        const first = before(draw);
        const next = later(draw, first.length);

        yield* live(counting(world)(), journalOn(ledger), first);
        yield* ledger
          .append("journal/counting", EntryId.make("foreign"), { type: "note", body: { note } })
          .pipe(Effect.orDie);

        const saves = (entries: Iterable<{ readonly type: string }>) =>
          [...entries].filter((entry) => entry.type !== "opened").length;
        const held = saves(yield* entriesOf(ledger, "journal/counting"));
        const stand = standIn(ledger);
        const two = yield* live(counting(world)(), journalOn(stand.service), next);

        expect(
          Exit.isFailure(two.exit) && Cause.hasDies(two.exit.cause),
          "the life ends with a defect",
        ).toBe(true);
        expect(
          next.map((message) => runsOf(world, "counting", message.id)),
          "before its first step",
        ).toEqual(next.map(() => 0));
        expect(
          saves(yield* entriesOf(ledger, "journal/counting")),
          "and appends nothing but its open",
        ).toBe(held);
        expect(
          stand.calls.filter(
            (call) => call.kind === "append" && !String(call.id).startsWith("opened:"),
          ),
          "it never tried to",
        ).toEqual([]);
      }),
    ),
  check(30),
);

/** One message, to try a save on an open. */
const one = (id: number): ReadonlyArray<Move> =>
  later({ ...emptyDraw, later: [[]] }, id).slice(0, 1);

// L11. Plant: keep the lock, and it is red; count the opens in the layer, not on the stream, and the other layer's open is red.
it.effect.prop(
  "L11 property: a second open takes it over: for every drawn set of names, a second open of a name still open, in the same layer and then in another layer over the same ledger, succeeds; another name opens beside them; the first two opens' next saves are refused with TakenOver naming their own open and the newest, 3; the newest's save is kept; and the name beside them is not touched",
  { drawn: names },
  ({ drawn }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const [name = "", other = "other"] = drawn;
        const journal = Context.get(yield* Layer.build(journalOn(ledger)), Journal);
        const elsewhere = Context.get(yield* Layer.build(journalOn(ledger)), Journal);
        const world = yield* makeWorld;
        const first = yield* journal.open(name);
        const second = yield* journal.open(name);
        const side = yield* journal.open(other);
        const away = yield* elsewhere.open(name);
        const program = counting(world, name)();
        const besides = counting(world, other)();
        const lives = [
          yield* live(program, first, one(1)),
          yield* live(program, second, one(2)),
          yield* live(program, away, one(3)),
          yield* live(besides, side, one(4)),
        ];
        expect(
          lives.map((life) => takenOverOf(life.exit)),
          "the older opens are refused, the newest and the name beside them kept",
        ).toEqual([{ open: 1, newest: 3 }, { open: 2, newest: 3 }, "kept", "kept"]);
        expect(
          runsOf(world, name, 1) + runsOf(world, name, 2),
          "no refused save ran its body",
        ).toBe(0);
      }),
    ),
  check(30),
);

// L12. Plant: run each Ledger call with no captured context, and it is red: the tracer holds no `ledger.*` span.
it.effect.prop(
  "L12 property: spans go to the app's tracer: for every drawn run under a test tracer, cut inside step k, the tracer holds ledger.read and ledger.append spans for the journal's calls, and the ledger holds no stream but journal/<name>",
  { draw: draws },
  ({ draw }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const world = yield* makeWorld;
        const first = before(draw);
        const traced = tracing();

        yield* cut(
          counting(world)(),
          world,
          journalOn(ledger),
          [...first, subject(draw, first.length, "wait")],
          traced,
        );

        const spans = new Set(traced.spans().map((span) => span.name));

        expect(spans.has("ledger.read"), "a ledger.read span").toBe(true);
        expect(spans.has("ledger.append"), "a ledger.append span").toBe(true);
        expect(yield* streamsOf(ledger, ""), "and no stream but the journal's").toEqual([
          "journal/counting",
        ]);
      }),
    ),
  check(20),
);

// O5. Plant: treat every conflict as stale, and (h0) is red; skip the read after a conflict, and (h) is red: the copy is refused on a stale view,
// or its save lands over the newer open.
it.effect.prop(
  "O5 property: the ledger's held save: for every drawn run whose append k is held after its read until a newer open on another layer and 0 to 2 of its saves landed (h), the held append is refused, as a moved head, as a resend of the newer open's own record kept elsewhere, or as its id held with another body, the copy reads the stream once more, as one engine reload, writes nothing and ends with TakenOver naming open 1 and newest 2, and the stream is as the newer open left it; with a conflict and no newer open (h0), the copy reads again and its save is kept",
  { draw: draws, spot: spots, saves: between(0, 2), none: pick([true, false]) },
  ({ draw, spot, saves, none }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const messages = whole(draw);
        const clean = yield* countCalls((ledger) =>
          Effect.flatMap(makeWorld, (world) =>
            live(counting(world)(), journalOn(ledger), messages),
          ),
        );
        // Any append but the open's, which is the first.
        const at = 1 + (spot % (clean.appends - 1));
        const ledger = yield* memoryLedger();
        const world = yield* makeWorld;

        if (none) {
          const stand = standIn(ledger, { _tag: "Won", at });
          const one = yield* live(counting(world)(), journalOn(stand.service), messages);

          expect(
            takenOverOf(one.exit),
            "a conflict with no newer open is read again, and the life ends well",
          ).toBe("kept");
          expect(yield* kept(yield* placeOf(ledger, "counting")), "its saves are kept").toEqual(
            after(messages),
          );

          return;
        }

        const held = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const stand = standIn(ledger, undefined, { at, held, release });
        const older = yield* live(counting(world)(), journalOn(stand.service), messages).pipe(
          Effect.forkScoped,
        );

        yield* Deferred.await(held);

        const seen = stand.calls.length;
        const theirs = yield* live(
          counting(yield* makeWorld)(),
          journalOn(ledger),
          later(draw, 100).slice(0, saves),
        );
        const left = shapeOf(yield* entriesOf(ledger, "journal/counting"));

        yield* Deferred.succeed(release, undefined);

        const one = yield* Fiber.join(older);

        expect(Exit.isSuccess(theirs.exit), "the newer open's life ends well").toBe(true);
        expect(takenOverOf(one.exit), "the held copy ends with TakenOver").toEqual({
          open: 1,
          newest: 2,
        });
        const [answer, ...rest] = stand.calls
          .slice(seen)
          .map((call) => (call.kind === "append" ? call.answer : call.kind));

        expect(
          ["RevisionConflict", "Placed", "IdReused"].includes(answer ?? ""),
          `its append is refused by the newer open's records: ${answer}`,
        ).toBe(true);
        // A moved head or a resend kept elsewhere is a conflict to the engine, which reloads the log whole before the save's check ends the life:
        // one reload's reads. An id held with another body is a refusal, not a conflict: the engine's next read finds the newer open, and
        // the life ends after that one read.
        const revision = stand.calls[seen]?.expectedRevision;
        expect(stand.calls[seen + 1]?.after, "the held copy reads after its last known head").toBe(
          revision,
        );
        expect(stand.calls[seen + 1]?.rows, "it sees the winning suffix").toBe(
          left.length - (revision ?? 0),
        );
        expect(rest, "it reads once more, one reload or one read, and calls nothing after").toEqual(
          answer === "IdReused" ? ["read"] : reloadReads(stand.calls[seen + 1]),
        );
        expect(
          shapeOf(yield* entriesOf(ledger, "journal/counting")),
          "the stream is as the newer open left it",
        ).toEqual(left);
      }),
    ),
  check(50),
);

// O6. Plant: write the open with no random id, and (o1) is red, both own one count; build the open's id from a random value, and the id line
// is red; answer `IdReused` on an open as a defect, and (o1) is red, the second open dies.
it.effect.prop(
  "O6 property: two opens at once on the ledger: after 0 to 2 opens, two opens on two layers read the same head before either appends, the loser's append held until the winner's open landed and then sent plain (o1), sent twice (o2), or answered with an earlier Placed (o3); the two hold different counts, the loser counts again and is the newest, each open's entry id is opened:<count> once, and the winner's first save is refused",
  { prior: between(0, 2), loser: pick(["plain", "resent", "elsewhere"] as const) },
  ({ prior, loser }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();

        for (let index = 0; index < prior; index += 1) {
          yield* placeOf(ledger, "counting");
        }

        const held = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const trouble =
          loser === "resent"
            ? ({ _tag: "Resent", at: 0 } as const)
            : loser === "elsewhere"
              ? ({ _tag: "Elsewhere", at: 0 } as const)
              : undefined;
        const late = standIn(ledger, trouble, { at: 0, held, release });
        const opening = yield* Layer.build(journalOn(late.service)).pipe(
          Effect.flatMap((built) => Context.get(built, Journal).open("counting")),
          Effect.forkScoped,
        );

        // A journal that never appends at its open never reaches the hold: the law goes on, and its lines say what is missing.
        yield* Effect.raceFirst(Deferred.await(held), Effect.asVoid(Fiber.await(opening)));

        const winner = yield* placeOf(ledger, "counting");

        yield* Deferred.succeed(release, undefined);

        const newest = yield* Fiber.join(opening);
        expect(late.calls.filter((call) => call.kind === "read").map((call) => call.after)).toEqual(
          [0, prior],
        );
        const world = yield* makeWorld;
        const first = yield* live(counting(world)(), winner, one(1));
        const second = yield* live(counting(world)(), newest, one(2));
        const opens = [...(yield* entriesOf(ledger, "journal/counting"))].filter(
          (entry) => entry.type === "opened",
        );

        expect(takenOverOf(first.exit), "the winner's first save is refused").toEqual({
          open: prior + 1,
          newest: prior + 2,
        });
        expect(takenOverOf(second.exit), "the loser counted again and owns").toBe("kept");
        expect(
          opens.map((entry) => entry.id),
          "each open's id is opened:<count>, once each",
        ).toEqual(Array.from({ length: prior + 2 }, (_, index) => `opened:${index + 1}`));
      }),
    ),
  check(30),
);

// O6, lost answer. Plant: drop the claim's own-open lookup, so a claim called again counts its kept open a second time, and it is red: two
// opens with one id.
it.effect.prop(
  "O6 property, lost answer: after 0 to 2 opens, an open whose append the Ledger kept and then answered RevisionConflict (o4) reads again, finds its own open and counts no second one: the stream holds one opened entry per open, opened:1 to opened:<n> with no id twice, and the open owns, its first save kept",
  { prior: between(0, 2) },
  ({ prior }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();

        for (let index = 0; index < prior; index += 1) {
          yield* placeOf(ledger, "counting");
        }

        const won = standIn(ledger, { _tag: "Won", at: 0 });
        const opened = yield* Layer.build(journalOn(won.service)).pipe(
          Effect.flatMap((built) => Context.get(built, Journal).open("counting")),
        );
        expect(won.calls.filter((call) => call.kind === "read").map((call) => call.after)).toEqual([
          0,
          prior,
        ]);
        const world = yield* makeWorld;
        const life = yield* live(counting(world)(), opened, one(1));
        const opens = [...(yield* entriesOf(ledger, "journal/counting"))].filter(
          (entry) => entry.type === "opened",
        );
        const ids = opens.map((entry) => Schema.decodeUnknownSync(OpenBody)(entry.body).record.id);

        expect(
          opens.map((entry) => entry.id),
          "one opened entry per open, counted 1 to n",
        ).toEqual(Array.from({ length: prior + 1 }, (_, index) => `opened:${index + 1}`));
        expect(new Set(ids).size, "no open's id is counted twice").toBe(ids.length);
        expect(takenOverOf(life.exit), "the open owns: its first save is kept").toBe("kept");
      }),
    ),
  check(30),
);

// O7. Plant: skip the open's schema, and (f) is red; answer every `IdReused` as a conflict, and (i) is red, the save goes on.
it.effect.prop(
  "O7 property: the log's open records are checked: an entry another writer put on journal/<name> that looks like an open, with count 0, a count that is not whole, or a count the log already holds (f), ends the next life with a defect naming the stream, before its first step and with no append; and an IdReused on a save that is not an open (i), with no newer open, ends the life with IdReused as its defect, never tried again: the life reads the stream once to look for a newer open, and appends no more",
  { draw: draws, spot: spots, bad: pick(["zero", "fraction", "repeat", "reused"] as const) },
  ({ draw, spot, bad }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const world = yield* makeWorld;
        const messages = whole(draw);

        if (bad === "reused") {
          const clean = yield* countCalls((ledger) =>
            Effect.flatMap(makeWorld, (world) =>
              live(counting(world)(), journalOn(ledger), messages),
            ),
          );
          const at = 1 + (spot % (clean.appends - 1));
          const stand = standIn(ledger, { _tag: "Reused", at });
          const life = yield* live(counting(world)(), journalOn(stand.service), messages);
          const reused = stand.calls.findIndex((call) => call.answer === "IdReused");

          expect(
            Schema.is(Schema.Struct({ _tag: Schema.Literal("IdReused") }))(defectOf(life.exit)),
            "IdReused",
          ).toBe(true);
          expect(stand.calls[reused + 1]?.after).toBe(stand.calls[reused]?.expectedRevision);
          expect(
            stand.calls.slice(reused + 1).map((call) => call.kind),
            "one read for a newer open, and no append after it",
          ).toEqual(["read"]);

          return;
        }

        yield* live(counting(world)(), journalOn(ledger), before(draw));
        yield* ledger
          .append("journal/counting", EntryId.make("intruder"), {
            type: "opened",
            body: {
              record: {
                _tag: "opened",
                count: bad === "zero" ? 0 : bad === "fraction" ? 1.5 : 1,
                id: "x",
              },
            },
          })
          .pipe(Effect.orDie);

        const stand = standIn(ledger);
        const next = later(draw, 50);
        const life = yield* live(counting(world)(), journalOn(stand.service), next);
        const defect = defectOf(life.exit);

        expect(
          Exit.isFailure(life.exit) && Cause.hasDies(life.exit.cause),
          "the life ends with a defect",
        ).toBe(true);
        expect(
          defect instanceof Error ? defect.message : String(defect),
          "naming the stream",
        ).toContain("journal/counting");
        expect(
          next.map((message) => runsOf(world, "counting", message.id)),
          "before its first step",
        ).toEqual(next.map(() => 0));
        expect(
          stand.calls.filter((call) => call.kind === "append"),
          "with no append",
        ).toEqual([]);
      }),
    ),
  check(30),
);

/** What GitHub's users API answers for a user, cut to what the law reads. */
const user = (login: string) => ({ login, type: "User" });

/** A client that answers each request with the user it names. */
const standInClient = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.sync(() =>
      HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(user(request.url.split("/").at(-1) ?? "")), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    ),
  ),
);

// L14. Plant: make `layer` give a service of its own in place of `Journal`, and it is red (and the type line in `JournalLedger.types.test.ts`).
it.effect(
  "L14 scenario: the swap is one line: the hacker's github program, run once on the memory journal and once on the journal on the ledger over a memory ledger, with only the line that gives the journal changed, logs the same lines",
  () =>
    // scenario: the ticket's own program and its one-line swap; no generated input says what the hacker writes.
    Effect.gen(function* () {
      const users = ["octocat", "hubot", "octocat"];

      yield* onMemory(users).pipe(Effect.provide(standInClient));

      const memory = yield* TestConsole.logLines;

      yield* onLedger(users).pipe(Effect.provide(standInClient));

      const both = yield* TestConsole.logLines;

      expect(memory, "the memory journal logs each answer").toEqual(users.map(user));
      expect(both.slice(memory.length), "the ledger journal logs the same").toEqual(memory);
    }),
);

// L17. Plant: drop the decode, and it is red.
it.effect(
  "L17 scenario: settings: a layer given conflicts 0 dies when built, naming conflicts, and the defaults decode",
  () =>
    // scenario: one value under the bound and the default; the bound's check is Effect's own schema.
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        Effect.scoped(
          Layer.build(
            JournalLedger.layer({ conflicts: 0 }).pipe(Layer.provide(MemoryLedger.layer())),
          ),
        ),
      );
      const defect = defectOf(exit);

      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause), "the build dies").toBe(true);
      expect(String(defect), "naming conflicts").toContain("conflicts");
      expect(Schema.decodeUnknownSync(JournalLedger.Settings)(JournalLedger.defaults)).toEqual(
        JournalLedger.defaults,
      );
      expect(JournalLedger.defaults, "five conflicts in a row").toEqual({ conflicts: 5 });
    }),
);
