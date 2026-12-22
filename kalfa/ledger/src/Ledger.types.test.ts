// D1, D2 and D7, the Ledger's calls: what `append`, `read`, `wait` and `streams` take and answer, what the RemoteLedger has, and how their options may be written. They are checked by the compiler
// (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and it must stay a compile error.
// The helpers hold the laws' lines and take their values as parameters, so no value is declared out of thin air, and each `it` only names its helper,
// so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import type { Array as Arr, Effect, Layer, Option, Result, Stream } from "effect";

import type { Entry, NewEntry, Placed, Position, Revision } from "./Entry.ts";
import type { EntryId } from "./EntryId.ts";
import type {
  BadEntry,
  EmptyTypes,
  Failure,
  IdReused,
  Refusal,
  RevisionConflict,
  TooBig,
} from "./Errors.ts";
import type * as Ledger from "./Ledger.ts";
import type * as LedgerTest from "./LedgerTest.test-support.ts";
import * as MemoryLedger from "./MemoryLedger.ts";

type Service = Ledger.Ledger["Service"];

// D1 (amended). Plant: add an overload of `append` with no id (the no-id line compiles); type the id as `string` (the plain-string line compiles); widen `read`'s error to
// `Refusal | Failure`; leave `EmptyTypes` out of `read`'s error (the exact-type line fails); put `EmptyTypes` in `append`'s error; give `append` an error of `unknown`; add a fourth call to the service;
// type `after` as `number` (the plain-number line compiles); type `transaction`'s answer as `Effect<A, Refusal>` (the exact-type lines fail); add `options` to `transaction` (the parameters line fails);
// give `wait` the error `EmptyTypes | Failure`; type `wait`'s `after` as `number` (its plain-number line compiles); answer `Stream<string, never>` from `streams`; leave `wait` off the service.
const callTypes = (
  ledger: Service,
  stream: string,
  id: EntryId,
  entry: NewEntry,
  after: Revision,
  plain: string,
  count: number,
  flag: boolean,
) => {
  // An append answers a `Placed`, or a refusal or a failure.
  expectTypeOf(ledger.append(stream, id, entry)).toEqualTypeOf<
    Effect.Effect<Placed, Refusal | Failure>
  >();
  // A read gives entries and fails as a failure, or as the one error of its own, an empty list of types: a refusal is an answer to an append.
  expectTypeOf(ledger.read(stream, after)).toEqualTypeOf<
    Stream.Stream<Entry, EmptyTypes | Failure>
  >();

  // There is no append without an id, and the id is an `EntryId`, never plain text.
  // @ts-expect-error an append names its id
  const noId = ledger.append(stream, entry);
  // @ts-expect-error a plain string is no id
  const textId = ledger.append(stream, plain, entry);
  // @ts-expect-error an entry comes third, after the id
  const swapped = ledger.append(stream, entry, id);
  // @ts-expect-error a revision to read after is a `Revision`, never a plain number
  const numberAfter = ledger.read(stream, count);
  // @ts-expect-error a stream is named by its text
  const noStream = ledger.read(after);

  // A transaction answers what its step returns, or fails as a refusal or a failure: for a step that answers a number, nothing, a union and never.
  expectTypeOf(ledger.transaction(() => 1)).toEqualTypeOf<
    Effect.Effect<number, Refusal | Failure>
  >();
  expectTypeOf(ledger.transaction(() => {})).toEqualTypeOf<
    Effect.Effect<void, Refusal | Failure>
  >();
  expectTypeOf(ledger.transaction(() => (flag ? "a" : 2))).toEqualTypeOf<
    Effect.Effect<"a" | 2, Refusal | Failure>
  >();
  expectTypeOf(
    ledger.transaction(() => {
      throw new Error("a step that gives up");
    }),
  ).toEqualTypeOf<Effect.Effect<never, Refusal | Failure>>();
  expectTypeOf(ledger.transaction((tx) => tx.head(stream))).toEqualTypeOf<
    Effect.Effect<Ledger.Head, Refusal | Failure>
  >();

  // A wait answers a revision or a failure, and a list gives names or a failure.
  expectTypeOf(ledger.wait(stream, after)).toEqualTypeOf<Effect.Effect<Revision, Failure>>();
  expectTypeOf(ledger.streams(plain)).toEqualTypeOf<Stream.Stream<string, Failure>>();
  expectTypeOf<Parameters<Service["wait"]>>().toEqualTypeOf<[stream: string, after: Revision]>();
  expectTypeOf<Parameters<Service["streams"]>>().toEqualTypeOf<[prefix: string]>();

  // @ts-expect-error a revision to wait after is a `Revision`, never a plain number
  const numberWait = ledger.wait(stream, count);
  // @ts-expect-error a wait names the revision it waits past
  const noAfter = ledger.wait(stream);
  // @ts-expect-error a list names its prefix, the empty one for every stream
  const noPrefix = ledger.streams();

  // The service has exactly the six calls.
  expectTypeOf<keyof Service>().toEqualTypeOf<
    "append" | "read" | "wait" | "follow" | "streams" | "transaction"
  >();
  expectTypeOf<Parameters<Service["transaction"]>["length"]>().toEqualTypeOf<1>();
  expectTypeOf<Parameters<Service["transaction"]>[0]>().parameters.toEqualTypeOf<
    [tx: Ledger.Transaction, prefix?: Ledger.Prefix | undefined]
  >();
  expectTypeOf<Parameters<Service["append"]>>().toEqualTypeOf<
    [stream: string, id: EntryId, entry: NewEntry, options?: Ledger.AppendOptions | undefined]
  >();
  expectTypeOf<Parameters<Service["read"]>>().toEqualTypeOf<
    [stream: string, after: Revision, options?: Ledger.ReadOptions | undefined]
  >();

  return [noId, textId, swapped, numberAfter, noStream, numberWait, noAfter, noPrefix];
};

