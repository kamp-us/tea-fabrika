/**
 * The Ledger above its storage, for every provider: the five calls, their spans, the gate, the step runner and the admissions' place in an append, built from
 * a provider's synchronous view of what it keeps.
 *
 * **Details**
 *
 * A provider gives a `Book`: one call that runs a body on a `Draft` as one atomic change, one that runs a body on the storage as it is kept, and a stream
 * that says when an atomic change kept an entry. `make` builds the Ledger on it, so every rule above the pure checks (`checks.ts`) and the admissions'
 * step (`admissions.ts`) lives here once, and each provider's spans have the same names and attributes by construction. A Draft call may throw a `Failed`,
 * which says its storage failed or a row did not decode: the core records the first one, and from then on no Draft call of that atomic change reaches the
 * storage, so a database that rolled back by itself takes no write in autocommit. The atomic call answers that failure and keeps nothing, whatever the step or
 * the admission did with the throw. The core checks a stream name and an id before any Draft call, so a value past the types never reaches a provider.
 */
import { Clock, Context, Data, Effect, Option, Predicate, Result, Schema, Stream } from "effect";

import { Placed, Position, Revision } from "../Entry.ts";
import type { Entry, NewEntry } from "../Entry.ts";
import type { EntryId } from "../EntryId.ts";
import { EmptyTypes, Failure, Refusal } from "../Errors.ts";
import type { AdmissionRefused, IdReused, RevisionConflict } from "../Errors.ts";
import {
  type AppendOptions,
  type Head,
  Ledger,
  type Page,
  type Prefix,
  type ReadOptions,
  RemoteLedger,
  type Step,
  type Transaction,
} from "../Ledger.ts";
import type { AnyAdmission } from "../LedgerAdmission.ts";
import { Settings } from "../Settings.ts";
import * as Admissions from "./admissions.ts";
import * as Checks from "./checks.ts";
import { followByWaiting } from "./follow.ts";
import * as Pages from "./pages.ts";
import * as Spans from "./spans.ts";

/**
 * One entry as a provider keeps it: the body and metadata as the JSON text the checks wrote.
 *
 * @category models
 */
export interface Kept {
  readonly id: EntryId;
  readonly stream: string;
  readonly revision: Revision;
  readonly position: Position;
  readonly arrivedAt: number;
  readonly type: string;
  readonly body: Checks.BodyText;
  readonly metadata: Checks.MetadataText;
}

/**
 * The newest entry of the whole log: its position and when it arrived, `{ 0, 0 }` for an empty log.
 *
 * @category models
 */
export interface Last {
  readonly position: Position;
  readonly arrivedAt: number;
}

/**
 * A provider's storage, seen synchronously, inside one atomic call or one look. Each call answers at once, and is only made with a stream name and an id the
 * checks accept. A call may throw only a `Failed`.
 *
 * @category models
 */
export interface Draft {
  /** The entry the stream holds under this id, read back. */
  readonly get: (stream: string, id: EntryId) => Entry | undefined;
  /** The stream's head, `{ 0, 0 }` when it holds no entry. */
  readonly head: (stream: string) => Head;
  /** At most `count` of the stream's entries after a revision, oldest first, read back. `count` is 1 or more. */
  readonly entries: (stream: string, after: Revision, count: number) => ReadonlyArray<Entry>;
  /** The newest entry of the whole log. */
  readonly last: () => Last;
  /** Keeps one entry, at the place the core gave it. */
  readonly keep: (kept: Kept) => void;
  /**
   * At most `count` names of the streams that start with `prefix` and hold an entry at or under the position `upTo`, each once, all after `after` in the
   * provider's own order, in that order. `after` undefined starts from the first name.
   */
  readonly names: (page: NamesAsked) => ReadonlyArray<string>;
}

/**
 * Which page of names a list asks for. `count` is 1 or more.
 *
 * @category models
 */
export interface NamesAsked {
  readonly prefix: string;
  readonly after: string | undefined;
  readonly upTo: Position;
  readonly count: number;
}

/**
 * What a Draft call throws when its storage failed or a row did not decode: the provider has already said which failure it is.
 *
 * @category models
 */
export class Failed extends Schema.TaggedError<Failed, { readonly brand: unique symbol }>()(
  "Failed",
  {
    failure: Failure,
  },
) {}

