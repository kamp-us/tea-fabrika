/**
 * Library 1, one that wraps every input of a program: who may do what. The caller's token travels in each payload,
 * because a step does not know who sent it. Grants are saved, so an owner can take one away.
 */
import { Effect, Schema } from "effect";
import type { Program } from "../../../candidates/record/program/index.ts";
import { State } from "../../../candidates/record/state/index.ts";

export class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", { who: Schema.String, input: Schema.String }) {}

export const make = <const Name extends string>(name: Name) => {
  const grants = State.family(`Permission/${name}`, { schema: Schema.Array(Schema.String) });
  const allow = (who: string, inputs: ReadonlyArray<string>) => State.set(grants(who), inputs);

  /** Puts the check before every handler. The error channel and the needs of each one grow by what the check brings. */
  const all = <H extends { readonly [input: string]: (payload: any) => Effect.Effect<any, any, any> }>(handlers: H) =>
    Object.fromEntries(
      Object.entries(handlers).map(([input, handler]) => [
        input,
        (payload: { readonly who?: string }) =>
          Effect.gen(function* () {
            const who = payload.who ?? "";
            if (!((yield* State.get(grants(who))) ?? []).includes(input)) return yield* new Forbidden({ who, input });
            return yield* handler(payload);
          }),
      ]),
    ) as {
      readonly [K in keyof H]: H[K] extends (payload: infer P) => Effect.Effect<infer A, infer E, infer R>
        ? (payload: P) => Effect.Effect<A, E | Forbidden, R | State.Read<`Permission/${Name}`>>
        : never;
    };
  return { states: [grants] as const, allow, all };
};
export type Protocol = Program.Any;
