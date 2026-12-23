/**
 * The programs of a project on one computer, each with the hosts it needs from `projectHosts`: `changerequest` pushes and opens a change, `ci`
 * asks for its build, `deliver` queues it and follows it to the merge, `read_change_request` finds the change a ticket has already, and
 * `review` publishes an agent's verdict on it, where the project has a reviewer. That last one gets a host of its own from `reviewHosts`.
 */
import { Build, Settings } from "@kalfa/ci";
import * as Builds from "@kalfa/ci/local";
import * as Changes from "@kalfa/codehost/local";
import { SettingGroup } from "@kalfa/config";
import { AcceptedEdits, BranchSettings } from "@kalfa/os";
import type { PayingHost, QueueingHost } from "@kalfa/os/node";
import type { Program } from "@kalfa/program";
import { Context, Effect, Layer, Schema } from "effect";

import { installChangeReads } from "./ChangeReads.ts";
import { installChanges } from "./Changes.ts";
import { installCI, whyBytes } from "./CI.ts";
import { installDelivery } from "./Delivery.ts";
import { acceptedEdits } from "./Edits.ts";
import { type Place, projectHosts, reviewHosts } from "./LocalHosts.ts";
import type { buildPacks } from "./Packs.ts";
import { installReviews } from "./Reviews.ts";

const group = SettingGroup.make(
  "kalfa",
  ...Settings.all,
  whyBytes,
  BranchSettings.ci,
  Builds.pollInterval,
);
const queueGroup = SettingGroup.make("kalfa", Changes.pollInterval);
const duration = Schema.decodeSync(Schema.DurationFromString);

/** The project's one tracker, who reviews its changes, and what that may cost. */
type Reviewing = Pick<
  Parameters<typeof installReviews<unknown>>[1],
  "tracker" | "agents" | "refill" | "budget"
>;
/** What the reviewer is told to do. The project keeps no words for it yet. */
const role = null;

/** The four programs that work without a reviewer, and a way to install `review` beside them. */
const installing = Effect.fnUntraced(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  place: Place,
  relationships: Parameters<typeof installDelivery>[1]["relationships"],
) {
  const file = { version: "0.0.0", repo: place.settings };
  const {
    whyBytes: why,
    pollInterval,
    ci: paths,
    ...values
  } = yield* group.pipe(Effect.provide(SettingGroup.layer(group, file)));
  const look = yield* queueGroup.pipe(Effect.provide(SettingGroup.layer(queueGroup, file)));
  const { repository } = place;
  const changing = { repository, relationships, poll: duration(look.pollInterval) };
  const hosts = yield* Layer.build(projectHosts(place));
  const four = yield* Effect.gen(function* () {
    const ci = yield* installCI(
      pack,
      // Every repository path is such a name.
      Build.Repository.make(repository),
      values,
      duration(pollInterval),
      why,
    );
    const changes = yield* installChanges(pack, changing).pipe(
      Effect.provideService(AcceptedEdits, acceptedEdits),
    );
    const delivery = yield* installDelivery(pack, { ...changing, ci: paths });
    const reads = yield* installChangeReads(pack, changing);
    return {
      programs: [ci.program, changes.program, delivery.program, reads.program] as const,
      versions: new Map<Program.Any, string>(
        [ci, changes, delivery, reads].map(({ program, version }) => [program, version]),
      ),
      /** What the runner gives the programs. The hosts themselves stay in here. */
      services: Effect.fnUntraced(function* (host: QueueingHost) {
        return Context.mergeAll(
          yield* ci.services(host),
          yield* changes.services(host),
          yield* delivery.services(host),
          yield* reads.services(host),
        );
      }),
    };
  }).pipe(Effect.provideContext(hosts));
  const review = (reviewing: Reviewing) =>
    // Its hosts live as long as the runner, like those of the others.
    Effect.flatMap(Layer.build(reviewHosts(place)), (own) =>
      installReviews(pack, { ...changing, ...reviewing, role, values }).pipe(
        Effect.provideContext(own),
        Effect.provideContext(hosts),
      ),
    );
  return { four, review };
});
const withoutReview = Effect.fn("fabrikalfa.programs.install")(function* (
  ...on: Parameters<typeof installing>
) {
  return (yield* installing(...on)).four;
});
const withReview = Effect.fn("fabrikalfa.programs.install")(function* (
  reviewing: Reviewing,
  ...on: Parameters<typeof installing>
) {
  const { four, review } = yield* installing(...on);
  const reviews = yield* review(reviewing);
  return {
    programs: [...four.programs, reviews.program] as const,
    versions: new Map([...four.versions, [reviews.program, reviews.version] as const]),
    services: Effect.fnUntraced(function* (host: PayingHost) {
      return Context.merge(yield* four.services(host), yield* reviews.services(host));
    }),
  };
});
type Bare = Effect.Success<ReturnType<typeof withoutReview>>;
type Whole = Effect.Success<ReturnType<typeof withReview>>;

/**
 * Installs the programs of a project for a runner to hold. The build host and the queue process must work by the project's file already, or
 * this fails and says which one to start. `relationships` are the reviewed rows that say which program may push, queue and publish a verdict.
 * Which edit a sender may publish is read from the project's own rows, and no caller can say otherwise. `reviewing` is said by every caller: a project that has
 * no reviewer yet gives `undefined`, and then it has no `review`.
 */
export const localPrograms = <R extends Reviewing | undefined>(
  pack: Parameters<typeof installing>[0],
  place: Place,
  relationships: Parameters<typeof installing>[2],
  reviewing: R,
) =>
  (reviewing
    ? withReview(reviewing, pack, place, relationships)
    : withoutReview(pack, place, relationships)) as Effect.Effect<
    R extends Reviewing ? Whole : Bare,
    Effect.Error<ReturnType<typeof withReview>>,
    Effect.Services<ReturnType<typeof withReview>>
  >;
