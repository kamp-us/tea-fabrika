/**
 * Processes on the Ledger: every child of one place run as `Process.layerMemory` runs them, with the facts of each life kept on the Ledger, so
 * every place on the same ledger finds every process.
 *
 * **Details**
 *
 * Each life of a process name gets two facts on the stream `processes/<process name>`: `started` once it is ready, with its pid, process name,
 * program, parent, place and journal key, and `exited` once it ends, with its pid and exit reason. A fact's id is its tag and its pid, so a
 * fact sent twice is kept once. `whereis` folds the name's stream on every call, so each place answers alike, and `readRegistry` lists every
 * stream under `processes/`. Time and sender are never fields: the entry says them. A Ledger failure is `ProgramUnavailable`, with the failure as
 * its `reason`, never tried again: a `started` that fails ends that life, an `exited` that fails is reported and changes nothing.
 */
import {
  child,
  EntryId,
  EntryName,
  type EmptyTypes,
  Failure,
  type Refusal,
  RemoteLedger,
  Revision,
} from "@kalfa/ledger";
import { Effect, Layer, Option, Schema, Stream } from "effect";
import * as facts from "./internal/facts.ts";
import { makeRegistry } from "./internal/registry.ts";
import { Name, Pid, Place } from "./internal/schemas.ts";
import { PROCESSES as PREFIX } from "./internal/streams.ts";
import { ProgramUnavailable } from "./JournalLedger.ts";
import { Process, serviceOver } from "./Process.ts";

/**
 * A process's facts stream: the kind first, then the process name whole.
 *
 * @category constructors
 */
export const streamOf = (name: Name): string => `${PREFIX}${name}`;

/**
 * Schema for a `started` fact: a life is ready.
 *
 * @category models
 */
export const Started = facts.Started;

/**
 * Schema for an `exited` fact: a life ended, and how.
 *
 * @category models
 */
export const Exited = facts.Exited;

/**
 * Schema for one fact on a facts stream: `started` or `exited`.
 *
 * @category models
 */
export const Fact = facts.Fact;

/**
 * Schema for one live process, as the registry lists it: its process name, pid, place and program's name.
 *
 * @category models
 */
export const Registered = Schema.Struct({ process: Name, pid: Pid, place: Place, program: Schema.String });

/**
 * One live process, the type of {@link Registered}.
 *
 * @category models
 */
export type Registered = typeof Registered.Type;

/** A fact's entry id: its tag and its pid, so a fact sent again gets the first answer. */
const idOf = (fact: facts.Fact): EntryId => child(EntryName.make(fact._tag), EntryId.make(fact.pid));

const encodeFact = Schema.encodeSync(Schema.toCodecJson(facts.Fact));

const decodeFact = Schema.decodeUnknownOption(Schema.toCodecJson(facts.Fact));

const decodeName = Schema.decodeUnknownOption(Name);

const TYPES = ["started", "exited"] as const;

const isFailure = Schema.is(Failure);

/** A Ledger failure is `ProgramUnavailable` with it as the reason; a refusal is a defect with itself, since no call of this module expects one. */
const unavailable = <A, R>(effect: Effect.Effect<A, Refusal | Failure | EmptyTypes, R>) =>
  Effect.catch(effect, (error) =>
    isFailure(error) ? Effect.fail(new ProgramUnavailable({ reason: error })) : Effect.die(error),
  );

/** Appends one fact to its process's stream, with no expected revision: one place writes one pid's facts, and the id makes a resend safe. */
const append = (ledger: RemoteLedger["Service"], process: Name, fact: facts.Fact) =>
  unavailable(ledger.append(streamOf(process), idOf(fact), { type: fact._tag, body: encodeFact(fact) })).pipe(
    Effect.asVoid,
  );

/**
 * Every fact on the facts stream of `process`, in order. A body no fact schema reads, or a `started` that names another process, dies with an
 * `Error` that names the stream: the stream's name and the fact must agree.
 */
const factsOn = (ledger: RemoteLedger["Service"], process: Name, stream: string = streamOf(process)) =>
  unavailable(Stream.runCollect(ledger.read(stream, Revision.make(0), { types: TYPES }))).pipe(
    Effect.flatMap((entries) =>
      Effect.forEach(entries, (entry) =>
        Option.match(decodeFact(entry.body), {
          onNone: () =>
            Effect.die(new Error(`the facts stream ${stream} holds an entry no fact reads, at ${entry.revision}`)),
          onSome: (fact) =>
            fact._tag === "started" && fact.process !== process
              ? Effect.die(
                  new Error(`the facts stream ${stream} holds a started of ${fact.process}, at ${entry.revision}`),
                )
              : Effect.succeed(fact),
        }),
      ),
    ),
  );

/** The live process of a name, folded from its facts stream. */
const whereisOn = (ledger: RemoteLedger["Service"], name: Name) => Effect.map(factsOn(ledger, name), facts.whereisFrom);

/**
 * Every child in this place, run as `Process.layerMemory` runs them, with the facts of each life on the Ledger. `whereis` folds the name's
 * facts stream, so every place on the ledger answers alike; a Ledger failure there dies with `ProgramUnavailable`. The place is required, since
 * two apps on one ledger must not share one.
 *
 * @category layers
 */
export const layer = (options: { readonly place: Place }): Layer.Layer<Process, never, RemoteLedger> =>
  Layer.effect(
    Process,
    Effect.gen(function* () {
      const ledger = yield* RemoteLedger;
      const registry = yield* makeRegistry(options.place, {
        started: (fact) => Effect.orDie(append(ledger, fact.process, fact)),
        exited: (process, fact) => append(ledger, process, fact),
      });

      return serviceOver(registry, (name) => Effect.orDie(whereisOn(ledger, name)));
    }),
  );

/**
 * Every live process on the ledger: lists the streams under `processes/`, folds each, and gives them sorted by process name. A stream whose name
 * is no process name, or that holds an entry no fact reads or a `started` of another process, dies with an `Error` that names it.
 *
 * @category reads
 */
export const readRegistry: Effect.Effect<ReadonlyArray<Registered>, ProgramUnavailable, RemoteLedger> = Effect.gen(
  function* () {
    const ledger = yield* RemoteLedger;
    const streams = yield* unavailable(Stream.runCollect(ledger.streams(PREFIX)));
    const live: Array<Registered> = [];

    for (const stream of streams) {
      const process = yield* Option.match(decodeName(stream.slice(PREFIX.length)), {
        onNone: () => Effect.die(new Error(`the stream ${stream} is under ${PREFIX} but names no process`)),
        onSome: Effect.succeed,
      });
      const where = facts.whereisFrom(yield* factsOn(ledger, process, stream));

      if (Option.isSome(where)) {
        live.push({ process, ...where.value });
      }
    }

    return live.toSorted((a, b) => (a.process < b.process ? -1 : a.process > b.process ? 1 : 0));
  },
);
