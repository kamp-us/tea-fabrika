// The law of signs that run at once (K9): many first signs of a version, started together, read the kept public keys once, keep the version once and
// record one `Rotated` for it, one name at a time, and a racer that fails or is interrupted inside its first sign leaves the next racer to do it. The
// slots and the store here yield between their steps, so the racers interleave; one sign at a time is K2's, in `Sign.test.ts`.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Redacted,
  Schema,
} from "effect";

import * as Errors from "./Errors.ts";
import { memoryRoute, nameAt, settings } from "./Fetch.test-support.ts";
import * as Name from "./Name.ts";
import * as PublicKeys from "./PublicKeys.ts";
import * as Recorder from "./Recorder.ts";
import { between, nameTexture, pick, SEED } from "./Secrets.test-support.ts";
import * as Secrets from "./Secrets.ts";
import { declareKey, objectFor, signAs } from "./Sign.test-support.ts";
import * as Store from "./Store.ts";

/** What a slot did, in the order it was done: a read of the kept keys, a keep, or a recorded fact. */
type Event =
  | { readonly op: "read"; readonly name: string }
  | { readonly op: "keep"; readonly name: string; readonly version: string }
  | {
      readonly op: "record";
      readonly tag: Recorder.Fact["_tag"];
      readonly name: string;
      readonly version: string;
    };

/** A held read: the first read of `name` after `arm` says so on `entered` and waits for `open`. */
interface Hold {
  readonly name: string;
  readonly entered: Deferred.Deferred<void>;
  readonly open: Deferred.Deferred<void>;
}

/** The world one race runs in: what the slots did, the yields each call takes, and the fault or hold armed for the race. */
interface Track {
  readonly events: Array<Event>;
  readonly yields: ReadonlyArray<number>;
  calls: number;
  fault: "read" | "Rotated" | undefined;
  hold: Hold | undefined;
}

/** The next drawn number of yields, at least `least`. */
const pause = (track: Track, least = 0) =>
  Effect.suspend(() => {
    const drawn = track.yields[track.calls % track.yields.length] ?? 0;
    track.calls += 1;

    return Effect.repeat(Effect.yieldNow, { times: Math.max(least, drawn) });
  });

const failed = () => new Errors.RecordFailed({ cause: Redacted.make("the slot failed") });

/**
 * The recorder and the kept public keys, in memory, each yielding a drawn number of times before it acts and writing what it did to the track.
 * A read always yields at least once, so a racer parks at it. An armed fault fails the first call of its kind, once; an armed hold holds the
 * first read of its name.
 */
const racingSlots = (track: Track): Layer.Layer<Recorder.Recorder | PublicKeys.PublicKeys> =>
  Layer.effectContext(
    Effect.sync(() => {
      const kept = new Map<string, Array<typeof PublicKeys.PublicKey.Type>>();

      return Context.make(Recorder.Recorder, {
        record: (fact) =>
          pause(track).pipe(
            Effect.andThen(
              Effect.suspend(() => {
                if (fact._tag === "Rotated" && track.fault === "Rotated") {
                  track.fault = undefined;

                  return Effect.fail(failed());
                }

                track.events.push({
                  op: "record",
                  tag: fact._tag,
                  name: fact.name,
                  version: fact.version,
                });

                return Effect.void;
              }),
            ),
          ),
      }).pipe(
        Context.add(PublicKeys.PublicKeys, {
          keep: (name, _store, key) =>
            pause(track).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  const list = kept.get(name) ?? [];

                  if (!list.some((each) => each.version === key.version)) {
                    kept.set(name, [...list, key]);
                  }

                  track.events.push({ op: "keep", name, version: key.version });
                }),
              ),
            ),
          read: (name) =>
            Effect.gen(function* () {
              const hold = track.hold;

              if (hold !== undefined && hold.name === name) {
                track.hold = undefined;
                yield* Deferred.succeed(hold.entered, undefined);
                yield* Deferred.await(hold.open);
              }

              yield* pause(track, 1);

              if (track.fault === "read") {
                track.fault = undefined;

                return yield* failed();
              }

              track.events.push({ op: "read", name });

              return [...(kept.get(name) ?? [])];
            }),
        }),
      );
    }),
  );

