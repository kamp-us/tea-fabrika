// The laws of the git-binary adapter on a stand-in spawner (P2 to P8): what each exit code means, the time limit and the
// kill wait, git's version, the command's environment, the arguments of each call, that sizes are read before objects
// and how much stderr an error keeps.
// The adapter's stand-in laws run in six files by part, so each runs in its own worker (ticket 2856).
// The real binary answers the shared laws in ProcessRepository.integration.test.ts.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  ConfigProvider,
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Result,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";

import * as Commit from "./Commit.ts";
import { commitIdArb, wordArb } from "./History.test-support.ts";
import { joined } from "./internal/bytes.ts";
import { bytes as objectBytes } from "./internal/object.ts";
import { traced } from "./Laws.test-support.ts";
import {
  int,
  commitIdFrom,
  PATH,
  NO_DISK,
  script,
  open,
  isTimedOut,
  unavailable,
  LABELS,
  versionText,
  isNewEnough,
  MERGE_PINS,
  PINNED,
  startConfigs,
  startOf,
  GIT_DIR,
  encoder,
  treeIdFrom,
} from "./ProcessRepository.test-support.ts";
import * as ProcessRepository from "./ProcessRepository.ts";
import * as Ref from "./Ref.ts";
import { expectFailure } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import { settings } from "./RepositoryTest.test-support.ts";
import type * as Settings from "./Settings.ts";
import { settle } from "./Settle.test-support.ts";
import { gitTable, standIn, type Call, type Reply, type Table } from "./StandIn.test-support.ts";

const failure = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<E, never, R> =>
  Effect.flip(effect).pipe(Effect.orDie);

// Plant: read any code but 0 as false; read exit 1 with output as `[]`.
it.effect.prop(
  "P2 exit codes: 0 and 1 mean what git says; any other code, a failed start or unreadable output is GitUnavailable",
  { a: commitIdArb, other: int(2, 255), junk: wordArb },
  ({ a, other, junk }) =>
    Effect.gen(function* () {
      const first = commitIdFrom(a);
      const second = commitIdFrom(`b${a.slice(1)}`);
      const known = [a, `b${a.slice(1)}`];

      const run = (reply: Reply) =>
        open(script(known, 200, (call) => (call.verb === "merge-base" ? reply : { code: 0 })));

      const ancestor = (reply: Reply) =>
        Effect.flatMap(run(reply), ({ repo }) => repo.isAncestor(first, second));
      const bases = (reply: Reply) =>
        Effect.flatMap(run(reply), ({ repo }) => repo.mergeBases(first, second));

      expect(yield* ancestor({ code: 0 }), "exit 0 is true").toBe(true);
      expect(yield* ancestor({ code: 1 }), "exit 1 is false").toBe(false);
      expect(yield* bases({ code: 0, stdout: `${a}\n` }), "exit 0 with an id").toEqual([a]);
      expect(yield* bases({ code: 1 }), "exit 1 with no output is no merge base").toEqual([]);

      for (const code of [other, 2, 128, 255]) {
        unavailable(
          yield* failure(ancestor({ code, stderr: junk })),
          Repository.Exited,
          { code },
          `isAncestor, exit ${code}`,
        );
        unavailable(
          yield* failure(bases({ code, stderr: junk })),
          Repository.Exited,
          { code },
          `mergeBases, exit ${code}`,
        );
      }

      unavailable(
        yield* failure(
          bases({
            code: 1,
            stdout: `${a}
`,
          }),
        ),
        Repository.Exited,
        { code: 1 },
        "exit 1 with output is no answer",
      );
      unavailable(
        yield* failure(ancestor("cannot start")),
        Repository.NotStarted,
        {},
        "a spawn that fails",
      );
      unavailable(
        yield* failure(
          bases({
            code: 0,
            stdout: `not an id ${junk}
`,
          }),
        ),
        Repository.Unreadable,
        {},
        "output that does not parse",
      );
    }),
  { arbitrary: { runs: 200, seed: 119120 } },
);

