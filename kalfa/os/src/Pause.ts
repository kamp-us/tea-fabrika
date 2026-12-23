import { type ProjectId } from "@kalfa/identity";
import { ControlFailed, ControlOutcome, PauseRequest, PauseTarget } from "@kalfa/kernel";
import { type Ledger, type Transaction, EntryId } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Option, Redacted, Result, Schema } from "effect";

import { permits, readersOf } from "./Access.ts";
import { buildOf, Claim, type Host, keyOf, writer } from "./ControlAdmission.ts";
import { access } from "./Read.ts";
import { rows, strict } from "./TreeLedger.ts";

type Id = typeof Process.Id.Type;
type Target = typeof PauseTarget.Type;
type Scope = { project: ProjectId; computer: typeof Process.Place.Type };
type Job = { name: typeof Process.Name.Type; id: Id };
export const pauses = "os/pauses";
const receipts = "os/controls";
const Ask = Schema.Struct({ ...Claim.fields, request: PauseRequest });
type Ask = typeof Ask.Type;
const Rule = Schema.Literals(["allow", "deny", "neutral"]);
export const Rules = Schema.Struct({
  room: Schema.String,
  project: Rule,
  everyone: Rule,
  roles: Schema.Array(Schema.Tuple([Schema.String, Rule])),
  individuals: Schema.Array(Schema.Tuple([Schema.String, Rule])),
});
const record = Schema.decodeUnknownSync(
  Schema.Struct({
    claim: Ask,
    decision: Schema.Union([ControlOutcome.cases.accepted, ControlOutcome.cases.refused]),
    policy: Schema.optionalKey(Rules),
  }),
  strict,
);
const denied = ControlOutcome.cases.refused.make({ reason: "denied" });
const missing = ControlOutcome.cases.refused.make({ reason: "NoProcess" });
const unavailable = (cause: unknown) =>
  new ControlFailed({ reason: "unavailable", cause: Redacted.make(cause) });
const transition = (claim: Ask, policy: typeof Rules.Type, prior?: EntryId) => ({
  claim,
  policy,
  prior: prior ?? null,
});
const identity = ({ senders }: Ask) => ({ writer, identity: { _tag: "stamped", senders } });
const stable = ({ senders, ...rest }: Ask) => ({ ...rest, senders: readersOf(senders) });

/** Fold both sides, including refusals. A missing last transition must never look like a resume. */
function history(tx: Transaction, scope: Scope) {
  const active = new Map<Id, EntryId>();
  const saved = new Map<EntryId, ReturnType<typeof record>>();
  const changes = Result.getOrThrow(rows(tx, pauses)).filter((row) => row.type !== "ending");
  let index = 0;
  for (const row of Result.getOrThrow(rows(tx, receipts))) {
    if (row.type === "decision" || row.type === "job") continue;
    const value = record(row.body);
    const { claim, decision, policy } = value;
    const key = keyOf(claim);
    if (
      row.type !== "pause" ||
      claim.project !== scope.project ||
      claim.computer !== scope.computer ||
      row.id !== key ||
      !Equal.equals(row.metadata, { ...identity(claim), ...buildOf(row.metadata) }) ||
      !Equal.equals(row, Option.getOrThrow(tx.get(receipts, key)))
    )
      throw new Error("invalid pause receipt");
    saved.set(key, value);
    if (decision._tag === "refused") continue;
    const { to, _tag } = claim.request;
    const change = changes[index++];
    const prior = active.get(to.id);
    if (
      !policy ||
      !change ||
      change.id !== key ||
      change.type !== _tag ||
      change.position >= row.position ||
      decision.entry !== key ||
      decision.position !== change.position ||
      decision.revision !== change.revision ||
      to.computer !== scope.computer ||
      !Equal.equals(change.metadata, row.metadata) ||
      !Equal.equals(change.body, transition(claim, policy, prior)) ||
      !Equal.equals(change, Option.getOrThrow(tx.get(pauses, key)))
    )
      throw new Error("invalid pause transition");
    if (_tag === "resume") active.delete(to.id);
    else if (!prior) active.set(to.id, key);
  }
  if (index !== changes.length) throw new Error("missing pause receipt");
  return { active, saved };
}

