// T1 to T12, the types of the services: what each read gives back, the four errors and a refusal's reason, the adapter's functions and the settings values, the shape of the
// services and the memory host's layer, the kinds of write as requirements, and `Write`'s constructors read-only. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error`
// below is a mistake the plan names, and it must stay a compile error. Each helper holds a law's lines, and its `it` only names it, so the file also
// runs under vitest by path and holds no value the types alone could give.
import { expectTypeOf, it } from "@effect/vitest";
import type * as CommitEdit from "@kalfa/git/CommitEdit";
import type { CommitId } from "@kalfa/git/CommitId";
import type * as Ref from "@kalfa/git/Ref";
import type * as Repository from "@kalfa/git/Repository";
import {
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  type Ref as EffectRef,
  Result,
  type Stream,
} from "effect";

import type * as Author from "./Author.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import * as CodeHost from "./CodeHost.ts";
import type * as Comment from "./Comment.ts";
import type * as Errors from "./Errors.ts";
import type * as HostAccount from "./HostAccount.ts";
import * as HostCommit from "./HostCommit.ts";
import type * as HostSettings from "./HostSettings.ts";
import { Check, type Review } from "./index.ts";
import * as Codehost from "./index.ts";
import { writerOf } from "./internal/write.ts";
import * as Issue from "./Issue.ts";
import type * as MemoryHost from "./MemoryHost.ts";
import * as Read from "./Read.ts";
import type * as RefRule from "./RefRule.ts";
import type * as RepositoryPath from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";
import * as Write from "./Write.ts";

interface Parts {
  readonly id: ChangeRequest.ChangeRequestId;
  readonly repository: RepositoryPath.RepositoryPath;
  readonly filter: ChangeRequest.Filter;
  readonly host: CodeHost.CodeHost["Service"];
  readonly either: Read.Read<
    Option.Option<ChangeRequest.ChangeRequest> | ReadonlyArray<ChangeRequest.ChangeRequest>
  >;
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
    host.get<
      Option.Option<ChangeRequest.ChangeRequest> | ReadonlyArray<ChangeRequest.ChangeRequest>
    >(Read.Read.changeRequest(id)),
  ).toEqualTypeOf<
    Effect.Effect<
      Option.Option<ChangeRequest.ChangeRequest> | ReadonlyArray<ChangeRequest.ChangeRequest>,
      Errors.ReadError
    >
  >();

  // A read has the type of its answer, and no other.
  expectTypeOf(Read.Read.changeRequest(id)).toEqualTypeOf<
    Read.Read<Option.Option<ChangeRequest.ChangeRequest>>
  >();
  expectTypeOf(Read.Read.changeRequests(repository, filter)).toEqualTypeOf<
    Read.Read<ReadonlyArray<ChangeRequest.ChangeRequest>>
  >();

  // Objects made first and passed after, so no check of an object literal's extra keys hides the real one: they are refused only because a read is nominal.
  const name: Read.Name = "changeRequest";
  const answer = Effect.succeed(Option.none<ChangeRequest.ChangeRequest>());

  const forged = {
    name,
    attributes: {},
    from: (_reads: Read.Reads, _most: Settings.Most) => answer,
  };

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

// T11. Plant: make `reason` `Schema.optional` (the `@ts-expect-error` goes unused); add a ninth word (the reason line fails).
const refusalTypes = () => {
  expectTypeOf<Errors.HostRefused["reason"]>().toEqualTypeOf<
    "login" | "grant" | "expired" | "missing" | "kind" | "moved" | "letter_case" | "denied"
  >();
  // @ts-expect-error a refusal always says why
  const bare: ConstructorParameters<typeof Errors.HostRefused>[0] = {};
  const kind: ConstructorParameters<typeof Errors.HostRefused>[0] = { reason: "kind" };

  expectTypeOf([bare, kind]).toBeArray();
};

