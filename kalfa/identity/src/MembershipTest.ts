// The `@kalfa/identity/test` suite runs G1 to G5 through the log port, and M1 to M9 through Membership, against the history model that also checks Project.
// A subject supplies a fresh log per run. G1 to G4 draw times and stamps; M laws reach each history class in every run. M6 to M9 walk invites on TestClock.
// Where two calls need to meet, a gate wraps the log without changing its answers.
import { describe, expect, it } from "@effect/vitest";
import {
  Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  Equal,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Result,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { agentScene, foldW, fresh, join } from "./Agents.test-support.ts";
import * as Change from "./Change.ts";
import {
  type Book,
  bookStep,
  bytesOf,
  contextFor,
  createdSigned,
  emptyBook,
  type Expected,
  fixedAgents,
  fixedScene,
  flipped,
  flippedAnswer,
  keysFor,
  keysHeld,
  kept,
  liveFixture,
  type Move,
  N,
  RACES,
  raceAt,
  refusedThenValid,
  sceneTexture,
  signedMove,
  signText,
  type Submitted,
  submittedFor,
  validGrants,
} from "./History.test-support.ts";
import { HumanId, Revision } from "./Ids.ts";
import {
  accept,
  type AnyMove,
  DAY,
  H,
  invite,
  inviteGrant,
  invitesHeld,
  NEW,
  own,
  SAME,
  signedAny,
  V,
} from "./Invite.test-support.ts";
import { Kept } from "./Kept.ts";
import { State } from "./Key.ts";
import { SEED } from "./Keys.test-support.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import type { Project } from "./Project.ts";
import { Sender } from "./Sender.ts";
import { Signed } from "./Signed.ts";
import { challenges, validProof } from "./SignIn.test-support.ts";
import * as SignIn from "./SignIn.ts";

/**
 * What a runner gives the suite.
 *
 * @category models
 */
export interface Subject<E> {
  /** A new, empty membership log: one per run of each law. */
  readonly log: Layer.Layer<MembershipLog, E>;
}

/**
 * How many runs each generated law makes, and the time limit of each law in milliseconds.
 *
 * @category models
 */
export interface SuiteOptions {
  readonly runs: number;
  readonly timeout: number;
}

const rev = (n: number): Revision => Revision.make(n);

/** A value a law needs and does not have. */
const fail = (): never => {
  throw new Error("a value the law needs is missing");
};

/** The scene of G5: keys from a fixed seed, and the numbers that make a history of a created and a few moves. */
const fixedSceneFor = () => ({
  salt: new Uint8Array(32).fill(7),
  project: "g5",
  other: "g5",
  human: "g5",
  picks: Array.from({ length: 300 }, (_, index) => index * 7919),
  ...fixedAgents,
});

/** The typed failure of an exit, or undefined. */
const failureOf = <A, E>(exit: Exit.Exit<A, E>): E | undefined =>
  Exit.isFailure(exit) ? Result.getOrUndefined(Cause.findError(exit.cause)) : undefined;

/** What a submit answered, as text a law compares: a revision, a refusal's reason, or how else it ended. */
const answered = (exit: Exit.Exit<Revision, unknown>): string => {
  if (Exit.isSuccess(exit)) {
    return `revision ${exit.value}`;
  }

  const failure = failureOf(exit);

  return Predicate.isTagged(failure, "ChangeRefused") && Predicate.hasProperty(failure, "reason")
    ? `refused ${String(failure.reason)}`
    : `ended otherwise: ${Cause.pretty(exit.cause)}`;
};

/** What the model says a submit must answer, as the same text. */
const expected = (answer: Expected): string =>
  answer._ === "refused" ? `refused ${answer.reason}` : `revision ${answer.revision}`;

/** The bytes of every signed change a log keeps, oldest first. */
const keptBytes = (log: MembershipLog["Service"]) =>
  log.read(rev(0)).pipe(Effect.map((list) => list.map((kept) => bytesOf(kept.signed))));

/** A kept value's bytes, its time and its stamp, as one text: two kept values are one when these are equal. */
const wholeOf = (kept: Kept): string =>
  `${bytesOf(kept.signed)}\u0000${kept.keptAt}\u0000${kept.sentBy === undefined ? "no stamp" : JSON.stringify(kept.sentBy)}`;

/** The bytes, the time and the stamp of everything a log keeps, oldest first. */
const keptWhole = (log: MembershipLog["Service"]) =>
  log.read(rev(0)).pipe(Effect.map((list) => list.map(wholeOf)));

/** The stamp of a kept value: every second one has none, and the others take each sender kind in turn, naming the value's own key. */
const stampFor = (item: Submitted, index: number): Sender | undefined => {
  if (index % 2 === 0) {
    return undefined;
  }

  const key = item.signed.key;
  const actsFor = HumanId.make(`h${index}`);
  const [id, name] = [fixedAgents.agentIds[0] ?? fail(), fixedAgents.agentNames[0] ?? fail()];

  switch ((index >> 1) % 5) {
    case 0:
      return Sender.cases.window.make({ key, actsFor });
    case 1:
      return Sender.cases.computer.make({ key, actsFor });
    case 2:
      return Sender.cases.command.make({ key, actsFor });
    case 3:
      return Sender.cases.agent.make({ id, name, actsFor, key });
    default:
      return Sender.cases.agent.make({ id, name, actsFor });
  }
};

/**
 * A history's values as the log keeps them, each at a time drawn from the scene: from 0 to 2^53 - 1, not rising, so a log never reads the times. Every second
 * value has a stamp, so a log that drops it is seen.
 */
const keptFor = (
  scene: { readonly picks: ReadonlyArray<number> },
  items: ReadonlyArray<Submitted>,
): ReadonlyArray<Kept> =>
  items.map((item, index) => {
    const keptAt =
      index === 0
        ? Number.MAX_SAFE_INTEGER
        : ((scene.picks[index] ?? 0) * 9_007_199) % Number.MAX_SAFE_INTEGER;
    const sentBy = stampFor(item, index);

    return new Kept(
      sentBy === undefined
        ? { signed: item.signed, keptAt }
        : { signed: item.signed, keptAt, sentBy },
    );
  });

/**
 * A history's values the model keeps, in order, and valid grants after them when it keeps fewer than three: what a log is handed, since what is in a log was
 * accepted. On the Ledger a refused value can share a kept one's entry id, so the port's laws never hand a log one.
 */
const keptItemsFor = (scene: Parameters<typeof submittedFor>[0]): ReadonlyArray<Submitted> => {
  const { ctx, items } = submittedFor(scene);
  const kept: Array<Submitted> = [];
  let book = emptyBook;

  for (const item of items) {
    const [answer, next] = bookStep(book, item);

    if (answer._ === "kept") {
      kept.push(item);
    }

    book = next;
  }

  const model = book.model ?? fail();
  const more = validGrants(model, Math.max(0, 3 - kept.length), scene.picks[0] ?? 0).map(
    (move): Submitted => ({
      signed: signedMove(ctx, move),
      move,
    }),
  );

  return [...kept, ...more];
};

/** The bytes a book says are kept, by revision. */
const bookBytes = (book: Book): ReadonlyArray<string> =>
  [...book.kept.entries()].toSorted((a, b) => a[1] - b[1]).map(([bytes]) => bytes);

/** A copy of a kept value with its own signature bytes, so a law can change them. */
const copied = (kept: Kept): Kept =>
  new Kept({
    signed: new Signed({
      key: kept.signed.key,
      body: kept.signed.body,
      signature: Uint8Array.from(kept.signed.signature),
    }),
    keptAt: kept.keptAt,
    ...(kept.sentBy === undefined ? {} : { sentBy: kept.sentBy }),
  });

/** Submits each value through a service, checks each answer against the book, and gives the book after them. */
const submitAll = (
  membership: Membership["Service"],
  start: Book,
  items: ReadonlyArray<Submitted>,
  label: string,
) =>
  Effect.gen(function* () {
    let book = start;

    for (const [index, item] of items.entries()) {
      const exit = yield* Effect.exit(membership.submit(item.signed));
      const [answer, next] = bookStep(book, item);

      expect(answered(exit), `${label}: value ${index} answers as the model says`).toBe(
        expected(answer),
      );
      book = next;
    }

    return book;
  });

/** Waits, yielding to every other fiber, until `done` holds; a law fails if it never does. */
const until = (label: string, done: () => boolean) =>
  Effect.gen(function* () {
    for (let turn = 0; turn < 20_000; turn++) {
      if (done()) {
        return;
      }

      yield* Effect.yieldNow;
    }

    return expect.fail(`never came: ${label}`);
  });

/** A subscriber: every project a stream gives, kept in order as it comes, and the fiber that reads it. */
const subscribe = (stream: Stream.Stream<Project, unknown>) =>
  Effect.gen(function* () {
    const seen: Array<Project> = [];
    const fiber = yield* stream.pipe(
      Stream.runForEach((project) =>
        Effect.sync(() => {
          seen.push(project);
        }),
      ),
      Effect.forkChild({ startImmediately: true }),
    );

    return { seen, fiber };
  });

/** The revisions from `from` to `to`, each once. */
const range = (from: number, to: number): ReadonlyArray<number> =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index);

