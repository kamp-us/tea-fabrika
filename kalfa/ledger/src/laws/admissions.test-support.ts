// The admission laws (R3 to R11, ticket 2085). The laws hand the subject's ledger the test admissions themselves, so every provider runs them unchanged.
import { describe, expect, it } from "@effect/vitest";
import {
  Array as Arr,
  Cause,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Result,
  Schema,
} from "effect";

import {
  ADMIT_STREAMS,
  admissionLists,
  admittedMetadata,
  admittedMoves,
  admittedStep,
  admittedStepTexture,
  admittedTexture,
  admitting,
  blockedStep,
  BREAK_TYPE,
  breakingStep,
  broken,
  BROKEN_WAYS,
  brokenTexture,
  type Call,
  CHARGE_TYPE,
  chargeOf,
  type Given,
  type Good,
  type Holder,
  LOOKS,
  metadataTexture,
  modelAdmit,
  ODD_KEYS,
  TURNING_KEY,
  turningTag,
  blockedByStop,
  oddTag,
  orders,
  ordersTexture,
  QUOTAS,
  type Recorder,
  recorder,
  type Rule,
  RULE_TAGS,
  RuleOne,
  RuleThree,
  RuleTwo,
  scribbler,
  scribbleTexture,
  STEP_STREAM,
  STEP_WAYS,
  type StepSeen,
  STOP_TYPE,
} from "../Admissions.test-support.ts";
import { draw } from "../Draw.test-support.ts";
import type { Entry } from "../Entry.ts";
import * as Errors from "../Errors.ts";
import {
  asId,
  attempt,
  type Log,
  twinHistory,
  twinSizes,
  twinTexture,
  asRevision,
  defectText,
  settingsWithLimit,
  answered,
  type Setting,
  type Service,
  send,
  sendRaw,
  type SentEntry,
  shapes,
  answerKind,
  take,
  unclocked,
  viaRecord,
  viaText,
  Left,
  played,
  scripted,
} from "../Ledger.test-support.ts";
import { Ledger } from "../Ledger.ts";
import type { AnyAdmission } from "../LedgerAdmission.ts";
import * as LedgerMiddleware from "../LedgerMiddleware.ts";
import { type SuiteOptions, ROOMY, PLAIN, REQUESTS, everything } from "./common.test-support.ts";
import type { Drawn } from "./stamp-kit.test-support.ts";

/** A kind of Ledger that takes admissions, as the admission laws reach it. */
export interface AdmissionSubject<E> {
  /** A new, empty ledger with these settings and these admissions, in their order; with no list, the ledger as it is built with none. */
  readonly ledger: <const A extends ReadonlyArray<AnyAdmission> = readonly []>(
    settings: Setting,
    admissions?: A,
  ) => Layer.Layer<Ledger, E, A[number]["Identifier"]>;
}

/** An entry as a law compares it: without the clock's reading. */
type Unclocked = Omit<Entry, "arrivedAt">;

/** What a run of good appends answered, as `answered` writes it, and the log it left on every stream an admission law writes to, oldest first, unclocked. */
interface Admitted {
  readonly answers: ReadonlyArray<string>;
  readonly log: ReadonlyArray<Unclocked>;
}

/** Every entry a ledger holds on the admission laws' streams and on `more`, in the order of the log, without the clock's reading. */
const admittedLog = (ledger: Service, more: ReadonlyArray<string> = []) =>
  Effect.map(everything(ledger, [...new Set([...ADMIT_STREAMS, ...more])]), (entries) =>
    entries.toSorted((one, other) => one.position - other.position).map(unclocked),
  );

/** The good appends, sent in order on the ledger of `layer`: what each answered, and the log after. */
const appendAll = <E>(layer: Layer.Layer<Ledger, E>, moves: ReadonlyArray<Good>) =>
  Effect.gen(function* () {
    const ledger = yield* Ledger;
    const answers: Array<string> = [];

    for (const move of moves) {
      answers.push(
        answered(
          yield* Effect.exit(
            send(ledger, move.stream, move.id, { type: move.type, body: move.body }),
          ),
        ),
      );
    }

    const admitted: Admitted = { answers, log: yield* admittedLog(ledger) };

    return admitted;
  }).pipe(Effect.provide(layer));

/** The model's run of the same appends under the same rules: what each answers, the log, and every call of an admission. */
const modeled = (rules: ReadonlyArray<Rule>, moves: ReadonlyArray<Good>) => {
  const log: Log = [];
  const calls: Array<Call> = [];
  const answers = moves.map((move) => modelAdmit(log, rules, move, calls));

  return { answers, log: log.map(unclocked), calls };
};