/** A store that signs with no key at all: the first byte signed names the version, `v1` or `v2`, so racers of one race can ask for two versions. */
const racingStore = (track: Track) =>
  Store.make({
    id: "memory",
    item: Schema.NonEmptyString,
    place: "memory",
    signs: {
      sign: (_item: string, _name, algorithm, bytes) =>
        pause(track).pipe(
          Effect.as(
            new Store.Found({
              value: {
                signature: new Uint8Array([bytes[0] ?? 0]),
                version: Name.Version.make(`v${bytes[0] ?? 0}`),
                publicKey: {
                  version: Name.Version.make(`v${bytes[0] ?? 0}`),
                  algorithm: algorithm.name,
                  spki: new Uint8Array([bytes[0] ?? 0]),
                },
              },
            }),
          ),
        ),
      current: () => Effect.succeed(new Store.Missing({ reason: "absent" })),
    },
  });

/** The classes of a race the plan names, (a) to (f), and (g): a sign of a kept version while a new version's first sign is held. */
const CLASSES = ["a", "b", "c", "d", "e", "f", "g"] as const;

type Class = (typeof CLASSES)[number];

const drawn = Arbitrary.all({
  names: nameTexture,
  racers: between(2, 8),
  yields: Arbitrary.array(between(0, 3), { minLength: 1, maxLength: 24 }),
  kind: pick(CLASSES),
  versions: Arbitrary.array(pick([1, 2] as const), { minLength: 8, maxLength: 8 }),
  fault: pick(["read", "Rotated"] as const),
});

const K9_RUNS = 300;

const k9 = new Map<Class, number>();

/**
 * How many times a law gives way before it calls a fiber hung. The racers only yield, and never sleep, so a race that can finish is done long
 * before this; a racer that waits on a lock nobody lets go of never is.
 */
const PATIENCE = 10_000;

/** A fiber's exit, or `hung` when it is still not done after the law has given way `PATIENCE` times. */
const settle = <A, E>(fiber: Fiber.Fiber<A, E>) =>
  Effect.raceFirst(
    Fiber.await(fiber),
    Effect.repeat(Effect.yieldNow, { times: PATIENCE }).pipe(Effect.as("hung" as const)),
  );

/** Whether each `Signed` of a version comes after a keep of that version for its name. */
const keptBeforeSigned = (events: ReadonlyArray<Event>): boolean =>
  events.every(
    (event, index) =>
      event.op !== "record" ||
      event.tag !== "Signed" ||
      events
        .slice(0, index)
        .some(
          (before) =>
            before.op === "keep" && before.name === event.name && before.version === event.version,
        ),
  );

/** The events of a name, of one op. */
const ofName = (events: ReadonlyArray<Event>, name: string) =>
  events.filter((event) => event.name === name);

const tagged = (events: ReadonlyArray<Event>, tag: Recorder.Fact["_tag"]) =>
  events.flatMap((event) => (event.op === "record" && event.tag === tag ? [event.version] : []));

const keeps = (events: ReadonlyArray<Event>) =>
  events.flatMap((event) => (event.op === "keep" ? [event.version] : []));

const reads = (events: ReadonlyArray<Event>) =>
  events.filter((event) => event.op === "read").length;

/** The reason of a failed sign, or what else ended it. */
const ending = <A>(
  exit: Exit.Exit<A, Errors.SecretMissing | Errors.SecretsUnavailable | Errors.SecretsRefused>,
): string => {
  if (Exit.isSuccess(exit)) {
    return "signed";
  }

  if (Cause.hasInterruptsOnly(exit.cause)) {
    return "interrupted";
  }

  const error = Cause.findErrorOption(exit.cause);

  return error._tag === "Some" && error.value._tag === "SecretsUnavailable"
    ? `SecretsUnavailable ${error.value.reason._tag}`
    : Cause.pretty(exit.cause);
};