/**
 * How the core reaches a provider.
 *
 * @category models
 */
export interface Book {
  /** Runs `body` on a draft as one atomic change: kept when it answers a success, dropped when it answers a failure or throws a `Failed`, which fails it. */
  readonly atomically: <A, B>(
    body: (draft: Draft) => Result.Result<A, B>,
  ) => Effect.Effect<Result.Result<A, B>, Failure>;
  /** Runs `body` on the storage as it is kept, changing nothing. A `Failed` it throws fails it. */
  readonly look: <A>(body: (draft: Draft) => A) => Effect.Effect<A, Failure>;
  /** One value now, then one after each atomic change that kept an entry. A wait reads the head again on each. */
  readonly grown: Stream.Stream<unknown>;
}

const isFailed = Schema.is(Failed);

const isSettings = Schema.is(Settings);

const isRefusal = Schema.is(Refusal);

/** The head of a stream with no entry. */
const NO_HEAD: Head = { revision: Revision.make(0), position: Position.make(0) };

/** What an append answers inside, and what its span says: `placed` for a new entry, `resent` for the first answer again. */
interface Answer {
  readonly answer: "placed" | "resent";
  readonly placed: Placed;
}

/**
 * A provider's draft as one atomic call uses it: every call goes through until one throws a `Failed`, which is recorded, and every call after it throws that
 * same failure and reaches no storage. The entries kept are counted.
 */
class Watch implements Draft {
  private first: Failed | undefined = undefined;
  private count = 0;
  private readonly draft: Draft;

  private readonly before = new Map<string, Revision>();
  private readonly ledger: object;

  constructor(draft: Draft, ledger: object) {
    this.ledger = ledger;
    this.draft = draft;
  }

  /** The first failure a call threw, if one did. */
  recorded(): Failed | undefined {
    return this.first;
  }

  /** How many entries this atomic call kept so far, charges included. */
  kept(): number {
    return this.count;
  }

  private through<A>(call: () => A): A {
    // Once the storage failed, nothing more reaches it: SQLite may have rolled the transaction back by itself, and a later write would be kept in autocommit.
    if (this.first !== undefined) {
      throw this.first;
    }

    try {
      return call();
    } catch (thrown) {
      if (isFailed(thrown)) {
        this.first = thrown;
      }

      throw thrown;
    }
  }

  get = (stream: string, id: EntryId) => this.through(() => this.draft.get(stream, id));

  head = (stream: string) => this.through(() => this.draft.head(stream));

  entries = (stream: string, after: Revision, count: number) =>
    this.through(() => this.draft.entries(stream, after, count));

  last = () => this.through(() => this.draft.last());

  prefix = (stream: string) => ({
    ledger: this.ledger,
    committed: this.before.get(stream) ?? headOf(this, stream).revision,
  });

  keep = (kept: Kept) => {
    this.through(() => this.draft.keep(kept));
    // The first keep, even a charge by an admission, marks the end of the committed prefix.
    if (!this.before.has(kept.stream))
      this.before.set(kept.stream, Revision.make(kept.revision - 1));
    this.count += 1;
  };

  names = (page: NamesAsked) => this.through(() => this.draft.names(page));
}

/** The stream's head, as the draft holds it: a stream name no append would take has none. */
const headOf = (draft: Draft, stream: string): Head =>
  Checks.isName(stream) ? draft.head(stream) : NO_HEAD;

/** The entry under an id, as the draft holds it: a stream name or an id no append would take holds none. */
const entryOf = (draft: Draft, stream: string, id: EntryId): Entry | undefined =>
  // The checks stay: a value past the types whose every look throws would reach the provider without them, and only they read it with `typeof` alone.
  Checks.isName(stream) && Checks.isEntryId(id) ? draft.get(stream, id) : undefined;

/** The entries a read keeps: those of the types asked for, every one when none are. */
const ofTypes = (
  entries: ReadonlyArray<Entry>,
  types: ReadonlyArray<string> | undefined,
): ReadonlyArray<Entry> =>
  types === undefined ? entries : entries.filter((each) => types.includes(each.type));