// T12. Plant: keep `author: Schema.OptionFromNullOr(HostAccount)` (the author lines fail, and the none line compiles); give `Ghost` a field `account` or
// `login` (a `not.toHaveProperty` line fails); type `author` as `HostAccount`, the ghost as GitHub's account (the host account line compiles);
// `repository: Schema.optionalKey(RepositoryPath)` (the repository line fails, and the bare path compiles).
const goneTypes = (
  path: RepositoryPath.RepositoryPath,
  name: Ref.BranchName,
  author: Author.Author,
  fields: Fields,
) => {
  expectTypeOf<ChangeRequest.ChangeRequest["author"]>().toEqualTypeOf<Author.Author>();
  expectTypeOf<Author.Author>().toEqualTypeOf<Author.Account | Author.Ghost>();
  expectTypeOf<Author.Account["account"]>().toEqualTypeOf<HostAccount.HostAccount>();
  expectTypeOf<Author.Ghost>().not.toHaveProperty("id");
  expectTypeOf<Author.Ghost>().not.toHaveProperty("name");
  expectTypeOf<Author.Ghost>().not.toHaveProperty("login");
  expectTypeOf<Author.Ghost>().not.toHaveProperty("account");
  expectTypeOf<ChangeRequest.Filter["author"]>().toEqualTypeOf<Author.Author | undefined>();
  // @ts-expect-error an author is no host account: nothing is granted, mentioned or sent to it before its case is matched
  const account: HostAccount.HostAccount = author;
  // @ts-expect-error no author is never said as none: a deleted one is the ghost
  const none = new ChangeRequest.Draft({ ...fields, author: Option.none() });
  expectTypeOf<ChangeRequest.SourceBranch["repository"]>().toEqualTypeOf<
    Option.Option<RepositoryPath.RepositoryPath>
  >();
  expectTypeOf<ChangeRequest.Filter["source"]>().toEqualTypeOf<
    ChangeRequest.SourceBranch | undefined
  >();
  // @ts-expect-error a bare path is no source repository: one that is there is said as some, a gone one as none
  const bare = new ChangeRequest.SourceBranch({ repository: path, name });
  const gone = new ChangeRequest.SourceBranch({ repository: Option.none(), name });

  expectTypeOf([bare, gone, account, none]).toBeArray();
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
const inputTypes = (
  fields: Fields,
  values: Settings.Values,
  mergedAs: ChangeRequest.Merged["mergedAs"],
) => {
  // An object of the typed functions is `Reads`, with no cast.
  const reads = {
    changeRequest: (_id: ChangeRequest.ChangeRequestId) =>
      Effect.succeed(Option.none<ChangeRequest.ChangeRequest>()),
    hostSettings: () => Effect.die("settings read not set up"),
    reviews: () => Effect.succeed<ReadonlyArray<Review.Review>>([]),
    checks: () => Effect.succeed<ReadonlyArray<Check.Check>>([]),
    closingIssues: () => Effect.succeed<ReadonlyArray<Read.Closing>>([]),
    changeRequests: (
      _repository: RepositoryPath.RepositoryPath,
      _filter: ChangeRequest.Filter,
      _most: Settings.Most,
    ) => Effect.succeed<ReadonlyArray<ChangeRequest.ChangeRequest>>([]),
    issue: () => Effect.succeed(Option.none()),
    issues: () => Effect.succeed([]),
    issueComments: () => Effect.succeed([]),
  } satisfies Read.Reads;

  expectTypeOf<typeof reads>().toExtend<Read.Reads>();

  const badOne: Read.Reads = {
    ...reads,
    // @ts-expect-error a one read that answers a list is no adapter function
    changeRequest: (_id: ChangeRequest.ChangeRequestId) => Effect.succeed([]),
    changeRequests: reads.changeRequests,
  };

  const badList: Read.Reads = {
    ...reads,
    changeRequest: reads.changeRequest,
    // @ts-expect-error a list read that answers an Option is no adapter function
    changeRequests: (
      _repository: RepositoryPath.RepositoryPath,
      _filter: ChangeRequest.Filter,
      _most: Settings.Most,
    ) => Effect.succeed(Option.none<ChangeRequest.ChangeRequest>()),
  };

  // The service takes the settings' values and no bare number.
  const polled = CodeHost.Watching.Polled(Duration.seconds(1));
  expectTypeOf(CodeHost.make(reads, values, polled)).toEqualTypeOf<CodeHost.CodeHost["Service"]>();

  const refused = [
    // @ts-expect-error a number is no `Most`: only a value that passed the setting reaches `make`
    CodeHost.make(reads, { most: 500 }, polled),
    // @ts-expect-error a host says how it watches: `make` takes no service without it
    CodeHost.make(reads, values),
    // @ts-expect-error an optional key may be left out, never given as undefined (exactOptionalPropertyTypes)
    new ChangeRequest.Filter({ source: undefined }),
    // @ts-expect-error a `Merged` holds the commit it was merged as
    new ChangeRequest.Merged(fields),
    // @ts-expect-error only a `Merged` holds a commit it was merged as
    new ChangeRequest.Draft({ ...fields, mergedAs }),
  ];

  return [badOne, badList, refused];
};

// T4. Plant: put `update` or `write` on `CodeHost`, or leave `watch` off it, and the shape line fails; put `trouble` on a writer, and its shape line fails; give the memory host's
// layer a requirement, or leave a writer out of it, and the layer line fails; make `writerOf` give anything but a writer of its kind, and its line fails;
// leave `HostUnreadable` out of a commit's failures, and the commit writer's line fails.
const serviceTypes = (layer: ReturnType<typeof MemoryHost.layer>) => {
  expectTypeOf<CodeHost.CodeHost["Service"]>().toEqualTypeOf<{
    readonly get: <A>(read: Read.Read<A>) => Effect.Effect<A, Errors.ReadError>;
    readonly watch: <A>(read: Read.Read<A>) => Stream.Stream<A, Errors.ReadError>;
  }>();
  expectTypeOf<CodeHost.CommitWriter["Service"]>().toEqualTypeOf<{
    readonly write: (
      write: Write.Write<"commit">,
    ) => Effect.Effect<CommitId, HostCommit.Failure | Errors.HostUnreadable | Errors.WriteError>;
  }>();
  expectTypeOf<CodeHost.CommentWriter["Service"]>().toEqualTypeOf<{
    readonly write: (
      write: Write.Write<"comment">,
    ) => Effect.Effect<Comment.Posted, Errors.HostUnreadable | Errors.WriteError>;
  }>();
  expectTypeOf(writerOf<"commit">).returns.toEqualTypeOf<CodeHost.CommitWriter["Service"]>();
  expectTypeOf(writerOf<"comment">).returns.toEqualTypeOf<CodeHost.CommentWriter["Service"]>();
  expectTypeOf<CodeHost.OpenWriter["Service"]>().toEqualTypeOf<{
    readonly write: (
      write: Write.Write<"open">,
    ) => Effect.Effect<ChangeRequest.Draft | ChangeRequest.Open, Errors.OpenError>;
  }>();
  expectTypeOf<CodeHost.CloseWriter["Service"]>().toEqualTypeOf<{
    readonly write: (
      write: Write.Write<"close">,
    ) => Effect.Effect<ChangeRequest.Closed, Errors.CloseError>;
  }>();
  expectTypeOf(writerOf<"open">).returns.toEqualTypeOf<CodeHost.OpenWriter["Service"]>();
  expectTypeOf(writerOf<"close">).returns.toEqualTypeOf<CodeHost.CloseWriter["Service"]>();
  expectTypeOf<CodeHost.CloseNoteWriter["Service"]>().toEqualTypeOf<{
    readonly write: (
      write: Write.Write<"closeNote">,
    ) => Effect.Effect<
      Comment.Posted,
      Errors.WriteError | Errors.NoSuchChangeRequest | Errors.HostUnreadable
    >;
  }>();
  expectTypeOf(writerOf<"closeNote">).returns.toEqualTypeOf<CodeHost.CloseNoteWriter["Service"]>();
  expectTypeOf(layer).toEqualTypeOf<
    Layer.Layer<
      | CodeHost.CodeHost
      | CodeHost.CommitWriter
      | CodeHost.DeleteBranchWriter
      | CodeHost.CommentWriter
      | CodeHost.OpenWriter
      | CodeHost.CloseWriter
      | CodeHost.CloseNoteWriter
      | CodeHost.PostCheckWriter
      | MemoryHost.MemoryHost
    >
  >();
};

interface WriteParts {
  readonly ask: HostCommit.HostCommit;
  readonly writer: CodeHost.CommitWriter["Service"];
  readonly branch: Ref.BranchName;
  readonly parent: CommitId;
}

// T5. Plant: make `Write`'s constructor public, and the `new` line compiles; add `WriteMayHaveApplied` to `ReadError`, and the never line fails; type
// `changes` as `ReadonlyMap<string, …>`, and the edit line fails; type a writer's `write` as taking any `Write<Name>`, and the comment line compiles;
// leave `HostUnreadable` out of `Kinds.commit.failure`, and the two commit lines fail; put it in `WriteError`, and the three-class line fails; put it in
// `HostCommit.Failure`, and the six line fails.
const writeTypes = ({ ask, writer, branch, parent }: WriteParts) => {
  expectTypeOf(Write.Write.commit(ask)).toEqualTypeOf<Write.Write<"commit">>();
  expectTypeOf(writer.write(Write.Write.commit(ask))).toEqualTypeOf<
    Effect.Effect<CommitId, HostCommit.Failure | Errors.HostUnreadable | Errors.WriteError>
  >();
  expectTypeOf<Write.Answer<"commit">>().toEqualTypeOf<CommitId>();
  expectTypeOf<Write.Failure<"commit">>().toEqualTypeOf<
    HostCommit.Failure | Errors.HostUnreadable
  >();
  expectTypeOf<Errors.WriteError>().toEqualTypeOf<
    Errors.HostUnavailable | Errors.HostRefused | Errors.WriteMayHaveApplied
  >();
  expectTypeOf<Errors.WriteMayHaveApplied["_tag"]>().toEqualTypeOf<"WriteMayHaveApplied">();
  expectTypeOf<Extract<Errors.ReadError, Errors.WriteMayHaveApplied>>().toBeNever();
  expectTypeOf<HostCommit.Failure>().toEqualTypeOf<
    | Repository.NoSuchCommit
    | Repository.NotAFile
    | Repository.PathInTheWay
    | CommitEdit.NoChange
    | Repository.RefMoved
    | Repository.RefInTheWay
  >();

  // The edit of an ask is git's own Edit, each the other's type.
  expectTypeOf<HostCommit.HostCommit["changes"]>().toEqualTypeOf<Repository.Edit>();

  // An object made first and passed after, so no check of an object literal's extra keys hides the real one: it is refused only because a write is nominal.
  const name = "commit" as const;
  const forged = { name, attributes: {}, answered: (_id: CommitId) => ({}) };

  const refused = [
    // @ts-expect-error an object with every public key of a write is no write: only the constructors of Write make one
    writer.write(forged),
    // @ts-expect-error the constructor is private: a caller cannot make a write with `new`
    new Write.Write<"commit">("commit", {}, ask, () => ({})),
    // @ts-expect-error a branch the caller saw names where it saw it
    new HostCommit.OnBranch({ branch }),
    // @ts-expect-error a new branch names the parent of its commit
    new HostCommit.NewBranch({ branch }),
  ];

  return [parent, refused];
};

interface CommentParts {
  readonly on: Comment.Target;
  readonly text: Comment.Text;
  readonly writer: CodeHost.CommentWriter["Service"];
  readonly ask: HostCommit.HostCommit;
  readonly commenting: Layer.Layer<CodeHost.CommentWriter>;
  readonly issueId: Issue.IssueId;
  readonly changeNumber: ChangeRequest.ChangeNumber;
  readonly repository: RepositoryPath.RepositoryPath;
}

// T6. Plant: export `writerOf` from `Write.ts`, and the module's keys line fails; let the comment writer take a commit, and its line compiles; brand
// `IssueNumber` as `ChangeNumber`, and the number line compiles.
const commentTypes = ({
  on,
  text,
  writer,
  ask,
  commenting,
  issueId,
  changeNumber,
  repository,
}: CommentParts) => {
  expectTypeOf(Write.Write.comment(on, text)).toEqualTypeOf<Write.Write<"comment">>();
  expectTypeOf(writer.write(Write.Write.comment(on, text))).toEqualTypeOf<
    Effect.Effect<Comment.Posted, Errors.HostUnreadable | Errors.WriteError>
  >();

  // A host that offers comments and no commits: a program that comments runs over it, and one that commits still needs a commit writer.
  const comments = CodeHost.CommentWriter.use((each) =>
    each.write(Write.Write.comment(on, text)),
  ).pipe(Effect.provide(commenting));
  const commits = CodeHost.CommitWriter.use((each) => each.write(Write.Write.commit(ask))).pipe(
    Effect.provide(commenting),
  );

  expectTypeOf(comments).toEqualTypeOf<
    Effect.Effect<Comment.Posted, Errors.HostUnreadable | Errors.WriteError, never>
  >();
  expectTypeOf(commits).toEqualTypeOf<
    Effect.Effect<
      CommitId,
      HostCommit.Failure | Errors.HostUnreadable | Errors.WriteError,
      CodeHost.CommitWriter
    >
  >();

  // The root's `Write` gives the class and nothing else as a value: no writer and no reader of an ask.
  expectTypeOf<keyof typeof Codehost.Write>().toEqualTypeOf<"Write">();

  const refused = [
    Effect.runPromise(comments),
    // @ts-expect-error a program that commits over a host with no commit writer keeps it as a requirement, so it cannot run
    // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
    Effect.runPromise(commits),
    // @ts-expect-error the comment writer takes a comment, never a commit
    writer.write(Write.Write.commit(ask)),
    // @ts-expect-error the root's `Write` gives no way to make a writer
    Codehost.Write.writerOf,
    // @ts-expect-error a plain string is no comment text: only a value that passed `Comment.Text` is
    Write.Write.comment(on, "a text"),
    // @ts-expect-error a bare issue id is no target: a target says which kind it is on
    Write.Write.comment(issueId, text),
    // @ts-expect-error a change request's number is no issue's number
    new Issue.IssueId({ repository, number: changeNumber }),
  ];

  return refused;
};

/** A service a forger declared by hand under the key of the comment writer. */
class Mine extends Context.Service<Mine, unknown>()("@kalfa/codehost/CommentWriter") {}

interface ForgeParts {
  readonly layer: ReturnType<typeof MemoryHost.layer>;
  readonly on: Comment.Target;
  readonly text: Comment.Text;
}

// T7. Plant: give `Write` a public `ask` field, and its keys line fails; export `writerOf` from `CodeHost.ts`, and the root's keys line fails; bring
// `Writer` back on `CodeHost`, and the keys line and its `@ts-expect-error` fail; type a writer's value as any object with `write`, and the literal compiles
// as a write.
const forgeTypes = ({ layer, on, text }: ForgeParts) => {
  expectTypeOf<keyof Write.Write<"comment">>().toEqualTypeOf<"name" | "attributes" | "answered">();
  expectTypeOf<keyof Write.Write<"commit">>().toEqualTypeOf<"name" | "attributes" | "answered">();
  expectTypeOf<keyof typeof Codehost.CodeHost>().toEqualTypeOf<
    | "CodeHost"
    | "CommitWriter"
    | "DeleteBranchWriter"
    | "CommentWriter"
    | "OpenWriter"
    | "CloseWriter"
    | "CloseNoteWriter"
    | "PostCheckWriter"
    | "QueueWriter"
    | "WithdrawWriter"
    | "RepositoryVariables"
    | "Watching"
    | "make"
  >();
  expectTypeOf<keyof CodeHost.CommitWriter["Service"]>().toEqualTypeOf<"write">();
  expectTypeOf<keyof CodeHost.CommentWriter["Service"]>().toEqualTypeOf<"write">();

  // A program that yields a hand-declared service under the comment writer's key keeps it as its own requirement over the memory host.
  const forging = Effect.gen(function* () {
    const held = yield* Mine;

    return [held, on, text] as const;
  }).pipe(Effect.provide(layer));

  expectTypeOf(forging).toEqualTypeOf<
    Effect.Effect<readonly [unknown, Comment.Target, Comment.Text], never, Mine>
  >();

  const refused = [
    // @ts-expect-error a program that forged the comment writer's key still needs its own service, so it cannot run
    // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
    Effect.runPromise(forging),
    // @ts-expect-error the root gives no writer to write past the app's with
    Codehost.CodeHost.writer,
    // @ts-expect-error nor one `Writer` of every kind
    Codehost.CodeHost.Writer,
  ];

  return refused;
};

interface ComposedParts {
  readonly memory: ReturnType<typeof MemoryHost.layer>;
  readonly github: Layer.Layer<CodeHost.CodeHost | CodeHost.CommentWriter>;
  readonly ask: HostCommit.HostCommit;
  readonly on: Comment.Target;
  readonly text: Comment.Text;
}

// T8. Plant: give the comment writer's `write` any `Write<Name>`, and the recheck's forge compiles; give `/github`'s layer a commit writer, and the
// GitHub-only commit line compiles.
const composedTypes = ({ memory, github, ask, on, text }: ComposedParts) => {
  // Two hosts composed: each kind's writer is the one host that gives it, so a commit goes to memory and a comment to GitHub, typed right.
  const both = Layer.merge(memory, github);
  const committing = CodeHost.CommitWriter.use((each) => each.write(Write.Write.commit(ask))).pipe(
    Effect.provide(both),
  );
  const commenting = CodeHost.CommentWriter.use((each) =>
    each.write(Write.Write.comment(on, text)),
  ).pipe(Effect.provide(both));

  expectTypeOf(committing).toEqualTypeOf<
    Effect.Effect<CommitId, HostCommit.Failure | Errors.HostUnreadable | Errors.WriteError, never>
  >();
  expectTypeOf(commenting).toEqualTypeOf<
    Effect.Effect<Comment.Posted, Errors.HostUnreadable | Errors.WriteError, never>
  >();

  // The recheck's forge: a commit carried by the writer GitHub gave, over the two hosts composed. It no longer type-checks.
  const forged = CodeHost.CommentWriter.use((each) =>
    // @ts-expect-error GitHub's writer is a comment writer: it takes no commit, so no program commits through it
    each.write(Write.Write.commit(ask)),
  ).pipe(Effect.provide(both));

  // Over GitHub alone, a commit keeps the commit writer as a requirement.
  const gitHubOnly = CodeHost.CommitWriter.use((each) => each.write(Write.Write.commit(ask))).pipe(
    Effect.provide(github),
  );

  const refused = [
    // @ts-expect-error a program that commits over a host with no commit writer cannot run
    // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
    Effect.runPromise(gitHubOnly),
  ];

  return [forged, refused];
};

/** A service a forger declared by hand under the memory host's key. */
class MineControls extends Context.Service<MineControls, unknown>()("@kalfa/codehost/MemoryHost") {}

interface ControlParts {
  readonly layer: ReturnType<typeof MemoryHost.layer>;
  readonly host: MemoryHost.Host;
  readonly cell: EffectRef.Ref<MemoryHost.Host>;
}

// T9. Plant: put `get` and `update` back on the memory host's value, and the keys line and the literal's `@ts-expect-error` fail; make `Controls` an
// interface with a `cell` field, and the literal compiles; type `update` with no requirement by a cast, and its line fails.
const controlTypes = ({ layer, host, cell }: ControlParts) => {
  expectTypeOf<keyof MemoryHost.MemoryHost["Service"]>().toBeNever();
  expectTypeOf<typeof MemoryHost.get>().toEqualTypeOf<
    Effect.Effect<MemoryHost.Host, never, MemoryHost.MemoryHost>
  >();
  expectTypeOf<typeof MemoryHost.update>().toEqualTypeOf<
    (
      step: (host: MemoryHost.Host) => Result.Result<MemoryHost.Host, MemoryHost.BadHost>,
    ) => Effect.Effect<void, MemoryHost.BadHost, MemoryHost.MemoryHost>
  >();

  // An object with today's members, made first and given after, so no check of a literal's extra keys hides the real one.
  const made = { get: Effect.succeed(host), update: () => Effect.void, cell };

  // A program that yields a hand-declared service under the memory host's key keeps it as its own requirement over the memory host.
  const forging = Effect.gen(function* () {
    const held = yield* MineControls;

    return held;
  }).pipe(Effect.provide(layer));

  expectTypeOf(forging).toEqualTypeOf<Effect.Effect<unknown, never, MineControls>>();

  const refused = [
    // @ts-expect-error an object made by hand is no memory host's value: only the layer makes one
    ((value: MemoryHost.MemoryHost["Service"]) => value)(made),
    // @ts-expect-error a program that forged the memory host's key still needs its own service, so it cannot run
    // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
    Effect.runPromise(forging),
  ];

  return refused;
};

// T10. Plant: drop `Object.freeze` from `Write`, and each `@ts-expect-error` line is unused.
const frozenTypes = (forged: {
  readonly [K in keyof typeof Write.Write]: (typeof Write.Write)[K];
}) => {
  // @ts-expect-error a constructor of `Write` is read-only: no program re-points it for the code after it
  Write.Write.commit = forged.commit;
  // @ts-expect-error the same for a comment
  Write.Write.comment = forged.comment;
  // @ts-expect-error the same for opening a change request
  Write.Write.open = forged.open;
  // @ts-expect-error the same for closing a change request
  Write.Write.close = forged.close;
};

it("T1 type: each read gives its own type, and a made-up answer, an object literal, a wrong argument and a missing filter do not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(readTypes).toBeFunction();
});