/** A gate on a log's answers: closed, an answer waits at it until it opens again. */
const makeGate = () =>
  Effect.sync(() => {
    let closed: Deferred.Deferred<void> | undefined;

    return {
      close: Effect.gen(function* () {
        closed = yield* Deferred.make<void>();
      }),
      open: Effect.suspend(() => {
        const held = closed;
        closed = undefined;

        return held === undefined ? Effect.void : Deferred.succeed(held, undefined);
      }),
      pass: Effect.suspend(() => (closed === undefined ? Effect.void : Deferred.await(closed))),
    };
  });

/** The subject's log with a gate after each `wait`: the subject's answer, held while the gate is closed. */
const gatedWait = (log: MembershipLog["Service"], gate: { readonly pass: Effect.Effect<void> }) =>
  MembershipLog.of({ ...log, wait: (after) => log.wait(after).pipe(Effect.tap(() => gate.pass)) });

/**
 * The subject's log with a meeting after a `read` while armed: the first two reads both answer, then both wait for each other, so two services read one
 * head and neither appends before the other has read.
 */
const meetingReads = (log: MembershipLog["Service"]) =>
  Effect.sync(() => {
    let meeting: { readonly met: Deferred.Deferred<void>; count: number } | undefined;

    const arm = Effect.gen(function* () {
      meeting = { met: yield* Deferred.make<void>(), count: 0 };
    });

    const read = (after: Revision) =>
      log.read(after).pipe(
        Effect.tap(() =>
          Effect.suspend(() => {
            const at = meeting;

            if (at === undefined) {
              return Effect.void;
            }

            at.count += 1;

            if (at.count >= 2) {
              meeting = undefined;

              return Deferred.succeed(at.met, undefined);
            }

            return Deferred.await(at.met);
          }),
        ),
      );

    return { arm, log: MembershipLog.of({ ...log, read }) };
  });

