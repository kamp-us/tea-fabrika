import { expect, it } from "@effect/vitest";
// GC0 to GC10: a host commit on GitHub, over the fake Git Data API of GitData.test-support.ts. GC0 runs the shared host commit laws of
// `/test`, H1 to H11, on the layer; GC1 to GC10 read what a commit sends, how each step fails, and the GitHub-only classes (c1) to
// (c9) of GitDataWorld.test-support.ts. They run in memory on every pull request, so the client's real decoding runs.
import * as GitHub from "@kalfa/github";
import { Effect, Option, Predicate, Redacted, Result, Schema } from "effect";
import { Base64 } from "effect/encoding";

import { failureWord, SEED } from "../CodeHost.test-support.ts";
import * as CodeHostTest from "../CodeHostTest.test-support.ts";
import {
  commitOf,
  commitSubject,
  filesAt,
  foldersAlong,
  gitDataFailingAt,
  heldTrees,
  json,
  ORDER,
  refsOf,
  rootOf,
  ROUTES,
  runCommit,
  seededData,
  setRef,
  stepOf,
  treeId,
  WRITES,
  looseBody,
} from "./GitData.test-support.ts";
import {
  GIT_DATA_REACHED,
  gitDataScene,
  gitDataWorld,
  reachedGitData,
  withSubmodule,
} from "./GitDataWorld.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

// ---------------------------------------------------------------------------------------------------------
// GC0 to GC10: a host commit on GitHub, over the fake Git Data API
// ---------------------------------------------------------------------------------------------------------

// GC0. Plant: leave the `hostCommits` call out (the tally below red); give a replaced file 100644 (H1 (b) red); PATCH with no lease
// read (H2 (j) red); send utf-8 blobs (H1 (f) red); keep a folder left empty (H1 (d) red).
CodeHostTest.hostCommits("github commits", commitSubject, { runs: 100, timeout: 60_000 });

// Vitest runs the tests of a file in order, so this one runs after every law the suite call above made.
it("GC0 scenario: the shared host commit laws ran to their end on GitHub", () => {
  // scenario: the suite's own tally; no generated input says which laws a suite names.
  expect(
    CodeHostTest.lawsRun("github commits"),
    "every host commit law ran to its end on /github",
  ).toEqual(CodeHostTest.COMMIT_LAWS.toSorted());
});

const COMMIT_FIELDS = ["id", "path", "holds", "ref", "other", "reason"] as const;

/** What a commit gave: the word for a commit, or its failure's tag and the fields a law reads. */
const told = (answer: Result.Result<unknown, { readonly _tag: string }>): unknown =>
  Result.isSuccess(answer)
    ? "a commit"
    : {
        _tag: answer.failure._tag,
        ...Object.fromEntries(
          COMMIT_FIELDS.flatMap((key) =>
            Predicate.hasProperty(answer.failure, key) ? [[key, answer.failure[key]] as const] : [],
          ),
        ),
      };

const tagOf = (answer: Result.Result<unknown, { readonly _tag: string }>): string =>
  Result.isSuccess(answer) ? "a commit" : answer.failure._tag;

/** What a commit gave: the word for a commit, or its failure's tag and a refusal's reason. */
const wordOf = (answer: Result.Result<unknown, { readonly _tag: string }>): string =>
  Result.isSuccess(answer) ? "a commit" : failureWord(answer.failure);

/** The steps a run sent, in order. */
const stepsOf = (requests: ReadonlyArray<GitHub.Request>) =>
  requests.map((request) => stepOf(request) ?? request.route);

const writesOf = (requests: ReadonlyArray<GitHub.Request>) =>
  stepsOf(requests).filter((step) => (WRITES as ReadonlyArray<string>).includes(step));

const PostedEntry = Schema.Struct({
  path: Schema.String,
  mode: Schema.Literals(["100644", "100755", "120000", "040000", "160000"]),
  type: Schema.Literals(["blob", "tree", "commit"]),
  sha: Schema.String,
});

const PostedTree = Schema.Struct({ tree: Schema.Array(PostedEntry) });

const bytesKey = (bytes: Uint8Array): string => [...bytes].join(",");

