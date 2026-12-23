// The git-binary adapter's laws on a stand-in spawner, for `rebase` (P24, P25): the merge path, and the replay path
// git 2.44 and newer runs in front of it.
// The adapter's stand-in laws run in six files by part, so each runs in its own worker (ticket 2856).
import { expect, it } from "@effect/vitest";
import { Arbitrary, Duration, Effect, Fiber, Result } from "effect";
import { TestClock } from "effect/testing";

import * as Commit from "./Commit.ts";
import {
  commitIdArb,
  committerFrom,
  flatSignatureArb,
  messageVariants,
  wordArb,
  type Committer,
  type FlatSignature,
} from "./History.test-support.ts";
import { joined } from "./internal/bytes.ts";
import { bytes as objectBytes } from "./internal/object.ts";
import {
  int,
  commitIdFrom,
  open,
  isTimedOut,
  startConfigs,
  GIT_DIR,
  heldDisk,
  mergeArgs,
  START,
  ZEROS,
  CHECK,
  encoder,
  treeIdFrom,
  answerFailure,
  SHALLOW,
} from "./ProcessRepository.test-support.ts";
import { expectFailure } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import { settings } from "./RepositoryTest.test-support.ts";
import { settle } from "./Settle.test-support.ts";
import { mergeTreeOutput, type Call, type Reply, type Table } from "./StandIn.test-support.ts";

const decoder = new TextDecoder();

// ---------------------------------------------------------------------------------------------------------------------
// Ticket 1936, slice 1: `rebase` on the stand-in (P24). The merge path asks git for the walk, and then, for each own commit, a
// merge and a write. Slice 2 puts `git replay` in front of it on git 2.44 and newer (P25): P24 holds the merge path as it runs after a
// replay that answers none, and P25 holds the replay path and every way it answers none.
// ---------------------------------------------------------------------------------------------------------------------

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const asSignature = (flat: FlatSignature): Commit.Signature =>
  new Commit.Signature({
    name: flat.name,
    email: flat.email,
    at: { seconds: flat.seconds, offset: flat.offset },
  });

/** What one rebase is drawn from. `first` is the message of the first own commit, when a law wants one that is not among the drawn ones. */
interface SceneInput {
  readonly a: string;
  readonly own: number;
  readonly word: string;
  readonly person: FlatSignature;
  readonly author: FlatSignature;
  readonly first?: string;
}

/**
 * One rebase on the stand-in, by number: the ids, the old commits' objects, what a merge path would write for each, and what git's replay
 * would have made for each. Ids are two hex digits and then the drawn rest: 1 the upstream, 2 `onto`, 3 the base, 10 and up the own commits, 30 and up
 * their trees, 50 and up the merged trees, 60 and up the trees replay makes, 70 and up the commits the merge path writes, 90 and up the commits replay makes.
 */
const rebaseScene = (drawn: SceneInput) => {
  const { a, own, word, person, author } = drawn;
  const id = (k: number): string => `${k.toString(16).padStart(2, "0")}${a.slice(2)}`;
  const line = Array.from({ length: own }, (_, i) => id(10 + i));
  const messages = messageVariants(word).filter(([label]) => label !== "a NUL");
  const old = asSignature(author);
  const oldCommitter = asSignature(person);

  const messageFor = (i: number): string =>
    i === 0 && drawn.first !== undefined ? drawn.first : (messages[i % messages.length]?.[1] ?? "");

  const parentFor = (i: number): string => (i === 0 ? id(3) : id(10 + i - 1));

  const table: Table = {
    commits: [id(1), id(2), id(3), ...line, ...line.map((_, i) => id(70 + i))],
    trees: [...line.map((_, i) => id(50 + i)), ...line.map((_, i) => id(30 + i))],
    refs: [],
  };

  const objects = line.map((each, i) => {
    const body = objectBytes({
      tree: treeIdFrom(id(30 + i)),
      parents: [commitIdFrom(parentFor(i))],
      author: old,
      committer: oldCommitter,
      message: messageFor(i),
    });

    return joined([encoder.encode(`${each} commit ${body.length}\n`), body, encoder.encode("\n")]);
  });

  return {
    id,
    own,
    line,
    tip: line.at(-1) ?? "",
    upstream: commitIdFrom(id(1)),
    onto: commitIdFrom(id(2)),
    parentFor,
    merged: (i: number): string => id(50 + i),
    written: (i: number): string => id(70 + i),
    fresh: (i: number): string => id(90 + i),
    tipBefore: (i: number): string => (i === 0 ? id(2) : id(70 + i - 1)),
    messageFor,
    old,
    bot: committerFrom(person),
    table,
    objects,
    /** The bytes of the commit replay makes for own commit `i`, which is what the merge path would write if it took replay's tree: `over` changes a field. */
    exact: (
      i: number,
      seconds: number,
      committer: Committer,
      over: Partial<Parameters<typeof objectBytes>[0]> = {},
    ): Uint8Array =>
      objectBytes({
        tree: treeIdFrom(id(60 + i)),
        parents: [commitIdFrom(i === 0 ? id(2) : id(90 + i - 1))],
        author: old,
        committer: new Commit.Signature({ ...committer, at: { seconds, offset: "+0000" } }),
        message: messageFor(i),
        ...over,
      }),
  };
};

