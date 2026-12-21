import { expect, it } from "@effect/vitest";
import { BadRow, Ledger, type NewEntry, type Transaction } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { type Change, readIn, replay, STREAM } from "@kalfa/permissions/ledger";
import { Arbitrary, Effect, Redacted, Result, Schema } from "effect";

import { causeTexts, failures } from "./Errors.test-support.ts";
import { pick } from "./Generators.test-support.ts";
import { PermissionsUnavailable } from "./index.ts";
import { books, model, options, Retitle } from "./Relationships.test-support.ts";
import { put } from "./RelationshipsLedger.test-support.ts";

type Fact = Change["body"];

const membership = (facts: ReadonlyArray<Fact>) => {
  const expected = new Map<string, Map<string, Set<string>>>();
  for (const { object, relation, subject } of facts) {
    const held = expected.get(object) ?? new Map<string, Set<string>>();
    held.set(relation, (held.get(relation) ?? new Set<string>()).add(subject));
    expected.set(object, held);
  }
  return expected;
};

const pages = (tx: Transaction, count: number, limit: number) => {
  const reads: Parameters<Transaction["read"]>[] = [];
  const read = readIn(model, {
    ...tx,
    read: (...args) => {
      reads.push(args);
      const [stream, after, options] = args;
      return tx.read(stream, after, { ...options, limit });
    },
  });
  expect(reads).toEqual(
    Array.from({ length: Math.max(1, Math.ceil(count / limit)) }, (_, i) => [
      "permissions/relationships",
      i * limit,
    ]),
  );
  return read;
};

const extra = Arbitrary.array(
  Arbitrary.all({
    type: pick(["Write", "Delete"]),
    who: pick(["a", "b", "c"]),
  }),
  { maxLength: 6 },
);

it.effect.prop(
  "T2 each prefix replays in order from one stream and preserves earlier reads",
  { books, extra, reverse: pick([true, false]) },
  ({ books: refs, extra, reverse }) =>
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      const { object, other, a, b, c } = refs;
      const author = { object, relation: "author", subject: a };
      const transfer = { ...author, subject: b };
      const independent = [
        { ...author, object: other },
        { ...author, relation: "delegate" },
      ];
      yield* ledger.transaction((tx) => {
        const saved: [Parameters<typeof Retitle.checkIn>[0], ReturnType<typeof membership>][] = [];
        let expected: Fact[] = [];
        const compare = () => {
          const wanted = membership(expected);
          for (const limit of [1, 2]) {
            const current = Result.getOrThrow(pages(tx, tx.head(STREAM).revision, limit));
            expect(current.index).toEqual(wanted);
            saved.push([current, wanted]);
          }
        };
        const keep = (type: Change["type"], body: Fact) => {
          put(tx, { type, body, metadata: { unrelated: { subject: c } } });
          compare();
        };
        put(tx, { type: "First", body: transfer }, "other");
        compare();
        expected.push(author);
        keep("First", author);
        put(tx, { type: "bad", body: null }, "other");
        expected = [transfer];
        keep("Write", transfer);
        expected = [author];
        keep("Write", author);
        for (const fact of reverse ? independent.toReversed() : independent) {
          expected.push(fact);
          keep("Write", fact);
        }
        expected = [...independent, transfer];
        keep("Write", transfer);
        keep("Write", transfer);
        for (const [type, subject] of [
          ["Write", a],
          ["Write", b],
          ["Write", a],
          ["Delete", c],
          ["Delete", a],
          ["Delete", b],
          ["Write", b],
          ...extra.map(({ type, who }) => [type, refs[who]] as const),
        ] as const) {
          const fact = { object, relation: "editor", subject };
          if (type === "Write") expected.push(fact);
          else expected = expected.filter((f) => f.relation !== "editor" || f.subject !== subject);
          keep(type, fact);
        }
        for (const [read, wanted] of saved) expect(read.index).toEqual(wanted);
      });
    }).pipe(Effect.provide(MemoryLedger.layer())),
  options,
);

