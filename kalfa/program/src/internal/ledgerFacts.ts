import {
  child,
  type EmptyTypes,
  type Entry,
  EntryId,
  EntryName,
  Failure,
  type Refusal,
  type RemoteLedger,
  Revision,
  RevisionConflict,
} from "@kalfa/ledger";
import { Effect, Option, Result, Schema, Stream } from "effect";

import { ProgramUnavailable } from "../JournalLedger.ts";
import * as facts from "./facts.ts";
import type { Name, StartAnswer } from "./schemas.ts";
import { INBOX, PROCESSES } from "./streams.ts";

/** A process's facts stream: the kind first, then the process name whole. */
export const processesOf = (name: Name): string => `${PROCESSES}${name}`;

/** A process's inbox stream: the kind first, then the process name whole. */
export const inboxOf = (name: Name): string => `${INBOX}${name}`;

/** The entry types of the facts, the ones a read of a facts stream keeps. */
export const TYPES = [
  "starting",
  "answered",
  "released",
  "started",
  "exited",
  "owed",
  "ended",
  "taken_over",
] as const satisfies ReadonlyArray<(facts.Fact | facts.Registration)["_tag"]>;

/** A fact's entry id: its tag and its pid, so a fact sent again gets the first answer. */
const idOf = (fact: facts.Fact): EntryId =>
  child(EntryName.make(fact._tag), EntryId.make(fact.pid));

const encodeFact = Schema.encodeSync(Schema.toCodecJson(facts.Fact));

const decodeRequest = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])),
);

/** The saved operation must belong to the same issuer as the launch. */
const fromIssuer = (start: facts.Starting) => {
  const request = Option.getOrUndefined(decodeRequest(start.request));
  if (request === undefined) return false;
  const parent = start.parent;
  if (parent === undefined) return request[0] === "app";
  if (parent.id === undefined)
    return request[0] === JSON.stringify(["raw", parent.process, parent.pid]);
  return (
    request[0] === parent.id ||
    (parent.process === "root" && request[0] === JSON.stringify(["root", parent.id]))
  );
};

const decodeFact = Schema.decodeUnknownOption(
  Schema.toCodecJson(Schema.Union([facts.Fact, facts.Registration])),
);

/**
 * The facts of `process` from the entries of its stream, in order, or why they do not read: a body no fact schema reads, or a `started` that
 * names another process. Pure, so the admission reads them inside an append as the sender reads them outside one.
 */
export const factsIn = (
  entries: Iterable<Pick<Entry, "body" | "revision" | "type">>,
  process: Name,
  stream: string,
) => {
  const read: Array<facts.Fact> = [];
  const answers = new Map<string, StartAnswer>();
  let holder: facts.Starting | undefined;
  let newest: facts.Started | undefined;
  for (const entry of entries) {
    const fact = Option.getOrUndefined(decodeFact(entry.body));
    if (
      fact === undefined ||
      fact._tag !== entry.type ||
      ("process" in fact && fact.process !== process)
    ) {
      return Result.fail(`the facts stream ${stream} holds an invalid entry at ${entry.revision}`);
    }
    switch (fact._tag) {
      case "starting":
        if (
          !fromIssuer(fact) ||
          holder !== undefined ||
          fact.journal !== process + "#" + fact.id ||
          answers.has(fact.request)
        ) {
          return Result.fail(`invalid registration on ${stream} at ${entry.revision}`);
        }
        holder = fact;
        break;
      case "answered":
        if (
          Option.isNone(decodeRequest(fact.request)) ||
          answers.has(fact.request) ||
          fact.answer._tag === "started" ||
          (fact.answer._tag === "not_started"
            ? holder?.id !== fact.id || holder.request !== fact.request
            : holder?.request === fact.request)
        )
          return Result.fail(`invalid answer on ${stream} at ${entry.revision}`);
        answers.set(fact.request, fact.answer);
        break;
      case "released":
        if (holder?.id === fact.id) {
          holder = undefined;
          newest = undefined;
          read.length = 0;
        }
        break;
      case "started":
        if (holder !== undefined) {
          if (
            fact.id !== holder.id ||
            fact.journal !== holder.journal ||
            fact.program !== holder.program ||
            fact.place !== holder.place ||
            fact.parent?.id !== holder.parent?.id ||
            fact.parent?.pid !== holder.parent?.pid ||
            fact.parent?.process !== holder.parent?.process
          ) {
            return Result.fail(`mismatched start on ${stream} at ${entry.revision}`);
          }
          if (!answers.has(holder.request))
            answers.set(holder.request, { _tag: "started", id: holder.id, pid: fact.pid });
        }
        newest = fact;
        read.push(fact);
        break;
      case "taken_over":
        if (newest?.pid === fact.pid) holder = undefined;
        read.push(fact);
        break;
      default:
        read.push(fact);
    }
  }

  return Result.succeed({ facts: read, holder, answers });
};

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
) =>
  unavailable(Stream.runCollect(ledger.read(stream, Revision.make(0), { types: TYPES }))).pipe(
    Effect.flatMap((entries) =>
      Result.match(factsIn(entries, process, stream), {
        onFailure: (reason) => Effect.die(new Error(reason)),
        onSuccess: (read) =>
          Effect.succeed({ ...read, entries, head: entries.at(-1)?.revision ?? Revision.make(0) }),
      }),
    ),
  );

/** What a start's one `started` fact came to: kept at a log position, or not kept, since the name is another pid's (its fate). */
type Claimed =
  | { readonly _tag: "kept"; readonly position: number }
  | {
      readonly _tag: "taken";
      readonly fate: Exclude<facts.Fate, { readonly _tag: "gone" }> | { readonly _tag: "held" };
    };

const isConflict = Schema.is(RevisionConflict);

/**
 * Keeps a start's `started` fact once, by deciding on what was read (decision 0090): it reads the name's facts; the fact kept already, by a
 * start cut after its append, answers where it sits; a name another pid holds, live, down or owed, answers that it is taken; else the fact is
 * appended with the head read as its expected revision, so two places that read one head never both keep one. A conflict reads again and
 * decides again, up to `conflicts` times, then fails `ProgramUnavailable` with the last conflict. A Ledger failure fails `ProgramUnavailable`.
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

      if (!isConflict(error)) {
        return yield* unavailable(Effect.fail(error));
      }

      if (seen >= conflicts) {
        return yield* Effect.fail(new ProgramUnavailable({ reason: error }));
      }
    }
  });
