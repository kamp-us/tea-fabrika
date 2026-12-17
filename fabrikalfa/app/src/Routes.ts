/**
 * The Worker's route table: `/grants` is the grant route, matched on the path alone, exactly; every other request goes to the health check,
 * which answers `/health` and 404 for the rest.
 */
import { Effect, Option } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import * as Ask from "./Ask.ts";
import { type Commit, serve as health } from "./Health.ts";

/**
 * The Worker's fetch handler for a Worker running `commit`.
 *
 * @category server
 */
export const serve = (commit: Commit) =>
  Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
    Option.getOrUndefined(Option.map(HttpServerRequest.toURL(request), (url) => url.pathname)) ===
    "/grants"
      ? Ask.serve
      : health(commit),
  );

/**
 * What the Worker answers when a route fails where none should: a 500 that holds nothing of the request.
 *
 * @category server
 */
export const failed = HttpServerResponse.empty({ status: 500 });
