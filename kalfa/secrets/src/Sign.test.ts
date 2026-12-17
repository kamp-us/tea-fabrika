// The laws of a sign (K1 to K7, and T2): a sign gives a signature that checks, the order of the read, the keep and the record is fixed, the kept public key
// is the one that signed, the checks come before any store is asked, a store that throws dies as a fetch's does, the public keys are listed newest
// first, and the real crypto agrees. Everything runs in memory on a stand-in `Signer` but K7, which runs Effect's own crypto, so all of it runs on every
// pull request.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
} from "effect";
import { KeyFormat, SecureRandom, Signature as EffectSignature } from "effect/crypto";
import { Hex } from "effect/encoding";
import { TestClock } from "effect/testing";

import * as Errors from "./Errors.ts";
import { ITEM, memoryRoute, nameAt, refusedProofs } from "./Fetch.test-support.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as Name from "./Name.ts";
import * as PublicKeys from "./PublicKeys.ts";
import * as Recorder from "./Recorder.ts";
import { parsing, pick, SEED, THROW_WAYS, watched } from "./Secrets.test-support.ts";
import type * as Secrets from "./Secrets.ts";
import {
  declareKey,
  failingSigning,
  type Fault,
  memorySigning,
  objectFor,
  seedAt,
  SIGN_FLOW_IDS,
  signAs,
  signDeps,
  signEnvironment,
  signFlow,
  signTexture,
  slots,
  spySigning,
  standInSource,
  throwingSigning,
  tracedMemory,
  heldValue,
} from "./Sign.test-support.ts";
import * as Signature from "./Signature.ts";
import { bytesClasses, keptKey, standIn, VECTOR } from "./Signer.test-support.ts";
import * as Signer from "./Signer.ts";
import * as Store from "./Store.ts";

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

/** The part of a `SecretMissing` or a `SecretsUnavailable` the laws compare. */
const shape = (error: Errors.SecretMissing | Errors.SecretsUnavailable | Errors.SecretsRefused) =>
  Predicate.isTagged(error, "SecretMissing")
    ? {
        tag: error._tag,
        secret: error.secret,
        store: error.store,
        item: error.item,
        reason: error.reason,
      }
    : { tag: error._tag, secret: error.secret, store: error.store, reason: error.reason._tag };

const name = (
  texture: typeof signTexture extends import("effect").Arbitrary.Arbitrary<infer A> ? A : never,
) => nameAt(texture.names, 0);

// K1. Plant: sign with the store's key whatever its algorithm (n signs); sign a value item's text as a key (m signs); give an empty signature for nothing
// there (l gives one); cut the bytes at 4 KB (the 64 KB class does not check); give the algorithm of the first declaration whatever the key's; give the
// version of the item's put count plus one.
it.effect.prop(
  "K1 signature: a sign over every class of bytes gives a signature that checks with the public key kept for its version, the store's version and the declared algorithm, and a sign of an item with nothing, a value or a key of another algorithm fails SecretMissing absent, kind or algorithm",
  { texture: signTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const classes = bytesClasses(texture.bytes);
      const secret = name(texture);
      const key = declareKey(secret);

      expect(
        classes.map((each) => each.id),
        "the generator reaches every class of bytes",
      ).toEqual(["empty", "one byte", "64 KB", "a key's text"]);

      for (const each of classes) {
        const stand = standIn();
        const held = stand.key(Signature.rsaPkcs1v15Sha256, seedAt(texture, 0));
        const keys = { [ITEM]: held };

        const signed = yield* Effect.gen(function* () {
          const given = yield* signAs(key, objectFor(secret), each.bytes);
          const kept = yield* PublicKeys.PublicKeys.use((slot) =>
            slot.read(Name.SecretName.make(secret)),
          );
          const signer = yield* Signer.Signer;

          return {
            given,
            kept,
            valid: yield* signer.verify(
              kept[0] ?? keptKey(held, "none"),
              given.signature,
              each.bytes,
            ),
          };
        }).pipe(
          Effect.provide(
            Layer.provideMerge(memorySigning([key], [memoryRoute(secret)], { keys }), stand.layer),
          ),
        );

        expect(signed.given.version, `${each.id}: the store's version`).toBe("1");
        expect(signed.given.algorithm, `${each.id}: the declared algorithm`).toBe(
          Signature.rsaPkcs1v15Sha256,
        );
        expect(
          signed.kept.map((kept) => ({ version: kept.version, algorithm: kept.algorithm })),
          `${each.id}: one public key kept, for the version that signed`,
        ).toEqual([{ version: "1", algorithm: "rsaPkcs1v15Sha256" }]);
        expect(signed.valid, `${each.id}: the signature checks with the kept public key`).toBe(
          true,
        );
      }

      const nothing = [
        { id: "l", put: {}, reason: "absent" },
        { id: "m", put: { values: { [ITEM]: heldValue(texture) } }, reason: "kind" },
        {
          id: "n",
          put: { keys: { [ITEM]: standIn().key(Signature.ed25519, seedAt(texture, 1)) } },
          reason: "algorithm",
        },
      ] as const;

      for (const each of nothing) {
        const exit = yield* Effect.gen(function* () {
          const result = yield* signAs(
            key,
            objectFor(secret),
            classes[2]?.bytes ?? new Uint8Array(0),
          ).pipe(Effect.exit);

          const facts = yield* MemoryStore.Recorded.use((recorded) => recorded.facts);
          const kept = yield* PublicKeys.PublicKeys.use((slot) =>
            slot.read(Name.SecretName.make(secret)),
          );

          return { result, facts, kept };
        }).pipe(Effect.provide(memorySigning([key], [memoryRoute(secret)], each.put)));

        expect(Option.map(failure(exit.result), shape), `${each.id}: nothing to sign with`).toEqual(
          Option.some({
            tag: "SecretMissing",
            secret,
            store: "memory",
            item: ITEM,
            reason: each.reason,
          }),
        );
        expect(exit.facts, `${each.id}: a sign that signed nothing writes nothing`).toEqual([]);
        expect(exit.kept, `${each.id}: and keeps nothing`).toEqual([]);
      }
    }),
  { arbitrary: { runs: 300, seed: SEED } },
);