/** The shape of a made commit's requests: the parent, its folders, blobs, folders, the commit, then the lease read and the ref write. */
const MADE = /^commit( tree)+( blob)*( postTree)* postCommit( ref patch| (matching)+ postRef)$/u;

// GC1. Plant: read the ref first, before the blobs; send `base_tree` with a `null` sha for removed files; send `author`; encode the ref
// with `/` kept.
it.effect.prop(
  "GC1 what a commit sends: each made ask of (c1) and (c6) sends exactly the requests of the shape in order, reads each folder along its paths once, posts blobs as base64 of the exact bytes and folders deepest first as whole lists with no base_tree and no null, posts the commit with the message byte for byte, the one parent and no author or committer, reads the branch right before the ref write, PATCHes with force false, and names the branch in {ref} as encodeURIComponent writes it",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);

      for (const { label, ask } of world.made) {
        const { answer, after } = yield* runCommit(start, ask);
        const sent = after.sent;
        const steps = stepsOf(sent);
        const made = Result.getOrUndefined(answer);
        const { branch, parent } = ask.on;

        expect(told(answer), `${label}: a commit`).toBe("a commit");
        expect(steps.join(" "), `${label}: the requests of the shape, in order`).toMatch(MADE);
        expect(sent[0]?.params["commit_sha"], `${label}: first the parent`).toBe(parent);

        const reads = sent
          .filter((request) => stepOf(request) === "tree")
          .map((request) => request.params["tree_sha"]);
        expect(reads.toSorted(), `${label}: each folder along the paths, each once`).toEqual(
          [...foldersAlong(start, ask.repository, parent, [...ask.changes.keys()])].toSorted(),
        );

        const blobs = sent.filter((request) => stepOf(request) === "blob").map(looseBody);
        expect(
          blobs.map((body) => Object.keys(body).toSorted()),
          `${label}: each blob holds its content and encoding only`,
        ).toEqual(blobs.map(() => ["content", "encoding"]));
        expect(
          blobs.map((body) => body["encoding"]),
          `${label}: every blob base64`,
        ).toEqual(blobs.map(() => "base64"));
        expect(
          new Set(
            blobs.map((body) =>
              bytesKey(
                Result.getOrElse(
                  Base64.decode(String(body["content"])),
                  () => new Uint8Array([1, 2, 3]),
                ),
              ),
            ),
          ),
          `${label}: the blobs are the exact bytes of the new contents`,
        ).toEqual(
          new Set(
            [...ask.changes.values()].flatMap((change) =>
              change === "absent" ? [] : [bytesKey(change)],
            ),
          ),
        );

        const trees = sent.filter((request) => stepOf(request) === "postTree");
        const held = heldTrees(start, ask.repository);
        const posted: Array<string> = [];

        for (const request of trees) {
          const body = looseBody(request);
          const decoded = Schema.decodeUnknownOption(PostedTree)(body);

          expect(
            Object.keys(body),
            `${label}: a folder post holds its whole list and no base_tree`,
          ).toEqual(["tree"]);
          expect(
            Option.isSome(decoded),
            `${label}: every entry has a path, a mode, a type and a sha, none null`,
          ).toBe(true);

          const entries = Option.match(decoded, { onNone: () => [], onSome: (each) => each.tree });

          expect(
            entries.filter((entry) => entry.path.includes("/")),
            `${label}: each entry is one name`,
          ).toEqual([]);
          expect(
            entries.filter(
              (entry) =>
                entry.type === "tree" && !posted.includes(entry.sha) && !held.has(entry.sha),
            ),
            `${label}: deepest first: a folder names only folders posted before it or held by the parent`,
          ).toEqual([]);

          posted.push(treeId(after, entries) ?? "");
        }

        const committed = sent.find((request) => stepOf(request) === "postCommit");
        const body = looseBody(committed);

        expect(
          Object.keys(body).toSorted(),
          `${label}: the commit holds no author or committer`,
        ).toEqual(["message", "parents", "tree"]);
        expect(body["message"], `${label}: the message, byte for byte`).toBe(ask.message);
        expect(body["parents"], `${label}: the one parent`).toEqual([parent]);
        expect(body["tree"], `${label}: the root folder posted last`).toBe(posted.at(-1));

        const write = sent.at(-1);
        const lease = sent.at(-2);
        const ref = `heads/${branch}`;

        if (ask.on._tag === "OnBranch") {
          expect(stepOf(lease), `${label}: the lease read right before the PATCH`).toBe("ref");
          expect(
            lease?.path.endsWith(`/git/ref/${encodeURIComponent(ref)}`),
            `${label}: {ref} encoded`,
          ).toBe(true);
          expect(
            write?.path.endsWith(`/git/refs/${encodeURIComponent(ref)}`),
            `${label}: {ref} encoded`,
          ).toBe(true);
          expect(write?.body, `${label}: the PATCH moves by a fast-forward only`).toEqual({
            sha: made,
            force: false,
          });
        } else {
          const top = branch.split("/")[0] ?? branch;

          expect(stepOf(lease), `${label}: the lease read right before the POST`).toBe("matching");
          expect(
            lease?.path.endsWith(`/git/matching-refs/${encodeURIComponent(`heads/${top}`)}`),
            `${label}: {ref} is the first part, encoded`,
          ).toBe(true);
          expect(write?.body, `${label}: the POST makes the branch at the new commit`).toEqual({
            ref: `refs/heads/${branch}`,
            sha: made,
          });
        }
      }
    }),
  RUNS,
);

