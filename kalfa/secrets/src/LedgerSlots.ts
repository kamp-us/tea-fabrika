/**
 * The ledger entry point, `@kalfa/secrets/ledger`: the `Recorder` and `PublicKeys` slots filled from one `RemoteLedger`, and the keeping slots for the
 * one signing that comes before any connection, a command's own sign-in.
 *
 * **Details**
 *
 * Each secret name has two streams. `secrets/uses/<name>` holds one `Fetched` or `Signed` entry for each use, under an id drawn once for that use, so two
 * uses are two entries and a resent use is one. `secrets/keys/<name>` holds a key's life, `Generated`, `PublicKey` and `Rotated`, under ids built from the
 * version, so a second `Rotated` or `Generated` of one version, after a failed keep or from another process, is a resend the Ledger answers once. An entry's type is the fact's tag
 * and its body the fact's own encoding; Secrets sends no metadata, so the stamps fill it. A Ledger failure or refusal passes to the core as it is; a bad
 * entry and a moved head are Secrets' own bugs, so they die.
 */
import {
  BadRow,
  child,
  type Entry,
  EntryId,
  EntryName,
  Failure,
  type NewEntry,
  type Refusal,
  RemoteLedger,
  Revision,
  Unreachable,
} from "@kalfa/ledger";
import { Context, Data, Effect, Layer, Match, Random, Redacted, Result, Schema, Stream, SynchronizedRef } from "effect";
import { Base64Url } from "effect/encoding";
import type * as Errors from "./Errors.ts";
import * as Name from "./Name.ts";
import * as PublicKeys from "./PublicKeys.ts";
import * as Recorder from "./Recorder.ts";

type SecretName = typeof Name.SecretName.Type;

type Version = typeof Name.Version.Type;

type PublicKey = typeof PublicKeys.PublicKey.Type;

// ---- streams and ids

/** The stream of a name's uses. The prefixes differ and the name follows whole, so no two names share a stream. */
const usesStream = (name: SecretName): string => `secrets/uses/${name}`;

/** The stream of a name's keys' life. */
const keysStream = (name: SecretName): string => `secrets/keys/${name}`;

const isEntryId = Schema.is(EntryId);

const encoder = new TextEncoder();

/** The longest part of an encoded version: under `EntryName`'s 209, so each part is a name. */
const PART = 200;

/**
 * A version as part of an entry id: `v:<version>` when that is an entry id already, else `b:` and the base64url of the version's UTF-8 bytes, cut into
 * parts of at most 200 and joined by `child`. Base64url's alphabet is a name's, so each later part is a name, and `child` keeps the id in 255
 * characters and never makes two versions one id. The `v` and `b` marks keep a version that reads like an encoding from meeting it.
 */
const versionId = (version: Version): EntryId => {
  const plain = `v:${version}`;

  if (isEntryId(plain)) {
    return plain;
  }

  const encoded = Base64Url.encode(encoder.encode(version));
  const parts = Array.from({ length: Math.ceil(encoded.length / PART) }, (_, at) =>
    encoded.slice(at * PART, (at + 1) * PART),
  );
  const [first = "", ...rest] = parts;

  return rest.reduce<EntryId>((id, part) => child(EntryName.make(part), id), EntryId.make(`b:${first}`));
};

const PUBLIC_KEY = EntryName.make("public-key");

const ROTATED = EntryName.make("rotated");

const GENERATED = EntryName.make("generated");

const FETCHED = EntryName.make("fetched");

const SIGNED = EntryName.make("signed");

/** The id of a version's kept public key. */
const keyId = (version: Version): EntryId => child(PUBLIC_KEY, versionId(version));

/** A use's id: its kind and 128 random bits as 32 hex digits, drawn once, before the first send. */
const useId = (kind: EntryName): Effect.Effect<EntryId> =>
  Effect.map(
    Effect.all(Array.from({ length: 4 }, () => Random.nextIntBetween(0, 2 ** 32, { halfOpen: true }))),
    (draws) => child(kind, EntryId.make(draws.map((draw) => draw.toString(16).padStart(8, "0")).join(""))),
  );

// ---- entries

