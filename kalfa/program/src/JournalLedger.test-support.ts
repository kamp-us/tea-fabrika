// What the laws of the journal on the ledger share: a stand-in `RemoteLedger` over the memory ledger that notes every call and does one kind of
// trouble to one call, the drawn troubles and process names, the entry ids the plan's table gives, and the ways a law reads a stream back. The
// stand-in passes every other call through, so the memory ledger's own checks and spans stay in the run.
import {
  type Entry,
  EntryId,
  EntryName,
  IdReused,
  Placed,
  Position,
  RemoteLedger,
  Revision,
  RevisionConflict,
  child,
} from "@kalfa/ledger";
import { BadRow, StorageFailed, Unreachable } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import {
  Arbitrary,
  Cause,
  Console,
  Context,
  Deferred,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  Schema,
  Stream,
} from "effect";
import { Base64Url } from "effect/encoding";
import { HttpClient } from "effect/http";

import { Journal } from "./Journal.ts";
import * as JournalLedger from "./JournalLedger.ts";
import { between, pick } from "./laws/support.test-support.ts";
import * as Program from "./Program.ts";
import * as State from "./State.ts";

// ---- the ledger a law runs on

/** One memory ledger, built in the law's scope, as the service a stand-in wraps. */
export const memoryLedger = (settings?: Parameters<typeof MemoryLedger.layer>[0]) =>
  Effect.map(Layer.build(MemoryLedger.layer(settings)), (built) =>
    Context.get(built, RemoteLedger),
  );

/** The journal on the ledger over one `RemoteLedger` service: a new build each time a life provides it. */
export const journalOn = (
  ledger: RemoteLedger["Service"],
  settings: JournalLedger.Settings = JournalLedger.defaults,
): Layer.Layer<Journal> =>
  JournalLedger.layer(settings).pipe(Layer.provide(Layer.succeed(RemoteLedger, ledger)));

/** Every entry of a stream, oldest first. */
export const entriesOf = (ledger: RemoteLedger["Service"], stream: string) =>
  Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(Effect.orDie);

/** Every stream the ledger holds, under a prefix, sorted. */
export const streamsOf = (ledger: RemoteLedger["Service"], prefix: string) =>
  Effect.map(Stream.runCollect(ledger.streams(prefix)).pipe(Effect.orDie), (names) =>
    names.toSorted(),
  );

/** A place on the journal stream of `name`, opened on a new build of the journal over the ledger, in the law's scope. */
export const placeOf = (ledger: RemoteLedger["Service"], name: string) =>
  Effect.flatMap(Layer.build(journalOn(ledger)), (built) => Context.get(built, Journal).open(name));

// ---- the ids the plan's table gives

const encoder = new TextEncoder();

/** A record's own key, as an id: base64url of its UTF-8 bytes. */
const encoded = (key: string): EntryId => EntryId.make(Base64Url.encode(encoder.encode(key)));

/** A frame's record, read only as far as its id needs. */
const Record = Schema.Struct({
  record: Schema.Struct({
    _tag: Schema.String,
    id: Schema.optionalKey(Schema.String),
    sourceId: Schema.optionalKey(Schema.String),
    event: Schema.optionalKey(Schema.Struct({ id: Schema.Int })),
    count: Schema.optionalKey(Schema.Finite),
  }),
});

/** The id and type the plan's table gives the record an entry holds, read from the entry's body alone. */
export const expectedOf = (body: unknown): { readonly id: string; readonly type: string } => {
  const { record } = Schema.decodeUnknownSync(Record)(body);
  const named = (name: string, key: string | undefined) =>
    key === undefined ? "a record with no key" : child(EntryName.make(name), encoded(key));

  switch (record._tag) {
    case "birth":
      return { id: "birth", type: "birth" };
    case "message":
      return { id: named("message", record.id), type: "message" };
    case "applied":
    case "receipt":
      return { id: named(record._tag, record.sourceId), type: record._tag };
    case "confirmed":
      return {
        id:
          record.event === undefined
            ? "a confirmation with no id"
            : child(EntryName.make("confirmed"), EntryId.make(String(record.event.id))),
        type: "confirmed",
      };
    case "opened":
      return {
        id:
          record.count === undefined
            ? "an open with no count"
            : child(EntryName.make("opened"), EntryId.make(String(record.count))),
        type: "opened",
      };
    default:
      return { id: `an unknown record ${record._tag}`, type: record._tag };
  }
};

