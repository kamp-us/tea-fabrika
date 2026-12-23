// The laws of our side's check of a bundle that need no git (W4d, W7, W10 and W11): the memory store holds the commits a fetch would bring, and a stand-in fetch
// answers the last of them. What git itself does with a hostile worktree is in Worktree.integration.test.ts.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Ref as Cell,
  Result,
  Schema,
} from "effect";
import * as FileSystem from "effect/FileSystem";
import { TestClock } from "effect/testing";

import { headerOf } from "./Bundle.test-support.ts";
import * as Commit from "./Commit.ts";
import type { CommitId } from "./CommitId.ts";
import type { FileSpec, History } from "./History.test-support.ts";
import { failed, idAt, refNameFrom, traced } from "./Laws.test-support.ts";
import { memorySubject } from "./MemorySeed.test-support.ts";
import * as Ref from "./Ref.ts";
import * as Remote from "./Remote.ts";
import { settings } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import * as Tree from "./Tree.ts";
import * as Worktree from "./Worktree.ts";

const WORK = refNameFrom("refs/heads/work");

const LIMIT = { commits: 10, time: Duration.minutes(2) };

const BYTES = { bytes: 100, time: LIMIT.time };

const who = new Commit.Signature({
  name: "Ada",
  email: "ada@example.test",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});

const flat = { name: "Ada", email: "ada@example.test", seconds: 1_700_000_000, offset: "+0000" };

/** A store of commits in one line, each with these files. */
const line = (...files: ReadonlyArray<ReadonlyArray<FileSpec>>): History => ({
  nodes: files.map((each, index) => ({
    parents: index === 0 ? [] : [index - 1],
    author: flat,
    committer: flat,
    message: `c${index}`,
    files: each,
  })),
  refs: [],
  shallow: [],
});

const file = (path: string, text: string, mode: FileSpec["mode"] = "100644"): FileSpec => ({
  path,
  mode,
  content: new TextEncoder().encode(text),
});

const disk = FileSystem.layerNoop({
  makeTempDirectoryScoped: () => Effect.succeed("/private/bundle"),
  writeFile: () => Effect.void,
});

/** Checks a bundle whose header names `parent` and `tip`, over a service whose fetch answers `tip`. */
const check = (
  repository: Repository.Repository["Service"],
  parent: CommitId,
  tip: CommitId,
  change: Partial<Repository.Repository["Service"]> = {},
) => {
  const ids = { sha1: parent, sha256: "" };

  return Worktree.check({
    bundle: headerOf("sha1", ids, new Uint8Array(), { sha1: tip, sha256: "" }, WORK),
    parent,
    limit: LIMIT,
  }).pipe(
    Effect.provideService(Repository.Repository, {
      ...repository,
      fetch: () => Effect.succeed([new Ref.Ref({ name: WORK, commit: tip })]),
      ...change,
    }),
    Effect.provide(disk),
  );
};

// Real old gits run in no check, so this holds each option by its name: git 2.38, the oldest that `seed` runs on, knows all of these.
// Plant (W4d): give `seed` the pin of the attributes, or leave it out of the other two.
it.effect(
  "W4d a seed gives git only options that git 2.38 has, and an open and a take always give it the pin of the attributes, which needs 2.41",
  () =>
    Effect.gen(function* () {
      const asked: Array<string> = [];

      const read: Worktree.Read<never> = (args) =>
        Effect.sync(() => {
          asked.push(args.join("\n"));

          return new Uint8Array();
        });

      const commit = Schema.decodeUnknownSync(Commit.Commit.fields.id)("1".repeat(40));
      yield* Worktree.seed(read, { store: "/r", commit, limit: BYTES });
      yield* Worktree.open(read, {
        folder: "/w",
        commit,
        seed: new Uint8Array(),
        limit: BYTES,
      });
      yield* Worktree.take(read, { folder: "/w", scratch: "/s", parent: commit, limit: BYTES });

      const [seed = "", ...others] = asked;
      expect([...new Set(seed.match(/--[a-z][a-z-]*/g))].toSorted()).toEqual([
        "--git-dir",
        "--no-replace-objects",
        "--quiet",
        "--revs",
        "--shallow",
        "--stdout",
      ]);
      expect(others.map((script) => script.includes(" --attr-source="))).toEqual([true, true]);
    }),
);

// A drawn edit: a few names that collide as a file and a folder, and names a shell or a list would break on. Each is given text or removed.
const NAMES = ["a", "run", "a/b", "a/b/c", "d", "d/e f", "-x", "g\nh", "ü", "z/ ", 'q"r'] as const;