type Scene = ReturnType<typeof rebaseScene>;

/** What the stand-in's git does on a rebase, apart from the clean replay. */
interface Drive {
  /** git's version is 2.<minor>.0. */
  readonly minor: number;
  /** The own commit whose merge conflicts, when there is one. */
  readonly conflict?: number;
  /** The settings' committer, when it is not the scene's. */
  readonly committer?: Committer;
  /** `limits.bytes`. */
  readonly most?: number;
  /** What the create of the scratch ref answers. */
  readonly create?: Reply;
  /** What `replay` answers, from the ref it was given. */
  readonly replay?: (ref: string) => Reply;
  /** What `rev-list` answers after replay. */
  readonly listed?: Reply;
  /** The type `cat-file --batch-check` says of the commit replay made for own commit `i`. */
  readonly kind?: (i: number) => string;
  /** The bytes `cat-file` holds for the commit replay made for own commit `i`, from the bytes the merge path would write. */
  readonly body?: (i: number, exact: Uint8Array) => Uint8Array;
  /** The command that never answers, and so is the one the time limit cuts. */
  readonly hang?: "replay" | "batch";
  /** What the delete of the scratch ref answers: an exit code, or never. */
  readonly release?: Reply;
  /** The exit code `cat-file --batch-check` ends with after replay, beside the output it prints. */
  readonly checkExit?: number;
  /** The exit code `cat-file --batch` ends with after replay, beside the output it prints. */
  readonly batchExit?: number;
  /** `cat-file --batch` prints all but the last object it was asked for. */
  readonly fewer?: boolean;
  /** The id `cat-file --batch` names in the header of the object it prints for own commit `i`, when it is not the one asked for. */
  readonly named?: (i: number) => string | undefined;
}

const WRITING = [CHECK, ["hash-object", "-t", "commit", "-w", "--stdin"]];

/** The commands of the walk, which every rebase starts with. */
const walkCommands = (scene: Scene) => [
  CHECK,
  SHALLOW,
  [
    "rev-list",
    "--topo-order",
    "--reverse",
    "--max-count=1001",
    scene.tip,
    "--not",
    scene.id(1),
    scene.id(2),
  ],
  CHECK,
  ["cat-file", "--batch"],
];

/** A command's whole arguments, from its own. */
const started = (rest: ReadonlyArray<string>): ReadonlyArray<string> => [...START, ...rest];

const mergeCommands = (scene: Scene, i: number, flagged: boolean) => [
  started(CHECK),
  mergeArgs(flagged, {
    mergeBase: scene.parentFor(i),
    ours: scene.tipBefore(i),
    theirs: scene.line[i] ?? "",
  }),
];

/**
 * The merge path, as whole arguments: a merge and a write for each own commit oldest first, or the merges stop at the one that conflicts. `flagged` is
 * whether git takes the base by `--merge-base`.
 */
const mergePath = (scene: Scene, conflict: number, flagged = true) =>
  Array.from({ length: Math.min(scene.own, conflict + 1) }, (_, i) => [
    ...mergeCommands(scene, i, flagged),
    ...(i === conflict ? [] : WRITING.map(started)),
  ]).flat();

/** The commands of the replay path, named by step, for the scratch ref `ref`. */
const replayCommands = (scene: Scene, ref: string) => ({
  create: ["update-ref", "--no-deref", ref, scene.id(2), ZEROS],
  replay: [
    "-c",
    "i18n.commitEncoding=UTF-8",
    "-c",
    "i18n.logOutputEncoding=UTF-8",
    "-c",
    "replay.refAction=print",
    "replay",
    "--advance",
    ref,
    `^${scene.parentFor(0)}`,
    scene.tip,
  ],
  list: [
    "rev-list",
    "--reverse",
    "--topo-order",
    `--max-count=${scene.own + 1}`,
    scene.fresh(scene.own - 1),
    "--not",
    scene.id(2),
  ],
  check: CHECK,
  batch: ["cat-file", "--batch"],
  release: ["update-ref", "--no-deref", "-d", ref],
});

