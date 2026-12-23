/** The project's own tickets. Who a request comes from is read from its saved row, never from the program that asks. */
import { assign, AssignTicket } from "@kalfa/fabrika/tickets/assign_ticket";
import { file, FileTicket } from "@kalfa/fabrika/tickets/file_ticket";
import { read, ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
import { record, RecordEvidence } from "@kalfa/fabrika/tickets/record_evidence";
import { verify, VerifyLanding } from "@kalfa/fabrika/tickets/verify_landing";
import { check, CheckPlan } from "@kalfa/fabrika/work/check_plan";
import { reserve, Reserve } from "@kalfa/fabrika/work/reserve";
import { child, EntryId, EntryName, Ledger } from "@kalfa/ledger";
import { SendDoor, SendFailed } from "@kalfa/os";
import type { ProjectHosts, ProjectPlace, ProjectRefused } from "@kalfa/os/command";
import type { PayingHost, ProjectHost } from "@kalfa/os/node";
import type { ProgramVersion } from "@kalfa/os/version";
import { Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Redacted, Result, Schema } from "effect";

import { mergesOf } from "./Merges.ts";
import { PlanSource } from "./Plans.ts";
import { type Brief, strict, TicketFailure } from "./TicketHistory.ts";
import { TicketAdmission, type tracker } from "./Tracker.ts";

type Place = Pick<ProjectPlace, "project" | "computer" | "repository">;
type Host = ProjectHost & Pick<PayingHost, "jobOf">;
type Reason = TicketFailure["reason"];
/** What a step asks its host with, as the message it was sent. */
interface Message {
  readonly _tag: string;
  readonly data: unknown;
}

/** This kalfa has no `plan_work`, so it cannot say what a plan was made from. `planSource` replaces this when `plan_work` is installed (4441). */
const noPlanner = PlanSource.of(() => Result.succeed({ _tag: "absent" }));
/** So a saved plan has nothing to be held against, and the answer says what is missing. It goes with `noPlanner`. */
const withoutPlanner = (answer: typeof check.answer.Type): typeof check.answer.Type =>
  answer._tag === "wait" && answer.reason === "unverified"
    ? { ...answer, reason: "no_planner" }
    : answer;

const failure = (reason: Reason, cause?: unknown) =>
  new TicketFailure({ reason, cause: Redacted.make(cause) });
const failed = (reason: Reason) => ({ _tag: "failed", reason }) as const;
/** A refused sender stays refused and a wrong message stays wrong. After anything else the same request may work later. */
const reasonOf = (cause: unknown): Reason => {
  if (!Schema.is(SendFailed)(cause) || cause.reason === "unavailable") return "unavailable";
  return cause.reason === "invalid" ? "invalid" : "denied";
};
/** The same for a program that hears `unavailable` as an answer of its own. */
const unless =
  <A>(refused: A) =>
  (reason: Reason) =>
    reason === "unavailable" ? ({ _tag: "unavailable" } as const) : refused;

/** Reads the asking step's request back from the project's record, and has the project check the people behind it. */
const origins = ({ project, computer }: Place, { ledger, bind, jobOf }: Host) =>
  Effect.fnUntraced(
    function* (
      path: string,
      writer: ProgramVersion,
      id: typeof Program.DeliveryId.Type,
      /** The project compares it with the saved message, so no step asks with another ticket, commit or evidence than it was sent. */
      asked?: Message,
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
      const saved = [
        "/packs/fabrika/" + path,
        writer,
        id,
        asked ? yield* Schema.decodeUnknownEffect(Schema.Json)(asked) : message,
      ] as const;
      const { recipient, senders } = yield* bind(...saved);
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
      const operation = path.slice(path.lastIndexOf("/") + 1);
      return {
        bound: { ...scope, senders },
        /** The script this request works for, as it saw the ticket. */
        job: ({ ticket, revision }: Brief) =>
          jobOf([...saved]).pipe(
            Effect.map((job) => ({ id: job, step: asking.name, project, ticket, revision })),
            Effect.mapError((cause) => failure(reasonOf(cause), cause)),
          ),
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

interface TicketHosts extends ProjectHosts<Place> {
  /** It buys no turn, so it asks for less than the list gives. */
  readonly install: (place: Place, host: Host) => ReturnType<ProjectHosts<Place>["install"]>;
}
/** Files, reads, assigns and reserves the project's own tickets, checks their plans, takes a merge as evidence, and keeps every other writer out of their record. */
export const ticketHosts = (
  /** The version of one program of the Fabrika pack, by its path there. */
  versionOf: (path: string) => Effect.Effect<ProgramVersion, ProjectRefused>,
  /** The one that writes this project's tickets. Whoever else reads them for the project reads this one. */
  tickets: ReturnType<typeof tracker>,
): TicketHosts => {
  return {
    admissions: [{ tag: TicketAdmission, admission: tickets.admission }],
    install: Effect.fnUntraced(function* (place, host) {
      /** One program's requests, each answered for the people behind it. A crash says nothing about the request, so the job asks again. */
      const answering = Effect.fnUntraced(function* <B>(path: string, no: (reason: Reason) => B) {
        // First of all, so a kalfa without the program says so before it reads anything.
        const writer = yield* versionOf(path);
        const origin = origins(place, host);
        return <A>(
          id: typeof Program.DeliveryId.Type,
          use: (
            asker: Effect.Success<ReturnType<typeof origin>>,
          ) => Effect.Effect<A, TicketFailure, Ledger | SendDoor>,
          asked?: Message,
        ) =>
          origin(path, writer, id, asked).pipe(
            Effect.flatMap((asker) => Effect.provideContext(use(asker), asker.live)),
            Effect.catchTag("TicketFailure", ({ reason }) => Effect.succeed(no(reason))),
            Effect.catchDefect(() => Effect.succeed(no("unavailable"))),
          );
      });
      const files = yield* answering("tickets/file_ticket", failed);
      const filing = FileTicket.of({
        contract: file,
        call: ({ args, id }) =>
          files(id, ({ bound, delivery }) =>
            tickets
              .bind({ ...bound, _tag: "file_ticket", args })
              .pipe(Effect.flatMap(({ filing }) => filing.call({ args, ...delivery }))),
          ),
      });
      const reads = yield* answering("tickets/read_ticket", failed);
      const reading = ReadTicket.of({
        contract: read,
        call: ({ args, id }) =>
          reads(id, ({ bound, delivery }) =>
            tickets
              .bind({ ...bound, _tag: "read_ticket", args })
              .pipe(Effect.flatMap(({ reading }) => reading.call({ args, ...delivery }))),
          ),
      });
      const assigns = yield* answering("tickets/assign_ticket", unless(failed("denied")));
      const assigning = AssignTicket.of({
        contract: assign,
        call: ({ change, id }) => {
          const { _tag, ...data } = change;
          return assigns(
            id,
            Effect.fnUntraced(function* ({ bound, delivery, job }) {
              const { assigning } = yield* tickets.bind({
                ...bound,
                _tag: "assign_ticket",
                change,
                ...(change._tag === "if_empty" && { job: yield* job(change.brief) }),
              });
              return yield* assigning.call({ change, ...delivery });
            }),
            { _tag, data },
          );
        },
      });
      const takes = yield* answering(
        "work/reserve",
        unless({ _tag: "failed", why: "Request refused" } as const),
      );
      const reserving = Reserve.of({
        contract: reserve,
        call: ({ args, brief, id }) =>
          takes(
            id,
            Effect.fnUntraced(function* ({ bound, delivery, job }) {
              const { reserving } = yield* tickets.bind({
                ...bound,
                _tag: "reserve",
                args,
                brief,
                job: yield* job(brief),
              });
              return yield* reserving.call({ args, brief, ...delivery });
            }),
            { _tag: "take", data: { brief } },
          ),
      });
      const checks = yield* answering(
        "work/check_plan",
        unless({ _tag: "wait", reason: "denied" } as const),
      );
      const checking = CheckPlan.of({
        contract: check,
        call: ({ brief, id }) =>
          checks(
            id,
            ({ bound, delivery }) =>
              tickets.bindPlan({ ...bound, _tag: "check_plan", brief }).pipe(
                Effect.provideService(PlanSource, noPlanner),
                Effect.flatMap((bound) => bound.call({ brief, ...delivery })),
                Effect.map(withoutPlanner),
              ),
            { _tag: "check", data: { brief } },
          ),
      });
      const merges = mergesOf(place.repository);
      const verifies = yield* answering(
        "tickets/verify_landing",
        unless({ _tag: "rejected", why: "No local ticket" } as const),
      );
      const verifying = VerifyLanding.of({
        contract: verify,
        call: ({ args, commit, id }) =>
          verifies(
            id,
            ({ bound, delivery }) =>
              tickets.bindLanding({ ...bound, _tag: "verify_landing", args, commit }).pipe(
                Effect.provideContext(merges),
                Effect.flatMap((bound) => bound.call({ args, commit, ...delivery })),
              ),
            { _tag: "verify", data: { commit } },
          ),
      });
      const records = yield* answering("tickets/record_evidence", failed);
      const recording = RecordEvidence.of({
        contract: record,
        call: ({ args, evidence, id }) =>
          records(
            id,
            ({ bound, delivery }) =>
              tickets.bindEvidence({ ...bound, _tag: "record_evidence", args, evidence }).pipe(
                Effect.provideContext(merges),
                Effect.flatMap((bound) => bound.call({ args, evidence, ...delivery })),
              ),
            { _tag: "record", data: { evidence } },
          ),
      });
      return Context.make(FileTicket, filing).pipe(
        Context.add(ReadTicket, reading),
        Context.add(AssignTicket, assigning),
        Context.add(Reserve, reserving),
        Context.add(CheckPlan, checking),
        Context.add(VerifyLanding, verifying),
        Context.add(RecordEvidence, recording),
      );
    }),
  };
};
