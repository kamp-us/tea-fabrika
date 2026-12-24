// A project whose start file starts a script, on one Ledger: the rooms' own recovery and guard, real membership, a real script plan and the
// real start-up. A host can die at a chosen write, before or after it is saved, and the next one opens what it left.
import type { Sender } from "@kalfa/identity";
import { defaults, EntryId, Ledger, type NewEntry, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Journal, Process, Program, State, Tool } from "@kalfa/program";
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
  SchemaGetter,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { known } from "./Given.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { copy, delivery } from "./node.test-support.ts";
import { build, native, script, version } from "./Pack.test-support.ts";
import { start } from "./Project.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { childName } from "./ScriptRunner.ts";
import { id, read } from "./Send.test-support.ts";
import { commands, digest, keyOf, placeMail } from "./Send.ts";
import { type Installation, prepareStartup } from "./StartFile.ts";
import { fixture } from "./Tree.test-support.ts";
import { projectWriter, rules, stamped } from "./Writers.ts";

export const nameOf = Process.Name.make;
export const packed = "/packs/sample/";
type Id = typeof Process.Id.Type;
export type Job = { readonly name: typeof Process.Name.Type; readonly id: Id };
export type Row = Effect.Success<ReturnType<typeof read>>[number];

/** The row that lets a program start its own steps, and the text for a line that lacks it. Both are the plan's own words, not the product's. */
export const stepRunner = (program: string) =>
  ({
    subject: `program:sample/${program}`,
    relation: "step_runner",
    object: `steps:sample/${program}`,
  }) as const;
export const missingRow = (program: string) =>
  `The project does not let sample/${program} start its own steps. Add a row [[access.relationships]] to kalfa.toml with subject 'program:sample/${program}', relation 'step_runner', object 'steps:sample/${program}'. Then run kalfa project configure again.`;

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

/** Whoever asks for its output waits for good. */
const endless = Program.make("endless", {
  ...common,
  inputs: {},
  events: { made: N },
  outputs: { n: Schema.Int },
});

/** Says two numbers in a row, each on a timer of its own: 1 and 2 on the timers of its `init`, and two more for whoever asks it. */
const ticker = Program.make("ticker", {
  ...common,
  inputs: { again: N.annotate({ actions: [] }) },
  events: { made: N },
});
const Ticks = State.make("ticks", {
  schema: Schema.Record(Schema.String, Schema.Struct({ n: Schema.Int, more: Schema.Boolean })),
  defaultValue: () => ({}),
});
const tick = Effect.fnUntraced(function* (n: number, more: boolean) {
  const ref = yield* Process.startTimer(1000);
  yield* Ticks.set({ ...(yield* Ticks), [ref]: { n, more } });
});

const watch = {
  role: "provider",
  operation: "watch",
  path: ["tickets"],
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
};
class Watch extends Context.Service<Watch, Program.Provider<typeof watch>>()(
  "test/stepRunner/Watch",
) {}
/** Runs in a room of its own, `far`, and serves what `asker` needs. */
const keeper = Program.make("keeper", {
  ...common,
  inputs: { take: N.annotate({ actions: [] }) },
  events: {},
  provides: [watch],
});
const asker = Program.make("asker", {
  ...common,
  inputs: {},
  events: {},
  needs: [{ service: Watch, contract: watch }],
});
/**
 * A process that a line lends to a script, and that answers what it is asked: at once, from a slow tool, or from a timer that a first timer
 * set. What it is asked for in a `batch` waits for one timer, which the first who asks sets. It also says 0 by itself, on a timer of its `init`.
 */
const teller = Program.make("teller", {
  ...common,
  inputs: {
    now: N.annotate({ actions: [] }),
    slow: N.annotate({ actions: [] }),
    later: N.annotate({ actions: [] }),
    batch: N.annotate({ actions: [] }),
  },
  events: { told: N },
});
const Owed = State.make("owed", {
  schema: Schema.Record(
    Schema.String,
    Schema.Struct({ all: Schema.Array(Schema.Int), next: Schema.Literals(["say", "wait"]) }),
  ),
  defaultValue: () => ({}),
});
const owe = Effect.fnUntraced(function* (all: readonly number[], next: "say" | "wait") {
  const ref = yield* Process.startTimer(1000);
  yield* Owed.set({ ...(yield* Owed), [ref]: { all, next } });
});
const lookUp = Tool.make("lookUp", {
  parameters: Schema.Int,
  success: Schema.Int,
  execute: (n) => Effect.delay(Effect.succeed(n), 3000),
});
/** The provider that a line names after `with`, which answers every call with nothing. */
const lending = (
  { bindings }: { readonly bindings: ReadonlyArray<{ readonly role: string }> },
  need: Program.Operation,
) =>
  bindings.some(({ role }) => role === need.role)
    ? { contract: need, call: () => Effect.succeed(0) }
    : undefined;
