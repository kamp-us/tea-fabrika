import { expect } from "@effect/vitest";
import { type Sender } from "@kalfa/identity";
import type { ControlRequest, PauseRequest } from "@kalfa/kernel";
import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, type Program } from "@kalfa/program";
import { JournalLedger, type ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { type Array, Context, Effect, Layer, Result, type Schema } from "effect";

import { approvals, line } from "./Control.test-support.ts";
import { controls } from "./Control.ts";
import { none } from "./Given.test-support.ts";
import { SendDoor } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { id } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { fixture } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

type To = PauseRequest["to"];
type Action = PauseRequest["_tag"];
export const nameOf = Process.Name.make;
export const request = (to: To, _tag: Action, local: string, name = to.name): PauseRequest => ({
  to,
  name,
  _tag,
  local: delivery(local),
});
export const command = (ask: PauseRequest) => ask._tag + " @" + ask.name;
export const lab = Effect.fnUntraced(function* (
  draw: Parameters<typeof fixture>[0],
  programs: readonly Program.Any[] = [],
  versions: ReadonlyMap<Program.Any, string> = new Map(),
) {
  let mayStop: ProcessLedger.MayStop = () => Result.fail("closed");
  const f = yield* fixture(draw, [...programs, shared.program], (...args) => mayStop(...args));
  const root = id();
  const home = { place: f.computer, project: f.project };
  const book = approvals();
  let serial = 0;
  const connect = Effect.fnUntraced(function* (
    chain: Array.NonEmptyReadonlyArray<Sender> = [f.guest],
    source = f.ledger,
  ) {
    const raw = Context.make(Ledger, source);
    const { runner, client } = yield* stamped(raw, chain);
    const bound = yield* controls(home, chain, book.authority);
    mayStop = bound.mayStop;
    const submit = bound.forRunner(runner, root);
    const act = (ask: PauseRequest) => submit(command(ask), draw.order ? "exec" : "prompt", ask);
    const stop = (to: ControlRequest["to"]) => {
      const ask = {
        action: "stop",
        to,
        confirmation: "confirm-" + ++serial,
        local: delivery("stop-" + serial),
      } as const;
      book.approve(ask, chain);
      return submit(line(ask), "prompt", ask);
    };
    const inspect = (to: To, name = to.name) => bound.inspect(runner, root, { to, name });
    const control = (to: To, action: Action, name = to.name) =>
      act(request(to, action, "choice-" + ++serial, name));
    const rooms = roomHost(
      { build: undefined, computer: home, programs, versions },
      runner,
      root,
      raw,
    );
    const p = commands(runner, home, chain, rooms.programs, root, raw, rooms);
    const { sendDoor } = yield* f.bind(chain);
    const send = (to: To, key: string, body: Schema.Json) =>
      p.submit(to, delivery(key), body).pipe(
        Effect.provideService(SendDoor, sendDoor),
        Effect.tap((answer) => Effect.sync(() => expect(answer._tag).toBe("accepted"))),
      );
    const open = rooms
      .recover(p.sendFrom, p.scripts, none)
      .pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
      );
    return { runner, client, act, submit, stop, control, inspect, send, open, commands: p };
  });
  const api = yield* connect();
  const caller = { name: "root", pid: Process.Pid.make("root") };
  const start = Effect.fnUntraced(function* (
    registry: Effect.Success<typeof api.open>,
    name: To["name"],
    program: Program.Any,
    room = "public",
    version = versions.get(program),
  ) {
    const spec = { program, name, room, role: "flow" as const, ...(version ? { version } : {}) };
    const answer = started(yield* registry.start(spec, { id: name, caller, root }));
    return { name, id: answer.id, room, computer: f.computer };
  });
  const fake = Effect.fnUntraced(function* (
    name = nameOf("job" + draw.id),
    room = "public",
    parent?: To,
  ) {
    const process = id();
    const life = {
      id: process,
      process: name,
      place: f.computer,
      journal: name + "#" + process,
      program: "job",
      parent: { process: parent?.name ?? "root", pid: caller.pid, id: parent?.id ?? root },
    };
    const fact = (body: Schema.Json & { _tag: string }) =>
      api.runner.append("processes/" + name, EntryId.make(crypto.randomUUID()), {
        type: body._tag,
        body,
      });
    yield* fact({
      ...life,
      _tag: "starting",
      room,
      shutdown: 1,
      request: JSON.stringify([parent?.id ?? JSON.stringify(["root", root]), process]),
    });
    yield* fact({ ...life, _tag: "started", pid: Process.Pid.make(crypto.randomUUID()) });
    return { to: { name, id: process, room, computer: f.computer }, fact };
  });
  return { ...f, ...api, root, connect, start, fake, book };
});
