// L9, the keeping recorder: the slots for the one signing that comes before any ledger connection, a command's own sign-in. Until `connect` it keeps
// each `Signed` fact and each kept key in memory and lets the signature come back; any other fact fails `Unreachable`. `connect` makes both slots strict,
// then sends what was kept, in order, each under the id it was given when kept.
import { expect, it } from "@effect/vitest";
import { RemoteLedger } from "@kalfa/ledger";
import { defaults, LedgerAdmission } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Result,
  Stream,
} from "effect";

import { fetchAs, memoryRoute, proofFor, type Route, settings } from "./Fetch.test-support.ts";
import {
  type AppendCall,
  declared,
  type Declared,
  drawnVersions,
  entriesOf,
  failureIn,
  failureOf,
  keyRing,
  keysOf,
  memoryLedger,
  type Rules,
  shapeOf,
  startOn,
  usesOf,
  versionOf,
  wrapped,
} from "./LedgerSlots.test-support.ts";
import * as SecretsLedger from "./LedgerSlots.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as Name from "./Name.ts";
import * as PublicKeys from "./PublicKeys.ts";
import * as Recorder from "./Recorder.ts";
import { between, marker, nameTexture, SEED, watched } from "./Secrets.test-support.ts";
import * as Secrets from "./Secrets.ts";
import { declareKey, objectFor, signAs } from "./Sign.test-support.ts";
import * as Signer from "./Signer.ts";

/** One process whose slots keep until `connect`: `Secrets` over the memory store's `contents`, and the keeping service. */
const keepingOn = (contents: MemoryStore.Contents["Service"], app: Declared) =>
  Secrets.layer({
    stores: [MemoryStore.store],
    declared: [app.secret, app.key],
    settings: settings(app.routes),
  }).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(MemoryStore.Contents, contents),
        Signer.layer,
        SecretsLedger.keeping,
      ),
    ),
  );

const sign = (app: Declared) => signAs(app.key, objectFor(app.keyName), new Uint8Array([1]));

/** Connects the keeping slots to `ledger`. */
const connect = (ledger: RemoteLedger["Service"]) =>
  SecretsLedger.Keeping.use((keeping) => keeping.connect).pipe(
    Effect.provideService(RemoteLedger, ledger),
  );

/** Every stream the ledger holds. */
const streamsOf = (ledger: RemoteLedger["Service"]) =>
  Stream.runCollect(ledger.streams("")).pipe(Effect.orDie);

/** An admission that refuses every kept key. */
class RefuseKeys extends Context.Service<RefuseKeys, LedgerAdmission.LedgerAdmission>()(
  "@kalfa/secrets/test/RefuseKeys",
) {}

const refusingKeys = MemoryLedger.layer(defaults, [RefuseKeys]).pipe(
  Layer.provide(
    Layer.succeed(RefuseKeys, {
      admit: (entry) => (entry.type === "PublicKey" ? Result.fail("no keys here") : Result.void),
    }),
  ),
);

/** A world of a fresh ledger and a memory store whose signing key is version 1. */
const inWorld = <A, E>(
  seed: string,
  ledger: Layer.Layer<RemoteLedger>,
  program: (
    inner: RemoteLedger["Service"],
    contents: MemoryStore.Contents["Service"],
  ) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const inner = yield* RemoteLedger;
    const contents = yield* MemoryStore.Contents;

    return yield* program(inner, contents);
  }).pipe(
    Effect.provide(
      ledger.pipe(
        Layer.provideMerge(
          MemoryStore.layer({ values: { value: "a value" }, keys: { key: keyRing(seed).key(1) } }),
        ),
      ),
    ),
  );

/** `Secrets` over the memory store's `contents`, with slots handed in: two of these over one keeping layer are two builds that share it. */
const sharingOn = (
  contents: MemoryStore.Contents["Service"],
  app: Declared,
  recorder: Recorder.Recorder["Service"],
  publicKeys: PublicKeys.PublicKeys["Service"],
) =>
  Secrets.layer({
    stores: [MemoryStore.store],
    declared: [app.secret, app.key],
    settings: settings(app.routes),
  }).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(MemoryStore.Contents, contents),
        Signer.layer,
        Layer.succeed(Recorder.Recorder, recorder),
        Layer.succeed(PublicKeys.PublicKeys, publicKeys),
      ),
    ),
    Layer.orDie,
  );

