import { createHash } from "node:crypto";

import { Membership, ProjectId, Sender, Signed, SignIn } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Equal, Option, Result, Schema, Stream } from "effect";

import { grantOf, Prepared } from "./Preparation.ts";
import { access, storage, strict } from "./ProjectFile.ts";
import type { Rooms } from "./RoomFlow.ts";
import { commands, Decision } from "./Send.ts";
import { SendDoor } from "./Tree.ts";
import { stamped } from "./Writers.ts";

export const Binding = Schema.Struct({
  project: ProjectId,
  root: Process.Id,
  issuer: Process.Id,
  prefix: Schema.NonEmptyString,
  grant: Schema.NonEmptyString,
  sender: Sender.cases.computer,
});
export type Binding = typeof Binding.Type;
export const Submission = Schema.Struct({
  to: ProcessLedger.Addressed.fields.to,
  local: Program.DeliveryId,
  message: Schema.Json,
  agent: Schema.optionalKey(Sender.cases.agent),
});
export type Submission = typeof Submission.Type;
export const Reply = Schema.Union([
  Decision,
  Schema.TaggedStruct("pending", {}),
  Schema.TaggedStruct("failed", {
    reason: Schema.Literals(["unauthenticated", "invalid", "conflict", "unavailable", "denied"]),
  }),
]);

export const projectHost = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  computer: { project: ProjectId; place: typeof Process.Place.Type },
  root: typeof Process.Id.Type,
  programs: readonly Program.Any[],
  installation?: { readonly rooms: Rooms; readonly host: Schema.Json },
) {
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(RemoteLedger, ledger),
  );
  const project = computer.project;
  const view = Effect.gen(function* () {
    const current = yield* members.view.pipe(Effect.mapError(storage));
    if (Option.isNone(current) || current.value.id !== project) return yield* access();
    return current.value;
  });
  const registry = "os/computers";
  const history = (stream: string) =>
    Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(Effect.mapError(storage));
  const read = Schema.decodeUnknownEffect(Prepared, strict);

  // Rebuild this record on the original project host, never from a caller's claims.
  const binding = Effect.fnUntraced(function* (p: Prepared) {
    const grant = yield* grantOf(p);
    const current = yield* view;
    const sender = current.sender(p.key);
    if (
      p.project !== project ||
      Option.isNone(sender) ||
      !Sender.guards.computer(sender.value) ||
      sender.value.actsFor !== p.human
    )
      return yield* access();
    const changes = yield* history(Identity.STREAM);
    const index = changes.findIndex((row) => row.id === Identity.entryId(grant));
    const row = changes[index];
    const kept = yield* Schema.decodeUnknownEffect(Schema.Struct({ signed: Signed.Signed }))(
      row?.body,
    ).pipe(Effect.mapError(storage));
    if (Schema.encodeSync(Signed.Json)(kept.signed) !== p.grant) return yield* access();
    const prefix = createHash("sha256")
      .update(JSON.stringify(changes.slice(0, index + 1).map((x) => x.body)))
      .digest("hex");
    return Binding.make({
      project,
      root,
      prefix,
      issuer: p.issuer,
      grant: p.grant,
      sender: sender.value,
    });
  });
  const register = Effect.fnUntraced(function* (input: Prepared) {
    const p = yield* read(input).pipe(Effect.mapError(access));
    const grant = yield* grantOf(p);
    const author = (yield* view).key(grant.key);
    if (
      p.project !== project ||
      Option.isNone(author) ||
      author.value.kind !== "human" ||
      author.value.state._tag !== "in" ||
      author.value.human !== p.human ||
      p.issuer === root
    )
      return yield* access();
    const existing = yield* history(registry);
    for (const row of existing) {
      const saved = yield* read(row.body).pipe(Effect.mapError(storage));
      if (saved.key === p.key || saved.issuer === p.issuer) {
        if (!Equal.equals(p, saved)) return yield* access();
        return yield* binding(p);
      }
    }
    yield* members.submit(grant).pipe(Effect.mapError(access));
    const ready = yield* binding(p);
    const { runner } = yield* stamped(
      Context.make(Ledger, ledger),
      [ready.sender],
      installation?.host,
    ).pipe(Effect.scoped);
    yield* runner
      .append(
        registry,
        EntryId.make(p.key),
        { type: "prepared", body: p },
        { expectedRevision: Revision.make(existing.length) },
      )
      .pipe(Effect.mapError(storage));
    return ready;
  });
  const current = Effect.fnUntraced(function* (key: Prepared["key"]) {
    const row = (yield* history(registry)).find((entry) => entry.id === EntryId.make(key));
    if (!row) return yield* access();
    return yield* binding(yield* read(row.body).pipe(Effect.mapError(storage)));
  });
  const authenticate = Effect.fnUntraced(function* (
    proof: SignIn.Proof,
    challenge: SignIn.Challenge,
  ) {
    const sender = SignIn.check(yield* view, proof, challenge);
    if (Result.isFailure(sender) || !Sender.guards.computer(sender.success)) return yield* access();
    return yield* current(sender.success.key);
  });
  const submit = Effect.fnUntraced(function* (verified: Binding, request: Submission) {
    const { sender, issuer } = verified;
    const { agent, to, local, message } = request;
    if (agent && agent.actsFor !== sender.actsFor)
      return { _tag: "failed", reason: "unauthenticated" } as const;
    const chain = agent ? ([agent, sender] as const) : ([sender] as const);
    const { runner } = yield* stamped(Context.make(Ledger, ledger), chain, installation?.host);
    return yield* commands(
      runner,
      computer,
      chain,
      programs,
      issuer,
      undefined,
      installation?.rooms,
    )
      .submit(to, local, message)
      .pipe(
        Effect.provideService(SendDoor, SendDoor.bound(project, computer.place, chain)),
        Effect.catchTag("SendFailed", (error) =>
          Effect.succeed({ _tag: "failed", reason: error.reason } as const),
        ),
      );
  }, Effect.scoped);
  return { root, project, register, current, authenticate, submit };
});
export type ProjectHost = Effect.Success<ReturnType<typeof projectHost>>;
