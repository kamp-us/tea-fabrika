// AC2, T2 and the mismatches of ticket 4192 over real processes: the build host and the queue process each run on their own, over one bare
// Git repository and two SQLite files, and the project is this process, with only what `projectHosts` gives.
import { writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { Build, BuildHost } from "@kalfa/ci";
import { Builds } from "@kalfa/ci/local";
import { ChangeRequest, CodeHost, Read, Write } from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { BranchHosts, ChangeHosts, QueueHosts } from "@kalfa/os";
import { Context, Effect, Exit, Option, Schema, Stream } from "effect";

import { FILE, jobs, law, main, repository, scene, until } from "./LocalHosts.test-support.ts";

/** Builds a commit and answers its checks once none is pending, through the project's own hosts. */
const checked = Effect.fnUntraced(function* (commit: CommitId, id: string) {
  const builds = yield* BuildHost.BuildHost;
  yield* builds.start(Build.buildFor(Build.RequestId.make(id)), commit, jobs);
  const { host } = yield* ChangeHosts;
  const { checks } = yield* until(
    "a check",
    host.get(Read.Read.checks(repository, commit)),
    (found) => found.checks.length === 2 && found.checks.every(({ state }) => state !== "Pending"),
  );
  return Object.fromEntries(checks.map(({ name, state }): [string, string] => [name, state]));
});
/** Opens a branch as a change and asks to queue it, as `changerequest` and `deliver` do. */
const queued = Effect.fnUntraced(function* (branch: string, commit: CommitId) {
  const change = yield* (yield* (yield* ChangeHosts).opener(repository)).write(
    Write.Write.open(
      repository,
      new ChangeRequest.OpenAsk({
        source: { repository, name: Ref.BranchName.make(branch) },
        target: main,
        title: branch,
        description: "",
        draft: false,
      }),
    ),
  );
  const hosts = yield* QueueHosts;
  const rule = Option.getOrThrow(yield* hosts.rule(repository, main));
  yield* (yield* hosts.writer(repository)).write(
    Write.Write.queue({
      request: "ask " + branch,
      change: change.id,
      expected: commit,
      terms: { rule, ci: [".github/**", ".kalfa/kalfa.toml"] },
    }),
  );
  return change.id;
});

// Plants: save the merge after the move; no caller of the merge.
it.live.each(["before", "after"] as const)(
  "AC2: two entries wait with the project down, the queue process is killed just %s main moves, and the next one merges each once",
  (when) =>
    law(
      Effect.gen(function* () {
        const { base, push, child, ready, bare } = yield* scene;
        const commits = [push("work/one", "one"), push("work/two", "two")] as const;
        yield* child("builds");
        const first = yield* child("queue");
        const ids = yield* Effect.scoped(
          Effect.gen(function* () {
            const hosts = yield* ready;
            const all = { lint: "Passed", tests: "Passed" };
            for (const commit of commits)
              expect(yield* checked(commit, commit).pipe(Effect.provideContext(hosts))).toEqual(
                all,
              );
            yield* first.kill({ killSignal: "SIGKILL" });
            return [
              yield* queued("work/one", commits[0]).pipe(Effect.provideContext(hosts)),
              yield* queued("work/two", commits[1]).pipe(Effect.provideContext(hosts)),
            ];
          }),
        );
        expect(bare("rev-parse", "main")).toBe(base);

        const dying = yield* child("queue", when);
        yield* Effect.exit(dying.exitCode);
        const moved = bare("rev-parse", "main");
        expect(moved !== base, "main moved").toBe(when === "after");

        yield* child("queue");
        const hosts = yield* ready;
        const { place } = Context.get(hosts, QueueHosts);
        const landed = yield* until(
          "the merge",
          Effect.forEach(ids, (id) => place(id)),
          (found) =>
            found.every((each) => Option.exists(each, ({ merged }) => Option.isSome(merged))),
        );
        const places = landed.map(Option.getOrThrow);
        expect(places.map(({ merged }) => Option.getOrThrow(merged))).toEqual(commits);
        const history = bare("rev-list", "--first-parent", "--parents", "main").split("\n");
        expect(history).toHaveLength(3);
        const [second, only] = history.map((line) => line.split(" "));
        expect(second!.slice(1)).toEqual([only![0], commits[1]]);
        expect(only!.slice(1)).toEqual([base, commits[0]]);
        if (when === "after") expect(only![0]).toBe(moved);
        expect(
          places.map(({ change }) => Schema.is(ChangeRequest.Merged)(change) && change.mergedAs),
          "each change says the commit that main holds",
        ).toEqual([only![0], second![0]]);
      }),
    ),
);

// Plant: give the project the local host's whole context.
it.live(
  "T2: what the project gets holds no way to write a check, set a rule, add a review or merge, whatever its type says",
  () =>
    law(
      Effect.gen(function* () {
        const { push, child, ready } = yield* scene;
        yield* child("builds");
        yield* child("queue");
        const hosts = yield* ready;
        const expected = [BuildHost.BuildHost, Builds, BranchHosts, ChangeHosts, QueueHosts];
        expect(
          [...hosts.mapUnsafe.keys()].filter((key) => key.startsWith("@kalfa/")).toSorted(),
        ).toEqual(expected.map(({ key }) => key).toSorted());
        for (const service of [
          CodeHost.PostCheckWriter,
          Local.RefRules,
          Local.Reviews,
          Local.Queue,
        ])
          expect(hosts.mapUnsafe.has(service.key)).toBe(false);
        const red = push("work/red", "red", true);
        expect(yield* checked(red, "red").pipe(Effect.provideContext(hosts))).toEqual({
          lint: "Passed",
          tests: "Failed",
        });
      }),
    ),
);

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "");
it.live(
  "F2 scenario: a changed file stops whatever starts on it before the hosts behind it have",
  () =>
    law(
      Effect.gen(function* () {
        const { child, ready, project, write } = yield* scene;
        const builds = yield* child("builds");
        const queue = yield* child("queue");
        yield* Effect.scoped(ready);
        write(
          FILE.replace('"--version"]', '"version"]').replace(
            "qualified = [12]",
            "qualified = [13]",
          ),
        );
        const said = () =>
          Effect.map(Effect.scoped(Effect.exit(project)), (exit) =>
            messageOf(Option.getOrUndefined(Exit.findErrorOption(exit))),
          );
        expect(yield* said()).toContain("Restart the build host.");
        yield* queue.kill();
        const early = yield* child("queue");
        const words = yield* Stream.mkString(Stream.decodeText(early.stderr));
        expect(words).toContain("Restart the build host.");
        expect(yield* early.exitCode).toBe(3);

        yield* builds.kill();
        yield* child("builds");
        yield* until("the new commands", said(), (text) => !text.includes("build host"));
        expect(yield* said()).toContain("Restart the queue process.");
        yield* child("queue");
        yield* until("the new rule", said(), (text) => text === "");
      }),
    ),
);

