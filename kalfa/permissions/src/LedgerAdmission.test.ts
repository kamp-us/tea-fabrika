import { expect, it } from "@effect/vitest";
import {
  AdmissionRefused,
  EntryId,
  Ledger,
  type NewEntry,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import { Admission, admission, layer, readIn, STREAM } from "@kalfa/permissions/ledger";
import { Effect, Exit, Result, Schema } from "effect";

import {
  Relationships,
  type Denied,
  type PermissionsUnavailable,
  type RelationshipStore,
} from "./index.ts";
import { actingAs, guardedStore, identify } from "./LedgerStore.test-support.ts";
import * as Memory from "./MemoryStore.ts";
import type { Seal } from "./Permission.test-support.ts";
import { books, Edit, model, options, Retitle } from "./Relationships.test-support.ts";
import { Guard, guarded, protectedStream, put, save } from "./RelationshipsLedger.test-support.ts";
import { answersMatch } from "./Rules.test-support.ts";
import { traced } from "./Spans.test-support.ts";

type Answer = Result.Result<Seal, Denied>;
const admit = (answer: Answer) =>
  Result.isFailure(answer) ? Result.fail(answer.failure.message) : Result.void;

it.effect.prop(
  "T5 the step and admission agree with check and refusal rolls both streams back",
  { books },
  ({ books: { object, a, b, c } }) =>
    Effect.gen(function* () {
      const author = { object, relation: "author", subject: a } as const;
      const transfer = { ...author, subject: b };
      const editor = { object, relation: "editor", subject: c } as const;
      const added = { ...editor, subject: a };
      const delegate = { object, relation: "delegate", subject: a } as const;
      const before = [author, editor];
      const after = [transfer, added];

      for (const [klass, permission, subject, delegated, allowed] of [
        [Retitle, "retitle", b, false, true],
        [Retitle, "retitle", a, false, false],
        [Retitle, "retitle", a, true, true],
        [Edit, "edit", a, false, true],
        [Edit, "edit", c, false, false],
      ] as const) {
        const fields = { subject, permission, object };
        const contextual = delegated ? [delegate] : [];
        const check: Effect.Effect<Seal, Denied | PermissionsUnavailable, RelationshipStore> =
          klass.check(subject, object, { contextual });
        const live = yield* check.pipe(Effect.provide(Memory.layer(model, after)), Effect.result);
        const admissions: Answer[] = [];
        let context = contextual;
        const ledger = yield* guarded((tx) => {
          const read = readIn(model, tx);
          if (Result.isFailure(read)) return Result.fail(read.failure.message);
          const answer = klass.checkIn(read.success, subject, object, { contextual: context });
          admissions.push(answer);
          return admit(answer);
        });
        yield* ledger.transaction((tx) => {
          put(tx, { type: "First", body: author });
          put(tx, { type: "Write", body: editor });
        });
        const attempt = yield* Effect.result(
          ledger.transaction((tx) => {
            const original = Result.getOrThrow(readIn(model, tx));
            put(tx, { type: "Write", body: transfer });
            put(tx, { type: "Write", body: added });
            put(tx, { type: "Delete", body: editor });
            const current = Result.getOrThrow(readIn(model, tx));
            expect(Result.isSuccess(Retitle.checkIn(original, a, object))).toBe(true);
            answersMatch(
              klass.checkIn(current, subject, object, { contextual }),
              live,
              fields,
              allowed,
            );
            return put(tx, save, protectedStream);
          }),
        );
        expect(admissions).toHaveLength(1);
        for (const checked of admissions) answersMatch(checked, live, fields, allowed);
        if (allowed) {
          expect(Result.getOrThrow(attempt)).toMatchObject({ revision: 1, position: 6 });
        } else {
          const failure = Result.getOrThrow(Result.flip(attempt));
          expect(Schema.is(AdmissionRefused)(failure)).toBe(true);
          expect(failure).toMatchObject({
            admission: Guard.key,
            reason: `${subject} lacks ${permission} on ${object}`,
          });
        }
        if (delegated) {
          context = [];
          const fresh = yield* Effect.result(
            ledger.append(protectedStream, EntryId.make("again"), save),
          );
          expect(Result.getOrThrow(Result.flip(fresh))).toMatchObject({
            _tag: "AdmissionRefused",
            admission: Guard.key,
            reason: `${subject} lacks ${permission} on ${object}`,
          });
        }
        yield* ledger.transaction((tx) => {
          const current = Result.getOrThrow(readIn(model, tx));
          expect(tx.head(STREAM).revision).toBe(allowed ? 5 : 2);
          expect(
            tx.read(protectedStream, Revision.make(0)).entries.map((entry) => entry.type),
          ).toEqual(allowed ? [save.type] : []);
          expect(current.index.get(object)?.has("delegate")).toBe(false);
          for (const who of [a, b, c]) {
            const expected = allowed ? after : before;
            for (const [permission, relation] of [
              [Retitle, "author"],
              [Edit, "editor"],
            ] as const) {
              const answer: Answer = permission.checkIn(current, who, object);
              expect(Result.isSuccess(answer)).toBe(
                expected.some((fact) => fact.relation === relation && fact.subject === who),
              );
            }
          }
        });
      }
    }),
  options,
);

it.effect.prop(
  "T6 only the surrounding Ledger call makes a span on either answer",
  { books },
  ({ books: { object, a, b } }) =>
    Effect.gen(function* () {
      const author = { object, relation: "author", subject: a } as const;
      for (const subject of [a, b]) {
        const check = (tx: Transaction) =>
          Retitle.checkIn(Result.getOrThrow(readIn(model, tx)), subject, object);
        const ledger = yield* guarded((tx) => admit(check(tx)));
        yield* ledger.append(STREAM, EntryId.make("first"), { type: "First", body: author });
        const calls = [
          ["ledger.append", ledger.append(protectedStream, EntryId.make("save"), save)],
          [
            "ledger.transaction",
            ledger.transaction((tx) => {
              expect(Result.isSuccess(check(tx))).toBe(subject === a);
              return put(tx, save, protectedStream);
            }),
          ],
        ] as const;
        for (const [name, call] of calls) {
          const { exit, spans } = yield* traced(call);
          expect(Exit.isSuccess(exit)).toBe(subject === a);
          expect(spans.map((span) => span.name)).toEqual([name]);
        }
        const outside = yield* traced(
          Retitle.check(subject, object).pipe(Effect.provide(Memory.layer(model, [author]))),
        );
        expect(Exit.isSuccess(outside.exit)).toBe(subject === a);
        expect(outside.spans.map((span) => span.name)).toEqual(["permissions.check"]);
      }
    }),
  options,
);

const refused = { _tag: "AdmissionRefused", admission: Admission.key };

it.effect.prop(
  "S4 admission checks the exact change and leaves other streams alone",
  { books },
  ({ books: { object, a, b, press } }) =>
    Effect.gen(function* () {
      expect(() => layer({ ...model })).toThrow();
      expect(() => admission({ ...model }, identify)).toThrow();
      let calls = 0;
      const rules = admission(model, (entry) => {
        calls++;
        return identify(entry);
      });
      const gate = yield* Admission.pipe(Effect.provide(rules));
      const ledger = yield* Ledger.pipe(Effect.provide(guardedStore(model, rules)));
      yield* ledger.transaction((tx) => {
        let reads = 0;
        const incoming = {
          stream: protectedStream,
          id: EntryId.make("other"),
          metadata: {},
          ...save,
        };
        const result = gate.admit(incoming, {
          ...tx,
          read: (...args) => {
            reads++;
            return tx.read(...args);
          },
          get: (...args) => {
            reads++;
            return tx.get(...args);
          },
          head: (...args) => {
            reads++;
            return tx.head(...args);
          },
        });
        expect(Result.isSuccess(result)).toBe(true);
        expect(reads).toBe(0);
        put(tx, save, protectedStream);
      });
      const fact = { object, relation: "author", subject: a };
      yield* ledger.append(STREAM, EntryId.make("first"), { type: "First", body: fact });
      expect(calls).toBe(0);
      const broken: NewEntry[] = [
        { type: "Unknown", body: fact },
        ...[
          null,
          [fact],
          { object, subject: a },
          { object, relation: "author" },
          { subject: a, relation: "author" },
          { ...fact, extra: b },
          { ...fact, subject: 1 },
          { ...fact, object: false },
          { ...fact, relation: null },
          { ...fact, subject: a + ":" },
          { ...fact, object: object + ":" },
          { ...fact, subject: "unknown:x" },
          { ...fact, object: "unknown:x" },
          { ...fact, relation: "unknown" },
          { ...fact, subject: press },
          { ...fact, relation: "source" },
          { ...fact, relation: "reviewer" },
        ].map((body) => ({ type: "Write", body })),
        { type: "First", body: { ...fact, relation: "source" } },
        { type: "Delete", body: { ...fact, relation: "reviewer" } },
        { type: "First", body: { ...fact, relation: "editor" } },
        { type: "Delete", body: fact },
        { type: "First", body: fact },
      ];
      for (const [i, entry] of broken.entries()) {
        const attempt = ledger.append(STREAM, EntryId.make(`bad-${i}`), {
          ...entry,
          metadata: { caller: a },
        });
        expect(yield* Effect.flip(attempt)).toMatchObject(refused);
      }
      expect(calls).toBe(0);
      expect(yield* ledger.transaction((tx) => tx.head(STREAM).revision)).toBe(1);
    }),
  options,
);

it.effect.prop(
  "S5 direct and store changes use the current caller, context and draft",
  { books },
  ({ books: { object, a, b, c } }) => {
    const author = { object, relation: "author", subject: a } as const;
    const editor = { ...author, relation: "editor", subject: c } as const;
    const delegate = { ...author, relation: "delegate", subject: b } as const;
    const rules = admission(model, (entry) => {
      const caller = identify(entry);
      if (!caller) return undefined;
      switch (entry.metadata["context"]) {
        case "grant":
          return { ...caller, contextual: [delegate] };
        case "conflict":
          return { ...caller, contextual: [{ ...author, subject: b }] };
        case "invalid":
          return { ...caller, contextual: [{ ...author, subject: "reader:" }] };
        default:
          return caller;
      }
    });
    return Effect.gen(function* () {
      const ledger = yield* Ledger;
      let i = 0;
      const direct = (type: string, body: NewEntry["body"], caller: string, context = "") =>
        ledger.append(STREAM, EntryId.make(`direct-${i++}`), {
          type,
          body,
          metadata: { caller, context },
        });
      yield* ledger.append(STREAM, EntryId.make("start"), { type: "First", body: author });
      for (const type of ["Write", "Delete"]) {
        for (const attempt of [
          direct(type, editor, b),
          direct(type, { ...editor, subject: a }, b),
          direct(type, editor, "reader:"),
          direct(type, editor, a, "invalid"),
          direct(type, editor, a, "conflict"),
          direct(type, delegate, b, "grant"),
        ])
          expect(yield* Effect.flip(attempt)).toMatchObject(refused);
        yield* direct(type, editor, b, "grant");
        expect(yield* Effect.flip(direct(type, editor, b))).toMatchObject(refused);
        yield* direct(type, editor, a);
      }
      const proof = yield* Retitle.check(a, object);
      for (const change of [
        Relationships.write(proof, editor),
        Relationships.delete(proof, editor),
      ]) {
        for (const [call, subject] of [
          [change, a],
          [actingAs(b, change), b],
        ] as const) {
          expect(yield* Effect.flip(call)).toMatchObject({
            _tag: "Denied",
            subject,
            object,
            permission: "retitle",
          });
        }
      }
      const transfer = ledger.transaction((tx) => {
        put(tx, { type: "Write", body: { ...author, subject: b }, metadata: { caller: a } });
        put(tx, { type: "Write", body: editor, metadata: { caller: a } });
      });
      expect(yield* Effect.flip(transfer)).toMatchObject(refused);
      yield* ledger.transaction((tx) => {
        expect(tx.head(STREAM).revision).toBe(5);
        expect(Result.getOrThrow(readIn(model, tx)).index.get(object)).toEqual(
          new Map([["author", new Set([a])]]),
        );
      });
    }).pipe(Effect.provide(guardedStore(model, rules)));
  },
  options,
);
