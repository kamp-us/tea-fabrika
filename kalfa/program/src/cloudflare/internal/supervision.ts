import { Clock, DateTime, Cause, Effect, ErrorReporter, Schema } from "effect";

import { countBefore, Decision, Policy } from "../../internal/facts.ts";
import { runnableOf } from "../../internal/parts.ts";
import { mintPid } from "../../internal/process.ts";
import { bounded as restartAfter } from "../../internal/supervise.ts";
import * as Program from "../../Program.ts";
import type { DeliveryId } from "../../Step.ts";
import { Supervisor } from "../../Supervisor.ts";
import type { Live } from "./hosted.ts";

const bounded = Symbol();
export type Hosted = Program.Plain | (Program.Any & { readonly [bounded]: Program.Plain });
export type Original<P> = P extends { readonly [bounded]: infer B } ? B : P;
const policies = new WeakMap<object, Policy>();
const decode = Schema.decodeUnknownSync(Policy, { onExcessProperty: "error" });

/**
 * Supervise a registered program with one wait in milliseconds per automatic restart.
 *
 * @category combinators
 */
export const supervise = <N extends string, A, I, O, E, R, Init>(
  program: Program.Program<N, A, I, O, E, R, Init>,
  policy: Policy,
) => {
  const { exhaustion, waits } = decode(policy);
  const saved = Object.freeze({ exhaustion, waits: Object.freeze([...waits]) });
  const options: Program.SuperviseOptions<never> = { restart: restartAfter(saved.waits) };
  const watched = Object.assign(Program.supervise(program, options), { [bounded]: program });
  policies.set(watched, saved);
  return watched;
};

export const installedProgram = (program: object) => {
  const { parts, policy } = runnableOf(program);
  const restart = policies.get(program);
  if (policy && !restart) return;
  return { parts, restart };
};

/** Decide before doing any remote work. A rejected clock reading cannot buy a restart. */
export const propose = Effect.fnUntraced(function* (
  row: Live,
  previous: Decision | undefined,
  delivery: DeliveryId,
  defect: string,
) {
  const at = yield* Clock.currentTimeMillis;
  const count = countBefore(previous, delivery);
  const wait = row.registration?.restart?.waits[count];
  const decision =
    wait === undefined
      ? ({ _tag: "stop", delivery, at, restarts: count } as const)
      : ({
          _tag: "restart",
          delivery,
          at,
          restarts: count + 1,
          due: at + wait,
          next: yield* mintPid,
        } as const);
  if (!Schema.is(Decision)(decision)) return yield* Effect.die(new Error("invalid restart time"));
  return {
    ...row,
    crash: {
      _tag: "exited",
      pid: row.pid,
      down: true,
      reason: { _tag: "defect", class: defect },
      decision,
    },
  } satisfies Live;
});

export const report = (row: Live, program: string) =>
  Effect.gen(function* () {
    const exit = row.crash;
    if (!exit?.decision || exit.reason._tag !== "defect") return;
    const { decision, reason, pid } = exit;
    const fields = {
      pid,
      reason,
      process: row.process,
      program,
      at: DateTime.makeUnsafe(decision.at),
      restarts: decision.restarts,
    };
    const log = yield* Supervisor;
    yield* log.record(
      decision._tag === "stop"
        ? { ...fields, _tag: "stop" }
        : { ...fields, _tag: "restart", wait: decision.due - decision.at },
    );
  }).pipe(
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause) ? Effect.interrupt : ErrorReporter.report(cause),
    ),
  );
