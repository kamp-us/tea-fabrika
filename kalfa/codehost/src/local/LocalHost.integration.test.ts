// L9, Q7, Q9's killed merge, Q10 to Q14 and R5, the local host with real Git and a real SQLite file in separate processes. Only real Git proves
// its lease across processes and follows a rename in a merge, only a real file proves the reopen and only a killed process proves what is on
// disk, so no stand-in will do. They run in CI's integration leg alone.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import { bot as hostBot, newRequest } from "./LocalHost.test-support.ts";
import {
  Adding,
  Answer,
  hostAt,
  type Kill,
  REPOSITORY,
  Seen,
  SOURCE,
} from "./process.test-support.ts";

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
            newRequest(),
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

/** Runs one merge in a process of its own, killed just before the target branch moves or once it has. */
const killedMerge = Effect.fnUntraced(function* (root: string, when: "before" | "after") {
  const merging = yield* ChildProcess.make(
    process.execPath,
    [`${import.meta.dirname}/process.test-support.ts`, "merge", root, when],
    { stdin: "ignore", stdout: "ignore", stderr: "inherit" },
  );
  const ended = yield* Effect.exit(merging.exitCode);
  expect(Exit.isSuccess(ended) && ended.value === 0, "the merge was killed").toBe(false);
});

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
      reviews.add(id, new Review.Approve({ reviewer: ada, commit: c1 }), newRequest()),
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

  const killed = (when: "before" | "after") => killedMerge(root, when);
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
        yield* reviews.add(id, new Review.Approve({ reviewer: ada, commit: c1 }), newRequest());
        const merged = Option.getOrThrow(yield* mergeOnce);
        expect(git("rev-parse", "refs/heads/main"), "approved again").toBe(merged.mergedAs);
        expect(yield* mergeOnce, "once").toEqual(Option.none());
      }).pipe(Effect.provide(hostAt(root)));
      expect(git("rev-list", "--count", `${base}..refs/heads/main`), "c1 and m1").toBe("2");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// QW1. Plant: take an entry on its way out at once.
