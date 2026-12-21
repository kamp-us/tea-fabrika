import {
  EntryId,
  Failure,
  type RemoteLedger,
  type Revision,
  RevisionConflict,
} from "@kalfa/ledger";
import { Effect, Option, Result, Schema } from "effect";

import { ProgramUnavailable } from "../JournalLedger.ts";
import { fateOf, Registration, type Started, type Registrations } from "./facts.ts";
import { appendFact, processesOf, readFacts, unavailable } from "./ledgerFacts.ts";
import type { StartAnswer } from "./schemas.ts";

const encode = Schema.encodeSync(Schema.toCodecJson(Registration));

/** One id per decision, including a losing request. The id stays the same on a resend. */
const write = (ledger: RemoteLedger["Service"], row: Registration, head?: Revision) =>
  ledger.append(
    processesOf(row.process),
    EntryId.make(row._tag + ":" + row.id),
    { type: row._tag, body: encode(row) },
    head === undefined ? {} : { expectedRevision: head },
  );

/** A lost reply is success only if the same decision is already durable. */
const confirm = (ledger: RemoteLedger["Service"], row: Registration) =>
  unavailable(write(ledger, row)).pipe(
    Effect.catchTag("ProgramUnavailable", (error) =>
      Effect.gen(function* () {
        const { entries } = yield* readFacts(ledger, row.process);
        if (
          !entries.some((entry) => entry.type === row._tag && entry.id === row._tag + ":" + row.id)
        )
          return yield* error;
      }),
    ),
  );

export const registrations = (
  ledger: RemoteLedger["Service"],
  conflicts: number,
): Registrations => ({
  claim: Effect.fnUntraced(function* (name, request, prepare) {
    for (let seen = 1; ; seen++) {
      const { facts, answers, holder, head } = yield* readFacts(ledger, name);
      const first = answers.get(request);
      if (first !== undefined) return first;
      const start = yield* prepare;
      if (holder?.request === request) {
        if (start._tag === "starting" && holder.id === start.id) return holder;
        return { _tag: "already_present", id: holder.id } as const;
      }
      const fate = fateOf(facts);
      const answer: StartAnswer | undefined =
        start._tag === "answered"
          ? start.answer
          : fate._tag === "live"
            ? {
                _tag: "already_started",
                pid: fate.pid,
                ...(fate.id === undefined ? {} : { id: fate.id }),
              }
            : holder !== undefined || fate._tag !== "gone"
              ? { _tag: "already_present", ...(holder === undefined ? {} : { id: holder.id }) }
              : undefined;
      const row =
        answer === undefined
          ? start
          : {
              _tag: "answered" as const,
              process: start.process,
              id: start.id,
              request: start.request,
              answer,
            };
      const result = yield* Effect.result(write(ledger, row, head));
      if (Result.isSuccess(result))
        return start._tag === "answered" ? start.answer : (answer ?? start);
      const error = result.failure;
      if (Schema.is(RevisionConflict)(error)) {
        if (seen >= conflicts) return yield* new ProgramUnavailable({ reason: error });
        continue;
      }
      if (Schema.is(Failure)(error)) {
        const check = yield* readFacts(ledger, start.process);
        const saved = check.answers.get(start.request);
        if (saved !== undefined) return saved;
        if (check.holder?.id === start.id && check.holder.request === start.request)
          return check.holder;
      }
      return yield* unavailable(Effect.fail(error));
    }
  }),
  close: ({ process, id }) => confirm(ledger, { _tag: "closing", process, id }).pipe(Effect.asVoid),
  finish: Effect.fnUntraced(function* (start, failed) {
    const { process, id, request } = start;
    if (failed !== undefined)
      yield* confirm(ledger, { _tag: "answered", process, id, request, answer: failed });
    yield* confirm(ledger, { _tag: "released", process, id });
  }),
});

/** A failed response can follow a committed ready life. Recover its exact position without sending it twice. */
export const publishReady = (ledger: RemoteLedger["Service"], fact: Started) =>
  appendFact(ledger, fact.process, fact).pipe(
    Effect.map((placement) => Option.some<number>(placement.position)),
    Effect.catchTag("ProgramUnavailable", (error) =>
      Effect.gen(function* () {
        const read = yield* readFacts(ledger, fact.process);
        const found = read.entries.find(
          (e) => e.type === "started" && e.id === "started:" + fact.pid,
        );
        if (found === undefined) return yield* error;
        return Option.some<number>(found.position);
      }),
    ),
    Effect.orDie,
  );