/**
 * One page on the draft: at most `size` rows of the stream after `after`, never past `head`, and the revision to read after next while the last row taken is
 * below the head. `next` moves by the last row taken, never by the last entry given, so a page whose rows hold no type asked for still moves it. A page that
 * took nothing ends the read, which only a row removed outside the ledger leads to.
 */
const page = (
  draft: Draft,
  stream: string,
  after: Revision,
  head: Revision,
  size: number,
): Page => {
  const count = Math.min(size, head - after);
  const entries = count > 0 ? draft.entries(stream, after, count) : [];
  const at = entries.at(-1)?.revision;

  return { entries, next: at === undefined || at >= head ? Option.none() : Option.some(at) };
};

/**
 * What a step's read gives: one page after `after`, at most `limit` rows and never more than a page, kept by type. The head is read at each call, as the step
 * has left it, so a later page sees the step's own appends.
 */
const stepPage = (
  draft: Draft,
  stream: string,
  after: Revision,
  types: ReadonlyArray<string> | undefined,
  limit: number,
): Page => {
  if (!Checks.isName(stream)) {
    return { entries: [], next: Option.none() };
  }

  const found = page(draft, stream, after, draft.head(stream).revision, limit);

  return { entries: ofTypes(found.entries, types), next: found.next };
};

/** Where a plain read stands: the last revision it took from storage, and, from its second page on, the head it saw with its first. */
type Cursor =
  | { readonly _tag: "Start"; readonly at: Revision }
  | { readonly _tag: "Next"; readonly at: Revision; readonly head: Revision };

/**
 * One page of a plain read, on the draft, and where the next starts. The head is read once, with the first page, so a read gives the stream as it stood then;
 * the cursor carries it from then on.
 */
const readPage = (
  draft: Draft,
  stream: string,
  cursor: Cursor,
  size: number,
): readonly [ReadonlyArray<Entry>, Option.Option<Cursor>] => {
  const head = cursor._tag === "Start" ? draft.head(stream).revision : cursor.head;
  const { entries, next } = page(draft, stream, cursor.at, head, size);

  return [entries, Option.map(next, (at): Cursor => ({ _tag: "Next", at, head }))];
};

/** Where a list stands: from its second page on, the last name it gave and the log's last position at its first page. */
type NameCursor =
  | { readonly _tag: "First" }
  | { readonly _tag: "After"; readonly name: string; readonly upTo: Position };

/** One page of a list: the names it took from storage, and where the next page starts, when there is one. */
interface NamePage {
  readonly names: ReadonlyArray<string>;
  readonly next: Option.Option<NameCursor>;
}

/**
 * One page of a list, on the draft: at most `size` names after the cursor, in the provider's order, of streams that held an entry at the first page. The log's
 * last position is read once, with the first page, so a list gives the log as it stood then. A short page is the last: the cursor only moves forward through
 * a finite order, so a list always ends.
 */
const namePage = (draft: Draft, prefix: string, cursor: NameCursor, size: number): NamePage => {
  const upTo = cursor._tag === "First" ? draft.last().position : cursor.upTo;
  const names = draft.names({
    prefix,
    after: cursor._tag === "First" ? undefined : cursor.name,
    upTo,
    count: size,
  });
  const name = names.at(-1);

  return {
    names,
    next:
      name === undefined || names.length < size
        ? Option.none()
        : Option.some({ _tag: "After", name, upTo }),
  };
};

/** Steps 9 and 10 on the draft: what the stream holds under the id, and its head. */
const decideOn = (draft: Draft, checked: Checks.Checked) => {
  const first = draft.get(checked.stream, checked.id);

  const found =
    first === undefined
      ? undefined
      : {
          type: first.type,
          body: first.body,
          placed: Placed.make({ revision: first.revision, position: first.position }),
        };

  return Checks.decide(found, draft.head(checked.stream).revision, checked);
};

