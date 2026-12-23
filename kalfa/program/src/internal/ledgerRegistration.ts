import {
  EntryId,
  type NewEntry,
  type Placed,
  type Refusal,
  Failure,
  type RemoteLedger,
  type Revision,
  RevisionConflict,
} from "@kalfa/ledger";
import { Effect, Option, Result, Schema } from "effect";

import { ProgramUnavailable } from "../JournalLedger.ts";
import type { Metadata } from "../Step.ts";
import { fateOf, Registration, type Started, type Registrations } from "./facts.ts";
import { Guard, type GuardFor, type Waiting } from "./guard.ts";
import { appendFact, processesOf, readFacts, unavailable } from "./ledgerFacts.ts";
import type { StartAnswer } from "./schemas.ts";
import { SelfKey } from "./self.ts";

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

export interface InstallationGuard {
  /** Only the installed runner can consume a committed final operation. */
  readonly consume?: (
    finish: (
      start: import("./facts.ts").Starting,
      operation: string,
      action: "stop" | "kill",
      /** What the last message says of itself: a `signal`, and the saved `operation` it answers. */
      source?: Metadata,
    ) => Effect.Effect<void, ProgramUnavailable>,
  ) => Effect.Effect<never>;
  readonly endedBy?: (
    operation: string,
    start: import("./facts.ts").Starting,
  ) => "stop" | "kill" | undefined;
  /** Called once each time a job becomes held: out of restarts, here or before this open. It may wait for what allows
   * one more life, save that as an approval, and then ask for the life. False: there was none to give. */
  readonly exhausted?: (
    start: import("./facts.ts").Starting,
    revive: Effect.Effect<boolean, ProgramUnavailable>,
  ) => Effect.Effect<void>;
  readonly forJob: GuardFor;
  readonly claim: (
    owner: Guard["owner"],
    stream: string,
    key: EntryId,
    entry: NewEntry,
    revision: Revision,
    metadata?: Metadata,
  ) => Effect.Effect<Placed | Waiting | "denied", Refusal | Failure>;
}

export const registrations = (
  ledger: RemoteLedger["Service"],
  conflicts: number,
  claim?: InstallationGuard["claim"],
): Registrations => ({
  claim: Effect.fnUntraced(function* (name, request, prepare, retryOnPending) {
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
      if (retryOnPending && answer?._tag === "already_present") return answer;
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
      const guard = yield* Guard;
      const source = Option.getOrUndefined(yield* Effect.serviceOption(SelfKey))?.source;
      const result = yield* Effect.result(
        claim && guard && row._tag === "starting"
          ? claim(
              guard.owner,
              processesOf(row.process),
              EntryId.make("starting:" + row.id),
              { type: row._tag, body: encode(row) },
              head,
              source,
            )
          : write(ledger, row, head),
      );
      if (Result.isSuccess(result)) {
        if (result.success === "denied")
          return { _tag: "not_started", reason: { _tag: "error", class: "denied" } } as const;
        if ("_tag" in result.success && result.success._tag === "waiting") return result.success;
      }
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
  released: Effect.fnUntraced(function* (name, id, request, place) {
    const { released, answers } = yield* readFacts(ledger, name, processesOf(name), id);
    const answer = answers.get(request);
    return (
      released?.request === request &&
      released.place === place &&
      answer?._tag === "started" &&
      answer.id === id
    );
  }),
  life: ({ process, id }) =>
    Effect.map(readFacts(ledger, process), ({ life }) =>
      life.holder?.id === id ? life : undefined,
    ),
  close: ({ process, id }) => confirm(ledger, { _tag: "closing", process, id }).pipe(Effect.asVoid),
  finish: Effect.fnUntraced(function* (start, failed) {
    const { process, id, request } = start;
    let outcome = failed;
    if (failed !== undefined) {
      // The ready append or an earlier attempt to save the refusal may already have committed.
      // Never infer a refusal from an interrupted local wait.
      const { answers, holder } = yield* readFacts(ledger, process);
      const saved = answers.get(request);
      if (saved !== undefined) {
        if (holder?.id !== id) return saved;
        outcome = saved;
      } else {
        if (holder?.id !== id) return yield* Effect.die(new Error("missing start registration"));
        yield* confirm(ledger, { _tag: "answered", process, id, request, answer: failed });
      }
    }
    yield* confirm(ledger, { _tag: "released", process, id });
    return outcome;
  }),
});

/** A failed response can follow a committed ready life. Recover its exact position without sending it twice. */
export const publishReady = (ledger: RemoteLedger["Service"], fact: Started) =>
  appendFact(ledger, fact.process, fact).pipe(
    Effect.map((placement) => Option.some<number>(placement.position)),
    Effect.catchTag("ProgramUnavailable", (error) =>
      Effect.gen(function* () {
        // A brief read outage need not end a ready life. Retry only the read, never the append.
        const read = yield* readFacts(ledger, fact.process).pipe(
          Effect.retry({ times: 1, while: (failure) => failure.reason._tag !== "BadRow" }),
        );
        const found = read.entries.find(
          (e) => e.type === "started" && e.id === "started:" + fact.pid,
        );
        // A confirmed miss is a defect the supervisor can restart on. An unreadable result
        // leaves the original pid in doubt and must be settled before any other life begins.
        if (found === undefined) return yield* Effect.die(error);
        return Option.some<number>(found.position);
      }),
    ),
  );