// Plant: take no lock.
it.live(
  "one queue process at a time: a second one stops and says so, and a killed one leaves nothing behind",
  () =>
    law(
      Effect.gen(function* () {
        const { base, child, ready, place } = yield* scene;
        yield* child("builds");
        const first = yield* child("queue");
        const hosts = yield* ready;
        const second = yield* child("queue");
        expect(yield* Stream.mkString(Stream.decodeText(second.stderr))).toContain(
          "Another queue process runs for this project.",
        );
        expect(yield* second.exitCode).toBe(3);
        expect(yield* first.isRunning).toBe(true);
        yield* first.kill({ killSignal: "SIGKILL" });
        const third = yield* child("queue");
        // It works, so it holds the queue.
        yield* checked(base, "third").pipe(Effect.provideContext(hosts));
        yield* third.kill({ killSignal: "SIGKILL" });

        writeFileSync(place.changes + ".queue", "no SQLite file".repeat(100));
        const fourth = yield* child("queue");
        const words = yield* Stream.mkString(Stream.decodeText(fourth.stderr));
        expect(words).toContain("The queue's lock file cannot be used: ");
        expect(yield* fourth.exitCode).toBe(3);
      }),
    ),
);

// Plants: open either file outside the retry.
it.live(
  "a file that another process holds while the queue process starts is said once and waited for",
  () =>
    law(
      Effect.gen(function* () {
        const { base, child, ready, place } = yield* scene;
        const hold = (path: string) => {
          const db = new DatabaseSync(path);
          db.exec("BEGIN EXCLUSIVE");
          return () => db.close();
        };
        const builds = yield* child("builds");
        const first = yield* child("queue");
        const hosts = yield* ready;
        yield* first.kill();
        yield* builds.kill();
        const freeChanges = hold(place.changes);
        const freeBuilds = hold(place.builds);
        const queue = yield* child("queue");
        let said = "";
        yield* Stream.runForEach(Stream.decodeText(queue.stdout), (text) =>
          Effect.sync(() => void (said += text)),
        ).pipe(Effect.forkScoped);
        const tries = Effect.sync(() => said.split("will try again").length - 1);
        yield* until("the first trouble", tries, (count) => count === 1);
        freeBuilds();
        yield* until("the second trouble", tries, (count) => count === 2);
        freeChanges();
        yield* child("builds");
        yield* checked(base, "late").pipe(Effect.provideContext(hosts));
        expect(yield* tries).toBe(2);
      }),
    ),
);
