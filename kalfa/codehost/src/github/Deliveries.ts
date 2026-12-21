/**
 * Webhook deliveries on GitHub: the six events a watch wakes on, what one delivery touches, and the `Wakes` of a host whose deliveries
 * arrive on a hub. A delivery only wakes a read; the answer is always the read's.
 */
import * as Webhook from "@kalfa/github/Webhook";
import { Effect, Match, PubSub, Schema, Stream } from "effect";

import type * as Read from "../Read.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";

/** GitHub's "owner/name" of a repository, compared as exact text, as Code hosting's paths are. */
const Named = Schema.Struct({ full_name: Schema.String });
const Numbered = Schema.Struct({ number: Schema.Int });

/**
 * The six events a watch on GitHub wakes on, each with only the keys it is matched by. Hand these to `Webhook.verify`.
 *
 * @category models
 */
export const events = [
  Webhook.event("pull_request", Schema.Struct({ repository: Named, pull_request: Numbered })),
  Webhook.event(
    "pull_request_review",
    Schema.Struct({ repository: Named, pull_request: Numbered }),
  ),
  Webhook.event(
    "check_run",
    Schema.Struct({ repository: Named, check_run: Schema.Struct({ head_sha: Schema.String }) }),
  ),
  Webhook.event("status", Schema.Struct({ repository: Named, sha: Schema.String })),
  // An organization's ruleset names no repository.
  Webhook.event("repository_ruleset", Schema.Struct({ repository: Schema.optionalKey(Named) })),
  Webhook.event("repository", Schema.Struct({ repository: Named })),
] as const;

/**
 * One webhook delivery the app already checked: what `Webhook.verify(secret, delivery, events)` gives.
 *
 * @category models
 */
export type Delivery = Webhook.Verified<(typeof events)[number]>;

/** What one delivery touches. */
type Touched =
  | { readonly _tag: "Repository"; readonly repository: string }
  | { readonly _tag: "Pull"; readonly repository: string; readonly number: number }
  | { readonly _tag: "Reviews"; readonly repository: string; readonly number: number }
  | { readonly _tag: "Commit"; readonly repository: string; readonly sha: string }
  // No read of ref rules exists yet, so a ruleset wakes nothing.
  | { readonly _tag: "Rules" };

const touched = (delivery: Delivery): Touched =>
  Match.valueTags(delivery, {
    repository: ({ payload }): Touched => ({
      _tag: "Repository",
      repository: payload.repository.full_name,
    }),
    pull_request: ({ payload }): Touched => ({
      _tag: "Pull",
      repository: payload.repository.full_name,
      number: payload.pull_request.number,
    }),
    pull_request_review: ({ payload }): Touched => ({
      _tag: "Reviews",
      repository: payload.repository.full_name,
      number: payload.pull_request.number,
    }),
    check_run: ({ payload }): Touched => ({
      _tag: "Commit",
      repository: payload.repository.full_name,
      sha: payload.check_run.head_sha,
    }),
    status: ({ payload }): Touched => ({
      _tag: "Commit",
      repository: payload.repository.full_name,
      sha: payload.sha,
    }),
    repository_ruleset: (): Touched => ({ _tag: "Rules" }),
  });

/** Whether a delivery touches the whole of a repository: an edit, rename, archive or delete can change every read of it. */
const whole =
  (repository: RepositoryPath) =>
  (each: Touched): boolean =>
    each._tag === "Repository" && each.repository === repository;

/**
 * The wakes of a host whose deliveries arrive on `hub`: each watch subscribes in its own scope, and gets one sign for each delivery
 * that touches what its read asks.
 */
export const wakes = (hub: PubSub.PubSub<Delivery>): Read.Wakes => {
  const on = (wakesIt: (each: Touched) => boolean): Read.Wake =>
    Effect.map(PubSub.subscribe(hub), (subscription) =>
      Stream.fromSubscription(subscription).pipe(
        Stream.map(touched),
        Stream.filter(wakesIt),
        Stream.as(undefined),
      ),
    );
  // A change to one pull request can move it into or out of any filter, so a list read wakes on every pull of its repository.
  const pulls = (repository: RepositoryPath) =>
    on(
      (each) => whole(repository)(each) || (each._tag === "Pull" && each.repository === repository),
    );
  return {
    hostSettings: (repository) => on(whole(repository)),
    changeRequest: (id) =>
      on(
        (each) =>
          whole(id.repository)(each) ||
          (each._tag === "Pull" && each.repository === id.repository && each.number === id.number),
      ),
    changeRequests: (repository) => pulls(repository),
    closingIssues: (repository) => pulls(repository),
    reviews: (id) =>
      on(
        (each) =>
          whole(id.repository)(each) ||
          (each._tag === "Reviews" &&
            each.repository === id.repository &&
            each.number === id.number),
      ),
    checks: (repository, commit) =>
      on(
        (each) =>
          whole(repository)(each) ||
          (each._tag === "Commit" && each.repository === repository && each.sha === commit),
      ),
    issue: (id) => on(whole(id.repository)),
    issues: (repository) => on(whole(repository)),
    issueComments: (repository) => on(whole(repository)),
  };
};