/** An entry as it will be appended: its stream, the id it was given, and the entry. */
interface Pending {
  readonly stream: string;
  readonly id: EntryId;
  readonly entry: NewEntry;
}

const encodeFact = Schema.encodeSync(
  Schema.toCodecJson(Schema.Union([Recorder.Fetched, Recorder.Signed, Recorder.Rotated, Recorder.Generated])),
);

/** A fact as the entry it is kept as: its type is its tag, and its body its own encoding. */
const factEntry = (fact: Recorder.Fact): Effect.Effect<Pending> => {
  const entry = { type: fact._tag, body: encodeFact(fact) };

  return Match.value(fact).pipe(
    Match.tagsExhaustive({
      Fetched: ({ name }) => Effect.map(useId(FETCHED), (id) => ({ stream: usesStream(name), id, entry })),
      Signed: ({ name }) => Effect.map(useId(SIGNED), (id) => ({ stream: usesStream(name), id, entry })),
      Rotated: ({ name, version }) =>
        Effect.succeed({ stream: keysStream(name), id: child(ROTATED, versionId(version)), entry }),
      Generated: ({ name, version }) =>
        Effect.succeed({ stream: keysStream(name), id: child(GENERATED, versionId(version)), entry }),
    }),
  );
};

/** A kept public key's body: the name it is kept for, and the key in its own encoding, the SPKI as base64url. */
const KeyBody = Schema.toCodecJson(Schema.Struct({ name: Name.SecretName, ...PublicKeys.PublicKey.fields }));

const encodeKey = Schema.encodeSync(KeyBody);

const decodeKey = Schema.decodeUnknownResult(KeyBody);

/** A public key as the entry it is kept as, under the id of its version. */
const keyEntry = (name: SecretName, key: PublicKey): Pending => ({
  stream: keysStream(name),
  id: keyId(key.version),
  entry: { type: "PublicKey", body: encodeKey({ name, ...key }) },
});

const badRow = (cause: unknown) => new BadRow({ cause: Redacted.make(cause) });

/** The key a `PublicKey` entry keeps. One that does not decode, sits under another id than its own, or names another secret is a broken row. */
const keyOf = (name: SecretName, entry: Entry): Effect.Effect<PublicKey, BadRow> => {
  const decoded = decodeKey(entry.body);

  if (Result.isFailure(decoded)) {
    return Effect.fail(badRow(decoded.failure));
  }

  const { name: named, ...key } = decoded.success;

  if (entry.id !== keyId(key.version)) {
    return Effect.fail(badRow("a public key kept under another id than its version's"));
  }

  return named === name ? Effect.succeed(key) : Effect.fail(badRow("a public key kept for another secret"));
};

// ---- the slots on a ledger

/** A Ledger error as a slot's: failures and refusals pass as they are; a bad entry and a moved head are Secrets' bugs. */
const fromLedger: (error: Refusal | Failure) => Effect.Effect<never, Errors.SlotFailure | Errors.SlotRefusal> =
  Match.type<Refusal | Failure>().pipe(
    Match.tag("BadEntry", (error) => Effect.die(error)),
    Match.tag("RevisionConflict", (error) => Effect.die(error)),
    Match.orElse((error) => Effect.fail(error)),
  );

const appendTo =
  (ledger: RemoteLedger["Service"]) =>
  (pending: Pending): Effect.Effect<void, Errors.SlotFailure | Errors.SlotRefusal> =>
    ledger.append(pending.stream, pending.id, pending.entry).pipe(Effect.asVoid, Effect.catch(fromLedger));

/** Every kept public key of a name, in the order kept. Only `PublicKey` entries are read, so `Rotated` and any other type are skipped. */
const readKeys = (ledger: RemoteLedger["Service"], name: SecretName) =>
  Stream.runCollect(ledger.read(keysStream(name), Revision.make(0), { types: ["PublicKey"] })).pipe(
    // The types are named, so an empty list cannot happen.
    Effect.catchTag("EmptyTypes", (error) => Effect.die(error)),
    Effect.flatMap((entries) => Effect.forEach(entries, (entry) => keyOf(name, entry))),
  );

