import { expect, it } from "@effect/vitest";
import { Context, Effect, Tracer } from "effect";

import { Process } from "./index.ts";
import { Guard } from "./internal/guard.ts";
import { InTool, SelfKey } from "./internal/self.ts";
import * as ProcessLedger from "./ProcessLedger.ts";

const Mine = Context.Service<{ readonly Mine: unique symbol }, string>("test/callWith/Mine");
const Theirs = Context.Service<{ readonly Theirs: unique symbol }, string>("test/callWith/Theirs");

const stepOf = (name: string) => {
  const guard: NonNullable<(typeof Guard)["Service"]> = Object.create(null);
  return Context.make(SelfKey, { name, pid: Process.Pid.make(crypto.randomUUID()) }).pipe(
    Context.add(Guard, guard),
    Context.add(InTool, true),
    Context.add(Tracer.ParentSpan, Tracer.externalSpan({ spanId: name, traceId: name })),
  );
};
const keys = [SelfKey, Guard, InTool, Tracer.ParentSpan];
const seen = (services: Context.Context<never>, caller: Context.Context<never>) =>
  Effect.context<never>().pipe(
    ProcessLedger.callWith(services),
    Effect.map((context) => context.mapUnsafe),
    Effect.provideContext(caller),
  );

it.effect("a call with a host's services keeps the caller's own step and nothing else of it", () =>
  Effect.gen(function* () {
    const mine = stepOf("mine");
    // The host's services may hold a step of their own: it is never taken for the caller's.
    for (const services of [
      Context.make(Theirs, "theirs"),
      Context.add(stepOf("theirs"), Theirs, "theirs"),
    ]) {
      const inside = yield* seen(services, Context.add(mine, Mine, "mine"));
      for (const { key } of keys) expect(inside.get(key)).toBe(mine.mapUnsafe.get(key));
      const outside = yield* seen(services, Context.make(Mine, "mine"));
      for (const { key } of [SelfKey, Guard, InTool]) expect(outside.has(key)).toBe(false);
      for (const context of [inside, outside]) {
        expect(context.get(Theirs.key)).toBe("theirs");
        expect(context.has(Mine.key)).toBe(false);
      }
    }
  }),
);
