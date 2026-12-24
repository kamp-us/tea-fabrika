// Shared parts of the challenge: one small program, and a runner that says what happened in one line.
import { Program, State } from "@kalfa/program";
import { Effect, Layer, Result, Schema } from "effect";

import { implementGiven, privately } from "../lib.ts";
import { type Lives, runLives } from "../run.ts";
import { Box, box, Num } from "../small.ts";

export const Total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });
export const spec = {
  args: {},
  inputs: { go: Num },
  events: {},
  outputs: { total: Schema.Int },
  startup: { actions: [] },
  needs: [{ service: Box, contract: box }],
} as const;
export const one = Program.make("one", spec);
export const layer = Layer.succeed(Box, { contract: box, call: () => Effect.succeed(1) });
export const outputs = () => Effect.map(Total, (total) => ({ total }));
export const go = (n: number) => () => ({ _tag: "go", data: { n } });

export const bind = (implementation: unknown, declaration: unknown = one) =>
  Program.bind({ declaration, implementation } as never) as Result.Result<any, Program.InvalidProgram>;
export const said = (bound: Result.Result<any, Program.InvalidProgram>) =>
  Result.isSuccess(bound) ? "ACCEPTED" : `refused ${bound.failure.reason} ${bound.failure.path.join(".")}`;
export const run = (implementation: unknown, lives: Lives, declaration: unknown = one, args: ReadonlyArray<unknown> = [], services: Layer.Layer<any> = layer) =>
  runLives(Result.getOrThrow(bind(implementation, declaration)), args, services, lives);

/** Both forms of one program, untyped: `go` gets the data and what setup made. */
export const both = (setup: Effect.Effect<any, any, any>, handler: (data: any, use: any) => Effect.Effect<any, any, any>, more: any = { outputs }, declaration: any = one) => {
  const mine = privately(setup as Effect.Effect<any>);
  return {
    given: (implementGiven as any)(declaration, setup, { inputs: { go: (data: any, _given: any, use: any) => handler(data, use) }, ...more }),
    yield: Program.implement(declaration, { inputs: { go: (data: any) => Effect.flatMap(mine, (use) => handler(data, use)) }, ...more } as never),
  };
};
