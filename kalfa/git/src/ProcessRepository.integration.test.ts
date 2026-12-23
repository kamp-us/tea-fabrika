import * as NodeServices from "@effect/platform-node/NodeServices";
// The git-binary adapter on the real git binary (I1 to I20). Real git runs in temp folders, so this file runs
// only in CI's full run and in a cloud box, never on the laptop (the host's test config refuses it by name).
// A stand-in cannot do this job: these laws are the proof that `/process` answers what `/memory` answers and
// that the parser reads what real git writes.
import { expect, it } from "@effect/vitest";
import { Effect, Match, Option, Predicate, Result, Schema, Tracer } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as FileSystem from "effect/FileSystem";
import type { ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";

import * as Commit from "./Commit.ts";
import * as CommitEditTest from "./CommitEdit.test-support.ts";
import * as CommitEdit from "./CommitEdit.ts";
import * as CommitId from "./CommitId.ts";
import * as Credentials from "./Credentials.ts";
import * as Diff from "./Diff.ts";
import * as FetchTest from "./Fetch.test-support.ts";
import {
  AGAINST_GIT_CLASSES,
  GIT_DROPS,
  committerFrom,
  rebaseCarrier,
  refsModel,
  TREE_CARRIER_CLASSES,
  againstGitCarrier,
  editCarrier,
  readCarrier,
  shapes,
  textureArb,
  treeCarrier,
  treeEditCarrier,
  type Committer,
  type FlatSignature,
  type History,
  type Texture,
} from "./History.test-support.ts";
import { byBytes } from "./internal/object.ts";
import { editFrom, encodeCommit, flatAt, numAt, traced } from "./Laws.test-support.ts";
import * as MemoryRepository from "./MemoryRepository.ts";
import { memorySubject } from "./MemorySeed.test-support.ts";
import * as MergeCommitTest from "./MergeCommit.test-support.ts";
import {
  BASE,
  changed,
  CHANGES,
  commitTrees,
  DRIVER,
  expectSame,
  MEETING_LABELS,
  namedMerges,
  onTwoGits,
  shapedMerges,
} from "./OlderMerge.test-support.ts";
import {
  bareRepository,
  fastImport,
  git,
  gitIn,
  importCommit,
  openRepository,
  pathSaying,
  processFetchSubject,
  processSubject,
  setConfigTable,
  underPath,
  workingCopy,
} from "./ProcessSeed.test-support.ts";
import * as Ref from "./Ref.ts";
import { COMMITTER, expectFailure } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import * as RepositoryTest from "./RepositoryTest.test-support.ts";
import * as Tree from "./Tree.ts";

const commitIdFrom = (text: string): CommitId.CommitId =>
  Schema.decodeUnknownSync(CommitId.CommitId)(text);

const refNameFrom = (text: string): Ref.RefName => Schema.decodeUnknownSync(Ref.RefName)(text);

const settings = RepositoryTest.settings();

const failure = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<E, never, R> =>
  Effect.flip(effect).pipe(Effect.orDie);

const bytes = (...parts: ReadonlyArray<string | Uint8Array>): Uint8Array => {
  const encoder = new TextEncoder();
  const chunks = parts.map((part) => (Predicate.isString(part) ? encoder.encode(part) : part));
  const out = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let at = 0;

  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }

  return out;
};

const ADA = "Ada <ada@example.test> 1700000000 +0000";

// I1 runs the shared laws on real git, 6 runs each, over bare repositories the seeder fills with files. The whole file must end inside
// the CI step's 17 minutes on a slow runner: 10 runs took 575 s on a fast one and past 1000 s on a slow one before the edit laws came, which
// ended the step with the merge commit's laws not yet run. /memory runs the same laws at 100.
// Plant: each S law's plant, run once on `/process`.
RepositoryTest.suite("process", processSubject, { runs: 6, timeout: 1_800_000 });

MergeCommitTest.suite("process", processSubject, { runs: 6, timeout: 1_800_000 });

// I1 for the commit edit helper (S34, S35, S49 to S52), the same laws as on `/memory`, over real bare repositories.
CommitEditTest.suite("process", processSubject, { runs: 6, timeout: 1_800_000 });

// I1 for fetch (F1 to F9), the same laws as on `/memory`, over two real bare repositories each, a remote and a local one, at 3 runs. This file is
// refused on the laptop by its name, so none of the plants below was run here: CI runs them, one edit of ProcessRepository.ts at a time, each
// undone after its run, and each must turn the named law red. The suite's time is not measured here either; the lead's proof run measures it
// and cuts the runs past 850 s of this file's 1020 s step.
// Plant (F1): read back with `refs/fetched/${under}*` as the `for-each-ref` pattern, so `<under>-2` is answered; fetch `+${under}/*:refs/fetched/${under}/*`,
// so the exact ref is missing; fetch `+refs/heads/*:refs/fetched/refs/heads/*`, so a ref outside the branches is missing; read back the exact ref only,
// so a folder is missing; answer only the refs whose commit the repository lacked.
// Plant (F2): fetch with git's default mapping, `+${under}*:${under}*`, so the local branch moves; run the transfer with `run` (the repository's own
// `--git-dir`) in place of `there`, so the scratch refs land in the repository; drop the `shallow` question and fetch into a repository that is shallow.
// Plant (F3): pass `remote.name` as the URL of a named remote, so git reads `origin` as a path; read an unknown name as a URL; map `FetchFailed` to `[]`;
// look a URL up among the names first.
// Plant (F4): drop `--update-shallow` from the transfer flags, so a cut remote answers without its ref; drop `whole(there)`, so a cut remote answers;
// count with `>=` in place of `>`, so exactly the limit fails; skip the repository's shallow question, so the transfer runs and fails `FetchFailed`.
// Plant (F5): keep each answer by URL and `under` in the layer. Plant (F6): fetch before the slot is asked. Plant (F7): put the user name in a span,
// a log line or `FetchFailed.stderr`. Plant (F8): put the URL in the span; write `fetch` with `Effect.fnUntraced`. Plant (F9): rename the pack into the
// repository before the shallow check and the limit check, so a commit of a fetch that failed `HistoryTooShort` or `TooMany` reads back.
// Plant (F21), on real git, each red on its own hold: leave the stow inside the time limit, as it was before ticket 2385, so a limit that fires after the listing or a
// rename answers `TimedOut`, red at `listing`, `pack`, `rev` and `idx`, with a `.pack` and no `.idx` and garbage 1 at `pack`; drop `pack.writeReverseIndex=true` from the transfer's pins, so on a git before 2.41 no `.rev` is written, the `rev` hold is never
// reached and the law says so. F19 and F20 hold the rename order, not this law. The holds are the real file system wrapped in ProcessSeed.test-support.ts: the k-th call of a kind runs, then waits for the law to open it.
FetchTest.suite("process", processFetchSubject, { runs: 3, timeout: 1_800_000 });

const signature = (flat: FlatSignature): Commit.Signature =>
  new Commit.Signature({
    name: flat.name,
    email: flat.email,
    at: { seconds: flat.seconds, offset: flat.offset },
  });

/** The ids the memory store gives a history's commits and trees: what git must give too. */
const memoryIds = (
  history: History,
): Effect.Effect<
  { readonly ids: ReadonlyArray<string>; readonly trees: ReadonlyArray<string> },
  never,
  Digest.Digest
> =>
  Effect.gen(function* () {
    let store = MemoryRepository.empty;
    const ids: Array<CommitId.CommitId> = [];
    const trees: Array<Tree.TreeId> = [];

    for (const node of history.nodes) {
      const files = new Map(
        node.files.map((file) => [
          Schema.decodeUnknownSync(Tree.Path)(file.path),
          { mode: Schema.decodeUnknownSync(Tree.Mode)(file.mode), content: file.content },
        ]),
      );

      const made = yield* Effect.orDie(MemoryRepository.tree(store, files));

      const commit = yield* MemoryRepository.commit({
        tree: made.id,
        parents: node.parents.map((parent) => ids[parent] ?? commitIdFrom("0".repeat(40))),
        author: signature(node.author),
        committer: signature(node.committer),
        message: node.message,
      });

      store = yield* Effect.orDie(Effect.fromResult(MemoryRepository.add(made.store, commit)));
      ids.push(commit.id);
      trees.push(made.id);
    }

    return { ids, trees };
  });

// Plant (I5): each of M3's plants, run once: sort a tree's entries as plain strings; write every path into one flat tree;
// write a link as `100644`; hash a file's content after decoding it as text; keep a tree's files in a plain object.
it.effect.prop(
  "I5 scenario: memory and git give each commit of a generated history the same commit id and the same tree id",
  { texture: textureArb },
  ({ texture }) =>
    Effect.gen(function* () {
      const made = treeCarrier(texture);
      expect(made.classes, "the generator reaches every tree class").toEqual(TREE_CARRIER_CLASSES);

      const histories = [...shapes(texture), { label: "tree carrier", history: made.history }];

      for (const { label, history } of histories) {
        const memory = yield* memoryIds(history);

        const real = yield* Effect.scoped(
          Effect.map(processSubject.seed(history, settings), (seeded) => ({
            ids: seeded.ids,
            trees: seeded.trees,
          })),
        );

        expect(real.ids, `${label}: commit ids`).toEqual(memory.ids);
        expect(real.trees, `${label}: tree ids`).toEqual(memory.trees);
      }
    }).pipe(Effect.provide(Digest.layerWebCrypto)),
  { arbitrary: { runs: 10, seed: 119120 }, timeout: 1_800_000 },
);

