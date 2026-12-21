// RV5, the types of the webhook receiver. They are checked by the compiler (`tsc`), not by a test run: the helper holds the law's lines and
// its `it` only names it.
import { expectTypeOf, it } from "@effect/vitest";
import type * as CodeHostGitHub from "@kalfa/codehost/github";
import type { Effect } from "effect";
import type { Mac } from "effect/crypto";
import type { HttpServerRequest, HttpServerResponse } from "effect/http";

import type * as Webhook from "./Webhook.ts";

// RV5. Plant: give `Heard` a delivery type of its own.
const receiverTypes = () => {
  expectTypeOf<Webhook.Heard["delivery"]>().toEqualTypeOf<CodeHostGitHub.Delivery>();
  // Every failure is a reply: the receiver never fails, and needs only the request and the Mac that checks its signature.
  expectTypeOf<ReturnType<typeof Webhook.receive>>().toEqualTypeOf<
    Effect.Effect<
      HttpServerResponse.HttpServerResponse,
      never,
      HttpServerRequest.HttpServerRequest | Mac.Mac
    >
  >();
};

it("RV5 type: a heard delivery is Code hosting's own Delivery, and the receiver never fails", () => {
  expectTypeOf(receiverTypes).toBeFunction();
});
