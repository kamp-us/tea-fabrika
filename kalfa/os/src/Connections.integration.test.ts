import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { defaults, Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Context, Effect, Fiber, Layer } from "effect";

import { acquire } from "./Computer.ts";
import { flowAnswers, flowReads, flowSaves, track, world } from "./Connections.test-support.ts";
import { fileOf, seed } from "./node.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { rules } from "./Writers.ts";

it.effect.prop(
  "L4 a connection on a real file keeps its start and its sends, wherever the host stops",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const file = yield* fileOf;
      let seeded = false;
      // Each host opens the file anew, and closes it when it stops.
      const f = yield* world(draw, (source, executable) =>
        Effect.gen(function* () {
          if (!seeded) yield* seed(file, source);
          seeded = true;
          const db = yield* acquire(file);
          const admitted = rules([], undefined, executable);
          return Context.get(
            yield* Layer.build(
              Sqlite.layer(Sqlite.fromNodeSqlite(db), defaults, admitted.list).pipe(
                Layer.provide(admitted.layer),
              ),
            ),
            Ledger,
          );
        }).pipe(Effect.provide(NodeServices.layer), Effect.orDie),
      );
      const t = track(f);
      /** Open the host again and stop it at one place. It runs a cut step before it is up, so it may never be. */
      const stopAt = Effect.fnUntraced(function* (match: Parameters<typeof f.pause>[0]) {
        const at = yield* f.pause(match);
        const host = yield* Effect.forkScoped(f.open);
        yield* at.reached;
        yield* Fiber.interrupt(host);
        yield* f.close;
      });
      const writes = (place: string) => (stream: string, type: string) =>
        stream === place && type !== "read";
      const t7 = [yield* f.step("box", "t7"), "t7"] as const;
      const after = [yield* f.step("box", "after"), "after"] as const;
      const line = "@t7: done -> @after.check";
      const heard = yield* f.pause(flowSaves);
      const reply = yield* f.type("ada", line);
      if (reply._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(reply)));
      yield* heard.reached;
      yield* f.close;
      // The same host stops again inside the check, and once more just after the row.
      yield* stopAt(flowReads);
      yield* stopAt(flowAnswers);
      yield* f.open;
      const { send } = yield* f.mail(reply.position);
      const answer = yield* f.answered(send);
      expect(answer).toMatchObject({
        since: reply.position,
        number: 1,
        result: { _tag: "connected" },
      });
      expect(yield* f.told("ada", send)).toBe(`connected ${line} · starts with the next done`);
      t.line("ada", t7[0], "done", after[0], "check", reply.position);
      yield* t.say("noor", t7);
      yield* t.say("noor", t7, "end");
      const chosen = yield* f.pause(writes("os/handoffs"));
      const { step } = yield* f.post({ _tag: "look" });
      yield* chosen.reached;
      yield* f.close;
      yield* stopAt(writes("os/sends"));
      yield* f.open;
      yield* f.ended(step);
      expect(yield* t.drain()).toEqual({ sent: 1, refused: 0 });
      expect(yield* f.answers).toHaveLength(1);
      expect(yield* f.sends).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);
