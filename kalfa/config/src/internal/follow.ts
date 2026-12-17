/**
 * A running group's follower: it takes each change to a configuration file, in one fiber, as the start takes the files, and publishes what moved. A change that is refused is logged, and the last good values hold.
 */
import { Deferred, type Duration, Effect, Stream, SubscriptionRef } from "effect";

import { apply, type Sinks } from "./apply.ts";
import type { Place } from "./place.ts";
import { type Held, readRepoFile, readUser, type Setup, settle } from "./read.ts";
import { ticks } from "./watch.ts";

/** Which file changed: one of the repo's, by its place in the list, root first, or the user's. */
type Which = { readonly file: "repo"; readonly index: number } | { readonly file: "user" };

/** The name a person reads for a file that changed. */
const nameOf = (setup: Setup, which: Which): string =>
  which.file === "repo"
    ? (setup.places.repo[which.index]?.name ?? setup.names.repo)
    : setup.names.user;

/** Takes one file's new text: read again, checked whole as the start does it, every setting resolved again, and what moved published. Fails with the first fault, and then nothing is published. */
const take = Effect.fnUntraced(function* (setup: Setup, sinks: Sinks, held: Held, which: Which) {
  const taking: Setup = { ...setup, closing: `${setup.group.app} keeps the last good values.` };

  const repo =
    which.file === "repo"
      ? yield* Effect.forEach(
          held.repo,
          (old, index) => {
            const place = setup.places.repo[index];

            return index === which.index && place !== undefined
              ? readRepoFile(taking, place)
              : Effect.succeed(old);
          },
          { concurrency: 1 },
        )
      : held.repo;

  const user = which.file === "user" ? yield* readUser(taking) : held.user;
  const next: Held = { repo, user, settled: yield* settle(taking, repo, user) };

  yield* apply(sinks, setup.group.app, held.settled, next.settled, nameOf(setup, which));
  yield* SubscriptionRef.set(sinks.taken, next.settled);

  return next;
});

/** One file's change, in a root span of its own: taken, or refused with a warning that names the file and the line, and then the last good values hold. */
const update = Effect.fnUntraced(function* (setup: Setup, sinks: Sinks, held: Held, which: Which) {
  return yield* take(setup, sinks, held, which).pipe(
    Effect.tap(() => Effect.annotateCurrentSpan("kalfa.config.refused", false)),
    Effect.catchTag("SettingsError", (error) =>
      Effect.logWarning(error.message).pipe(
        Effect.annotateLogs({
          "kalfa.config.file": nameOf(setup, which),
          ...(error.place?.line === undefined ? {} : { "kalfa.config.line": error.place.line }),
        }),
        Effect.andThen(
          Effect.annotateCurrentSpan({
            "kalfa.config.refused": true,
            "kalfa.config.reason": error.reason,
          }),
        ),
        Effect.as(held),
      ),
    ),
    Effect.withSpan("config.update", {
      root: true,
      attributes: { "kalfa.config.app": setup.group.app, "kalfa.config.file": which.file },
    }),
  );
});

/** Follows a group's files for as long as the layer lives: a change to one, after its window, is taken in one fiber, so no two overlap. The start waits until every watch is installed, or given up. */
export const follow = Effect.fnUntraced(function* (
  setup: Setup,
  sinks: Sinks,
  held: Held,
  window: Duration.Duration,
) {
  const { repo, user } = setup.places;

  const watched: ReadonlyArray<{ readonly which: Which; readonly place: Place }> = [
    ...repo.map((place, index) => ({ which: { file: "repo", index } satisfies Which, place })),
    ...(user.path === undefined
      ? []
      : [
          {
            which: { file: "user" } satisfies Which,
            place: { path: user.path, name: user.name, file: user.file },
          },
        ]),
  ];

  const watches = yield* Effect.forEach(
    watched,
    ({ which, place }) =>
      Effect.map(Deferred.make<void>(), (ready) => ({
        ready,
        ticks: Stream.map(ticks(setup.group.app, place, window, ready), () => which),
      })),
    { concurrency: "unbounded" },
  );

  yield* Stream.mergeAll(
    watches.map((watch) => watch.ticks),
    { concurrency: "unbounded" },
  ).pipe(
    Stream.runFoldEffect(
      () => held,
      (taken, which) => update(setup, sinks, taken, which),
    ),
    Effect.forkScoped,
  );

  yield* Effect.forEach(watches, (watch) => Deferred.await(watch.ready), {
    concurrency: "unbounded",
    discard: true,
  });
});