const editArb = Arbitrary.array(
  Arbitrary.all({
    path: Arbitrary.schema(Schema.Literals(NAMES)),
    text: Arbitrary.schema(Schema.Literals(["", "1\n", "2\n", "\0\u0001", "absent"])),
  }),
  { minLength: 1, maxLength: 6 },
);

const path = Schema.decodeUnknownSync(Tree.Path);

const START = [
  file("a", "0\n"),
  file("d/e f", "0\n"),
  file("run", "0\n", "100755"),
  file("l", "a", "120000"),
];

const without = (name: string) => START.filter((each) => each.path !== name);

// Each way a commit makes what an edit does not, and the reason for it.
const UNFIT: ReadonlyArray<readonly ["mode" | "path" | "text", ReadonlyArray<FileSpec>]> = [
  ["mode", [...START, file("new", "0\n", "100755")]],
  ["mode", [...START, file("new", "a", "120000")]],
  ["mode", [...without("a"), file("a", "0\n", "100755")]],
  ["mode", [...without("run"), file("run", "1\n")]],
  ["mode", [...without("a"), file("a", "1\n", "100755")]],
  ["mode", [...without("run"), file("ran", "0\n", "100755")]],
  ["mode", [...without("run"), file("run", "0\n")]],
  ["mode", [...without("l"), file("l", "d", "120000")]],
  ["mode", [...without("l"), file("l", "0\n")]],
  ["mode", without("l")],
  ["path", [...without("d/e f"), file("d", "0\n")]],
  ["text", [...START, { path: "new", mode: "100644", content: Uint8Array.of(255, 10) }]],
];

// Plant (W7): compare paths and contents and no mode; give `path` for a mode and for text too; skip the comparison of the trees; send only the files that are new.
it.effect.prop(
  "W7 the commits of a drawn line of edits are taken, oldest first, with the trees of the index and the files as they are, and what no edit makes refuses them with its own reason",
  {
    edits: Arbitrary.array(editArb, { maxLength: 4 }),
    unfit: Arbitrary.schema(
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: UNFIT.length })),
    ),
  },
  ({ edits, unfit }) =>
    Effect.gen(function* () {
      const { repository, ids } = yield* memorySubject.seed(
        {
          ...line(START),
          // Each case on the first commit, and last the executable gone in one commit and back in the next.
          nodes: line(START, ...UNFIT.map(([, files]) => files), without("run"), START).nodes.map(
            (node, index) => ({
              ...node,
              parents: index === 0 ? [] : [index === UNFIT.length + 2 ? index - 1 : 0],
            }),
          ),
        },
        settings(),
      );
      const parent = idAt(ids, 0);
      const made: Array<Commit.Commit> = [];
      let at = parent;

      const write = (tree: Tree.TreeId, message: string) =>
        Effect.tap(
          repository.writeCommit({ tree, parents: [at], author: who, message }),
          (commit) => Effect.sync(() => (at = commit.id)),
        );

      for (const edit of edits) {
        const changes = new Map(
          edit.map(({ path: name, text }) => [
            path(name),
            text === "absent" ? ("absent" as const) : new TextEncoder().encode(text),
          ]),
        );
        const tree = yield* Effect.result(repository.editTree(at, changes));

        // An edit that no tree can hold, such as a file and a file below it, is no commit.
        if (Result.isSuccess(tree)) {
          made.push(yield* write(tree.success, "edit"));
        }
      }

      const last = yield* repository.editTree(at, new Map());
      const index = (yield* write(
        yield* repository.editTree(at, new Map([[path("i"), new Uint8Array()]])),
        "index",
      )).tree;
      yield* write(last, "files");

      expect(yield* check(repository, parent, at)).toEqual({ commits: made, index, files: last });

      const [reason] = UNFIT[unfit] ?? ["mode"];
      at = idAt(ids, unfit === UNFIT.length ? unfit + 2 : unfit + 1);
      yield* write(last, "index");
      yield* write(last, "files");
      expect(yield* failed(check(repository, parent, at), `case ${unfit}`)).toEqual(
        new Worktree.Refused({ reason }),
      );
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 100 }, timeout: 60_000 },
);

const two = line([file("a", "0\n")], [file("a", "1\n")], [file("a", "1\n")], [file("a", "1\n")]);

