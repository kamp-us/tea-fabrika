// A project whose start file starts a script, on one Ledger: the rooms' own recovery and guard, real membership, a real script plan and the
// real start-up. A host can die at a chosen write, before or after it is saved, and the next one opens what it left.
import type { Sender } from "@kalfa/identity";
import { defaults, EntryId, Ledger, type NewEntry, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  type Array as Arrays,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schema,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { Script, SendDoor, Tree } from "./index.ts";
import { copy, delivery } from "./node.test-support.ts";
import { build, native, script, version } from "./Pack.test-support.ts";
import { start } from "./Project.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { childName } from "./ScriptRunner.ts";
import { id, read } from "./Send.test-support.ts";
import { commands, ScriptHost } from "./Send.ts";
import { prepareStartup } from "./StartFile.ts";
import { fixture } from "./Tree.test-support.ts";
import { rules, stamped } from "./Writers.ts";

export const nameOf = Process.Name.make;
export const packed = "/packs/sample/";
type Id = typeof Process.Id.Type;
export type Job = { readonly name: typeof Process.Name.Type; readonly id: Id };
export type Row = Effect.Success<ReturnType<typeof read>>[number];

/** The row that lets a program start its own steps, and the text for a line that lacks it. Both are the plan's own words, not the product's. */
export const driver = (program: string) =>
  ({
    subject: `program:sample/${program}`,
    relation: "driver",
    object: `steps:sample/${program}`,
  }) as const;
export const missingRow = (program: string) =>
  `The project does not let sample/${program} start its own steps. Add a row [[access.relationships]] to kalfa.toml with subject 'program:sample/${program}', relation 'driver', object 'steps:sample/${program}'. Then run kalfa project configure again.`;

/** What the project itself signs. */
export const stampOf = (project: string) => ({
  writer: { _tag: "runner" },
  identity: { _tag: "project", project, program: "root" },
});

const N = Schema.Struct({ n: Schema.Int });
const empty = Schema.Struct({}).annotate({ actions: [] });
const common = { args: {}, outputs: {}, startup: { actions: [] }, needs: [] };
/** `tell` says something when it hears its start message, and again when it is asked. */
const source = Program.make("source", {
  ...common,
  inputs: { "@wake": empty, again: N.annotate({ actions: [] }) },
  events: { made: N },
});
const sink = Program.make("sink", {
  ...common,
  inputs: { take: N.annotate({ actions: [] }) },
  events: {},
});

const ordinary = [
  "from . use source, sink",
  "inputs again a.again",
  "       take b.take",
  "source as a",
  "sink as b",
  "@a: made -> @b.take { n: n }",
].join("\n");
export const scripts = {
  drive: ordinary,
  /** The same script under another name, with its own row. */
  other: ordinary,
  /** It calls a script, so each needs a row of its own. */
  outer: ["from . use drive, sink", "drive as inner", "sink as end"].join("\n"),
  /** Its steps say nothing by themselves. */
  still: ["from . use sink", "inputs take b.take", "sink as b"].join("\n"),
};
export type ScriptName = keyof typeof scripts;

/** Where a host dies: by the write, and whether that write is saved. */
export interface Crash {
  readonly at: (stream: string, entry: NewEntry) => boolean;
  readonly saved: boolean;
}

/** A Ledger that answers nobody from the crash on, as a dead host's calls. Once the host is closed its last calls fail. */
const mortal = Effect.fnUntraced(function* (ledger: Ledger["Service"], crash?: Crash) {
  const died = yield* Deferred.make<void>();
  const closed = yield* Deferred.make<void>();
  let dead = false;
  const lost = Effect.andThen(Deferred.await(closed), Effect.die(new Error("dead host")));
  const die = Effect.suspend(() => {
    dead = true;
    return Effect.andThen(Deferred.succeed(died, undefined), lost);
  });
  const guarded = <A, E, R>(work: (met: () => void) => Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      if (dead) return lost;
      let hit = false;
      return work(() => {
        hit = true;
        if (!crash!.saved) throw new Error("crash before the save");
      }).pipe(
        Effect.exit,
        Effect.flatMap((exit) => (hit ? die : dead ? lost : exit)),
      );
    });
  const meets = (stream: string, entry: NewEntry) => !dead && !!crash?.at(stream, entry);
  const wrapped = Ledger.of({
    ...ledger,
    append: (stream, key, entry, options) =>
      guarded((met) =>
        Effect.suspend(() => {
          if (meets(stream, entry)) met();
          return ledger.append(stream, key, entry, options);
        }),
      ),
    transaction: (step) =>
      guarded((met) =>
        ledger.transaction((tx) =>
          step({
            ...tx,
            append: (stream, key, entry) => {
              if (meets(stream, entry)) met();
              return tx.append(stream, key, entry);
            },
          }),
        ),
      ),
  });
  return { ledger: wrapped, died, closed };
});

