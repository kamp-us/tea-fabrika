// The laws of generate and rotate (A1 to A5, A7, A9): a generated key is made at its routed item and only its public key comes back, recorded as
// `Generated` and kept; a rotate makes a new version of a key kalfa made, recorded as one `Rotated`; the newest signs and every older one still checks;
// the proof is checked before any store is asked; a failure gives no public key and says which side failed; each call is one span. Everything runs
// in memory over the stand-in `Signer`, so it runs on every pull request. Races are A6, in `GenerateRace.test.ts`, and the ledger is L14.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Layer, Option, Predicate, Schema } from "effect";

import * as Errors from "./Errors.ts";
import { ITEM } from "./Fetch.test-support.ts";
import {
  brief,
  countingMemory,
  declareGenerated,
  faultyMemory,
  facts,
  type FillContext,
  generateAs,
  generateClasses,
  type Make,
  MAKES,
  MayRotate,
  generateEnvironment,
  keptFor,
  memoryWorld,
  rotateAs,
  rotateClasses,
  routesOf,
  signOwn,
  tracedMemory,
} from "./Generate.test-support.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as Name from "./Name.ts";
import { acceptedNames, marker, nameTexture, SEED, watched } from "./Secrets.test-support.ts";
import { MaySign } from "./Sign.test-support.ts";
import * as Signature from "./Signature.ts";
import { bytesClasses, bytesTexture } from "./Signer.test-support.ts";
import * as Signer from "./Signer.ts";
import * as SigningKey from "./SigningKey.ts";

const drawn = Arbitrary.all({ names: nameTexture, seed: marker, bytes: bytesTexture });

type Drawn = typeof drawn extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The second name, a key of the other algorithm routed to the same item: the way (r7) reaches a made key of another algorithm. */
const SECOND = "kalfa-test/second-key";

/** The names of every accepted class, so each law meets the longest name. */
const namesOf = (texture: Drawn): ReadonlyArray<string> =>
  acceptedNames(texture.names).map((each) => each.text);

const otherOf = (algorithm: Signature.Algorithm) =>
  Signature.all.find((each) => each !== algorithm) ?? algorithm;

/** The first typed failure of an exit, or nothing. */
const failureOf = <A, E>(exit: Exit.Exit<A, E>): Option.Option<E> =>
  Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();

/** What a law compares of a failure: its tag and its public fields. */
const shape = (error: unknown) =>
  Predicate.isObject(error)
    ? Object.fromEntries(
        Object.entries(error).filter(([field]) =>
          ["_tag", "secret", "store", "item", "reason"].includes(field),
        ),
      )
    : error;

/** The world of one class: a key of `algorithm` under `name`, the second key, both routed to `ITEM` on the memory store, and slots that log. */
const classWorld = (
  name: string,
  algorithm: Signature.Algorithm,
  seed: string,
  log: Array<string> = [],
) => {
  const key = declareGenerated(name, algorithm);
  const second = declareGenerated(SECOND, otherOf(algorithm));
  const world = memoryWorld(log);
  const context: FillContext = {
    key,
    algorithm,
    other: otherOf(algorithm),
    stand: world.stand,
    seed,
    second,
  };

  return {
    key,
    context,
    provide: Effect.provide(
      generateEnvironment([MemoryStore.store], [key, second], routesOf([key, second]), world.deps),
    ),
  };
};

