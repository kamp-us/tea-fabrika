import { type Presence, ProjectId, Sender } from "@kalfa/identity";
import { ControlRequest } from "@kalfa/kernel";
import { child, EntryId, EntryName, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { type ProcessLedger } from "@kalfa/program/ledger";
import { type Effect, Equal, Option, Result, Schema } from "effect";

import { type ControlRules, permits, readersOf } from "./Access.ts";
import type { ConfirmationPolicy, Outside } from "./Job.ts";
import { access } from "./Read.ts";
import { strict } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";

export const Claim = Schema.Struct({
  issuer: Process.Id,
  project: ProjectId,
  computer: Process.Place,
  senders: Schema.NonEmptyArray(Sender),
  request: ControlRequest,
});
export type Claim = typeof Claim.Type;
export const Evidence = Schema.Struct({
  scope: Schema.Literal("named"),
  policy: Schema.NonEmptyString,
  proof: Schema.NonEmptyString,
  effects: Schema.NonEmptyString,
});
type Evidence = typeof Evidence.Type;
type Reads = Pick<Transaction, "read" | "head" | "get">;

export interface Cost {
  readonly payer: string;
  readonly amount: number | null;
  readonly budget?: { readonly from: number; readonly to: number };
  readonly room?: string;
}

/**
 * Only the installing host can bind a named job. Verify the exact caller, request,
 * policy and effects against the draft, including prior consumption in os/controls.
 * Return references only. The accepted decision records consumption.
 */
export interface ControlAuthority {
  readonly confirmation?: (
    room: string,
    action: ControlRequest["action"],
    tx: Reads,
  ) => ConfirmationPolicy;
  readonly prove?: (
    challenge: Uint8Array,
    details: readonly string[],
  ) => Effect.Effect<Presence.Assertion | undefined>;
  /**
   * Who pays for a turn that this input may start, and how much, on this draft. Left out, nobody can answer a question that leads
   * to a paid turn. An amount of null was never reported. `room` is where the fact lives, when that is not the step's own room.
   */
  readonly cost?: (
    step: typeof ProcessLedger.Addressed.fields.to.Type,
    input: string,
    /** What the input will be sent. Undefined when a script's own line fills it in later. */
    data: Schema.Json | undefined,
    tx: Reads,
  ) => Cost | undefined;
  /** What a job left running outside, or could. A project shows its open paid turns when this is left out, so one that brings
   * its own adds `PaidTurns.outside` to it. */
  readonly outside?: (job: typeof Process.Id.Type, tx: Reads) => readonly Outside[];
  readonly verify: (claim: Claim, tx: Reads) => Result.Result<Evidence, "denied" | "unavailable">;
  readonly policy: (
    effectiveRoom: string,
    action: ControlRequest["action"] | "pause" | "resume",
    tx: Reads,
  ) => ControlRules;
}
export type Host = Pick<Claim, "project" | "computer" | "senders"> & {
  readonly identity: Schema.Json;
  readonly authority: ControlAuthority | undefined;
};
export const keyOf = ({
  issuer,
  request,
}: Pick<Claim, "issuer"> & { request: Pick<ControlRequest, "local"> }) =>
  child(EntryName.make(issuer), EntryId.make(request.local));
export const signalId = (claim: Parameters<typeof keyOf>[0]) =>
  child(EntryName.make("control"), keyOf(claim));
export const writer = { _tag: "runner" };
const runnerBuild = Schema.decodeUnknownSync(
  Schema.Struct({
    registration: Schema.Literal("/bin/runner"),
    version: ProgramVersion,
    deployment: Schema.optionalKey(Schema.NonEmptyString),
  }),
  strict,
);
export const buildOf = (metadata: Schema.JsonObject) =>
  metadata.build === undefined ? {} : { build: runnerBuild(metadata.build) };
export const message = (claim: Claim, evidence: Evidence) => {
  const { action, to } = claim.request;
  return {
    type: "exit",
    body: {
      _tag: "exit",
      process: to.name,
      pid: to.pid,
      id: to.id,
      signal: action === "stop" ? "shutdown" : "kill",
    },
    metadata: { signal: { _tag: "app" }, control: { claim, evidence } },
  };
};
const proof = Schema.decodeUnknownOption(Evidence, strict);
const control = Schema.decodeUnknownOption(
  Schema.Struct({ claim: Claim, evidence: Evidence }),
  strict,
);
type State = Result.Result.Success<ReturnType<typeof access>>;

export function authorize(
  host: Host,
  claim: Claim,
  tx: Reads,
  state: State,
): Result.Result<Evidence, "denied" | "unavailable"> {
  const { authority } = host;
  const {
    request: { action, to },
    senders,
  } = claim;
  const { get, read, head } = tx;
  const draft = { get, read, head };
  if (
    to.name.startsWith("rooms/") ||
    !authority ||
    to.computer !== host.computer ||
    Result.isFailure(state.gate.check(to.room, "read")) ||
    !permits(state.view, state.grants, readersOf(senders), to.room, action, (room) =>
      authority.policy(room, action, draft),
    )
  )
    return Result.fail("denied");
  return Result.flatMap(authority.verify(claim, draft), (value) => {
    const checked = proof(value);
    return Option.isNone(checked) ? Result.fail("denied" as const) : Result.succeed(checked.value);
  });
}

export const admission =
  (host: Host): ProcessLedger.MayStop =>
  (entry, target, tx) => {
    const denied = Result.fail("denied");
    const binding = Option.getOrUndefined(control(entry.metadata.control));
    if (!binding) return denied;
    const { claim, evidence } = binding;
    const {
      project,
      computer,
      senders,
      request: { to, action },
    } = claim;
    if (
      project !== host.project ||
      computer !== host.computer ||
      !Equal.equals(senders, host.senders) ||
      entry.id !== signalId(claim) ||
      to.name !== target.process ||
      to.id !== target.id ||
      to.pid !== target.pid ||
      to.room !== target.room ||
      to.computer !== target.place ||
      action !== (target.signal === "kill" ? "kill" : "stop") ||
      !Equal.equals(entry.metadata, {
        ...message(claim, evidence).metadata,
        ...buildOf(entry.metadata),
        writer,
        identity: host.identity,
      })
    )
      return denied;

    const current = access(tx, project, senders);
    if (Result.isFailure(current)) return Result.fail(current.failure.reason);
    const result = authorize(host, claim, tx, current.success);
    if (Result.isFailure(result)) return Result.fail(result.failure);
    return Equal.equals(result.success, evidence) ? Result.void : denied;
  };
