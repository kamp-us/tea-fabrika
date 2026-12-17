// The law of generate and rotate racing a sign (A6): a rotate and a first sign of its new version at once leave one `Rotated`, a generate and a first sign
// of its version at once leave one `Generated` and no `Rotated`, and two names rotate at once without one waiting on the other's lock. The store here
// answers and then waits on a latch, as K9's slots wait on a hold, so a sign of the new version runs while the call that made it is still out.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Deferred, Effect, Fiber, Layer } from "effect";

import {
  declareGenerated,
  facts,
  generateAs,
  generateEnvironment,
  rotateAs,
  routesOf,
  signOwn,
  wrappedMemory,
} from "./Generate.test-support.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as PublicKeys from "./PublicKeys.ts";
import { acceptedNames, nameTexture, pick, SEED } from "./Secrets.test-support.ts";
import * as Signature from "./Signature.ts";
import { standIn } from "./Signer.test-support.ts";

/** A latch the store's next generate or rotate waits on, once it has answered. */
interface Gate {
  armed:
    | { readonly answered: Deferred.Deferred<void>; readonly open: Deferred.Deferred<void> }
    | undefined;
}

/** The memory store whose third port, when the gate is armed, answers, says so, and waits for the gate to open before it returns. */
const gatedMemory = (gate: Gate) =>
  wrappedMemory((_call, inner) =>
    inner.pipe(
      Effect.tap(() =>
        Effect.suspend(() => {
          const armed = gate.armed;

          gate.armed = undefined;

          return armed === undefined
            ? Effect.void
            : Effect.andThen(
                Deferred.succeed(armed.answered, undefined),
                Deferred.await(armed.open),
              );
        }),
      ),
    ),
  );

/** Arms the gate, and gives what the law awaits and opens. */
const arm = (gate: Gate) =>
  Effect.gen(function* () {
    const armed = { answered: yield* Deferred.make<void>(), open: yield* Deferred.make<void>() };

    gate.armed = armed;

    return armed;
  });

/** A hold on one name's keep of one version: the keep says it entered and waits to be opened, inside that name's lock. */
interface Hold {
  readonly name: string;
  readonly version: string;
  readonly entered: Deferred.Deferred<void>;
  readonly open: Deferred.Deferred<void>;
}

/** The memory slot of kept public keys, whose keep of the held name and version waits on the hold. */
const heldKeeps = (hold: Hold): Layer.Layer<PublicKeys.PublicKeys> =>
  Layer.effect(
    PublicKeys.PublicKeys,
    Effect.map(Effect.service(PublicKeys.PublicKeys), (inner) =>
      PublicKeys.PublicKeys.of({
        read: inner.read,
        keep: (name, store, key) =>
          name === hold.name && key.version === hold.version
            ? Deferred.succeed(hold.entered, undefined).pipe(
                Effect.andThen(Deferred.await(hold.open)),
                Effect.andThen(inner.keep(name, store, key)),
              )
            : inner.keep(name, store, key),
      }),
    ),
  ).pipe(Layer.provide(MemoryStore.publicKeys));

const drawn = Arbitrary.all({
  names: nameTexture,
  first: pick(["the sign", "the store's call"] as const),
  algorithm: pick(Signature.all),
});

const count = (
  all: ReadonlyArray<{ readonly _tag: string; readonly version: string }>,
  tag: string,
  version: string,
) => all.filter((fact) => fact._tag === tag && fact.version === version).length;

const BYTES = new Uint8Array([7, 7]);

