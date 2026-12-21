// Laws for each relationship store. Each history begins with an empty store and uses only public changes.
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Array as Arr, Effect, type Layer, Result, Schema } from "effect";

import {
  Relationships,
  RelationshipStore,
  type Reference,
  type Denied,
  type NotFirst,
  type PermissionsRefused,
  type PermissionsUnavailable,
} from "./index.ts";
import { Appoint, books, Edit, model, options, Retitle } from "./Relationships.test-support.ts";

type ChangeError = Denied | NotFirst | PermissionsRefused | PermissionsUnavailable;
type Reader = Reference<"reader">;
type Book = Reference<"book">;

/** A fresh store for the suite's model, and the acting subject a store's admission may need. */
export interface Subject {
  readonly empty: (library: typeof model) => Layer.Layer<RelationshipStore>;
  readonly actingAs: <A, E>(
    subject: string,
    change: Effect.Effect<A, E, RelationshipStore>,
  ) => Effect.Effect<A, E, RelationshipStore>;
}

const snapshot = Effect.flatMap(RelationshipStore, (store) => store.read);

const facts = (read: Effect.Success<typeof snapshot>) =>
  [...read.index].flatMap(([object, relations]) =>
    [...relations].flatMap(([relation, subjects]) =>
      [...subjects].map((subject) => ({ object, relation, subject })),
    ),
  );

const editor = (object: Book, subject: Reader) =>
  ({ object, subject, relation: "editor" }) as const;
const author = (object: Book, subject: Reader) =>
  ({ object, subject, relation: "author" }) as const;

const steps = Arbitrary.array(
  Arbitrary.all({
    kind: Arbitrary.schema(Schema.Literals(["transfer", "add", "remove", "retry", "stale"])),
    who: Arbitrary.schema(Schema.Literals([0, 1, 2])),
  }),
  { maxLength: 16 },
);

