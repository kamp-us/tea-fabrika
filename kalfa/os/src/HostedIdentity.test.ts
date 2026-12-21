import { expect, it } from "@effect/vitest";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { RegisteredRunnerObject, startHosted } from "@kalfa/program/cloudflare";
import { Effect, Fiber, Schema } from "effect";

import { state, serveProject } from "./Hosted.test-support.ts";
import { SendDoor } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { draws, depth } from "./Tree.test-support.ts";

it.effect.prop(
  "H6 authentication precedes receipt recovery after another process takes the name",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const seen: number[] = [];
      const program = Program.make("text").pipe(
        Program.inputs(Schema.Int, function* (value) {
          seen.push(value);
          if (value === draw.word) yield* Process.finish;
        }),
      );
      const {
        computer: place,
        ledger,
        runner,
        guest,
        install,
        run,
        p,
        name,
        local,
        inbox,
        bind,
      } = yield* lab(draw, [program]);
      const calls = yield* serveProject(runner);
      const installed = { program, version: version(draw.id) };
      const Runner = RegisteredRunnerObject({
        programs: [installed],
        place,
        ledger: () => ({ namespace: { getByName: () => calls }, name: "workspace" }),
      });
      const durable = new Map<string, ReturnType<typeof state>>();
      const runners = {
        getByName: (id: string) => {
          const ctx = durable.get(id) ?? state(id);
          durable.set(id, ctx);
          return new Runner(ctx, {});
        },
      };
      const room = "public";
      const start = Effect.fnUntraced(function* (request: string) {
        const answer = yield* startHosted(
          { place, runners },
          { ...installed, name, request, room },
        ).pipe(Effect.provideService(RemoteLedger, runner));
        if (answer._tag !== "started" || !answer.id)
          return yield* Effect.die("no registered process");
        return { id: answer.id, name, room, computer: place };
      });
      const a = yield* start("first");
      const lost = Ledger.of({
        ...ledger,
        transaction: (step) => Effect.andThen(ledger.transaction(step), Effect.interrupt),
      });
      const cut = yield* install([guest], lost);
      yield* Fiber.await(yield* Effect.forkChild(cut.run(cut.p.submit(a, local, draw.word))));
      const [entry] = yield* read(ledger, inbox);
      expect(entry?.type).toBe("addressed");
      yield* Effect.promise(async () => runners.getByName(a.id).alarm());
      expect(seen).toEqual([draw.word]);
      const b = yield* start("next");
      expect(b.id).not.toBe(a.id);
      const retry = p.submit(a, local, draw.word);
      const receipt = {
        _tag: "accepted",
        stream: inbox,
        entry: entry?.id,
        revision: entry?.revision,
        position: entry?.position,
      };
      const invalid = (yield* bind([])).sendDoor;
      for (const [attempt, reason] of [
        [run(p.submit(a, local, draw.word + 1)), "conflict"],
        [run(p.submit(b, local, draw.word)), "conflict"],
        [Effect.provideService(retry, SendDoor, invalid), "unauthenticated"],
      ] as const) {
        expect(yield* run(retry)).toEqual(receipt);
        expect((yield* Effect.flip(attempt)).reason).toBe(reason);
      }
      expect(yield* run(p.submit(a, delivery("late"), draw.word))).toEqual({
        _tag: "refused",
        reason: "NoProcess",
      });
      expect((yield* run(p.submit(b, delivery("new"), draw.word + 1)))._tag).toBe("accepted");
      yield* Effect.promise(async () => runners.getByName(a.id).alarm());
      expect(seen).toHaveLength(1);
      yield* Effect.promise(async () => runners.getByName(b.id).alarm());
      expect(seen).toEqual([draw.word, draw.word + 1]);
      expect(yield* read(ledger, inbox)).toHaveLength(2);
      expect(yield* run(retry)).toEqual(receipt);
    }).pipe(Effect.scoped),
  depth,
);