it.live(
  "QW1 scenario: a withdrawal after the queue process was killed as it moves the target stays pending, and is settled by what its Git move then does: it lands and the change is merged as it, or the target has moved on, Git refuses it and the entry is out",
  () =>
    Effect.gen(function* () {
      for (const lands of [true, false]) {
        const { root, git, base, id, c1, killed, read, mergeOnce } = yield* queuedChange;
        yield* killed("before");
        const db = new DatabaseSync(`${root}/host.sqlite`, { readOnly: true });
        const as = CommitId.make(
          String(db.prepare("SELECT row ->> '$.as' AS made FROM queue_entries").get()?.["made"]),
        );
        db.close();
        const withdraw = CodeHost.WithdrawWriter.use((writer) =>
          writer.write(
            Write.withdraw({ request: "out-1", change: id, commit: c1, entry: "ask-1" }),
          ),
        );
        /** The move the killed process had started, by Git itself. */
        const late = () => git("update-ref", "refs/heads/main", as, base);
        yield* Effect.gen(function* () {
          expect(yield* withdraw, "nobody knows yet").toEqual({ _tag: "Pending" });

          if (lands) {
            late();
            expect(yield* withdraw, "too late").toEqual({ _tag: "Merged", as });
            expect(Option.getOrThrow(yield* mergeOnce).mergedAs).toBe(as);
          } else {
            const pushed = git("commit-tree", `${base}^{tree}`, "-p", base, "-m", "pushed");
            git("update-ref", "refs/heads/main", pushed);
            expect(yield* mergeOnce, "settled").toEqual(Option.none());
            const out = { _tag: "Out", account: Option.some(hostBot) };
            expect(yield* withdraw).toEqual(out);
            expect(late, "Git refuses the move").toThrow();
            expect(yield* mergeOnce).toEqual(Option.none());
            expect(yield* withdraw).toEqual(out);
            expect(git("rev-parse", "refs/heads/main"), "nothing merged").toBe(pushed);
          }

          expect(Option.getOrThrow(yield* read)._tag).toBe(lands ? "Merged" : "Open");
        }).pipe(Effect.provide(hostAt(root)));
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// ---------------------------------------------------------------------------------------------------------
// What a merge changes: real Git follows a rename, and the memory adapter does not
// ---------------------------------------------------------------------------------------------------------

type Mode = "100644" | "100755" | "120000";
/** Every file of a commit: its mode, and its text or a link's target. */
type Files = Readonly<Record<string, readonly [mode: Mode, text: string]>>;

const job = (last: string) =>
  ["on: push", "jobs:", "  a:", "    runs-on: x", "    steps:", "      - run: one", last, ""].join(
    "\n",
  );
const OLD = ["100644", job("      - run: two")] as const;
const EDITED = ["100644", job("      - run: changed")] as const;
const RUNNABLE = ["100755", OLD[1]] as const;
const LINK = ["120000", "elsewhere.yaml"] as const;
const DRAFT = "drafts/x.yaml";
const CI_FILE = ".github/workflows/x.yaml";
const OTHER = ["100644", "a file of its own\n"] as const;
const OTHER_BRANCH = Schema.decodeUnknownSync(Ref.BranchName)("other");

const bot = new HostAccount({ id: AccountId.make(3), name: "robot", kind: "bot" });
const person = new HostAccount({ id: AccountId.make(2), name: "ada", kind: "person" });
const byPath: RefRule.RefRule = {
  checks: [],
  needs: [
    { paths: [".github/**"], approvals: 1, from: [person.id], person: true },
    { paths: ["**"], approvals: 1, from: "any", person: false },
  ],
};
const NEEDS_PERSON = {
  _tag: "NotReady",
  missing: [{ _tag: "review", paths: [".github/**"], person: true }],
};

/** A change open on real files with a bot's yes: `from` is what the target held then, `to` what the change makes of it. */
const openChange = Effect.fnUntraced(function* (from: Files, to: Files) {
  const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const run = (args: ReadonlyArray<string>, input = "") =>
    execFileSync("git", ["--git-dir", `${root}/repo.git`, ...args], {
      encoding: "utf8",
      input,
      env: {
        ...process.env,
        GIT_INDEX_FILE: `${root}/index`,
        GIT_AUTHOR_NAME: "person",
        GIT_AUTHOR_EMAIL: "person@local.invalid",
        GIT_COMMITTER_NAME: "person",
        GIT_COMMITTER_EMAIL: "person@local.invalid",
      },
    }).trim();
  const git = (...args: ReadonlyArray<string>) => run(args);
  /** Writes a commit of exactly these files and points a branch at it, as a push with plain Git does. */
  const push = (branch: string, files: Files, ...parents: ReadonlyArray<string>) => {
    git("read-tree", "--empty");
    run(
      ["update-index", "--index-info"],
      Object.entries(files)
        .map(([name, [mode, text]]) => {
          const blob = run(["hash-object", "-w", "--stdin"], text);

          return `${mode} ${blob}\t${name}\n`;
        })
        .join(""),
    );
    const made = git(
      "commit-tree",
      git("write-tree"),
      ...parents.flatMap((each) => ["-p", each]),
      "-m",
      // Two branches with one set of files are two commits.
      branch,
    );
    git("update-ref", `refs/heads/${branch}`, made);

    return CommitId.make(made);
  };
  /** Takes an object away, or leaves its file empty as a power cut can. */
  const lose = (object: string, how: "gone" | "emptied") => {
    const file = `${root}/repo.git/objects/${object.slice(0, 2)}/${object.slice(2)}`;
    rmSync(file);

    if (how === "emptied") {
      writeFileSync(file, "");
    }
  };
  execFileSync("git", ["init", "--quiet", "--bare", `${root}/repo.git`]);
  const main = Schema.decodeUnknownSync(Ref.BranchName)("main");
  const base = push(main, from);
  const targetAt = () => git("rev-parse", `refs/heads/${main}`);
  /** Opens a change of these files on `base`, and asks for it. */
  const open = Effect.fnUntraced(function* (branch: Ref.BranchName, files: Files) {
    const commit = push(branch, files, base);
    const { id } = yield* ChangeRequests.open(
      REPOSITORY,
      new ChangeRequest.OpenAsk({
        source: { repository: REPOSITORY, name: branch },
        target: main,
        title: "Help",
        description: "",
        draft: false,
      }),
    );
    const approve = (reviewer: HostAccount) =>
      Local.Reviews.use((reviews) =>
        reviews.add(id, new Review.Approve({ reviewer, commit }), newRequest()),
      );
    const queue = Effect.result(
      CodeHost.QueueWriter.use((writer) =>
        writer.write(
          Write.queue({
            request: branch,
            change: id,
            expected: commit,
            terms: { rule: byPath, ci: [".github/**"] },
          }),
        ),
      ),
    ).pipe(
      Effect.map(
        Result.match({
          onSuccess: () => "queued" as const,
          onFailure: (failure) =>
            failure._tag === "NotReady"
              ? { _tag: failure._tag, missing: failure.missing }
              : failure._tag,
        }),
      ),
    );

    return {
      id,
      commit,
      approve,
      queue,
      entry: Local.Queue.use((waiting) => waiting.read(id)),
    };
  });
  const on = Effect.provide(hostAt(root));
  const one = yield* Effect.gen(function* () {
    yield* Local.RefRules.use((rules) => rules.set(REPOSITORY, main, byPath));
    const opened = yield* open(SOURCE, to);
    yield* opened.approve(bot);

    return opened;
  }).pipe(on);
  const mergeOnce = Local.Queue.use((queue) => queue.merge(REPOSITORY));
  /** Merges once and says that `commit` landed on the target as it was, as one merge commit. */
  const landsOnce = Effect.fnUntraced(function* (commit: string, label: string) {
    const at = targetAt();
    const merged = Option.getOrThrow(yield* mergeOnce);
    expect(targetAt(), `${label}: merged`).toBe(merged.mergedAs);
    expect(git("show", "-s", "--format=%P", merged.mergedAs), label).toBe(`${at} ${commit}`);

    return merged;
  });

  return { ...one, root, git, push, lose, base, targetAt, open, mergeOnce, landsOnce };
});

/** The target's moves that carry a change of a draft into CI, and the changes that follow them there. */
const INTO_CI = [
  { name: "a file moved, then edited", moved: { [CI_FILE]: OLD, "kept.md": OTHER }, to: EDITED },
  {
    name: "a file moved, then its mode changed",
    moved: { [CI_FILE]: OLD, "kept.md": OTHER },
    to: RUNNABLE,
  },
  {
    name: "a folder moved, then a file in it edited",
    moved: { [CI_FILE]: OLD, ".github/workflows/y.yaml": OTHER, "kept.md": OTHER },
    to: EDITED,
    beside: { "drafts/y.yaml": OTHER },
  },
] as const satisfies ReadonlyArray<{
  readonly name: string;
  readonly moved: Files;
  readonly to: Files[string];
  readonly beside?: Files;
}>;

const intoCi = (each: (typeof INTO_CI)[number]) => {
  const beside: Files = { "kept.md": OTHER, ...("beside" in each ? each.beside : {}) };

  return openChange({ ...beside, [DRAFT]: OLD }, { ...beside, [DRAFT]: each.to });
};

// Q10. Plant: judge the change's own paths alone.
it.live(
  "Q10 scenario: a change whose merge lands in a CI file, because the target moved the file there, waits for a listed person and is not queued on a bot's yes; with the person's yes it is queued and merges",
  () =>
    Effect.forEach(
      INTO_CI,
      (each) =>
        Effect.gen(function* () {
          const at = yield* intoCi(each);
          at.push("main", each.moved, at.base);
          yield* Effect.gen(function* () {
            expect(yield* at.queue, `${each.name}: a bot's yes`).toEqual(NEEDS_PERSON);
            expect(yield* at.entry, `${each.name}: no entry`).toEqual(Option.none());
            yield* at.approve(person);
            expect(yield* at.queue, `${each.name}: a person's yes`).toBe("queued");
            const merged = yield* at.landsOnce(at.commit, each.name);
            expect(
              at.git("ls-tree", merged.mergedAs, CI_FILE).split(" ")[0],
              `${each.name}: it did land in CI`,
            ).toBe(each.to[0]);
            expect(at.git("cat-file", "blob", `${merged.mergedAs}:${CI_FILE}`)).toBe(
              each.to[1].trim(),
            );
          }).pipe(Effect.provide(hostAt(at.root)));
        }),
      { discard: true },
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);

// Q11. Plant: judge the merge by the change's own paths, as the ask read them; then move the target from wherever it is now.
it.live(
  "Q11 scenario: when the target moves the file into CI after the entry, before the merge or between its judgment and its move, nothing merges and the entry stays; a listed person's yes, and it merges once",
  () =>
    Effect.forEach(
      INTO_CI.flatMap((each) => [
        { each, late: false },
        { each, late: true },
      ]),
      ({ each, late }) =>
        Effect.gen(function* () {
          const label = `${each.name}, ${late ? "as the target moves" : "before the merge"}`;
          const at = yield* intoCi(each);
          expect(yield* at.queue.pipe(Effect.provide(hostAt(at.root))), label).toBe("queued");
          let moved: string | undefined;
          const move = Effect.sync(() => {
            moved ??= at.push("main", each.moved, at.base);
          });

          if (!late) {
            yield* move;
          }

          const none = yield* at.mergeOnce.pipe(
            Effect.provide(
              hostAt(at.root, (git) => ({
                ...git,
                moveRef: (asked) =>
                  asked.ref === "refs/heads/main"
                    ? Effect.andThen(move, git.moveRef(asked))
                    : git.moveRef(asked),
              })),
            ),
          );
          expect(none, `${label}: no merge`).toEqual(Option.none());
          expect(at.targetAt(), `${label}: the target keeps its move`).toBe(moved);

          yield* Effect.gen(function* () {
            expect(yield* at.mergeOnce, `${label}: nor at the next look`).toEqual(Option.none());
            expect(at.targetAt(), label).toBe(moved);
            expect(Option.isSome(yield* at.entry), `${label}: the entry stays`).toBe(true);
            yield* at.approve(person);
            yield* at.landsOnce(at.commit, label);
            expect(yield* at.mergeOnce, `${label}: once`).toEqual(Option.none());
          }).pipe(Effect.provide(hostAt(at.root)));
        }),
      { discard: true },
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);

// Q12. Plant: read a conflict as no landing paths.
it.live(
  "Q12 scenario: a change that conflicts with the target is told so with what its own paths lack, and is not queued; when the target takes its move back the same ask is queued",
  () => {
    const kept = { "kept.md": OTHER } as const;
    const folder = { ...kept, [DRAFT]: OLD, "drafts/y.yaml": OTHER } as const;
    const file = { ...kept, [DRAFT]: OLD } as const;
    const fileMoved = { ...kept, [CI_FILE]: OLD } as const;
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly from: Files;
      readonly to: Files;
      readonly target: Files;
    }> = [
      {
        name: "the folder moved, a file added to it",
        from: folder,
        to: { ...folder, "drafts/new.yaml": ["100644", "new\n"] },
        target: { ...kept, [CI_FILE]: OLD, ".github/workflows/y.yaml": OTHER },
      },
      { name: "the file moved, deleted", from: file, to: kept, target: fileMoved },
      {
        name: "the file moved, made a link",
        from: file,
        to: { ...kept, [DRAFT]: LINK },
        target: fileMoved,
      },
      {
        name: "the file moved, renamed elsewhere",
        from: file,
        to: { ...kept, "docs/x.yaml": OLD },
        target: fileMoved,
      },
      {
        name: "the folder made a link, a file in it edited",
        from: folder,
        to: { ...folder, [DRAFT]: EDITED },
        target: { ...kept, drafts: LINK },
      },
    ];

    return Effect.forEach(
      cases,
      ({ name, from, to, target }) =>
        Effect.gen(function* () {
          const at = yield* openChange(from, to);
          const moved = at.push("main", target, at.base);
          yield* Effect.gen(function* () {
            expect(yield* at.queue, name).toEqual({
              _tag: "NotReady",
              missing: [{ _tag: "merge" }],
            });
            yield* Local.Reviews.use((reviews) => reviews.dismiss(at.id, bot.id));
            expect(yield* at.queue, `${name}, and no yes`).toEqual({
              _tag: "NotReady",
              missing: [{ _tag: "merge" }, { _tag: "review", paths: ["**"], person: false }],
            });
            expect(yield* at.entry, `${name}: no entry`).toEqual(Option.none());
            yield* at.approve(bot);
            at.push("main", from, moved);
            expect(yield* at.queue, `${name}, taken back`).toBe("queued");
          }).pipe(Effect.provide(hostAt(at.root)));
        }),
      { discard: true },
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
  },
  60_000,
);

// Q13. Plant: judge the landing paths alone.
it.live(
  "Q13 scenario: a change to a CI file still needs the person when the target moved that file out of CI or made the same edit, so its merge changes no CI file",
  () =>
    Effect.forEach(
      [
        ["moved out", { "docs/x.yaml": OLD, "kept.md": OTHER }],
        ["edited the same way", { [CI_FILE]: EDITED, "kept.md": OTHER }],
      ] as const,
      ([name, target]) =>
        Effect.gen(function* () {
          const at = yield* openChange(
            { [CI_FILE]: OLD, "kept.md": OTHER },
            { [CI_FILE]: EDITED, "kept.md": OTHER },
          );
          const moved = at.push("main", target, at.base);
          yield* Effect.gen(function* () {
            expect(yield* at.queue, `${name}: a bot's yes`).toEqual(NEEDS_PERSON);
            yield* at.approve(person);
            expect(yield* at.queue, `${name}: a person's yes`).toBe("queued");
            const merged = yield* at.landsOnce(at.commit, name);
            expect(
              at.git("diff", "--name-only", moved, merged.mergedAs, "--", ".github"),
              `${name}: no CI file changes`,
            ).toBe("");
          }).pipe(Effect.provide(hostAt(at.root)));
        }),
      { discard: true },
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);

/** The state and the merge commit of the oldest entry on record. */
const savedIn = (root: string) => {
  const db = new DatabaseSync(`${root}/host.sqlite`, { readOnly: true });

  try {
    return Schema.decodeUnknownSync(
      Schema.fromJsonString(Schema.Struct({ _tag: Schema.String, as: Schema.String })),
    )(db.prepare("SELECT row FROM queue_entries ORDER BY position").get()?.["row"]);
  } finally {
    db.close();
  }
};

// Q14, the target moved. Plant: use the saved commit whatever target it was built on.
it.live(
  "Q14 scenario: when the target moves the file into CI after a merge was killed with its commit on record, the next merge moves nothing; a listed person's yes, and it merges once on the target as it is then",
  () =>
    Effect.gen(function* () {
      const [each] = INTO_CI;
      const at = yield* intoCi(each);
      expect(yield* at.queue.pipe(Effect.provide(hostAt(at.root)))).toBe("queued");
      yield* killedMerge(at.root, "before");
      expect(savedIn(at.root)._tag, "its commit is on record").toBe("Merging");
      const moved = at.push("main", each.moved, at.base);
      yield* Effect.gen(function* () {
        expect(yield* at.mergeOnce, "a bot's yes").toEqual(Option.none());
        expect(at.targetAt(), "nothing moves").toBe(moved);
        yield* at.approve(person);
        yield* at.landsOnce(at.commit, "a person's yes");
        expect(yield* at.mergeOnce, "once").toEqual(Option.none());
      }).pipe(Effect.provide(hostAt(at.root)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Q14, the saved commit lost: no ref holds it until the target moves. Plant: read a lost saved commit as an unreadable host; then use it
// again on the same target, so its paths cannot be read; then stop at the first entry Git cannot read.
it.live(
  "Q14 scenario: a merge commit that is on record and lost, by a cleanup or a power cut, has not landed: its change is judged again and merges once as a new commit, and an independent change behind it merges too, as it does behind one whose own commit is lost; a lost target commit is no answer, whatever else is lost",
  () =>
    Effect.gen(function* () {
      const from = { [DRAFT]: OLD } as const;

      for (const { name, prune, emptied, dismissed, order } of [
        { name: "pruned", prune: true, emptied: [], dismissed: false, order: ["one", "two"] },
        { name: "pruned, its yes gone", prune: true, emptied: [], dismissed: true, order: ["two"] },
        {
          name: "emptied",
          prune: false,
          emptied: ["commit"],
          dismissed: false,
          order: ["one", "two"],
        },
        // Git finds the empty file and crashes on it, so the change waits for a target that gives its merge another tree.
        {
          name: "emptied with its tree",
          prune: false,
          emptied: ["commit", "tree"],
          dismissed: false,
          order: ["two", "one"],
        },
      ] as const) {
        const at = yield* openChange(from, { [DRAFT]: EDITED });
        // The target is ahead of the change, so the merge has a tree of its own.
        at.push("main", { ...from, "ahead.md": OTHER }, at.base);
        yield* at.queue.pipe(Effect.provide(hostAt(at.root)));
        // Another second, so that the merge does not make the very commit the ask tried.
        yield* Effect.sleep("1 second");
        yield* killedMerge(at.root, "before");
        const lost = savedIn(at.root).as;
        const objects = emptied.map((kind) => at.git("rev-parse", `${lost}^{${kind}}`));

        if (prune) {
          at.git("prune", "--expire=now");
        }

        for (const object of objects) {
          at.lose(object, "emptied");
        }

        expect(() => at.git("cat-file", "commit", lost), `${name}: it is lost`).toThrow();
        yield* Effect.sleep("1 second");
        yield* Effect.gen(function* () {
          const two = yield* at.open(OTHER_BRANCH, {
            ...from,
            "two.md": OTHER,
          });
          yield* two.approve(bot);
          expect(yield* two.queue, name).toBe("queued");

          if (dismissed) {
            yield* Local.Reviews.use((reviews) => reviews.dismiss(at.id, bot.id));
          }

          for (const which of order) {
            const { id, commit } = which === "one" ? at : two;
            const merged = yield* at.landsOnce(commit, `${name}: ${which}`);
            expect(merged.id, `${name}: ${which} merges`).toEqual(id);

            if (which === "one") {
              expect(merged.mergedAs, `${name}: a new commit`).not.toBe(lost);
              expect(savedIn(at.root), `${name}: the entry holds the new commit`).toEqual({
                _tag: "Merged",
                as: merged.mergedAs,
              });
            }
          }

          expect(yield* at.mergeOnce, `${name}: nothing more merges`).toEqual(Option.none());
          expect(savedIn(at.root).as === lost, `${name}: a change held back keeps its row`).toBe(
            dismissed,
          );
        }).pipe(Effect.provide(hostAt(at.root)));
      }

      const broken = yield* openChange(from, { [DRAFT]: EDITED });
      yield* Effect.gen(function* () {
        yield* broken.queue;
        const two = yield* broken.open(OTHER_BRANCH, { ...from, "two.md": OTHER });
        yield* two.approve(bot);
        yield* two.queue;
        broken.lose(broken.commit, "emptied");
        yield* broken.landsOnce(two.commit, "behind a change whose own commit is lost");
        const answer = yield* Effect.result(broken.mergeOnce);
        expect(
          Result.isFailure(answer) && answer.failure._tag,
          "with nothing else to merge, the lost one is told",
        ).toBe("HostUnavailable");
      }).pipe(Effect.provide(hostAt(broken.root)));

      const at = yield* openChange(from, { [DRAFT]: EDITED });
      yield* at.queue.pipe(Effect.provide(hostAt(at.root)));
      yield* killedMerge(at.root, "before");

      for (const [name, object] of [
        ["the target's commit", at.base],
        ["and the saved one with it", savedIn(at.root).as],
      ] as const) {
        at.lose(object, "gone");
        const answer = yield* Effect.result(at.mergeOnce).pipe(Effect.provide(hostAt(at.root)));
        expect(Result.isFailure(answer) && answer.failure._tag, `${name} is lost`).toBe(
          "HostUnavailable",
        );
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);

// ---------------------------------------------------------------------------------------------------------
// One review for one request, over processes
// ---------------------------------------------------------------------------------------------------------

const encodeAdding = Schema.encodeSync(Schema.fromJsonString(Schema.toCodecJson(Adding)));

// R5 (A3). Plant: insert at every add; look at the saved request only before the write; save the request and its review in two transactions.
it.live(
  "R5 (A3) scenario: with a real file in separate processes, a host killed as it writes a review leaves nothing and one killed once it is saved, or before its reply, leaves one, and a retry from another process then succeeds with one review and one request, after a dismissal, a push and the end too; and two processes at once under one request, or with one answer under two, leave one review each time",
  () =>
    Effect.gen(function* () {
      const at = yield* openChange({ [DRAFT]: OLD }, { [DRAFT]: EDITED });
      const on = Effect.provide(hostAt(at.root));
      const inFile = <A>(use: (db: DatabaseSync) => A) =>
        Effect.sync(() => {
          const db = new DatabaseSync(`${at.root}/host.sqlite`, { timeout: 5000 });

          try {
            return use(db);
          } finally {
            db.close();
          }
        });
      const { number } = at.id;
      const rowsOf = (query: string) => (reviewer: HostAccount) =>
        inFile((db) =>
          db
            .prepare(query)
            .all(reviewer.id)
            .map((each) => each["found"]),
        );
      const reviewsBy = rowsOf(
        "SELECT row ->> '$.review._tag' AS found FROM reviews WHERE row ->> '$.review.reviewer.id' = ?",
      );
      const requestsBy = rowsOf(
        "SELECT request AS found FROM review_requests WHERE row ->> '$.review.reviewer.id' = ?",
      );
      const account = (id: number) =>
        new HostAccount({ id: AccountId.make(id), name: `person ${id}`, kind: "person" });
      const start = (name: string, asks: (typeof Adding.Type)["asks"], kill: typeof Kill.Type) =>
        ChildProcess.make(
          process.execPath,
          [
            `${import.meta.dirname}/process.test-support.ts`,
            "add",
            at.root,
            encodeAdding({ name, number, asks, kill }),
          ],
          { stdin: "ignore", stdout: "ignore", stderr: "inherit" },
        );
      const saidBy = (name: string) =>
        Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)))(
          readFileSync(`${at.root}/said-${name}`, "utf8"),
        );

      // Killed around its write, then asked again by another process.
      for (const [index, [kill, isSaved]] of (
        [
          ["reply", true],
          ["after", true],
          ["within", false],
          ["before", false],
        ] as const
      ).entries()) {
        const reviewer = account(100 + index);
        const ask = {
          request: `killed ${kill}`,
          review: new Review.Approve({ reviewer, commit: at.commit }),
        };
        writeFileSync(`${at.root}/go-${kill}`, "");
        const ended = yield* Effect.exit((yield* start(kill, [ask], kill)).exitCode);
        expect(Exit.isSuccess(ended) && ended.value === 0, `${kill}: it was killed`).toBe(false);
        expect(existsSync(`${at.root}/said-${kill}`), `${kill}: it never answered`).toBe(false);
        expect(yield* reviewsBy(reviewer), `${kill}: what is on disk`).toEqual(
          isSaved ? ["Approve"] : [],
        );

        writeFileSync(`${at.root}/go-${kill}-again`, "");
        expect(yield* (yield* start(`${kill}-again`, [ask], "no")).exitCode).toBe(0);
        expect(saidBy(`${kill}-again`), `${kill}: the retry succeeds`).toEqual(["answered"]);
        expect(yield* reviewsBy(reviewer), `${kill}: one review`).toEqual(["Approve"]);
        expect(yield* requestsBy(reviewer), `${kill}: for one request`).toEqual([ask.request]);
      }

      // Two processes at once, many times over: each pair has an account of its own.
      const ROUNDS = 12;
      const approval = (reviewer: HostAccount) =>
        new Review.Approve({ reviewer, commit: at.commit });
      const refusal = (reviewer: HostAccount) =>
        new Review.AskForChanges({ reviewer, commit: at.commit });
      const races = [
        {
          name: "one ask",
          one: (n: number) => ({ request: `same ${n}`, review: approval(account(1_000 + n)) }),
          two: (n: number) => ({ request: `same ${n}`, review: approval(account(1_000 + n)) }),
          account: 1_000,
          words: ["answered", "answered"],
          requests: 1,
        },
        {
          name: "another ask under one request",
          one: (n: number) => ({ request: `other ${n}`, review: approval(account(2_000 + n)) }),
          two: (n: number) => ({ request: `other ${n}`, review: refusal(account(2_000 + n)) }),
          account: 2_000,
          words: ["HostRefused", "answered"],
          requests: 1,
        },
        {
          name: "one answer, two requests",
          one: (n: number) => ({ request: `left ${n}`, review: approval(account(3_000 + n)) }),
          two: (n: number) => ({ request: `right ${n}`, review: approval(account(3_000 + n)) }),
          account: 3_000,
          words: ["answered", "answered"],
          requests: 2,
        },
      ] as const;
      const rounds = Array.from({ length: ROUNDS }, (_, n) => n);

      for (const [index, race] of races.entries()) {
        const [left, right] = [`race-${index}-one`, `race-${index}-two`];
        const both = [
          yield* start(
            left,
            rounds.map((n) => race.one(n)),
            "no",
          ),
          yield* start(
            right,
            rounds.map((n) => race.two(n)),
            "no",
          ),
        ];

        while (![left, right].every((name) => existsSync(`${at.root}/ready-${name}`))) {
          yield* Effect.sleep("20 millis");
        }

        for (const name of [left, right]) {
          writeFileSync(`${at.root}/go-${name}`, "");
        }

        for (const each of both) {
          expect(yield* each.exitCode).toBe(0);
        }

        const [ones, twos] = [saidBy(left), saidBy(right)];

        for (const n of rounds) {
          const label = `${race.name}, round ${n + 1}`;
          expect([ones[n], twos[n]].toSorted(), label).toEqual(race.words);
          const by = account(race.account + n);
          expect(yield* reviewsBy(by), `${label}: one review, the answered one's`).toEqual([
            ones[n] === "answered" ? "Approve" : "AskForChanges",
          ]);
          expect((yield* requestsBy(by)).length, `${label}: its requests`).toBe(race.requests);
        }
      }

      // Taken back, pushed over and ended: a late retry succeeds each time and brings nothing back.
      const reviewer = account(100);
      const late = Local.Reviews.use((reviews) =>
        reviews.add(at.id, approval(reviewer), "killed reply"),
      );
      const now = reviewsBy(reviewer);
      yield* Local.Reviews.use((reviews) => reviews.dismiss(at.id, reviewer.id)).pipe(on);
      yield* late.pipe(on);
      expect(yield* now, "a late retry after a dismissal").toEqual([]);
      at.push(SOURCE, { [DRAFT]: OLD, "more.md": OTHER }, at.commit);
      yield* late.pipe(on);
      expect(yield* now, "and after a push").toEqual([]);
      yield* inFile((db) =>
        db
          .prepare("UPDATE changes SET row = json_set(row, '$._tag', 'Closed') WHERE number = ?")
          .run(number),
      );
      yield* late.pipe(on);
      expect(yield* now, "and after the end").toEqual([]);
      const saved = Option.getOrThrow(
        yield* Local.Reviews.use((reviews) => reviews.saved("killed reply")).pipe(on),
      );
      expect(saved.change, "what it saved is still read").toEqual(at.id);
      expect(saved.review).toEqual(approval(reviewer));
      expect(
        yield* Local.Reviews.use((reviews) =>
          reviews.add(at.id, approval(reviewer), "a new one"),
        ).pipe(
          Effect.flip,
          Effect.map((error) => error._tag),
          on,
        ),
        "a new request on the ended change",
      ).toBe("ChangeRequestEnded");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  120_000,
);