type Step = keyof ReturnType<typeof replayCommands>;

const EVERY_STEP: ReadonlyArray<Step> = ["create", "replay", "list", "check", "batch", "release"];

const REBASE_REF = /^refs\/kalfa\/rebase\/[0-9a-f]{16}$/;

const lineEnded = (ids: ReadonlyArray<string>): string => ids.map((each) => `${each}\n`).join("");

/** One `rebase` of the scene on the stand-in, with the clock at `seconds` and 999 milliseconds. A command that `drive` hangs ends with the call's time limit. */
const ranRebase = (scene: Scene, seconds: number, drive: Drive) =>
  Effect.gen(function* () {
    let merges = 0;
    let hashes = 0;
    const most = drive.most ?? 1_000_000;
    const committer = drive.committer ?? scene.bot;
    const newest = scene.fresh(scene.own - 1);
    const madeIds = scene.line.map((_, i) => scene.fresh(i));

    // Each own commit's bytes are made once a call, not once a `cat-file`.
    const bodies = new Map<number, Uint8Array>();

    const bodyFor = (i: number): Uint8Array => {
      const kept = bodies.get(i);

      if (kept !== undefined) {
        return kept;
      }

      const exact = scene.exact(i, seconds, committer);
      const body = drive.body === undefined ? exact : drive.body(i, exact);
      bodies.set(i, body);

      return body;
    };

    const script = (call: Call): Reply => {
      switch (call.verb) {
        case "version":
          return { code: 0, stdout: `git version 2.${drive.minor}.0\n` };
        case "rev-parse":
          return {
            code: 0,
            stdout: call.rest.includes("--is-shallow-repository") ? "false\n" : `${GIT_DIR}\n`,
          };
        case "update-ref":
          return call.rest.includes("-d")
            ? (drive.release ?? { code: 0 })
            : (drive.create ?? { code: 0 });
        case "replay":
          return drive.hang === "replay"
            ? "hang"
            : (
                drive.replay ??
                ((ref: string): Reply => ({
                  code: 0,
                  stdout: `update ${ref} ${newest} ${scene.id(2)}\n`,
                }))
              )(call.rest[1] ?? "");
        case "rev-list":
          return call.rest.includes(newest)
            ? (drive.listed ?? { code: 0, stdout: lineEnded(madeIds) })
            : { code: 0, stdout: lineEnded(scene.line) };
        case "cat-file": {
          const asked = decoder
            .decode(call.input)
            .split("\n")
            .filter((each) => each !== "");

          const replayed = asked.some((each) => madeIds.includes(each) || each === scene.id(99));

          if (call.rest.includes("--batch-check")) {
            return {
              code: replayed ? (drive.checkExit ?? 0) : 0,
              stdout: asked
                .map((each) => {
                  const i = madeIds.indexOf(each);

                  if (i !== -1) {
                    const kind = drive.kind?.(i) ?? "commit";

                    if (kind === "missing") {
                      return `${each} missing\n`;
                    }

                    return `${each} ${kind} ${kind === "commit" ? bodyFor(i).length : 0}\n`;
                  }

                  return scene.table.commits.includes(each)
                    ? `${each} commit ${Math.min(200, most)}\n`
                    : scene.table.trees.includes(each)
                      ? `${each} tree 0\n`
                      : `${each} missing\n`;
                })
                .join(""),
            };
          }

          if (!replayed) {
            return { code: 0, stdout: joined(scene.objects) };
          }

          return drive.hang === "batch"
            ? "hang"
            : {
                code: drive.batchExit ?? 0,
                stdout: joined(
                  (drive.fewer === true ? asked.slice(0, -1) : asked).flatMap((each) => {
                    const i = madeIds.indexOf(each);
                    const body = bodyFor(i);

                    return [
                      encoder.encode(`${drive.named?.(i) ?? each} commit ${body.length}\n`),
                      body,
                      encoder.encode("\n"),
                    ];
                  }),
                ),
              };
        }

        case "merge-tree": {
          const k = merges++;

          return k === drive.conflict
            ? { code: 1, stdout: mergeTreeOutput(scene.merged(k), ["clash"]) }
            : { code: 0, stdout: mergeTreeOutput(scene.merged(k)) };
        }

        case "hash-object":
          return { code: 0, stdout: `${scene.written(hashes++)}\n` };
        default:
          return { code: 0 };
      }
    };

    const { repo, stand } = yield* open(
      script,
      {},
      undefined,
      settings(most === 1_000_000 ? {} : { bytes: most }, committer),
      heldDisk().layer,
    );

    yield* TestClock.setTime(seconds * 1000 + 999);
    const opened = (yield* stand.calls).length;
    const asking = repo.rebase({
      upstream: scene.upstream,
      commit: commitIdFrom(scene.tip),
      onto: scene.onto,
    });

    // A delete that never answers is cut at `limits.kill`, 5 seconds, which is before the call's own limit of 10.
    if (drive.hang !== undefined || drive.release === "hang") {
      // Detached, so a call that never ends is left behind and never holds the law: its finalizers cannot be interrupted either.
      const fiber = yield* Effect.forkDetach(Effect.result(asking));
      yield* settle;
      yield* TestClock.adjust(Duration.millis(1));
      yield* TestClock.adjust(Duration.seconds(drive.hang === undefined ? 5 : 10));
      const ended = fiber.pollUnsafe() !== undefined;

      // A call that has not ended is reported as it is, so the law fails on it and never waits for it.
      if (!ended) {
        const nothing: ReadonlyArray<Commit.Commit> = [];

        return { answer: Result.succeed(nothing), seen: (yield* stand.calls).slice(opened), ended };
      }

      const answer = yield* Fiber.join(fiber);

      return { answer, seen: (yield* stand.calls).slice(opened), ended };
    }

    const answer = yield* Effect.result(asking);

    return { answer, seen: (yield* stand.calls).slice(opened), ended: true };
  });