it("T2 type: ReadError is exactly the four classes, each with its own tag", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(errorTypes).toBeFunction();
});

it("T3 type: an object of the typed functions is Reads with no cast, and a wrong answer, a bare number for most, an undefined optional key and a misplaced mergedAs do not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(inputTypes).toBeFunction();
});

it("T4 type: CodeHost is exactly get and watch, each writer exactly a write of its own kind, writerOf gives a writer of its kind, and the memory host's layer is a Layer of CodeHost, every writer and MemoryHost with no error and no requirement", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(serviceTypes).toBeFunction();
});

it("T5 type: a commit write is a Write of commit, the commit writer gives a CommitId with its failures and WriteError, WriteError is exactly three classes and no read error, an ask's edit is git's Edit, and a made-up write or a branch with no parent does not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(writeTypes).toBeFunction();
});

it("T6 type: a comment write is a Write of comment, a program that commits over a host of comments only still needs the commit writer, the comment writer takes no commit, the root's Write has no writer, and a plain string, a bare id or a change request's number does not compile where a comment's text, target or an issue's number goes", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(commentTypes).toBeFunction();
});

it("T7 type: a write holds no key a program could call but name, attributes and answered, each writer holds only write, the root's CodeHost has no writer or Writer, and a program that forged a writer's key keeps its own service as a requirement", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(forgeTypes).toBeFunction();
});

