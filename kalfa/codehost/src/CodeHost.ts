/**
 * The services of a code host, `CodeHost`, which reads, and one writer for each kind of write, and `make`, which wraps an adapter's reads.
 *
 * **Details**
 *
 * One call each: `get` takes a `Read` and `write` takes a `Write` of its writer's kind, and each gives its own type back; `watch` keeps a `Read` open. A caller yields the service it needs, so a program that only reads cannot write, and one that only comments cannot commit. An adapter is an entry point of this package: it hands `make` its `Reads` and how it watches, and provides one writer for each kind of write it offers, made by `writerOf` over its own adapter function.
 */
import {
  Context,
  Deferred,
  type Duration,
  Effect,
  Match,
  type Option,
  type Redacted,
  Schedule,
  Stream,
} from "effect";

import type { ReadError, WriteError } from "./Errors.ts";
import { watched, woken } from "./internal/watch.ts";
import type * as Read from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";
import type * as Write from "./Write.ts";

/**
 * The service that reads from a code host.
 *
 * **Details**
 *
 * `get` answers a read once. `watch` keeps it open: the answer now, then each answer that differs from the last one given, until the caller
 * stops or a read fails with the error `get` would give. Each consumption starts its own watch. A host that pushes gives every change; a
 * host that is asked again after each interval never gives a change that came and went between two reads.
 *
 * @category services
 */
export class CodeHost extends Context.Service<
  CodeHost,
  {
    readonly get: <A>(read: Read.Read<A>) => Effect.Effect<A, ReadError>;
    readonly watch: <A>(read: Read.Read<A>) => Stream.Stream<A, ReadError>;
  }
>()("@kalfa/codehost/CodeHost") {}

/**
 * How a host gives a watch its answers: it is asked again after each wait, or it pushes each change.
 *
 * @category models
 */
export type Watching =
  | {
      readonly _tag: "Polled";
      /** How long a watch waits after each read before it reads again. */
      readonly every: Duration.Duration;
      /** When given, a sign for the read cuts the wait short: the read comes at once, and the wait starts again after it. */
      readonly wakes?: Read.Wakes;
    }
  | {
      readonly _tag: "Pushed";
      /** One answer for each change of the host, in order, before any comparison. */
      readonly changes: <A>(read: Read.Read<A>) => Stream.Stream<A, ReadError>;
    };

/**
 * The two ways a host watches, to hand `make`.
 *
 * @category constructors
 */
export const Watching = {
  /**
   * The host is read again after each wait of `every`, and only while the caller pulls. With `wakes`, a sign for the read ends the wait
   * at once: many signs before a read are one read.
   */
  Polled: (every: Duration.Duration, wakes?: Read.Wakes): Watching =>
    wakes === undefined ? { _tag: "Polled", every } : { _tag: "Polled", every, wakes },
  /** The host pushes one answer for each change. */
  Pushed: (changes: <A>(read: Read.Read<A>) => Stream.Stream<A, ReadError>): Watching => ({
    _tag: "Pushed",
    changes,
  }),
} as const;

/**
 * Wraps an adapter's reads into the service: one `codehost.get` span for each call, one `codehost.watch` span for each watch, and the list
 * limit from the settings.
 *
 * **Details**
 *
 * The span's attributes follow OpenTelemetry's version control names where they exist (`vcs.change.id`, `vcs.change.state`) and `kalfa.codehost.*` where they do not. No title, description or account is ever an attribute. The settings span does not keep the returned value or failure.
 *
 * A watch gives an answer only when it differs from the last one given, by `Equal.equals`. A polled watch reads at once, then again
 * after each wait, so a slow answer never piles up reads; a host that can be woken also reads at once on a sign, and many signs before a
 * read are one read; it reads through the adapter's reads, not `get`, so its only span of this
 * package is the watch's. A failed read ends the watch, and a later pull of it fails the same way.
 *
 * @category constructors
 */
export const make = (
  reads: Read.Reads,
  settings: Settings.Values,
  watching: Watching,
): CodeHost["Service"] => {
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

  const watch = <A>(read: Read.Read<A>): Stream.Stream<A, ReadError> =>
    watched(
      read,
      Match.valueTags(watching, {
        Polled: ({ every, wakes }) => {
          const once = Effect.suspend(() => read.from(reads, settings.most));
          return wakes === undefined
            ? Stream.fromEffectSchedule(once, Schedule.spaced(every))
            : woken(once, every, read.wake(wakes));
        },
        Pushed: ({ changes }) => changes(read),
      }),
    );

  return {
    get: (read) => (read.name === "hostSettings" ? getSettings(read) : get(read)),
    watch,
  };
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

/** Puts change requests in this host's merge queue, each for one exact commit. */
export class QueueWriter extends Context.Service<QueueWriter, Write.Writer<"queue">>()(
  "@kalfa/codehost/QueueWriter",
) {}

/** Takes entries out of this host's merge queue, each by the request that made it. */
export class WithdrawWriter extends Context.Service<WithdrawWriter, Write.Writer<"withdraw">>()(
  "@kalfa/codehost/WithdrawWriter",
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
