import { expect, it } from "@effect/vitest";
import { AdmissionRefused, IdReused, TooBig } from "@kalfa/ledger";
import { Arbitrary, Effect, Exit, Schema } from "effect";

import { causeTexts, defectMessage, failureFrom, failures } from "./Errors.test-support.ts";
import {
  type Denied,
  type NotFirst,
  Permission,
  PermissionsRefused,
  PermissionsUnavailable,
  Relationships,
  RelationshipStore,
} from "./index.ts";
import * as Memory from "./MemoryStore.ts";
import { Appoint, books, library, model, options, Retitle } from "./Relationships.test-support.ts";
import { endedAs, traced } from "./Spans.test-support.ts";
import { suite } from "./StoreTest.ts";

suite("memory", { empty: (library) => Memory.layer(library, []), actingAs: (_, change) => change });

type ChangeError = Denied | NotFirst | PermissionsRefused | PermissionsUnavailable;

class Foreign extends Permission<Foreign>()("t2095/Foreign", {
  model: library(),
  on: "book",
  permission: "retitle",
}) {}

it.effect.prop(
  "C6 the store rejects mismatched proofs and invalid changes without changing the seed",
  { books },
  ({ books: { object, other, a, b, press } }) =>
    Effect.gen(function* () {
      const author = { object, relation: "author", subject: a } as const;
      const editor = { ...author, relation: "editor", subject: b } as const;
      const layer = Memory.layer(model, [author, { ...author, object: other }, editor]);
      const first = Relationships.first<typeof model>;
      const store = yield* RelationshipStore.pipe(Effect.provide(layer));
      yield* Effect.gen(function* () {
        const proof = yield* Retitle.check(a, object);
        const wrong = yield* Appoint.check(a, object);
        const foreign = yield* Foreign.check(a, object);
        const elsewhere = yield* Retitle.check(a, other);
        const before = yield* store.read;
        const original = structuredClone(before.index);
        const reject = Effect.fnUntraced(function* (
          change: Effect.Effect<void, ChangeError, RelationshipStore>,
        ) {
          expect(defectMessage(yield* Effect.exit(change))).toBeDefined();
          expect((yield* store.read).index).toEqual(original);
        });
        for (const value of [
          { subject: a, object, permission: "retitle" },
          { ...proof },
          foreign,
          wrong,
          elsewhere,
        ]) {
          for (const operation of [Relationships.write, Relationships.delete]) {
            const fact = operation === Relationships.write ? { ...editor, subject: a } : editor;
            yield* reject(Reflect.apply(operation, undefined, [value, fact]));
          }
        }
        // Bypass the types and public wrappers. Each bad field must fail at the port.
        const absent = { ...editor, subject: a };
        for (const fact of [
          { ...absent, subject: "reader:" },
          { ...absent, relation: "unknown" },
          { ...absent, subject: press },
          { ...absent, relation: "reviewer" },
        ]) {
          yield* reject(store.change(proof, { _tag: "Write", fact }));
          yield* reject(store.change(proof, { _tag: "Delete", fact }));
        }
        yield* reject(store.change(proof, { _tag: "Delete", fact: author }));
        yield* reject(
          Reflect.apply(store.change, undefined, [proof, { _tag: "First", fact: absent }]),
        );
        for (const fact of [
          { ...author, object: "book:" },
          { ...author, object: "book:free", subject: "reader:x:y" },
          { ...author, object: "book:free", subject: press },
          { ...author, relation: "unknown" },
          { ...author, relation: "source" },
          absent,
        ])
          yield* reject(store.first(fact));
        for (const who of [a, b]) {
          expect(failureFrom(yield* Effect.exit(first(object, "author", who)))).toMatchObject({
            _tag: "NotFirst",
            object,
            relation: "author",
          });
        }
        yield* Relationships.write(proof, { object, relation: "publisher", subject: press });
        expect(failureFrom(yield* Effect.exit(first(object, "publisher", press)))).toMatchObject({
          _tag: "NotFirst",
          object,
          relation: "publisher",
        });
        yield* Relationships.write(proof, { ...author, subject: b });
        expect((yield* store.read).index).not.toEqual(original);
        expect(before.index).toEqual(original);
        const fresh = yield* RelationshipStore.pipe(Effect.provide(layer));
        expect((yield* fresh.read).index).toEqual(original);
      }).pipe(Effect.provideService(RelationshipStore, store));
    }),
  options,
);

const observed = Effect.fnUntraced(function* <E>(
  name: string,
  object: string,
  relation: string,
  change: Effect.Effect<void, E, RelationshipStore>,
) {
  const { exit, spans } = yield* traced(change);
  expect(spans.map((span) => span.name)).toEqual([`permissions.${name}`]);
  for (const span of spans) {
    expect(span.attributes.get("kalfa.permissions.object")).toBe(object);
    expect(span.attributes.get("kalfa.permissions.relation")).toBe(relation);
    expect(endedAs(span)).toBe(Exit.isSuccess(exit) ? "success" : "failure");
  }
  return exit;
});

it.effect.prop(
  "C7 each change preserves store failures and ends one span with the result",
  {
    books,
    text: causeTexts,
    limit: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9999 }))),
  },
  ({ books: { object, a, b }, text, limit }) =>
    Effect.gen(function* () {
      const editor = { object, relation: "editor", subject: b } as const;
      const start = observed(
        "first",
        object,
        "author",
        Relationships.first<typeof model>(object, "author", a),
      );
      expect(Exit.isSuccess(yield* start)).toBe(true);
      const proof = yield* Retitle.check(a, object);
      const add = observed("write", object, "editor", Relationships.write(proof, editor));
      const remove = observed("delete", object, "editor", Relationships.delete(proof, editor));
      expect(Exit.isSuccess(yield* add)).toBe(true);
      expect(Exit.isSuccess(yield* remove)).toBe(true);
      const refusals = [
        new AdmissionRefused({ admission: text, reason: text }),
        new IdReused(),
        new TooBig({ limit, bytes: limit + 1 }),
      ];
      for (const [reason, error] of [
        ...refusals.map((reason) => [reason, new PermissionsRefused({ reason })] as const),
        ...failures(text).map(
          ({ failure }) => [failure, new PermissionsUnavailable({ reason: failure })] as const,
        ),
      ]) {
        const fail = () => Effect.fail(error);
        const down = RelationshipStore.of({
          read: Effect.die("unexpected read"),
          first: fail,
          change: fail,
        });
        expect(error.reason).toBe(reason);
        expect(error.cause).toBe(reason);
        const programs: ReadonlyArray<
          Effect.Effect<Exit.Exit<void, ChangeError>, never, RelationshipStore>
        > = [start, add, remove];
        for (const program of programs) {
          const exit = yield* program.pipe(Effect.provideService(RelationshipStore, down));
          expect(failureFrom(exit)).toBe(error);
        }
      }
      const conflict = Relationships.first<typeof model>(object, "author", b);
      expect(failureFrom(yield* observed("first", object, "author", conflict))).toMatchObject({
        _tag: "NotFirst",
      });
      yield* Relationships.write(proof, { object, relation: "author", subject: b });
      expect(failureFrom(yield* add)).toMatchObject({ _tag: "Denied" });
      expect(failureFrom(yield* remove)).toMatchObject({ _tag: "Denied" });
    }).pipe(Effect.provide(Memory.layer(model, []))),
  options,
);
