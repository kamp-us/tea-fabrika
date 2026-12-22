import { expect } from "@effect/vitest";
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import { type Arbitrary, Clock, Effect, Layer, Result, Schema } from "effect";

import { admittingLedger } from "../InboxLedger.test-support.ts";
import { type Journal, Process, Program, type State, type Supervisor, Tool } from "../index.ts";
import { ProcessLedger } from "../ledger.ts";
import { RegisteredRunnerObject, startHosted, supervise } from "./index.ts";
import { draws, project, started } from "./Registered.test-support.ts";
import { between, pick } from "./Runner.test-support.ts";

export const cases = { ...draws, repeat: between(1, 3), trap: pick([true, false]) };
type Draw = {
  [K in keyof typeof cases]: (typeof cases)[K] extends Arbitrary.Arbitrary<infer A> ? A : never;
};
type Name = typeof Process.Name.Type;
type Action = Effect.Effect<
  unknown,
  never,
  Process | Program.Step | Journal | State.Any | State.Write | Supervisor
>;
export const object = Schema.decodeUnknownSync(Schema.JsonObject);

export const family = Effect.fnUntraced(function* (
  draw: Draw,
  options: {
    leaf?: boolean;
    blind?: boolean;
    fail?: boolean;
    policy?: Parameters<typeof supervise>[1];
  } = {},
) {
  const clock = Layer.succeed(Clock.Clock, yield* Clock.Clock);
  const f = yield* project(draw, false, yield* admittingLedger);
  const { name, place, version, room, storage, writer } = f;
  const child = Process.Name.make(name + "/worker");
  const other = Process.Name.make(name + "/another");
  const actions = new Map<string, Action>();
  const inputs: { id: string; message: unknown }[] = [];
  const inits: number[] = [];
  const deferred: { key: Tool.Key; token: Tool.Token<"ask", number, never>; n: number }[] = [];
  const ask = Tool.deferred("ask", {
    parameters: Schema.Int,
    success: Schema.Int,
    execute: (n, key, token) =>
      Effect.sync(() => {
        deferred.push({ n, key, token });
      }),
  });
  const schema = Schema.Union([Schema.String, Process.Timeout, ask.answer]);
  const message = options.blind ? schema : Schema.Union([schema, Process.Down]);
  const input = draw.trap ? Schema.Union([message, Process.Exit]) : message;
  const onMessage = Effect.fnUntraced(function* (value: typeof input.Type) {
    inputs.push({ id: (yield* Program.Step).id, message: value });
    if (value === "declined") return yield* Effect.fail("no");
    if (value === "timer") yield* Process.startTimer(1000);
    if (value === "ask") for (let n = 0; n < draw.repeat; n++) yield* ask(n);
    if (typeof value === "string") yield* actions.get(value) ?? Effect.void;
    // SCRATCH: what the handler of a trapped exit does
    else if (typeof value === "object" && value !== null && "_tag" in value && value._tag === "exit")
      yield* actions.get("on-exit") ?? Effect.void;
  });
  const owner = Program.make("owner").pipe(
    Program.inputs(input, onMessage),
    Program.outputs(Schema.Int, function* () {
      return yield* Effect.succeed(draw.seed);
    }),
  );
  const worker = Program.make("worker", { args: Schema.Int }).pipe(
    Program.inputs(input, onMessage),
    Program.init(({ args }) =>
      Effect.gen(function* () {
        inits.push(args);
        if (options.fail) return yield* Effect.fail("no");
      }),
    ),
  );
  const declaration = Program.make("source", {
    args: {},
    outputs: {},
    startup: { actions: [] },
    needs: [],
    inputs: { go: Schema.Int.annotate({ actions: [] }) },
    events: { tick: Schema.Int },
  });
  const implementation = Program.implement(declaration, {
    init: () => Effect.void,
    inputs: {
      go: (n) =>
        Effect.gen(function* () {
          yield* Program.emit(declaration, "tick", n);
          yield* Program.emit(declaration, "tick", n);
          if (n === 0) yield* Process.finish;
        }),
    },
  });
  const source = Result.getOrThrow(Program.bind({ declaration, implementation }));
  const alias = "installed/" + draw.seed;
  const restartPolicy = options.policy ?? ({ waits: [0], exhaustion: "end" } as const);
  const bounded = supervise(
    Program.make("bounded").pipe(Program.inputs(input, onMessage)),
    restartPolicy,
  );
  const programs = [
    { program: bounded, version },
    { program: owner, version },
    { program: worker, version, selection: alias },
    { program: source, version, selection: alias + "/source" },
  ];
  const fault: {
    reply: string;
    beforeStart?: (() => Promise<void>) | undefined;
    beforeRead?: (() => Promise<void>) | undefined;
    stream: string;
    cut: boolean;
    answer?: string;
    tap?: ((kind: string, call: { stream?: string; type?: string; id?: string; types?: readonly string[] }) => Promise<void>) | undefined;
    tapAfter?: ((kind: string, call: { stream?: string; type?: string; id?: string; types?: readonly string[] }) => Promise<void>) | undefined;
    plant?: boolean;
    attempts: number;
  } = { reply: "", stream: "", cut: false, attempts: 0 };
  const boundary: typeof f.boundary = {
    ...f.boundary,
    append: async (given) => {
      let call = given;
      if (fault.tap) await fault.tap("append", call as never);
      if (call.type === "started") {
        fault.attempts++;
        // SCRATCH plant: the `started` append without its expected revision
        if (fault.plant) {
          const { expectedRevision: _dropped, ...rest } = call as typeof call & { expectedRevision?: unknown };
          call = rest as typeof call;
        }
      }
      if (call.type === "started" && fault.beforeStart) {
        const run = fault.beforeStart;
        fault.beforeStart = undefined;
        await run();
      }
      const reply = await f.boundary.append(call);
      if (
        fault.answer &&
        call.type === "message" &&
        call.body.includes('"step_ok"') &&
        call.body.includes(fault.answer)
      ) {
        f.faults.offline = true;
        throw new Error("cut after step answer");
      }
      return reply;
    },
    wait: async (...args: Parameters<typeof f.boundary.wait>) => {
      if (fault.tap) await fault.tap("wait", { stream: String((args[0] as { stream?: unknown })?.stream ?? "") });
      return f.boundary.wait(...args);
    },
    read: async (call) => {
      if (fault.tap) await fault.tap("read", call as never);
      if (call.stream === fault.stream && fault.beforeRead) {
        const run = fault.beforeRead;
        fault.beforeRead = undefined;
        await run();
      }
      const reply = await f.boundary.read(call);
      if (!fault.tapAfter) return reply;
      // SCRATCH: the reply is whole before the hook runs, so a write made in the hook is after this read
      const bytes = await new Response(reply as never).arrayBuffer();
      await fault.tapAfter("read", call as never);
      return new Response(bytes).body as never;
    },
  };
  const build = (id: string) => {
    const Runner = RegisteredRunnerObject({
      programs,
      services: () => clock,
      place,
      ledger: () => ({ namespace: { getByName: () => boundary }, name: "project" }),
      ...(options.leaf ? {} : { runners: () => runners }),
      settings: { batch: draw.batch },
    });
    return new Runner(storage(id).state, {});
  };
  const runners = {
    getByName: (id: string) => ({
      start: async (
        ref: Parameters<InstanceType<ReturnType<typeof RegisteredRunnerObject>>["start"]>[0],
      ): Promise<unknown> => {
        f.lookups.push(id);
        if (f.faults.dispatch) throw new Error("no runner");
        const reply = await build(id).start(ref);
        if (f.faults.lost) throw new Error("lost");
        if (fault.reply === "wrong") return { ...object(reply), pid: "another" };
        if (fault.reply === "extra") return { ...object(reply), unsafe: true };
        if (fault.cut) f.faults.offline = true;
        return reply;
      },
    }),
  };
  const start = (process = name, request = crypto.randomUUID().toString()) =>
    startHosted({ place, runners }, { name: process, request, room, version, program: owner }).pipe(
      Effect.provideService(RemoteLedger, writer),
      Effect.map(started),
    );
  const wake = (id: string) => Effect.promise(async () => build(id).alarm());
  const top = (process: Name, program: typeof owner) =>
    startHosted({ place, runners }, { name: process, request: crypto.randomUUID().toString(), room, version, program } as never).pipe(
      Effect.provideService(RemoteLedger, writer),
      Effect.map(started),
    );
  const post = (target: Name, key: string, body: Schema.Json = key) =>
    writer.append("inbox/" + target, EntryId.make(key), { type: "message", body });
  const act = Effect.fnUntraced(function* (target: Name, id: string, key: string, action: Action) {
    actions.set(key, action);
    yield* post(target, key);
    yield* wake(id);
  });
  const p = yield* start();
  const run = (key: string, action: Action) => act(name, p.id, key, action);
  const spec = { name: child, program: worker, args: draw.seed };
  const starts: ReturnType<typeof started>[] = [];
  const spawn = Effect.gen(function* () {
    starts.push(started(yield* Process.startChild(spec)));
  });
  const ready = Effect.gen(function* () {
    yield* run("spawn", spawn);
    expect(starts).toHaveLength(1);
    return starts[0]!;
  });
  const factsOf = (process: Name) => f.read("processes/" + process);
  const count = (process: Name, type: string) =>
    Effect.map(factsOf(process), (rows) =>
      rows.filter((row) => row.type === type).map((row) => object(row.body)),
    );
  const restart = Effect.fnUntraced(function* (target: Name, life: typeof p) {
    for (const body of [
      { _tag: "exited", pid: life.pid, down: true, reason: { _tag: "defect", class: "Stop" } },
      { _tag: "owed", pid: life.pid },
    ] as const)
      yield* writer.append("processes/" + target, EntryId.make(crypto.randomUUID()), {
        type: body._tag,
        body,
      });
    yield* wake(life.id);
    const pid = Process.Pid.make(
      Schema.decodeUnknownSync(Schema.String)((yield* count(target, "started")).at(-1)?.["pid"]),
    );
    expect(pid).not.toBe(life.pid);
    return { id: life.id, pid };
  });
  const live = ProcessLedger.readRegistry.pipe(Effect.provideService(RemoteLedger, writer));
  const controls = (key: "down" | "exit") =>
    inputs
      .filter(({ message: m }) => Schema.is(key === "down" ? Process.Down : Process.Exit)(m))
      .map((i) => i.message);
  return {
    ...f,
    restartPolicy,
    bounded,
    owner,
    worker,
    source,
    alias,
    ask,
    deferred,
    actions,
    inputs,
    inits,
    programs,
    start,
    p,
    live,
    act,
    run,
    child,
    other,
    post,
    wake,
    ready,
    spawn,
    spec,
    starts,
    count,
    factsOf,
    restart,
    controls,
    fault,
    top,
  };
});
