/**
 * The door of the approval page: what a browser gets, and what it may post. One Effect of a request to a response, so a
 * project computer mounts it with Node and a hosted project could mount it in a Worker.
 */
import type { Presence } from "@kalfa/identity";
import { Effect, Option, Schema, type Scope, Stream } from "effect";
import { HttpMiddleware, HttpServerRequest, HttpServerResponse } from "effect/http";

import type { End, Pages } from "./Approval.ts";
import { css, html, script } from "./ApprovalScreen.ts";

export interface Door {
  readonly policy: Presence.Policy;
  readonly pages: Pages;
  /** The most bytes a post may hold. */
  readonly bytes: number;
}
const headers = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};
const file = (body: string, contentType: string, status = 200) =>
  HttpServerResponse.text(body, { status, contentType, headers });
/** The same page for every address, whether or not anything is open. */
const files: Record<string, HttpServerResponse.HttpServerResponse> = {
  "/approve": file(html, "text/html; charset=utf-8"),
  "/approve.js": file(script, "text/javascript; charset=utf-8"),
  "/approve.css": file(css, "text/css; charset=utf-8"),
};
const other = file(html, "text/html; charset=utf-8", 404);
const json = (body: Schema.Json, status = 200) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers });
const refuse = (status: number) => json({ _tag: status === 404 ? "nothing" : "invalid" }, status);

/** The page is told what it shows, and not the terminal's line. */
const over = ({ told: { page } }: End) => ({
  _tag: "over" as const,
  page: { ...page, lines: [...page.lines] },
});
const answer = (
  value: End | { readonly _tag: "nothing" | "invalid" } | { readonly _tag: "used" },
) =>
  "told" in value
    ? json(over(value))
    : value._tag === "used"
      ? json({ _tag: "used" })
      : refuse(value._tag === "nothing" ? 404 : 400);

const Claim = Schema.Struct({ link: Schema.String });
const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));
const encoder = new TextEncoder();

/** For the handler that mounts the page: Effect's own span of a request holds the answer, and so a tab's secret. */
export const untraced = Effect.provideService(HttpMiddleware.TracerDisabledWhen, () => true);

export const approvalPage = ({ policy, pages, bytes }: Door) => {
  const { host } = new URL(policy.origin);
  /** The posted JSON, or the status that refuses it. It stops reading at the limit. */
  const read = (request: HttpServerRequest.HttpServerRequest) =>
    Effect.suspend(() => {
      let size = 0;
      const parts: Uint8Array[] = [];
      return request.stream.pipe(
        Stream.runForEach((part) => {
          size += part.length;
          parts.push(part);
          return size > bytes ? Effect.fail(413) : Effect.void;
        }),
        Effect.mapError((error) => (error === 413 ? 413 : 400)),
        Effect.flatMap(() =>
          Effect.fromOption(parse(Buffer.concat(parts).toString("utf8")), () => 400),
        ),
      );
    });
  const stay = (tab: string) =>
    Stream.unwrap(
      pages.stay(tab).pipe(
        Effect.map((end) =>
          Stream.concat(
            // The first byte tells the page, and anything between, that the stream is open.
            Stream.make("\n"),
            Stream.fromEffect(Effect.map(end, (ended) => JSON.stringify(over(ended)) + "\n")),
          ),
        ),
      ),
    ).pipe(Stream.map((text) => encoder.encode(text)));

  const take = Effect.fnUntraced(function* (
    request: HttpServerRequest.HttpServerRequest,
    path: string,
  ) {
    // Another site, and another port on this name, can post here too. Only this page can send all three.
    if (request.headers["origin"] !== policy.origin) return refuse(403);
    if (request.headers["content-type"] !== "application/json") return refuse(415);
    const body = yield* read(request);
    if (path === "/approve/claim") {
      const claim = Schema.decodeUnknownOption(Claim)(body);
      const reply = yield* pages.claim(Option.isSome(claim) ? claim.value.link : "");
      return reply._tag === "view" ? json({ ...reply } as unknown as Schema.Json) : answer(reply);
    }
    const tab = request.headers["x-approval-tab"];
    if (!tab) return refuse(403);
    switch (path) {
      case "/approve/answer":
        return answer(yield* pages.answer(tab, body));
      case "/approve/decline":
        return answer(yield* pages.decline(tab));
      case "/approve/view":
      case "/approve/stay": {
        const reply = yield* pages.view(tab);
        if (reply._tag === "nothing") return refuse(404);
        if (path === "/approve/stay")
          return HttpServerResponse.stream(stay(tab), { contentType: "text/plain", headers });
        return reply._tag === "view" ? json({ ...reply } as unknown as Schema.Json) : answer(reply);
      }
      default:
        return refuse(404);
    }
  });

  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (request.headers["host"] !== host) return refuse(421);
    const path = request.url.split("?")[0] ?? "";
    if (request.method === "GET" || request.method === "HEAD") return files[path] ?? other;
    if (request.method !== "POST") return refuse(405);
    return yield* take(request, path).pipe(
      Effect.catch((status) => Effect.succeed(refuse(status))),
    );
  }) satisfies Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    never,
    HttpServerRequest.HttpServerRequest | Scope.Scope
  >;
};