/** The tag and version of each fact, in order. */
const tags = (facts: ReadonlyArray<Recorder.Fact>) =>
  facts.map((fact) => ({ tag: fact._tag, version: fact.version }));

// K2. Plant: keep after returning (a keep that fails does not fail the sign); keep on every sign (the third sign keeps again); take a failed read as
// nothing kept (a failed read keeps and signs); return the signature when the record fails; record before the store answers (a failed store leaves a
// fact); record `Rotated` after the keep; record `Rotated` for a first version; return before the record is written.
it.effect.prop(
  "K2 order: the first sign of a version reads the kept keys, records Rotated only when older ones are kept, keeps the store's public key, records Signed and only then returns; the same version again keeps nothing; a failed keep, read or record gives SecretsUnavailable and no signature; a failed store writes nothing",
  { texture: signTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const secret = name(texture);
      const key = declareKey(secret);
      const stand = standIn();

      const [one, two] = [
        stand.key(Signature.rsaPkcs1v15Sha256, seedAt(texture, 0)),
        stand.key(Signature.rsaPkcs1v15Sha256, seedAt(texture, 1)),
      ];

      const bytes = bytesClasses(texture.bytes)[3]?.bytes ?? new Uint8Array(0);
      const route = [memoryRoute(secret)];

      // A version's first sign with nothing kept, a new version after an older one was kept, and the same version again.
      const log: Array<string> = [];

      const trace = yield* Effect.gen(function* () {
        const seen: Array<{ readonly step: string; readonly log: ReadonlyArray<string> }> = [];

        const step = (label: string) =>
          Effect.gen(function* () {
            log.length = 0;
            yield* signAs(key, objectFor(secret), bytes);
            log.push("returned");
            seen.push({ step: label, log: [...log] });
          });

        yield* step("first");
        yield* MemoryStore.Contents.use((contents) => contents.putKey(ITEM, two));
        yield* step("new version");
        yield* step("same version");

        return { seen, facts: yield* MemoryStore.Recorded.use((recorded) => recorded.facts) };
      }).pipe(
        Effect.provide(
          signEnvironment(
            [tracedMemory(log)],
            [key],
            route,
            Layer.mergeAll(MemoryStore.layer({ keys: { [ITEM]: one } }), slots(log)),
          ),
        ),
      );

      expect(trace.seen, "the order of each sign's calls").toEqual([
        { step: "first", log: ["sign", "read", "keep", "record:Signed", "returned"] },
        {
          step: "new version",
          log: ["sign", "read", "record:Rotated", "keep", "record:Signed", "returned"],
        },
        { step: "same version", log: ["sign", "record:Signed", "returned"] },
      ]);
      expect(
        tags(trace.facts),
        "the facts: each sign is recorded, and the new version once",
      ).toEqual([
        { tag: "Signed", version: "1" },
        { tag: "Rotated", version: "2" },
        { tag: "Signed", version: "2" },
        { tag: "Signed", version: "2" },
      ]);

      // A failure at each step: no signature, and nothing after it.
      const faults: ReadonlyArray<{
        readonly id: string;
        readonly fault: Fault;
        readonly calls: ReadonlyArray<string>;
        readonly facts: number;
        readonly reason: string;
      }> = [
        {
          id: "t",
          fault: { keep: texture.value },
          calls: ["sign", "read", "keep"],
          facts: 0,
          reason: "RecordFailed",
        },
        {
          id: "u",
          fault: { read: texture.value },
          calls: ["sign", "read"],
          facts: 0,
          reason: "RecordFailed",
        },
        {
          id: "s",
          fault: { record: texture.value },
          calls: ["sign", "read", "keep", "record:Signed"],
          facts: 0,
          reason: "RecordFailed",
        },
      ];

      for (const each of faults) {
        const calls: Array<string> = [];

        const ended = yield* Effect.gen(function* () {
          const exit = yield* signAs(key, objectFor(secret), bytes).pipe(Effect.exit);
          const facts = yield* MemoryStore.Recorded.use((recorded) => recorded.facts);

          return { exit, facts };
        }).pipe(
          Effect.provide(
            signEnvironment(
              [tracedMemory(calls)],
              [key],
              route,
              Layer.mergeAll(
                MemoryStore.layer({ keys: { [ITEM]: one } }),
                slots(calls, each.fault),
              ),
            ),
          ),
        );

        expect(
          Option.map(failure(ended.exit), shape),
          `${each.id}: no signature, and the reason is the slot's failure`,
        ).toEqual(
          Option.some({ tag: "SecretsUnavailable", secret, store: "memory", reason: each.reason }),
        );
        expect(calls, `${each.id}: the calls up to the failure, and none after it`).toEqual(
          each.calls,
        );
        expect(ended.facts.length, `${each.id}: no fact of a sign that did not return`).toBe(
          each.facts,
        );
      }

      // A store that fails: no read, no keep and no fact.
      const calls: Array<string> = [];
      const failing = failingSigning(texture.value);

      const stored = yield* Effect.gen(function* () {
        const exit = yield* signAs(key, objectFor(secret), bytes).pipe(Effect.exit);

        return { exit, facts: yield* MemoryStore.Recorded.use((recorded) => recorded.facts) };
      }).pipe(
        Effect.provide(
          signEnvironment(
            [failing],
            [key],
            [{ name: secret, store: failing.id, item: ITEM }],
            Layer.mergeAll(MemoryStore.layer(), slots(calls)),
          ),
        ),
      );

      expect(Option.map(failure(stored.exit), shape), "r: the store's failure").toEqual(
        Option.some({
          tag: "SecretsUnavailable",
          secret,
          store: failing.id,
          reason: "StoreFailed",
        }),
      );
      expect(calls, "r: nothing is read, kept or recorded").toEqual([]);

      // The record comes before the signature: a recorder that waits holds the sign, which is seen to wait and then to finish.
      const started = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      const written: Array<string> = [];

      const gated = Layer.succeed(Recorder.Recorder, {
        record: (fact) =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(gate)),
            Effect.andThen(Effect.sync(() => void written.push(fact._tag))),
          ),
      });

      const context = yield* Layer.build(
        signEnvironment(
          [MemoryStore.store],
          [key],
          route,
          Layer.mergeAll(
            MemoryStore.layer({ keys: { [ITEM]: one } }),
            MemoryStore.publicKeys,
            gated,
          ),
        ),
      ).pipe(Effect.orDie);

      const signing = yield* Effect.forkChild(
        signAs(key, objectFor(secret), bytes).pipe(Effect.provide(context)),
      );

      yield* Deferred.await(started);

      const racing = yield* Effect.forkChild(
        Fiber.await(signing).pipe(
          Effect.as("returned"),
          Effect.timeoutOrElse({ duration: "1 second", orElse: () => Effect.succeed("waiting") }),
        ),
      );

      yield* TestClock.adjust("1 second");

      expect(
        yield* Fiber.join(racing),
        "the signature is not given while the record is not written",
      ).toBe("waiting");

      yield* Deferred.succeed(gate, undefined);

      const given = yield* Fiber.join(signing);

      expect(given.version, "the signature comes back once the record is").toBe("1");
      expect(written, "and the record is Signed").toEqual(["Signed"]);
    }),
  { arbitrary: { runs: 300, seed: SEED } },
);

