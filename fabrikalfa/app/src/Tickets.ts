/** The project's own tickets. Who a request comes from is read from its saved row, never from the program that asks. */
import { file, FileTicket } from "@kalfa/fabrika/tickets/file_ticket";
import { read, ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
import { child, EntryId, EntryName, Ledger } from "@kalfa/ledger";
import { SendDoor, SendFailed } from "@kalfa/os";
import type { ProjectHosts, ProjectPlace, ProjectRefused } from "@kalfa/os/command";
import type { ProjectHost } from "@kalfa/os/node";
import type { ProgramVersion } from "@kalfa/os/version";
import { Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Redacted, Schema } from "effect";

import { strict, TicketFailure } from "./TicketHistory.ts";
import { TicketAdmission, type tracker } from "./Tracker.ts";

type Place = Pick<ProjectPlace, "project" | "computer">;
type Reason = TicketFailure["reason"];

const failure = (reason: Reason, cause?: unknown) =>
  new TicketFailure({ reason, cause: Redacted.make(cause) });
const failed = (reason: Reason) => ({ _tag: "failed", reason }) as const;
/** A refused sender stays refused and a wrong message stays wrong. After anything else the same request may work later. */
const reasonOf = (cause: unknown): Reason => {
  if (!Schema.is(SendFailed)(cause) || cause.reason === "unavailable") return "unavailable";
  return cause.reason === "invalid" ? "invalid" : "denied";
};

/** Reads the asking step's request back from the project's record, and has the project check the people behind it. */
const origins = ({ project, computer }: Place, { ledger, bind }: ProjectHost) =>
  Effect.fnUntraced(
    function* (
      operation: "file_ticket" | "read_ticket",
      writer: ProgramVersion,
      id: typeof Program.DeliveryId.Type,
    ) {
      const asking = yield* ProcessLedger.currentDelivery;
      if (!asking) return yield* failure("denied");
      const row = yield* ledger.transaction((tx) =>
        tx.get(InboxLedger.streamOf(asking.name), EntryId.make(id)),
      );
      const { body, arrivedAt } = yield* Effect.fromOption(row).pipe(
        Effect.mapError((cause) => failure("denied", cause)),
      );
      const { send, to, message } = yield* Schema.decodeUnknownEffect(
        ProcessLedger.Addressed,
        strict,
      )(body).pipe(Effect.mapError((cause) => failure("invalid", cause)));
      const { recipient, senders } = yield* bind(
        "/packs/fabrika/tickets/" + operation,
        writer,
        id,
        message,
      );
      const request = { issuer: send.issuer, local: EntryId.make(send.local) };
      const scope = {
        project,
        computer,
        room: to.room,
        recipient,
        writer,
        sentAt: arrivedAt,
        request,
      };
      return {
        bound: { ...scope, senders },
        delivery: {
          id: Program.DeliveryId.make(child(EntryName.make(request.issuer), request.local)),
          metadata: { identity: { _tag: "stamped", senders }, tickets: { ...scope, operation } },
        },
        live: Context.make(Ledger, ledger).pipe(
          Context.add(SendDoor, SendDoor.bound(project, computer, senders)),
        ),
      };
    },
    Effect.mapError((cause) =>
      Schema.is(TicketFailure)(cause) ? cause : failure(reasonOf(cause), cause),
    ),
  );

/** A crash here says nothing about the request, so the job asks again. */
const answered = <A>(asked: Effect.Effect<A, TicketFailure>) =>
  asked.pipe(
    Effect.catchTag("TicketFailure", ({ reason }) => Effect.succeed(failed(reason))),
    Effect.catchDefect(() => Effect.succeed(failed("unavailable"))),
  );

interface TicketHosts extends ProjectHosts<Place> {
  /** It buys no turn, so it asks for less than the list gives. */
  readonly install: (place: Place, host: ProjectHost) => ReturnType<ProjectHosts<Place>["install"]>;
}
/** Files and reads the project's own tickets, and keeps every other writer out of their record. */
export const ticketHosts = (
  /** The version of one program of the Fabrika pack, by its path there. */
  versionOf: (path: string) => Effect.Effect<ProgramVersion, ProjectRefused>,
  /** The one that writes this project's tickets. Whoever else reads them for the project reads this one. */
  tickets: ReturnType<typeof tracker>,
): TicketHosts => {
  return {
    admissions: [{ tag: TicketAdmission, admission: tickets.admission }],
    install: Effect.fnUntraced(function* (place, host) {
      const filer = yield* versionOf("tickets/file_ticket");
      const reader = yield* versionOf("tickets/read_ticket");
      const origin = origins(place, host);
      const filing = FileTicket.of({
        contract: file,
        call: ({ args, id }) =>
          Effect.gen(function* () {
            const { bound, delivery, live } = yield* origin("file_ticket", filer, id);
            const { filing } = yield* tickets
              .bind({ ...bound, _tag: "file_ticket", args })
              .pipe(Effect.provideContext(live));
            return yield* filing.call({ args, ...delivery });
          }).pipe(answered),
      });
      const reading = ReadTicket.of({
        contract: read,
        call: ({ args, id }) =>
          Effect.gen(function* () {
            const { bound, delivery, live } = yield* origin("read_ticket", reader, id);
            const { reading } = yield* tickets
              .bind({ ...bound, _tag: "read_ticket", args })
              .pipe(Effect.provideContext(live));
            return yield* reading.call({ args, ...delivery });
          }).pipe(answered),
      });
      return Context.make(FileTicket, filing).pipe(Context.add(ReadTicket, reading));
    }),
  };
};
