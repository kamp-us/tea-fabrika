/**
 * The services of a code host, `CodeHost`, which reads, and one writer for each kind of write, and `make`, which wraps an adapter's reads.
 *
 * **Details**
 *
 * One call each: `get` takes a `Read` and `write` takes a `Write` of its writer's kind, and each gives its own type back. A caller yields the service it needs, so a program that only reads cannot write, and one that only comments cannot commit. An adapter is an entry point of this package: it hands `make` its `Reads`, and provides one writer for each kind of write it offers, made by `writerOf` over its own adapter function.
 */
import { Context, Deferred, Effect, type Option, type Redacted } from "effect";

import type { ReadError, WriteError } from "./Errors.ts";
import type * as Read from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";
import type * as Write from "./Write.ts";

/**
 * The service that reads from a code host.
 *
 * @category services
 */
export class CodeHost extends Context.Service<
  CodeHost,
  { readonly get: <A>(read: Read.Read<A>) => Effect.Effect<A, ReadError> }
>()("@kalfa/codehost/CodeHost") {}

/**
 * Wraps an adapter's reads into the service: one `codehost.get` span for each call, and the list limit from the settings.
 *
 * **Details**
 *
 * The span's attributes follow OpenTelemetry's version control names where they exist (`vcs.change.id`, `vcs.change.state`) and `kalfa.codehost.*` where they do not. No title, description or account is ever an attribute. The settings span does not keep the returned value or failure.
 *
 * @category constructors
 */
export const make = (reads: Read.Reads, settings: Settings.Values): CodeHost["Service"] => {
  const get = Effect.fn("codehost.get")(function* <A>(read: Read.Read<A>) {
    yield* Effect.annotateCurrentSpan({ "kalfa.codehost.read": read.name, ...read.attributes });

    return yield* read.from(reads, settings.most);
  });

  const getSettings = Effect.fnUntraced(function* <A>(read: Read.Read<A>) {
    const answer = yield* Deferred.make<A, ReadError>();
    const work = Effect.suspend(() => read.from(reads, settings.most));
    yield* Effect.uninterruptibleMask((restore) =>
      Effect.withSpan(Effect.asVoid(Deferred.into(restore(work), answer)), "codehost.get", {
        attributes: { "kalfa.codehost.read": read.name, ...read.attributes },
      }),
    );
    return yield* Deferred.await(answer);
  });

  return { get: (read) => (read.name === "hostSettings" ? getSettings(read) : get(read)) };
};

/**
 * The service that makes host commits on a code host. A host that makes no host commits gives none, so a program that commits over it does not compile.
 *
 * **Details**
 *
 * Every host commit goes through `write`, so an app that records writes provides a `CommitWriter` built over the host's one and sees each of them.
 *
 * @category services
 */
export class CommitWriter extends Context.Service<CommitWriter, Write.Writer<"commit">>()(
  "@kalfa/codehost/CommitWriter",
) {}

/**
 * The service that posts comments on a code host. A host that posts no comments gives none, so a program that comments over it does not compile.
 *
 * **Details**
 *
 * Every comment goes through `write`, so an app that records writes provides a `CommentWriter` built over the host's one and sees each of them.
 *
 * @category services
 */
export class CommentWriter extends Context.Service<CommentWriter, Write.Writer<"comment">>()(
  "@kalfa/codehost/CommentWriter",
) {}

/** Deletes a branch after checking its expected commit. */
export class DeleteBranchWriter extends Context.Service<
  DeleteBranchWriter,
  Write.Writer<"deleteBranch">
>()("@kalfa/codehost/DeleteBranchWriter") {}

/** Opens change requests through this host. */
export class OpenWriter extends Context.Service<OpenWriter, Write.Writer<"open">>()(
  "@kalfa/codehost/OpenWriter",
) {}

/** Closes change requests through this host, and posts nothing: a note goes through `CloseNoteWriter`. */
export class CloseWriter extends Context.Service<CloseWriter, Write.Writer<"close">>()(
  "@kalfa/codehost/CloseWriter",
) {}

/**
 * Posts a note on a change request through this host, apart from closing it: a caller records the close and its note as two writes, and
 * a lost note never stands for a lost close.
 *
 * @category services
 */
export class CloseNoteWriter extends Context.Service<CloseNoteWriter, Write.Writer<"closeNote">>()(
  "@kalfa/codehost/CloseNoteWriter",
) {}

/** Posts checks through this host. */
export class PostCheckWriter extends Context.Service<PostCheckWriter, Write.Writer<"postCheck">>()(
  "@kalfa/codehost/PostCheckWriter",
) {}

/** Reads and writes repository variables through a grant for that repository. */
export class RepositoryVariables extends Context.Service<
  RepositoryVariables,
  {
    readonly read: (
      target: VariableTarget,
    ) => Effect.Effect<Option.Option<Redacted.Redacted<string>>, ReadError>;
    readonly create: (
      target: VariableTarget,
      value: Redacted.Redacted<string>,
    ) => Effect.Effect<void, WriteError>;
    readonly update: (
      target: VariableTarget,
      value: Redacted.Redacted<string>,
    ) => Effect.Effect<void, WriteError>;
  }
>()("@kalfa/codehost/RepositoryVariables") {}

interface VariableTarget {
  readonly repository: RepositoryPath;
  readonly name: string;
}