it("T8 type: over two hosts composed, a commit and a comment each go through the one host that gives their writer, the recheck's forge of a commit through GitHub's comment writer does not compile, and a commit over GitHub alone keeps its writer as a requirement", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(composedTypes).toBeFunction();
});

it("T9 type: the memory host's value has no key a program can call and no object made by hand is one, get and update are functions of /memory that need MemoryHost, and a program that forged its key keeps its own service as a requirement", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(controlTypes).toBeFunction();
});

it("T10 type: Write's constructors are read-only, so a program that re-points one does not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(frozenTypes).toBeFunction();
});

it("T11 type: a refusal's reason is exactly the eight words, and a refusal with no reason does not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(refusalTypes).toBeFunction();
});

it("T12 type: a change request's author is exactly an account or the ghost and never none, the ghost holds no id, name, login or account, an author is no host account, a filter's author is an author or none, its source's repository is an Option, none when gone, a filter's source is a source branch or none, and a bare path does not compile as a source repository", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(goneTypes).toBeFunction();
});

const postCheckTypes = ({ host, repository }: Parts, commit: CommitId, post: Check.CheckPost) => {
  expectTypeOf<Check.CheckPost>().toEqualTypeOf<{
    readonly name: Check.CheckName;
    readonly state: Check.CheckState;
    readonly summary?: Check.CheckSummary;
  }>();
  // A summary someone else wrote may be longer than one we may post, so a read's summary is plain text.
  expectTypeOf<Check.Check["summary"]>().toEqualTypeOf<string | undefined>();
  const read: string = "text of a check";
  // @ts-expect-error a plain text is no summary to post until its size was checked
  const unchecked: Check.CheckPost = { ...post, summary: read };
  expectTypeOf<Errors.PostCheckError>().toEqualTypeOf<
    Errors.WriteError | Repository.NoSuchCommit
  >();
  expectTypeOf(Check.postCheck(repository, commit, post)).toEqualTypeOf<
    Effect.Effect<
      Check.Check,
      Errors.WriteError | Repository.NoSuchCommit,
      CodeHost.PostCheckWriter
    >
  >();
  expectTypeOf(writerOf<"postCheck">).returns.toEqualTypeOf<CodeHost.PostCheckWriter["Service"]>();
  expectTypeOf<CodeHost.PostCheckWriter["Service"]>().toEqualTypeOf<{
    readonly write: (
      write: Write.Write<"postCheck">,
    ) => Effect.Effect<Check.Check, Errors.PostCheckError>;
  }>();
  const write = Write.Write.postCheck(repository, commit, post);
  expectTypeOf(write).toEqualTypeOf<Write.Write<"postCheck">>();
  expectTypeOf<keyof typeof write>().toEqualTypeOf<"name" | "attributes" | "answered">();
  expectTypeOf(
    Check.postCheck(repository, commit, post).pipe(Effect.provideService(CodeHost.CodeHost, host)),
  ).toEqualTypeOf<Effect.Effect<Check.Check, Errors.PostCheckError, CodeHost.PostCheckWriter>>();
  return [
    unchecked,
    // @ts-expect-error readers do not write
    host.write(write),
    // @ts-expect-error a check write cannot go to the close writer
    CodeHost.CloseWriter.use((writer) => writer.write(write)),
    // @ts-expect-error a structural copy is not a check write
    CodeHost.PostCheckWriter.use((writer) => writer.write({ ...write })),
  ];
};

