// The law of a generated key's life on the ledger (L14): a generate leaves `Generated` then `PublicKey` on the name's keys stream, under ids built from
// the version, so a resend is one entry; a rotate in one process and a first sign of its version in another leave one `Rotated`; the keeping slots
// refuse a generate before `connect`; and a read of the public keys skips `Generated`. Everything runs on a memory ledger, on every pull request.
import { expect, it } from "@effect/vitest";
import { RemoteLedger } from "@kalfa/ledger";
import { Arbitrary, Cause, Effect, Exit, Layer, Option, Predicate, type Tracer } from "effect";

import { ITEM } from "./Fetch.test-support.ts";
import {
  declareGenerated,
  generateAs,
  generateEnvironment,
  rotateAs,
  routesOf,
  signOwn,
} from "./Generate.test-support.ts";
import {
  brief,
  entriesOf,
  failureOf,
  keysOf,
  memoryLedger,
  usesOf,
  wrapped,
} from "./LedgerSlots.test-support.ts";
import * as SecretsLedger from "./LedgerSlots.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as Name from "./Name.ts";
import { acceptedNames, nameTexture, pick, SEED, watched } from "./Secrets.test-support.ts";
import * as Signature from "./Signature.ts";
import { standIn } from "./Signer.test-support.ts";

const drawn = Arbitrary.all({ names: nameTexture, algorithm: pick(Signature.all) });

/** The id of a key-life entry: its kind, then the version as `v:<version>`, as the memory store's versions are entry ids as they stand. */
const lifeId = (kind: string, version: string) => `${kind}:v:${version}`;

const BYTES = new Uint8Array([3]);

/** For each `ledger.append` span, whether its parent is the one span named `parent`. */
const appendsUnder = (spans: ReadonlyArray<Tracer.Span>, parent: string) => {
  const parents = spans.filter((span) => span.name === parent);

  return spans
    .filter((span) => span.name === "ledger.append")
    .map(
      (span) =>
        parents.length === 1 && Option.getOrUndefined(span.parent)?.spanId === parents[0]?.spanId,
    );
};

/** One process over the ledger `ledger` and the memory store's `contents`: `Secrets` with both slots strict, a stand-in `Signer`. */
const processOn = (
  ledger: RemoteLedger["Service"],
  contents: MemoryStore.Contents["Service"],
  key: ReturnType<typeof declareGenerated>,
  slots: Layer.Layer<
    Layer.Success<typeof SecretsLedger.layer>,
    never,
    RemoteLedger
  > = SecretsLedger.layer,
) =>
  generateEnvironment(
    [MemoryStore.store],
    [key],
    routesOf([key]),
    Layer.mergeAll(
      Layer.succeed(MemoryStore.Contents, contents),
      standIn().layer,
      slots.pipe(Layer.provide(Layer.succeed(RemoteLedger, ledger))),
    ),
  );

