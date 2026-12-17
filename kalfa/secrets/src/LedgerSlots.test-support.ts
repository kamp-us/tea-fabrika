// What the laws of `@kalfa/secrets/ledger` share (ticket 2107): a memory ledger and the wrappers around it (fail, refuse, lose an answer, send twice,
// yield), the stores and processes the laws start over one ledger, the readers of a name's two streams, and the small tools for an exit. Each wrapper
// is built from the Ledger's root API only, as a real transport would be.
import {
  BadEntry,
  BadRow,
  type Entry,
  type EntryId,
  type Failure,
  type Refusal,
  RemoteLedger,
  Revision,
  RevisionConflict,
  StorageFailed,
  Unreachable,
} from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Cause, Effect, Exit, Layer, Option, Predicate, Redacted, Schema, Stream } from "effect";
import { Base64Url } from "effect/encoding";

import { declare, memoryRoute, type Route, settings } from "./Fetch.test-support.ts";
import * as SecretsLedger from "./LedgerSlots.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as Name from "./Name.ts";
import { quoting } from "./Secrets.test-support.ts";
import * as Secrets from "./Secrets.ts";
import { declareKey } from "./Sign.test-support.ts";
import * as Signature from "./Signature.ts";
import { standIn } from "./Signer.test-support.ts";
import * as Signer from "./Signer.ts";
import * as Store from "./Store.ts";

// ---- the streams of a name, as the protocol names them

/** The stream of a name's uses: `Fetched` and `Signed`. */
export const usesOf = (name: string): string => `secrets/uses/${name}`;

/** The stream of a name's keys' life: `PublicKey` and `Rotated`. */
export const keysOf = (name: string): string => `secrets/keys/${name}`;

/** Every entry of a stream, oldest first, read with no filter. */
export const entriesOf = (ledger: RemoteLedger["Service"], stream: string) =>
  Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(Effect.orDie);

/** What a law compares of an entry: its id, its type and its body. */
export const brief = (entry: Entry) => ({ id: entry.id, type: entry.type, body: entry.body });

/** The types of a stream's entries, in order. */
export const typesOf = (entries: ReadonlyArray<Entry>): ReadonlyArray<string> =>
  entries.map((entry) => entry.type);

/** The version a kept entry's body names, or none. */
export const versionOf = (entry: Entry): string =>
  Predicate.isObject(entry.body) &&
  Predicate.hasProperty(entry.body, "version") &&
  Predicate.isString(entry.body.version)
    ? entry.body.version
    : "";

// ---- a ledger and its wrappers

/** A fresh memory ledger, as the `RemoteLedger` a client reaches. */
export const memoryLedger: Layer.Layer<RemoteLedger> = MemoryLedger.layer();

/** A fresh memory ledger that keeps no entry over `bytes`. */
export const sizedLedger = (bytes: number): Layer.Layer<RemoteLedger> =>
  MemoryLedger.layer({ limits: { bytes } });

/** An append a wrapper sees: where, under which id, and the entry's type. */
export interface AppendCall {
  readonly stream: string;
  readonly id: EntryId;
  readonly type: string;
}

/**
 * What a wrapper does with one append: hand it on, fail it before the ledger sees it, keep it and answer a failure as if the answer was lost, or send
 * it twice, as a transport that resends does.
 */
export type Answer =
  | { readonly how: "pass" }
  | { readonly how: "fail"; readonly error: Refusal | Failure }
  | { readonly how: "lost"; readonly error: Failure }
  | { readonly how: "twice" };

/** The rules of one wrapper: what to do with each append and each read, and how many times to yield before each call. */
export interface Rules {
  readonly append?: (call: AppendCall) => Answer;
  readonly read?: (stream: string) => Failure | undefined;
  readonly yields?: () => number;
}

/** A `RemoteLedger` over `inner` that answers by `rules` and writes each append it was handed to `calls`, before it acts. */
export const wrapped = (
  inner: RemoteLedger["Service"],
  rules: Rules,
  calls: Array<AppendCall> = [],
): RemoteLedger["Service"] => {
  // A read yields at least once when yields are drawn, so a racer parks at it, as K9's slots do.
  const pause = (least: number) =>
    Effect.suspend(() =>
      rules.yields === undefined
        ? Effect.void
        : Effect.forEach(
            Array.from({ length: Math.max(least, rules.yields()) }),
            () => Effect.yieldNow,
            {
              discard: true,
            },
          ),
    );

  return RemoteLedger.of({
    append: (stream, id, entry, options) =>
      Effect.andThen(
        pause(0),
        Effect.suspend(() => {
          const call = { stream, id, type: entry.type };
          const answer = rules.append?.(call) ?? { how: "pass" };

          calls.push(call);

          switch (answer.how) {
            case "pass":
              return inner.append(stream, id, entry, options);
            case "fail":
              return Effect.fail(answer.error);
            case "lost":
              return Effect.andThen(
                inner.append(stream, id, entry, options),
                Effect.fail(answer.error),
              );
            case "twice":
              return Effect.andThen(
                inner.append(stream, id, entry, options),
                inner.append(stream, id, entry, options),
              );
          }
        }),
      ),
    read: (stream, after, options) =>
      Stream.unwrap(
        Effect.andThen(
          pause(1),
          Effect.sync(() => {
            const failure = rules.read?.(stream);

            return failure === undefined
              ? inner.read(stream, after, options)
              : Stream.fail(failure);
          }),
        ),
      ),
    wait: inner.wait,
    follow: inner.follow,
    streams: inner.streams,
  });
};

