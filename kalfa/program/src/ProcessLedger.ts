/**
 * Processes on the Ledger: every child of one place run as `Process.layerMemory` runs them, with the facts of each life kept on the Ledger, so
 * every place on the same ledger finds every process, and each process's input read from its inbox stream.
 *
 * **Details**
 *
 * Each life of a process name gets its facts on the stream `processes/<process name>`: `started` once it is ready, with its pid, process name,
 * program, parent, place and journal key, and `exited` once it ends, with its pid and exit reason. A supervised death writes `exited` with
 * `down`, then `owed` when its policy says yes or `ended` when it says no or the name is stopped while down or owed. A fact's id is its tag
 * and its pid, so a fact sent twice is kept once. `whereis` folds the name's stream on every call, so each place answers alike, and
 * `readRegistry` lists every stream under `processes/`. Time and sender are never fields: the entry says them. A Ledger failure is
 * `ProgramUnavailable`, with the failure as its `reason`, never tried again: a `started` that fails ends that life, an `exited` that fails is
 * reported and changes nothing. Each process reads `inbox/<process name>` as its input, and `send` appends to it (see `InboxLedger`).
 */
import { RemoteLedger } from "@kalfa/ledger";
import { Duration, Effect, Layer, Option, Schema, Stream } from "effect";

import * as facts from "./internal/facts.ts";
import { appendFact, processesOf, readFacts, unavailable } from "./internal/ledgerFacts.ts";
import { readerOn, sendOn } from "./internal/ledgerInbox.ts";
import { registrations, publishReady } from "./internal/ledgerRegistration.ts";
import { makeRegistry } from "./internal/registry.ts";
import { Id, Name, Pid, Place } from "./internal/schemas.ts";
import { PROCESSES } from "./internal/streams.ts";
import {
  type ProgramUnavailable,
  Settings as JournalSettings,
  defaults as journalDefaults,
} from "./JournalLedger.ts";
import { Process, serviceOver } from "./Process.ts";

/**
 * A process's facts stream: the kind first, then the process name whole.
 *
 * @category constructors
 */
export const streamOf = processesOf;

/**
 * Schema for a `started` fact: a life is ready.
 *
 * @category models
 */
export const Started = facts.Started;

/**
 * Schema for an `exited` fact: a life ended, and how; `down` when it died of a defect and its policy has not answered yet.
 *
 * @category models
 */
export const Exited = facts.Exited;

/**
 * Schema for an `owed` fact: the restart policy answered yes after a pid, so a restart is owed.
 *
 * @category models
 */
export const Owed = facts.Owed;

/**
 * Schema for an `ended` fact: the name ended with no live pid after a pid, as its policy said no or it was stopped while down or owed.
 *
 * @category models
 */
export const Ended = facts.EndedFact;

/**
 * Schema for a `taken_over` fact: the pid's journal was opened again elsewhere, so the name is no longer live here. It is no `exited`: no
 * link, monitor or port hears it.
 *
 * @category models
 */
export const TakenOver = facts.TakenOverFact;

/**
 * Schema for one fact on a facts stream: `started`, `exited`, `owed`, `ended` or `taken_over`.
 *
 * @category models
 */
export const Fact = facts.Fact;

/**
 * Schema for one live process, as the registry lists it: its process name, pid, place and program's name.
 *
 * @category models
 */
export const Registered = Schema.Struct({
  id: Schema.optionalKey(Id),
  process: Name,
  pid: Pid,
  place: Place,
  program: Schema.String,
});

/**
 * One live process, the type of {@link Registered}.
 *
 * @category models
 */
export type Registered = typeof Registered.Type;

/**
 * Schema for the layer's settings, each duration text: `recheck`, how long a process's inbox reader goes with no wake before it reads again,
 * and `answer`, how long a send to a down name waits for its restart policy's answer before it fails `NoProcess`.
 *
 * @category models
 */
export const Settings = Schema.Struct({
  recheck: Schema.DurationFromString,
  answer: Schema.DurationFromString,
});

