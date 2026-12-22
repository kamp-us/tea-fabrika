import { Change, HumanId, ProjectId, Sheet, Signed, type Signer } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { defaults, Ledger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process, type Program } from "@kalfa/program";
import { Effect, Layer, Option, Result, Schema, Stream } from "effect";

import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { membership } from "./MiniMember.ts";
import type { Personal, Prepared } from "./Preparation.ts";
import { laptop } from "./Project.test-support.ts";
import { shared } from "./RoomFlow.ts";
import { wire } from "./Routing.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { rules } from "./Writers.ts";

export type Key = Signer<never, never>;
export const key: Effect.Effect<Key> = Effect.gen(function* () {
  const label = Sheet.Label.make("test");
  const sheet = yield* Sheet.make(label);
  return Result.getOrThrow(Sheet.signer(sheet.words, label));
});
export const encoded = Schema.encodeSync(Signed.Json);

/**
 * A Ledger with the rules `node.ts` gives the installed project, and no others. Nothing here checks membership at an
 * append, so a law about order can't pass on a part the product leaves out.
 */
export const installed = (programs: readonly Program.Any[] = []) => {
  const admitted = rules([...programs, shared.program]);
  return Ledger.pipe(
    Effect.provide(Memory.layer(defaults, admitted.list).pipe(Layer.provide(admitted.layer))),
  );
};
export const all = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
  const names = yield* Stream.runCollect(ledger.streams(""));
  return (yield* Effect.forEach(names, (name) => read(ledger, name)))
    .flat()
    .sort((a, b) => a.position - b.position);
});
/** The same history on a new installed Ledger, so each place in an order starts from the same saved work. */
export const copy = Effect.fnUntraced(function* (
  from: Ledger["Service"],
  programs: readonly Program.Any[] = [],
) {
  const to = yield* installed(programs);
  for (const { stream, id, type, body, metadata } of yield* all(from))
    yield* to.append(stream, id, { type, body, metadata });
  return to;
});
/** Runs `act` once, just before the Ledger call at place `at`. A place past the last call leaves it to the caller. */
export const interposed = (
  ledger: Ledger["Service"],
  at: number,
  act: Effect.Effect<unknown, unknown>,
) => {
  let seen = 0;
  let armed = false;
  let ran = false;
  const once = Effect.suspend(() => {
    ran = true;
    return Effect.asVoid(Effect.orDie(act));
  });
  const turn = Effect.suspend(() => (armed && seen++ === at ? once : Effect.void));
  return {
    arm: () => {
      armed = true;
    },
    /** Whether the work ended before that place came. */
    past: () => !ran,
    finish: Effect.suspend(() => (ran ? Effect.void : once)),
    ledger: Ledger.of({
      ...ledger,
      transaction: (step) => Effect.andThen(turn, ledger.transaction(step)),
      append: (...args) => Effect.andThen(turn, ledger.append(...args)),
      read: (...args) => Stream.unwrap(Effect.as(turn, ledger.read(...args))),
    }),
  };
};
/** Every place in turn, until the work ends before the place comes. */
export const everyPlace = Effect.fnUntraced(function* <E, R>(
  run: (at: number) => Effect.Effect<boolean, E, R>,
) {
  let at = 0;
  while (!(yield* run(at))) at++;
  return at;
});

