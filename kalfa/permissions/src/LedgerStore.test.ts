import { expect, it } from "@effect/vitest";
import {
  BadEntry,
  defaults,
  EmptyTypes,
  EntryId,
  IdReused,
  Ledger,
  Revision,
  RevisionConflict,
} from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Admission, admission, readIn, STREAM } from "@kalfa/permissions/ledger";
import { suite } from "@kalfa/permissions/test";
import { Cause, Effect, Exit, Layer, Redacted, Result, Schema, Stream } from "effect";

import { causeTexts, defectMessage, failures } from "./Errors.test-support.ts";
import {
  type Denied,
  type NotFirst,
  Permission,
  PermissionsRefused,
  PermissionsUnavailable,
  Relationships,
  RelationshipStore,
} from "./index.ts";
import { actingAs, guardedStore, identify, storeOn } from "./LedgerStore.test-support.ts";
import { Appoint, books, library, model, options, Retitle } from "./Relationships.test-support.ts";
import { Guard, put, save, protectedStream } from "./RelationshipsLedger.test-support.ts";
import { parentId, traced } from "./Spans.test-support.ts";

suite("S2 ledger", { empty: guardedStore, actingAs });

type ChangeError = Denied | NotFirst | PermissionsRefused | PermissionsUnavailable;
const first = Relationships.first<typeof model>;
const zero = Revision.make(0);

it.effect.prop(
  "S3 only first retries reuse an id and each body holds exactly one fact",
  { books },
  ({ books: { object, a, b, press } }) =>
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      const long = `${object}/+.?📚é${"a".repeat(300)}` as const;
      const author = { object: long, relation: "author", subject: a } as const;
      const publisher = { ...author, relation: "publisher", subject: press } as const;
      const next = { ...author, object: `${long}b` } as const;
      const editor = { ...author, relation: "editor", subject: b } as const;
      for (const fact of [author, publisher, next]) {
        const store = yield* RelationshipStore;
        yield* store.first(fact);
        yield* store.first(fact);
      }
      expect(yield* Effect.flip(first(long, "author", b))).toMatchObject({
        _tag: "NotFirst",
        object: long,
        relation: "author",
      });
      const proof = yield* Retitle.check(a, long);
      for (const operation of [Relationships.write, Relationships.delete]) {
        const change = actingAs(a, operation(proof, editor));
        yield* change;
        yield* change;
      }
      const written = { object: next.object, relation: "publisher", subject: press } as const;
      yield* actingAs(a, Relationships.write(yield* Retitle.check(a, next.object), written));
      expect(yield* Effect.flip(first(next.object, "publisher", press))).toMatchObject({
        _tag: "NotFirst",
        object: next.object,
        relation: "publisher",
      });
      const entries = yield* Stream.runCollect(ledger.read(STREAM, zero));
      expect(entries.map(({ type, body }) => [type, body])).toEqual([
        ["First", author],
        ["First", publisher],
        ["First", next],
        ["Write", editor],
        ["Write", editor],
        ["Delete", editor],
        ["Delete", editor],
        ["Write", written],
      ]);
      expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
      for (const entry of entries) expect(Schema.is(EntryId)(entry.id)).toBe(true);
    }).pipe(Effect.provide(guardedStore())),
  options,
);

class Foreign extends Permission<Foreign>()("t2098/Foreign", {
  model: library(),
  on: "book",
  permission: "retitle",
}) {}

