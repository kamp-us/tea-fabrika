// The laws every secret store passes (M1a to M1h, and M2 for one that signs), exported as `/test`. A runner gives a `Subject`: how to make an empty store of its own kind
// and how a person puts a value into it or takes one out. The suite draws a texture, makes one value for every class the plan names, puts
// each into the store and asks the store's `holds` port. A store that passes these answers as every other one does. Later parts of the
// suite check a store's other ports, which a store that has them passes too.
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Array as Arr, Effect, type Layer, Option, Schema } from "effect";

import * as Name from "./Name.ts";
import type * as PublicKeys from "./PublicKeys.ts";
import {
  acceptedNames,
  between,
  nameTexture,
  findable,
  found,
  holder,
  needles,
  outcome,
  pick,
  reachable,
  reading,
  SEED,
  showsAny,
  valueClasses,
  valueTexture,
  type Value,
} from "./Secrets.test-support.ts";
import * as Signature from "./Signature.ts";
import { bytesClasses, bytesTexture } from "./Signer.test-support.ts";
import * as Store from "./Store.ts";

/** The name the laws that are not about a label ask for. */
const NAME = Schema.decodeUnknownSync(Name.SecretName)("transport/turn-key");

/** A kind of secret store, as the laws reach it: how to make an empty one and how a person fills it. */
export interface Subject<Item, R> {
  /** The store under test. It holds values. */
  readonly store: Store.Store<string, Item, R>;
  /** A new, empty store: one for each run of each law. */
  readonly empty: Layer.Layer<R>;
  /** A person puts a value into an item, which replaces what it held. */
  readonly put: (item: Item, value: string) => Effect.Effect<void, never, R>;
  /** A person takes an item's value out. */
  readonly remove: (item: Item) => Effect.Effect<void, never, R>;
  /** Items the store takes, written as a route writes them: at least three, each different. */
  readonly items: ReadonlyArray<string>;
  /**
   * What a version labels: `each item`, whose version changes only with its own puts and take-outs, or `whole store`, one version for
   * every item at once, which any change moves, as a Cloudflare Worker version does. M1e checks the one the store says.
   */
  readonly versions: "each item" | "whole store";
}

export interface SuiteOptions {
  /** How many drawn textures each law checks. */
  readonly runs: number;
  /** The most one law may take, in milliseconds. */
  readonly timeout: number;
}

/** The item at `index`, decoded with the store's own `item` Schema. */
const itemAt = <Item, R>(subject: Subject<Item, R>, index: number): Item => {
  const text = subject.items[index];

  if (text === undefined) {
    throw new Error(`the subject lists no item ${index}`);
  }

  return Schema.decodeUnknownSync(subject.store.item)(text);
};

const classIds = (values: ReadonlyArray<Value>): string => values.map((value) => value.id).join("");

/** What a read of a put value must show: found, hidden, exactly the text, with a version that is a Version. */
const fine = (held: Store.Held, text: string) => {
  const each = reading(held, text);

  return each === undefined
    ? undefined
    : { ...each, isVersion: Schema.is(Name.Version)(each.version) };
};

const FOUND = { hidden: true, exact: true, isVersion: true, version: expect.any(String) };

/** One step of a person at a store: put a value of a class (or the empty text) into one of two items, or take the item's value out. */
const steps = Arbitrary.all({
  move: pick(["c", "d", "e", "empty", "remove"] as const),
  item: between(0, 1),
});

type Step = typeof steps extends Arbitrary.Arbitrary<infer A> ? A : never;

/** Every drawn run starts with a take-out followed by a put, on each item, more than once, so no run passes without reaching them. */
const OPENING: ReadonlyArray<Step> = [
  { move: "c", item: 0 },
  { move: "remove", item: 0 },
  { move: "c", item: 0 },
  { move: "remove", item: 0 },
  { move: "d", item: 0 },
  { move: "e", item: 1 },
  { move: "remove", item: 1 },
  { move: "e", item: 1 },
];

