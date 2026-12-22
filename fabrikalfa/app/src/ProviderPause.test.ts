import { expect, it } from "@effect/vitest";
import * as assign from "@kalfa/fabrika/tickets/assign_ticket";
import * as unassign from "@kalfa/fabrika/tickets/unassign_ticket";
import * as reserve from "@kalfa/fabrika/work/reserve";
import { RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Deferred, Effect, Layer, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { empty, member, setup } from "./Work.test-support.ts";

const take = Result.getOrThrow(
  Program.bind({ declaration: reserve.declaration, implementation: reserve.implementation }),
);
const give = Result.getOrThrow(
  Program.bind({ declaration: assign.declaration, implementation: assign.implementation }),
);
const clear = Result.getOrThrow(
  Program.bind({ declaration: unassign.declaration, implementation: unassign.implementation }),
);

it.effect.prop(
  "P6 installed reservation and assignment providers wait at each handoff, including unavailable retries",
  { order: Schema.Boolean },
  ({ order }) =>
    Effect.gen(function* () {
      const { db, origin, before } = yield* setup(order);
      const fields = { ticket: before.ticket, expected: empty };
      const calls: string[] = [];
      const handoffs: string[] = [];
      const retries: string[] = [];
      const resume = yield* Deferred.make<void>();
      const retry = yield* Deferred.make<void>();
      const guard: ProcessLedger.InstallationGuard = {
        claim: () => Effect.die("unexpected child"),
        forJob: (owner, parked) => ({
          owner,
          parked,
          begin: () => Effect.succeed(true),
          unsaved: () => Effect.succeed("failed"),
          timer: () => Effect.die("unexpected timer"),
          input: () => Effect.succeed(true),
          retry: () =>
            Effect.gen(function* () {
              retries.push(owner.name);
              yield* Deferred.await(retry);
              return true;
            }),
          handoff: ({ id }) =>
            Effect.gen(function* () {
              handoffs.push(id);
              yield* Deferred.await(resume);
              return true;
            }),
        }),
      };
      const record = (id: string) => {
        const first = !calls.includes(id);
        calls.push(id);
        return first;
      };
      const pending = { _tag: "unavailable" } as const;
      const registry = yield* ProcessLedger.recoverOn(db.ledger, {
        programs: [take, give, clear],
        place: origin.computer,
        guard,
      }).pipe(
        Effect.provideService(reserve.Reserve, {
          contract: reserve.reserve,
          call: ({ id, brief }) =>
            Effect.succeed(record(id) ? pending : ({ _tag: "held", brief } as const)),
        }),
        Effect.provideService(assign.AssignTicket, {
          contract: assign.assign,
          call: ({ id }) =>
            Effect.succeed(
              record(id) ? pending : ({ _tag: "changed", ticket: 1, revision: 1 } as const),
            ),
        }),
        Effect.provideService(unassign.UnassignTicket, {
          contract: unassign.unassign,
          call: ({ id }) =>
            Effect.succeed(
              record(id) ? pending : ({ _tag: "unassigned", ticket: 1, revision: 1 } as const),
            ),
        }),
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, db.ledger),
      );
      const name = Process.Name.make;
      yield* registry.start(
        { name: name("take"), program: take, args: { work: "land" } },
        { id: "take" },
      );
      yield* registry.start({ name: name("give"), program: give }, { id: "give" });
      yield* registry.start({ name: name("clear"), program: clear }, { id: "clear" });
      yield* registry.send(name("take"), { _tag: "take", data: { brief: before } }, { id: "take" });
      yield* registry.send(
        name("give"),
        { _tag: "assign", data: { ...fields, assignee: member } },
        { id: "give" },
      );
      yield* registry.send(name("clear"), { _tag: "unassign", data: fields }, { id: "clear" });
      yield* TestClock.adjust("1 second");
      expect(calls).toEqual([]);
      expect(handoffs).toHaveLength(3);
      yield* Deferred.succeed(resume, undefined);
      yield* TestClock.adjust("1 second");
      expect(calls.toSorted()).toEqual(handoffs.slice(0, 3).toSorted());
      expect(retries.toSorted()).toEqual(["clear", "give", "take"]);
      yield* Deferred.succeed(retry, undefined);
      yield* TestClock.adjust("1 second");
      expect(calls.toSorted()).toEqual([...handoffs, ...handoffs].toSorted());
      expect(calls.slice(0, 3).toSorted()).toEqual(calls.slice(3).toSorted());
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) } },
);
