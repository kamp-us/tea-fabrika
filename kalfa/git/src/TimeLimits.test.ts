// L1, L2 and L3: the two limits `make` keeps, on a stand-in `Raw` whose every call never answers. L1 says each local call is cut at `limits.time` and
// a fetch at `limits.remote`, whichever of the two is larger. L2 says a settings value built by hand with no `remote`, or one that is no duration, fails
// where an adapter builds its layer and names `limits.remote`. No git runs here: the adapters' own laws are in ProcessFetch.test.ts and
// ProcessRepository.test.ts. L3 is L2 for `time`.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Result,
  Schema,
} from "effect";
import * as Digest from "effect/crypto/Digest";
import { TestClock } from "effect/testing";

import * as Commit from "./Commit.ts";
import { CommitId } from "./CommitId.ts";
import * as Credentials from "./Credentials.ts";
import { ORIGIN } from "./Fetch.test-support.ts";
import * as MemoryRepository from "./MemoryRepository.ts";
import * as Ref from "./Ref.ts";
import * as Remote from "./Remote.ts";
import * as Repository from "./Repository.ts";
import { settings } from "./RepositoryTest.test-support.ts";
import type * as Settings from "./Settings.ts";
import { settle } from "./Settle.test-support.ts";
import * as Tree from "./Tree.ts";

const int = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const ID = Schema.decodeUnknownSync(CommitId)(`a${"1".repeat(39)}`);

const OTHER = Schema.decodeUnknownSync(CommitId)(`b${"2".repeat(39)}`);

const THIRD = Schema.decodeUnknownSync(CommitId)(`c${"3".repeat(39)}`);

const TREE = Schema.decodeUnknownSync(Tree.TreeId)(`d${"4".repeat(39)}`);

const PATH = Schema.decodeUnknownSync(Tree.Path)("a/b.txt");

const UNDER = Schema.decodeUnknownSync(Ref.RefName)("refs/heads/main");

const URL = Schema.decodeUnknownSync(Remote.Url)("https://example.test/r.git");

const SIGNED = Commit.Signature.make({
  name: "Fixture",
  email: "fixture@example.test",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});

type Repo = Repository.Repository["Service"];

/** Each call `make` runs under `limits.time`, with inputs that pass its own checks, so the call reaches the stand-in. */
const LOCAL: ReadonlyArray<
  readonly [name: string, call: (repo: Repo) => Effect.Effect<unknown, unknown>]
> = [
  ["readCommit", (repo) => repo.readCommit(ID)],
  ["readRefs", (repo) => repo.readRefs(UNDER)],
  ["walk", (repo) => repo.walk({ include: [ID], exclude: [] })],
  ["mergeBases", (repo) => repo.mergeBases(ID, OTHER)],
  ["isAncestor", (repo) => repo.isAncestor(ID, OTHER)],
  ["patchId", (repo) => repo.patchId(ID, OTHER)],
  // `make` writes these three from several raw calls under one limit of their own, so a limit on each raw call alone would not be this one.
  ["rangePatchId", (repo) => repo.rangePatchId({ upstream: ID, commit: OTHER })],
  ["readFile", (repo) => repo.readFile(ID, PATH)],
  ["readFiles", (repo) => repo.readFiles(ID, [PATH])],
  ["readText", (repo) => repo.readText(ID, PATH)],
  ["diff", (repo) => repo.diff(ID, OTHER)],
  ["editTree", (repo) => repo.editTree(ID, new Map())],
  [
    "writeCommit",
    (repo) => repo.writeCommit({ tree: TREE, parents: [ID], author: SIGNED, message: "a message" }),
  ],
  ["moveRef", (repo) => repo.moveRef({ ref: UNDER, from: Option.none(), to: ID })],
  ["mergeTrees", (repo) => repo.mergeTrees({ mergeBase: ID, ours: OTHER, theirs: THIRD })],
  ["rebase", (repo) => repo.rebase({ upstream: ID, commit: OTHER, onto: THIRD })],
  [
    "squash",
    (repo) =>
      repo.squash({
        upstream: ID,
        commit: OTHER,
        onto: THIRD,
        author: SIGNED,
        message: "a message",
      }),
  ],
];

/** Where a fetch hangs: in the adapter's URL, in the slot's answer, or in the adapter's read. */
const HOLDS = ["remoteUrl", "ask", "fetch"] as const;

type Hold = (typeof HOLDS)[number];

/** The steps a fetch has taken when it hangs at each hold. */
const STEPS: Readonly<Record<Hold, ReadonlyArray<string>>> = {
  remoteUrl: ["remoteUrl"],
  ask: ["remoteUrl", "ask"],
  fetch: ["remoteUrl", "ask", "fetch"],
};

const never = (): Effect.Effect<never> => Effect.never;