it.effect.prop(
  "S6 invalid proofs and requests die before append",
  { books },
  ({ books: { object, other, a, b, press } }) =>
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      yield* first(object, "author", a);
      yield* first(other, "author", a);
      const proof = yield* Retitle.check(a, object);
      const author = { object, relation: "author", subject: a } as const;
      const editor = { ...author, relation: "editor", subject: b } as const;
      let sent = 0;
      const store = yield* storeOn({
        ...ledger,
        append: (stream, id, entry) => {
          sent++;
          return ledger.append(stream, id, { ...entry, metadata: { caller: a } });
        },
      });
      const reject = Effect.fnUntraced(function* <E>(
        call: Effect.Effect<void, E, RelationshipStore>,
      ) {
        const exit = yield* Effect.exit(Effect.provideService(call, RelationshipStore, store));
        expect(defectMessage(exit)).toBeDefined();
        expect(sent).toBe(0);
      });
      for (const wrong of [
        { subject: a, object, permission: "retitle" },
        { ...proof },
        yield* Foreign.check(a, object),
        yield* Appoint.check(a, object),
        yield* Retitle.check(a, other),
      ]) {
        for (const op of [Relationships.write, Relationships.delete])
          yield* reject(Reflect.apply(op, undefined, [wrong, editor]));
      }
      for (const fact of [
        { ...editor, subject: "reader:" },
        { ...editor, relation: "unknown" },
        { ...editor, subject: press },
        { ...editor, relation: "reviewer" },
      ]) {
        yield* reject(store.change(proof, { _tag: "Write", fact }));
        yield* reject(store.change(proof, { _tag: "Delete", fact }));
      }
      yield* reject(store.change(proof, { _tag: "Delete", fact: author }));
      yield* reject(
        Reflect.apply(store.change, undefined, [proof, { _tag: "First", fact: editor }]),
      );
      for (const fact of [
        { ...author, object: "book:" },
        { ...author, subject: "reader:x:y" },
        { ...author, subject: press },
        { ...author, relation: "unknown" },
        { ...author, relation: "source" },
        editor,
      ])
        yield* reject(store.first(fact));
      yield* store.change(proof, { _tag: "Write", fact: editor });
      expect(sent).toBe(1);
    }).pipe(Effect.provide(guardedStore())),
  options,
);

it.effect.prop(
  "S7 replay agrees across pages and failures preserve their causes without partial answers",
  { books, text: causeTexts },
  ({ books: { object, a, b, c }, text }) =>
    Effect.gen(function* () {
      // A test admission seeds a row written before this model was installed.
      const seed = Layer.succeed(Guard, {
        admit: (entry, tx) => {
          if (entry.stream === protectedStream) put(tx, { type: "Unknown", body: { object } });
          return Result.void;
        },
      });
      const ledger = yield* Ledger.pipe(
        Effect.provide(
          MemoryLedger.layer(defaults, [Guard, Admission]).pipe(
            Layer.provide([seed, admission(model, identify)]),
          ),
        ),
      );
      const store = yield* storeOn(ledger);
      const author = { object, relation: "author", subject: a };
      const editor = { ...author, relation: "editor", subject: b };
      const compare = Effect.fnUntraced(function* () {
        const snapshot = yield* ledger.transaction((tx) => Result.getOrThrow(readIn(model, tx)));
        expect((yield* store.read).index).toEqual(snapshot.index);
      });
      yield* compare();
      yield* store.first(author);
      yield* ledger.transaction((tx) => {
        for (const [type, body] of [
          ["Write", editor],
          ["Delete", editor],
          ["Write", { ...author, subject: c }],
        ] as const)
          put(tx, { type, body, metadata: { caller: a } });
      });
      yield* compare();
      const proof = yield* Retitle.check(c, object).pipe(
        Effect.provideService(RelationshipStore, store),
      );
      for (const { failure } of failures(text)) {
        const broken = yield* storeOn({
          ...ledger,
          read: (...args) => Stream.concat(ledger.read(...args), Stream.fail(failure)),
          append: () => Effect.fail(failure),
        });
        for (const call of [
          Effect.asVoid(broken.read),
          broken.first(author),
          broken.change(proof, { _tag: "Write", fact: editor }),
        ]) {
          const error = yield* Effect.flip<void, ChangeError, never>(call);
          expect(Schema.is(PermissionsUnavailable)(error)).toBe(true);
          if (Schema.is(PermissionsUnavailable)(error)) {
            expect(error.reason).toBe(failure);
            expect(error.cause).toBe(failure);
          }
        }
      }
      yield* ledger.append(protectedStream, EntryId.make("seed"), save);
      for (const call of [
        Effect.asVoid(store.read),
        store.first({ ...author, object: `${object}2` }),
        store.change(proof, { _tag: "Write", fact: editor }),
      ]) {
        const error = yield* Effect.flip<void, ChangeError, never>(call);
        if (!Schema.is(PermissionsUnavailable)(error)) return expect.fail("expected unavailable");
        expect(error.reason._tag).toBe("BadRow");
        expect(error.cause).toBe(error.reason);
        expect(Redacted.isRedacted(error.reason.cause)).toBe(true);
      }
    }),
  options,
);