// K9. (d), (e), (f) and (g) are green on the code before the lock too: there is no lock to hold, wait on or leave behind, so they guard the fix, not the bug.
it.effect.prop(
  "K9 race: signs at once of a version not yet kept read the kept keys, keep the version and record Rotated once, one name at a time; a racer that fails or is interrupted inside its first sign leaves the next one to do it; and no Signed of a version comes before its keep",
  { drawn },
  ({ drawn }) =>
    Effect.gen(function* () {
      const kind = drawn.kind;
      k9.set(kind, (k9.get(kind) ?? 0) + 1);

      const track: Track = {
        events: [],
        yields: drawn.yields,
        calls: 0,
        fault: undefined,
        hold: undefined,
      };
      const secret = nameAt(drawn.names, 0);
      const other = nameAt(drawn.names, 1);
      const key = declareKey(secret);
      const otherKey = declareKey(other);

      const context = yield* Layer.build(
        Secrets.layer({
          stores: [racingStore(track)],
          declared: [key, otherKey],
          settings: settings([memoryRoute(secret, "first"), memoryRoute(other, "second")]),
        }).pipe(Layer.provide(racingSlots(track))),
      ).pipe(Effect.orDie);

      const sign = (version: 1 | 2, of = key, name = secret) =>
        signAs(of, objectFor(name), new Uint8Array([version])).pipe(Effect.provide(context));

      const race = (versions: ReadonlyArray<1 | 2>) =>
        Effect.forkChild(
          Effect.forEach(versions, (version) => Effect.exit(sign(version)), {
            concurrency: "unbounded",
          }),
        );

      const all = (version: 1 | 2, count = drawn.racers) =>
        Array.from({ length: count }, () => version);

      // (a), (e) and (f) start with v1 kept by one sign alone.
      if (kind === "a" || kind === "e" || kind === "f" || kind === "g") {
        yield* sign(1);

        // (g) keeps v1's keep in view, since it signs v1 again and every Signed must follow its version's keep.
        if (kind !== "g") {
          track.events.length = 0;
        }
      }

      if (kind === "a" || kind === "b" || kind === "e") {
        const version = kind === "b" ? 1 : 2;

        track.fault = kind === "e" ? drawn.fault : undefined;

        const exits = yield* settle(yield* race(all(version)));

        expect(exits, `${kind}: the racers finish`).not.toBe("hung");

        const ends = exits === "hung" ? [] : Exit.isSuccess(exits) ? exits.value.map(ending) : [];
        const failures = kind === "e" ? 1 : 0;

        expect(
          ends.toSorted(),
          `${kind}: each racer signs, but the one whose first sign failed`,
        ).toEqual([
          ...Array.from({ length: failures }, () => "SecretsUnavailable RecordFailed"),
          ...all(version, drawn.racers - failures).map(() => "signed"),
        ]);
        expect(
          tagged(track.events, "Rotated"),
          `${kind}: Rotated once, and only after an older version`,
        ).toEqual(kind === "b" ? [] : ["v2"]);
        expect(keeps(track.events), `${kind}: the version is kept once`).toEqual([`v${version}`]);
        expect(
          tagged(track.events, "Signed"),
          `${kind}: each racer that signed is recorded`,
        ).toEqual(all(version, drawn.racers - failures).map((each) => `v${each}`));

        // A racer whose Rotated record failed did read, so the next racer reads again; a failed read is no read.
        expect(
          reads(track.events),
          `${kind}: the kept keys are read once by each racer that runs the first sign`,
        ).toBe(kind === "e" && drawn.fault === "Rotated" ? 2 : 1);
      }

      if (kind === "c") {
        const versions = drawn.versions
          .slice(0, drawn.racers)
          .map((each, index) => (index === 0 ? 1 : index === 1 ? 2 : each));
        const exits = yield* settle(yield* race(versions));

        expect(exits, "c: the racers finish").not.toBe("hung");

        const ends = exits === "hung" ? [] : Exit.isSuccess(exits) ? exits.value.map(ending) : [];
        const second = keeps(track.events)[1];

        expect(ends, "c: each racer signs").toEqual(versions.map(() => "signed"));
        expect(keeps(track.events).toSorted(), "c: each version is kept once").toEqual([
          "v1",
          "v2",
        ]);
        expect(
          tagged(track.events, "Rotated"),
          "c: one Rotated, for the version kept second",
        ).toEqual([second]);
        expect(reads(track.events), "c: the kept keys are read once for each version").toBe(2);
      }

      if (kind === "d") {
        const hold: Hold = {
          name: secret,
          entered: yield* Deferred.make<void>(),
          open: yield* Deferred.make<void>(),
        };
        track.hold = hold;

        const held = yield* Effect.forkChild(Effect.exit(sign(1)));

        yield* Deferred.await(hold.entered);

        const beside = yield* settle(yield* Effect.forkChild(sign(1, otherKey, other)));

        expect(
          beside === "hung" ? "hung" : ending(beside),
          "d: another name signs while the first one's first sign is held",
        ).toBe("signed");

        yield* Deferred.succeed(hold.open, undefined);

        expect(ending(yield* Fiber.join(held)), "d: and the held sign then finishes").toBe(
          "signed",
        );
        expect(keeps(ofName(track.events, secret)), "d: the held name is kept once").toEqual([
          "v1",
        ]);
        expect(keeps(ofName(track.events, other)), "d: and so is the other").toEqual(["v1"]);
      }

      if (kind === "g") {
        const hold: Hold = {
          name: secret,
          entered: yield* Deferred.make<void>(),
          open: yield* Deferred.make<void>(),
        };
        track.hold = hold;

        const held = yield* Effect.forkChild(Effect.exit(sign(2)));

        yield* Deferred.await(hold.entered);

        const again = yield* settle(yield* Effect.forkChild(sign(1)));

        expect(
          again === "hung" ? "hung" : ending(again),
          "g: a sign of the kept version finishes while a new version's first sign is held",
        ).toBe("signed");

        yield* Deferred.succeed(hold.open, undefined);

        expect(ending(yield* Fiber.join(held)), "g: and the held sign then finishes").toBe(
          "signed",
        );
        expect(tagged(track.events, "Rotated"), "g: Rotated once, for the new version").toEqual([
          "v2",
        ]);
        expect(keeps(track.events), "g: v1 is not kept again, and v2 is kept once").toEqual([
          "v1",
          "v2",
        ]);
      }

      if (kind === "f") {
        const hold: Hold = {
          name: secret,
          entered: yield* Deferred.make<void>(),
          open: yield* Deferred.make<void>(),
        };
        track.hold = hold;

        const holder = yield* Effect.forkChild(sign(2));

        yield* Deferred.await(hold.entered);

        const rest = yield* race(all(2, drawn.racers - 1));

        yield* Effect.repeat(Effect.yieldNow, { times: 64 });
        yield* Fiber.interrupt(holder);

        const exits = yield* settle(rest);

        expect(exits, "f: the others finish once the holder is interrupted").not.toBe("hung");

        const ends = exits === "hung" ? [] : Exit.isSuccess(exits) ? exits.value.map(ending) : [];

        expect(ends, "f: each other racer signs").toEqual(
          all(2, drawn.racers - 1).map(() => "signed"),
        );
        expect(tagged(track.events, "Rotated"), "f: Rotated once").toEqual(["v2"]);
        expect(keeps(track.events), "f: the version is kept once").toEqual(["v2"]);
      }

      expect(
        keptBeforeSigned(track.events),
        `${kind}: no Signed of a version comes before its keep`,
      ).toBe(true);
    }),
  { arbitrary: { runs: K9_RUNS, seed: SEED } },
);

// What K9's draws reached, read once its cases are all in. A run capped by `MUTATE_RUNS` is too short to reach every class, so the classes are read
// only at the full count; the count is asserted too, so a lost counter fails and never skips quietly.
it("K9 reached: the draws reach every class of race", () => {
  const cap = Number(process.env.MUTATE_RUNS) || K9_RUNS;

  expect(
    [...k9.values()].reduce((sum, each) => sum + each, 0),
    "K9 drew its cases",
  ).toBe(Math.min(K9_RUNS, cap));

  if (cap >= K9_RUNS) {
    for (const kind of CLASSES) {
      expect(k9.get(kind) ?? 0, `K9: class (${kind}): drawn`).toBeGreaterThan(0);
    }
  }
});
