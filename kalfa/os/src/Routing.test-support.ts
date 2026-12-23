import { expect } from "@effect/vitest";
import { type Sender } from "@kalfa/identity";
import { EntryId, type Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import * as Memory from "@kalfa/transport/memory";
import { Duration, Effect, Schema } from "effect";
import { Socket } from "effect/socket";

import { connect, gateway } from "./Connection.ts";
import { type Binding, type ProjectHost } from "./Gateway.ts";
import { SendDoor } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { room } from "./Project.test-support.ts";
import { routing } from "./Routing.ts";
import { id, read } from "./Send.test-support.ts";

export const wire = Effect.fnUntraced(function* (
  host: ProjectHost,
  rewrite?: (frame: string) => string,
) {
  const [client, server] = yield* Memory.pair;
  const socket = !rewrite
    ? server
    : Socket.make({
        reader: server.reader,
        writer: Effect.map(server.writer, (writer) => ({
          writeAll: writer.writeAll,
          write: (frame) =>
            writer.write(
              typeof frame === "string" && frame.includes('"answerCall"') ? rewrite(frame) : frame,
            ),
        })),
      });
  yield* Effect.forkScoped(
    Effect.scoped(gateway(host, socket, Duration.seconds(10))).pipe(Effect.ignore),
  );
  return client;
});

export const place = Process.Place.make("personal");
export const issue = <A, E, R>(
  calls: Pick<ReturnType<typeof routing>, "door">,
  action: Effect.Effect<A, E, R>,
) => Effect.provideService(action, SendDoor, calls.door);

export const network = Effect.fnUntraced(function* (draw: Parameters<typeof room>[0]) {
  const { f, a, b, host, prepared, second } = yield* room(draw);
  const left = yield* host.register(prepared);
  const right = yield* host.register(second);
  const project = { _tag: "project", project: f.project, root: f.root } as const;
  const personal = (binding: Binding) => ({ _tag: "personal", ...binding }) as const;
  const first = personal(left);
  const last = personal(right);
  const computer = { project: f.project, place };
  const mounts = [left, right].map((binding) => ({
    path: "/users/" + binding.sender.actsFor + "/computers/" + binding.issuer,
    binding,
  }));
  const links: Binding[] = [];
  const open = Effect.fnUntraced(function* (which: typeof a, rewrite?: (frame: string) => string) {
    const p = yield* which.home.saved;
    const link = yield* connect(yield* wire(host, rewrite), p, yield* which.home.signer(p));
    links.push(link.binding);
    return link;
  });
  const fact = (ledger: Ledger["Service"], body: Schema.Json & { readonly _tag: string }) =>
    ledger.append("processes/" + f.name, EntryId.make(crypto.randomUUID()), {
      type: body._tag,
      body,
    });
  const start = Effect.fnUntraced(function* (ledger: Ledger["Service"], room = "public") {
    const registration = id();
    const pid = Process.Pid.make(crypto.randomUUID());
    const life = {
      id: registration,
      process: f.name,
      journal: f.name + "#" + registration,
      program: "text",
      place,
    };
    yield* fact(ledger, {
      ...life,
      _tag: "starting",
      room,
      shutdown: 5,
      request: JSON.stringify(["app", registration]),
    });
    yield* fact(ledger, { ...life, _tag: "started", pid });
    return { to: { room, name: f.name, computer: place, id: registration }, pid };
  });
  const one = yield* start(a.ledger);
  const two = yield* start(b.ledger);
  const third = yield* f.start();
  const input = (to: typeof one.to, local = f.local) => ({
    to,
    local,
    message: { value: draw.id },
  });
  const make = (
    ledger: Ledger["Service"],
    binding: Binding,
    inputs: readonly (typeof one.to)[],
    agent?: typeof Sender.cases.agent.Type,
  ) =>
    routing({
      ledger,
      computer,
      root: binding.issuer,
      programs: f.programs,
      binding,
      inputs,
      mounts,
      senders: agent ? [agent, binding.sender] : [binding.sender],
    });
  const A = make(a.ledger, left, [one.to]);
  const B = make(b.ledger, right, [two.to]);
  const P = routing({
    ledger: f.ledger,
    computer: { project: f.project, place: f.computer },
    root: f.root,
    programs: f.programs,
    host,
    senders: [f.host],
  });
  const send = (
    calls: typeof A,
    owner: Parameters<typeof A.send>[0],
    to: typeof one.to,
    local = f.local,
  ) => issue(calls, calls.send(owner, input(to, local)));
  const status = (calls: typeof A, local = f.local) => issue(calls, calls.status(local));
  const accepted = Effect.fnUntraced(function* (calls: typeof A, local = f.local) {
    const state = yield* status(calls, local);
    expect(state).toMatchObject({ _tag: "decided", decision: { _tag: "accepted" } });
    return state;
  });
  const mail = (ledger: Ledger["Service"]) => read(ledger, f.inbox);
  const local = delivery("other" + draw.word);
  return {
    f,
    a,
    b,
    A,
    B,
    P,
    first,
    last,
    left,
    right,
    project,
    one,
    two,
    third,
    host,
    open,
    make,
    mounts,
    links,
    input,
    send,
    status,
    accepted,
    mail,
    local,
    start,
    fact,
  };
});

/** A job the project started itself, in place of the raw one a network begins with. */
export const register = Effect.fnUntraced(function* (
  n: Effect.Success<ReturnType<typeof network>>,
  room = "public",
) {
  const registration = id();
  const life = {
    process: n.f.name,
    id: registration,
    journal: n.f.name + "#" + registration,
    program: "text",
    place: n.f.computer,
    parent: { id: n.f.root, process: "root", pid: "root" },
  };
  yield* n.f.fact({
    ...life,
    _tag: "starting",
    room,
    shutdown: 1,
    request: JSON.stringify([JSON.stringify(["root", n.f.root]), registration]),
  });
  yield* n.f.runner.append("journal/" + life.journal, EntryId.make("opened:1"), {
    type: "opened",
    body: { record: { _tag: "opened", count: 1, id: "first" } },
  });
  const pid = id();
  yield* n.f.fact({ ...life, _tag: "started", pid });
  return { registration, pid };
});

/** The room a path leads to now, as the project tells a joined computer. */
export const pinOf = (
  host: { exchange: ProjectHost["exchange"] },
  binding: Binding,
  path: string,
) =>
  Effect.gen(function* () {
    const answer = yield* host.exchange(binding, { _tag: "openRoom", path });
    return answer._tag === "openedRoom" ? answer.read : yield* Effect.die(answer);
  });
