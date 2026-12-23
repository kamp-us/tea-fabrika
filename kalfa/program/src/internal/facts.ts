import { Effect, Equal, Option, Schema } from "effect";

import { DeliveryId } from "../Step.ts";
import type { Waiting } from "./guard.ts";
import { Ended, Id, Name, Pid, Place, StartAnswer, type Where } from "./schemas.ts";

/** How a pid ended, the down message's reason too: no pid ends taken over (decision 1811). */
export { Ended };

/** The parent at launch. Hosted starts and unregistered callers can lack an id. */
const Parent = Schema.Struct({ process: Schema.String, id: Schema.optionalKey(Id), pid: Pid });

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const Policy = Schema.Struct({
  waits: Schema.Array(Count),
  exhaustion: Schema.Literals(["end", "hold", "room"]),
});
export type Policy = typeof Policy.Type;

const Failure = { delivery: DeliveryId, restarts: Count, at: Count };
export const Decision = Schema.Union([
  Schema.TaggedStruct("restart", { ...Failure, due: Count, next: Pid }),
  Schema.TaggedStruct("stop", Failure),
]);
export type Decision = typeof Decision.Type;

const LocalFailure = {
  id: Id,
  version: Schema.String,
  at: Count,
  restarts: Count,
  // Only the first decision for a registration older than the finite policy needs this.
  waits: Schema.optionalKey(Policy.fields.waits),
};
export const LocalDecision = Schema.Union([
  Schema.TaggedStruct("restart", { ...LocalFailure, due: Count, next: Pid }),
  Schema.TaggedStruct("stop", LocalFailure),
]);
export type LocalDecision = typeof LocalDecision.Type;

export const Starting = Schema.TaggedStruct("starting", {
  process: Name,
  id: Id,
  request: Schema.String,
  program: Schema.String,
  place: Place,
  journal: Schema.String,
  parent: Schema.optionalKey(Parent),
  shutdown: Schema.Finite,
  args: Schema.optionalKey(Schema.Json),
  role: Schema.optionalKey(Schema.Literals(["flow", "root"])),
  room: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.String),
  restart: Schema.optionalKey(Policy),
  waits: Schema.optionalKey(Policy.fields.waits),
});
export type Starting = typeof Starting.Type;

export const keepOnExhaustion = (start: Starting, hold?: (name: Name) => boolean) =>
  start.role === "root" || (start.role === "flow" && !!hold?.(start.process));

/** A room's shared flow. Its registry must hold it when its restarts run out. */
export const isShared = (name: Name) => name.startsWith("rooms/");

/** Whether an `ended` fact leaves this job waiting for another life under the same id. Only
 * `closing` or `released` ends such a job. */
export const canBeHeld = (start: Starting) =>
  start.restart ? start.restart.exhaustion !== "end" : keepOnExhaustion(start, isShared);

/** The first ready fact answers a successful start. Other requests need their own answer. */
export const Answered = Schema.TaggedStruct("answered", {
  process: Name,
  request: Schema.String,
  id: Id,
  answer: StartAnswer,
});
export type Answered = typeof Answered.Type;
// The owning parent's exact operation. Unlike closing, a stop still lets a live
// child handle its shutdown input. Its revision fences a competing restart.
const Stopping = Schema.TaggedStruct("stopping", {
  process: Name,
  id: Id,
  operation: Schema.String,
});
export const Closing = Schema.TaggedStruct("closing", { process: Name, id: Id });
export const Released = Schema.TaggedStruct("released", { process: Name, id: Id });
export const Selected = Schema.TaggedStruct("selected", {
  process: Name,
  id: Id,
  program: Schema.NonEmptyString,
  change: Schema.NonEmptyString,
  from: Schema.NonEmptyString,
  version: Schema.NonEmptyString,
  journalRevision: Schema.Natural,
  inboxRevision: Schema.Natural,
  waits: Policy.fields.waits,
});
export const Registration = Schema.Union([
  Starting,
  Answered,
  Stopping,
  Closing,
  Released,
  Selected,
]);
export type Registration = typeof Registration.Type;

