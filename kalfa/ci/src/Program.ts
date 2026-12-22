import { Program, Tool } from "@kalfa/program";
import { Context, Effect, Layer, Option, Result, Schema } from "effect";

import { Build, CI, Errors, Read, Slots } from "./index.ts";

const Parameters = Schema.Struct({ ask: Build.BuildRequest, id: Build.RequestId });
const Ending = Build.Numbered.fields.ending;
const RequestError = Schema.Union([
  Errors.UnknownClass,
  Errors.UnknownJob,
  Errors.NothingCounts,
  Errors.NoSuchCommit,
  Errors.NoBranch,
  Errors.CiRefused,
  Errors.CiUnavailable,
]);

/** Ask for a build. Its ending or request error arrives later through the listed answer. */
export const RequestBuild: Tool.Deferred<
  "ci.requestBuild",
  typeof Parameters,
  typeof Ending,
  typeof RequestError,
  BuildRequests
> = Tool.deferred("ci.requestBuild", {
  parameters: Parameters,
  success: Ending,
  error: RequestError,
  execute: (params, _key, token) =>
    BuildRequests.use((service) => service.call({ ...params, token })).pipe(
      Effect.flatMap(Effect.fromResult),
      Effect.asVoid,
    ),
});

/** The host operation returns the immediate request result. Only the tool answers with an ending. */
export const requestBuild = {
  role: "ci",
  path: [],
  operation: "request",
  version: "1",
  input: Schema.Struct({ ...Parameters.fields, token: RequestBuild.token }),
  answer: Schema.Result(Build.BuildId, RequestError),
  events: {},
} as const satisfies Program.Operation;

/** Declare this service with the requestBuild contract, including on a wake with no input. */
export class BuildRequests extends Context.Service<
  BuildRequests,
  Program.Provider<typeof requestBuild>
>()("@kalfa/ci/program/BuildRequests") {}

type Accepted = typeof requestBuild.input.Type & {
  readonly build: Build.BuildId;
  readonly read: Effect.Effect<
    Option.Option<typeof RequestBuild.answer.Type>,
    Errors.NoSuchBuild | Errors.CiUnavailable
  >;
};

/**
 * Register each accepted use by token. The host runs its read after registration and on later
 * wakes. A read fault leaves the use pending. A request fault answers it through Program.
 */
export const layer = (
  register: (accepted: Accepted) => Effect.Effect<void>,
): Layer.Layer<BuildRequests, never, CI.CI> =>
  Layer.effect(
    BuildRequests,
    Effect.gen(function* () {
      const ci = yield* CI.CI;
      return BuildRequests.of({
        contract: requestBuild,
        call: Effect.fnUntraced(function* (input: typeof requestBuild.input.Type) {
          const result = yield* Effect.result(ci.request(input.ask, input.id));
          if (Result.isSuccess(result)) {
            const build = result.success;
            const read = ci
              .get(Read.Read.build(build))
              .pipe(
                Effect.map((state) =>
                  Slots.isEnding(state)
                    ? Option.some(Tool.succeed(input.token, state))
                    : Option.none(),
                ),
              );
            yield* register({ ...input, build, read });
          }
          return result;
        }),
      });
    }),
  );