// Plant (U3, ticket 2018): drop the line from `GitUnavailable`, so the exported stack names no reason; end the span before the failure is set (run the
// call's failure through `Effect.orDie` inside the span), so the span holds a defect and no `NotStarted`.
it.effect(
  "U3 scenario: a call whose git cannot start ends its git.<call> span with a failure whose exported stack names NotStarted and the spawner's own message",
  () =>
    Effect.gen(function* () {
      // scenario: the stand-in spawner's start failure, with its one fixed message, is the subject.
      const known = [`a${"0".repeat(39)}`, `b${"0".repeat(39)}`];
      const [first, second] = known.map(commitIdFrom);

      const { answer, spans } = yield* traced(
        Effect.scoped(
          Effect.gen(function* () {
            const { repo } = yield* open(
              script(known, 200, (call) =>
                call.verb === "merge-base" ? "cannot start" : { code: 0 },
              ),
            );

            return yield* Effect.exit(repo.isAncestor(first!, second!));
          }),
        ),
      );

      const [span, ...others] = spans.filter((each) => each.name === "git.isAncestor");

      expect(others, "one span for the call").toEqual([]);
      const status = span?.status;

      expect(status?._tag, "the span ended").toBe("Ended");

      const ended = Predicate.isTagged(status, "Ended") ? status.exit : undefined;

      expect(ended !== undefined && Exit.isFailure(ended), "the span ended with a failure").toBe(
        true,
      );

      // What `OtlpTracer` exports for the failure: the printer reads the cause chain into the stack.
      const stacks =
        ended !== undefined && Exit.isFailure(ended)
          ? Cause.prettyErrors(ended.cause, { includeCauseInStack: true }).map(
              (error) => error.stack ?? "",
            )
          : [];

      const reason = Exit.isFailure(answer) ? Cause.findErrorOption(answer.cause) : Option.none();

      const native = Option.flatMap(reason, (error) =>
        Predicate.isTagged(error, "GitUnavailable") &&
        Predicate.isTagged(error.reason, "NotStarted")
          ? Option.some(error.reason.cause)
          : Option.none(),
      );

      expect(Option.isSome(native), "the call failed as GitUnavailable with NotStarted").toBe(true);

      const message = Option.match(native, {
        onNone: () => "",
        onSome: (cause) => (Predicate.isError(cause) ? cause.message : ""),
      });

      expect(message, "the spawner's own failure has a message").not.toBe("");

      for (const stack of stacks) {
        expect(stack, "the exported stack names NotStarted").toContain("NotStarted");
        expect(stack, "the exported stack holds the spawner's own message").toContain(message);
      }

      expect(stacks.length, "the span exported a stack").toBeGreaterThan(0);
    }),
);

