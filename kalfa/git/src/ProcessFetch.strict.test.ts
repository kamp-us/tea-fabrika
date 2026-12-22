// The laws of a strict fetch of the git-binary adapter on a stand-in spawner and a recording file system (F22 to F25): git checks every pack in the
// fresh directory before one of them is moved in, a refusal moves nothing and removes the folder, the check runs inside the remote limit, and a fetch that is
// not strict runs what it ran before. What real git refuses is in FetchStrict.integration.test.ts.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Duration, Effect, Fiber, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { commitIdArb, partArb } from "./History.test-support.ts";
import {
  ANSWER,
  ask,
  callAt,
  type Event,
  folderMade,
  gitDirectory,
  GOOD,
  ID,
  int,
  LISTING,
  LISTING_NO_REV,
  named,
  OBJECTS,
  open,
  PATH,
  refName,
  under,
  URL,
  type World,
} from "./ProcessFetch.test-support.ts";
import * as Remote from "./Remote.ts";
import { expectFailure } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import { settle } from "./Settle.test-support.ts";
import type { Call } from "./StandIn.test-support.ts";

const STRICT = { strict: true } as const;

/** Two packs beside a half-written one, in no helpful order. */
const TWO = ["pack-2.idx", "pack-1.idx", "tmp_pack_x", "pack-2.pack", "pack-1.rev", "pack-1.pack"];

const checks = (calls: ReadonlyArray<Call>): ReadonlyArray<Call> =>
  calls.filter((call) => call.verb === "index-pack");

/** Whether git is told to use one thread for a pack. A `-c` on `git fetch` reaches the `index-pack` it starts. */
const isOneThreaded = (call: Call): boolean =>
  call.args.some((word, at) => word === "pack.threads=1" && call.args[at - 1] === "-c");

const renames = (events: ReadonlyArray<Event>): ReadonlyArray<Event> =>
  events.filter((event) => event.op === "rename" || event.op === "refusedRename");

const verbs = (calls: ReadonlyArray<Call>): ReadonlyArray<string> =>
  calls.slice(2).map((call) => call.verb);

const LISTINGS: ReadonlyArray<readonly [ReadonlyArray<string>, ReadonlyArray<string>]> = [
  [LISTING, ["pack-1.pack"]],
  [LISTING_NO_REV, ["pack-1.pack"]],
  [TWO, ["pack-1.pack", "pack-2.pack"]],
  // The remote had nothing new, or only a pack git never finished: there is nothing to check and nothing to move.
  [["tmp_pack_x"], []],
  [[], []],
];

