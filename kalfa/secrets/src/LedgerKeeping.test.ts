// L9, the keeping recorder: the slots for the one signing that comes before any ledger connection, a command's own sign-in. Until `connect` it keeps
// each `Signed` fact and each kept key in memory and lets the signature come back; any other fact fails `Unreachable`. `connect` makes both slots strict,
// then sends what was kept, in order, each under the id it was given when kept.
import { expect, it } from "@effect/vitest";
import { RemoteLedger } from "@kalfa/ledger";
import { defaults, LedgerAdmission } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Context, Effect, Exit, Layer, Option, Result, Stream } from "effect";
import { fetchAs, proofFor, settings } from "./Fetch.test-support.ts";
import {
  type AppendCall,
  declared,
  type Declared,
  entriesOf,
  failureIn,
  failureOf,
  keyRing,
  keysOf,
  memoryLedger,
  type Rules,
  shapeOf,
  usesOf,
  versionOf,
  wrapped,
} from "./LedgerSlots.test-support.ts";
import * as SecretsLedger from "./LedgerSlots.ts";
import * as MemoryStore from "./MemoryStore.ts";
import { between, marker, nameTexture, SEED, watched } from "./Secrets.test-support.ts";
import * as Secrets from "./Secrets.ts";
import { objectFor, signAs } from "./Sign.test-support.ts";

/** One process whose slots keep until `connect`: `Secrets` over the memory store's `contents`, and the keeping service. */
const keepingOn = (contents: MemoryStore.Contents["Service"], app: Declared) =>
  Secrets.layer({ stores: [MemoryStore.store], declared: [app.secret, app.key], settings: settings(app.routes) }).pipe(
    Layer.provideMerge(Layer.mergeAll(Layer.succeed(MemoryStore.Contents, contents), SecretsLedger.keeping)),
  );

const sign = (app: Declared) => signAs(app.key, objectFor(app.keyName), new Uint8Array([1]));

/** Connects the keeping slots to `ledger`. */
const connect = (ledger: RemoteLedger["Service"]) =>
  SecretsLedger.Keeping.use((keeping) => keeping.connect).pipe(Effect.provideService(RemoteLedger, ledger));

/** Every stream the ledger holds. */
const streamsOf = (ledger: RemoteLedger["Service"]) => Stream.runCollect(ledger.streams("")).pipe(Effect.orDie);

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
  program: (inner: RemoteLedger["Service"], contents: MemoryStore.Contents["Service"]) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const inner = yield* RemoteLedger;
    const contents = yield* MemoryStore.Contents;

    return yield* program(inner, contents);
  }).pipe(
    Effect.provide(ledger),
    Effect.provide(MemoryStore.layer({ values: { value: "a value" }, keys: { key: keyRing(seed).key(1) } })),
  );

/** What a stream holds, by type and version, in order. */
const life = (entries: ReadonlyArray<Parameters<typeof versionOf>[0]>) =>
  entries.map((entry) => `${entry.type} ${versionOf(entry)}`);

// L9. Plant: make the id at the flush, not when kept (k3: two Signed); keep every fact before connect (k4); stay keeping after connect (k5); stop the
// flush at the first refusal (k6).
it.effect.prop(
  "L9 keeping: before connect a sign succeeds and appends nothing, a fetch fails Unreachable; connect sends the key then each Signed once, under the id each got when kept, again after a lost answer; after connect every use is strict; a refusal at connect drops only its entry and shows on secrets.connect",
  { names: nameTexture, seed: marker, text: marker, signs: between(1, 3) },
  ({ names, seed, text, signs }) =>
    Effect.gen(function* () {
      const app = declared(names.segments.join("/"));
      const signed = Array.from({ length: signs }, () => "Signed 1");

      const signAll = Effect.forEach(Array.from({ length: signs }), () => sign(app), { discard: true });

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
          const lost: Rules = { append: () => ({ how: "lost", error: failureOf("Unreachable", text) }) };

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
      ).toEqual([...k3.calls.slice(0, signs + 1), ...k3.calls.slice(0, signs + 1)].map((call) => call.id));

      // (k4) A fetch before connect fails Unreachable and gives no value.
      const k4 = yield* inWorld(seed, memoryLedger, (inner, contents) =>
        Effect.gen(function* () {
          const exit = yield* Effect.exit(
            fetchAs(app.secret, proofFor(app.secretName)).pipe(Effect.provide(keepingOn(contents, app))),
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
            append: () => (broken ? { how: "fail", error: failureOf("StorageFailed", text) } : { how: "pass" }),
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
      expect(Option.map(failureIn(k5.exit), shapeOf), "k5: a sign on a failing ledger fails").toEqual(
        Option.some({ tag: "SecretsUnavailable", reason: "StorageFailed" }),
      );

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
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);
