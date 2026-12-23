import { expect, expectTypeOf, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Result, Schema } from "effect";

import * as ci from "./ci.fab.ts";
import * as deliver from "./deliver.fab.ts";
import * as review from "./review.fab.ts";

type Reviewed = typeof review.reviewed.success.Type;

// Plants: add a fourth event; make `by` text; let the host answer that it still waits; leave `metadata` out of the request.
it("V4 type: one input, the three events of the adopted list, and a host that can say only how a review ended", () => {
  const { args, events, inputs, needs, outputs, startup } = Result.getOrThrow(
    Program.inspect(review.declaration),
  );
  expect(args).toEqual({ by: { type: "ActorName" }, reviewMaxAge: { type: "Duration" } });
  expect(outputs).toEqual({});
  expect(startup).toEqual({ actions: [] });
  expect(
    Object.entries(inputs).map(([name, { actions, fields }]) => [name, actions, fields]),
  ).toEqual([
    ["check", ["turn", "publish"], { commit: { type: "commit" } }],
    ["@reviewed", [], expect.anything()],
  ]);
  expect(events).toMatchObject({
    approved: { fields: { commit: { type: "commit" } } },
    changes: { fields: { commit: { type: "commit" }, notes: { type: "String" } } },
    stuck: { fields: { why: { type: "String" } } },
  });
  expect(Object.keys(events).toSorted()).toEqual(["approved", "changes", "stuck"]);
  // A script checks the next commit in the same step, so no event ends it.
  for (const event of Object.values(events)) expect(event.final).toBeUndefined();
  expect(needs).toMatchObject([{ role: "work", path: [], operation: "review", version: "1" }]);
  expect(Object.keys(review.review.input.fields).toSorted()).toEqual([
    "args",
    "commit",
    "id",
    "metadata",
    "token",
  ]);
  expectTypeOf<typeof review.review.answer.Type>().toEqualTypeOf<void>();
  expectTypeOf<Reviewed["_tag"]>().toEqualTypeOf<"approved" | "changes" | "stuck">();
  expectTypeOf<Extract<Reviewed, { _tag: "stuck" }>["why"]>().toEqualTypeOf<
    | "author"
    | "unknown"
    | "agent"
    | "ticket"
    | "plan"
    | "newer"
    | "build"
    | "large"
    | "asker"
    | "payer"
    | "start"
    | "cut"
    | "stopped"
    | "unclear"
    | "changed"
    | "unpublished"
  >();
});

// Plant: write the check of a commit again in `review`, or in `deliver`.
it("V4 a commit goes from ci to review to deliver, since a script passes one on only between two uses of the very same check", () => {
  const { check } = review.declaration.inputs;
  const { approved } = review.declaration.events;
  expect(ci.declaration.events.passed.fields.commit.ast).toBe(check.fields.commit.ast);
  expect(approved.fields.commit.ast).toBe(deliver.declaration.inputs.ready.fields.commit.ast);
});

// Plants: take an empty list; take a blank note.
it("V4 vector: changes without a note, or with a blank one, are no answer and no event", () => {
  const commit = "3f2a9c1".padEnd(40, "0");
  const answer = Schema.is(review.reviewed.success);
  const event = Schema.is(review.declaration.events.changes);
  for (const [notes, valid] of [
    [["One."], true],
    [["One.", "Two."], true],
    [[], false],
    [["One.", " \n"], false],
  ] as const)
    expect(answer({ _tag: "changes", commit, notes }), JSON.stringify(notes)).toBe(valid);
  const one = "\n\n## Note\n\nOne.";
  for (const [notes, valid] of [
    ["1 note" + one, true],
    ["2 notes" + one + one, true],
    ["12 notes" + one, true],
    ["0 notes" + one, false],
    ["1 notes" + one, false],
    ["2 note" + one, false],
    ["2 notes and a secret" + one, false],
    ["\n2 notes" + one, false],
    ["2 notes\n\n", false],
    ["2 notes\n\nOne.", false],
    ["One.", false],
    ["", false],
  ] as const)
    expect(event({ commit, notes }), JSON.stringify(notes)).toBe(valid);
});