// Plant (W10): run the checks side by side; drop the time limit; let the next one in when the limit is up and not when the fetch has ended.
it.effect(
  "W10 checks run one at a time in a process, each ends at its time limit counted from its own start, and the next starts only when the one before has ended",
  () =>
    Effect.gen(function* () {
      const { repository, ids } = yield* memorySubject.seed(two, settings());
      const [parent, tip] = [idAt(ids, 0), idAt(ids, 3)];
      const inside = yield* Cell.make(0);
      const most = yield* Cell.make(0);
      const asked = yield* Cell.make<ReadonlyArray<boolean | undefined>>([]);
      const ending = yield* Deferred.make<void>();

      // A fetch that never answers, and whose git takes until `ending` to stop.
      const hangs = {
        fetch: (request: { readonly strict?: boolean }) =>
          Effect.gen(function* () {
            yield* Cell.update(asked, (all) => [...all, request.strict]);
            const now = yield* Cell.updateAndGet(inside, (count) => count + 1);
            yield* Cell.update(most, (count) => Math.max(count, now));

            return yield* Effect.never;
          }).pipe(
            Effect.onInterrupt(() =>
              Effect.andThen(
                Deferred.await(ending),
                Cell.update(inside, (count) => count - 1),
              ),
            ),
          ),
      };

      const first = yield* Effect.forkScoped(Effect.result(check(repository, parent, tip, hangs)));
      const second = yield* Effect.forkScoped(Effect.result(check(repository, parent, tip, hangs)));
      const third = yield* Effect.forkScoped(Effect.result(check(repository, parent, tip)));
      // It runs before the fibers above are ended, so a red law ends too.
      yield* Effect.addFinalizer(() => Deferred.succeed(ending, undefined));
      yield* TestClock.adjust(LIMIT.time);
      expect(yield* Cell.get(asked), "the second waits while the first one's git stops").toEqual([
        true,
      ]);
      yield* Deferred.succeed(ending, undefined);

      const late = Result.fail(new Repository.TimedOut({ after: LIMIT.time }));
      yield* TestClock.adjust(Duration.zero);
      expect(first.pollUnsafe(), "the first has ended").toEqual(Exit.succeed(late));
      yield* TestClock.adjust(Duration.subtract(LIMIT.time, Duration.seconds(1)));
      expect(second.pollUnsafe(), "the second's own time is not up").toBeUndefined();
      yield* TestClock.adjust(Duration.seconds(1));
      expect(yield* Fiber.join(second)).toEqual(late);
      expect(Result.isSuccess(yield* Fiber.join(third)), "the third is let in").toBe(true);
      expect(yield* Cell.get(most), "never two at once").toBe(1);
      expect(yield* Cell.get(asked), "each fetch is strict").toEqual([true, true]);
    }).pipe(Effect.scoped),
);

const LEAK = "leak-91b2";

const url = Schema.decodeUnknownSync(Remote.Url)("/private/bundle/work");