export function registration(tx: Transaction, { name, id }: Job) {
  const entries = Result.getOrThrow(rows(tx, ProcessLedger.streamOf(name)));
  return Result.getOrThrow(
    ProcessLedger.registration({ read: () => ({ entries, next: Option.none() }) }, name, id),
  );
}

/** A start keeps its own pause. Follow stable parent ids, never a life pid or a borrowed name. */
function state(
  tx: Transaction,
  job: Job,
  active: ReadonlyMap<Id, EntryId>,
  scope: Scope,
  root?: Id,
) {
  const visited = new Set<Id>();
  let current = job;
  let inherited = false;
  for (;;) {
    if (visited.has(current.id)) throw new Error("cyclic process owner");
    visited.add(current.id);
    const { holder, life, original } = registration(tx, current);
    if (!holder || holder.id !== current.id || !original || holder.place !== scope.computer)
      throw new Error("missing process owner");
    // A known shutdown is final. Retrying it would keep the owner waiting for this child.
    if (life.closing || life.stopping) return;
    const parent = holder.parent;
    if (!parent?.id) {
      if (root !== undefined) throw new Error("missing installed root");
      break;
    }
    if (parent.process === "root" && (root === undefined || parent.id === root)) break;
    current = { name: Process.Name.make(parent.process), id: parent.id };
    inherited ||= active.has(current.id);
  }
  return { own: active.has(job.id), inherited };
}

/** False refuses a closing owner, a revision parks the caller, and undefined lets it proceed. */
export function waiting(tx: Transaction, job: Job, scope: Scope, root?: Id) {
  const status = state(tx, job, history(tx, scope).active, scope, root);
  if (!status) return false as const;
  return status.own || status.inherited ? tx.head(pauses).revision : undefined;
}
const hex = Schema.encodeSync(Schema.StringFromHex);
// Keep the original UTF-8 names. JSON escapes lone surrogates, and "j" cannot begin a hex encoding.
export const roomName = (room: string) =>
  Process.Name.make(
    "rooms/" +
      Result.getOrElse(
        Schema.encodeResult(Schema.StringFromHex)(room),
        () => "j" + hex(JSON.stringify(room)),
      ),
  );
export const stepName = (owner: Id, alias: string) =>
  Process.Name.make("steps/" + owner + "/" + hex(alias));
const typed = Schema.decodeUnknownOption(Schema.StringFromHex);
/** The name a person knows this job by: the one typed in the prompt, or the program's for a job with none. A saved name that holds neither stays as it is. */
export const knownName = (name: string, program?: string) =>
  name.startsWith("steps/")
    ? Option.getOrUndefined(typed(name.split("/").at(-1))) || name
    : name.startsWith("unnamed/")
      ? (program ?? name)
      : name;