const lawOptions = (options: SuiteOptions) => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const half = {
    ...run,
    arbitrary: { ...run.arbitrary, runs: Math.max(1, Math.round(options.runs / 2)) },
  };
  return { run, half };
};

const describeMembership = (name: string, laws: () => void) =>
  describe(`${name}: Membership over the log`, laws);

export const logSuite = <E>(name: string, subject: Subject<E>, options: SuiteOptions) =>
  describe(`${name}: the membership log`, () => {
    const { run, half } = lawOptions(options);
    // G1. Plant: answer newest first; answer from `after` itself, not after it; keep `keptAt` as 0; keep `{ signed, keptAt }` only (the stamps are lost).
    it.effect.prop(
      "G1 read: after any revision, read gives exactly what was kept after it, each change with the time it was kept at and its stamp, if any, oldest first, and past the head none",
      { scene: sceneTexture },
      ({ scene }) =>
        Effect.gen(function* () {
          const log = yield* MembershipLog;
          const items = keptItemsFor(scene);
          const kept = keptFor(scene, items);

          for (const [index, each] of kept.entries()) {
            yield* log.append(each, rev(index));
          }

          const all = kept.map(wholeOf);

          for (let after = 0; after <= all.length + 2; after++) {
            const read = yield* log.read(rev(after));

            expect(read.map(wholeOf), `after ${after} of ${all.length}`).toEqual(all.slice(after));
          }
        }).pipe(Effect.provide(subject.log)),
      run,
    );

    // G2. Plant: ignore `expected`; check only `expected < head`; report `actual` as `expected`.
    it.effect.prop(
      "G2 append: at the head append keeps the change at head + 1 and answers it, and below or above the head it fails RevisionConflict with the head as actual and keeps nothing",
      { scene: sceneTexture },
      ({ scene }) =>
        Effect.gen(function* () {
          const log = yield* MembershipLog;
          const items = keptItemsFor(scene);
          const kept = keptFor(scene, items);
          const reached = { below: 0, above: 0 };

          for (const [head, item] of kept.entries()) {
            const pick = scene.picks[head] ?? 0;
            const wrong: ReadonlyArray<{ readonly cls: "below" | "above"; readonly at: number }> = [
              ...(head > 0 ? [{ cls: "below" as const, at: pick % head }] : []),
              { cls: "above", at: head + 1 + (pick % 5) },
            ];

            for (const { cls, at } of wrong) {
              const before = yield* keptWhole(log);
              const exit = yield* Effect.exit(log.append(item, rev(at)));
              const failure = failureOf(exit);

              expect(
                Predicate.isTagged(failure, "RevisionConflict")
                  ? { expected: failure.expected, actual: failure.actual }
                  : exit,
                `${cls} the head: expected ${at}, head ${head}`,
              ).toEqual({ expected: at, actual: head });
              expect(yield* keptWhole(log), `${cls} the head keeps nothing`).toEqual(before);
              reached[cls] += 1;
            }

            expect(yield* log.append(item, rev(head)), `at the head ${head}`).toBe(head + 1);
          }

          expect(reached.below > 0 && reached.above > 0, "both classes are reached").toBe(true);
        }).pipe(Effect.provide(subject.log)),
      run,
    );

    // G3. Plant: answer at once always; answer `after` itself.
    it.effect.prop(
      "G3 wait: it answers a revision past after at once when the log is past it, else only once an append lands, and never while the log is still at after",
      { scene: sceneTexture },
      ({ scene }) =>
        Effect.gen(function* () {
          const log = yield* MembershipLog;
          const items = keptItemsFor(scene);
          const kept = keptFor(scene, items);

          const last = kept.at(-1) ?? fail();

          for (const [index, each] of kept.slice(0, -1).entries()) {
            yield* log.append(each, rev(index));
          }

          const head = kept.length - 1;

          for (let after = 0; after < head; after++) {
            const answer = yield* log.wait(rev(after));

            expect(answer > after && answer <= head, `after ${after} of ${head}: ${answer}`).toBe(
              true,
            );
          }

          const waiting = yield* log.wait(rev(head)).pipe(Effect.forkChild);

          for (let turn = 0; turn < 50; turn++) {
            yield* Effect.yieldNow;
          }

          expect(waiting.pollUnsafe(), "no answer while the log is still at after").toBeUndefined();

          yield* log.append(last, rev(head));

          expect(yield* Fiber.join(waiting), "the answer once an append lands").toBe(head + 1);
        }).pipe(Effect.provide(subject.log)),
      half,
    );

    // G4. Plant: keep the `Signed` object itself; give back the kept list itself.
    it.effect.prop(
      "G4 kept stays: changing a kept value's signature bytes or time after append, or the list read gave, changes nothing a later read gives",
      { scene: sceneTexture },
      ({ scene }) =>
        Effect.gen(function* () {
          const log = yield* MembershipLog;
          const items = keptItemsFor(scene);
          const want: Array<string> = [];

          for (const [index, item] of keptFor(scene, items).entries()) {
            const mine = copied(item);
            want.push(wholeOf(mine));
            yield* log.append(mine, rev(index));
            mine.signed.signature[index % 64] = (mine.signed.signature[index % 64] ?? 0) ^ 0xff;
            Reflect.set(mine, "keptAt", mine.keptAt + 1);
          }

          expect(yield* keptWhole(log), "a signature or a time changed after append").toEqual(want);

          const given = yield* log.read(rev(0));

          for (const kept of given) {
            kept.signed.signature[0] = (kept.signed.signature[0] ?? 0) ^ 0xff;
          }

          Reflect.set(given, 0, given.at(-1));
          Reflect.set(given, given.length, given[0]);

          expect(yield* keptWhole(log), "a list read gave, changed").toEqual(want);
        }).pipe(Effect.provide(subject.log)),
      run,
    );

    // G5. Plant: keep the list in a module variable.
    it.effect(
      "G5 scenario: a new build of the subject is an empty log, head 0 and nothing to read",
      () =>
        // scenario: two builds of one subject; no drawn input says what a build starts with.
        Effect.gen(function* () {
          const items = keptItemsFor(fixedSceneFor());
          const first = Context.get(yield* Layer.build(subject.log), MembershipLog);

          for (const [index, item] of items.entries()) {
            yield* first.append(new Kept({ signed: item.signed, keptAt: index }), rev(index));
          }

          expect(
            (yield* first.read(rev(0))).length,
            "the first build keeps what it was given",
          ).toBe(items.length);

          const second = Context.get(yield* Layer.build(subject.log), MembershipLog);

          expect(yield* second.read(rev(0)), "the second build reads nothing").toEqual([]);

          const head = yield* Effect.exit(
            second.append(new Kept({ signed: items[0]?.signed ?? fail(), keptAt: 0 }), rev(1)),
          );
          const failure = failureOf(head);

          expect(
            Predicate.isTagged(failure, "RevisionConflict") && failure.actual,
            "its head is 0",
          ).toBe(0);
        }).pipe(Effect.scoped),
      options.timeout,
    );
  });

