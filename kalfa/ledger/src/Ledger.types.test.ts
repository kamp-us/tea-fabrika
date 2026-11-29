// D1, D2 and D7, the Ledger's calls and the RemoteLedger: what `append`, `read`, `wait` and `streams` take and answer, how the options may be written, and what the RemoteLedger holds. They are checked by the compiler
// (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and it must stay a compile error.
// The helpers hold the laws' lines and take their values as parameters, so no value is declared out of thin air, and each `it` only names its helper,
// so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import type { Array as Arr, Effect, Layer, Stream } from "effect";
import type { Entry, NewEntry, Placed, Revision } from "./Entry.ts";
import type { EntryId } from "./EntryId.ts";
import type { EmptyTypes, Failure, Refusal } from "./Errors.ts";
import type * as Ledger from "./Ledger.ts";
import type * as LedgerTest from "./LedgerTest.ts";
import type * as MemoryLedger from "./MemoryLedger.ts";

type Service = Ledger.Ledger["Service"];

// D1. Plant: add an overload of `append` with no id (the no-id line compiles); type the id as `string` (the plain-string line compiles); widen `read`'s error to
// `Refusal | Failure`; leave `EmptyTypes` out of `read`'s error (the exact-type line fails); put `EmptyTypes` in `append`'s error; give `append` an error of `unknown`; add a fifth call to the service;
// type `after` as `number` (the plain-number lines compile); give `wait` the error `EmptyTypes | Failure`; answer `Stream<string, never>` from `streams`; leave `wait` off the service.
const callTypes = (
  ledger: Service,
  stream: string,
  id: EntryId,
  entry: NewEntry,
  after: Revision,
  plain: string,
  count: number,
  prefix: string,
) => {
  // An append answers a `Placed`, or a refusal or a failure.
  expectTypeOf(ledger.append(stream, id, entry)).toEqualTypeOf<Effect.Effect<Placed, Refusal | Failure>>();
  // A read gives entries and fails as a failure, or as the one error of its own, an empty list of types: a refusal is an answer to an append.
  expectTypeOf(ledger.read(stream, after)).toEqualTypeOf<Stream.Stream<Entry, EmptyTypes | Failure>>();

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

  // A wait answers a revision, or fails as a failure: no refusal and no empty-types error belongs to it. A list gives names, and fails as a failure.
  expectTypeOf(ledger.wait(stream, after)).toEqualTypeOf<Effect.Effect<Revision, Failure>>();
  expectTypeOf(ledger.streams(prefix)).toEqualTypeOf<Stream.Stream<string, Failure>>();

  // @ts-expect-error a revision to wait past is a `Revision`, never a plain number
  const numberWait = ledger.wait(stream, count);
  // @ts-expect-error a wait names the revision it waits to pass
  const noAfter = ledger.wait(stream);
  // @ts-expect-error a list names its prefix, and the empty text is the prefix of every stream
  const noPrefix = ledger.streams();

  // The service has exactly the four calls of the Ledger a client reaches.
  expectTypeOf<keyof Service>().toEqualTypeOf<"append" | "read" | "wait" | "streams">();
  expectTypeOf<Parameters<Service["append"]>>().toEqualTypeOf<
    [stream: string, id: EntryId, entry: NewEntry, options?: Ledger.AppendOptions | undefined]
  >();
  expectTypeOf<Parameters<Service["read"]>>().toEqualTypeOf<
    [stream: string, after: Revision, options?: Ledger.ReadOptions | undefined]
  >();
  expectTypeOf<Parameters<Service["wait"]>>().toEqualTypeOf<[stream: string, after: Revision]>();
  expectTypeOf<Parameters<Service["streams"]>>().toEqualTypeOf<[prefix: string]>();

  return [noId, textId, swapped, numberAfter, noStream, numberWait, noAfter, noPrefix];
};

it("D1 type: append takes a stream, an id and an entry and answers a Placed or a refusal or a failure, read answers entries or an empty-types error or a failure, wait answers a revision or a failure, streams gives names or a failure, and a call with no id, a plain-text id, a plain-number after or no prefix is no call", () => {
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
  expectTypeOf<Ledger.ReadOptions>().toEqualTypeOf<{ readonly types?: Arr.NonEmptyReadonlyArray<string> }>();

  return [ok, plainNumber, undefinedRevision, maybeRevision, otherName, reads, emptyTypes, mayBeEmpty, undefinedTypes];
};

it("D2 type: expectedRevision is a Revision left out when there is no check, and types a non-empty list left out when there is no filter, written every way they can be", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(optionTypes).toBeFunction();
});

type Remote = Ledger.RemoteLedger["Service"];

// D7. Plant: add `transaction` to RemoteLedger's type (the `@ts-expect-error` line compiles); type RemoteLedger's `read` error as `Failure` alone, as decision 0076's sketch did (the
// same-type line fails); type `layer` as `Layer<Ledger>` (the exact-type line fails); type the Subject's layer as `Layer<Ledger, E>` (the `Layer<Ledger>` line compiles).
const remoteTypes = (
  remote: Remote,
  ledger: Service,
  stream: string,
  id: EntryId,
  entry: NewEntry,
  head: Revision,
  prefix: string,
  only: Layer.Layer<Ledger.Ledger>,
) => {
  // The RemoteLedger has the four calls, and no other.
  expectTypeOf<keyof Remote>().toEqualTypeOf<"append" | "read" | "wait" | "streams">();

  // Each call is the Ledger's own type: the options of an append, and the refusals among them, are the same.
  expectTypeOf<Remote["append"]>().toEqualTypeOf<Service["append"]>();
  expectTypeOf<Remote["read"]>().toEqualTypeOf<Service["read"]>();
  expectTypeOf<Remote["wait"]>().toEqualTypeOf<Service["wait"]>();
  expectTypeOf<Remote["streams"]>().toEqualTypeOf<Service["streams"]>();
  expectTypeOf(remote.append(stream, id, entry, { expectedRevision: head })).toEqualTypeOf<
    Effect.Effect<Placed, Refusal | Failure>
  >();
  expectTypeOf(remote.read(stream, head)).toEqualTypeOf<Stream.Stream<Entry, EmptyTypes | Failure>>();
  expectTypeOf(remote.wait(stream, head)).toEqualTypeOf<Effect.Effect<Revision, Failure>>();
  expectTypeOf(remote.streams(prefix)).toEqualTypeOf<Stream.Stream<string, Failure>>();

  // A client over a connection cannot open a transaction.
  // @ts-expect-error the RemoteLedger has no transaction
  const noTransaction = remote.transaction;

  // The Ledger is a RemoteLedger: code that asks for the small type runs on the whole one.
  const asRemote: Remote = ledger;

  // One build gives both services, and a subject that gives only the Ledger is no subject.
  expectTypeOf<ReturnType<typeof MemoryLedger.layer>>().toEqualTypeOf<
    Layer.Layer<Ledger.Ledger | Ledger.RemoteLedger>
  >();

  // @ts-expect-error a Layer of the Ledger alone is no Subject: it gives no RemoteLedger
  const subject: LedgerTest.Subject<never> = { ledger: () => only };

  return [noTransaction, asRemote, subject];
};

it("D7 type: the RemoteLedger has exactly append, read, wait and streams, each of the Ledger's own type, no transaction, the Ledger is one, MemoryLedger.layer gives both, and a layer of the Ledger alone is no Subject", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(remoteTypes).toBeFunction();
});
