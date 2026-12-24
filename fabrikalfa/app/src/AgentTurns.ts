/** Ties a paid turn to the reserved ticket work it is for, and answers the computer that runs it. */
import type { brief } from "@kalfa/fabrika/tickets/read_ticket";
import { Positive } from "@kalfa/fabrika/tickets/read_ticket";
import { CommitId } from "@kalfa/git/CommitId";
import type { TurnHosts, TurnRefused } from "@kalfa/os";
import type { ListedHost } from "@kalfa/os/command";
import { Effect, Equal, Option, Result, Schema } from "effect";

import { buildersOf } from "./Edits.ts";
import { sameBrief } from "./Plans.ts";
import { Version } from "./RoleBriefs.ts";
import { history } from "./TicketHistory.ts";
import type { tracker } from "./Tracker.ts";

const Work = Schema.fromJsonString(
  Schema.Struct({ ticket: Positive, kind: Schema.NonEmptyString }),
);
const About = Schema.fromJsonString(
  Schema.Struct({
    ticket: Positive,
    revision: Positive,
    roleBrief: Version,
    /** What a review judges. A turn that judges nothing names none, and is saved as it was before a turn could name one. */
    commit: Schema.optionalKey(CommitId),
  }),
);
const encodeAbout = Schema.encodeSync(About);

/**
 * What a step asks to be paid for: the reservation its job holds, the brief it accepted, the role brief its agent works by, and for a review
 * the commit it judges.
 */
export const turnFor = (
  {
    ticket,
    revision,
    commit,
  }: Pick<typeof brief.Type, "ticket" | "revision"> & { readonly commit?: CommitId },
  reserved: { readonly work: string; readonly version: number },
  roleBrief: Version,
) => ({
  work: Schema.encodeSync(Work)({ ticket, kind: reserved.work }),
  reservation: reserved.version,
  about: encodeAbout({ ticket, revision, roleBrief, ...(commit && { commit }) }),
});

/** Whether a verdict on this ticket could still count: it is judged by the plan as it was, and by an agent that nobody asked to build it. */
const isStillReview = (
  tx: Parameters<TurnHosts["current"]>[0],
  { project, agent }: Parameters<TurnHosts["current"]>[1],
  before: typeof brief.Type,
  today: typeof brief.Type,
) =>
  Result.map(
    buildersOf(tx, project),
    (builders) =>
      Equal.equals(before.plan, today.plan) &&
      !builders.some((one) => one.ticket === today.ticket && one.agent === agent.id),
  );

/** The facts only the tickets hold. `budget` is the project's `turns.budget`, the same for every room. */
export const turnHosts = (
  { current }: Pick<ReturnType<typeof tracker>, "current">,
  budget: number,
): TurnHosts => ({
  budget: () => Result.succeed(budget),
  current: (tx, asked) =>
    Result.gen(function* () {
      const { ticket, kind } = yield* Schema.decodeUnknownResult(Work)(asked.work);
      const accepted = yield* Schema.decodeUnknownResult(About)(asked.about);
      const slot = yield* current(tx, { project: asked.project, ticket, work: kind });
      const { tickets, revisions } = yield* history(tx, asked);
      const today = tickets.get(ticket)?.brief;
      const before = revisions.get(ticket)?.get(accepted.revision);
      const { commit } = accepted;
      // An assignment or evidence makes a new revision too. Only new wording makes the turn's work old.
      const isSame = accepted.ticket === ticket && !!today && !!before && sameBrief(before, today);
      return {
        reservation: Option.getOrNull(
          Option.map(slot, ({ holder, version }) => ({ holder, version })),
        ),
        // The role brief is the one that this turn was asked with: its job keeps it, whatever is built since.
        about: today
          ? encodeAbout({
              ticket,
              revision: today.revision,
              roleBrief: accepted.roleBrief,
              ...(commit && { commit }),
            })
          : "no ticket",
        same: isSame && (!commit || (yield* isStillReview(tx, asked, before, today))),
      };
    }),
});

/**
 * The project's side of the worker for the agents summoned on its own computer. It answers once the whole project is open, and never says
 * no because it is not. `failed` turns a refusal into that worker's own "ask again".
 */
export const agentTurns = <E>(
  {
    opened,
    turns: { own },
  }: Pick<ListedHost, "opened"> & {
    readonly turns: {
      readonly own: Pick<ListedHost["turns"]["own"], "admit" | "changed" | "record">;
    };
  },
  failed: (cause: TurnRefused) => E,
) => ({
  admit: (ask: unknown) => Effect.andThen(opened, Effect.mapError(own.admit(ask), failed)),
  changed: (after: Parameters<typeof own.changed>[0]) => Effect.andThen(opened, own.changed(after)),
  record: (report: unknown) => Effect.andThen(opened, Effect.mapError(own.record(report), failed)),
});