// GC2. Plant: post the commit, then compare folders; post a folder for an unchanged one.
it.effect.prop(
  "GC2 no change writes nothing: the empty edit sends only the parent and folder reads, a file replaced with its own bytes posts only the blob it compares, and absent on nothing alone posts nothing; each fails NoChange",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);
      const allowed: Readonly<Record<string, ReadonlyArray<string>>> = {
        "(i) the empty edit": [],
        "(i) a file replaced with its own bytes": ["blob"],
        "(e) absent on nothing, alone": [],
      };

      expect(
        world.core.asks.noChange.map((each) => each.label).toSorted(),
        "every class of no change",
      ).toEqual(Object.keys(allowed).toSorted());

      for (const { label, ask } of world.core.asks.noChange) {
        const { answer, after } = yield* runCommit(start, ask);

        expect(told(answer), `${label}: NoChange`).toEqual({ _tag: "NoChange" });
        expect(stepsOf(after.sent)[0], `${label}: the parent first`).toBe("commit");
        expect(
          [...new Set(writesOf(after.sent))],
          `${label}: no write but the blobs it needs to compare`,
        ).toEqual(allowed[label]);
      }

      const empty = world.core.asks.noChange.find((each) => each.ask.changes.size === 0);
      const seen = empty === undefined ? undefined : yield* runCommit(start, empty.ask);

      expect(
        [...new Set(stepsOf(seen?.after.sent ?? []))].filter(
          (step) => step !== "commit" && step !== "tree",
        ),
        "the empty edit sends only the parent and folder reads",
      ).toEqual([]);
    }),
  RUNS,
);

// GC3. Plant: post the blobs before `check`.
it.effect.prop(
  "GC3 refused before any write: an unknown parent, each NotAFile and each PathInTheWay of the world fails with its error and sends no POST or PATCH at all",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);
      const { asks, cf } = world.core;
      const cases = [
        {
          label: "(n) a parent of the fork only",
          ask: asks.unknownParent,
          failure: { _tag: "NoSuchCommit", id: cf },
        },
        ...asks.notAFile.map((each) => ({
          ...each,
          failure: { _tag: "NotAFile", path: each.path, holds: each.holds },
        })),
        ...asks.pathInTheWay.map((each) => ({
          ...each,
          failure: { _tag: "PathInTheWay", path: each.path, other: each.other },
        })),
      ];

      for (const { label, ask, failure } of cases) {
        const { answer, after } = yield* runCommit(start, ask);

        expect(told(answer), `${label}: its failure`).toEqual(failure);
        expect(
          after.sent.filter((request) => request.method !== "GET").map((request) => request.route),
          `${label}: no POST or PATCH`,
        ).toEqual([]);
      }
    }),
  RUNS,
);

