import { Array as Arr, Effect, Layer, Order, Schema } from "effect";
// AlertsGh.layer: the Alerts service on GitHub's REST list of issues, read only, through Rest, so
// it runs in a cloud session too (`gh issue list` asks GraphQL, which the cloud refuses). The list
// names the repo, so the checkout it runs in does not pick it.
import { Alerts, AlertsError } from "./Alerts.ts";
import type { Alert } from "./Level.ts";
import * as Rest from "./Rest.ts";

/**
 * The label the full run's report puts on its issue: `LABEL` in `.github/ci/scheduled.mjs`. Written
 * here again so this script's typecheck does not take in that file; the reader law in AlertsGh.test.ts holds the two equal.
 */
export const LABEL = "ci-scheduled";

/** One row of GitHub's REST list of issues. A pull request is an issue there too, and carries `pull_request`. */
const Listed = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      number: Schema.Finite,
      title: Schema.String,
      created_at: Schema.String,
      pull_request: Schema.optional(Schema.Unknown),
    }),
  ),
);

/** One page of GitHub's REST list of issues, as `Alert`s: issues only, never a pull request. */
export const alertsIn = (body: string): Effect.Effect<ReadonlyArray<Alert>, Schema.SchemaError> =>
  Effect.map(Schema.decodeEffect(Listed)(body), (rows) =>
    Arr.flatMap(rows, (r): Array<Alert> =>
      r.pull_request === undefined ? [{ number: r.number, title: r.title, since: r.created_at }] : [],
    ),
  );

/** `repo` is `owner/name`. */
export const layer = (repo: string): Layer.Layer<Alerts, never, Rest.Rest> =>
  Layer.effect(
    Alerts,
    Effect.gen(function* () {
      const rest = yield* Rest.Rest;

      const open = Effect.gen(function* () {
        const bodies = yield* Rest.pages(`repos/${repo}/issues?labels=${LABEL}&state=open`, 5);
        const each = yield* Effect.forEach(bodies, alertsIn, { concurrency: "unbounded" });

        return Arr.sort(
          each.flat(),
          Order.mapInput(Order.Number, (a: Alert) => a.number),
        );
      }).pipe(
        Effect.provideService(Rest.Rest, rest),
        Effect.catchTags({
          RestError: (e) => Effect.fail(AlertsError.make({ reason: e.reason })),
          SchemaError: () =>
            Effect.fail(AlertsError.make({ reason: "GitHub listed the issues in a shape we do not read" })),
        }),
      );

      return Alerts.of({ open });
    }),
  );