export const publicName = (name: string, owner: Id | undefined, root: Id) => {
  if (/^(?:steps|unnamed|rooms)\//u.test(name)) return false;
  const slot = Number(name.split("/").at(-1));
  return (
    !owner ||
    owner === root ||
    !Number.isSafeInteger(slot) ||
    slot < 0 ||
    name !== "flow/" + owner + "/" + slot
  );
};
function target(tx: Transaction, { to, name }: Target, scope: Scope, root: Id) {
  const { holder, life, first } = registration(tx, to);
  if (
    to.computer !== scope.computer ||
    !first ||
    holder?.id !== to.id ||
    holder.room !== to.room ||
    holder.place !== to.computer ||
    life.closing ||
    life.stopping ||
    life.started?.id !== to.id ||
    (life.fate._tag !== "live" && life.fate._tag !== "owed")
  )
    return false;
  const parent = holder.parent;
  if (parent?.id && parent.process === roomName(to.room) && to.name === stepName(parent.id, name)) {
    const flow = registration(tx, {
      name: Process.Name.make(parent.process),
      id: parent.id,
    }).holder;
    return (
      flow?.role === "flow" &&
      flow.room === to.room &&
      flow.id === parent.id &&
      flow.parent?.id === root &&
      flow.parent.process === "root"
    );
  }
  return name === to.name && publicName(name, parent?.id, root);
}

export function decidePause(
  tx: Transaction,
  host: Host,
  issuer: Id,
  root: Id,
  request: PauseRequest,
) {
  const { project, computer, senders, authority } = host;
  const { to, _tag } = request;
  const claim = { project, computer, senders, issuer, request };
  const now = access(tx, project, senders);
  if (Result.isFailure(now))
    return now.failure.reason === "unavailable"
      ? unavailable(now.failure)
      : new ControlFailed({ reason: "unauthenticated" });
  const { view, grants, gate } = now.success;
  const { active, saved } = history(tx, host);
  const key = keyOf(claim);
  const previous = saved.get(key);
  const readable = Result.isSuccess(gate.check(to.room, "read"));
  if (previous) {
    if (!Equal.equals(stable(previous.claim), stable(claim)))
      return new ControlFailed({ reason: "conflict" });
    return readable ? previous.decision : denied;
  }
  if (Option.isSome(tx.get(receipts, key))) return new ControlFailed({ reason: "conflict" });
  let policy: typeof Rules.Type | undefined;
  const save = (decision: typeof denied | typeof ControlOutcome.cases.accepted.Type) => {
    const body = { claim, decision, ...(policy ? { policy } : {}) };
    Result.getOrThrow(tx.append(receipts, key, { type: "pause", body }));
    return decision;
  };
  if (!readable) return save(denied);
  if (!target(tx, request, host, root)) return save(missing);
  if (!state(tx, to, active, host, root)) return save(missing);
  const { get, head, read } = tx;
  if (
    !permits(view, grants, readersOf(senders), to.room, _tag, (room) => {
      if (policy) {
        if (policy.room !== room) throw new Error("mixed control policy");
        return {
          ...policy,
          roles: new Map(policy.roles),
          individuals: new Map(policy.individuals),
        };
      }
      const rules = authority?.policy(room, _tag, { get, read, head }) ?? {};
      policy = Rules.make({
        room,
        project: rules.project ?? "neutral",
        everyone: rules.everyone ?? "neutral",
        roles: [...(rules.roles ?? [])],
        individuals: [...(rules.individuals ?? [])],
      });
      return rules;
    })
  )
    return save(denied);
  if (!policy) throw new Error("missing control policy");
  const { revision, position } = Result.getOrThrow(
    tx.append(pauses, key, { type: _tag, body: transition(claim, policy, active.get(to.id)) }),
  );
  return save({ _tag: "accepted", entry: key, revision, position });
}

export const inspection = (host: Host) =>
  Effect.fnUntraced(
    function* (ledger: Ledger["Service"], root: Id, input: Target) {
      const checked = yield* Schema.decodeUnknownEffect(
        PauseTarget,
        strict,
      )(input).pipe(
        Effect.mapError(
          (cause) => new ControlFailed({ reason: "invalid", cause: Redacted.make(cause) }),
        ),
      );
      return yield* ledger
        .transaction<
          Result.Result<NonNullable<ReturnType<typeof state>> | typeof denied, ControlFailed>
        >((tx) => {
          const now = access(tx, host.project, host.senders);
          if (Result.isFailure(now))
            return Result.fail(
              now.failure.reason === "unavailable"
                ? unavailable(now.failure)
                : new ControlFailed({ reason: "unauthenticated" }),
            );
          if (
            Result.isFailure(now.success.gate.check(checked.to.room, "read")) ||
            !target(tx, checked, host, root)
          )
            return Result.succeed(denied);
          return Result.succeed(
            state(tx, checked.to, history(tx, host).active, host, root) ?? denied,
          );
        })
        .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
    },
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );
