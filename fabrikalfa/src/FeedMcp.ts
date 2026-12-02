import { createMcpHandler, Server, type CallToolResult } from "@modelcontextprotocol/server";
import { Effect, Option, Predicate, Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Bearer from "./Bearer.ts";
import type * as ReadFeed from "./ReadFeed.ts";

const noStore = { "cache-control": "no-store" };
const unauthorized = HttpServerResponse.empty({ status: 401, headers: { ...noStore, "www-authenticate": "Bearer" } });
const forbidden = HttpServerResponse.empty({ status: 403, headers: noStore });
const unavailable = HttpServerResponse.empty({ status: 500, headers: noStore });
const loopback = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/u;
// Effect 4.1.3's empty Struct does not apply excess-property checks on its own.
const NoArguments = Schema.Struct({}).check(
  Schema.makeFilter((value) => Predicate.isObject(value) && Reflect.ownKeys(value).length === 0),
);
const args = Schema.decodeUnknownOption(NoArguments, { onExcessProperty: "error" });
const tool = {
  name: "read_feed",
  description: "Read the ordered Feed rows.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
} as const;

const toolError = (text: string): CallToolResult => ({ isError: true, content: [{ type: "text", text }] });
type Feed = Effect.Success<typeof ReadFeed.read>;

/** Serve the local Feed over stateless Streamable HTTP. The entry supplies the reader. */
export const serve = <E, R>(read: Effect.Effect<Feed, E, R>) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = URL.parse(request.originalUrl);
    const { origin, host, authorization } = request.headers;
    if (
      origin !== undefined ||
      url === null ||
      !loopback.test(url.host) ||
      (host !== undefined && !loopback.test(host))
    ) {
      return forbidden;
    }
    const credential = yield* Bearer.from(authorization);
    if (!Option.exists(credential, (matches) => matches(Bearer.boardBinding))) return unauthorized;

    const web = yield* HttpServerRequest.toWeb(request);
    const services = yield* Effect.context<R>();
    const handler = createMcpHandler(() => {
      const server = new Server({ name: "fabrikalfa-feed", version: "0.0.0" }, { capabilities: { tools: {} } });
      server.setRequestHandler("tools/list", () => ({ tools: [tool] }));
      server.setRequestHandler("tools/call", ({ params }) => {
        if (params.name !== tool.name || Option.isNone(args(params.arguments ?? {}))) {
          return toolError("Invalid Feed tool call");
        }
        return Effect.runPromiseWith(services)(
          read.pipe(
            Effect.map((feed): CallToolResult => ({
              structuredContent: feed,
              content: [{ type: "text", text: JSON.stringify(feed) }],
            })),
            Effect.catchCause(() => Effect.succeed(toolError("Feed unavailable"))),
          ),
          { signal: web.signal },
        );
      });
      return server;
    });

    const response = yield* Effect.promise(() => handler.fetch(web));
    return HttpServerResponse.fromWeb(response).pipe(HttpServerResponse.setHeaders(noStore));
  }).pipe(Effect.catchCause(() => Effect.succeed(unavailable)));