/** One append's decision and keep, on the draft: steps 9, 10 and 12. */
const place = (
  draft: Draft,
  checked: Checks.Checked,
  now: number,
): Result.Result<Answer, IdReused | RevisionConflict> => {
  const decided = decideOn(draft, checked);

  if (Result.isFailure(decided)) {
    return Result.fail(decided.failure);
  }

  if (Predicate.isTagged(decided.success, "Resent")) {
    return Result.succeed({ answer: "resent", placed: decided.success.placed });
  }

  const last = draft.last();
  const position = Position.make(last.position + 1);

  draft.keep({
    id: checked.id,
    stream: checked.stream,
    revision: decided.success.revision,
    position,
    arrivedAt: Math.max(now, last.arrivedAt),
    type: checked.type,
    body: checked.body,
    metadata: checked.metadata,
  });

  return Result.succeed({
    answer: "placed",
    placed: Placed.make({ revision: decided.success.revision, position }),
  });
};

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
 * Lets a Promise go, when a value is one: a step, an admission or a database that answered a Promise past its types has its rejection heard, so it does not end
 * the process.
 *
 * @category guards
 */
export const letGo = (value: unknown): void => {
  if (Predicate.isPromiseLike(value)) {
    value.then(undefined, () => undefined);
  }
};

/**
 * Whether a step's answer is a plain value: no `Promise`, thenable or `Effect`. A Promise is let go here, so a rejection of it (a call the step made after its handle
 * closed) is heard and does not end the process. It may throw, from a `then` that throws when it is read or called.
 */
const isPlainAnswer = (answer: unknown): boolean => {
  if (Predicate.isPromiseLike(answer)) {
    letGo(answer);

    return false;
  }

  return !Effect.isEffect(answer);
};

/** What a step calling its own ledger dies with, the call inside and the transaction around it. */
const CALLED_INSIDE =
  "a transaction's step may not call the ledger it runs in: it uses the handle it is given";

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

/** One append's decision and keep on the draft, as a handle's `append` makes it: with the admissions for a step's handle, without them for an admission's. */
type Keep = (checked: Checks.Checked) => Result.Result<Answer, IdReused | RevisionConflict>;

/**
 * A handle over the draft. Every call reads and writes the draft, and works only until `close`: a call after it throws an `Error` naming the call and saying
 * why, from `closed`. Once the storage failed, a call that reaches the draft throws that failure. Its appends keep through `keep`.
 */
const handle = (
  draft: Watch,
  settings: Settings,
  keep: Keep,
  closed: string,
): { readonly tx: Transaction; readonly prefix: Prefix; readonly close: () => void } => {
  let open = true;
  const size = Pages.pageSize(settings);

  const guard = (call: string) => {
    if (!open) {
      throw new Error(`${call} was called after ${closed}`);
    }
  };

  const tx: Transaction = {
    read: (stream, after, options) => {
      guard("read");

      const wrongAfter = Checks.badAfter(after);

      if (Option.isSome(wrongAfter)) {
        throw new Error(wrongAfter.value);
      }

      const told = Checks.readStepOptions(options);

      if (Result.isFailure(told)) {
        throw new Error(told.failure);
      }

      const { types, limit } = told.success;

      if (types !== undefined && (!Checks.isNames(types) || types.length === 0)) {
        throw new Error(`types must be a list of at least one name: got ${Checks.shown(types)}`);
      }

      const wrongLimit = Checks.badLimit(limit);

      if (Option.isSome(wrongLimit)) {
        throw new Error(wrongLimit.value);
      }

      return stepPage(draft, stream, after, types, Math.min(limit ?? size, size));
    },
    get: (stream, id) => {
      guard("get");

      return Option.fromUndefinedOr(entryOf(draft, stream, id));
    },
    head: (stream): Head => {
      guard("head");

      return headOf(draft, stream);
    },
    append: (stream, id, entry) => {
      guard("append");

      const checked = Checks.check(stream, id, entry, undefined, settings);

      if (Result.isFailure(checked)) {
        return Result.fail(checked.failure.refusal);
      }

      const decided = keep(checked.success);

      if (Result.isFailure(decided)) {
        // The test stays for the type: `place` may answer a RevisionConflict, which needs an expected revision, and a step's append gives none.
        if (Predicate.isTagged(decided.failure, "IdReused")) {
          return Result.fail(decided.failure);
        }

        throw new Error("a transaction's append has no expected revision to conflict with");
      }

      return Result.succeed(decided.success.placed);
    },
  };

  return {
    tx,
    prefix: (stream) => {
      guard("prefix");

      return draft.prefix(stream);
    },
    close: () => {
      open = false;
    },
  };
};