// GC4. Plant: send `force: true` (a forced move goes through); map every 422 at the ref step to `RefMoved`; read a failed read after a
// 422 as nothing there; map a failed read again to `WriteMayHaveApplied`; map an unreadable lease read to `HostUnavailable`; refuse an
// unexplained 422 as `missing`.
it.effect.prop(
  "GC4 the race: a person's push of a child of the parent right before the PATCH gives RefMoved and keeps their commit, the asked new branch made right before the POST gives RefMoved, a branch made in its way gives RefInTheWay, a 422 with nothing moved gives HostRefused denied, a read after a 422 that fails gives that read's error, one that cannot be read gives HostUnreadable, and no other ref moved",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);
      const { repository } = world.core;

      for (const race of world.races) {
        const { answer, after } = yield* runCommit(race.set(start), race.ask);
        const refs = refsOf(after, repository);
        const before = refsOf(start, repository);

        expect(told(answer), `${race.label}: its failure`).toEqual(race.expected);

        for (const [ref, at] of Option.toArray(race.kept)) {
          const kept = at(after);

          expect(kept, `${race.label}: the person's ref is there`).toBeDefined();
          expect(
            commitOf(after, repository, kept ?? "")?.message,
            `${race.label}: at the person's commit`,
          ).toBe("a person's commit\n");
          expect(
            [...refs].filter(([name]) => name !== ref),
            `${race.label}: no other ref moved`,
          ).toEqual([...before].filter(([name]) => name !== ref));
        }

        if (Option.isNone(race.kept)) {
          expect([...refs], `${race.label}: no ref moved`).toEqual([...before]);
        }
      }
    }),
  RUNS,
);

const STEP_RUNS = { arbitrary: { runs: 25, seed: SEED }, timeout: 120_000 };

/** The client failure an error holds as its hidden cause, if any. */
const hiddenCause = (failure: unknown): unknown =>
  Predicate.hasProperty(failure, "cause") && Redacted.isRedacted(failure.cause)
    ? Redacted.value(failure.cause)
    : undefined;

// GC5. Plant: use `writeError` for the blob post (5xx red); use the read mapping at the PATCH (5xx red); drop the cause; map an
// `Undecodable` answer before the ref write to `HostUnavailable`; drop the cause from a `HostUnreadable`; refuse an object post's 404 as
// `missing`; refuse a read's 404 as `denied`.
it.effect.prop(
  "GC5 each failure at each step: every client failure at each read, object and ref step gives the error and the refusal's reason of the plan's table, an object post's 4xx refused as a write's, HostUnreadable for an answer it cannot read, a read or object step never gives WriteMayHaveApplied, no later step is sent after it, and each error made from it holds that very failure as its hidden cause",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);

      for (const each of world.steps) {
        const route = ROUTES[each.step];
        const ok =
          each.step === "blob" ||
          each.step === "postTree" ||
          each.step === "postCommit" ||
          each.step === "postRef"
            ? 201
            : 200;
        const { answer, after } = yield* runCommit(
          start,
          each.ask,
          gitDataFailingAt(start, route, each.failure.answers(route, ok)),
        );

        expect(wordOf(answer), `${each.label}: the error of the table`).toBe(each.expected);

        if (each.kind !== "ref") {
          expect(tagOf(answer), `${each.label}: nothing anyone can reach changed`).not.toBe(
            "WriteMayHaveApplied",
          );
        }

        expect(
          stepsOf(after.sent).filter(
            (step) => (ORDER[step as keyof typeof ORDER] ?? 99) > ORDER[each.step],
          ),
          `${each.label}: no later step is sent`,
        ).toEqual([]);

        if (
          Result.isFailure(answer) &&
          ["HostUnavailable", "HostRefused", "HostUnreadable", "WriteMayHaveApplied"].includes(
            answer.failure._tag,
          )
        ) {
          const cause = hiddenCause(answer.failure);

          expect(
            Predicate.isTagged(cause, "GitHubError") || Predicate.isTagged(cause, "RateLimited"),
            `${each.label}: the error holds the client's failure`,
          ).toBe(true);
          expect(
            Predicate.hasProperty(cause, "operation") ? cause.operation : undefined,
            `${each.label}: that very one`,
          ).toBe(route);
        }
      }
    }),
  STEP_RUNS,
);