/** Runs the change and retry laws against a kind of store. */
export const suite = (name: string, { empty, actingAs }: Subject): void => {
  const start = (object: Book, subject: Reader) =>
    actingAs(subject, Relationships.first<typeof model>(object, "author", subject));

  describe(name, () => {
    it.effect.prop(
      "C2 first remembers the original subject per object and relation",
      { books },
      ({ books: { object, other, a, b, c, press } }) =>
        Effect.gen(function* () {
          yield* start(object, a);
          yield* start(object, a);
          const conflict = (who: Reader) => Effect.flip(start(object, who));
          const refused = { _tag: "NotFirst", object, relation: "author" };
          expect(yield* conflict(b)).toMatchObject(refused);
          yield* start(other, c);
          yield* actingAs(press, Relationships.first<typeof model>(object, "publisher", press));
          const proof = yield* Retitle.check(a, object);
          yield* actingAs(a, Relationships.write(proof, author(object, b)));
          yield* start(object, a);
          expect(yield* conflict(b)).toMatchObject(refused);
          expect(yield* conflict(c)).toMatchObject(refused);
          yield* start(other, c);
          yield* actingAs(press, Relationships.first<typeof model>(object, "publisher", press));
          expect(facts(yield* snapshot)).toEqual(
            expect.arrayContaining([
              author(object, b),
              author(other, c),
              { object, relation: "publisher", subject: press },
            ]),
          );
          expect(facts(yield* snapshot)).toHaveLength(3);
        }).pipe(Effect.provide(empty(model))),
      options,
    );

    it.effect.prop(
      "C3 every prefix keeps one author and exactly the listed editors",
      { books, steps },
      ({ books: { object, other, a, b, c }, steps }) =>
        Effect.gen(function* () {
          const readers = [a, b, c] as const;
          let current = a;
          let editors: ReadonlyArray<Reader> = [];
          yield* start(object, a);
          yield* start(other, c);
          const original = yield* Retitle.check(a, object);
          const opening = [
            { kind: "transfer", who: 1 },
            { kind: "transfer", who: 1 },
            { kind: "add", who: 0 },
            { kind: "add", who: 1 },
            { kind: "add", who: 0 },
            { kind: "remove", who: 2 },
            { kind: "remove", who: 0 },
            { kind: "retry", who: 0 },
            { kind: "stale", who: 2 },
          ] as const;
          const expected = () => [
            author(other, c),
            author(object, current),
            ...editors.map((who) => editor(object, who)),
          ];
          const compare = (
            read: Effect.Success<typeof snapshot>,
            list: ReturnType<typeof expected>,
          ) => {
            const actual = facts(read);
            expect(actual).toHaveLength(list.length);
            expect(actual).toEqual(expect.arrayContaining(list));
          };
          for (const { kind, who } of [...opening, ...steps]) {
            const before = yield* snapshot;
            const previous = expected();
            const target = readers[who];
            const proof = yield* Retitle.check(current, object);
            if (kind === "transfer") {
              yield* actingAs(current, Relationships.write(proof, author(object, target)));
              current = target;
            } else if (kind === "retry") {
              const reply = yield* Effect.result(start(object, target));
              if (target === a) expect(Result.isSuccess(reply)).toBe(true);
              else expect(reply).toMatchObject({ failure: { _tag: "NotFirst" } });
            } else if (kind === "stale" && current !== a) {
              const denied = yield* Effect.flip(
                actingAs(a, Relationships.write(original, editor(object, target))),
              );
              expect(denied).toMatchObject({
                _tag: "Denied",
                subject: a,
                permission: "retitle",
                object,
              });
            } else if (kind === "remove") {
              yield* actingAs(current, Relationships.delete(proof, editor(object, target)));
              editors = editors.filter((who) => who !== target);
            } else {
              const writer = kind === "stale" ? original : proof;
              yield* actingAs(current, Relationships.write(writer, editor(object, target)));
              editors = Arr.dedupe([...editors, target]);
            }
            compare(before, previous);
            compare(yield* snapshot, expected());
            for (const reader of readers) {
              const checked = (permitted: boolean) =>
                permitted
                  ? { success: { subject: reader, object } }
                  : { failure: { _tag: "Denied", subject: reader, object } };
              expect(yield* Effect.result(Retitle.check(reader, object))).toMatchObject(
                checked(reader === current),
              );
              expect(yield* Effect.result(Edit.check(reader, object))).toMatchObject(
                checked(editors.includes(reader)),
              );
            }
            yield* Retitle.check(c, other);
          }
        }).pipe(Effect.provide(empty(model))),
      options,
    );

    it.effect.prop(
      "C4 changes recheck authority even for a duplicate write or an absent delete",
      { books },
      ({ books: { object, a, b, c } }) =>
        Effect.gen(function* () {
          yield* start(object, a);
          const appoint = yield* Appoint.check(a, object);
          const delegate = { object, relation: "delegate", subject: b } as const;
          yield* actingAs(a, Relationships.write(appoint, delegate));
          const write = yield* Retitle.check(b, object);
          const remove = yield* Retitle.check(b, object);
          yield* actingAs(b, Relationships.write(write, editor(object, c)));
          const stillAllowed = yield* Retitle.check(a, object);
          yield* actingAs(a, Relationships.delete(appoint, delegate));
          const before = facts(yield* snapshot);
          for (const target of [c, a]) {
            const fact = editor(object, target);
            for (const attempt of [
              Relationships.write(write, fact),
              Relationships.delete(remove, fact),
            ]) {
              expect(yield* Effect.result(actingAs(b, attempt))).toMatchObject({
                failure: { _tag: "Denied", subject: b, permission: "retitle", object },
              });
              expect(facts(yield* snapshot)).toEqual(before);
            }
          }
          yield* actingAs(a, Relationships.write(stillAllowed, editor(object, b)));
          yield* Edit.check(b, object);
          yield* actingAs(a, Relationships.delete(stillAllowed, editor(object, b)));
          expect(yield* Effect.flip(Edit.check(b, object))).toMatchObject({ _tag: "Denied" });
          // Take away one of two grants held by the same subject.
          const own = { ...delegate, subject: a };
          yield* actingAs(a, Relationships.write(appoint, own));
          const both = yield* Retitle.check(a, object);
          yield* actingAs(a, Relationships.delete(appoint, own));
          yield* actingAs(a, Relationships.write(both, editor(object, a)));
          yield* Edit.check(a, object);
          yield* actingAs(a, Relationships.delete(both, editor(object, a)));
          expect(yield* Effect.flip(Edit.check(a, object))).toMatchObject({ _tag: "Denied" });
        }).pipe(Effect.provide(empty(model))),
      options,
    );

    it.effect.prop(
      "C5 competing changes have the same outcomes as changes in sequence",
      { books, reverse: Arbitrary.schema(Schema.Boolean) },
      ({ books: { object, other, a, b, c }, reverse }) =>
        Effect.gen(function* () {
          const compete = (
            left: Reader,
            right: Reader,
            change: (who: Reader) => Effect.Effect<void, ChangeError, RelationshipStore>,
          ) =>
            Effect.forEach(
              reverse ? [right, left] : [left, right],
              (who) =>
                Effect.gen(function* () {
                  const result = yield* Effect.result(change(who));
                  return { who, result };
                }),
              { concurrency: "unbounded" },
            );
          const identical = yield* compete(a, a, (who) => start(object, who));
          expect(identical.every(({ result }) => Result.isSuccess(result))).toBe(true);
          const distinct = yield* compete(a, b, (who) => start(other, who));
          const proof = yield* Retitle.check(a, object);
          const transfers = yield* compete(b, c, (who) =>
            actingAs(a, Relationships.write(proof, author(object, who))),
          );
          const kept = facts(yield* snapshot);
          expect(kept).toHaveLength(2);
          for (const [book, replies, failure] of [
            [other, distinct, { _tag: "NotFirst", object: other, relation: "author" }],
            [object, transfers, { _tag: "Denied", subject: a, object, permission: "retitle" }],
          ] as const) {
            expect(replies.filter(({ result }) => Result.isSuccess(result))).toHaveLength(1);
            for (const { who, result } of replies) {
              if (Result.isFailure(result)) expect(result.failure).toMatchObject(failure);
              else expect(kept).toContainEqual(author(book, who));
            }
          }
        }).pipe(Effect.provide(empty(model))),
      options,
    );
  });
};
