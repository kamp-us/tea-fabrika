import { expect, it } from "@effect/vitest";
import { AdmissionRefused, EntryId, Revision, type Transaction } from "@kalfa/ledger";
import { readIn, STREAM } from "@kalfa/permissions/ledger";
import { Effect, Exit, Result, Schema } from "effect";

import type { Denied, PermissionsUnavailable, RelationshipStore } from "./index.ts";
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
