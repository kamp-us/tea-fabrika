/**
 * The programs of a project on one computer, each with the hosts it needs from `projectHosts`: `changerequest` pushes and opens a change, `ci`
 * asks for its build, `deliver` queues it and follows it to the merge, `read_change_request` finds the change a ticket has already, and
 * `review` publishes an agent's verdict on it. That last one gets a host of its own from `reviewHosts`.
 */
import { Build, Settings } from "@kalfa/ci";
import * as Builds from "@kalfa/ci/local";
import * as Changes from "@kalfa/codehost/local";
import { SettingGroup } from "@kalfa/config";
import { BranchSettings } from "@kalfa/os";
import type { QueueingHost } from "@kalfa/os/node";
import type { Program } from "@kalfa/program";
import { Context, Effect, Layer, Schema } from "effect";

import { installChangeReads } from "./ChangeReads.ts";
import { installChanges } from "./Changes.ts";
import { installCI, whyBytes } from "./CI.ts";
import { installDelivery } from "./Delivery.ts";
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

/** The project's one tracker, and who reviews its changes. */
type Reviewing = Pick<Parameters<typeof installReviews>[1], "tracker" | "reviewers">;

/**
 * Installs the five programs for a runner to hold. The build host and the queue process must work by the project's file already, or this
 * fails and says which one to start. `relationships` are the reviewed rows that say which program may push, queue and publish a verdict.
 * Its caller also gives the `AcceptedEdits` that says which edit a sender may publish.
 */
export const localPrograms = Effect.fn("fabrikalfa.programs.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  place: Place,
  relationships: Parameters<typeof installDelivery>[1]["relationships"],
  reviewing: Reviewing,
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
  return yield* Effect.gen(function* () {
    const ci = yield* installCI(
      pack,
      // Every repository path is such a name.
      Build.Repository.make(repository),
      values,
      duration(pollInterval),
      why,
    );
    const changes = yield* installChanges(pack, changing);
    const delivery = yield* installDelivery(pack, { ...changing, ci: paths });
    const reads = yield* installChangeReads(pack, changing);
    const reviews = yield* installReviews(pack, { ...changing, ...reviewing, values }).pipe(
      Effect.provideContext(yield* Layer.build(reviewHosts(place))),
    );
    const programs = [
      ci.program,
      changes.program,
      delivery.program,
      reads.program,
      reviews.program,
    ] as const;
    return {
      programs,
      versions: new Map<Program.Any, string>(
        [ci, changes, delivery, reads, reviews].map(({ program, version }) => [program, version]),
      ),
      /** What the runner gives the programs. The hosts themselves stay in here. */
      services: Effect.fnUntraced(function* (host: QueueingHost) {
        return Context.mergeAll(
          yield* ci.services(host),
          yield* changes.services(host),
          yield* delivery.services(host),
          yield* reads.services(host),
          yield* reviews.services(host),
        );
      }),
    };
  }).pipe(Effect.provideContext(hosts));
});
