import * as Hidden from "@kalfa/diagnostics/Hidden";
import { ProjectId } from "@kalfa/identity";
import { EntryId, type Ledger, type Transaction } from "@kalfa/ledger";
import { Process, type Program } from "@kalfa/program";
import { Context, Redacted, Schema } from "effect";

import { Definition, type Installation } from "./StartFile.ts";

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
    readonly installation: Installation;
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
