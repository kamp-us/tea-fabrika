/** What these tests share. The world and its store are the builder's own (`test/kit.ts`): the attack is on the kernel, not on a harness. */
import { Effect, type Scope, Stream } from "effect";
import type { Process } from "../../candidates/record/program/index.ts";
export { life, makeStore, once, quiet } from "../../candidates/record/test/kit.ts";

export const said = (process: Process.Any) => Effect.map(Stream.runCollect(process.events()), (all) => all.map(({ event }) => event as any));
export const tags = (process: Process.Any) => Effect.map(said(process), (all) => all.map((event) => event._tag as string));
export type Scoped<A, E = never> = Effect.Effect<A, E, Scope.Scope>;
