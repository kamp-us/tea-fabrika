// SCRATCH for ticket 3344, never committed: what a local project does with messages that wait when a stop or kill is decided.
import { it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { Cause, Deferred, Effect, Exit, Schema } from "effect";

import { job, line, released } from "./Confirmation.test-support.ts";
import { SendDoor } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { lab, nameOf } from "./Pause.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");

it.effect.prop(
  "LOCAL waiting sends when a stop or kill is decided",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const trap of [false, true])
        for (const action of ["stop", "kill"] as const) {
          const busy = yield* Deferred.make<void>();
          const gate = yield* Deferred.make<void>();
          const ran: string[] = [];
          const input = trap ? Schema.Union([Schema.String, Process.Exit]) : Schema.String;
          const worker = Program.make("worker").pipe(
            Program.inputs(input, function* (s) {
              ran.push(typeof s === "string" ? s : "EXIT");
              if (s === "hold") {
                yield* Deferred.succeed(busy, undefined);
                yield* Deferred.await(gate);
              }
            }),
          );
          const f = yield* lab(draw, [worker as never]);
          const registry = yield* f.open;
          const to = yield* f.start(registry, nameOf("job" + action + (trap ? "t" : "p")), worker as never);
          const home = { project: f.project, place: f.computer };
          const other = yield* f.connect([f.host]);
          const sender = commands(f.runner, home, [f.guest], [worker as never], f.root);
          const issuer = id();
          const peer = commands(other.runner, home, [f.host], [worker as never], issuer);
          const mine = (yield* f.bind([f.guest])).sendDoor;
          const theirs = (yield* f.bind([f.host])).sendDoor;
          yield* f.send(to, "a", "hold");
          yield* Deferred.await(busy);
          yield* f.send(to, "b", "ok");
          const local = delivery("c");
          const receipt = yield* peer.submit(to, local, "wait").pipe(Effect.provideService(SendDoor, theirs));
          yield* f.send(to, "d", "ok");
          const takesBefore = (yield* read(f.ledger, "os/takes")).length;
          const ask = job(to, action, id());
          const answer = yield* f.submit(line(ask), "prompt", ask);
          const late = yield* Effect.exit(f.send(to, "e", "ok"));
          yield* Deferred.succeed(gate, undefined);
          yield* released(f.ledger, to.name);
          const takes = (yield* read(f.ledger, "os/takes")).length;
          const refusals = (yield* read(f.ledger, "os/refusals")).length;
          const mineRows = yield* sender.find().pipe(Effect.provideService(SendDoor, mine));
          const theirRows = yield* peer.find().pipe(Effect.provideService(SendDoor, theirs));
          const asked = yield* Effect.exit(peer.result({ issuer, local }).pipe(Effect.provideService(SendDoor, theirs)));
          const facts = (yield* read(f.ledger, "processes/" + to.name)).map((r) => r.type).join(" ");
          log(
            "LOCAL",
            action,
            trap ? "trap" : "plain",
            "| the command answered",
            answer._tag,
            "| bodies run:",
            ran.join(","),
            "| takes before the decision",
            takesBefore,
            "after release",
            takes,
            "refusal rows",
            refusals,
            "| sends a,b,d (no wait):",
            mineRows.map((r) => r.outcome?._tag ?? "none").join(","),
            "| send c (wait): receipt",
            (receipt as { _tag: string })._tag,
            "found",
            theirRows.map((r) => r.outcome?._tag ?? "none").join(","),
            "| result asked after release:",
            Exit.isSuccess(asked) ? JSON.stringify(asked.value) : "failed " + String((Cause.squash(asked.cause) as { reason?: string }).reason ?? Cause.squash(asked.cause)).slice(0, 80),
            "| a send after the decision (e):",
            Exit.isSuccess(late) ? JSON.stringify(late.value).slice(0, 120) : "failed " + String(Cause.squash(late.cause)).slice(0, 100),
            "| facts:",
            facts,
          );
        }
    }).pipe(Effect.scoped),
  depth,
);
