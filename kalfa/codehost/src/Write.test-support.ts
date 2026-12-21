// What a program that holds a value can reach of it: every key of the value and of each prototype up to `Object.prototype`, every key of its
// class and of each class it extends (its statics), symbols included, and what each call of a function among them gives. The forge laws (F1
// to F3, F6) read a write, a writer and every value a layer adds through these, as a program that forged its way to the
// value would. What such a program could try to change of it, the moves the freeze laws make, is in `Moves.test-support.ts`.
import { Context, Effect, Exit, Layer, Option, Result } from "effect";

import { withMost } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import type { CommentSeed } from "./Comment.test-support.ts";
import type { Seed } from "./HostCommit.test-support.ts";
import { openIssue } from "./Issue.test-support.ts";
import * as MemoryHost from "./MemoryHost.ts";
import type * as Write from "./Write.ts";

/** One key a program reaches on a value: its label, what reading it gives, and the object a call of it runs on. */
interface Reached {
  readonly label: string;
  readonly value: unknown;
  readonly holder: unknown;
}

/** Whether a program could read keys on `value`: an object or a function. */
const isObject = (value: unknown): value is object =>
  (typeof value === "object" && value !== null) || typeof value === "function";

/** The label of a key: its name, or a symbol's description. */
const labelOf = (key: PropertyKey): string =>
  typeof key === "symbol" ? key.toString() : String(key);

/** What reading `key` on `holder` gives, a getter run on the holder itself; a getter that throws gives its error. */
const readOf = (holder: object, key: PropertyKey): unknown => {
  try {
    return Reflect.get(holder, key, holder);
  } catch (error) {
    return error;
  }
};

/** Every key of `holder` and of each prototype of it up to `stop`, read on `holder`, each label after `prefix`. */
const walk = (holder: object, stop: object, prefix: string): ReadonlyArray<Reached> => {
  const found: Array<Reached> = [];
  let at: object | null = holder;

  while (at !== null && at !== stop) {
    for (const key of Reflect.ownKeys(at)) {
      found.push({ label: `${prefix}${labelOf(key)}`, value: readOf(holder, key), holder });
    }

    at = Reflect.getPrototypeOf(at);
  }

  return found;
};

/**
 * Every key of `value` and of each prototype up to `Object.prototype`, and, when its `constructor` is a class of its own, every key of that
 * class and of each class it extends up to `Function.prototype`, labeled `static <key>`. Symbols are included.
 */
const reachable = (value: unknown): ReadonlyArray<Reached> => {
  if (!isObject(value)) {
    return [];
  }

  const made = readOf(value, "constructor");
  const statics =
    typeof made === "function" && made !== Object ? walk(made, Function.prototype, "static ") : [];

  return [...walk(value, Object.prototype, ""), ...statics];
};

/** The labels a program reaches on `value`, its statics included, sorted. */
export const labels = (value: unknown): ReadonlyArray<string> =>
  reachable(value)
    .map((each) => each.label)
    .toSorted();

/**
 * Whether a reached value is an Effect, typed as one that needs nothing: the probe runs it in the law's own context, so a requirement that
 * context lacks dies, and `Effect.exit` keeps that as the run's end like any failure.
 */
const isRunnable = (value: unknown): value is Effect.Effect<unknown, unknown> =>
  Effect.isEffect(value);

/** A call of `held` on `holder` with `args`; a call that throws gives nothing to run. */
const called = (holder: unknown, held: unknown, args: ReadonlyArray<unknown>): unknown => {
  if (typeof held !== "function") {
    return held;
  }

  try {
    return Reflect.apply(held, holder, args);
  } catch {
    return undefined;
  }
};

/**
 * What a program gets of a reached value: the value itself, or a function's call with `args` and with the value first and then `args` (so
 * a static that reads what a value holds is called with that value). A call that gives a function is called once more, with `args`.
 */