/** Only the registry whose proposed id was committed can launch. A pending retry elsewhere can check back. */
export interface Registrations {
  readonly claim: (
    name: Name,
    request: string,
    prepare: Effect.Effect<Starting | Answered>,
    retryOnPending?: boolean,
  ) => Effect.Effect<StartAnswer | Starting | Waiting, unknown>;
  readonly released: (
    name: Name,
    id: Id,
    request: string,
    place: Place,
  ) => Effect.Effect<boolean, unknown>;
  /** What the facts say of this start now, or none once its name is free. */
  readonly life: (start: Starting) => Effect.Effect<Life | undefined, unknown>;
  readonly close: (start: Starting) => Effect.Effect<void, unknown>;
  readonly finish: (
    start: Starting,
    failed: StartAnswer | undefined,
  ) => Effect.Effect<StartAnswer | undefined, unknown>;
}

export const Started = Schema.TaggedStruct("started", {
  id: Schema.optionalKey(Id),
  pid: Pid,
  process: Name,
  program: Schema.String,
  /** The process that started it, by name and by its pid at the start. Left out: the app started it. */
  parent: Schema.optionalKey(Parent),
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

export const RegisteredExit = Schema.Struct({
  ...Exited.fields,
  decision: Schema.optionalKey(Decision),
  local: Schema.optionalKey(LocalDecision),
}).check(
  Schema.makeFilter((fact) =>
    fact.down === undefined
      ? !fact.decision && !fact.local
      : fact.reason._tag === "defect" && !(fact.decision && fact.local),
  ),
);

export type Exited = typeof Exited.Type;

/** The restart policy answered yes after `pid`: a restart is owed, and the name keeps its messages. */
export const Owed = Schema.TaggedStruct("owed", { pid: Pid });

const RegisteredOwed = Schema.Struct({
  ...Owed.fields,
  approval: Schema.optionalKey(
    Schema.Struct({
      id: Id,
      request: Schema.NonEmptyString,
      next: Pid,
    }),
  ),
});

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

/** Only a registered process can carry a scheduled restart or an approved successor. */
export const RegisteredFact = Schema.Union([
  Started,
  RegisteredExit,
  RegisteredOwed,
  EndedFact,
  TakenOverFact,
]);
export type RegisteredFact = typeof RegisteredFact.Type;

/** What the registry tells about each life. The memory layer's keeps nothing. */
export interface Facts {
  /** A life is ready. Answers the fact's position in the whole log once kept, or none where no log keeps it. A typed failure means the write is still uncertain. */
  readonly started: (fact: Started) => Effect.Effect<Option.Option<number>, unknown>;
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
  | {
      readonly _tag: "live";
      readonly id?: Id;
      readonly pid: Pid;
      readonly place: Place;
      readonly program: string;
    }
  | { readonly _tag: "down"; readonly last: Pid }
  | { readonly _tag: "owed"; readonly last: Pid }
  | { readonly _tag: "gone" };

const GONE: Fate = { _tag: "gone" };

/** The entry types of the facts, the ones a read of a facts stream keeps. */
export const TYPES = [
  "starting",
  "selected",
  "answered",
  "stopping",
  "closing",
  "released",
  "started",
  "exited",
  "owed",
  "ended",
  "taken_over",
] as const satisfies ReadonlyArray<(Fact | Registration)["_tag"]>;

const decodeRequest = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])),
);