const submissionLaws = <E>(subject: Subject<E>, options: SuiteOptions): void => {
  const { run } = lawOptions(options);
  // M1. Plant: answer the revision before the append; append before `take` (a refused step lands).
  it.effect.prop(
    "M1 model: through Membership each value of a history answers what the model says, the log then holds exactly the accepted ones in order, and view is the model's project at their count",
    { scene: sceneTexture },
    ({ scene }) =>
      Effect.gen(function* () {
        const log = yield* MembershipLog;
        const membership = yield* Membership.make;
        const { ctx, items } = submittedFor(scene);

        expect(yield* membership.view, "an empty log has no project").toEqual(Option.none());

        const book = yield* submitAll(membership, emptyBook, items, "the history");

        expect(yield* keptBytes(log), "the log holds the accepted values in order").toEqual(
          bookBytes(book),
        );

        const project = Option.getOrUndefined(yield* membership.view);

        expect(project?.revision, "view's revision is the count kept").toBe(book.head);
        expect(
          project === undefined ? [] : keysHeld(project),
          "view's keys are the model's",
        ).toEqual(book.model === undefined ? [] : keysFor(ctx, book.model));
      }).pipe(Effect.provide(subject.log)),
    run,
  );

  // M2. Plant: append, then roll back the `Held` only.
  it.effect.prop(
    "M2 refusal: after each refused value the head, what read gives, view's project (the very value) and what a subscriber got are as they were",
    { scene: sceneTexture },
    ({ scene }) =>
      Effect.gen(function* () {
        const log = yield* MembershipLog;
        const membership = yield* Membership.make;
        const { items } = submittedFor(scene);
        const subscriber = yield* subscribe(membership.changes);
        let book = emptyBook;
        let refusals = 0;

        for (const [index, item] of items.entries()) {
          const bytesBefore = yield* keptBytes(log);
          const viewBefore = yield* membership.view;
          const exit = yield* Effect.exit(membership.submit(item.signed));
          const [answer, next] = bookStep(book, item);

          expect(answered(exit), `value ${index}`).toBe(expected(answer));

          if (answer._ === "refused") {
            refusals += 1;

            expect(yield* keptBytes(log), `value ${index}: refused, the log is as it was`).toEqual(
              bytesBefore,
            );
            expect(
              Option.getOrUndefined(yield* membership.view),
              `value ${index}: view is the very value`,
            ).toBe(Option.getOrUndefined(viewBefore));
          }

          book = next;
        }

        yield* until(
          "the subscriber reached the head",
          () => subscriber.seen.at(-1)?.revision === book.head,
        );
        yield* Fiber.interrupt(subscriber.fiber);

        expect(
          subscriber.seen.map((project) => project.revision),
          "one project per kept value, none for a refusal",
        ).toEqual(range(1, book.head));
        expect(refusals >= 0, "a history may be all valid").toBe(true);
      }).pipe(Effect.provide(subject.log)),
    run,
  );

  // M3. Plant: drop the index ((r1) and (r5) answer KeyKnown or AlreadyCreated); look only at the newest kept value ((r2)); build the index only from
  // submits, not catch-ups ((r3)); index by key and body only ((r4) answers a revision); keep the first refusal of each value's bytes and answer it again
  // ((r6) answers UnknownKey).
  it.effect.prop(
    "M3 resend: a kept value sent again at once, after later changes or to a new service over the same log, and the created sent again, each answers its first revision and the log does not grow; one signature bit changed is refused; and a value refused first, sent again once a change made it valid, is kept at the next revision",
    { scene: sceneTexture },
    ({ scene }) =>
      Effect.gen(function* () {
        const log = yield* MembershipLog;
        const membership = yield* Membership.make;
        const { ctx, items } = submittedFor(scene);
        let book = emptyBook;

        // (r1): each kept value, sent again at once.
        for (const [index, item] of items.entries()) {
          const [answer, next] = bookStep(book, item);
          const exit = yield* Effect.exit(membership.submit(item.signed));

          expect(answered(exit), `value ${index}`).toBe(expected(answer));
          book = next;

          if (answer._ === "kept") {
            const again = yield* Effect.exit(membership.submit(item.signed));

            expect(answered(again), `(r1) value ${index} again at once`).toBe(
              `revision ${answer.revision}`,
            );
          }
        }

        const kept = [...book.kept.values()].length;
        const keptItems = items.filter((item) => book.kept.has(bytesOf(item.signed)));
        const firstOf = (item: Submitted) => book.kept.get(bytesOf(item.signed)) ?? -1;

        // (r2) and (r5): every kept value, the created first, after the changes that followed it.
        for (const item of keptItems) {
          const again = yield* Effect.exit(membership.submit(item.signed));

          expect(answered(again), `(r2, r5) the value kept at ${firstOf(item)}, later`).toBe(
            `revision ${firstOf(item)}`,
          );
        }

        // (r3): a new service over the same log rebuilds the index from the log.
        const fresh = yield* Membership.make;

        for (const item of keptItems.toReversed()) {
          const again = yield* Effect.exit(fresh.submit(item.signed));

          expect(answered(again), `(r3) the value kept at ${firstOf(item)}, to a new service`).toBe(
            `revision ${firstOf(item)}`,
          );
        }

        // (r4): one bit of one signature byte changed, for a drawn kept value.
        const pick = scene.picks[0] ?? 0;
        const target = keptItems[pick % keptItems.length];

        if (target === undefined || book.model === undefined) {
          return expect.fail("a history keeps its created");
        }

        const bent = flipped(target.signed, pick, pick >> 6);
        const refused = yield* Effect.exit(membership.submit(bent));

        expect(answered(refused), "(r4) a changed signature is refused").toBe(
          `refused ${flippedAnswer(ctx, book.model, bent)}`,
        );
        expect((yield* keptBytes(log)).length, "no resend grows the log").toBe(kept);
        expect(kept, "the created is kept").toBeGreaterThanOrEqual(1);

        // (r6): a value refused first, then the change that makes it valid, then the same bytes again: kept at the next revision, not refused again.
        const { early, enabler } = refusedThenValid(book.model, pick);
        const late: ReadonlyArray<Submitted> = [early, enabler, early].map((move) => ({
          signed: signedMove(ctx, move),
          move,
        }));

        book = yield* submitAll(membership, book, late, "(r6) refused, made valid, sent again");

        expect(
          book.kept.get(bytesOf(late[0]?.signed ?? fail())),
          "(r6) the same bytes are kept at the next revision",
        ).toBe(kept + 2);
        expect((yield* keptBytes(log)).length, "(r6) the enabler and the value are kept").toBe(
          kept + 2,
        );
      }).pipe(Effect.provide(subject.log)),
    run,
  );
};

