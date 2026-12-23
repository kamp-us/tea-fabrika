/** Ties a paid turn to the reserved ticket work it is for, and answers the computer that runs it. */
import type { brief } from "@kalfa/fabrika/tickets/read_ticket";
import { Positive } from "@kalfa/fabrika/tickets/read_ticket";
import type { TurnHosts, TurnRefused } from "@kalfa/os";
import type { ListedHost } from "@kalfa/os/command";
import { Effect, Option, Result, Schema } from "effect";

import { sameBrief } from "./Plans.ts";
import { Version } from "./RoleBriefs.ts";
import { history } from "./TicketHistory.ts";
import type { tracker } from "./Tracker.ts";

const Work = Schema.fromJsonString(
  Schema.Struct({ ticket: Positive, kind: Schema.NonEmptyString }),
);
const About = Schema.fromJsonString(
  Schema.Struct({ ticket: Positive, revision: Positive, roleBrief: Version }),
);
const encodeAbout = Schema.encodeSync(About);

/** What a step asks to be paid for: the reservation its job holds, the brief it accepted, and the role brief its agent works by. */
export const turnFor = (
  { ticket, revision }: Pick<typeof brief.Type, "ticket" | "revision">,
  reserved: { readonly work: string; readonly version: number },
  roleBrief: Version,
) => ({
  work: Schema.encodeSync(Work)({ ticket, kind: reserved.work }),
  reservation: reserved.version,
  about: encodeAbout({ ticket, revision, roleBrief }),
});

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
      return {
        reservation: Option.getOrNull(
          Option.map(slot, ({ holder, version }) => ({ holder, version })),
        ),
        // The role brief is the one that this turn was asked with: its job keeps it, whatever is built since.
        about: today
          ? encodeAbout({ ticket, revision: today.revision, roleBrief: accepted.roleBrief })
          : "no ticket",
        // An assignment or evidence makes a new revision too. Only new wording makes the turn's work old.
        same: accepted.ticket === ticket && !!today && !!before && sameBrief(before, today),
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
