// The laws of the local host's queue: Q3 to Q6, Q8, Q9, Q15 and R3, Q7's in-process half, QW1 to QW4 for what is taken out, and QW5 for what can still land, over real host records: `node:sqlite` rows and Git
// refs, held in memory. The host judges a commit as it queues it and again as it merges it. What must be missing comes from what the law did
// to a commit its rule allowed, never from `missing`. Q7 with a killed process is in `LocalHost.integration.test.ts`; the judge alone is in
// `../RefRule.test.ts`.
import { describe, expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Arbitrary, Deferred, Effect, Exit, Fiber, Layer, Option, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import * as ChangeRequest from "../ChangeRequest.ts";
import { between, SEED, withMost } from "../CodeHost.test-support.ts";
import { HostUnavailable } from "../Errors.ts";
import type { Seed } from "../HostCommit.test-support.ts";
import * as HostCommit from "../HostCommit.ts";
import type { Need } from "../RefRule.ts";
import * as Local from "./index.ts";
import {
  bot,
  commitIn,
  gitSettings,
  host,
  hostAndWorld,
  localSettings,
  pointBranch,
  snapshot,
  sql,
  World,
  world as worldOf,
} from "./LocalHost.test-support.ts";
import {
  after,
  allowed,
  approve,
  askForChanges,
  askOf,
  begun,
  breaks,
  BREAKS,
  bytes,
  change,
  CI,
  commitOn,
  dismiss,
  entry,
  filePath,
  merge,
  mergedEntry,
  mergesOf,
  notReady,
  onRecord,
  onTheirWay,
  openOn,
  post,
  pushTarget,
  queue,
  queueScene,
  queueWorld,
  rowsOf,
  setRule,
  targetAt,
  withdraw,
  withdrawalOf,
  withdrawn,
  wordOf,
} from "./Queue.test-support.ts";

// As many drawn scenes as every other suite of this package: its tests read no depth setting.
const run = { arbitrary: { runs: 100, seed: SEED }, timeout: 120_000 };
const settings = localSettings(withMost(1000));

/** The one scene of the fixed cases. */
const fixed = queueWorld({
  change: {
    parts: ["here", "there"],
    branch: "fixed",
    nested: false,
    title: "Fixed",
    description: "",
    draft: false,
    edits: ["new file"],
    noise: [],
    hexes: ["0".repeat(39), "1".repeat(39), "2".repeat(39)],
    reviewer: 2_000,
    moves: [],
  },
  approvals: 1,
  checks: 1,
  wide: true,
  at: 0,
});

/** How often each class of a law was reached, by the law's name. */
const tallies = new Map<string, Map<string, number>>();
const count = (law: string, name: string) => {
  const tally = tallies.get(law) ?? new Map<string, number>();
  tallies.set(law, tally.set(name, (tally.get(name) ?? 0) + 1));
};
const reached = (law: string) => [...(tallies.get(law)?.keys() ?? [])].toSorted();

/** The Git calls one clean ask, or one clean merge, makes on a scene: where something can happen in the middle of it. */
const callsOf = (scene: typeof fixed, step: "queue" | "merge") =>
  Effect.gen(function* () {
    const held = yield* World;
    const at = yield* allowed(scene);
    const asked = yield* queue(askOf(at));
    const queued = yield* held.calls;
    expect(wordOf(asked), "a clean ask is queued").toBe("answered");

    if (step === "queue") {
      return queued;
    }

    const merged = yield* merge(at.world);
    expect(Option.isSome(Result.getOrThrow(merged)), "a clean merge merges").toBe(true);

    return yield* held.calls;
  }).pipe(Effect.provide(hostAndWorld(scene.world.seed, settings)));

/** Where the host's merge moves the target branch. */
const moveIndex = (calls: ReadonlyArray<string>) =>
  calls.findIndex((each) => each.startsWith("moveRef refs/heads/"));

/** Where the merge last reads the source branch, as it looks at the change again: a push that is there before this call stops it. */
const lookIndex = (calls: ReadonlyArray<string>) =>
  calls.slice(0, moveIndex(calls)).lastIndexOf("readRefs");

/** Where that look begins, with the patch sets: every call before it comes before the merge is on record. */
const recordIndex = (calls: ReadonlyArray<string>) =>
  calls.slice(0, lookIndex(calls)).lastIndexOf("readRefs");

// ---------------------------------------------------------------------------------------------------------
// Queueing
// ---------------------------------------------------------------------------------------------------------

describe("the local host's queue: asking for it", () => {
  const RENAMES = ["out of CI", "into CI", "outside CI"] as const;

  // Q3. Plant: read only the new path.
  it.effect.prop(
    "Q3 a file renamed out of a CI path or into one is a change to CI and waits for a person's review, and one renamed outside CI is not",
    { drawn: queueScene },
    ({ drawn }) =>
      Effect.forEach(
        RENAMES,
        (rename) => {
          const scene = queueWorld(drawn);
          const { world, robot, ada, bo, rule, terms } = scene;
          const ciFile = filePath(`.github/${world.scene.nested ? "workflows/" : ""}check.yaml`);
          const [from, to] = (
            {
              "out of CI": [ciFile, filePath("docs/check.yaml")],
              "into CI": [filePath("docs/check.yaml"), ciFile],
              "outside CI": [filePath("docs/check.yaml"), filePath("docs/other.yaml")],
            } as const
          )[rename];

          return Effect.gen(function* () {
            yield* setRule(world, rule);
            const p = yield* commitOn(
              world,
              new HostCommit.OnBranch({ branch: world.target, parent: world.base }),
              new Map([[from, bytes("on: push\n")]]),
            );
            const c1 = yield* commitOn(
              world,
              new HostCommit.NewBranch({ branch: world.source, parent: p }),
              new Map<typeof from, Uint8Array | "absent">([
                [from, "absent"],
                [to, bytes("on: push\n")],
              ]),
            );
            const { id } = yield* openOn(world, world.source);

            for (const name of rule.checks) {
              yield* post(world, c1, name, "Passed");
            }

            yield* approve(id, robot, c1);
            const ask = { request: "ask-1", change: id, expected: c1, terms };

            if (rename !== "outside CI") {
              expect(wordOf(yield* queue(ask)), `${rename}: a bot's yes`).toEqual(
                notReady({ _tag: "review", paths: CI, person: true }),
              );
              yield* approve(id, ada, c1);
              yield* approve(id, bo, c1);
            }

            expect(wordOf(yield* queue(ask)), `${rename}: allowed`).toBe("answered");
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        },
        { discard: true },
      ),
    run,
  );

  // Q3, the diff nobody can read. Plant: read a diff that fails as no path.
  it.effect(
    "Q3 scenario: a change whose paths cannot be read waits for a rule, whoever approved it",
    () =>
      Effect.gen(function* () {
        const { world, ada, robot, rule, terms } = fixed;
        const file = { mode: "100644", bytes: bytes("x\n") } as const;
        const [root, left, right, crossed, theirs] = ["d", "e", "f", "7", "8"].map((digit) =>
          Schema.decodeUnknownSync(ChangeRequest.Merged.fields.mergedAs)(digit.repeat(40)),
        );

        if (!root || !left || !right || !crossed || !theirs) {
          return yield* Effect.die("five ids");
        }

        const commit = (id: typeof root, parents: ReadonlyArray<typeof root>, name: string) => ({
          id,
          parents,
          message: `${name}\n`,
          files: new Map([[filePath(name), file]]),
        });
        const [own] = world.seed.repositories;

        if (own === undefined) {
          return yield* Effect.die("the world holds its repository");
        }

        /** The repository with more commits, the target at one of them and the source at another. */
        const seedOf = (
          commits: Seed["repositories"][number]["commits"],
          target: typeof root,
          source: typeof root,
        ): Seed => ({
          repositories: [
            {
              ...own,
              commits: [...own.commits, ...commits],
              branches: [
                [world.target, target],
                [world.source, source],
              ],
            },
          ],
        });
        const cases = [
          [
            "no merge base",
            seedOf([commit(root, [], "other.md")], world.base, root),
            root,
            gitSettings,
          ],
          [
            "two merge bases",
            seedOf(
              [
                commit(left, [world.base], "left.md"),
                commit(right, [world.base], "right.md"),
                commit(crossed, [left, right], "both.md"),
                commit(theirs, [right, left], "both.md"),
              ],
              crossed,
              theirs,
            ),
            theirs,
            gitSettings,
          ],
          [
            "a diff too large",
            seedOf([commit(left, [world.base], "left.md")], world.base, left),
            left,
            { ...gitSettings, limits: { ...gitSettings.limits, diff: 1 } },
          ],
        ] as const;

        for (const [name, seed, c1, git] of cases) {
          yield* Effect.gen(function* () {
            yield* setRule(world, rule);
            const { id } = yield* openOn(world, world.source);

            for (const check of rule.checks) {
              yield* post(world, c1, check, "Passed");
            }

            yield* approve(id, robot, c1);
            yield* approve(id, ada, c1);
            const before = yield* snapshot;
            expect(
              wordOf(yield* queue({ request: "ask-1", change: id, expected: c1, terms })),
              name,
            ).toEqual(notReady({ _tag: "rule", paths: [] }));
            expect(yield* snapshot, `${name}: nothing written`).toEqual(before);
          }).pipe(Effect.provide(hostAndWorld(seed, settings, git)));
        }
      }),
  );

  // Q4. Plant: drop the host's second `missing` call; for the push, drop the `expected` check.
  it.effect.prop(
    "Q4 after a good reading a dismissed review, a red check, a tighter rule or a push, before the ask or in the middle of it, adds no entry and says what is missing; undone, the same ask is queued",
    { drawn: queueScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const scene = queueWorld(drawn);
        const calls = yield* callsOf(scene, "queue");

        for (const name of BREAKS) {
          // A push in the middle of the ask is Q5's.
          const cut = name === "push" ? 0 : drawn.at % (calls.length + 1);
          count("Q4", `${name}, ${cut === 0 ? "before" : "in the middle"}`);
          yield* Effect.gen(function* () {
            const at = yield* allowed(scene);
            yield* after(cut, breaks[name].run(at));
            expect(wordOf(yield* queue(askOf(at))), `${name}, after call ${cut}`).toEqual(
              notReady(breaks[name].missing),
            );
            expect(yield* entry(at.id), `${name}: no entry`).toBe(undefined);
            expect(yield* rowsOf(at.id), `${name}: no row`).toBe(0);
            yield* breaks[name].undo(at);
            expect(wordOf(yield* queue(askOf(at))), `${name}, undone`).toBe("answered");
          }).pipe(Effect.provide(hostAndWorld(scene.world.seed, settings)));
        }
      }),
    run,
  );

  it("Q4 scenario: every break was drawn before the ask and in the middle of it", () => {
    expect(reached("Q4")).toEqual(
      BREAKS.flatMap((name) =>
        name === "push" ? [`${name}, before`] : [`${name}, before`, `${name}, in the middle`],
      ).toSorted(),
    );
  });

  // Q4, what cannot be queued at all. Plant: queue a draft; answer an ended change as ready.
  it.effect(
    "Q4 scenario: an unknown or an ended change, a draft and a repository the host lacks are refused, and nothing is written",
    () =>
      Effect.gen(function* () {
        const at = yield* allowed(fixed);
        const { world } = at;
        const refused = Effect.fnUntraced(function* (
          name: string,
          over: Partial<ReturnType<typeof askOf>>,
          word: unknown,
        ) {
          const before = yield* snapshot;
          expect(wordOf(yield* queue({ ...askOf(at, "ask-2"), ...over })), name).toEqual(word);
          expect(yield* snapshot, `${name}: nothing written`).toEqual(before);
        });
        const none = new ChangeRequest.ChangeRequestId({
          repository: world.repository,
          number: ChangeRequest.ChangeNumber.make(99),
        });
        const elsewhere = new ChangeRequest.ChangeRequestId({
          repository: Schema.decodeUnknownSync(ChangeRequest.ChangeRequestId.fields.repository)(
            "no/where",
          ),
          number: at.id.number,
        });
        yield* refused("unknown", { change: none }, "NoSuchChangeRequest");
        yield* refused("elsewhere", { change: elsewhere }, "HostRefused");

        const draft = yield* openOn(world, world.second, true);
        yield* approve(draft.id, at.ada, at.c2);
        yield* refused(
          "a draft",
          { change: draft.id, expected: at.c2 },
          notReady({ _tag: "commit" }),
        );
        yield* queue(askOf(at));
        expect(Option.isSome(Result.getOrThrow(yield* merge(world)))).toBe(true);
        yield* refused("merged", {}, "ChangeRequestEnded");
      }).pipe(Effect.provide(hostAndWorld(fixed.world.seed, settings))),
  );

  // R3. Plant: the host judges its current rule alone.
  it.effect.prop(
    "R3 a rule loosened and a review dismissed together, before the ask or in the middle of it, add no entry, since the host judges by the ask's terms too; the rule loosened alone still queues, and terms whose rule does not cover CI never do",
    { drawn: queueScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const scene = queueWorld(drawn);
        const calls = yield* callsOf(scene, "queue");
        const cut = drawn.at % (calls.length + 1);

        yield* Effect.gen(function* () {
          const at = yield* allowed(scene);
          yield* after(cut, breaks["loosen the rule and dismiss"].run(at));
          expect(wordOf(yield* queue(askOf(at))), `loosened and dismissed, after ${cut}`).toEqual(
            notReady({ _tag: "review", paths: CI, person: true }),
          );
          expect(yield* rowsOf(at.id), "no entry").toBe(0);
          yield* approve(at.id, at.ada, at.c1);
          expect(
            wordOf(yield* queue({ ...askOf(at), terms: { rule: at.loose, ci: CI } })),
            "terms whose rule does not cover CI",
          ).toEqual(notReady({ _tag: "rule", paths: [".github/workflows/check.yaml"] }));
          expect(wordOf(yield* queue(askOf(at))), "the rule loosened alone").toBe("answered");
        }).pipe(Effect.provide(hostAndWorld(scene.world.seed, settings)));
      }),
    run,
  );

  // Q5. Plants: merge the branch head instead of the entry's commit; drop the turn's second look; leave its entry as it saved it.
  it.effect(
    "Q5 scenario: a push at any point of an ask or of a merge never merges the pushed commit, though it would be allowed, and one that wins the instant before the entry leaves an entry of the reviewed commit that does not merge",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;
        const asking = yield* callsOf(fixed, "queue");
        const merging = yield* callsOf(fixed, "merge");
        let raced = 0;

        for (let cut = 0; cut <= asking.length; cut += 1) {
          yield* Effect.gen(function* () {
            const at = yield* allowed(fixed);
            yield* after(cut, breaks.push.run(at));
            const asked = yield* queue(askOf(at));

            if (Result.isSuccess(asked)) {
              raced += 1;
              expect(asked.success.commit, `after ${cut}: the entry holds c1`).toBe(at.c1);
            } else {
              expect(wordOf(asked), `after ${cut}`).toEqual(notReady({ _tag: "commit" }));
            }

            // c2 would be allowed too, so only the entry's own commit holds it back.
            yield* approve(at.id, at.robot, at.c2);
            yield* approve(at.id, at.ada, at.c2);
            expect(Result.getOrThrow(yield* merge(world)), `after ${cut}: no merge`).toEqual(
              Option.none(),
            );
            expect(yield* targetAt(world), `after ${cut}: the target did not move`).toBe(
              world.base,
            );
            expect((yield* entry(at.id))?.commit, `after ${cut}: the entry stays`).toBe(
              Result.isSuccess(asked) ? at.c1 : undefined,
            );
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }

        expect(raced, "a push won that instant").toBeGreaterThan(0);

        for (let cut = 0; cut <= merging.length; cut += 1) {
          yield* Effect.gen(function* () {
            const at = yield* allowed(fixed);
            yield* queue(askOf(at));
            yield* after(cut, breaks.push.run(at));
            const merged = Result.getOrThrow(yield* merge(world));
            const now = yield* targetAt(world);
            expect(Option.isNone(merged), `merge after ${cut}: stopped by the push`).toBe(
              cut <= lookIndex(merging),
            );

            if (Option.isNone(merged)) {
              expect(now, `merge after ${cut}: nothing moved`).toBe(world.base);
              expect((yield* onRecord(at.id)).state, `merge after ${cut}: it waits`).toBe("Queued");
            } else {
              expect(merged.value.mergedAs).toBe(now);
              expect(
                Option.getOrThrow(yield* commitIn(world.repository, merged.value.mergedAs)).parents,
                `merge after ${cut}: it merged c1`,
              ).toEqual([world.base, at.c1]);
            }
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }
      }),
  );

  // Q6. Plant: drop the uniqueness check; then drop the saved request id; then compare the change of a used id and not its commit.
  it.effect.prop(
    "Q6 of two asks at once for one change one is queued and the other told its entry; an ask sent again, twice at once or after the change merged, answers its first entry and adds none; an ask for another commit or another change under its request id is refused; and of merges at once one merges, with one merge commit",
    { drawn: queueScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const held = yield* World;
        const at = yield* allowed(queueWorld(drawn));
        const { world } = at;
        yield* held.hook({ turns: true });
        const both = yield* Effect.all([queue(askOf(at, "ask-1")), queue(askOf(at, "ask-2"))], {
          concurrency: "unbounded",
        });
        expect(both.map(wordOf).toSorted(), "one of two").toEqual(["AlreadyQueued", "answered"]);
        const first = Option.getOrThrow(Result.getSuccess(both.find(Result.isSuccess) ?? both[0]));
        const lost = Option.getOrThrow(Result.getFailure(both.find(Result.isFailure) ?? both[0]));
        expect(first.commit).toBe(at.c1);
        expect(first.change).toEqual(at.id);
        expect(lost._tag === "AlreadyQueued" ? lost.entry : lost, "told the entry").toEqual(first);
        expect(yield* rowsOf(at.id), "one entry").toBe(1);
        expect(yield* entry(at.id)).toEqual(first);

        const again = askOf(at, first.request);
        const repeated = yield* Effect.all([queue(again), queue(again)], {
          concurrency: "unbounded",
        });
        expect(repeated, "sent again").toEqual([Result.succeed(first), Result.succeed(first)]);
        expect(
          wordOf(yield* queue({ ...again, expected: at.c2 })),
          "the id is the first ask's, for its commit alone",
        ).toBe("HostRefused");
        expect(yield* rowsOf(at.id), "still one entry").toBe(1);

        const other = yield* openOn(world, world.second);
        expect(
          wordOf(yield* queue({ ...again, change: other.id, expected: at.c2 })),
          "the id is the first ask's",
        ).toBe("HostRefused");
        expect(yield* rowsOf(other.id)).toBe(0);

        const merges = yield* Effect.all([merge(world), merge(world)], {
          concurrency: "unbounded",
        });
        const done = yield* change(at.id);
        expect(done._tag === "Merged" ? done.mergedAs : done._tag).toBe(yield* targetAt(world));
        expect(
          merges.map((each) => Result.getOrThrow(each)).filter(Option.isSome).length,
          "a merge answers the change",
        ).toBeGreaterThan(0);
        const m1 = (yield* targetAt(world)) ?? world.base;
        expect(
          Option.getOrThrow(yield* commitIn(world.repository, m1)).parents,
          "one merge commit",
        ).toEqual([world.base, at.c1]);

        expect(yield* entry(at.id), "the entry left the queue").toBe(undefined);
        expect(yield* mergedEntry(at.id), "and the host still says what it merged").toEqual(first);
        expect(yield* queue(again), "sent again after the merge").toEqual(Result.succeed(first));
        expect(yield* rowsOf(at.id), "no second entry").toBe(1);
        expect(Result.getOrThrow(yield* merge(world)), "nothing left").toEqual(Option.none());
        expect(yield* targetAt(world)).toBe(m1);
      }).pipe(Effect.provide(hostAndWorld(queueWorld(drawn).world.seed, settings))),
    run,
  );

  // Q6, two merges of one entry at once. Plant: make a new commit though the entry has one on this very target.
  it.effect(
    "Q6 scenario: a merge under way whose move lands at any point of a second merge leaves one merge commit, the one on record, and the change merged as it",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;
        const calls = yield* callsOf(fixed, "merge");

        for (let cut = 0; cut <= calls.length + 1; cut += 1) {
          yield* Effect.gen(function* () {
            const held = yield* World;
            const at = yield* allowed(fixed);
            yield* queue(askOf(at));
            // The first merge has saved its commit and not yet moved the target.
            yield* held.hook({ trouble: Option.some({ _tag: "Unclear", applies: false }) });
            yield* merge(world);
            yield* held.hook({ trouble: Option.none() });
            const { made } = yield* onRecord(at.id);
            const m1 = Schema.decodeUnknownSync(CommitId)(made);
            // A commit made later is another commit, though it merges the same two.
            yield* TestClock.adjust("1 minute");
            yield* after(
              cut,
              Effect.gen(function* () {
                // Its move holds the lease every move does.
                if ((yield* targetAt(world)) === world.base) {
                  yield* pointBranch(world.repository, world.target, Option.some(m1));
                }
              }),
            );
            yield* merge(world);
            yield* merge(world);
            expect(yield* targetAt(world), `after ${cut}: one merge commit`).toBe(m1);
            const done = yield* change(at.id);
            expect(done._tag === "Merged" ? done.mergedAs : done._tag, `after ${cut}`).toBe(m1);
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }
      }),
  );

  // Q6, an ask against a merge. Plant: judge the change as it was before the transaction; then look for `Queued` entries alone.
  it.effect(
    "Q6 scenario: a second ask adds no entry when the change merges at any point of it, nor after a merge ended between its two writes, whether or not the target moved",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;
        const calls = yield* callsOf(fixed, "queue");

        for (let cut = 0; cut <= calls.length; cut += 1) {
          yield* Effect.gen(function* () {
            const at = yield* allowed(fixed);
            yield* queue(askOf(at, "ask-1"));
            yield* after(cut, Effect.asVoid(merge(world)));
            expect(wordOf(yield* queue(askOf(at, "ask-2"))), `merged after ${cut}`).toBe(
              "ChangeRequestEnded",
            );
            expect((yield* change(at.id))._tag, `after ${cut}: it merged`).toBe("Merged");
            expect(yield* rowsOf(at.id), `after ${cut}: one entry`).toBe(1);
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }

        for (const applies of [true, false]) {
          yield* Effect.gen(function* () {
            const held = yield* World;
            const at = yield* allowed(fixed);
            const first = Result.getOrThrow(yield* queue(askOf(at, "ask-1")));
            yield* held.hook({ trouble: Option.some({ _tag: "Unclear", applies }) });
            yield* merge(world);
            yield* held.hook({ trouble: Option.none() });
            expect((yield* onRecord(at.id)).state, "between its two writes").toBe("Merging");
            const second = Result.getFailure(yield* queue(askOf(at, "ask-2")));
            expect(
              Option.map(second, (lost) => (lost._tag === "AlreadyQueued" ? lost.entry : lost)),
              `moved: ${applies}`,
            ).toEqual(Option.some(first));
            expect(yield* rowsOf(at.id), `moved: ${applies}: one entry`).toBe(1);
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }
      }),
  );
});

// ---------------------------------------------------------------------------------------------------------
// Merging
// ---------------------------------------------------------------------------------------------------------

describe("the local host's queue: the host's own merge", () => {
  // Q9. Plant: drop the merge's second judgment; then judge it by the current rule alone; then judge it only as it is saved;
  // then drop the look after that. A row that an older move may still land is QW5's.
  it.effect.prop(
    "Q9 after the entry a dismissed review, a red check, a tighter rule, a looser rule with a dismissal or a push stops the merge, up to the row that holds its commit: nothing moves, the entry stays and one held back from the start makes no commit; undone, but for the push, the same entry merges once; after that row it does not stop it, but for a push, which stops it until the turn has looked again",
    { drawn: queueScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const scene = queueWorld(drawn);
        const calls = yield* callsOf(scene, "merge");
        const row = recordIndex(calls);
        expect(row, "a merge moves the target").toBeGreaterThan(0);

        for (const name of BREAKS) {
          const cut = drawn.at % ((name === "push" ? lookIndex(calls) : row) + 1);
          count("Q9", `${name}, ${cut === 0 ? "before" : "in the middle"}`);
          yield* Effect.gen(function* () {
            const at = yield* allowed(scene);
            const { world } = at;
            const queued = Result.getOrThrow(yield* queue(askOf(at)));
            const held = yield* World;
            yield* held.calls;
            yield* after(cut, breaks[name].run(at));
            const label = `${name}, after call ${cut}`;
            expect(Result.getOrThrow(yield* merge(world)), label).toEqual(Option.none());

            if (cut === 0) {
              expect(yield* held.calls, `${label}: it makes no commit`).not.toContain(
                "writeCommit",
              );
            }

            expect(yield* targetAt(world), `${label}: nothing moves`).toBe(world.base);
            expect((yield* change(at.id))._tag, `${label}: still open`).toBe("Open");
            expect(yield* entry(at.id), `${label}: the entry stays`).toEqual(queued);

            if (name === "push") {
              return;
            }

            yield* breaks[name].undo(at);
            const merged = Option.getOrThrow(Result.getOrThrow(yield* merge(world)));
            expect(yield* targetAt(world), `${name}, undone: merged`).toBe(merged.mergedAs);
            expect(yield* change(at.id)).toEqual(merged);
            expect(Result.getOrThrow(yield* merge(world)), "once").toEqual(Option.none());
            expect(yield* targetAt(world)).toBe(merged.mergedAs);
          }).pipe(Effect.provide(hostAndWorld(scene.world.seed, settings)));
        }
      }),
    run,
  );

  // Q9, a merge that ends between its two writes. Plant: take an entry that has its commit on record as judged for good.
  it.effect.prop(
    "Q9 a merge lost after its commit is on record and before the target moves has merged nothing: each break since then stops the next merge, which moves nothing; undone, but for the push, the same entry merges once",
    { drawn: queueScene },
    ({ drawn }) =>
      Effect.forEach(
        BREAKS,
        (name) => {
          const scene = queueWorld(drawn);
          const { world } = scene;

          return Effect.gen(function* () {
            const held = yield* World;
            const at = yield* allowed(scene);
            const queued = Result.getOrThrow(yield* queue(askOf(at)));
            yield* held.hook({ trouble: Option.some({ _tag: "Unclear", applies: false }) });
            expect(wordOf(yield* merge(world)), name).toBe("WriteMayHaveApplied");
            yield* held.hook({ trouble: Option.none() });
            expect((yield* onRecord(at.id)).state, `${name}: its commit is on record`).toBe(
              "Merging",
            );
            expect(yield* targetAt(world), `${name}: the target did not move`).toBe(world.base);

            yield* breaks[name].run(at);
            expect(Result.getOrThrow(yield* merge(world)), `${name}: judged again`).toEqual(
              Option.none(),
            );
            expect(yield* targetAt(world), `${name}: nothing moves`).toBe(world.base);
            expect((yield* change(at.id))._tag, `${name}: still open`).toBe("Open");
            expect(yield* entry(at.id), `${name}: the entry stays`).toEqual(queued);

            if (name === "push") {
              return;
            }

            yield* breaks[name].undo(at);
            const merged = Option.getOrThrow(Result.getOrThrow(yield* merge(world)));
            expect(yield* targetAt(world), `${name}, undone: merged`).toBe(merged.mergedAs);
            expect(Result.getOrThrow(yield* merge(world)), "once").toEqual(Option.none());
            expect(yield* targetAt(world)).toBe(merged.mergedAs);
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        },
        { discard: true },
      ),
    run,
  );

  it("Q9 scenario: every break was drawn before the merge and in the middle of it", () => {
    expect(reached("Q9")).toEqual(
      BREAKS.flatMap((name) => [`${name}, before`, `${name}, in the middle`]).toSorted(),
    );
  });

  // Q5, the target pushed to. Plant: read a refused move of the target as a move.
  it.effect(
    "Q5 scenario: a push to the target at any point of a merge loses nothing: a change is merged only as a commit the target holds, and this merge or the next lands it on the pushed commit, once",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;
        const calls = yield* callsOf(fixed, "merge");
        let refused = 0;

        for (let cut = 0; cut <= calls.length; cut += 1) {
          yield* Effect.gen(function* () {
            const at = yield* allowed(fixed);
            const pushed = yield* commitOn(
              world,
              new HostCommit.NewBranch({ branch: world.racers[0], parent: world.base }),
              new Map([[filePath("notes/pushed.md"), bytes("pushed\n")]]),
            );
            yield* queue(askOf(at));
            yield* after(
              cut,
              Effect.gen(function* () {
                // A push holds the lease too, so it is lost once the merge has moved the target.
                if ((yield* targetAt(world)) === world.base) {
                  yield* pointBranch(world.repository, world.target, Option.some(pushed));
                }
              }),
            );
            const first = Result.getOrThrow(yield* merge(world));
            const now = yield* targetAt(world);
            const seen = yield* change(at.id);
            expect(seen._tag, `after ${cut}: it says what it did`).toBe(
              Option.isSome(first) ? "Merged" : "Open",
            );

            if (Option.isNone(first)) {
              refused += 1;
              expect(now, `after ${cut}: the push stands`).toBe(pushed);
              yield* merge(world);
            }

            const done = yield* change(at.id);
            const m1 = (yield* targetAt(world)) ?? world.base;
            expect(done._tag === "Merged" ? done.mergedAs : done._tag, `after ${cut}`).toBe(m1);
            expect(
              Option.getOrThrow(yield* commitIn(world.repository, m1)).parents,
              `after ${cut}: on the target as it was then`,
            ).toEqual([cut <= moveIndex(calls) ? pushed : world.base, at.c1]);
            expect(yield* rowsOf(at.id), `after ${cut}: one entry`).toBe(1);
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }

        expect(refused, "a push won that instant").toBeGreaterThan(0);
      }),
  );

  // Q7 in one process, and the end of Q9: once the turn has looked again after the row with the merge's commit, nothing stops it. Plant: save m1 only after the move.
  it.effect(
    "Q7 scenario: a merge whose move or whose last write is lost says it may have merged, and the next merge finishes it with the same m1 and no second commit, a review dismissed since then included; a move that never happened is judged again",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;

        for (const [name, hooks] of [
          ["the last write is lost", { storeFailing: true }],
          [
            "the move's answer is lost",
            { trouble: Option.some({ _tag: "Unclear", applies: true } as const) },
          ],
        ] as const) {
          yield* Effect.gen(function* () {
            const held = yield* World;
            const at = yield* allowed(fixed);
            const queued = Result.getOrThrow(yield* queue(askOf(at)));
            const calls = yield* callsOf(fixed, "merge");

            if ("storeFailing" in hooks) {
              yield* after(moveIndex(calls) + 1, held.hook(hooks));
            } else {
              yield* held.hook(hooks);
            }

            expect(wordOf(yield* merge(world)), name).toBe("WriteMayHaveApplied");
            yield* held.hook({ storeFailing: false, trouble: Option.none() });
            const m1 = yield* targetAt(world);
            expect(m1, `${name}: the target moved`).not.toBe(world.base);
            expect((yield* change(at.id))._tag, `${name}: not yet on record`).toBe("Open");
            yield* dismiss(at.id, at.ada);
            const merged = Option.getOrThrow(Result.getOrThrow(yield* merge(world)));
            expect(merged.mergedAs, `${name}: the same m1`).toBe(m1);
            expect(yield* targetAt(world), `${name}: no second commit`).toBe(m1);
            expect(yield* mergedEntry(at.id)).toEqual(queued);
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }

        yield* Effect.gen(function* () {
          const held = yield* World;
          const at = yield* allowed(fixed);
          yield* queue(askOf(at));
          yield* held.hook({ trouble: Option.some({ _tag: "Unclear", applies: false }) });
          expect(wordOf(yield* merge(world)), "a move that never happened").toBe(
            "WriteMayHaveApplied",
          );
          yield* held.hook({ trouble: Option.none() });
          yield* dismiss(at.id, at.ada);
          expect(Result.getOrThrow(yield* merge(world)), "judged again").toEqual(Option.none());
          expect(yield* targetAt(world)).toBe(world.base);
          yield* approve(at.id, at.ada, at.c1);
          const merged = Option.getOrThrow(Result.getOrThrow(yield* merge(world)));
          expect(yield* targetAt(world)).toBe(merged.mergedAs);
        }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
      }),
  );

  // Q15. A stand-in for Git following a rename, which the memory adapter does not: `LocalHost.integration.test.ts` has the real ones. Plant:
  // judge the change's own paths alone, at the ask and then at the merge.
  it.effect(
    "Q15 scenario: a change that touches no CI file, whose merge changes one, waits for the person at the ask and at the merge",
    () =>
      Effect.gen(function* () {
        const { world, robot, ada, rule, terms } = fixed;
        const alsoMerged = Option.some(filePath(".github/workflows/check.yaml"));

        for (const at of ["the ask", "the merge"] as const) {
          yield* Effect.gen(function* () {
            const held = yield* World;
            yield* setRule(world, rule);
            const c1 = yield* commitOn(
              world,
              new HostCommit.NewBranch({ branch: world.source, parent: world.base }),
              new Map([[filePath("notes/one.md"), bytes("one\n")]]),
            );
            const { id } = yield* openOn(world, world.source);

            for (const name of rule.checks) {
              yield* post(world, c1, name, "Passed");
            }

            yield* approve(id, robot, c1);
            const asked = queue({ request: "ask-1", change: id, expected: c1, terms });

            if (at === "the merge") {
              expect(wordOf(yield* asked), "a merge of its own file alone").toBe("answered");
            }

            yield* held.hook({ alsoMerged });

            if (at === "the ask") {
              expect(wordOf(yield* asked), at).toEqual(
                notReady({ _tag: "review", paths: CI, person: true }),
              );
              expect(yield* rowsOf(id), `${at}: no entry`).toBe(0);
              yield* approve(id, ada, c1);
              expect(wordOf(yield* asked), "the person's yes").toBe("answered");
            } else {
              expect(Result.getOrThrow(yield* merge(world)), at).toEqual(Option.none());
              expect(yield* targetAt(world), `${at}: nothing moves`).toBe(world.base);
              expect((yield* entry(id))?.commit, `${at}: the entry stays`).toBe(c1);
              yield* approve(id, ada, c1);
            }

            const merged = Option.getOrThrow(Result.getOrThrow(yield* merge(world)));
            expect(yield* targetAt(world), `${at}: the person's yes merges it`).toBe(
              merged.mergedAs,
            );
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }
      }),
  );

  // Plant: stop at the first entry that may not merge; take the newest entry first.
  it.effect(
    "Q9 scenario: the oldest entry that may merge goes first, one held back or in conflict keeps no later one waiting, and each merge is on the target as it is then",
    () =>
      Effect.gen(function* () {
        const at = yield* allowed(fixed);
        const { world, robot } = at;
        const [third, fourth] = world.racers;
        const wide: Need = { paths: ["**"], approvals: 1, from: "any", person: false };
        const open = Effect.fnUntraced(function* (
          branch: Ref.BranchName,
          file: string,
          text: string,
        ) {
          const commit = yield* commitOn(
            world,
            new HostCommit.NewBranch({ branch, parent: world.base }),
            new Map([[filePath(file), bytes(text)]]),
          );
          const { id } = yield* openOn(world, branch);
          yield* approve(id, robot, commit);
          yield* queue({
            request: branch,
            change: id,
            expected: commit,
            terms: { rule: { checks: [], needs: [wide] }, ci: CI },
          });

          return { id, commit };
        });
        yield* queue(askOf(at));
        yield* setRule(world, { checks: [], needs: [wide] });
        yield* dismiss(at.id, at.ada);
        const two = yield* open(third, "notes/one.md", "another one\n");
        const three = yield* open(fourth, "notes/three.md", "three\n");

        const merged = Option.getOrThrow(Result.getOrThrow(yield* merge(world)));
        expect(merged.id, "the held one is passed over").toEqual(two.id);
        const m1 = merged.mergedAs;

        // The first change writes the same new file as the second, so it is now in conflict, though it is allowed again.
        yield* approve(at.id, at.ada, at.c1);
        const last = Option.getOrThrow(Result.getOrThrow(yield* merge(world)));
        expect(last.id).toEqual(three.id);
        expect(Option.getOrThrow(yield* commitIn(world.repository, last.mergedAs)).parents).toEqual(
          [m1, three.commit],
        );
        expect(Result.getOrThrow(yield* merge(world)), "in conflict").toEqual(Option.none());
        expect((yield* entry(at.id))?.commit, "the entry stays").toBe(at.c1);

        // A target that is gone merges nothing.
        yield* pointBranch(world.repository, world.target, Option.none());
        expect(Result.getOrThrow(yield* merge(world))).toEqual(Option.none());
      }).pipe(Effect.provide(hostAndWorld(fixed.world.seed, settings))),
  );
});

// ---------------------------------------------------------------------------------------------------------
// Taking an entry out
// ---------------------------------------------------------------------------------------------------------

type At = Effect.Success<ReturnType<typeof allowed>>;
/** A Git move the queue process started and did not live to see: it may still land, or never. */
type Move = Effect.Success<typeof onTheirWay>[number];

const out = (account = bot) => ({ _tag: "Out", account: Option.some(account) });

/** Lands a move whose queue process is gone, as Git does: only while the target is where the move saw it. */
const land = Effect.fnUntraced(function* (at: At, { as, onto }: Move) {
  if ((yield* targetAt(at.world)) !== onto) {
    return false;
  }

  yield* pointBranch(at.world.repository, at.world.target, Option.some(as));

  return true;
});

/**
 * Asks to take the scene's entry out, as often as a law likes, and holds each answer against the target branch, read off the store: once
 * the host says it is out, no merge of its commit is there, then or ever after, and `Merged` names the one that is.
 */
const taking = (at: At) => {
  let isOut = false;
  let asked = 0;
  const look = Effect.fnUntraced(function* (label: string) {
    const merges = yield* mergesOf(at.world, at.c1);
    expect(merges.length, `${label}: at most one merge`).toBeLessThan(2);

    if (isOut) {
      expect(merges, `${label}: what is out never merges`).toEqual([]);
    }

    return merges;
  });

  return {
    asked: () => asked,
    look,
    ask: Effect.fnUntraced(function* (label: string) {
      const answer = Result.getOrThrow(yield* withdraw(withdrawalOf(at)));
      asked += 1;

      if (isOut) {
        expect(answer, `${label}: out stays out`).toEqual(out());
      }

      isOut = answer._tag === "Out";
      const merges = yield* look(label);

      if (answer._tag === "Merged") {
        expect([answer.as], `${label}: merged names the merge`).toEqual(merges);
      }

      return answer._tag;
    }),
    /** What the host says and shows once nothing can change any more. */
    settled: Effect.fnUntraced(function* (label: string) {
      const merges = yield* look(label);
      const said = Result.getOrThrow(yield* withdraw(withdrawalOf(at)));
      const now = yield* change(at.id);
      expect(yield* entry(at.id), `${label}: nothing waits`).toBe(undefined);

      if (said._tag === "Out") {
        expect(now._tag, `${label}: out, so still open`).toBe("Open");
        expect(yield* withdrawn(at.id), `${label}: the host says who`).toEqual([
          {
            entry: new ChangeRequest.QueueEntry({
              change: at.id,
              commit: at.c1,
              request: "ask-1",
            }),
            request: Option.some("withdraw ask-1"),
            account: Option.some(bot),
          },
        ]);
      } else {
        expect(said, `${label}: merged as what the target holds`).toEqual({
          _tag: "Merged",
          as: merges[0],
        });
        expect(now._tag === "Merged" ? now.mergedAs : now._tag, label).toBe(merges[0]);
        expect(yield* withdrawn(at.id), `${label}: it was not taken out`).toEqual([]);
      }

      return said._tag;
    }),
  };
};

const killed = Effect.die("the queue process was killed");

describe("the local host's queue: taking an entry out", () => {
  const THEN = [
    "nothing",
    "a push to the target",
    "a dismissal",
    "a push to the source",
    "a dismissal and a push to the target",
  ] as const;
  const happen = (at: At, then: (typeof THEN)[number]) =>
    Effect.gen(function* () {
      if (then.startsWith("a dismissal")) {
        // A merged change takes none.
        yield* dismiss(at.id, at.ada).pipe(Effect.ignoreCause);
      }

      if (then === "a push to the source") {
        yield* breaks.push.run(at);
      }

      if (then.endsWith("a push to the target")) {
        yield* pushTarget(at.world, "then");
      }
    });

  // QW1. Plant: answer that an entry on its way is out whenever the target does not hold its merge; then take it out at once.
  it.effect(
    "QW1 scenario: a withdrawal at every Git call and row of a merge, whole, killed, or killed with its Git move landing at any later moment, whatever happens to the change or the target next: out never goes with a merge on the target, merged names the one that is there, and it ends as one of the two",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;
        const calls = yield* callsOf(fixed, "merge");
        const move = moveIndex(calls) + 1;
        const cuts = [
          [0, "after"],
          ...calls.flatMap((_, n) => [[n + 1, "before"] as const, [n + 1, "after"] as const]),
        ] as const;

        for (const [cut, moment] of cuts) {
          const late = ["at once", "last", ...calls.map((_, n) => n + 1)] as const;
          // Only a queue process killed as it moves the target leaves a move behind.
          const lands =
            cut === move && moment === "before"
              ? (["never", ...late] as const)
              : (["never"] as const);

          for (const isKilled of cut === 0 ? [false] : [false, true]) {
            for (const then of THEN) {
              for (const when of isKilled ? lands : (["never"] as const)) {
                const label = `${moment} call ${cut}${isKilled ? ", killed" : ""}, then ${then}, the move lands ${when}`;
                yield* Effect.gen(function* () {
                  const at = yield* allowed(fixed);
                  const { ask, look, settled } = taking(at);
                  yield* queue(askOf(at));
                  yield* after(
                    cut,
                    Effect.flatMap(ask(label), (said) => {
                      count("QW1", `asked: ${said}`);

                      return isKilled ? killed : Effect.void;
                    }),
                    moment,
                  );
                  expect(Exit.isFailure(yield* Effect.exit(merge(world))), label).toBe(isKilled);
                  const [left] = yield* onTheirWay;
                  const landing = Effect.gen(function* () {
                    if (left !== undefined) {
                      count(
                        "QW1",
                        `a late move ${(yield* land(at, left)) ? "landed" : "was lost"}`,
                      );
                    }
                  });

                  if (when === "at once") {
                    yield* landing;
                  }

                  yield* happen(at, then);
                  yield* ask(label);

                  if (typeof when === "number") {
                    yield* after(when, landing);
                  }

                  Result.getOrThrow(yield* merge(world));
                  yield* World.use((held) => held.hook({ cut: Option.none() }));
                  yield* ask(label);

                  if (when === "last") {
                    yield* landing;
                  }

                  if ((yield* ask(label)) === "Pending") {
                    count("QW1", "stayed pending");
                    // Once the target has moved on, the old move is lost and the next turn can tell.
                    yield* pushTarget(world, "last");
                  }

                  Result.getOrThrow(yield* merge(world));
                  count("QW1", `ended: ${yield* settled(label)}`);

                  if (when !== "never" && left !== undefined) {
                    yield* land(at, left);
                  }

                  Result.getOrThrow(yield* merge(world));
                  yield* look(label);
                }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
              }
            }
          }
        }

        expect(reached("QW1"), "every class was reached").toEqual([
          "a late move landed",
          "a late move was lost",
          "asked: Merged",
          "asked: Out",
          "asked: Pending",
          "ended: Merged",
          "ended: Out",
          "stayed pending",
        ]);
      }),
    120_000,
  );

  // QW1, a turn that settles on an old look. Plant: put the row as out without looking whether it is still the one the turn read.
  it.effect(
    "QW1 scenario: a turn that saw the target elsewhere never takes out an entry that another turn finished as merged meanwhile, the target forced back and the late move landed",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;
        let raced = 0;

        for (let cut = 1; raced === cut - 1; cut += 1) {
          yield* Effect.gen(function* () {
            const held = yield* World;
            const at = yield* allowed(fixed);
            yield* queue(askOf(at));
            yield* held.hook({ trouble: Option.some({ _tag: "Unclear", applies: false }) });
            yield* merge(world);
            yield* held.hook({ trouble: Option.none() });
            const [left] = yield* onTheirWay;
            yield* withdraw(withdrawalOf(at));
            yield* pushTarget(world, "one");
            yield* after(
              cut,
              Effect.gen(function* () {
                raced += 1;
                yield* pointBranch(world.repository, world.target, Option.some(world.base));

                if (left !== undefined) {
                  yield* land(at, left);
                }

                yield* merge(world);
              }),
            );
            yield* merge(world);

            if (raced === cut) {
              expect(yield* mergesOf(world, at.c1), `after ${cut}`).toEqual([left?.as]);
              expect((yield* mergedEntry(at.id))?.request, `after ${cut}: merged`).toBe("ask-1");
              expect(yield* withdrawn(at.id), `after ${cut}: and not out`).toEqual([]);
            }
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }

        expect(raced, "the turn was caught in the middle").toBeGreaterThan(2);
      }),
  );

  // QW1, asked once. Plant: look only at the row's state, and not at the whole row, before a turn saves the merge again.
  it.effect(
    "QW1 scenario: a withdrawal asked once, at every Git call and row of a turn over an entry already on its way, is never lost to what that turn saves: it ends out under its asker once the target moves on, or merged as the move that landed",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;

        for (const lands of [false, true]) {
          for (const moment of ["before", "after"] as const) {
            let reachedCuts = 0;

            for (let cut = 1; reachedCuts === cut - 1; cut += 1) {
              const label = `${moment} call ${cut}, ${lands ? "the move lands" : "the target moves on"}`;
              yield* Effect.gen(function* () {
                const held = yield* World;
                const at = yield* allowed(fixed);
                const queued = Result.getOrThrow(yield* queue(askOf(at)));
                // This turn dies as it moves the target, and so does the next one, which saves the merge again.
                yield* held.hook({ trouble: Option.some({ _tag: "Unclear", applies: false }) });
                yield* merge(world);
                yield* after(
                  cut,
                  Effect.gen(function* () {
                    reachedCuts += 1;
                    expect(
                      yield* withdraw(withdrawalOf(at)).pipe(
                        Effect.provide(host(settings, at.ada)),
                      ),
                      label,
                    ).toEqual(Result.succeed({ _tag: "Pending" }));
                  }),
                  moment,
                );
                yield* merge(world);
                yield* held.hook({ trouble: Option.none(), cut: Option.none() });

                if (reachedCuts < cut) {
                  return;
                }

                const [left] = yield* onTheirWay;

                if (lands && left !== undefined) {
                  yield* land(at, left);
                } else {
                  yield* pushTarget(world, "one");
                }

                Result.getOrThrow(yield* merge(world));
                expect(yield* mergesOf(world, at.c1), label).toEqual(lands ? [left?.as] : []);
                expect((yield* change(at.id))._tag, label).toBe(lands ? "Merged" : "Open");
                expect(yield* withdrawn(at.id), label).toEqual(
                  lands
                    ? []
                    : [
                        {
                          entry: queued,
                          request: Option.some("withdraw ask-1"),
                          account: Option.some(at.ada),
                        },
                      ],
                );
              }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
            }

            expect(reachedCuts, "the turn was caught in the middle").toBeGreaterThan(5);
          }
        }
      }),
  );

  // QW1, the note alone. Plant: fail as a write that changed nothing.
  it.effect(
    "QW1 scenario: a withdrawal that is noted and then cannot read the target says it may have applied, and the next turn that can read settles it with no second ask",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;
        const held = yield* World;
        const at = yield* allowed(fixed);
        yield* queue(askOf(at));
        yield* held.hook({ trouble: Option.some({ _tag: "Unclear", applies: false }) });
        yield* merge(world);
        yield* held.hook({ trouble: Option.none() });
        // The target branch names a commit the repository lost.
        yield* pointBranch(world.repository, world.target, Option.some(world.absent));
        expect(wordOf(yield* withdraw(withdrawalOf(at)))).toBe("WriteMayHaveApplied");
        yield* pointBranch(world.repository, world.target, Option.some(world.base));
        yield* pushTarget(world, "one");
        expect(Result.getOrThrow(yield* merge(world)), "settled").toEqual(Option.none());
        expect((yield* withdrawn(at.id)).map((each) => each.request)).toEqual([
          Option.some("withdraw ask-1"),
        ]);
        expect(yield* mergesOf(world, at.c1)).toEqual([]);
      }).pipe(Effect.provide(hostAndWorld(fixed.world.seed, settings))),
  );

  // QW1, the last write of a merge. Plant: write over whatever is there.
  it.effect(
    "QW1 scenario: a turn whose move was forced off the target, and whose entry another turn took out before the first one saved, saves no merge: out stays out and the change stays open",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;
        const at = yield* allowed(fixed);
        const { ask, settled } = taking(at);
        const move = moveIndex(yield* callsOf(fixed, "merge")) + 1;
        yield* queue(askOf(at));
        yield* after(
          move,
          Effect.gen(function* () {
            expect((yield* mergesOf(world, at.c1)).length, "it had moved").toBe(1);
            yield* pointBranch(world.repository, world.target, Option.some(world.base));
            yield* pushTarget(world, "forced");
            expect(yield* ask("forced back")).toBe("Pending");
            Result.getOrThrow(yield* merge(world));
            expect(yield* ask("another turn")).toBe("Out");
          }),
        );
        expect(Result.getOrThrow(yield* merge(world)), "it says no merge").toEqual(Option.none());
        expect(yield* settled("the end")).toBe("Out");
        expect(yield* mergedEntry(at.id)).toBe(undefined);
      }).pipe(Effect.provide(hostAndWorld(fixed.world.seed, settings))),
  );

  // QW1, the same write. Plant: save the merge only while the row is the one the turn saved.
  it.effect(
    "QW1 scenario: a turn that lands its merge saves it at once, though a withdrawal was noted just before or just after its move",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;
        const move = moveIndex(yield* callsOf(fixed, "merge")) + 1;

        for (const moment of ["before", "after"] as const) {
          yield* Effect.gen(function* () {
            const at = yield* allowed(fixed);
            const { ask, settled } = taking(at);
            yield* queue(askOf(at));
            yield* after(move, Effect.asVoid(ask(moment)), moment);
            const merged = Option.getOrThrow(Result.getOrThrow(yield* merge(world)));
            expect(merged.mergedAs, `${moment} the move`).toBe(yield* targetAt(world));
            expect(yield* change(at.id), `${moment} the move: saved`).toEqual(merged);
            expect(yield* settled(moment)).toBe("Merged");
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }
      }),
  );

  const STEPS = [
    "turn",
    "killed turn",
    "killed as it moves",
    "ask",
    "late move",
    "push the target",
    "lose the target",
    "push the source",
    "take the source back",
    "dismiss",
    "approve",
  ] as const;
  const INSIDE = ["ask", "late move", "push the target", "dismiss"] as const;
  const steps = Arbitrary.array(
    Arbitrary.all({
      step: Arbitrary.schema(Schema.Literals(STEPS)),
      inside: Arbitrary.schema(Schema.Literals(INSIDE)),
      at: between(0, 1_000),
      moment: Arbitrary.schema(Schema.Literals(["before", "after"])),
      pick: between(0, 1_000),
    }),
    { minLength: 4, maxLength: 14 },
  );

  // QW1, any order. The same plants.
  it.effect.prop(
    "QW1 in any order of merge turns, kills in the middle of them, moves that land late, withdrawals, pushes, dismissals and approvals, out never goes with a merge on the target, merged names it, and it ends as one of the two",
    { drawn: queueScene, steps },
    ({ drawn, steps: all }) =>
      Effect.gen(function* () {
        const held = yield* World;
        const at = yield* allowed(queueWorld(drawn));
        const { world } = at;
        const { ask, asked, look, settled } = taking(at);
        const moves: Array<Move> = [];
        let pushes = 0;
        yield* queue(askOf(at));
        const small = Effect.fnUntraced(function* (
          name: Exclude<(typeof STEPS)[number], "turn" | "killed turn" | "killed as it moves">,
          pick: number,
        ) {
          switch (name) {
            case "ask":
              yield* ask(name);
              break;
            case "late move": {
              const chosen = moves[pick % Math.max(1, moves.length)];

              if (chosen !== undefined && (yield* land(at, chosen))) {
                count("QW1 any", asked() > 0 ? "landed after an ask" : "landed before any ask");
              }

              break;
            }
            case "push the target":
              pushes += 1;
              yield* pushTarget(world, String(pushes));
              break;
            case "lose the target": {
              const now = yield* targetAt(world);

              // Once it holds the merge, a branch that is gone says nothing of this law.
              if ((yield* mergesOf(world, at.c1)).length === 0) {
                yield* pointBranch(world.repository, world.target, Option.none());
                count("QW1 any", `the target was gone: ${yield* ask(name)}`);
                expect(Result.getOrThrow(yield* merge(world)), name).toEqual(Option.none());
                yield* pointBranch(world.repository, world.target, Option.fromUndefinedOr(now));
              }

              break;
            }
            case "push the source":
              yield* breaks.push.run(at);
              break;
            case "take the source back":
              yield* breaks.push.undo(at);
              break;
            case "dismiss":
              // An answer that is not there cannot be taken back, nor any once the change merged.
              yield* dismiss(at.id, at.ada).pipe(Effect.ignoreCause);
              break;
            case "approve":
              yield* approve(at.id, at.ada, at.c1).pipe(Effect.ignoreCause);
              break;
          }

          yield* look(name);
        });

        for (const { step, inside, at: cut, moment, pick } of all) {
          if (step === "turn" || step === "killed turn") {
            yield* after(
              1 + (cut % 16),
              Effect.andThen(small(inside, pick), step === "turn" ? Effect.void : killed),
              moment,
            );
            const ended = yield* Effect.exit(merge(world));
            yield* held.hook({ cut: Option.none() });

            // Whatever is on its way when its process dies may have been moving.
            if (Exit.isFailure(ended)) {
              moves.push(...(yield* onTheirWay));
              count("QW1 any", "killed");
            }
          } else if (step === "killed as it moves") {
            // The move is under way and nobody knows its end.
            yield* held.hook({ trouble: Option.some({ _tag: "Unclear", applies: false }) });
            yield* merge(world);
            yield* held.hook({ trouble: Option.none() });
            moves.push(...(yield* onTheirWay));
          } else {
            yield* small(step, pick);
          }
        }

        yield* ask("last");
        yield* pushTarget(world, "last");
        yield* merge(world);
        count("QW1 any", yield* settled("the end"));

        for (const each of moves) {
          yield* land(at, each);
        }

        yield* merge(world);
        yield* look("after the end");
      }).pipe(Effect.provide(hostAndWorld(queueWorld(drawn).world.seed, settings))),
    run,
  );

  it("QW1 scenario: the drawn orders held kills, moves that landed after a withdrawal was asked, a target that was gone, and both ends", () => {
    expect(reached("QW1 any")).toEqual([
      "Merged",
      "Out",
      "killed",
      "landed after an ask",
      "landed before any ask",
      "the target was gone: Out",
      "the target was gone: Pending",
    ]);
  });

  // QW2. Plant: with no entry, answer out and save nothing; judge the change before the saved entry.
  it.effect.prop(
    "QW2 a withdrawal sent twice, twice at once, at any point of the ask it cancels or before it, answers out each time, also from a host opened again; the ask then fails as withdrawn however often it is sent, and nothing of it waits or merges",
    { drawn: queueScene },
    ({ drawn }) =>
      Effect.gen(function* () {
        const scene = queueWorld(drawn);
        const { world } = scene;
        const calls = yield* callsOf(scene, "queue");

        for (const cut of [0, 1 + (drawn.at % calls.length), calls.length + 1]) {
          yield* Effect.gen(function* () {
            const label = `asked after call ${cut}`;
            const at = yield* allowed(scene);
            const ask = withdrawalOf(at);
            yield* World.use((held) => held.hook({ turns: true }));

            if (cut > calls.length) {
              expect(wordOf(yield* queue(askOf(at))), label).toBe("answered");
            } else {
              yield* after(
                cut,
                Effect.gen(function* () {
                  expect(yield* withdraw(ask), label).toEqual(Result.succeed(out()));
                }),
              );
              expect(wordOf(yield* queue(askOf(at))), `${label}: too late`).toBe("EntryWithdrawn");
            }

            const both = yield* Effect.all([withdraw(ask), queue(askOf(at)), withdraw(ask)], {
              concurrency: "unbounded",
            });
            expect([both[0], both[2]], `${label}: twice at once`).toEqual([
              Result.succeed(out()),
              Result.succeed(out()),
            ]);
            const again = yield* withdraw(ask).pipe(Effect.provide(host(settings)));
            expect(again, `${label}: opened again`).toEqual(Result.succeed(out()));
            const late = yield* queue(askOf(at));
            expect(
              Result.isFailure(late) && late.failure._tag === "EntryWithdrawn"
                ? late.failure.entry
                : late,
              `${label}: the ask, sent again`,
            ).toEqual(
              new ChangeRequest.QueueEntry({ change: at.id, commit: at.c1, request: "ask-1" }),
            );
            expect(yield* rowsOf(at.id), `${label}: one row`).toBe(1);
            expect(yield* entry(at.id), `${label}: nothing waits`).toBe(undefined);
            expect(Result.getOrThrow(yield* merge(world)), label).toEqual(Option.none());
            expect(yield* targetAt(world), `${label}: nothing moves`).toBe(world.base);
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }
      }),
    run,
  );

  // QW2, what saves nothing. Plant: save an entry of a change the host does not hold.
  it.effect(
    "QW2 scenario: a withdrawal for a change or a repository the host lacks, or while its rows cannot be written, saves nothing, and the last one sent again takes the entry out",
    () =>
      Effect.gen(function* () {
        const held = yield* World;
        const at = yield* allowed(fixed);
        yield* queue(askOf(at));
        const ask = withdrawalOf(at);
        const before = yield* snapshot;
        const none = new ChangeRequest.ChangeRequestId({
          repository: at.world.repository,
          number: ChangeRequest.ChangeNumber.make(99),
        });
        const elsewhere = new ChangeRequest.ChangeRequestId({
          repository: Schema.decodeUnknownSync(ChangeRequest.ChangeRequestId.fields.repository)(
            "no/where",
          ),
          number: at.id.number,
        });
        expect(wordOf(yield* withdraw({ ...ask, change: none, entry: "ask-9" }))).toBe(
          "NoSuchChangeRequest",
        );
        expect(wordOf(yield* withdraw({ ...ask, change: elsewhere }))).toBe("HostRefused");
        yield* held.hook({ storeFailing: true });
        expect(wordOf(yield* withdraw(ask))).toBe("HostUnavailable");
        yield* held.hook({ storeFailing: false });
        expect(yield* snapshot, "nothing written").toEqual(before);
        expect(yield* withdraw(ask), "sent again").toEqual(Result.succeed(out()));
      }).pipe(Effect.provide(hostAndWorld(fixed.world.seed, settings))),
  );

  // QW3. Plant: count what is out as waiting, in the ask, in the merge and in the read, one at a time.
  it.effect.prop(
    "QW3 after an entry is out, waiting or on its way when it was asked, the same change is queued by a new request, waits as that one alone and merges once, while the old request stays withdrawn",
    { drawn: queueScene },
    ({ drawn }) =>
      Effect.forEach(
        ["waiting", "on its way"] as const,
        (state) =>
          Effect.gen(function* () {
            const held = yield* World;
            const at = yield* allowed(queueWorld(drawn));
            const { world } = at;
            yield* queue(askOf(at));

            if (state === "on its way") {
              yield* held.hook({ trouble: Option.some({ _tag: "Unclear", applies: false }) });
              yield* merge(world);
              yield* held.hook({ trouble: Option.none() });
              expect(yield* withdraw(withdrawalOf(at)), state).toEqual(
                Result.succeed({ _tag: "Pending" }),
              );
              expect(wordOf(yield* queue(askOf(at, "ask-2"))), "it may still merge").toBe(
                "AlreadyQueued",
              );
              yield* pushTarget(world, "one");
              yield* merge(world);
            }

            expect(yield* withdraw(withdrawalOf(at)), state).toEqual(Result.succeed(out()));
            expect(yield* entry(at.id), `${state}: nothing waits`).toBe(undefined);
            const second = Result.getOrThrow(yield* queue(askOf(at, "ask-2")));
            expect(second.request, state).toBe("ask-2");
            expect(yield* entry(at.id), `${state}: the new one waits`).toEqual(second);
            expect(wordOf(yield* queue(askOf(at, "ask-3"))), state).toBe("AlreadyQueued");
            expect(wordOf(yield* queue(askOf(at))), `${state}: the old request`).toBe(
              "EntryWithdrawn",
            );
            expect(yield* withdraw(withdrawalOf(at)), state).toEqual(Result.succeed(out()));
            expect(yield* entry(at.id), `${state}: the new one stays`).toEqual(second);
            const merged = Option.getOrThrow(Result.getOrThrow(yield* merge(world)));
            expect(yield* mergesOf(world, at.c1), `${state}: once`).toEqual([merged.mergedAs]);
            expect(Result.getOrThrow(yield* merge(world)), `${state}: once`).toEqual(Option.none());
            expect(yield* mergedEntry(at.id), state).toEqual(second);
            expect(
              (yield* withdrawn(at.id)).map((each) => each.entry.request),
              `${state}: only the old one was taken out`,
            ).toEqual(["ask-1"]);
          }).pipe(Effect.provide(hostAndWorld(queueWorld(drawn).world.seed, settings))),
        { discard: true },
      ),
    run,
  );

  // QW4. Plant: take out what waits of the change, whatever the entry's name; take a name without looking at its change and commit.
  it.effect(
    "QW4 scenario: taking one entry out leaves every other row as it was, a name of another change's or another commit's entry is refused, a name nobody used takes out nothing that waits, and the rest merge in their order",
    () =>
      Effect.gen(function* () {
        const at = yield* allowed(fixed);
        const { world, robot } = at;
        const wide: Need = { paths: ["**"], approvals: 1, from: "any", person: false };
        const open = Effect.fnUntraced(function* (branch: Ref.BranchName) {
          const commit = yield* commitOn(
            world,
            new HostCommit.NewBranch({ branch, parent: world.base }),
            new Map([[filePath(`notes/${branch}.md`), bytes("one\n")]]),
          );
          const { id } = yield* openOn(world, branch);
          yield* approve(id, robot, commit);
          yield* queue({
            request: branch,
            change: id,
            expected: commit,
            terms: { rule: { checks: [], needs: [wide] }, ci: CI },
          });

          return id;
        });
        yield* setRule(world, { checks: [], needs: [wide] });
        const one = yield* open(world.racers[0]);
        yield* queue(askOf(at));
        const two = yield* open(world.racers[1]);
        const rows = World.use((held) =>
          Effect.sync(() =>
            held.db
              .prepare("SELECT * FROM queue_entries WHERE request <> 'ask-1' ORDER BY position")
              .all(),
          ),
        );
        const before = yield* snapshot;
        const others = yield* rows;

        for (const [name, over] of [
          ["another change's entry", { entry: world.racers[0] }],
          ["this entry under another change", { change: two }],
          ["this entry at another commit", { commit: at.c2 }],
        ] as const) {
          expect(wordOf(yield* withdraw({ ...withdrawalOf(at), ...over })), name).toBe(
            "HostRefused",
          );
          expect(yield* snapshot, `${name}: nothing written`).toEqual(before);
        }

        expect(yield* withdraw(withdrawalOf(at, "ask-0")), "a name nobody used").toEqual(
          Result.succeed(out()),
        );
        expect((yield* entry(at.id))?.request, "what waits stays").toBe("ask-1");
        expect(yield* withdraw(withdrawalOf(at))).toEqual(Result.succeed(out()));
        expect(
          (yield* rows).filter((row) => row["request"] !== "ask-0"),
          "every other row as it was",
        ).toEqual(others);

        for (const id of [one, two]) {
          expect(Option.getOrThrow(Result.getOrThrow(yield* merge(world))).id).toEqual(id);
        }

        expect(Result.getOrThrow(yield* merge(world)), "nothing left").toEqual(Option.none());
        expect((yield* change(at.id))._tag).toBe("Open");
      }).pipe(Effect.provide(hostAndWorld(fixed.world.seed, settings))),
  );

  // QW4, who did it. Plant: answer with this host's own account; keep the last asker of an entry on its way; forget the asker when the
  // merge is saved again.
  it.effect(
    "QW4 scenario: the host says which account and which request took an entry out, waiting or on its way, and keeps the first; a row that names neither reads as nobody known",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;

        for (const state of ["waiting", "on its way"] as const) {
          yield* Effect.gen(function* () {
            const held = yield* World;
            const at = yield* allowed(fixed);
            const first = Result.getOrThrow(yield* queue(askOf(at)));

            if (state === "on its way") {
              yield* held.hook({ trouble: Option.some({ _tag: "Unclear", applies: false }) });
              yield* merge(world);
              yield* held.hook({ trouble: Option.none() });
            }

            yield* withdraw({ ...withdrawalOf(at), request: "by ada" }).pipe(
              Effect.provide(host(settings, at.ada)),
            );
            yield* withdraw(withdrawalOf(at));

            if (state === "on its way") {
              expect(yield* withdrawn(at.id), "not out yet").toEqual([]);
              // One more turn dies as it moves. What was asked stays asked.
              yield* held.hook({ trouble: Option.some({ _tag: "Unclear", applies: false }) });
              expect(wordOf(yield* merge(world))).toBe("WriteMayHaveApplied");
              yield* held.hook({ trouble: Option.none() });
              yield* pushTarget(world, "one");
              yield* merge(world);
            }

            expect(yield* withdraw(withdrawalOf(at)), state).toEqual(Result.succeed(out(at.ada)));
            expect(yield* withdrawn(at.id), state).toEqual([
              { entry: first, request: Option.some("by ada"), account: Option.some(at.ada) },
            ]);
            yield* sql(
              "UPDATE queue_entries SET row = json_set(row, '$.request', null, '$.account', null)",
            );
            expect(yield* withdrawn(at.id), `${state}: nobody known`).toEqual([
              { entry: first, request: Option.none(), account: Option.none() },
            ]);
            expect(yield* withdraw(withdrawalOf(at)), `${state}: nobody known`).toEqual(
              Result.succeed({ _tag: "Out", account: Option.none() }),
            );
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }
      }),
  );
});

// ---------------------------------------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------------------------------------

describe("the local host's queue: its rows", () => {
  /** The tables a host made before it held rules and a queue, as it made them. */
  const OLD = [
    "CREATE TABLE changes(repository TEXT NOT NULL, number INTEGER NOT NULL, row TEXT NOT NULL, PRIMARY KEY(repository, number)) STRICT",
    "CREATE TABLE reviews(position INTEGER PRIMARY KEY, repository TEXT NOT NULL, number INTEGER NOT NULL, row TEXT NOT NULL) STRICT",
    "CREATE INDEX reviews_by_change ON reviews(repository, number)",
    "CREATE TABLE checks(position INTEGER PRIMARY KEY, repository TEXT NOT NULL, revision TEXT NOT NULL, name TEXT NOT NULL, row TEXT NOT NULL, UNIQUE(repository, revision, name)) STRICT",
  ];
  const opened = Effect.gen(function* () {
    const held = yield* World;

    return yield* Effect.scoped(
      Effect.result(
        Layer.build(
          Local.layer({
            database: held.database,
            repositories: new Map(
              [...held.repositories].map(([path, each]) => [path, each.repository]),
            ),
            writer: bot,
            settings,
          }),
        ),
      ),
    );
  });

  // Q8. Plant: require all five tables.
  it.effect(
    "Q8 format: a file with the three old tables opens, gains the new ones, keeps its rows and can queue; one that holds only one of the new tables, with or without the old, is unreadable; an app's own table named `rules` is no part of it",
    () =>
      Effect.gen(function* () {
        const { world, rule, terms } = fixed;

        // Rows as an old host left them, made by this one and copied into the old tables.
        yield* Effect.gen(function* () {
          const held = yield* World;
          const at = yield* allowed(fixed).pipe(Effect.provide(host(settings)));
          const before = yield* snapshot;

          for (const table of ["changes", "reviews", "checks"]) {
            held.db.exec(`ALTER TABLE ${table} RENAME TO made_${table}`);
          }

          held.db.exec("DROP INDEX reviews_by_change");
          held.db.exec("DROP TABLE ref_rules");
          held.db.exec("DROP TABLE queue_entries");
          held.db.exec("DROP TABLE IF EXISTS review_requests");

          for (const statement of [...OLD, "CREATE TABLE rules(text TEXT)"]) {
            held.db.exec(statement);
          }

          for (const table of ["changes", "reviews", "checks"]) {
            held.db.exec(`INSERT INTO ${table} SELECT * FROM made_${table}`);
            held.db.exec(`DROP TABLE made_${table}`);
          }

          yield* Effect.gen(function* () {
            const after = yield* snapshot;
            expect(after, "every old row is there, and no rule and no entry").toEqual({
              refs: before.refs,
              rows: {
                ...before.rows,
                ref_rules: [],
                queue_entries: [],
                review_requests: [],
                rules: [],
              },
            });
            expect(wordOf(yield* queue(askOf(at))), "a branch with no rule").toEqual(
              notReady({ _tag: "rule", paths: [] }),
            );
            yield* setRule(world, rule);
            expect(wordOf(yield* queue({ ...askOf(at), terms }))).toBe("answered");
          }).pipe(Effect.provide(host(settings)));
          yield* entry(at.id).pipe(
            Effect.map((found) => {
              expect(found?.commit, "reopened").toBe(at.c1);
            }),
            Effect.provide(host(settings)),
          );
        }).pipe(Effect.provide(worldOf(world.seed)));

        for (const [name, statements] of [
          ["the old three and one new", ["DROP TABLE ref_rules"]],
          ["the old three and the other new", ["DROP TABLE queue_entries"]],
          [
            "one new alone",
            ["changes", "reviews", "checks", "ref_rules"].map((t) => `DROP TABLE ${t}`),
          ],
          ["the two new alone", ["changes", "reviews", "checks"].map((t) => `DROP TABLE ${t}`)],
        ] as const) {
          yield* Effect.gen(function* () {
            const held = yield* World;
            expect(Result.isSuccess(yield* opened), "a host's file").toBe(true);

            // These files are from before a review's request was saved.
            for (const statement of ["DROP TABLE IF EXISTS review_requests", ...statements]) {
              held.db.exec(statement);
            }

            const again = yield* opened;
            expect(Result.isSuccess(again) ? "opened" : again.failure._tag, name).toBe(
              "HostUnreadable",
            );
          }).pipe(Effect.provide(worldOf(world.seed)));
        }
      }),
  );

  // Plant: skip the key check of a rule or an entry; read a decode error as none.
  it.effect(
    "Q8 scenario: a rule or an entry whose row is broken, holds more than it should or is another key's is unreadable, never absent, and nothing queues or merges over it",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;
        const other = "main-two";
        const rule = Local.RefRules.use((rules) => rules.read(world.repository, world.target));
        const queued = (id: ChangeRequest.ChangeRequestId) =>
          Local.Queue.use((queue) => queue.read(id));
        const cases: ReadonlyArray<
          readonly [name: string, table: "ref_rules" | "queue_entries", fault: string]
        > = [
          ["a broken rule", "ref_rules", "UPDATE ref_rules SET row = '{'"],
          [
            "a rule with an extra field",
            "ref_rules",
            "UPDATE ref_rules SET row = json_set(row, '$.extra', 1)",
          ],
          [
            "a rule of another branch",
            "ref_rules",
            `UPDATE ref_rules SET row = json_set(row, '$.target', '${other}')`,
          ],
          ["a broken entry", "queue_entries", "UPDATE queue_entries SET row = '{'"],
          [
            "an entry with an extra field",
            "queue_entries",
            "UPDATE queue_entries SET row = json_set(row, '$.extra', 1)",
          ],
          [
            "an entry of another change",
            "queue_entries",
            "UPDATE queue_entries SET row = json_set(row, '$.entry.change.number', 9)",
          ],
          [
            "an entry of another request",
            "queue_entries",
            "UPDATE queue_entries SET request = 'other'",
          ],
        ];

        for (const [name, table, fault] of cases) {
          yield* Effect.gen(function* () {
            const at = yield* allowed(fixed);
            yield* queue(askOf(at));
            expect(Option.getOrUndefined(yield* rule), "the rule as set").toEqual(at.rule);
            yield* sql(fault);
            const read =
              table === "ref_rules"
                ? wordOf(yield* Effect.result(rule))
                : wordOf(yield* Effect.result(queued(at.id)));
            expect(read, name).toBe("HostUnreadable");
            expect(wordOf(yield* merge(world)), `${name}: no merge`).not.toBe("answered");
            expect(yield* targetAt(world)).toBe(world.base);
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }

        // Taking a review back: only what is there, and only while the change is live.
        yield* Effect.gen(function* () {
          const at = yield* allowed(fixed);
          const back = (id: ChangeRequest.ChangeRequestId, who = at.ada) =>
            Effect.map(
              Effect.result(Local.Reviews.use((reviews) => reviews.dismiss(id, who.id))),
              wordOf,
            );
          const before = yield* snapshot;
          expect(yield* back(at.id, at.bo), "no answer of theirs").toBe("HostRefused");
          expect(yield* snapshot).toEqual(before);
          // Ada's third answer: the same one twice in a row would be one.
          yield* askForChanges(at.id, at.ada, at.c1);
          yield* approve(at.id, at.ada, at.c1);
          expect(yield* back(at.id)).toBe("answered");
          expect(wordOf(yield* queue(askOf(at))), "every answer of theirs is gone").toEqual(
            notReady({ _tag: "review", paths: CI, person: true }),
          );
          yield* approve(at.id, at.ada, at.c1);
          yield* queue(askOf(at));
          yield* merge(world);
          expect(yield* back(at.id), "ended").toBe("ChangeRequestEnded");
        }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
      }),
  );
});

// ---------------------------------------------------------------------------------------------------------
// What can still land
// ---------------------------------------------------------------------------------------------------------

/**
 * Asks whether a merge of c1 has begun, as often as a law likes, after c2 took its place. From the first no on, no merge of c1 may ever be on
 * the target branch.
 */
const asking = (at: At) => {
  let isNo = false;
  const look = Effect.fnUntraced(function* (label: string) {
    const merges = yield* mergesOf(at.world, at.c1);
    expect(merges.length, `${label}: at most one merge`).toBeLessThan(2);

    if (isNo) {
      expect(merges, `${label}: a no is for good`).toEqual([]);
    }

    return merges.length > 0;
  });

  return {
    look,
    ask: Effect.fnUntraced(function* (label: string) {
      const { state } = yield* onRecord(at.id);
      const isBegun = yield* begun(at);
      const hasLanded = yield* look(label);

      if (state === "Queued" || state === "Withdrawn") {
        expect(isBegun, `${label}: an entry that only waits has not begun`).toBe(false);
      }

      if (hasLanded) {
        expect(isBegun, `${label}: it landed`).toBe(true);
      }

      isNo ||= !isBegun;
      count(
        "QW5",
        `${String(state)}${hasLanded ? ", landed" : ""}: ${isBegun ? "begun" : "not begun"}`,
      );

      return isBegun;
    }),
  };
};

describe("the local host's queue: what can still land", () => {
  const STARTS = ["it waits", "it is on its way"] as const;
  const ENDS = ["runs on", "is killed", "is asked to take it out"] as const;

  // QW5. Plants: drop the turn's second look; put the entry back always; put it back never; answer yes for an entry that waits; look at the
  // row and not at the target.
  it.effect(
    "QW5 scenario: a merge turn never moves the target for a commit that it could see is no longer the newest, and `begun` says no only when no merge of that commit can land, for a push at every Git call and row of a turn that runs on, is killed, or is asked to take the entry out, a killed turn's move landing at once, late or never",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;

        for (const start of STARTS) {
          for (const end of ENDS) {
            for (const moment of ["before", "after"] as const) {
              let reachedCuts = 0;

              for (let cut = 1; reachedCuts === cut - 1; cut += 1) {
                for (const when of ["never", "at once", "last"] as const) {
                  const label = `${start}, push ${moment} call ${cut}, the turn ${end}, a move lands ${when}`;
                  let isReached = false;
                  yield* Effect.gen(function* () {
                    const held = yield* World;
                    const at = yield* allowed(fixed);
                    const { ask, look } = asking(at);
                    yield* queue(askOf(at));

                    if (start === "it is on its way") {
                      yield* held.hook({
                        trouble: Option.some({ _tag: "Unclear", applies: false }),
                      });
                      yield* merge(world);
                      yield* held.hook({ trouble: Option.none() });
                    }

                    const [older] = yield* onTheirWay;
                    yield* after(
                      cut,
                      Effect.gen(function* () {
                        isReached = true;
                        yield* breaks.push.run(at);
                        yield* ask(label);

                        if (end === "is asked to take it out") {
                          yield* withdraw(withdrawalOf(at));
                        }

                        return yield* end === "is killed" ? killed : Effect.void;
                      }),
                      moment,
                    );
                    yield* Effect.exit(merge(world));
                    const calls = yield* held.calls;
                    yield* held.hook({ cut: Option.none() });
                    // Only a turn killed as it moves the target leaves a move behind, beside the one from before it.
                    const isMoving = calls.at(-1)?.startsWith("moveRef refs/heads/");
                    const [newer] = yield* onTheirWay;
                    const left = older ?? (end === "is killed" && isMoving ? newer : undefined);

                    if (when === "at once" && left !== undefined) {
                      yield* land(at, left);
                    }

                    const isStill = yield* ask(label);

                    // With no older move and no kill, a turn that did not merge leaves nothing on its way.
                    if (older === undefined && end !== "is killed" && !(yield* look(label))) {
                      expect(isStill, `${label}: nobody waits for it`).toBe(false);
                      expect((yield* onRecord(at.id)).state, label).toBe(
                        end === "runs on" ? "Queued" : "Withdrawn",
                      );
                    }

                    Result.getOrThrow(yield* merge(world));
                    yield* ask(label);

                    if (when === "last" && left !== undefined) {
                      yield* land(at, left);
                    }

                    yield* ask(label);
                    yield* pushTarget(world, "moved");

                    if (!(yield* look(label))) {
                      expect(yield* ask(label), `${label}: the target moved on`).toBe(false);
                    }

                    Result.getOrThrow(yield* merge(world));
                    const isMerged = yield* look(label);
                    expect(yield* ask(label), `${label}: the end`).toBe(isMerged);
                    expect((yield* change(at.id))._tag, label).toBe(isMerged ? "Merged" : "Open");
                  }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));

                  if (when === "last" && isReached) {
                    reachedCuts += 1;
                  }
                }
              }

              expect(reachedCuts, "the turn was caught in the middle").toBeGreaterThan(5);
            }
          }
        }

        expect(reached("QW5"), "every class was reached").toEqual([
          "Merged, landed: begun",
          "Merging, landed: begun",
          "Merging: begun",
          "Merging: not begun",
          "Queued: not begun",
          "Withdrawn: not begun",
        ]);
      }),
  );

  // QW5, two turns at once. Plants: put the entry back though another turn took it up since, on the same target; the same on one that moved.
  it.effect(
    "QW5 scenario: a turn that sees the push while another turn, which looked before it, is still to move the target, where it was or where it moved on to, never makes `begun` say no to a merge that then lands",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;
        const calls = yield* callsOf(fixed, "merge");

        for (const target of ["stays", "moves on"] as const) {
          let raced = 0;
          let landings = 0;

          for (let cut = 1; raced === cut - 1; cut += 1) {
            yield* Effect.gen(function* () {
              const held = yield* World;
              const at = yield* allowed(fixed);
              const { ask, look } = asking(at);
              const label = `the target ${target}, after ${cut}`;
              let stood: unknown;
              yield* queue(askOf(at));
              const pause = {
                paused: yield* Deferred.make<void>(),
                resume: yield* Deferred.make<void>(),
              };
              // The first turn has saved its merge, and stops in its second look before it reads the source branch.
              yield* after(
                recordIndex(calls) + 1,
                held.hook({ pause: Option.some(pause) }),
                "before",
              );
              const first = yield* Effect.forkChild(merge(world));
              yield* Deferred.await(pause.paused);

              if (target === "moves on") {
                yield* pushTarget(world, "moved");
              }

              yield* after(
                cut,
                Effect.gen(function* () {
                  raced += 1;
                  yield* breaks.push.run(at);
                  yield* Deferred.succeed(pause.resume, undefined);
                  yield* Fiber.join(first);
                  const isBegun = yield* ask(label);
                  stood = { isBegun, state: (yield* onRecord(at.id)).state };
                }),
                "before",
              );
              yield* merge(world);
              yield* held.hook({ cut: Option.none() });
              yield* Deferred.succeed(pause.resume, undefined);
              yield* Fiber.join(first);

              // The last round is over before its cut, so nobody pushed in it.
              if ((yield* look(label)) && stood !== undefined) {
                landings += 1;
                expect(stood, `${label}: the other turn's entry stays`).toEqual({
                  isBegun: true,
                  state: "Merging",
                });
              }
            }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
          }

          expect(raced, `the target ${target}: the turn was caught in the middle`).toBeGreaterThan(
            5,
          );
          expect(landings, `the target ${target}: the other turn landed`).toBeGreaterThan(0);
        }
      }),
  );

  // QW5, no target branch. Plant: answer no while it is gone.
  it.effect(
    "QW5 scenario: while the target branch is gone, `begun` says yes for a merge on its way, which lands once the branch is back, and no for an entry that only waits",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;

        for (const start of STARTS) {
          yield* Effect.gen(function* () {
            const held = yield* World;
            const at = yield* allowed(fixed);
            const { ask, look } = asking(at);
            yield* queue(askOf(at));

            if (start === "it is on its way") {
              yield* held.hook({ trouble: Option.some({ _tag: "Unclear", applies: false }) });
              yield* merge(world);
              yield* held.hook({ trouble: Option.none() });
            }

            const [move] = yield* onTheirWay;
            const isOnItsWay = move !== undefined;
            expect(isOnItsWay, start).toBe(start === "it is on its way");
            yield* breaks.push.run(at);
            yield* pointBranch(world.repository, world.target, Option.none());
            expect(yield* ask(`${start}, the target is gone`)).toBe(isOnItsWay);
            yield* pointBranch(world.repository, world.target, Option.some(world.base));

            if (isOnItsWay) {
              yield* land(at, move);
            }

            expect(yield* ask(`${start}, the target is back`)).toBe(isOnItsWay);
            expect(yield* look(start), `${start}: it landed`).toBe(isOnItsWay);
          }).pipe(Effect.provide(hostAndWorld(world.seed, settings)));
        }
      }),
  );

  // QW5, no answer from Git. Plants: move the target when the second look fails; leave the entry as the turn saved it.
  it.effect(
    "QW5 scenario: a second look that fails moves nothing and leaves the entry waiting, and the next turn merges it",
    () =>
      Effect.gen(function* () {
        const { world } = fixed;
        const calls = yield* callsOf(fixed, "merge");
        const held = yield* World;
        const at = yield* allowed(fixed);
        yield* queue(askOf(at));
        // The second look reads the patch sets, each one's commit, and then the source branch.
        yield* after(
          lookIndex(calls) - 1,
          held.hook({ trouble: Option.some(new HostUnavailable({})) }),
        );
        expect(wordOf(yield* merge(world))).toBe("HostUnavailable");
        yield* held.hook({ trouble: Option.none() });
        expect(yield* targetAt(world)).toBe(world.base);
        expect((yield* onRecord(at.id)).state).toBe("Queued");
        expect(yield* begun(at)).toBe(false);
        const merged = Option.getOrThrow(Result.getOrThrow(yield* merge(world)));
        expect(yield* targetAt(world), "the next turn").toBe(merged.mergedAs);
      }).pipe(Effect.provide(hostAndWorld(fixed.world.seed, settings))),
  );
});
