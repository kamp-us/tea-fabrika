/**
 * The memory ledger, the `@kalfa/ledger/memory` entry point: a Ledger kept in the process, for tests and small tools.
 *
 * **Details**
 *
 * It is the whole protocol with nothing under it: every check of an append, the resend rule, the expected revision, a read by revision and the spans. It
 * holds its entries as JSON text, as a SQLite row will, and parses them again on the way out, so a caller that changes what it sent or what it read changes
 * nothing kept. Its state is one `SubscriptionRef`, changed by one `SubscriptionRef.modify` for each append, so the decision and the keep are one step, and a state is
 * published to the waiting callers only once it is kept. A wait is its own caller's subscription to those states, so no reader's code runs inside an append.
 * One build gives the Ledger and the RemoteLedger as one ledger. It logs nothing and raises no `Failure`: nothing in memory can fail to answer.
 */
import {
  Clock,
  Context,
  Effect,
  HashMap,
  Layer,
  Option,
  Predicate,
  Result,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect";
import { Placed, Position, Revision } from "./Entry.ts";
import type { Entry, NewEntry } from "./Entry.ts";
import type { EntryId } from "./EntryId.ts";
import { EmptyTypes } from "./Errors.ts";
import type { IdReused, RevisionConflict } from "./Errors.ts";
import * as Checks from "./internal/checks.ts";
import * as Spans from "./internal/spans.ts";
import { type AppendOptions, Ledger, type ReadOptions, RemoteLedger } from "./Ledger.ts";
import { defaults, Settings } from "./Settings.ts";

/** One entry as the memory ledger holds it: JSON as text, as a SQLite row will. */
interface Kept {
  readonly id: EntryId;
  readonly stream: string;
  readonly revision: Revision;
  readonly position: Position;
  readonly arrivedAt: number;
  readonly type: string;
  readonly body: string;
  readonly metadata: string;
}

/** One stream: its entries, oldest first, and where each id sits among them. */
interface Held {
  readonly entries: ReadonlyArray<Kept>;
  readonly ids: HashMap.HashMap<EntryId, number>;
}

/** The whole log: the last position given, the last arrival, and the streams. */
interface State {
  readonly position: number;
  readonly arrivedAt: number;
  readonly streams: HashMap.HashMap<string, Held>;
}

const EMPTY: State = { position: 0, arrivedAt: 0, streams: HashMap.empty() };

/** The head of a stream: how many entries it holds, and 0 for a stream that holds none or is not there. */
const headIn = (current: State, stream: string): Revision =>
  Revision.make(
    Option.match(HashMap.get(current.streams, stream), { onNone: () => 0, onSome: (held) => held.entries.length }),
  );

const NONE: Held = { entries: [], ids: HashMap.empty() };

/** What an append answers inside, and what its span says: `placed` for a new entry, `resent` for the first answer again. */
interface Answer {
  readonly answer: "placed" | "resent";
  readonly placed: Placed;
}

const isSettings = Schema.is(Settings);

const isRevision = Schema.is(Revision);

const isNames = Schema.is(Schema.Array(Schema.String));

/** One append's decision and keep, on the state it read. */
const place = (
  state: State,
  checked: Checks.Checked,
  now: number,
): readonly [Result.Result<Answer, IdReused | RevisionConflict>, State] => {
  const held = Option.getOrElse(HashMap.get(state.streams, checked.stream), () => NONE);
  const at = Option.getOrUndefined(HashMap.get(held.ids, checked.id));
  const first = at === undefined ? undefined : held.entries[at];

  const found =
    first === undefined
      ? undefined
      : {
          type: first.type,
          body: first.body,
          placed: Placed.make({ revision: first.revision, position: first.position }),
        };

  const decided = Checks.decide(found, Revision.make(held.entries.length), checked);

  if (Result.isFailure(decided)) {
    return [Result.fail(decided.failure), state];
  }

  if (Predicate.isTagged(decided.success, "Resent")) {
    return [Result.succeed({ answer: "resent", placed: decided.success.placed }), state];
  }

  const position = Position.make(state.position + 1);
  const arrivedAt = Math.max(now, state.arrivedAt);

  const entry: Kept = {
    id: checked.id,
    stream: checked.stream,
    revision: decided.success.revision,
    position,
    arrivedAt,
    type: checked.type,
    body: checked.body,
    metadata: checked.metadata,
  };

  return [
    Result.succeed({ answer: "placed", placed: Placed.make({ revision: entry.revision, position }) }),
    {
      position,
      arrivedAt,
      streams: HashMap.set(state.streams, checked.stream, {
        entries: [...held.entries, entry],
        ids: HashMap.set(held.ids, checked.id, held.entries.length),
      }),
    },
  ];
};

/** An entry as a read gives it: the text parsed again, so what a caller holds is its own. */
const toEntry = (kept: Kept): Entry => ({
  id: kept.id,
  stream: kept.stream,
  revision: kept.revision,
  position: kept.position,
  arrivedAt: kept.arrivedAt,
  type: kept.type,
  body: Checks.parsed(kept.body),
  metadata: Checks.parsedMetadata(kept.metadata),
});

/**
 * A new, empty memory ledger. A setting the schema refuses dies when the layer is built, naming `limits.bytes`. Each build starts empty.
 *
 * @category layers
 */
export const layer = (settings: Settings = defaults): Layer.Layer<Ledger | RemoteLedger> =>
  Layer.effectContext(
    Effect.gen(function* () {
      if (!isSettings(settings)) {
        return yield* Effect.die(new Error("settings: limits.bytes must be a whole number of 1 or more"));
      }

      const state = yield* SubscriptionRef.make(EMPTY);

      const append = Effect.fn("ledger.append")(function* (
        stream: string,
        id: EntryId,
        entry: NewEntry,
        options?: AppendOptions,
      ) {
        yield* Effect.annotateCurrentSpan(Spans.appendStart);

        const checked = Checks.check(stream, id, entry, options, settings);

        if (Result.isFailure(checked)) {
          const { refusal, seen } = checked.failure;

          yield* Spans.annotateChecked(seen);
          yield* Effect.annotateCurrentSpan(Spans.Attribute.errorType, refusal._tag);

          if (Predicate.isTagged(refusal, "TooBig")) {
            yield* Effect.annotateCurrentSpan({
              [Spans.Attribute.bytes]: refusal.bytes,
              [Spans.Attribute.limit]: refusal.limit,
            });
          }

          return yield* refusal;
        }

        yield* Spans.annotateChecked(Checks.seenIn(checked.success));
        yield* Effect.annotateCurrentSpan(Spans.Attribute.bytes, checked.success.bytes);

        const now = yield* Clock.currentTimeMillis;
        const decided = yield* SubscriptionRef.modify(state, (current) => place(current, checked.success, now));

        if (Result.isFailure(decided)) {
          yield* Effect.annotateCurrentSpan(Spans.Attribute.errorType, decided.failure._tag);

          if (Predicate.isTagged(decided.failure, "RevisionConflict")) {
            yield* Effect.annotateCurrentSpan(Spans.Attribute.actualRevision, decided.failure.actual);
          }

          return yield* decided.failure;
        }

        yield* Effect.annotateCurrentSpan({
          [Spans.Attribute.answer]: decided.success.answer,
          [Spans.Attribute.revision]: decided.success.placed.revision,
          [Spans.Attribute.position]: decided.success.placed.position,
        });

        return decided.success.placed;
      });

      const take = Effect.fn("ledger.read")(function* (stream: string, after: Revision, options?: ReadOptions) {
        yield* Effect.annotateCurrentSpan({ ...Spans.readStart, [Spans.Attribute.after]: after });

        if (!isRevision(after)) {
          return yield* Effect.die(
            new Error(`after must be a revision, a whole number from 0: got ${Checks.describe(after)}`),
          );
        }

        // A stream no append would take holds nothing.
        const named = Checks.isName(stream);

        if (named) {
          yield* Effect.annotateCurrentSpan(Spans.Attribute.destination, stream);
        }

        const types = options?.types;

        if (types !== undefined) {
          if (!isNames(types)) {
            return yield* Effect.die(new Error(`types must be a list of names: got ${Checks.describe(types)}`));
          }

          yield* Effect.annotateCurrentSpan(Spans.Attribute.types, types);

          if (types.length === 0) {
            yield* Effect.annotateCurrentSpan(Spans.Attribute.errorType, "EmptyTypes");

            return yield* new EmptyTypes({});
          }
        }

        const { streams } = yield* SubscriptionRef.get(state);
        const held = named ? HashMap.get(streams, stream) : Option.none();

        const given = Option.match(held, {
          onNone: (): ReadonlyArray<Kept> => [],
          onSome: (each) => each.entries.slice(after),
        })
          .filter((each) => types === undefined || types.includes(each.type))
          .map(toEntry);

        yield* Effect.annotateCurrentSpan(Spans.Attribute.batchCount, given.length);

        return Stream.fromIterable(given);
      });

      const wait = Effect.fn("ledger.wait")(function* (stream: string, after: Revision) {
        yield* Effect.annotateCurrentSpan({ ...Spans.waitStart, [Spans.Attribute.after]: after });

        if (!isRevision(after)) {
          return yield* Effect.die(
            new Error(`after must be a revision, a whole number from 0: got ${Checks.describe(after)}`),
          );
        }

        // A stream no append would take never grows: its wait ends only when it is interrupted.
        if (Checks.isName(stream)) {
          yield* Effect.annotateCurrentSpan(Spans.Attribute.destination, stream);
        }

        // The state now, then each state that is published once its append is kept. Each waiter runs its own filter in its own fiber.
        const grown = yield* SubscriptionRef.changes(state).pipe(
          Stream.map((current) => headIn(current, stream)),
          Stream.filter((head) => head > after),
          Stream.runHead,
        );

        // The changes of a ref never end, so this is always the first head past `after`.
        const revision = yield* Option.match(grown, {
          onNone: () => Effect.die(new Error("the ledger's states ended before the stream grew")),
          onSome: Effect.succeed,
        });

        // The publish of an append resumes this fiber on the append's own call stack, so the caller's code after the answer would run inside the append. A turn of the scheduler first sends it to run after the append has answered.
        yield* Effect.yieldNow;

        yield* Effect.annotateCurrentSpan(Spans.Attribute.revision, revision);

        return revision;
      });

      const list = Effect.fn("ledger.streams")(function* (prefix: string) {
        yield* Effect.annotateCurrentSpan(Spans.streamsStart);

        if (!Predicate.isString(prefix)) {
          return yield* Effect.die(new Error(`prefix must be text: got ${Checks.describe(prefix)}`));
        }

        // A prefix with a lone surrogate starts no name a stream can have, since an append refuses those.
        const text = Checks.isText(prefix);

        const names = text
          ? Array.from(HashMap.keys((yield* SubscriptionRef.get(state)).streams)).filter((name) =>
              name.startsWith(prefix),
            )
          : [];

        if (text) {
          yield* Effect.annotateCurrentSpan(Spans.Attribute.prefix, prefix);
        }

        yield* Effect.annotateCurrentSpan(Spans.Attribute.streamCount, names.length);

        return Stream.fromIterable(names);
      });

      const ledger = Ledger.of({
        append,
        read: (stream, after, options) => Stream.unwrap(take(stream, after, options)),
        wait,
        streams: (prefix) => Stream.unwrap(list(prefix)),
      });

      // One service value under both keys: the RemoteLedger is the Ledger, with no second state.
      return Context.make(Ledger, ledger).pipe(Context.add(RemoteLedger, ledger));
    }),
  );