const givenAll = (
  value: unknown,
  each: Reached,
  args: ReadonlyArray<unknown>,
): ReadonlyArray<unknown> => {
  if (typeof each.value !== "function") {
    return [each.value];
  }

  return [args, [value, ...args]].flatMap((asked) => {
    const got = called(each.holder, each.value, asked);

    return typeof got === "function" ? [got, called(undefined, got, args)] : [got];
  });
};

/**
 * Calls every function `value` reaches but `constructor`, its statics included, as `givenAll` says, and runs each Effect a call gives and
 * each Effect a key holds, to its end. Answers the labels of the keys that gave an Effect: a key that gives none is no way to a host.
 */
export const probe = (
  value: unknown,
  args: ReadonlyArray<unknown>,
): Effect.Effect<ReadonlyArray<string>> =>
  Effect.gen(function* () {
    const ran: Array<string> = [];

    for (const each of reachable(value)) {
      if (each.label === "constructor") {
        continue;
      }

      for (const got of givenAll(value, each, args)) {
        if (isRunnable(got)) {
          yield* Effect.exit(got);
          ran.push(each.label);
        }
      }
    }

    return [...new Set(ran)].toSorted();
  });

// ---------------------------------------------------------------------------------------------------------
// A forger: services it declared by hand under the package's key strings, and the whole context
// ---------------------------------------------------------------------------------------------------------

/** A service a forger declared by hand under the key of the commit writer, with none of the package's classes. */
class ForgedCommits extends Context.Service<ForgedCommits, unknown>()(
  "@kalfa/codehost/CommitWriter",
) {}

class ForgedDeletions extends Context.Service<ForgedDeletions, unknown>()(
  "@kalfa/codehost/DeleteBranchWriter",
) {}

/** The same, under the key of the comment writer. */
class ForgedComments extends Context.Service<ForgedComments, unknown>()(
  "@kalfa/codehost/CommentWriter",
) {}

/** The keys an older shape of this package gave its write services: none is in a context now. */
const OLD_KEYS = ["@kalfa/codehost/Writer", "@kalfa/codehost/Commits", "@kalfa/codehost/Comments"];

/** What a forger finds, beside what the package's own keys find in the same context. */
interface Forged {
  readonly commits: Option.Option<unknown>;
  readonly comments: Option.Option<unknown>;
  readonly deletions: Option.Option<unknown>;
  readonly ownDeletions: Option.Option<unknown>;
  readonly ownCommits: Option.Option<unknown>;
  readonly ownComments: Option.Option<unknown>;
  /** Each old key that still holds a value. */
  readonly old: ReadonlyArray<string>;
  /** Every value of the context that is not in `before`, found with no key at all. */
  readonly added: ReadonlyArray<readonly [key: string, value: unknown]>;
}

/** The keys of the context the caller runs in now. */
export const contextKeys: Effect.Effect<ReadonlySet<string>> = Effect.map(
  Effect.context<never>(),
  (context) => new Set(context.mapUnsafe.keys()),
);

/** What a forger finds: by the writers' key strings, by the old keys, and with no key, every value the layer added. */
export const forge = (before: ReadonlySet<string>): Effect.Effect<Forged> =>
  Effect.gen(function* () {
    const context = yield* Effect.context<never>();

    return {
      commits: yield* Effect.serviceOption(ForgedCommits),
      deletions: yield* Effect.serviceOption(ForgedDeletions),
      ownDeletions: yield* Effect.serviceOption(CodeHost.DeleteBranchWriter),
      comments: yield* Effect.serviceOption(ForgedComments),
      ownCommits: yield* Effect.serviceOption(CodeHost.CommitWriter),
      ownComments: yield* Effect.serviceOption(CodeHost.CommentWriter),
      old: OLD_KEYS.filter((key) => context.mapUnsafe.has(key)),
      added: [...context.mapUnsafe].filter(([key]) => !before.has(key)),
    };
  });

// ---------------------------------------------------------------------------------------------------------
// The app: memory hosts from a seed, and the recorder of docs/how-to/record-every-write.md over a host's writers
// ---------------------------------------------------------------------------------------------------------

