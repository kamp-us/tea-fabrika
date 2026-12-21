// W7 and W8 (ticket 1948): a watch over the real `GitHubLive.layer`, on the stand-in `fetch` (GitHubLive.wire.test-support.ts),
// driven on `TestClock`. Each repeat is an ordinary read, so it goes with the last tag the Layer stored and a `304` gives the
// remembered answer (ticket 1947). Nothing reaches GitHub. The fake's laws are in Watch.test.ts.
import { beforeEach, expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Deferred, Effect, Exit, Fiber, Stream } from "effect";

import { between, GetRepo, SEED } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { MARKER, reason, saved, STATUS, unchanged } from "./GitHubLive.remembered.test-support.ts";
import { resetBounded, type Seen, validators, waitedLive } from "./GitHubLive.wire.test-support.ts";

beforeEach(resetBounded);

const runs = { arbitrary: { seed: SEED, runs: runsFor({ fast: 12, full: 60 }) } };

/** (f), (g) The number the answers are made from, the interval in seconds, and which of the four tags is weak. */
const draws = Arbitrary.all({
  n: between(1, 10_000),
  seconds: between(1, 60),
  weak: between(0, 3),
});

/** A repository answer as GitHub sends it, with a field the caller's Schema drops when `extra` is given. */
const repoText = (id: number, extra?: string) =>
  JSON.stringify({
    id,
    full_name: `o/r-${id}`,
    private: false,
    ...(extra === undefined ? {} : { description: extra }),
  });

/** What `GetRepo` decodes from `repoText(id)`. */
const repo = (id: number) => ({ id, full_name: `o/r-${id}`, private: false });

/** Four distinct tags drawn from `n`, the one at `weak` written weak. */
const tags = (n: number, weak: number) =>
  [1, 2, 3, 4].map((each, index) => `${index === weak ? "W/" : ""}"e${each}-${n}"`) as [
    string,
    string,
    string,
    string,
  ];

const watchOf = (n: number, seconds: number) =>
  GitHub.watch(
    GetRepo,
    { params: { owner: "o", repo: `r-${n}` } },
    { every: `${seconds} seconds` },
  );

/** What the stand-in saw for each request of a waited run. */
const seenOf = (sent: ReadonlyArray<{ readonly request: unknown }>) =>
  sent.map(({ request }) => request as Seen);

// W7. Plants: send the first tag each time, not the latest (the validators differ); read past the Layer's store (no tag goes
// out); treat a `304` as a failed read (the watch fails); give a value for every fresh tag (A' comes out); mark every child as
// remembered.
it.effect.prop(
  "W7 property: each repeat goes with the latest tag, a 304 gives the remembered answer, and only a changed answer comes out",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const { n, seconds, weak } = draw;
      const [e1, e2, e3, e4] = tags(n, weak);
      const interval = seconds * 1000;
      const replies = [
        () => saved(repoText(n), e1),
        () => unchanged(),
        () => saved(repoText(n, `extra-${n}`), e2),
        () => saved(repoText(n + 1), e3),
        () => unchanged(),
        () => saved(repoText(n + 2), e4),
      ];

      const run = yield* waitedLive(
        watchOf(n, seconds).pipe(Stream.take(3), Stream.runCollect),
        { login: "ghp_mock" },
        (_seen, index) =>
          replies[index]?.() ?? Promise.reject(new TypeError("the script has no step here")),
      );

      expect(reason(run.exit), "the reason the watch failed with").toBeUndefined();
      expect(run.exit).toEqual(Exit.succeed([repo(n), repo(n + 1), repo(n + 2)]));
      expect(validators(seenOf(run.sent))).toEqual([undefined, e1, e1, e2, e3, e3]);
      expect(run.sent.map(({ at }) => at)).toEqual(
        [0, 1, 2, 3, 4, 5].map((each) => each * interval),
      );

      const children = run.spans.filter((span) => span.name === "github.call");

      expect(children.map((span) => span.attributes.get(STATUS))).toEqual([
        200, 304, 200, 200, 304, 200,
      ]);
      expect(children.map((span) => span.attributes.get(MARKER))).toEqual([
        undefined,
        true,
        undefined,
        undefined,
        true,
        undefined,
      ]);
    }),
  runs,
);

// W8. Depends on ticket 3982, not on this branch: red until it is merged in. Plant (in 3982's code): pair a `304` against the
// entry stored now, not the one taken at send. Before 3982 the held `304` fails as an `Undecodable` answer.
it.effect.prop(
  "W8 property: a watch whose repeat is out while a call of the same read stores a new answer goes on, and gives the new answer by its next repeat",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const { n, seconds, weak } = draw;
      const [e1, e2] = tags(n, weak);
      const out = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();

      const program = Effect.gen(function* () {
        const watching = yield* Effect.forkChild(
          watchOf(n, seconds).pipe(Stream.take(2), Stream.runCollect),
        );

        yield* Deferred.await(out);
        const called = yield* GitHub.call(GetRepo, { params: { owner: "o", repo: `r-${n}` } });
        yield* Deferred.succeed(release, undefined);

        return { called, watched: yield* Fiber.join(watching) };
      });

      const run = yield* waitedLive(program, { login: "ghp_mock" }, (seen, index) => {
        if (index === 0) {
          return saved(repoText(n), e1);
        }

        // The watch's second read: GitHub answered `304` to its tag, and the answer arrives after the call stored B.
        if (index === 1) {
          return Effect.runPromise(
            Deferred.succeed(out, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(Effect.sync(() => unchanged())),
            ),
          );
        }

        return index === 2 || seen.headers["if-none-match"] !== e2
          ? saved(repoText(n + 1), e2)
          : unchanged();
      });

      expect(reason(run.exit), "the reason the watch failed with").toBeUndefined();
      expect(run.exit).toEqual(
        Exit.succeed({ called: repo(n + 1), watched: [repo(n), repo(n + 1)] }),
      );
      expect(validators(seenOf(run.sent)).slice(0, 2)).toEqual([undefined, e1]);
      expect(run.sent).toHaveLength(4);
    }),
  runs,
);