export type Settings = typeof Settings.Type;

/**
 * The settings an app that names none gets: ten seconds each.
 *
 * @category constants
 */
export const defaults: (typeof Settings)["Encoded"] = {
  recheck: "10 seconds",
  answer: "10 seconds",
};

const decodeDuration = Schema.decodeUnknownOption(Schema.DurationFromString);

/** One setting decoded, or a defect that names it: settings are read when the layer is built, never on first use. */
const setting = (key: keyof typeof defaults, text: string): Effect.Effect<Duration.Duration> =>
  Option.match(decodeDuration(text), {
    onNone: () =>
      Effect.die(
        new Error(
          `ProcessLedger.layer: the setting ${key} must be duration text, and ${JSON.stringify(text)} is not`,
        ),
      ),
    onSome: Effect.succeed,
  });

/** The live process of a name, folded from its facts stream. */
const whereisOn = (ledger: RemoteLedger["Service"], name: Name) =>
  Effect.map(readFacts(ledger, name), (read) => facts.whereisFrom(read.facts));

/**
 * Every child in this place, run as `Process.layerMemory` runs them, with the facts of each life on the Ledger and each child's input read
 * from its inbox stream. `whereis` folds the name's facts stream, so every place on the ledger answers alike; `send` folds it too and appends
 * to the inbox. A Ledger failure there dies with `ProgramUnavailable`. The place is required, since two apps on one ledger must not share one;
 * `recheck` and `answer` are duration text, ten seconds each when left out, and one that does not read dies when the layer is built.
 *
 * @category layers
 */
export const layer = (
  options: { readonly place: Place; readonly conflicts?: number } & Partial<
    (typeof Settings)["Encoded"]
  >,
): Layer.Layer<Process, never, RemoteLedger> =>
  Layer.effect(
    Process,
    Effect.gen(function* () {
      const settings = {
        recheck: yield* setting("recheck", options.recheck ?? defaults.recheck),
        answer: yield* setting("answer", options.answer ?? defaults.answer),
      };
      const ledger = yield* RemoteLedger;
      const { conflicts } = yield* Schema.decodeUnknownEffect(JournalSettings)({
        conflicts: options.conflicts ?? journalDefaults.conflicts,
      }).pipe(Effect.orDie);
      const registry = yield* makeRegistry(
        options.place,
        {
          started: (fact) => publishReady(ledger, fact),
          exited: (process, fact) => appendFact(ledger, process, fact),
          decided: (process, fact) => appendFact(ledger, process, fact),
        },
        readerOn(ledger, settings),
        registrations(ledger, conflicts),
      );

      return serviceOver(
        registry,
        (name) => Effect.orDie(whereisOn(ledger, name)),
        sendOn(ledger, settings),
      );
    }),
  );

const decodeName = Schema.decodeUnknownOption(Name);

/**
 * Every live process on the ledger: lists the streams under `processes/`, folds each, and gives them sorted by process name. A stream whose name
 * is no process name, or that holds an entry no fact reads or a `started` of another process, dies with an `Error` that names it.
 *
 * @category reads
 */
export const readRegistry: Effect.Effect<
  ReadonlyArray<Registered>,
  ProgramUnavailable,
  RemoteLedger
> = Effect.gen(function* () {
  const ledger = yield* RemoteLedger;
  const streams = yield* unavailable(Stream.runCollect(ledger.streams(PROCESSES)));
  const live: Array<Registered> = [];

  for (const stream of streams) {
    const process = yield* Option.match(decodeName(stream.slice(PROCESSES.length)), {
      onNone: () =>
        Effect.die(new Error(`the stream ${stream} is under ${PROCESSES} but names no process`)),
      onSome: Effect.succeed,
    });
    const where = facts.whereisFrom((yield* readFacts(ledger, process, stream)).facts);

    if (Option.isSome(where)) {
      live.push({ process, ...where.value });
    }
  }

  return live.toSorted((a, b) => (a.process < b.process ? -1 : a.process > b.process ? 1 : 0));
});
