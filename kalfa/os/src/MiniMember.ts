import {
  Change,
  Device,
  HumanId,
  KeyId,
  Membership,
  ProjectId,
  Sender,
  Signed,
  SignIn,
} from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import * as Memory from "@kalfa/identity/memory";
import { EntryId, type Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import { Effect, Equal, Option, Result, Schema, Stream } from "effect";

import { Binding, type ProjectHost } from "./Gateway.ts";
import { grantOf, Prepared } from "./Preparation.ts";
import { access, failed, storage, strict } from "./ProjectFile.ts";
import { Call } from "./RoutingLedger.ts";

const a = HumanId.make("a");
const b = HumanId.make("b");
const base = { project: ProjectId };
const text = Schema.NonEmptyString;
export const Setup = Schema.TaggedUnion({
  project: { ...base, command: KeyId },
  candidate: { ...base, invite: KeyId, device: KeyId },
  invitation: { ...base, created: text, command: text, invited: text },
  answer: { ...base, accepted: text, computer: Prepared },
  members: { ...base, granted: text, computer: Prepared },
  recipient: { binding: Binding, to: Call.fields.to },
  remove: { ...base, revoked: text },
});
type Request = typeof Setup.cases.project.Type;
type Candidate = typeof Setup.cases.candidate.Type;
type Invitation = typeof Setup.cases.invitation.Type;
type Answer = typeof Setup.cases.answer.Type;

export const transfer = <T extends keyof typeof Setup.cases>(tag: T, value: string) =>
  Schema.decodeUnknownEffect(
    Schema.fromJsonString(Setup.cases[tag]),
    strict,
  )(value).pipe(Effect.mapError(failed("file")));

export const saved = (ledger: Ledger["Service"], name: string) =>
  Stream.runHead(ledger.read("os/mini/" + name, Revision.make(0))).pipe(
    Effect.mapError(storage),
    Effect.map(Option.map((row) => row.body)),
  );
export const pin = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  name: string,
  value: Schema.Json,
) {
  const prior = yield* saved(ledger, name);
  if (Option.isSome(prior)) {
    if (!Equal.equals(prior.value, value)) return yield* access();
    return;
  }
  yield* ledger
    .append(
      "os/mini/" + name,
      EntryId.make("saved"),
      { type: "setup", body: value },
      { expectedRevision: Revision.make(0) },
    )
    .pipe(Effect.mapError(storage));
});

const encode = Schema.encodeSync(Signed.Json);
export const signed = Effect.fnUntraced(function* (value: string) {
  const item = yield* Schema.decodeUnknownEffect(
    Signed.Json,
    strict,
  )(value).pipe(Effect.mapError(access));
  if (encode(item) !== value) return yield* access();
  return item;
});
export const sign = Effect.fnUntraced(function* (change: Change.Change) {
  return encode(yield* Signed.make(change, yield* Device).pipe(Effect.mapError(access)));
});
export const invite = Effect.fnUntraced(function* (
  request: Request,
  candidate: Candidate,
  sheet: KeyId,
) {
  const { project, command } = request;
  if (candidate.project !== project) return yield* access();
  return Setup.cases.invitation.make({
    project,
    created: yield* sign(
      Change.Created.make({ project, human: a, device: (yield* Device).key, sheet }),
    ),
    command: yield* sign(Change.Granted.make({ project, key: command, kind: "command" })),
    invited: yield* sign(
      Change.Invited.make({
        project,
        human: b,
        invite: candidate.invite,
        brings: { _tag: "newHuman" },
      }),
    ),
  });
});