it.effect.prop(
  "T3 a bad change stops replay at its page and hides the cause in BadRow",
  { books },
  ({ books: { object, a, b, press } }) =>
    Effect.gen(function* () {
      const fact = { object, relation: "author", subject: a };
      const good = { type: "Write", body: fact };
      const bad: NewEntry[] = [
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
          { ...fact, subject: a.replace("reader:", "unknown:") },
          { ...fact, object: object + ":" },
          { ...fact, object: object.replace("book:", "unknown:") },
          { ...fact, relation: "unknown" },
          { ...fact, subject: press },
          { ...fact, relation: "source" },
          { ...fact, relation: "reviewer" },
        ].map((body) => ({ type: "Write", body })),
        { type: "First", body: { ...fact, relation: "source" } },
        { type: "Delete", body: { ...fact, relation: "reviewer" } },
        { type: "First", body: { ...fact, relation: "editor" } },
        { type: "Delete", body: fact },
      ];
      for (const broken of bad) {
        for (const prefix of [[], [good, good]]) {
          const ledger = yield* Ledger.pipe(Effect.provide(MemoryLedger.layer()));
          yield* ledger.transaction((tx) => {
            for (const entry of [...prefix, broken, good]) put(tx, entry);
            const answer = pages(tx, prefix.length + 1, 1);
            if (Result.isSuccess(answer)) return expect.fail("accepted an invalid change");
            const { failure } = answer;
            expect(Schema.is(PermissionsUnavailable)(failure)).toBe(true);
            expect(Schema.is(BadRow)(failure.reason)).toBe(true);
            expect(failure.cause).toBe(failure.reason);
            expect(Redacted.isRedacted(failure.reason.cause)).toBe(true);
            expect(Redacted.value(failure.reason.cause)).toBeInstanceOf(Error);
          });
        }
      }
    }),
  options,
);

it.effect.prop(
  "T4 read failures keep their identity and caller defects escape",
  { books, causeTexts },
  ({ books: { object, a }, causeTexts }) =>
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      const closed = yield* ledger.transaction((tx) => {
        let calls = 0;
        const broken = (cause: unknown, afterPages: number): Transaction => ({
          ...tx,
          read: (stream, after) => {
            calls++;
            if (after >= afterPages) throw cause;
            return tx.read(stream, after, { limit: 1 });
          },
        });
        const defect = new Error(causeTexts);
        expect(() => readIn({ ...model }, broken(defect, 0))).toThrow();
        expect(calls).toBe(0);
        for (let i = 0; i < 2; i++)
          put(tx, { type: "Write", body: { object, relation: "author", subject: a } });
        for (const count of [0, 1]) {
          for (const { failure } of failures(causeTexts)) {
            const answer = readIn(model, broken(failure, count));
            if (Result.isSuccess(answer)) return expect.fail("returned partial relationships");
            expect(Schema.is(PermissionsUnavailable)(answer.failure)).toBe(true);
            expect(answer.failure.reason).toBe(failure);
            expect(answer.failure.cause).toBe(failure);
          }
          expect(() => readIn(model, broken(defect, count))).toThrow(defect);
        }
        return tx;
      });
      expect(() => readIn(model, closed)).toThrow();
    }).pipe(Effect.provide(MemoryLedger.layer())),
  options,
);

it.effect.prop(
  "T9 each validated step agrees with bulk replay and preserves every prefix",
  { books, extra },
  ({ books: refs, extra }) =>
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      const { object, a, b, press } = refs;
      const first = { object, relation: "author", subject: a };
      const edit = { ...first, relation: "editor" };
      const changes: Change[] = [
        { type: "First", body: first },
        { type: "Write", body: { ...first, subject: b } },
        { type: "Write", body: edit },
        { type: "Write", body: edit },
        { type: "Delete", body: edit },
        ...extra.map(({ type, who }) => ({ type, body: { ...edit, subject: refs[who] } })),
      ];
      yield* ledger.transaction((tx) => {
        const { empty, step } = replay(model);
        const saved = [[empty, Result.getOrThrow(readIn(model, tx))]];
        let current = empty;
        for (const change of changes) {
          put(tx, change);
          current = Result.getOrThrow(step(current, change));
          saved.push([current, Result.getOrThrow(readIn(model, tx))]);
          for (const bad of [
            { type: "Unknown", body: first },
            { type: "First", body: edit },
            { type: "Delete", body: first },
            { type: "Write", body: { ...edit, relation: "printer" } },
            { type: "Write", body: { ...first, object: press } },
            { type: "Write", body: { ...first, subject: press } },
            { type: "Write", body: { ...first, extra: true } },
          ]) {
            const result = step(current, bad);
            if (Result.isSuccess(result)) return expect.fail("invalid step advanced replay");
            expect(Schema.is(BadRow)(result.failure.reason)).toBe(true);
          }
        }
        for (const [prefix, bulk] of saved) expect(prefix).toEqual(bulk);
      });
    }).pipe(Effect.provide(MemoryLedger.layer())),
  options,
);