// L14. Plant: a random id for `Generated` (l2: two); `Generated` on the uses stream; its id from `rotated`; the keeping slots keep `Generated` (l4); run the
// store and the slots outside the call's span. A7's spans law cannot reach the ledger slots from its file (the layer rules), so the appends' parent is here.
it.effect.prop(
  "L14 ledger: a generate leaves Generated then PublicKey on secrets/keys/<name> under generated:v:<v> and public-key:v:<v>, Generated's body exactly its tag, name, store and version, nothing on the uses stream, each append a child of the call's span, and publicKeys skips it; a ledger that takes each append twice still holds one of each; a rotate in one process and a first sign of that version in another leave one Rotated; and on the keeping slots before connect a generate fails Unreachable and the store holds the new key",
  { texture: drawn },
  ({ texture }) =>
    Effect.gen(function* () {
      const names = acceptedNames(texture.names).map((each) => each.text);

      for (const [index, name] of names.entries()) {
        const key = declareGenerated(name, texture.algorithm);
        const label = `${name.length} characters`;

        yield* Effect.gen(function* () {
          const inner = yield* RemoteLedger;
          const contents = yield* MemoryStore.Contents;

          // (l1) one generate, or (l2) the same through a ledger that takes every append twice.
          const twice = index % 2 === 1;
          const ledger = twice ? wrapped(inner, { append: () => ({ how: "twice" }) }) : inner;

          const generating = yield* watched(
            generateAs(key, key.object).pipe(Effect.provide(processOn(ledger, contents, key))),
          );

          if (!Exit.isSuccess(generating.exit)) {
            return expect.unreachable(
              `${label}: generate failed: ${Cause.pretty(generating.exit.cause)}`,
            );
          }

          const made = generating.exit.value;

          expect(
            appendsUnder(generating.spans, "secrets.generate"),
            `${label}: each append is a child of secrets.generate`,
          ).toEqual(twice ? [true, true, true, true] : [true, true]);
          const life = (yield* entriesOf(inner, keysOf(name))).map(brief);

          expect(
            life,
            `${label}: Generated then PublicKey, each once${twice ? ", sent twice" : ""}`,
          ).toEqual([
            {
              id: lifeId("generated", made.version),
              type: "Generated",
              body: { _tag: "Generated", name, store: "memory", version: made.version },
            },
            { id: lifeId("public-key", made.version), type: "PublicKey", body: expect.anything() },
          ]);
          expect(
            yield* entriesOf(inner, usesOf(name)),
            `${label}: nothing on the uses stream`,
          ).toEqual([]);
          expect(
            yield* key.publicKeys.pipe(Effect.provide(processOn(inner, contents, key))),
            `${label}: publicKeys reads the key and skips Generated`,
          ).toEqual([made]);

          // (l3) a rotate in one process whose keep is lost, then the first sign of its version in another.
          const losing = wrapped(inner, {
            append: (call) =>
              call.type === "PublicKey" &&
              call.id === lifeId("public-key", String(Number(made.version) + 1))
                ? { how: "fail", error: failureOf("Unreachable", "the keep is lost") }
                : { how: "pass" },
          });

          const rotated = yield* watched(
            rotateAs(key, key.object).pipe(Effect.provide(processOn(losing, contents, key))),
          );

          expect(Exit.isFailure(rotated.exit), `${label}: the rotate's keep failed`).toBe(true);
          expect(
            appendsUnder(rotated.spans, "secrets.rotate"),
            `${label}: its Rotated is appended in secrets.rotate`,
          ).toEqual([true]);

          const signed = yield* signOwn(key, BYTES).pipe(
            Effect.provide(processOn(inner, contents, key)),
          );
          const after = yield* entriesOf(inner, keysOf(name));

          expect(
            after.filter((entry) => entry.type === "Rotated").map((entry) => entry.id),
            `${label}: one Rotated for the new version`,
          ).toEqual([lifeId("rotated", signed.version)]);
          expect(
            after.filter((entry) => entry.type === "PublicKey").map((entry) => entry.id),
            `${label}: and the new key is kept by the sign`,
          ).toEqual([lifeId("public-key", made.version), lifeId("public-key", signed.version)]);
        }).pipe(Effect.provide(Layer.mergeAll(memoryLedger, MemoryStore.layer())));
      }

      // (l4) the keeping slots, before any connect.
      const [name = ""] = names;
      const key = declareGenerated(name, texture.algorithm);

      yield* Effect.gen(function* () {
        const contents = yield* MemoryStore.Contents;
        const exit = yield* Effect.exit(
          generateAs(key, key.object).pipe(
            Effect.provide(
              generateEnvironment(
                [MemoryStore.store],
                [key],
                routesOf([key]),
                Layer.mergeAll(
                  Layer.succeed(MemoryStore.Contents, contents),
                  standIn().layer,
                  SecretsLedger.keeping,
                ),
              ),
            ),
          ),
        );

        expect(
          Exit.isFailure(exit)
            ? Option.map(Cause.findErrorOption(exit.cause), (error) =>
                Predicate.isTagged(error, "SecretsUnavailable") ? error.reason._tag : error._tag,
              )
            : Option.none(),
          "before connect, a generate fails Unreachable",
        ).toEqual(Option.some("Unreachable"));
        expect(
          (yield* contents.current(ITEM, Name.SecretName.make(name), texture.algorithm))._tag,
          "and the store holds the new key",
        ).toBe("Found");
      }).pipe(Effect.provide(MemoryStore.layer()));
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);