it.effect.prop(
  "S8 only our own refusals translate and impossible replies die",
  { books },
  ({ books: { object, a, b } }) =>
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      yield* first(object, "author", a);
      const proof = yield* Retitle.check(a, object);
      const fact = { object, relation: "editor", subject: b };
      const denied = yield* Effect.flip(
        ledger.append(STREAM, EntryId.make("deny"), {
          type: "Write",
          body: fact,
          metadata: { caller: b },
        }),
      );
      if (denied._tag !== "AdmissionRefused") return expect.fail("missing denial");
      const quota = yield* Ledger.pipe(
        Effect.provide(
          MemoryLedger.layer(defaults, [Guard]).pipe(
            Layer.provide(Layer.succeed(Guard, { admit: () => Result.fail(denied.reason) })),
          ),
        ),
      );
      const limited = yield* Ledger.pipe(
        Effect.provide(MemoryLedger.layer({ limits: { bytes: 100 } })),
      );
      const collision = new IdReused();
      for (const [remote, tag] of [
        [quota, "AdmissionRefused"],
        [limited, "TooBig"],
        [{ ...ledger, append: () => Effect.fail(collision) }, "IdReused"],
      ] as const) {
        const store = yield* storeOn(remote);
        const change = store.change(proof, {
          _tag: "Write",
          fact: { ...fact, subject: `${b}${"x".repeat(100)}` },
        });
        const error = yield* Effect.flip(change);
        if (!Schema.is(PermissionsRefused)(error)) return expect.fail("expected refusal");
        expect(error.reason._tag).toBe(tag);
        expect(error.cause).toBe(error.reason);
        if (tag === "IdReused") expect(error.reason).toBe(collision);
        if (tag === "AdmissionRefused") {
          const caught = yield* change.pipe(
            Effect.catchReason("PermissionsRefused", "AdmissionRefused", (reason) =>
              Effect.succeed(reason),
            ),
          );
          expect(caught).toMatchObject({ admission: Guard.key, reason: denied.reason });
        }
      }
      for (const failure of [
        new BadEntry({ part: "body" }),
        new RevisionConflict({ expected: zero, actual: Revision.make(1) }),
      ]) {
        const broken = yield* storeOn({ ...ledger, append: () => Effect.fail(failure) });
        const exit = yield* Effect.exit(broken.change(proof, { _tag: "Write", fact }));
        if (Exit.isSuccess(exit)) return expect.fail("accepted impossible append");
        expect(Result.getOrThrow(Cause.findDefect(exit.cause))).toBe(failure);
      }
      const empty = new EmptyTypes();
      const unreadable = yield* storeOn({ ...ledger, read: () => Stream.fail(empty) });
      const exit = yield* Effect.exit(unreadable.read);
      if (Exit.isSuccess(exit)) return expect.fail("accepted impossible read");
      expect(Result.getOrThrow(Cause.findDefect(exit.cause))).toBe(empty);
    }).pipe(Effect.provide(guardedStore())),
  options,
);

it.effect.prop(
  "S9 each Ledger call runs directly under the calling permission span",
  { books },
  ({ books: { object, a, b } }) =>
    Effect.gen(function* () {
      const observe = Effect.fnUntraced(function* <A, E>(
        name: string,
        ok: boolean,
        call: Effect.Effect<A, E, RelationshipStore>,
      ) {
        const { exit, spans } = yield* traced(call);
        expect(Exit.isSuccess(exit)).toBe(ok);
        expect(spans.map((span) => span.name)).toEqual([
          `permissions.${name}`,
          name === "check" ? "ledger.read" : "ledger.append",
        ]);
        const [outer, inner] = spans;
        if (!inner || !outer) return expect.fail("missing span");
        expect(parentId(inner)).toBe(outer.spanId);
      });
      yield* observe("first", true, first(object, "author", a));
      yield* observe("first", false, first(object, "author", b));
      const proof = yield* Retitle.check(a, object);
      const fact = { object, relation: "editor", subject: b } as const;
      for (const subject of [a, b]) {
        yield* observe("check", subject === a, Retitle.check(subject, object));
        yield* observe("write", subject === a, actingAs(subject, Relationships.write(proof, fact)));
        yield* observe(
          "delete",
          subject === a,
          actingAs(subject, Relationships.delete(proof, fact)),
        );
      }
    }).pipe(Effect.provide(guardedStore())),
  options,
);