// Plant: drop the timeout from `Repository.make`; the law's own guard (the call has ended once the clock is
// past the limit) fails it, so the plant is seen red and never hangs. Plant (rebase): replace `limited(` in `rebase` with
// `((x) => x)(`, so the walk and the first merge are not under the limit; the child of the first merge hangs, and the law's guard
// fails it the same way.
it.effect.prop(
  "P3 the time limit: a child that never exits ends the call with TimedOut once the clock passes limits.time, rebase's included, where the child that hangs is the first merge after the walk answered",
  { a: commitIdArb, seconds: int(1, 3600) },
  ({ a, seconds }) =>
    Effect.gen(function* () {
      const limit = Duration.seconds(seconds);
      const known = [a, `b${a.slice(1)}`];
      const mode = { hang: false };

      const { repo, stand } = yield* Effect.gen(function* () {
        const stand = yield* standIn((call) =>
          mode.hang && call.verb !== "version" ? "hang" : script(known, 200)(call),
        );

        const context = yield* Layer.build(
          ProcessRepository.layer({
            path: PATH,
            settings: settings({ time: `${seconds} seconds` }),
          }).pipe(Layer.provide(Layer.mergeAll(stand.layer, NO_DISK))),
        );

        return { repo: Context.get(context, Repository.Repository), stand };
      }).pipe(
        Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { PATH: "/bin" } }))),
      );

      mode.hang = true;
      const first = commitIdFrom(known[0] ?? a);
      const second = commitIdFrom(known[1] ?? a);
      const refName = Schema.decodeUnknownSync(Ref.RefName)("refs/heads/main");

      // A rebase of one own commit: the walk answers, the merge after it is the child that never exits, so the limit that ends the
      // call is the one around the whole of `rebase`.
      const id = (k: number): string => `${k.toString(16).padStart(2, "0")}${a.slice(2)}`;
      const own = id(10);

      const oldCommit = objectBytes({
        tree: treeIdFrom(id(30)),
        parents: [commitIdFrom(id(3))],
        author: new Commit.Signature({
          name: "ada",
          email: "ada@example.test",
          at: { seconds: 0, offset: "+0000" },
        }),
        committer: new Commit.Signature({
          name: "ada",
          email: "ada@example.test",
          at: { seconds: 0, offset: "+0000" },
        }),
        message: "own\n",
      });

      const table: Table = { commits: [id(1), id(2), id(3), own], trees: [id(30)], refs: [] };

      const rebasing = yield* Effect.gen(function* () {
        const stand = yield* standIn(
          gitTable(table, (rest) => {
            switch (rest.verb) {
              case "rev-list":
                return { code: 0, stdout: `${own}\n` };
              case "cat-file":
                return {
                  code: 0,
                  stdout: joined([
                    encoder.encode(`${own} commit ${oldCommit.length}\n`),
                    oldCommit,
                    encoder.encode("\n"),
                  ]),
                };
              case "merge-tree":
                return "hang";
              default:
                return { code: 0 };
            }
          }),
        );

        const context = yield* Layer.build(
          ProcessRepository.layer({
            path: PATH,
            settings: settings({ time: `${seconds} seconds` }),
          }).pipe(Layer.provide(Layer.mergeAll(stand.layer, NO_DISK))),
        );

        return { repo: Context.get(context, Repository.Repository), stand };
      }).pipe(
        Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { PATH: "/bin" } }))),
      );

      const calls: ReadonlyArray<readonly [string, Effect.Effect<unknown, unknown>, typeof stand]> =
        [
          ["readCommit", repo.readCommit(first), stand],
          ["readRefs", repo.readRefs(refName), stand],
          ["walk", repo.walk({ include: [first], exclude: [] }), stand],
          ["mergeBases", repo.mergeBases(first, second), stand],
          ["isAncestor", repo.isAncestor(first, second), stand],
          [
            "rebase",
            rebasing.repo.rebase({
              upstream: commitIdFrom(id(1)),
              commit: commitIdFrom(own),
              onto: commitIdFrom(id(2)),
            }),
            rebasing.stand,
          ],
        ];

      for (const [name, call, stand] of calls) {
        const before = yield* stand.ended;
        const fiber = yield* Effect.forkChild(call);
        yield* Effect.yieldNow;
        yield* TestClock.adjust(Duration.millis(1));
        yield* TestClock.adjust(limit);
        expect(
          fiber.pollUnsafe(),
          `${name}: the call has ended once the clock passed the limit`,
        ).toBeDefined();
        const error = yield* Effect.flip(Fiber.join(fiber)).pipe(Effect.orDie);
        expect(isTimedOut(error), `${name}: fails with TimedOut`).toBe(true);

        if (isTimedOut(error)) {
          expect(Duration.equals(error.after, limit), `${name}: names the limit`).toBe(true);
        }

        expect((yield* stand.ended) > before, `${name}: the child's scope ended`).toBe(true);
      }
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

/** The kill waits a run draws, one of each: under the old five seconds in millis, over it in seconds, and in minutes. */
const killWaitsArb = Arbitrary.all({
  millis: int(2, 4999),
  seconds: int(6, 3600),
  minutes: int(1, 60),
});

const KILL_CLASSES = [
  "under five seconds, in millis",
  "over five seconds, in seconds",
  "in minutes",
];

const CALL_CLASSES = ["readCommit", "readRefs", "walk", "mergeBases", "isAncestor", "diff"];

const isBatchCheck = (call: Call): boolean =>
  call.verb === "cat-file" && call.rest.includes("--batch-check");

