// T1 to T4, the types of the service: what each read gives back, the four errors, the adapter's functions and the settings values, and the shape of the
// service and the memory host's layer. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error`
// below is a mistake the plan names, and it must stay a compile error. Each helper holds a law's lines, and its `it` only names it, so the file also
// runs under vitest by path and holds no value the types alone could give.
import { expectTypeOf, it } from "@effect/vitest";
import { Effect, type Layer, Option } from "effect";
import * as ChangeRequest from "./ChangeRequest.ts";
import * as CodeHost from "./CodeHost.ts";
import type * as Errors from "./Errors.ts";
import type * as MemoryHost from "./MemoryHost.ts";
import * as Read from "./Read.ts";
import type * as RepositoryPath from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";

interface Parts {
  readonly id: ChangeRequest.ChangeRequestId;
  readonly repository: RepositoryPath.RepositoryPath;
  readonly filter: ChangeRequest.Filter;
  readonly host: CodeHost.CodeHost["Service"];
  readonly either: Read.Read<Option.Option<ChangeRequest.ChangeRequest> | ReadonlyArray<ChangeRequest.ChangeRequest>>;
}

// T1. A read typed as the union of both answers gives the union, and `get<X | Y>` widens a read by a type argument. Plant: make the private member of `Read` public, so the made objects compile; make its constructor public, so `new Read<string>(...)` compiles; type `get` as `(read: Read<unknown>) => Effect<unknown, ReadError>`, so the
// answer lines fail; make `filter` optional, so the line with no filter compiles.
const readTypes = ({ id, repository, filter, host, either }: Parts) => {
  expectTypeOf(host.get(Read.Read.changeRequest(id))).toEqualTypeOf<
    Effect.Effect<Option.Option<ChangeRequest.ChangeRequest>, Errors.ReadError>
  >();
  expectTypeOf(host.get(Read.Read.changeRequests(repository, filter))).toEqualTypeOf<
    Effect.Effect<ReadonlyArray<ChangeRequest.ChangeRequest>, Errors.ReadError>
  >();
  expectTypeOf(host.get(either)).toEqualTypeOf<
    Effect.Effect<
      Option.Option<ChangeRequest.ChangeRequest> | ReadonlyArray<ChangeRequest.ChangeRequest>,
      Errors.ReadError
    >
  >();

  // A one read can be widened with a type argument to the union of both answers; the answer is then that union.
  expectTypeOf(
    host.get<Option.Option<ChangeRequest.ChangeRequest> | ReadonlyArray<ChangeRequest.ChangeRequest>>(
      Read.Read.changeRequest(id),
    ),
  ).toEqualTypeOf<
    Effect.Effect<
      Option.Option<ChangeRequest.ChangeRequest> | ReadonlyArray<ChangeRequest.ChangeRequest>,
      Errors.ReadError
    >
  >();

  // A read has the type of its answer, and no other.
  expectTypeOf(Read.Read.changeRequest(id)).toEqualTypeOf<Read.Read<Option.Option<ChangeRequest.ChangeRequest>>>();
  expectTypeOf(Read.Read.changeRequests(repository, filter)).toEqualTypeOf<
    Read.Read<ReadonlyArray<ChangeRequest.ChangeRequest>>
  >();

  // Objects made first and passed after, so no check of an object literal's extra keys hides the real one: they are refused only because a read is nominal.
  const name: Read.Name = "changeRequest";
  const answer = Effect.succeed(Option.none<ChangeRequest.ChangeRequest>());

  const forged = { name, attributes: {}, from: (_reads: Read.Reads, _most: Settings.Most) => answer };

  const forgedWithMarker = {
    "~@kalfa/codehost/Read": { _A: (value: never) => value },
    ...forged,
  };

  const refused = [
    // @ts-expect-error a one read answers an Option of a change request, never a made-up type
    host.get<string>(Read.Read.changeRequest(id)),
    // @ts-expect-error an object with every public key of a read, right types and all, is no read: only the constructors of Read make one
    host.get(forged),
    // @ts-expect-error the same with the string marker key a read once held: no object can match a read by its keys
    host.get(forgedWithMarker),
    // @ts-expect-error the constructor is private: a caller cannot make a read of a made-up answer type with `new`
    new Read.Read<string>("changeRequest", {}, () => Effect.succeed("made up")),
    // @ts-expect-error a one read takes a change request id, not a repository path
    Read.Read.changeRequest(repository),
    // @ts-expect-error a list read takes a repository path, not a change request id
    Read.Read.changeRequests(id, filter),
    // @ts-expect-error a list read takes a filter
    Read.Read.changeRequests(repository),
  ];

  expectTypeOf(refused).toBeArray();
};

