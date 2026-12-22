import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { answers } from "./Answer.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { enter, screen, type } from "./Terminal.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "A1 an answer that lost to another person never goes to the question that opened after it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { ada, noor, to, calls } = f;
      const mine = '@t7 fix --notes "rename the flag"';
      yield* f.report(to, 1, "failed", "c4");
      const s = yield* screen(ada, ada.client, "/public", true, 14);
      // The first Enter shows what the answer does. It sends nothing.
      yield* s.send(type(mine), enter);
      const shown = yield* s.latest;
      yield* f.quiet;
      expect(calls).toEqual([]);
      expect(shown).toContain("Answer @t7 fix · c4 · started by " + f.owner);
      expect(shown).toContain("> " + mine);
      // Noor reads the same question and answers it first.
      const other = yield* noor.prompt;
      const line = '@t7 fix --notes "from noor"';
      const asked = yield* other.line(line);
      if (asked._tag !== "confirmationRequired" || !asked.question)
        return yield* Effect.die("noor was not asked");
      const answer = { source: line, question: asked.question.id };
      expect((yield* other.submit(answer, delivery("noor")))._tag).toBe("accepted");
      yield* f.settle(
        Effect.sync(() => calls.length),
        (n) => n === 1,
        "noor's notes",
      );
      yield* f.report(to, 1, "failed", "c5");
      yield* s.send(enter);
      const lost = yield* s.latest;
      yield* f.quiet;
      expect(calls).toEqual(["from noor"]);
      expect(lost).toContain(f.member + " answered @t7 fix for c4. Your notes weren't sent.");
      expect(lost).toContain("> " + mine);
      // The same Enter again gets the same answer, and the new question still waits.
      yield* s.send(enter);
      expect(yield* s.latest).toContain(f.member + " answered @t7 fix for c4.");
      yield* f.quiet;
      expect(calls).toEqual(["from noor"]);
      expect((yield* f.latest(to)).questions).toMatchObject([
        { trigger: { event: { data: { commit: "c5" } } } },
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "A2 an agent that may use the room cannot send to the input a person is answering",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { ada, to, calls } = f;
      const mine = '@t7 fix --notes "rename the flag"';
      yield* f.report(to, 1, "failed", "c4");
      const s = yield* screen(ada, ada.client, "/public", true, 14);
      yield* s.send(type(mine), enter);
      yield* s.latest;
      const helper = yield* f.as([f.agent]);
      const typed = { _tag: "fix", data: { notes: "from the agent" } };
      expect((yield* helper.submit(to, "agent", typed))._tag).toBe("accepted");
      yield* f.quiet;
      expect(calls).toEqual([]);
      expect(yield* helper.told).toContain("@t7 fix waits for an answer. Nothing was sent.");
      // The question is still hers, and what she read still holds.
      yield* s.send(enter);
      yield* f.settle(
        Effect.sync(() => calls.length),
        (n) => n > 0,
        "ada's notes",
      );
      yield* f.quiet;
      expect(calls).toEqual(["rename the flag"]);
      expect((yield* f.latest(to)).questions).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);