export const suite = <Item, R>(
  name: string,
  subject: Subject<Item, R>,
  options: SuiteOptions,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const readNamed = holder(subject.store).read;
  // The laws that are not about the label ask for one fixed name.
  const read = (item: Item) => readNamed(item, NAME);

  describe(`${name}: the shared laws of a secret store`, () => {
    // Plant: answer `Found` with the value cut at 4 KB, or trimmed (c, d, e); decode base64 inside a PEM armor (e); answer a plain text in place of
    // a `Redacted`; answer a version that is no Version; give a second read another version.
    it.effect.prop(
      "M1a read: a value put in an item is read back byte for byte, hidden, with a version, and a second read gives the same",
      { texture: valueTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const values = findable(valueClasses(texture));
          expect(classIds(values), "the generator reaches every value class").toBe("cde");

          for (const value of values) {
            const [first, second] = yield* Effect.gen(function* () {
              yield* subject.put(itemAt(subject, 0), value.text);

              return [yield* read(itemAt(subject, 0)), yield* read(itemAt(subject, 0))] as const;
            }).pipe(Effect.provide(subject.empty));

            expect(outcome(first), `${value.id}: a put value is found`).toBe("found");
            expect(
              fine(first, value.text),
              `${value.id}: hidden, byte for byte, with a version`,
            ).toEqual(FOUND);
            expect(fine(second, value.text), `${value.id}: a second read gives the same`).toEqual(
              fine(first, value.text),
            );
          }
        }),
      run,
    );

    // Plant: give the same version after a second put; give the same version to the same text.
    it.effect.prop(
      "M1b versions: every put makes a new version, and a read after a put gives the value and the version of that put",
      { texture: valueTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const values = findable(valueClasses(texture));
          expect(classIds(values), "the generator reaches every value class").toBe("cde");

          const reads = yield* Effect.gen(function* () {
            const answers: Array<ReturnType<typeof fine>> = [];

            for (const value of [...values, ...values]) {
              yield* subject.put(itemAt(subject, 0), value.text);

              answers.push(fine(yield* read(itemAt(subject, 0)), value.text));
            }

            return answers;
          }).pipe(Effect.provide(subject.empty));

          expect(reads, "each put is read back as it was put").toEqual(reads.map(() => FOUND));

          const versions = reads.map((each) => each?.version ?? "");

          expect(new Set(versions).size, "six puts, six different versions").toBe(reads.length);
        }),
      run,
    );

    // Plant: answer `Found` with the empty text for a removed item; answer `Missing` with another reason; answer `Found` for an item never put; put a
    // value in a Missing.
    it.effect.prop(
      "M1c absent: an item never put, or put and taken out, is Missing absent, and a Missing holds no value the store holds",
      { texture: valueTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const values = findable(valueClasses(texture));
          expect(classIds(values), "the generator reaches every value class").toBe("cde");

          for (const value of values) {
            const answers = yield* Effect.gen(function* () {
              const never = yield* read(itemAt(subject, 0));

              yield* subject.put(itemAt(subject, 1), value.text);

              const beside = yield* read(itemAt(subject, 0));

              yield* subject.put(itemAt(subject, 0), value.text);
              yield* subject.remove(itemAt(subject, 0));

              const removed = yield* read(itemAt(subject, 0));

              // A take-out of an item that is not there changes nothing.
              yield* subject.remove(itemAt(subject, 2));

              const taken = yield* read(itemAt(subject, 2));

              return { never, beside, removed, taken };
            }).pipe(Effect.provide(subject.empty));

            expect(outcome(answers.never), `${value.id}: never put`).toBe("missing absent");
            expect(
              outcome(answers.beside),
              `${value.id}: another item holds a value, this one nothing`,
            ).toBe("missing absent");
            expect(outcome(answers.removed), `${value.id}: put and taken out`).toBe(
              "missing absent",
            );
            expect(outcome(answers.taken), `${value.id}: taken out without a put`).toBe(
              "missing absent",
            );

            for (const answer of Object.values(answers)) {
              expect(
                Object.keys(answer).toSorted(),
                `${value.id}: a Missing is its tag and its reason`,
              ).toEqual(["_tag", "reason"]);
              expect(
                showsAny([JSON.stringify(answer), ...reachable(answer)], needles(value)),
                `${value.id}: no value in a Missing`,
              ).toEqual([]);
            }
          }
        }),
      run,
    );

    // Plant: answer `Found` with the empty text; answer `Missing` with the reason `kind` for it; ignore a put of the empty text, so the old value stays.
    it.effect.prop(
      "M1d empty: the empty text is no value, so an item put with it is Missing absent, and a value put after it is found",
      { texture: valueTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const values = valueClasses(texture);
          expect(classIds(values), "the generator reaches every value class").toBe("cdef");
          expect(
            values.map((value) => value.text === ""),
            "and only the class f is the empty text",
          ).toEqual([false, false, false, true]);

          const nothing = Arr.getUnsafe(values, 3).text;

          for (const value of findable(values)) {
            const answers = yield* Effect.gen(function* () {
              yield* subject.put(itemAt(subject, 0), nothing);

              const first = yield* read(itemAt(subject, 0));

              yield* subject.put(itemAt(subject, 0), value.text);

              const second = yield* read(itemAt(subject, 0));

              yield* subject.put(itemAt(subject, 0), nothing);

              const third = yield* read(itemAt(subject, 0));

              return { first, second, third };
            }).pipe(Effect.provide(subject.empty));

            expect(outcome(answers.first), `${value.id}: the empty text first`).toBe(
              "missing absent",
            );
            expect(fine(answers.second, value.text), `${value.id}: a value after it`).toEqual(
              FOUND,
            );
            expect(outcome(answers.third), `${value.id}: the empty text over a value`).toBe(
              "missing absent",
            );
          }
        }),
      run,
    );

    // Plant: read every item from the first one's place; keep one value for the whole store; take every item's value out with one's; for
    // `each item`, a take-out moves every other item's version; for `whole store`, tack the item onto the version.
    it.effect.prop(
      "M1e items: an item reads what was put in it and nothing of another item, and taking one out leaves the others, each with its own version kept for a store whose version labels each item, and all read at one moment with one version for a store whose version labels the whole store",
      { texture: valueTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const values = findable(valueClasses(texture));
          expect(classIds(values), "the generator reaches every value class").toBe("cde");

          const readAll = Effect.forEach(
            values,
            (value, index) => Effect.map(read(itemAt(subject, index)), (held) => ({ value, held })),
            { concurrency: 1 },
          );

          const answers = yield* Effect.gen(function* () {
            for (const [index, value] of values.entries()) {
              yield* subject.put(itemAt(subject, index), value.text);
            }

            const all = yield* readAll;

            yield* subject.remove(itemAt(subject, 0));

            return { all, rest: yield* readAll };
          }).pipe(Effect.provide(subject.empty));

          const reads = (each: typeof answers.all) =>
            each.map(({ value, held }) => fine(held, value.text));

          expect(reads(answers.all), "each item reads its own value").toEqual(
            answers.all.map(() => FOUND),
          );
          expect(
            answers.rest.map(({ held }) => outcome(held)),
            "taking the first out leaves only it gone",
          ).toEqual(["missing absent", "found", "found"]);
          const versionsOf = (each: typeof answers.all) => [
            ...new Set(reads(each).map((read) => read?.version)),
          ];

          if (subject.versions === "each item") {
            expect(reads(answers.rest.slice(1)), "and the others read what they did").toEqual(
              reads(answers.all.slice(1)),
            );
          } else {
            expect(
              reads(answers.rest.slice(1)),
              "and the others still read what was put in them",
            ).toEqual(answers.rest.slice(1).map(() => FOUND));
            expect(
              versionsOf(answers.all),
              "every item read at one moment has one version",
            ).toHaveLength(1);
            expect(versionsOf(answers.rest.slice(1)), "and after the take-out too").toHaveLength(1);
          }
        }),
      run,
    );

    // Plant: list the value in a Found's own property; hold the value's base64 in the version.
    it.effect.prop(
      "M1f hidden: no answer of the store shows a value it holds, written any way, through its text, its JSON or its own properties",
      { texture: valueTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const values = findable(valueClasses(texture));
          expect(classIds(values), "the generator reaches every value class").toBe("cde");

          for (const value of values) {
            const held = yield* Effect.gen(function* () {
              yield* subject.put(itemAt(subject, 0), value.text);

              return yield* read(itemAt(subject, 0));
            }).pipe(Effect.provide(subject.empty));

            expect(
              showsAny([String(held), JSON.stringify(held), ...reachable(held)], needles(value)),
              `${value.id}: no value in a Found but the one Redacted`,
            ).toEqual([]);
          }
        }),
      run,
    );

    // Plant: a take-out forgets the item's earlier versions, so the next put starts again (the memory store deletes the shelf in `remove`).
    it.effect.prop(
      "M1g reuse: puts and take-outs in any order on the same name never give a version twice, and a take-out leaves the name Missing absent",
      { texture: valueTexture, tail: Arbitrary.array(steps, { minLength: 2, maxLength: 16 }) },
      ({ texture, tail }) =>
        Effect.gen(function* () {
          const classes = valueClasses(texture);
          expect(classIds(classes), "the generator reaches every value class").toBe("cdef");

          const texts = { c: "", d: "", e: "", empty: "" };

          for (const value of classes) {
            texts[value.id === "f" ? "empty" : value.id] = value.text;
          }

          const sequence = [...OPENING, ...tail];
          const seen: Array<Array<string>> = [[], []];

          yield* Effect.gen(function* () {
            for (const [index, step] of sequence.entries()) {
              const at = itemAt(subject, step.item);

              if (step.move === "remove") {
                yield* subject.remove(at);
                expect(outcome(yield* read(at)), `step ${index}: taken out`).toBe("missing absent");
              } else if (step.move === "empty") {
                yield* subject.put(at, texts.empty);
                expect(outcome(yield* read(at)), `step ${index}: the empty text`).toBe(
                  "missing absent",
                );
              } else {
                yield* subject.put(at, texts[step.move]);

                const version = Option.getOrElse(
                  Option.map(found(yield* read(at)), (each) => each.version),
                  () => "",
                );

                expect(version, `step ${index}: a put value has a version`).not.toBe("");
                expect(seen[step.item], `step ${index}: a version new for this name`).not.toContain(
                  version,
                );
                seen[step.item]?.push(version);
              }
            }
          }).pipe(Effect.provide(subject.empty));
        }),
      run,
    );

    // Plant: answer a value with no label; label it with the item's text; label it with the first name asked for, on every later read; give a
    // value the label of the store's id.
    it.effect.prop(
      "M1h label: the value a read gives for a name carries that name as its label and shows only its label, for every name and every value, and a read for another name gives that name",
      { texture: valueTexture, names: nameTexture },
      ({ texture, names }) =>
        Effect.gen(function* () {
          const values = findable(valueClasses(texture));
          expect(classIds(values), "the generator reaches every value class").toBe("cde");

          const asked = [...new Set(acceptedNames(names).map((each) => each.text))].map((text) =>
            Schema.decodeUnknownSync(Name.SecretName)(text),
          );

          expect(asked.length, "the generator reaches several names").toBeGreaterThanOrEqual(2);

          for (const value of values) {
            const labels = yield* Effect.gen(function* () {
              yield* subject.put(itemAt(subject, 0), value.text);

              return yield* Effect.forEach(
                asked,
                (name) =>
                  Effect.map(readNamed(itemAt(subject, 0), name), (held) => ({ name, held })),
                { concurrency: 1 },
              );
            }).pipe(Effect.provide(subject.empty));

            for (const { name, held } of labels) {
              const hidden = Option.getOrUndefined(Option.map(found(held), (each) => each.value));

              expect(hidden?.label, `${value.id}: labeled with the name asked for`).toBe(name);
              expect(String(hidden), `${value.id}: shows only the label`).toBe(
                `<redacted:${name}>`,
              );
              expect(
                reading(held, value.text)?.exact,
                `${value.id}: and still the value, byte for byte`,
              ).toBe(true);
            }
          }
        }),
      run,
    );
  });
};

