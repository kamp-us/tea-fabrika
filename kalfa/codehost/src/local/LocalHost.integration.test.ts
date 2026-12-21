// L9, the local host with real Git and a real SQLite file in separate processes. Only real Git proves its lease across processes and only
// a real file proves the reopen, so no stand-in will do. It runs in CI's integration leg alone.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Path } from "@kalfa/git/Tree";
import { Effect, FileSystem, Option, Result, Schema } from "effect";
import { ChildProcess } from "effect/process";

import * as ChangeRequest from "../ChangeRequest.ts";
import * as ChangeRequests from "../ChangeRequests.ts";
import * as Check from "../Check.ts";
import * as CodeHost from "../CodeHost.ts";
import { AccountId, HostAccount } from "../HostAccount.ts";
import * as HostCommit from "../HostCommit.ts";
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