// Verify each prefix with Identity before signing the next change. Nothing in
// this temporary view is ever a source of permission on either laptop.
const verify = Effect.fnUntraced(function* (items: readonly Signed.Signed[]) {
  const members = yield* Membership.make.pipe(Effect.provide(Memory.layer));
  for (const item of items) yield* members.submit(item).pipe(Effect.mapError(access));
});
const prefix = Effect.fnUntraced(function* (request: Request, invitation: Invitation) {
  const { project } = request;
  const created = yield* signed(invitation.created);
  const command = yield* signed(invitation.command);
  const invited = yield* signed(invitation.invited);
  const start = Change.read(created.body);
  const offer = Change.read(invited.body);
  if (
    invitation.project !== project ||
    Result.isFailure(start) ||
    start.success._tag !== "created" ||
    start.success.project !== project ||
    start.success.human !== a ||
    command.body !==
      Change.text(Change.Granted.make({ project, key: request.command, kind: "command" })) ||
    Result.isFailure(offer) ||
    offer.success._tag !== "invited" ||
    offer.success.human !== b ||
    offer.success.brings._tag !== "newHuman"
  )
    return yield* access();
  const changes = [created, command, invited];
  yield* verify(changes);
  return { changes, author: created.key, invite: offer.success.invite };
});
export const answer = Effect.fnUntraced(function* (
  request: Request,
  candidate: Candidate,
  invitation: Invitation,
  computer: Prepared,
  sheet: KeyId,
  token: Device["Service"],
) {
  const { project } = request;
  const device = yield* Device;
  const offer = yield* prefix(request, invitation);
  if (
    candidate.project !== project ||
    computer.project !== project ||
    computer.human !== b ||
    computer.author !== device.key ||
    candidate.device !== device.key ||
    candidate.invite !== token.key ||
    offer.invite !== token.key
  )
    return yield* access();
  const accepted = yield* Signed.accept({ project, kind: "human", sheet }, device, token).pipe(
    Effect.mapError(access),
  );
  return Setup.cases.answer.make({ project, computer, accepted: encode(accepted) });
});
export const finish = Effect.fnUntraced(function* (
  request: Request,
  candidate: Candidate,
  invitation: Invitation,
  answer: Answer,
  computer: Prepared,
) {
  const { project } = request;
  const offer = yield* prefix(request, invitation);
  const accepted = yield* signed(answer.accepted);
  if (
    candidate.project !== project ||
    candidate.invite !== offer.invite ||
    candidate.device !== accepted.key ||
    answer.project !== project ||
    answer.computer.author !== candidate.device ||
    answer.computer.human !== b ||
    answer.computer.project !== project ||
    offer.author !== (yield* Device).key
  )
    return yield* access();
  yield* verify([...offer.changes, accepted]);
  const granted = yield* sign(
    Change.Granted.make({
      project,
      key: candidate.device,
      kind: "human",
      invite: candidate.invite,
    }),
  );
  const record = Setup.cases.members.make({ project, computer, granted });
  yield* checkChain(request, invitation, answer, record);
  return record;
});
export const checkChain = Effect.fnUntraced(function* (
  request: Request,
  invitation: Invitation,
  answer: Answer,
  members: typeof Setup.cases.members.Type,
) {
  const { project } = request;
  const { changes, author, invite } = yield* prefix(request, invitation);
  const accepted = yield* signed(answer.accepted);
  const granted = yield* signed(members.granted);
  const first = members.computer;
  const second = answer.computer;
  if (
    answer.project !== project ||
    members.project !== project ||
    first.project !== project ||
    second.project !== project ||
    first.human !== a ||
    second.human !== b ||
    first.author !== author ||
    second.author !== accepted.key ||
    first.issuer === second.issuer ||
    first.key === second.key ||
    granted.key !== author ||
    granted.body !==
      Change.text(Change.Granted.make({ project, key: accepted.key, kind: "human", invite }))
  )
    return yield* access();
  const chain = [...changes, accepted, granted];
  yield* verify([...chain, yield* grantOf(first), yield* grantOf(second)]);
  return chain;
});

export const membership = (ledger: Ledger["Service"]) =>
  Membership.make.pipe(Effect.provide(Identity.layer), Effect.provideService(RemoteLedger, ledger));
export const submit = Effect.fnUntraced(function* (
  members: Membership["Service"],
  changes: readonly Signed.Signed[],
  command: Device["Service"],
) {
  for (const change of changes) yield* members.submit(change).pipe(Effect.mapError(access));
  const view = yield* members.view.pipe(Effect.mapError(storage));
  if (Option.isNone(view)) return yield* access();
  const challenge = yield* Identity.signIn.issue;
  const proof = yield* SignIn.prove(view.value.id, challenge, command).pipe(
    Effect.mapError(access),
  );
  const sender = SignIn.check(view.value, proof, challenge);
  if (
    Result.isFailure(sender) ||
    !Sender.guards.command(sender.success) ||
    sender.success.actsFor !== a
  )
    return yield* access();
  return sender.success;
});
export const Bindings = Schema.Struct({ a: Binding, b: Binding });
type Earlier = {
  readonly members: Membership["Service"];
  readonly bindings: typeof Bindings.Type;
};
// A removed computer can't register again. It keeps the binding saved when it
// did, which only names its old calls. Sign-in still reads current membership.
const bound = Effect.fnUntraced(function* (
  host: Pick<ProjectHost, "register" | "root">,
  p: Prepared,
  members: Membership["Service"],
  saved: Binding,
) {
  const view = yield* members.view.pipe(Effect.mapError(storage));
  const key = Option.flatMap(view, (project) => project.key(p.key));
  if (Option.isNone(key) || key.value.state._tag === "in") {
    const now = yield* host.register(p);
    if (!Equal.equals(now, saved)) return yield* access();
    return now;
  }
  const { project, root, issuer, grant, sender } = saved;
  if (
    project !== p.project ||
    root !== host.root ||
    issuer !== p.issuer ||
    grant !== p.grant ||
    sender.key !== p.key
  )
    return yield* access();
  return saved;
});
export const join = Effect.fnUntraced(function* (
  host: Pick<ProjectHost, "register" | "root">,
  first: Prepared,
  second: Prepared,
  earlier?: Earlier,
) {
  const open = (p: Prepared, side: "a" | "b") =>
    earlier ? bound(host, p, earlier.members, earlier.bindings[side]) : host.register(p);
  const a = yield* open(first, "a");
  const b = yield* open(second, "b");
  if (
    a.sender.actsFor !== first.human ||
    b.sender.actsFor !== second.human ||
    a.issuer === b.issuer ||
    a.sender.key === b.sender.key
  )
    return yield* access();
  return { a, b };
});
export const removal = Effect.fnUntraced(function* (
  members: Membership["Service"],
  p: Prepared,
  value: string,
) {
  const revoked = yield* signed(value);
  if (
    revoked.key !== p.author ||
    revoked.body !== Change.text(Change.Revoked.make({ project: p.project, key: p.key }))
  )
    return yield* access();
  yield* members.submit(revoked).pipe(Effect.mapError(access));
});