// K2b. Plant: replace the check that a version is already kept (`before.some`) in `sign` with `if (true)` (a restart signs a version the slot already
// holds and records `Rotated` for it, when older keys are kept); keep the version again whatever the slot holds (a second keep of a version that is kept).
it.effect.prop(
  "K2b restart: a fresh Secrets build over a slot that already holds versions records Rotated only for a version the slot did not hold, and never for a kept one",
  { texture: signTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const secret = name(texture);
      const key = declareKey(secret);
      const stand = standIn();

      const [one, two] = [
        stand.key(Signature.rsaPkcs1v15Sha256, seedAt(texture, 0)),
        stand.key(Signature.rsaPkcs1v15Sha256, seedAt(texture, 1)),
      ];

      const bytes = bytesClasses(texture.bytes)[3]?.bytes ?? new Uint8Array(0);

      // What outlives a restart: the store's contents, the recorded facts and the kept public keys. Each build of Secrets below is its own process.
      const lasting = yield* Layer.build(signDeps({ keys: { [ITEM]: one } }));

      const build = Layer.build(
        signEnvironment(
          [MemoryStore.store],
          [key],
          [memoryRoute(secret)],
          Layer.succeedContext(lasting),
        ),
      );

      // The first process signs version one, which keeps it and has no older key to rotate from.
      const first = yield* build;
      yield* signAs(key, objectFor(secret), bytes).pipe(Effect.provide(first));

      // A restart: a fresh build signs version one again, which the slot holds, and then the store gets a new key and the build signs version two.
      const second = yield* build;
      yield* signAs(key, objectFor(secret), bytes).pipe(Effect.provide(second));
      yield* MemoryStore.Contents.use((contents) => contents.putKey(ITEM, two)).pipe(
        Effect.provide(lasting),
      );
      yield* signAs(key, objectFor(secret), bytes).pipe(Effect.provide(second));

      const facts = yield* MemoryStore.Recorded.use((recorded) => recorded.facts).pipe(
        Effect.provide(lasting),
      );

      const kept = yield* PublicKeys.PublicKeys.use((slot) =>
        slot.read(Name.SecretName.make(secret)),
      ).pipe(Effect.provide(lasting));

      expect(
        tags(facts),
        "a kept version is signed again with no Rotated, and the new version is rotated to once",
      ).toEqual([
        { tag: "Signed", version: "1" },
        { tag: "Signed", version: "1" },
        { tag: "Rotated", version: "2" },
        { tag: "Signed", version: "2" },
      ]);
      expect(
        kept.map((each) => each.version),
        "each version is kept once",
      ).toEqual(["1", "2"]);
    }),
  { arbitrary: { runs: 300, seed: SEED } },
);

/** What happens to a held signing key, in any order: a sign, a restart of the process, or a put of key 0, 1 or 2, written `put 0`, `put 1` and `put 2` (any of them again, so an older version can come back). */
const restarts = Arbitrary.array(pick(["sign", "restart", "put 0", "put 1", "put 2"] as const), {
  minLength: 6,
  maxLength: 24,
});

const PUTS: ReadonlyArray<unknown> = ["put 0", "put 1", "put 2"];

const K2C_RUNS = 300;

const k2c = new Map<string, number>();

const reached = (kind: string): void => {
  k2c.set(kind, (k2c.get(kind) ?? 0) + 1);
};