/** What one append answers once the admissions have run: a placement, a refusal of steps 9 and 10, an admission's refusal, or a broken admission. */
type Entered = Result.Result<
  Answer,
  IdReused | RevisionConflict | AdmissionRefused | Admissions.Broke
>;

/**
 * One append's decision, admissions and keep, on the draft (steps 9 to 12): what a plain append and a step's `tx.append` both call. A resend, a reused id and a
 * moved head answer before any admission. Else each admission runs on the draft, with a handle whose appends run no admission, and the entry is kept after
 * their charges. A refusal or a broken admission fails the atomic call around it, so it keeps nothing, the charges included.
 */
const enter = (
  rules: ReadonlyArray<Admissions.Rule>,
  gate: Gate,
  draft: Watch,
  checked: Checks.Checked,
  now: number,
  settings: Settings,
): Entered => {
  if (rules.length === 0) {
    return place(draft, checked, now);
  }

  const decided = decideOn(draft, checked);

  if (Result.isFailure(decided)) {
    return Result.fail(decided.failure);
  }

  if (Predicate.isTagged(decided.success, "Resent")) {
    return Result.succeed({ answer: "resent", placed: decided.success.placed });
  }

  const plain: Keep = (each) => place(draft, each, now);

  // Each admission's handle, and whether this ledger was called between its opening and the question, so the admission that called it is the one named.
  const admitted = Admissions.run(rules, checked, () => {
    const before = gate.calls();

    return {
      ...handle(draft, settings, plain, "its admission's admit returned"),
      called: () => gate.calls() > before,
    };
  });

  if (Result.isFailure(admitted)) {
    return Result.fail(admitted.failure);
  }

  return place(draft, checked, now);
};

/**
 * One step on the draft. Every call of the handle reads and writes the draft, and the draft is kept only if the step returns and no admission refused or broke
 * on one of its appends. The step is plain and synchronous, so nothing else runs while it does, and the draft belongs to this one call.
 */