/** An argument that the line writes as `x`, and whose saved form is this value. */
const saved = (value: Schema.Json) =>
  Schema.Json.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transform(() => "x"),
      encode: SchemaGetter.transform(() => value),
    }),
  );
/** A process in another room. */
export const elsewhere = {
  name: "elsewhere",
  id: "6f5c63b6-6fc8-4a90-925d-b0746b9a32f4",
  room: "public",
};
/** A native program that starts a child, in its timer's step and when it is asked. */
const starter = Program.make("starter", {
  ...common,
  args: {
    registration: Schema.String,
    version: Schema.String,
    name: Schema.String,
    room: Schema.String,
    source: Schema.String,
    args: saved({}),
    interpreter: saved({ registration: "/bin/interpreter", version: version(5) }),
    owned: saved([{ path: [0], registration: packed + "sink", version: version(2) }]),
    selections: saved([]),
    borrowed: saved([{ ...elsewhere, computer: "place:1", role: "provider" }]),
  },
  inputs: { begin: empty },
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
const scripts = {
  relay: ordinary,
  /** The same script under another name, with its own row. */
  other: ordinary,
  /** The ordinary steps, beside one whose output never ends. */
  beside: [
    "from . use source, sink, endless",
    "source as a",
    "sink as b",
    "endless as c",
    "@a: made -> @b.take { n: n }",
    "@c: made -> @b.take { n: n }",
  ].join("\n"),
  /** Its first step speaks on its own timers. */
  ticks: [
    "from . use ticker, sink",
    "inputs again a.again",
    "ticker as a",
    "sink as b",
    "@a: made -> @b.take { n: n }",
  ].join("\n"),
  /** Each event goes to its own step and to a process that the line lends it. */
  passer: [
    "from . use source, sink",
    "use @provider",
    "source as a",
    "sink as b",
    "@a: made -> @b.take { n: n }",
    "@a: made -> @provider.take { n: n }",
  ].join("\n"),
  /** Its only line sends to the process that a line lends it. */
  asks: [
    "from . use source",
    "use @provider",
    "source as a",
    "@a: made -> @provider.take { n: n }",
  ].join("\n"),
  /** Its only line passes on what the process that a line lends it says. */
  listens: [
    "from . use sink",
    "use @provider",
    "sink as b",
    "@provider: told -> @b.take { n: n }",
  ].join("\n"),
  /** It calls a script, so each needs a row of its own. */
  outer: ["from . use relay, sink", "relay as inner", "sink as end"].join("\n"),
  /** Its steps say nothing by themselves. */
  still: ["from . use sink", "inputs take b.take", "sink as b"].join("\n"),
  /** Its step needs a provider, which the line lends it. */
  lender: ["from . use asker", "asker as a"].join("\n"),
};
type ScriptName = keyof typeof scripts;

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
const Running = Schema.Struct({
  ...Started.fields,
  program: Schema.String,
  version: Schema.String,
  args: Schema.Struct({ interpreter: Schema.Json }),
});
const Receipt = Schema.Struct({
  send: Schema.Struct({ issuer: Schema.String, local: Schema.String }),
  senders: Schema.Array(Schema.Json),
  to: Schema.Struct({ name: Schema.String, id: Schema.optionalKey(Schema.String) }),
  decision: Schema.Json,
});
const Mail = Schema.Struct({
  senders: Schema.Array(Schema.Json),
  message: Schema.Struct({ data: Schema.Struct({ n: Schema.Int }) }),
});
const real = (millis: number) =>
  Effect.promise(() => new Promise<void>((done) => setTimeout(done, millis)));

export const lab = Effect.fnUntraced(function* (
  draw: Parameters<typeof fixture>[0],
  names: readonly ScriptName[] = ["relay"],
) {
  /** Which process took which number, across every open. A step that is run again is counted again, so laws read the inbox instead. */
  const taken: Array<{ id: Id | undefined; n: number }> = [];
  /** How many times anybody began the output that never ends. */
  const output = { begun: 0 };
  /** What the native program was told each time it asked to start its child. */
  const tried: Array<Exit.Exit<unknown, unknown>> = [];
  let step: { readonly program: Program.Any; readonly room: string } | undefined;
  // Its declaration names no need for the registry, but its step runs beside one.
  const begin = Effect.contextWith((context: Context.Context<never>) =>
    Effect.gen(function* () {
      const self = yield* ProcessLedger.Recipient;
      const child = { ...step!, name: childName(self!, 0), version: version(2) };
      tried.push(yield* Effect.exit(Process.startChildren([child] as never)));
    }).pipe(
      Effect.provideService(Process, Context.getUnsafe(context, Process)),
      Effect.provideService(Journal, Context.getUnsafe(context, Journal)),
    ),
  );
  const wrote = new Set<ScriptName>(names);
  if (wrote.has("outer")) wrote.add("relay");
  const natives = [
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
    native("endless", {
      declaration: endless,
      implementation: Program.implement(endless, {
        inputs: {},
        outputs: () =>
          Effect.suspend(() => {
            output.begun++;
            return Effect.never;
          }),
      }),
    }),
    native("ticker", {
      declaration: ticker,
      implementation: Program.implement(ticker, {
        init: () => tick(1, true),
        inputs: { again: ({ n }) => tick(n, true) },
        timeout: ({ ref }) =>
          Effect.gen(function* () {
            const { n, more } = (yield* Ticks)[ref]!;
            yield* Program.emit(ticker, "made", { n });
            if (more) yield* tick(n + 1, false);
          }),
      }),
    }),
    native("asker", {
      declaration: asker,
      implementation: Program.implement(asker, { inputs: {} }),
    }),
    native("far/keeper", {
      declaration: keeper,
      implementation: Program.implement(keeper, { inputs: { take: () => Effect.void } }),
    }),
    native("far/teller", {
      declaration: teller,
      implementation: Program.implement(teller, {
        init: () => owe([0], "say"),
        inputs: {
          now: ({ n }) => Program.emit(teller, "told", { n }),
          slow: ({ n }) =>
            Effect.flatMap(lookUp(n), (found) => Program.emit(teller, "told", { n: found })),
          later: ({ n }) => owe([n], "wait"),
          batch: ({ n }) =>
            Effect.gen(function* () {
              const owed = yield* Owed;
              // The laws ask for numbers of three digits in a batch, and for no others elsewhere.
              const open = Object.entries(owed).find(([, { all }]) => all[0]! >= 100);
              if (!open) return yield* owe([n], "say");
              const [ref, { all, next }] = open;
              yield* Owed.set({ ...owed, [ref]: { all: [...all, n], next } });
            }),
        },
        timeout: ({ ref }) =>
          Effect.gen(function* () {
            const { [ref]: due, ...rest } = yield* Owed;
            yield* Owed.set(rest);
            if (due!.next === "wait") return yield* owe(due!.all, "say");
            for (const n of due!.all) yield* Program.emit(teller, "told", { n });
          }),
      }),
    }),
    native("starter", {
      declaration: starter,
      implementation: Program.implement(starter, {
        init: () => Effect.asVoid(Process.startTimer(0)),
        inputs: { begin: () => begin },
        timeout: () => begin,
      }),
    }),
  ];
  const files = [...wrote].map((name) => script(name, scripts[name]));
  const pack = yield* build([...natives, ...files]);
  const f = yield* fixture(draw, [shared.program]);
  for (const change of pack.changes) yield* f.change(change);
  // The guest may use the pack's room, so what they send there is theirs to send.
  yield* f.grant("packs", "user", f.them);
  const tree = yield* f.browser();
  const installed = (own: typeof pack) =>
    prepareStartup({
      packs: [own],
      changes: [],
      direct: [],
      restart: ProcessLedger.restartAfter([0, 0]),
      script: ({ path }) =>
        Script.prepare(own, "/packs/sample", path.slice(packed.length)).pipe(
          Effect.provideService(Tree, tree),
          Effect.orDie,
        ),
    });
  const installation = yield* installed(pack);
  const relay = Program.make("relay", { ...common, inputs: {}, events: {} });
  const plain = native(
    "relay",
    { declaration: relay, implementation: Program.implement(relay, { inputs: {} }) },
    version(7),
  );
  /** What a deploy installs that leaves the script `relay` out: nothing at its path, or a plain program. */
  const without = (what: "nothing" | "a plain program") =>
    Effect.flatMap(
      build([
        ...natives,
        ...files.filter(({ path }) => path !== "relay.fab"),
        ...(what === "nothing" ? [] : [plain]),
      ]),
      installed,
    );
  const all = [...installation.programs, shared.program];
  const { room } = installation.entries.get(packed + "sink")!.source;
  step = { program: installation.entries.get(packed + "sink")!.program, room };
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
    on?: Installation,
  ) {
    const raw = Context.make(Ledger, host.ledger);
    const { runner } = yield* stamped(raw, opener);
    const place = { place: f.computer, project: f.project };
    const rooms = roomHost(
      {
        build: undefined,
        computer: place,
        programs: (on ?? installation).programs,
        versions: (on ?? installation).versions,
      },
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
        send: (to: Job & { readonly room?: string }, key: string, message: Schema.Json) =>
          q.submit({ room, computer: f.computer, ...to }, delivery(key), message).pipe(allow),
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
    const supplies = {
      installer: Context.make(Tree, yield* f.browser(opener, ledger)) as Context.Context<never>,
      host: Context.make(Program.Follow, p.observer) as Context.Context<never>,
    };
    const services = Context.mergeAll(known(supplies), provided).pipe(
      Context.add(Scope.Scope, yield* Effect.scope),
    );
    const extra: object = { relationships: rows };
    /** What the start file and the rows let a program do, as the rooms' guard is given it. */
    let given: Parameters<typeof rooms.recover>[3];
    const startup = yield* start(
      { installation: on ?? installation },
      {
        ...extra,
        build: { registration: "/bin/runner", version: version(91) },
        computer: { _tag: "project", ...place },
        root,
        ledger: host.ledger,
        services,
        contracts: new Map<string, Program.Operation>([[Watch.key, watch]]),
        available: () => true,
        authorize: () => true,
        grants: (_, project, path) => project === f.project && !denied.has(path),
        supply: lending,
        catalog: rooms.installed,
        registry: (joined) => {
          given = joined;
          return rooms
            .recover(p.sendFrom, p.scripts, supplies, joined)
            .pipe(Effect.provideContext(services));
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
    on?: Installation,
  ) {
    const scope = yield* Scope.make();
    const host = yield* mortal(ledger, crash);
    const work = Effect.gen(function* () {
      const p = yield* open(rows, host, undefined, on);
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
    source: [
      `from /packs/sample use ${names.join(", ")}, source, sink, starter`,
      "from /packs/sample/far use keeper, teller",
      ...lines,
    ].join("\n"),
  });
  /** The line of the native program that starts a child. */
  const starterLine = (name: string) => {
    const { version: own } = installation.entries.get(packed + "starter")!;
    const args = {
      registration: packed + "starter",
      version: own,
      name,
      room,
      ...Object.fromEntries(
        ["source", "args", "interpreter", "owned", "selections", "borrowed"].map((arg) => [
          arg,
          "x",
        ]),
      ),
    };
    const words = Object.entries(args).map(([arg, value]) => `--${arg} ${JSON.stringify(value)}`);
    return ["summon starter", ...words, "as " + name].join(" ");
  };
  /** The starts that were ever saved under a name. */
  const startsOf = (name: string) =>
    Effect.map(rowsOf(ProcessLedger.streamOf(nameOf(name))), (rows) =>
      rows.filter((row) => row.type === "starting"),
    );
  /**
   * Puts a message in a process's inbox as a start line's script sends an event to its own step today: the message and its receipt, with the
   * project's stamp, the sending script's build and the mark of its line. The Ledger's own rules judge both rows. The send door refuses such a
   * send to a process that a line only lent.
   */
  const put = Effect.fnUntraced(function* (
    from: Job,
    to: Job & { readonly room: string },
    local: string,
    message: Schema.Json,
  ) {
    const saved = (yield* startsOf(from.name)).map(({ body }) =>
      Schema.decodeUnknownSync(Running)(body),
    );
    const { program, version, args } = saved.find(({ id }) => id === from.id)!;
    const build = { registration: program, version, interpreter: args.interpreter };
    const writer = yield* projectWriter(ledger, f.project, build);
    const asker = { _tag: "program" as const, id: program.slice("/packs/".length) };
    const request = {
      send: { issuer: from.id, local: delivery(local) },
      project: f.project,
      home: f.computer,
      requester: asker,
      senders: [asker],
      to: { ...to, computer: f.computer },
    } as const;
    const claim = { ...request, fingerprint: yield* digest({ ...request, message } as never) };
    return yield* writer.transaction((tx) => {
      const decision = placeMail(tx, claim, claim.to, message, {
        origin: { by: "line", words: "a made" },
      });
      return tx.append("os/sends", keyOf(claim.send), {
        type: "decision",
        body: { ...claim, decision } as never,
        metadata: {},
      });
    });
  });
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
  /** The numbers a sink was sent, in order, each with whom it is from. */
  const heard = (name: string) =>
    Effect.map(rowsOf("inbox/" + name), (rows) =>
      rows.map(({ body }) => {
        const { senders, message } = Schema.decodeUnknownSync(Mail)(body);
        return { n: message.data.n, senders };
      }),
    );
  return {
    ...f,
    heard,
    ledger,
    /** Brings what the people's own rows say since the lab was made to the project's Ledger. */
    share: copy(f.ledger, ledger),
    installation,
    pack,
    room,
    root,
    denied,
    without,
    taken,
    output,
    tried,
    open,
    life,
    settle,
    history,
    rowsOf,
    startsOf,
    stepOf,
    sends,
    inbox,
    put,
    file,
    starterLine,
  };
});
