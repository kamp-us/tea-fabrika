// L9, Q7 and Q9's killed merge, the local host with real Git and a real SQLite file in separate processes. Only real Git proves its lease across processes, only
// a real file proves the reopen and only a killed process proves what is on disk, so no stand-in will do. They run in CI's integration leg
// alone.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Path } from "@kalfa/git/Tree";
import { Effect, Exit, FileSystem, Option, Result, Schema } from "effect";
import { ChildProcess } from "effect/process";

import * as ChangeRequest from "../ChangeRequest.ts";
import * as ChangeRequests from "../ChangeRequests.ts";
import * as Check from "../Check.ts";
import * as CodeHost from "../CodeHost.ts";
import { AccountId, HostAccount } from "../HostAccount.ts";
import * as HostCommit from "../HostCommit.ts";
import { Read } from "../Read.ts";
import type * as RefRule from "../RefRule.ts";
import * as Review from "../Review.ts";
import { Write } from "../Write.ts";
import * as Local from "./index.ts";
import { Answer, hostAt, REPOSITORY, Seen, SOURCE } from "./process.test-support.ts";

const encoder = new TextEncoder();
const path = (value: string) => Schema.decodeUnknownSync(Path)(value);

// Plant: move the branch with no lease, so both processes win; skip the patch set ref and keep the set in SQLite alone, so the reopened
// host disagrees with `git for-each-ref`.
it.live(
  "L9 scenario: with real Git and SQLite in separate processes, of two writers from one parent exactly one wins and the other is told the winner's commit, a reopened host's patch sets, reviews and checks are what Git says, an outside update-ref becomes the next patch set, and a settings file added where none is is a new 100644 file while a folder, a link or a submodule at the path changes nothing",
  () =>
    Effect.gen(function* () {
      const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const bare = `${root}/repo.git`;
      const env = {
        ...process.env,
        GIT_AUTHOR_NAME: "person",
        GIT_AUTHOR_EMAIL: "person@local.invalid",
        GIT_COMMITTER_NAME: "person",
        GIT_COMMITTER_EMAIL: "person@local.invalid",
      };
      const git = (args: ReadonlyArray<string>, input?: string) =>
        execFileSync("git", ["--git-dir", bare, ...args], {
          encoding: "utf8",
          env,
          ...(input === undefined ? {} : { input }),
        }).trim();
      execFileSync("git", ["init", "--quiet", "--bare", bare]);

      // The base: a README, a folder at `config/settings.toml`, a link at `config/link.toml` and a submodule at `config/module.toml`.
      const blob = (text: string) => git(["hash-object", "-w", "--stdin"], text);
      const inner = git(["mktree"], `100644 blob ${blob("a = 1\n")}\tmain.toml\n`);
      const config = git(
        ["mktree", "--missing"],
        [
          `100644 blob ${blob("[x]\n")}\tplain.toml`,
          `120000 blob ${blob("settings.toml/main.toml")}\tlink.toml`,
          `160000 commit ${"1".repeat(40)}\tmodule.toml`,
          `040000 tree ${inner}\tsettings.toml`,
        ].join("\n") + "\n",
      );
      const tree = git(
        ["mktree"],
        `100644 blob ${blob("readme\n")}\tREADME.md\n040000 tree ${config}\tconfig\n`,
      );
      const base = git(["commit-tree", tree, "-m", "base"]);
      git(["update-ref", "refs/heads/main", base]);

      const commit = (ask: HostCommit.HostCommit) =>
        Effect.result(CodeHost.CommitWriter.use((writer) => writer.write(Write.commit(ask))));
      const on = (parent: string, changes: HostCommit.HostCommit["changes"]) =>
        new HostCommit.HostCommit({
          repository: REPOSITORY,
          on: new HostCommit.OnBranch({ branch: SOURCE, parent: CommitId.make(parent) }),
          changes,
          message: "change\n",
        });

      // This process makes the first commit and opens the change: patch set 1.
      const first = yield* Effect.gen(function* () {
        const made = Result.getOrThrow(
          yield* commit(
            new HostCommit.HostCommit({
              repository: REPOSITORY,
              on: new HostCommit.NewBranch({ branch: SOURCE, parent: CommitId.make(base) }),
              changes: new Map([[path("notes.md"), encoder.encode("one\n")]]),
              message: "one\n",
            }),
          ),
        );
        const opened = yield* ChangeRequests.open(
          REPOSITORY,
          new ChangeRequest.OpenAsk({
            source: { repository: REPOSITORY, name: SOURCE },
            target: Schema.decodeUnknownSync(Ref.BranchName)("main"),
            title: "Help",
            description: "",
            draft: false,
          }),
        );
        expect(opened.newest).toBe(made);

        return { made, id: opened.id };
      }).pipe(Effect.provide(hostAt(root)));

      // Two writers in two processes, from one parent, let go at once.
      const start = (args: ReadonlyArray<string>) =>
        ChildProcess.make(
          process.execPath,
          [`${import.meta.dirname}/process.test-support.ts`, ...args],
          {
            stdin: "ignore",
            stdout: "ignore",
            stderr: "inherit",
          },
        );
      const writers = [
        yield* start(["write", root, first.made, "1"]),
        yield* start(["write", root, first.made, "2"]),
      ];

      while (!existsSync(`${root}/ready-1`) || !existsSync(`${root}/ready-2`)) {
        yield* Effect.sleep("20 millis");
      }

      writeFileSync(`${root}/go`, "");

      for (const writer of writers) {
        expect(yield* writer.exitCode).toBe(0);
      }

      const answers = ["1", "2"].map((n) =>
        Schema.decodeUnknownSync(Schema.fromJsonString(Answer))(
          readFileSync(`${root}/answer-${n}`, "utf8"),
        ),
      );
      const won = answers.filter((each) => each.tag === "commit");
      expect(won.length, "exactly one writer wins").toBe(1);
      const winner = won[0]?.commit ?? "";
      expect(
        answers.filter((each) => each.tag !== "commit"),
        "the other is told the winner's commit",
      ).toEqual([{ tag: "RefMoved", at: winner }]);
      expect(git(["rev-parse", `refs/heads/${SOURCE}`])).toBe(winner);

      // A person moves the branch with plain Git.
      const person = git(["commit-tree", `${winner}^{tree}`, "-p", winner, "-m", "person"]);
      git(["update-ref", `refs/heads/${SOURCE}`, person, winner]);

      // A review at patch set 1 and checks on two commits, through this process's host.
      yield* Effect.gen(function* () {
        yield* Local.Reviews.use((reviews) =>
          reviews.add(
            first.id,
            new Review.Approve({
              reviewer: new HostAccount({ id: AccountId.make(2), name: "ada" }),
              commit: CommitId.make(first.made),
            }),
          ),
        );
        yield* Check.postCheck(REPOSITORY, CommitId.make(first.made), {
          name: Check.CheckName.make("ci"),
          state: "Passed",
        });
        yield* Check.postCheck(REPOSITORY, CommitId.make(winner), {
          name: Check.CheckName.make("ci"),
          state: "Failed",
        });
      }).pipe(Effect.provide(hostAt(root)));

      // A new process opens the same files and reads.
      expect(yield* (yield* start(["read", root, String(first.id.number)])).exitCode).toBe(0);
      const seen = Schema.decodeUnknownSync(Schema.fromJsonString(Seen))(
        readFileSync(`${root}/seen.json`, "utf8"),
      );
      const refs = git([
        "for-each-ref",
        "--format=%(refname) %(objectname)",
        `refs/changes/${first.id.number}/`,
      ])
        .split("\n")
        .map((line) => line.split(" "));
      expect(
        seen.sets.map((set) => [`refs/changes/${first.id.number}/${set.number}`, set.commit]),
        "the patch sets are the refs Git holds",
      ).toEqual(refs);
      expect(
        seen.sets.map((set) => set.commit),
        "set 1, the winner's, then the person's",
      ).toEqual([first.made, winner, person]);
      expect(seen.newest).toBe(person);
      expect(
        git(["show", "-s", "--format=%P", seen.sets[1]?.commit ?? ""]),
        "the winner is on set 1",
      ).toBe(first.made);
      expect(seen.reviews).toEqual([{ tag: "Approve", commit: first.made }]);
      expect(seen.checks).toEqual([
        { commit: first.made, names: ["ci Passed"] },
        { commit: winner, names: ["ci Failed"] },
        { commit: person, names: [] },
      ]);

      // The settings path: a file added where none is, then a folder, a link and a submodule where a file is expected.
      const refsNow = () => git(["for-each-ref", "--format=%(refname) %(objectname)"]);
      const rowsNow = () => {
        const db = new DatabaseSync(`${root}/host.sqlite`, { readOnly: true });

        try {
          return ["changes", "reviews", "checks"].map((table) =>
            db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
          );
        } finally {
          db.close();
        }
      };
      yield* Effect.gen(function* () {
        const before = { refs: refsNow(), rows: rowsNow() };

        for (const [at, holds] of [
          ["config/settings.toml", "folder"],
          ["config/link.toml", "link"],
          ["config/module.toml", "submodule"],
        ] as const) {
          const answer = yield* commit(on(person, new Map([[path(at), encoder.encode("[x]\n")]])));
          expect(
            Result.isFailure(answer) && answer.failure._tag === "NotAFile"
              ? { path: answer.failure.path, holds: answer.failure.holds }
              : "another answer",
            at,
          ).toEqual({ path: at, holds });
          expect(
            { refs: refsNow(), rows: rowsNow() },
            `${at}: nothing moved and no row changed`,
          ).toEqual(before);
        }

        const added = Result.getOrThrow(
          yield* commit(
            on(person, new Map([[path(".kalfa/kalfa.toml"), encoder.encode("[kalfa]\n")]])),
          ),
        );
        expect(
          git(["ls-tree", added, ".kalfa/kalfa.toml"]).split(/\s/)[0],
          "a new file is 100644",
        ).toBe("100644");
        expect(git(["rev-parse", `refs/changes/${first.id.number}/4`]), "the next patch set").toBe(
          added,
        );
        expect(
          Option.map(
            yield* Local.PatchSets.use((sets) => sets.read(first.id)),
            (sets) => sets.length,
          ),
        ).toEqual(Option.some(4));
      }).pipe(Effect.provide(hostAt(root)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

/** A change to CI on real files, approved by a listed person and waiting in the queue. */
const queuedChange = Effect.gen(function* () {
  const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const bare = `${root}/repo.git`;
  const git = (...args: ReadonlyArray<string>) =>
    execFileSync("git", ["--git-dir", bare, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "person",
        GIT_AUTHOR_EMAIL: "person@local.invalid",
        GIT_COMMITTER_NAME: "person",
        GIT_COMMITTER_EMAIL: "person@local.invalid",
      },
    }).trim();
  execFileSync("git", ["init", "--quiet", "--bare", bare]);
  const tree = execFileSync("git", ["--git-dir", bare, "mktree"], {
    encoding: "utf8",
    input: "",
  }).trim();
  const base = git("commit-tree", tree, "-m", "base");
  git("update-ref", "refs/heads/main", base);

  const main = Schema.decodeUnknownSync(Ref.BranchName)("main");
  const ada = new HostAccount({ id: AccountId.make(2), name: "ada", kind: "person" });
  const rule: RefRule.RefRule = {
    checks: [Check.CheckName.make("ci")],
    needs: [{ paths: [".github/**"], approvals: 1, from: [ada.id], person: true }],
  };

  const { id, c1 } = yield* Effect.gen(function* () {
    const c1 = yield* CodeHost.CommitWriter.use((writer) =>
      writer.write(
        Write.commit(
          new HostCommit.HostCommit({
            repository: REPOSITORY,
            on: new HostCommit.NewBranch({ branch: SOURCE, parent: CommitId.make(base) }),
            changes: new Map([
              [path(".github/workflows/check.yaml"), encoder.encode("on: push\n")],
            ]),
            message: "one\n",
          }),
        ),
      ),
    );
    const { id } = yield* ChangeRequests.open(
      REPOSITORY,
      new ChangeRequest.OpenAsk({
        source: { repository: REPOSITORY, name: SOURCE },
        target: main,
        title: "Help",
        description: "",
        draft: false,
      }),
    );
    yield* Local.RefRules.use((rules) => rules.set(REPOSITORY, main, rule));
    yield* Check.postCheck(REPOSITORY, c1, {
      name: Check.CheckName.make("ci"),
      state: "Passed",
    });
    yield* Local.Reviews.use((reviews) =>
      reviews.add(id, new Review.Approve({ reviewer: ada, commit: c1 })),
    );
    yield* CodeHost.QueueWriter.use((writer) =>
      writer.write(
        Write.queue({
          request: "ask-1",
          change: id,
          expected: c1,
          terms: { rule, ci: [".github/**"] },
        }),
      ),
    );

    return { id, c1 };
  }).pipe(Effect.provide(hostAt(root)));

  /** Runs one merge in a process of its own, killed just before the target branch moves or once it has. */
  const killed = (when: "before" | "after") =>
    Effect.gen(function* () {
      const merging = yield* ChildProcess.make(
        process.execPath,
        [`${import.meta.dirname}/process.test-support.ts`, "merge", root, when],
        { stdin: "ignore", stdout: "ignore", stderr: "inherit" },
      );
      const ended = yield* Effect.exit(merging.exitCode);
      expect(Exit.isSuccess(ended) && ended.value === 0, "the merge was killed").toBe(false);
    });
  const read = CodeHost.CodeHost.use((host) => host.get(Read.changeRequest(id)));
  const mergeOnce = Local.Queue.use((queue) => queue.merge(REPOSITORY));

  return { root, git, base, ada, id, c1, killed, read, mergeOnce };
});

// Q7. Plant: save m1 only after the move.
it.live(
  "Q7 scenario: a host killed between moving the target and saving the merge leaves an open change; the next merge finishes it with the same m1 and adds no second commit, though its review is dismissed by then",
  () =>
    Effect.gen(function* () {
      const { root, git, base, ada, id, c1, killed, read, mergeOnce } = yield* queuedChange;
      yield* killed("after");
      const m1 = git("rev-parse", "refs/heads/main");
      expect(git("show", "-s", "--format=%P", m1), "it had moved the target").toBe(`${base} ${c1}`);

      yield* Effect.gen(function* () {
        expect(Option.getOrThrow(yield* read)._tag, "and saved no merge").toBe("Open");
        yield* Local.Reviews.use((reviews) => reviews.dismiss(id, ada.id));
        const merged = Option.getOrThrow(yield* mergeOnce);
        expect(merged.mergedAs, "the same m1").toBe(m1);
        expect(Option.getOrThrow(yield* read)).toEqual(merged);
        expect(yield* mergeOnce, "once").toEqual(Option.none());
      }).pipe(Effect.provide(hostAt(root)));
      expect(git("rev-parse", "refs/heads/main"), "no second commit").toBe(m1);
      expect(git("rev-list", "--count", `${base}..refs/heads/main`), "c1 and m1").toBe("2");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Q9. Plant: take an entry that has its commit on record as judged for good.
it.live(
  "Q9 scenario: a host killed after its merge commit is on record and before the target moves has merged nothing; with the review dismissed the next merge judges again and moves nothing, and approved again it merges once",
  () =>
    Effect.gen(function* () {
      const { root, git, base, ada, id, c1, killed, read, mergeOnce } = yield* queuedChange;
      yield* killed("before");
      expect(git("rev-parse", "refs/heads/main"), "the target did not move").toBe(base);
      const db = new DatabaseSync(`${root}/host.sqlite`, { readOnly: true });
      const row = String(db.prepare("SELECT row FROM queue_entries").get()?.["row"]);
      db.close();
      expect(JSON.parse(row), "its commit is on record").toMatchObject({
        _tag: "Merging",
        onto: base,
      });

      yield* Effect.gen(function* () {
        const reviews = yield* Local.Reviews;
        yield* reviews.dismiss(id, ada.id);
        expect(yield* mergeOnce, "judged again").toEqual(Option.none());
        expect(git("rev-parse", "refs/heads/main"), "nothing moves").toBe(base);
        expect(Option.getOrThrow(yield* read)._tag).toBe("Open");
        yield* reviews.add(id, new Review.Approve({ reviewer: ada, commit: c1 }));
        const merged = Option.getOrThrow(yield* mergeOnce);
        expect(git("rev-parse", "refs/heads/main"), "approved again").toBe(merged.mergedAs);
        expect(yield* mergeOnce, "once").toEqual(Option.none());
      }).pipe(Effect.provide(hostAt(root)));
      expect(git("rev-list", "--count", `${base}..refs/heads/main`), "c1 and m1").toBe("2");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