// ---- the stand-in

/** A Ledger failure a stand-in answers with, by its tag. */
type FailureTag = "Unreachable" | "StorageFailed" | "BadRow";

/**
 * The one trouble a stand-in makes. `at` counts from 0 among the calls of one kind across the stand-in's whole life: appends for
 * `Conflicts`, `Won`, `Resent` and `Elsewhere`, and calls of `kind` for `Fails`.
 *
 * - `Conflicts`: the append at `at` and the next `times - 1` appends are answered `RevisionConflict`, and none of them is kept (c).
 * - `Won`: the append at `at` is kept, then answered `RevisionConflict` with the head after it (w).
 * - `Fails`: the call at `at` is answered with the failure; an append is kept first when `kept` says (f).
 * - `Resent`: the append at `at` is sent to the ledger twice, and the second answer is given back (d).
 * - `Elsewhere`: the append at `at` is kept nowhere and answered with the `Placed` of the last entry at or before the revision it expected, or
 *   of the stream's last entry when it expected none, as a resend whose first answer sits at an earlier revision is (e).
 * - `Reused`: the append at `at` is kept nowhere and answered `IdReused`, as an id another body holds is (i).
 */
type Trouble =
  | { readonly _tag: "Conflicts"; readonly at: number; readonly times: number }
  | { readonly _tag: "Won"; readonly at: number }
  | {
      readonly _tag: "Fails";
      readonly kind: "read" | "append";
      readonly at: number;
      readonly failure: FailureTag;
      readonly kept: boolean;
    }
  | { readonly _tag: "Resent"; readonly at: number }
  | { readonly _tag: "Elsewhere"; readonly at: number }
  | { readonly _tag: "Reused"; readonly at: number };

/**
 * A hold on one append, beside the trouble: the append at `at`, counted as the trouble counts, tells `held` and waits for `release` before it
 * goes on, so a law lets another writer act between a journal's read and its append (h, o).
 */
interface Hold {
  readonly at: number;
  readonly held: Deferred.Deferred<void>;
  readonly release: Deferred.Deferred<void>;
}

/** One call the stand-in saw: its kind, its stream, what it sent, the head the journal last saw on that stream before it, and the answer's tag. */
interface Call {
  readonly kind: "read" | "append";
  readonly stream: string;
  readonly after: number | undefined;
  readonly id: string | undefined;
  readonly expectedRevision: number | undefined;
  /** The revision of the last entry the journal read on this stream, or of its last `Placed` there; undefined before either. */
  readonly seen: number | undefined;
  readonly answer: string;
  /** For a read that answered: how many of its entries are the engine's records, not opens. Undefined for an append or a failed read. */
  readonly records: number | undefined;
  /** All entries the read returned, including opens. */
  readonly rows: number | undefined;
  /** Has this stream shown an engine record in a read or a successful append by now? */
  readonly hasRecords: boolean;
}

const failureOf = (tag: FailureTag) => {
  const cause = Redacted.make("the stand-in's failure");

  switch (tag) {
    case "Unreachable":
      return new Unreachable({ cause });
    case "StorageFailed":
      return new StorageFailed({ cause });
    case "BadRow":
      return new BadRow({ cause });
  }
};

/**
 * A stand-in `RemoteLedger` over `ledger`: it notes each read and append in `calls`, does `trouble` to its one call, holds one append when
 * `hold` says, and keeps each failure it made in `given`, so a law compares by identity.
 */