// Plant (W11): answer the fetch's own error; let git's stderr through; leave the tracer on under the check; take a file that cannot be read for a name that is no name.
it.effect(
  "W11 a refusal holds its reason alone and a failure of git holds no text: nothing git said, no path and no message of the agent is in an error or a span",
  () =>
    Effect.gen(function* () {
      const { repository, ids } = yield* memorySubject.seed(two, settings());
      const [parent, tip] = [idAt(ids, 0), idAt(ids, 3)];
      const leaks = new Error(LEAK);
      const unavailable = (reason: Repository.GitUnavailable["reason"]) =>
        new Repository.GitUnavailable({ reason });
      const traces =
        <E>(error: E) =>
        () =>
          Effect.withSpan(Effect.fail(error), LEAK, { attributes: { LEAK } });

      const cases = [
        ["bundle", { fetch: traces(new Remote.FetchFailed({ url, code: 1, stderr: LEAK })) }],
        ["text", { diff: traces(new Repository.NotUtf8({ path: path(LEAK) })) }],
        ["mode", { diff: traces(new Repository.NotAFile({ path: LEAK, holds: "submodule" })) }],
        ["mode", { editTree: traces(new Repository.NotAFile({ path: LEAK, holds: "link" })) }],
        ["path", { editTree: traces(new Repository.NotAFile({ path: LEAK, holds: "folder" })) }],
        [
          "path",
          { editTree: traces(new Repository.PathInTheWay({ path: path(LEAK), other: path("a") })) },
        ],
        ["path", { diff: traces(unavailable(new Repository.Unreadable({ cause: leaks }))) }],
        ["size", { diff: traces(new Repository.DiffTooLarge({ most: 1 })) }],
        ["size", { walk: traces(new Repository.TooMany({ limit: "commits", most: 1 })) }],
        [
          "bundle",
          { walk: traces(new Repository.UnreadableCommit({ id: tip, reason: "message" })) },
        ],
        // The names were read, so what git could not read is a file: a failure of this side, that may pass.
        [
          "GitUnavailable",
          { readFiles: traces(unavailable(new Repository.Unreadable({ cause: leaks }))) },
        ],
        [
          "GitUnavailable",
          { diff: traces(unavailable(new Repository.Exited({ code: 1, stderr: LEAK }))) },
        ],
        ["size", { readFiles: traces(new Repository.FileTooLarge({ path: path(LEAK), most: 1 })) }],
        [
          "GitUnavailable",
          { walk: traces(unavailable(new Repository.Exited({ code: 1, stderr: LEAK }))) },
        ],
        [
          "GitUnavailable",
          { walk: traces(unavailable(new Repository.Unreadable({ cause: leaks }))) },
        ],
        ["TimedOut", { walk: traces(new Repository.TimedOut({ after: LIMIT.time })) }],
      ] as const;

      for (const [says, change] of cases) {
        const { answer, spans } = yield* traced(
          failed(check(repository, parent, tip, change), says),
        );
        const label = `${says}: ${Object.keys(change).join()}`;

        if (Schema.is(Worktree.Refused)(answer)) {
          expect(answer, label).toEqual(new Worktree.Refused({ reason: says as "bundle" }));
        } else {
          expect(answer, label).toMatchObject({ _tag: says });
        }

        expect(inspect(answer, { depth: 20 }), label).not.toContain(LEAK);
        expect(
          spans.map((span) => span.name),
          label,
        ).toEqual(["git.checkWorktree"]);
        expect(
          inspect(
            spans.map((span) => [span.attributes, span.status, span.events]),
            { depth: 20 },
          ),
          label,
        ).not.toContain(LEAK);
      }
    }).pipe(Effect.scoped),
);

// Plant (W11b): pass on the words of a refusal; take any first line that starts as one.
it.effect(
  "W11b a take answers a refusal only for its own exact words, and any other bytes are the bundle",
  () =>
    Effect.gen(function* () {
      const take = (printed: string) =>
        Effect.result(
          Worktree.take(() => Effect.succeed(new TextEncoder().encode(printed)), {
            folder: "/w",
            scratch: "/s",
            parent: Schema.decodeUnknownSync(Commit.Commit.fields.id)("1".repeat(40)),
            limit: BYTES,
          }),
        );

      for (const reason of ["worktree", "size"] as const) {
        expect(yield* take(`kalfa: ${reason}\n`)).toEqual(
          Result.fail(new Worktree.Refused({ reason })),
        );
      }

      for (const other of ["", "kalfa: worktree", "kalfa: path\n", `kalfa: worktree\n${LEAK}`]) {
        expect(yield* take(other)).toEqual(Result.succeed(new TextEncoder().encode(other)));
      }
    }),
);

// Plant (W11c): take what is no line of the script for "none"; look at how the line starts alone; name the folder on the span.
it.effect(
  "W11c the strays of a worktree are told only by the script's own exact words: any other bytes are refused, a failed read stays the read's own, and the span names nothing",
  () =>
    Effect.gen(function* () {
      const strays = <E>(read: Worktree.Read<E>) =>
        traced(Effect.result(Worktree.strays(read, { folder: `/${LEAK}`, limit: BYTES })));

      const said = (printed: string) =>
        strays(() => Effect.succeed(new TextEncoder().encode(printed)));

      expect((yield* said("kalfa: none\n")).answer).toEqual(Result.succeed(false));
      expect((yield* said("kalfa: strays\n")).answer).toEqual(Result.succeed(true));

      for (const other of [
        "kalfa: worktree\n",
        "",
        "kalfa: none",
        "kalfa: none\nkalfa: strays\n",
        "kalfa: strays\n\n",
        "none\n",
        LEAK,
      ]) {
        const { answer, spans } = yield* said(other);
        expect(answer, other).toEqual(Result.fail(new Worktree.Refused({ reason: "worktree" })));
        expect(spans.map((span) => [span.name, ...span.attributes])).toEqual([
          ["git.strayWorktree"],
        ]);
        expect(inspect([answer, spans.map((span) => span.status)], { depth: 20 })).not.toContain(
          LEAK,
        );
      }

      expect((yield* strays(() => Effect.fail("gone" as const))).answer).toEqual(
        Result.fail("gone"),
      );
    }),
);