/** A `Raw` whose every call never answers, except that a fetch's three steps write what they reached, and the one at `hold` hangs where the rest answer. */
const standIn = (hold: Hold, steps: Array<string>) => {
  const raw: Repository.Raw = {
    readCommit: never,
    readRefs: never,
    walk: never,
    mergeBases: never,
    isAncestor: never,
    patchId: never,
    readFile: never,
    readFiles: never,
    diff: never,
    editTree: never,
    writeCommit: never,
    moveRef: never,
    mergeTrees: never,
    rebase: never,
    remoteUrl: () =>
      Effect.suspend(() => {
        steps.push("remoteUrl");

        return hold === "remoteUrl" ? Effect.never : Effect.succeed(URL);
      }),
    fetch: () =>
      Effect.suspend(() => {
        steps.push("fetch");

        return Effect.never;
      }),
  };

  const slot = Layer.succeed(Credentials.Credentials)({
    ask: () =>
      Effect.suspend(() => {
        steps.push("ask");

        return hold === "ask" ? Effect.never : Effect.succeedNone;
      }),
  });

  return { raw, slot };
};

/** The two orders of the limits: the remote limit above the time limit, and below it. */
const ORDERS = [
  "(a) the remote limit above the time limit",
  "(b) the remote limit below the time limit",
] as const;

