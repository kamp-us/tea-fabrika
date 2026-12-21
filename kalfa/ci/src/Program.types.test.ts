import { expectTypeOf, it } from "@effect/vitest";
import { Program, type Tool } from "@kalfa/program";
import type { Effect, Layer, Option, Result } from "effect";

import type { Build, CI, Errors } from "./index.ts";
import { type BuildRequests, layer, requestBuild, RequestBuild } from "./Program.ts";

type Params = { readonly ask: Build.BuildRequest; readonly id: Build.RequestId };
type Failure = Effect.Error<ReturnType<CI.CI["Service"]["request"]>>;
type Answer = Tool.Answer<"ci.requestBuild", Build.Ending, Failure>;

it("B2 type: a build needs its receiver and lists exactly the ending or request error", () => {
  expectTypeOf<typeof RequestBuild.parameters.Type>().toEqualTypeOf<Params>();
  expectTypeOf<typeof RequestBuild.success.Type>().toEqualTypeOf<Build.Ending>();
  expectTypeOf<typeof RequestBuild.error.Type>().toEqualTypeOf<Failure>();
  expectTypeOf<typeof RequestBuild.answer.Type>().toEqualTypeOf<Answer>();
  expectTypeOf<ReturnType<typeof RequestBuild>>().toEqualTypeOf<
    Effect.Effect<void, never, BuildRequests | Program.Listed<Answer>>
  >();
  expectTypeOf<typeof requestBuild.answer.Type>().toEqualTypeOf<
    Result.Result<Build.BuildId, Failure>
  >();
  expectTypeOf<ReturnType<typeof layer>>().toEqualTypeOf<
    Layer.Layer<BuildRequests, never, CI.CI>
  >();
  type Accepted = Parameters<Parameters<typeof layer>[0]>[0];
  expectTypeOf<Accepted["read"]>().toEqualTypeOf<
    Effect.Effect<Option.Option<Answer>, Errors.NoSuchBuild | Errors.CiUnavailable>
  >();
  const missing = () => {
    const inputs = { checked: RequestBuild.answer.annotate({ actions: [] }) };
    const declaration = {
      inputs,
      args: {},
      outputs: {},
      events: {},
      startup: { actions: [] },
      needs: [],
    } as const;
    // @ts-expect-error Even an empty wake must be able to resend through BuildRequests.
    Program.make("check", declaration);
  };
  expectTypeOf(missing).toBeFunction();
});
