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
} from "@kalfa/ledger";
import { Effect, Option, Result, Schema, Stream } from "effect";
import { ProgramUnavailable } from "../JournalLedger.ts";
import * as facts from "./facts.ts";
import type { Name } from "./schemas.ts";

/** Where the facts of every process name live: one stream per name under it. */
export const PROCESSES = "processes/";

/** Where the inbox of every process name lives: one stream per name under it. */
export const INBOX = "inbox/";

/** A process's facts stream: the kind first, then the process name whole. */
export const processesOf = (name: Name): string => `${PROCESSES}${name}`;

/** A process's inbox stream: the kind first, then the process name whole. */
export const inboxOf = (name: Name): string => `${INBOX}${name}`;

/** The entry types of the facts, the ones a read of a facts stream keeps. */
export const TYPES = ["started", "exited", "owed", "ended"] as const satisfies ReadonlyArray<facts.Fact["_tag"]>;

/** A fact's entry id: its tag and its pid, so a fact sent again gets the first answer. */
export const idOf = (fact: facts.Fact): EntryId => child(EntryName.make(fact._tag), EntryId.make(fact.pid));

export const encodeFact = Schema.encodeSync(Schema.toCodecJson(facts.Fact));

const decodeFact = Schema.decodeUnknownOption(Schema.toCodecJson(facts.Fact));

/**
 * The facts of `process` from the entries of its stream, in order, or why they do not read: a body no fact schema reads, or a `started` that
 * names another process. Pure, so the admission reads them inside an append as the sender reads them outside one.
 */
export const factsIn = (
  entries: Iterable<Pick<Entry, "body" | "revision">>,
  process: Name,
  stream: string,
): Result.Result<ReadonlyArray<facts.Fact>, string> => {
  const read: Array<facts.Fact> = [];

  for (const entry of entries) {
    const fact = Option.getOrUndefined(decodeFact(entry.body));

    if (fact === undefined) {
      return Result.fail(`the facts stream ${stream} holds an entry no fact reads, at ${entry.revision}`);
    }

    if (fact._tag === "started" && fact.process !== process) {
      return Result.fail(`the facts stream ${stream} holds a started of ${fact.process}, at ${entry.revision}`);
    }

    read.push(fact);
  }

  return Result.succeed(read);
};

const isFailure = Schema.is(Failure);

/** A Ledger failure is `ProgramUnavailable` with it as the reason; a refusal is a defect with itself, since no call of this module expects one. */
export const unavailable = <A, R>(effect: Effect.Effect<A, Refusal | Failure | EmptyTypes, R>) =>
  Effect.catch(effect, (error) =>
    isFailure(error) ? Effect.fail(new ProgramUnavailable({ reason: error })) : Effect.die(error),
  );

/** Appends one fact to its process's stream, with no expected revision: one place writes one pid's facts, and the id makes a resend safe. */
export const appendFact = (ledger: RemoteLedger["Service"], process: Name, fact: facts.Fact) =>
  unavailable(ledger.append(processesOf(process), idOf(fact), { type: fact._tag, body: encodeFact(fact) }));

/**
 * Every fact on the facts stream of `process`, in order, and the stream's head revision as read. A body no fact schema reads, or a `started`
 * that names another process, dies with an `Error` that names the stream: the stream's name and the fact must agree.
 */
export const readFacts = (ledger: RemoteLedger["Service"], process: Name, stream: string = processesOf(process)) =>
  unavailable(Stream.runCollect(ledger.read(stream, Revision.make(0), { types: TYPES }))).pipe(
    Effect.flatMap((entries) =>
      Result.match(factsIn(entries, process, stream), {
        onFailure: (reason) => Effect.die(new Error(reason)),
        onSuccess: (read) => Effect.succeed({ facts: read, head: entries.at(-1)?.revision ?? Revision.make(0) }),
      }),
    ),
  );
