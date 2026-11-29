// Rest: the one way the sev script asks GitHub's REST API about issues, comments and pull requests,
// so it runs in a cloud session, whose GitHub proxy refuses GraphQL (HTTP 403) and lets `gh api`
// REST through. `gh issue list` and `gh pr list` ask GraphQL, so nothing here calls them.
// WorkflowRunsGh keeps its own call, which also reads GitHub's rate limit headers.
//
// This file is the contract and the gh layer; RestTest.ts answers from an issue in memory.
// Today's lead tooling; it is not product.
import { Array as Arr, Context, Effect, Layer, Option, Record as Rec, Schema } from "effect";
import { ChildProcessSpawner } from "effect/process";
import { lastLine, run } from "../../lead/scripts/pr/command.ts";
import { answerIn } from "./WorkflowRunsGh.ts";

/** GitHub could not be asked, or refused. `status` is GitHub's HTTP status; `null` when no answer came. */
export class RestError extends Schema.TaggedError<RestError, { readonly brand: unique symbol }>()("RestError", {
  reason: Schema.String,
  status: Schema.NullOr(Schema.Int),
}) {}

export type Method = "GET" | "POST" | "PATCH" | "PUT";

export class Rest extends Context.Service<
  Rest,
  {
    /**
     * One call to `endpoint` (relative to the API root, such as `repos/o/r/issues`), with `fields`
     * sent as string fields of a JSON body. Answers GitHub's body.
     */
    readonly call: (
      method: Method,
      endpoint: string,
      fields?: Readonly<Record<string, string>>,
    ) => Effect.Effect<string, RestError>;
  }
>()("sev/Rest") {}

/** GitHub's largest page. */
export const PAGE = 100;

const Items = Schema.fromJsonString(Schema.Array(Schema.Unknown));

/**
 * Every item of a list `endpoint` (which holds no `page` or `per_page`), a page at a time until a
 * short page. Pages by hand, since `gh api --paginate` can stop after the first page.
 */
export const pages = Effect.fn("Rest.pages")(function* (endpoint: string, most = 50) {
  const rest = yield* Rest;
  const bodies: Array<string> = [];
  const join = endpoint.includes("?") ? "&" : "?";

  for (let page = 1; page <= most; page += 1) {
    const body = yield* rest.call("GET", `${endpoint}${join}per_page=${PAGE}&page=${page}`);
    bodies.push(body);
    const items = Option.getOrElse(Schema.decodeOption(Items)(body), () => []);

    if (items.length < PAGE) {
      return bodies;
    }
  }

  return yield* RestError.make({ reason: `${endpoint} holds more than ${most} pages`, status: null });
});

/** The gh layer. `cwd` is any folder gh may start in. */
export const layer = (cwd: string): Layer.Layer<Rest, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Layer.effect(
    Rest,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      const call = Effect.fn("Rest.call")(
        function* (method: Method, endpoint: string, fields: Readonly<Record<string, string>> = {}) {
          const sent = Arr.flatMap(Rec.toEntries(fields), ([k, v]) => ["-f", `${k}=${v}`]);
          const ran = yield* run("gh", ["api", "-i", "-X", method, endpoint, ...sent], cwd);
          const answer = answerIn(ran.out);

          if (ran.code === 0 && Option.isSome(answer)) {
            return answer.value.body;
          }

          return yield* RestError.make({
            reason: `gh api -X ${method} ${endpoint} exited ${ran.code}: ${lastLine(ran)}`,
            status: Option.isSome(answer) ? answer.value.status : null,
          });
        },
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.catchTag("PlatformError", (e) =>
          Effect.fail(RestError.make({ reason: `gh could not start: ${e.message}`, status: null })),
        ),
      );

      return Rest.of({ call });
    }),
  );
