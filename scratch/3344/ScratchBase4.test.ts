import { it } from "@effect/vitest";
import { Unreachable } from "@kalfa/ledger";
import { Effect, Exit, Redacted } from "effect";

import { Process } from "../index.ts";
import { ProgramUnavailable } from "../JournalLedger.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { check } from "./Runner.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");

it.effect.prop(
  "E8 a send to a child that was asked to stop and still handles its exit",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* family(draw);
      const c = yield* w.ready;
      yield* w.wake(c.id);
      w.actions.set("stall", Effect.die(new ProgramUnavailable({ reason: new Unreachable({ cause: Redacted.make("down") }) })));
      yield* w.post(w.child, "stall");
      yield* w.run("stop", Process.terminateChild({ name: w.child, id: c.id }).pipe(Effect.orDie));
      yield* w.wake(c.id);
      const sent = yield* Effect.exit(w.post(w.child, "late-work"));
      const inbox = (yield* w.read("inbox/" + w.child)).map((e) => e.type);
      log("E8 trap=" + draw.trap, "facts", (yield* w.factsOf(w.child)).map((e) => e.type).join(" "), "send", sent._tag, Exit.isFailure(sent) ? String(sent.cause).slice(0, 60) : "", "inbox", inbox.join(" "));
    }).pipe(Effect.scoped),
  check(2),
);