// K2c. Every move is possible in every state, so a draw needs no reading of the state, and a model folds it: the versions kept in order, the key the store holds,
// and what this process has signed. The store gives each key a version of its own, as a store that signs from held text does, so a put of an older key brings an
// older, kept version back. Plant: replace the check that a version is already kept (`before.some`) in `sign` with `if (true)`; read the first kept version
// only (`before[0]?.version === version`); read the last kept version only (`before.at(-1)?.version === version`); compare on the name (`each.version === name`);
// drop the `before.length > 0` guard at the `Rotated` record.
it.effect.prop(
  "K2c restarts: over any order of signs, puts and restarts, each sign is recorded Signed, a version the slot holds is never recorded Rotated, each new version after the first is recorded Rotated once, and the slot holds each version once in the order it was kept",
  { texture: signTexture, drawn: restarts },
  ({ texture, drawn }) =>
    Effect.gen(function* () {
      const secret = name(texture);
      const key = declareKey(secret);
      const stand = standIn();
      const bytes = bytesClasses(texture.bytes)[3]?.bytes ?? new Uint8Array(0);
      const keys = [0, 1, 2].map((index) =>
        stand.key(Signature.rsaPkcs1v15Sha256, seedAt(texture, index)),
      );
      const texts = [0, 1, 2].map((index) =>
        stand.text(Signature.rsaPkcs1v15Sha256, seedAt(texture, index), "pkcs8"),
      );

      const versions = yield* Signer.Signer.use((signer) =>
        Effect.forEach(keys, (each) => signer.fingerprint(each.spki), { concurrency: 1 }),
      ).pipe(Effect.provide(stand.layer));

      const publicKeys = keys.map((each, index) => keptKey(each, versions[index] ?? ""));

      // The store holds a key's text and signs from it, so a version is the fingerprint of the key that signed, whatever came before it.
      let held = texts[0] ?? "";

      const holding = Store.signingFromHeld(
        Store.make({
          id: "memory",
          item: Schema.NonEmptyString,
          place: "memory",
          holds: {
            read: (_item: string, label) =>
              Effect.sync(
                () =>
                  new Store.Found({
                    value: {
                      value: Redacted.make(held, { label }),
                      version: Name.Version.make("1"),
                    },
                  }),
              ),
          },
        }),
      );

      // What outlives a restart: the recorded facts and the kept public keys. Each build of Secrets below is its own process.
      const lasting = yield* Layer.build(signDeps());

      const build = Layer.build(
        signEnvironment(
          [holding],
          [key],
          [memoryRoute(secret)],
          Layer.succeedContext(lasting),
        ).pipe(Layer.provide(stand.layer)),
      );

      let running = yield* build;
      let current = 0;
      let restarted = false;
      let signedHere = new Set<number>();
      const keptModel: Array<number> = [];
      const expected: Array<{ readonly tag: string; readonly version: string }> = [];

      reached("case");

      // What the recorder and the slot hold are what the model says.
      const matches = (label: string) =>
        Effect.gen(function* () {
          const facts = yield* MemoryStore.Recorded.use((recorded) => recorded.facts).pipe(
            Effect.provide(lasting),
          );

          const kept = yield* PublicKeys.PublicKeys.use((slot) =>
            slot.read(Name.SecretName.make(secret)),
          ).pipe(Effect.provide(lasting));

          expect(
            tags(facts),
            `${label}: Signed each time, Rotated once for a version the slot did not hold`,
          ).toEqual(expected);
          expect(
            kept,
            `${label}: each kept version once, in the order kept, with the public key that signed`,
          ).toEqual(keptModel.map((each) => publicKeys[each]));
        });

      for (const [index, move] of drawn.entries()) {
        const put = PUTS.indexOf(move);

        if (put >= 0) {
          held = texts[put] ?? held;
          current = put;
        } else if (move === "restart") {
          if (keptModel.length >= 2) {
            reached("restart over several versions");
          }

          running = yield* build;
          restarted = true;
          signedHere = new Set<number>();
        } else {
          const version = versions[current] ?? "";
          const fresh = !signedHere.has(current);

          if (restarted && fresh && keptModel.includes(current)) {
            reached(
              current === keptModel.at(-1)
                ? "a restart, then the last kept version"
                : "a restart, then a kept version that is not the last",
            );
          }

          if (restarted && fresh && !keptModel.includes(current)) {
            reached("a restart, then a new version");
          }

          if (!keptModel.includes(current)) {
            if (keptModel.length > 0) {
              expected.push({ tag: "Rotated", version });
            }

            keptModel.push(current);
          }

          expected.push({ tag: "Signed", version });
          signedHere.add(current);

          const given = yield* signAs(key, objectFor(secret), bytes).pipe(Effect.provide(running));

          expect(given.version, `move ${index}: the version of the key the store holds`).toBe(
            version,
          );
          yield* matches(`move ${index}`);
        }
      }

      yield* matches("at the end");
    }),
  { arbitrary: { runs: K2C_RUNS, seed: SEED, size: 100 } },
);