// T2. Plant: add a fifth error to `ReadError`, and the union line fails; give `TooMany` the tag `HostRefused`, and the tag lines fail.
const errorTypes = () => {
  expectTypeOf<Errors.ReadError>().toEqualTypeOf<
    Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable | Errors.TooMany
  >();
  expectTypeOf<Errors.HostUnavailable["_tag"]>().toEqualTypeOf<"HostUnavailable">();
  expectTypeOf<Errors.HostRefused["_tag"]>().toEqualTypeOf<"HostRefused">();
  expectTypeOf<Errors.HostUnreadable["_tag"]>().toEqualTypeOf<"HostUnreadable">();
  expectTypeOf<Errors.TooMany["_tag"]>().toEqualTypeOf<"TooMany">();
  expectTypeOf<Errors.TooMany["most"]>().toEqualTypeOf<number>();
};

interface Fields {
  readonly id: ChangeRequest.ChangeRequestId;
  readonly source: ChangeRequest.SourceBranch;
  readonly target: ChangeRequest.Draft["target"];
  readonly newest: ChangeRequest.Draft["newest"];
  readonly title: string;
  readonly description: string;
  readonly author: ChangeRequest.Draft["author"];
}

// T3. Plant: type `most` in `Values` as `number`, and the 500 line compiles; make `mergedAs` optional, and the `Merged` line compiles; make `source` `Schema.optional`,
// and the `undefined` source line compiles.
const inputTypes = (fields: Fields, values: Settings.Values, mergedAs: ChangeRequest.Merged["mergedAs"]) => {
  // An object of the two typed functions is `Reads`, with no cast.
  const reads = {
    changeRequest: (_id: ChangeRequest.ChangeRequestId) => Effect.succeed(Option.none<ChangeRequest.ChangeRequest>()),
    changeRequests: (_repository: RepositoryPath.RepositoryPath, _filter: ChangeRequest.Filter, _most: Settings.Most) =>
      Effect.succeed<ReadonlyArray<ChangeRequest.ChangeRequest>>([]),
  } satisfies Read.Reads;

  expectTypeOf<typeof reads>().toExtend<Read.Reads>();

  const badOne: Read.Reads = {
    // @ts-expect-error a one read that answers a list is no adapter function
    changeRequest: (_id: ChangeRequest.ChangeRequestId) => Effect.succeed([]),
    changeRequests: reads.changeRequests,
  };

  const badList: Read.Reads = {
    changeRequest: reads.changeRequest,
    // @ts-expect-error a list read that answers an Option is no adapter function
    changeRequests: (_repository: RepositoryPath.RepositoryPath, _filter: ChangeRequest.Filter, _most: Settings.Most) =>
      Effect.succeed(Option.none<ChangeRequest.ChangeRequest>()),
  };

  // The service takes the settings' values and no bare number.
  expectTypeOf(CodeHost.make(reads, values)).toEqualTypeOf<CodeHost.CodeHost["Service"]>();

  const refused = [
    // @ts-expect-error a number is no `Most`: only a value that passed the setting reaches `make`
    CodeHost.make(reads, { most: 500 }),
    // @ts-expect-error an optional key may be left out, never given as undefined (exactOptionalPropertyTypes)
    new ChangeRequest.Filter({ source: undefined }),
    // @ts-expect-error a `Merged` holds the commit it was merged as
    new ChangeRequest.Merged(fields),
    // @ts-expect-error only a `Merged` holds a commit it was merged as
    new ChangeRequest.Draft({ ...fields, mergedAs }),
  ];

  return [badOne, badList, refused];
};

// T4. Plant: put `update` on `CodeHost`, and the shape line fails; give the memory host's layer a requirement, and the layer line fails.
const serviceTypes = (layer: ReturnType<typeof MemoryHost.layer>) => {
  expectTypeOf<CodeHost.CodeHost["Service"]>().toEqualTypeOf<{
    readonly get: <A>(read: Read.Read<A>) => Effect.Effect<A, Errors.ReadError>;
  }>();
  expectTypeOf(layer).toEqualTypeOf<Layer.Layer<CodeHost.CodeHost | MemoryHost.MemoryHost>>();
};

it("T1 type: each read gives its own type, and a made-up answer, an object literal, a wrong argument and a missing filter do not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(readTypes).toBeFunction();
});

it("T2 type: ReadError is exactly the four classes, each with its own tag", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(errorTypes).toBeFunction();
});

it("T3 type: an object of the two typed functions is Reads with no cast, and a wrong answer, a bare number for most, an undefined optional key and a misplaced mergedAs do not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(inputTypes).toBeFunction();
});

it("T4 type: CodeHost is exactly get, and the memory host's layer is a Layer of CodeHost and MemoryHost with no error and no requirement", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(serviceTypes).toBeFunction();
});
