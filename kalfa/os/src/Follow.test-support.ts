import { expect } from "@effect/vitest";
import { Ledger, type Transaction } from "@kalfa/ledger";
import { Process, type Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Result } from "effect";

import { delivery, started } from "./node.test-support.ts";
import type { setup } from "./ScriptOrder.test-support.ts";
import { read, wrap } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { installation } from "./Versions.ts";

type Lab = Effect.Success<ReturnType<typeof setup>>;
export const picture = (reply: typeof Program.FollowReply.Type) => {
  if (!("steps" in reply)) throw new Error("follow ended: " + reply.reason);
  return reply;
};
export const reader = (
  f: Lab,
  alter: (tx: Transaction) => Transaction = (tx) => tx,
  issuer = f.root,
  missing = false,
  between: Effect.Effect<void, unknown> = Effect.void,
) => {
  const selected = installation(missing ? [] : f.plan.programs, f.plan.versions);
  const base = wrap(f.runner, alter);
  let first = true;
  const p = commands(
    Ledger.of({
      ...base,
      transaction: (step) =>
        base.transaction(step).pipe(
          Effect.tap(() => {
            if (!first) return Effect.void;
            first = false;
            return Effect.orDie(between);
          }),
        ),
    }),
    { project: f.project, place: f.computer },
    [f.guest],
    f.plan.programs,
    issuer,
    undefined,
    undefined,
    selected.executable,
  );
  expect(p.follow).toBeTypeOf("function");
  return Object.assign((request: typeof Program.FollowRequest.Type) => f.run(p.follow(request)), {
    observer: p.observer,
  });
};
export const requests = (to: Pick<Lab["to"], "id" | "name">, key = "view") => {
  const follow = { id: delivery(key), target: to.id };
  return {
    open: { _tag: "open", ...follow, name: to.name } as const,
    next: (after: Program.DeliveryId) => ({ _tag: "next", ...follow, after }) as const,
    leave: { _tag: "leave", ...follow } as const,
  };
};
export const delayed = Effect.fnUntraced(function* (
  f: Lab,
  key: string,
  name = Process.Name.make("later"),
) {
  const spec = Result.getOrThrow(f.plan.spec(name, "public", {}, []));
  const { id } = started(yield* f.registry.start(spec, { id: key }));
  return { name, id, room: "public", computer: f.computer };
});
export const released = (f: Lab, to: Lab["to"]) =>
  Effect.repeat(read(f.ledger, ProcessLedger.streamOf(to.name)), {
    until: (rows) => rows.some((r) => r.type === "released"),
  });
