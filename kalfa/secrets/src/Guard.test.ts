// The laws of a fetch behind the app's Permissions guard (ticket 2108, G2 to G4 and W1): a real Permissions proof opens a fetch, a refused
// check asks no store and Secrets records nothing, a real proof for another secret dies before any store is asked, and the app's
// check, record, provide writes its decision before Secrets' fact. Everything runs in memory, so it runs on every pull request.
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Option, Predicate, Redacted } from "effect";

import {
  classes,
  type Declared,
  DOORS,
  type Held,
  factsOf,
  guardDrawn,
  type Line,
  recordedFetch,
  SPY,
  world,
} from "./Guard.test-support.ts";
import { SEED } from "./Secrets.test-support.ts";

const check = { arbitrary: { runs: 100, seed: SEED } };

/** The first typed failure of an exit, or nothing. */
const failure = <A, E>(exit: Exit.Exit<A, E>): Option.Option<E> =>
  Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();

/** Whether an exit is a defect and no failure, and the text it shows. */
const defect = <A, E>(exit: Exit.Exit<A, E>): { readonly died: boolean; readonly text: string } =>
  Exit.isFailure(exit)
    ? {
        died: Cause.hasDies(exit.cause) && !Cause.hasFails(exit.cause),
        text: Cause.pretty(exit.cause),
      }
    : { died: false, text: "" };

/** The part of a fact the laws compare. */
const fact = (each: ReturnType<typeof factsOf>[number]) => ({
  tag: each._tag,
  name: each.name,
  store: each.store,
  version: each.version,
});

/** The fact one fetch of `secret` from the spy store writes. */
const fetched = (secret: Declared) => ({
  tag: "Fetched",
  name: secret.name,
  store: SPY,
  version: "1",
});

/** The app's decision for `subject` fetching `object`. */
const decision = (subject: string, object: string, result: "allowed" | "refused"): Line => ({
  _tag: "decision",
  subject,
  permission: "fetch",
  object,
  result,
});

const DOOR_IDS = ["guard", "check, then provide"] as const;

// G2. Plant: in `kalfa/permissions/src/Proof.ts` mint the proof with `target` in place of `object` (the fetch dies, "the proof is for
// undefined"); in `use.ts` record the fact twice (two facts); in `Permission.ts` make `guard` run the step with its slot left empty (the
// fetch cannot find its proof).
it.effect.prop(
  "G2 allowed: through the guard or a check then provide, a fetch by a subject who holds reader gives the store's value, hidden and labeled with the name, asks the store once and Secrets writes exactly one Fetched",
  { drawn: guardDrawn },
  ({ drawn }) =>
    Effect.gen(function* () {
      const made = classes(drawn);
      const { target } = made.allowed;

      for (const door of DOOR_IDS) {
        const log: Array<Line> = [];
        const { layer, asked } = world(log, made.declared, made.allowed.relationships);

        const value = yield* DOORS[door](target, made.asker, target.object).pipe(
          Effect.provide(layer),
        );

        expect(Redacted.isRedacted(value), `${door}: hidden`).toBe(true);
        expect(Redacted.value(value), `${door}: the store's value`).toBe(`value-of-${target.name}`);
        expect(value.label, `${door}: labeled with the name`).toBe(target.name);
        expect(asked, `${door}: the store is asked once, for this secret's item`).toEqual([
          target.name,
        ]);
        expect(factsOf(log).map(fact), `${door}: exactly one Fetched`).toEqual([fetched(target)]);
      }
    }),
  check,
);

// G3. Plant: in `kalfa/permissions/src/internal/walk.ts` skip the object match ((c) fetches); skip the subject match ((d) fetches); take any
// relation of the type ((e) fetches); in `Permission.ts` make `guard` run the step whatever the check answers (the store is asked).
it.effect.prop(
  "G3 refused: through the guard or a check then provide, a fetch by a subject who holds nothing, reader on another secret only, lister only, or whose secret only another person reads fails Denied with the subject, fetch and this secret's object, asks no store and Secrets writes no fact",
  { drawn: guardDrawn },
  ({ drawn }) =>
    Effect.gen(function* () {
      const made = classes(drawn);
      const { target } = made.allowed;

      expect(
        made.refused.map((each) => each.id.split(":")[0]),
        "the generator reaches the plan's four refused classes",
      ).toEqual(["b", "c", "d", "e"]);

      for (const each of made.refused) {
        for (const door of DOOR_IDS) {
          const log: Array<Line> = [];
          const { layer, asked } = world(log, made.declared, each.relationships);

          const exit = yield* DOORS[door](target, made.asker, target.object).pipe(
            Effect.provide(layer),
            Effect.exit,
          );

          expect(
            Option.map(failure(exit), (error) =>
              Predicate.isTagged(error, "Denied")
                ? {
                    tag: error._tag,
                    subject: error.subject,
                    permission: error.permission,
                    object: error.object,
                  }
                : error._tag,
            ),
            `${each.id}, ${door}: denied`,
          ).toEqual(
            Option.some({
              tag: "Denied",
              subject: made.asker,
              permission: "fetch",
              object: target.object,
            }),
          );
          expect(asked, `${each.id}, ${door}: no store is asked`).toEqual([]);
          expect(log, `${each.id}, ${door}: Secrets writes nothing`).toEqual([]);
        }
      }
    }),
  check,
);

