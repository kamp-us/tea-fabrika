// R1: what `make` does with the adapter's own `rebase`, on a stand-in `Raw` that logs each call it gets. `make` refuses a branch it cannot rebase before it asks the
// adapter, takes the adapter's commits whole when it answers some, runs the merge path when it answers none, and passes the adapter's failure on. The committer's time is
// read once, for the adapter and for the merge path alike. No git runs here: the adapter's own laws are in ProcessRepository.test.ts and, on real git, in
// ProcessRepository.integration.test.ts.
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Option, Result, Schema } from "effect";
import type { NonEmptyReadonlyArray } from "effect/Array";
import { TestClock } from "effect/testing";

import * as Commit from "./Commit.ts";
import * as CommitId from "./CommitId.ts";
import {
  committerFrom,
  textureArb,
  type FlatSignature,
  type Texture,
} from "./History.test-support.ts";
import { bytes as objectBytes } from "./internal/object.ts";
import { flatAt, numAt, traced } from "./Laws.test-support.ts";
import { expectFailure, settings } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import type * as Settings from "./Settings.ts";
import * as Tree from "./Tree.ts";

/** An id from a drawn number: its own two digits, then the number's digits. */
const hex = (texture: Texture, k: number): string =>
  `${(k % 256).toString(16).padStart(2, "0")}${numAt(texture, k).toString(16).padStart(8, "0").repeat(5).slice(2)}`;

const commitId = (text: string): CommitId.CommitId =>
  Schema.decodeUnknownSync(CommitId.CommitId)(text);

const treeId = (text: string): Tree.TreeId => Schema.decodeUnknownSync(Tree.TreeId)(text);

const plainSignature = (flat: FlatSignature) => ({
  name: flat.name,
  email: flat.email,
  at: { seconds: flat.seconds, offset: flat.offset },
});

interface Parts {
  readonly id: string;
  readonly tree: string;
  readonly parents: ReadonlyArray<string>;
  readonly author: FlatSignature;
  readonly committer: FlatSignature;
  readonly message: string;
}

const makeCommit = (parts: Parts): Commit.Commit =>
  Schema.decodeUnknownSync(Commit.Commit)({
    id: parts.id,
    tree: parts.tree,
    parents: parts.parents,
    author: plainSignature(parts.author),
    committer: plainSignature(parts.committer),
    message: parts.message,
  });

const flatten = (signature: Commit.Signature): FlatSignature => ({
  name: signature.name,
  email: signature.email,
  seconds: signature.at.seconds,
  offset: signature.at.offset,
});

const nonEmpty = <A>(items: ReadonlyArray<A>): NonEmptyReadonlyArray<A> => {
  const [first, ...rest] = items;

  if (first === undefined) {
    throw new Error("a law draws at least one commit");
  }

  return [first, ...rest];
};

const refused = new Repository.GitUnavailable({
  reason: new Repository.Unreadable({ cause: new Error("refused") }),
});

/** What the adapter's own `rebase` answers, and how far the clock moves in it. */
type Reply =
  | { readonly kind: "some"; readonly commits: NonEmptyReadonlyArray<Commit.Commit> }
  | { readonly kind: "none"; readonly ticks: number }
  | { readonly kind: "fails" };

const unused = (): Effect.Effect<never> => Effect.die("this law calls nothing but a rebase");

/** One `rebase` of `own` through `make` on a stand-in adapter: its answer, and what the adapter was asked, in order. */
const rebased = (
  texture: Texture,
  config: Settings.Settings,
  own: ReadonlyArray<Commit.Commit>,
  onto: string,
  reply: Reply,
) =>
  Effect.gen(function* () {
    const log: Array<string> = [];
    const asked: Array<unknown> = [];
    const merges: Array<unknown> = [];
    const written: Array<Parameters<Repository.Raw["writeCommit"]>[0]> = [];

    const raw: Repository.Raw = {
      readCommit: unused,
      readRefs: unused,
      walk: () => Effect.succeed(own),
      mergeBases: unused,
      isAncestor: unused,
      patchId: unused,
      readFile: unused,
      readFiles: unused,
      diff: unused,
      editTree: unused,
      moveRef: unused,
      remoteUrl: unused,
      fetch: unused,
      mergeTrees: (merge) =>
        Effect.sync(() => {
          log.push("mergeTrees");
          merges.push(merge);

          return treeId(hex(texture, 50 + merges.length - 1));
        }),
      writeCommit: (commit) =>
        Effect.sync(() => {
          log.push("writeCommit");
          written.push(commit);

          return makeCommit({
            id: hex(texture, 70 + written.length - 1),
            tree: commit.tree,
            parents: commit.parents,
            author: flatten(commit.author),
            committer: flatten(commit.committer),
            message: commit.message,
          });
        }),
      rebase: (request) =>
        Effect.gen(function* () {
          log.push("rebase");
          asked.push(request);

          if (reply.kind === "fails") {
            return yield* refused;
          }

          if (reply.kind === "none") {
            yield* TestClock.adjust(Duration.seconds(reply.ticks));

            return Option.none();
          }

          return Option.some(reply.commits);
        }),
    };

    const repo = Repository.make(raw, config);
    const first = own[0];
    const last = own.at(-1);

    const ran = yield* traced(
      Effect.result(
        repo.rebase({
          upstream: commitId(first?.parents[0] ?? hex(texture, 1)),
          commit: last?.id ?? commitId(hex(texture, 2)),
          onto: commitId(onto),
        }),
      ),
    );

    // What the span says of whether the adapter's own commits were the answer.
    const replayed = Object.fromEntries(
      ran.spans.find((span) => span.name === "git.rebase")?.attributes ?? [],
    )["kalfa.git.replayed"];

    return { answer: ran.answer, replayed, log, asked, merges, written };
  });