// Plant (L1): keep `limited` (time) on `fetch`, so it ends at `time`, red at (a) and (b); `Duration.min(time, remote)` on fetch, red at (a); `Duration.max(time, remote)`,
// red at (b); give every call `remoteLimited`, so each local call is red at (a) and (b); give `rebase` (or `rangePatchId`) `remoteLimited`, so (c) is red; run `remoteUrl`
// under `limited` and only `raw.fetch` under `remoteLimited`, so a fetch that hangs in `remoteUrl` is red in both orders; ask the slot outside any limit, so a fetch that hangs
// in `ask` never ends and the law's own check reds it; fail fetch with `TimedOut { after: time }`, so the `after` check is red.
it.effect.prop(
  "L1 the two limits: every call but fetch is cut at limits.time and fails TimedOut naming it, and a fetch, hung in remoteUrl, in the slot's answer and in the adapter's read, is cut at limits.remote and fails TimedOut naming it with the stow never run, whichever limit is the larger",
  { base: int(1, 1800), gap: int(1, 1800) },
  ({ base, gap }) =>
    Effect.gen(function* () {
      const reached: Array<string> = [];

      for (const order of ORDERS) {
        const above = order.startsWith("(a)");
        const time = above ? base : base + gap;
        const remote = above ? base + gap : base;

        // Each call, hung, is still running 1 ms before its limit and has failed TimedOut at it.
        const cut = (
          place: string,
          call: Effect.Effect<unknown, unknown>,
          limit: number,
          limitName: string,
        ) =>
          Effect.gen(function* () {
            const fiber = yield* Effect.forkChild(Effect.result(call));
            yield* settle;
            yield* TestClock.adjust(Duration.subtract(Duration.seconds(limit), Duration.millis(1)));
            yield* settle;
            expect(
              fiber.pollUnsafe(),
              `${place}: still running 1 ms before ${limitName}`,
            ).toBeUndefined();

            yield* TestClock.adjust(Duration.millis(1));
            yield* settle;
            expect(fiber.pollUnsafe(), `${place}: has ended at ${limitName}`).toBeDefined();

            const result = yield* Fiber.join(fiber);
            expect(Result.isFailure(result), `${place}: it fails`).toBe(true);

            if (Result.isFailure(result)) {
              expect(
                Schema.is(Repository.TimedOut)(result.failure),
                `${place}: it fails TimedOut`,
              ).toBe(true);

              if (Schema.is(Repository.TimedOut)(result.failure)) {
                expect(
                  Duration.equals(result.failure.after, Duration.seconds(limit)),
                  `${place}: after is ${limitName}`,
                ).toBe(true);
              }
            }
          });

        for (const [name, call] of LOCAL) {
          const { raw } = standIn("fetch", []);
          const repo = Repository.make(
            raw,
            settings({ time: `${time} seconds`, remote: `${remote} seconds` }),
          );
          yield* cut(`${order}, ${name}`, call(repo), time, "limits.time");
          reached.push(`${order}, ${name}`);
        }

        for (const hold of HOLDS) {
          const steps: Array<string> = [];
          const { raw, slot } = standIn(hold, steps);
          const repo = Repository.make(
            raw,
            settings({ time: `${time} seconds`, remote: `${remote} seconds` }),
          );
          const fetch = repo
            .fetch({ remote: Remote.named(ORIGIN), under: UNDER })
            .pipe(Effect.provide(slot));
          yield* cut(`${order}, a fetch hung in ${hold}`, fetch, remote, "limits.remote");

          expect(
            steps,
            `${order}, a fetch hung in ${hold}: it reached the hold, and the read never answered, so no stow ran`,
          ).toEqual(STEPS[hold]);
          reached.push(`${order}, a fetch hung in ${hold}`);
        }
      }

      expect(reached, "the law reached every call and every hold, in both orders").toEqual(
        ORDERS.flatMap((order) => [
          ...LOCAL.map(([name]) => `${order}, ${name}`),
          ...HOLDS.map((hold) => `${order}, a fetch hung in ${hold}`),
        ]),
      );

      // A call added to the service is a call this law has to name.
      const names = Object.keys(Repository.make(standIn("fetch", []).raw, settings())).toSorted();
      expect(names, "every call the service has is one this law runs").toEqual(
        [...LOCAL.map(([name]) => name), "fetch"].toSorted(),
      );
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

// Plant (L2): (g) catch the decode in `make` and fall back to `limits.time`, so `make` builds with no `remote`, red; (h) decode the bare text
// (`Schema.decodeUnknownSync(Schema.DurationFromString)(settings.limits.remote)`), so the error does not name `limits.remote`, red; decode `remote` lazily inside `fetch`,
// so `make` builds, red at both.
it.effect(
  "L2 scenario: a settings value built by hand with no remote, or a remote that is no duration, fails make and an adapter's layer at build and names limits.remote",
  () =>
    Effect.gen(function* () {
      const good = settings();
      const others = Object.entries(good.limits).filter(([key]) => key !== "remote");

      // Built by hand and never decoded: the type refuses both, and `make` must too.
      const withTen = Object.fromEntries([...others, ["remote", "ten"]]);
      const noRemote: Settings.Settings = {
        // @ts-expect-error limits with no remote key is not `Settings`.
        limits: Object.fromEntries(others),
        committer: good.committer,
      };
      // @ts-expect-error limits built from a record are not `Settings`, whatever their remote holds.
      const tenRemote: Settings.Settings = { limits: withTen, committer: good.committer };

      const given: ReadonlyArray<readonly [string, Settings.Settings]> = [
        ["no remote", noRemote],
        ["a remote that is no duration", tenRemote],
      ];

      const { raw } = standIn("fetch", []);

      for (const [label, bad] of given) {
        expect(() => Repository.make(raw, bad), `${label}: make throws`).toThrow(/limits\W+remote/);

        const exit = yield* Layer.build(MemoryRepository.layer(MemoryRepository.empty, bad)).pipe(
          Effect.exit,
          Effect.provide(Digest.layerWebCrypto),
        );

        expect(Exit.isFailure(exit), `${label}: building the layer fails`).toBe(true);

        if (Exit.isFailure(exit)) {
          expect(
            Cause.hasDies(exit.cause),
            `${label}: it dies, since the settings are no error to handle`,
          ).toBe(true);
          expect(Cause.pretty(exit.cause), `${label}: the error names limits.remote`).toMatch(
            /limits\W+remote/,
          );
        }
      }

      // A good value builds both.
      expect(() => Repository.make(raw, good), "a good value builds make").not.toThrow();

      const built = yield* Layer.build(MemoryRepository.layer(MemoryRepository.empty, good)).pipe(
        Effect.exit,
        Effect.provide(Digest.layerWebCrypto),
      );

      expect(Exit.isSuccess(built), "a good value builds the memory layer").toBe(true);
    }),
);

// Plant (L3): decode the bare text (`Schema.decodeSync(Schema.DurationFromString)(settings.limits.time)`), so the error does not name `limits.time`, red; catch the decode in
// `make` and fall back to ten seconds, so `make` builds with no `time`, red.
it.effect(
  "L3 scenario: a settings value built by hand with no time, or a time that is no duration, fails make and an adapter's layer at build and names limits.time",
  () =>
    Effect.gen(function* () {
      const good = settings();
      const others = Object.entries(good.limits).filter(([key]) => key !== "time");

      // Built by hand and never decoded: the type refuses both, and `make` must too.
      const withTen = Object.fromEntries([...others, ["time", "ten"]]);
      const noTime: Settings.Settings = {
        // @ts-expect-error limits with no time key is not `Settings`.
        limits: Object.fromEntries(others),
        committer: good.committer,
      };
      // @ts-expect-error limits built from a record are not `Settings`, whatever their time holds.
      const tenTime: Settings.Settings = { limits: withTen, committer: good.committer };

      const given: ReadonlyArray<readonly [string, Settings.Settings]> = [
        ["no time", noTime],
        ["a time that is no duration", tenTime],
      ];

      const { raw } = standIn("fetch", []);

      for (const [label, bad] of given) {
        expect(() => Repository.make(raw, bad), `${label}: make throws`).toThrow(/limits\W+time/);

        const exit = yield* Layer.build(MemoryRepository.layer(MemoryRepository.empty, bad)).pipe(
          Effect.exit,
          Effect.provide(Digest.layerWebCrypto),
        );

        expect(Exit.isFailure(exit), `${label}: building the layer fails`).toBe(true);

        if (Exit.isFailure(exit)) {
          expect(
            Cause.hasDies(exit.cause),
            `${label}: it dies, since the settings are no error to handle`,
          ).toBe(true);
          expect(Cause.pretty(exit.cause), `${label}: the error names limits.time`).toMatch(
            /limits\W+time/,
          );
        }
      }
    }),
);
