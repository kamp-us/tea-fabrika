import {
  BadRow,
  child,
  type EmptyTypes,
  EntryId,
  EntryName,
  Failure,
  type Refusal,
  type RemoteLedger,
  Revision,
  RevisionConflict,
} from "@kalfa/ledger";
import { Effect, Result, Schema, Stream } from "effect";

import { ProgramUnavailable } from "../JournalLedger.ts";
import * as facts from "./facts.ts";
import { factsIn } from "./ledgerRegistrationFacts.ts";
export { factsIn } from "./ledgerRegistrationFacts.ts";
import type { Id, Name } from "./schemas.ts";
import { INBOX, PROCESSES } from "./streams.ts";

/** A process's facts stream: the kind first, then the process name whole. */
export const processesOf = (name: Name): string => `${PROCESSES}${name}`;

/** A process's inbox stream: the kind first, then the process name whole. */
export const inboxOf = (name: Name): string => `${INBOX}${name}`;

/** A fact's entry id: its tag and its pid, so a fact sent again gets the first answer. */
export const idOf = (fact: facts.Fact): EntryId =>
  child(EntryName.make(fact._tag), EntryId.make(fact.pid));

const encodeFact = Schema.encodeSync(Schema.toCodecJson(facts.Fact));

const isFailure = Schema.is(Failure);

/** A Ledger failure is `ProgramUnavailable` with it as the reason; a refusal is a defect with itself, since no call of this module expects one. */
export const unavailable = <A, R>(effect: Effect.Effect<A, Refusal | Failure | EmptyTypes, R>) =>
  Effect.catch(effect, (error) =>
    isFailure(error) ? Effect.fail(new ProgramUnavailable({ reason: error })) : Effect.die(error),
  );

/** Appends one fact to its process's stream, with no expected revision: one place writes one pid's facts, and the id makes a resend safe. */
export const appendFact = (ledger: RemoteLedger["Service"], process: Name, fact: facts.Fact) =>
  unavailable(
    ledger.append(processesOf(process), idOf(fact), { type: fact._tag, body: encodeFact(fact) }),
  );

/**
 * Every fact on the facts stream of `process`, in order, and the stream's head revision as read. A body no fact schema reads, or a `started`
 * that names another process, dies with an `Error` that names the stream: the stream's name and the fact must agree.
 */
export const readFacts = (
  ledger: RemoteLedger["Service"],
  process: Name,
  stream: string = processesOf(process),
  known?: Id,
) =>
  unavailable(
    Stream.runCollect(ledger.read(stream, Revision.make(0), { types: facts.TYPES })),
  ).pipe(
    Effect.flatMap((entries) =>
      Result.match(factsIn(entries, process, stream, known), {
        onFailure: (reason) => Effect.die(new Error(reason)),
        onSuccess: (read) =>
          Effect.succeed({ ...read, entries, head: entries.at(-1)?.revision ?? Revision.make(0) }),
      }),
    ),
  );

/** An unreadable append reply leaves the claim unconfirmed. A read failure alone never writes a fact. */
type Claimed =
  | { readonly _tag: "unconfirmed"; readonly error: ProgramUnavailable }
  | { readonly _tag: "kept"; readonly position: number }
  | {
      readonly _tag: "taken";
      readonly fate: Exclude<facts.Fate, { readonly _tag: "gone" }> | { readonly _tag: "held" };
    };

const isConflict = Schema.is(RevisionConflict);
const isBadRow = Schema.is(BadRow);

/**
 * Keeps a start's `started` fact once, by deciding on what was read (decision 0090): it reads the name's facts; the fact kept already, by a
 * start cut after its append, answers where it sits; a name another pid holds, live, down or owed, answers that it is taken; else the fact is
 * appended with the head read as its expected revision, so two places that read one head never both keep one. A conflict reads again and
 * decides again, up to `conflicts` times, then fails `ProgramUnavailable` with the last conflict. An unreadable append reply leaves the claim unconfirmed. Other Ledger failures fail `ProgramUnavailable`.
 */
export const startOnce = (
  ledger: RemoteLedger["Service"],
  fact: facts.Started,
  conflicts: number,
): Effect.Effect<Claimed, ProgramUnavailable> =>
  Effect.gen(function* () {
    const stream = processesOf(fact.process);

    for (let seen = 1; ; seen += 1) {
      const { entries, facts: read, holder } = yield* readFacts(ledger, fact.process);
      const kept = entries.find((e) => e.type === "started" && e.id === idOf(fact));
      if (kept !== undefined) {
        return { _tag: "kept", position: kept.position };
      }

      const fate = facts.fateOf(read);

      if (fate._tag !== "gone") {
        return { _tag: "taken", fate };
      }

      if (holder !== undefined) return { _tag: "taken", fate: { _tag: "held" } };
      const head = entries.at(-1)?.revision ?? Revision.make(0);
      const appended = yield* Effect.result(
        ledger.append(
          stream,
          idOf(fact),
          { type: fact._tag, body: encodeFact(fact) },
          { expectedRevision: head },
        ),
      );

      if (Result.isSuccess(appended)) {
        return { _tag: "kept", position: appended.success.position };
      }

      const error = appended.failure;

      if (isBadRow(error)) {
        return { _tag: "unconfirmed", error: new ProgramUnavailable({ reason: error }) };
      }

      if (!isConflict(error)) {
        return yield* unavailable(Effect.fail(error));
      }

      if (seen >= conflicts) {
        return yield* Effect.fail(new ProgramUnavailable({ reason: error }));
      }
    }
  });
