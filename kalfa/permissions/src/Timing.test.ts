import { expect, it } from "@effect/vitest";
import { Result } from "effect";

import { type Kept, Relationships } from "./internal/walk.ts";
import { Retitle } from "./Relationships.test-support.ts";

it("I7 scenario: time a fold of 10,000 changes and a check of the last transfer", async ({
  annotate,
}) => {
  const books = Array.from({ length: 2500 }, (_, i) => `book:${i}` as const);
  const history: Kept[] = [];
  for (const object of books) {
    const author = { object, relation: "author", subject: "reader:a" };
    const editor = { object, relation: "editor", subject: "reader:c" };
    history.push(
      { _tag: "replace", fact: author },
      { _tag: "add", fact: editor },
      { _tag: "remove", fact: editor },
      { _tag: "replace", fact: { ...author, subject: "reader:b" } },
    );
  }
  expect(history).toHaveLength(10_000);
  const last = books.at(-1);
  if (!last) return expect.fail("missing last book");

  const start = performance.now();
  const kept = Relationships.fold(history);
  const result = Retitle.checkIn(kept, "reader:b", last);
  const elapsed = performance.now() - start;

  await annotate(`I7 fold 10,000 changes and checkIn: ${elapsed.toFixed(2)} ms`);
  expect(Result.isSuccess(result) && result.success).toEqual({
    subject: "reader:b",
    permission: "retitle",
    object: last,
  });
  for (const object of books) {
    expect(kept.index.get(object)).toEqual(new Map([["author", new Set(["reader:b"])]]));
  }
});