/** The kind of the rule whose tag refused, for each refusal of a run. */
const refusalKinds = (
  rules: ReadonlyArray<Rule>,
  answers: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  answers.flatMap((answer) =>
    RULE_TAGS.flatMap((tag, at) =>
      answer.includes(JSON.stringify(tag.key))
        ? [
            Arr.get(rules, at).pipe(
              Option.map((rule) => rule.kind),
              Option.getOrElse(() => "none"),
            ),
          ]
        : [],
    ),
  );

/** A placement as `placed <revision>`, anything else as `answered` writes it: what a ledger with charges answers like one with none, positions apart. */
const unplaced = (answer: string): string => answer.replace(/^(placed \d+) \d+$/u, "$1");

/** The entries of a log that are no charge. */
const uncharged = (log: ReadonlyArray<Unclocked>): ReadonlyArray<Unclocked> =>
  log.filter((each) => !QUOTAS.includes(each.stream));

/** An append a law sends past the types: any value in any part, and options when it has some. */
interface Sent {
  readonly id: string;
  readonly stream: unknown;
  readonly entryId: unknown;
  readonly entry: unknown;
  readonly options?: unknown;
}

/**
 * The calls of (d), (e) and (f), made new on each call since some count their reads: slice 2's history, a resend and a new id with a stale expectedRevision,
 * and every shape, then a good append.
 */
const skippedCalls = (texture: Drawn<typeof twinTexture>): ReadonlyArray<Sent> => {
  const history = twinHistory(texture);

  return [
    ...history.before,
    ...history.cases,
    {
      ...Arr.getUnsafe(history.before, 0),
      id: "(d) a resend with a stale expectedRevision",
      options: { expectedRevision: 0 },
    },
    {
      id: "(e) a new id with a stale expectedRevision",
      stream: REQUESTS,
      entryId: "stale",
      entry: { type: "T", body: {} },
      options: { expectedRevision: 0 },
    },
    ...shapes(texture.shape),
    {
      id: "a good append after the shapes",
      stream: REQUESTS,
      entryId: "after",
      entry: { type: "T", body: { after: true } },
    },
  ];
};

/** Each call sent in order: what each answered. */
const sendAll = (ledger: Service, calls: ReadonlyArray<Sent>) =>
  Effect.forEach(
    calls,
    (call) =>
      Effect.map(
        Effect.exit(
          sendRaw(ledger, {
            stream: call.stream,
            id: call.entryId,
            entry: call.entry,
            options: call.options,
          }),
        ),
        answered,
      ),
    { concurrency: 1 },
  );

/** The admission and reason of the refusal a call failed with, or nothing when it did not fail with an `AdmissionRefused`. */
const admissionRefusal = (
  exit: Exit.Exit<unknown, unknown>,
): readonly [string, string] | undefined => {
  const error = Exit.isFailure(exit)
    ? Option.getOrUndefined(Cause.findErrorOption(exit.cause))
    : undefined;

  return Schema.is(Errors.AdmissionRefused)(error) ? [error.admission, error.reason] : undefined;
};

/** Whether a value thrown or answered is an `Error`, and no refusal: what a call of a closed handle throws. */
const isPlainError = (value: unknown): boolean =>
  value instanceof Error && !Schema.is(Errors.Refusal)(value);

export const admissions = <E>(
  name: string,
  subject: AdmissionSubject<E>,
  options: SuiteOptions,
): void => {
  const run = draw(options.runs, options.timeout);

  /** The subject's ledger under a list of admissions, with their layers. */
  const under = (
    rules: ReadonlyArray<Rule | Given>,
    seen: Recorder,
    bytes: number = ROOMY,
  ): Layer.Layer<Ledger, E> => {
    const made = admitting(rules, seen);

    return subject.ledger(settingsWithLimit(bytes), made.tags).pipe(Layer.provide(made.layer));
  };

  describe(`${name}: the admission laws of a Ledger`, () => {
    // Plant: run every admission and answer the last refusal (a); run the list reversed (a); skip step 11 when the list has one admission (a); hand `admit` an
    // entry without its metadata key when none was sent, as the caller's entry is (a); call `admit` detached from its service (a).
    it.effect.prop(
      "R3 every admission must pass, in order: over (a), each admission a class whose admit is a method that reads this, each append answers what the model answers, kept exactly when every admission lets it in and refused as AdmissionRefused with the first refusing admission's key and reason, no later admission called; each admission saw an incoming entry equal to what was kept, or would have been; and (b) the empty list answers and keeps exactly what the ledger with no list does",
      { texture: admittedTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const moves = admittedMoves(texture);
          const reached = new Set<string>();

          for (const listed of admissionLists(texture)) {
            const seen = recorder();
            const got = yield* appendAll(under(listed.rules, seen), moves);
            const model = modeled(listed.rules, moves);

            expect(got.answers, `${listed.id}: each append answers as the model says`).toEqual(
              model.answers,
            );
            expect(
              seen.calls.map((each) => [each.admission, each.incoming]),
              `${listed.id}: the admissions called, in order, and what each was handed`,
            ).toEqual(model.calls.map((each) => [each.admission, each.incoming]));

            for (const call of seen.calls) {
              const kept = got.log.find(
                (each) => each.stream === call.incoming.stream && each.id === call.incoming.id,
              );

              if (kept !== undefined) {
                const { stream, id, type, body, metadata } = kept;

                expect(
                  call.incoming,
                  `${listed.id}: ${id} was handed what it is kept with`,
                ).toEqual(viaText({ stream, id, type, body, metadata }));
              }
            }

            for (const kind of refusalKinds(listed.rules, got.answers)) {
              reached.add(kind);
            }
          }

          expect([...reached].toSorted(), "every kind of admission refused an append").toEqual([
            "charge",
            "reader",
            "refuse",
          ]);

          // (b): the empty list and no list at all, on the same appends.
          const empty = yield* appendAll(subject.ledger(settingsWithLimit(ROOMY), []), moves);
          const none = yield* appendAll(subject.ledger(settingsWithLimit(ROOMY)), moves);

          expect(
            empty,
            "(b) the empty list answers and keeps what the ledger with no list does",
          ).toEqual(none);
          expect(
            none.answers.every((answer) => answer.startsWith("placed")),
            "(b) with no admission every good append is kept",
          ).toBe(true);
        }),
      run,
    );

    // Plant: keep the admissions' draft, charges and all, on a refusal (a, c); place the entry before the charges (a).
    it.effect.prop(
      "R4 a refusal undoes everything, and a charge commits with its entry: over (a), the log is what the model keeps, each admitted append's charges sit at the positions just before it, and the positions have no gap, so a later append takes the place it would have had had the refused one never run; for (c), two charges in both orders keep the same entries at the same places, each refused append keeps nothing in either order, and only the refusing admission and its reason differ",
      { texture: admittedTexture, order: ordersTexture },
      ({ texture, order }) =>
        Effect.gen(function* () {
          const moves = admittedMoves(texture);
          const charged = { count: 0 };

          for (const listed of admissionLists(texture)) {
            const got = yield* appendAll(under(listed.rules, recorder()), moves);

            expect(got.log, `${listed.id}: the log the model keeps`).toEqual(
              modeled(listed.rules, moves).log,
            );
            expect(
              got.log.map((each) => each.position),
              `${listed.id}: no position was given to a refused append`,
            ).toEqual(got.log.map((_, at) => at + 1));

            const quotas = listed.rules.flatMap((rule) =>
              rule.kind === "charge" ? [rule.quota] : [],
            );

            for (const [at, entry] of got.log.entries()) {
              if (QUOTAS.includes(entry.stream) || quotas.length === 0) {
                continue;
              }

              // The entry's charges: one on each quota of its list, in the list's order, just before it.
              const before = got.log.slice(Math.max(0, at - quotas.length), at);

              expect(
                before.map((each) => [each.stream, each.type, each.body]),
                `${listed.id}: ${entry.id}'s charges sit just before it`,
              ).toEqual(
                quotas.map((quota) => [quota, CHARGE_TYPE, { stream: entry.stream, id: entry.id }]),
              );
              charged.count += 1;
            }
          }

          expect(charged.count > 0, "an entry was kept with its charges").toBe(true);

          // (c): two charges, in both orders, on the same appends.
          const made = orders(order);
          const forward: ReadonlyArray<Rule> = [made.first, made.second];
          const backward: ReadonlyArray<Rule> = [made.second, made.first];
          const one = yield* appendAll(under(forward, recorder()), made.moves);
          const other = yield* appendAll(under(backward, recorder()), made.moves);

          expect(one.log, "(c) first, then second: the log the model keeps").toEqual(
            modeled(forward, made.moves).log,
          );
          expect(other.log, "(c) second, then first: the log the model keeps").toEqual(
            modeled(backward, made.moves).log,
          );
          expect(
            uncharged(other.log),
            "(c) both orders keep the same entries at the same places",
          ).toEqual(uncharged(one.log));
          expect(one.answers.map(unplaced), "(c) the same appends are kept in both orders").toEqual(
            other.answers.map((answer, at) =>
              answer.includes("AdmissionRefused")
                ? unplaced(Arr.getUnsafe(one.answers, at))
                : unplaced(answer),
            ),
          );
          expect(
            one.answers.map((answer) => answer.includes("AdmissionRefused")),
            "(c) an append refused in one order is refused in the other",
          ).toEqual(other.answers.map((answer) => answer.includes("AdmissionRefused")));
          expect(
            one.answers.some((answer) => answer.includes("AdmissionRefused")),
            "(c) an append is refused",
          ).toBe(true);
        }),
      run,
    );

    // Plant: route the admissions' handle's `append` through the admissions (a): the counts grow.
    it.effect.prop(
      "R5 an admission's append runs no admission: over (a), each admission is called once for each append that reaches it, as the model says, and never for a charge, also when another admission of the list would refuse a charge's type",
      { texture: admittedTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const moves = admittedMoves(texture);
          const refusesCharges: Rule = {
            kind: "refuse",
            types: [CHARGE_TYPE],
            reason: "no charge",
          };
          const charge: Rule = {
            kind: "charge",
            quota: Arr.getUnsafe(QUOTAS, 0),
            limit: 1_000,
            reason: "full",
          };

          const lists = [
            ...admissionLists(texture),
            { id: "a charge before a rule that refuses charges", rules: [charge, refusesCharges] },
            { id: "a rule that refuses charges before a charge", rules: [refusesCharges, charge] },
          ];

          for (const listed of lists) {
            const seen = recorder();
            const got = yield* appendAll(under(listed.rules, seen), moves);

            expect(
              seen.calls.map((call) => [call.admission, call.incoming.stream, call.incoming.id]),
              `${listed.id}: each admission was called for the appends the model calls it for`,
            ).toEqual(
              modeled(listed.rules, moves).calls.map((call) => [
                call.admission,
                call.incoming.stream,
                call.incoming.id,
              ]),
            );
            expect(
              seen.calls.filter(
                (call) =>
                  call.incoming.type === CHARGE_TYPE || QUOTAS.includes(call.incoming.stream),
              ),
              `${listed.id}: no admission was asked about a charge`,
            ).toEqual([]);

            if (listed.rules.includes(refusesCharges)) {
              expect(
                got.answers.every((answer) => answer.startsWith("placed")),
                `${listed.id}: every append is kept, with its charge`,
              ).toBe(true);
            }
          }
        }),
      run,
    );

    // Plant: run step 11 before `decide` (d), a resend is asked about; run it before the expected revision (e), a stale new id is asked about.
    it.effect.prop(
      "R6 the id and the checks come first: for (d), (e) and (f), a ledger with two admissions answers what the ledger with no list answers (the first Placed, IdReused, RevisionConflict, BadEntry naming its part, TooBig with its counts), positions apart, keeps the same entries, and asks its admissions only about the new entries that pass every check, each charged once; a ledger with one pass answers and keeps exactly what the one with no list does",
      { texture: twinTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const charge: Rule = {
            kind: "charge",
            quota: Arr.getUnsafe(QUOTAS, 0),
            limit: 1_000_000,
            reason: "full",
          };
          const pass: Rule = { kind: "pass" };

          const runOn = <X>(layer: Layer.Layer<Ledger, X>, calls: () => ReadonlyArray<Sent>) =>
            Effect.gen(function* () {
              const ledger = yield* Ledger;
              const made = calls();
              const answers = yield* sendAll(ledger, made);
              const streams = made.flatMap((call) =>
                Predicate.isString(call.stream) ? [call.stream] : [],
              );

              return { answers, log: yield* admittedLog(ledger, streams) };
            }).pipe(Effect.provide(layer));

          const sizes = twinSizes(texture);

          // The sizes run under a small limit that a charge may not fit, so their list is two passes; the charge is (d), (e) and (f)'s.
          const runs: ReadonlyArray<{
            readonly id: string;
            readonly calls: () => ReadonlyArray<Sent>;
            readonly bytes: number;
            readonly rules: ReadonlyArray<Rule>;
          }> = [
            {
              id: "(d), (e) and (f)",
              calls: () => skippedCalls(texture),
              bytes: ROOMY,
              rules: [charge, pass],
            },
            {
              id: "(f) the sizes",
              calls: () => sizes.map((each) => each.op),
              bytes: Arr.getUnsafe(sizes, 0).limit,
              rules: [pass, pass],
            },
          ];

          for (const { id, calls, bytes, rules } of runs) {
            const none = yield* runOn(subject.ledger(settingsWithLimit(bytes)), calls);
            const passing = recorder();
            const passed = yield* runOn(under([pass], passing, bytes), calls);
            const seen = recorder();
            const listed = yield* runOn(under(rules, seen, bytes), calls);

            expect(passed, `${id}: one pass answers and keeps what no list does`).toEqual(none);
            expect(
              listed.answers.map(unplaced),
              `${id}: two admissions answer what no list does, positions apart`,
            ).toEqual(none.answers.map(unplaced));

            const unplacedLog = (log: ReadonlyArray<Unclocked>) =>
              uncharged(log).map((each) => {
                const { position: _, ...rest } = each;

                return rest;
              });

            expect(unplacedLog(listed.log), `${id}: and keep the same entries`).toEqual(
              unplacedLog(none.log),
            );

            // The new entries that pass every check: what the ledger with no list kept.
            const fresh = none.log.map((each) => each.id);

            const asked = (made: ReadonlyArray<Call>, admission: string) =>
              made.filter((call) => call.admission === admission).map((call) => call.incoming.id);

            expect(fresh.length > 0, `${id}: some appends are new`).toBe(true);
            expect(
              asked(passing.calls, RuleOne.key),
              `${id}: the pass alone was asked about each new entry, and nothing else`,
            ).toEqual(fresh);
            expect(
              asked(seen.calls, RuleOne.key),
              `${id}: the first of two was asked about each new entry, and nothing else`,
            ).toEqual(fresh);
            expect(asked(seen.calls, RuleTwo.key), `${id}: and so was the second`).toEqual(fresh);
            expect(
              listed.log
                .filter((each) => each.stream === Arr.getUnsafe(QUOTAS, 0))
                .map((each) => chargeOf(each.body).id),
              `${id}: each new entry was charged once`,
            ).toEqual(rules.includes(charge) ? fresh : []);
          }
        }),
      run,
    );

    // Plant: skip step 11 when `metadata.identity._tag` is "direct" (g); hand `admit` metadata `{}` (g).
    it.effect.prop(
      "R7 every admission runs on every entry, and reads its slots as kept: for (g), every class of metadata is asked about once, the direct-shaped identity included, each incoming entry's metadata is what the entry is kept with, and through wrap(Left) the left slot is the stamp's and never the forgery",
      { texture: metadataTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const classes = admittedMetadata(texture);
          const seen = recorder();

          const kept = yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            for (const [at, each] of classes.entries()) {
              const entry =
                each.value === undefined
                  ? { type: "T", body: { at } }
                  : { type: "T", body: { at }, metadata: each.value };

              yield* send(ledger, REQUESTS, `g${at}`, entry);
            }

            return yield* take(ledger, REQUESTS, asRevision(0));
          }).pipe(Effect.provide(under([{ kind: "pass" }, { kind: "pass" }], seen)));

          expect(kept.length, "every class is kept").toBe(classes.length);

          for (const admission of [RuleOne.key, RuleTwo.key]) {
            const calls = seen.calls.filter((call) => call.admission === admission);

            expect(calls.length, `${admission} was asked about every class once`).toBe(
              classes.length,
            );

            for (const [at, each] of classes.entries()) {
              const metadata = Arr.getUnsafe(calls, at).incoming.metadata;

              expect(
                metadata,
                `${admission}, ${each.id}: the metadata the entry is kept with`,
              ).toEqual(Arr.getUnsafe(kept, at).metadata);
              expect(metadata, `${admission}, ${each.id}: and the metadata sent`).toEqual(
                viaRecord(each.value ?? {}),
              );
            }
          }

          // Through a stamp: the writer forges `left`, and the admission reads the stamp's.
          const stamped = recorder();
          const made = admitting([{ kind: "pass" }], stamped);

          const read = yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            yield* send(ledger, REQUESTS, "forged", {
              type: "T",
              body: {},
              metadata: { left: texture.forged, other: texture.word },
            });

            return yield* take(ledger, REQUESTS, asRevision(0));
          }).pipe(
            Effect.provide(
              LedgerMiddleware.wrap(Left).pipe(
                Layer.provide(
                  Layer.merge(
                    subject
                      .ledger(settingsWithLimit(ROOMY), made.tags)
                      .pipe(Layer.provide(made.layer)),
                    scripted(Left, { kind: "json", value: texture.stamp }, played()),
                  ),
                ),
              ),
            ),
          );

          const handed = Arr.getUnsafe(stamped.calls, 0).incoming.metadata;

          expect(
            handed,
            "through wrap(Left): the stamp's left, and the writer's other slot",
          ).toEqual(viaRecord({ left: texture.stamp, other: texture.word }));
          expect(handed, "and what the entry is kept with").toEqual(
            Arr.getUnsafe(read, 0).metadata,
          );
        }),
      run,
    );

    // Plant: answer the refusal as `tx.append`'s `Result` (h); keep the draft when the step caught the refusal and returned (h); run a step's admissions on the
    // state from before the step (h), the reader misses the blocker.
    it.effect.prop(
      "R8 inside a step: for (h), an admission's refusal fails the transaction with that AdmissionRefused and keeps nothing, the step's earlier appends and every charge, also when the step caught it and returned; the refused tx.append throws it, every handle call after it throws an Error, and no tx.append answers it as a Result; an admitted step keeps each append with its charge just before it; a step that throws after its appends keeps neither; and a reader inside a step sees the step's earlier appends",
      { texture: admittedStepTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const reason = `stop ${texture.word}`;
          const charge: Rule = {
            kind: "charge",
            quota: Arr.getUnsafe(QUOTAS, 0),
            limit: 1_000,
            reason: "full",
          };
          const rules: ReadonlyArray<Rule> = [
            charge,
            { kind: "refuse", types: [STOP_TYPE], reason },
            { kind: "pass" },
          ];
          const refused = texture.stopAt >= 1 && texture.stopAt <= texture.appends;

          for (const way of STEP_WAYS) {
            const seen = recorder();
            const step: StepSeen = { appends: [], after: [] };

            const ran = yield* Effect.gen(function* () {
              const ledger = yield* Ledger;

              for (let at = 1; at <= texture.held; at += 1) {
                yield* send(ledger, STEP_STREAM, `h${at}`, { type: "T", body: { at } });
              }

              const before = yield* admittedLog(ledger);
              const exit = yield* Effect.exit(ledger.transaction(admittedStep(way, texture, step)));

              return { before, exit, after: yield* admittedLog(ledger) };
            }).pipe(Effect.provide(under(rules, seen)));

            const label = `${way}, ${texture.appends} appends, refused at ${texture.stopAt}`;

            for (const each of step.appends) {
              expect(
                Result.isResult(each.value) &&
                  Result.isFailure(each.value) &&
                  Predicate.isTagged(each.value.failure, "AdmissionRefused"),
                `${label}: no tx.append answers AdmissionRefused as a Result`,
              ).toBe(false);
            }

            if (way === "throws after its appends" && !refused) {
              expect(
                answerKind(ran.exit),
                `${label}: the step threw, so the transaction dies`,
              ).toBe("defect");
              expect(
                ran.after,
                `${label}: and keeps neither the appends nor their charges`,
              ).toEqual(ran.before);
              continue;
            }

            if (!refused) {
              expect(
                Exit.isSuccess(ran.exit) ? ran.exit.value : "failed",
                `${label}: the step's answer`,
              ).toBe(texture.appends);

              const kept = ran.after.slice(ran.before.length);

              expect(
                kept.map((each) => [each.stream, each.type]),
                `${label}: each append kept with its charge just before it`,
              ).toEqual(
                Arr.range(1, texture.appends).flatMap(() => [
                  [Arr.getUnsafe(QUOTAS, 0), CHARGE_TYPE],
                  [STEP_STREAM, "T"],
                ]),
              );

              // What the pass after the charge saw of each append: the step's earlier appends, and the charge before it.
              const views = seen.calls
                .filter((call) => call.admission === RuleThree.key)
                .slice(texture.held)
                .map((call) => call.view);

              expect(
                views.map((view) => [view.own.revision, Arr.getUnsafe(view.quotas, 0)]),
                `${label}: each admission saw the step's earlier appends`,
              ).toEqual(
                Arr.range(1, texture.appends).map((at) => [
                  texture.held + at - 1,
                  texture.held + at,
                ]),
              );
              continue;
            }

            expect(
              admissionRefusal(ran.exit),
              `${label}: the transaction fails with the refusal`,
            ).toEqual([RuleTwo.key, reason]);
            expect(ran.after, `${label}: and keeps nothing`).toEqual(ran.before);

            if (way !== "lets the refusal through" && way !== "throws after its appends") {
              const thrown = Arr.getUnsafe(step.appends, texture.stopAt - 1);

              expect(
                thrown.threw && Predicate.isTagged(thrown.value, "AdmissionRefused"),
                `${label}: the refused tx.append throws the refusal`,
              ).toBe(true);
              expect(
                [...step.appends.slice(texture.stopAt), ...step.after].map(
                  (each) => each.threw && isPlainError(each.value),
                ),
                `${label}: every handle call after it throws an Error`,
              ).toEqual([...step.appends.slice(texture.stopAt), ...step.after].map(() => true));
            }

            if (way === "catches it and calls the handle again") {
              expect(
                step.after.length,
                `${label}: the step called read, get, head and append again`,
              ).toBe(4);
            }
          }

          // A reader inside a step: the blocker the step appended stops its next append.
          for (const caught of [false, true]) {
            const step: StepSeen = { appends: [], after: [] };

            const ran = yield* Effect.gen(function* () {
              const ledger = yield* Ledger;
              const exit = yield* Effect.exit(ledger.transaction(blockedStep(caught, step)));

              return { exit, after: yield* admittedLog(ledger) };
            }).pipe(
              Effect.provide(
                under(
                  [{ kind: "reader", look: Arr.getUnsafe(LOOKS, texture.look), reason }],
                  recorder(),
                ),
              ),
            );

            expect(
              admissionRefusal(ran.exit),
              `a reader inside a step${caught ? ", the step catching" : ""}: refused by what the step appended`,
            ).toEqual([RuleOne.key, reason]);
            expect(ran.after, "and nothing is kept").toEqual([]);
          }
        }),
      run,
    );

    // Plant: put the entry in the draft before step 11 (a), `get` of its own id is some; give each admission a handle over the state before any charge (a); give
    // every admission one handle (a).
    it.effect.prop(
      "R9 the admission's handle: over (a), what each admission's read, get and head showed is what the model's handle shows, the log without the entry it admits and with the earlier admissions' charges of this append; each call gets its own handle, and a call of a handle after its admit returned throws an Error naming the call",
      { texture: admittedTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const moves = admittedMoves(texture);

          for (const listed of admissionLists(texture)) {
            const seen = recorder();

            yield* appendAll(under(listed.rules, seen), moves);

            expect(
              seen.calls.map((call) => call.view),
              `${listed.id}: what each admission's handle showed`,
            ).toEqual(modeled(listed.rules, moves).calls.map((call) => call.view));
            expect(
              seen.calls.filter((call) => call.view.held),
              `${listed.id}: no admission found the entry it admits`,
            ).toEqual([]);
            expect(
              new Set(seen.handles.map((each) => each.tx)).size,
              `${listed.id}: each call got its own handle`,
            ).toBe(seen.handles.length);

            for (const each of seen.handles.slice(0, 3)) {
              const late = [
                ["read", attempt(() => each.tx.read(REQUESTS, asRevision(0)))],
                ["get", attempt(() => each.tx.get(REQUESTS, asId("o0")))],
                ["head", attempt(() => each.tx.head(REQUESTS))],
                ["append", attempt(() => each.tx.append(REQUESTS, asId("late"), PLAIN))],
              ] as const;

              for (const [call, outcome] of late) {
                expect(
                  outcome.threw && isPlainError(outcome.value),
                  `${listed.id}: a late ${call} throws an Error`,
                ).toBe(true);
                expect(
                  outcome.value instanceof Error ? outcome.value.message : "",
                  `${listed.id}: naming the call`,
                ).toContain(call);
              }
            }
          }
        }),
      run,
    );

    // Plant: catch a throw and treat it as a pass (i); treat any truthy answer as a pass (i); drop the stream guard (i), the entry is kept after the admission's own;
    // drop the duplicate check (j); drop the check that a key is text (j); read a key again after its check (j, the turning key); leave the plain append's admissions outside `gate.during` (i), the inner append is kept and lost; let the gate say only that
    // the ledger was called, not by which admission (i, the catching call); read a failure's reason twice, outside a try (i, the turning
    // reason: it must refuse with its first reading).
    it.effect.prop(
      "R10 a broken admission fails loudly and keeps nothing: each way of (i) dies with a defect that names the admission's key, on a plain append and on a step's second tx.append (the transaction dies too, also when the step catches), and keeps nothing, an admission that calls the ledger and catches the throw included, while one whose reason turns from text into a number after its first read is refused with that first reading and keeps nothing; the charge before it included; a thrown refusal dies too; and (j) a list holding one tag twice, or a tag whose key is no text, dies when the layer is built, naming the key or showing what it got",
      { texture: brokenTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const charge: Rule = {
            kind: "charge",
            quota: Arr.getUnsafe(QUOTAS, 0),
            limit: 1_000,
            reason: "full",
          };

          for (const way of BROKEN_WAYS) {
            for (const where of [
              "a plain append",
              "a step's second tx.append",
              "a step's second tx.append, caught",
            ] as const) {
              const holder: Holder = { ledger: undefined };
              const admission: Given = {
                kind: "given",
                admission: broken(way, holder, texture.word),
              };

              const ran = yield* Effect.gen(function* () {
                const ledger = yield* Ledger;

                holder.ledger = ledger;

                if (where === "a plain append") {
                  yield* send(ledger, STEP_STREAM, "g1", {
                    type: "T",
                    body: { leaf: texture.leaf },
                  });
                }

                const before = yield* admittedLog(ledger);

                const call: Effect.Effect<unknown, Errors.Refusal | Errors.Failure> =
                  where === "a plain append"
                    ? send(ledger, STEP_STREAM, "b1", {
                        type: BREAK_TYPE,
                        body: { leaf: texture.leaf },
                      })
                    : ledger.transaction(breakingStep(where.endsWith("caught"), texture.leaf));

                const exit = yield* Effect.exit(call);

                return { before, exit, after: yield* admittedLog(ledger) };
              }).pipe(Effect.provide(under([charge, admission], recorder())));

              if (
                way === "answers a failure whose reason is text when read once and a number after"
              ) {
                // The reason is read once: the text it gave then is the refusal's reason, and nothing turns after.
                expect(
                  admissionRefusal(ran.exit),
                  `${way}, on ${where}: refused with the reason as first read`,
                ).toEqual([RuleTwo.key, texture.word]);
              } else {
                expect(answerKind(ran.exit), `${way}, on ${where}: the call dies`).toBe("defect");
                expect(
                  defectText(ran.exit),
                  `${way}, on ${where}: the defect names the admission`,
                ).toContain(RuleTwo.key);
              }

              expect(ran.after, `${way}, on ${where}: and nothing is kept`).toEqual(ran.before);
            }
          }

          // (j) one tag twice.
          const made = admitting([{ kind: "pass" }], recorder());
          const exit = yield* Effect.exit(
            Effect.scoped(
              Effect.suspend(() =>
                Layer.build(
                  subject
                    .ledger(settingsWithLimit(ROOMY), [RuleOne, RuleOne])
                    .pipe(Layer.provide(made.layer)),
                ),
              ),
            ),
          );

          expect(answerKind(exit), "(j) a list holding one tag twice: the build dies").toBe(
            "defect",
          );
          expect(defectText(exit), "(j) naming the key").toContain(RuleOne.key);

          // (j) a tag whose key is no text.
          for (const odd of ODD_KEYS) {
            const tag = oddTag(odd.key);
            const exitOdd = yield* Effect.exit(
              Effect.scoped(
                Effect.suspend(() =>
                  Layer.build(
                    subject
                      .ledger(settingsWithLimit(ROOMY), [tag])
                      .pipe(
                        Layer.provide(Layer.succeed(tag, tag.of({ admit: () => Result.void }))),
                      ),
                  ),
                ),
              ),
            );

            expect(answerKind(exitOdd), `(j) a key that is ${odd.id}: the build dies`).toBe(
              "defect",
            );
            expect(
              defectText(exitOdd),
              `(j) a key that is ${odd.id}: naming it as no text`,
            ).toMatch(/key/u);
            expect(
              defectText(exitOdd),
              `(j) a key that is ${odd.id}: showing what it got`,
            ).toContain(odd.shown);
          }

          // (j) a key that is a BigInt on one of its first reads and text on the others: the build dies, or the admission is named by the text it gave, and a
          // step that catches its refusal keeps nothing.
          for (const turnAt of [1, 2, 3, 4, 5, 6]) {
            const tag = turningTag(turnAt);
            const refusing = tag.of({
              admit: (entry) => (entry.type === STOP_TYPE ? Result.fail("no") : Result.void),
            });

            const ran = yield* Effect.exit(
              Effect.gen(function* () {
                const ledger = yield* Ledger;
                const plain = yield* Effect.exit(
                  send(ledger, STEP_STREAM, "a", { type: STOP_TYPE, body: {} }),
                );
                const stepped = yield* Effect.exit(ledger.transaction(blockedByStop()));

                return { plain, stepped, log: yield* admittedLog(ledger) };
              }).pipe(
                Effect.provide(
                  subject
                    .ledger(settingsWithLimit(ROOMY), [tag])
                    .pipe(Layer.provide(Layer.succeed(tag, refusing))),
                ),
              ),
            );

            const label = `(j) a key that is a BigInt on read ${turnAt}`;

            if (Exit.isFailure(ran)) {
              expect(answerKind(ran), `${label}: the build dies`).toBe("defect");
              continue;
            }

            expect(
              admissionRefusal(ran.value.plain),
              `${label}: a plain append is refused, naming the key as the text it read`,
            ).toEqual([TURNING_KEY, "no"]);
            expect(
              admissionRefusal(ran.value.stepped),
              `${label}: a step that catches the refusal fails with it`,
            ).toEqual([TURNING_KEY, "no"]);
            expect(ran.value.log, `${label}: and nothing is kept`).toEqual([]);
          }
        }),
      {
        ...run,
        arbitrary: {
          ...run.arbitrary,
          runs: Math.max(1, Math.round((run.arbitrary.runs * 2) / 3)),
        },
      },
    );

    // Plant: hand every admission one parsed incoming entry (k); keep the entry from the incoming entry (k).
    it.effect.prop(
      "R11 an admission cannot change what is kept or what the next one sees: for (k), whatever the scribbler did to its incoming entry, the next admission is handed the entry as sent, and the entry is kept as sent",
      { texture: scribbleTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const sent: ReadonlyArray<SentEntry> = [
            { type: "T", body: texture.body, metadata: texture.metadata },
            {
              type: "T",
              body: { list: [1, { deep: [texture.leaf] }], more: { k: "v" } },
              metadata: { slot: { deep: [texture.leaf] }, other: [1, 2] },
            },
            { type: "T", body: [[texture.leaf], { k: [texture.leaf] }], metadata: { slot: [[1]] } },
          ];

          const seen = recorder();

          const kept = yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            for (const [at, entry] of sent.entries()) {
              yield* send(ledger, REQUESTS, `k${at}`, entry);
            }

            return yield* take(ledger, REQUESTS, asRevision(0));
          }).pipe(
            Effect.provide(
              under([{ kind: "given", admission: scribbler }, { kind: "pass" }], seen),
            ),
          );

          expect(
            seen.calls.map((call) => call.admission),
            "the admission after the scribbler was asked about every entry",
          ).toEqual(sent.map(() => RuleTwo.key));

          for (const [at, entry] of sent.entries()) {
            const expected = {
              stream: REQUESTS,
              id: `k${at}`,
              type: entry.type,
              body: viaText(entry.body),
              metadata: viaRecord(entry.metadata ?? {}),
            };

            expect(
              Arr.getUnsafe(seen.calls, at).incoming,
              `k${at}: the next admission is handed the entry as sent`,
            ).toEqual(expected);

            const { position: _, revision: __, arrivedAt: ___, ...rest } = Arr.getUnsafe(kept, at);

            expect(rest, `k${at}: and it is kept as sent`).toEqual(expected);
          }
        }),
      run,
    );
  });
};
