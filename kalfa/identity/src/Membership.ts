/**
 * Membership: the one service an app reads a project from and submits signed changes to, over a membership log.
 *
 * **Details**
 *
 * The service holds the newest project and reads only the changes kept after it, so a warm service checks one signature per new change. Every call runs
 * one at a time under one permit and starts by catching up with the log. `submit` reads, decides and appends once with the revision it read (decision 0090):
 * a lost race reads again and decides again, and after 8 lost races in a row the log is broken and the call dies. A resend, the same signed change byte for
 * byte, gets the revision it was first kept at and is kept once, whatever the time. Each try reads `Clock` once, decides with that time and keeps it with the
 * change; a catch-up never reads the clock, so a new service decides as the first one did. The sender the gateway stamped on the input, when the caller hands
 * one over, is kept with the change the same way: a `rotated` is checked against it, now and on every replay. A kept change the project refuses is a broken
 * row: `IdentityUnavailable` with reason `BadRow`, and the good part before it stays held. A change the log's admissions refuse is refused `NotAdmitted`,
 * kept nowhere, and not tried again. `changes` gives the project now, then one project per change that
 * lands, from this service or another on the same log.
 */
import {
  Clock,
  Context,
  Effect,
  Layer,
  Option,
  PubSub,
  Result,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";

import * as Change from "./Change.ts";
import { ChangeRefused, IdentityUnavailable } from "./Errors.ts";
import type { Revision } from "./Ids.ts";
import { Held } from "./internal/held.ts";
import { Kept } from "./Kept.ts";
import { MembershipLog } from "./MembershipLog.ts";
import type { Project } from "./Project.ts";
import type { Sender } from "./Sender.ts";
import type { Signed } from "./Signed.ts";

/** How many appends a submit makes before it decides the log is broken. */
const TRIES = 8;

/** The attributes a span takes for the project a call ends at. */
const projectAttributes = (held: Held): Record<string, string | number> =>
  Option.match(held.project, {
    onNone: () => ({}),
    onSome: (project) => ({
      "kalfa.identity.project": project.id,
      "kalfa.identity.revision": project.revision,
    }),
  });

/** The invite a change names, if any: an invite, an accept, or a grant of the key that accepted one. */
const inviteOf = (change: Change.Change): Record<string, string> =>
  "invite" in change && change.invite !== undefined
    ? { "kalfa.identity.invite": change.invite }
    : {};

/** The revision an `added` says the device read. */
const seenOf = (change: Change.Change): Record<string, number> =>
  Change.Change.guards.added(change) ? { "kalfa.identity.seen": change.seen } : {};

/** The key a `rotated` replaces. */
const replacesOf = (change: Change.Change): Record<string, string> =>
  Change.Change.guards.rotated(change) ? { "kalfa.identity.replaces": change.key } : {};

/** The agent a `joined` summons or a `left` makes leave. */
const agentOf = (change: Change.Change): Record<string, string> => {
  switch (change._tag) {
    case "joined":
      return { "kalfa.identity.agent": change.agent.id };
    case "left":
      return { "kalfa.identity.agent": change.agent };
    default:
      return {};
  }
};

/** The account a `linked` links: its site and its number, which the site shows to anyone, so it may go in a span. */
const accountOf = (change: Change.Change): Record<string, string | number> =>
  Change.Change.guards.linked(change)
    ? { "kalfa.identity.site": change.account.site, "kalfa.identity.account": change.account.id }
    : {};

/**
 * The attributes a submit's span takes for the change it was handed: its tag and project when the body reads as a change, the invite it names, the revision
 * an `added` saw, the key a `rotated` replaces, the agent a `joined` or a `left` names, the site and the account's number a `linked` names, and the key.
 */
const changeAttributes = (signed: Signed): Record<string, string | number> =>
  Result.match(Change.read(signed.body), {
    onFailure: () => ({ "kalfa.identity.key": signed.key }),
    onSuccess: (change) => ({
      "kalfa.identity.change": change._tag,
      "kalfa.identity.project": change.project,
      ...inviteOf(change),
      ...seenOf(change),
      ...replacesOf(change),
      ...agentOf(change),
      ...accountOf(change),
      "kalfa.identity.key": signed.key,
    }),
  });

/**
 * The service an app reads a project from and submits signed changes to.
 *
 * @category services
 */
export class Membership extends Context.Service<
  Membership,
  {
    /** The project now, or none before a `created` lands. */
    readonly view: Effect.Effect<Option.Option<Project>, IdentityUnavailable>;
    /** The project now, if any, then the new project each time a change lands, none skipped. */
    readonly changes: Stream.Stream<Project, IdentityUnavailable>;
    /**
     * Applies a signed change and keeps it, with the sender the gateway stamped on the input that carried it when one is given: its revision, or why it is
     * refused. A gateway hands over the sender sign-in gave the connection; a caller with no connection gives none.
     */
    readonly submit: (
      signed: Signed,
      sentBy?: Sender,
    ) => Effect.Effect<Revision, ChangeRefused | IdentityUnavailable>;
  }
>()("@kalfa/identity/Membership") {
  /** A service over the membership log in context, holding nothing yet. */
  static readonly make: Effect.Effect<Membership["Service"], never, MembershipLog> = Effect.gen(
    function* () {
      const log = yield* MembershipLog;
      const permit = yield* Semaphore.make(1);
      const ref = yield* SubscriptionRef.make(Held.empty);

      // Reads every change kept after the held revision and takes each in turn, one `set` per change, so a subscriber sees every revision.
      const catchUp = Effect.gen(function* () {
        let held = yield* SubscriptionRef.get(ref);
        const read = yield* log.read(held.revision);

        for (const kept of read) {
          const next = held.take(kept);

          if (Result.isFailure(next)) {
            return yield* IdentityUnavailable.badRow(next.failure);
          }

          held = next.success;
          yield* SubscriptionRef.set(ref, held);
        }

        return held;
      });

      const submit = Effect.fn("identity.submit")(function* (signed: Signed, sentBy?: Sender) {
        yield* Effect.annotateCurrentSpan(changeAttributes(signed));

        for (let tries = 0; tries < TRIES; tries++) {
          const held = yield* catchUp;
          const first = held.find(signed);

          if (Option.isSome(first)) {
            yield* Effect.annotateCurrentSpan({
              "kalfa.identity.answer": "resent",
              "kalfa.identity.revision": first.value,
            });

            return first.value;
          }

          if (Change.historical(signed.body))
            return yield* new ChangeRefused({ reason: "NotAChange" });
          // The one clock read of this try: the change is decided at this time, and the log keeps it.
          const keptAt = yield* Clock.currentTimeMillis;
          const kept = new Kept(
            sentBy === undefined ? { signed, keptAt } : { signed, keptAt, sentBy },
          );
          const next = held.take(kept);

          if (Result.isFailure(next)) {
            yield* Effect.annotateCurrentSpan({
              "kalfa.identity.answer": "refused",
              "kalfa.identity.reason": next.failure.reason,
            });

            return yield* next.failure;
          }

          // A log with admissions may refuse the change: that is final for this try, and nothing was kept.
          const appended = yield* log.append(kept, held.revision).pipe(
            Effect.asSome,
            Effect.catchTag("RevisionConflict", () => Effect.succeedNone),
            Effect.tapErrorTag("ChangeRefused", (refused) =>
              Effect.annotateCurrentSpan({
                "kalfa.identity.answer": "refused",
                "kalfa.identity.reason": refused.reason,
              }),
            ),
          );

          if (Option.isSome(appended)) {
            const expected = next.success.revision;

            if (appended.value !== expected) {
              return yield* Effect.die(
                new Error(
                  `the membership log kept a change at revision ${appended.value}, not ${expected}`,
                ),
              );
            }

            yield* SubscriptionRef.set(ref, next.success);
            yield* Effect.annotateCurrentSpan({
              "kalfa.identity.answer": "kept",
              "kalfa.identity.revision": expected,
              "kalfa.identity.keptAt": kept.keptAt,
            });

            return expected;
          }
        }

        return yield* Effect.die(
          new Error(`the membership log moved ${TRIES} times in a row under one submit`),
        );
      }, permit.withPermit);

      const view = catchUp.pipe(
        Effect.tap((held) => Effect.annotateCurrentSpan(projectAttributes(held))),
        Effect.withSpan("identity.view"),
        permit.withPermit,
        Effect.map((held) => held.project),
      );

      // One catch-up of a subscriber's loop, with its own span: a span is written only when it ends, so a stream held open for days writes one per wake.
      const streamCatchUp = catchUp.pipe(
        Effect.tap((held) => Effect.annotateCurrentSpan(projectAttributes(held))),
        Effect.withSpan("identity.changes"),
        permit.withPermit,
        Effect.result,
      );

      // Each subscriber runs one loop in its own fiber: catch up, hand over every value the subscription holds, then wait for the log to grow past the last
      // one. Every new value is a change kept, so the log has grown whenever one is published, and the wait alone wakes the loop. A failure ends the stream
      // only after the good projects before it: the subscription is made the moment the stream starts, and nothing runs beside the loop to drop them.
      const changes = PubSub.subscribe(ref.pubsub).pipe(
        Effect.map((subscription) => {
          let last: Option.Option<Revision> = Option.none();

          const step = Effect.gen(function* () {
            const waited = Option.isSome(last)
              ? Result.getFailure(yield* Effect.result(log.wait(last.value)))
              : Option.none();
            const failure = Option.isSome(waited)
              ? waited
              : Result.getFailure(yield* streamCatchUp);
            const queued = yield* PubSub.takeUpTo(subscription, Number.POSITIVE_INFINITY);
            const newest = queued.at(-1);

            if (newest !== undefined) {
              last = Option.some(newest.revision);
            }

            return {
              projects: queued.flatMap((held) => Option.toArray(held.project)),
              failure,
            };
          });

          return Stream.fromEffectRepeat(step).pipe(
            Stream.flatMap(({ projects, failure }) =>
              Stream.fromIterable(projects).pipe(
                Stream.concat(
                  Option.match(failure, { onNone: () => Stream.empty, onSome: Stream.fail }),
                ),
              ),
            ),
          );
        }),
        Stream.unwrap,
      );

      return Membership.of({ view, changes, submit });
    },
  );

  /** The service over the membership log the layer is given. */
  static readonly layer: Layer.Layer<Membership, never, MembershipLog> = Layer.effect(
    Membership,
    Membership.make,
  );
}