// Plant (F22): drop `--strict`; run the check in the repository's own `--git-dir`; check only the first pack; check after the stow; check the `tmp_pack_*` too;
// give the check the transfer's environment; run it when the call is not strict; leave the limit off the transfer, or off the check; set it on every fetch; leave `pack.threads=1` off the transfer, or off the check; set it on every fetch.
it.effect.prop(
  "F22 a strict fetch asks git, in the fresh directory and after everything else a fetch asks, to check each whole pack before any is renamed, with GIT_ALLOC_LIMIT on each command there and one thread for each that indexes or checks a pack, and answers as one that is not strict; with strict false or not given no check runs and no command has the limit or a thread count",
  {
    id: commitIdArb,
    part: partArb,
    format: Arbitrary.schema(Schema.Literals(["sha1", "sha256"])),
  },
  ({ id, part, format }) =>
    Effect.gen(function* () {
      const branch = refName(`refs/heads/${part}`);
      const world: World = {
        ...GOOD,
        format,
        refs: `${id} commit  refs/fetched/refs/heads/${part}\n`,
      };
      const plain = ["config", "rev-parse", "init", "fetch", "rev-parse", "for-each-ref"];

      for (const [listing, packs] of LISTINGS) {
        const label = `[${listing.join(" ")}]`;
        const { repo, stand, disk } = yield* open(world, "removes", {}, { listing });
        const answer = yield* ask(repo, named, branch, STRICT);
        const calls = yield* stand.calls;
        const events = yield* disk.events;
        const fresh = `${folderMade(events)}/fetch.git`;

        expect(verbs(calls), `${label}: the commands, in order`).toEqual([
          ...plain,
          ...packs.map(() => "index-pack"),
        ]);
        expect(
          checks(calls).map((call) => call.rest),
          `${label}: each whole pack, strictly, and nothing written`,
        ).toEqual(packs.map((pack) => ["--strict", "--verify", `${fresh}/objects/pack/${pack}`]));

        for (const call of checks(calls)) {
          expect(gitDirectory(call), `${label}: in the fresh directory`).toBe(fresh);
          expect(call.extendEnv).toBe(false);
        }

        expect(
          renames(events).map((event) => event.commands),
          `${label}: nothing is renamed until every command ended`,
        ).toEqual(renames(events).map(() => calls.length));

        for (const given of [{ strict: false }, {}]) {
          const before = yield* open(world, "removes", {}, { listing });
          const without = yield* ask(before.repo, named, branch, given);
          const was = yield* before.disk.events;

          const others = yield* before.stand.calls;
          expect(verbs(others), `${label}: no check`).toEqual(plain);

          expect(
            calls.filter(isOneThreaded).map((call) => call.verb),
            `${label}: the commands that index or check a pack have one thread`,
          ).toEqual(["fetch", ...packs.map(() => "index-pack")]);
          expect(others.filter(isOneThreaded), `${label}: no thread count is set`).toEqual([]);

          // Every command that can read what came in is under the limit; the rest, and a fetch that is not strict, have the ordinary environment.
          for (const [index, call] of calls.entries()) {
            const other = call.verb === "index-pack" ? callAt(others, 0) : callAt(others, index);
            expect(other.env, `${label}, ${other.verb}: no limit`).not.toHaveProperty(
              "GIT_ALLOC_LIMIT",
            );
            expect(call.env, `${label}, ${call.verb}: the strict environment`).toEqual(
              gitDirectory(call) === fresh ? { ...other.env, GIT_ALLOC_LIMIT: "256m" } : other.env,
            );
          }

          expect(
            was.map((event) => event.op),
            `${label}: the file system, in order`,
          ).toEqual([
            "makeTempDirectory",
            "writeFileString",
            "readDirectory",
            ...renames(events).map(() => "rename"),
            "remove",
          ]);
          expect(
            renames(events).map((event) => event.other),
            `${label}: the same files are moved in`,
          ).toEqual(renames(was).map((event) => event.other));
          expect(answer, `${label}: the same answer`).toEqual(without);
          expect(Result.isSuccess(without), `${label}: a good answer`).toBe(true);
        }
      }
    }),
  { arbitrary: { runs: 20, seed: 119120 } },
);

// Plant (F23): read the check's exit code and go on; map a refusal to `GitUnavailable`; drop what git said; check only the first pack.
it.effect.prop(
  "F23 a pack git refuses, the first or a later one, fails FetchFailed with git's code and at most limits.bytes of what it said, renames no pack, writes nothing in the repository and removes the folder last",
  { code: int(1, 255), said: partArb, bytes: int(1, 40) },
  ({ code, said, bytes }) =>
    Effect.gen(function* () {
      const text = `error: ${said} hasDotgit\nfatal: fsck error in packed object\n`;

      for (const [listing, refused] of [
        [LISTING, "pack-1.pack"],
        [TWO, "pack-1.pack"],
        [TWO, "pack-2.pack"],
      ] as const) {
        const world: World = {
          ...ANSWER,
          check: (call) =>
            call.rest.at(-1)?.endsWith(refused) === true ? { code, stderr: text } : { code: 0 },
        };

        for (const limits of [{}, { bytes }]) {
          const label = `${refused} of ${listing.length} files, ${JSON.stringify(limits)}`;
          const { repo, disk } = yield* open(world, "removes", limits, { listing });
          const result = yield* ask(repo, named, under, STRICT);
          expect(Result.isFailure(result), `${label}: the call fails`).toBe(true);

          if (Result.isFailure(result)) {
            expectFailure(result.failure, Remote.FetchFailed, { url: URL, code }, label);

            const kept = Schema.is(Remote.FetchFailed)(result.failure)
              ? result.failure.stderr
              : undefined;

            if ("bytes" in limits) {
              expect(text.startsWith(kept ?? "nothing"), `${label}: the start of it`).toBe(true);
              expect(new TextEncoder().encode(kept).length, `${label}: cut`).toBeLessThanOrEqual(
                bytes,
              );
            } else {
              expect(kept, `${label}: all git said`).toBe(text);
            }
          }

          const events = yield* disk.events;
          expect(renames(events), `${label}: no pack is renamed`).toEqual([]);
          expect(events.at(-1), `${label}: the folder is removed last`).toMatchObject({
            op: "remove",
            path: folderMade(events),
            options: { recursive: true },
          });
          expect(
            events.filter((event) => (event.other ?? event.path).startsWith(OBJECTS)),
            `${label}: nothing touches the repository's objects`,
          ).toEqual([]);
        }
      }
    }),
  { arbitrary: { runs: 20, seed: 119120 } },
);