// A6. Plant: record `Rotated` outside the lock (c1: two); record `Generated` inside the lock (c2: none when the sign wins); one lock for all names (c3: the
// second name waits).
it.effect.prop(
  "A6 races: a rotate and a first sign of its new version at once leave one Rotated, a generate and a first sign of its version at once leave one Generated and no Rotated, whichever goes first, and two names rotate at once without one waiting on the other's lock",
  { texture: drawn },
  ({ texture }) =>
    Effect.gen(function* () {
      // The one-segment name and the digits name: never one name, as the one-segment and many-segment ones may be.
      const [name = "", , otherName = ""] = acceptedNames(texture.names).map((each) => each.text);
      const key = declareGenerated(name, texture.algorithm);
      const other = declareGenerated(otherName, texture.algorithm);
      const stand = standIn();

      // (c1) and (c2): the store's call answers and waits; the sign of its version runs, or the call goes first, as drawn.
      for (const call of ["generate", "rotate"] as const) {
        const gate: Gate = { armed: undefined };
        const deps = Layer.mergeAll(
          MemoryStore.layer(),
          stand.layer,
          MemoryStore.recorder,
          MemoryStore.publicKeys,
        );

        yield* Effect.gen(function* () {
          if (call === "rotate") {
            yield* generateAs(key, key.object);
            yield* signOwn(key, BYTES);
          }

          const armed = yield* arm(gate);
          const running = yield* Effect.forkChild(
            call === "generate" ? generateAs(key, key.object) : rotateAs(key, key.object),
          );

          yield* Deferred.await(armed.answered);

          if (texture.first === "the store's call") {
            yield* Deferred.succeed(armed.open, undefined);
            yield* Fiber.join(running);
          }

          const signed = yield* signOwn(key, BYTES);

          yield* Deferred.succeed(armed.open, undefined);

          const made = yield* Fiber.join(running);
          const all = yield* facts;

          expect(
            signed.version,
            `${call}, ${texture.first} first: the sign is of the new version`,
          ).toBe(made.version);

          if (call === "rotate") {
            expect(
              count(all, "Rotated", made.version),
              `${call}, ${texture.first} first: one Rotated`,
            ).toBe(1);
          } else {
            expect(
              count(all, "Generated", made.version),
              `${call}, ${texture.first} first: one Generated`,
            ).toBe(1);
            expect(
              count(all, "Rotated", made.version),
              `${call}, ${texture.first} first: no Rotated`,
            ).toBe(0);
          }

          const kept = (yield* key.publicKeys).map((each) => each.version);

          expect(
            kept[0],
            `${call}, ${texture.first} first: the new key is kept, newest first`,
          ).toBe(made.version);
          expect(new Set(kept).size, `${call}, ${texture.first} first: each version once`).toBe(
            kept.length,
          );
        }).pipe(
          Effect.provide(generateEnvironment([gatedMemory(gate)], [key], routesOf([key]), deps)),
        );
      }

      // (c3) the first name's rotate is held inside its own lock, at its keep; the second name's rotate still runs to its end.
      const hold: Hold = {
        name,
        version: "2",
        entered: yield* Deferred.make<void>(),
        open: yield* Deferred.make<void>(),
      };
      const twoItems = [...routesOf([key], "first-item"), ...routesOf([other], "second-item")];
      const deps = Layer.mergeAll(
        MemoryStore.layer(),
        stand.layer,
        MemoryStore.recorder,
        heldKeeps(hold),
      );

      yield* Effect.gen(function* () {
        yield* generateAs(key, key.object);
        yield* generateAs(other, other.object);

        const first = yield* Effect.forkChild(rotateAs(key, key.object));

        yield* Deferred.await(hold.entered);

        const second = yield* Effect.forkChild(rotateAs(other, other.object));

        yield* Effect.repeat(Effect.yieldNow, { times: 200 });

        expect(
          second.pollUnsafe() !== undefined,
          "the second name's rotate ends while the first's lock is held",
        ).toBe(true);
        expect(first.pollUnsafe(), "and the first is still held").toBeUndefined();

        yield* Deferred.succeed(hold.open, undefined);
        yield* Fiber.join(first);
        yield* Fiber.join(second);
      }).pipe(
        Effect.provide(generateEnvironment([MemoryStore.store], [key, other], twoItems, deps)),
      );
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
