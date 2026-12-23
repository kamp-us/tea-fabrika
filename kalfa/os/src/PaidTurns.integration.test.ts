// S1: an installed project shows its open paid turns when somebody stops a job. Only `openWith` on a real file proves what
// an installer gets without asking for it.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { EntryId } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Option, Result, Schema } from "effect";

import { job as control, line } from "./Confirmation.test-support.ts";
import { type ControlAuthority, SendDoor } from "./index.ts";
import { delivery, fileOf, seed, started } from "./node.test-support.ts";
import { Computer, openWith, type PayingHost } from "./node.ts";
import { ids } from "./PaidTurns.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";

const version = "c".repeat(64);
const room = "public";
const given: ControlAuthority = { verify: () => Result.fail("denied"), policy: () => ({}) };

// Plants: leave `outside` out of what node.ts gives a project; give the installer no `own`; ask `status` for another room than the step's.
it.effect.prop(
  "S1 a stop in an installed project shows the job's open turns, though its installer never asked for that",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const authority of [undefined, given]) {
        const f = yield* fixture(draw);
        const agent = yield* f.summon;
        const file = yield* fileOf;
        const program = Program.make("worker").pipe(
          Program.inputs(Schema.String, () => Effect.void),
        );
        let host: PayingHost | undefined;
        const options = {
          file,
          computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
          senders: [f.host],
          programs: [program],
          versions: new Map([[program, version]]),
          ...(authority ? { authority } : {}),
        } as const;
        const open = <const Senders extends Parameters<typeof openWith>[0]["senders"]>(
          senders: Senders,
        ) =>
          openWith({ ...options, senders }, (opened) => {
            host = opened;
            return Effect.succeed(Context.empty());
          });
        yield* Effect.scoped(open(options.senders));
        yield* seed(file, f.ledger);
        const { door, sendDoor } = yield* f.bind(options.senders);
        const hosts: Parameters<PayingHost["turns"]>[0] = {
          current: (_tx, asked) =>
            Result.succeed({
              reservation: { holder: asked.job, version: 1 },
              about: asked.about,
              same: true,
            }),
          budget: () => Result.succeed(20),
        };
        yield* Effect.gen(function* () {
          const p = yield* open(options.senders);
          const turns = host!.turns(hosts);
          // The project's own computer asks for the agent that was summoned on it, and says nothing of who it is.
          const own = turns.own!;
          /** One job, and what its step does with one saved request. */
          const begin = Effect.fnUntraced(function* (alias: string) {
            const name = Process.Name.make(alias + draw.id);
            const born = started(
              yield* p.start({ name, room, id: delivery(alias) }, { name, program, version }),
            );
            const to = { name, id: born.id, room, computer: f.computer };
            const sent = yield* p.submit(to, delivery("work-" + alias), "work");
            if (sent._tag !== "accepted") return yield* Effect.die(sent);
            const request = ["worker", version, delivery(sent.entry), "work"] as const;
            const on = Effect.provideService(ProcessLedger.Recipient, born.id);
            const turn = Effect.gen(function* () {
              const mine = ids();
              const { reference } = mine;
              const asked = { reference, agent, work: alias, reservation: 1, about: "brief" };
              yield* turns.ask([...request], asked).pipe(on);
              expect(yield* turns.status([...request], reference).pipe(on)).toEqual({
                _tag: "ready",
              });
              expect(yield* own.admit(mine)).toEqual({ _tag: "yes" });
              return mine;
            });
            return { to, turn };
          });
          const job = yield* begin("job");
          const other = yield* begin("other");
          const settled = yield* job.turn;
          yield* own.record({ _tag: "ended", ...settled, reason: "end_turn" });
          yield* own.record({
            _tag: "cost",
            ...settled,
            count: 0,
            cost: { amount: 1, currency: "USD" },
          });
          const running = yield* job.turn;
          yield* other.turn;
          expect(yield* turns.facts([f.host], job.to.id)).toMatchObject({
            known: 1,
            open: [{ reference: running.reference, payer: f.member }],
          });

          const ask = control(job.to, "stop", "ask", { _tag: "ask" });
          const asked = yield* p.control(line(ask), "prompt", ask);
          if (asked._tag !== "confirmationRequired" || !asked.question)
            return yield* Effect.die(asked);
          expect(asked.question.details.filter((text) => text.startsWith("Turn "))).toEqual([
            `Turn ${running.reference} · ${f.member} · not reported · a later charge is possible`,
          ]);

          // With a row nobody can read, a stop does not say that nothing can still cost money. It says that it cannot tell.
          yield* host!.agentLedger!.append("os/turns", EntryId.make("odd"), {
            type: "told",
            body: { odd: 1 },
          });
          const alive = yield* p.whereis(job.to.name);
          expect(Option.isSome(alive)).toBe(true);
          for (const [local, choice] of [
            ["again", { _tag: "ask" }],
            ["yes", { _tag: "answer", question: asked.question.id }],
            ["fresh", { _tag: "fresh" }],
          ] as const) {
            const stop = control(job.to, "stop", local, choice);
            const failed = yield* Effect.flip(p.control(line(stop), "prompt", stop));
            expect(failed.reason).toBe("unavailable");
          }
          expect(yield* read(host!.ledger, "os/endings")).toEqual([]);
          expect(yield* p.whereis(job.to.name)).toEqual(alive);
        }).pipe(
          Effect.provideService(Door, door),
          Effect.provideService(SendDoor, sendDoor),
          Effect.scoped,
        );
        // An agent beside its person is no single command key, so nobody asks for others there.
        yield* Effect.scoped(open([agent, f.guest]));
        expect(host!.turns(hosts).own).toBeUndefined();
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);
