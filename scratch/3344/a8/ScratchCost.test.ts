// SCRATCH for ticket 3344, never committed: Ledger calls for one wake that takes N waiting messages, with and without the check.
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { Process } from "../index.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");

it.effect.prop(
  "COST Ledger calls per message",
  cases,
  (drawn) =>
    Effect.gen(function* () {
      for (const mode of ["none", "fact"] as const)
        for (const n of [1, 10, 100]) {
          (globalThis as { __f9?: unknown }).__f9 = { check: mode, skip: "jump", pending: mode === "fact" ? "gate" : "none" };
          const draw = { ...drawn, trap: false, batch: 100 };
          const w = yield* family(draw, {});
          const starts: ReturnType<typeof started>[] = [];
          yield* w.run(
            "start",
            Effect.gen(function* () {
              starts.push(started(yield* Process.startChild({ name: w.child, program: w.bounded })));
            }),
          );
          const child = starts[0]!;
          yield* w.wake(child.id);
          for (let i = 0; i < n; i++) yield* w.post(w.child, "m" + i);
          const calls = new Map<string, number>();
          let total = 0;
          let shape = "";
          w.fault.tap = async (op, call) => {
            total++;
            const stream = String(call.stream).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").replace(/t\d+/g, "<p>");
            const key = op + " " + stream + (call.type ? " " + call.type : "") + (call.types ? " types=" + call.types.join(",") : "");
            calls.set(key, (calls.get(key) ?? 0) + 1);
            if (n === 1 && mode === "fact") shape = Object.keys(call).join(",");
          };
          yield* w.wake(child.id);
          w.fault.tap = undefined;
          const handled = w.inputs.filter((i) => typeof i.message === "string" && i.message.startsWith("m")).length;
          log("COST", "check=" + mode, "messages", n, "handled", handled, "| calls", total, "|", [...calls].map(([k, v]) => v + "x " + k).join(" ; "), shape ? "| read call keys: " + shape : "");
        }
      (globalThis as { __f9?: unknown }).__f9 = undefined;
    }).pipe(Effect.scoped),
  check(1),
);