interface Laptop {
  readonly home: Personal;
  readonly prepared: Prepared;
}
export type Draw = { id: number; word: number; order: boolean };
/** `a` created the project. The rest came by an invite. Each person has as many devices as asked, one computer on each. */
export const world = Effect.fnUntraced(function* (draw: Draw, counts: Record<string, number>) {
  const project = ProjectId.make("p" + draw.id);
  const root = id();
  const ledger = yield* installed();
  const members = yield* membership(ledger);
  const submit = Effect.fnUntraced(function* (change: Change.Change, signer: Key) {
    return yield* members.submit(yield* Signed.make(change, signer));
  });
  const command = yield* key;
  const devices: { human: HumanId; device: Key }[] = [];
  const [creator] = Object.keys(counts);
  const main = yield* key;
  const invited = Effect.fnUntraced(function* (
    human: HumanId,
    brings: "newHuman" | "sameHuman" = "newHuman",
  ) {
    const device = yield* key;
    const invite = yield* key;
    yield* submit(
      Change.Invited.make({ project, human, invite: invite.key, brings: { _tag: brings } }),
      main,
    );
    yield* members.submit(
      yield* Signed.accept({ project, kind: "human", sheet: (yield* key).key }, device, invite),
    );
    yield* submit(
      Change.Granted.make({ project, key: device.key, kind: "human", invite: invite.key }),
      main,
    );
    return device;
  });
  for (const [name, count] of Object.entries(counts)) {
    const human = HumanId.make(name);
    let first = main;
    if (name === creator) {
      const sheet = (yield* key).key;
      yield* submit(Change.Created.make({ project, human, device: main.key, sheet }), main);
      yield* submit(Change.Granted.make({ project, key: command.key, kind: "command" }), main);
    } else first = yield* invited(human);
    devices.push({ human, device: first });
    for (let n = 1; n < count; n++) {
      const device = yield* key;
      yield* submit(Change.Granted.make({ project, key: device.key, kind: "human" }), first);
      devices.push({ human, device });
    }
  }
  const open = (source: Ledger["Service"] = ledger, messageBytes?: number) =>
    projectHost(
      source,
      {
        project,
        place: Process.Place.make("mini"),
        ...(messageBytes === undefined ? {} : { messageBytes }),
      },
      root,
      [],
    );
  const host = yield* open();
  let number = 0;
  const add = Effect.fnUntraced(function* (human: HumanId, device: Key) {
    const { home, ledger } = yield* laptop(human);
    const prepared = yield* home.prepare(project, human, device);
    const binding = yield* host.register(prepared);
    return { human, device, home, ledger, prepared, binding, number: ++number };
  });
  const computers = yield* Effect.forEach(draw.order ? devices : devices.toReversed(), (each) =>
    add(each.human, each.device),
  );
  const enter = Effect.fnUntraced(function* (on: typeof host, { home, prepared }: Laptop) {
    return yield* connect(yield* wire(on), prepared, yield* home.signer(prepared));
  });
  const revoke = Effect.fnUntraced(function* (named: string, signer: Key, scope = project) {
    const change = Change.Revoked.make({
      project: scope,
      key: Schema.decodeUnknownSync(Id)(named),
    });
    return encoded(yield* Signed.make(change, signer));
  });
  const view = Effect.map(members.view, Option.getOrThrow);
  const isIn = (key: string) =>
    Effect.map(view, (now) => now.keys.some((k) => k.id === key && k.state._tag === "in"));
  const of = (human: string) => computers.filter((c) => c.human === human);
  return {
    project,
    root,
    ledger,
    members,
    command,
    host,
    open,
    computers,
    of,
    add,
    enter,
    submit,
    invited,
    revoke,
    view,
    isIn,
    changes: (source = ledger) => read(source, Identity.STREAM),
  };
});
const Id = Change.Revoked.fields.key;
export type World = Effect.Success<ReturnType<typeof world>>;
export type Computer = Effect.Success<ReturnType<World["add"]>>;
type Link = Effect.Success<ReturnType<World["enter"]>>;

export const list = Effect.fnUntraced(function* (link: Link) {
  const reply = yield* link.exchange({ _tag: "computers" });
  if (reply._tag !== "computers") return yield* Effect.die(new Error("no list: " + reply._tag));
  return reply.computers;
});
/** Sends one signed removal the way a laptop does. A refusal of the connection itself reads as `failed`. */
export const remove = Effect.fnUntraced(function* (link: Link, number: number, revoked: string) {
  const reply = yield* link.exchange({ _tag: "removeComputer", number, revoked });
  return reply._tag === "computerRemoval" ? reply.result : reply._tag;
});
/** The whole act: read the list, sign what it says leaves, send it. */
export const removes = Effect.fnUntraced(function* (
  w: World,
  link: Link,
  by: Computer,
  number: number,
) {
  const row = (yield* list(link)).find((each) => each.number === number);
  if (!row?.removal) return yield* Effect.die(new Error("no removal offered"));
  return yield* remove(link, number, yield* w.revoke(row.removal.key, by.device));
});
