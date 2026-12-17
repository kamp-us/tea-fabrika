// The memory host runs the shared issue laws, I1 to I8, and its own: `file` and `changeIssue` refuse what they cannot do and leave
// the host they were given as it was.
import { expect, it } from "@effect/vitest";
import { Effect, HashMap, Option, Result } from "effect";

import { SEED } from "./CodeHost.test-support.ts";
import { ISSUE_LAWS, type IssueSubject, issueReads, lawsRun } from "./CodeHostTest.test-support.ts";
import {
  edited,
  hereOf,
  issueIdOf,
  issueWorlds,
  latest,
  openIssue,
  plainIssue,
} from "./Issue.test-support.ts";
import * as MemoryHost from "./MemoryHost.ts";

const holding = (
  held: Parameters<IssueSubject<MemoryHost.MemoryHost>["host"]>[0],
): MemoryHost.Host =>
  held.reduce((host, each) => Result.getOrThrow(MemoryHost.file(host, each)), MemoryHost.empty);

const subject: IssueSubject<MemoryHost.MemoryHost> = {
  host: (held, settings) => MemoryHost.layer(holding(held), settings),
  change: (issue) => Effect.orDie(MemoryHost.update((host) => MemoryHost.changeIssue(host, issue))),
  fail: (name, error) =>
    Effect.orDie(
      MemoryHost.update((host) =>
        Result.succeed(
          Option.match(error, {
            onNone: () => MemoryHost.answer(host, name),
            onSome: (failure) => MemoryHost.fail(host, name, failure),
          }),
        ),
      ),
    ),
};

const suiteName = "memory issue reads";
issueReads(suiteName, subject, { runs: 100, timeout: 30_000 });

it("scenario: the memory issue suite ran every shared law", () => {
  expect(lawsRun(suiteName)).toEqual(ISSUE_LAWS);
});

const shownIssues = (host: MemoryHost.Host) =>
  [...HashMap.values(host.issues)].map(plainIssue).toSorted((a, b) => a.id.number - b.id.number);

it.effect.prop(
  "memory issue controls: file of a held id fails BadHost held, changeIssue of an id not held fails BadHost not held, and neither changes the host it was given",
  { world: issueWorlds },
  ({ world }) =>
    Effect.sync(() => {
      const host = holding(world.held);
      const view = shownIssues(host);
      const [first] = hereOf(world);
      if (first === undefined) throw new Error("the world holds issues");

      const twice = MemoryHost.file(host, edited(first, latest(world.held) + 1));
      expect(Result.isFailure(twice) ? twice.failure.reason : "a host", "file of a held id").toBe(
        "held",
      );
      const missing = MemoryHost.changeIssue(
        host,
        openIssue(issueIdOf(world.repository, world.unheld)),
      );
      expect(
        Result.isFailure(missing) ? missing.failure.reason : "a host",
        "changeIssue of an id not held",
      ).toBe("not held");
      const elsewhere = MemoryHost.changeIssue(
        host,
        openIssue(issueIdOf(world.empty, first.id.number)),
      );
      expect(
        Result.isFailure(elsewhere) ? elsewhere.failure.reason : "a host",
        "the same number in another repository",
      ).toBe("not held");

      const after = edited(first, latest(world.held) + 1);
      const changed = Result.getOrThrow(MemoryHost.changeIssue(host, after));
      MemoryHost.file(host, openIssue(issueIdOf(world.repository, world.unheld)));
      expect(shownIssues(host), "the host given is as it was").toEqual(view);
      expect(Option.map(HashMap.get(changed.issues, first.id), plainIssue)).toEqual(
        Option.some(plainIssue(after)),
      );
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
