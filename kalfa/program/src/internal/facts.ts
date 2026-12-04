import { Effect, Option, Schema } from "effect";
import { ExitReason, Name, Pid, Place, type Where } from "./schemas.ts";

/**
 * How a pid ended, as an `exited` fact says it. A takeover keeps the pid, so no pid ends taken over (decision 0065), and `noproc` is an answer
 * about a pid that is gone, never how one ended.
 */
export const Ended = Schema.Union([
  ExitReason.cases.normal,
  ExitReason.cases.shutdown,
  ExitReason.cases.killed,
  ExitReason.cases.defect,
]);

export type Ended = typeof Ended.Type;

/** A life is ready: its pid, its process name, its program's name, its parent when a process started it, its place and its journal key. */
export const Started = Schema.TaggedStruct("started", {
  pid: Pid,
  process: Name,
  program: Schema.String,
  /** The process that started it, by name and by its pid at the start. Left out: the app started it. */
  parent: Schema.optionalKey(Schema.Struct({ process: Schema.String, pid: Pid })),
  place: Place,
  /** The key its journal is opened under: the same for every life of one start, new for each start of the name. */
  journal: Schema.String,
});

export type Started = typeof Started.Type;

/** A life ended: its pid and how it ended. */
export const Exited = Schema.TaggedStruct("exited", { pid: Pid, reason: Ended });

export type Exited = typeof Exited.Type;

/** One fact about one pid. Time and sender are never fields: the entry that holds a fact says them. */
export const Fact = Schema.Union([Started, Exited]);

export type Fact = typeof Fact.Type;

/** What the registry tells about each life. The memory layer's keeps nothing. */
export interface Facts {
  /** A life is ready. A failure ends the life: it dies with what this died with. */
  readonly started: (fact: Started) => Effect.Effect<void>;
  /** A life of the process `process` ended. A failure is reported and changes nothing. */
  readonly exited: (process: Name, fact: Exited) => Effect.Effect<void, unknown>;
}

/** The facts of a layer that keeps none. */
export const noFacts: Facts = { started: () => Effect.void, exited: () => Effect.void };

/**
 * The live process of one name, from its facts in stream order: the newest `started`, unless its pid has an `exited`. An older `started` with
 * no `exited` is hidden by a newer one, since the newer start owns the name.
 */
export const whereisFrom = (facts: Iterable<Fact>): Option.Option<Where> => {
  let newest: Started | undefined;
  const ended = new Set<Pid>();

  for (const fact of facts) {
    if (fact._tag === "started") {
      newest = fact;
    } else {
      ended.add(fact.pid);
    }
  }

  return newest === undefined || ended.has(newest.pid)
    ? Option.none()
    : Option.some({ pid: newest.pid, place: newest.place, program: newest.program });
};
