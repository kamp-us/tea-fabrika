import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Result } from "effect";

import { closingScene, closingWorld, issueId } from "./Closing.test-support.ts";
import { changeId, SEED, withMost } from "./CodeHost.test-support.ts";
import {
  CLOSING_LAWS,
  type ClosingSubject,
  closingIssues,
  lawsRun,
} from "./CodeHostTest.test-support.ts";
import { openIssue } from "./Issue.test-support.ts";
import * as MemoryHost from "./MemoryHost.ts";

const subject: ClosingSubject<MemoryHost.MemoryHost> = {
  host: (seed, settings) =>
    Layer.unwrap(
      Effect.sync(() => {
        let host = MemoryHost.empty;
        for (const each of seed.changeRequests)
          host = Result.getOrThrow(MemoryHost.add(host, each));
        for (const each of seed.issues)
          host = Result.getOrThrow(MemoryHost.file(host, openIssue(each)));
        for (const [id, issues] of seed.closes)
          host = Result.getOrThrow(MemoryHost.closes(host, id, issues));

        return MemoryHost.layer(host, settings);
      }),
    ),
  close: (id, issues) =>
    Effect.orDie(MemoryHost.update((host) => MemoryHost.closes(host, id, issues))),
  fail: (name, error) =>
    Effect.orDie(
      MemoryHost.update((host) =>
        Result.succeed(
          Option.match(error, {
            onNone: () => MemoryHost.answer(host, name),
            onSome: (each) => MemoryHost.fail(host, name, each),
          }),
        ),
      ),
    ),
};

const name = "memory closing issues";
closingIssues(name, subject, { runs: 100, timeout: 30_000 });

it("scenario: the memory host runs every closing law", () => {
  expect(lawsRun(name)).toEqual([...CLOSING_LAWS].toSorted());
});

// Plant: `link` skips the issue check.
it.effect.prop(
  "MC1 closes on a change request not held, or naming an issue not held, fails BadHost not held and leaves the host as it was",
  { drawn: closingScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = closingWorld(drawn);
      const unheldIssue = issueId(world.repository, world.named.here.number + 50);
      const unheldChange = changeId(world.world.empty, world.roles.one.number);
      const seed = {
        repository: world.repository,
        changeRequests: world.world.held,
        issues: world.issues,
      };

      yield* Effect.gen(function* () {
        const before = yield* MemoryHost.get;
        for (const [label, id, issues] of [
          ["a change request not held", unheldChange, [world.named.here]],
          ["an issue not held", world.roles.one, [world.named.here, unheldIssue]],
          [
            "an issue of a repository the host holds none for",
            world.roles.one,
            [issueId(world.world.empty, 1)],
          ],
        ] as const) {
          const failed = yield* Effect.flip(
            MemoryHost.update((host) => MemoryHost.closes(host, id, issues)),
          );
          expect(failed.reason, label).toBe("not held");
          expect(yield* MemoryHost.get, `${label}: the host is as it was`).toBe(before);
        }
        yield* MemoryHost.update((host) =>
          MemoryHost.closes(host, world.roles.one, [world.named.here]),
        );
        expect(yield* MemoryHost.get, "a held pair changes the host").not.toBe(before);
      }).pipe(Effect.provide(subject.host({ ...seed, closes: [] }, withMost(1000))));
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
