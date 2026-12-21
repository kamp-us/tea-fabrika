import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { readIn, STREAM } from "@kalfa/permissions/ledger";
import { Effect, Result } from "effect";

import { model, Retitle } from "./Relationships.test-support.ts";
import { guarded, protectedStream, put, save } from "./RelationshipsLedger.test-support.ts";

it("T8 scenario: time 10,000 changes and one admission check of the last transfer", async ({
  annotate,
}) => {
  const books = Array.from({ length: 2500 }, (_, i) => `book:${i}` as const);
  const last = books.at(-1);
  if (!last) return expect.fail("missing last book");

  const runs: {
    elapsed: number;
    kept: Parameters<typeof Retitle.checkIn>[0];
    answer: ReturnType<typeof Retitle.checkIn>;
  }[] = [];
  const ledger = await Effect.runPromise(
    guarded((tx) => {
      const start = performance.now();
      const kept = readIn(model, tx);
      if (Result.isFailure(kept)) return Result.fail(kept.failure.message);
      const answer = Retitle.checkIn(kept.success, "reader:b", last);
      const elapsed = performance.now() - start;
      runs.push({ elapsed, kept: kept.success, answer });
      return Result.isSuccess(answer) ? Result.void : Result.fail(answer.failure.message);
    }),
  );

  const head = await Effect.runPromise(
    ledger.transaction((tx) => {
      for (const object of books) {
        const author = { object, relation: "author", subject: "reader:a" };
        const editor = { object, relation: "editor", subject: "reader:c" };
        put(tx, { type: "First", body: author });
        put(tx, { type: "Write", body: editor });
        put(tx, { type: "Delete", body: editor });
        put(tx, { type: "Write", body: { ...author, subject: "reader:b" } });
      }
      return tx.head(STREAM);
    }),
  );
  expect(head.revision).toBe(10_000);
  await Effect.runPromise(ledger.append(protectedStream, EntryId.make("save"), save));
  expect(runs).toHaveLength(1);
  for (const { elapsed, kept, answer } of runs) {
    await annotate(`T8 admission readIn and checkIn: ${elapsed.toFixed(2)} ms`);
    expect(Result.getOrThrow(answer)).toEqual({
      subject: "reader:b",
      permission: "retitle",
      object: last,
    });
    expect(kept.index.size).toBe(books.length);
    for (const object of books) {
      expect(kept.index.get(object)).toEqual(new Map([["author", new Set(["reader:b"])]]));
    }
  }
});
