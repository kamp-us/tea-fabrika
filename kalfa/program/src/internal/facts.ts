import { Effect, Option, Schema } from "effect";

import { Ended, Name, Pid, Place, type Where } from "./schemas.ts";

/** How a pid ended, the down message's reason too: no pid ends taken over (decision 1811). */
export { Ended };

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

/**
 * A life ended: its pid and how it ended. `down` says the pid died of a defect and its name waits for its restart policy's answer, so a send
 * to it waits too; it is there only beside a defect.
 */
export const Exited = Schema.TaggedStruct("exited", {
  pid: Pid,
  reason: Ended,
  down: Schema.optionalKey(Schema.Literal(true)),
}).check(Schema.makeFilter((fact) => fact.down === undefined || fact.reason._tag === "defect"));

export type Exited = typeof Exited.Type;

/** The restart policy answered yes after `pid`: a restart is owed, and the name keeps its messages. */
export const Owed = Schema.TaggedStruct("owed", { pid: Pid });

export type Owed = typeof Owed.Type;

/** The name ended with no live pid after `pid`: its policy said no, or it was stopped while down or owed. */
export const EndedFact = Schema.TaggedStruct("ended", { pid: Pid });

export type EndedFact = typeof EndedFact.Type;

/**
 * The pid's journal was opened again elsewhere, and its next save was refused: the name is no longer live here. It is no `exited`, since the
 * process did not end, so no link, monitor or port hears it.
 */
export const TakenOverFact = Schema.TaggedStruct("taken_over", { pid: Pid });

export type TakenOverFact = typeof TakenOverFact.Type;

/** One fact about one pid. Time and sender are never fields: the entry that holds a fact says them. */
export const Fact = Schema.Union([Started, Exited, Owed, EndedFact, TakenOverFact]);

export type Fact = typeof Fact.Type;

/** What the registry tells about each life. The memory layer's keeps nothing. */
export interface Facts {
  /** A life is ready. Answers the fact's position in the whole log once kept, or none where no log keeps it. A failure ends the life. */
  readonly started: (fact: Started) => Effect.Effect<Option.Option<number>>;
  /** A life of the process `process` ended. A failure is reported and changes nothing. */
  readonly exited: (process: Name, fact: Exited) => Effect.Effect<void, unknown>;
  /**
   * What became of a name with no `exited` now: its down pid's policy answer, a stop while it was down or owed, or its pid taken over. A
   * failure is reported and changes nothing.
   */
  readonly decided: (
    process: Name,
    fact: Owed | EndedFact | TakenOverFact,
  ) => Effect.Effect<void, unknown>;
}

/** The facts of a layer that keeps none. */
export const noFacts: Facts = {
  started: () => Effect.succeedNone,
  exited: () => Effect.void,
  decided: () => Effect.void,
};

/** What a send may do with a name, folded from its facts: send to its live pid, wait for a down one's answer, keep for an owed restart, or not. */
export type Fate =
  | { readonly _tag: "live"; readonly pid: Pid; readonly place: Place; readonly program: string }
  | { readonly _tag: "down"; readonly last: Pid }
  | { readonly _tag: "owed"; readonly last: Pid }
  | { readonly _tag: "gone" };

const GONE: Fate = { _tag: "gone" };

export interface Life {
  readonly started: Started | undefined;
  readonly fate: Fate;
}

export const empty: Life = { started: undefined, fate: GONE };

/** Only the newest start owns the name. Keep its pid even after an exit, for later restart decisions. */
export const advance = (life: Life, fact: Fact): Life => {
  if (fact._tag === "started")
    return {
      started: fact,
      fate: { _tag: "live", pid: fact.pid, place: fact.place, program: fact.program },
    };
  if (fact.pid !== life.started?.pid) return life;
  const fate: Fate =
    fact._tag === "owed"
      ? { _tag: "owed", last: fact.pid }
      : fact._tag === "exited" && fact.down === true
        ? { _tag: "down", last: fact.pid }
        : GONE;
  return { started: life.started, fate };
};

export const fateOf = (facts: Iterable<Fact>): Fate => {
  let life = empty;
  for (const fact of facts) life = advance(life, fact);
  return life.fate;
};

/** The live process of one name, from its facts in stream order: its fate's pid, place and program when it is live, else none. */
export const whereisFrom = (facts: Iterable<Fact>): Option.Option<Where> => {
  const fate = fateOf(facts);

  return fate._tag === "live"
    ? Option.some({ pid: fate.pid, place: fate.place, program: fate.program })
    : Option.none();
};

/** The entry types of the facts, the ones a read of a facts stream keeps. */
export const TYPES = [
  "started",
  "exited",
  "owed",
  "ended",
  "taken_over",
] as const satisfies ReadonlyArray<Fact["_tag"]>;
