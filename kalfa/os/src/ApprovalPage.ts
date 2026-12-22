/**
 * The door of the approval page: what a browser gets, and what it may post. One Effect of a request to a response, so a
 * project computer mounts it with Node and a hosted project could mount it in a Worker.
 */
import type { Presence } from "@kalfa/identity";
import { Effect, type Scope } from "effect";
import type { HttpServerRequest, HttpServerResponse } from "effect/http";

import type { Pages } from "./Approval.ts";

export interface Door {
  readonly policy: Presence.Policy;
  readonly pages: Pages;
  /** The most bytes a post may hold. */
  readonly bytes: number;
}
export const approvalPage = (
  _unbuilt: Door,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest | Scope.Scope
> => Effect.die(new Error("the approval page is not built"));
