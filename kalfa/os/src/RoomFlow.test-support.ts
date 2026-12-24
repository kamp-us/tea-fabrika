import { expect } from "@effect/vitest";
import { type Sender } from "@kalfa/identity";
import { Ledger, RemoteLedger, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  type Array,
  Context,
  Deferred,
  Effect,
  Layer,
  Queue,
  Result,
  Schema,
  Stream,
} from "effect";

import { RoomPublication } from "./ExportRows.ts";
import { none, bare } from "./Given.test-support.ts";
import { type Fabsh, SendDoor } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { decide, Input } from "./programs/Flow.ts";
import { shared, roomHost, type Rooms, stepDecision } from "./RoomFlow.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { fixture, ownerFixture } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

type Draw = Parameters<typeof fixture>[0];

/** An event of the test job: each kind stands for one way a program may speak of an event, or not. */
export const Told = Schema.Struct({
  kind: Schema.Literals([
    "whole line",
    "result apart",
    "notice",
    "question",
    "quiet",
    "throws",
    "blank",
    "unknown kind",
    "extra key",
  ]),
  text: Schema.String,
});
/** The words for one event. The bad ones are past the types, as a program's own mistake would be. */
export const wordsOf = ({ kind, text }: typeof Told.Type): never => {
  if (kind === "throws") throw new Error(text);
  return {
    "whole line": { _tag: "step", result: "failed", text: "failed to land: " + text },
    "result apart": { _tag: "step", result: "passed", text },
    notice: { _tag: "notice", text },
    question: { _tag: "question", question: "q " + text, text },
    quiet: "quiet",
    blank: { _tag: "notice", text: " " },
    "unknown kind": { _tag: "shout", text },
    "extra key": { _tag: "notice", text: "told", path: text },
  }[kind] as never;
};

export const programFor = Effect.fnUntraced(function* (
  init: Effect.Effect<void>,
  runtime: Pick<typeof import("@kalfa/program"), "Program" | "Process"> = { Program, Process },
  registration = "/bin/ci",
  once = false,
  /** Only events that end it, as a ticket program has. A refusal then ends it. */
  answersOnce = false,
  /** It has first work of its own, so its job says `running`. Any other says nothing until it is asked. */
  wakes = false,
) {
  const wake = {
    "@wake": Schema.Record(Schema.String, Schema.Never).annotate({ actions: [] }),
  };
  const starts: number[] = [];
  const inputs: unknown[] = [];
  const outputs: number[] = [];
  const telling: (typeof Told.Type | typeof RoomPublication.Type | "no words")[] = [];
  const delivered = yield* Queue.unbounded<void>();
  const received = Effect.fnUntraced(function* (count: number) {
    while (inputs.length < count) yield* Queue.take(delivered);
    expect(inputs).toHaveLength(count);
  });
  const talk = {
    progress: Schema.Struct({}),
    published: RoomPublication,
    told: runtime.Program.say(Told, wordsOf),
  };
  const declaration = runtime.Program.make("ci", {
    args: { ticket: Schema.NumberFromString },
    inputs: {
      ...(wakes ? wake : ({} as typeof wake)),
      pause: Schema.Struct({}).annotate({ actions: [] }),
      finish: Schema.Struct({}).annotate({ actions: [] }),
      verify: Schema.Struct({}).annotate({ actions: [] }),
      check: Schema.Struct({ commit: Schema.String }).annotate({ actions: [] }),
      crash: Schema.Struct({}).annotate({ actions: [] }),
      refuse: Schema.Struct({}).annotate({ actions: [] }),
    },
    events: {
      ...(answersOnce ? ({} as typeof talk) : talk),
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
      ...(wakes ? { "@wake": () => Effect.void } : ({} as { "@wake": () => Effect.Effect<void> })),
      pause: () =>
        Effect.gen(function* () {
          inputs.push("ordinary pause");
          yield* Queue.offer(delivered, undefined);
        }),
      finish: () => runtime.Process.finish,
      crash: () => Effect.die("crashed"),
      refuse: () =>
        runtime.Program.ask(() => Effect.succeed({ _tag: "failed", reason: "denied" } as const)),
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
          const at = args.ticket;
          const spoken: Record<string, typeof RoomPublication.Type> = {
            publish: { _tag: "step", at, result: "failed", text: "failed job-words" },
            note: { _tag: "notice", at, text: "noted" },
            ask: { _tag: "question", at, question: "q1", text: "Proceed?" },
            empty: { _tag: "step", at, text: "", result: "passed" },
            answer: { _tag: "answer", at, question: "q1", text: "Yes" },
            echo: {
              _tag: "line",
              at,
              submission: { send: { issuer: Process.Id.make(id), local: id }, content: "echoed" },
            },
          };
          const words = spoken[data.commit];
          if (words) yield* runtime.Program.emit(declaration, "published", words);
          if (data.commit === "later") yield* runtime.Process.startTimer(0);
          if (data.commit === "tell")
            for (const one of telling)
              if (one === "no words") yield* runtime.Program.emit(declaration, "progress", {});
              else if ("_tag" in one) yield* runtime.Program.emit(declaration, "published", one);
              else yield* runtime.Program.emit(declaration, "told", one);
        }),
    },
    // What it was asked to say `later`: an answer that no message gives.
    timeout: (_, { args }) =>
      runtime.Program.emit(declaration, "published", {
        _tag: "answer",
        at: args.ticket,
        question: "q1",
        text: "Yes",
      }),
  });
  const bound = Result.getOrThrow(
    runtime.Program.bind({ declaration, implementation }, { name: registration }),
  );
  const program = once
    ? runtime.Program.supervise(bound, { restart: ProcessLedger.restartAfter([]) })
    : bound;
  return {
    program,
    declaration,
    implementation,
    registration,
    starts,
    received,
    inputs,
    outputs,
    telling,
  };
});

