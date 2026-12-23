// The git-binary adapter's laws on a stand-in spawner, for writes (P9 to P13): what a failed `update-ref` means, the
// bytes a commit is written from, that no call reaches a remote, what `merge-tree` printed and how a merge runs
// on each version of git.
// The adapter's stand-in laws run in six files by part, so each runs in its own worker (ticket 2856).
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Fiber, Option, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import * as Commit from "./Commit.ts";
import * as CommitId from "./CommitId.ts";
import mergeTreeRows from "./fixtures/merge-tree-2.40.1.json" with { type: "json" };
import {
  commitIdArb,
  committerFrom,
  flatSignatureArb,
  messageVariants,
  partArb,
  wordArb,
} from "./History.test-support.ts";
import { byBytes, bytes as objectBytes } from "./internal/object.ts";
import {
  int,
  commitIdFrom,
  script,
  open,
  unavailable,
  LABELS,
  versionText,
  isNewEnough,
  treeIdFrom,
  answerFailure,
  CHECK,
  GIT_DIR,
  heldDisk,
  mergeArgs,
  PINNED,
  START,
  takesMergeBase,
} from "./ProcessRepository.test-support.ts";
import * as Ref from "./Ref.ts";
import { expectFailure } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import { settings } from "./RepositoryTest.test-support.ts";
import { settle } from "./Settle.test-support.ts";
import {
  gitTable,
  mergeTreeOutput,
  type Call,
  type Reply,
  type Table,
} from "./StandIn.test-support.ts";

/** The failure of a call that must fail: an answer is a defect that says so. */
const mustFail = <A, E>(effect: Effect.Effect<A, E>, place: string): Effect.Effect<E> =>
  Effect.flatMap(Effect.result(effect), (result) =>
    Result.isFailure(result)
      ? Effect.succeed(result.failure)
      : Effect.die(new Error(`${place}: the call answered, and it must fail`)),
  );

const refNameFrom = (text: string): Ref.RefName => Schema.decodeUnknownSync(Ref.RefName)(text);

const NO_ID = "0".repeat(40);

