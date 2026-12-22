import { createRequire } from "node:module";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import os from "../package.json" with { type: "json" };
import { picture, requests } from "./Follow.test-support.ts";
import { SendDoor } from "./index.ts";
import { fileOf, seed } from "./node.test-support.ts";
import { programFor, setup } from "./RoomFlow.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "The published Node prompt finds an earlier SQLite start without running outputs",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const entry = join(import.meta.dirname, "..", os.publishConfig.exports["./node"].default);
      const load = createRequire(import.meta.url);
      const { open }: typeof import("@kalfa/os/node") = load(entry);
      // Node and Vitest each have their own program registry. Bind in the host's graph.
      const runtime: typeof import("@kalfa/program") = load("@kalfa/program");
      const ci = yield* programFor(Effect.void, runtime);
      const f = yield* setup(draw);
      const file = yield* fileOf;
      const options = {
        computer: f.installed.computer,
        senders: f.chain,
        file,
        programs: [ci.program] as const,
        versions: new Map([[ci.program, f.release]]),
      };
      const shell = {
        direct: new Map([[ci.registration, { ...f.selected, declaration: ci.declaration }]]),
      };
      const { sendDoor } = yield* f.bind(f.chain);
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      const source = "  " + f.first + "  ";
      const original = yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* open(options);
          const prompt = yield* host.fabsh(shell).prompt(f.path);
          const start = Effect.fnUntraced(function* (line: string) {
            expect((yield* prompt.line(line))._tag).toBe("accepted");
            const send = (yield* host.find()).at(-1)!.send;
            const step = yield* Effect.repeat(host.step(send), { until: (step) => !!step });
            if (step?.result._tag !== "started") return yield* Effect.die("missing start");
            return step.result.to;
          });
          const first = yield* start(source);
          expect((yield* prompt.line("@after finish"))._tag).toBe("accepted");
          yield* Effect.repeat(host.whereis(first.name), { until: Option.isNone });
          const second = yield* start(f.second);
          return { first, second };
        }).pipe(Effect.provideService(SendDoor, sendDoor)),
      );
      const host = yield* open(options);
      const { first, second } = original;
      const prompt = yield* host
        .fabsh(shell)
        .prompt(f.path)
        .pipe(Effect.provideService(SendDoor, sendDoor));
      const { inspect } = yield* prompt.display;
      expect(inspect).toBeTypeOf("function");
      if (!inspect) return yield* Effect.die("missing inspection");
      const before = [...ci.outputs];
      for (const job of ["after", first.id]) {
        const view = yield* inspect(job);
        expect(view.local).toEqual([]);
        expect(view.team[0]).toMatchObject({ source, job: first.id, work: { _tag: "started" } });
        expect(view.jobs.map((j) => j.id)).toEqual(
          job === "after" ? [first.id, second.id] : [first.id],
        );
      }
      expect(ci.outputs).toEqual(before);
      expect(ci.inputs).toEqual([]);
      expect(ci.starts).toEqual([draw.id, draw.id + 1]);
      const follow = yield* host
        .follow(requests(second).open)
        .pipe(Effect.provideService(SendDoor, sendDoor));
      expect(picture(follow).steps[0]?.outputs).toEqual({ current: draw.id + 1 });
      expect(ci.outputs).toEqual([...before, draw.id + 1]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
