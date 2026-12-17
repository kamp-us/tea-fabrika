// The laws of `@kalfa/secrets/ledger` (ticket 2107) on one process at a time: L1 the entries a use leaves, L2 a Ledger that cannot answer, L3 a Ledger
// that refuses, L4 a broken key row, L6 old keys read by a new process, L7 the spans, L8 the stamps, L10 the ids a version gives, L11 no value in any
// entry. Each runs on `@kalfa/ledger/memory`, handed in as the `RemoteLedger`, sometimes through a wrapper made from the Ledger's root API. L5, two
// `Rotated` at most one, is `LedgerRotated.test.ts`; L9, the keeping recorder, is `LedgerKeeping.test.ts`.
import { expect, it } from "@effect/vitest";
import {
  AdmissionRefused,
  defaults,
  EntryId,
  IdReused,
  LedgerAdmission,
  LedgerMiddleware,
  RemoteLedger,
  TooBig,
} from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Arbitrary, Context, Effect, Exit, Layer, Option, Predicate, Result, Schema } from "effect";
import { Base64, Base64Url, Hex } from "effect/encoding";

import * as Errors from "./Errors.ts";
import { fetchAs, proofFor, settings } from "./Fetch.test-support.ts";
import {
  type AppendCall,
  brief,
  bugs,
  declared,
  died,
  drawnVersions,
  entriesOf,
  FAILURE_KINDS,
  failureIn,
  failureOf,
  keyRing,
  keysOf,
  type KeyRing,
  memoryLedger,
  type Rules,
  shapeOf,
  sizedLedger,
  spkiText,
  startOn,
  typesOf,
  usesOf,
  versionOf,
  world,
  wrapped,
} from "./LedgerSlots.test-support.ts";
import * as SecretsLedger from "./LedgerSlots.ts";
import * as MemoryStore from "./MemoryStore.ts";
import {
  between,
  findable,
  marker,
  nameTexture,
  needles,
  pick,
  SEED,
  showsAny,
  valueClasses,
  valueTexture,
  watched,
} from "./Secrets.test-support.ts";
import * as Secrets from "./Secrets.ts";
import { objectFor, signAs } from "./Sign.test-support.ts";
import { bytesClasses, bytesTexture } from "./Signer.test-support.ts";
import * as Signer from "./Signer.ts";

/** The name a run draws: its segments joined, as every name law makes it. */
const nameOf = (
  texture: typeof nameTexture extends Arbitrary.Arbitrary<infer A> ? A : never,
): string => texture.segments.join("/");

/** The fetch and the sign of an app, with proofs for the right objects, and either one by its kind with its answer dropped. */
const uses = (app: ReturnType<typeof declared>, bytes: Uint8Array = new Uint8Array([1])) => {
  const fetch = fetchAs(app.secret, proofFor(app.secretName));
  const sign = signAs(app.key, objectFor(app.keyName), bytes);

  return {
    fetch,
    sign,
    run: (kind: "fetch" | "sign") =>
      kind === "fetch" ? Effect.asVoid(fetch) : Effect.asVoid(sign),
  };
};

/** Catches a refusal by its reason, as a caller does, with the literal tag `catchReason` takes. */
const catchRefused =
  (reason: "AdmissionRefused" | "TooBig" | "IdReused") =>
  <R>(
    use: Effect.Effect<
      void,
      Errors.SecretMissing | Errors.SecretsUnavailable | Errors.SecretsRefused,
      R
    >,
  ) => {
    const caught = () => Effect.succeed("caught" as const);

    switch (reason) {
      case "AdmissionRefused":
        return use.pipe(Effect.catchReason("SecretsRefused", "AdmissionRefused", caught));
      case "TooBig":
        return use.pipe(Effect.catchReason("SecretsRefused", "TooBig", caught));
      case "IdReused":
        return use.pipe(Effect.catchReason("SecretsRefused", "IdReused", caught));
    }
  };

const isUnavailable = Schema.is(Errors.SecretsUnavailable);

const isRefused = Schema.is(Errors.SecretsRefused);

const isLedgerRefusal = Schema.is(Schema.Union([AdmissionRefused, TooBig, IdReused]));

/** The body of a fact entry, as the plan says: exactly its tag, name, store and version. */
const factBody = (
  tag: "Fetched" | "Signed" | "Rotated",
  name: string,
  version: number | string,
) => ({
  _tag: tag,
  name,
  store: "memory",
  version: String(version),
});