/** The saved operation must belong to the same issuer as the launch. */
const fromIssuer = (start: Starting) => {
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

export const decode = Schema.decodeUnknownOption(
  Schema.toCodecJson(Schema.Union([RegisteredFact, Registration])),
  { onExcessProperty: "error" },
);

export interface Life {
  readonly holder?: Starting;
  readonly stopping?: string;
  readonly closing?: boolean;
  readonly local?: LocalDecision;
  readonly previous?: Decision;
  readonly decision?: Decision;
  readonly approval?: NonNullable<(typeof RegisteredOwed.Type)["approval"]>;
  readonly final?: boolean;
  readonly pids?: ReadonlySet<Pid>;
  readonly requests?: ReadonlySet<string>;
  readonly started: Started | undefined;
  readonly fate: Fate;
}

export const empty: Life = { started: undefined, fate: GONE };

/** Whether the last pid died and its restart policy gave it no further life. */
const ranOut = ({ holder, fate, decision, local }: Life) =>
  fate._tag === "down" &&
  (holder?.restart
    ? decision?._tag === "stop"
    : !!holder && canBeHeld(holder) && local?._tag !== "restart");

/** Whether this job is held: out of restarts, with nothing saved yet that gives it another life or ends it. */
export const isHeld = (life: Life) =>
  life.fate._tag === "gone" &&
  life.final === false &&
  !life.closing &&
  life.stopping === undefined &&
  !!life.holder &&
  canBeHeld(life.holder);

/** Only the newest start owns the name. Keep its pid even after an exit, for later restart decisions. */
export const advance = (life: Life, fact: RegisteredFact | Registration): Life => {
  if (fact._tag === "selected")
    return life.holder
      ? { ...life, holder: { ...life.holder, version: fact.version, waits: fact.waits } }
      : life;
  if (fact._tag === "starting") return { ...life, holder: fact };
  if (fact._tag === "answered") return life;
  if (fact._tag === "released") return life.holder?.id === fact.id ? empty : life;
  if (fact._tag === "stopping")
    return life.holder?.id === fact.id ? { ...life, stopping: fact.operation } : life;
  if (fact._tag === "closing")
    return life.holder?.id === fact.id ? { ...life, closing: true, fate: GONE } : life;
  if (life.closing) return life;
  if (fact._tag === "started") {
    const { holder } = life;
    return {
      ...(holder ? { holder } : {}),
      ...(holder && (holder.restart || canBeHeld(holder))
        ? {
            pids: new Set([...(life.pids ?? []), fact.pid]),
            requests: new Set([
              ...(life.requests ?? []),
              ...(life.approval ? [life.approval.request] : []),
            ]),
          }
        : {}),
      ...(holder?.restart && life.decision ? { previous: life.decision } : {}),
      ...(holder && !holder.restart && life.local ? { local: life.local } : {}),
      // A life already on its way takes nothing from a saved stop.
      ...(life.stopping === undefined ? {} : { stopping: life.stopping }),
      started: fact,
      fate: {
        _tag: "live",
        ...(fact.id === undefined ? {} : { id: fact.id }),
        pid: fact.pid,
        place: fact.place,
        program: fact.program,
      },
    };
  }
  if (fact.pid !== life.started?.pid) return life;
  if (fact._tag === "owed") {
    if (fact.approval) {
      const { id, request, next } = fact.approval;
      if (
        life.holder?.id !== id ||
        // A hosted room is given its next life by its own host, never by an approval.
        life.holder.restart?.exhaustion === "room" ||
        !canBeHeld(life.holder) ||
        life.stopping !== undefined ||
        life.fate._tag !== "gone" ||
        life.final !== false ||
        life.pids?.has(next) ||
        life.requests?.has(request)
      )
        return life;
      return { ...life, approval: fact.approval, fate: { _tag: "owed", last: fact.pid } };
    }
    if (
      life.started.id !== undefined &&
      (life.fate._tag !== "down" || life.decision?._tag === "stop" || life.local?._tag === "stop")
    )
      return life;
  }
  if (fact._tag === "ended") {
    return { ...life, fate: GONE, final: !ranOut(life) };
  }
  if (fact._tag === "exited" && fact.local && life.holder)
    return {
      ...life,
      holder: fact.local.waits ? { ...life.holder, waits: fact.local.waits } : life.holder,
      local: fact.local,
      fate: { _tag: "down", last: fact.pid },
    };
  if (fact._tag === "exited" && fact.decision)
    return { ...life, decision: fact.decision, fate: { _tag: "down", last: fact.pid } };
  const fate: Fate =
    fact._tag === "owed"
      ? { _tag: "owed", last: fact.pid }
      : fact._tag === "exited" && fact.down === true
        ? { _tag: "down", last: fact.pid }
        : GONE;
  return fact._tag === "taken_over" ? empty : { ...life, fate };
};

export const fateOf = (facts: Iterable<Fact>): Fate => {
  let life = empty;
  for (const fact of facts) life = advance(life, fact);
  return life.fate;
};

/** Each step settles before another can fail. Only a different delivery starts a fresh count. */
export const countBefore = (previous: Decision | undefined, delivery: DeliveryId) =>
  previous?.delivery === delivery ? previous.restarts : 0;

export const validDecision = (life: Life, decision: Decision) => {
  const policy = life.holder?.restart;
  if (!policy) return false;
  const count = countBefore(life.previous, decision.delivery);
  const wait = policy.waits[count];
  return decision._tag === "stop"
    ? wait === undefined && decision.restarts === count
    : wait !== undefined &&
        decision.restarts === count + 1 &&
        decision.due === decision.at + wait &&
        !life.pids?.has(decision.next);
};

export const successor = (life: Life) =>
  life.fate._tag !== "owed"
    ? undefined
    : life.decision?._tag === "restart"
      ? life.decision.next
      : life.approval?.next;

// A reset to the first wait also needs a later step answer. Recovery checks
// that proof against the journal, which the process stream alone cannot see.
const validLocal = (life: Life, pid: Pid, decision: LocalDecision) => {
  const { holder, fate } = life;
  if (
    !holder ||
    holder.restart ||
    holder.role !== "root" ||
    holder.id !== decision.id ||
    holder.version !== decision.version ||
    fate._tag !== "live" ||
    fate.pid !== pid ||
    life.stopping ||
    (holder.waits && decision.waits && !Equal.equals(holder.waits, decision.waits))
  )
    return false;
  const waits = holder.waits ?? decision.waits;
  if (!waits) return decision._tag === "stop" && decision.restarts === 0;
  const count = decision.restarts - (decision._tag === "restart" ? 1 : 0);
  if (count !== 0 && count !== (life.local?.restarts ?? 0)) return false;
  if (decision._tag === "stop") return count === waits.length;
  const wait = waits[count];
  return (
    wait !== undefined && decision.due === decision.at + wait && !life.pids?.has(decision.next)
  );
};

/** The live admission and the registry check the same binding, including after a cached prefix. */
export const accepts = (life: Life, fact: RegisteredFact | Registration, name: string): boolean => {
  const { holder } = life;
  if ("process" in fact && fact.process !== name) return false;
  switch (fact._tag) {
    case "selected":
      return (
        !!holder &&
        holder.id === fact.id &&
        holder.program === fact.program &&
        holder.version === fact.from &&
        fact.from !== fact.version &&
        holder.role === "root" &&
        life.fate._tag === "live" &&
        life.fate.id === fact.id &&
        !life.stopping &&
        !life.closing
      );
    case "starting":
      return (
        (!fact.waits || (!fact.restart && fact.role === "root" && fact.version !== undefined)) &&
        fromIssuer(fact) &&
        holder === undefined &&
        fact.journal === name + "#" + fact.id
      );
    case "answered":
      return (
        Option.isSome(decodeRequest(fact.request)) &&
        fact.answer._tag !== "started" &&
        (holder?.request !== fact.request ||
          (fact.answer._tag === "not_started" && holder.id === fact.id))
      );
    case "exited":
      if (fact.local) return validLocal(life, fact.pid, fact.local);
      if (!fact.decision) return !(holder?.restart || holder?.waits) || !fact.down;
      return (
        life.fate._tag === "live" &&
        life.fate.pid === fact.pid &&
        validDecision(life, fact.decision)
      );
    case "started":
      if (
        holder?.waits &&
        (life.pids?.has(fact.pid) ||
          life.fate._tag === "down" ||
          (life.fate._tag === "owed" &&
            !life.approval &&
            (life.local?._tag !== "restart" || life.local.next !== fact.pid)))
      )
        return false;
      if (life.approval && life.approval.next !== fact.pid) return false;
      if (holder?.restart && life.started && successor(life) !== fact.pid) return false;
      return (
        holder === undefined ||
        (fact.id === holder.id &&
          fact.journal === holder.journal &&
          fact.program === holder.program &&
          fact.place === holder.place &&
          fact.parent?.id === holder.parent?.id &&
          fact.parent?.pid === holder.parent?.pid &&
          fact.parent?.process === holder.parent?.process)
      );
    default:
      return true;
  }
};

/** The live process of one name, from its facts in stream order: its fate's pid, place and program when it is live, else none. */
export const whereisFrom = (facts: Iterable<Fact>): Option.Option<Where> => {
  const fate = fateOf(facts);

  return fate._tag === "live"
    ? Option.some({
        ...(fate.id === undefined ? {} : { id: fate.id }),
        pid: fate.pid,
        place: fate.place,
        program: fate.program,
      })
    : Option.none();
};
