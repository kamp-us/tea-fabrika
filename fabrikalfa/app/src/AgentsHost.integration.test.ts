// What the project's side of its agents process says over the two real sockets, before and after its project is open (ticket 4422).
// The project behind it is a stand-in: a Ledger in memory and an open that the law ends.
import { expect, it } from "@effect/vitest";
import { NoSession } from "@kalfa/agents";
import * as Agent from "@kalfa/agents/program";
import { AgentId, AgentName, HumanId } from "@kalfa/identity";
import { EntryId, Ledger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { listen } from "@kalfa/os/socket";
import { Process } from "@kalfa/program";
import { Arbitrary, Cause, Effect, Exit, Fiber, Result, Schema } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { SocketServer } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { world } from "./AgentsHost.test-support.ts";
import { every, pass } from "./AgentsSocket.test-support.ts";
import { serveAgents } from "./AgentsSocket.ts";
import { project } from "./CI.test-support.ts";

const layer = Memory.layer();
const few = { arbitrary: { runs: 3 } };

it.live.prop(
  "H1 while a project opens, it says which session a prompt is for, and a cost waits until it is open",
  { lookup: every.lookup, record: every.record },
  (drawn) =>
    Effect.gen(function* () {
      const w = yield* world();
      const prompt = drawn.lookup.input as Parameters<typeof w.ask.lookup>[0];
      const { start, work, caller } = drawn.lookup.answer as Agent.Origin;
      const mine = { start, caller, work: { ...work, agent: prompt.agent } };
      expect(yield* Effect.flip(w.ask.lookup(prompt))).toBeInstanceOf(NoSession);
      yield* w.on(w.files.prompt({ reference: prompt.reference, ...mine }));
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
      yield* w.open();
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
      const w = yield* world({ patience: "1 second" });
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

it.effect.prop(
  "H5 once the project is open, a turn waits for the agents process however long that is away, and gets there once, by itself",
  { call: every.call },
  ({ call }) =>
    Effect.gen(function* () {
      const w = yield* world();
      yield* w.open();
      const turn = yield* Effect.forkChild(
        w.turns.call(call.input as Parameters<typeof w.turns.call>[0]),
      );
      // Fixed: longer than the waits before all restarts of the installed agent program, 71 seconds, with all their tries.
      yield* pass(90);
      expect(turn.pollUnsafe()).toBeUndefined();
      const asked: unknown[] = [];
      const never = () => Effect.die("not asked");
      yield* serveAgents(
        {
          call: (operation) =>
            Effect.sync(() => {
              asked.push(operation);
              return true;
            }),
          retire: never,
          issue: never,
          resume: never,
        },
        () => Effect.void,
      ).pipe(
        Effect.provideServiceEffect(SocketServer.SocketServer, listen(w.folder, sockets.agents)),
      );
      for (let left = 200; left > 0 && !turn.pollUnsafe(); left--) yield* pass(1);
      expect(turn.pollUnsafe()).toEqual(Exit.succeed(true));
      yield* pass(5);
      expect(asked).toEqual([call.input]);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  few,
);

it.live.prop(
  "H6 a prompt gets its name also when the agents process is only a moment away, and with nobody there it is asked again",
  { given: every.issue },
  ({ given }) =>
    Effect.gen(function* () {
      const w = yield* world({ patience: "2 seconds" });
      const { origin, request } = given.input as Record<"origin" | "request", never>;
      expect(yield* Effect.flip(w.issue(origin, request))).toMatchObject({
        _tag: "AgentsUnavailable",
      });
      const issued = yield* Effect.forkChild(w.issue(origin, request));
      yield* Effect.sleep("300 millis");
      const never = () => Effect.die("not asked");
      const answer = given.answer as { readonly reference: string };
      yield* serveAgents(
        { call: never, retire: never, issue: () => Effect.succeed(answer), resume: never },
        () => Effect.void,
      ).pipe(
        Effect.provideServiceEffect(SocketServer.SocketServer, listen(w.folder, sockets.agents)),
      );
      expect(yield* Fiber.join(issued)).toEqual(answer);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  few,
);

it.live.prop(
  "H3 an answer for an agent that never started is a no, and only once the project is open",
  { send: every.send },
  ({ send }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const sent = yield* Effect.forkChild(
        w.ask.send(send.input as Parameters<typeof w.ask.send>[0]),
      );
      yield* w.up();
      yield* Effect.sleep("300 millis");
      expect(sent.pollUnsafe()).toBeUndefined();
      yield* w.open();
      expect(yield* Fiber.join(sent)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  few,
);

it.live.prop(
  "H4 an answer goes to its agent, also when that one is only down for now. One it does not take is asked again, and only one whose name another agent has gets a no",
  {
    send: every.send,
    started: Arbitrary.schema(Agent.Receipt),
    life: Arbitrary.schema(Schema.Literals(["down", "deaf", "over"])),
  },
  ({ send, started, life }) =>
    Effect.gen(function* () {
      const takes = life !== "deaf";
      const other = life === "over" ? Process.Id.make(SecureRandom.uuidV4Unsafe()) : undefined;
      const reply = send.input as Parameters<typeof w.ask.send>[0];
      const { agent } = reply.receipt.work;
      const [human, name] = [HumanId.make("member"), AgentName.make("scout")];
      const none = { typed: null, resolved: null };
      const id = EntryId.make(agent);
      const ledger = yield* Ledger;
      const request = { project, name, harness: "first", model: none, effort: none };
      yield* ledger.append("agents/requests", id, {
        type: "requested",
        body: { ...request, human, agent },
      });
      yield* ledger.append("agents/summons", id, {
        type: "summoned",
        body: { ...started, agent, name: human + "/" + name },
      });
      const w = yield* world({ takes });
      yield* w.open(other);
      const sent = yield* Effect.result(w.ask.send(reply));
      expect(w.offered).toEqual(other ? [] : [reply.receipt.token.id]);
      if (other || takes) expect(sent).toEqual(Result.succeed(!other));
      else expect(Result.isFailure(sent) && sent.failure._tag).toBe("AgentsUnavailable");
    }).pipe(Effect.scoped, Effect.provide(layer)),
  { arbitrary: { runs: 12 } },
);