/** The body of a key entry: its name, version, algorithm and SPKI in base64url. */
const keyBody = (name: string, version: number, ring: KeyRing) => ({
  name,
  version: String(version),
  algorithm: "rsaPkcs1v15Sha256",
  spki: spkiText(ring.key(version)),
});

const USE_ID = /^(fetched|signed):[0-9a-f]{32}$/u;

// ---- L1

const OPS = ["fetch", "sign", "put"] as const;

type Op = (typeof OPS)[number];

/** What a run of ops leaves on a name's streams, by the model: one `Fetched` per fetch, one `Signed` per sign, and a key's life on the keys stream. */
const expected = (app: ReturnType<typeof declared>, ops: ReadonlyArray<Op>, ring: KeyRing) => {
  const fetched: Array<unknown> = [];
  const signed: Array<unknown> = [];
  const keys: Array<{ readonly id: string; readonly type: string; readonly body: unknown }> = [];
  const kept: Array<number> = [];
  let current = 1;

  for (const op of ops) {
    if (op === "fetch") {
      fetched.push(factBody("Fetched", app.secretName, 1));
    }

    if (op === "put") {
      current += 1;
    }

    if (op === "sign") {
      if (!kept.includes(current)) {
        if (kept.length > 0) {
          keys.push({
            id: `rotated:v:${current}`,
            type: "Rotated",
            body: factBody("Rotated", app.keyName, current),
          });
        }

        keys.push({
          id: `public-key:v:${current}`,
          type: "PublicKey",
          body: keyBody(app.keyName, current, ring),
        });
        kept.push(current);
      }

      signed.push(factBody("Signed", app.keyName, current));
    }
  }

  return { fetched, signed, keys };
};

/** Runs the ops in one process whose slots reach the ledger through `rules`, and reads what each stream holds after. */
const runOps = (
  app: ReturnType<typeof declared>,
  ops: ReadonlyArray<Op>,
  ring: KeyRing,
  rules: Rules,
) =>
  Effect.gen(function* () {
    const inner = yield* RemoteLedger;
    const contents = yield* MemoryStore.Contents;
    const use = uses(app);
    let current = 1;

    yield* Effect.gen(function* () {
      for (const op of ops) {
        if (op === "fetch") {
          yield* use.fetch;
        }

        if (op === "sign") {
          yield* use.sign;
        }

        if (op === "put") {
          current += 1;
          yield* contents.putKey("key", ring.key(current));
        }
      }
    }).pipe(Effect.provide(startOn(wrapped(inner, rules), contents, app)));

    const read = {
      fetched: yield* entriesOf(inner, usesOf(app.secretName)),
      signed: yield* entriesOf(inner, usesOf(app.keyName)),
      keys: yield* entriesOf(inner, keysOf(app.keyName)),
      secretKeys: yield* entriesOf(inner, keysOf(app.secretName)),
    };

    // A proof for another object dies before any store is asked, so nothing more is appended.
    const denied = [
      Effect.asVoid(fetchAs(app.secret, proofFor(app.keyName))),
      Effect.asVoid(signAs(app.key, objectFor(app.secretName), new Uint8Array([1]))),
    ];

    for (const each of denied) {
      expect(
        died(yield* Effect.exit(each.pipe(Effect.provide(startOn(inner, contents, app))))),
        "a denied use dies",
      ).toBe(true);
    }

    const after = [
      ...(yield* entriesOf(inner, usesOf(app.secretName))),
      ...(yield* entriesOf(inner, usesOf(app.keyName))),
      ...(yield* entriesOf(inner, keysOf(app.keyName))),
    ];

    return { read, after };
  }).pipe(Effect.provide(world("a value", ring.key(1))));

