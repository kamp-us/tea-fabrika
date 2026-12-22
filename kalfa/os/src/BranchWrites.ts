import {
  ChangeRequest,
  Errors,
  HostCommit,
  Read,
  type RepositoryPath,
  Write,
} from "@kalfa/codehost";
import * as Hidden from "@kalfa/diagnostics/Hidden";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { RefMoved } from "@kalfa/git/Repository";
import { ProjectId, type Sender } from "@kalfa/identity";
import { type EntryId, Ledger, type Transaction } from "@kalfa/ledger";
import { Permission, type Proof } from "@kalfa/permissions";
import type { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  type Array,
  Cause,
  Clock,
  Effect,
  Exit,
  Match,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect";

import { model, permissions, type Reader, readersOf } from "./Access.ts";
import { BranchHosts, Cleanup, CleanupHosts } from "./BranchHosts.ts";
import { matches, type Row } from "./BranchSettings.ts";
import { wake } from "./Execution.ts";
import type { Loaded } from "./Pack.ts";
import { waiting } from "./Pause.ts";
import { access } from "./Read.ts";
import { standingOf } from "./Send.ts";
import { rows, strict } from "./TreeLedger.ts";

class MayPush extends Permission<MayPush>()("@kalfa/os/MayPush", {
  model,
  on: "branches",
  permission: "push",
}) {}
export class BranchRefused extends Schema.TaggedError<BranchRefused>()("BranchRefused", {
  reason: Schema.Literals(["invalid", "denied", "unavailable", "duplicate"]),
  cause: Schema.optional(Hidden.Cause),
}) {}
const unavailable = (cause: unknown) =>
  new BranchRefused({ reason: "unavailable", cause: Redacted.make(cause) });
const stream = "os/branch-writes";

export interface Binding {
  readonly project: ProjectId;
  readonly computer: typeof Process.Place.Type;
  readonly room: string;
  readonly senders: Array.NonEmptyReadonlyArray<Sender>;
  readonly name: typeof Process.Name.Type;
  readonly id: typeof Process.Id.Type;
  readonly entry: Loaded;
  readonly repository: RepositoryPath.RepositoryPath;
  readonly branch: Ref.BranchName;
  readonly request: EntryId;
  readonly attempt: EntryId;
  readonly relationships: readonly Row[];
}

/** How the bound process stands: `gone` too when its name runs something else, or runs elsewhere. */
export const standing = (
  tx: Transaction,
  {
    name,
    id,
    entry,
    room,
    computer,
  }: Pick<Binding, "name" | "id" | "room" | "computer"> & {
    readonly entry: { readonly name: string; readonly version: string };
  },
) =>
  Result.gen(function* () {
    // Account for every revision, including a release at the very end of the stream.
    const entries = yield* Result.mapError(rows(tx, "processes/" + name), unavailable);
    const history = { read: () => ({ entries, next: Option.none() }) };
    const saved = yield* Result.mapError(
      ProcessLedger.registration(history, name, id),
      unavailable,
    );
    const { holder } = saved;
    return holder?.program === entry.name &&
      holder.version === entry.version &&
      holder.place === computer &&
      holder.room === room
      ? standingOf(saved, id)
      : "gone";
  });

/** The first sender who may not use the room now, or none when every one of them may. */
export const barred = (
  tx: Transaction,
  { project, room, senders }: Pick<Binding, "project" | "room" | "senders">,
) =>
  Result.gen(function* () {
    for (const sender of senders) {
      const input = access(tx, project, [sender]);
      if (Result.isFailure(input) && input.failure.reason === "unavailable")
        return yield* Result.fail(unavailable(input.failure));
      if (Result.isFailure(input) || Result.isFailure(input.success.gate.check(room, "use")))
        return Option.some({
          failed: readersOf([sender])[0],
          reason: Result.isFailure(input) ? ("membership" as const) : ("use" as const),
        });
    }
    return Option.none();
  });

type Denial =
  | { readonly sender: "unavailable"; readonly push: "skipped"; readonly reason: "unavailable" }
  | {
      readonly sender: "denied";
      readonly push: "skipped";
      readonly failed: typeof Reader.Type;
      readonly reason: "membership" | "use";
    }
  | {
      readonly sender: "allowed";
      readonly push: "denied";
      readonly reason: "target" | "main" | "program" | "pattern" | "ownership" | "unavailable";
    };

type Allowed = { readonly sender: "allowed"; readonly push: "allowed"; readonly relationship: Row };
type Decision = {
  outcome: Allowed | Denial;
  proof: Result.Result<Proof<MayPush>, BranchRefused | Errors.HostUnreadable>;
};
const denied = () => new BranchRefused({ reason: "denied" });
const refuse = (
  outcome: Denial,
  error: BranchRefused | Errors.HostUnreadable = denied(),
): Decision => ({ outcome, proof: Result.fail(error) });

export function permission(
  tx: Transaction,
  b: Binding,
  repository: RepositoryPath.RepositoryPath,
  branch: Ref.BranchName,
) {
  const { entry } = b;
  return Result.gen(function* () {
    // Keep the failed name on this runner stream. The caller sees only a denial.
    const stopped = yield* barred(tx, b);
    if (Option.isSome(stopped))
      return refuse({ sender: "denied", push: "skipped", ...stopped.value });

    if (branch !== b.branch || repository !== b.repository)
      return refuse({ sender: "allowed", push: "denied", reason: "target" });
    if (branch === "main") return refuse({ sender: "allowed", push: "denied", reason: "main" });
    if (entry.name !== "/packs/fabrika/changerequest" || (yield* standing(tx, b)) !== "live")
      return refuse({ sender: "allowed", push: "denied", reason: "program" });
    const subject = `program:${entry.name.slice("/packs/".length)}` as const;
    const relationship = b.relationships.find(
      (r): r is Extract<Row, { readonly relation: "pusher" }> =>
        r.relation === "pusher" && r.subject === subject && matches(repository, r.object, branch),
    );
    if (relationship) {
      // The reviewed file alone supplies the facts. No editable tree relation grants a push.
      const checked = MayPush.checkIn(permissions.empty, subject, relationship.object, {
        contextual: [relationship],
      });
      if (Result.isSuccess(checked)) {
        return {
          outcome: { sender: "allowed", push: "allowed", relationship },
          proof: Result.succeed(checked.success),
        } satisfies Decision;
      }
    }
    return refuse({ sender: "allowed", push: "denied", reason: "pattern" });
  });
}

type Target = { repository: RepositoryPath.RepositoryPath; branch: Ref.BranchName } & (
  | { operation: HostCommit.HostCommit["on"]["_tag"]; parent: CommitId }
  | {
      operation: "DeleteBranch";
      change: { repository: RepositoryPath.RepositoryPath; number: ChangeRequest.ChangeNumber };
      expected: CommitId;
    }
);

function save(tx: Transaction, b: Binding, target: Target, at: number, decision: Decision) {
  const { project, room, computer, senders, name, id, entry, request, attempt } = b;
  const body = {
    project,
    room,
    computer,
    senders: readersOf(senders),
    name,
    id,
    program: entry.name,
    version: entry.version,
    request,
    attempt,
    ...target,
    at,
    ...decision.outcome,
  };
  return Result.mapError(tx.append(stream, attempt, { type: "decision", body }), unavailable);
}

/** No host dispatch is reserved until its owner is free on that same draft. */
const reserve = Effect.fnUntraced(
  function* <A, E>(
    ledger: Ledger["Service"],
    b: Binding,
    run: (tx: Transaction) => Result.Result<A, E>,
  ) {
    for (;;) {
      const result = yield* ledger
        .transaction((tx) => {
          const life = Result.getOrUndefined(standing(tx, b));
          // It may come back, so its try is not used up and no refusal is saved for it.
          if (life === "held") return { answer: Result.fail(unavailable("held")) };
          if (life === "live") {
            const after = waiting(tx, b, b);
            if (after === false) return { answer: Result.fail(denied()) };
            if (after !== undefined) return { after };
          }
          return { answer: run(tx) };
        })
        .pipe(Effect.mapError(unavailable));
      if ("answer" in result) return yield* Effect.fromResult<A, E | BranchRefused>(result.answer);
      yield* wake(ledger, result.after);
    }
  },
  Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
);

function decide(tx: Transaction, b: Binding, ask: HostCommit.HostCommit, at: number) {
  return Result.gen(function* () {
    if (Option.isSome(tx.get(stream, b.attempt)))
      return yield* Result.fail(new BranchRefused({ reason: "duplicate" }));
    const {
      repository,
      on: { branch, parent, _tag: operation },
    } = ask;
    const decision = yield* permission(tx, b, repository, branch);
    yield* save(tx, b, { repository, branch, parent, operation }, at, decision);
    return yield* decision.proof;
  });
}

const publish = Effect.fnUntraced(function* (
  ask: HostCommit.HostCommit,
  write: Write.Write<"commit">,
) {
  yield* MayPush;
  const host = yield* BranchHosts;
  const { repository, on } = ask;
  const at = yield* host.head(repository, on.branch);
  if (
    Match.valueTags(on, {
      NewBranch: () => Option.isSome(at),
      OnBranch: () => !Option.contains(at, on.parent),
    })
  )
    return yield* new RefMoved({ ref: Ref.toRef(on.branch), at });
  // The read only rules out known conflicts. Keep the original lease on the write.
  const writer = yield* host.acquire(repository);
  return yield* writer.write(write);
});

const dispatches = "os/branch-dispatches";
const outcomes = "os/branch-outcomes";
const decodeCleanup = Schema.decodeUnknownSync(Cleanup, strict);
type Ask = typeof Cleanup.Type;
type Host = CleanupHosts["Service"];
const matchesOwner = (ask: Ask, writer: Binding["id"], owned: typeof CleanupHosts.Owned.Type) =>
  owned.writer === writer &&
  owned.change.repository === ask.change.repository &&
  owned.change.number === ask.change.number &&
  owned.branch === ask.branch &&
  owned.expected === ask.expected;

function authorize(tx: Transaction, b: Binding, ask: Ask, cleanup: Host): Decision {
  const permissionNow = permission(tx, b, ask.change.repository, ask.branch);
  if (Result.isFailure(permissionNow))
    return refuse(
      { sender: "unavailable", push: "skipped", reason: "unavailable" },
      permissionNow.failure,
    );
  if (Result.isFailure(permissionNow.success.proof)) return permissionNow.success;
  const owned = cleanup.owned(tx, b.project, ask.change);
  if (Result.isFailure(owned))
    return refuse({ sender: "allowed", push: "denied", reason: "unavailable" }, owned.failure);
  return Option.exists(owned.success, (row) => matchesOwner(ask, b.id, row))
    ? permissionNow.success
    : refuse({ sender: "allowed", push: "denied", reason: "ownership" });
}

const Dispatch = Schema.Struct({ ...CleanupHosts.Owned.fields, project: ProjectId });
/** What became of one try to delete a branch. */
export const Outcome = Schema.TaggedUnion({
  Deleted: {},
  RefMoved: { at: Schema.NullOr(CommitId) },
  Refused: { reason: Schema.String },
  Uncertain: {},
});
const readDispatch = Schema.decodeUnknownResult(Dispatch, strict);
const readOutcome = Schema.decodeUnknownOption(Outcome, strict);

// Check authority and reserve the work in one transaction. Only proof of no effect
// allows another attempt. A crash can leave a dispatch with no outcome.
function dispatch(tx: Transaction, b: Binding, ask: Ask, cleanup: Host) {
  return Result.gen(function* () {
    const proof = yield* authorize(tx, b, ask, cleanup).proof;
    const history = yield* Result.mapError(rows(tx, dispatches), unavailable);
    for (const row of history) {
      const prior = yield* Result.mapError(readDispatch(row.body), unavailable);
      if (prior.project !== b.project || !matchesOwner(ask, b.id, prior)) continue;
      const outcome = Option.flatMap(tx.get(outcomes, row.id), (result) =>
        readOutcome(result.body),
      );
      if (!Option.exists(outcome, Outcome.isAnyOf(["Refused", "RefMoved"])))
        return yield* Result.fail(denied());
    }
    const body = {
      ...ask,
      change: { repository: ask.change.repository, number: ask.change.number },
      project: b.project,
      writer: b.id,
    };
    yield* Result.mapError(
      tx.append(dispatches, b.attempt, { type: "dispatch", body }),
      unavailable,
    );
    return proof;
  });
}

const send = Effect.fnUntraced(function* (
  cleanup: Host,
  { change: { repository }, branch, expected }: Ask,
) {
  yield* MayPush;
  const writer = yield* cleanup.acquire(repository);
  yield* writer.write(Write.Write.deleteBranch(repository, branch, expected));
});

const check = Effect.fnUntraced(function* (
  log: Ledger["Service"],
  b: Binding,
  ask: Ask,
  cleanup: Host,
) {
  yield* MayPush;
  const { change, branch, expected } = ask;
  const found = yield* cleanup.host.get(Read.Read.changeRequest(change));
  if (
    Option.isNone(found) ||
    !Schema.is(ChangeRequest.Closed)(found.value) ||
    !Option.contains(found.value.source.repository, b.repository) ||
    found.value.source.name !== branch
  )
    return yield* denied();
  const ref = Ref.toRef(branch);
  if (found.value.newest !== expected)
    return yield* new RefMoved({ ref, at: Option.some(found.value.newest) });
  const at = yield* BranchHosts.use((hosts) => hosts.head(b.repository, branch));
  if (!Option.contains(at, expected)) return yield* new RefMoved({ ref, at });
  const proof = yield* reserve(log, b, (tx) => dispatch(tx, b, ask, cleanup));
  yield* send(cleanup, ask).pipe(MayPush.provide(proof));
});

type Failure = BranchRefused | RefMoved | Errors.ReadError | Errors.WriteError;
const refusal = (reason: string) => Outcome.cases.Refused.make({ reason });
const outcomeOf = (error: Failure) =>
  Match.valueTags(error, {
    RefMoved: ({ at }) => Outcome.cases.RefMoved.make({ at: Option.getOrNull(at) }),
    WriteMayHaveApplied: () => Outcome.cases.Uncertain.make({}),
    BranchRefused: ({ reason }) => refusal(reason),
    HostRefused: ({ reason }) => refusal(reason),
    HostUnavailable: () => refusal("HostUnavailable"),
    HostUnreadable: () => refusal("HostUnreadable"),
    TooMany: () => refusal("TooMany"),
  });

const remove = (b: Binding, ask: Ask) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const cleanup = yield* CleanupHosts;
      const log = yield* Ledger;
      const at = yield* Clock.currentTimeMillis;
      const decision = yield* log
        .transaction((tx) =>
          Result.gen(function* () {
            if (Option.isSome(tx.get(stream, b.attempt)))
              return yield* Result.fail(new BranchRefused({ reason: "duplicate" }));
            const decision = authorize(tx, b, ask, cleanup);
            const target = {
              ...ask,
              repository: ask.change.repository,
              change: { repository: ask.change.repository, number: ask.change.number },
              operation: "DeleteBranch" as const,
            };
            yield* save(tx, b, target, at, decision);
            return decision;
          }),
        )
        .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
      const exit = yield* Effect.exit(
        restore(
          Effect.fromResult(decision.proof).pipe(
            Effect.flatMap((proof) => check(log, b, ask, cleanup).pipe(MayPush.provide(proof))),
            Effect.result,
          ),
        ),
      );
      if (Exit.isFailure(exit)) {
        if (Cause.hasInterrupts(exit.cause)) {
          // A dispatch without a reply must stay unresolved. Only a missing dispatch proves no send.
          yield* log
            .transaction((tx) => {
              if (Option.isSome(tx.get(dispatches, b.attempt))) return Result.succeed(undefined);
              return Result.map(
                tx.append(outcomes, b.attempt, {
                  type: "outcome",
                  body: refusal("interrupted"),
                }),
                () => undefined,
              );
            })
            .pipe(Effect.flatMap(Effect.fromResult), Effect.mapError(unavailable));
        }
        return yield* Effect.failCause(exit.cause);
      }
      const result = exit.value;
      const body = Result.match(result, {
        onFailure: outcomeOf,
        onSuccess: () => Outcome.cases.Deleted.make({}),
      });
      yield* log
        .transaction((tx) => tx.append(outcomes, b.attempt, { type: "outcome", body }))
        .pipe(
          Effect.flatMap(Effect.fromResult),
          Effect.mapError((cause) =>
            Outcome.isAnyOf(["Deleted", "Uncertain"])(body)
              ? new Errors.WriteMayHaveApplied({ cause: Redacted.make(cause) })
              : unavailable(cause),
          ),
        );
      return yield* Effect.fromResult(result);
    }),
  );