// Plant: (a) put `Duration.seconds(5)` back in the spawn, so every command carries five seconds and the kill comes late; (a)
// `Duration.max(wait, 5 s)`; (b) `Duration.min(wait, 5 s)`, so the kill comes early; (c) read the number of the text as seconds
// (`Duration.seconds(parseFloat(text))`), so "3 minutes" waits 3 seconds; (g) leave `forceKillAfter` out of `lister`'s child, so
// `diff` never ends and the law's own guard (the call has not ended once the wait has passed) fails it and never hangs. The call
// runs detached: a child that is never killed would otherwise hold the test's own scope open.
it.effect.prop(
  "P3k the kill wait: a child that ignores the first signal is killed limits.kill after the call's scope ends, no sooner and no later, and each command carries that wait",
  { a: commitIdArb, seconds: int(1, 3600), drawn: killWaitsArb },
  ({ a, seconds, drawn }) =>
    Effect.gen(function* () {
      const limit = Duration.seconds(seconds);
      const known = [a, `b${a.slice(1)}`];
      const first = commitIdFrom(known[0] ?? a);
      const second = commitIdFrom(known[1] ?? a);
      const refName = Schema.decodeUnknownSync(Ref.RefName)("refs/heads/main");

      const kills: ReadonlyArray<readonly [string, string, Duration.Duration]> = [
        [KILL_CLASSES[0] ?? "", `${drawn.millis} millis`, Duration.millis(drawn.millis)],
        [KILL_CLASSES[1] ?? "", `${drawn.seconds} seconds`, Duration.seconds(drawn.seconds)],
        [KILL_CLASSES[2] ?? "", `${drawn.minutes} minutes`, Duration.minutes(drawn.minutes)],
      ];

      const reachedKills: Array<string> = [];
      const reachedCalls: Array<string> = [];

      for (const [kind, text, wait] of kills) {
        reachedKills.push(kind);
        const mode = { hang: false };

        // Once the layer is open every command hangs and ignores the first signal, but the size check, which `script` answers.
        const stand = yield* standIn((call) =>
          mode.hang && !isBatchCheck(call)
            ? "hang, ignores the first signal"
            : script(known, 200)(call),
        );

        const context = yield* Layer.build(
          ProcessRepository.layer({
            path: PATH,
            settings: settings({ time: `${seconds} seconds`, kill: text }),
          }).pipe(Layer.provide(Layer.mergeAll(stand.layer, NO_DISK))),
        ).pipe(
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { PATH: "/bin" } }))),
        );

        const repo = Context.get(context, Repository.Repository);
        mode.hang = true;

        const calls: ReadonlyArray<readonly [string, Effect.Effect<unknown, unknown>]> = [
          ["readCommit", repo.readCommit(first)],
          ["readRefs", repo.readRefs(refName)],
          ["walk", repo.walk({ include: [first], exclude: [] })],
          ["mergeBases", repo.mergeBases(first, second)],
          ["isAncestor", repo.isAncestor(first, second)],
          ["diff", repo.diff(first, second)],
        ];

        for (const [name, call] of calls) {
          reachedCalls.push(name);
          const fiber = yield* Effect.forkDetach(call);
          yield* Effect.yieldNow;
          yield* TestClock.adjust(Duration.millis(1));

          // After the size check, which `script` answers, has ended: the child that hangs is the last one.
          const before = yield* stand.ended;
          const seen = yield* stand.calls;

          for (const each of seen) {
            expect(
              each.forceKillAfter !== undefined && Duration.equals(each.forceKillAfter, wait),
              `${name}, ${kind}: ${each.verb} carries the set wait`,
            ).toBe(true);
          }

          if (name === "diff") {
            expect(
              seen.at(-1)?.rest.includes("-z"),
              `${name}, ${kind}: the child that hangs is the raw list, read by the lister`,
            ).toBe(true);
          }

          yield* TestClock.adjust(limit);
          yield* TestClock.adjust(Duration.subtract(wait, Duration.millis(2)));
          expect(
            fiber.pollUnsafe(),
            `${name}, ${kind}: the call has not ended before the wait is over`,
          ).toBeUndefined();
          expect(
            yield* stand.ended,
            `${name}, ${kind}: no child is killed before the wait is over`,
          ).toBe(before);

          yield* TestClock.adjust(Duration.millis(2));
          expect(
            fiber.pollUnsafe(),
            `${name}, ${kind}: the call has ended once the wait is over`,
          ).toBeDefined();
          const error = yield* Effect.flip(Fiber.join(fiber)).pipe(Effect.orDie);
          expect(isTimedOut(error), `${name}, ${kind}: fails with TimedOut`).toBe(true);

          if (isTimedOut(error)) {
            expect(Duration.equals(error.after, limit), `${name}, ${kind}: names the limit`).toBe(
              true,
            );
          }

          expect((yield* stand.ended) > before, `${name}, ${kind}: the child was killed`).toBe(
            true,
          );
        }
      }

      expect(reachedKills, "every kill wait class is reached").toEqual(KILL_CLASSES);
      expect(reachedCalls, "every call that hangs is reached").toEqual(
        kills.flatMap(() => CALL_CLASSES),
      );
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

