import { expect } from "@effect/vitest";
import { type Sender } from "@kalfa/identity";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { type Array, Context, Effect, Layer, Queue, Result, Schema, Stream } from "effect";

import { type Fabsh, SendDoor } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { shared, roomHost } from "./RoomFlow.ts";
import { id, read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { fixture, ownerFixture } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

type Draw = Parameters<typeof fixture>[0];

export const programFor = Effect.fnUntraced(function* (
  init: Effect.Effect<void>,
  runtime: Pick<typeof import("@kalfa/program"), "Program" | "Process"> = { Program, Process },
) {
  const starts: number[] = [];
  const inputs: unknown[] = [];
  const outputs: number[] = [];
  const delivered = yield* Queue.unbounded<void>();
  const received = Effect.fnUntraced(function* (count: number) {
    while (inputs.length < count) yield* Queue.take(delivered);
    expect(inputs).toHaveLength(count);
  });
  const declaration = runtime.Program.make("ci", {
    args: { ticket: Schema.NumberFromString },
    inputs: {
      pause: Schema.Struct({}).annotate({ actions: [] }),
      finish: Schema.Struct({}).annotate({ actions: [] }),
      verify: Schema.Struct({}).annotate({ actions: [] }),
      check: Schema.Struct({ commit: Schema.String }).annotate({ actions: [] }),
    },
    events: {
      progress: Schema.Struct({}),
      done: Schema.Struct({ ticket: Schema.Int }).annotate({ final: true }),
    },
    outputs: { current: Schema.Int },
    startup: { actions: [] },
    needs: [],
  });
  const implementation = runtime.Program.implement(declaration, {
    outputs: ({ args }) =>
      Effect.sync(() => {
        outputs.push(args.ticket);
        return { current: args.ticket };
      }),
    init: ({ args }) =>
      Effect.gen(function* () {
        starts.push(args.ticket);
        yield* init;
      }),
    inputs: {
      pause: () =>
        Effect.gen(function* () {
          inputs.push("ordinary pause");
          yield* Queue.offer(delivered, undefined);
        }),
      finish: () => runtime.Process.finish,
      verify: (_, { args }) =>
        Effect.gen(function* () {
          yield* runtime.Program.emit(declaration, "progress", {});
          yield* runtime.Program.emit(declaration, "done", { ticket: args.ticket });
        }),
      check: (data, { args }) =>
        Effect.gen(function* () {
          const { id, metadata } = yield* runtime.Program.Step;
          inputs.push({
            data,
            args,
            id,
            identity: metadata.identity,
            child: yield* ProcessLedger.Recipient,
          });
          yield* Queue.offer(delivered, undefined);
        }),
    },
  });
  const registration = "/bin/ci";
  const program = Result.getOrThrow(
    runtime.Program.bind({ declaration, implementation }, { name: registration }),
  );
  return { program, declaration, implementation, registration, starts, received, inputs, outputs };
});

const install = Effect.fnUntraced(function* <
  const Chain extends Array.NonEmptyReadonlyArray<Sender>,
>(
  draw: Draw,
  f: Effect.Success<ReturnType<typeof ownerFixture>>,
  chain: Chain,
  testProgram: Effect.Success<ReturnType<typeof programFor>>,
  flow: typeof shared,
) {
  const { program, declaration, registration } = testProgram;
  const release = version(draw.word + 1);
  const programs = [program] as const;
  const selected = { room: "bin", version: release, declaration };
  const options: Fabsh = { direct: new Map([[registration, selected]]) };
  const room = "İşA" + draw.id;
  const place = { project: f.project, place: f.computer };
  const computer = { _tag: "project", ...place } as const;
  yield* f.add("public", room, f.name);
  yield* f.change({
    _tag: "added",
    parent: "bin",
    entry: { kind: "program", id: release, name: "ci" },
  });
  const installed = {
    computer,
    flow,
    programs,
    versions: new Map([[program, release]]),
    senders: chain,
  };
  const key = delivery("key" + draw.id);
  const line = (n: number, alias = "after") => "ci --ticket " + n + (alias ? " as " + alias : "");
  const first = line(draw.id);
  const second = line(draw.id + 1);
  const root = id();
  const memory = Effect.fnUntraced(function* (
    rootAvailable = Effect.succeed(true),
    source = f.ledger,
    operator: Array.NonEmptyReadonlyArray<Sender> = chain,
  ) {
    const raw = Context.make(Ledger, source);
    const { runner, client } = yield* stamped(raw, operator);
    const rooms = roomHost({ ...installed, rootAvailable }, runner, root, raw);
    const connect = Effect.fnUntraced(function* (senders: Array.NonEmptyReadonlyArray<Sender>) {
      const { runner } = yield* stamped(raw, senders);
      const p = commands(runner, place, senders, rooms.programs, root, raw, rooms);
      const { sendDoor } = yield* f.bind(senders);
      const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(Effect.provideService(SendDoor, sendDoor));
      const prompt = (path = f.path, changes: Partial<Fabsh> = {}) =>
        run(p.fabsh({ ...options, ...changes }).prompt(path));
      const exec = (line: string, path = f.path) => run(p.fabsh(options).exec(path, line));
      return { p, run, prompt, exec };
    });
    const caller = yield* connect(chain);
    const registry = yield* rooms
      .recover(caller.p.sendFrom, caller.p.scripts)
      .pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
      );
    return { ...caller, registry, runner, client, connect, rooms };
  });
  return {
    ...testProgram,
    room,
    chain,
    release,
    selected,
    installed,
    options,
    memory,
    line,
    first,
    second,
    key,
    root,
  };
});

export const setup = Effect.fnUntraced(function* (
  draw: Draw,
  init: Effect.Effect<void> = Effect.void,
  flow = shared,
) {
  const testProgram = yield* programFor(init);
  const f = yield* fixture(draw, [testProgram.program, flow.program]);
  const agent = yield* f.summon;
  const installed = yield* install(draw, f, [f.guest, agent, f.host, f.guest], testProgram, flow);
  return { ...f, ...installed, other: [f.host] as const };
});

export const setupOwner = Effect.fnUntraced(function* (draw: Draw) {
  const testProgram = yield* programFor(Effect.void);
  const f = yield* ownerFixture(draw, [testProgram.program, shared.program]);
  const installed = yield* install(draw, f, [f.host], testProgram, shared);
  return { ...f, ...installed };
});

export const facts = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
  const names = yield* Stream.runCollect(ledger.streams("processes/"));
  return (yield* Effect.forEach(names, (stream) => read(ledger, stream)))
    .flat()
    .sort((a, b) => a.position - b.position);
});
export const decisions = (ledger: Ledger["Service"], n: number) =>
  Effect.repeat(read(ledger, "os/steps"), { until: (rows) => rows.length >= n }).pipe(
    Effect.map((rows) => rows.map((row) => row.body)),
  );
export const mailOf = (row: { body: Schema.Json }) =>
  Schema.decodeUnknownSync(ProcessLedger.Addressed)(row.body);
export const checkInput = Effect.fnUntraced(function* (
  f: Effect.Success<ReturnType<typeof setup>>,
  child: typeof Process.Id.Type,
  ticket: number,
) {
  yield* f.received(2);
  expect(f.inputs).toMatchObject(
    [f.chain, f.other].map((senders) => ({
      child,
      args: { ticket },
      data: { commit: "c1" },
      identity: { _tag: "stamped", senders },
    })),
  );
});