/** Both slots on one ledger: every use is appended before it returns. */
const strict = (ledger: RemoteLedger["Service"]) => {
  const append = appendTo(ledger);

  return {
    recorder: Recorder.Recorder.of({ record: (fact) => Effect.flatMap(factEntry(fact), append) }),
    publicKeys: PublicKeys.PublicKeys.of({
      keep: (name, key) => append(keyEntry(name, key)),
      read: (name) => readKeys(ledger, name),
    }),
  };
};

/**
 * Both slots on one `RemoteLedger`.
 *
 * @category layers
 */
export const layer: Layer.Layer<Recorder.Recorder | PublicKeys.PublicKeys, never, RemoteLedger> = Layer.effectContext(
  Effect.map(Effect.service(RemoteLedger), (ledger) => {
    const slots = strict(ledger);

    return Context.make(Recorder.Recorder, slots.recorder).pipe(Context.add(PublicKeys.PublicKeys, slots.publicKeys));
  }),
);

// ---- the keeping slots

/**
 * What the keeping slots keep to send: a `Signed` entry, or a kept public key. A key is sent as the strict slots would keep it, so whether a
 * `Rotated` goes before it is read from the ledger at `connect`. The store that `Rotated` names is the key's own sign's: the key is kept first, and
 * its `Signed`, recorded next, gives it the store.
 */
type Kept = Data.TaggedEnum<{
  Use: { readonly pending: Pending };
  Key: { readonly name: SecretName; readonly key: PublicKey; readonly store: typeof Name.StoreId.Type | undefined };
}>;

const Kept = Data.taggedEnum<Kept>();

/**
 * What the keeping slots hold: before `connect`, what was kept to send and the keys kept for each name; after it, the ledger and what a failed send
 * left.
 */
type State = Data.TaggedEnum<{
  Keeping: {
    readonly pending: ReadonlyArray<Kept>;
    readonly keys: ReadonlyMap<SecretName, ReadonlyArray<PublicKey>>;
  };
  Connected: { readonly ledger: RemoteLedger["Service"]; readonly pending: ReadonlyArray<Kept> };
}>;

const State = Data.taggedEnum<State>();

/**
 * Sends a key kept before connect as a first sign would have kept it on the ledger: it reads the name's kept keys, and sends `Rotated` first when
 * older ones are kept and this version is not. The key itself is always sent, so a key whose answer was lost goes again under its id. `Rotated`
 * names the store of the key's `Signed`; a key whose sign was interrupted between the keep and the record has no store to name and goes without it.
 * Both ids come from the version, so a resend is answered once.
 */
const sendKey = (
  ledger: RemoteLedger["Service"],
  name: SecretName,
  key: PublicKey,
  store: typeof Name.StoreId.Type | undefined,
): Effect.Effect<void, Refusal | Failure> =>
  Effect.gen(function* () {
    const before = yield* readKeys(ledger, name);
    const older = before.length > 0 && !before.some((each) => each.version === key.version);

    if (older && store !== undefined) {
      const rotated = yield* factEntry(new Recorder.Rotated({ name, store, version: key.version }));

      yield* ledger.append(rotated.stream, rotated.id, rotated.entry);
    }

    const kept = keyEntry(name, key);

    yield* ledger.append(kept.stream, kept.id, kept.entry);
  });

const isFailure = Schema.is(Failure);

const notConnected = () => new Unreachable({ cause: Redacted.make("no ledger is connected yet") });

/**
 * The keeping slots' one call: connect to a ledger, then send what was kept.
 *
 * @category services
 */
export class Keeping extends Context.Service<
  Keeping,
  {
    /**
     * Makes both slots strict at once, then appends what was kept, in order, each under the id it was given when kept; a kept key goes after a
     * `Rotated` when the ledger holds older keys of its name. A sent entry and a refused one are dropped; one that failed stays, and the next
     * `connect` sends it again under the same id. It never fails: the first failure or refusal is written on its span, `secrets.connect`, as
     * `error.type`, and each one is on its own `ledger.append` span.
     */
    readonly connect: Effect.Effect<void, never, RemoteLedger>;
  }
>()("@kalfa/secrets/ledger/Keeping") {}

