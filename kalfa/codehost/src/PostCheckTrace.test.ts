import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { traced } from "./CodeHost.test-support.ts";
import { checkPostTrace } from "./PostCheckTest.test-support.ts";

it.effect("scenario: PC5 rejects any unlisted child, including an extra domain span", () =>
  Effect.gen(function* () {
    const domain = "codehost.postCheck";
    const listed = { name: "provider.call", parent: 0, attributes: { operation: "write" } };
    const client = Effect.withSpan(Effect.void, listed.name, { attributes: listed.attributes });
    const justPost = yield* traced(Effect.withSpan(Effect.void, domain));
    expect(checkPostTrace(justPost.spans, []).name).toBe(domain);
    const withClient = yield* traced(Effect.withSpan(client, domain));
    expect(checkPostTrace(withClient.spans, [listed]).name).toBe(domain);
    for (const child of [domain, "provider.extra"]) {
      const extra = yield* traced(
        Effect.withSpan(Effect.andThen(client, Effect.withSpan(Effect.void, child)), domain),
      );
      expect(() => checkPostTrace(extra.spans, [listed])).toThrow();
    }
  }),
);
