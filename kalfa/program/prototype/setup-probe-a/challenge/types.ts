// @effect-diagnostics missingEffectError:off missingEffectContext:off floatingEffect:off
// Ask 8: what the compiler takes and what it refuses. No `any`, no cast, no `!`. Each `@ts-expect-error` is a refusal the compiler really gives.
import { Program, State, Tool } from "@kalfa/program";
import { Context, Effect, Queue, Schema } from "effect";

import { implementGiven, privately } from "../lib.ts";
import { Box, Num } from "../small.ts";
import { one, outputs, Total } from "./kit.ts";

const Login = Tool.make("login", { parameters: Schema.String, success: Schema.String, execute: () => Effect.succeed("x") });
class Other extends Context.Service<Other, { readonly x: number }>()("challenge/other") {}

// ---- taken by the compiler, wrong at run time

/** C1 a tool in setup */
export const c1 = Effect.map(Login("login"), (token) => ({ token }));
export const c1given = implementGiven(one, c1, { inputs: { go: (_d, _g, { token }) => Effect.log(token) }, outputs });
const c1mine = privately(c1);
export const c1yield = Program.implement(one, { inputs: { go: () => Effect.flatMap(c1mine, ({ token }) => Effect.log(token)) }, outputs });

/** C2 setup keeps its context */
const c2 = Effect.gen(function* () {
  const services = yield* Effect.context<Box>();
  return { add: (n: number) => Total.update((t) => t + n).pipe(Effect.provideContext(services)) };
});
export const c2given = implementGiven(one, c2, { inputs: { go: ({ n }, _g, { add }) => add(n) }, outputs });
const c2mine = privately(c2);
export const c2yield = Program.implement(one, { inputs: { go: ({ n }) => Effect.flatMap(c2mine, ({ add }) => add(n)) }, outputs });

/** C3 a worker fiber started in setup */
const c3 = Effect.gen(function* () {
  const jobs = yield* Queue.unbounded<number>();
  yield* Queue.take(jobs).pipe(Effect.forever, Effect.forkChild);
  return { jobs };
});
export const c3given = implementGiven(one, c3, { inputs: { go: ({ n }, _g, { jobs }) => Effect.asVoid(Queue.offer(jobs, n)) }, outputs });

/** C4 a resource closed before it is used */
const resource = Effect.acquireRelease(Effect.succeed({ live: true }), () => Effect.void);
export const c4given = implementGiven(one, Effect.scoped(resource), { inputs: { go: (_d, _g, r) => Effect.log(r.live) }, outputs });

/** C5 `yield` only: setup reads the step, or writes a state */
const c5mine = privately(Effect.gen(function* () { const { id } = yield* Program.Step; yield* Total.set(100); return { id }; }));
export const c5yield = Program.implement(one, { inputs: { go: () => Effect.flatMap(c5mine, ({ id }) => Effect.log(id)) }, outputs });

/** C6 `yield` only: `setup` where `mine` was meant, or `privately` called inside the handler. Setup then runs for each message. */
const c6 = Effect.sync(() => ({ seen: new Set<number>() }));
export const c6yield = Program.implement(one, { inputs: { go: ({ n }) => Effect.map(c6, ({ seen }) => void seen.add(n)) }, outputs });
export const c6inside = Program.implement(one, { inputs: { go: ({ n }) => Effect.map(privately(c6), ({ seen }) => void seen.add(n)) }, outputs });

/** C7 a misspelled `timeout` or `init`, and one input handler too many: today, and in `given` */
const ok = () => Effect.void;
export const c7today = Program.implement(one, { inputs: { go: ok }, outputs, timeouts: ok, Init: ok });
export const c7given = implementGiven(one, c6, { inputs: { go: ok }, outputs, timeouts: ok, Init: ok });
export const c7extra = implementGiven(one, c6, { inputs: { go: ok, typo: ok }, outputs });

// ---- refused by the compiler

// @ts-expect-error R1 setup is not an Effect
implementGiven(one, () => c6, { inputs: { go: ok }, outputs });
// @ts-expect-error R2 setup can fail
implementGiven(one, Effect.fail("no"), { inputs: { go: ok }, outputs });
// @ts-expect-error R3 the same in `yield`
privately(Effect.fail("no"));
// @ts-expect-error R4 a service the declaration has not
implementGiven(one, Effect.map(Other, ({ x }) => ({ x })), { inputs: { go: ok }, outputs });
// @ts-expect-error R5 an open scope
implementGiven(one, resource, { inputs: { go: ok }, outputs });
// @ts-expect-error R6 setup writes a state, in `given`
implementGiven(one, Total.set(100), { inputs: { go: ok }, outputs });
// @ts-expect-error R7 setup reads the step, in `given`
implementGiven(one, Program.Step, { inputs: { go: ok }, outputs });
const other = privately(Effect.map(Other, ({ x }) => ({ x })));
// @ts-expect-error R8 a service the declaration has not, in `yield`
Program.implement(one, { inputs: { go: () => Effect.asVoid(other) }, outputs });
const open = privately(resource);
// @ts-expect-error R9 an open scope, in `yield`
Program.implement(one, { inputs: { go: () => Effect.asVoid(open) }, outputs });
const mine = privately(Effect.succeed({ total: 1 }));
// @ts-expect-error R10 outputs that read the private value, in `yield`
Program.implement(one, { inputs: { go: ok }, outputs: () => mine });
// @ts-expect-error R11 an init that reads it, in `yield`
Program.implement(one, { inputs: { go: ok }, outputs, init: () => Effect.asVoid(mine) });
// @ts-expect-error R12 the second argument taken for what setup made, in `given`
implementGiven(one, Effect.succeed({ add: 1 }), { inputs: { go: (_d, { add }) => Effect.log(add) }, outputs });
// @ts-expect-error R13 an async handler
implementGiven(one, c6, { inputs: { go: async () => undefined }, outputs });
// @ts-expect-error R14 a generator handler
implementGiven(one, c6, { inputs: { go: function* () { yield* Effect.void; } }, outputs });
// @ts-expect-error R15 `yield*` left out
Program.implement(one, { inputs: { go: () => Effect.log(mine.total) }, outputs });

/** An outputs that needs nothing of setup still waits for it: the compiler says nothing. */
export const c8 = implementGiven(one, Effect.map(Box, ({ call }) => ({ call })), { inputs: { go: ok }, outputs });
void [State, Num];