// Plant: (d) catch the decode in `layer` and fall back to five seconds, so the layer builds for a missing and for a bad `kill`;
// decode the bare text (`Schema.decodeUnknownSync(Schema.DurationFromString)(settings.limits.kill)`), so the error does not name
// `limits.kill`.
it.effect(
  "P3g scenario: a settings value built by hand with no kill, or a kill that is no duration, fails the layer at build and names limits.kill",
  () =>
    Effect.gen(function* () {
      const good = settings();
      const others = Object.entries(good.limits).filter(([key]) => key !== "kill");

      // Built by hand and never decoded: the type refuses both, and the layer must too.
      const withTen = Object.fromEntries([...others, ["kill", "ten"]]);
      const noKill: Settings.Settings = {
        // @ts-expect-error limits with no kill key is not `Settings`.
        limits: Object.fromEntries(others),
        committer: good.committer,
      };
      // @ts-expect-error limits built from a record are not `Settings`, whatever their kill holds.
      const tenKill: Settings.Settings = { limits: withTen, committer: good.committer };

      const given: ReadonlyArray<readonly [string, Settings.Settings]> = [
        ["no kill", noKill],
        ["a kill that is no duration", tenKill],
      ];

      for (const [label, bad] of given) {
        const stand = yield* standIn(script([], 200));

        const exit = yield* Layer.build(
          ProcessRepository.layer({ path: PATH, settings: bad }).pipe(
            Layer.provide(Layer.mergeAll(stand.layer, NO_DISK)),
          ),
        ).pipe(
          Effect.exit,
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { PATH: "/bin" } }))),
        );

        expect(Exit.isFailure(exit), `${label}: building the layer fails`).toBe(true);

        if (Exit.isFailure(exit)) {
          expect(
            Cause.hasDies(exit.cause),
            `${label}: it dies, since the settings are no error to handle`,
          ).toBe(true);
          expect(Cause.pretty(exit.cause), `${label}: the error names limits.kill`).toMatch(
            /limits\W+kill/,
          );
        }

        expect(yield* stand.calls, `${label}: no command ran`).toEqual([]);
      }
    }),
);

// Plant: compare the version as text: `2.100.0` reads as older than `2.39.0`.
it.effect.prop(
  "P4 git's version: 2.39 and newer opens, older fails with GitTooOld, versions compare as numbers, no version is GitUnavailable",
  { major: int(0, 12), minor: int(0, 150), patch: int(0, 20), junk: wordArb },
  ({ major, minor, patch, junk }) =>
    Effect.gen(function* () {
      const cases: ReadonlyArray<readonly [number, number, number]> = [
        [major, minor, patch],
        [2, 39, 0],
        [2, 38, 9],
        [2, 100, 0],
        [2, 9, 0],
        [10, 0, 0],
        [1, 99, 0],
      ];

      for (const [ma, mi, pa] of cases) {
        for (const label of LABELS) {
          const text = versionText(label, ma, mi, pa);
          const layer = open((call) =>
            call.verb === "version" ? { code: 0, stdout: text } : script([], 1)(call),
          );

          const result = yield* Effect.result(layer);
          const found = `${label} ${ma}.${mi}.${pa}`;
          expect(Result.isSuccess(result), `${found} opens exactly when it is 2.39 or newer`).toBe(
            isNewEnough(ma, mi),
          );

          if (Result.isFailure(result)) {
            expectFailure(
              result.failure,
              Repository.GitTooOld,
              { needs: "2.39" },
              `${found} is too old`,
            );
            expect(JSON.stringify(result.failure), `${found}: names what it found`).toContain(
              `${ma}.${mi}.${pa}`,
            );
          }
        }
      }

      const none = yield* failure(
        open((call) =>
          call.verb === "version" ? { code: 0, stdout: `${junk}\n` } : script([], 1)(call),
        ),
      );

      expectFailure(none, Repository.GitUnavailable, {}, "text with no version");
    }),
  { arbitrary: { runs: 200, seed: 119120 } },
);

