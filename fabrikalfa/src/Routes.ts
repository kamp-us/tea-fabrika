/** The Worker's route table. Route by exact path, without the query string. */
import { Effect, Option } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Ask from "./Ask.ts";
import { type Commit, serve as health } from "./Health.ts";

/**
 * The Worker's fetch handler for a Worker running `commit`.
 *
 * @category server
 */
export const serve = (commit: Commit, feed?: typeof Ask.serve) =>
  Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) => {
    if (feed !== undefined && URL.parse(request.originalUrl)?.pathname === "/mcp") return feed;

    const path = Option.getOrUndefined(Option.map(HttpServerRequest.toURL(request), (url) => url.pathname));
    switch (path) {
      case "/grants":
        return Ask.serve;
      default:
        return health(commit);
    }
  });

/**
 * What the Worker answers when a route fails where none should: a 500 that holds nothing of the request.
 *
 * @category server
 */
export const failed = HttpServerResponse.empty({ status: 500 });