/**
 * The keeping slots, for the one signing before any connection: the client key's signing of a command's own sign-in. Until `connect`, they keep
 * `Signed` facts and kept keys in memory and answer reads from them; any other fact fails `Unreachable`. After it, they are the strict slots on the
 * ledger `connect` was given. Each build starts with nothing kept.
 *
 * @category layers
 */
export const keeping: Layer.Layer<Recorder.Recorder | PublicKeys.PublicKeys | Keeping> = Layer.effectContext(
  Effect.gen(function* () {
    const state = yield* SynchronizedRef.make<State>(State.Keeping({ pending: [], keys: new Map() }));

    /** Runs `keep` on the state while keeping, under the lock, or the strict slot after connect, outside it. */
    const either = <E>(
      keep: (held: Extract<State, { readonly _tag: "Keeping" }>) => Effect.Effect<State, E>,
      connected: (slots: ReturnType<typeof strict>) => Effect.Effect<void, E>,
    ): Effect.Effect<void, E> =>
      Effect.flatten(
        SynchronizedRef.modifyEffect(state, (current) =>
          State.$match(current, {
            Keeping: (held) => Effect.map(keep(held), (next) => [Effect.void, next] as const),
            Connected: (on) => Effect.succeed([connected(strict(on.ledger)), current] as const),
          }),
        ),
      );

    const recorder = Recorder.Recorder.of({
      record: (fact) =>
        either(
          (held) =>
            fact._tag === "Signed"
              ? Effect.map(factEntry(fact), (pending) =>
                  State.Keeping({
                    ...held,
                    pending: [
                      ...held.pending.map((each) =>
                        Kept.$is("Key")(each) &&
                        each.store === undefined &&
                        each.name === fact.name &&
                        each.key.version === fact.version
                          ? Kept.Key({ ...each, store: fact.store })
                          : each,
                      ),
                      Kept.Use({ pending }),
                    ],
                  }),
                )
              : Effect.fail(notConnected()),
          (slots) => slots.recorder.record(fact),
        ),
    });

    const publicKeys = PublicKeys.PublicKeys.of({
      keep: (name, key) =>
        either(
          (held) => {
            const kept = held.keys.get(name) ?? [];

            return Effect.succeed(
              kept.some((each) => each.version === key.version)
                ? held
                : State.Keeping({
                    pending: [...held.pending, Kept.Key({ name, key, store: undefined })],
                    keys: new Map([...held.keys, [name, [...kept, key]]]),
                  }),
            );
          },
          (slots) => slots.publicKeys.keep(name, key),
        ),
      read: (name) =>
        Effect.flatMap(SynchronizedRef.get(state), (current) =>
          State.$match(current, {
            Keeping: (held) => Effect.succeed(held.keys.get(name) ?? []),
            Connected: (on) => strict(on.ledger).publicKeys.read(name),
          }),
        ),
    });

    const connect = Effect.gen(function* () {
      const ledger = yield* RemoteLedger;

      // Strict first, so every use after this point goes to the ledger; then what was kept, in order.
      const pending = yield* SynchronizedRef.modify(state, (current) => [
        current.pending,
        State.Connected({ ledger, pending: [] }),
      ]);

      const failed: Array<Kept> = [];
      let first: string | undefined;

      for (const each of pending) {
        const sent = yield* Effect.result(
          Kept.$match(each, {
            Use: ({ pending: use }) => ledger.append(use.stream, use.id, use.entry),
            Key: ({ name, key, store }) => sendKey(ledger, name, key, store),
          }),
        );

        if (Result.isFailure(sent)) {
          first ??= sent.failure._tag;

          // A failure stays, to be sent again under its id; a refusal is dropped, since sending it again never helps.
          if (isFailure(sent.failure)) {
            failed.push(each);
          }
        }
      }

      if (first !== undefined) {
        yield* Effect.annotateCurrentSpan("error.type", first);
      }

      yield* SynchronizedRef.update(state, (current) =>
        State.Connected({ ledger, pending: [...failed, ...current.pending] }),
      );
    }).pipe(Effect.withSpan("secrets.connect"));

    return Context.make(Recorder.Recorder, recorder).pipe(
      Context.add(PublicKeys.PublicKeys, publicKeys),
      Context.add(Keeping, Keeping.of({ connect })),
    );
  }),
);
