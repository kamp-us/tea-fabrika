/**
 * The memory ledger, the `@kalfa/ledger/memory` entry point: a Ledger kept in the process, for tests and small tools.
 *
 * **Details**
 *
 * It is the whole protocol with nothing under it: every check of an append, the resend rule, the expected revision, a read by revision and the spans. It
 * holds its entries as JSON text, as a SQLite row will, and parses them again on the way out, so a caller that changes what it sent or what it read changes
 * nothing kept. Its state is one value, changed by one `SubscriptionRef.modify` for each append and for each whole transaction, so the decision and the keep are
 * one step, and each state is published only once it is kept. A wait reads the published states in its own fiber, and takes one turn of the scheduler before it
 * answers, so no reader's code runs inside an append. A step may not call the ledger it runs in, since that call would keep under the step's own modify and be
 * lost: a gate says while a step runs, and such a call dies. The admissions it is handed run inside that same modify, on a draft, so what they append is kept
 * with the entry or not at all, and they are under the gate too. It logs nothing and raises no `Failure`: nothing in memory can fail to answer. One build gives
 * the Ledger and the `RemoteLedger`, as one ledger.
 */
import {
  Clock,
  Context,
  Data,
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
import { EmptyTypes, Refusal } from "./Errors.ts";
import type { AdmissionRefused, IdReused, RevisionConflict } from "./Errors.ts";
import * as Admissions from "./internal/admissions.ts";
import * as Checks from "./internal/checks.ts";
import * as Spans from "./internal/spans.ts";
import {
  type AppendOptions,
  type Head,
  Ledger,
  type ReadOptions,
  RemoteLedger,
  type Step,
  type Transaction,
} from "./Ledger.ts";
import type { AnyAdmission } from "./LedgerAdmission.ts";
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

const NONE: Held = { entries: [], ids: HashMap.empty() };

/** What an append answers inside, and what its span says: `placed` for a new entry, `resent` for the first answer again. */
interface Answer {
  readonly answer: "placed" | "resent";
  readonly placed: Placed;
}

const isSettings = Schema.is(Settings);

const isRevision = Schema.is(Revision);

const isRefusal = Schema.is(Refusal);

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

/** The stream's entries, as the state holds them: a stream name no append would take holds none. */
const heldBy = (state: State, stream: string): Held =>
  // The name check stays: a value past the types whose every look throws reaches the map's hash without it, and only the check reads it with `typeof` alone.
  Checks.isName(stream) ? Option.getOrElse(HashMap.get(state.streams, stream), () => NONE) : NONE;

/** What a read gives, for a plain read and for a step's: the entries after a revision, kept by type, each parsed again. */
const slice = (
  state: State,
  stream: string,
  after: Revision,
  types: ReadonlyArray<string> | undefined,
): ReadonlyArray<Entry> =>
  heldBy(state, stream)
    .entries.slice(after)
    .filter((each) => types === undefined || types.includes(each.type))
    .map(toEntry);

/** A step that threw a refusal: the transaction fails with it. */
class Refused extends Data.TaggedClass("Refused")<{ readonly refusal: Refusal }> {}

/** A step that threw anything else, or that was no step: the transaction dies with what was thrown. */
class Died extends Data.TaggedClass("Died")<{ readonly thrown: unknown }> {}

/** What a transaction answers and how many entries it kept, charges included. */
interface Ran<A> {
  readonly answer: A;
  readonly kept: number;
}

/**
 * Whether a step's answer is a plain value: no `Promise`, thenable or `Effect`. A Promise is let go here, so a rejection of it (a call the step made after its handle
 * closed) is heard and does not end the process. It may throw, from a `then` that throws when it is read or called.
 */
const isPlainAnswer = (answer: unknown): boolean => {
  if (Predicate.isPromiseLike(answer)) {
    // oxlint-disable-next-line fabrika/no-promises -- edge: the step answered a Promise past its types, and this is the only way to hear its rejection.
    answer.then(undefined, () => undefined);

    return false;
  }

  return !Effect.isEffect(answer);
};

/** What a step calling its own ledger dies with, the call inside and the transaction around it. */
const CALLED_INSIDE = "a transaction's step may not call the ledger it runs in: it uses the handle it is given";

/**
 * Whether a step or an append's admissions of one ledger are running, and how many times that ledger was called while they ran. A plain cell, not a `Ref`: a step
 * and an admission are plain and synchronous, so a call one makes (through `Effect.runSync`) runs and comes back before it goes on, and the cell must be read in
 * that same moment. Counting the calls lets an admission's handle say whether its own admission was the one that called.
 */
class Gate {
  private running: { calls: number } | undefined = undefined;

  /** Runs `body` as a step's time, and answers what it gave and whether the ledger was called meanwhile. */
  during<A>(body: () => A): { readonly answer: A; readonly called: boolean } {
    const watch = { calls: 0 };

    this.running = watch;

    try {
      return { answer: body(), called: watch.calls > 0 };
    } finally {
      this.running = undefined;
    }
  }

  /** Whether a step is running now; it also counts a call of the ledger for that step. */
  entered(): boolean {
    if (this.running === undefined) {
      return false;
    }

    this.running.calls += 1;

    return true;
  }

  /** How many times the ledger was called so far while the running step ran: none when nothing runs. */
  calls(): number {
    return this.running?.calls ?? 0;
  }
}

/** One append's decision and keep on a draft, as a handle's `append` makes it: with the admissions for a step's handle, without them for an admission's. */
type Keep = (
  state: State,
  checked: Checks.Checked,
) => readonly [Result.Result<Answer, IdReused | RevisionConflict>, State];

/** A draft of the state that a handle reads and writes, and that the caller keeps or drops when the handle is done. */
interface Draft {
  state: State;
}

/**
 * A handle over a draft. Every call reads and writes `draft.state`, and works only until `close`: a call after it throws an `Error` naming the call and saying
 * why, from `closed`. Its appends keep through `keep`.
 */
const handle = (
  draft: Draft,
  settings: Settings,
  keep: Keep,
  closed: string,
): { readonly tx: Transaction; readonly close: () => void } => {
  let open = true;

  const guard = (call: string) => {
    if (!open) {
      throw new Error(`${call} was called after ${closed}`);
    }
  };

  const tx: Transaction = {
    read: (stream, after, options) => {
      guard("read");

      if (!isRevision(after)) {
        throw new Error(`after must be a revision, a whole number from 0: got ${Checks.shown(after)}`);
      }

      const told = Checks.readTypes(options);

      if (Result.isFailure(told)) {
        throw new Error(told.failure);
      }

      const types = told.success;

      if (types !== undefined && (!Checks.isNames(types) || types.length === 0)) {
        throw new Error(`types must be a list of at least one name: got ${Checks.shown(types)}`);
      }

      return slice(draft.state, stream, after, types);
    },
    get: (stream, id) => {
      guard("get");

      // The id check stays: a value past the types whose every look throws reaches the map's hash without it, as a stream name does in `heldBy`.
      if (!Checks.isEntryId(id)) {
        return Option.none();
      }

      const held = heldBy(draft.state, stream);

      return Option.flatMapNullishOr(HashMap.get(held.ids, id), (at) => held.entries[at]).pipe(Option.map(toEntry));
    },
    head: (stream): Head => {
      guard("head");

      const { entries } = heldBy(draft.state, stream);

      return {
        revision: Revision.make(entries.length),
        position: entries.at(-1)?.position ?? Position.make(0),
      };
    },
    append: (stream, id, entry) => {
      guard("append");

      const checked = Checks.check(stream, id, entry, undefined, settings);

      if (Result.isFailure(checked)) {
        return Result.fail(checked.failure.refusal);
      }

      const [decided, next] = keep(draft.state, checked.success);

      if (Result.isFailure(decided)) {
        // The test stays for the type: `place` may answer a RevisionConflict, which needs an expected revision, and a step's append gives none.
        if (Predicate.isTagged(decided.failure, "IdReused")) {
          return Result.fail(decided.failure);
        }

        throw new Error("a transaction's append has no expected revision to conflict with");
      }

      draft.state = next;

      return Result.succeed(decided.success.placed);
    },
  };

  return {
    tx,
    close: () => {
      open = false;
    },
  };
};

/** What one append answers once the admissions have run: a placement, a refusal of steps 9 and 10, an admission's refusal, or a broken admission. */
type Entered = Result.Result<Answer, IdReused | RevisionConflict | AdmissionRefused | Admissions.Broke>;

/**
 * One append's decision, admissions and keep, on the state it read (steps 9 to 12): what a plain append and a step's `tx.append` both call. A resend, a reused
 * id and a moved head answer before any admission. Else each admission runs on a draft of the state, with a handle whose appends run no admission, and the
 * entry is kept after their charges. A refusal or a broken admission keeps nothing, the charges included.
 */
const enter = (
  rules: ReadonlyArray<Admissions.Rule>,
  gate: Gate,
  state: State,
  checked: Checks.Checked,
  now: number,
  settings: Settings,
): readonly [Entered, State] => {
  const first = place(state, checked, now);
  const [decided] = first;

  if (rules.length === 0 || Result.isFailure(decided) || decided.success.answer === "resent") {
    return first;
  }

  const draft: Draft = { state };
  const plain: Keep = (current, each) => place(current, each, now);

  // Each admission's handle, and whether this ledger was called between its opening and the question, so the admission that called it is the one named.
  const admitted = Admissions.run(rules, checked, () => {
    const before = gate.calls();

    return {
      ...handle(draft, settings, plain, "its admission's admit returned"),
      called: () => gate.calls() > before,
    };
  });

  if (Result.isFailure(admitted)) {
    return [Result.fail(admitted.failure), state];
  }

  return place(draft.state, checked, now);
};

/**
 * One step on a draft of the state. Every call of the handle reads and writes the draft, and the draft is the new state only if the step returns and no admission
 * refused or broke on one of its appends. The step is plain and synchronous, so nothing else runs while it does, and the draft belongs to this one call.
 */
const run = <A>(
  rules: ReadonlyArray<Admissions.Rule>,
  gate: Gate,
  current: State,
  step: Step<A>,
  now: number,
  settings: Settings,
): readonly [Result.Result<Ran<A>, Refused | Died | AdmissionRefused | Admissions.Broke>, State] => {
  const draft: Draft = { state: current };
  // What an admission did to one of the step's appends: once set, the transaction fails with it, whatever the step then does.
  let marked: AdmissionRefused | Admissions.Broke | undefined = undefined;
  let opened: { readonly tx: Transaction; readonly close: () => void } | undefined = undefined;

  // A step's append, with the admissions: a refusal is thrown out of `tx.append` as the refusal itself, and a broken admission as its defect. Whatever else
  // throws out of it breaks the transaction too, so a step that catches it keeps nothing.
  const admitting: Keep = (state, checked) => {
    const tried = Result.try(() => enter(rules, gate, state, checked, now, settings));

    if (Result.isFailure(tried)) {
      const defect = new Error("an append of the step broke while its admissions ran", { cause: tried.failure });

      marked = new Admissions.Broke({ defect });
      opened?.close();

      throw defect;
    }

    const [entered, next] = tried.success;

    if (Result.isSuccess(entered)) {
      return [Result.succeed(entered.success), next];
    }

    const failure = entered.failure;

    if (Predicate.isTagged(failure, "Broke")) {
      marked = failure;
      opened?.close();

      throw failure.defect;
    }

    if (Predicate.isTagged(failure, "AdmissionRefused")) {
      marked = failure;
      opened?.close();

      throw failure;
    }

    return [Result.fail(failure), next];
  };

  opened = handle(
    draft,
    settings,
    admitting,
    "its transaction's step returned, or an admission refused one of its appends",
  );

  const ran = Result.try(() => step(opened.tx));

  opened.close();

  if (marked !== undefined) {
    return [Result.fail(marked), current];
  }

  if (Result.isFailure(ran)) {
    return [
      Result.fail(isRefusal(ran.failure) ? new Refused({ refusal: ran.failure }) : new Died({ thrown: ran.failure })),
      current,
    ];
  }

  // Looking at the answer may throw, from a `then` getter or a Proxy: that answer is no plain value either.
  const plain = Result.try(() => isPlainAnswer(ran.success));

  if (Result.isFailure(plain) || !plain.success) {
    return [
      Result.fail(
        new Died({
          thrown: new Error("a transaction's step is synchronous: it may not answer a Promise or an Effect"),
        }),
      ),
      current,
    ];
  }

  return [Result.succeed({ answer: ran.success, kept: draft.state.position - current.position }), draft.state];
};

/**
 * A new, empty memory ledger, given as the Ledger and as the `RemoteLedger`, one service under both keys, with the app's admissions in their order. A setting
 * the schema refuses dies when the layer is built, naming `limits.bytes`, and so does a list that holds one tag twice, naming its key. The layer needs each
 * admission's layer. Each build starts empty.
 *
 * @category layers
 */
export const layer = <const Admissions extends ReadonlyArray<AnyAdmission> = readonly []>(
  settings: Settings = defaults,
  admissions?: Admissions,
): Layer.Layer<Ledger | RemoteLedger, never, Admissions[number]["Identifier"]> =>
  Layer.effectContext(
    Effect.gen(function* () {
      if (!isSettings(settings)) {
        return yield* Effect.die(new Error("settings: limits.bytes must be a whole number of 1 or more"));
      }

      const rules = yield* Admissions.hold(admissions ?? []);
      const state = yield* SubscriptionRef.make(EMPTY);
      const gate = new Gate();

      const calledInside = Effect.annotateCurrentSpan(Spans.Attribute.errorType, Spans.otherError).pipe(
        Effect.andThen(Effect.die(new Error(CALLED_INSIDE))),
      );

      const append = Effect.fn("ledger.append")(function* (
        stream: string,
        id: EntryId,
        entry: NewEntry,
        options?: AppendOptions,
      ) {
        yield* Effect.annotateCurrentSpan(Spans.appendStart);

        if (gate.entered()) {
          return yield* calledInside;
        }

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

        // The admissions run under the gate, as a step does: one that calls this ledger breaks, named by its handle, and the append keeps nothing.
        const decided = yield* SubscriptionRef.modify(
          state,
          (current): readonly [Entered, State] =>
            gate.during(() => enter(rules, gate, current, checked.success, now, settings)).answer,
        );

        if (Result.isFailure(decided)) {
          const failure = decided.failure;

          if (Predicate.isTagged(failure, "Broke")) {
            yield* Effect.annotateCurrentSpan(Spans.Attribute.errorType, Spans.otherError);

            return yield* Effect.die(failure.defect);
          }

          yield* Effect.annotateCurrentSpan(Spans.Attribute.errorType, failure._tag);

          if (Predicate.isTagged(failure, "RevisionConflict")) {
            yield* Effect.annotateCurrentSpan(Spans.Attribute.actualRevision, failure.actual);
          }

          if (Predicate.isTagged(failure, "AdmissionRefused")) {
            yield* Effect.annotateCurrentSpan(Spans.Attribute.admission, failure.admission);
          }

          return yield* failure;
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
            new Error(`after must be a revision, a whole number from 0: got ${Checks.shown(after)}`),
          );
        }

        // A stream no append would take holds nothing.
        const named = Checks.isName(stream);

        if (named) {
          yield* Effect.annotateCurrentSpan(Spans.Attribute.destination, stream);
        }

        const told = Checks.readTypes(options);

        if (Result.isFailure(told)) {
          return yield* Effect.die(new Error(told.failure));
        }

        const types = told.success;

        if (types !== undefined) {
          if (!Checks.isNames(types)) {
            return yield* Effect.die(new Error(`types must be a list of names: got ${Checks.shown(types)}`));
          }

          yield* Effect.annotateCurrentSpan(Spans.Attribute.types, types);

          if (types.length === 0) {
            yield* Effect.annotateCurrentSpan(Spans.Attribute.errorType, "EmptyTypes");

            return yield* new EmptyTypes({});
          }
        }

        const given = slice(yield* SubscriptionRef.get(state), stream, after, types);

        yield* Effect.annotateCurrentSpan(Spans.Attribute.batchCount, given.length);

        return Stream.fromIterable(given);
      });

      const transaction = Effect.fn("ledger.transaction")(function* <A>(step: Step<A>) {
        yield* Effect.annotateCurrentSpan(Spans.transactionStart);

        if (gate.entered()) {
          return yield* calledInside;
        }

        const now = yield* Clock.currentTimeMillis;

        // A step that called this ledger keeps nothing, whatever it then did: the call died, and the draft may hold what it read before it.
        const ran = yield* SubscriptionRef.modify(state, (current) => {
          const watched = gate.during(() => run(rules, gate, current, step, now, settings));

          const [ran] = watched.answer;

          // An admission that called this ledger broke, and its own defect names it.
          return !watched.called || (Result.isFailure(ran) && Predicate.isTagged(ran.failure, "Broke"))
            ? watched.answer
            : [Result.fail(new Died({ thrown: new Error(CALLED_INSIDE) })), current];
        });

        if (Result.isFailure(ran)) {
          const failure = ran.failure;

          if (Predicate.isTagged(failure, "Refused")) {
            yield* Effect.annotateCurrentSpan(Spans.Attribute.errorType, failure.refusal._tag);

            return yield* failure.refusal;
          }

          // An admission of this ledger refused one of the step's appends: the span names it, as an append's does.
          if (Predicate.isTagged(failure, "AdmissionRefused")) {
            yield* Effect.annotateCurrentSpan({
              [Spans.Attribute.errorType]: failure._tag,
              [Spans.Attribute.admission]: failure.admission,
            });

            return yield* failure;
          }

          yield* Effect.annotateCurrentSpan(Spans.Attribute.errorType, Spans.otherError);

          return yield* Effect.die(Predicate.isTagged(failure, "Broke") ? failure.defect : failure.thrown);
        }

        yield* Effect.annotateCurrentSpan(Spans.Attribute.batchCount, ran.success.kept);

        return ran.success.answer;
      });

      const wait = Effect.fn("ledger.wait")(function* (stream: string, after: Revision) {
        yield* Effect.annotateCurrentSpan({ ...Spans.waitStart, [Spans.Attribute.after]: after });

        if (!isRevision(after)) {
          return yield* Effect.die(
            new Error(`after must be a revision, a whole number from 0: got ${Checks.shown(after)}`),
          );
        }

        // A stream no append would take never grows, so its wait answers only to an interrupt.
        if (Checks.isName(stream)) {
          yield* Effect.annotateCurrentSpan(Spans.Attribute.destination, stream);
        }

        // The state now, then each state once its modify has kept it. Each waiter reads them in its own fiber.
        const grown = yield* SubscriptionRef.changes(state).pipe(
          Stream.map((current) => Revision.make(heldBy(current, stream).entries.length)),
          Stream.filter((head) => head > after),
          Stream.runHead,
        );

        // A publish resumes this fiber on the appender's own stack. One turn of the scheduler sends the rest, and the caller's code after the answer, to run
        // after the append has answered (issue 1876, rule 1).
        yield* Effect.yieldNow;

        // The ledger never shuts its states, so they never end and `grown` always holds a head.
        const revision = yield* Option.match(grown, {
          onNone: () => Effect.die(new Error("the memory ledger's states ended")),
          onSome: Effect.succeed,
        });

        yield* Effect.annotateCurrentSpan(Spans.Attribute.revision, revision);

        return revision;
      });

      const list = Effect.fn("ledger.streams")(function* (prefix: string) {
        yield* Effect.annotateCurrentSpan(Spans.streamsStart);

        if (!Predicate.isString(prefix)) {
          return yield* Effect.die(new Error(`prefix must be text: got ${Checks.shown(prefix)}`));
        }

        // A lone surrogate starts no name a stream can have, since an append refuses those: such a prefix lists nothing.
        const text = Checks.isText(prefix);

        if (text) {
          yield* Effect.annotateCurrentSpan(Spans.Attribute.prefix, prefix);
        }

        const { streams } = yield* SubscriptionRef.get(state);
        const names = text ? Array.from(HashMap.keys(streams)).filter((name) => name.startsWith(prefix)) : [];

        yield* Effect.annotateCurrentSpan(Spans.Attribute.streamCount, names.length);

        return Stream.fromIterable(names);
      });

      const ledger = Ledger.of({
        append,
        transaction,
        read: (stream, after, options) => Stream.unwrap(take(stream, after, options)),
        wait,
        streams: (prefix) => Stream.unwrap(list(prefix)),
      });

      return Context.make(Ledger, ledger).pipe(Context.add(RemoteLedger, ledger));
    }),
  );