// GC6. Plant: read an unknown mode as a file; trust the PATCH's answer without its sha; take a branch read of another name; take a
// matching-refs answer outside the asked first part; keep `HostUnavailable` for an answer about something else; map `pointsAt` to
// `HostUnreadable`; read matching-refs names as plain text and check only the ref in the way, so (k) makes a commit.
it.effect.prop(
  "GC6 answers refused on this side: a folder entry of an unknown mode, a cut folder, a name with a /, a sha256 tree id, a parent answer of another commit, a branch read of another branch, a matching-refs page outside the asked first part, one with a branch name git refuses in the way and (k) one with a name git refuses out of the way give HostUnreadable and send no ref write, a ref write answered at another commit gives WriteMayHaveApplied, never a commit",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);

      for (const each of world.refused) {
        const { answer, after } = yield* runCommit(
          { ...start, edits: new Map([[ROUTES[each.step], each.edit]]) },
          each.ask,
        );

        expect(tagOf(answer), `${each.label}: refused`).toBe(each.expected);

        if (each.expected === "HostUnreadable") {
          expect(
            writesOf(after.sent).filter((step) => step === "patch" || step === "postRef"),
            `${each.label}: no ref write`,
          ).toEqual([]);
        }
      }
    }),
  RUNS,
);

// GC7. Plant: map `160000` to `file`.
it.effect.prop(
  "GC7 a submodule: replacing it, removing it or a path through it fails NotAFile with what it holds and sends no write, and a change beside it keeps it in the new root with its id and mode",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const { repository, c1 } = world.core;
      const { name, sha } = world.submodule;
      const start = withSubmodule(repository, c1, name, sha)(seededData(world.seed));

      for (const { label, ask } of world.submodule.refused) {
        const { answer, after } = yield* runCommit(start, ask);

        expect(told(answer), `${label}: NotAFile`).toEqual({
          _tag: "NotAFile",
          path: name,
          holds: "submodule",
        });
        expect(writesOf(after.sent), `${label}: no write`).toEqual([]);
      }

      const { label, ask } = world.submodule.passed;
      const { answer, after } = yield* runCommit(start, ask);

      expect(told(answer), `${label}: a commit`).toBe("a commit");
      expect(
        rootOf(
          after,
          repository,
          Result.getOrElse(answer, () => ""),
        ).find((each) => each.path === name),
        `${label}: the submodule is kept, its id and mode as they were`,
      ).toEqual({ path: name, mode: "160000", type: "commit", sha });
    }),
  RUNS,
);

// GC8. Plant: count `tryx` for `try` (no `/` in the test); read only page one; read the ref in the way as a branch name, so
// `refs/heads/HEAD` gives HostUnreadable.
it.effect.prop(
  "GC8 in the way over pages: a new branch names the first branch in its way by code points though it is on the second page, never a name that only starts with the same text, a new branch only such names share text with is made, and a new branch HEAD/x names refs/heads/HEAD in its way",

  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);
      const { inTheWay, clear } = world.paging;

      const blocked = yield* runCommit(start, inTheWay.ask);

      expect(told(blocked.answer), `${inTheWay.label}: RefInTheWay`).toEqual({
        _tag: "RefInTheWay",
        ref: `refs/heads/${inTheWay.ask.on.branch}`,
        other: `refs/heads/${inTheWay.other}`,
      });
      expect(
        stepsOf(blocked.after.sent).filter((step) => step === "matching").length,
        `${inTheWay.label}: every page was read`,
      ).toBeGreaterThan(1);
      expect(
        writesOf(blocked.after.sent).filter((step) => step === "postRef"),
        `${inTheWay.label}: no branch made`,
      ).toEqual([]);

      const made = yield* runCommit(start, clear.ask);

      expect(told(made.answer), `${clear.label}: a commit`).toBe("a commit");
      expect(
        refsOf(made.after, world.core.repository).get(`refs/heads/${clear.ask.on.branch}`),
        `${clear.label}: made`,
      ).toBe(Result.getOrUndefined(made.answer));

      const { held } = world.paging;
      const underHead = yield* runCommit(
        setRef(start, world.core.repository, held.ref, Option.some(world.core.c1)),
        held.ask,
      );

      expect(told(underHead.answer), `${held.label}: RefInTheWay`).toEqual({
        _tag: "RefInTheWay",
        ref: `refs/heads/${held.ask.on.branch}`,
        other: held.ref,
      });
      expect(
        writesOf(underHead.after.sent).filter((step) => step === "postRef"),
        `${held.label}: no branch made`,
      ).toEqual([]);
    }),
  RUNS,
);