export const standIn = (ledger: RemoteLedger["Service"], trouble?: Trouble, hold?: Hold) => {
  const calls: Array<Call> = [];
  const given: Array<unknown> = [];
  const seen = new Map<string, number>();
  const withRecords = new Set<string>();
  let reads = 0;
  let appends = 0;

  const note = (
    call: Omit<Call, "seen" | "records" | "rows" | "hasRecords">,
    records?: number,
    rows?: number,
  ) => {
    if (records) withRecords.add(call.stream);
    calls.push({
      ...call,
      seen: seen.get(call.stream),
      records,
      rows,
      hasRecords: withRecords.has(call.stream),
    });
  };

  const service = RemoteLedger.of({
    ...ledger,
    read: (stream, after, options) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const index = reads;

          reads += 1;

          if (trouble?._tag === "Fails" && trouble.kind === "read" && trouble.at === index) {
            const failure = failureOf(trouble.failure);

            given.push(failure);
            note({
              kind: "read",
              stream,
              after,
              id: undefined,
              expectedRevision: undefined,
              answer: failure._tag,
            });

            return Stream.fail(failure);
          }

          const entries = yield* Stream.runCollect(ledger.read(stream, after, options));

          note(
            {
              kind: "read",
              stream,
              after,
              id: undefined,
              expectedRevision: undefined,
              answer: "read",
            },
            entries.filter((entry) => entry.type !== "opened").length,
            entries.length,
          );
          seen.set(stream, entries.at(-1)?.revision ?? after);

          return Stream.fromIterable(entries);
        }),
      ),
    append: (stream, id, entry, options) =>
      Effect.gen(function* () {
        const index = appends;
        const expectedRevision = options?.expectedRevision;
        const answered = (answer: string) =>
          note({ kind: "append", stream, after: undefined, id, expectedRevision, answer });

        appends += 1;

        if (hold !== undefined && hold.at === index) {
          yield* Deferred.succeed(hold.held, undefined);
          yield* Deferred.await(hold.release);
        }

        if (trouble?._tag === "Reused" && index === trouble.at) {
          answered("IdReused");

          return yield* new IdReused({});
        }

        if (
          trouble?._tag === "Conflicts" &&
          index >= trouble.at &&
          index < trouble.at + trouble.times
        ) {
          const head = (yield* entriesOf(ledger, stream)).length;

          answered("RevisionConflict");

          return yield* new RevisionConflict({
            expected: expectedRevision ?? Revision.make(0),
            actual: Revision.make(head),
          });
        }

        if (trouble?._tag === "Won" && index === trouble.at) {
          const placed = yield* ledger.append(stream, id, entry, options);

          answered("RevisionConflict");

          return yield* new RevisionConflict({
            expected: expectedRevision ?? Revision.make(0),
            actual: placed.revision,
          });
        }

        if (trouble?._tag === "Fails" && trouble.kind === "append" && index === trouble.at) {
          const failure = failureOf(trouble.failure);

          if (trouble.kept) {
            yield* ledger.append(stream, id, entry, options);
          }

          given.push(failure);
          answered(failure._tag);

          return yield* failure;
        }

        if (trouble?._tag === "Elsewhere" && index === trouble.at) {
          const last = [...(yield* entriesOf(ledger, stream))]
            .filter((found) => expectedRevision === undefined || found.revision <= expectedRevision)
            .at(-1);

          answered("Placed");

          return new Placed({
            revision: last?.revision ?? Revision.make(0),
            position: last?.position ?? Position.make(0),
          });
        }

        if (trouble?._tag === "Resent" && index === trouble.at) {
          yield* Effect.ignore(ledger.append(stream, id, entry, options));
        }

        return yield* ledger.append(stream, id, entry, options).pipe(
          Effect.tap((placed) =>
            Effect.sync(() => {
              if (entry.type !== "opened") withRecords.add(stream);
              answered("Placed");
              seen.set(stream, placed.revision);
            }),
          ),
          Effect.tapError((error) => Effect.sync(() => answered(error._tag))),
        );
      }),
  });

  return { service, calls, given };
};

// ---- the generators

/** Text with each lone surrogate, half of a character and no text, put as the replacement character. */
// The compiler's ES2023 library has no type for toWellFormed; the pinned Node runs it.
const wellFormed = (text: string): string =>
  (text as string & { toWellFormed(): string }).toWellFormed();

/** A process name: plain, with `/` in it, empty, or of non-ASCII text. */
const NAMES = ["counting", "a/b", "", "név-ü", "日本/語", "x", "journal", "with space"] as const;

/**
 * A drawn set of process names: a drawn name, the same with `/journal` after it and with `journal/` before it, the empty name, and one of
 * non-ASCII text, each once (n).
 */
export const names: Arbitrary.Arbitrary<ReadonlyArray<string>> = Arbitrary.all({
  base: pick(NAMES),
  tail: Arbitrary.schema(Schema.String),
  other: pick(["ü", "名前", "ğ/ş"] as const),
}).pipe(
  Arbitrary.map(({ base, tail, other }) => {
    // A name is text: a lone surrogate is no character, and no stream name.
    const name = wellFormed(`${base}${tail}`);

    return [
      ...new Set([name, `${name}/journal`, `journal/${name}`, "", wellFormed(`${other}${tail}`)]),
    ];
  }),
);