const Started = Schema.Struct({ id: Process.Id });
const Receipt = Schema.Struct({
  send: Schema.Struct({ issuer: Schema.String }),
  senders: Schema.Array(Schema.Json),
  to: Schema.Struct({ name: Schema.String, id: Schema.optionalKey(Schema.String) }),
});
const real = (millis: number) =>
  Effect.promise(() => new Promise<void>((done) => setTimeout(done, millis)));

export const lab = Effect.fnUntraced(function* (
  draw: Parameters<typeof fixture>[0],
  names: readonly ScriptName[] = ["drive"],
) {
  /** Which process took which number, across every open. A step that is run again is counted again, so laws read the inbox instead. */
  const taken: Array<{ id: Id | undefined; n: number }> = [];
  const wrote = new Set<ScriptName>(names);
  if (wrote.has("outer")) wrote.add("drive");
  const pack = yield* build([
    native("source", {
      declaration: source,
      implementation: Program.implement(source, {
        inputs: {
          "@wake": () => Program.emit(source, "made", { n: 1 }),
          again: ({ n }) => Program.emit(source, "made", { n }),
        },
      }),
    }),
    native(
      "sink",
      {
        declaration: sink,
        implementation: Program.implement(sink, {
          inputs: {
            take: ({ n }) =>
              Effect.gen(function* () {
                taken.push({ id: yield* ProcessLedger.Recipient, n });
              }),
          },
        }),
      },
      version(2),
    ),
    ...[...wrote].map((name) => script(name, scripts[name])),
  ]);
  const f = yield* fixture(draw, [shared.program]);
  for (const change of pack.changes) yield* f.change(change);
  // The guest may use the pack's room, so what they send there is theirs to send.
  yield* f.grant("packs", "user", f.them);
  const tree = yield* f.browser();
  const installation = yield* prepareStartup({
    packs: [pack],
    changes: [],
    direct: [],
    restart: ProcessLedger.restartAfter([0, 0]),
    script: ({ path }) =>
      Script.prepare(pack, "/packs/sample", path.slice(packed.length)).pipe(
        Effect.provideService(Tree, tree),
        Effect.orDie,
      ),
  });
  const all = [...installation.programs, shared.program];
  const { room } = installation.entries.get(packed + "sink")!.source;
  const admitted = rules(all);
  const base = yield* Layer.build(
    Memory.layer(defaults, admitted.list).pipe(Layer.provide(admitted.layer)),
  );
  const ledger = Context.get(base, Ledger);
  admitted.install(ledger);
  yield* copy(f.ledger, ledger);
  const root = id();
  const denied = new Set<string>();

  /** Opens the project with these rows, on a host that may die. The scope is the host's life. */
  const open = Effect.fnUntraced(function* (
    rows: readonly unknown[],
    host: Effect.Success<ReturnType<typeof mortal>>,
    opener: Arrays.NonEmptyReadonlyArray<Sender> = [f.guest],
  ) {
    const raw = Context.make(Ledger, host.ledger);
    const { runner } = yield* stamped(raw, opener);
    const place = { place: f.computer, project: f.project };
    const rooms = roomHost(
      { computer: place, programs: installation.programs, versions: installation.versions },
      runner,
      root,
      raw,
    );
    const p = commands(runner, place, opener, rooms.programs, root, raw, rooms, rooms.executable);
    /** The same project, asked by one of its people. */
    const as = Effect.fnUntraced(function* (who: Sender) {
      const own = yield* stamped(raw, [who]);
      const q = commands(
        own.runner,
        place,
        [who],
        rooms.programs,
        root,
        raw,
        rooms,
        rooms.executable,
      );
      const { sendDoor } = yield* f.bind([who], host.ledger);
      const allow = Effect.provideService(SendDoor, sendDoor);
      return {
        ...q,
        inspect: (query: Parameters<typeof q.inspect>[0]) => q.inspect(query).pipe(allow),
        send: (to: Job, key: string, message: Schema.Json) =>
          q.submit({ ...to, room, computer: f.computer }, delivery(key), message).pipe(allow),
        line: Effect.fnUntraced(function* (program: string, key: string) {
          const prompt = yield* q
            .fabsh({
              packs: new Map([["sample", pack]]),
              script: ({ name }) =>
                Effect.succeed(installation.entries.get(packed + name)!.plan!.declaration),
            })
            .prompt("/public")
            .pipe(allow);
          yield* prompt.line("from /packs/sample use " + program).pipe(allow);
          return yield* prompt.line(program + " as " + key, delivery(key)).pipe(allow);
        }),
      };
    });
    const provided = yield* Layer.build(
      Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
        Layer.provide(Layer.succeed(RemoteLedger, runner)),
      ),
    );
    const services = provided.pipe(
      Context.add(Scope.Scope, yield* Effect.scope),
      Context.add(ScriptHost, p.scripts),
      Context.add(Program.Follow, p.observer),
      Context.add(Tree, yield* f.browser(opener, ledger)),
    );
    const extra: object = { relationships: rows };
    /** What the start file and the rows let a program do, as the rooms' guard is given it. */
    let given: Parameters<typeof rooms.recover>[2];
    const startup = yield* start(
      { installation },
      {
        ...extra,
        build: { registration: "/bin/runner", version: version(91) },
        computer: { _tag: "project", ...place },
        root,
        ledger: host.ledger,
        services,
        contracts: new Map(),
        available: () => true,
        authorize: () => true,
        grants: (_, project, path) => project === f.project && !denied.has(path),
        supply: () => undefined,
        catalog: rooms.installed,
        registry: ({ services: chosen, ...rest }) => {
          given = rest;
          return rooms
            .recover(p.sendFrom, p.scripts, rest)
            .pipe(Effect.provideContext(Context.merge(services, chosen)));
        },
      },
    );
    /** The end of one process, as a person's stop saves it. */
    const stop = (target: Job) =>
      startup.registry.terminateChild(target, {
        root,
        id: "stop" + target.id,
        caller: { name: "root", pid: Process.Pid.make("caller") },
      });
    return { ...startup, p, as, stop, starts: given!.starts };
  });
  type Open = Effect.Success<ReturnType<typeof open>>;

  const rowsOf = (stream: string) => read(ledger, stream);
  /** Every row, in the order of the writes. */
  const history = Effect.gen(function* () {
    const rows: Row[] = [];
    for (const stream of yield* Stream.runCollect(ledger.streams("")))
      rows.push(...(yield* read(ledger, stream)));
    return rows.sort((a, b) => a.position - b.position);
  });
  /**
   * Lets everything that can go on by itself go on: until the Ledger has not grown for a while of real time, with the clock moved between.
   * `done` ends it early.
   */
  const settle = Effect.fnUntraced(function* (
    done: Effect.Effect<boolean> = Effect.succeed(false),
  ) {
    let same = 0;
    let size = -1;
    for (let round = 0; same < 6 && round < 200; round++) {
      yield* TestClock.adjust("8 seconds");
      yield* real(8);
      if (yield* done) return;
      const now = (yield* history).length;
      same = now === size ? same + 1 : 0;
      size = now;
    }
  });
  /** One life of the host: it opens, does `use` and works until nothing moves, or dies on the way. Says whether it died. */
  const life = Effect.fnUntraced(function* <A, E>(
    rows: readonly unknown[],
    use: (p: Open) => Effect.Effect<A, E, Scope.Scope>,
    crash?: Crash,
  ) {
    const scope = yield* Scope.make();
    const host = yield* mortal(ledger, crash);
    const work = Effect.gen(function* () {
      const p = yield* open(rows, host);
      const value = yield* use(p);
      yield* settle(Deferred.isDone(host.died));
      return value;
    });
    // Nobody waits for a dead host: not for the work it hangs in, and not for its processes to stop in order. It can save nothing more.
    const running = yield* Effect.forkDetach(work.pipe(Scope.provide(scope)));
    const exit = yield* Effect.exit(
      Effect.raceFirst(
        Effect.asSome(Fiber.join(running)),
        Effect.as(Deferred.await(host.died), Option.none<A>()),
      ),
    );
    yield* Deferred.succeed(host.closed, undefined);
    const died = yield* Deferred.isDone(host.died);
    const close = Effect.andThen(Fiber.interrupt(running), Scope.close(scope, Exit.void));
    yield* died ? Effect.forkDetach(close) : close;
    const value = yield* exit;
    return { died, value };
  });
  const file = (request: string, lines: readonly string[]) => ({
    request: EntryId.make(request),
    deploy: request,
    source: [`from /packs/sample use ${names.join(", ")}, source, sink`, ...lines].join("\n"),
  });
  /** The starts that were ever saved under a name. */
  const startsOf = (name: string) =>
    Effect.map(rowsOf(ProcessLedger.streamOf(nameOf(name))), (rows) =>
      rows.filter((row) => row.type === "starting"),
    );
  /** A script's own step, by the name the script gives it. */
  const stepOf = Effect.fnUntraced(function* (job: Id, slot: number) {
    const name = childName(job, slot);
    const [start] = yield* startsOf(name);
    if (!start) return yield* Effect.die(new Error(`the script never started its step ${slot}`));
    return { name, id: Schema.decodeUnknownSync(Started)(start.body).id } satisfies Job;
  });
  /** What was sent, by whom and to which process, in order. */
  const sends = Effect.map(rowsOf("os/sends"), (rows) =>
    rows.map(({ body }) => Schema.decodeUnknownSync(Receipt)(body)),
  );
  /** The numbers a sink was sent, one for each message. */
  const inbox = (name: string) =>
    Effect.map(rowsOf("inbox/" + name), (rows) =>
      rows.map((row) => ({ row, text: JSON.stringify(row.body) })),
    );
  return {
    ...f,
    ledger,
    /** Brings what the people's own rows say since the lab was made to the project's Ledger. */
    share: copy(f.ledger, ledger),
    installation,
    pack,
    room,
    root,
    denied,
    taken,
    open,
    life,
    settle,
    history,
    rowsOf,
    startsOf,
    stepOf,
    sends,
    inbox,
    file,
  };
});
export type Lab = Effect.Success<ReturnType<typeof lab>>;