it("PC8 type: posting a check has the exact answer, errors and sole writer requirement", () => {
  expectTypeOf(postCheckTypes).toBeFunction();
});

const queueTypes = (
  { host }: Parts,
  change: ChangeRequest.ChangeRequestId,
  expected: CommitId,
  terms: RefRule.Terms,
) => {
  const write = Write.Write.queue({ request: "ask-1", change, expected, terms });
  expectTypeOf(write).toEqualTypeOf<Write.Write<"queue">>();
  expectTypeOf<keyof typeof write>().toEqualTypeOf<"name" | "attributes" | "answered">();
  expectTypeOf(writerOf<"queue">).returns.toEqualTypeOf<CodeHost.QueueWriter["Service"]>();
  expectTypeOf<CodeHost.QueueWriter["Service"]>().toEqualTypeOf<{
    readonly write: (
      write: Write.Write<"queue">,
    ) => Effect.Effect<ChangeRequest.QueueEntry, Errors.QueueError>;
  }>();
  expectTypeOf<Errors.QueueError>().toEqualTypeOf<
    | Errors.WriteError
    | Errors.NotReady
    | Errors.AlreadyQueued
    | Errors.EntryWithdrawn
    | Errors.NoSuchChangeRequest
    | Errors.ChangeRequestEnded
  >();
  return [
    // @ts-expect-error readers do not queue
    host.write(write),
    // @ts-expect-error a queue write cannot go to the close writer
    CodeHost.CloseWriter.use((writer) => writer.write(write)),
    // @ts-expect-error a structural copy is not a queue write
    CodeHost.QueueWriter.use((writer) => writer.write({ ...write })),
    // @ts-expect-error an ask with no terms is not one
    Write.Write.queue({ request: "ask-1", change, expected }),
  ];
};

