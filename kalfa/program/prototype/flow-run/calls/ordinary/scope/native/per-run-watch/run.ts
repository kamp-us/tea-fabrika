// Host simulation. Preflight happens before loading the handler or opening a PR.
import { Duration, Effect, Layer, Schema } from "effect";

import { preflight } from "./preflight.ts";

const load = async () => ({
  ...(await import("./ChangeRequest.ts")),
  ...(await import("./ChangeRequestLive.ts")),
});

export async function run(
  declaration: unknown,
  selected: unknown,
  supplied: { readonly reviewMaxAge: Duration.Duration },
  openPR: () => number | Promise<number>,
  loadHandler = load,
) {
  const args = Object.freeze({ ...supplied });
  const plans = preflight(declaration, selected, args);
  const plan = plans[0];
  if (!plan || plans.length !== 1) throw Error("Expected exactly one review watch");
  const { ChangeRequest, CurrentPullRequest, ChangeRequestLive } = await loadHandler();
  const source = CurrentPullRequest.maxAge;
  const expected = Duration.isDuration(source)
    ? source
    : source === ChangeRequest.args.reviewMaxAge
      ? args.reviewMaxAge
      : undefined;
  const argument = Duration.isDuration(source)
    ? undefined
    : Schema.resolveAnnotationsKey(source)?.argument;
  if (
    plan.argument !== argument ||
    plan.program !== ChangeRequest.name ||
    plan.role !== CurrentPullRequest.role ||
    plan.protocol !== CurrentPullRequest.operation.id ||
    !Object.hasOwn(CurrentPullRequest.operation.inputs, plan.input) ||
    !Object.hasOwn(CurrentPullRequest.operation.events, plan.event) ||
    plan.continuing !== CurrentPullRequest.operation.continuing ||
    !expected ||
    !Duration.equals(plan.maxAge, expected)
  )
    throw Error("Loaded program differs from the checked declaration");

  const validated = Schema.Struct(ChangeRequest.args).make(args);
  const savedPR = await openPR();
  const outbox: Array<{ listenerId: string; pullRequest: number; maxAge: Duration.Duration }> = [];
  const current = Layer.succeed(CurrentPullRequest)({
    watchReviews: Effect.sync(() => {
      const watch = CurrentPullRequest.operation.inputs.watch_reviews.make({
        pullRequest: savedPR,
        maxAge: plan.maxAge,
      });
      outbox.push({ listenerId: plan.listenerId, ...watch });
      return watch;
    }),
  });
  const live = ChangeRequestLive.pipe(Layer.provide(current));
  await Effect.runPromise(
    Effect.gen(function* () {
      const start = yield* ChangeRequest.Start;
      yield* start(validated, () => {});
    }).pipe(Effect.scoped, Effect.provide(live)),
  );
  return outbox;
}