/** A kind of secret store that signs, as the laws reach it: how to make an empty one and how a person puts a key or a text that is no key into an item. */
export interface SignsSubject<Item, R> {
  /** The store under test. It signs. */
  readonly store: Store.Store<string, Item, R>;
  /** A new, empty store: one for each run of each law. */
  readonly empty: Layer.Layer<R>;
  /** A person puts a key of the algorithm, made from the seed, into an item, which replaces what it held. A seed makes one key. */
  readonly putKey: (
    item: Item,
    algorithm: Signature.Algorithm,
    seed: string,
  ) => Effect.Effect<void, never, R>;
  /** A person puts a text that is no key into an item. */
  readonly putText: (item: Item, text: string) => Effect.Effect<void, never, R>;
  /** Checks a signature the way the subject's keys are checked. */
  readonly verify: (
    key: typeof PublicKeys.PublicKey.Type,
    signature: Uint8Array,
    bytes: Uint8Array,
  ) => Effect.Effect<boolean, never, R>;
  /** Items the store takes, written as a route writes them: at least three, each different. */
  readonly items: ReadonlyArray<string>;
}

/** What a store's answer to a sign or a current-key read says in a few words: `found`, or `missing` and why. */
const said = (answer: Store.Found<unknown> | Store.Missing | Store.Cannot): string =>
  answer instanceof Store.Found ? "found" : `${answer._tag.toLowerCase()} ${answer.reason}`;

