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
import { ciHosts, ciPoll, type Place, projectHosts, reviewHosts } from "./LocalHosts.ts";
import type { buildPacks, Found, Source } from "./Packs.ts";
import { installReviews } from "./Reviews.ts";

/** All that `ci` itself reads of the project's file when the project starts. */
export const ciSettings = SettingGroup.make("kalfa", ...Settings.all, whyBytes);
const lookGroup = SettingGroup.make("kalfa", Builds.pollInterval);
const queueGroup = SettingGroup.make("kalfa", Changes.pollInterval, BranchSettings.ci);
const duration = Schema.decodeSync(Schema.DurationFromString);

/** The project's one tracker, who reviews its changes, what that may cost, and the role briefs of this build. */
type Reviewing = Pick<
  Parameters<typeof installReviews<unknown>>[1],
  "tracker" | "agents" | "refill" | "budget" | "briefs"
>;

type Mounted = Effect.Success<ReturnType<typeof buildPacks>>;
type Relationships = Parameters<typeof installDelivery>[1]["relationships"];
/** A place whose changes may have no one branch to go to: a project with more than one merge rule. */
type OpenPlace = Omit<Place, "target"> & { readonly target: Place["target"] | undefined };
const from = ({ settings }: Pick<Place, "settings">) => ({ version: "0.0.0", repo: settings });

/** Reads what the project's file says of `ci`, with the one way to install it. */
const readCI = Effect.fnUntraced(function* (place: Pick<Place, "settings" | "repository">) {
  const { whyBytes: why, ...values } = yield* ciSettings.pipe(
    Effect.provide(SettingGroup.layer(ciSettings, from(place))),
  );
  // Every repository path is such a name.
  const repository = Build.Repository.make(place.repository);
  const install = <F extends Found, E, R>(pack: Source<F, E, R>, poll: string) =>
    installCI(pack, repository, values, duration(poll), why);
  return { values, install };
});
/** Installs `ci` for a project that cannot make changes yet. It asks the same build host in the same way, as often as the default says. */
export const ciAlone = Effect.fn("fabrikalfa.programs.install_ci")(function* <
  F extends Found,
  E,
  R,
>(pack: Source<F, E, R>, place: Omit<Place, "target">) {
  const { install } = yield* readCI(place);
  const hosts = yield* Layer.build(ciHosts(place));
  return yield* install(pack, ciPoll).pipe(Effect.provideContext(hosts));
});

/** The four programs that work without a reviewer, and a way to install `review` beside them. */
const installing = Effect.fnUntraced(function* <F extends Found, E, R>(
  pack: Source<F, E, R>,
  place: OpenPlace,
  relationships: Relationships,
) {
  const { values, install } = yield* readCI(place);
  const look = yield* lookGroup.pipe(Effect.provide(SettingGroup.layer(lookGroup, from(place))));
  const queue = yield* queueGroup.pipe(Effect.provide(SettingGroup.layer(queueGroup, from(place))));
  const { repository, target } = place;
  const changing = { repository, relationships, poll: duration(queue.pollInterval) };
  const hosts = yield* Layer.build(projectHosts(place));
  const four = yield* Effect.gen(function* () {
    const ci = yield* install(pack, look.pollInterval);
    const changes = yield* installChanges(pack, { ...changing, target }).pipe(
      Effect.provideService(AcceptedEdits, acceptedEdits),
    );
    const delivery = yield* installDelivery(pack, { ...changing, ci: queue.ci });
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
  const review = (mounted: Mounted, reviewing: Reviewing) =>
    // Its hosts live as long as the runner, like those of the others.
    Effect.flatMap(Layer.build(reviewHosts(place)), (own) =>
      installReviews(mounted, { ...changing, ...reviewing, values }).pipe(
        Effect.provideContext(own),
        Effect.provideContext(hosts),
      ),
    );
  return { four, review };
});
/** Installs the four programs of a project that has no reviewer. */
export const withoutReview = Effect.fn("fabrikalfa.programs.install")(function* <
  F extends Found,
  E,
  R,
>(pack: Source<F, E, R>, place: OpenPlace, relationships: Relationships) {
  return (yield* installing(pack, place, relationships)).four;
});
const withReview = Effect.fn("fabrikalfa.programs.install")(function* (
  reviewing: Reviewing,
  pack: Mounted,
  place: Place,
  relationships: Relationships,
) {
  const { four, review } = yield* installing(pack, place, relationships);
  const reviews = yield* review(pack, reviewing);
  return {
    programs: [...four.programs, reviews.program] as const,
    versions: new Map([...four.versions, [reviews.program, reviews.version] as const]),
    services: Effect.fnUntraced(function* (host: PayingHost) {
      return Context.merge(yield* four.services(host), yield* reviews.services(host));
    }),
  };
});
type Bare = Effect.Success<ReturnType<typeof withoutReview<Found, never, never>>>;
type Whole = Effect.Success<ReturnType<typeof withReview>>;

/**
 * Installs the programs of a project for a runner to hold. The build host and the queue process must work by the project's file already, or
 * this fails and says which one to start. `relationships` are the reviewed rows that say which program may push, queue and publish a verdict.
 * Which edit a sender may publish is read from the project's own rows, and no caller can say otherwise. `reviewing` is said by every caller: a project that has
 * no reviewer yet gives `undefined`, and then it has no `review`.
 */
export const localPrograms = <R extends Reviewing | undefined>(
  pack: Mounted,
  place: Place,
  relationships: Relationships,
  reviewing: R,
) =>
  (reviewing
    ? withReview(reviewing, pack, place, relationships)
    : withoutReview(pack, place, relationships)) as Effect.Effect<
    R extends Reviewing ? Whole : Bare,
    Effect.Error<ReturnType<typeof withReview>>,
    Effect.Services<ReturnType<typeof withReview>>
  >;
