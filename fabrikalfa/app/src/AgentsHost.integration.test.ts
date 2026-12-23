// What the project's side of its agents process says over the two real sockets, before and after its project is open (ticket 4422).
// The project behind it is a stand-in: a Ledger in memory and an open that the law ends.
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { NoSession } from "@kalfa/agents";
import * as Agent from "@kalfa/agents/program";
import { AgentId, AgentName, HumanId } from "@kalfa/identity";
import { EntryId, Ledger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import type { ListedHost } from "@kalfa/os/command";
import { dial } from "@kalfa/os/socket";
import { Process } from "@kalfa/program";
import {
  Arbitrary,
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Option,
  Result,
  Schema,
} from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Socket } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { agentsHost, Prompted, promptedAt } from "./AgentsHost.ts";
import { every } from "./AgentsSocket.test-support.ts";
import { askProject } from "./AgentsSocket.ts";
import { project } from "./CI.test-support.ts";

/** `takes` is whether an agent takes the answer it is offered. */
const world = Effect.fnUntraced(function* (takes = true) {
  const folder = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const path = mkdtempSync(join(tmpdir(), "host-"));
      chmodSync(path, 0o700);
      return path;
    }),
    (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
  );
  // A private socket is refused if others could reach it for a moment.
  yield* Effect.acquireRelease(
    Effect.sync(() => process.umask(0o077)),
    (old) => Effect.sync(() => process.umask(old)),
  );
  const ledger = yield* Ledger;
  const opened = yield* Deferred.make<Effect.Success<NonNullable<ListedHost["agents"]>>>();
  const whole = yield* Deferred.make<void>();
  const recorded: unknown[] = [];
  const offered: string[] = [];
  const host = {
    ledger,
    bind: () =>
      Effect.succeed({
        answer: (token: string) =>
          Effect.sync(() => {
            offered.push(token);
            return takes;
          }),
      }),
    turns: {
      own: {
        admit: () => Effect.die("not asked"),
        changed: () => Effect.die("not asked"),
        record: (report: unknown) => Effect.sync(() => void recorded.push(report)),
      },
    },
    agents: Deferred.await(opened),
    opened: Deferred.await(whole),
  } as unknown as ListedHost;
  const { turns } = yield* agentsHost({ folder, project }, host, {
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
  /** The project knows its agents, with this process under every name. It is not whole yet. */
  const up = (id?: typeof Process.Id.Type) =>
    Deferred.succeed(opened, {
      services: Context.make(Process, {
        whereis: () => Effect.succeed(Option.fromUndefinedOr(id && { id, program: "agent" })),
      } as unknown as Process["Service"]),
    } as never);
  /** Opens the whole project. */
  const open = (id?: typeof Process.Id.Type) =>
    Effect.andThen(up(id), Deferred.succeed(whole, undefined));
  return { ledger, turns, ask, up, open, recorded, offered };
});
const layer = Memory.layer();
const few = { arbitrary: { runs: 3 } };

it.live.prop(
  "H1 while a project opens, it says which session a prompt is for, and a cost waits until it is open",
  { lookup: every.lookup, record: every.record },
  (drawn) =>
    Effect.gen(function* () {
      const w = yield* world();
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
      const w = yield* world();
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
      const w = yield* world(takes);
      yield* w.open(other);
      const sent = yield* Effect.result(w.ask.send(reply));
      expect(w.offered).toEqual(other ? [] : [reply.receipt.token.id]);
      if (other || takes) expect(sent).toEqual(Result.succeed(!other));
      else expect(Result.isFailure(sent) && sent.failure._tag).toBe("AgentsUnavailable");
    }).pipe(Effect.scoped, Effect.provide(layer)),
  { arbitrary: { runs: 12 } },
);