it("D1 type: append takes a stream, an id and an entry and answers a Placed or a refusal or a failure, read answers entries or an empty-types error or a failure, wait answers a revision or a failure, streams gives names or a failure, transaction answers what its step returns or a refusal or a failure, and a call with no id, a plain-text id, a plain-number after, no after or no prefix is no call", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(callTypes).toBeFunction();
});

// D2. Plant: type `expectedRevision` as `number` (the plain-number line compiles); type `types` as `ReadonlyArray<string>` (the empty-list line compiles); add
// `| undefined` to `expectedRevision`; make `expectedRevision` required (the left-out lines fail); make `types` required; type `types` as `Array<string>`; name the option `tags`.
const optionTypes = (
  ledger: Service,
  stream: string,
  id: EntryId,
  entry: NewEntry,
  after: Revision,
  head: Revision,
  maybe: Revision | undefined,
  options: Ledger.AppendOptions,
  maybeOptions: Ledger.AppendOptions | undefined,
  types: Arr.NonEmptyReadonlyArray<string>,
  names: Array<string>,
  readOptions: Ledger.ReadOptions,
) => {
  // Every way the append's options can be written and be right: left out, empty, with the revision a read gave, a variable, and a variable that may be none.
  const ok = [
    ledger.append(stream, id, entry),
    ledger.append(stream, id, entry, {}),
    ledger.append(stream, id, entry, { expectedRevision: head }),
    ledger.append(stream, id, entry, options),
    ledger.append(stream, id, entry, maybeOptions),
  ];

  // Every way it can be written and be wrong.
  // @ts-expect-error a plain number is no revision
  const plainNumber = ledger.append(stream, id, entry, { expectedRevision: 0 });
  // @ts-expect-error `undefined` is "no check", and "no check" is the key left out
  const undefinedRevision = ledger.append(stream, id, entry, { expectedRevision: undefined });
  // @ts-expect-error a revision that may be none is not a revision
  const maybeRevision = ledger.append(stream, id, entry, { expectedRevision: maybe });
  // @ts-expect-error the option is named `expectedRevision`
  const otherName = ledger.append(stream, id, entry, { revision: head });

  // Every way the read's options can be written and be right: left out, empty, one type, a non-empty list in a variable, and a variable of the options.
  const reads = [
    ledger.read(stream, after),
    ledger.read(stream, after, {}),
    ledger.read(stream, after, { types: ["A"] }),
    ledger.read(stream, after, { types }),
    ledger.read(stream, after, readOptions),
  ];

  // Every way it can be written and be wrong.
  // @ts-expect-error a list of no types is a type hole: a read asks for types, or for no types by leaving them out
  const emptyTypes = ledger.read(stream, after, { types: [] });
  // @ts-expect-error a list of text that may be empty is not a non-empty list
  const mayBeEmpty = ledger.read(stream, after, { types: names });
  // @ts-expect-error `undefined` is "every type", and "every type" is the key left out
  const undefinedTypes = ledger.read(stream, after, { types: undefined });

  expectTypeOf<Ledger.AppendOptions>().toEqualTypeOf<{ readonly expectedRevision?: Revision }>();
  expectTypeOf<Ledger.ReadOptions>().toEqualTypeOf<{
    readonly types?: Arr.NonEmptyReadonlyArray<string>;
  }>();

  return [
    ok,
    plainNumber,
    undefinedRevision,
    maybeRevision,
    otherName,
    reads,
    emptyTypes,
    mayBeEmpty,
    undefinedTypes,
  ];
};

