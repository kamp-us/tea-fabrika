import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Exit, Schedule } from "effect";

import { source, version } from "./Pack.test-support.ts";
import { read } from "./Send.test-support.ts";
import { both, file, lab, name } from "./Startup.test-support.ts";
import { prepareStartup } from "./startup.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "L1 invalid waits and erased schedules fail before native load or scheduling",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      let touched = false;
      const observed = Schedule.fromStep(
        Effect.sync(() => {
          touched = true;
          return (_now: number, cause: unknown) => Effect.die(cause);
        }),
      );
      const v = version(id);
      const local = {
        room: "etc",
        path: "/etc/config",
        version: v,
        load: Effect.sync(() => {
          touched = true;
          return { ...source("config", "config", []), version: v };
        }),
      };
      for (const restart of [observed, Schedule.recurs(id)]) {
        const result = yield* Effect.exit(
          prepareStartup({
            changes: [
              { _tag: "added", parent: "etc", entry: { kind: "program", id: v, name: "config" } },
            ],
            direct: [local],
            packs: [],
            // @ts-expect-error An untyped caller can supply an arbitrary Schedule.
            restart,
          }),
        );
        expect(touched).toBe(false);
        expect(Exit.isFailure(result)).toBe(true);
      }
      for (const invalid of [
        -1 - id,
        id + 0.5,
        Infinity,
        -Infinity,
        Number.NaN,
        Number.MAX_SAFE_INTEGER + 1,
      ])
        expect(() => ProcessLedger.restartAfter([0, invalid, id])).toThrow();
    }),
  depth,
);

it.effect.prop(
  "L5 direct and packed services bind their own waits, registration and arguments",
  draws,
  ({ id, word }) =>
    Effect.gen(function* () {
      const count = 1 + (word % 3);
      const { open, ledger, calls } = yield* lab(id, count);
      const request = file("request", both("x" + id));
      const first = yield* Effect.scoped(Effect.flatMap(open, (p) => p.deploy(request)));
      expect(first.map((r) => r.status)).toEqual(["started", "started"]);
      const p = yield* open;
      expect(yield* p.deploy(request)).toEqual(first);
      for (const service of ["changes", "board"]) {
        const rows = yield* read(ledger, ProcessLedger.streamOf(name(service)));
        const start = first.find((r) => r.actual?.name === service)!.actual!;
        expect(rows[0]?.body).toMatchObject({ id: start.id, waits: Array(count).fill(0) });
        for (const ready of rows.filter((e) => e.type === "started"))
          expect(ready.body).toMatchObject({ id: start.id, journal: service + "#" + start.id });
      }
      expect(calls).toContainEqual(expect.objectContaining({ repo: "x" + id }));
    }),
  depth,
);