/** One drawn process name, of any of the kinds `names` gives. */
export const oneName: Arbitrary.Arbitrary<string> = Arbitrary.all({
  all: names,
  at: between(0, 4),
}).pipe(Arbitrary.map(({ all, at }) => all[at % all.length] ?? "counting"));

/** Where a trouble falls: a whole number the law takes modulo the count of calls a clean life makes. */
export const spots: Arbitrary.Arbitrary<number> = between(0, 1_000);

/** A failure a ledger may answer with, on a read or an append, kept first or not (f). */
export const failures = Arbitrary.all({
  failure: pick(["Unreachable", "StorageFailed", "BadRow"] as const),
  kind: pick(["read", "append"] as const),
  kept: pick([true, false]),
});

/** A bound on conflicts in a row, and a count of conflicts from none to one past the bound (c). */
export const conflicts = Arbitrary.all({ bound: between(1, 4), extra: between(0, 5) }).pipe(
  Arbitrary.map(({ bound, extra }) => ({ bound, times: extra % (bound + 2) })),
);

/** How many reads and appends a clean life makes, counted on a fresh memory ledger. */
export const countCalls = <A>(life: (ledger: RemoteLedger["Service"]) => Effect.Effect<A>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const ledger = standIn(yield* memoryLedger());

      yield* life(ledger.service);

      return {
        reads: ledger.calls.filter((call) => call.kind === "read").length,
        appends: ledger.calls.filter((call) => call.kind === "append").length,
      };
    }),
  );

/** The entries of a stream as a law compares them: everything but the time each arrived. */
export const shapeOf = (entries: Iterable<Entry>) =>
  [...entries].map(({ id, revision, type, body }) => ({ id, revision, type, body }));

const TakenOverShape = Schema.Struct({
  _tag: Schema.Literal("TakenOver"),
  open: Schema.Finite,
  newest: Schema.Finite,
});

/**
 * How a life ended, as the takeover laws compare it: `kept` when it ended well, the open and the newest open its `TakenOver` names, or its
 * defect as text.
 */
export const takenOverOf = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) {
    return "kept" as const;
  }

  const defect = Cause.squash(exit.cause);

  return Schema.is(TakenOverShape)(defect)
    ? { open: defect.open, newest: defect.newest }
    : String(defect);
};

/** The first defect of a life, when it is a `ProgramUnavailable`. */
export const unavailable = (defect: unknown): Option.Option<JournalLedger.ProgramUnavailable> =>
  Schema.is(JournalLedger.ProgramUnavailable)(defect) ? Option.some(defect) : Option.none();

// ---- the programs of their own

/** A state of text, so a step can write one larger than a small ledger keeps (r). */
const Big = State.make("big", { schema: Schema.String, defaultValue: () => "" });

/** A program whose step writes as many characters as its message says. */
export const growing = Program.make("growing").pipe(
  Program.inputs(Schema.Int, function* (size) {
    yield* Big.set("x".repeat(size));
  }),
);

const Lookup = Schema.TaggedStruct("lookup", { user: Schema.String });

const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

/** The hacker's `github` program, as `Hacker.test-support.ts` writes it. */
const github = Program.make("github").pipe(
  Program.inputs(Lookup, function* (message) {
    const res = yield* HttpClient.get(`https://api.github.com/users/${message.user}`);

    yield* Console.log(yield* res.json);
    yield* Seen.update((n) => n + 1);
  }),
);

/** The hacker's run on the memory journal: the one line that gives the journal is the only one `onLedger` changes. */
export const onMemory = (users: ReadonlyArray<string>) =>
  Stream.fromIterable(users.map((user) => Lookup.make({ user }))).pipe(
    github(),
    Stream.runDrain,
    Effect.provide(Journal.layerMemory),
  );

/** The same run on the journal on the ledger, over a memory ledger. */
export const onLedger = (users: ReadonlyArray<string>) =>
  Stream.fromIterable(users.map((user) => Lookup.make({ user }))).pipe(
    github(),
    Stream.runDrain,
    Effect.provide(JournalLedger.layer().pipe(Layer.provideMerge(MemoryLedger.layer()))),
  );
