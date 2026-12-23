import { type Cause, Context, Effect, type Schema, type Tracer } from "effect";

import type { Opened } from "../Journal.ts";
import type { DeliveryId, Metadata } from "../Step.ts";
import type { LocalDecision, Starting } from "./facts.ts";
import type { Feed } from "./feed.ts";
import type { Remaining } from "./localRestart.ts";
import type { Defect, Id, Pid } from "./schemas.ts";

/** The registration behind the current life, shared by a deferred use and its retries. */
export const Recipient = Context.Reference<Id | undefined>("@kalfa/program/Recipient", {
  defaultValue: () => undefined,
});

/** The key of the tool use whose `execute` runs now, a deferred one's retries included. */
export const UseKey = Context.Reference<string | undefined>("@kalfa/program/UseKey", {
  defaultValue: () => undefined,
});

/** Ends the process that started this one, for a reason, or only lets this one close without its grace time. Each launch provides its own. */
export const EndOwner = Context.Reference<
  ((reason: Defect | undefined) => Effect.Effect<void>) | undefined
>("@kalfa/program/EndOwner", { defaultValue: () => undefined });

/** The process a step belongs to: its process name, or its program's name in a raw run call, and this life's pid. */
export interface Self {
  readonly name: string;
  readonly pid: Pid;
  readonly source?: Metadata;
  readonly delivery?: DeliveryId;
}

/** Where a step's context holds its `Self`. Only a step provides it. */
export class SelfKey extends Context.Service<SelfKey, Self>()("@kalfa/program/Self") {}

/** The `Self` of the step a context belongs to, or none outside a step. */
export const selfIn = (context: Context.Context<never>): Self | undefined =>
  Context.getOrUndefined(context, SelfKey);

/**
 * Set while a process call runs as a step's tool: the tool's span is the call's span, so the service it reaches adds none of its own.
 */
export const InTool = Context.Reference<boolean>("@kalfa/program/InTool", {
  defaultValue: () => false,
});

/**
 * What a run is told about the process it runs as, by whoever started it: its process name, the key its journal is opened under, the span to
 * link its run to, and what to say when a life is ready, when a supervised life died, and what its restart policy answered. A raw run call is
 * told nothing: its name and its key are its program's, and nobody listens.
 */
export interface Hooks {
  readonly local?: {
    readonly start: Starting;
    readonly version: string;
    readonly remaining: Remaining | undefined;
    readonly waits: readonly number[];
    readonly established: () => boolean;
    readonly save: (pid: Pid, reason: Defect, decision: LocalDecision) => Effect.Effect<void>;
    readonly resume: (pending: Extract<LocalDecision, { _tag: "restart" }>) => Effect.Effect<void>;
  };
  /** The first life's pid, when a saved approval already names it. */
  readonly next?: Pid;
  /** The first life has no restart left until it gets past the step it runs again. */
  readonly spent?: boolean;
  readonly name: string;
  /** The journal key: one per start of a name, kept across a supervised child's restarts, so a name started again begins with nothing. */
  readonly journal: string;
  readonly link: Tracer.AnySpan | undefined;
  /** The journal this run opened, told again when it opens it anew for a new version. */
  readonly opened?: (opened: Opened) => void;
  /** A life begins with this pid, before it boots: a step it runs again at boot already calls as this pid. */
  readonly begin: (pid: Pid) => Effect.Effect<void>;
  /** A life booted, its init or its step run again included, and takes its first message next. */
  readonly resume?: ((revision: number) => void) | undefined;
  readonly feed?: (feed: Feed) => void;
  readonly stopping?: (cause: Cause.Cause<unknown>) => boolean;
  /** Whether a life that failed before it was ready met an outage, now waited out, and boots again under its own pid. `ran` says that a
   * step had started, so its outside work repeats. */
  readonly again?: (pid: Pid, cause: Cause.Cause<unknown>, ran: boolean) => Effect.Effect<boolean>;
  readonly ready: (pid: Pid) => Effect.Effect<void>;
  /** All that the process keeps for this body was read and checked, and the program's own code runs next. That code may wait for others. */
  readonly entered?: Effect.Effect<void> | undefined;
  /** The program's own code died, on an input or in its init, with this `Cause`. A tool that cannot save its answer dies there too. */
  readonly broke?: (cause: Cause.Cause<unknown>) => void;
  /** Whether this death was the host's trouble. A process that only died of it is saved no end, also when its restarts run out. */
  readonly spared?: (cause: Cause.Cause<unknown>) => boolean;
  /**
   * A supervised life died on a defect, this one, and its restart policy is about to be asked: the pid has ended, and no pid is live until
   * the next life is ready. The pid's exit reason is known here, before the policy is asked, so a kill in the wait still leaves it on record.
   */
  readonly down: (pid: Pid, reason: Defect) => Effect.Effect<void>;
  /** The restart policy answered for the life that died: a restart is owed, or none is and the process ends. */
  readonly decided: (pid: Pid, owed: boolean) => Effect.Effect<void>;
}

/** The hooks of a raw run call: the program's own name, as its name and its journal key, and nobody listens. */
export const rawHooks = (program: string): Hooks => ({
  name: program,
  journal: program,
  link: undefined,
  begin: () => Effect.void,
  ready: () => Effect.void,
  down: () => Effect.void,
  decided: () => Effect.void,
});

/** A host binds this before the first claim, including a refused start. */
export const Writer = Context.Reference<Schema.Json | undefined>("@kalfa/program/Writer", {
  defaultValue: () => undefined,
});
