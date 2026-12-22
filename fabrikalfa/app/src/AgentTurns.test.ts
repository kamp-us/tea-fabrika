import { expect, it } from "@effect/vitest";
import { Process } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Schema } from "effect";

import { turnFor, turnHosts } from "./AgentTurns.ts";
import { member } from "./Work.test-support.ts";
import { empty, fact, operations, setup, startJob } from "./Work.test-support.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 10 }) } };

it.effect.prop(
  "AT1 a turn is for the holder and version its ticket was reserved under, and for the words it accepted",
  { order: Schema.Boolean, pid: Process.Pid, budget: Schema.Finite },
  ({ order, pid, budget }) =>
    Effect.gen(function* () {
      const env = yield* setup(order);
      const { db, origin, before } = env;
      const op = operations(env, db);
      const hosts = turnHosts(db.host, budget);
      const job = yield* startJob(db, origin, 20);
      const next = yield* startJob(db, origin, 30, "build");
      const look = (reserved = { work: "land", version: 1 }, brief = before, more = {}) => {
        // Only these fields are read. The rest of the request is the OS's own business.
        const asked = {
          project: origin.project,
          computer: origin.computer,
          ...turnFor(brief, reserved),
          ...more,
        } as unknown as Parameters<typeof hosts.current>[1];
        return db.ledger
          .transaction((tx) => ({ found: hosts.current(tx, asked) }))
          .pipe(Effect.flatMap(({ found }) => Effect.fromResult(found)));
      };
      expect(yield* look()).toMatchObject({ reservation: null, same: true });
      yield* op.take("one", job, before);
      const held = { holder: job.owner.id, version: 1 };
      expect(yield* look()).toMatchObject({ reservation: held, same: true });
      expect(yield* look({ work: "translate", version: 1 })).toMatchObject({ reservation: null });
      // An assignment is a new revision of the ticket, and changes none of its words.
      yield* op.edit("assign", { _tag: "assign", ticket: 1, expected: empty, assignee: member });
      const assigned = yield* env.read();
      expect(assigned.revision).toBeGreaterThan(before.revision);
      expect(yield* look()).toMatchObject({
        same: true,
        about: JSON.stringify({ ticket: 1, revision: assigned.revision }),
      });
      yield* fact(
        db.ledger,
        { ...job.owner, pid },
        { _tag: "exited", pid: job.owner.pid, reason: { _tag: "killed" } },
      );
      expect(yield* look()).toMatchObject({ reservation: null });
      yield* op.take("two", next, assigned);
      expect(yield* look()).toMatchObject({ reservation: { holder: next.owner.id, version: 2 } });
      expect(yield* look(undefined, { ...before, revision: 99 })).toMatchObject({ same: false });
      expect(yield* look(undefined, { ...before, ticket: 9 })).toMatchObject({
        same: false,
        about: "no ticket",
      });
      // Work on one ticket never goes by the brief of another.
      const other = turnFor({ ...before, ticket: 2 }, { work: "land", version: 1 });
      expect(yield* look(undefined, before, { about: other.about })).toMatchObject({ same: false });
    }),
  depth,
);