const changeLaws = <E>(subject: Subject<E>, options: SuiteOptions): void => {
  const { half } = lawOptions(options);
  // M4. Plant: treat `RevisionConflict` as a failure ((c2)); on a conflict append again at the new head without `take` ((c3) lands); skip the resend check
  // after a conflict ((c1) answers KeyKnown).
  it.effect.prop(
    "M4 two services: for pairs sent at once through two services on one log, each answer is what the model gives in the order the log kept them, one value through both lands once, and both views end equal",
    { scene: sceneTexture },
    ({ scene }) =>
      Effect.gen(function* () {
        const inner = yield* MembershipLog;
        const { arm, log } = yield* meetingReads(inner);
        const a = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));
        const b = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));
        const { ctx, items } = submittedFor(scene);
        let book = yield* submitAll(a, emptyBook, items, "the history through A");

        for (const [index, race] of RACES.entries()) {
          const model = book.model;

          if (model === undefined) {
            return expect.fail("a history keeps its created");
          }

          const { prep, first, second } = raceAt(model, race, scene.picks[index] ?? 0);
          const asItem = (move: Move): Submitted => ({ signed: signedMove(ctx, move), move });

          book = yield* submitAll(a, book, prep.map(asItem), `${race}: what makes it possible`);

          const pair = [asItem(first), asItem(second)] as const;

          yield* arm;

          const [one, two] = yield* Effect.all(
            [Effect.exit(a.submit(pair[0].signed)), Effect.exit(b.submit(pair[1].signed))],
            { concurrency: 2 },
          );

          const actual = {
            answers: [answered(one), answered(two)],
            bytes: yield* keptBytes(inner),
          };

          // The two orders the log can keep them in, and what each answers.
          const orders = [
            [0, 1],
            [1, 0],
          ].map((order) => {
            let at = book;
            const answers: Array<string> = ["", ""];

            for (const which of order) {
              const item = pair[which === 0 ? 0 : 1];
              const [answer, next] = bookStep(at, item);
              answers[which] = expected(answer);
              at = next;
            }

            return { answers, bytes: bookBytes(at), book: at };
          });

          const matched = orders.find(
            (order) =>
              JSON.stringify({ answers: order.answers, bytes: order.bytes }) ===
              JSON.stringify(actual),
          );

          expect(
            matched === undefined ? actual : "an order the model gives",
            `${race}: the answers and the log are one order's`,
          ).toBe("an order the model gives");

          book = matched?.book ?? book;
        }

        const viewA = Option.getOrUndefined(yield* a.view);
        const viewB = Option.getOrUndefined(yield* b.view);

        expect(viewA?.revision, "both views are at one revision").toBe(viewB?.revision);
        expect(viewA === undefined ? [] : keysHeld(viewA), "and hold the same keys").toEqual(
          viewB === undefined ? [] : keysHeld(viewB),
        );
      }).pipe(Effect.provide(subject.log)),
    half,
  );

  // M5. Plant: start after the current project ((sk)); `set` once per catch-up, not per change ((w3) skips revisions); no driver `wait` ((w) never arrives).
  it.effect.prop(
    "M5 changes: a subscriber gets the project now, if any, then one project per landed change, revisions rising by exactly 1, including changes another service landed",
    { scene: sceneTexture },
    ({ scene }) =>
      Effect.gen(function* () {
        const inner = yield* MembershipLog;
        const gate = yield* makeGate();
        const a = yield* Membership.make.pipe(
          Effect.provideService(MembershipLog, gatedWait(inner, gate)),
        );
        const b = yield* Membership.make;
        const { ctx, items } = submittedFor(scene);
        const split = 1 + ((scene.picks[0] ?? 0) % items.length);

        // (s0): a subscriber started on an empty log.
        const s0 = yield* subscribe(a.changes);
        let book = yield* submitAll(
          a,
          emptyBook,
          items.slice(0, split),
          "the history's start through A",
        );

        // (sk): a subscriber started after k changes, on a service that holds them.
        const startedAt = book.head;
        const sk = yield* subscribe(a.changes);

        yield* until("the second subscriber got the project now", () => sk.seen.length > 0);
        book = yield* submitAll(a, book, items.slice(split), "the history's rest through A");

        // (w) and (w3): four changes another service lands while this one's waits are held, so one catch-up reads them all.
        yield* gate.close;

        const model = book.model;

        if (model === undefined) {
          return expect.fail("a history keeps its created");
        }

        const others = validGrants(model, 4, scene.picks[1] ?? 0).map((move) => ({
          signed: signedMove(ctx, move),
          move,
        }));

        book = yield* submitAll(b, book, others, "the changes another service lands");
        yield* gate.open;

        const head = book.head;

        for (const [label, subscriber] of [
          ["(s0)", s0],
          ["(sk)", sk],
        ] as const) {
          yield* until(
            `${label} reached the head`,
            () => subscriber.seen.at(-1)?.revision === head,
          );
          yield* Fiber.interrupt(subscriber.fiber);
        }

        expect(
          s0.seen.map((project) => project.revision),
          "(s0): every revision from the first",
        ).toEqual(range(1, head));
        expect(
          sk.seen.map((project) => project.revision),
          "(sk): the project now, then every revision after it",
        ).toEqual(range(startedAt, head));
        expect(keysHeld(s0.seen.at(-1) ?? fail()), "the last project is the model's").toEqual(
          keysFor(ctx, book.model ?? model),
        );
      }).pipe(Effect.provide(subject.log)),
    half,
  );

  // M6. Plant: answer a resend after the clock moved with a new revision (index by the kept text, with its time); append before `take`.
  it.effect(
    "M6 scenario: a new human joins through Membership: invite, accept and grant end with two humans, each with one live sheet, and the accepted change sent again an hour later answers its first revision and the log does not grow",
    () =>
      // scenario: why not generated: the classes run on the pure value in I1 to I6; this shows the path through a service and a log, once per log adapter.
      Effect.gen(function* () {
        const log = yield* MembershipLog;
        const membership = yield* Membership.make;
        const ctx = contextFor(fixedScene(61));
        const submit = (move: AnyMove) => membership.submit(signedAny(ctx, move));

        yield* TestClock.setTime(1_000_000);
        yield* membership.submit(createdSigned(ctx));
        yield* submit(invite(N.D, V.I, H.h2, NEW));
        yield* TestClock.adjust(Duration.minutes(1));

        const accepted = signedAny(ctx, accept(V.L2, V.I, "human", V.S2));
        const first = yield* membership.submit(accepted);

        yield* submit(inviteGrant(N.D, V.L2, V.I));

        const length = (yield* log.read(rev(0))).length;

        yield* TestClock.adjust(Duration.hours(1));

        expect(yield* membership.submit(accepted), "the accept sent again an hour later").toBe(
          first,
        );
        expect((yield* log.read(rev(0))).length, "and the log does not grow").toBe(length);

        const project = Option.getOrUndefined(yield* membership.view) ?? fail();

        expect(
          project.humans.map((human) => human.id),
          "two humans",
        ).toEqual([ctx.human, `${ctx.human}-1`]);

        for (const human of project.humans) {
          expect(
            project.keys.filter(
              (key) =>
                key.human === human.id && key.kind === "recovery" && State.guards.in(key.state),
            ).length,
            `${human.id} has one live sheet`,
          ).toBe(1);
        }
      }).pipe(Effect.provide(subject.log)),
    options.timeout,
  );

  // M7. Plant: run the start-over for an own key.
  it.effect(
    "M7 scenario: an own key joins through Membership: an accept that carries a sheet is SheetCarried and one of another kind WrongKind, each keeping nothing, and once granted the key is in, beside every earlier key, and the human still has one live sheet",
    () =>
      // scenario: as M6.
      Effect.gen(function* () {
        const log = yield* MembershipLog;
        const membership = yield* Membership.make;
        const ctx = contextFor(fixedScene(62));
        const submit = (move: AnyMove) => Effect.exit(membership.submit(signedAny(ctx, move)));

        yield* membership.submit(createdSigned(ctx));
        yield* submit(invite(N.D, V.O, H.h1, own("command")));

        const length = (yield* log.read(rev(0))).length;

        expect(
          answered(yield* submit(accept(V.FRESH, V.O, "command", V.FRESH + 1))),
          "a sheet",
        ).toBe("refused SheetCarried");
        expect(
          answered(yield* submit(accept(V.FRESH, V.O, "computer", undefined))),
          "another kind",
        ).toBe("refused WrongKind");
        expect((yield* log.read(rev(0))).length, "each keeps nothing").toBe(length);

        yield* submit(accept(V.FRESH, V.O, "command", undefined));
        yield* submit(inviteGrant(N.D, V.FRESH, V.O, "command"));

        const project = Option.getOrUndefined(yield* membership.view) ?? fail();

        expect(
          project.keys.map((key) => [key.id, key.kind, key.state._tag]),
          "the device and the sheet still in, and the command key in",
        ).toEqual([
          [ctx.world(N.D).key, "human", "in"],
          [ctx.world(N.S).key, "recovery", "in"],
          [ctx.world(V.FRESH).key, "command", "in"],
        ]);
      }).pipe(Effect.provide(subject.log)),
    options.timeout,
  );

  // M8. Plant: leave the old sheet in.
  it.effect(
    "M8 scenario: the same human starts over through Membership: once the new key is granted, the human's old device and sheet have started over and the new ones are in",
    () =>
      // scenario: as M6. 2123 adds the same law for passkeys.
      Effect.gen(function* () {
        const membership = yield* Membership.make;
        const ctx = contextFor(fixedScene(63));
        const submit = (move: AnyMove) => membership.submit(signedAny(ctx, move));

        yield* membership.submit(createdSigned(ctx));
        yield* submit(invite(N.D, V.J, H.h1, SAME));
        yield* submit(accept(V.FRESH, V.J, "human", V.FRESH + 1));
        yield* submit(inviteGrant(N.D, V.FRESH, V.J));

        const project = Option.getOrUndefined(yield* membership.view) ?? fail();
        const startedOver = State.cases.startedOver.make({
          startedOverBy: ctx.world(N.D).key,
          invite: ctx.world(V.J).key,
        });

        expect(
          project.keys.map((key) => [key.id, key.kind, key.state]),
          "the old two started over, the new two in",
        ).toEqual([
          [ctx.world(N.D).key, "human", startedOver],
          [ctx.world(N.S).key, "recovery", startedOver],
          [ctx.world(V.FRESH).key, "human", State.cases.in.make({})],
          [ctx.world(V.FRESH + 1).key, "recovery", State.cases.in.make({})],
        ]);
      }).pipe(Effect.provide(subject.log)),
    options.timeout,
  );

  // M9. Plant: decide with the clock at catch-up instead of `keptAt` (the new service fails BadRow); read the clock once when the service is made (the late
  // accept is kept).
  it.effect(
    "M9 scenario: time is kept: an accepted change submitted exactly one day after its invite is kept, one a millisecond later is InviteExpired, and a new service over the same log, with the clock two days on, views the same project",
    () =>
      // scenario: as M6; the time comes from TestClock.
      Effect.gen(function* () {
        const membership = yield* Membership.make;
        const ctx = contextFor(fixedScene(64));
        const submit = (move: AnyMove) => Effect.exit(membership.submit(signedAny(ctx, move)));

        yield* membership.submit(createdSigned(ctx));
        yield* TestClock.setTime(5_000_000);
        yield* submit(invite(N.D, V.I, H.h2, NEW));
        yield* submit(invite(N.D, V.J, H.open, NEW));
        yield* TestClock.adjust(Duration.millis(DAY));

        expect(
          answered(yield* submit(accept(V.L2, V.I, "human", V.S2))),
          "exactly one day on",
        ).toBe("revision 4");

        yield* TestClock.adjust(Duration.millis(1));

        expect(
          answered(yield* submit(accept(V.FRESH, V.J, "human", V.FRESH + 1))),
          "a millisecond later",
        ).toBe("refused InviteExpired");

        const seen = Option.getOrUndefined(yield* membership.view) ?? fail();

        yield* TestClock.adjust(Duration.days(2));

        const fresh = yield* Membership.make;
        const viewed = yield* Effect.exit(fresh.view);
        const again = Exit.isSuccess(viewed) ? Option.getOrUndefined(viewed.value) : undefined;

        expect(again?.revision, "a new service, two days on, at the same revision").toBe(
          seen.revision,
        );
        expect(again === undefined ? [] : invitesHeld(again), "with the same invites").toEqual(
          invitesHeld(seen),
        );
        expect(again === undefined ? [] : keysHeld(again), "and the same keys").toEqual(
          keysHeld(seen),
        );
      }).pipe(Effect.provide(subject.log)),
    options.timeout,
  );
};

