import { NodeServices } from "@effect/platform-node";
import { expect } from "@effect/vitest";
import { ProgramSelection, Step, type Reply } from "@kalfa/fabsh";
import { EntryId } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Effect, Result, Schema } from "effect";
import { Command } from "effect/cli";

import { type Fabsh, SendDoor } from "./index.ts";
import { bin } from "./InspectHost.ts";
import { build, native, script, source, version } from "./Pack.test-support.ts";
import { id, lab, read } from "./Send.test-support.ts";

export const room = "/packs/sample";
export const release = version(1);
export const commands = (name: string, work = Effect.void) => {
  const declaration = Program.make(name, {
    args: {},
    inputs: {
      check: Schema.Struct({ commit: Schema.NonEmptyString }).annotate({ actions: [] }),
      range: Schema.Struct({
        start: Schema.NumberFromString,
        end: Schema.Int.check(Schema.isGreaterThan(0)),
      })
        .check(Schema.makeFilter(({ start, end }) => start <= end))
        .annotate({ actions: [] }),
      choose: Schema.Struct({ job: ProgramSelection }).annotate({ actions: [] }),
      runstep: Schema.Struct({ step: Step }).annotate({ actions: [] }),
      pause: Schema.Struct({}).annotate({ actions: [] }),
    },
    outputs: {},
    events: {},
    startup: { actions: [] },
    needs: [],
  });
  const implementation = Program.implement(declaration, {
    inputs: {
      check: () => work,
      range: () => work,
      runstep: () => work,
      choose: () => work,
      pause: () => work,
    },
  });
  const registration = room + "/" + name;
  const program = Result.getOrThrow(
    Program.bind({ declaration, implementation }, { name: registration }),
  );
  return { declaration, implementation, program, registration, version: release };
};

const simple = (name: string, args: Program.Declaration["args"] = {}) =>
  Program.make(name, {
    args,
    inputs: {},
    outputs: {},
    events: {},
    startup: { actions: [] },
    needs: [],
  });

export const setup = Effect.fnUntraced(function* (
  draw: Parameters<typeof lab>[0],
  work = Effect.void,
) {
  const name = "ci" + draw.word;
  const pair = commands(name, work);
  const sink = Program.make("sink").pipe(Program.inputs(Schema.Json, () => Effect.void));
  const programs = [sink, pair.program] as const;
  const f = yield* lab(draw, programs);
  const routeCalls: string[] = [];
  const addresses = new Map<string, typeof binding.to>();
  const register = Effect.fnUntraced(function* (alias: string, program = "sink", room = "public") {
    const name = Process.Name.make(alias);
    const pid = Process.Pid.make(crypto.randomUUID());
    const emit = (body: Schema.Json & { readonly _tag: string }) =>
      f.runner.append("processes/" + name, EntryId.make(crypto.randomUUID()), {
        type: body._tag,
        body,
      });
    const registration = id();
    const life = {
      id: registration,
      process: name,
      place: f.computer,
      program,
      journal: name + "#" + registration,
    };
    yield* emit({
      ...life,
      _tag: "starting",
      version: release,
      request: JSON.stringify(["app", life.id]),
      room,
      shutdown: 5,
    });
    yield* emit({ ...life, _tag: "started", pid });
    const to = { name, id: life.id, computer: f.computer, room };
    return { to, pid, emit, life, end: emit({ _tag: "released", process: name, id: life.id }) };
  });
  const actor = yield* register("agent" + draw.id, pair.registration);
  const binding = {
    to: actor.to,
    registration: pair.registration,
    version: release,
    declaration: pair.declaration,
  };
  for (const kind of ["flow", "room", "root"]) addresses.set(kind, (yield* register(kind)).to);
  const add = (parent: string, name: string, kind = "program", id: string = release) =>
    f.change({ _tag: "added", parent, entry: { kind, name, id } });
  const calls: unknown[] = [];
  const pack = yield* build([
    native(name, pair),
    native("helper", source("helper", room, calls)),
    native("child/deeper", source("deeper", room, calls)),
    script("script"),
  ]);
  for (const change of pack.changes) yield* f.change(change);
  const tree = yield* f.browser();
  const selected = (yield* tree.open(room)).read.room;
  const direct = new Map<
    string,
    { room: string; version: string; declaration: Program.Declaration }
  >();
  const install = Effect.fnUntraced(function* (
    path: string,
    parent: string,
    local: string,
    args?: Program.Declaration["args"],
  ) {
    yield* add(parent, local);
    direct.set(path + "/" + local, {
      room: parent,
      version: release,
      declaration: simple(local, args),
    });
  });
  yield* install("/bin", "bin", name);
  yield* install("/bin", "bin", "child", { ticket: Schema.Int });
  yield* install("/bin", "bin", "schedule", {
    step: Step,
    job: ProgramSelection,
    note: Schema.String,
  });
  for (const change of bin.changes) yield* f.change(change);
  for (const [path, declared] of bin.direct) direct.set(path, declared);
  const options: Fabsh = {
    packs: new Map([["sample", pack]]),
    direct,
    local: (room, alias) => (room === "public" && alias === "after" ? binding : undefined),
    route: (room, kind) =>
      Effect.sync(() => {
        routeCalls.push(room + "/" + kind);
        return addresses.get(kind);
      }),
  };
  const shell = (settings: Partial<Fabsh> = {}) => f.p.fabsh({ ...options, ...settings });
  const prompt = (path = "/public", settings: Partial<Fabsh> = {}) =>
    shell(settings).prompt(path).pipe(Effect.provideService(SendDoor, f.check));
  const cli = (source: string, path = "/public", settings: Partial<Fabsh> = {}) =>
    Command.runWith(shell(settings).command, { version: "0.0.0", renderErrors: false })([
      "fabsh",
      "exec",
      "--room",
      path,
      source,
    ]).pipe(Effect.provide(NodeServices.layer), Effect.provideService(SendDoor, f.check));
  const mail = (alias = "flow") => read(f.ledger, "inbox/" + alias);
  return {
    ...f,
    child: f.path.slice("/public/".length),
    name,
    installEntry: install,
    binding,
    pair,
    actor,
    register,
    programs,
    selected,
    addEntry: add,
    direct,
    calls,
    options,
    pack,
    tree,
    shell,
    prompt,
    cli,
    mail,
    routeCalls,
  };
});

export function status(reply: Reply, tag: Reply["_tag"]) {
  expect(reply, JSON.stringify(reply)).toMatchObject({ _tag: tag });
}