// Plant (R1): call `raw.rebase` before the NUL check, so a NUL in a message reaches the adapter, (i) red; call it before the merge and root checks,
// (i) red; call it before the size check, (i) red; call it with no own commits, (i) red; merge after the adapter answered some, (j) red; treat a failure as none,
// so the merge path runs and the call answers, (j) red; read the clock again for the merge path, so a clock that moved in the adapter gives the written commits another
// second, (j) red; answer the merge path's commits when the adapter answered some, (j) red; pass the adapter the commits with no parent, so it must guess one, (j) red.
it.effect.prop(
  "R1 make and the adapter's rebase: every refusal fails before raw.rebase is called; no own commits answers [] with no call; some is the answer with no mergeTrees and no writeCommit; none runs the merge path; a failure is the call's failure; raw.rebase gets the committer whose time the clock gave once",
  { texture: textureArb },
  ({ texture }) =>
    Effect.gen(function* () {
      const bot = committerFrom(flatAt(texture, 4));
      const config = settings({}, bot);
      const seconds = 1_700_000_000 + (numAt(texture, 6) % 1_000_000);
      yield* TestClock.setTime(seconds * 1000 + (numAt(texture, 7) % 1000));

      const count = 1 + (numAt(texture, 8) % 3);
      const onto = hex(texture, 2);
      const word = (k: number): string => texture.words[k % texture.words.length] ?? "";

      const parts = (nth: number): ReadonlyArray<Parts> =>
        Array.from({ length: nth }, (_, i) => ({
          id: hex(texture, 10 + i),
          tree: hex(texture, 30 + i),
          parents: [i === 0 ? hex(texture, 3) : hex(texture, 10 + i - 1)],
          author: flatAt(texture, 1 + i),
          committer: flatAt(texture, 5),
          message: `${word(i)}\n`,
        }));

      const line = (nth: number): ReadonlyArray<Commit.Commit> => parts(nth).map(makeCommit);

      const clean = line(count);
      const noAdapter = ["rebase", "mergeTrees", "writeCommit"] as const;

      // (i) Refusals before the adapter: the log holds nothing of the three calls.
      interface Refusal {
        readonly label: string;
        readonly own: ReadonlyArray<Commit.Commit>;
        readonly config: Settings.Settings;
        readonly kind: abstract new (...args: never[]) => object;
      }

      const merge = makeCommit({
        id: hex(texture, 20),
        tree: hex(texture, 31),
        parents: [hex(texture, 10), hex(texture, 21)],
        author: flatAt(texture, 1),
        committer: flatAt(texture, 5),
        message: "merge\n",
      });

      const root = makeCommit({
        id: hex(texture, 22),
        tree: hex(texture, 32),
        parents: [],
        author: flatAt(texture, 1),
        committer: flatAt(texture, 5),
        message: "root\n",
      });

      const nul = makeCommit({
        id: hex(texture, 23),
        tree: hex(texture, 33),
        parents: [hex(texture, 3)],
        author: flatAt(texture, 1),
        committer: flatAt(texture, 5),
        message: `${word(0)}\0${word(1)}\n`,
      });

      // The size a new commit has: its old tree, author and message, one parent, and the settings' committer at the clock's second.
      const written = (each: Commit.Commit): number =>
        objectBytes({
          tree: each.tree,
          parents: [each.id],
          author: each.author,
          committer: new Commit.Signature({ ...bot, at: { seconds, offset: "+0000" } }),
          message: each.message,
        }).length;

      const refusals: ReadonlyArray<Refusal> = [
        {
          label: "a merge commit",
          own: [...line(1), merge],
          config,
          kind: Repository.CannotRebase,
        },
        { label: "a root", own: [root], config, kind: Repository.CannotRebase },
        { label: "a NUL in a message", own: [nul], config, kind: Repository.NulInMessage },
        {
          label: "a commit past limits.bytes",
          own: clean,
          config: settings({ bytes: Math.max(...clean.map(written)) - 1 }, bot),
          kind: Repository.TooLargeToWrite,
        },
      ];

      for (const { label, own, config: refusing, kind } of refusals) {
        const ran = yield* rebased(texture, refusing, own, onto, {
          kind: "some",
          commits: nonEmpty(clean),
        });
        expect(Result.isFailure(ran.answer), `${label}: the call fails`).toBe(true);

        if (Result.isFailure(ran.answer)) {
          expectFailure(ran.answer.failure, kind, {}, label);
        }

        expect(ran.replayed, `${label}: not replayed`).toBe(false);

        for (const call of noAdapter) {
          expect(ran.log, `${label}: no ${call}`).not.toContain(call);
        }
      }

      // (i) No own commits: the answer is [] and nothing is asked.
      {
        const ran = yield* rebased(texture, config, [], onto, {
          kind: "some",
          commits: nonEmpty(clean),
        });
        expect(
          Result.isSuccess(ran.answer) ? ran.answer.success : undefined,
          "no own commits answers []",
        ).toEqual([]);
        expect(ran.log, "no own commits: no call after the walk").toEqual([]);
        expect(ran.replayed, "no own commits: not replayed").toBe(false);
      }

      // (j) Some: the adapter's commits are the answer, whole, and nothing is merged or written.
      const replayed = parts(count).map((each, i) =>
        makeCommit({
          ...each,
          id: hex(texture, 90 + i),
          parents: [i === 0 ? onto : hex(texture, 90 + i - 1)],
        }),
      );

      const asked = [
        {
          onto: commitId(onto),
          commits: clean.map((each) => ({ commit: each, parent: each.parents[0] })),
          committer: new Commit.Signature({ ...bot, at: { seconds, offset: "+0000" } }),
        },
      ];

      {
        const ran = yield* rebased(texture, config, clean, onto, {
          kind: "some",
          commits: nonEmpty(replayed),
        });
        expect(ran.log, "some: the adapter alone").toEqual(["rebase"]);
        expect(ran.replayed, "some: the span says replayed").toBe(true);
        expect(ran.asked, "some: what the adapter was asked").toEqual(asked);
        expect(
          Result.isSuccess(ran.answer) ? ran.answer.success : undefined,
          "some: the adapter's commits, whole",
        ).toEqual(replayed);
      }

      // (j) None: the merge path runs for each own commit, on the committer the adapter was given, though the clock moved in the adapter.
      {
        const ticks = 1 + (numAt(texture, 9) % 5);
        const ran = yield* rebased(texture, config, clean, onto, { kind: "none", ticks });
        expect(ran.asked, "none: what the adapter was asked").toEqual(asked);
        expect(ran.replayed, "none: the span says not replayed").toBe(false);

        expect(ran.log, "none: the adapter, then a merge and a write for each own commit").toEqual([
          "rebase",
          ...clean.flatMap(() => ["mergeTrees", "writeCommit"]),
        ]);

        expect(
          ran.written.map((commit) => commit.committer),
          "none: every written commit has the committer the adapter was given",
        ).toEqual(
          clean.map(() => new Commit.Signature({ ...bot, at: { seconds, offset: "+0000" } })),
        );

        expect(ran.merges, "none: each commit is merged over the one before").toEqual(
          clean.map((each, i) => ({
            mergeBase: each.parents[0],
            ours: commitId(i === 0 ? onto : hex(texture, 70 + i - 1)),
            theirs: each.id,
          })),
        );

        expect(
          Result.isSuccess(ran.answer) ? ran.answer.success.map((commit) => commit.id) : [],
          "none: the written commits",
        ).toEqual(clean.map((_, i) => hex(texture, 70 + i)));

        // Put the clock back for the laws below.
        yield* TestClock.setTime(seconds * 1000);
      }

      // (j) A failure: the call's failure, and no merge.
      {
        const ran = yield* rebased(texture, config, clean, onto, { kind: "fails" });
        expect(ran.log, "a failure: the adapter alone").toEqual(["rebase"]);
        expect(ran.replayed, "a failure: not replayed").toBe(false);
        expect(
          Result.isFailure(ran.answer) ? ran.answer.failure : undefined,
          "a failure is the call's failure",
        ).toBe(refused);
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);