export const submissionsSuite = <E>(name: string, subject: Subject<E>, options: SuiteOptions) =>
  describeMembership(name, () => submissionLaws(subject, options));

export const changesSuite = <E>(name: string, subject: Subject<E>, options: SuiteOptions) =>
  describeMembership(name, () => changeLaws(subject, options));

/**
 * The laws every membership log passes: G1 to G5 through the port, and M1 to M9 through `Membership` over it.
 *
 * @category suites
 */
export const suite = <E>(name: string, subject: Subject<E>, options: SuiteOptions): void => {
  logSuite(name, subject, options);
  describeMembership(name, () => {
    submissionLaws(subject, options);
    changeLaws(subject, options);
  });
};

/**
 * Replay the history once, then try one fresh write per sender. Only a sender refusal answers false.
 *
 * @category models
 */
export interface AdmissionSubject {
  readonly admits: (
    history: ReadonlyArray<Kept>,
    senders: ReadonlyArray<Sender>,
  ) => Effect.Effect<ReadonlyArray<boolean>>;
}

/**
 * Check the sender admission against the door on live and historical senders.
 *
 * @category suites
 */
export const admissions = (subject: AdmissionSubject, options: SuiteOptions): void => {
  it.effect.prop(
    "A1 admission agrees with sign-in and the project's current agents",
    { scene: sceneTexture, challenge: challenges },
    ({ scene, challenge }) =>
      Effect.gen(function* () {
        const live = liveFixture(scene);
        const base = agentScene(scene, 0);
        const { ctx, s } = base;
        const replacement = fresh(ctx, "new");
        const after = foldW(base, [join(N.D, replacement.id, s.left.name)]);
        const history = after.signed.map((value) => kept(value, after.at));
        let project = after.project;
        const rotated = [N.W, N.H, N.C, N.A];
        const replacements = rotated.map((_, i) => V.FRESH + i);
        for (const [i, n] of rotated.entries()) {
          const key = ctx.world(n).key;
          const next = ctx.world(replacements[i] ?? fail());
          const change = Change.Rotated.make({ project: ctx.project, key, next: next.key });
          const value = new Kept({
            signed: signText(Change.text(change), next),
            keptAt: after.at,
            sentBy: Option.getOrThrow(project.sender(key)),
          });
          history.push(value);
          project = Result.getOrThrow(project.apply(value));
        }
        const senders: Array<Sender> = [];
        const expected: Array<boolean> = [];
        for (const n of [
          ...rotated,
          ...replacements,
          N.Q,
          N.R1,
          N.R2,
          N.R3,
          N.R4,
          N.S,
          N.D,
          N.Z,
          V.W2,
          V.A2,
        ]) {
          const pair = ctx.world(n);
          const previous = Option.orElse(live.project.sender(pair.key), () =>
            project.sender(pair.key),
          );
          const sender = Option.getOrElse(previous, () =>
            Sender.cases.window.make({ key: pair.key, actsFor: ctx.human }),
          );
          const now = SignIn.check(project, validProof(pair, project.id, challenge), challenge);
          senders.push(sender);
          expected.push(Result.isSuccess(now) && Equal.equals(now.success, sender));
        }
        for (const agent of [
          s.here,
          s.left,
          s.keyOut,
          s.otherOut,
          { id: replacement.id, name: s.left.name },
        ]) {
          const sender = Sender.cases.agent.make({ ...agent, actsFor: ctx.human });
          senders.push(sender);
          expected.push(Option.contains(project.agent(sender.actsFor, sender.name), sender));
        }
        expect(yield* subject.admits(history, senders)).toEqual(expected);
      }),
    { arbitrary: { runs: options.runs, seed: SEED, maxShrinks: 8 }, timeout: options.timeout },
  );
};
