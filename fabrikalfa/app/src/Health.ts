/**
 * fabrikalfa's health check: `GET /health` answers that the Worker is up and the commit it runs.
 *
 * **Details**
 *
 * The route is a plain Effect over the request, so its laws run on Node with no workerd. `/health` is matched on the path alone, exactly: a
 * query string does not change the route, and `/healthz`, `/Health` or `/health/` are other paths. `GET` and `HEAD` answer 200 with
 * `cache-control: no-store`, so no cache shows an old commit; `HEAD` has the same headers and no body. Any other method is 405 with
 * `allow: GET, HEAD`, and any other path is 404. Neither names the commit.
 */
import { Effect, Option, Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

/**
 * A commit id as `git rev-parse HEAD` prints it in this repo (SHA-1): 40 lowercase hex characters, nothing around them.
 *
 * @category models
 */
export const Commit = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u)).pipe(
  Schema.brand("Commit"),
);

/**
 * A decoded commit id.
 *
 * @category models
 */
export type Commit = typeof Commit.Type;

/**
 * What `/health` answers.
 *
 * @category models
 */
export const Health = Schema.Struct({ status: Schema.Literal("up"), commit: Commit });

const ALLOW = "GET, HEAD";

/**
 * The Worker's fetch handler for a Worker running `commit`: `/health` and nothing else. It answers every request.
 *
 * @category server
 */
export const serve = (
  commit: Commit,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest
> =>
  Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
    const path = Option.map(HttpServerRequest.toURL(request), (url) => url.pathname);

    if (Option.getOrUndefined(path) !== "/health") {
      return HttpServerResponse.empty({ status: 404 });
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return HttpServerResponse.empty({ status: 405, headers: { allow: ALLOW } });
    }

    // HEAD: GET's status and headers, its length included, and no body.
    const body = JSON.stringify({ status: "up", commit } satisfies typeof Health.Type);
    const headers = { "cache-control": "no-store" };

    return request.method === "HEAD"
      ? HttpServerResponse.empty({
          status: 200,
          headers: {
            ...headers,
            "content-type": "application/json",
            "content-length": String(new TextEncoder().encode(body).byteLength),
          },
        })
      : HttpServerResponse.text(body, { headers, contentType: "application/json" });
  });