const signsDrawn = Arbitrary.all({
  bytes: bytesTexture,
  seeds: Arbitrary.array(nameTexture.pipe(Arbitrary.map((each) => each.word)), {
    minLength: 4,
    maxLength: 4,
  }),
  text: valueTexture,
});

/**
 * The laws of a store's `signs` port (M2): a key put in an item signs bytes that check against the answer's public key, a key put again is a new version,
 * `current` is the newest, an item with a value where a key signs is `Missing kind` and a key of another algorithm `Missing algorithm`, and an item never
 * put is `Missing absent`.
 */
export const signsSuite = <Item, R>(
  name: string,
  subject: SignsSubject<Item, R>,
  options: SuiteOptions,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };

  const port = subject.store.signs;

  if (port === undefined) {
    throw new Error(`the ${subject.store.id} store has no signs port`);
  }

  const itemAt = (index: number): Item => {
    const text = subject.items[index];

    if (text === undefined) {
      throw new Error(`the subject lists no item ${index}`);
    }

    return Schema.decodeUnknownSync(subject.store.item)(text);
  };

  describe(`${name}: the shared laws of a secret store that signs`, () => {
    // Plant: give the same version after a second put; answer `current` with the first key; answer an old key's signature for a new put; sign with a key of
    // another algorithm; answer `Missing kind` for a key of another algorithm; answer `Found` for an item never put; answer `Missing absent` for a value.
    it.effect.prop(
      "M2 signs: a key put in an item signs bytes that check against the answer's public key and its version, a key put again is a new version whose public key is the one that signs, current is the newest, a value where a key signs is Missing kind and a key of another algorithm Missing algorithm, and an item never put is Missing absent",
      { drawn: signsDrawn },
      ({ drawn }) =>
        Effect.gen(function* () {
          const bytes = bytesClasses(drawn.bytes);
          const [first, second, third, fourth] = drawn.seeds.map(
            (seed, index) => `${seed}-${index}`,
          );
          const key = Name.SecretName.make("transport/turn-key");
          const rsa = Signature.rsaPkcs1v15Sha256;

          expect(
            bytes.map((each) => each.id),
            "the generator reaches every class of bytes",
          ).toEqual(["empty", "one byte", "64 KB", "a key's text"]);

          yield* Effect.gen(function* () {
            // An item never put.
            expect(
              said(yield* port.sign(itemAt(0), key, rsa, bytes[0]?.bytes ?? new Uint8Array(0))),
              "a sign of nothing",
            ).toBe("missing absent");
            expect(said(yield* port.current(itemAt(0), key, rsa)), "current of nothing").toBe(
              "missing absent",
            );

            yield* subject.putKey(itemAt(0), rsa, first ?? "");

            const versions: Array<string> = [];

            for (const each of bytes) {
              const answer = yield* port.sign(itemAt(0), key, rsa, each.bytes);

              if (!(answer instanceof Store.Found)) {
                return expect.unreachable(`${each.id}: a put key did not sign: ${answer.reason}`);
              }

              const { signature, version, publicKey } = answer.value;

              versions.push(version);

              expect(
                publicKey.version,
                `${each.id}: the public key says the version that signed`,
              ).toBe(version);
              expect(publicKey.algorithm, `${each.id}: and the algorithm`).toBe(rsa.name);
              expect(
                yield* subject.verify(publicKey, signature, each.bytes),
                `${each.id}: the signature checks`,
              ).toBe(true);
            }

            expect(new Set(versions).size, "one key, one version, whatever the bytes").toBe(1);

            const before = yield* port.current(itemAt(0), key, rsa);

            // The same key put again, and another key.
            yield* subject.putKey(itemAt(0), rsa, second ?? "");

            const signed = bytes[3]?.bytes ?? new Uint8Array(0);
            const answer = yield* port.sign(itemAt(0), key, rsa, signed);
            const after = yield* port.current(itemAt(0), key, rsa);

            if (!(
              answer instanceof Store.Found &&
              before instanceof Store.Found &&
              after instanceof Store.Found
            )) {
              return expect.unreachable("a put key did not sign");
            }

            expect(answer.value.version, "a key put again is a new version").not.toBe(versions[0]);
            expect(after.value, "current is the key that signs").toEqual(answer.value.publicKey);
            expect(after.value.version, "and its version is not the first one's").not.toBe(
              before.value.version,
            );
            expect(
              yield* subject.verify(answer.value.publicKey, answer.value.signature, signed),
              "the new signature checks with the new key",
            ).toBe(true);
            expect(
              yield* subject.verify(before.value, answer.value.signature, signed),
              "and not with the key it replaced",
            ).toBe(false);

            // A value where a key signs, a key of another algorithm, and items that do not know each other.
            yield* subject.putText(itemAt(1), `${third ?? ""} a value`);

            expect(
              said(yield* port.sign(itemAt(1), key, rsa, signed)),
              "a value where a key signs",
            ).toBe("missing kind");
            expect(said(yield* port.current(itemAt(1), key, rsa)), "current of a value").toBe(
              "missing kind",
            );

            yield* subject.putKey(itemAt(2), Signature.ed25519, fourth ?? "");

            expect(
              said(yield* port.sign(itemAt(2), key, rsa, signed)),
              "a key of another algorithm",
            ).toBe("missing algorithm");
            expect(
              said(yield* port.current(itemAt(2), key, rsa)),
              "current of a key of another algorithm",
            ).toBe("missing algorithm");

            const ed = yield* port.sign(itemAt(2), key, Signature.ed25519, signed);

            expect(
              ed instanceof Store.Found
                ? yield* subject.verify(ed.value.publicKey, ed.value.signature, signed)
                : "not found",
              "and asked for its own algorithm it signs",
            ).toBe(true);
            expect(
              said(yield* port.sign(itemAt(0), key, rsa, signed)),
              "an item keeps its key while the others are put",
            ).toBe("found");
          }).pipe(Effect.provide(subject.empty));
        }),
      run,
    );
  });
};