// A1. Plant: record `Rotated` in place of `Generated`; return the private key, or the whole `Found`; skip the keep (the slot is empty); answer
// `SecretsUnavailable` for `Taken`; record before the store answers (a fact on `Taken`).
it.effect.prop(
  "A1 generate: on an item that holds nothing, never put or taken out, generate returns exactly the store's current public key, records one Generated with the name, the store and its version, keeps that key, and a sign after it records Signed and no Rotated; on an item that holds a value, a key put by hand or a made key, of either algorithm, it fails NameTaken with the route's item and records and keeps nothing",
  { texture: drawn },
  ({ texture }) =>
    Effect.gen(function* () {
      const names = namesOf(texture);
      const signed = bytesClasses(texture.bytes)[3]?.bytes ?? new Uint8Array(0);

      expect(
        generateClasses.map((each) => each.free),
        "the generator reaches both kinds of item",
      ).toEqual([true, true, false, false, false, false, false]);

      for (const algorithm of Signature.all) {
        for (const [index, each] of generateClasses.entries()) {
          const name = names[index % names.length] ?? "";
          const label = `${algorithm.name}, ${each.id}`;
          const { key, context, provide } = classWorld(name, algorithm, texture.seed);

          yield* Effect.gen(function* () {
            yield* each.fill(context);

            const exit = yield* Effect.exit(generateAs(key, key.object));

            if (!each.free) {
              expect(Option.map(failureOf(exit), shape), `${label}: NameTaken`).toEqual(
                Option.some({ _tag: "NameTaken", secret: name, store: "memory", item: ITEM }),
              );
              expect(yield* facts, `${label}: nothing recorded`).toEqual([]);
              expect(yield* keptFor(name), `${label}: nothing kept`).toEqual([]);

              return;
            }

            if (!Exit.isSuccess(exit)) {
              return expect.unreachable(`${label}: generate failed: ${Cause.pretty(exit.cause)}`);
            }

            const made = exit.value;

            expect(Object.keys(made).toSorted(), `${label}: only a public key`).toEqual([
              "algorithm",
              "spki",
              "version",
            ]);
            expect(made, `${label}: the store's current key`).toEqual(yield* key.publicKey);
            expect((yield* facts).map(brief), `${label}: one Generated`).toEqual([
              { tag: "Generated", name, store: "memory", version: made.version },
            ]);
            expect(yield* keptFor(name), `${label}: the key is kept`).toEqual([made]);

            const signature = yield* signOwn(key, signed);

            expect(signature.version, `${label}: the made key signs`).toBe(made.version);
            expect(
              (yield* facts).map(brief),
              `${label}: a sign adds Signed, and no Rotated`,
            ).toEqual([
              { tag: "Generated", name, store: "memory", version: made.version },
              { tag: "Signed", name, store: "memory", version: made.version },
            ]);
          }).pipe(provide);
        }
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// A2. Plant: map `Missing kind` to `absent`; record `Rotated` outside `kept.once` and skip the keep (a sign right after records a second); keep the new
// key before `Rotated`.
it.effect.prop(
  "A2 rotate: on a made key of the key's algorithm, rotate returns the new public key, records exactly one Rotated with the new version and then keeps it, and a sign after it adds only Signed; on nothing, a value, a key put by hand (over a made key too) or a made key of another algorithm, it fails SecretMissing with the store's reason and the route's item and records and keeps nothing",
  { texture: drawn },
  ({ texture }) =>
    Effect.gen(function* () {
      const names = namesOf(texture);
      const signed = bytesClasses(texture.bytes)[2]?.bytes ?? new Uint8Array(0);

      for (const algorithm of Signature.all) {
        for (const [index, each] of rotateClasses.entries()) {
          const name = names[index % names.length] ?? "";
          const label = `${algorithm.name}, ${each.id}`;
          const log: Array<string> = [];
          const { key, context, provide } = classWorld(name, algorithm, texture.seed, log);

          yield* Effect.gen(function* () {
            yield* each.fill(context);

            const before = {
              facts: (yield* facts).map(brief),
              kept: yield* keptFor(name),
              log: log.length,
            };
            const exit = yield* Effect.exit(rotateAs(key, key.object));

            if (each.refused !== undefined) {
              expect(Option.map(failureOf(exit), shape), `${label}: SecretMissing`).toEqual(
                Option.some({
                  _tag: "SecretMissing",
                  secret: name,
                  store: "memory",
                  item: ITEM,
                  reason: each.refused,
                }),
              );
              expect((yield* facts).map(brief), `${label}: nothing recorded`).toEqual(before.facts);
              expect(yield* keptFor(name), `${label}: nothing kept`).toEqual(before.kept);

              return;
            }

            if (!Exit.isSuccess(exit)) {
              return expect.unreachable(`${label}: rotate failed: ${Cause.pretty(exit.cause)}`);
            }

            const newer = exit.value;
            const [older] = before.kept;

            expect(Object.keys(newer).toSorted(), `${label}: only a public key`).toEqual([
              "algorithm",
              "spki",
              "version",
            ]);
            expect(newer.version, `${label}: a new version`).not.toBe(older?.version);
            expect(newer, `${label}: the store's current key`).toEqual(yield* key.publicKey);
            expect((yield* facts).map(brief), `${label}: one Rotated more`).toEqual([
              ...before.facts,
              { tag: "Rotated", name, store: "memory", version: newer.version },
            ]);
            expect(log.slice(before.log), `${label}: recorded, then kept`).toEqual([
              "record:Rotated",
              `keep:${newer.version}`,
            ]);
            expect(yield* keptFor(name), `${label}: both keys kept`).toEqual([
              ...before.kept,
              newer,
            ]);

            const after = log.length;

            yield* signOwn(key, signed);

            expect(log.slice(after), `${label}: a sign after it only records Signed`).toEqual([
              "record:Signed",
            ]);
            expect(
              (yield* facts).map(brief).slice(before.facts.length),
              `${label}: Rotated, then Signed`,
            ).toEqual([
              { tag: "Rotated", name, store: "memory", version: newer.version },
              { tag: "Signed", name, store: "memory", version: newer.version },
            ]);
          }).pipe(provide);
        }
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// A3. Plant: rotate does not keep (the sign records a second `Rotated`); the memory store keeps signing with the first key; read `publicKeys` from the store
// only.
it.effect.prop(
  "A3 newest signs: generate, sign, rotate, sign, rotate, sign gives three versions, each sign is made by the newest, publicKeys is the three newest first, each signature checks with its own version's key and no newer one, and the facts are exactly Generated, Signed, Rotated, Signed, Rotated, Signed",
  { texture: drawn },
  ({ texture }) =>
    Effect.gen(function* () {
      const names = namesOf(texture);
      const bytes = bytesClasses(texture.bytes);

      for (const [index, algorithm] of Signature.all.entries()) {
        const name = names[(index + names.length - 1) % names.length] ?? "";
        const { key, provide } = classWorld(name, algorithm, texture.seed);

        yield* Effect.gen(function* () {
          const signer = yield* Signer.Signer;
          const keys = [yield* generateAs(key, key.object)];
          const signatures = [yield* signOwn(key, bytes[0]?.bytes ?? new Uint8Array(0))];

          for (const round of [1, 2]) {
            keys.push(yield* rotateAs(key, key.object));
            signatures.push(yield* signOwn(key, bytes[round]?.bytes ?? new Uint8Array(0)));
          }

          expect(
            new Set(keys.map((each) => each.version)).size,
            `${algorithm.name}: three versions`,
          ).toBe(3);
          expect(
            signatures.map((each) => each.version),
            `${algorithm.name}: each sign is made by the newest`,
          ).toEqual(keys.map((each) => each.version));
          expect(yield* key.publicKeys, `${algorithm.name}: every key, newest first`).toEqual(
            keys.toReversed(),
          );

          for (const [at, signature] of signatures.entries()) {
            const signedBytes = bytes[at]?.bytes ?? new Uint8Array(0);
            const checks = yield* Effect.forEach(keys, (each) =>
              signer.verify(each, signature.signature, signedBytes),
            );

            expect(
              checks.slice(at),
              `${algorithm.name}: signature ${at} checks with its own key, no newer`,
            ).toEqual(keys.slice(at).map((_, offset) => offset === 0));
          }

          const [v1, v2, v3] = keys.map((each) => each.version);

          expect(
            (yield* facts).map((fact) => `${fact._tag} ${fact.version}`),
            `${algorithm.name}: the facts`,
          ).toEqual([
            `Generated ${v1}`,
            `Signed ${v1}`,
            `Rotated ${v2}`,
            `Signed ${v2}`,
            `Rotated ${v3}`,
            `Signed ${v3}`,
          ]);
        }).pipe(provide);
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// A4. Plant: check the proof after the store (the count is 1); map `Cannot` to `SecretsUnavailable`; take a proof for another key's object.
it.effect.prop(
  "A4 proof and gate: a proof for another declared key's object, or a key that was not declared, makes generate and rotate die naming the objects before the store is asked, and a store that answers Cannot login or Cannot algorithm gives StoreCannot with that reason and records and keeps nothing",
  { texture: drawn },
  ({ texture }) =>
    Effect.gen(function* () {
      const names = namesOf(texture);

      for (const algorithm of Signature.all) {
        // The one-segment name and the digits name: never one name, as the one-segment and many-segment ones may be.
        const [name = "", , otherName = ""] = names;
        const key = declareGenerated(name, algorithm);
        const other = declareGenerated(otherName, algorithm);
        const copy = declareGenerated(name, algorithm);
        const counting = countingMemory();
        const world = memoryWorld();
        const environment = generateEnvironment(
          [counting.store],
          [key, other],
          routesOf([key, other]),
          world.deps,
        );

        yield* Effect.gen(function* () {
          for (const [call, run] of MAKES) {
            const wrongProof = yield* Effect.exit(run(key, other.object));
            const undeclared = yield* Effect.exit(run(copy, copy.object));

            for (const [id, exit, objects] of [
              ["another key's proof", wrongProof, [key.object, other.object]],
              ["a key not declared", undeclared, [copy.name]],
            ] as const) {
              const text = Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "";

              expect(
                Exit.isFailure(exit) && Cause.hasDies(exit.cause) && !Cause.hasFails(exit.cause),
                `${algorithm.name} ${call}, ${id}: dies`,
              ).toBe(true);

              for (const object of objects) {
                expect(text, `${algorithm.name} ${call}, ${id}: naming ${object}`).toContain(
                  object,
                );
              }
            }

            expect(counting.asked, `${algorithm.name} ${call}: the store was never asked`).toEqual(
              [],
            );
          }
        }).pipe(Effect.provide(environment));

        for (const fault of ["cannot login", "cannot algorithm"] as const) {
          const faulty = faultyMemory(fault, texture.seed);
          const faultWorld = memoryWorld();

          yield* Effect.gen(function* () {
            for (const [, run] of MAKES) {
              const exit = yield* Effect.exit(run(key, key.object));

              expect(
                Option.map(failureOf(exit), shape),
                `${algorithm.name}, ${fault}: StoreCannot`,
              ).toEqual(
                Option.some({
                  _tag: "StoreCannot",
                  secret: name,
                  store: "memory",
                  reason: fault === "cannot login" ? "login" : "algorithm",
                }),
              );
            }

            expect(
              faulty.asked,
              `${algorithm.name}, ${fault}: the store was asked once for each`,
            ).toEqual(["generate", "rotate"]);
            expect(yield* facts, `${algorithm.name}, ${fault}: nothing recorded`).toEqual([]);
            expect(yield* keptFor(name), `${algorithm.name}, ${fault}: nothing kept`).toEqual([]);
          }).pipe(
            Effect.provide(
              generateEnvironment([faulty.store], [key], routesOf([key]), faultWorld.deps),
            ),
          );
        }
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// A5. Plant: keep before recording (a key kept after a failed record); swallow a record failure and return the key; map a refusal to `SecretsUnavailable`;
// mark the version kept when its keep failed (the next sign keeps nothing).
it.effect.prop(
  "A5 failures: a store that fails gives SecretsUnavailable with StoreFailed and records nothing, a store that throws in any of three ways dies with StoreFailed, a recorder that fails gives SecretsUnavailable with RecordFailed, keeps nothing and leaves the new key in the store, one that refuses gives SecretsRefused, and a keep that fails gives SecretsUnavailable and the next sign keeps the key",
  { texture: drawn },
  ({ texture }) =>
    Effect.gen(function* () {
      const [name = ""] = namesOf(texture).toReversed();
      const signed = bytesClasses(texture.bytes)[1]?.bytes ?? new Uint8Array(0);

      for (const algorithm of Signature.all) {
        const key = declareGenerated(name, algorithm);

        for (const fault of [
          "fails",
          "throws inside the Effect",
          "throws as a defect",
          "throws when called",
        ] as const) {
          const faulty = faultyMemory(fault, texture.seed);
          const world = memoryWorld();

          yield* Effect.gen(function* () {
            for (const [, run] of MAKES) {
              const exit = yield* Effect.exit(run(key, key.object));
              const label = `${algorithm.name}, the store ${fault}`;

              if (fault === "fails") {
                expect(
                  Option.map(failureOf(exit), (error) =>
                    Predicate.isTagged(error, "SecretsUnavailable")
                      ? error.reason._tag
                      : error._tag,
                  ),
                  `${label}: SecretsUnavailable with StoreFailed`,
                ).toEqual(Option.some("StoreFailed"));
              } else {
                const defects = Exit.isFailure(exit)
                  ? exit.cause.reasons.filter(Cause.isDieReason)
                  : [];

                expect(
                  defects.map((each) => Schema.is(Errors.StoreFailed)(each.defect)),
                  `${label}: dies with StoreFailed`,
                ).toEqual([true]);
              }
            }

            expect(yield* facts, `${algorithm.name}, the store ${fault}: nothing recorded`).toEqual(
              [],
            );
          }).pipe(
            Effect.provide(generateEnvironment([faulty.store], [key], routesOf([key]), world.deps)),
          );
        }

        for (const record of ["fail", "refuse"] as const) {
          for (const call of ["generate", "rotate"] as const) {
            const log: Array<string> = [];
            const world = memoryWorld(log, { record });
            const label = `${algorithm.name}, a recorder that would ${record}, ${call}`;

            yield* Effect.gen(function* () {
              if (call === "rotate") {
                yield* MemoryStore.Contents.use((contents) =>
                  contents.generate(ITEM, Name.SecretName.make(name), algorithm),
                );
              }

              const run: Make = call === "generate" ? generateAs : rotateAs;
              const exit = yield* Effect.exit(run(key, key.object));

              expect(
                Option.map(failureOf(exit), (error) =>
                  Predicate.isTagged(error, "SecretsUnavailable") ||
                  Predicate.isTagged(error, "SecretsRefused")
                    ? `${error._tag} ${error.reason._tag}`
                    : error._tag,
                ),
                `${label}: the failure`,
              ).toEqual(
                Option.some(
                  record === "fail"
                    ? "SecretsUnavailable RecordFailed"
                    : "SecretsRefused AdmissionRefused",
                ),
              );
              expect(yield* keptFor(name), `${label}: nothing kept`).toEqual([]);
              expect((yield* key.publicKey).version, `${label}: the store holds the new key`).toBe(
                call === "generate" ? "1" : "2",
              );
            }).pipe(
              Effect.provide(
                generateEnvironment([MemoryStore.store], [key], routesOf([key]), world.deps),
              ),
            );
          }
        }

        const log: Array<string> = [];
        const world = memoryWorld(log, { keepOnce: true });

        yield* Effect.gen(function* () {
          const exit = yield* Effect.exit(generateAs(key, key.object));

          expect(
            Option.map(failureOf(exit), (error) =>
              Predicate.isTagged(error, "SecretsUnavailable") ? error.reason._tag : error._tag,
            ),
            `${algorithm.name}, a keep that fails: SecretsUnavailable`,
          ).toEqual(Option.some("RecordFailed"));
          expect(
            yield* keptFor(name),
            `${algorithm.name}, a keep that fails: nothing kept`,
          ).toEqual([]);

          const signature = yield* signOwn(key, signed);

          expect(yield* keptFor(name), `${algorithm.name}: the next sign keeps the key`).toEqual([
            yield* key.publicKey,
          ]);
          expect(
            (yield* facts).map((fact) => `${fact._tag} ${fact.version}`),
            `${algorithm.name}: Generated, then the sign's Signed, and no Rotated`,
          ).toEqual([`Generated ${signature.version}`, `Signed ${signature.version}`]);
        }).pipe(
          Effect.provide(
            generateEnvironment([MemoryStore.store], [key], routesOf([key]), world.deps),
          ),
        );
      }
    }),
  { arbitrary: { runs: 30, seed: SEED } },
);

/** The attributes a span holds under `kalfa.`. */
const kalfaAttributes = (span: { readonly attributes: ReadonlyMap<string, unknown> } | undefined) =>
  Object.fromEntries(
    [...(span?.attributes ?? [])].filter(([attribute]) => attribute.startsWith("kalfa.")),
  );

// A7. Plant: drop the version; add `kalfa.secrets.algorithm`; name the span `secrets.make`; annotate the version before the store answered (a NameTaken
// span holds one); run the store outside the span.
it.effect.prop(
  "A7 spans: generate and rotate each end one span, secrets.generate and secrets.rotate, with exactly kalfa.secrets.name, kalfa.secrets.store and, on success only, kalfa.secrets.version, and the store's own span is its child (the ledger's ledger.append is L14's)",
  { texture: drawn },
  ({ texture }) =>
    Effect.gen(function* () {
      const names = namesOf(texture);

      for (const [index, algorithm] of Signature.all.entries()) {
        const name = names[index + 2] ?? names[0] ?? "";
        const key = declareGenerated(name, algorithm);
        const deps = memoryWorld().deps;

        yield* Effect.gen(function* () {
          const runs: ReadonlyArray<readonly [string, Make, string]> = [
            ["generate", generateAs, "secrets.generate"],
            ["rotate", rotateAs, "secrets.rotate"],
            ["generate again", generateAs, "secrets.generate"],
          ];

          for (const [call, run, spanName] of runs) {
            const { exit, spans } = yield* watched(run(key, key.object));
            const label = `${algorithm.name} ${call}`;
            const mine = spans.filter((span) => span.name === spanName);
            const [span] = mine;

            expect(mine.length, `${label}: one span`).toBe(1);

            const childrenOf = (child: string) =>
              spans
                .filter((each) => each.name === child)
                .map((each) => Option.getOrUndefined(each.parent)?.spanId === span?.spanId);

            if (Exit.isSuccess(exit)) {
              expect(kalfaAttributes(span), `${label}: name, store and version`).toEqual({
                "kalfa.secrets.name": name,
                "kalfa.secrets.store": "memory",
                "kalfa.secrets.version": exit.value.version,
              });
            } else {
              expect(Option.map(failureOf(exit), shape), `${label}: NameTaken`).toEqual(
                Option.some({ _tag: "NameTaken", secret: name, store: "memory", item: ITEM }),
              );
              expect(kalfaAttributes(span), `${label}: name and store, no version`).toEqual({
                "kalfa.secrets.name": name,
                "kalfa.secrets.store": "memory",
              });
            }

            expect(
              childrenOf("memory.generates"),
              `${label}: the store's span is its child`,
            ).toEqual([true]);
          }
        }).pipe(Effect.provide(generateEnvironment([tracedMemory], [key], routesOf([key]), deps)));
      }
    }),
  { arbitrary: { runs: 30, seed: SEED } },
);

// A9. Plant: skip the place check for a generated key (the runtime key builds); compare the ranks the other way.
it.effect(
  "A9 scenario: the client key, identity/client, Ed25519 accepting memory, routed to the memory store starts and generates, and the same key accepting runtime stops the start at RouteRefused place memory",
  () =>
    // scenario: the one name and place decision 0074 sets for the client key; no other input changes what it shows.
    Effect.gen(function* () {
      const options = { algorithm: Signature.ed25519, sign: MaySign, rotate: MayRotate } as const;
      const ClientKey = SigningKey.make("identity/client", { ...options, place: "memory" });
      const RuntimeKey = SigningKey.make("identity/client", { ...options, place: "runtime" });

      const made = yield* generateAs(ClientKey, ClientKey.object).pipe(
        Effect.provide(
          generateEnvironment(
            [MemoryStore.store],
            [ClientKey],
            routesOf([ClientKey]),
            memoryWorld().deps,
          ),
        ),
      );

      expect(made.algorithm, "the client key is made").toBe("ed25519");

      const refused = yield* Effect.exit(
        Effect.scoped(
          Layer.build(
            generateEnvironment(
              [MemoryStore.store],
              [RuntimeKey],
              routesOf([RuntimeKey]),
              memoryWorld().deps,
            ),
          ),
        ),
      );

      expect(
        Option.map(failureOf(refused), shape),
        "a key that accepts runtime is refused memory",
      ).toEqual(
        Option.some({
          _tag: "RouteRefused",
          secret: "identity/client",
          store: "memory",
          reason: "place",
        }),
      );
      expect(
        Option.map(failureOf(refused), (error) =>
          Predicate.isTagged(error, "RouteRefused") ? error.place : undefined,
        ),
        "naming the store's place",
      ).toEqual(Option.some("memory"));
    }),
);