// G4. Plant: in `use.ts` drop `prove` ((f) fetches the other value); compare with `startsWith` (one direction of (g) fetches); compare only
// after the read (the store is asked); fail with a typed error in place of `Effect.die` (the defect check is red).
it.effect.prop(
  "G4 another secret's proof: through the guard or a check then provide, a real proof for another declared secret, the subject holding reader there, makes the fetch die with a defect naming both objects, asks no store and writes no fact, for a name only like this one too",
  { drawn: guardDrawn },
  ({ drawn }) =>
    Effect.gen(function* () {
      const made = classes(drawn);

      expect(
        made.elsewhere.some((each) => each.held.object.startsWith(each.target.object)) &&
          made.elsewhere.some((each) => each.target.object.startsWith(each.held.object)),
        "the generator reaches a near name both ways",
      ).toBe(true);

      for (const each of made.elsewhere) {
        for (const door of DOOR_IDS) {
          const log: Array<Line> = [];
          const { layer, asked } = world(log, made.declared, each.relationships);

          const exit = yield* DOORS[door](each.target, made.asker, each.held.object).pipe(
            Effect.provide(layer),
            Effect.exit,
          );
          const died = defect(exit);

          expect(died.died, `${each.id}, ${door}: the fetch dies`).toBe(true);
          expect(died.text, `${each.id}, ${door}: naming the secret's object`).toContain(
            each.target.object,
          );
          expect(died.text, `${each.id}, ${door}: and the proof's`).toContain(each.held.object);
          expect(asked, `${each.id}, ${door}: no store is asked`).toEqual([]);
          expect(log, `${each.id}, ${door}: Secrets writes nothing`).toEqual([]);
        }
      }
    }),
  check,
);

// W1. Plant: in the support, record the allowed decision after `provide` (the order for (a) is red); in `use.ts` record a `Fetched` first
// thing in `fetch`, before its checks (an extra fact for (a)); in `kalfa/permissions/src/Errors.ts` make `Denied`'s `object` optional and
// leave it off (the refused line has no object).
it.effect.prop(
  "W1 record wide: with check, record, provide, the shared log reads the allowed decision then Fetched for a reader, the refused decision alone with no store asked for (b) to (e), and the allowed decision for the other object alone, then a defect, for a proof of another secret",
  { drawn: guardDrawn },
  ({ drawn }) =>
    Effect.gen(function* () {
      const made = classes(drawn);
      const { target } = made.allowed;

      const run = (
        relationships: ReadonlyArray<Held>,
        secret: Declared,
        object: `secret:${string}`,
      ) =>
        Effect.gen(function* () {
          const log: Array<Line> = [];
          const { layer, asked } = world(log, made.declared, relationships);

          const exit = yield* secret.pipe(
            recordedFetch(log, made.asker, object),
            Effect.provide(layer),
            Effect.exit,
          );

          return { exit, log, asked };
        });

      const allowed = yield* run(made.allowed.relationships, target, target.object);

      expect(Exit.isSuccess(allowed.exit), "a reader fetches").toBe(true);
      expect(
        allowed.log.map((line) => (line._tag === "fact" ? fact(line.fact) : line)),
        "the decision, then the fact",
      ).toEqual([decision(made.asker, target.object, "allowed"), fetched(target)]);

      for (const each of made.refused) {
        const refused = yield* run(each.relationships, target, target.object);

        expect(
          Option.map(failure(refused.exit), (error) => error._tag),
          `${each.id}: denied`,
        ).toEqual(Option.some("Denied"));
        expect(refused.log, `${each.id}: the refused decision alone`).toEqual([
          decision(made.asker, target.object, "refused"),
        ]);
        expect(refused.asked, `${each.id}: no store is asked`).toEqual([]);
      }

      for (const each of made.elsewhere) {
        const elsewhere = yield* run(each.relationships, each.target, each.held.object);

        expect(defect(elsewhere.exit).died, `${each.id}: the fetch dies`).toBe(true);
        expect(
          elsewhere.log,
          `${each.id}: the allowed decision for the other object, and no fact`,
        ).toEqual([decision(made.asker, each.held.object, "allowed")]);
        expect(elsewhere.asked, `${each.id}: no store is asked`).toEqual([]);
      }
    }),
  check,
);
