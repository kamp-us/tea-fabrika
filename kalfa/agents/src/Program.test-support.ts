import { generateKeyPairSync, sign } from "node:crypto";

import {
  AgentId,
  AgentName,
  Change,
  HumanId,
  KeyId,
  Membership,
  ProjectId,
  Signed,
  type Signer,
} from "@kalfa/identity";
import * as MembershipLedger from "@kalfa/identity/ledger";
import { Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";
import { SupervisorMemory } from "@kalfa/program/memory";
import { Context, Effect, Layer, Option, Schedule, Schema, Stream } from "effect";

import { make, supervise, Turns, operation } from "./program.ts";

const part = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,30}$/u));
export const inputs = {
  human: part,
  name: part,
  id: AgentId,
  n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100000 })),
  text: Schema.String,
};
export const runs = { arbitrary: { runs: 12 } };

const signer = (): Signer<never, never> => {
  const pair = generateKeyPairSync("ed25519");
  const bytes = pair.publicKey.export({ format: "der", type: "spki" });
  return {
    key: KeyId.make("ed25519:" + bytes.subarray(-32).toString("base64url")),
    sign: (bytes) => Effect.sync(() => sign(null, bytes, pair.privateKey)),
  };
};
export const first = signer();
export const second = signer();
const invite = signer();
const sheet = signer();
const otherSheet = signer();

const members = Membership.layer.pipe(Layer.provide(MembershipLedger.layer));
export const services = Layer.mergeAll(
  Layer.succeed(
    Turns,
    Turns.of({
      contract: operation,
      call: () => Effect.die("unexpected turn"),
      retire: () => Effect.void,
    }),
  ),
  members,
  JournalLedger.layer(),
  SupervisorMemory.layer,
  Process.layerMemory(),
).pipe(Layer.provideMerge(Memory.layer()));

export const membership = (book: RemoteLedger["Service"]) =>
  Layer.build(Layer.fresh(members).pipe(Layer.provide(Layer.succeed(RemoteLedger, book)))).pipe(
    Effect.map(Context.get(Membership)),
  );

export const rows = (stream: string) =>
  Effect.flatMap(Ledger, (book) => Stream.runCollect(book.read(stream, Revision.make(0))));
export const changes = rows(MembershipLedger.STREAM);
export const view = Effect.flatMap(Membership, (service) =>
  service.view.pipe(Effect.map(Option.getOrThrow)),
);
export const program = supervise(Schedule.spaced("1 second"));
export const calls = (
  who = first,
  caller?: Parameters<Process["Service"]["startChild"]>[1]["caller"],
) => make({ signer: who, error: Schema.Never, program, caller });

export const setup = Effect.fnUntraced(function* (draw: {
  human: string;
  name: string;
  n: number;
  text: string;
}) {
  const process = yield* Process;
  const members = yield* Membership;
  const book = yield* Ledger;
  const project = ProjectId.make("p" + draw.n);
  const human = HumanId.make(draw.human);
  const name = AgentName.make(draw.name);
  const request = {
    project,
    name,
    harness: "first",
    model: { typed: draw.text, resolved: "resolved:" + draw.text },
    effort: { typed: null, resolved: null },
  };
  yield* members.submit(
    yield* Signed.make(
      Change.Created.make({
        project,
        human,
        device: first.key,
        sheet: sheet.key,
      }),
      first,
    ),
  );
  const other = HumanId.make("b" + human);
  const addOther = Effect.gen(function* () {
    yield* members.submit(
      yield* Signed.make(
        Change.Invited.make({
          project,
          human: other,
          invite: invite.key,
          brings: { _tag: "newHuman" },
        }),
        first,
      ),
    );
    yield* members.submit(
      yield* Signed.accept({ project, kind: "human", sheet: otherSheet.key }, second, invite),
    );
    yield* members.submit(
      yield* Signed.make(
        Change.Granted.make({
          project,
          kind: "human",
          key: second.key,
          invite: invite.key,
        }),
        first,
      ),
    );
  });
  const address = Process.Name.make(human + "/" + name);
  return { process, members, book, human, other, request, address, addOther, ...calls() };
});
