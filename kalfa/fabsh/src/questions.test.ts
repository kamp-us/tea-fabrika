import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Queue, Schema, Stream } from "effect";

import { open, key, type, enter, escape, clear } from "./terminal.test-support.ts";

it.effect.prop(
  "S10 only a visible, explicitly selected choice answers its original question",
  { n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 24 })), text: Schema.String },
  ({ n, text }) =>
    Effect.gen(function* () {
      const change = yield* Queue.unbounded<void>();
      const first = {
        offer: "first",
        reference: "r",
        session: "original",
        requester: "me",
        agent: "scout",
        path: "~/bin/land.fab",
        revision: "v1",
        text:
          "marker\x1b[31m\n" + "🌿".repeat(n) + text + "\n" + "body\n".repeat(40) + "end-marker",
      };
      const second = { ...first, offer: "second", session: "different" };
      let items = [first];
      const answers: string[] = [];
      const ui = {
        changes: Stream.fromQueue(change),
        read: Effect.sync(() => items),
        answer: (id: string, a: "share" | "cancel") =>
          Effect.sync(() => {
            answers.push(id + "-" + a);
            return "Closed" as const;
          }),
      };
      const tab = key("tab");
      const pipe = yield* open(undefined, { canPrompt: false }, {}, ui);
      yield* pipe.send(tab, key("right"), enter);
      yield* pipe.end;
      yield* Fiber.join(pipe.fiber);
      expect(pipe.output.join("")).not.toContain("marker");
      const size = { columns: 90 + n, rows: 18 };
      const term = yield* open(
        () => Effect.die("private answer submitted as line"),
        { size },
        {},
        ui,
      );
      yield* term.show({
        refresh: Effect.succeed({
          actors: new Map(),
          programs: new Map(),
          taken: new Set<string>(),
          imports: new Map([["/work", ["land"]]]),
        }),
      });
      yield* Effect.repeat(Effect.yieldNow, { times: 100 });
      yield* term.send(type("from /work use la"), tab);
      expect(yield* term.until("from /work use land")).not.toContain("marker");
      yield* term.send(clear, tab);
      const preview = yield* term.until("marker");
      expect(preview).toContain("original");
      expect(preview).not.toContain("\x1b[31m");
      expect(preview).toContain("Share once");
      yield* term.send(enter, escape);
      yield* term.until("> ");
      items = [first, second];
      yield* Queue.offer(change, undefined);
      yield* term.until("2");
      yield* term.send({ ...tab, key: { ...tab.key, shift: true } });
      yield* term.until("different");
      yield* term.resize({ columns: 12, rows: 3 });
      yield* term.until("Resize");
      yield* term.send(key("right"), enter);
      yield* term.resize(size);
      yield* term.until("different");
      yield* term.send(enter, tab);
      yield* term.until("original");
      yield* term.send(...Array.from({ length: 50 }, () => key("down")));
      yield* term.until("end-marker");
      items = [second, first];
      yield* Queue.offer(change, undefined);
      yield* term.send(key("right"), enter, enter);
      yield* term.until("Closed");
      expect(answers).toEqual(["first-share"]);
      yield* term.send(tab, key("left"), enter);
      yield* term.until("Enter to Cancel");
      yield* term.until("Closed");
      expect(answers).toEqual(["first-share", "second-cancel"]);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 3 } },
);
