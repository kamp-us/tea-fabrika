import { Change, HumanId, Membership, ProjectId, Sheet, Signed, SignIn } from "@kalfa/identity";
import * as Memory from "@kalfa/identity/memory";
import * as Ledger from "@kalfa/ledger/memory";
import * as Store from "@kalfa/permissions/memory";
import { Process, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Layer, Option, Result, Schema } from "effect";

import { model } from "./index.ts";

const number = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999999 })),
);
export const draws = { room: number, name: number, id: number };
export const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 15 }) } };

const signWith = Effect.fnUntraced(function* (name: string) {
  const label = Sheet.Label.make(name);
  const sheet = yield* Sheet.make(label);
  return Result.getOrThrow(Sheet.signer(sheet.words, label));
});

const members = Membership.layer.pipe(Layer.provide(Memory.layer));
export const empty = Membership.pipe(Effect.provide(members));

export const fixture = Effect.fnUntraced(function* (draw: {
  room: number;
  name: number;
  id: number;
}) {
  const membership = yield* empty;
  const device = yield* signWith("device");
  const recovery = yield* signWith("sheet");
  const client = yield* signWith("client");
  const project = ProjectId.make("project" + draw.room);
  const human = HumanId.make("member" + draw.name);
  const submit = (change: Change.Change, members = membership) =>
    Signed.make(change, device).pipe(Effect.flatMap((signed) => members.submit(signed)));
  const create = (id: ProjectId, members = membership) =>
    submit(
      Change.Created.make({ project: id, human, device: device.key, sheet: recovery.key }),
      members,
    );
  const authorize = Effect.fnUntraced(function* (
    signer: typeof client,
    id: ProjectId,
    members: typeof membership,
  ) {
    yield* submit(Change.Granted.make({ project: id, key: signer.key, kind: "command" }), members);
    const challenge = SignIn.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
    const proof = yield* SignIn.prove(id, challenge, signer);
    return Result.getOrThrow(
      SignIn.check(Option.getOrThrow(yield* members.view), proof, challenge),
    );
  });
  yield* create(project);
  const caller = yield* authorize(client, project, membership);
  const room = "r" + draw.room;
  const grant = (who: string, where: string) =>
    Store.layer(model, [{ subject: `human:${who}`, relation: "user", object: `room:${where}` }]);
  return {
    membership,
    anotherCaller: Effect.gen(function* () {
      return yield* authorize(yield* signWith("second"), project, membership);
    }),
    anotherProject: Effect.gen(function* () {
      const id = ProjectId.make(project + "other");
      const members = yield* empty;
      yield* create(id, members);
      return {
        installed: { project: id, room, caller: yield* authorize(client, id, members) },
        membership: members,
      };
    }),
    window: Effect.gen(function* () {
      const other = yield* signWith("window");
      yield* submit(Change.Granted.make({ project, key: other.key, kind: "window" }));
      return other.key;
    }),
    installed: { project, room, caller },
    revoke: submit(Change.Revoked.make({ project, key: client.key })),
    grant,
    access: grant(human, room),
    services: Layer.mergeAll(
      Layer.succeed(Membership, membership),
      grant(human, room),
      Ledger.layer(),
    ),
    request: {
      name: Process.Name.make("test/" + draw.name),
      id: Program.DeliveryId.make("req:" + draw.id),
    },
  };
});