// Plant: a second oldest version in `check`, 2.40 or 2.38; ask `rev-parse` too; give `check` no time limit.
it.effect.prop(
  "P28 check and the open give the same answer for every version, and check runs git version and nothing else",
  { major: int(0, 12), minor: int(0, 150), patch: int(0, 20), junk: wordArb },
  ({ major, minor, patch, junk }) =>
    Effect.gen(function* () {
      const versions: ReadonlyArray<readonly [number, number, number]> = [
        [major, minor, patch],
        [2, 38, 9],
        [2, 39, 0],
        [2, 39, 3],
        [2, 40, 0],
        [2, 100, 0],
        [1, 99, 0],
      ];

      const replies: ReadonlyArray<readonly [string, Reply]> = [
        ...versions.flatMap(([ma, mi, pa]) =>
          LABELS.map((label): readonly [string, Reply] => [
            `${label} ${ma}.${mi}.${pa}`,
            { code: 0, stdout: versionText(label, ma, mi, pa) },
          ]),
        ),
        ["text with no version", { code: 0, stdout: `${junk}\n` }],
        ["an exit", { code: 1, stderr: junk }],
        ["a git that cannot start", "cannot start"],
        ["a git that never answers", "hang"],
      ];

      for (const [label, reply] of replies) {
        const answer = (call: Call): Reply =>
          call.verb === "version" ? reply : script([], 1)(call);

        // Only a call that hangs needs the clock: both have the same limit.
        const ended = <A, E, R>(call: Effect.Effect<A, E, R>) =>
          Effect.gen(function* () {
            const asking = Effect.result(call);

            if (reply !== "hang") {
              return yield* asking;
            }

            const fiber = yield* Effect.forkChild(asking);
            yield* settle;
            yield* TestClock.adjust("10 seconds");
            yield* settle;
            expect(fiber.pollUnsafe(), `${label}: it ends at the time limit`).toBeDefined();

            return yield* Fiber.join(fiber);
          });

        const opened = yield* ended(open(answer));
        const stand = yield* standIn(answer);
        const checked = yield* ended(
          ProcessRepository.check({ limits: settings().limits }).pipe(
            Effect.provide(
              Layer.merge(
                stand.layer,
                ConfigProvider.layer(ConfigProvider.fromEnv({ env: { PATH: "/usr/bin:/bin" } })),
              ),
            ),
          ),
        );

        expect(Result.isSuccess(checked), `${label}: check passes when the open does`).toBe(
          Result.isSuccess(opened),
        );

        if (Result.isFailure(opened) && Result.isFailure(checked)) {
          expect(checked.failure, `${label}: the same failure`).toEqual(opened.failure);
        }

        const calls = yield* stand.calls;
        expect(
          calls.map((call) => [call.verb, ...call.rest]),
          `${label}: check asks one question`,
        ).toEqual([["version"]]);
        expect(calls[0]?.env, `${label}: check runs git as every call does`).toEqual({
          PATH: "/usr/bin:/bin",
          ...PINNED,
        });
        expect(calls[0]?.extendEnv, `${label}: nothing inherited`).toBe(false);
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

const upper = Arbitrary.array(
  Arbitrary.schema(Schema.Literals([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"])),
  {
    minLength: 1,
    maxLength: 8,
  },
).pipe(Arbitrary.map((letters) => letters.join("")));

// Plant: `extendEnv: true`; drop `--no-replace-objects`; drop `merge.renames=true` from the start of the commands.
it.effect.prop(
  "P5 git's environment: every command has the same arguments' start with the three merge pins, a merge on the full path git printed and every other command on the path given, extendEnv false, and only PATH and the pinned set",
  {
    a: commitIdArb,
    path: wordArb,
    names: Arbitrary.array(upper, { minLength: 1, maxLength: 5 }),
    value: wordArb,
  },
  ({ a, path, names, value }) =>
    Effect.gen(function* () {
      const inherited: Record<string, string> = {
        PATH: `/${path.replaceAll(" ", "")}/bin`,
        HOME: "/srv/x",
        GIT_DIR: "/elsewhere",
        GIT_OBJECT_DIRECTORY: "/elsewhere/objects",
        GIT_TRACE: "1",
        ...Object.fromEntries(names.map((name) => [`GIT_${name}`, value])),
      };

      const known = [a, `b${a.slice(1)}`];
      const { repo, stand } = yield* open(script(known, 200), {}, inherited);
      const first = commitIdFrom(a);
      const second = commitIdFrom(`b${a.slice(1)}`);
      const refName = Schema.decodeUnknownSync(Ref.RefName)("refs/heads/main");

      const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
        repo.readCommit(first),
        repo.readRefs(refName),
        repo.walk({ include: [first], exclude: [second] }),
        repo.mergeBases(first, second),
        repo.isAncestor(first, second),
        repo.mergeTrees({ mergeBase: first, ours: first, theirs: second }),
      ];

      for (const call of calls) {
        yield* Effect.exit(call);
      }

      const seen = yield* stand.calls;
      expect(seen.length, "opening and six calls ran git").toBeGreaterThan(5);
      expect(
        seen.map((call) => call.verb),
        "the merge ran git too",
      ).toContain("merge-tree");

      for (const call of seen) {
        expect(call.args.slice(0, 2), `${call.verb}: the start`).toEqual([
          "--no-replace-objects",
          `--git-dir=${call.verb === "merge-tree" ? GIT_DIR : PATH}`,
        ]);
        expect(startConfigs(call.args), `${call.verb}: the merge pins`).toEqual(
          expect.arrayContaining(MERGE_PINS),
        );
        expect(call.extendEnv, `${call.verb}: nothing inherited`).toBe(false);
        expect(call.env, `${call.verb}: PATH and the pinned set only`).toEqual({
          PATH: inherited["PATH"],
          ...PINNED,
        });
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

// Plant: read the objects, then check their size.
it.effect.prop(
  "P6 size before reading: a size past limits.bytes is TooLarge and a walk of commits + 1 lines is TooMany, with no object read",
  { a: commitIdArb, commits: int(1, 40), bytes: int(1, 100_000) },
  ({ a, commits, bytes }) =>
    Effect.gen(function* () {
      const first = commitIdFrom(a);
      const ids = Array.from(
        { length: commits + 1 },
        (_, i) => `${i.toString(16).padStart(40, "c")}`,
      );
      const read = (call: Call): boolean =>
        call.verb === "cat-file" && !call.rest.includes("--batch-check");

      const big = yield* open(script([a], bytes + 1), { bytes });
      expectFailure(
        yield* failure(big.repo.readCommit(first)),
        Repository.TooLarge,
        { most: bytes },
        "readCommit of a big commit",
      );
      expect((yield* big.stand.calls).filter(read), "no object was read").toEqual([]);

      const long = yield* open(
        script([a], 200, (call) =>
          call.verb === "rev-list"
            ? { code: 0, stdout: ids.map((id) => `${id}\n`).join("") }
            : { code: 0 },
        ),
        { commits },
      );

      expectFailure(
        yield* failure(long.repo.walk({ include: [first], exclude: [] })),
        Repository.TooMany,
        { limit: "commits", most: commits },
        "a walk of commits + 1",
      );
      const seen = yield* long.stand.calls;
      expect(seen.filter(read), "no object was read").toEqual([]);
      expect(
        seen
          .filter((call) => call.verb === "rev-list")
          .every((call) => call.args.includes(`--max-count=${commits + 1}`)),
        "git is asked for one more than the limit, and no more",
      ).toBe(true);
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

// Plant: swap the two ids given to `merge-base`; drop `--not` from `rev-list`; swap ours and theirs given to `merge-tree`;
// drop `--name-only` or `-z` from it.
it.effect.prop(
  "P7 git's arguments: each call asks git for exactly its plumbing command, with its ids and counts in order",
  {
    a: commitIdArb,
    commits: int(1, 40),
    refs: int(1, 40),
    withExclude: Arbitrary.schema(Schema.Boolean),
  },
  ({ a, commits, refs, withExclude }) =>
    Effect.gen(function* () {
      const ids = [1, 2, 3, 4].map((n) => `${n}${a.slice(1)}`);
      const [one, two, three, four] = ids.map(commitIdFrom);
      const refName = Schema.decodeUnknownSync(Ref.RefName)("refs/kalfa/candidates");

      if (one === undefined || two === undefined || three === undefined || four === undefined) {
        return;
      }

      const exclude = withExclude ? [three, four] : [];
      const OPEN = [["version"], ["rev-parse", "--absolute-git-dir"]];
      const CHECK = ["cat-file", "--batch-check"];
      const SHALLOW = ["rev-parse", "--is-shallow-repository"];

      const cases: ReadonlyArray<
        readonly [
          string,
          (repo: Repository.Repository["Service"]) => Effect.Effect<unknown, unknown>,
          string[][],
        ]
      > = [
        ["readCommit", (repo) => repo.readCommit(one), [CHECK, ["cat-file", "--batch"]]],
        [
          "readRefs",
          (repo) => repo.readRefs(refName),
          [
            [
              "for-each-ref",
              `--count=${refs + 1}`,
              "--format=%(objectname) %(objecttype) %(symref) %(refname)",
              refName,
            ],
          ],
        ],
        [
          "walk",
          (repo) => repo.walk({ include: [one, two], exclude }),
          [
            CHECK,
            SHALLOW,
            [
              "rev-list",
              "--topo-order",
              "--reverse",
              `--max-count=${commits + 1}`,
              ids[0] ?? "",
              ids[1] ?? "",
              ...(withExclude ? ["--not", ids[2] ?? "", ids[3] ?? ""] : []),
            ],
          ],
        ],
        [
          "mergeBases",
          (repo) => repo.mergeBases(one, two),
          [CHECK, SHALLOW, ["merge-base", "--all", ids[0] ?? "", ids[1] ?? ""]],
        ],
        [
          "isAncestor",
          (repo) => repo.isAncestor(one, two),
          [CHECK, SHALLOW, ["merge-base", "--is-ancestor", ids[0] ?? "", ids[1] ?? ""]],
        ],
        [
          "mergeTrees",
          (repo) => repo.mergeTrees({ mergeBase: one, ours: two, theirs: three }),
          [
            CHECK,
            [
              "merge-tree",
              "--write-tree",
              "--no-messages",
              "--name-only",
              "-z",
              `--merge-base=${ids[0] ?? ""}`,
              ids[1] ?? "",
              ids[2] ?? "",
            ],
          ],
        ],
      ];

      for (const [name, call, expected] of cases) {
        const { repo, stand } = yield* open(script(ids, 200), { commits, refs });
        yield* Effect.exit(call(repo));

        expect(
          (yield* stand.calls).map((seen) => seen.args),
          `${name}: every command, in order`,
        ).toEqual([...OPEN, ...expected].map((rest) => [...startOf(rest[0]), ...rest]));
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

// Plant: keep the whole of stderr, or its last `limits.bytes` bytes.
it.effect.prop(
  "P8 the stderr cap: an error keeps the first limits.bytes bytes of stderr, and a shorter stderr whole",
  { bytes: int(1, 200), code: int(2, 255), shift: int(0, 25), more: int(1, 300), cut: int(0, 400) },
  ({ bytes, code, shift, more, cut }) =>
    Effect.gen(function* () {
      const a = "a".repeat(40);
      const b = "b".repeat(40);

      const text = (length: number): string =>
        Array.from({ length }, (_, i) => String.fromCharCode(97 + ((i * 7 + shift) % 26))).join("");

      for (const length of [bytes - 1, bytes, bytes + 1, bytes + more]) {
        const said = text(length);

        const ways: ReadonlyArray<readonly [string, string | ReadonlyArray<string>]> = [
          ["in one chunk", said],
          [`cut at ${cut}`, [said.slice(0, cut), said.slice(cut)]],
        ];

        for (const [way, stderr] of ways) {
          const { repo } = yield* open(
            script([a, b], 200, (call) =>
              call.verb === "merge-base" ? { code, stderr } : { code: 0 },
            ),
            { bytes },
          );

          const error = yield* failure(repo.isAncestor(commitIdFrom(a), commitIdFrom(b)));
          unavailable(
            error,
            Repository.Exited,
            { code, stderr: said.slice(0, bytes) },
            `${length} bytes of stderr, ${way}`,
          );
        }
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);