it("D2 type: expectedRevision is a Revision left out when there is no check, and types a non-empty list left out when there is no filter, written every way they can be", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(optionTypes).toBeFunction();
});

// T1, the handle a step gets: exactly four calls, each with the parameters and the answer the plan names. Plant: add `end` to `Transaction` (the keys line fails); type
// `append`'s error as `Refusal` (the answer line fails); give `append` a fourth `options` parameter (the parameters line fails); type `head` as `Revision` (the head
// lines fail); let `get` take a plain-text id or `read` a plain number (the expect-error lines compile); let a step that answers a Promise compile (its expect-error line compiles).
const handleTypes = (
  ledger: Service,
  tx: Ledger.Transaction,
  stream: string,
  id: EntryId,
  entry: NewEntry,
  after: Revision,
  plain: string,
  count: number,
) => {
  // The four calls and nothing else: no `end`, and nothing named turn.
  expectTypeOf<keyof Ledger.Transaction>().toEqualTypeOf<"read" | "get" | "head" | "append">();

  expectTypeOf(tx.read(stream, after)).toEqualTypeOf<Ledger.Page>();
  expectTypeOf(tx.get(stream, id)).toEqualTypeOf<Option.Option<Entry>>();
  expectTypeOf(tx.head(stream)).toEqualTypeOf<Ledger.Head>();
  expectTypeOf(tx.append(stream, id, entry)).toEqualTypeOf<
    Result.Result<Placed, BadEntry | TooBig | IdReused>
  >();

  // A head is a revision and a position, and nothing else.
  expectTypeOf<Ledger.Head>().toEqualTypeOf<{
    readonly revision: Revision;
    readonly position: Position;
  }>();

  // `append` takes three parameters: a step has no expected revision to give, since nothing else appends while it runs.
  expectTypeOf<Parameters<Ledger.Transaction["append"]>>().toEqualTypeOf<
    [stream: string, id: EntryId, entry: NewEntry]
  >();
  expectTypeOf<Parameters<Ledger.Transaction["read"]>>().toEqualTypeOf<
    [stream: string, after: Revision, options?: Ledger.StepReadOptions | undefined]
  >();
  expectTypeOf<Parameters<Ledger.Transaction["get"]>>().toEqualTypeOf<
    [stream: string, id: EntryId]
  >();
  expectTypeOf<Parameters<Ledger.Transaction["head"]>>().toEqualTypeOf<[stream: string]>();

  // A plain-text id and a plain number to read after are no call.
  // @ts-expect-error a plain string is no id
  const textId = tx.get(stream, plain);
  // @ts-expect-error a plain string is no id
  const textAppend = tx.append(stream, plain, entry);
  // @ts-expect-error a revision to read after is a `Revision`, never a plain number
  const numberAfter = tx.read(stream, count);

  // A step is a plain function: one that answers a Promise is no step, and the types say so.
  // @effect-diagnostics-next-line promiseInEffectSuccess:off -- the call is the mistake this line holds
  const asyncStep: Effect.Effect<unknown, Refusal | Failure> = ledger.transaction(() =>
    // @ts-expect-error a step that answers a Promise is no step: the types refuse it, and the memory ledger refuses it again when it runs
    Promise.resolve(count),
  );

  return [textId, textAppend, numberAfter, asyncStep];
};

