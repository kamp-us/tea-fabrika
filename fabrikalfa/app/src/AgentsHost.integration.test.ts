// What the project's side of its agents process says over the two real sockets, before and after its project is open (ticket 4422).
// The project behind it is a stand-in: a Ledger in memory and an open that the law ends.
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { NoSession } from "@kalfa/agents";
import { AgentId } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import type { PayingHost } from "@kalfa/os/node";
import { dial } from "@kalfa/os/socket";
import { Process } from "@kalfa/program";
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Option, Schema } from "effect";
import { Socket } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { agentsHost, Prompted, promptedAt } from "./AgentsHost.ts";
import { every } from "./AgentsSocket.test-support.ts";
import { askProject } from "./AgentsSocket.ts";
import { project } from "./CI.test-support.ts";

const world = Effect.gen(function* () {
  const folder = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const path = mkdtempSync(join(tmpdir(), "host-"));
      chmodSync(path, 0o700);
      return path;
    }),
    (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
  );
  const ledger = yield* Ledger;
  const opened = yield* Deferred.make<Effect.Success<NonNullable<PayingHost["agents"]>>>();
  const recorded: unknown[] = [];
  const host = {
    ledger,
    bind: () => Effect.die("no agent is up"),
    turns: () => ({
      own: {
        admit: () => Effect.die("not asked"),
        changed: () => Effect.die("not asked"),
        record: (report: unknown) => Effect.sync(() => void recorded.push(report)),
      },
    }),
    agents: Deferred.await(opened),
  } as unknown as PayingHost;
  const { turns } = yield* agentsHost({ folder, project }, host, {
    facts: {
      current: () => Effect.die("not asked"),
      budget: () => Effect.die("not asked"),
    } as never,
    current: () => Effect.die("not asked"),
    mayUse: () => Effect.succeed(true),
    files: () => Effect.succeed(Option.none()),
    version: "1",
    patience: "1 second",
    failure: () => Effect.void,
    other: Effect.void,
  });
  const ask = yield* askProject(Effect.void).pipe(
    Effect.provideServiceEffect(Socket.Socket, dial(folder, sockets.project)),
  );
  const open = Effect.gen(function* () {
    const services = yield* Layer.build(Process.layerMemory());
    yield* Deferred.succeed(opened, { services } as never);
  });
  return { ledger, turns, ask, open, recorded };
});
const layer = Memory.layer();
const few = { arbitrary: { runs: 3 } };

it.live.prop(
  "H1 while a project opens, it says which session a prompt is for, and a cost waits until it is open",
  { lookup: every.lookup, record: every.record },
  (drawn) =>
    Effect.gen(function* () {
      const w = yield* world;
      const prompt = drawn.lookup.input as Parameters<typeof w.ask.lookup>[0];
      const { start, work, caller } = drawn.lookup.answer as typeof Prompted.Type;
      const mine = { start, caller, work: { ...work, agent: prompt.agent } };
      expect(yield* Effect.flip(w.ask.lookup(prompt))).toBeInstanceOf(NoSession);
      const { stream, id } = promptedAt(project, prompt.reference);
      const body = yield* Schema.encodeEffect(Prompted)({
        _tag: "prompt",
        reference: prompt.reference,
        ...mine,
      });
      yield* w.ledger.append(stream, id, { type: "prompt", body });
      expect(yield* w.ask.lookup(prompt)).toEqual({ ...prompt, ...mine });
      // Another agent gets nothing with this reference.
      const other = AgentId.make(prompt.agent + "x");
      expect(yield* Effect.flip(w.ask.lookup({ ...prompt, agent: other }))).toBeInstanceOf(
        NoSession,
      );
      const cost = yield* Effect.forkChild(
        w.ask.record(drawn.record.input as Parameters<typeof w.ask.record>[0]),
      );
      yield* Effect.sleep("300 millis");
      expect(w.recorded).toEqual([]);
      yield* w.open;
      yield* Fiber.join(cost);
      expect(w.recorded).toEqual([drawn.record.input]);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  few,
);

it.live.prop(
  "H2 with the agents process away a turn is a failure once its time is up, and never a no",
  { call: every.call },
  ({ call }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const before = performance.now();
      const exit = yield* Effect.exit(
        w.turns.call(call.input as Parameters<typeof w.turns.call>[0]),
      );
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
      expect(performance.now() - before).toBeGreaterThan(950);
      expect(performance.now() - before).toBeLessThan(3000);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  few,
);

it.live.prop(
  "H3 an answer for an agent that never started is a no, and only once the project is open",
  { send: every.send },
  ({ send }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const sent = yield* Effect.forkChild(
        w.ask.send(send.input as Parameters<typeof w.ask.send>[0]),
      );
      yield* Effect.sleep("300 millis");
      expect(sent.pollUnsafe()).toBeUndefined();
      yield* w.open;
      expect(yield* Fiber.join(sent)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  few,
);