it("QW1 type: queueing a change request has the exact answer, errors and sole writer requirement, and needs its terms", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(queueTypes).toBeFunction();
});

const withdrawTypes = (
  { host }: Parts,
  change: ChangeRequest.ChangeRequestId,
  commit: CommitId,
  account: Option.Option<HostAccount.HostAccount>,
) => {
  const write = Write.Write.withdraw({ request: "out-1", change, commit, entry: "ask-1" });
  expectTypeOf(write).toEqualTypeOf<Write.Write<"withdraw">>();
  expectTypeOf<keyof typeof write>().toEqualTypeOf<"name" | "attributes" | "answered">();
  expectTypeOf(writerOf<"withdraw">).returns.toEqualTypeOf<CodeHost.WithdrawWriter["Service"]>();
  expectTypeOf<CodeHost.WithdrawWriter["Service"]>().toEqualTypeOf<{
    readonly write: (
      write: Write.Write<"withdraw">,
    ) => Effect.Effect<ChangeRequest.Withdrawal, Errors.WithdrawError>;
  }>();
  expectTypeOf<Errors.WithdrawError>().toEqualTypeOf<
    Errors.WriteError | Errors.NoSuchChangeRequest
  >();
  expectTypeOf<ChangeRequest.Withdrawal>().toEqualTypeOf<
    | { readonly _tag: "Out"; readonly account: typeof account }
    | { readonly _tag: "Pending" }
    | { readonly _tag: "Merged"; readonly as: CommitId }
  >();
  return [
    // @ts-expect-error readers take nothing out
    host.write(write),
    // @ts-expect-error a withdrawal cannot go to the queue writer
    CodeHost.QueueWriter.use((writer) => writer.write(write)),
    // @ts-expect-error a structural copy is not a withdrawal
    CodeHost.WithdrawWriter.use((writer) => writer.write({ ...write })),
    // @ts-expect-error an ask that names no entry is not one
    Write.Write.withdraw({ request: "out-1", change, commit }),
  ];
};