/** A kind of secret store that makes signing keys, as the laws reach it: a store that signs, and how a person takes what an item holds out. */
export interface GeneratesSubject<Item, R> extends SignsSubject<Item, R> {
  /** A person takes an item's value or key out. */
  readonly remove: (item: Item) => Effect.Effect<void, never, R>;
}

/** What an item holds before a generate or a rotate, and how a person, or an earlier generate, put it there. */
interface Holding<Item, R> {
  readonly id: string;
  /** Fills the item, with `algorithm` as the algorithm a generate or rotate will ask for and `other` as the other one. */
  readonly fill: (
    item: Item,
    algorithm: Signature.Algorithm,
    other: Signature.Algorithm,
  ) => Effect.Effect<void, never, R>;
  /** The algorithm of the key the item holds before, which must still sign after a generate is refused, if it holds one. */
  readonly keyOf?: "asked" | "other";
}

/** Each class of what an item holds before a generate or a rotate. */
type HoldingId =
  | "never"
  | "removedKey"
  | "removedMade"
  | "value"
  | "handSame"
  | "handOther"
  | "madeSame"
  | "madeOther"
  | "handOverMade"
  | "valueOverMade";

/** The second name a key is made under, to reach an item through another declaration. */
const OTHER_NAME = Schema.decodeUnknownSync(Name.SecretName)("identity/other-key");