const install = Effect.fnUntraced(function* <
  const Chain extends Array.NonEmptyReadonlyArray<Sender>,
>(
  draw: Draw,
  f: Effect.Success<ReturnType<typeof ownerFixture>>,
  chain: Chain,
  testProgram: Effect.Success<ReturnType<typeof programFor>>,
  flow: typeof shared,
  folder = "bin",
) {
  const { program, declaration, registration } = testProgram;
  const release = version(draw.word + 1);
  const programs = [program] as const;
  const selected = { room: folder, version: release, declaration };
  const options: Fabsh = { direct: new Map([[registration, selected]]) };
  const room = "İşA" + draw.id;
  const place = { project: f.project, place: f.computer };
  const computer = { _tag: "project", ...place } as const;
  yield* f.add("public", room, f.name);
  if (folder !== "bin") {
    yield* f.add("public", folder, folder, "own");
    yield* f.setup(folder);
  }
  yield* f.change({
    _tag: "added",
    parent: folder,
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
    build?: string,
  ) {
    const raw = Context.make(Ledger, source);
    const { runner, client } = yield* stamped(
      raw,
      operator,
      build === undefined ? undefined : { registration: "/bin/runner", version: build },
    );
    const rooms = roomHost({ ...installed, rootAvailable, build }, runner, root, raw);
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
      .recover(caller.p.sendFrom, caller.p.scripts, none)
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
  folder?: string,
  // Let a test stop or kill a job by hand, and let a crash end it at once.
  {
    mayStop,
    once,
    answersOnce,
    wakes,
  }: {
    mayStop?: Parameters<typeof fixture>[2];
    once?: boolean;
    answersOnce?: boolean;
    wakes?: boolean;
  } = {},
) {
  const testProgram = yield* programFor(
    init,
    undefined,
    folder === undefined ? undefined : "/public/" + folder + "/ci",
    once,
    answersOnce,
    wakes,
  );
  const f = yield* fixture(draw, [testProgram.program, flow.program], mayStop);
  const agent = yield* f.summon;
  const installed = yield* install(
    draw,
    f,
    [f.guest, agent, f.host, f.guest],
    testProgram,
    flow,
    folder,
  );
  return { ...f, ...installed, other: [f.host] as const, laptopKey: f.other };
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
/** The jobs that the first `n` decisions or more started, in their order. */
export const jobIds = Effect.fnUntraced(function* (ledger: Ledger["Service"], n: number) {
  yield* decisions(ledger, n);
  return (yield* read(ledger, "os/steps")).flatMap((row) => {
    const { result } = stepDecision(row);
    return "to" in result ? [result.to.id] : [];
  });
});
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

/** The same saved work, read by hosts that hold different program versions. */
export const builds = (
  f: Pick<Effect.Success<ReturnType<typeof setup>>, "installed" | "program" | "ledger" | "root">,
  { rooms, runner }: { rooms: ReturnType<typeof roomHost>; runner: Ledger["Service"] },
  job: typeof Process.Id.Type,
): Record<string, Rooms> => {
  const other = (changes: object) => ({
    ...rooms,
    executable: roomHost(
      { build: undefined, ...f.installed, ...changes },
      runner,
      f.root,
      Context.make(Ledger, f.ledger),
    ).executable,
  });
  return {
    installed: rooms,
    updated: other({ versions: new Map([[f.program, version(0)]]) }),
    missing: other({ programs: [], versions: new Map() }),
    waiting: {
      ...rooms,
      executable: bare((start: ProcessLedger.Starting) =>
        start.id === job ? undefined : rooms.executable(start),
      ),
    },
    "room updated": other({ flow: { ...shared, version: version(1) } }),
  };
};

/** When another folder takes the path of a job's program: before the job is asked for, once its line is accepted, or later. `gone` leaves the path empty before an app asks. */
type Moment = "before" | "between" | "after" | "gone";

/** A job whose program has a folder of its own. The app starts it, or a line in the room does. */
export const direct = Effect.fnUntraced(function* (
  draw: Draw,
  kind: "app" | "room" = "app",
  moment: Moment = "after",
) {
  const resume = yield* Deferred.make<void>();
  const held = Program.make("/bin/flow").pipe(
    Program.inputs(Input, function* (input) {
      yield* Deferred.await(resume);
      yield* decide(input);
    }),
  );
  const flow = moment === "between" ? { version: version(7), program: held } : shared;
  const f = yield* setup(draw, Effect.void, flow, "vault");
  const memory = yield* f.memory(undefined, undefined, [f.host]);
  const rename = f.change({ _tag: "renamed", parent: "public", room: "vault", name: "old" });
  /** Another folder, with a program of the same name, takes the old path. */
  const replace = Effect.gen(function* () {
    yield* f.add("public", "vault2", "vault", "own");
    yield* f.setup("vault2");
    const entry = { kind: "program", id: f.release, name: "ci" };
    yield* f.change({ _tag: "added", parent: "vault2", entry });
  });
  if (moment === "before") yield* Effect.andThen(rename, replace);
  if (moment === "gone") yield* rename;
  let to: typeof ProcessLedger.Addressed.Type.to;
  if (kind === "app") {
    const name = Process.Name.make("robot");
    const { id: job } = started(
      yield* memory.registry.start(
        {
          name,
          program: f.program,
          room: f.room,
          version: f.release,
          args: { ticket: draw.id },
        },
        { root: f.root, caller: { name: "root", pid: Process.Pid.make(id()) }, id: "robot" },
      ),
    );
    to = { name, id: job, room: f.room, computer: f.computer };
  } else {
    const room = moment === "before" ? "vault2" : "vault";
    const caller = yield* memory.connect([f.host]);
    const prompt = yield* caller.prompt(f.path, {
      direct: new Map([[f.registration, { ...f.selected, room }]]),
    });
    yield* prompt.line("from /public/vault use ci");
    expect((yield* prompt.line(f.line(draw.id, "robot")))._tag).toBe("accepted");
    if (moment === "between") {
      expect(yield* read(f.ledger, "os/steps")).toEqual([]);
      yield* Effect.andThen(rename, replace);
      yield* Deferred.succeed(resume, undefined);
    }
    yield* decisions(f.ledger, 1);
    to = (yield* memory.rooms.local(f.room, "robot"))!.to;
  }
  const top = (word: string) =>
    kind === "app" && word === to.name
      ? { ...f.selected, registration: f.registration, to }
      : undefined;
  const say = Effect.fnUntraced(function* (sender: Sender, line: string) {
    const caller = yield* memory.connect([sender]);
    const reply = yield* (yield* caller.prompt(f.path, { top })).line("@robot " + line);
    expect(reply._tag).toBe("accepted");
  });
  const end = Effect.gen(function* () {
    yield* say(f.host, "finish");
    yield* Effect.repeat(read(f.ledger, ProcessLedger.streamOf(to.name)), {
      until: (rows) => rows.some((row) => row.type === "released"),
    });
  });
  const as = Effect.fnUntraced(function* (
    sender: Sender,
    rooms: Rooms = memory.rooms,
    alter: (tx: Transaction) => Transaction = (tx) => tx,
  ) {
    const raw = Context.make(Ledger, f.ledger);
    const { runner } = yield* stamped(raw, [sender]);
    const { computer } = f.installed;
    const programs = memory.rooms.programs;
    const p = commands(wrap(runner, alter), computer, [sender], programs, f.root, raw, rooms);
    const { sendDoor } = yield* f.bind([sender]);
    const run = <A, E>(effect: Effect.Effect<A, E, SendDoor>) =>
      effect.pipe(Effect.provideService(SendDoor, sendDoor));
    return {
      follow: (request: typeof Program.FollowRequest.Type) => run(p.follow(request)),
      inspect: (query: Parameters<typeof p.inspect>[0]) => run(p.inspect(query)),
    };
  });
  return { ...f, to, rename, replace, say, end, as, builds: builds(f, memory, to.id) };
});