const decode = Schema.decodeUnknownSync(HostCommit.HostCommit, strict);

/** The host binds the resolved program and stamped input at dispatch. Supply its runner Ledger
 * with a current writer identity so it can record refusals even after a sender has left. */
function bind(binding: Binding) {
  const b = {
    ...binding,
    entry: { ...binding.entry },
    senders: structuredClone(binding.senders),
    relationships: structuredClone(binding.relationships),
  };
  const commit = (input: unknown) => {
    // Snapshot before the Effect can wait, including the mutable bytes of each edit.
    const snapshot = Result.try({
      try: () => {
        const ask = decode(structuredClone(input));
        // A cloned view can still share its backing store with the caller.
        const changes = new Map(ask.changes);
        for (const [path, bytes] of changes)
          if (bytes !== "absent") changes.set(path, new Uint8Array(bytes));
        return new HostCommit.HostCommit({ ...ask, changes });
      },
      catch: (cause) => new BranchRefused({ reason: "invalid", cause: Redacted.make(cause) }),
    });
    return Effect.gen(function* () {
      const ask = yield* Effect.fromResult(snapshot);
      const write = Write.Write.commit(ask);
      const at = yield* Clock.currentTimeMillis;
      const proof = yield* Ledger.use((log) => reserve(log, b, (tx) => decide(tx, b, ask, at)));
      return yield* publish(ask, write).pipe(MayPush.provide(proof));
    });
  };
  const cleanup = (input: unknown) => {
    const snapshot = Result.try({
      try: () => decodeCleanup(structuredClone(input)),
      catch: (cause) => new BranchRefused({ reason: "invalid", cause: Redacted.make(cause) }),
    });
    return Effect.flatMap(Effect.fromResult(snapshot), (ask) => remove(b, ask));
  };
  return { commit, cleanup };
}
export const BranchWrites = { bind };
