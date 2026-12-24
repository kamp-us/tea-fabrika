import { expect } from "@effect/vitest";
import {
  AgentId,
  AgentName,
  Change,
  HumanId,
  Membership,
  ProjectId,
  Sender,
  Sheet,
  Signed,
  SignIn,
} from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Door } from "@kalfa/kernel";
import {
  defaults,
  EntryId,
  Ledger,
  LedgerMiddleware,
  type NewEntry,
  RemoteLedger,
} from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, type Program } from "@kalfa/program";
import type { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Layer, Option, Result, Schema } from "effect";

import { Tree, SendDoor, treeAdmissions, type TreeRefused } from "./index.ts";
import { rules } from "./Writers.ts";

const number = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999999 })),
);
export const draws = { id: number, word: number, order: Arbitrary.schema(Schema.Boolean) };
export const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) } };

export const key = Effect.fnUntraced(function* (name: string) {
  const label = Sheet.Label.make(name);
  const sheet = yield* Sheet.make(label);
  return Result.getOrThrow(Sheet.signer(sheet.words, label));
});

export const refused = Effect.fnUntraced(function* <A>(
  answer: Effect.Effect<A, TreeRefused>,
  reason: TreeRefused["reason"],
) {
  const failure = yield* Effect.flip(answer);
  expect(failure.reason).toBe(reason);
  expect(failure).not.toHaveProperty("entries");
  expect(failure).not.toHaveProperty("rooms");
  return failure;
});