/** What a command of a rebase carries: the rename limit pin, the attributes' source and the committer in its environment. */
const carried = (call: Call) => ({
  verb: call.verb,
  renameLimit: startConfigs(call.args).includes("merge.renameLimit=7000"),
  attributes: call.env["GIT_ATTR_SOURCE"],
  committer: [
    call.env["GIT_COMMITTER_NAME"],
    call.env["GIT_COMMITTER_EMAIL"],
    call.env["GIT_COMMITTER_DATE"],
  ],
});

/** Every command of a rebase carries the pinned merge settings and the empty tree as the attributes' source, and only `replay` carries a committer, in its environment. */
const expectPinned = (
  seen: ReadonlyArray<Call>,
  committer: Committer,
  seconds: number,
  place: string,
): void => {
  expect(
    seen.map(carried),
    `${place}: every command's pins, and a committer on replay alone`,
  ).toEqual(
    seen.map((call) => ({
      verb: call.verb,
      renameLimit: true,
      attributes: EMPTY_TREE,
      committer:
        call.verb === "replay"
          ? [committer.name, committer.email, `@${seconds} +0000`]
          : [undefined, undefined, undefined],
    })),
  );
};

// Plant: drop the rename limit pin: red; set `GIT_ATTR_SOURCE` only on `merge-tree`, so another command lacks it: red; run
// `merge-tree --merge-base` on 2.39: red; open on 2.38: red; merge over the new tip's own parent and not the old commit's parent: red; hash the commit before its
// tree is merged: red. Plant (slice 2): run the merge path before replay, so on 2.44 and newer the commands are not walk, create, replay,
// release and then the merges: red; run replay on 2.43 or older, (a) red.
it.effect.prop(
  "P24 the merge path on the stand-in: after the walk's commands, cat-file --batch-check, merge-tree --merge-base=<parent> <tip> <commit>, cat-file --batch-check and hash-object for each own commit, oldest first, a conflict ends the call after its merge, every command carries the rename limit and the empty tree as the attributes' source, git 2.38 does not open and runs none of them, git 2.39 runs the same commands with the older way's merge-tree, git 2.40 to 2.43 runs these commands and nothing else, and git 2.44 and newer runs them after a replay that answers none",
  {
    a: commitIdArb,
    own: int(1, 4),
    conflictAt: int(0, 5),
    minor: int(40, 43),
    modern: int(44, 80),
    person: flatSignatureArb,
    author: flatSignatureArb,
    word: wordArb,
    seconds: int(0, 4_000_000_000),
  },
  ({ a, own, conflictAt, minor, modern, person, author, word, seconds }) =>
    Effect.gen(function* () {
      const scene = rebaseScene({ a, own, word, person, author });

      // The merge path, as it runs on git 2.39 to 2.43 and, on 2.44 and newer, after replay answered none: `before` is what ran between the walk and the merges.
      const expectMerged = (
        ran: Effect.Success<ReturnType<typeof ranRebase>>,
        before: ReadonlyArray<ReadonlyArray<string>>,
        place: string,
        flagged = true,
      ) => {
        const { answer, seen } = ran;
        const conflicts = conflictAt < own;
        const expected = [
          ...[...walkCommands(scene), ...before].map(started),
          ...mergePath(scene, conflictAt, flagged),
        ];

        expect(
          seen.map((call) => call.args),
          `${place}: the commands, in order`,
        ).toEqual(expected);

        expectPinned(seen, scene.bot, seconds, place);

        if (conflicts) {
          expectFailure(
            answerFailure(answer, `${place}: a conflict`),
            Repository.Conflict,
            { paths: ["clash"] },
            `${place}: a conflict ends the call`,
          );
        } else {
          const made = Result.isSuccess(answer) ? answer.success : [];
          expect(
            made.map((commit) => commit.id),
            `${place}: the commits git wrote`,
          ).toEqual(scene.line.map((_, i) => scene.written(i)));

          // Each commit is written from the bytes of the old one's author and message, the new tip, and the settings' committer at the clock's second.
          const hashed = seen
            .filter((call) => call.verb === "hash-object")
            .map((call) => call.input);

          expect(hashed, `${place}: the bytes written`).toEqual(
            scene.line.map((_, i) =>
              objectBytes({
                tree: treeIdFrom(scene.merged(i)),
                parents: [commitIdFrom(scene.tipBefore(i))],
                author: scene.old,
                committer: new Commit.Signature({ ...scene.bot, at: { seconds, offset: "+0000" } }),
                message: scene.messageFor(i),
              }),
            ),
          );
        }
      };

      expectMerged(
        yield* ranRebase(scene, seconds, { minor, conflict: conflictAt }),
        [],
        `git 2.${minor}`,
      );

      // On git 2.44 and newer, a replay that exits 1 answers none, and the merge path follows, with the scratch ref made and released.
      const after = yield* ranRebase(scene, seconds, {
        minor: modern,
        conflict: conflictAt,
        replay: () => ({ code: 1 }),
      });

      const ref = after.seen.find((call) => call.verb === "update-ref")?.rest[1] ?? "";
      const steps = replayCommands(scene, ref);
      expectMerged(
        after,
        [steps.create, steps.replay, steps.release],
        `git 2.${modern}, replay answers none`,
      );

      // Git older than 2.40 takes no `--merge-base`: the same commands run, and the merges go the older way.
      expectMerged(
        yield* ranRebase(scene, seconds, { minor: 39, conflict: conflictAt }),
        [],
        "git 2.39",
        false,
      );

      // The newest git that does not open.
      expectFailure(
        yield* Effect.flip(ranRebase(scene, seconds, { minor: 38, conflict: conflictAt })),
        Repository.GitTooOld,
        { needs: "2.39" },
        "git 2.38",
      );
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

/** One class of the replay path (the plan's Generators (a) to (h)): what git does, which of the replay path's commands ran, and what the call answered. */
interface Class {
  readonly label: string;
  readonly drive: Drive;
  readonly ran: ReadonlyArray<Step>;
  /** The commits replay made, the merge path's commits, or a failure with the time limit. */
  readonly answers: "replayed" | "merged" | "timed out";
  readonly scene?: Scene;
}

const replayScriptArb = Arbitrary.all({
  a: commitIdArb,
  own: int(1, 4),
  modern: int(44, 80),
  later: int(54, 80),
  other: int(2, 255),
  which: int(0, 3),
  person: flatSignatureArb,
  author: flatSignatureArb,
  word: wordArb,
  seconds: int(0, 4_000_000_000),
});

// Plant: gate replay at 2.43, (a) red; release the ref after a refused create, (b) red; read exit 1 as an answer, (c) red; take the first of two lines,
// (d) red; skip the old-id check, (d) red; accept fewer ids, (e) red; drop `--max-count`, (e) red; read a commit past the limit, (f) red; trust replay's commits
// with no byte check, (g) red; compare parsed commits and not bytes, so an extra header passes, (g) red; release outside the scope, so an interrupt skips it,
// (h) red; drop `replay.refAction=print`: red; give the scratch ref one fixed name, so two calls share it: red; read the replay's exit code as no answer and take its line: (c) red; take rev-list's ids when it exits 128, (e) red; accept fewer objects than ids from cat-file --batch, (g) red; take the id the batch names and not the id asked for, (g) red; read stdout that is not UTF-8 as a line, (d) red; read an id git calls missing as a commit, (f) red; read a commit that is not UTF-8 as no object, (g) red; fail the call when cat-file --batch-check or --batch exits with another code than 0, (f) and (g) red; let the delete's failure replace the answer, or give the delete no time bound, (h) red.
it.effect.prop(
  "P25 the adapter's own rebase on the stand-in: on 2.44 and newer the commands after the walk are exactly the create, replay with its three variables and three new pins, rev-list, cat-file --batch-check, cat-file --batch and the delete, and the answer is the read commits when every byte matches; every other class answers none and the merge path's commands follow; the delete runs after every outcome but a refused create, interruption included; on 2.43 no replay and no update-ref runs",
  { drawn: replayScriptArb },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { a, own, modern, later, other, which, person, author, word, seconds } = drawn;
      const scene = rebaseScene({ a, own, word, person, author });
      const at = which % own;
      const newest = scene.fresh(own - 1);
      const madeIds = scene.line.map((_, i) => scene.fresh(i));
      const cleanLine = (ref: string): string => `update ${ref} ${newest} ${scene.id(2)}\n`;
      const clean = (ref: string): Reply => ({ code: 0, stdout: cleanLine(ref) });
      const tail = (ref: string): string => `${ref.slice(0, -1)}${ref.endsWith("0") ? "1" : "0"}`;

      // The longest commit replay makes: the limit that lets each of them through and not one byte less.
      const longest = Math.max(
        ...scene.line.map((_, i) => scene.exact(i, seconds, scene.bot).length),
      );

      // A header inserted before the blank line of the commit's bytes.
      const withHeader =
        (header: string) =>
        (i: number, exact: Uint8Array): Uint8Array => {
          if (i !== at) {
            return exact;
          }

          const text = decoder.decode(exact);
          const blank = text.indexOf("\n\n");

          return encoder.encode(`${text.slice(0, blank)}\n${header}${text.slice(blank)}`);
        };

      // A scene whose first message has leading blank lines, which replay drops from the message.
      const leading = rebaseScene({ a, own, word, person, author, first: `\n\n${word}\n` });
      const trimmedName = { name: `${person.name} `, email: person.email };

      // What replay prints on stdout in each way the line can be wrong, from the scratch ref it was given.
      const lines: ReadonlyArray<readonly [string, (ref: string) => Reply]> = [
        ["no line", () => ({ code: 0 })],
        ["two lines", (ref) => ({ code: 0, stdout: `${cleanLine(ref)}${cleanLine(ref)}` })],
        [
          "another ref's name",
          (ref) => ({ code: 0, stdout: `update ${tail(ref)} ${newest} ${scene.id(2)}\n` }),
        ],
        [
          "an old id that is not onto",
          (ref) => ({ code: 0, stdout: `update ${ref} ${newest} ${scene.id(99)}\n` }),
        ],
        [
          "a short id",
          (ref) => ({ code: 0, stdout: `update ${ref} ${newest.slice(1)} ${scene.id(2)}\n` }),
        ],
        [
          "a tab for a space",
          (ref) => ({ code: 0, stdout: `update ${ref}\t${newest} ${scene.id(2)}\n` }),
        ],
        [
          "no final line end",
          (ref) => ({ code: 0, stdout: `update ${ref} ${newest} ${scene.id(2)}` }),
        ],
        ["not UTF-8 text", () => ({ code: 0, stdout: Uint8Array.of(0xff, 0xfe, 0x0a) })],
      ];

      // What rev-list prints after replay, in each way the count can be wrong.
      const listings: ReadonlyArray<readonly [string, Reply]> = [
        ["one id fewer", { code: 0, stdout: lineEnded(madeIds.slice(0, -1)) }],
        ["one id more", { code: 0, stdout: lineEnded([...madeIds, scene.id(99)]) }],
        ["rev-list exits 128 after it printed the ids", { code: 128, stdout: lineEnded(madeIds) }],
      ];

      const classes: ReadonlyArray<Class> = [
        { label: "(a) git 2.40", drive: { minor: 40 }, ran: [], answers: "merged" },
        { label: "(a) git 2.43", drive: { minor: 43 }, ran: [], answers: "merged" },
        { label: "(a) git 2.44", drive: { minor: 44 }, ran: EVERY_STEP, answers: "replayed" },
        { label: "(a) git 2.52", drive: { minor: 52 }, ran: EVERY_STEP, answers: "replayed" },
        { label: "(a) git 2.53", drive: { minor: 53 }, ran: EVERY_STEP, answers: "replayed" },
        {
          label: `(a) git 2.${later}`,
          drive: { minor: later },
          ran: EVERY_STEP,
          answers: "replayed",
        },
        {
          label: "(a) a drawn git from 2.44",
          drive: { minor: modern },
          ran: EVERY_STEP,
          answers: "replayed",
        },
        ...[1, 128].map((code): Class => ({
          label: `(b) the scratch ref's create exits ${code}`,
          drive: { minor: modern, create: { code } },
          ran: ["create"],
          answers: "merged",
        })),
        ...[1, 128, other].map((code): Class => ({
          label: `(c) replay exits ${code}`,
          // Replay prints the clean line and still exits with a code: the exit code is the call's to read, never the text alone.
          drive: { minor: modern, replay: (ref) => ({ code, stdout: cleanLine(ref) }) },
          ran: ["create", "replay", "release"],
          answers: "merged",
        })),
        ...lines.map(([label, replay]): Class => ({
          label: `(d) the line is ${label}`,
          drive: { minor: modern, replay },
          ran: ["create", "replay", "release"],
          answers: "merged",
        })),
        {
          label: "(d) a clean line",
          drive: { minor: modern, replay: clean },
          ran: EVERY_STEP,
          answers: "replayed",
        },
        ...listings.map(([label, listed]): Class => ({
          label: `(e) the count: ${label}`,
          drive: { minor: modern, listed },
          ran: ["create", "replay", "list", "release"],
          answers: "merged",
        })),
        {
          label: "(f) a replayed commit of exactly limits.bytes bytes",
          drive: { minor: modern, most: longest },
          ran: EVERY_STEP,
          answers: "replayed",
        },
        {
          label: "(f) a replayed commit one byte past limits.bytes",
          drive: {
            minor: modern,
            most: longest,
            body: (i, exact) =>
              i === at
                ? encoder.encode(
                    `${decoder.decode(exact)}${"x".repeat(longest + 1 - exact.length)}`,
                  )
                : exact,
          },
          ran: ["create", "replay", "list", "check", "release"],
          answers: "merged",
        },
        {
          label: "(f) an id that is a tree",
          drive: { minor: modern, kind: (i) => (i === at ? "tree" : "commit") },
          ran: ["create", "replay", "list", "check", "release"],
          answers: "merged",
        },
        {
          label: "(f) an id git calls missing",
          drive: { minor: modern, kind: (i) => (i === at ? "missing" : "commit") },
          ran: ["create", "replay", "list", "check", "release"],
          answers: "merged",
        },
        {
          label: "(g) a commit that is not UTF-8 text",
          drive: {
            minor: modern,
            body: (i, exact) => (i === at ? joined([exact, Uint8Array.of(0xff)]) : exact),
          },
          ran: EVERY_STEP,
          answers: "merged",
        },
        {
          label: "(f) cat-file --batch-check exits 128 after it printed every commit",
          drive: { minor: modern, checkExit: 128 },
          ran: ["create", "replay", "list", "check", "release"],
          answers: "merged",
        },
        {
          label: "(g) cat-file --batch exits 128 after it printed every commit",
          drive: { minor: modern, batchExit: 128 },
          ran: EVERY_STEP,
          answers: "merged",
        },
        {
          label: "(g) the bytes are equal",
          drive: { minor: modern },
          ran: EVERY_STEP,
          answers: "replayed",
        },
        {
          label: "(g) a committer name trimmed",
          drive: {
            minor: modern,
            committer: trimmedName,
            body: (i, exact) =>
              i === at
                ? scene.exact(i, seconds, {
                    name: trimmedName.name.trim(),
                    email: trimmedName.email,
                  })
                : exact,
          },
          ran: EVERY_STEP,
          answers: "merged",
        },
        {
          label: "(g) an extra header",
          drive: { minor: modern, body: withHeader("x-extra 1") },
          ran: EVERY_STEP,
          answers: "merged",
        },
        {
          label: "(g) an encoding header",
          drive: { minor: modern, body: withHeader("encoding ISO-8859-1") },
          ran: EVERY_STEP,
          answers: "merged",
        },
        {
          label: "(g) a message missing its leading blank lines",
          scene: leading,
          drive: {
            minor: modern,
            body: (i, exact) =>
              i === 0
                ? leading.exact(0, seconds, leading.bot, {
                    message: leading.messageFor(0).replace(/^\n+/, ""),
                  })
                : exact,
          },
          ran: EVERY_STEP,
          answers: "merged",
        },
        {
          label: "(g) cat-file --batch prints one object fewer",
          drive: { minor: modern, fewer: true },
          ran: EVERY_STEP,
          answers: "merged",
        },
        {
          label: "(g) an object named by another id than the one asked for",
          drive: { minor: modern, named: (i) => (i === at ? scene.id(99) : undefined) },
          ran: EVERY_STEP,
          answers: "merged",
        },
        {
          label: "(g) a parent that is not the one before",
          drive: {
            minor: modern,
            body: (i, exact) =>
              i === at
                ? scene.exact(i, seconds, scene.bot, { parents: [commitIdFrom(scene.id(3))] })
                : exact,
          },
          ran: EVERY_STEP,
          answers: "merged",
        },
        {
          label: "(h) the delete of the scratch ref exits 128",
          drive: { minor: modern, release: { code: 128, stderr: "fatal: cannot lock ref" } },
          ran: EVERY_STEP,
          answers: "replayed",
        },
        {
          label: "(h) the delete of the scratch ref never answers, and limits.kill ends it",
          drive: { minor: modern, release: "hang" },
          ran: EVERY_STEP,
          answers: "replayed",
        },
        {
          label: "(h) the time limit ends the call while replay runs",
          drive: { minor: modern, hang: "replay" },
          ran: ["create", "replay", "release"],
          answers: "timed out",
        },
        {
          label: "(h) the time limit ends the call while cat-file --batch runs",
          drive: { minor: modern, hang: "batch" },
          ran: EVERY_STEP,
          answers: "timed out",
        },
      ];

      expect(classes.length, "the generator reaches every class of the plan's (a) to (h)").toBe(43);

      // Each scratch ref is made of its own random digits, so no two calls of the run share a name.
      const names: Array<string> = [];

      for (const each of classes) {
        const place = each.label;
        const subject = each.scene ?? scene;
        const ran = yield* ranRebase(subject, seconds, each.drive);
        const committer = each.drive.committer ?? subject.bot;
        const ref = ran.seen.find((call) => call.verb === "update-ref" && !call.rest.includes("-d"))
          ?.rest[1];

        if (each.ran.length > 0) {
          expect(
            REBASE_REF.test(ref ?? ""),
            `${place}: the scratch ref is refs/kalfa/rebase/ and 16 hex digits`,
          ).toBe(true);
          names.push(ref ?? "");
        } else {
          expect(ref, `${place}: no scratch ref is made`).toBeUndefined();
        }

        const steps = replayCommands(subject, ref ?? "");
        const merging = each.answers === "merged" ? mergePath(subject, 99) : [];

        expect(
          ran.seen.map((call) => call.args),
          `${place}: the commands, in order`,
        ).toEqual([
          ...[...walkCommands(subject), ...each.ran.map((step) => steps[step])].map(started),
          ...merging,
        ]);

        expectPinned(ran.seen, committer, seconds, place);

        // The ids asked of the object commands are the ones rev-list printed, oldest first.
        for (const call of ran.seen.filter(
          (one) => one.verb === "cat-file" && one.input.length > 0,
        )) {
          const asked = decoder.decode(call.input);

          if (asked.includes(subject.fresh(0))) {
            expect(
              asked,
              `${place}: ${call.rest.join(" ")} asks for the commits replay made, oldest first`,
            ).toBe(lineEnded(madeIds));
          }
        }

        expect(ran.ended, `${place}: the call has ended once the clock passed its limit`).toBe(
          true,
        );

        if (each.answers === "timed out") {
          expect(
            Result.isFailure(ran.answer) && isTimedOut(ran.answer.failure),
            `${place}: the call fails TimedOut`,
          ).toBe(true);

          continue;
        }

        const made = Result.isSuccess(ran.answer) ? ran.answer.success : [];
        expect(Result.isSuccess(ran.answer), `${place}: the call answers`).toBe(true);

        if (each.answers === "merged") {
          expect(
            made.map((commit) => commit.id),
            `${place}: the merge path's commits`,
          ).toEqual(subject.line.map((_, i) => subject.written(i)));
        } else {
          expect(
            made.map((commit) => ({
              id: commit.id,
              tree: commit.tree,
              parents: [...commit.parents],
              author: commit.author,
              committer: commit.committer,
              message: commit.message,
            })),
            `${place}: the commits replay made, read as they are`,
          ).toEqual(
            subject.line.map((_, i) => ({
              id: subject.fresh(i),
              tree: subject.id(60 + i),
              parents: [i === 0 ? subject.id(2) : subject.fresh(i - 1)],
              author: subject.old,
              committer: new Commit.Signature({ ...committer, at: { seconds, offset: "+0000" } }),
              message: subject.messageFor(i),
            })),
          );
        }
      }

      expect(new Set(names).size, "no two calls of the run share a scratch ref's name").toBe(
        names.length,
      );
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);