/** The three ways the Ledger cannot answer, each made with a cause that quotes `text`: the plan's class (f). */
export const FAILURE_KINDS = ["Unreachable", "StorageFailed", "BadRow"] as const;

type FailureKind = (typeof FAILURE_KINDS)[number];

export const failureOf = (kind: FailureKind, text: string): Failure => {
  const cause = Redacted.make(quoting(text));

  switch (kind) {
    case "Unreachable":
      return new Unreachable({ cause });
    case "StorageFailed":
      return new StorageFailed({ cause });
    case "BadRow":
      return new BadRow({ cause });
  }
};

/** The two Ledger answers that are Secrets' own bugs: a bad entry and a moved head. */
export const bugs = (): ReadonlyArray<Refusal> => [
  new BadEntry({ part: "body" }),
  new RevisionConflict({ expected: Revision.make(1), actual: Revision.make(2) }),
];

// ---- keys, stores and processes

/** The stand-in keys of a drawn seed: `key(n)` is what a person puts as version `n`, and `signer` checks their signatures. */
export const keyRing = (seed: string) => {
  const stand = standIn();

  return {
    key: (version: number): Signer.PrivateKey =>
      stand.key(Signature.rsaPkcs1v15Sha256, `${seed}-${version}`),
    signer: stand.layer,
  };
};

export type KeyRing = ReturnType<typeof keyRing>;

/** The SPKI of a key, as a key entry's body writes it. */
export const spkiText = (key: Signer.PrivateKey): string => Base64Url.encode(key.spki);

/** What a law declares for one name: a secret to fetch and a signing key to sign with, under two names made from it. */
export const declared = (name: string) => {
  const secretName = `${name}/value`;
  const keyName = `${name}/key`;

  return {
    secretName,
    keyName,
    secret: declare(secretName),
    key: declareKey(keyName),
    routes: [
      memoryRoute(secretName, "value"),
      memoryRoute(keyName, "key"),
    ] satisfies ReadonlyArray<Route>,
  };
};

export type Declared = ReturnType<typeof declared>;

/** One process: `Secrets` over the memory store's `contents`, with both slots on `ledger`. Each provide builds it anew, as a new process does. */
export const startOn = (
  ledger: RemoteLedger["Service"],
  contents: MemoryStore.Contents["Service"],
  app: Declared,
  slots: Layer.Layer<SecretsLedgerSlots, never, RemoteLedger> = SecretsLedger.layer,
) =>
  Secrets.layer({
    stores: [MemoryStore.store],
    declared: [app.secret, app.key],
    settings: settings(app.routes),
  }).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(MemoryStore.Contents, contents),
        // The memory store's generates port asks for the `Signer`, though these laws make no key.
        Signer.layer,
        slots.pipe(Layer.provide(Layer.succeed(RemoteLedger, ledger))),
      ),
    ),
    // The routes are the law's own and always good: the start check is not what these laws are about.
    Layer.orDie,
  );

type SecretsLedgerSlots = Layer.Success<typeof SecretsLedger.layer>;

/** A fresh memory ledger and memory store, with `value` put as the secret's and `key` as the signing key's: the world a law starts in. */
export const world = (value: string, key: Signer.PrivateKey) =>
  Layer.mergeAll(memoryLedger, MemoryStore.layer({ values: { value }, keys: { key } }));

// ---- a store whose versions a law draws

/** A signing store, `drawn`, whose sign answers the version a law set last, with a public key made from that version's text. */
export const drawnVersions = () => {
  let current = Name.Version.make("1");

  const keyOf = (version: typeof Name.Version.Type) => ({
    version,
    algorithm: "rsaPkcs1v15Sha256" as const,
    spki: new TextEncoder().encode(`spki|${version}`),
  });

  return {
    set: (version: string) => {
      current = Name.Version.make(version);
    },
    store: Store.make({
      id: "drawn",
      item: Schema.NonEmptyString,
      place: "memory",
      signs: {
        sign: (_item: string) =>
          Effect.sync(
            () =>
              new Store.Found({
                value: {
                  signature: new Uint8Array([1, 2, 3]),
                  version: current,
                  publicKey: keyOf(current),
                },
              }),
          ),
        current: (_item: string) => Effect.sync(() => new Store.Found({ value: keyOf(current) })),
      },
    }),
  };
};

// ---- exits

/** The first typed failure of an exit, or nothing. */
export const failureIn = <A, E>(exit: Exit.Exit<A, E>): Option.Option<E> =>
  Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();

/** Whether an exit ended in a defect, and no typed failure. */
export const died = <A, E>(exit: Exit.Exit<A, E>): boolean =>
  Exit.isFailure(exit) &&
  Option.isNone(Cause.findErrorOption(exit.cause)) &&
  Cause.hasDies(exit.cause);

/** What a law compares of a use's failure: its tag, and its reason's tag when it has one. */
export const shapeOf = (error: unknown) => ({
  tag:
    Predicate.isTagged(error, "SecretsUnavailable") || Predicate.isTagged(error, "SecretsRefused")
      ? error._tag
      : "other",
  reason:
    Predicate.hasProperty(error, "reason") && Predicate.hasProperty(error.reason, "_tag")
      ? String(error.reason._tag)
      : "",
});