/** The keeping slots' public keys, with every read held until `count` reads have been made: so two first signs both read before either keeps. */
const heldReads = (
  inner: PublicKeys.PublicKeys["Service"],
  all: Deferred.Deferred<void>,
  count: number,
) => {
  let reads = 0;

  return PublicKeys.PublicKeys.of({
    keep: inner.keep,
    read: (name) =>
      Effect.tap(inner.read(name), () =>
        Effect.suspend(() => {
          reads += 1;

          return reads >= count ? Deferred.succeed(all, undefined) : Effect.void;
        }).pipe(Effect.andThen(Deferred.await(all))),
      ),
  });
};

/** What a stream holds, by type and version, in order. */
const life = (entries: ReadonlyArray<Parameters<typeof versionOf>[0]>) =>
  entries.map((entry) => `${entry.type} ${versionOf(entry)}`);

// L9. Plant: make the id at the flush, not when kept (k3: two Signed); keep every fact before connect (k4); stay keeping after connect (k5); stop the
// flush at the first refusal (k6); send a kept key at connect without reading the keys stream (k7: no Rotated); answer a read after connect with
// nothing (k8: no Rotated, one key); keep a version twice before connect (k9: two keys sent).
it.effect.prop(
  "L9 keeping: before connect a sign succeeds and appends nothing, a fetch fails Unreachable; connect sends the key then each Signed once, under the id each got when kept, again after a lost answer; after connect every use is strict; a refusal at connect drops only its entry and shows on secrets.connect",
  { names: nameTexture, seed: marker, text: marker, signs: between(1, 3) },
  ({ names, seed, text, signs }) =>
    Effect.gen(function* () {
      const app = declared(names.segments.join("/"));
      const signed = Array.from({ length: signs }, () => "Signed 1");

      const signAll = Effect.forEach(Array.from({ length: signs }), () => sign(app), {
        discard: true,
      });

      // (k1) Sign and never connect: the sign succeeds, nothing is appended, nothing fails.
      const k1 = yield* inWorld(seed, memoryLedger, (inner, contents) =>
        Effect.gen(function* () {
          const exit = yield* Effect.exit(signAll.pipe(Effect.provide(keepingOn(contents, app))));

          return { exit, streams: yield* streamsOf(inner) };
        }),
      );

      expect(Exit.isSuccess(k1.exit), "k1: the signs succeed").toBe(true);
      expect(k1.streams, "k1: nothing is appended").toEqual([]);

      // (k2) Sign, then connect: the key, then each Signed, once each.
      const k2 = yield* inWorld(seed, memoryLedger, (inner, contents) =>
        Effect.gen(function* () {
          yield* Effect.gen(function* () {
            yield* signAll;
            yield* connect(inner);
          }).pipe(Effect.provide(keepingOn(contents, app)));

          return {
            keys: yield* entriesOf(inner, keysOf(app.keyName)),
            uses: yield* entriesOf(inner, usesOf(app.keyName)),
          };
        }),
      );

      expect(life(k2.keys), "k2: the key").toEqual(["PublicKey 1"]);
      expect(life(k2.uses), "k2: each Signed").toEqual(signed);
      expect(
        k2.keys.every((key) => k2.uses.every((use) => key.position < use.position)),
        "k2: the key is sent before the Signed it came with",
      ).toBe(true);

      // (k3) The first connect's answers are lost after the ledger kept each entry; the next connect sends them again under the same ids.
      const k3 = yield* inWorld(seed, memoryLedger, (inner, contents) =>
        Effect.gen(function* () {
          const calls: Array<AppendCall> = [];
          const lost: Rules = {
            append: () => ({ how: "lost", error: failureOf("Unreachable", text) }),
          };

          yield* Effect.gen(function* () {
            yield* signAll;
            yield* connect(wrapped(inner, lost, calls));
            yield* connect(wrapped(inner, {}, calls));
          }).pipe(Effect.provide(keepingOn(contents, app)));

          return {
            calls,
            keys: yield* entriesOf(inner, keysOf(app.keyName)),
            uses: yield* entriesOf(inner, usesOf(app.keyName)),
          };
        }),
      );

      expect(life(k3.keys), "k3: one key").toEqual(["PublicKey 1"]);
      expect(life(k3.uses), "k3: one of each Signed").toEqual(signed);
      expect(
        k3.calls.map((call) => call.id),
        "k3: the second connect sends the same ids, in the same order",
      ).toEqual(
        [...k3.calls.slice(0, signs + 1), ...k3.calls.slice(0, signs + 1)].map((call) => call.id),
      );

      // (k4) A fetch before connect fails Unreachable and gives no value.
      const k4 = yield* inWorld(seed, memoryLedger, (inner, contents) =>
        Effect.gen(function* () {
          const exit = yield* Effect.exit(
            fetchAs(app.secret, proofFor(app.secretName)).pipe(
              Effect.provide(keepingOn(contents, app)),
            ),
          );

          return { exit, streams: yield* streamsOf(inner) };
        }),
      );

      expect(Option.map(failureIn(k4.exit), shapeOf), "k4: a fetch fails Unreachable").toEqual(
        Option.some({ tag: "SecretsUnavailable", reason: "Unreachable" }),
      );
      expect(k4.streams, "k4: and appends nothing").toEqual([]);

      // (k5) After connect, a use goes to the ledger: a fetch is recorded, and a sign on a failing ledger fails.
      const k5 = yield* inWorld(seed, memoryLedger, (inner, contents) =>
        Effect.gen(function* () {
          let broken = false;
          const ledger = wrapped(inner, {
            append: () =>
              broken ? { how: "fail", error: failureOf("StorageFailed", text) } : { how: "pass" },
          });

          return yield* Effect.gen(function* () {
            yield* signAll;
            yield* connect(ledger);
            yield* fetchAs(app.secret, proofFor(app.secretName));
            broken = true;

            const exit = yield* Effect.exit(sign(app));

            return { exit, fetched: yield* entriesOf(inner, usesOf(app.secretName)) };
          }).pipe(Effect.provide(keepingOn(contents, app)));
        }),
      );

      expect(life(k5.fetched), "k5: a fetch after connect is recorded").toEqual(["Fetched 1"]);
      expect(
        Option.map(failureIn(k5.exit), shapeOf),
        "k5: a sign on a failing ledger fails",
      ).toEqual(Option.some({ tag: "SecretsUnavailable", reason: "StorageFailed" }));

      // (k6) The ledger refuses the key: connect drops it, still sends each Signed, succeeds, and its span carries the refusal.
      const k6 = yield* inWorld(seed, refusingKeys, (inner, contents) =>
        Effect.gen(function* () {
          const calls: Array<AppendCall> = [];

          return yield* Effect.gen(function* () {
            yield* signAll;

            const watch = yield* watched(connect(wrapped(inner, {}, calls)));
            const sent = calls.length;

            yield* connect(wrapped(inner, {}, calls));

            return {
              watch,
              sent,
              again: calls.length - sent,
              keys: yield* entriesOf(inner, keysOf(app.keyName)),
              uses: yield* entriesOf(inner, usesOf(app.keyName)),
            };
          }).pipe(Effect.provide(keepingOn(contents, app)));
        }),
      );

      expect(Exit.isSuccess(k6.watch.exit), "k6: connect succeeds").toBe(true);
      expect(k6.sent, "k6: the key and each Signed are sent").toBe(signs + 1);
      expect(life(k6.keys), "k6: the refused key is not kept").toEqual([]);
      expect(life(k6.uses), "k6: each Signed after it still is").toEqual(signed);
      expect(k6.again, "k6: a refused entry is dropped, not sent again").toBe(0);
      expect(
        k6.watch.spans
          .filter((span) => span.name === "secrets.connect")
          .map((span) => span.attributes.get("error.type")),
        "k6: secrets.connect carries the refusal",
      ).toEqual(["AdmissionRefused"]);

      // (k7) A sign-in after a rotation: version 1 is on the ledger, a person puts version 2, the keeping slots sign with it, then connect. Its
      // first connect cannot send Rotated, so it sends nothing of the key; the next sends Rotated, then the key, once each, and later signs add none.
      const k7 = yield* inWorld(seed, memoryLedger, (inner, contents) =>
        Effect.gen(function* () {
          yield* sign(app).pipe(Effect.provide(startOn(inner, contents, app)));
          yield* contents.putKey("key", keyRing(seed).key(2));

          const down: Rules = {
            append: (call) =>
              call.type === "Rotated"
                ? { how: "fail", error: failureOf("StorageFailed", text) }
                : { how: "pass" },
          };

          const afterFailed = yield* Effect.gen(function* () {
            yield* signAll;
            yield* connect(wrapped(inner, down));

            const keys = yield* entriesOf(inner, keysOf(app.keyName));

            yield* connect(inner);
            yield* sign(app);

            return keys;
          }).pipe(Effect.provide(keepingOn(contents, app)));

          yield* sign(app).pipe(Effect.provide(startOn(inner, contents, app)));

          return { afterFailed, keys: yield* entriesOf(inner, keysOf(app.keyName)) };
        }),
      );

      expect(life(k7.afterFailed), "k7: a Rotated that failed holds its key back").toEqual([
        "PublicKey 1",
      ]);
      expect(life(k7.keys), "k7: Rotated, then the new key, once each").toEqual([
        "PublicKey 1",
        "Rotated 2",
        "PublicKey 2",
      ]);
      expect(k7.keys[1]?.body, "k7: Rotated names the store the sign-in used").toEqual({
        _tag: "Rotated",
        name: app.keyName,
        store: "memory",
        version: "2",
      });

      // (k8) After connect, the keeping slots read the ledger: a new version is a Rotated and a key, and the public keys come from the ledger.
      const k8 = yield* inWorld(seed, memoryLedger, (inner, contents) =>
        Effect.gen(function* () {
          const read = yield* Effect.gen(function* () {
            yield* signAll;
            yield* connect(inner);
            yield* contents.putKey("key", keyRing(seed).key(2));
            yield* sign(app);

            return yield* app.key.publicKeys;
          }).pipe(Effect.provide(keepingOn(contents, app)));

          return { read, keys: yield* entriesOf(inner, keysOf(app.keyName)) };
        }),
      );

      expect(life(k8.keys), "k8: a new version after connect is Rotated, then its key").toEqual([
        "PublicKey 1",
        "Rotated 2",
        "PublicKey 2",
      ]);
      expect(
        k8.read.map((key) => key.version),
        "k8: the public keys are read from the ledger, newest first",
      ).toEqual(["2", "1"]);

      // (k9) Two builds share one keeping layer, and both first signs read before either keeps: the version is kept once, and sent once.
      const k9 = yield* inWorld(seed, memoryLedger, (inner, contents) =>
        Effect.gen(function* () {
          const recorder = yield* Recorder.Recorder;
          const slot = yield* PublicKeys.PublicKeys;
          const all = yield* Deferred.make<void>();
          const shared = heldReads(slot, all, 2);
          const calls: Array<AppendCall> = [];

          const exits = yield* Effect.forEach(
            [0, 1],
            () =>
              Effect.exit(
                sign(app).pipe(Effect.provide(sharingOn(contents, app, recorder, shared))),
              ),
            { concurrency: "unbounded" },
          );
          const before = yield* slot.read(Name.SecretName.make(app.keyName));

          yield* connect(wrapped(inner, {}, calls));

          return { exits, before, sent: calls.filter((call) => call.type === "PublicKey").length };
        }).pipe(Effect.provide(SecretsLedger.keeping)),
      );

      expect(
        k9.exits.map((exit) => Exit.isSuccess(exit)),
        "k9: both builds sign",
      ).toEqual([true, true]);
      expect(
        k9.before.map((key) => key.version),
        "k9: the version is kept once before connect",
      ).toEqual(["1"]);
      expect(k9.sent, "k9: and its key is sent once").toBe(1);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

/** L15's three signing keys under one drawn name: `m` and `f` on the memory store's item `key`, `d` on the drawn store's. */
const threeKeys = (base: string) => {
  const names = { m: `${base}/m`, d: `${base}/d`, f: `${base}/f` };

  return {
    names,
    keys: { m: declareKey(names.m), d: declareKey(names.d), f: declareKey(names.f) },
    routes: [
      memoryRoute(names.m, "key"),
      { name: names.d, store: "drawn", item: "key" },
      memoryRoute(names.f, "key"),
    ] satisfies ReadonlyArray<Route>,
  };
};

type ThreeKeys = ReturnType<typeof threeKeys>;

/** `Secrets` over the memory store's `contents` and the `drawn` store, declaring the three keys, with both slots from `slots`. */
const threeOn = (
  contents: MemoryStore.Contents["Service"],
  drawn: ReturnType<typeof drawnVersions>,
  app: ThreeKeys,
  slots: Layer.Layer<Recorder.Recorder | PublicKeys.PublicKeys>,
) =>
  Secrets.layer({
    stores: [MemoryStore.store, drawn.store],
    declared: [app.keys.m, app.keys.d, app.keys.f],
    settings: settings(app.routes),
  }).pipe(
    Layer.provide(
      Layer.mergeAll(Layer.succeed(MemoryStore.Contents, contents), Signer.layer, slots),
    ),
    Layer.orDie,
  );

/**
 * Public keys whose every keep runs `inner`'s, then says so and never returns: a sign held between its keep and its `Signed`. Each `interrupted` forks
 * one sign, waits for its keep (or its end), and interrupts it, as Ctrl-C would, at that exact point.
 */
const heldAfterKeep = (inner: PublicKeys.PublicKeys["Service"]) => {
  let entered: Deferred.Deferred<void> | undefined;

  const slot = PublicKeys.PublicKeys.of({
    read: inner.read,
    keep: (...args: Parameters<PublicKeys.PublicKeys["Service"]["keep"]>) =>
      inner
        .keep(...args)
        .pipe(
          Effect.andThen(
            Effect.suspend(() =>
              entered === undefined ? Effect.void : Deferred.succeed(entered, undefined),
            ),
          ),
          Effect.andThen(Effect.never),
        ),
  });

  const interrupted = <A, E, R>(use: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const signal = yield* Deferred.make<void>();

      entered = signal;

      const fiber = yield* Effect.forkChild(use);

      yield* Effect.raceFirst(Deferred.await(signal), Effect.asVoid(Fiber.await(fiber)));
      yield* Fiber.interrupt(fiber);

      return yield* Fiber.await(fiber);
    });

  return { slot, interrupted };
};

// L15. Plant: (m) keep the key with no store and fill it only from a later Signed, as before: no Rotated for m or d; (d) name the first kept key's store
// on every Rotated: d's Rotated names memory; (f) send Rotated whenever a store is known, dropping `before.length > 0`: f gets a Rotated.
it.effect.prop(
  "L15 keeping store: a sign held after its keep and interrupted before its Signed, then a late connect, sends one Rotated naming the store the key was kept from, then the key; a name with no older key gets the key alone; the interrupted sign leaves no Signed",
  { names: nameTexture, seed: marker },
  ({ names, seed }) =>
    Effect.gen(function* () {
      const app = threeKeys(names.segments.join("/"));
      const drawn = drawnVersions();
      const signWith = (key: ThreeKeys["keys"]["m"], name: string) =>
        signAs(key, objectFor(name), new Uint8Array([1]));

      const ran = yield* inWorld(seed, memoryLedger, (inner, contents) =>
        Effect.gen(function* () {
          // The strict phase: m and d each sign version 1, so the ledger holds an older key of each. f never signs.
          yield* Effect.gen(function* () {
            yield* signWith(app.keys.m, app.names.m);
            yield* signWith(app.keys.d, app.names.d);
          }).pipe(
            Effect.provide(
              threeOn(
                contents,
                drawn,
                app,
                SecretsLedger.layer.pipe(Layer.provide(Layer.succeed(RemoteLedger, inner))),
              ),
            ),
          );

          // A person puts version 2 in both stores.
          yield* contents.putKey("key", keyRing(seed).key(2));
          drawn.set("2");

          // The keeping phase: each first sign of version 2 is interrupted between its keep and its Signed; then a late connect.
          const exits = yield* Effect.gen(function* () {
            const recorder = yield* Recorder.Recorder;
            const held = heldAfterKeep(yield* PublicKeys.PublicKeys);
            const slots = Layer.mergeAll(
              Layer.succeed(Recorder.Recorder, recorder),
              Layer.succeed(PublicKeys.PublicKeys, held.slot),
            );

            const all = yield* Effect.forEach(
              [
                [app.keys.m, app.names.m],
                [app.keys.d, app.names.d],
                [app.keys.f, app.names.f],
              ] as const,
              ([key, name]) => held.interrupted(signWith(key, name)),
            ).pipe(Effect.provide(threeOn(contents, drawn, app, slots)));

            yield* connect(inner);

            return all;
          }).pipe(Effect.provide(SecretsLedger.keeping));

          const of = (name: string) =>
            Effect.all({
              keys: entriesOf(inner, keysOf(name)),
              uses: entriesOf(inner, usesOf(name)),
            });

          return {
            exits,
            m: yield* of(app.names.m),
            d: yield* of(app.names.d),
            f: yield* of(app.names.f),
          };
        }),
      );

      expect(
        ran.exits.map((exit) => Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)),
        "each held sign ends interrupted, and only that",
      ).toEqual([true, true, true]);

      for (const [id, store] of [
        ["m", "memory"],
        ["d", "drawn"],
      ] as const) {
        expect(life(ran[id].keys), `${id}: one Rotated, then the new key`).toEqual([
          "PublicKey 1",
          "Rotated 2",
          "PublicKey 2",
        ]);
        expect(
          ran[id].keys[1]?.body,
          `${id}: Rotated names the store the key was kept from`,
        ).toEqual({
          _tag: "Rotated",
          name: app.names[id],
          store,
          version: "2",
        });
        expect(life(ran[id].uses), `${id}: only the strict phase's Signed`).toEqual(["Signed 1"]);
      }

      expect(life(ran.f.keys), "f: no older key, so the key alone and no Rotated").toEqual([
        "PublicKey 2",
      ]);
      expect(life(ran.f.uses), "f: the interrupted sign leaves no Signed").toEqual([]);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
