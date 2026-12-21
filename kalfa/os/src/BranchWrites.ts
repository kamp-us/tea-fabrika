import { HostCommit, type RepositoryPath, Write } from "@kalfa/codehost";
import * as Hidden from "@kalfa/diagnostics/Hidden";
import * as Ref from "@kalfa/git/Ref";
import { RefMoved } from "@kalfa/git/Repository";
import type { ProjectId, Sender } from "@kalfa/identity";
import { type EntryId, Ledger, type Transaction } from "@kalfa/ledger";
import { Permission } from "@kalfa/permissions";
import type { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Array, Clock, Effect, Match, Option, Redacted, Result, Schema } from "effect";

import { model, permissions, type Reader, readersOf } from "./Access.ts";
import { BranchHosts } from "./BranchHosts.ts";
import { matches, type Row } from "./BranchSettings.ts";
import type { Loaded } from "./Pack.ts";
import { access } from "./Read.ts";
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

interface Binding {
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

function registered(tx: Transaction, { name, id, entry, room, computer }: Binding) {
  return Result.gen(function* () {
    // Account for every revision, including a release at the very end of the stream.
    const entries = yield* Result.mapError(rows(tx, "processes/" + name), unavailable);
    const history = { read: () => ({ entries, next: Option.none() }) };
    const { holder, life } = yield* Result.mapError(
      ProcessLedger.registration(history, name, id),
      unavailable,
    );
    return (
      holder?.id === id &&
      holder.program === entry.name &&
      holder.version === entry.version &&
      holder.place === computer &&
      holder.room === room &&
      Match.valueTags(life.fate, {
        live: (live) => live.id === id,
        gone: () => false,
        down: () => false,
        owed: () => false,
      })
    );
  });
}

type Outcome =
  | {
      readonly sender: "denied";
      readonly push: "skipped";
      readonly failed: typeof Reader.Type;
      readonly reason: "membership" | "use";
    }
  | {
      readonly sender: "allowed";
      readonly push: "denied";
      readonly reason: "target" | "main" | "program" | "pattern";
    }
  | { readonly sender: "allowed"; readonly push: "allowed"; readonly relationship: Row };

function decide(tx: Transaction, b: Binding, ask: HostCommit.HostCommit, at: number) {
  return Result.gen(function* () {
    const { project, room, computer, senders, name, id, entry, request, attempt } = b;
    if (Option.isSome(tx.get(stream, attempt)))
      return yield* Result.fail(new BranchRefused({ reason: "duplicate" }));
    const {
      repository,
      on: { branch, parent, _tag: operation },
    } = ask;
    const saved = {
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
      repository,
      branch,
      operation,
      parent,
      at,
    };
    const save = (outcome: Outcome) =>
      Result.mapError(
        tx.append(stream, attempt, { type: "decision", body: { ...saved, ...outcome } }),
        unavailable,
      );
    const refuse = (outcome: Exclude<Outcome, { push: "allowed" }>) =>
      Result.flatMap(save(outcome), () => Result.fail(new BranchRefused({ reason: "denied" })));
    // Keep the failed name on this runner stream. The caller sees only a denial.
    for (const sender of senders) {
      const input = access(tx, project, [sender]);
      if (Result.isFailure(input) && input.failure.reason === "unavailable")
        return yield* Result.fail(unavailable(input.failure));
      if (Result.isFailure(input) || Result.isFailure(input.success.gate.check(room, "use")))
        return yield* refuse({
          sender: "denied",
          push: "skipped",
          failed: readersOf([sender])[0],
          reason: Result.isFailure(input) ? "membership" : "use",
        });
    }

    if (branch !== b.branch || repository !== b.repository)
      return yield* refuse({ sender: "allowed", push: "denied", reason: "target" });
    if (branch === "main")
      return yield* refuse({ sender: "allowed", push: "denied", reason: "main" });
    if (entry.name !== "/packs/fabrika/changerequest" || !(yield* registered(tx, b)))
      return yield* refuse({ sender: "allowed", push: "denied", reason: "program" });
    const subject = `program:${entry.name.slice("/packs/".length)}` as const;
    const relationship = b.relationships.find(
      (r) => r.subject === subject && matches(repository, r.object, branch),
    );
    if (relationship) {
      // The reviewed file alone supplies the facts. No editable tree relation grants a push.
      const checked = MayPush.checkIn(permissions.empty, subject, relationship.object, {
        contextual: [relationship],
      });
      if (Result.isSuccess(checked)) {
        yield* save({ sender: "allowed", push: "allowed", relationship });
        return checked.success;
      }
    }
    return yield* refuse({ sender: "allowed", push: "denied", reason: "pattern" });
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
      const proof = yield* Ledger.use((log) =>
        log.transaction((tx) => decide(tx, b, ask, at)),
      ).pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
      return yield* publish(ask, write).pipe(MayPush.provide(proof));
    });
  };
  return { commit };
}
export const BranchWrites = { bind };
