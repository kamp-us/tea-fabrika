import { DatabaseSync } from "node:sqlite";

/**
 * Upstream's `Activity`, without upstream's engine (`redteam/workflow/lifted.ts`), over the one record of a process.
 * Is that "two durable models side by side"? The same question as everywhere: put each durable part back alone.
 *
 * The process here is as small as it can be: one table of lines. A line is an answer from outside, or a finished input.
 */
import { NodeCrypto } from "@effect/platform-node";
import { Effect, Option, Schema } from "effect";
import { Activity } from "effect/workflow";
import { expect, it } from "vitest";

import { type Answers, recording } from "../../../redteam/workflow/lifted.ts";

const host = { asked: 0 };
const ask = Activity.make({
  name: "host",
  success: Schema.Number,
  execute: Effect.sync(() => ++host.asked),
});

type Lines = Array<{ kind: "answer" | "done"; key: string; text: string }>;
const make = (lines: Lines = []) => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE journal (seq INTEGER PRIMARY KEY, kind TEXT, key TEXT, text TEXT, UNIQUE (kind, key))",
  );
  const add = (kind: string, key: string, text: string) =>
    void db.prepare("INSERT INTO journal (kind, key, text) VALUES (?, ?, ?)").run(kind, key, text);
  for (const { key, kind, text } of lines) add(kind, key, text);
  const find = (kind: string, key: string) =>
    Option.fromNullishOr(
      (
        db.prepare("SELECT text FROM journal WHERE kind = ? AND key = ?").get(kind, key) as
          | { text: string }
          | undefined
      )?.text,
    );
  const answers: Answers = {
    get: (key) => Effect.sync(() => find("answer", key)),
    put: (key, text) => Effect.sync(() => add("answer", key, text)),
  };
  return {
    all: () =>
      db.prepare("SELECT kind, key, text FROM journal ORDER BY seq").all() as unknown as Lines,
    state: () =>
      (
        db.prepare("SELECT text FROM journal WHERE kind = 'done' ORDER BY seq").all() as Array<{
          text: string;
        }>
      ).map(({ text }) => Number(text)),
    /** One input: ask the host, then one line that says it is done and what it adds to the state. */
    take: (input: string, dies = false): Promise<unknown> =>
      Effect.runPromise(
        Effect.gen(function* () {
          if (Option.isSome(find("done", input))) return;
          const answer = yield* recording(answers, input)(ask);
          if (dies) return;
          add("done", input, String(answer));
        }).pipe(Effect.provide(NodeCrypto.layerDigest)) as Effect.Effect<void>,
      ),
  };
};

it("one table is all there is, and the finished line alone decides", async () => {
  host.asked = 0;
  const p = make();
  await p.take("a");
  await p.take("b");
  await p.take("c", true); // dies after the host answered
  expect(p.all().map(({ key, kind }) => `${kind} ${key}`)).toEqual([
    "answer a/host/1",
    "done a",
    "answer b/host/1",
    "done b",
    "answer c/host/1",
  ]);

  // Reopened: the host is not asked again.
  const whole = make(p.all());
  for (const input of ["a", "b", "c"]) await whole.take(input);
  expect([whole.state(), host.asked]).toEqual([[1, 2, 3], 3]);

  // Every answer of a finished input lost: nothing changes, since only the finished line is read.
  const noAnswers = make(p.all().filter(({ key, kind }) => kind === "done" || key.startsWith("c")));
  for (const input of ["a", "b", "c"]) await noAnswers.take(input);
  expect([noAnswers.state(), host.asked]).toEqual([[1, 2, 3], 3]);

  // The answer of the unfinished input lost: the host is asked once more, as for any call whose answer never came.
  const noLast = make(p.all().slice(0, 4));
  for (const input of ["a", "b", "c"]) await noLast.take(input);
  expect([noLast.state(), host.asked]).toEqual([[1, 2, 4], 4]);
});

it("the finished line lost, and its answer kept: the input runs again and lands on the same state, with the host left alone", async () => {
  host.asked = 0;
  const p = make();
  await p.take("a");
  await p.take("b");
  const back = make(p.all().filter(({ key, kind }) => !(kind === "done" && key === "b")));
  expect(back.state()).toEqual([1]);
  for (const input of ["a", "b"]) await back.take(input);
  expect([back.state(), host.asked]).toEqual([[1, 2], 2]);
});
