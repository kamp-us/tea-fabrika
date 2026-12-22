// Scripted replies for the in-memory GitHub BuildHost stand-in.
import type * as GitHub from "@kalfa/github";
import type { Schema } from "effect";

/**
 * How one request to the stand-in fails: an answer with this status, an answer that does not decode, a rate limit until a time (GitHub's 403 with its
 * headers, which the client waits out or gives up on), a dropped connection, a reply lost after GitHub did what it was asked, or a login that failed
 * over an outage or a refused key.
 */
export type Trouble =
  | { readonly kind: "status"; readonly status: number; readonly message?: string }
  | { readonly kind: "garbled" }
  /** No trouble: the request is answered, so the next trouble meets a later one. */
  | { readonly kind: "none" }
  | {
      readonly kind: "limit";
      readonly until: number;
      readonly date?: string;
      readonly ref?: string;
    }
  | { readonly kind: "legacy-limit"; readonly error: GitHub.RateLimited }
  | { readonly kind: "drop" }
  | { readonly kind: "lost" }
  | { readonly kind: "login"; readonly over: "ServerError" | "Unavailable" | "KeyRefused" };

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

export const reply = (
  status: number,
  body: Schema.Json | undefined,
  headers: Readonly<Record<string, string>> = {},
): GitHub.Reply => ({
  status,
  headers: { ...JSON_HEADERS, ...headers },
  body: body === undefined ? "" : JSON.stringify(body),
});

/** A 200 whose body is plain text, as a job's log. */
export const textReply = (body: string): GitHub.Reply => ({
  status: 200,
  headers: { "content-type": "text/plain; charset=utf-8" },
  body,
});

const garbledReply: GitHub.Reply = { status: 200, headers: JSON_HEADERS, body: "{ not json" };

const rateLimitReply = ({ until, date }: Extract<Trouble, { kind: "limit" }>): GitHub.Reply =>
  reply(
    403,
    { message: "API rate limit exceeded" },
    {
      "x-ratelimit-remaining": "0",
      "x-ratelimit-reset": String(Math.ceil(until / 1000)),
      ...(date === undefined ? {} : { date }),
    },
  );

export const scriptedReply = (
  trouble: Trouble | undefined,
  ref: string | undefined,
): GitHub.Reply | undefined => {
  switch (trouble?.kind) {
    case "status":
      return reply(trouble.status, { message: trouble.message ?? "trouble" });
    case "garbled":
      return garbledReply;
    case "limit":
      return trouble.ref === undefined || trouble.ref === ref ? rateLimitReply(trouble) : undefined;
    default:
      return undefined;
  }
};