// K3. Plant: keep the store's current key in place of the one the sign answered with (after the sign, the person's new key is kept under the old
// version, and the first signature no longer checks); keep the public key of the first sign for every later one.
it.effect.prop(
  "K3 kept key: when a person puts a new key right after the store signed, each sign's kept public key is the one that made that sign's own signature",
  { texture: signTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const secret = name(texture);
      const key = declareKey(secret);
      const stand = standIn();
      const keys = [0, 1, 2].map((index) =>
        stand.key(Signature.rsaPkcs1v15Sha256, seedAt(texture, index)),
      );
      const bytes = bytesClasses(texture.bytes)[3]?.bytes ?? new Uint8Array(0);
      let next = 1;

      // The store signs, and a person puts the next key before anything else asks the store.
      const replacing = tracedMemory([], (item) =>
        Effect.suspend(() => {
          const replacement = keys[next];
          next += 1;

          return replacement === undefined
            ? Effect.void
            : MemoryStore.Contents.use((contents) => contents.putKey(item, replacement));
        }),
      );

      const seen = yield* Effect.gen(function* () {
        const signer = yield* Signer.Signer;
        const first = yield* signAs(key, objectFor(secret), bytes);
        const second = yield* signAs(key, objectFor(secret), bytes);
        const kept = yield* PublicKeys.PublicKeys.use((slot) =>
          slot.read(Name.SecretName.make(secret)),
        );

        const checks = yield* Effect.forEach(
          [first, second],
          (signed) =>
            Effect.gen(function* () {
              const own = kept.find((each) => each.version === signed.version);
              const others = kept.filter((each) => each.version !== signed.version);

              return {
                version: signed.version,
                own:
                  own === undefined
                    ? "not kept"
                    : yield* signer.verify(own, signed.signature, bytes),
                others: yield* Effect.forEach(
                  others,
                  (other) => signer.verify(other, signed.signature, bytes),
                  {
                    concurrency: 1,
                  },
                ),
              };
            }),
          { concurrency: 1 },
        );

        return { checks, versions: kept.map((each) => each.version) };
      }).pipe(
        Effect.provide(
          signEnvironment(
            [replacing],
            [key],
            [memoryRoute(secret)],
            Layer.mergeAll(
              MemoryStore.layer({
                keys: {
                  [ITEM]: keys[0] ? keys[0] : stand.key(Signature.rsaPkcs1v15Sha256, "none"),
                },
              }),
              MemoryStore.recorder,
              MemoryStore.publicKeys,
            ),
          ).pipe(Layer.provideMerge(stand.layer)),
        ),
      );

      expect(seen.versions, "both versions are kept").toEqual(["1", "2"]);
      expect(seen.checks, "each kept key checks its own signature and not the other's").toEqual([
        { version: "1", own: true, others: [false] },
        { version: "2", own: true, others: [false] },
      ]);

      // What K2c's draws reached, read here because K2c's own cases are all in by now. The mutation box caps a property's count to `MUTATE_RUNS`, and a capped run
      // is too short to reach every kind, so the kinds are read only for the full count; the count is asserted too, so a lost counter or a changed count fails and
      // never skips quietly.
      if (k2c.size > 0) {
        const cap = Number(process.env.MUTATE_RUNS) || K2C_RUNS;

        expect(k2c.get("case") ?? 0, "K2c drew its cases").toBe(Math.min(K2C_RUNS, cap));

        if (cap >= K2C_RUNS) {
          for (const kind of [
            "restart over several versions",
            "a restart, then the last kept version",
            "a restart, then a kept version that is not the last",
            "a restart, then a new version",
          ]) {
            expect(k2c.get(kind) ?? 0, `K2c: ${kind}: drawn`).toBeGreaterThan(0);
          }
        }
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// K4. Plant: check `declared` by name (the undeclared copy signs); compare only the text after the first colon (the key-typed proof signs); skip the
// compare (another key's proof signs); compare a prefix; ask the store first (the store is asked); fail with a typed error in place of a defect.
it.effect.prop(
  "K4 checks: signing with a key that is not in declared dies with a defect naming the name though the declared key of that name signs, a proof for another object dies naming both objects, and no store is asked for either",
  { texture: signTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const secret = name(texture);
      const listed = declareKey(secret);
      const copy = declareKey(secret);
      const spy = spySigning(`${texture.names.word}-s`);
      const bytes = bytesClasses(texture.bytes)[3]?.bytes ?? new Uint8Array(0);
      const proofs = refusedProofs(texture.names);

      expect(
        proofs.map((each) => each.id.split(":")[0]),
        "the generator reaches the plan's two proof classes and the texts like the object",
      ).toEqual(expect.arrayContaining(["o", "p"]));

      const world = signEnvironment(
        [spy.store],
        [listed],
        [{ name: secret, store: spy.store.id, item: texture.names.word }],
        signDeps(),
      );

      yield* Effect.gen(function* () {
        const undeclared = yield* signAs(copy, objectFor(secret), bytes).pipe(Effect.exit);

        expect(defect(undeclared).died, "the copy that is not listed dies").toBe(true);
        expect(defect(undeclared).text, "naming the name").toContain(secret);

        for (const proof of proofs) {
          const object = proof.object(secret);
          const exit = yield* signAs(listed, object, bytes).pipe(Effect.exit);
          const died = defect(exit);

          expect(died.died, `${proof.id}: the sign dies`).toBe(true);
          expect(died.text, `${proof.id}: naming the key's object`).toContain(listed.object);
          expect(died.text, `${proof.id}: and the proof's`).toContain(object);
        }

        expect(spy.asked, "no store is asked for a refused sign").toEqual([]);

        const signed = yield* signAs(listed, objectFor(secret), bytes);

        expect(signed.version, "the declared key with its own proof signs").toBe("1");
        expect(spy.asked, "and then the store is asked").toEqual([texture.names.word]);
      }).pipe(Effect.provide(world));
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// K5. Plant: pass the store's defect through untouched (the sign dies with the store's own error); turn the defect into a typed failure.
it.effect.prop(
  "K5 throwing store: a sign from a store whose sign throws an error still dies, and the defect is a StoreFailed that holds the thrown error as a hidden cause, as a fetch's does",
  { texture: signTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const secret = name(texture);
      const key = declareKey(secret);
      const bytes = bytesClasses(texture.bytes)[3]?.bytes ?? new Uint8Array(0);

      expect(THROW_WAYS.length, "the generator reaches every way a store throws").toBe(3);

      for (const way of THROW_WAYS) {
        const thrown = parsing(texture.value);
        const store = throwingSigning(thrown, way);

        const exit = yield* signAs(key, objectFor(secret), bytes).pipe(
          Effect.provide(
            signEnvironment(
              [store],
              [key],
              [{ name: secret, store: store.id, item: ITEM }],
              signDeps(),
            ),
          ),
          Effect.exit,
        );

        expect(
          Exit.isFailure(exit) && Cause.hasDies(exit.cause) && !Cause.hasFails(exit.cause),
          `${way}: the sign still dies`,
        ).toBe(true);

        const dead = Exit.isFailure(exit)
          ? Option.getOrUndefined(Result.getSuccess(Cause.findDefect(exit.cause)))
          : undefined;

        expect(
          Schema.is(Errors.StoreFailed)(dead) && Redacted.value(dead.cause) === thrown,
          `${way}: a StoreFailed that holds the thrown error, hidden`,
        ).toBe(true);
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// K8. Plant: read the store's current key outside `ask` in `publicKeys` (its throw is the store's own error); read it outside `ask` in `publicKey`; turn the defect
// of a store into a typed failure in `publicKey`.
it.effect.prop(
  "K8 throwing store: a publicKey and a publicKeys read from a store that throws still die, and the defect is a StoreFailed that holds the thrown error as a hidden cause, as a sign's does",
  { texture: signTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const secret = name(texture);
      const key = declareKey(secret);

      expect(THROW_WAYS.length, "the generator reaches every way a store throws").toBe(3);

      const reads: ReadonlyArray<{
        readonly id: string;
        readonly read: Effect.Effect<unknown, unknown, Secrets.Secrets>;
      }> = [
        { id: "publicKey", read: key.publicKey },
        { id: "publicKeys", read: key.publicKeys },
      ];

      for (const way of THROW_WAYS) {
        for (const each of reads) {
          const thrown = parsing(texture.value);
          const store = throwingSigning(thrown, way);

          // Neither read takes a proof: they need `Secrets` and nothing else.
          const exit = yield* each.read.pipe(
            Effect.provide(
              signEnvironment(
                [store],
                [key],
                [{ name: secret, store: store.id, item: ITEM }],
                signDeps(),
              ),
            ),
            Effect.exit,
          );

          expect(
            Exit.isFailure(exit) && Cause.hasDies(exit.cause) && !Cause.hasFails(exit.cause),
            `${each.id}: ${way}: the read still dies`,
          ).toBe(true);

          const dead = Exit.isFailure(exit)
            ? Option.getOrUndefined(Result.getSuccess(Cause.findDefect(exit.cause)))
            : undefined;

          expect(
            Schema.is(Errors.StoreFailed)(dead) && Redacted.value(dead.cause) === thrown,
            `${each.id}: ${way}: a StoreFailed that holds the thrown error, hidden`,
          ).toBe(true);
        }
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

/** What a person and the app do to a key, in any order: a sign with it, or a put of a new one in its place. */
const moves = Arbitrary.array(pick(["sign", "put"] as const), { maxLength: 8 });

// K6. The law also draws any order of signs and puts, ended three ways, and the current key is listed once whether it was kept or not.
// Plant: list the kept keys oldest first; read only the store's current key (the kept ones are lost); leave the current one out when it was never kept;
// ask for a proof (the call needs a service it must not); list the current key whatever was kept (its version comes twice after a sign with it).
it.effect.prop(
  "K6 public keys: publicKey is the store's current one, publicKeys lists every kept version newest first with the current one at the front when it was never kept, a person who replaced the key twice sees three, and neither reads a proof or writes a fact",
  { texture: signTexture, drawn: moves },
  ({ texture, drawn }) =>
    Effect.gen(function* () {
      const secret = name(texture);
      const key = declareKey(secret);
      const stand = standIn();
      const keys = [0, 1, 2].map((index) =>
        stand.key(Signature.rsaPkcs1v15Sha256, seedAt(texture, index)),
      );
      const bytes = bytesClasses(texture.bytes)[3]?.bytes ?? new Uint8Array(0);
      const [one, two, three] = keys;

      if (one === undefined || two === undefined || three === undefined) {
        return yield* Effect.die("the generator draws no keys");
      }

      const seen = yield* Effect.gen(function* () {
        const contents = yield* MemoryStore.Contents;

        yield* signAs(key, objectFor(secret), bytes);
        yield* contents.putKey(ITEM, two);
        yield* signAs(key, objectFor(secret), bytes);
        yield* contents.putKey(ITEM, three);

        // Neither call is given a proof: they need `Secrets` and nothing else.
        const current = yield* key.publicKey;
        const all = yield* key.publicKeys;
        const facts = yield* MemoryStore.Recorded.use((recorded) => recorded.facts);

        return { current, all, facts };
      }).pipe(
        Effect.provide(memorySigning([key], [memoryRoute(secret)], { keys: { [ITEM]: one } })),
      );

      expect(seen.current.version, "the current key is the last one put").toBe("3");
      expect(Hex.encode(seen.current.spki), "and its public key").toBe(Hex.encode(three.spki));
      expect(
        seen.all.map((each) => each.version),
        "three versions, newest first, the one never signed with in front",
      ).toEqual(["3", "2", "1"]);
      expect(
        seen.all.map((each) => Hex.encode(each.spki)),
        "each with its own public key",
      ).toEqual([three, two, one].map((each) => Hex.encode(each.spki)));
      expect(
        tags(seen.facts),
        "no read of a public key is a fact: only the two signs are, and the new version",
      ).toEqual([
        { tag: "Signed", version: "1" },
        { tag: "Rotated", version: "2" },
        { tag: "Signed", version: "2" },
      ]);

      // Nothing put: no current key, and nothing kept.
      const empty = yield* Effect.gen(function* () {
        return {
          missing: yield* key.publicKey.pipe(Effect.exit),
          all: yield* key.publicKeys,
        };
      }).pipe(Effect.provide(memorySigning([key], [memoryRoute(secret)])));

      expect(
        Option.map(failure(empty.missing), shape),
        "nothing put: the public key is missing",
      ).toEqual(
        Option.some({
          tag: "SecretMissing",
          secret,
          store: "memory",
          item: ITEM,
          reason: "absent",
        }),
      );
      expect(empty.all, "and the list is empty").toEqual([]);

      // Any order of signs and puts, ended with a sign (the store's current key is one that was kept), with a put (it never was) and with neither.
      const reached = { keptCurrent: false, newCurrent: false };

      for (const ending of [["sign"], ["put"], []] as const) {
        const order = [...drawn, ...ending];

        const made = Array.from(
          { length: order.filter((move) => move === "put").length + 1 },
          (_, index) => stand.key(Signature.rsaPkcs1v15Sha256, seedAt(texture, index)),
        );

        const [first] = made;

        if (first === undefined) {
          return yield* Effect.die("the generator draws no keys");
        }

        // What each move does, as the plan says: a version is kept the first time it signs, `Rotated` comes first when older ones are kept, and each put is a new version.
        let version = 1;
        const keptVersions: Array<string> = [];
        const expectedFacts: Array<{ readonly tag: string; readonly version: string }> = [];

        for (const move of order) {
          if (move === "put") {
            version += 1;
          } else {
            if (!keptVersions.includes(String(version))) {
              if (keptVersions.length > 0) {
                expectedFacts.push({ tag: "Rotated", version: String(version) });
              }

              keptVersions.push(String(version));
            }

            expectedFacts.push({ tag: "Signed", version: String(version) });
          }
        }

        const seen = yield* Effect.gen(function* () {
          const contents = yield* MemoryStore.Contents;
          let putAt = 0;

          for (const move of order) {
            if (move === "sign") {
              yield* signAs(key, objectFor(secret), bytes);
            } else {
              putAt += 1;
              yield* contents.putKey(ITEM, made[putAt] ?? first);
            }
          }

          return {
            current: yield* key.publicKey,
            all: yield* key.publicKeys,
            facts: yield* MemoryStore.Recorded.use((recorded) => recorded.facts),
          };
        }).pipe(
          Effect.provide(memorySigning([key], [memoryRoute(secret)], { keys: { [ITEM]: first } })),
        );

        const now = String(version);
        const newest = keptVersions.toReversed();
        const wasKept = keptVersions.includes(now);
        const expected = wasKept ? newest : [now, ...newest];
        const label = `${order.join(", ")}`;

        reached.keptCurrent ||= wasKept;
        reached.newCurrent ||= !wasKept;

        expect(seen.current.version, `${label}: the current key is the last one put`).toBe(now);
        expect(
          seen.all.map((each) => each.version),
          `${label}: every kept version newest first, the current one in front when it was never kept`,
        ).toEqual(expected);
        expect(
          new Set(seen.all.map((each) => each.version)).size,
          `${label}: no version twice`,
        ).toBe(seen.all.length);
        expect(
          seen.all.map((each) => Hex.encode(each.spki)),
          `${label}: each with its own public key`,
        ).toEqual(expected.map((each) => Hex.encode((made[Number(each) - 1] ?? first).spki)));
        expect(
          tags(seen.facts),
          `${label}: the signs and the new versions are the only facts`,
        ).toEqual(expectedFacts.map((each) => ({ tag: each.tag, version: each.version })));
      }

      expect(
        reached,
        "the endings reach a current key that was kept and one that never was",
      ).toEqual({
        keptCurrent: true,
        newCurrent: true,
      });
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// K7. Plant: keep the SPKI of another key (the signature does not check with it); sign with another payload.
it.effect(
  "K7 vector: with Effect's own crypto and the vector key in the memory store, a sign gives a signature that Effect's own verify checks true against the kept SPKI and false for a changed payload",
  () =>
    // vector: the key, payload and signature of C2; whether Effect's own `verify` agrees is a fact of that one key, not of drawn inputs.
    Effect.gen(function* () {
      const secret = "github/app-key";
      const key = declareKey(secret);
      const signer = yield* Signer.Signer;
      const held = yield* signer.read(Signature.rsaPkcs1v15Sha256, Redacted.make(VECTOR.pkcs1));

      const { signed, kept } = yield* Effect.gen(function* () {
        const result = yield* signAs(key, objectFor(secret), VECTOR.payload);
        const list = yield* PublicKeys.PublicKeys.use((slot) =>
          slot.read(Name.SecretName.make(secret)),
        );

        return { signed: result, kept: list };
      }).pipe(
        Effect.provide(memorySigning([key], [memoryRoute(secret)], { keys: { [ITEM]: held } })),
      );

      const [only] = kept;

      expect(kept.length, "one public key is kept").toBe(1);
      expect(Hex.encode(only?.spki ?? new Uint8Array(0)), "the vector's SPKI").toBe(
        Hex.encode(VECTOR.spki),
      );

      const verifier = yield* EffectSignature.Signature;

      const publicKey = yield* KeyFormat.decodePublic(
        KeyFormat.spki,
        EffectSignature.rsaPkcs1v15Sha256,
        only?.spki ?? new Uint8Array(0),
      );

      const changed = new Uint8Array([...VECTOR.payload, 33]);

      expect(
        yield* verifier.verify(publicKey, signed.signature, VECTOR.payload),
        "Effect's own verify says true",
      ).toBe(true);
      expect(
        yield* verifier.verify(publicKey, signed.signature, changed),
        "and false for a changed payload",
      ).toBe(false);
      expect(Hex.encode(signed.signature), "and it is the known signature").toBe(
        Hex.encode(VECTOR.signature),
      );
    }).pipe(
      Effect.provide(
        Signer.layer.pipe(
          Layer.provideMerge(
            EffectSignature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto)),
          ),
        ),
      ),
    ),
);

// T2. Plant: annotate the bytes' length (a kalfa attribute besides the three); name the span `secrets.signing`; leave the version off a success; annotate
// the version on a failure that read nothing; end the span with a success when the sign failed; open two spans for one sign.
it.effect.prop(
  "T2 spans: a sign ends one span secrets.sign, and a public key read secrets.public-key or secrets.public-keys, each with kalfa.secrets.name, kalfa.secrets.store and no other kalfa attribute, a success also with kalfa.secrets.version, and a failed sign's span ends with the failure it gave",
  { texture: signTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const ALLOWED = ["kalfa.secrets.name", "kalfa.secrets.store", "kalfa.secrets.version"];
      const bytes = bytesClasses(texture.bytes)[3]?.bytes ?? new Uint8Array(0);

      const kalfaAttributes = (
        span: { readonly attributes: ReadonlyMap<string, unknown> } | undefined,
      ) =>
        new Map(
          [...(span?.attributes ?? [])].filter(([attribute]) => attribute.startsWith("kalfa.")),
        );

      expect(
        SIGN_FLOW_IDS.filter((id) => ["success", "l", "r", "s"].includes(id)),
        "the generator reaches the flows",
      ).toEqual(["success", "l", "r", "s"]);

      for (const id of ["success", "l", "r", "s"] as const) {
        const flow = yield* signFlow(id, {
          source: standInSource(texture.seeds[0] ?? "seed"),
          value: heldValue(texture),
          armored: heldValue(texture),
          bytes,
        });

        const { exit: outer, spans } = yield* watched(flow.run.pipe(Effect.exit));

        if (Exit.isFailure(outer)) {
          return yield* Effect.die(`${id}: the flow itself failed`);
        }

        const result = outer.value;
        const signing = spans.filter((span) => span.name === "secrets.sign");

        expect(signing.length, `${id}: one span for one sign`).toBe(1);

        const [span] = signing;
        const attributes = kalfaAttributes(span);

        expect(attributes.get("kalfa.secrets.name"), `${id}: the name`).toBe(flow.name);
        expect(attributes.get("kalfa.secrets.store"), `${id}: the store`).toBe(flow.store);
        expect(
          [...attributes.keys()].filter((key) => !ALLOWED.includes(key)),
          `${id}: and no other kalfa attribute`,
        ).toEqual([]);

        const ended = span?.status;

        if (Exit.isSuccess(result)) {
          expect(attributes.get("kalfa.secrets.version"), `${id}: the version the store gave`).toBe(
            "1",
          );
          expect(
            ended?._tag === "Ended" && Exit.isSuccess(ended.exit),
            `${id}: the span ends well`,
          ).toBe(true);
        } else {
          const tag = id === "l" ? "SecretMissing" : "SecretsUnavailable";

          expect(
            Option.exists(failure(result), Predicate.isTagged(tag)),
            `${id}: the sign failed as the plan says`,
          ).toBe(true);
          expect(
            attributes.has("kalfa.secrets.version"),
            `${id}: a sign that read no key has no version, and one that read one has`,
          ).toBe(id === "s");

          const endedWith =
            ended?._tag === "Ended" && Exit.isFailure(ended.exit)
              ? Cause.findErrorOption(ended.exit.cause)
              : Option.none();

          expect(
            Option.exists(endedWith, Predicate.isTagged(tag)),
            `${id}: the span ends with the failure the sign gave`,
          ).toBe(true);
        }
      }

      // The two reads of a public key.
      const flow = yield* signFlow("success", {
        source: standInSource(texture.seeds[0] ?? "seed"),
        value: heldValue(texture),
        armored: heldValue(texture),
        bytes,
      });

      yield* flow.run;

      const reads = yield* watched(
        Effect.gen(function* () {
          yield* flow.key.publicKey;
          yield* flow.key.publicKeys;
        }).pipe(Effect.provide(flow.context)),
      );

      for (const spanName of ["secrets.public-key", "secrets.public-keys"]) {
        const found = reads.spans.filter((span) => span.name === spanName);

        expect(found.length, `${spanName}: one span for one read`).toBe(1);

        const attributes = kalfaAttributes(found[0]);

        expect(attributes.get("kalfa.secrets.name"), `${spanName}: the name`).toBe(flow.name);
        expect(attributes.get("kalfa.secrets.store"), `${spanName}: the store`).toBe("memory");
        expect(
          [...attributes.keys()].filter((key) => !ALLOWED.includes(key)),
          `${spanName}: and no other kalfa attribute`,
        ).toEqual([]);
      }

      expect(
        reads.spans
          .filter((span) => span.name === "secrets.public-key")[0]
          ?.attributes.get("kalfa.secrets.version"),
        "a public key read gives the version it read",
      ).toBe("1");
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
