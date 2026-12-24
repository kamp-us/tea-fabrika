import * as Hidden from "@kalfa/diagnostics/Hidden";
import { ProjectId } from "@kalfa/identity";
import { EntryId, type Ledger, type Transaction } from "@kalfa/ledger";
import { Process, type Program } from "@kalfa/program";
import type { ProcessLedger } from "@kalfa/program/ledger";
import { Context, type Effect, Redacted, Schema, type Scope } from "effect";

import type { Row } from "./BranchSettings.ts";
import type { Starts } from "./Execution.ts";
import type { Checked } from "./Given.ts";
import { Launch } from "./ScriptRunner.ts";
import { Definition, type Entry, type Installation } from "./StartFile.ts";
import { ProgramVersion } from "./version.ts";
import type { installation } from "./Versions.ts";

export const Change = Schema.Struct({
  request: EntryId,
  name: Process.Name,
  id: Process.Id,
  registration: Schema.NonEmptyString,
  from: ProgramVersion,
  to: ProgramVersion,
});
export type Change = typeof Change.Type;
export const ChangeResult = Schema.TaggedUnion({
  selected: Change.fields,
  refused: { ...Change.fields, reason: Schema.NonEmptyString },
});
export type ChangeResult = typeof ChangeResult.Type;

export class StartupFailed extends Schema.TaggedError<StartupFailed>()("StartupFailed", {
  reason: Schema.Literals(["invalid", "conflict", "history", "unavailable"]),
  cause: Schema.optional(Hidden.Cause),
}) {}
export const fail = (reason: StartupFailed["reason"]) => (cause?: unknown) =>
  new StartupFailed({ reason, cause: Redacted.make(cause) });

const { needs: _, ...fields } = Definition.fields;
export const Choice = Schema.Struct({
  ...fields,
  activation: EntryId,
  launch: Schema.optionalKey(Launch),
  deploy: Schema.NonEmptyString,
  request: EntryId,
  bindings: Schema.Array(
    Schema.Struct({ role: Schema.NonEmptyString, name: Process.Name, id: Process.Id }),
  ),
});
export type Choice = typeof Choice.Type;
export const Start = Schema.Struct({
  ...Choice.fields,
  id: Process.Id,
  pid: Process.Pid,
  at: Schema.Int,
});
export type Start = typeof Start.Type;
export const Decision = Schema.TaggedUnion({
  ready: { starts: Schema.Array(Start) },
  waiting: { starts: Schema.Array(Start), for: Schema.Array(Process.Id) },
  pending: { name: Process.Name },
  refused: { name: Process.Name, reason: Schema.NonEmptyString },
  ended: { id: Process.Id },
});
export type Decision = typeof Decision.Type;
type Registry = Effect.Success<ReturnType<typeof ProcessLedger.recoverOn<readonly Program.Any[]>>>;
type Reads = Pick<Transaction, "read" | "head" | "get">;
export class StartupHost extends Context.Service<
  StartupHost,
  {
    readonly computer: {
      readonly _tag: "project";
      readonly project: ProjectId;
      readonly place: typeof Process.Place.Type;
    };
    readonly root: typeof Process.Id.Type;
    readonly ledger: Ledger["Service"];
    /** The rows of the project's approved file that give its programs rights. Without them no program has any. */
    readonly relationships?: readonly Row[];
    readonly installation: Installation;
    /** What the project itself supplies to every program it runs. A line's `with` still chooses a process instead. */
    readonly services?: Context.Context<never>;
    /** Other native versions prepared by the same trusted installer. */
    readonly replacements?: readonly Entry[];
    /** Programs that share this host's recovery without a line in the file. */
    readonly other?: ReadonlyMap<Program.Any, string | undefined>;
    /** The host's own installation, when its rooms already have one. It holds every program here, so the project has one. */
    readonly catalog?: ReturnType<typeof installation>;
    /** Add startup to the project host's one recovery, with its other programs and services. `runner` writes as the project. */
    readonly registry: (input: {
      readonly installation: ReturnType<typeof installation>;
      readonly runner: Ledger["Service"];
      readonly programs: readonly Program.Any[];
      readonly versions: ReadonlyMap<Program.Any, string>;
      /** What each program of the start file's packs is given by its declaration. */
      readonly checked: Checked;
      /** What each process may do. Only startup knows which processes the start file started. */
      readonly guard: Effect.Effect<ProcessLedger.InstallationGuard, StartupFailed>;
      /** The checks inside `guard`, for a host whose one guard also covers other processes. */
      readonly starts: Starts;
    }) => Effect.Effect<Registry, unknown, Scope.Scope>;
    /** The original operation object is shared by declarations using the same service key. */
    readonly contracts: ReadonlyMap<string, Program.Operation>;
    /**
     * The optional members this host has of each service, by the service's key, with the contracts the programs list. Every provider it
     * supplies for that service has exactly these. For a service not named here they are the listed ones the project's own service has.
     * Processes share one service value, so what a program finds there is settled at the open.
     * A replacement lists its own build's contracts, and is supplied with members of those.
     */
    readonly optional?: ReadonlyMap<string, Readonly<Record<string, Program.Operation>>>;
    readonly available: (tx: Reads) => boolean;
    readonly authorize: (tx: Reads, request: EntryId) => boolean;
    readonly grants: (
      tx: Reads,
      project: ProjectId,
      program: string,
      actions: readonly string[],
    ) => boolean;
    readonly supply: (
      choice: Choice,
      contract: Program.Operation,
    ) => Program.Provider<Program.Operation> | undefined;
  }
>()("@kalfa/os/StartupHost") {}
/**
 * The one process stream that a start file's line is claiming now. Only that claim is the project's own write. A child
 * inherits the reference, never the stream.
 */
export const LineClaim = Context.Reference<string | undefined>("@kalfa/os/LineClaim", {
  defaultValue: () => undefined,
});
/** The process stream that a summon is claiming now. Only that claim makes an agent that `@name` finds. */
export const AgentClaim = Context.Reference<string | undefined>("@kalfa/os/AgentClaim", {
  defaultValue: () => undefined,
});