it("QW2 type: taking an entry out has the exact answer, errors and sole writer requirement, and needs the entry's name", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(withdrawTypes).toBeFunction();
});

const deletion = (writer: CodeHost.DeleteBranchWriter["Service"], ask: HostCommit.HostCommit) => {
  const write = Write.Write.deleteBranch(ask.repository, ask.on.branch, ask.on.parent);
  expectTypeOf(writer.write(write)).toEqualTypeOf<
    Effect.Effect<void, Repository.RefMoved | Errors.HostUnreadable | Errors.WriteError>
  >();
  return [
    // @ts-expect-error a deletion always names the expected commit
    Write.Write.deleteBranch(ask.repository, ask.on.branch),
    // @ts-expect-error a commit has a separate writer
    writer.write(Write.Write.commit(ask)),
    // @ts-expect-error the public fields are no deletion
    writer.write({ ...write }),
  ];
};

it("D1 type: deletion requires its own writer and expected commit", () => {
  expectTypeOf(deletion).toBeFunction();
});

// CW1. Plant: type `watch` as `<A>(read: Read<A>) => Stream<unknown, ReadError>`, and each answer line fails; widen its error, and every line
// fails; make the read's private member public, and the forged line compiles.
const watchTypes = (
  host: CodeHost.CodeHost["Service"],
  id: ChangeRequest.ChangeRequestId,
  repository: RepositoryPath.RepositoryPath,
  filter: ChangeRequest.Filter,
  commit: CommitId,
  issue: Issue.IssueId,
  issueFilter: Issue.Filter,
  commentFilter: Comment.Filter,
) => {
  expectTypeOf(host.watch(Read.Read.changeRequest(id))).toEqualTypeOf<
    Stream.Stream<Option.Option<ChangeRequest.ChangeRequest>, Errors.ReadError>
  >();
  expectTypeOf(host.watch(Read.Read.changeRequests(repository, filter))).toEqualTypeOf<
    Stream.Stream<ReadonlyArray<ChangeRequest.ChangeRequest>, Errors.ReadError>
  >();
  expectTypeOf(host.watch(Read.Read.reviews(id))).toEqualTypeOf<
    Stream.Stream<Review.ReviewList, Errors.ReadError>
  >();
  expectTypeOf(host.watch(Read.Read.checks(repository, commit))).toEqualTypeOf<
    Stream.Stream<Check.CheckSet, Errors.ReadError>
  >();
  expectTypeOf(host.watch(Read.Read.hostSettings(repository))).toEqualTypeOf<
    Stream.Stream<HostSettings.HostSettings, Errors.ReadError>
  >();
  expectTypeOf(host.watch(Read.Read.issue(issue))).toEqualTypeOf<
    Stream.Stream<Option.Option<Issue.Issue>, Errors.ReadError>
  >();
  expectTypeOf(host.watch(Read.Read.issues(repository, issueFilter))).toEqualTypeOf<
    Stream.Stream<Issue.Page, Errors.ReadError>
  >();
  expectTypeOf(host.watch(Read.Read.issueComments(repository, commentFilter))).toEqualTypeOf<
    Stream.Stream<Comment.Page, Errors.ReadError>
  >();
  expectTypeOf(host.watch(Read.Read.closingIssues(repository, filter))).toEqualTypeOf<
    Stream.Stream<ReadonlyArray<ChangeRequest.ClosingIssues>, Errors.ReadError>
  >();
  const name: Read.Name = "checks";
  const forged = {
    name,
    attributes: {},
    from: (_reads: Read.Reads) => Effect.succeed(Option.none<ChangeRequest.ChangeRequest>()),
  };
  // @ts-expect-error the argument must be a nominal Read
  const notARead = host.watch(forged);
  // @ts-expect-error a check read cannot answer a list of reviews
  const wrongAnswer = host.watch<Review.ReviewList>(Read.Read.checks(repository, commit));
  return [notARead, wrongAnswer];
};

it("CW1 type: the root service's watch gives each of the nine reads its own answer and ReadError, and a forged read or a wrong answer does not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(watchTypes).toBeFunction();
});

// CW7. Replaces the CW7 that kept `watch` off the root. Plant: leave `watch` off the service, or `Watching` off `CodeHost.ts`.
it("CW7 type: the root CodeHost service is get and watch, and the root's CodeHost module gives Watching", () => {
  expectTypeOf<keyof Codehost.CodeHost.CodeHost["Service"]>().toEqualTypeOf<"get" | "watch">();
  expectTypeOf<typeof Codehost.CodeHost>().toHaveProperty("Watching");
  expectTypeOf<
    ReturnType<typeof Codehost.CodeHost.Watching.Polled>
  >().toEqualTypeOf<CodeHost.Watching>();
});