// Plant (I2): decode with replacement, so the latin-1 message reads as text.
it.effect(
  "I2 scenario: a commit memory cannot hold, a message in latin-1 under an encoding header, is UnreadableCommit",
  () =>
    Effect.gen(function* () {
      const dir = yield* bareRepository;

      const [first] = yield* fastImport(
        dir,
        bytes(
          "commit refs/heads/main\nmark :1\n",
          `author ${ADA}\ncommitter ${ADA}\nencoding ISO-8859-1\n`,
          "data 5\n",
          new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x0a]),
          "\n\n",
        ),
      );

      const repo = yield* openRepository(dir, settings);
      const id = commitIdFrom(first ?? "");
      expectFailure(
        yield* failure(repo.readCommit(id)),
        Repository.UnreadableCommit,
        { id, reason: "message" },
        "readCommit",
      );
      expectFailure(
        yield* failure(repo.walk({ include: [id], exclude: [] })),
        Repository.UnreadableCommit,
        { id, reason: "message" },
        "walk",
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

// Plant (I3): skip refs that are not commits.
it.effect(
  "I3 scenario: a real annotated tag and a symbolic ref under the asked name fail readRefs with RefNotCommit",
  () =>
    Effect.gen(function* () {
      const dir = yield* bareRepository;

      const [first] = yield* fastImport(
        dir,
        bytes(
          "commit refs/heads/main\nmark :1\n",
          `author ${ADA}\ncommitter ${ADA}\n`,
          "data 3\nhi\n\n",
        ),
      );

      yield* git(dir, [
        "-c",
        "user.name=Ada",
        "-c",
        "user.email=ada@example.test",
        "tag",
        "-a",
        "-m",
        "tagged",
        "annotated",
        first ?? "",
      ]);
      yield* git(dir, ["symbolic-ref", "refs/heads/alias", "refs/heads/main"]);
      const repo = yield* openRepository(dir, settings);
      expectFailure(
        yield* failure(repo.readRefs(refNameFrom("refs/tags/annotated"))),
        Repository.RefNotCommit,
        { ref: "refs/tags/annotated", points: "tag" },
        "an annotated tag",
      );
      expectFailure(
        yield* failure(repo.readRefs(refNameFrom("refs/heads/alias"))),
        Repository.RefNotCommit,
        { ref: "refs/heads/alias", points: "symbolic" },
        "a symbolic ref",
      );
      expectFailure(
        yield* failure(repo.readRefs(refNameFrom("refs/heads"))),
        Repository.RefNotCommit,
        {},
        "a folder holding a symbolic ref",
      );
      expect(
        (yield* repo.readRefs(refNameFrom("refs/heads/main"))).map((ref) => ref.name),
        "the plain branch",
      ).toEqual(["refs/heads/main"]);
    }).pipe(Effect.provide(NodeServices.layer)),
);

// Plant (I4): let `rev-parse` find a repository above the path (no `--git-dir`), so the empty folder inside
// a checkout opens.
it.effect(
  "I4 scenario: the layer opens on a real bare repository and records git's version; an empty folder is NoRepository",
  () =>
    Effect.gen(function* () {
      const bare = yield* bareRepository;
      const spans: Array<Tracer.NativeSpan> = [];

      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);

          return span;
        },
      });

      yield* openRepository(bare, settings).pipe(Effect.withTracer(tracer));
      const open = spans.filter((span) => span.name === "git.open");
      expect(open.length, "one git.open span").toBe(1);
      expect(
        String(open[0]?.attributes.get("kalfa.git.version")),
        "the version git printed",
      ).toMatch(/\d+\.\d+/);

      const fs = yield* FileSystem.FileSystem;
      const empty = yield* fs.makeTempDirectoryScoped();
      expectFailure(
        yield* failure(openRepository(empty, settings)),
        Repository.NoRepository,
        {},
        "an empty folder",
      );
      // An empty folder inside a repository: only `--git-dir` stops git from finding the one above it.
      yield* fs.makeDirectory(`${bare}/empty`);
      expectFailure(
        yield* failure(openRepository(`${bare}/empty`, settings)),
        Repository.NoRepository,
        {},
        "an empty folder inside a repository",
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

const idAt = (ids: ReadonlyArray<CommitId.CommitId>, index: number): CommitId.CommitId => {
  const id = ids[index];

  if (id === undefined) {
    throw new Error(`the seeder gave no id for commit ${index}`);
  }

  return id;
};

// Built when it is called, so this file loads before the product names exist.
const encodeDiff = (files: Diff.Diff) => Schema.encodeSync(Schema.Array(Diff.FileChange))(files);

/** What `diff` came to as plain data: the files, or the failure's tag and the path it names. */
const diffOutcome = (
  repo: Repository.Repository["Service"],
  from: CommitId.CommitId,
  to: CommitId.CommitId,
) =>
  Effect.map(Effect.result(repo.diff(from, to)), (result) =>
    Result.isSuccess(result)
      ? { files: encodeDiff(result.success) }
      : {
          failure: result.failure._tag,
          path: "path" in result.failure ? result.failure.path : undefined,
        },
  );

const patchIdOrUndefined = (
  repo: Repository.Repository["Service"],
  from: CommitId.CommitId,
  to: CommitId.CommitId,
) => Effect.map(repo.patchId(from, to), Option.getOrUndefined);

// Plant (I8): run porcelain `git diff` in place of `diff-tree`, which reads `diff.noprefix` and `diff.orderFile`; drop
// `--verbatim`, which `patchid.stable` would change; leave `--no-renames` out; run porcelain `git diff` for the patch of `diff`; drop
// `--no-ext-diff` or `--no-textconv` from it; leave a config line of the diff commands out of what the adapter reads, so git calls a
// one-line text edit `Binary files differ` (`core.bigFileThreshold` and `core.attributesFile` each do it on git 2.40.1). The ids and
// the diffs of every edit of the generator, asked of one bare repository, are the same before and after its config gets the six lines.
it.effect.prop(
  "I8 scenario: a repository's own config steers nothing: diff.noprefix, diff.orderFile, diff.algorithm=patience, patchid.stable=true, core.bigFileThreshold=3 and an attributes file that marks every file binary change no patch id and no diff",
  { texture: textureArb },
  ({ texture }) =>
    Effect.gen(function* () {
      const carrier = editCarrier(texture);

      yield* Effect.scoped(
        Effect.gen(function* () {
          const seeded = yield* processSubject.seed(carrier.history, settings);
          const [dir] = seeded.hidden;

          if (dir === undefined) {
            return yield* Effect.die("the seeder gave no repository folder");
          }

          const ids = () =>
            Effect.forEach(
              carrier.cases,
              (each) =>
                patchIdOrUndefined(
                  seeded.repository,
                  idAt(seeded.ids, each.from),
                  idAt(seeded.ids, each.to),
                ),
              { concurrency: 1 },
            );

          const diffs = () =>
            Effect.forEach(
              carrier.cases,
              (each) =>
                diffOutcome(
                  seeded.repository,
                  idAt(seeded.ids, each.from),
                  idAt(seeded.ids, each.to),
                ),
              { concurrency: 1 },
            );

          const without = yield* ids();
          const diffsWithout = yield* diffs();
          const fs = yield* FileSystem.FileSystem;
          // A file that puts the paths ending in 0 first, which a porcelain diff would follow.
          yield* fs.writeFileString(`${dir}/order`, "*0\n");
          // Every file binary, which git reads from the repository's own config as it reads a global attributes file.
          yield* fs.writeFileString(`${dir}/attributes`, "* binary\n");

          for (const [key, value] of [
            ["diff.noprefix", "true"],
            ["diff.orderFile", `${dir}/order`],
            ["diff.algorithm", "patience"],
            ["patchid.stable", "true"],
            ["core.bigFileThreshold", "3"],
            ["core.attributesFile", `${dir}/attributes`],
          ] as const) {
            yield* git(dir, ["config", key, value]);
          }

          expect(yield* ids(), "the same ids with the six config lines").toEqual(without);
          expect(yield* diffs(), "the same diffs with the six config lines").toEqual(diffsWithout);
          expect(
            without.filter((id) => id !== undefined).length,
            "the edits have ids",
          ).toBeGreaterThan(20);

          expect(
            diffsWithout.filter((each) => "files" in each && each.files.length > 0).length,
            "the edits have diffs",
          ).toBeGreaterThan(20);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: 5, seed: 119120 }, timeout: 300_000 },
);

const GITLINK_A = "a".repeat(40);

const GITLINK_B = "b".repeat(40);

// Plant (I9): ask `cat-file` the size of a gitlink's id, so `patchId` fails on the submodule; leave the file side of a `T` entry
// out of the sizes, so the file made a submodule is not counted; read 160000 as a file in `diff`, so it answers; check the size before
// the submodule in `diff`, so the file made a submodule is `DiffTooLarge`.
it.effect(
  "I9 scenario: a commit with a submodule entry gets a patch id on real git, which follows the submodule's commit, even when the diff limit is one byte, a file made a submodule counts the file's bytes, and diff over any of them fails with NotAFile naming it before the size limit",
  () =>
    Effect.gen(function* () {
      const dir = yield* bareRepository;

      const commit = (mark: number, parent: number | undefined, change: string): Uint8Array =>
        bytes(
          `commit refs/heads/main\nmark :${mark}\n`,
          `author ${ADA}\ncommitter ${ADA}\n`,
          "data 2\nc",
          String(mark),
          "\n",
          parent === undefined ? "" : `from :${parent}\n`,
          change,
          "\n",
        );

      const [c0, c1, c2, c3, c4] = yield* fastImport(
        dir,
        bytes(
          commit(1, undefined, "M 100644 inline a\ndata 2\nx\n\n"),
          commit(2, 1, `M 160000 ${GITLINK_A} sub\n`),
          commit(3, 2, `M 160000 ${GITLINK_B} sub\n`),
          commit(4, 2, ""),
          // The file `a` becomes a submodule: one `T` entry, whose file side is 2 bytes.
          commit(5, 1, `M 160000 ${GITLINK_B} a\n`),
        ),
      );

      const repo = yield* openRepository(dir, RepositoryTest.settings({ files: 1, diff: 1 }));
      const [id0, id1, id2, id3, id4] = [c0, c1, c2, c3, c4].map((id) => commitIdFrom(id ?? ""));

      if (
        id0 === undefined ||
        id1 === undefined ||
        id2 === undefined ||
        id3 === undefined ||
        id4 === undefined
      ) {
        return yield* Effect.die("fast-import gave fewer commits");
      }

      const added = yield* patchIdOrUndefined(repo, id0, id1);
      const moved = yield* patchIdOrUndefined(repo, id1, id2);
      const addedOther = yield* patchIdOrUndefined(repo, id0, id2);

      expect(added, "a submodule added has an id").toBeDefined();
      expect(moved, "a submodule moved to another commit has an id").toBeDefined();
      expect(added, "another commit in the submodule is another change").not.toBe(moved);
      expect(addedOther, "the same submodule at another commit added is another change").not.toBe(
        added,
      );
      expect(
        yield* patchIdOrUndefined(repo, id1, id3),
        "a commit with the same files is no change",
      ).toBeUndefined();

      // A file made a submodule: the file's bytes count against the one-byte limit, though the other side is a submodule.
      const error = yield* Effect.flip(repo.patchId(id0, id4));
      expectFailure(
        error,
        Repository.DiffTooLarge,
        { most: 1 },
        "a file made a submodule is over a diff limit of one byte",
      );

      // A diff answers files and lines, and a submodule is neither: it names the submodule's path, with the size limit at one byte
      // and the files limit at one, so the check that names it comes before the size and after the count.
      const diffs: ReadonlyArray<readonly [string, CommitId.CommitId, CommitId.CommitId]> = [
        ["a submodule added", id0, id1],
        ["a submodule moved to another commit", id1, id2],
        ["a file made a submodule", id0, id4],
      ];

      for (const [label, from, to] of diffs) {
        const named = yield* Effect.flip(repo.diff(from, to));
        expectFailure(
          named,
          Repository.NotAFile,
          { path: label === "a file made a submodule" ? "a" : "sub", holds: "submodule" },
          label,
        );
      }

      expect(
        yield* repo.diff(id1, id3),
        "a commit with the same files is no change, whatever the submodule",
      ).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
);

// Plant (I6): drop `--no-deref` from `update-ref`, so git follows the symbolic ref and moves its target.
it.effect(
  "I6 scenario: moveRef of a symbolic ref whose target is at `from` makes it a plain ref at `to` and leaves the target where it was",
  () =>
    Effect.gen(function* () {
      const dir = yield* bareRepository;

      const [first, second] = yield* fastImport(
        dir,
        bytes(
          "commit refs/heads/main\nmark :1\n",
          `author ${ADA}\ncommitter ${ADA}\n`,
          "data 3\nhi\n\n",
          "commit refs/heads/other\nmark :2\n",
          `author ${ADA}\ncommitter ${ADA}\n`,
          "data 3\nyo\n\n",
        ),
      );

      yield* git(dir, ["symbolic-ref", "refs/heads/alias", "refs/heads/main"]);
      const repo = yield* openRepository(dir, settings);
      const [x, y] = [commitIdFrom(first ?? ""), commitIdFrom(second ?? "")];

      yield* repo.moveRef({ ref: refNameFrom("refs/heads/alias"), from: Option.some(x), to: y });

      const listed = yield* git(dir, [
        "for-each-ref",
        "--format=%(refname)|%(objectname)|%(symref)",
      ]);

      expect(
        listed.trim().split("\n").toSorted(),
        "the alias is a plain ref at `to`, the target is where it was",
      ).toEqual([`refs/heads/alias|${y}|`, `refs/heads/main|${x}|`, `refs/heads/other|${y}|`]);
    }).pipe(Effect.provide(NodeServices.layer)),
);

/** One commit of a hand-made history: its first parent by index, and its files as path, text and mode. */
interface Made {
  readonly parent: number | undefined;
  readonly files: ReadonlyArray<readonly [path: string, text: string, mode?: string]>;
}

/** A fast-import stream of the commits, each holding exactly its files, on a branch of its own. */
const madeStream = (made: ReadonlyArray<Made>): Uint8Array =>
  bytes(
    ...made.flatMap((each, i): ReadonlyArray<string | Uint8Array> => [
      each.parent === undefined ? "reset refs/seed/tmp\n" : "",
      `commit refs/seed/tmp\nmark :${i + 1}\nauthor ${ADA}\ncommitter ${ADA}\ndata 2\nm\n\n`,
      each.parent === undefined ? "" : `from :${each.parent + 1}\n`,
      "deleteall\n",
      ...each.files.flatMap(([path, text, mode]): ReadonlyArray<string> => [
        `M ${mode ?? "100644"} inline ${path}\ndata ${new TextEncoder().encode(text).length}\n${text}\n`,
      ]),
      "\n",
    ]),
    "reset refs/seed/tmp\n\n",
  );

/** A real bare repository holding the commits (`ours` is the second, `theirs` the third), and the service on it. */
const mergedRepository = (
  made: ReadonlyArray<Made>,
  config: ReadonlyArray<readonly [string, string]> = [],
) =>
  Effect.gen(function* () {
    const dir = yield* bareRepository;
    const ids = (yield* fastImport(dir, madeStream(made))).map(commitIdFrom);

    for (const [key, value] of config) {
      yield* git(dir, ["config", key, value]);
    }

    const [mergeBase, ours, theirs] = ids;

    if (mergeBase === undefined || ours === undefined || theirs === undefined) {
      return yield* Effect.die("fast-import gave fewer than three commits");
    }

    return { dir, merge: { mergeBase, ours, theirs }, repo: yield* openRepository(dir, settings) };
  });

const LINES = Array.from(
  { length: 10 },
  (_, i) => `line ${i + 1} of a file long enough for git to see it again\n`,
);

// vector: git's own answers where `/memory`, which merges whole files, answers differently. Plant (I7): set
// `merge.directoryRenames=true` in the repository's own config and drop the three `-c merge.*` pins, so the folder move
// comes back as a clean tree and not a conflict; read the files by whole file, so the by-line case is a conflict; let a
// mode change and a content change conflict. (git 2.40.1's `merge-tree` ignores `merge.renames` in a repository's config,
// so that pin is held by P5 alone.)
it.effect(
  "I7 scenario: on real git a merge goes by line, takes a mode change and a content change together, follows a rename, reports a folder move as a conflict whatever the repository's own config says, and moves a file that stands where a folder is wanted",
  () =>
    Effect.gen(function* () {
      // 1. Ours changes the first line and theirs the last: git merges the lines, `/memory` would conflict.
      const byLine = yield* mergedRepository([
        { parent: undefined, files: [["f", "a\nb\nc\n"]] },
        { parent: 0, files: [["f", "A\nb\nc\n"]] },
        { parent: 0, files: [["f", "a\nb\nC\n"]] },
      ]);

      const lines = yield* byLine.repo.mergeTrees(byLine.merge);
      expect(
        yield* git(byLine.dir, ["cat-file", "-p", `${lines}:f`]),
        "by line: both changes are in the file",
      ).toBe("A\nb\nC\n");

      // 2. Ours makes the file executable and theirs changes its content: git takes both, `/memory` would conflict.
      const both = yield* mergedRepository([
        { parent: undefined, files: [["f", "1\n"]] },
        { parent: 0, files: [["f", "1\n", "100755"]] },
        { parent: 0, files: [["f", "2\n"]] },
      ]);

      const taken = yield* both.repo.mergeTrees(both.merge);
      expect(
        yield* git(both.dir, ["ls-tree", "--format=%(objectmode) %(path)", taken]),
        "mode",
      ).toBe("100755 f\n");
      expect(yield* git(both.dir, ["cat-file", "-p", `${taken}:f`]), "content").toBe("2\n");

      // 3. Ours renames the file and theirs changes it: git follows the rename, even when the repository's own config
      // turns rename detection off. `/memory` sees a change against a delete.
      const [first, ...rest] = LINES;

      const renamed = yield* mergedRepository(
        [
          { parent: undefined, files: [["a", LINES.join("")]] },
          { parent: 0, files: [["b", LINES.join("")]] },
          { parent: 0, files: [["a", `${first?.toUpperCase() ?? ""}${rest.join("")}`]] },
        ],
        [["merge.renames", "false"]],
      );

      const followed = yield* renamed.repo.mergeTrees(renamed.merge);
      expect(
        yield* git(renamed.dir, ["ls-tree", "--name-only", followed]),
        "the file is at its new name",
      ).toBe("b\n");
      expect(
        yield* git(renamed.dir, ["cat-file", "-p", `${followed}:b`]),
        "with theirs' change",
      ).toBe(`${first?.toUpperCase() ?? ""}${rest.join("")}`);

      // 3b. Ours moves a folder and theirs adds a file to it: git reports the move as a conflict, naming the file at its new
      // place, even when the repository's own config says to move the file along, since every command pins the answer.
      const text = LINES.join("");

      const moved = yield* mergedRepository(
        [
          {
            parent: undefined,
            files: [
              ["d/x", text],
              ["d/y", `${text}y\n`],
            ],
          },
          {
            parent: 0,
            files: [
              ["e/x", text],
              ["e/y", `${text}y\n`],
            ],
          },
          {
            parent: 0,
            files: [
              ["d/x", text],
              ["d/y", `${text}y\n`],
              ["d/n", "n\n"],
            ],
          },
        ],
        [["merge.directoryRenames", "true"]],
      );

      expectFailure(
        yield* failure(moved.repo.mergeTrees(moved.merge)),
        Repository.Conflict,
        { paths: ["e/n"] },
        "a folder move",
      );

      // 4. Ours adds a file where theirs adds a folder: git moves the file to a name of its own and conflicts, naming that
      // name; `/memory` conflicts on both paths and writes no tree.
      const aside = yield* mergedRepository([
        { parent: undefined, files: [] },
        { parent: 0, files: [["a", "o\n"]] },
        { parent: 0, files: [["a/b", "t\n"]] },
      ]);

      const error = yield* failure(aside.repo.mergeTrees(aside.merge));
      expectFailure(error, Repository.Conflict, {}, "a file against a folder");

      if (Schema.is(Repository.Conflict)(error)) {
        expect(error.paths.length, "one path").toBe(1);
        expect(error.paths[0]?.startsWith("a~"), "the file moved to a name of its own").toBe(true);
      }

      // 5. The same one folder deeper: a file at `a/b` against a file at `a/b/c`.
      const deeper = yield* mergedRepository([
        { parent: undefined, files: [] },
        { parent: 0, files: [["a/b", "o\n"]] },
        { parent: 0, files: [["a/b/c", "t\n"]] },
      ]);

      const deep = yield* failure(deeper.repo.mergeTrees(deeper.merge));
      expectFailure(deep, Repository.Conflict, {}, "a file in a folder against a file below it");

      if (Schema.is(Repository.Conflict)(deep)) {
        expect(deep.paths.length, "one path").toBe(1);
        expect(deep.paths[0]?.startsWith("a/b~"), "the file moved to a name of its own").toBe(true);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

type ReadError =
  | Repository.NoSuchCommit
  | Repository.NotAFile
  | Repository.FileTooLarge
  | Repository.NotUtf8
  | Repository.GitUnavailable
  | Repository.TimedOut;

/** What a read came to, as text a law compares: the bytes, none, or the failure's tag and the fields it holds. */
const readOutcome = (
  read: Effect.Effect<Option.Option<Uint8Array | string>, ReadError>,
): Effect.Effect<string> =>
  Effect.map(Effect.result(read), (result) => {
    if (Result.isSuccess(result)) {
      const found = result.success;

      if (Option.isNone(found)) {
        return "none";
      }

      return Predicate.isString(found.value)
        ? `text:${found.value}`
        : `file:${Buffer.from(found.value).toString("base64")}`;
    }

    return Match.value(result.failure).pipe(
      Match.tag("NotAFile", (error) => `NotAFile ${error.path} ${error.holds}`),
      Match.tag("FileTooLarge", (error) => `FileTooLarge ${error.path} ${error.most}`),
      Match.tag("NotUtf8", (error) => `NotUtf8 ${error.path}`),
      Match.tag("NoSuchCommit", (error) => `NoSuchCommit ${error.id}`),
      Match.orElse((error) => error._tag),
    );
  });

// The reads of I10, one path drawn for each class, so every run holds a link, CRLF lines, text a filter would change, names outside
// ASCII, a file past 1000 bytes (all of them past `core.bigFileThreshold`), a file three folders deep, a path below a file and a
// folder. `readText` is asked of the text ones.
const CONFIG_READS: ReadonlyArray<readonly [label: string, text: boolean]> = [
  ["(d) a link at the path", false],
  ["(a) CRLF lines", true],
  ["(g) UTF-8 text with line breaks and wide characters", true],
  ["(a) names past U+024F, from U+E000 to U+FFFF and outside the Basic Multilingual Plane", true],
  ["(g) a CR and a NUL", true],
  ["(g) latin-1 bytes", true],
  ["(a) past 1000 bytes", false],
  ["(a) a file three folders deep beside a file at the top", false],
  ["(b) a path below a file", false],
  ["(c) a folder at the top", false],
];

/** What a failure of an edit or a commit is, as text a law compares: its tag and the fields it holds. */
const failureText = (error: CommitEditTest.CommitFailure): string =>
  Match.value(error).pipe(
    Match.tag("NotAFile", (failed) => `NotAFile ${failed.path} ${failed.holds}`),
    Match.tag("PathInTheWay", (failed) => `PathInTheWay ${failed.path} ${failed.other}`),
    Match.tag("FileTooLarge", (failed) => `FileTooLarge ${failed.path} ${failed.most}`),
    Match.tag("NoSuchCommit", (failed) => `NoSuchCommit ${failed.id}`),
    Match.orElse((failed) => failed._tag),
  );

/** What an edit came to, as text a law compares: the tree made or the commit as it reads, or the failure. */
const editOutcome = (
  edit: Effect.Effect<Tree.TreeId | typeof Commit.Commit.Encoded, CommitEditTest.CommitFailure>,
): Effect.Effect<string> =>
  Effect.map(Effect.result(edit), (result) => {
    if (Result.isFailure(result)) {
      return failureText(result.failure);
    }

    return Predicate.isString(result.success)
      ? `tree:${result.success}`
      : `commit:${JSON.stringify(result.success)}`;
  });

// The edits of I10, drawn by class from the edit carrier, and one more that holds text a filter would change: lines that end in CRLF and
// capital letters, which `core.autocrlf`, `core.eol` and the filter's `clean` command would turn into other bytes if git were asked to filter.
const CONFIG_EDITS = [
  "(k) several files in several folders in one call",
  "(k) the last file of three nested folders removed, so all three go",
  "(k) a file made a folder",
  "(m) an executable file replaced stays 100755",
  "(l) a file replaced with its own bytes",
  "(q) names on the object prototype",
] as const;

// Plant (I10): run `cat-file --filters --path=<path>` for a file's bytes, which `core.autocrlf` and the attributes file turn into
// other bytes, (w) red; give `ls-tree` the path as an argument, so `core.ignoreCase` and `core.precomposeUnicode` act, (w) red; run
// `hash-object` with `--path=<path>` and no `--no-filters`, so a new file's bytes and id change, (w) red; write a commit with
// `commit-tree`, so `i18n.commitEncoding` adds a header. The answers of the drawn reads and edits, asked of one bare repository, are the
// same before and after its config gets every key of the table, and the same as `/memory` gives for the same history. Under 200 git
// commands in a run: 10 reads, 4 edits and 2 commits, each asked twice on git.
it.effect.prop(
  "I10 scenario: a repository's own config steers no read and no edit: core.quotePath, core.precomposeUnicode, core.ignoreCase, core.autocrlf, core.eol, core.safecrlf, a filter, core.attributesFile, info/attributes, core.bigFileThreshold, i18n.commitEncoding, commit.gpgSign, user.* and the rest of the table change no answer of readFile, readText, editTree or commitEdit, and the answers are /memory's",
  { texture: textureArb },
  ({ texture }) =>
    Effect.gen(function* () {
      const carrier = readCarrier(texture);
      const edits = treeEditCarrier(texture);

      const drawn = CONFIG_READS.map(([label, text], k) => {
        const hits = carrier.cases.filter((each) => each.classes.includes(label));
        expect(hits.length, `the generator reaches ${label}`).toBeGreaterThan(0);

        return { each: hits[(texture.nums[k] ?? 0) % hits.length], text };
      });

      // Three edits by class, from a draw, and the edit that holds text a filter would change; a commit of a change, of no change and of a refusal.
      const classes = [0, 1, 2].map(
        (k) => CONFIG_EDITS[(texture.nums[k + 20] ?? 0) % CONFIG_EDITS.length],
      );

      const chosen = [
        ...classes.flatMap((label) =>
          edits.cases.filter((each) => each.classes.includes(label ?? "")).slice(0, 1),
        ),
        ...["(l) a file replaced with its own bytes", "(n) a link replaced"].flatMap((label) =>
          edits.cases.filter((each) => each.classes.includes(label)).slice(0, 1),
        ),
      ];

      const mixed = edits.history.nodes[edits.bases.mixed]?.files ?? [];
      const target = mixed.find((each) => each.mode === "100644")?.path ?? "none";
      const text = new TextEncoder().encode("Line One\r\nLINE Two\r\nMixed Case\r\n");

      const bait = {
        base: edits.bases.mixed,
        changes: [
          ["bait/Upper.txt", text],
          [target, text],
        ] as const,
      };

      expect(chosen.length, "the generator reaches the classes the edits are drawn from").toBe(5);

      yield* Effect.scoped(
        Effect.gen(function* () {
          const real = yield* processSubject.seed(carrier.history, settings);
          const model = yield* memorySubject.seed(carrier.history, settings);
          const realEdits = yield* processSubject.seed(edits.history, settings);
          const modelEdits = yield* memorySubject.seed(edits.history, settings);
          const dirs = [real.hidden[0], realEdits.hidden[0]];

          if (dirs[0] === undefined || dirs[1] === undefined) {
            return yield* Effect.die("the seeder gave no repository folder");
          }

          const answers = (seeded: RepositoryTest.Seeded) =>
            Effect.forEach(
              drawn.flatMap(({ each, text: asText }) =>
                each === undefined ? [] : [{ each, text: asText }],
              ),
              ({ each, text: asText }) => {
                const commit = idAt(seeded.ids, each.commit);
                const path = Schema.decodeUnknownSync(Tree.Path)(each.path);

                return Effect.all(
                  [
                    readOutcome(seeded.repository.readFile(commit, path)),
                    asText
                      ? readOutcome(seeded.repository.readText(commit, path))
                      : Effect.succeed("not asked"),
                  ],
                  { concurrency: 1 },
                );
              },
              { concurrency: 1 },
            );

          const editing = (seeded: RepositoryTest.Seeded) =>
            Effect.gen(function* () {
              const out: Array<string> = [];

              for (const [k, each] of [...chosen, bait].entries()) {
                const parent = idAt(seeded.ids, each.base);
                const changes = editFrom(each.changes, k % 2 === 1);
                out.push(yield* editOutcome(seeded.repository.editTree(parent, changes)));

                // The commit of the same edit: the commit as it reads back, or why there is none.
                out.push(
                  yield* editOutcome(
                    Effect.map(
                      CommitEdit.commitEdit({
                        parent,
                        changes,
                        message: "an edit\n",
                        author: signature({
                          name: "Ada",
                          email: "ada@example.test",
                          seconds: 1_700_000_000,
                          offset: "+0000",
                        }),
                      }).pipe(Effect.provideService(Repository.Repository, seeded.repository)),
                      encodeCommit,
                    ),
                  ),
                );
              }

              return out;
            });

          const without = yield* answers(real);
          expect(without, "git answers what /memory answers").toEqual(yield* answers(model));
          const editsWithout = yield* editing(realEdits);
          expect(editsWithout, "git edits as /memory edits").toEqual(yield* editing(modelEdits));
          yield* setConfigTable(dirs[0]);
          yield* setConfigTable(dirs[1]);
          expect(
            yield* answers(real),
            "the same answers with every key of the config table set",
          ).toEqual(without);
          expect(
            yield* editing(realEdits),
            "the same edits with every key of the config table set",
          ).toEqual(editsWithout);
          expect(
            without.filter(([raw]) => raw?.startsWith("file:")).length,
            "the reads have files",
          ).toBeGreaterThan(3);
          expect(
            without.filter(([, asText]) => asText?.startsWith("text:")).length,
            "the reads have text, which the filter would change",
          ).toBeGreaterThan(1);
          expect(
            editsWithout.filter((each) => each.startsWith("tree:")).length,
            "the edits make trees",
          ).toBeGreaterThan(2);
          expect(
            editsWithout.filter((each) => each.startsWith("commit:")).length,
            "the edits make commits",
          ).toBeGreaterThan(1);
          expect(
            editsWithout.filter((each) => each === "NoChange").length,
            "an edit changes nothing",
          ).toBeGreaterThan(0);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: 5, seed: 119120 } },
);

// Plant (I11): read a gitlink as nothing at the path, (i) red; read a path below a gitlink as none, (i) red. A submodule holds a
// commit and no file: a read at it, or below it, fails `NotAFile` naming the submodule, and the files beside it read as they are.
it.effect(
  "I11 scenario: with a gitlink made by fast-import, readFile and readText at it and below it fail NotAFile with holds submodule naming it, the files beside it read, and the folder that holds it is a folder",
  () =>
    Effect.gen(function* () {
      const dir = yield* bareRepository;

      const [first] = yield* fastImport(
        dir,
        bytes(
          `commit refs/heads/main\nmark :1\nauthor ${ADA}\ncommitter ${ADA}\ndata 2\nc1\n`,
          "M 100644 inline a\ndata 2\nx\n\n",
          "M 100644 inline dir/f\ndata 2\ny\n\n",
          `M 160000 ${GITLINK_A} sub\n`,
          `M 160000 ${GITLINK_B} dir/inner\n\n`,
        ),
      );

      const repo = yield* openRepository(dir, settings);
      const commit = commitIdFrom(first ?? "");
      const path = (text: string) => Schema.decodeUnknownSync(Tree.Path)(text);

      for (const [label, asked, named] of [
        ["a submodule at the top", "sub", "sub"],
        ["a path below a submodule", "sub/x/y", "sub"],
        ["a submodule in a folder", "dir/inner", "dir/inner"],
        ["a path below a submodule in a folder", "dir/inner/z", "dir/inner"],
      ] as const) {
        const reads: ReadonlyArray<
          readonly [string, Effect.Effect<Option.Option<unknown>, unknown>]
        > = [
          ["readFile", repo.readFile(commit, path(asked))],
          ["readText", repo.readText(commit, path(asked))],
        ];

        for (const [call, read] of reads) {
          expectFailure(
            yield* Effect.flip(read),
            Repository.NotAFile,
            { path: named, holds: "submodule" },
            `${label}, ${call}`,
          );
        }
      }

      expect(
        Option.getOrUndefined(yield* repo.readText(commit, path("a"))),
        "a file beside a submodule reads",
      ).toBe("x\n");
      expect(
        Option.getOrUndefined(yield* repo.readText(commit, path("dir/f"))),
        "a file in the folder of a submodule reads",
      ).toBe("y\n");
      expectFailure(
        yield* Effect.flip(repo.readFile(commit, path("dir"))),
        Repository.NotAFile,
        { path: "dir", holds: "folder" },
        "the folder",
      );
      expect(
        Option.isNone(yield* repo.readFile(commit, path("sub-not"))),
        "a name that only starts like the submodule's is none",
      ).toBe(true);

      // Slice 2: an edit at a submodule or below it fails NotAFile naming it, and an edit beside it keeps its entry, so the tree is the one
      // fast-import makes for the files the edit should leave.
      const text = new TextEncoder().encode("new\n");

      const edit = (changes: ReadonlyArray<readonly [string, Uint8Array | "absent"]>) =>
        repo.editTree(
          commit,
          new Map(changes.map(([target, change]) => [path(target), change] as const)),
        );

      for (const [label, changes, named] of [
        ["a submodule replaced", [["sub", text]], "sub"],
        ["a submodule removed", [["sub", "absent"]], "sub"],
        ["a file below a submodule", [["sub/x/y", text]], "sub"],
        ["a submodule in a folder replaced", [["dir/inner", text]], "dir/inner"],
        ["a file below a submodule in a folder", [["dir/inner/z", text]], "dir/inner"],
        ["absent below a submodule", [["dir/inner/z", "absent"]], "dir/inner"],
        [
          "a submodule beside a change that works",
          [
            ["a", text],
            ["sub", text],
          ],
          "sub",
        ],
      ] as const) {
        expectFailure(
          yield* Effect.flip(edit(changes)),
          Repository.NotAFile,
          { path: named, holds: "submodule" },
          `${label}, editTree`,
        );
      }

      const beside = yield* edit([
        ["a", text],
        ["dir/g", text],
        ["dir/f", "absent"],
      ]);

      const [expected] = yield* fastImport(
        dir,
        importCommit(1, "refs/heads/expected", [
          { mode: "100644", path: bytes("a"), content: text },
          { mode: "100644", path: bytes("dir/g"), content: text },
          { mode: "160000", path: bytes("sub"), content: { commit: GITLINK_A } },
          { mode: "160000", path: bytes("dir/inner"), content: { commit: GITLINK_B } },
        ]),
      );

      expect(
        beside,
        "an edit beside the submodules keeps their entries: the tree is fast-import's tree of the files that are left",
      ).toBe((yield* git(dir, ["rev-parse", `${expected}^{tree}`])).trim());
    }).pipe(Effect.provide(NodeServices.layer)),
);

// Plant (I12): rebuild a rewritten folder from decoded names, so a name that is not UTF-8 changes, (x) red; pass an untouched entry's name
// through a text decode; give `mktree` the entries of a folder in the order of their names as text. A `Path` cannot hold a byte that is no
// UTF-8, so such a name is made with fast-import: a file beside it at the top and in a folder, a folder of that kind, a submodule and an
// executable. An edit beside them keeps each byte for byte, and the tree is the one fast-import makes for the files the edit should leave.
it.effect(
  "I12 scenario: with names that are not UTF-8, made by fast-import, an edit beside them keeps each name byte for byte, so the tree equals fast-import's tree of the files that are left",
  () =>
    Effect.gen(function* () {
      const dir = yield* bareRepository;
      const odd = Uint8Array.of(0xff, 0x2d, 0x6e);
      const top = Uint8Array.of(0xfe, 0x61);
      const old = new TextEncoder().encode("old\n");
      const next = new TextEncoder().encode("next\n");
      const added = new TextEncoder().encode("added\n");

      const kept = [
        { mode: "100755", path: top, content: old },
        { mode: "100644", path: bytes("dir/", odd), content: old },
        { mode: "100644", path: bytes(odd, "-d/inner"), content: old },
        { mode: "160000", path: bytes("sub"), content: { commit: GITLINK_A } },
      ] as const;

      const [first] = yield* fastImport(
        dir,
        importCommit(1, "refs/heads/main", [
          { mode: "100644", path: bytes("a"), content: old },
          { mode: "100644", path: bytes("dir/f"), content: old },
          { mode: "100644", path: bytes("dir/gone"), content: old },
          ...kept,
        ]),
      );

      const [expected] = yield* fastImport(
        dir,
        importCommit(1, "refs/heads/expected", [
          { mode: "100644", path: bytes("a"), content: next },
          { mode: "100644", path: bytes("dir/f"), content: old },
          { mode: "100644", path: bytes("dir/new"), content: added },
          ...kept,
        ]),
      );

      const repo = yield* openRepository(dir, settings);
      const path = (text: string) => Schema.decodeUnknownSync(Tree.Path)(text);

      const made = yield* repo.editTree(
        commitIdFrom(first ?? ""),
        new Map<Tree.Path, Uint8Array | "absent">([
          [path("a"), next],
          [path("dir/gone"), "absent"],
          [path("dir/new"), added],
        ]),
      );

      expect(made, "the tree is fast-import's tree of the files that are left").toBe(
        (yield* git(dir, ["rev-parse", `${expected}^{tree}`])).trim(),
      );

      // An edit that changes nothing beside them is the tree it was made on.
      const same = yield* repo.editTree(commitIdFrom(first ?? ""), new Map([[path("a"), old]]));
      expect(same, "no change gives the base's own tree").toBe(
        (yield* git(dir, ["rev-parse", `${first}^{tree}`])).trim(),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

/** One kind of key, so each shows its effect alone: the programs a config names, a rewrite of the URL, the limits that decide loose objects or a pack, or all of them. */
type WayGroup = "programs" | "rewrite" | "limits" | "all";

const WAY_GROUPS: ReadonlyArray<WayGroup> = ["programs", "rewrite", "limits", "all"];

/** The keys of a repository's config that could steer a fetch: a program to run for the remote, a rewrite of the URL, a login helper, and the rest. */
const wayIn = (
  local: string,
  remote: string,
  decoy: string,
  tools: string,
  markers: string,
  group: WayGroup,
): Effect.Effect<void, never, FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const asUrl = `file://${remote}`;

    // A program that leaves a mark where it ran, and then does what it was meant to.
    const tool = (name: string, then: string) =>
      Effect.gen(function* () {
        const file = `${tools}/${name}`;
        yield* fs.writeFileString(file, `#!/bin/sh\ntouch "${markers}/${name}"\n${then}\n`, {
          mode: 0o755,
        });

        return file;
      });

    const upload = yield* tool("uploadpack", 'exec git-upload-pack "$@"');
    const askpass = yield* tool("askpass", "echo x");
    const nothing = yield* tool("quiet", "exit 0");
    const hook = yield* tool("packobjects", 'exec "$@"');
    const helper = yield* tool("helper", "exit 0");

    const every: ReadonlyArray<readonly [WayGroup, string, string]> = [
      ["programs", `remote.${remote}.uploadpack`, upload],
      ["programs", `remote.${asUrl}.uploadpack`, upload],
      ["programs", "remote.origin.uploadpack", upload],
      ["programs", "credential.helper", `!${helper}`],
      ["programs", "core.askPass", askpass],
      ["programs", "fetch.recurseSubmodules", "true"],
      ["programs", "core.alternateRefsCommand", nothing],
      ["programs", "core.alternateRefsPrefixes", "refs/heads/nothing/"],
      ["limits", "transfer.unpackLimit", "1000000"],
      ["limits", "fetch.unpackLimit", "1000000"],
      ["programs", "uploadpack.packObjectsHook", hook],
    ];

    const keys = every
      .filter(([kind]) => group === "all" || group === kind)
      .map(([, key, value]) => [key, value] as const);

    const rewrite = group === "all" || group === "rewrite";

    for (const [key, value] of keys) {
      yield* git(local, ["config", key, value]);
    }

    // The same rewrite twice, for a path and for a file URL: the fetch would go to another repository.
    if (rewrite) {
      yield* git(local, ["config", "--add", `url.${decoy}.insteadOf`, remote]);
      yield* git(local, ["config", "--add", `url.${decoy}.insteadOf`, asUrl]);
    }

    // The same keys again, in a file the config includes.
    const included = `${tools}/included.config`;

    for (const [key, value] of keys) {
      yield* git(local, ["config", "--file", included, key, value]);
    }

    if (rewrite) {
      yield* git(local, ["config", "--file", included, "--add", `url.${decoy}.insteadOf`, remote]);
    }

    yield* git(local, ["config", "include.path", included]);
  }).pipe(Effect.orDie);

// Plant (F12), one for each kind of key, each red in its own group and on its first check of it: run the transfer in the repository itself, with `-c`
// pins only, and group `programs` fails on "no program of the config ran", the `uploadpack` program having left its mark; read `ls-remote --get-url` for
// the URL, and group `rewrite` fails on "the given remote's refs", the `insteadOf` rewrite having sent the fetch to the other repository; drop
// `transfer.unpackLimit=1` from the transfer's pins, and group `limits` fails on the read back of an answered commit, a small fetch having been
// unpacked into loose objects and no pack renamed in. The credential helper and `core.askPass` act only over HTTP, which F28 reaches with the same keys set
// (ProcessRepository.credential.integration.test.ts), and the alternate-ref keys act only on a remote that has alternates, which neither law reaches.
it.effect.prop(
  "F12 scenario: with a program to run for the remote, a rewrite of its URL, unpack limits and a pack hook in the repository's config, and all of them again in an included file, each kind alone and then all of them, a fetch by name and by URL ran no program of the config, answers the given remote's refs, and each answered commit and its history reads back as the remote's; the login helper, ask-pass and alternate-ref keys are set too, but they act only over HTTP, which F28 reaches, or on a remote with alternates, which no law here reaches",
  { texture: textureArb },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const carrier = FetchTest.fetchCarrier(texture);
        const scenario = carrier.scenarios.plain;

        // Another repository, whose refs are at a commit the remote does not hold.
        const first = scenario.remote.nodes[0];

        if (first === undefined) {
          return yield* Effect.die(new Error("the remote history holds no commit"));
        }

        const decoy = yield* processSubject.seed(
          {
            nodes: [{ ...first, parents: [], message: "decoy" }],
            refs: scenario.remote.refs.map((ref) => ({ ...ref, commit: 0 })),
            shallow: [],
          },
          settings,
        );

        // Each kind of key in a repository of its own, so what it does shows alone, and then all of them together.
        for (const group of WAY_GROUPS) {
          const seeded = yield* processFetchSubject.seed(scenario.remote, scenario.local, settings);
          const [local = "", remote = ""] = seeded.hidden;
          const tools = yield* fs.makeTempDirectoryScoped();
          const markers = yield* fs.makeTempDirectoryScoped();
          yield* wayIn(local, remote, decoy.hidden[0] ?? "", tools, markers, group);

          for (const under of ["refs/heads/main", "refs/heads"]) {
            const expected = refsModel(scenario.remote, under).map((ref) => ({
              name: ref.name,
              commit: seeded.remoteIds[ref.commit],
            }));

            for (const via of [seeded.named, ...seeded.urls]) {
              const place = `${group}, ${via._tag} ${under}`;

              const answer = yield* seeded.repository
                .fetch({ remote: via, under: refNameFrom(under) })
                .pipe(Effect.provide(Credentials.none));

              // First, whether any program ran, since a program that ran is the finding, whatever the answer was.
              expect(
                yield* fs.readDirectory(markers),
                `${place}: no program of the config ran`,
              ).toEqual([]);

              expect(
                answer.map((ref) => ({ name: ref.name, commit: ref.commit })),
                `${place}: the given remote's refs`,
              ).toEqual(expected);

              // The commits came as a pack the repository can read: a limit that wrote loose objects, or a rewrite that fetched another
              // repository's commits, would fail here.
              yield* FetchTest.readBack(seeded, scenario, refsModel(scenario.remote, under), place);
            }
          }
        }
      }).pipe(Effect.orDie),
    ).pipe(Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: 3, seed: 119120 }, timeout: 1_800_000 },
);

// ---------------------------------------------------------------------------------------------------------
// Ticket 1936, slice 1: `rebase` on real git. The plain laws (S37 to S41) run on `/process` above, in I1; these two hold git itself
// to what the call and the stand-in say: a repository's own inputs steer no rebase (I13), and the call answers what `git rebase` does.
// ---------------------------------------------------------------------------------------------------------

/**
 * One file of ten lines, so git's rename detection finds it again after a move and a change of one line. Two changes to one file merge
 * clean only when an unchanged line lies between them: changes on neighboring lines conflict.
 */
const lines = (word: string, changed = -1): Uint8Array =>
  new TextEncoder().encode(
    Array.from({ length: 10 }, (_, i) =>
      i === changed ? `${word} changed\n` : `${word} line ${i}\n`,
    ).join(""),
  );

const isConflict = Schema.is(Repository.Conflict);

/** What a rebase answered, as data two answers can be compared as: the commits' ids, or the paths of the conflict. */
const answered = <E>(result: Result.Result<ReadonlyArray<Commit.Commit>, E>) => {
  if (Result.isSuccess(result)) {
    return { kind: "commits", ids: result.success.map((made) => made.id) } as const;
  }

  return isConflict(result.failure)
    ? ({ kind: "conflict", paths: result.failure.paths } as const)
    : ({ kind: "other", error: result.failure } as const);
};

/** What the call's span said of whether git's replay made the commits: `kalfa.git.replayed`, true or false, on every call. */
const replayedIn = (spans: ReadonlyArray<Tracer.NativeSpan>): boolean | undefined => {
  const attribute = Object.fromEntries(
    spans.find((span) => span.name === "git.rebase")?.attributes ?? [],
  )["kalfa.git.replayed"];

  return Predicate.isBoolean(attribute) ? attribute : undefined;
};

/** The minor version of the git binary the repository at `dir` runs: `git version 2.<minor>.<patch>`. */
const gitMinor = (dir: string) =>
  Effect.map(git(dir, ["version"]), (text) =>
    Number(/^git version 2\.(\d+)/.exec(text)?.[1] ?? Number.NaN),
  );

// Plants (I13), each an edit to a product file and the law it turns red. Each is checked by hand on git 2.40.1 for what git answers;
// the law itself runs only here, in CI's full run.
//   1. ProcessRepository.ts, in MERGE_PINS, delete the line `"merge.renameLimit=7000",`. The configured repository's limit of 1
//      is then in force, git finds no rename of `one` to `uno` and `two` to `dos` (each changed by one line, so no exact rename), and
//      the rebase of "a rename against a change" answers a Conflict on `one` and `two` (modify/delete) where the plain repository
//      answers commits. The two sides change lines 7 and 2 of each file: neighboring lines would conflict as text, with or without
//      the rename, which is how the first version of this law failed on CI.
//   2. ProcessRepository.ts, in PINNED, delete the line `GIT_ATTR_SOURCE: EMPTY_TREE,`. On a git that reads a tree's attributes (2.43
//      and newer; older gits ignore the variable, so this plant stays green there) `attr.tree` and HEAD's `* merge=union` merge the
//      clash by union, and "a clash" answers commits where the plain repository answers a Conflict on `clash`.
//   Ticket 1936, slice 2, the same law with replay in front, on git 2.44 and newer:
//   3. ProcessRepository.ts, in the replay command, delete `-c replay.refAction=print`. On git 2.53 and newer, with `replay.refAction=update` set on
//      the repository, replay moves the scratch ref itself and prints nothing, so the line is none, the merge path answers the same commits, and
//      `kalfa.git.replayed` reads false where it must read true: the rename case answers `replayed` false instead of true.
//   4. ProcessRepository.ts, delete the two `-c i18n.*=UTF-8` pins. With `i18n.commitEncoding=ISO-8859-1` on the repository, replay writes an `encoding`
//      header, the bytes differ from the merge path's, and the same `replayed` reads false.
// A repository's own inputs: two files renamed at once with `merge.renameLimit=1` and `diff.renameLimit=1`, `diff.renames=false`, and a
// line both sides change with `* merge=union` read from `attr.tree` and from the tree `HEAD` names. The same commits are rebased in a
// repository with none of it, and the answers are the same commit ids and the same conflict.
it.effect(
  "I13 scenario: with a rename limit, no rename detection, `attr.tree` and HEAD's attributes that merge by union set on the repository, a rebase of a rename against a change and a rebase of a clash answer what a plain repository answers, the same commit ids and the same Conflict",
  () =>
    Effect.gen(function* () {
      const person = (name: string) => ({
        name,
        email: `${name}@example.test`,
        seconds: 1_600_000_000,
        offset: "+0000",
      });

      const file = (path: string, content: Uint8Array) => ({
        path,
        mode: "100644" as const,
        content,
      });
      const text = (value: string) => new TextEncoder().encode(value);
      const [one, two] = [lines("one"), lines("two")];

      const node = (
        parents: ReadonlyArray<number>,
        files: ReadonlyArray<ReturnType<typeof file>>,
        message: string,
      ) => ({
        parents,
        author: person("ada"),
        committer: person("ada"),
        message,
        files,
      });

      const history: History = {
        nodes: [
          node([], [file("one", one), file("two", two)], "base\n"),
          node([0], [file("uno", lines("one", 7)), file("dos", lines("two", 7))], "onto\n"),
          node([0], [file("one", lines("one", 2)), file("two", lines("two", 2))], "change\n"),
          node([], [file("clash", text("x\n"))], "clash base\n"),
          node([3], [file("clash", text("o\n"))], "clash onto\n"),
          node([3], [file("clash", text("t\n"))], "clash change\n"),
          node([], [file(".gitattributes", text("* merge=union\n"))], "attributes\n"),
        ],
        refs: [{ name: "refs/heads/attrs", commit: 6 }],
        shallow: [],
      };

      const pairs = [
        ["a rename against a change", 0, 2, 1],
        ["a clash", 3, 5, 4],
      ] as const;

      yield* TestClock.setTime(1_700_000_000 * 1000);

      const rebased = (configure: boolean) =>
        Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* processSubject.seed(history, settings);
            const dir = seeded.hidden[0] ?? "";

            if (configure) {
              for (const [key, value] of [
                ["merge.renameLimit", "1"],
                ["diff.renameLimit", "1"],
                ["diff.renames", "false"],
                ["attr.tree", "refs/heads/attrs"],
                ["i18n.commitEncoding", "ISO-8859-1"],
                ["i18n.logOutputEncoding", "ISO-8859-1"],
                ["replay.refAction", "update"],
              ] as const) {
                yield* git(dir, ["config", key, value]);
              }

              yield* git(dir, ["symbolic-ref", "HEAD", "refs/heads/attrs"]);
            }

            const answers = yield* Effect.forEach(
              pairs,
              ([, upstream, commit, onto]) =>
                Effect.map(
                  traced(
                    Effect.result(
                      seeded.repository.rebase({
                        upstream: commitIdFrom(seeded.ids[upstream] ?? ""),
                        commit: commitIdFrom(seeded.ids[commit] ?? ""),
                        onto: commitIdFrom(seeded.ids[onto] ?? ""),
                      }),
                    ),
                  ),
                  (ran) => ({ ...answered(ran.answer), replayed: replayedIn(ran.spans) }),
                ),
              { concurrency: 1 },
            );

            return { answers, minor: yield* gitMinor(dir) };
          }),
        );

      const plain = yield* rebased(false);
      const steered = yield* rebased(true);

      expect(plain.answers[0]?.kind, "a rename that git follows rebases clean").toBe("commits");
      expect(plain.answers[1], "a line both sides change conflicts").toMatchObject({
        kind: "conflict",
        paths: ["clash"],
      });
      expect(
        steered.answers,
        "the repository's own inputs change no answer, and no way git made it",
      ).toEqual(plain.answers);

      // On git 2.44 and newer the rename case is made by replay, in the plain repository and in the steered one: a repository's `replay.refAction` and
      // `i18n.*` change neither the commits nor which way they were made. A conflict is never replayed. Older git has no replay.
      expect(
        plain.answers.map((each) => each.replayed),
        `git 2.${plain.minor}: only the clean rebase is replayed, and only where git can`,
      ).toEqual([plain.minor >= 44, false]);
    }).pipe(Effect.provide(NodeServices.layer)),
);

/** What `git rebase` made of one case in a working copy: the new commits oldest first, or the unmerged paths of its conflict. */
const gitRebased = (
  copy: { readonly root: string },
  clone: Repository.Repository["Service"],
  args: { readonly upstream: string; readonly commit: string; readonly onto: string },
  flags: ReadonlyArray<string>,
  committer: Record<string, string>,
) =>
  Effect.gen(function* () {
    yield* gitIn(copy.root, ["checkout", "-q", "--detach", args.commit]);

    const ran = yield* gitIn(
      copy.root,
      ["rebase", "--force-rebase", ...flags, "--onto", args.onto, args.upstream],
      committer,
    );

    if (ran.code !== 0) {
      // `-z` leaves a name as it is: with no `-z`, git quotes a name that holds a byte past ASCII.
      const unmerged = (yield* gitIn(copy.root, ["diff", "--name-only", "-z", "--diff-filter=U"]))
        .stdout;
      yield* gitIn(copy.root, ["rebase", "--abort"]);

      return {
        kind: "conflict",
        paths: unmerged
          .split("\0")
          .filter((path) => path !== "")
          .toSorted(byBytes),
      } as const;
    }

    const listed = (yield* gitIn(copy.root, ["rev-list", "--reverse", `${args.onto}..HEAD`]))
      .stdout;
    const ids = listed.split("\n").filter((line) => line !== "");

    const made = yield* Effect.forEach(
      ids,
      (id) => Effect.orDie(clone.readCommit(commitIdFrom(id))),
      {
        concurrency: 1,
      },
    );

    return { kind: "commits", made } as const;
  });

/** A message without the lines `git rebase` removes from its start: each one empty or holding only spaces and tabs. */
const withoutLeadingBlankLines = (message: string): string => message.replace(/^([ \t]*\n)+/, "");

const rebaseSeconds = 1_700_000_000;

// Both candidates compare with the same answers, not with the same repository.
const gitRebaseReference = Effect.fnUntraced(function* (texture: Texture) {
  const { history, cases } = againstGitCarrier(texture);
  const copy = yield* workingCopy(history);
  const clone = yield* openRepository(`${copy.root}/.git`, settings);
  const committer = {
    GIT_COMMITTER_NAME: COMMITTER.name,
    GIT_COMMITTER_EMAIL: COMMITTER.email,
    GIT_COMMITTER_DATE: `${rebaseSeconds} +0000`,
  };
  const answers = yield* Effect.forEach(cases, (each) =>
    Effect.gen(function* () {
      const wanted = {
        upstream: copy.ids[each.upstream] ?? "",
        commit: copy.ids[each.commit] ?? "",
        onto: copy.ids[each.onto] ?? "",
      };
      const keeping = yield* gitRebased(
        copy,
        clone,
        wanted,
        ["--empty=keep", "--reapply-cherry-picks"],
        committer,
      );
      const dropping = yield* gitRebased(copy, clone, wanted, [], committer);
      return { each, wanted, keeping, dropping };
    }),
  );
  return { history, ids: copy.ids, answers };
}, Effect.scoped);

type RebaseReference = Effect.Success<ReturnType<typeof gitRebaseReference>>;

// Plants (I14):
// 1. Repository.ts: drop commits whose merged tree equals the tip's tree. Red at a commit that starts empty.
// 2. Repository.ts: use the original committer in raw.writeCommit. Red at the first case.
// 3. Repository.ts: use the new committer as author in raw.writeCommit. Red at the first case.
// 4. ProcessRepository.ts: bypass git version for the replay gate. Red when the fake-old candidate replays.
// I14 checks that a commit that becomes empty is kept. Without the count check, an empty replay answer still falls back.
// P25 in ProcessRepository.rebase.test.ts catches deleting that check at "(e) the count: one id fewer: the commands, in order".
const againstGit = (reference: RebaseReference) =>
  Effect.gen(function* () {
    expect(
      reference.answers.map(({ each }) => each.label),
      "the generator reaches every case",
    ).toEqual(AGAINST_GIT_CLASSES);

    const seeded = yield* processSubject.seed(reference.history, settings);
    expect(reference.ids, "both repositories hold the same commit ids").toEqual(seeded.ids);
    yield* TestClock.setTime(rebaseSeconds * 1000);
    const replayed = new Map<string, boolean | undefined>();

    for (const { each, wanted, keeping, dropping } of reference.answers) {
      const ran = yield* traced(
        Effect.result(
          seeded.repository.rebase({
            upstream: commitIdFrom(wanted.upstream),
            commit: commitIdFrom(wanted.commit),
            onto: commitIdFrom(wanted.onto),
          }),
        ),
      );

      const ours = ran.answer;
      replayed.set(each.label, replayedIn(ran.spans));

      if (keeping.kind === "conflict") {
        expect(answered(ours), `${each.label}: both conflict, on the same paths`).toEqual({
          kind: "conflict",
          paths: keeping.paths,
        });
        expect(dropping, `${each.label}: git conflicts the same way without the flags`).toEqual(
          keeping,
        );
        continue;
      }

      const own = Result.isSuccess(ours) ? ours.success : [];
      expect(Result.isSuccess(ours), `${each.label}: the call rebases where git does`).toBe(true);
      expect(own.length, `${each.label}: every commit is kept`).toBe(keeping.made.length);

      for (const [i, mine] of own.entries()) {
        const theirs = keeping.made[i];

        if (theirs === undefined) {
          return yield* Effect.die(new Error(`${each.label}: git made no commit ${i}`));
        }

        const same = withoutLeadingBlankLines(mine.message) === mine.message;

        // The same tree, author, committer and message, and so the same id; a message with leading blank lines is the one difference.
        expect(
          {
            tree: mine.tree,
            author: mine.author,
            committer: mine.committer,
            message: withoutLeadingBlankLines(mine.message),
          },
          `${each.label}: commit ${i}`,
        ).toEqual({
          tree: theirs.tree,
          author: theirs.author,
          committer: theirs.committer,
          message: theirs.message,
        });

        if (same) {
          expect(mine.id, `${each.label}: commit ${i} has git's id`).toBe(theirs.id);
        }
      }

      if (dropping.kind === "commits") {
        const dropped = GIT_DROPS.includes(each.label);
        expect(
          dropping.made.length < keeping.made.length,
          `${each.label}: git drops commits only for a cause`,
        ).toBe(dropped);

        if (!dropped) {
          expect(
            dropping.made.map((commit) => commit.id),
            `${each.label}: nothing dropped`,
          ).toEqual(keeping.made.map((commit) => commit.id));
        }
      }
    }

    return { replayed, minor: yield* gitMinor(seeded.hidden[0] ?? "") };
  });

// The older candidate says it is 2.40.1, so its merges ask for `--merge-base`. A real git below 2.40 lacks that flag, so there it says 2.39.3.
it.effect.prop(
  "I14 against git rebase: for each case, the call's commit ids equal those of git rebase --force-rebase --empty=keep --reapply-cherry-picks, and against git rebase --force-rebase alone they differ only where git drops a commit that becomes empty or a patch the upstream holds, and where git strips a message's leading blank lines; this holds twice, with git as it is and with a git that says it is 2.40.1, or 2.39.3 on a git below 2.40, so only the merge path runs, and replay made some of the commits only the first time, on git 2.44 and newer",
  { texture: textureArb },
  ({ texture }) =>
    Effect.gen(function* () {
      const reference = yield* gitRebaseReference(texture);
      const asIs = yield* againstGit(reference);
      const old = asIs.minor < 40 ? "2.39.3" : "2.40.1";
      const older = yield* pathSaying(old);
      const standIn = yield* underPath(older)(againstGit(reference));

      expect(
        [...standIn.replayed.values()].filter((each) => each !== false),
        `with git saying ${old}, no case is made by replay`,
      ).toEqual([]);

      expect(
        [...asIs.replayed.values()].some((each) => each === true),
        `git 2.${asIs.minor}: replay makes the commits of some case, exactly when git is 2.44 or newer`,
      ).toBe(asIs.minor >= 44);
    }).pipe(Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: 3, seed: 119120 }, timeout: 1_800_000 },
);

/** The committers of I15: a name git writes as it is given, two it trims, one it keeps (a trailing dot), and an empty one it refuses. */
const committerCases = (
  base: FlatSignature,
): ReadonlyArray<readonly [label: string, committer: Committer]> => [
  ["a clean name", committerFrom(base)],
  ["a space at the start of a name", { name: ` ${base.name}`, email: base.email }],
  ["a space at the end of a name", { name: `${base.name} `, email: base.email }],
  ["a name ending in a dot", { name: `${base.name}.`, email: base.email }],
  ["an empty name", { name: "", email: base.email }],
];

// Plants (I15), each an edit to a product file and the law it turns red. Each is checked by hand on the stand-in (P25, which holds the same
// classes); the law itself runs only here, in CI's proof run.
//   1. ProcessRepository.ts, in the replay path, delete the byte check and answer replay's commits as they are read. For a committer whose name git's
//      ident rewrites (a space at either end), replay writes the name as `n..z` where the settings say `n..z `, so the ids differ
//      from `/memory`'s: red at those two committers. A trailing dot is kept by git's ident (found on CI), so it differs nowhere. An empty name
//      is refused by git's ident, so replay exits 128 and nothing differs.
//   2. ProcessRepository.ts, delete the release of the scratch ref after a good answer: `for-each-ref refs/kalfa/rebase/` is not empty, red.
//   3. Repository.ts, set `kalfa.git.replayed` to true on the merge path: red at the two committers with a space at an end of the name and at the empty name.
// Each committer's three cases are made on `/memory` and on `/process` with one clock, so the second in the committer is the same, and the ids are
// the same only if every byte is. `kalfa.git.replayed` is true for the clean committer's plain cases, which git 2.44 and newer replay as they are, and
// false where replay's bytes differ because git trims the name, and where git refuses the name. The law reads the git it opens, so a git older than 2.44 fails it loudly.
it.effect.prop(
  "I15 both paths on real git: for each committer of a clean name, a space at either end, a trailing dot and an empty name, S37's cases on /process answer /memory's ids; kalfa.git.replayed is true for the clean committer's plain cases and false for a name with a space at either end and for an empty name; for-each-ref refs/kalfa/rebase/ is empty after every call; the law fails, naming the version, when the git it opens is older than 2.44",
  { texture: textureArb },
  ({ texture }) =>
    Effect.gen(function* () {
      const made = rebaseCarrier(texture);
      const wanted = ["(a) one commit", "(a) three commits", "(c) a commit that becomes empty"];
      const plain = ["(a) one commit", "(a) three commits"];
      const cases = wanted.map((label) => made.cases.find((each) => each.label === label));
      const seconds = 1_800_000_000 + (numAt(texture, 6) % 1_000_000);

      for (const [name, committer] of committerCases(flatAt(texture, 4))) {
        const config = RepositoryTest.settings({}, committer);

        yield* Effect.scoped(
          Effect.gen(function* () {
            const real = yield* processSubject.seed(made.history, config);
            const memory = yield* memorySubject.seed(made.history, config);
            const dir = real.hidden[0] ?? "";
            const minor = yield* gitMinor(dir);
            expect(
              minor >= 44,
              `the git this law opens is 2.${minor}, older than 2.44, so replay never runs`,
            ).toBe(true);

            for (const [k, each] of cases.entries()) {
              if (each === undefined) {
                return yield* Effect.die(new Error(`the carrier holds no case ${wanted[k]}`));
              }

              const place = `${name}, ${each.label}`;

              const asking = (seeded: typeof real) => ({
                upstream: idAt(seeded.ids, each.upstream),
                commit: idAt(seeded.ids, each.commit),
                onto: idAt(seeded.ids, each.onto),
              });

              yield* TestClock.setTime(seconds * 1000 + (numAt(texture, 7 + k) % 1000));
              const theirs = yield* Effect.result(memory.repository.rebase(asking(memory)));
              const ours = yield* traced(Effect.result(real.repository.rebase(asking(real))));

              expect(
                Result.isSuccess(theirs) && Result.isSuccess(ours.answer),
                `${place}: both answer`,
              ).toBe(true);
              expect(
                Result.isSuccess(ours.answer)
                  ? ours.answer.success.map((commit) => commit.id)
                  : undefined,
                `${place}: /process answers /memory's ids`,
              ).toEqual(
                Result.isSuccess(theirs) ? theirs.success.map((commit) => commit.id) : undefined,
              );

              // Git's ident trims a space at either end of a name, so replay writes another name than ours and the call answers by the merge path. It refuses an
              // empty name (ident.c): replay exits 128 and the merge path writes the commits. It keeps a trailing dot as it is, found on CI's git, so replay's bytes
              // equal ours there and either way is right.
              if (name.startsWith("a space") || name === "an empty name") {
                expect(
                  replayedIn(ours.spans),
                  `${place}: replay made nothing, since git writes this name another way`,
                ).toBe(false);
              } else if (plain.includes(each.label)) {
                expect(replayedIn(ours.spans), `${place}: replay made the commits`).toBe(true);
              }

              expect(
                yield* git(dir, ["for-each-ref", "refs/kalfa/rebase/"]),
                `${place}: no scratch ref is left`,
              ).toBe("");
            }
          }),
        );
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: 6, seed: 119120 }, timeout: 1_800_000 },
);

// ---------------------------------------------------------------------------------------------------------
// Ticket 4496: a merge on git 2.39, which has no `merge-tree --merge-base`. What is right is what that flag answers on a newer git, asked through the
// same adapter for the same three commits, and the whole answer is compared: the tree's id, or every path. `KALFA_REFERENCE_PATH` names the newer git for a run
// whose `PATH` holds an old one. With one new git, as in CI, the older side is that git under another version, which refuses the flag.
// Each set of merges is small and closed, so every pair runs and none is drawn, and one layer is opened for all of them.
// ---------------------------------------------------------------------------------------------------------

const MERGES_TIMEOUT = 300_000;

// Plant (I16): leave one side's line out of the graft file; drop `merge.directoryRenames=conflict` from the pins, with the repository's config saying `true`;
// answer the first path of a conflict alone. The two sides swapped give the same answers here, so P13 holds their order.
it.effect(
  "I16 the older way answers what --merge-base answers, whatever each side changed: every change on ours against every change on theirs",
  () =>
    Effect.gen(function* () {
      const dir = yield* bareRepository;
      const fs = yield* FileSystem.FileSystem;
      yield* git(dir, ["config", "merge.directoryRenames", "true"]);
      yield* git(dir, ["config", `merge.${DRIVER}.driver`, `touch '${dir}/driver-ran'; false`]);

      const [mergeBase] = yield* commitTrees(dir, "base", [BASE]);
      const made = CHANGES.map(([, change]) => changed(BASE, change));
      const ours = yield* commitTrees(dir, "ours", made);
      // The same trees under another message, so the two sides are two commits even when they made one change.
      const theirs = (yield* commitTrees(dir, "theirs", [BASE, ...made])).slice(1);

      const merges = CHANGES.flatMap(([mine], i) =>
        CHANGES.map(([other], k) => ({
          label: `ours: ${mine}; theirs: ${other}`,
          mergeBase: commitIdFrom(mergeBase ?? ""),
          ours: commitIdFrom(ours[i] ?? ""),
          theirs: commitIdFrom(theirs[k] ?? ""),
        })),
      );
      expect(merges.length, "every pair of changes").toBe(31 * 31);

      const answers = yield* expectSame(dir, yield* onTwoGits(dir), merges);
      const clean = [...answers.values()].filter((answer) => "tree" in answer).length;
      expect(clean, "many merges are clean").toBeGreaterThan(500);
      expect(answers.size - clean, "many merges conflict").toBeGreaterThan(100);
      expect(
        answers.get("ours: rename a folder; theirs: a new file in the folder"),
        "a folder's rename is a conflict, whatever the repository's own config says",
      ).toEqual({ paths: ["e/new"] });
      expect(yield* fs.exists(`${dir}/driver-ran`), "no driver of a tree ran").toBe(false);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  MERGES_TIMEOUT,
);

// Plant (I17): make a commit for each side with the base as its parent, merge those, and put the asked ids back in the paths; cut `_0` off a path; read any 40 hex
// digits after a `~` as the id of the side that holds the file.
it.effect(
  "I17 a person's file name is never changed: every name that holds an id, of ours, of theirs, of the base or of no commit, against every way two sides meet, on whichever side the name is",
  () =>
    Effect.gen(function* () {
      const dir = yield* bareRepository;
      const merges = yield* namedMerges(dir);
      const answers = yield* expectSame(dir, yield* onTwoGits(dir), merges);

      // The rows that cannot be, a name that holds its own commit's id, are left out by the generator: each way to meet still has its rows and its outcome.
      for (const meeting of MEETING_LABELS) {
        const rows = merges.filter((row) => row.meeting === meeting);
        expect(rows.length, `${meeting}: the rows left`).toBe(96);
        expect(
          rows.filter(({ label }) => "tree" in (answers.get(label) ?? {})).length,
          `${meeting}: clean merges`,
        ).toBe(meeting === "edit against nothing" ? rows.length : 0);
      }

      const paths = [...answers.values()].flatMap((answer) => answer.paths ?? []);
      expect(
        paths.filter((path) => /~[0-9a-f]{40}_\d$/.test(path)).length,
        "git finds its own name taken by a person's file and takes the next one",
      ).toBeGreaterThan(0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  MERGES_TIMEOUT,
);

// Plant (I18): leave the base's own line out of the graft file; leave out `GIT_SHALLOW_FILE`; leave out the lines of the sides.
it.effect(
  "I18 history does not matter: every place of the base and the sides in history, with the base dated before, between and after them, in a whole repository, in one cut at each of the three commits, and in one that lacks their parents",
  () =>
    Effect.gen(function* () {
      const dir = yield* bareRepository;
      const fs = yield* FileSystem.FileSystem;
      const gits = yield* onTwoGits(dir);
      const whole = yield* shapedMerges(dir, false);
      const lacking = yield* shapedMerges(dir, true);
      const asked = (which: "mergeBase" | "ours" | "theirs") => whole.map((row) => row[which]);

      const states = [
        { place: "whole: ", rows: whole, cut: [] },
        { place: "cut at the base: ", rows: whole, cut: asked("mergeBase") },
        { place: "cut at ours: ", rows: whole, cut: asked("ours") },
        { place: "cut at theirs: ", rows: whole, cut: asked("theirs") },
        { place: "parents missing: ", rows: lacking, cut: [] },
      ];

      for (const { place, rows, cut } of states) {
        // git's own file of the commits a shallow repository is cut at.
        yield* cut.length === 0
          ? fs.remove(`${dir}/shallow`, { force: true })
          : fs.writeFileString(`${dir}/shallow`, [...new Set(cut)].map((id) => `${id}\n`).join(""));

        const answers = yield* expectSame(dir, gits, rows, place);

        // Two sides that differ from the base meet as the row says, wherever they are in history.
        for (const { shape, outcome, label } of rows) {
          const apart = !["ours is", "theirs is", "all are", "both sides are one"].some((start) =>
            shape.startsWith(start),
          );
          expect(
            "paths" in (answers.get(`${place}${label}`) ?? {}),
            `${place}${label}: conflicts`,
          ).toBe(apart && outcome === "conflict");
        }
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  MERGES_TIMEOUT,
);

// Plant (I19): start the older way in the caller's folder, red on a real git 2.39; start the merge with --merge-base there, red on a real git 2.40, as `PATH` or as
// `KALFA_REFERENCE_PATH`. Git 2.41 and newer take the attributes from the empty tree wherever they start.
it.effect(
  "I19 the start folder does not matter, with --merge-base or the older way: a clash is a conflict whether or not the repository says it is bare, and whatever .gitattributes the folder holds that the program was started in",
  () =>
    Effect.gen(function* () {
      const dir = yield* bareRepository;
      const fs = yield* FileSystem.FileSystem;
      const [f] = [...BASE.keys()];
      const [mergeBase] = yield* commitTrees(dir, "base", [BASE]);
      const [ours, theirs] = yield* commitTrees(
        dir,
        "sides",
        CHANGES.filter(([label]) => label.startsWith("edit the first line")).map(([, change]) =>
          changed(BASE, change),
        ),
      );
      const clash = {
        mergeBase: commitIdFrom(mergeBase ?? ""),
        ours: commitIdFrom(ours ?? ""),
        theirs: commitIdFrom(theirs ?? ""),
      };

      for (const attributes of [undefined, "* merge=union\n"]) {
        const start = yield* fs.makeTempDirectoryScoped();

        if (attributes !== undefined) {
          yield* fs.writeFileString(`${start}/.gitattributes`, attributes);
        }

        for (const bare of ["true", "false", undefined]) {
          yield* git(
            dir,
            bare === undefined ? ["config", "--unset", "core.bare"] : ["config", "core.bare", bare],
          );
          const label = `core.bare ${bare ?? "not set"}, ${attributes === undefined ? "no attributes" : "a union"} in the start folder`;
          const answers = yield* expectSame(dir, yield* onTwoGits(dir, start), [
            { label, ...clash },
          ]);
          expect(answers.get(label), label).toEqual({ paths: [f] });
        }
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  MERGES_TIMEOUT,
);

// Plant (I20): put `advice.graftFileDeprecated=false` back in place of leaving the hint out. Red on a real git 2.39, which reads no setting before the file: 2.43 heeds it.
it.effect(
  "I20 a merge that git fails says why: with a file of the base missing, the error's text starts with git's own reason and names the file's id, even when the limit is shorter than git's hint about graft files",
  () =>
    Effect.gen(function* () {
      const dir = yield* bareRepository;
      const fs = yield* FileSystem.FileSystem;
      const [mergeBase] = yield* commitTrees(dir, "base", [BASE]);
      const [ours, theirs] = yield* commitTrees(
        dir,
        "sides",
        CHANGES.filter(([label]) => label.startsWith("edit the first line")).map(([, change]) =>
          changed(BASE, change),
        ),
      );
      const [path] = [...BASE.keys()];
      const merge = {
        mergeBase: commitIdFrom(mergeBase ?? ""),
        ours: commitIdFrom(ours ?? ""),
        theirs: commitIdFrom(theirs ?? ""),
      };
      const blob = (yield* git(dir, ["rev-parse", `${mergeBase}:${path}`])).trim();
      // The seed is a pack: its objects are put apart, so one can be taken out.
      const packs = (yield* fs.readDirectory(`${dir}/objects/pack`)).filter((name) =>
        name.endsWith(".pack"),
      );
      const apart = yield* fs.makeTempDirectoryScoped();

      for (const name of packs) {
        yield* fs.rename(`${dir}/objects/pack/${name}`, `${apart}/${name}`);
        yield* fs.remove(`${dir}/objects/pack/${name.replace(/\.pack$/, ".idx")}`);
        yield* git(dir, ["unpack-objects", "-q"], yield* fs.readFile(`${apart}/${name}`));
      }

      yield* fs.remove(`${dir}/objects/${blob.slice(0, 2)}/${blob.slice(2)}`);

      for (const bytes of [300, 1_000_000]) {
        const { flagged, older } = yield* onTwoGits(dir, undefined, { bytes });

        for (const [name, repo] of [
          ["with --merge-base", flagged],
          ["the older way", older],
        ] as const) {
          const error = yield* Effect.flip(repo.mergeTrees(merge));
          const text =
            Schema.is(Repository.GitUnavailable)(error) &&
            Schema.is(Repository.Exited)(error.reason)
              ? error.reason.stderr
              : String(error);
          expect(text, `${name}, ${bytes} bytes kept`).toMatch(/^(fatal|error): /);
          expect(text, `${name}, ${bytes} bytes kept`).toContain(blob);
        }
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  MERGES_TIMEOUT,
);