/** The fields of a public key, and nothing else: a generate gives no private key. */
const PUBLIC_FIELDS = ["algorithm", "spki", "version"];

/**
 * The laws of a store's `generates` port (M3): a generate on an item with nothing in it makes a key, which signs bytes that check against the public
 * key it answered, and a generate on an item holding anything is `Taken` and changes nothing. A rotate makes a new version only of a key the store
 * made with a mark of the algorithm asked: nothing is `Missing absent`, a value or a key put by hand is `Missing kind`, and a made key of another
 * algorithm is `Missing algorithm`.
 */
export const generatesSuite = <Item, R>(
  name: string,
  subject: GeneratesSubject<Item, R>,
  options: SuiteOptions,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const key = NAME;

  const itemAt = (index: number): Item => {
    const text = subject.items[index];

    if (text === undefined) {
      throw new Error(`the subject lists no item ${index}`);
    }

    return Schema.decodeUnknownSync(subject.store.item)(text);
  };

  /** The store's two ports, or a death that names the one missing: the laws are for a store that signs and makes keys. */
  const ports = Effect.suspend(() => {
    const { signs, generates } = subject.store;

    if (signs === undefined || generates === undefined) {
      return Effect.die(
        `the ${subject.store.id} store has no ${signs === undefined ? "signs" : "generates"} port`,
      );
    }

    return Effect.succeed({ signs, generates });
  });

  /** A key made by the store's own generate, at an item that holds nothing. */
  const made = (item: Item, algorithm: Signature.Algorithm, under = key) =>
    Effect.flatMap(ports, ({ generates }) => generates.generate(item, under, algorithm)).pipe(
      Effect.flatMap((answer) =>
        answer instanceof Store.Found
          ? Effect.void
          : Effect.die(`a generate on an item that holds nothing answered ${answer._tag}`),
      ),
      Effect.orDie,
    );

  const holdings = (
    seeds: ReadonlyArray<string>,
    text: string,
  ): Readonly<Record<HoldingId, Holding<Item, R>>> => {
    const seed = (index: number) => `${seeds[index] ?? "seed"}-${index}`;

    return {
      never: { id: "never put", fill: () => Effect.void },
      removedKey: {
        id: "a key put and taken out",
        fill: (item: Item, algorithm: Signature.Algorithm) =>
          Effect.andThen(subject.putKey(item, algorithm, seed(0)), subject.remove(item)),
      },
      removedMade: {
        id: "a made key taken out",
        fill: (item: Item, algorithm: Signature.Algorithm) =>
          Effect.andThen(made(item, algorithm), subject.remove(item)),
      },
      value: { id: "a value", fill: (item: Item) => subject.putText(item, `${text} a value`) },
      handSame: {
        id: "a key put by hand, of the algorithm asked",
        fill: (item: Item, algorithm: Signature.Algorithm) =>
          subject.putKey(item, algorithm, seed(1)),
        keyOf: "asked",
      },
      handOther: {
        id: "a key put by hand, of the other algorithm",
        fill: (item: Item, _algorithm: Signature.Algorithm, other: Signature.Algorithm) =>
          subject.putKey(item, other, seed(2)),
        keyOf: "other",
      },
      madeSame: {
        id: "a made key of the algorithm asked",
        fill: (item: Item, algorithm: Signature.Algorithm) => made(item, algorithm),
        keyOf: "asked",
      },
      madeOther: {
        id: "a made key of the other algorithm, under a second name",
        fill: (item: Item, _algorithm: Signature.Algorithm, other: Signature.Algorithm) =>
          made(item, other, OTHER_NAME),
        keyOf: "other",
      },
      handOverMade: {
        id: "a made key, then a key put by hand over it",
        fill: (item: Item, algorithm: Signature.Algorithm) =>
          Effect.andThen(made(item, algorithm), subject.putKey(item, algorithm, seed(3))),
        keyOf: "asked",
      },
      valueOverMade: {
        id: "a made key, then a value put over it",
        fill: (item: Item, algorithm: Signature.Algorithm) =>
          Effect.andThen(made(item, algorithm), subject.putText(item, `${text} over a key`)),
      },
    };
  };

  describe(`${name}: the shared laws of a secret store that makes signing keys`, () => {
    // Plant: answer `Found` over a value (g3); count only a key as taken (g3); count a removed item as taken (g2); answer the private key in the Found;
    // answer `Taken` and still replace the key (the old key no longer signs).
    it.effect.prop(
      "M3a generate: on an item that holds nothing, never put or taken out, a generate makes a key of the algorithm asked whose public key is current and signs every class of bytes that check against it, and on an item that holds a value, a key put by hand or a made key, of either algorithm, it is Taken and the item keeps what it held",
      { drawn: signsDrawn },
      ({ drawn }) =>
        Effect.gen(function* () {
          const bytes = bytesClasses(drawn.bytes);
          const holding = holdings(drawn.seeds, drawn.text.c);

          expect(
            bytes.map((each) => each.id),
            "the generator reaches every class of bytes",
          ).toEqual(["empty", "one byte", "64 KB", "a key's text"]);

          const free: ReadonlyArray<Holding<Item, R>> = [
            holding.never,
            holding.removedKey,
            holding.removedMade,
          ];
          const held: ReadonlyArray<Holding<Item, R>> = [
            holding.value,
            holding.handSame,
            holding.handOther,
            holding.madeSame,
            holding.madeOther,
          ];

          for (const algorithm of Signature.all) {
            const other = Signature.all.find((each) => each !== algorithm) ?? algorithm;

            for (const each of free) {
              const label = `${algorithm.name}, ${each.id}`;

              yield* Effect.gen(function* () {
                const { signs, generates } = yield* ports;

                yield* each.fill(itemAt(0), algorithm, other);

                const answer = yield* generates.generate(itemAt(0), key, algorithm);

                if (!(answer instanceof Store.Found)) {
                  return expect.unreachable(
                    `${label}: a generate on an item that holds nothing answered ${answer._tag}`,
                  );
                }

                const publicKey = answer.value;

                expect(
                  Object.keys(publicKey).toSorted(),
                  `${label}: only a public key comes back`,
                ).toEqual(PUBLIC_FIELDS);
                expect(publicKey.algorithm, `${label}: of the algorithm asked`).toBe(
                  algorithm.name,
                );
                expect(
                  said(yield* signs.current(itemAt(0), key, algorithm)),
                  `${label}: current is found`,
                ).toBe("found");
                expect(
                  yield* signs.current(itemAt(0), key, algorithm),
                  `${label}: and is the key the generate answered`,
                ).toEqual(new Store.Found({ value: publicKey }));

                for (const signed of bytes) {
                  const signing = yield* signs.sign(itemAt(0), key, algorithm, signed.bytes);

                  if (!(signing instanceof Store.Found)) {
                    return expect.unreachable(
                      `${label} ${signed.id}: a made key did not sign: ${signing.reason}`,
                    );
                  }

                  expect(
                    signing.value.publicKey,
                    `${label} ${signed.id}: the made key signs`,
                  ).toEqual(publicKey);
                  expect(
                    yield* subject.verify(publicKey, signing.value.signature, signed.bytes),
                    `${label} ${signed.id}: and its signature checks with the public key the generate gave`,
                  ).toBe(true);
                }

                expect(
                  said(yield* signs.current(itemAt(1), key, algorithm)),
                  `${label}: another item still holds nothing`,
                ).toBe("missing absent");
              }).pipe(Effect.provide(subject.empty));
            }

            for (const each of held) {
              const label = `${algorithm.name}, ${each.id}`;

              yield* Effect.gen(function* () {
                const { signs, generates } = yield* ports;
                const signed = bytes[3]?.bytes ?? new Uint8Array(0);
                const keyAlgorithm = each.keyOf === "other" ? other : algorithm;

                yield* each.fill(itemAt(0), algorithm, other);

                const before = {
                  asked: yield* signs.current(itemAt(0), key, algorithm),
                  key: yield* signs.current(itemAt(0), key, keyAlgorithm),
                };

                const answer = yield* generates.generate(itemAt(0), key, algorithm);

                expect(answer._tag, `${label}: a generate is refused`).toBe("Taken");
                expect(
                  Object.keys(answer).toSorted(),
                  `${label}: and Taken is its tag alone`,
                ).toEqual(["_tag"]);
                expect(
                  yield* signs.current(itemAt(0), key, algorithm),
                  `${label}: current for the algorithm asked is as before`,
                ).toEqual(before.asked);

                if (each.keyOf === undefined) {
                  expect(said(before.asked), `${label}: the item held no key`).toBe("missing kind");

                  return;
                }

                const signing = yield* signs.sign(itemAt(0), key, keyAlgorithm, signed);

                if (!(signing instanceof Store.Found && before.key instanceof Store.Found)) {
                  return expect.unreachable(`${label}: the key held before no longer signs`);
                }

                expect(
                  signing.value.publicKey,
                  `${label}: the old key still signs, with its old version`,
                ).toEqual(before.key.value);
                expect(
                  yield* subject.verify(before.key.value, signing.value.signature, signed),
                  `${label}: and its signature checks with its old public key`,
                ).toBe(true);
              }).pipe(Effect.provide(subject.empty));
            }
          }
        }),
      run,
    );

    // Plant: check the key's algorithm and not the mark (a key put by hand of the algorithm asked rotates); keep the mark for the item, so a key put by
    // hand over a made key keeps it (that key rotates); answer `absent` for a value; give the old version again; answer `Found` for nothing.
    it.effect.prop(
      "M3b rotate: a made key of the algorithm asked gets a new version, which is current and signs, and the old public key does not check its signature, three rotates give four versions, and nothing is Missing absent, a value or a key put by hand (over a made key too) is Missing kind, and a made key of another algorithm is Missing algorithm, each leaving the item as it was",
      { drawn: signsDrawn },
      ({ drawn }) =>
        Effect.gen(function* () {
          const holding = holdings(drawn.seeds, drawn.text.c);
          const signed = bytesClasses(drawn.bytes)[3]?.bytes ?? new Uint8Array(0);

          const refused: ReadonlyArray<readonly [Holding<Item, R>, Store.Missing["reason"]]> = [
            [holding.never, "absent"],
            [holding.removedMade, "absent"],
            [holding.value, "kind"],
            [holding.handSame, "kind"],
            [holding.handOther, "kind"],
            [holding.madeOther, "algorithm"],
            [holding.handOverMade, "kind"],
            [holding.valueOverMade, "kind"],
          ];

          for (const algorithm of Signature.all) {
            const other = Signature.all.find((each) => each !== algorithm) ?? algorithm;

            for (const [each, reason] of refused) {
              const label = `${algorithm.name}, ${each.id}`;

              yield* Effect.gen(function* () {
                const { signs, generates } = yield* ports;

                yield* each.fill(itemAt(0), algorithm, other);

                const before = yield* signs.current(itemAt(0), key, algorithm);
                const answer = yield* generates.rotate(itemAt(0), key, algorithm);

                expect(said(answer), `${label}: a rotate is refused`).toBe(`missing ${reason}`);
                expect(
                  yield* signs.current(itemAt(0), key, algorithm),
                  `${label}: and current is as before`,
                ).toEqual(before);
              }).pipe(Effect.provide(subject.empty));
            }

            const label = `${algorithm.name}, ${holding.madeSame.id}`;

            yield* Effect.gen(function* () {
              const { signs, generates } = yield* ports;

              yield* holding.madeSame.fill(itemAt(0), algorithm, other);
              yield* holding.handSame.fill(itemAt(1), algorithm, other);

              const first = yield* signs.current(itemAt(0), key, algorithm);
              const beside = yield* signs.current(itemAt(1), key, algorithm);

              if (!(first instanceof Store.Found)) {
                return expect.unreachable(`${label}: a made key has no current public key`);
              }

              const versions = [first.value.version];
              let older = first.value;

              for (const round of [1, 2, 3]) {
                const answer = yield* generates.rotate(itemAt(0), key, algorithm);

                if (!(answer instanceof Store.Found)) {
                  return expect.unreachable(`${label} rotate ${round}: refused, ${answer.reason}`);
                }

                const newer = answer.value;

                versions.push(newer.version);

                expect(
                  Object.keys(newer).toSorted(),
                  `${label} rotate ${round}: only a public key`,
                ).toEqual(PUBLIC_FIELDS);
                expect(newer.version, `${label} rotate ${round}: a new version`).not.toBe(
                  older.version,
                );
                expect(
                  yield* signs.current(itemAt(0), key, algorithm),
                  `${label} rotate ${round}: current is the new key`,
                ).toEqual(new Store.Found({ value: newer }));

                const signing = yield* signs.sign(itemAt(0), key, algorithm, signed);

                if (!(signing instanceof Store.Found)) {
                  return expect.unreachable(`${label} rotate ${round}: the new key did not sign`);
                }

                expect(
                  signing.value.publicKey,
                  `${label} rotate ${round}: the new key signs`,
                ).toEqual(newer);
                expect(
                  yield* subject.verify(newer, signing.value.signature, signed),
                  `${label} rotate ${round}: its signature checks with the new public key`,
                ).toBe(true);
                expect(
                  yield* subject.verify(older, signing.value.signature, signed),
                  `${label} rotate ${round}: and not with the old one`,
                ).toBe(false);

                older = newer;
              }

              expect(
                new Set(versions).size,
                `${label}: a made key and three rotates, four versions`,
              ).toBe(4);
              expect(
                yield* signs.current(itemAt(1), key, algorithm),
                `${label}: another item's key is as it was`,
              ).toEqual(beside);
            }).pipe(Effect.provide(subject.empty));
          }
        }),
      run,
    );
  });
};
