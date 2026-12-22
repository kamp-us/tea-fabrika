/** Ties a paid turn to the reserved ticket work it is for, and answers the computer that runs it. */
import type { brief } from "@kalfa/fabrika/tickets/read_ticket";
import { Positive } from "@kalfa/fabrika/tickets/read_ticket";
import type { Sender } from "@kalfa/identity";
import type { TurnHosts, TurnRefused } from "@kalfa/os";
import type { PayingHost } from "@kalfa/os/node";
import { Effect, Option, Result, Schema } from "effect";

import { sameBrief } from "./Plans.ts";
import { history } from "./TicketHistory.ts";
import type { tracker } from "./Tracker.ts";

const Work = Schema.fromJsonString(
  Schema.Struct({ ticket: Positive, kind: Schema.NonEmptyString }),
);
const About = Schema.fromJsonString(Schema.Struct({ ticket: Positive, revision: Positive }));
const encodeAbout = Schema.encodeSync(About);

/** What a step asks to be paid for: the reservation its job holds, and the brief it accepted. */
export const turnFor = (
  { ticket, revision }: Pick<typeof brief.Type, "ticket" | "revision">,
  reserved: { readonly work: string; readonly version: number },
) => ({
  work: Schema.encodeSync(Work)({ ticket, kind: reserved.work }),
  reservation: reserved.version,
  about: encodeAbout({ ticket, revision }),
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
        about: today ? encodeAbout({ ticket, revision: today.revision }) : "no ticket",
        // An assignment or evidence makes a new revision too. Only new wording makes the turn's work old.
        same: accepted.ticket === ticket && !!today && !!before && sameBrief(before, today),
      };
    }),
});

/** The project's side of one paying computer's worker. `failed` turns a refusal into that worker's own "ask again". */
export const agentTurns = <E>(
  turns: ReturnType<PayingHost["turns"]>,
  owner: Sender,
  failed: (cause: TurnRefused) => E,
) => ({
  admit: (ask: unknown) => Effect.mapError(turns.admit(owner, ask), failed),
  changed: turns.changed,
  record: (report: unknown) => Effect.mapError(turns.record(owner, report), failed),
});