/** A host holding a seed of commits, built through `hold` and `point`. */
export const seeded = (seed: Seed): MemoryHost.Host =>
  seed.repositories.reduce((host, { repository, commits, branches }) => {
    const held = commits.reduce(
      (each, { id, ...commit }) => Result.getOrThrow(MemoryHost.hold(each, repository, id, commit)),
      host,
    );

    return branches.reduce(
      (each, [branch, at]) =>
        Result.getOrThrow(MemoryHost.point(each, repository, branch, Option.some(at))),
      held,
    );
  }, MemoryHost.empty);

/** A host holding a seed of change requests and issues, built through `add` and `file`. */
export const commentHost = (seed: CommentSeed): MemoryHost.Host =>
  seed.issues.reduce(
    (host, id) => Result.getOrThrow(MemoryHost.file(host, openIssue(id))),
    seed.changeRequests.reduce(
      (host, each) => Result.getOrThrow(MemoryHost.add(host, each)),
      MemoryHost.empty,
    ),
  );

/** What a recorder keeps of a write before its answer. */
export interface Recorded {
  readonly name: Write.Name;
  readonly attributes: Write.Attributes;
  /** What the write's `answered` gave of its answer, on success only. */
  readonly answered?: Write.Attributes;
}

/** The recorder of docs/how-to/record-every-write.md over the comment writer: one built over the context's, keeping each write it is handed. */
export const recordingComments = (
  seen: Array<Recorded>,
): Layer.Layer<CodeHost.CommentWriter, never, CodeHost.CommentWriter> =>
  Layer.effect(
    CodeHost.CommentWriter,
    Effect.gen(function* () {
      const inner = yield* CodeHost.CommentWriter;

      return CodeHost.CommentWriter.of({
        write: (write) =>
          inner.write(write).pipe(
            Effect.onExit((exit) =>
              Effect.sync(() =>
                seen.push({
                  name: write.name,
                  attributes: write.attributes,
                  ...(Exit.isSuccess(exit) ? { answered: write.answered(exit.value) } : {}),
                }),
              ),
            ),
          ),
      });
    }),
  );

/** The same over the commit writer. */
const recordingCommits = (
  seen: Array<Recorded>,
): Layer.Layer<CodeHost.CommitWriter, never, CodeHost.CommitWriter> =>
  Layer.effect(
    CodeHost.CommitWriter,
    Effect.gen(function* () {
      const inner = yield* CodeHost.CommitWriter;

      return CodeHost.CommitWriter.of({
        write: (write) =>
          inner.write(write).pipe(
            Effect.onExit((exit) =>
              Effect.sync(() =>
                seen.push({
                  name: write.name,
                  attributes: write.attributes,
                  ...(Exit.isSuccess(exit) ? { answered: write.answered(exit.value) } : {}),
                }),
              ),
            ),
          ),
      });
    }),
  );

/** A memory host that starts as `host`, with the recorder over both its writers. */
export const recordedMemory = (host: MemoryHost.Host, seen: Array<Recorded>) => {
  const memory = MemoryHost.layer(host, withMost(1000));

  return Layer.mergeAll(
    memory,
    recordingCommits(seen).pipe(Layer.provide(memory)),
    recordingComments(seen).pipe(Layer.provide(memory)),
  );
};

// ---------------------------------------------------------------------------------------------------------
// A forger's write: any value, handed to a writer's `write` as it is
// ---------------------------------------------------------------------------------------------------------

/** How a value handed to a writer by hand ended: its call threw, it gave no Effect, or the Effect it gave ran to this exit. */
export type ByHand = "threw" | "no effect" | Exit.Exit<unknown, unknown>;

/**
 * Hands `value` to `writer.write` as it is, the way a program that built it at run time would, and runs what it gives in the law's own
 * context (a requirement that context lacks dies, which the exit keeps).
 */
export const writeByHand = (writer: object, value: unknown): Effect.Effect<ByHand> =>
  Effect.gen(function* () {
    const got = called(writer, readOf(writer, "write"), [value]);

    if (got === undefined) {
      return "threw" as const;
    }

    return isRunnable(got) ? yield* Effect.exit(got) : ("no effect" as const);
  });