// Plant: read every failed `update-ref` as `RefMoved` (a ref in the way and an exit with the ref where it was are red);
// read none as `RefInTheWay`; check the clash before the compare, so a ref that moved with a ref below it is the wrong
// error; drop `--no-deref` or put the ids in another order, so the recorded arguments differ; run `update-ref` before
// asking that `to` is a commit; ask `to` as any object, so a tree's id goes through.
it.effect.prop(
  "P9 a failed update-ref: exit 0 is done, and a failed one is RefMoved when the ref is not where from says, RefInTheWay when it is and a ref is in its way, else Exited with the code",
  { a: commitIdArb, part: partArb, code: int(1, 255), junk: wordArb },
  ({ a, part, code, junk }) =>
    Effect.gen(function* () {
      const id = (letter: string): CommitId.CommitId => commitIdFrom(`${letter}${a.slice(1)}`);
      const [to, x, y] = [id("b"), id("c"), id("d")];
      const ref = `refs/kalfa/candidates/c${part}`;
      const inside = `refs/heads/${part}/x`;
      const table = (refs: Table["refs"]): Table => ({
        commits: [to, x, y],
        trees: [id("e")],
        refs,
      });

      const moved = { label: "RefMoved" } as const;
      const way = (other: string) => ({ label: "RefInTheWay", other }) as const;
      const exited = { label: "Exited" } as const;

      const cases: ReadonlyArray<{
        readonly label: string;
        readonly ref: string;
        readonly from: Option.Option<CommitId.CommitId>;
        readonly refs: Table["refs"];
        readonly expected: typeof moved | ReturnType<typeof way> | typeof exited;
      }> = [
        {
          label: "from none while the ref exists",
          ref,
          from: Option.none(),
          refs: [[ref, x]],
          expected: moved,
        },
        {
          label: "from a commit while the ref is at another",
          ref,
          from: Option.some(x),
          refs: [[ref, y]],
          expected: moved,
        },
        {
          label: "from a commit while the ref is gone",
          ref,
          from: Option.some(x),
          refs: [],
          expected: moved,
        },
        {
          label: "from a commit while the ref is at another, and a ref is below it",
          ref,
          from: Option.some(x),
          refs: [
            [ref, y],
            [`${ref}/sub`, x],
          ],
          expected: moved,
        },
        {
          label: "from none, the ref gone, a ref below it",
          ref,
          from: Option.none(),
          refs: [[`${ref}/sub`, x]],
          expected: way(`${ref}/sub`),
        },
        {
          label: "from none, the ref gone, a ref at a folder of it",
          ref: inside,
          from: Option.none(),
          refs: [[`refs/heads/${part}`, x]],
          expected: way(`refs/heads/${part}`),
        },
        {
          label: "from none, the ref gone, nothing in the way",
          ref,
          from: Option.none(),
          refs: [],
          expected: exited,
        },
        {
          label: "from a commit, the ref at it, nothing in the way",
          ref,
          from: Option.some(x),
          refs: [[ref, x]],
          expected: exited,
        },
      ];

      const updates = (calls: ReadonlyArray<Call>) =>
        calls.filter((call) => call.verb === "update-ref");

      for (const { label, ref: name, from, refs, expected } of cases) {
        const { repo, stand } = yield* open(
          gitTable(table(refs), (call) =>
            call.verb === "update-ref" ? { code, stderr: junk } : { code: 0 },
          ),
        );

        const error = yield* mustFail(repo.moveRef({ ref: refNameFrom(name), from, to }), label);

        switch (expected.label) {
          case "RefMoved":
            expectFailure(error, Repository.RefMoved, { ref: name }, label);
            break;
          case "RefInTheWay":
            expectFailure(
              error,
              Repository.RefInTheWay,
              { ref: name, other: expected.other },
              label,
            );
            break;
          case "Exited":
            unavailable(error, Repository.Exited, { code }, label);
            break;
        }

        expect(
          updates(yield* stand.calls).map((call) => call.rest),
          `${label}: one update-ref, with its ref and both ids`,
        ).toEqual([["--no-deref", name, to, Option.getOrElse(from, () => NO_ID)]]);
      }

      for (const from of [Option.none<CommitId.CommitId>(), Option.some(x)]) {
        const { repo, stand } = yield* open(gitTable(table([[ref, x]]), () => ({ code: 0 })));
        yield* repo.moveRef({ ref: refNameFrom(ref), from, to });

        expect(
          updates(yield* stand.calls).map((call) => call.rest),
          "exit 0 is done: one update-ref, with its ref and both ids",
        ).toEqual([["--no-deref", ref, to, Option.getOrElse(from, () => NO_ID)]]);
      }

      // A `to` that is no commit stops the call before `update-ref` runs.
      for (const [label, absent] of [
        ["a commit the repository lacks", id("f")],
        ["a tree's id", commitIdFrom(id("e"))],
      ] as const) {
        const { repo, stand } = yield* open(gitTable(table([]), () => ({ code: 0 })));

        expectFailure(
          yield* mustFail(
            repo.moveRef({ ref: refNameFrom(ref), from: Option.none(), to: absent }),
            label,
          ),
          Repository.NoSuchCommit,
          { id: absent },
          label,
        );
        expect(updates(yield* stand.calls), `${label}: nothing was updated`).toEqual([]);
      }
    }),
  { arbitrary: { runs: 200, seed: 119120 } },
);