// Plant (F24): run the check in the stow, so the limit never cuts it.
it.effect.prop(
  "F24 the check runs inside the remote limit: a check that never ends fails TimedOut at limits.remote, its child is ended, no pack is renamed and the folder is removed",
  { remote: int(2, 3600) },
  ({ remote }) =>
    Effect.gen(function* () {
      const { repo, stand, disk } = yield* open({ ...ANSWER, check: () => "hang" }, "removes", {
        remote: `${remote} seconds`,
      });
      const fiber = yield* Effect.forkDetach(ask(repo, named, under, STRICT));
      yield* settle;
      expect(checks(yield* stand.calls).length, "the check started").toBe(1);
      yield* TestClock.adjust(Duration.seconds(remote));
      yield* settle;
      expect(fiber.pollUnsafe(), "the call has ended").toBeDefined();
      const result = yield* Fiber.join(fiber);
      expect(Result.isFailure(result), "the call fails").toBe(true);

      if (Result.isFailure(result)) {
        expectFailure(
          result.failure,
          Repository.TimedOut,
          { after: Duration.seconds(remote) },
          "at the remote limit",
        );
      }

      expect(yield* stand.ended, "every child has ended").toBe((yield* stand.calls).length);
      const events = yield* disk.events;
      expect(renames(events), "no pack is renamed").toEqual([]);
      expect(events.at(-1)?.op, "the folder is removed").toBe("remove");
    }),
  { arbitrary: { runs: 20, seed: 119120 } },
);

// Plant (F25): check right after the transfer, so a cut remote or a ref at a tag fails `FetchFailed`.
it.effect(
  "F25 scenario: a fetch that fails without strict fails the same with it, and its packs are never checked",
  () =>
    Effect.gen(function* () {
      const check = () => ({ code: 128, stderr: "never asked" });

      const worlds: ReadonlyArray<readonly [string, World, { readonly refs?: number }]> = [
        ["a repository that is shallow", { ...ANSWER, repositoryShallow: true }, {}],
        ["a transfer that fails", { ...GOOD, fetch: { code: 128, stderr: "fatal: no" } }, {}],
        ["a cut remote", { ...ANSWER, fetchedShallow: true }, {}],
        ["a ref at a tag", { ...GOOD, refs: `${ID} tag  refs/fetched/refs/heads/main\n` }, {}],
        [
          "more refs than the limit",
          { ...GOOD, refs: `${ANSWER.refs}${ID} commit  refs/fetched/refs/heads/main/x\n` },
          { refs: 1 },
        ],
      ];

      for (const [label, world, limits] of worlds) {
        const strict = yield* open({ ...world, check }, "removes", limits);
        const plain = yield* open({ ...world, check }, "removes", limits);
        const answer = yield* ask(strict.repo, named, under, STRICT);
        expect(Result.isFailure(answer), `${label}: fails`).toBe(true);
        expect(answer, `${label}: fails the same`).toEqual(yield* ask(plain.repo));
        expect(checks(yield* strict.stand.calls), `${label}: no check`).toEqual([]);
        expect(gitDirectory(callAt(yield* strict.stand.calls, 2))).toBe(PATH);
      }
    }),
);