const run = <A>(
  rules: ReadonlyArray<Admissions.Rule>,
  gate: Gate,
  draft: Watch,
  step: Step<A>,
  now: number,
  settings: Settings,
): Result.Result<Ran<A>, Refused | Died | AdmissionRefused | Admissions.Broke> => {
  // What an admission did to one of the step's appends: once set, the transaction fails with it, whatever the step then does.
  let marked: AdmissionRefused | Admissions.Broke | undefined = undefined;
  let opened: ReturnType<typeof handle> | undefined = undefined;

  // A step's append, with the admissions: a refusal is thrown out of `tx.append` as the refusal itself, and a broken admission as its defect.
  const admitting: Keep = (checked) => {
    const entered = enter(rules, gate, draft, checked, now, settings);

    if (Result.isSuccess(entered)) {
      return Result.succeed(entered.success);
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

    return Result.fail(failure);
  };

  opened = handle(
    draft,
    settings,
    admitting,
    "its transaction's step returned, or an admission refused one of its appends",
  );

  const before = draft.kept();
  const ran = Result.try(() => step(opened.tx, opened.prefix));

  opened.close();

  if (marked !== undefined) {
    return Result.fail(marked);
  }

  if (Result.isFailure(ran)) {
    return Result.fail(
      isRefusal(ran.failure)
        ? new Refused({ refusal: ran.failure })
        : new Died({ thrown: ran.failure }),
    );
  }

  // Looking at the answer may throw, from a `then` getter or a Proxy: that answer is no plain value either.
  const plain = Result.try(() => isPlainAnswer(ran.success));

  if (Result.isFailure(plain) || !plain.success) {
    return Result.fail(
      new Died({
        thrown: new Error(
          "a transaction's step is synchronous: it may not answer a Promise or an Effect",
        ),
      }),
    );
  }

  return Result.succeed({ answer: ran.success, kept: draft.kept() - before });
};

/** Sets a failed call's `error.type` to the failure's tag, and fails it with the failure. */
const annotated = <A>(effect: Effect.Effect<A, Failure>): Effect.Effect<A, Failure> =>
  Effect.tapError(effect, (failure) =>
    Effect.annotateCurrentSpan(Spans.Attribute.errorType, failure._tag),
  );

/**
 * Runs `body` on the book's draft as one atomic change, watched: a failure recorded by any Draft call fails the change with it, whatever the body did
 * with the throw and whatever it answered, so the change keeps nothing.
 */
const atomically = <A, B>(book: Book, key: object, body: (draft: Watch) => Result.Result<A, B>) =>
  annotated(
    book.atomically((draft) => {
      const watched = new Watch(draft, key);
      const answer = body(watched);
      const failed = watched.recorded();

      if (failed !== undefined) {
        throw failed;
      }

      return answer;
    }),
  );

/** Runs `body` on the storage as it is kept. */
const look = <A>(book: Book, body: (draft: Draft) => A) => annotated(book.look(body));

/**
 * What every provider's layer does first: a setting the schema refuses dies, naming `limits.bytes`, and the admissions are read once, in order, a tag given
 * twice dying with its key.
 *
 * @category constructors
 */
export const ready = <const Admitted extends ReadonlyArray<AnyAdmission>>(
  settings: Settings,
  admissions: Admitted,
): Effect.Effect<ReadonlyArray<Admissions.Rule>, never, Admitted[number]["Identifier"]> =>
  isSettings(settings)
    ? Admissions.hold(admissions)
    : Effect.die(new Error("settings: limits.bytes must be a whole number of 1 or more"));

/**
 * The Ledger, under both keys, on a provider's book: every check, span, guard, admission and step rule lives here. Each call builds its own gate, so two
 * ledgers in one app share nothing.
 *
 * @category constructors
 */
export const make = (
  book: Book,
  settings: Settings,
  rules: ReadonlyArray<Admissions.Rule>,
): Context.Context<Ledger | RemoteLedger> => {
  const gate = new Gate();
  const key = Object.freeze({});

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
    const decided = yield* atomically(
      book,
      key,
      (draft): Entered =>
        gate.during(() => enter(rules, gate, draft, checked.success, now, settings)).answer,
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

  const size = Pages.pageSize(settings);

  // A read's guards, then its pages: each pull of the stream takes one page from storage, in its own look, and the span counts what the read gave so far.
  const paged = Effect.fnUntraced(function* (
    stream: string,
    after: Revision,
    options?: ReadOptions,
  ) {
    yield* Effect.annotateCurrentSpan({ ...Spans.readStart, [Spans.Attribute.after]: after });

    const wrongAfter = Checks.badAfter(after);

    if (Option.isSome(wrongAfter)) {
      return yield* Effect.die(new Error(wrongAfter.value));
    }

    // A stream no append would take holds nothing.
    if (Checks.isName(stream)) {
      yield* Effect.annotateCurrentSpan(Spans.Attribute.destination, stream);
    }

    const told = Checks.readTypesChecked(options);

    if (Result.isFailure(told)) {
      return yield* Effect.die(new Error(told.failure));
    }

    const types = told.success;

    if (types !== undefined) {
      yield* Effect.annotateCurrentSpan(Spans.Attribute.types, types);

      if (types.length === 0) {
        yield* Effect.annotateCurrentSpan(Spans.Attribute.errorType, "EmptyTypes");

        return yield* new EmptyTypes({});
      }
    }

    yield* Effect.annotateCurrentSpan(Spans.Attribute.batchCount, 0);

    if (!Checks.isName(stream)) {
      return Stream.empty;
    }

    let given = 0;

    return Stream.paginate<Cursor, Entry, Failure>({ _tag: "Start", at: after }, (cursor) =>
      look(book, (draft) => readPage(draft, stream, cursor, size)).pipe(
        Effect.flatMap(([entries, next]) => {
          const kept = ofTypes(entries, types);

          given += kept.length;

          return Effect.as(Effect.annotateCurrentSpan(Spans.Attribute.batchCount, given), [
            kept,
            next,
          ] as const);
        }),
      ),
    );
  });

  // One span for the read's whole life, whatever its page count: it ends when the stream ends, fails or is stopped.
  const read = (stream: string, after: Revision, options?: ReadOptions) =>
    Stream.unwrap(paged(stream, after, options)).pipe(Stream.withSpan("ledger.read"));

  const transaction = Effect.fn("ledger.transaction")(function* <A>(step: Step<A>) {
    yield* Effect.annotateCurrentSpan(Spans.transactionStart);

    if (gate.entered()) {
      return yield* calledInside;
    }

    const now = yield* Clock.currentTimeMillis;

    // A step that called this ledger keeps nothing, whatever it then did: the call died, and the draft may hold what it read before it.
    const ran = yield* atomically(book, key, (draft) => {
      const watched = gate.during(() => run(rules, gate, draft, step, now, settings));
      const ran = watched.answer;

      // An admission that called this ledger broke, and its own defect names it.
      return !watched.called || (Result.isFailure(ran) && Predicate.isTagged(ran.failure, "Broke"))
        ? ran
        : Result.fail(new Died({ thrown: new Error(CALLED_INSIDE) }));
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

      return yield* Effect.die(
        Predicate.isTagged(failure, "Broke") ? failure.defect : failure.thrown,
      );
    }

    yield* Effect.annotateCurrentSpan(Spans.Attribute.batchCount, ran.success.kept);

    return ran.success.answer;
  });

  const wait = Effect.fn("ledger.wait")(function* (stream: string, after: Revision) {
    yield* Effect.annotateCurrentSpan({ ...Spans.waitStart, [Spans.Attribute.after]: after });

    const wrongAfter = Checks.badAfter(after);

    if (Option.isSome(wrongAfter)) {
      return yield* Effect.die(new Error(wrongAfter.value));
    }

    // A stream no append would take never grows, so its wait answers only to an interrupt.
    if (Checks.isName(stream)) {
      yield* Effect.annotateCurrentSpan(Spans.Attribute.destination, stream);
    }

    // The head now, then again after each atomic change that kept an entry. Each waiter reads it in its own fiber.
    const grown = yield* book.grown.pipe(
      Stream.mapEffect(() => look(book, (draft) => headOf(draft, stream).revision)),
      Stream.filter((head) => head > after),
      Stream.runHead,
    );

    // A publish resumes this fiber on the appender's own stack. One turn of the scheduler sends the rest, and the caller's code after the answer, to run
    // after the append has answered (issue 1876, rule 1).
    yield* Effect.yieldNow;

    // A provider never ends its changes, so `grown` always holds a head.
    const revision = yield* Option.match(grown, {
      onNone: () => Effect.die(new Error("the ledger's changes ended")),
      onSome: Effect.succeed,
    });

    yield* Effect.annotateCurrentSpan(Spans.Attribute.revision, revision);

    return revision;
  });

  // A list's guards, then its pages: each pull of the stream takes one page of names from storage, in its own look, and the span counts what it gave so far.
  const listed = Effect.fnUntraced(function* (prefix: string) {
    yield* Effect.annotateCurrentSpan(Spans.streamsStart);

    const wrongPrefix = Checks.badPrefix(prefix);

    if (Option.isSome(wrongPrefix)) {
      return yield* Effect.die(new Error(wrongPrefix.value));
    }

    // A lone surrogate starts no name a stream can have, since an append refuses those: such a prefix lists nothing.
    const text = Checks.isText(prefix);

    if (text) {
      yield* Effect.annotateCurrentSpan(Spans.Attribute.prefix, prefix);
    }

    yield* Effect.annotateCurrentSpan(Spans.Attribute.streamCount, 0);

    if (!text) {
      return Stream.empty;
    }

    let given = 0;

    return Stream.paginate<NameCursor, string, Failure>({ _tag: "First" }, (cursor) =>
      look(book, (draft) => namePage(draft, prefix, cursor, size)).pipe(
        Effect.flatMap(({ names, next }) => {
          given += names.length;

          return Effect.as(Effect.annotateCurrentSpan(Spans.Attribute.streamCount, given), [
            names,
            next,
          ] as const);
        }),
      ),
    );
  });

  // One span for the list's whole life, whatever its page count: it ends when the stream ends, fails or is stopped.
  const list = (prefix: string) =>
    Stream.unwrap(listed(prefix)).pipe(Stream.withSpan("ledger.streams"));

  const ledger = Ledger.of({
    append,
    transaction,
    read,
    wait,
    follow: followByWaiting({ read, wait }),
    streams: list,
  });

  return Context.make(Ledger, ledger).pipe(Context.add(RemoteLedger, ledger));
};