// Plant: add a newline at the message's end; drop `-w`; put `-t commit` after `--stdin`; hash before asking that the
// tree is a tree and each parent a commit, so a refused write has run `hash-object`; accept any text git printed, so
// output that is no commit id comes back as a commit.
it.effect.prop(
  "P10 the bytes written: writeCommit hands `hash-object -t commit -w --stdin` the bytes of internal/object.ts for the same fields, once the tree and the parents are known; output that is not one commit id is Unreadable",
  {
    a: commitIdArb,
    author: flatSignatureArb,
    person: flatSignatureArb,
    word: wordArb,
    seconds: int(0, 4_000_000_000),
    many: int(0, 3),
  },
  ({ a, author, person, word, seconds, many }) =>
    Effect.gen(function* () {
      const id = (letter: string): CommitId.CommitId => commitIdFrom(`${letter}${a.slice(1)}`);
      const tree = treeIdFrom(`b${a.slice(1)}`);
      const parents = ["c", "d", "e"].slice(0, many).map(id);
      const answer = id("f");
      const committer = committerFrom(person);
      const table: Table = { commits: [...parents, id("a")], trees: [tree], refs: [] };

      const hashes = (calls: ReadonlyArray<Call>) =>
        calls.filter((call) => call.verb === "hash-object");

      const hashing = (stdout: string) =>
        gitTable(table, (call) =>
          call.verb === "hash-object" ? { code: 0, stdout } : { code: 0 },
        );

      const signed = new Commit.Signature({
        name: author.name,
        email: author.email,
        at: { seconds: author.seconds, offset: author.offset },
      });

      yield* TestClock.setTime(seconds * 1000 + 999);

      const { repo, stand } = yield* open(
        hashing(`${answer}\n`),
        {},
        undefined,
        settings({}, committer),
      );

      for (const [label, message] of messageVariants(word)) {
        if (label === "a NUL") {
          continue;
        }

        const commit = yield* repo.writeCommit({ tree, parents, author: signed, message });
        const call = hashes(yield* stand.calls).at(-1);
        expect(call?.rest, `${label}: the arguments`).toEqual(["-t", "commit", "-w", "--stdin"]);

        expect(call?.input, `${label}: the bytes`).toEqual(
          objectBytes({
            tree,
            parents,
            author: signed,
            committer: new Commit.Signature({ ...committer, at: { seconds, offset: "+0000" } }),
            message,
          }),
        );

        expect(commit.id, `${label}: the id git printed`).toBe(answer);
      }

      for (const [label, stdout] of [
        ["no output", ""],
        ["text that is no id", `not an id ${word}\n`],
        ["two ids", `${answer}\n${answer}\n`],
        ["an id in capitals", `${answer.toUpperCase()}\n`],
      ] as const) {
        const { repo: odd } = yield* open(hashing(stdout), {}, undefined, settings({}, committer));

        unavailable(
          yield* mustFail(
            odd.writeCommit({ tree, parents, author: signed, message: "m\n" }),
            label,
          ),
          Repository.Unreadable,
          {},
          label,
        );
      }

      // A tree or a parent that is not there, or is an object of another kind, stops the call before anything is written.
      const gone = id("9");

      for (const [label, fields, kind, held] of [
        [
          "a tree the repository lacks",
          { tree: treeIdFrom(gone), parents },
          Repository.NoSuchTree,
          { id: gone },
        ],
        [
          "a commit's id as the tree",
          { tree: treeIdFrom(id("a")), parents },
          Repository.NoSuchTree,
          { id: id("a") },
        ],
        [
          "a parent the repository lacks",
          { tree, parents: [id("a"), gone] },
          Repository.NoSuchCommit,
          { id: gone },
        ],
        [
          "a tree's id as a parent",
          { tree, parents: [id("a"), commitIdFrom(tree)] },
          Repository.NoSuchCommit,
          { id: tree },
        ],
      ] as const) {
        const refused = yield* open(hashing(`${answer}\n`), {}, undefined, settings({}, committer));
        expectFailure(
          yield* mustFail(
            refused.repo.writeCommit({ ...fields, author: signed, message: "m\n" }),
            label,
          ),
          kind,
          held,
          label,
        );
        expect(hashes(yield* refused.stand.calls), `${label}: nothing was hashed`).toEqual([]);
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

const ALLOWED = [
  "version",
  "rev-parse",
  "cat-file",
  "for-each-ref",
  "rev-list",
  "merge-base",
  "merge-tree",
  "hash-object",
  "update-ref",
];

// Plant: run `push` after `update-ref`; run `fetch` after `merge-tree`.
it.effect(
  "P11 scenario: across every call, the git commands that run are plumbing that reads and writes this repository, and none reaches a remote",
  () =>
    Effect.gen(function* () {
      const [a, b] = ["a", "b"].map((letter) => commitIdFrom(letter.repeat(40)));
      const tree = treeIdFrom("c".repeat(40));
      const written = "d".repeat(40);
      const ref = refNameFrom("refs/kalfa/candidates/p11");

      if (a === undefined || b === undefined) {
        return yield* Effect.die("the scenario made no ids");
      }

      const table: Table = { commits: [a, b], trees: [tree], refs: [[ref, a]] };

      const { repo, stand } = yield* open(
        gitTable(table, (call) => {
          switch (call.verb) {
            case "hash-object":
              return { code: 0, stdout: `${written}\n` };
            case "merge-tree":
              return { code: 0, stdout: mergeTreeOutput(tree) };
            default:
              return { code: 0 };
          }
        }),
      );

      const author = new Commit.Signature({
        name: "Ada",
        email: "ada@example.test",
        at: { seconds: 1, offset: "+0000" },
      });

      const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
        repo.readCommit(a),
        repo.readRefs(ref),
        repo.walk({ include: [a], exclude: [b] }),
        repo.mergeBases(a, b),
        repo.isAncestor(a, b),
        repo.writeCommit({ tree, parents: [a], author, message: "m\n" }),
        repo.moveRef({ ref, from: Option.some(a), to: b }),
        repo.mergeTrees({ mergeBase: a, ours: a, theirs: b }),
      ];

      for (const call of calls) {
        yield* Effect.exit(call);
      }

      const verbs = new Set((yield* stand.calls).map((call) => call.verb));
      expect(
        [...verbs].filter((verb) => !ALLOWED.includes(verb)),
        "no command outside the plumbing list",
      ).toEqual([]);
      expect(
        verbs.has("hash-object") && verbs.has("update-ref"),
        "the scenario reaches both write commands",
      ).toBe(true);
      expect(verbs.has("merge-tree"), "the scenario reaches the merge command").toBe(true);
    }),
);

const RecordedMerges = Schema.Struct({
  git: Schema.String,
  command: Schema.String,
  rows: Schema.Array(
    Schema.Struct({
      note: Schema.String,
      code: Schema.Int,
      output: Schema.String,
      expect: Schema.Struct({ tree: Schema.String, paths: Schema.Array(Schema.String) }),
    }),
  ),
});

/** The paths a conflict names: each once, sorted by their UTF-8 bytes. */
const onceByBytes = (paths: ReadonlyArray<string>): ReadonlyArray<string> =>
  [...new Set(paths)].sort(byBytes);

// vector: git 2.40.1's `merge-tree -z` printed the exit code and the bytes of each row below, and the reader gives the tree
// of a clean merge and the paths of a conflict, each once, sorted by bytes, from the recorded bytes and from the same paths
// listed in another order with one of them twice.
// Plant: delete the check that the output ends in a NUL, so a path with no ending NUL is a path; skip the check of each
// path, so an empty path, `.git` or `a/../b` is a path; split the output on line breaks, so the path with a line break is cut; read exit 1 with no paths as a clean
// merge; keep the paths in the order git printed them, or twice; read any other code as a merge; skip the check that the
// three are commits, so `merge-tree` runs on a commit the repository lacks.
it.effect.prop(
  "P12 merge-tree's output: exit 0 is the tree, exit 1 is a Conflict with its paths once each and sorted by bytes, any other code is Exited, output with no tree is Unreadable, and a commit that is none stops it",
  { a: commitIdArb, junk: wordArb, other: int(2, 255), turn: int(0, 50), repeat: int(0, 50) },
  ({ a, junk, other, turn, repeat }) =>
    Effect.gen(function* () {
      const id = (letter: string): CommitId.CommitId => commitIdFrom(`${letter}${a.slice(1)}`);
      const [base, ours, theirs] = [id("b"), id("c"), id("d")];
      const tree = `e${a.slice(1)}`;
      const table: Table = { commits: [base, ours, theirs], trees: [], refs: [] };

      const ask = (reply: Reply, held: Table = table) =>
        Effect.gen(function* () {
          const { repo, stand } = yield* open(
            gitTable(held, (call) => (call.verb === "merge-tree" ? reply : { code: 0 })),
          );

          return {
            answer: yield* Effect.result(repo.mergeTrees({ mergeBase: base, ours, theirs })),
            stand,
          };
        });

      const recorded = Schema.decodeUnknownSync(RecordedMerges)(mergeTreeRows);
      expect(recorded.git).toContain("git version");
      expect(recorded.rows.length, "the list is not empty").toBeGreaterThan(6);
      expect(
        recorded.rows.filter((row) => row.code === 0).length,
        "the list holds clean merges",
      ).toBeGreaterThan(1);
      expect(
        recorded.rows.filter((row) => row.code === 1).length,
        "the list holds conflicts",
      ).toBeGreaterThan(4);

      for (const row of recorded.rows) {
        const text = Buffer.from(row.output, "base64").toString("utf8");
        const { answer } = yield* ask({ code: row.code, stdout: text });

        if (row.code === 0) {
          expect(Result.isSuccess(answer) ? answer.success : answer, row.note).toBe(
            row.expect.tree,
          );

          continue;
        }

        expectFailure(
          answerFailure(answer, row.note),
          Repository.Conflict,
          { paths: onceByBytes(row.expect.paths) },
          row.note,
        );

        // The same paths, in another order and one of them twice: still each once, sorted.
        const paths = row.expect.paths;
        const turned = [
          ...paths.slice(turn % paths.length),
          ...paths.slice(0, turn % paths.length),
        ];
        const again = mergeTreeOutput(row.expect.tree, [
          ...turned,
          turned[repeat % turned.length] ?? "",
        ]);
        const scrambled = yield* ask({ code: 1, stdout: again });

        expectFailure(
          answerFailure(scrambled.answer, `${row.note}, scrambled`),
          Repository.Conflict,
          { paths: onceByBytes(paths) },
          `${row.note}, scrambled`,
        );
      }

      // Any other code is no answer, whatever it printed.
      for (const code of [other, 2, 128, 255]) {
        const { answer } = yield* ask({ code, stdout: mergeTreeOutput(tree, ["x"]), stderr: junk });

        unavailable(
          answerFailure(answer, `exit ${code}`),
          Repository.Exited,
          { code },
          `exit ${code}`,
        );
      }

      // Output with no tree is unreadable, with either code; so is a conflict that names no path.
      for (const [label, code, stdout] of [
        ["no output, exit 0", 0, ""],
        ["text that is no tree, exit 0", 0, `not a tree ${junk}\0`],
        ["no output, exit 1", 1, ""],
        ["text that is no tree, exit 1", 1, `not a tree ${junk}\0path\0`],
        ["a tree and no ending NUL, exit 0", 0, tree],
        ["a path with no ending NUL, exit 1", 1, `${tree}\0ab`],
        ["an empty path, exit 1", 1, `${tree}\0\0`],
        ["a path that names .git, exit 1", 1, `${tree}\0.git\0`],
        ["a path with a part `..`, exit 1", 1, `${tree}\0a/../b\0`],
      ] as const) {
        const { answer } = yield* ask({ code, stdout });

        unavailable(answerFailure(answer, label), Repository.Unreadable, {}, label);
      }

      const none = yield* ask({ code: 1, stdout: mergeTreeOutput(tree) });
      expectFailure(
        answerFailure(none.answer, "a conflict with no path"),
        Repository.GitUnavailable,
        {},
        "a conflict with no path",
      );

      // A commit that is missing, or an object that is no commit, stops the call before `merge-tree` runs.
      for (const [label, lacking] of [
        ["the merge base", base],
        ["ours", ours],
        ["theirs", theirs],
      ] as const) {
        for (const [kind, held] of [
          ["missing", { ...table, commits: table.commits.filter((commit) => commit !== lacking) }],
          [
            "a tree",
            {
              ...table,
              commits: table.commits.filter((commit) => commit !== lacking),
              trees: [lacking],
            },
          ],
        ] as const) {
          const { answer, stand } = yield* ask({ code: 0, stdout: mergeTreeOutput(tree) }, held);

          expectFailure(
            answerFailure(answer, `${label} ${kind}`),
            Repository.NoSuchCommit,
            { id: lacking },
            `${label} ${kind}`,
          );
          expect(
            (yield* stand.calls).filter((call) => call.verb === "merge-tree"),
            `${label} ${kind}: merge-tree did not run`,
          ).toEqual([]);
        }
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

/** The ways the three commits of a merge can be the same, and what the graft file says of each: the base with no parent, then each side with the base as its only parent. */
const graftShapes = (b: CommitId.CommitId, o: CommitId.CommitId, t: CommitId.CommitId) =>
  [
    { label: "three commits", merge: [b, o, t], lines: [b, `${o} ${b}`, `${t} ${b}`] },
    { label: "ours is the base", merge: [b, b, t], lines: [b, `${t} ${b}`] },
    { label: "theirs is the base", merge: [b, o, b], lines: [b, `${o} ${b}`] },
    { label: "both sides are one commit", merge: [b, o, o], lines: [b, `${o} ${b}`] },
    { label: "all are one commit", merge: [b, b, b], lines: [b] },
  ] as const;

/** What `merge-tree` does, by how the call must end. A command that never answers is cut by the call's time limit. */
const ENDINGS = ["tree", "conflict", "exit", "hang"] as const;

const endingReply = (ending: (typeof ENDINGS)[number], tree: string): Reply => {
  switch (ending) {
    case "tree":
      return { code: 0, stdout: mergeTreeOutput(tree) };
    case "conflict":
      return { code: 1, stdout: mergeTreeOutput(tree, ["clash"]) };
    case "exit":
      return { code: 128, stderr: "fatal: no" };
    case "hang":
      return "hang";
  }
};

// Plant: compare the version as text, so 2.100 and 10.0 read as older; take the older way on no git or below 2.41; open on 2.38; keep the graft file
// after a failure, or after an interrupt; leave out the base's own line, a side's line, or `GIT_SHALLOW_FILE`; start the older way, or the merge
// with --merge-base, in the caller's folder; give the second the path the layer was given; ask for no usable path below 2.40 alone; give the older way theirs and then ours.
it.effect.prop(
  "P13 the version for merges: every git a layer opens on merges, and 2.38 is the newest it does not open on; every merge starts in /, on the full path of the git directory, and none runs when git printed no usable path; 2.39 runs merge-tree without --merge-base, with a graft file that names the base as the only parent of each side, and git 2.40 and newer runs merge-tree --merge-base",
  { major: int(2, 12), minor: int(0, 150), patch: int(0, 20) },
  ({ major, minor, patch }) =>
    Effect.gen(function* () {
      const id = (letter: string): CommitId.CommitId => commitIdFrom(letter.repeat(40));
      const commits = [id("a"), id("b"), id("c")] as const;
      const shapes = graftShapes(...commits);
      const tree = "d".repeat(40);

      const cases: ReadonlyArray<readonly [number, number, number]> = [
        [major, minor, patch],
        [2, 38, 9],
        [2, 39, 0],
        [2, 39, 3],
        [2, 40, 0],
        [2, 40, 1],
        [2, 100, 0],
        [3, 0, 0],
        [10, 0, 0],
      ];

      for (const [ma, mi, pa] of cases) {
        for (const label of LABELS) {
          if (!isNewEnough(ma, mi)) {
            const place = `${label} ${ma}.${mi}.${pa} does not open`;
            const opening = open((call) =>
              call.verb === "version"
                ? { code: 0, stdout: versionText(label, ma, mi, pa) }
                : script(commits, 200)(call),
            );
            expectFailure(
              yield* Effect.flip(opening),
              Repository.GitTooOld,
              { needs: "2.39" },
              place,
            );
            continue;
          }

          const flagged = takesMergeBase(ma, mi);
          const disk = heldDisk();
          let ending: (typeof ENDINGS)[number] = "tree";
          let grafts: string | undefined;

          const { repo, stand } = yield* open(
            (call) => {
              switch (call.verb) {
                case "version":
                  return { code: 0, stdout: versionText(label, ma, mi, pa) };
                case "rev-parse":
                  return { code: 0, stdout: `${GIT_DIR}\n` };
                case "merge-tree":
                  grafts = disk.files.get(call.env["GIT_GRAFT_FILE"] ?? "");

                  return endingReply(ending, tree);
                default:
                  return script(commits, 200)(call);
              }
            },
            {},
            undefined,
            undefined,
            disk.layer,
          );

          // Every shape and every ending on one opened layer; the drawn version and the two other forms of a version take the plain merge alone.
          const every = label === "plain" && ma === 2 && (mi === 39 || mi === 40);

          for (const shape of every ? shapes : shapes.slice(0, 1)) {
            for (const each of every ? ENDINGS : ENDINGS.slice(0, 1)) {
              const place = `${label} ${ma}.${mi}.${pa}, ${shape.label}, ${each}`;
              const [mergeBase, ours, theirs] = shape.merge;
              ending = each;
              grafts = undefined;
              const before = (yield* stand.calls).length;

              const asking = Effect.result(repo.mergeTrees({ mergeBase, ours, theirs }));
              const answer = yield* each === "hang"
                ? Effect.gen(function* () {
                    const fiber = yield* Effect.forkChild(asking);
                    yield* settle;
                    yield* TestClock.adjust("10 seconds");

                    return yield* Fiber.join(fiber);
                  })
                : asking;
              const ran = (yield* stand.calls).slice(before);

              expect(
                ran.map((call) => call.args),
                `${place}: the commands`,
              ).toEqual([[...START, ...CHECK], mergeArgs(flagged, { mergeBase, ours, theirs })]);

              const [, merge] = ran;
              const file = merge?.env["GIT_GRAFT_FILE"];

              expect(merge?.cwd, `${place}: the start folder`).toBe("/");
              expect(merge?.env, `${place}: the environment`).toEqual({
                PATH: "/usr/bin:/bin",
                ...PINNED,
                ...(flagged ? {} : { GIT_GRAFT_FILE: file, GIT_SHALLOW_FILE: "" }),
              });

              if (!flagged) {
                expect(file, `${place}: the graft file is in the repository`).toMatch(
                  /^\/work\/repo\.git\/kalfa-fetch-[^/]+\/[^/]+$/,
                );
              }

              expect(grafts, `${place}: the graft file as git reads it`).toBe(
                flagged ? undefined : shape.lines.map((line) => `${line}\n`).join(""),
              );
              expect([...disk.folders], `${place}: no folder is left`).toEqual([]);

              switch (each) {
                case "tree":
                  expect(Result.isSuccess(answer) ? answer.success : answer, place).toBe(tree);
                  break;
                case "conflict":
                  expectFailure(
                    answerFailure(answer, place),
                    Repository.Conflict,
                    { paths: ["clash"] },
                    place,
                  );
                  break;
                case "exit":
                  unavailable(
                    answerFailure(answer, place),
                    Repository.Exited,
                    { code: 128 },
                    place,
                  );
                  break;
                case "hang":
                  expectFailure(answerFailure(answer, place), Repository.TimedOut, {}, place);
                  break;
              }
            }
          }
        }
      }

      // A git directory whose name holds a line break prints no path that can be read back, so no merge starts, on any git.
      for (const version of ["2.39.3", "2.40.1", "2.55.0"]) {
        const place = `${version}, no usable path`;
        const { repo, stand } = yield* open((call) =>
          call.verb === "version"
            ? { code: 0, stdout: `git version ${version}\n` }
            : call.verb === "rev-parse"
              ? { code: 0, stdout: "/work/two\nlines.git\n" }
              : script(commits, 200)(call),
        );
        const [mergeBase, ours, theirs] = commits;
        unavailable(
          yield* mustFail(repo.mergeTrees({ mergeBase, ours, theirs }), place),
          Repository.Unreadable,
          {},
          place,
        );
        expect(
          (yield* stand.calls).map((call) => call.verb),
          `${place}: no merge ran`,
        ).not.toContain("merge-tree");
      }
    }),
  { arbitrary: { runs: 200, seed: 119120 } },
);

// What git 2.39 prints on each merge that is given a graft file, whatever `advice.graftFileDeprecated` says, before anything else. The empty
// `${""}` keeps a space off the end of a line, which this repository's `clean` job refuses.
const GRAFT_HINT = `hint: Support for <GIT_DIR>/info/grafts is deprecated
hint: and will be removed in a future Git version.
hint: ${""}
hint: Please use "git replace --convert-graft-file"
hint: to convert the grafts into replace refs.
hint: ${""}
hint: Turn this message off by running
hint: "git config advice.graftFileDeprecated false"
`;

const FATAL = "fatal: unable to read blob object 01e79c32a8c99c557f0757da7cb6d65b3414466d\n";

// The most whole characters of `text` that fit in `most` bytes: what an error keeps of a reason that stands alone.
const firstWhole = (text: string, most: number): string => {
  let kept = "";

  for (const character of text) {
    if (Buffer.byteLength(kept + character) > most) {
      break;
    }

    kept += character;
  }

  return kept;
};

// One repository on a git 2.39.3 whose merge fails with the stderr it is given, and the text the adapter's error keeps of it.
const failingMerge = (bytes: number) =>
  Effect.gen(function* () {
    const commits = ["a", "b", "c"].map((letter) => letter.repeat(40));
    let stderr: ReadonlyArray<string | Uint8Array> = [];
    const { repo } = yield* open(
      (call) =>
        call.verb === "version"
          ? { code: 0, stdout: "git version 2.39.3\n" }
          : call.verb === "rev-parse"
            ? { code: 0, stdout: `${GIT_DIR}\n` }
            : call.verb === "merge-tree"
              ? { code: 128, stderr }
              : script(commits, 1)(call),
      { bytes },
      undefined,
      undefined,
      heldDisk().layer,
    );
    const [mergeBase, ours, theirs] = ["a", "b", "c"].map((letter) =>
      commitIdFrom(letter.repeat(40)),
    ) as [CommitId.CommitId, CommitId.CommitId, CommitId.CommitId];

    return (chunks: ReadonlyArray<string | Uint8Array>, wanted: string, place: string) =>
      Effect.gen(function* () {
        stderr = chunks;
        unavailable(
          yield* mustFail(repo.mergeTrees({ mergeBase, ours, theirs }), place),
          Repository.Exited,
          { code: 128, stderr: wanted },
          place,
        );
      });
  });

// Plant (P29): cut to the limit first and drop the hint after; drop every `hint:` line; put `advice.graftFileDeprecated=false` back in place of the drop;
// read only some bytes past the limit for the hint; forget what a chunk's end holds of a line's start.
it.effect(
  "P29 a merge git fails below 2.40 keeps git's own reason: the hint about graft files before it never takes a byte of the limit, wherever git's output is cut in two, and a line of the reason that says hint: stays",
  () =>
    Effect.gen(function* () {
      const reasons: ReadonlyArray<readonly [string, string]> = [
        ["a reason", FATAL],
        ["no reason", ""],
        ["a later line that starts with hint:", `error: no\nhint: try again\n${FATAL}`],
        ["hint: inside the first line", "fatal: hint: no\n"],
        ["a reason that starts as a hint does", "hint without a colon\n"],
        ["the start of a hint alone", "hin"],
        ["characters of two, three and four bytes", "\u00e9\u20ac\u{1F600} no\n"],
        ["an empty line first", `\n${GRAFT_HINT}`],
      ];
      const hintSize = Buffer.byteLength(GRAFT_HINT);

      for (const bytes of [1, 7, 60, hintSize - 1, 100_000]) {
        const fails = yield* failingMerge(bytes);

        for (const [label, reason] of reasons) {
          const wanted = firstWhole(reason, bytes);

          for (const hint of ["", GRAFT_HINT]) {
            const said = Buffer.from(hint + reason);
            const place = `${label}, ${hint === "" ? "no hint" : "after the hint"}, ${bytes} bytes kept`;
            yield* fails([said], wanted, `${place}, in one piece`);
            yield* fails(
              Array.from(said, (byte) => Uint8Array.of(byte)),
              wanted,
              `${place}, a byte at a time`,
            );

            // Every cut, at the two limits that a reason and the hint are on two sides of.
            for (let at = 1; (bytes === 7 || bytes === 60) && at < said.length; at++) {
              yield* fails(
                [said.subarray(0, at), said.subarray(at)],
                wanted,
                `${place}, cut at ${at}`,
              );
            }
          }
        }

        yield* fails(
          [...Array.from({ length: 1_000 }, () => GRAFT_HINT), FATAL],
          firstWhole(FATAL, bytes),
          `a thousand hints, ${bytes} bytes kept`,
        );
        yield* fails([GRAFT_HINT.trimEnd()], "", `a hint with no line end, ${bytes} bytes kept`);
      }
    }),
);

it.effect.prop(
  "P29 property: whatever git says after the hint, and wherever its output is cut, the kept text is what the same words alone give",
  {
    lines: Arbitrary.array(
      Arbitrary.schema(
        Schema.Literals(["", "hint: x", "hint:", "hint", " hint: x", "fatal: \u20ac", "\u{1F600}"]),
      ),
      { minLength: 0, maxLength: 6 },
    ),
    ended: Arbitrary.schema(Schema.Boolean),
    hints: int(0, 2),
    bytes: int(1, 40),
    cuts: Arbitrary.array(int(1, 60), { minLength: 0, maxLength: 12 }),
  },
  ({ lines, ended, hints, bytes, cuts }) =>
    Effect.gen(function* () {
      // Leading `hint:` lines are the hint's own, so the reason starts at the first line that is none.
      const from = lines.findIndex((line) => !line.startsWith("hint:"));
      const reason = from === -1 ? "" : lines.slice(from).join("\n") + (ended ? "\n" : "");
      const said = Buffer.from(
        GRAFT_HINT.repeat(hints) + lines.join("\n") + (ended && lines.length > 0 ? "\n" : ""),
      );
      const chunks: Array<Uint8Array> = [];
      let at = 0;

      for (const cut of cuts) {
        chunks.push(said.subarray(at, at + cut));
        at += cut;
      }

      const fails = yield* failingMerge(bytes);
      yield* fails(
        [...chunks, said.subarray(at)],
        firstWhole(reason, bytes),
        JSON.stringify(reason),
      );
    }),
  { arbitrary: { runs: 300, seed: 119120 } },
);