// T13, a step's read answers one page (ticket 2900). Plant: type `next` as `Option<Position>` (the page line fails, and a position is a next); put `limit` on
// `ReadOptions` (the plain read's options line fails).
const pageTypes = (
  tx: Ledger.Transaction,
  stream: string,
  after: Revision,
  at: Option.Option<Position>,
) => {
  // A page is the entries it gives and the revision to read after next: no more, and a revision, never a position.
  expectTypeOf<Ledger.Page>().toEqualTypeOf<{
    readonly entries: ReadonlyArray<Entry>;
    readonly next: Option.Option<Revision>;
  }>();
  // A step's read may be told the types and a limit; a plain read's options have no limit.
  expectTypeOf<Ledger.StepReadOptions>().toEqualTypeOf<{
    readonly types?: Arr.NonEmptyReadonlyArray<string>;
    readonly limit?: number;
  }>();
  expectTypeOf<keyof Ledger.ReadOptions>().toEqualTypeOf<"types">();

  const page = tx.read(stream, after, { limit: 1 });
  // @ts-expect-error a position is a place in the whole log, never where a stream's next page starts
  const positionNext: Ledger.Page = { entries: page.entries, next: at };

  return [page, positionNext];
};

it("T13 type: a step's read answers exactly a Page, whose next is a revision and never a position, it takes StepReadOptions, and a plain read's ReadOptions have no limit", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(pageTypes).toBeFunction();
});

it("T1 type: a transaction's handle has exactly read, get, head and append, with their parameters and answers, a head is a revision and a position, and a plain-text id, a plain-number after and a step that answers a Promise are no call", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(handleTypes).toBeFunction();
});

// T11, a step's type has a name: `Step<A>` is what `transaction` takes, so a generic helper typed with it hands its step on. A helper typed `(tx) => B` stays no call,
// since its B may be a Promise. Plant: type `transaction`'s step as `(tx: Transaction) => A` (the helper's answer line fails); drop the `PromiseLike` test from `Step`
// (the Promise line compiles).
const stepTypes = <B>(ledger: Service, step: Ledger.Step<B>, count: number) => {
  // A helper generic in its step's answer: it compiles, and it answers what the step does.
  const within = <C>(inner: Ledger.Step<C>) => ledger.transaction(inner);

  expectTypeOf(within(step)).toEqualTypeOf<Effect.Effect<B, Refusal | Failure>>();
  expectTypeOf(within(() => count)).toEqualTypeOf<Effect.Effect<number, Refusal | Failure>>();
  expectTypeOf<Parameters<Service["transaction"]>[0]>().toEqualTypeOf<Ledger.Step<unknown>>();

  // A step that answers a Promise is still no step through the helper.
  // @ts-expect-error a step that answers a Promise is no step
  // @effect-diagnostics-next-line promiseInEffectSuccess:off -- the call is the mistake this line holds
  const asyncStep: Effect.Effect<unknown, Refusal | Failure> = within(() => Promise.resolve(count));

  return [asyncStep];
};

it("T11 type: Step<A> is the type of a transaction's step, so a helper generic in its step's answer and typed with Step hands the step to transaction and answers what the step does, and a step that answers a Promise is still refused through it", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(stepTypes).toBeFunction();
});