// L1. Plant: a constant use id per name (two uses, one entry); the key and `Rotated` on the uses stream; `Rotated` after the keep; a body with an
// extra key; a use recorded before the proof is checked.
it.effect.prop(
  "L1 entries: a fetch leaves one Fetched and a sign one Signed on the name's uses stream, a first sign of a version leaves PublicKey on its keys stream and Rotated before it when an older one is kept, each body is the fact's own encoding, a resending transport leaves one of each, and a denied use leaves nothing",
  {
    names: nameTexture,
    seed: marker,
    ops: Arbitrary.array(pick(OPS), { minLength: 1, maxLength: 6 }),
  },
  ({ names, seed, ops }) =>
    Effect.gen(function* () {
      const app = declared(nameOf(names));
      const ring = keyRing(seed);
      const want = expected(app, ops, ring);

      const runs: ReadonlyArray<readonly [string, Rules]> = [
        ["plain", {}],
        ["sent twice", { append: () => ({ how: "twice" }) }],
      ];

      for (const [label, rules] of runs) {
        const { read, after } = yield* runOps(app, ops, ring, rules);
        const all = [...read.fetched, ...read.signed, ...read.keys];

        expect(
          read.fetched.map((each) => each.body),
          `${label}: one Fetched for each fetch`,
        ).toEqual(want.fetched);
        expect(
          read.fetched.map((each) => each.type),
          `${label}: typed by its tag`,
        ).toEqual(want.fetched.map(() => "Fetched"));
        expect(
          read.signed.map((each) => each.body),
          `${label}: one Signed for each sign`,
        ).toEqual(want.signed);
        expect(
          read.signed.map((each) => each.type),
          `${label}: typed by its tag`,
        ).toEqual(want.signed.map(() => "Signed"));
        expect(read.keys.map(brief), `${label}: the keys stream, in order`).toEqual(want.keys);
        expect(read.secretKeys, `${label}: a fetch writes nothing on the keys stream`).toEqual([]);
        expect(
          [...read.fetched, ...read.signed].filter((each) => !USE_ID.test(each.id)),
          `${label}: each use's id is its kind and 32 hex digits`,
        ).toEqual([]);
        expect(
          new Set(all.map((each) => `${each.stream} ${each.id}`)).size,
          `${label}: no two entries share an id`,
        ).toBe(all.length);
        expect(after.length, `${label}: a denied use appends nothing`).toBe(all.length);
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// ---- L2

/** Where a Ledger failure is met: the plan's class (w). Each passes every step before it and reaches only its own. */
const WHERE = [
  "Fetched append",
  "keys read",
  "Rotated append",
  "PublicKey append",
  "Signed append",
] as const;

type Where = (typeof WHERE)[number];

/** The rules that fail at `where`, and the use that reaches it. */
const failAt = (where: Where, keysStream: string, failure: ReturnType<typeof failureOf>): Rules =>
  where === "keys read"
    ? { read: (stream) => (stream === keysStream ? failure : undefined) }
    : {
        append: (call: AppendCall) =>
          `${call.type} append` === where ? { how: "fail", error: failure } : { how: "pass" },
      };

/** The keys stream's types once the failure at `where` stopped the sign: the steps before it, and none after. */
const KEYS_AFTER: Record<Where, ReadonlyArray<string>> = {
  "Fetched append": ["PublicKey"],
  "keys read": ["PublicKey"],
  "Rotated append": ["PublicKey"],
  "PublicKey append": ["PublicKey", "Rotated"],
  "Signed append": ["PublicKey", "Rotated", "PublicKey"],
};

// L2. Plant: map `BadRow` to `StorageFailed`; wrap a Ledger failure in `RecordFailed`; return the value when the `Fetched` append fails; append
// `Signed` after a failed keep.
it.effect.prop(
  "L2 unavailable: a Ledger failure at each append and at the keys read gives SecretsUnavailable with that very failure as its reason and cause, catchReason takes BadRow alone, no value or signature comes back, and nothing after the failing step is appended",
  { names: nameTexture, seed: marker, text: marker },
  ({ names, seed, text }) =>
    Effect.gen(function* () {
      for (const where of WHERE) {
        for (const kind of FAILURE_KINDS) {
          const label = `${kind} at the ${where}`;
          const app = declared(nameOf(names));
          const ring = keyRing(seed);
          const failure = failureOf(kind, text);

          const ran = yield* Effect.gen(function* () {
            const inner = yield* RemoteLedger;
            const contents = yield* MemoryStore.Contents;

            // Version 1 is kept, then a person puts version 2: the next first sign reads, records Rotated, keeps and records Signed.
            yield* uses(app).sign.pipe(Effect.provide(startOn(inner, contents, app)));
            yield* contents.putKey("key", ring.key(2));

            const use = uses(app).run(where === "Fetched append" ? "fetch" : "sign");
            const ledger = wrapped(inner, failAt(where, keysOf(app.keyName), failure));
            const exit = yield* Effect.exit(
              use.pipe(Effect.provide(startOn(ledger, contents, app))),
            );

            const caught = yield* Effect.exit(
              use.pipe(
                Effect.catchReason("SecretsUnavailable", "BadRow", () =>
                  Effect.succeed("caught" as const),
                ),
                Effect.provide(startOn(ledger, contents, app)),
              ),
            );

            return {
              exit,
              caught,
              fetched: yield* entriesOf(inner, usesOf(app.secretName)),
              signed: yield* entriesOf(inner, usesOf(app.keyName)),
              keys: yield* entriesOf(inner, keysOf(app.keyName)),
            };
          }).pipe(Effect.provide(world("a value", ring.key(1))));

          const error = failureIn(ran.exit);

          expect(Exit.isFailure(ran.exit), `${label}: no value or signature`).toBe(true);
          expect(
            Option.map(error, shapeOf),
            `${label}: SecretsUnavailable, for the Ledger's failure`,
          ).toEqual(Option.some({ tag: "SecretsUnavailable", reason: kind }));

          const found = Option.getOrUndefined(error);

          if (isUnavailable(found)) {
            expect(found.reason, `${label}: the very failure`).toBe(failure);
            expect(found.cause, `${label}: the cause is the reason`).toBe(failure);
          } else {
            expect.fail(`${label}: a SecretsUnavailable`);
          }

          if (kind === "BadRow") {
            expect(
              Exit.isSuccess(ran.caught) && ran.caught.value,
              `${label}: caught by its reason`,
            ).toBe("caught");
          } else {
            expect(
              Option.map(failureIn(ran.caught), shapeOf),
              `${label}: not caught as BadRow`,
            ).toEqual(Option.some({ tag: "SecretsUnavailable", reason: kind }));
          }

          expect(ran.fetched, `${label}: no Fetched`).toEqual([]);
          expect(typesOf(ran.signed), `${label}: only the first sign's Signed`).toEqual(["Signed"]);
          expect(
            typesOf(ran.keys),
            `${label}: the steps before the failure, and none after`,
          ).toEqual(KEYS_AFTER[where]);
        }
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// ---- L3

/** An admission that refuses every entry on a stream of Secrets'. */
class RefuseSecrets extends Context.Service<RefuseSecrets, LedgerAdmission.LedgerAdmission>()(
  "@kalfa/secrets/test/RefuseSecrets",
) {}

const refusing = MemoryLedger.layer(defaults, [RefuseSecrets]).pipe(
  Layer.provide(
    Layer.succeed(RefuseSecrets, {
      admit: (entry) =>
        entry.stream.startsWith("secrets/") ? Result.fail("no secrets here") : Result.void,
    }),
  ),
);

// L3. Plant: a refusal mapped to `SecretsUnavailable`; `BadEntry` mapped to `SecretsRefused`; the value returned after a refused `Fetched`.
it.effect.prop(
  "L3 refused: an admission that refuses, an entry over the size limit, and a Rotated under its id with another body each give SecretsRefused with that refusal as its reason and cause, catchReason takes it by its reason, no value or signature comes back, and a bad entry or a moved head dies",
  { names: nameTexture, seed: marker, limit: between(1, 60) },
  ({ names, seed, limit }) =>
    Effect.gen(function* () {
      const app = declared(nameOf(names));
      const ring = keyRing(seed);
      const contentsOf = MemoryStore.layer({
        values: { value: "a value" },
        keys: { key: ring.key(1) },
      });

      const cases = [
        { id: "admission, fetch", ledger: refusing, use: "fetch", reason: "AdmissionRefused" },
        { id: "admission, sign", ledger: refusing, use: "sign", reason: "AdmissionRefused" },
        {
          id: "too big, fetch",
          ledger: sizedLedger(limit),
          use: "fetch",
          reason: "TooBig",
        },
        {
          id: "too big, sign",
          ledger: sizedLedger(limit),
          use: "sign",
          reason: "TooBig",
        },
      ] as const;

      for (const each of cases) {
        const ran = yield* Effect.gen(function* () {
          const inner = yield* RemoteLedger;
          const contents = yield* MemoryStore.Contents;
          const use = uses(app).run(each.use);
          const exit = yield* Effect.exit(use.pipe(Effect.provide(startOn(inner, contents, app))));
          const caught = yield* Effect.exit(
            catchRefused(each.reason)(use).pipe(Effect.provide(startOn(inner, contents, app))),
          );

          return { exit, caught };
        }).pipe(Effect.provide(Layer.mergeAll(each.ledger, contentsOf)));

        refusedBy(each.id, ran.exit, each.reason);
        expect(
          Exit.isSuccess(ran.caught) && ran.caught.value,
          `${each.id}: caught by its reason`,
        ).toBe("caught");
      }

      // A Rotated for version 2 is already kept under its id with another store: the sign's own Rotated is refused as IdReused.
      const reused = yield* Effect.gen(function* () {
        const inner = yield* RemoteLedger;
        const contents = yield* MemoryStore.Contents;

        yield* uses(app).sign.pipe(Effect.provide(startOn(inner, contents, app)));
        yield* inner.append(keysOf(app.keyName), EntryId.make("rotated:v:2"), {
          type: "Rotated",
          body: { _tag: "Rotated", name: app.keyName, store: "other", version: "2" },
        });
        yield* contents.putKey("key", ring.key(2));

        return yield* Effect.exit(
          uses(app).sign.pipe(Effect.provide(startOn(inner, contents, app))),
        );
      }).pipe(Effect.provide(world("a value", ring.key(1))));

      refusedBy("id reused", reused, "IdReused");

      // A bad entry or a moved head is Secrets' own bug: the use dies.
      for (const bug of bugs()) {
        for (const kind of ["fetch", "sign"] as const) {
          const exit = yield* Effect.gen(function* () {
            const inner = yield* RemoteLedger;
            const contents = yield* MemoryStore.Contents;
            const ledger = wrapped(inner, { append: () => ({ how: "fail", error: bug }) });

            return yield* Effect.exit(
              uses(app)
                .run(kind)
                .pipe(Effect.provide(startOn(ledger, contents, app))),
            );
          }).pipe(Effect.provide(world("a value", ring.key(1))));

          expect(died(exit), `${bug._tag} at a ${kind}: dies`).toBe(true);
        }
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

/** Checks a use was refused for `reason`: no value, `SecretsRefused` whose reason and cause are the Ledger's refusal. */
const refusedBy = (label: string, exit: Exit.Exit<unknown, unknown>, reason: string) => {
  const error = Option.getOrUndefined(failureIn(exit));

  expect(Exit.isFailure(exit), `${label}: no value or signature`).toBe(true);
  expect(shapeOf(error), `${label}: SecretsRefused, for the Ledger's refusal`).toEqual({
    tag: "SecretsRefused",
    reason,
  });

  if (isRefused(error)) {
    expect(error.cause, `${label}: the cause is the reason`).toBe(error.reason);
    expect(isLedgerRefusal(error.reason), `${label}: the Ledger's own class`).toBe(true);
  } else {
    expect.fail(`${label}: a SecretsRefused`);
  }
};

// ---- L4

/** The plan's class (b): a key row that does not decode, one under another id, and one that names another secret. */
const BAD_ROWS = ["does not decode", "another id", "another secret"] as const;

// L4. Plant: skip a body that does not decode; take a key under any id; skip the name check.
it.effect.prop(
  "L4 bad rows: a key entry that does not decode, sits under another id or names another secret makes a first sign and publicKeys fail SecretsUnavailable with BadRow, and an entry of another type on the keys stream is skipped",
  { names: nameTexture, seed: marker, other: between(3, 99) },
  ({ names, seed, other }) =>
    Effect.gen(function* () {
      const app = declared(nameOf(names));
      const ring = keyRing(seed);
      const good = keyBody(app.keyName, 1, ring);

      const rows = {
        "does not decode": { id: "public-key:v:1", body: { name: app.keyName, version: "1" } },
        "another id": { id: `public-key:v:${other}`, body: good },
        "another secret": { id: "public-key:v:1", body: { ...good, name: `${app.keyName}/other` } },
      } as const;

      for (const bad of BAD_ROWS) {
        const ran = yield* Effect.gen(function* () {
          const inner = yield* RemoteLedger;
          const contents = yield* MemoryStore.Contents;
          const row = rows[bad];

          yield* inner.append(keysOf(app.keyName), EntryId.make(row.id), {
            type: "PublicKey",
            body: row.body,
          });

          const sign = yield* Effect.exit(
            uses(app).sign.pipe(Effect.provide(startOn(inner, contents, app))),
          );
          const read = yield* Effect.exit(
            app.key.publicKeys.pipe(Effect.provide(startOn(inner, contents, app))),
          );

          return { sign, read };
        }).pipe(Effect.provide(world("a value", ring.key(1))));

        const exits: ReadonlyArray<readonly [string, Exit.Exit<unknown, unknown>]> = [
          ["a first sign", ran.sign],
          ["publicKeys", ran.read],
        ];

        for (const [what, exit] of exits) {
          expect(Option.map(failureIn(exit), shapeOf), `${bad}: ${what} fails with BadRow`).toEqual(
            Option.some({ tag: "SecretsUnavailable", reason: "BadRow" }),
          );
        }
      }

      // An entry of another type is not read as a key.
      const skipped = yield* Effect.gen(function* () {
        const inner = yield* RemoteLedger;
        const contents = yield* MemoryStore.Contents;

        yield* inner.append(keysOf(app.keyName), EntryId.make("note:1"), {
          type: "Note",
          body: "not a key",
        });
        yield* uses(app).sign.pipe(Effect.provide(startOn(inner, contents, app)));

        return yield* app.key.publicKeys.pipe(Effect.provide(startOn(inner, contents, app)));
      }).pipe(Effect.provide(world("a value", ring.key(1))));

      expect(
        skipped.map((each) => each.version),
        "another type is skipped",
      ).toEqual(["1"]);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// ---- L6

// L6. Plant: read the keys from the process's memory, not the ledger; keep only the newest key.
it.effect.prop(
  "L6 old keys: after a sign with key 1, a new key 2 and a sign with it, a new process reads both public keys from the ledger, newest first, and the first signature checks with key 1's",
  { names: nameTexture, seed: marker, bytes: bytesTexture },
  ({ names, seed, bytes }) =>
    Effect.gen(function* () {
      const app = declared(nameOf(names));
      const ring = keyRing(seed);
      const signed = bytesClasses(bytes)[1]?.bytes ?? new Uint8Array([1]);

      const ran = yield* Effect.gen(function* () {
        const inner = yield* RemoteLedger;
        const contents = yield* MemoryStore.Contents;
        const first = yield* uses(app, signed).sign.pipe(
          Effect.provide(startOn(inner, contents, app)),
        );

        yield* contents.putKey("key", ring.key(2));
        yield* uses(app, signed).sign.pipe(Effect.provide(startOn(inner, contents, app)));

        // A store that holds nothing now: the keys can only come from the ledger.
        const empty = yield* Effect.service(MemoryStore.Contents).pipe(
          Effect.provide(MemoryStore.layer()),
        );
        const keys = yield* app.key.publicKeys.pipe(Effect.provide(startOn(inner, empty, app)));

        return { first, keys };
      }).pipe(Effect.provide(world("a value", ring.key(1))));

      expect(
        ran.keys.map((each) => each.version),
        "both keys, newest first",
      ).toEqual(["2", "1"]);
      expect(Hex.encode(ran.keys[1]?.spki ?? new Uint8Array(0)), "version 1 is key 1's").toBe(
        Hex.encode(ring.key(1).spki),
      );

      const old = ran.keys[1];

      if (old === undefined) {
        return expect.fail("version 1 is read");
      }

      const checks = yield* Signer.Signer.use((signer) =>
        signer.verify(old, ran.first.signature, signed),
      ).pipe(Effect.provide(ring.signer));

      expect(checks, "the first signature checks with it").toBe(true);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// ---- L7

// L7. Plant: record in a forked fiber; run the append under `Effect.withParentSpan` of the layer's span.
it.effect.prop(
  "L7 spans: each ledger.append is a child of secrets.fetch or secrets.sign, and each ledger.read a child of secrets.sign or secrets.public-keys",
  { names: nameTexture, seed: marker },
  ({ names, seed }) =>
    Effect.gen(function* () {
      const app = declared(nameOf(names));
      const ring = keyRing(seed);

      const { spans } = yield* Effect.gen(function* () {
        const inner = yield* RemoteLedger;
        const contents = yield* MemoryStore.Contents;

        return yield* watched(
          Effect.gen(function* () {
            yield* uses(app).fetch;
            yield* uses(app).sign;
            yield* contents.putKey("key", ring.key(2));
            yield* uses(app).sign;
            yield* app.key.publicKeys;
          }).pipe(Effect.provide(startOn(inner, contents, app))),
        );
      }).pipe(Effect.provide(world("a value", ring.key(1))));

      const parentOf = (span: (typeof spans)[number]) =>
        Option.match(span.parent, {
          onNone: () => "none",
          onSome: (parent) =>
            spans.find((each) => each.spanId === parent.spanId)?.name ?? "outside",
        });

      const appends = spans.filter((span) => span.name === "ledger.append").map(parentOf);
      const reads = spans.filter((span) => span.name === "ledger.read").map(parentOf);

      expect(
        appends,
        "the appends: Fetched, then the first sign's key and Signed, then Rotated, key and Signed",
      ).toEqual([
        "secrets.fetch",
        "secrets.sign",
        "secrets.sign",
        "secrets.sign",
        "secrets.sign",
        "secrets.sign",
      ]);
      expect(reads, "the reads: each first sign, then publicKeys").toEqual([
        "secrets.sign",
        "secrets.sign",
        "secrets.public-keys",
      ]);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// ---- L8

/** A stand-in for Identity's stamp: it fills its slot with the text it was given. */
class SenderStamp extends LedgerMiddleware.Service<SenderStamp>()(
  "@kalfa/secrets/test/SenderStamp",
  {
    slot: "sender",
  },
) {}

// L8. Plant: add `at` to a body; send `metadata: { sender }`.
it.effect.prop(
  "L8 stamps: Secrets sends no metadata, so each entry carries only the stamp a wrapped ledger fills, and no body holds who or when",
  { names: nameTexture, seed: marker, sender: marker },
  ({ names, seed, sender }) =>
    Effect.gen(function* () {
      const app = declared(nameOf(names));
      const ring = keyRing(seed);

      const entries = (stamped: boolean) =>
        Effect.gen(function* () {
          const inner = yield* RemoteLedger;
          const contents = yield* MemoryStore.Contents;
          const ledger = stamped
            ? yield* Effect.service(RemoteLedger).pipe(
                Effect.provide(
                  LedgerMiddleware.wrapRemote(SenderStamp).pipe(
                    Layer.provide(
                      Layer.mergeAll(
                        Layer.succeed(RemoteLedger, inner),
                        LedgerMiddleware.layer(
                          SenderStamp,
                          Effect.succeed(() => Option.some(sender)),
                        ),
                      ),
                    ),
                  ),
                ),
              )
            : inner;

          yield* Effect.gen(function* () {
            yield* uses(app).fetch;
            yield* uses(app).sign;
            yield* contents.putKey("key", ring.key(2));
            yield* uses(app).sign;
          }).pipe(Effect.provide(startOn(ledger, contents, app)));

          return [
            ...(yield* entriesOf(inner, usesOf(app.secretName))),
            ...(yield* entriesOf(inner, usesOf(app.keyName))),
            ...(yield* entriesOf(inner, keysOf(app.keyName))),
          ];
        }).pipe(Effect.provide(world("a value", ring.key(1))));

      const plain = yield* entries(false);
      const stamped = yield* entries(true);

      expect(plain.length, "every use left its entries").toBe(6);
      expect(
        plain.map((each) => each.metadata),
        "Secrets sends no metadata",
      ).toEqual(plain.map(() => ({})));
      expect(
        stamped.map((each) => each.metadata),
        "each entry carries the stamp's slot",
      ).toEqual(stamped.map(() => ({ sender })));
      expect(
        [...plain, ...stamped].filter(
          (each) =>
            !Predicate.isObject(each.body) ||
            Object.keys(each.body).some(
              (key) => !["_tag", "name", "store", "version", "algorithm", "spki"].includes(key),
            ),
        ),
        "no body holds who or when",
      ).toEqual([]);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// ---- L10

const ID_CHARS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.:-"];

/** The plan's class (v): a version that is an entry id, one with a space, `=`, `/` or a letter past ASCII, the same with `_` in that place, the longest
 *  encoding, a version that reads `b:` and another's encoding, and a pair one character apart. */
const versionTexture = Arbitrary.all({
  plain: Arbitrary.array(pick(ID_CHARS), { minLength: 1, maxLength: 100 }),
  odd: pick([" ", "=", "/", "é", "😀"]),
  at: between(0, 40),
});

/** Whether a version is an entry id as it stands, and so is kept under `v:` and itself: the format the plan names. */
const fitsAnId = (version: string): boolean => /^[A-Za-z0-9_.:-]{1,253}$/u.test(version);

/** The versions of every class, each different from the others. */
const versionClasses = (
  texture: typeof versionTexture extends Arbitrary.Arbitrary<infer A> ? A : never,
) => {
  const plain = texture.plain.join("");
  const odd = `${plain.slice(0, texture.at)}${texture.odd}`;

  return [
    { id: "plain", version: plain },
    { id: "a character past the id alphabet", version: odd },
    { id: "the same, with _ in its place", version: odd.replace(texture.odd, "_") },
    { id: "the longest encoding", version: "😀".repeat(64) },
    { id: "another's encoding, marked", version: `b:${Base64Url.encode(odd)}` },
    {
      id: "one character apart",
      version: `${plain.slice(0, -1)}${plain.endsWith("a") ? "b" : "a"}`,
    },
  ].map((each) => ({ ...each, plain: fitsAnId(each.version) }));
};

// L10. Plant: drop the `v:`/`b:` marker (a version `b:<x>` meets another's encoding); escape by replacing bad characters with `_` (two versions meet).
it.effect.prop(
  "L10 version ids: a version that fits an entry id is kept under public-key:v:<version>, any other under a valid id of its own, and no two versions, Rotated and PublicKey, ever share an id",
  { names: nameTexture, versions: versionTexture },
  ({ names, versions }) =>
    Effect.gen(function* () {
      const app = declared(nameOf(names));
      const drawn = drawnVersions();
      const classes = versionClasses(versions).filter(
        (each, at, all) => all.findIndex((other) => other.version === each.version) === at,
      );

      const ran = yield* Effect.gen(function* () {
        const inner = yield* RemoteLedger;
        const exits: Array<Exit.Exit<unknown, unknown>> = [];

        yield* Effect.gen(function* () {
          for (const each of classes) {
            drawn.set(each.version);
            exits.push(yield* Effect.exit(uses(app).sign));
          }
        }).pipe(
          Effect.provide(
            Secrets.layer({
              stores: [drawn.store],
              declared: [app.key],
              settings: settings([{ name: app.keyName, store: "drawn", item: "key" }]),
            }).pipe(
              Layer.provide(
                SecretsLedger.layer.pipe(Layer.provide(Layer.succeed(RemoteLedger, inner))),
              ),
            ),
          ),
        );

        return { exits, keys: yield* entriesOf(inner, keysOf(app.keyName)) };
      }).pipe(Effect.provide(memoryLedger));

      expect(
        ran.exits.map((exit, at) =>
          Exit.isSuccess(exit)
            ? "signed"
            : `${classes[at]?.id}: ${JSON.stringify(Option.map(failureIn(exit), shapeOf))}`,
        ),
        "every version signs",
      ).toEqual(classes.map(() => "signed"));

      const keys = ran.keys.filter((each) => each.type === "PublicKey");
      const rotated = ran.keys.filter((each) => each.type === "Rotated");

      expect(keys.map(versionOf), "one key for each version, in order").toEqual(
        classes.map((each) => each.version),
      );
      expect(rotated.length, "a Rotated for each version after the first").toBe(classes.length - 1);

      for (const [at, each] of classes.entries()) {
        const id = keys[at]?.id ?? "";

        if (each.plain) {
          expect(id, `${each.id}: plain`).toBe(`public-key:v:${each.version}`);
        } else {
          expect(id.startsWith("public-key:v:"), `${each.id}: not marked plain`).toBe(false);
        }
      }

      const ids = ran.keys.map((each) => each.id);

      expect(new Set(ids).size, "no two entries share an id").toBe(ids.length);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// ---- L11

// L11, at 100 runs: each run puts and fetches a 64 KB value. Plant: put the signature's length and first byte in `Signed`; put the value's fingerprint in `Fetched`.
it.effect.prop(
  "L11 leak: no entry, body or metadata, holds a fetched value, the signed bytes or the signature, in any form a search looks for",
  { names: nameTexture, seed: marker, values: valueTexture, bytes: bytesTexture },
  ({ names, seed, values, bytes }) =>
    Effect.gen(function* () {
      const app = declared(nameOf(names));
      const ring = keyRing(seed);
      const held = findable(valueClasses(values));
      const signedClasses = bytesClasses(bytes);

      const ran = yield* Effect.gen(function* () {
        const inner = yield* RemoteLedger;
        const contents = yield* MemoryStore.Contents;
        const signatures: Array<Uint8Array> = [];

        yield* Effect.gen(function* () {
          for (const value of held) {
            yield* contents.put("value", value.text);
            yield* uses(app).fetch;
          }

          for (const each of signedClasses) {
            signatures.push((yield* uses(app, each.bytes).sign).signature);
          }
        }).pipe(Effect.provide(startOn(inner, contents, app)));

        const entries = [
          ...(yield* entriesOf(inner, usesOf(app.secretName))),
          ...(yield* entriesOf(inner, usesOf(app.keyName))),
          ...(yield* entriesOf(inner, keysOf(app.keyName))),
        ];

        return { entries, signatures };
      }).pipe(Effect.provide(world("a value", ring.key(1))));

      expect(ran.entries.length, "every use left its entry").toBe(
        held.length + signedClasses.length + 1,
      );

      const texts = ran.entries.map((entry) =>
        JSON.stringify({ body: entry.body, metadata: entry.metadata }),
      );
      const signatureNeedles = ran.signatures.flatMap((signature) => [
        Base64.encode(signature),
        Base64Url.encode(signature),
        Hex.encode(signature),
      ]);

      expect(showsAny(texts, held.flatMap(needles)), "no value").toEqual([]);
      expect(
        showsAny(
          texts,
          signedClasses
            .filter((each) => each.core !== "")
            .flatMap((each) => [each.core, Base64.encode(each.core)]),
        ),
        "no signed bytes",
      ).toEqual([]);
      expect(showsAny(texts, signatureNeedles), "no signature").toEqual([]);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