const treeFixture = Effect.fnUntraced(function* (
  draw: {
    id: number;
    word: number;
    order: boolean;
  },
  programs: readonly Program.Any[] = [],
  mayStop?: ProcessLedger.MayStop,
  resolve?: Parameters<typeof rules>[2],
  /** A project host's ledger, which its own runner writes too. It has the rules of its processes, and not the members' own. */
  hosted = false,
) {
  const project = ProjectId.make("p" + draw.id);
  const computer = Process.Place.make("place:" + draw.word);
  const owner = HumanId.make("a" + draw.id);
  const device = yield* key("device");
  const install = yield* key("install");
  const admitted = treeAdmissions(project, install.key);
  const inputs = rules(programs, mayStop, resolve);
  const ledger = yield* Ledger.pipe(
    Effect.provide(
      Memory.layer(defaults, [...(hosted ? [] : admitted.list), ...inputs.list]).pipe(
        Layer.provide(Layer.merge(admitted.layer, inputs.layer)),
      ),
    ),
  );
  inputs.install(ledger);
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(RemoteLedger, ledger),
  );
  const submit = (change: Change.Change, signer = device) =>
    Signed.make(change, signer).pipe(Effect.flatMap((signed) => members.submit(signed)));
  const login = Effect.fnUntraced(function* (client: typeof install, signer = device) {
    yield* submit(Change.Granted.make({ project, key: client.key, kind: "command" }), signer);
    const challenge = SignIn.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
    const proof = yield* SignIn.prove(project, challenge, client);
    const sender = Result.getOrThrow(
      SignIn.check(Option.getOrThrow(yield* members.view), proof, challenge),
    );
    if (!Sender.guards.command(sender))
      return yield* Effect.die(new Error("command sign-in failed"));
    return sender;
  });
  yield* submit(
    Change.Created.make({
      project,
      human: owner,
      device: device.key,
      sheet: (yield* key("recovery")).key,
    }),
  );
  const host = yield* login(install);
  const bind = (senders: readonly Sender[], source = ledger, id = project, place = computer) =>
    Effect.all({ tree: Tree, door: Door, sendDoor: SendDoor }).pipe(
      Effect.provide(Tree.layer({ project: id, computer: place, senders })),
      Effect.provideService(Ledger, source),
    );
  const browser = (senders: readonly Sender[] = [host], source = ledger) =>
    bind(senders, source).pipe(Effect.map((result) => result.tree));
  const room = "r" + draw.id;
  const name = "v(" + draw.word + ")";
  const path = "/public/" + name;
  const me = "human:" + owner;
  let serial = 0;
  const send = Effect.fnUntraced(function* (
    stream: string,
    entry: NewEntry,
    caller: Sender = host,
    scope = project,
  ) {
    const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
      Effect.provide(Identity.stamp),
      Effect.provideService(Identity.Senders, Effect.succeed([caller])),
    );
    return yield* ledger.append(
      stream,
      EntryId.make("event-" + serial++),
      stamp({ ...entry, metadata: { tree: { project: scope, sentAt: draw.id } } }),
    );
  });
  const change = (body: Schema.Json, caller: Sender = host, scope = project) =>
    send(Tree.stream, { type: "changed", body }, caller, scope);
  const add = (
    parent: string,
    id: string,
    name: string,
    access: "own" | "inherited" = "inherited",
  ) => change({ _tag: "added", parent, entry: { kind: "room", id, name }, access });
  const fact = (
    object: string,
    relation: string,
    subject: string,
    type: Permissions.Change["type"] = "Write",
    caller: Sender = host,
  ) => send(Permissions.STREAM, { type, body: { object, relation, subject } }, caller);
  const grant = (
    room: string,
    relation: string,
    subject = me,
    type: Permissions.Change["type"] = "Write",
    caller: Sender = host,
  ) => fact("room:" + room, relation, subject, type, caller);
  const seal = (room: string, subject = me) => grant(room, "owner", subject, "First");
  const setup = Effect.fnUntraced(function* (room: string) {
    for (const relation of ["reader", "writer", "user"]) yield* grant(room, relation, me);
    yield* seal(room);
  });
  const base = {
    device,
    members,
    submit,
    key,
    login,
    project,
    computer,
    owner,
    ledger,
    host,
    room,
    name,
    path,
    me,
    bind,
    browser,
    change,
    send,
    add,
    grant,
    fact,
    setup,
    seal,
  };
  const enroll = Effect.gen(function* () {
    const member = HumanId.make("b" + draw.word);
    const them = "human:" + member;
    const other = yield* key("other");
    const invite = yield* key("invite");
    const recovery = yield* key("sheet");
    yield* submit(
      Change.Invited.make({
        project,
        human: member,
        invite: invite.key,
        brings: { _tag: "newHuman" },
      }),
    );
    yield* members.submit(
      yield* Signed.accept({ project, kind: "human", sheet: recovery.key }, other, invite),
    );
    yield* submit(
      Change.Granted.make({ project, key: other.key, kind: "human", invite: invite.key }),
    );
    const guest = yield* login(yield* key("guest"), other);
    const summon = Effect.gen(function* () {
      const agent = { name: AgentName.make("helper"), id: AgentId.make("agent:" + draw.id) };
      yield* submit(Change.Joined.make({ project, agent }), other);
      return Sender.cases.agent.make({ ...agent, actsFor: member });
    });
    return {
      ...base,
      other,
      recovery,
      member,
      guest,
      them,
      browser: (senders: readonly Sender[] = [guest], source = ledger) => browser(senders, source),
      grant: (
        room: string,
        relation: string,
        subject = them,
        type?: Permissions.Change["type"],
        caller?: Sender,
      ) => grant(room, relation, subject, type, caller),
      summon,
      leave: (agent: AgentId) => submit(Change.Left.make({ project, agent }), other),
      neighbor: login(yield* key("neighbor"), other),
      revoke: submit(Change.Revoked.make({ project, key: guest.key }), other),
      /** Every device of the guest goes out, so only the recovery sheet is left. */
      evict: submit(Change.Revoked.make({ project, key: other.key })),
    };
  });
  return { base, enroll };
});

export const ownerFixture = (...args: Parameters<typeof treeFixture>) =>
  treeFixture(...args).pipe(Effect.map(({ base }) => base));

export const fixture = (...args: Parameters<typeof treeFixture>) =>
  treeFixture(...args).pipe(Effect.flatMap(({ enroll }) => enroll));