// D7, the RemoteLedger: the Ledger without the transaction. Plant: add `transaction` to the RemoteLedger's type (the expect-error line compiles); type its `read` error
// as `Failure` (the same-type line fails); type `layer` as `Layer<Ledger>` (the layer line fails); type the Subject's layer as `Layer<Ledger, E>` (the Subject lines fail).
const remoteTypes = (
  remote: Ledger.RemoteLedger["Service"],
  stream: string,
  id: EntryId,
  entry: NewEntry,
  head: Revision,
  onlyLedger: Layer.Layer<Ledger.Ledger>,
) => {
  type Remote = Ledger.RemoteLedger["Service"];

  // Exactly the five calls a client reaches, each the same type as the Ledger's.
  expectTypeOf<keyof Remote>().toEqualTypeOf<"append" | "read" | "wait" | "follow" | "streams">();
  expectTypeOf<Remote["follow"]>().toEqualTypeOf<Service["follow"]>();
  expectTypeOf<Remote["append"]>().toEqualTypeOf<Service["append"]>();
  expectTypeOf<Remote["read"]>().toEqualTypeOf<Service["read"]>();
  expectTypeOf<Remote["wait"]>().toEqualTypeOf<Service["wait"]>();
  expectTypeOf<Remote["streams"]>().toEqualTypeOf<Service["streams"]>();

  // Its append takes the expected revision, and may answer a RevisionConflict.
  expectTypeOf(remote.append(stream, id, entry, { expectedRevision: head })).toEqualTypeOf<
    Effect.Effect<Placed, Refusal | Failure>
  >();
  expectTypeOf<RevisionConflict>().toExtend<Refusal>();
  expectTypeOf(remote.read(stream, head)).toEqualTypeOf<
    Stream.Stream<Entry, EmptyTypes | Failure>
  >();

  // @ts-expect-error a RemoteLedger has no transaction
  const noTransaction = remote.transaction(() => 1);

  // The Ledger is a RemoteLedger, and the memory ledger gives both.
  expectTypeOf<Service>().toExtend<Remote>();
  // A call, not the function's type: the layer is generic in its list of admissions (2085), and a call with none needs nothing.
  expectTypeOf(MemoryLedger.layer()).toEqualTypeOf<
    Layer.Layer<Ledger.Ledger | Ledger.RemoteLedger>
  >();

  // A provider that gives only the Ledger is no Subject, and a Subject is a RemoteSubject.
  // @ts-expect-error a Subject gives the RemoteLedger too
  const onlyFull: LedgerTest.Subject<never> = { ledger: () => onlyLedger };

  expectTypeOf<LedgerTest.Subject<never>>().toExtend<LedgerTest.RemoteSubject<never>>();

  return [noTransaction, onlyFull];
};

it("D7 type: the RemoteLedger has exactly append, read, wait, follow and streams with the Ledger's types and no transaction, the Ledger is one, the memory ledger gives both, a layer of the Ledger alone is no Subject, and a Subject is a RemoteSubject", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(remoteTypes).toBeFunction();
});

// U7 (3224), a follow: every entry past a revision, then each new one, until its caller stops it. Plant: answer `Stream<Entry, EmptyTypes | Failure>` (the
// exact-type line fails); type `after` as `number` (the plain-number line compiles); give it options (the parameters line fails); leave it off the Ledger.
const followTypes = (
  ledger: Service,
  remote: Ledger.RemoteLedger["Service"],
  stream: string,
  after: Revision,
  count: number,
) => {
  // A follow gives entries and fails only as a failure: it takes no types, so no empty list of them.
  expectTypeOf(remote.follow(stream, after)).toEqualTypeOf<Stream.Stream<Entry, Failure>>();
  expectTypeOf<Ledger.RemoteLedger["Service"]["follow"]>().toEqualTypeOf<
    (stream: string, after: Revision) => Stream.Stream<Entry, Failure>
  >();
  expectTypeOf<Parameters<Service["follow"]>>().toEqualTypeOf<[stream: string, after: Revision]>();
  expectTypeOf(ledger.follow(stream, after)).toEqualTypeOf<Stream.Stream<Entry, Failure>>();

  // @ts-expect-error a revision to follow after is a `Revision`, never a plain number
  const numberFollow = remote.follow(stream, count);
  // @ts-expect-error a follow names the revision it starts past
  const noFollowAfter = remote.follow(stream);

  return [numberFollow, noFollowAfter];
};

it("U7 type: RemoteLedger's follow is exactly (stream: string, after: Revision) => Stream<Entry, Failure>, the Ledger has it too, and a follow with a plain-number after or no after is no call", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(followTypes).toBeFunction();
});