// GC9. Plant: prune only the deepest folder.
it.effect.prop(
  "GC9 folders left empty: removing every file of a folder two deep makes a commit with neither folder, and every other entry of the root keeps its id and mode",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);
      const { repository, c1 } = world.core;
      const { label, ask, folders } = world.emptied;
      const [top = ""] = folders;

      const { answer, after } = yield* runCommit(start, ask);

      expect(told(answer), `${label}: a commit`).toBe("a commit");
      expect(
        rootOf(
          after,
          repository,
          Result.getOrElse(answer, () => ""),
        ),
        `${label}: the root is the parent's without the folder, every other entry as it was`,
      ).toEqual(rootOf(start, repository, c1).filter((each) => each.path !== top));
      expect(
        [
          ...filesAt(
            after,
            repository,
            Result.getOrElse(answer, () => ""),
          ).keys(),
        ].filter((path) => folders.some((folder) => path.startsWith(`${folder}/`))),
        `${label}: no file is left in either folder`,
      ).toEqual([]);
    }),
  RUNS,
);

/** The steps a refused workflow file's ask sends up to the refused request: every earlier check passed. */
const REACHED = {
  postCommit: /^commit( tree)+ blob( postTree)+ postCommit$/u,
  patch: /^commit( tree)+ blob( postTree)+ postCommit ref patch$/u,
  postRef: /^commit( tree)+ blob( postTree)+ postCommit( matching)+ postRef$/u,
} as const;

/** The read a 422 at a ref write sends again, to say why. */
const AGAIN = { postCommit: undefined, patch: "ref", postRef: "matching" } as const;

// GC10. Plant: read a 404 at the PATCH as RefMoved; read a 422 at a ref write as RefMoved without reading again; map a 4xx at a ref
// write to WriteMayHaveApplied; drop the cause of a refused commit post; refuse the commit post's 404 as `missing`.
it.effect.prop(
  "GC10 a workflow file GitHub refuses: a new file under .github/workflows/ on a branch or a new one, answered 403, 404 or 422 at the commit post or the ref write, reaches that request, gives HostRefused denied, never missing, holding that very ClientError (its route, status and message) as its hidden cause, moves no ref, and sends nothing after it but the read again a 422 at a ref write asks",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const start = seededData(world.seed);
      const { repository } = world.core;

      for (const each of world.workflows) {
        const route = ROUTES[each.step];
        const refusal = json(route, each.status, {
          message: each.message,
          documentation_url: "https://docs.github.com/rest/git",
        });
        const { answer, after } = yield* runCommit(
          { ...start, refusals: new Map([[route, refusal]]) },
          each.ask,
        );
        const at = after.sent.findIndex((request) => request.route === route);
        const cause = Result.isFailure(answer) ? hiddenCause(answer.failure) : undefined;

        expect(
          stepsOf(after.sent.slice(0, at + 1)).join(" "),
          `${each.label}: every earlier check passed`,
        ).toMatch(REACHED[each.step]);
        expect(wordOf(answer), `${each.label}: HostRefused denied`).toBe("HostRefused denied");
        expect(
          Schema.is(GitHub.GitHubError)(cause) && Predicate.isTagged(cause.reason, "ClientError")
            ? {
                operation: cause.operation,
                status: cause.reason.status,
                message: cause.reason.message,
              }
            : cause,
          `${each.label}: the error holds GitHub's very answer`,
        ).toEqual({ operation: route, status: each.status, message: each.message });
        expect([...refsOf(after, repository)], `${each.label}: no ref moved`).toEqual([
          ...refsOf(start, repository),
        ]);

        const again = each.status === 422 ? AGAIN[each.step] : undefined;
        const later = stepsOf(after.sent.slice(at + 1));

        expect(
          later.filter((step) => step !== again),
          `${each.label}: nothing after the refused request but the read again`,
        ).toEqual([]);

        if (again !== undefined) {
          expect(later.length, `${each.label}: a 422 at a ref write is read again`).toBeGreaterThan(
            0,
          );
        }
      }
    }),
  STEP_RUNS,
);
