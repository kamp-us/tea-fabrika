import type { ScriptFile } from "@kalfa/fabsh";
import type { JobRequest, PauseRequest } from "@kalfa/kernel";
import { TreeRefused } from "@kalfa/kernel";
import { Ledger, RemoteLedger, type Transaction, Unreachable } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  Cause,
  Clock,
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Queue,
  Redacted,
  Result,
  Schema,
  Scope,
} from "effect";

import {
  BindingRecheck,
  BindingWait,
  type Borrowed,
  KnownPrograms,
  type Shape,
} from "./Bindings.ts";
import { capabilities } from "./Capabilities.test-support.ts";
import { line } from "./Confirmation.test-support.ts";
import { approvals } from "./Control.test-support.ts";
import { controls } from "./Control.ts";
import { guardFor } from "./Execution.ts";
import { Script, Tree } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { install, native, root, script, version } from "./Pack.test-support.ts";
import { command, request } from "./Pause.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { commands, ScriptHost } from "./Send.ts";

export const blank = {
  args: {},
  inputs: {},
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [],
};
const watch = {
  role: "changes",
  path: ["watch"],
  operation: "watch_reviews",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
} as const;
/** The operation `changes` needs, for a test's own provider. */
export const served = [watch];
class Watch extends Context.Service<Watch, Program.Provider<typeof watch>>()(
  "bindings-test/watch",
) {}
const probe = { probe: Schema.String.annotate({ actions: [] }) };
const go = { go: Schema.Struct({ n: Schema.Int }).annotate({ actions: [] }) };

export const room = "public";
/** Whether this runs in a look of the host, beside the job's turns. */
const Looking = Context.Reference("bindings-test/looking", { defaultValue: () => false });
const wake = { _tag: "@wake" } as const;

/**
 * The job: two listener steps, two leaves each bound to one, and two nested scripts whose `changes` the caller supplies.
 * Each public input reaches one leaf, which calls its `changes` once.
 */
const outer = `from . use push, listener, inner
listener as a
listener as b
push with { changes: @a } as p1
push with { changes: @b } as p2
inner as i1
inner as i2
inputs one p1.go
       two p2.go
       three i1.go
       four i2.go`;
const inner = `from . use push
inputs go p.go
push as p`;
/** The slots of `outer`'s steps, and the public input that reaches each leaf. */
export const slots = { a: 0, b: 1, p1: 2, p2: 3, i1: 4, i2: 5 } as const;
export const inputs = { p1: "one", p2: "two", i1: "three", i2: "four" } as const;

interface Options {
  /** The wait to provide. Absent, the runners read `BindingWait` from the caller's context. */
  readonly wait?: Duration.Duration;
  readonly recheck?: Duration.Duration;
  /** What a runner's transaction sees in place of its own ledger. */
  readonly change?: (tx: Transaction) => Transaction;
  /** Runs when a runner is about to save a default it read, and once it is saved, before the runner hears. A failure loses the write or its reply. */
  readonly atDefault?: (phase: "before" | "after") => Effect.Effect<void, Unreachable>;
  /** Runs before a runner sends an action, with the target's name and the message. */
  readonly beforeDispatch?: (name: string, message: Schema.Json) => Effect.Effect<void>;
  /** Runs after a turn of a runner checked a sender's access to this room. A look of the host, which checks it too, runs nothing. */
  readonly afterVerify?: (room: string) => Effect.Effect<void>;
  /** Runs once a runner has put a message it set aside on record. */
  readonly afterAside?: Effect.Effect<void>;
  /** Runs once the installed guard has allowed a process's tool, before the tool runs. */
  readonly afterHandoff?: (process: string, tool: string) => Effect.Effect<void>;
  /** Runs once a fact of the process with this name is saved, such as `started`, before whoever waits for it hears. */
  readonly afterFact?: (name: string, type: string) => Effect.Effect<void>;
  /**
   * Scripts to install in place of `outer` and `inner`, and the one to launch. `actors` names the program behind each role a
   * script uses itself: the pack's own listener, the project's, an older version of it, or one of the extra programs by its place.
   */
  readonly scripts?: {
    readonly root: string;
    readonly files: Readonly<Record<string, string>>;
    readonly actors?: Readonly<Record<string, "step" | "project" | "older" | number>>;
  };
  /** More native programs in the job's pack. */
  readonly natives?: ReadonlyArray<ReturnType<typeof native>>;
  /** Runs before the installed guard decides on a message a process takes. */
  readonly beforeInput?: (process: string, id: string) => Effect.Effect<void>;
  /** Runs once the guard has decided on it, before the process saves it. */
  readonly afterInput?: (process: string, id: string) => Effect.Effect<void>;
  /** The runners' access check. Absent, or when it answers undefined, the host's own check decides. */
  readonly verify?: (metadata: Program.Metadata, room: string) => boolean | undefined;
  /** Where the runners' host says it runs. Absent, the bed's own computer. */
  readonly place?: typeof Process.Place.Type;
  /** While it answers a reason, the script sources refuse the runners' reads with it. */
  readonly refuses?: () => TreeRefused["reason"] | undefined;
  /** Run the host as the project's owner, so the guest who uses it can lose access while it runs. */
  readonly owned?: boolean;
  /** Keep everything on a project host's ledger, where the project's own runner writes too. */
  readonly hosted?: boolean;
  /** Open an owned host's processes under pause's installed guard, as a real host does. */
  readonly guarded?: boolean;
  /** More programs to install, and the services they need. */
  readonly extra?: {
    readonly programs: ReadonlyArray<Program.Any>;
    /** Their names and declarations, for the ones a role or a replacement check reads. */
    readonly declared?: ReadonlyArray<readonly [string, Program.Declaration]>;
    readonly services: Context.Context<never>;
  };
}

interface Call {
  readonly to: string;
  readonly id: string;
  readonly n: number;
}

/** A runner's one failed ledger read: whose, and how many of its reads pass first. */
interface Outage {
  readonly id: string;
  readonly after: number;
}

type Plan = Effect.Success<ReturnType<typeof Script.prepare>>;
/** A plan and every script it imports, however deep. */
const scriptsIn = (plan: Plan): Plan[] => [
  plan,
  ...[...plan.imports.values()].flatMap((item) => ("spec" in item ? scriptsIn(item) : [])),
];

/** A world with the job's script, a serving program and a program that serves nothing, both startable by name. */
export const world = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  options: Options = {},
) {
  const calls: Call[] = [];
  const arrivals = yield* Queue.unbounded<Call>();
  const access = { allowed: true };
  const denied = yield* Queue.unbounded<true>();
  /** How each failed provider call ended for its leaf: the tag of its failure or defect. */
  const failures = yield* Queue.unbounded<string>();
  const listener = Program.make("listener", { ...blank, inputs: probe, provides: [watch] });
  /** One leaf's call to its provider, watched for how it fails. */
  const ask = (n: number) =>
    Effect.flatMap(Watch, (w) => w.call(n)).pipe(
      Effect.tapCause((cause) =>
        Queue.offer(failures, String((Cause.squash(cause) as { _tag?: unknown })._tag)),
      ),
    );
  const push = Program.make("push", {
    ...blank,
    inputs: go,
    needs: [{ service: Watch, contract: watch }] as const,
  });
  const {
    files,
    root: top,
    actors: named = {},
  } = options.scripts ?? { root: "outer", files: { outer, inner } };
  const { pack, ...source } = yield* install(draw, [
    ...Object.entries(files).map(([name, text]) => script(name, text)),
    native("listener", {
      declaration: listener,
      // A probe that says so ends its process.
      implementation: Program.implement(listener, {
        inputs: { probe: (text) => (text === "quit" ? Process.finish : Effect.void) },
      }),
    }),
    native("push", {
      declaration: push,
      implementation: Program.implement(push, {
        inputs: {
          go: ({ n }) => Effect.asVoid(ask(n)),
        },
      }),
    }),
    ...(options.natives ?? []),
  ]);
  const owned = options.owned || options.guarded;
  // A saved read belongs to who made it, so the host that resumes the plan's sources also reads them first.
  const tree = owned ? yield* source.browser([source.host]) : source.tree;
  // Processes in the project the caller can borrow: one serves `changes`, the other serves nothing.
  const serving = Program.make("svc-listener", { ...blank, inputs: probe, provides: [watch] });
  const idle = Program.make("svc-other", { ...blank, inputs: probe });
  const servingProgram = Result.getOrThrow(
    Program.bind({
      declaration: serving,
      implementation: Program.implement(serving, { inputs: { probe: () => Effect.void } }),
    }),
  );
  const idleProgram = Result.getOrThrow(
    Program.bind({
      declaration: idle,
      implementation: Program.implement(idle, { inputs: { probe: () => Effect.void } }),
    }),
  );
  const step = yield* pack.inspect(root, "listener").pipe(
    Effect.flatMap((selected) => pack.resolve(selected)),
    Effect.provideService(Tree, tree),
  );
  const providers = {
    step: { registration: step.name, version: step.version, room, declaration: step.declaration },
    project: { registration: "svc-listener", version: version(7), room, declaration: serving },
    older: { registration: "svc-listener", version: version(6), room, declaration: serving },
  };
  const actors: ScriptFile["actors"] = new Map(
    Object.entries(named).map(([role, kind]) => {
      if (typeof kind === "string") return [role, providers[kind]];
      const [registration, declaration] = options.extra!.declared![kind]!;
      return [role, { registration, version: version(9 + kind), room, declaration }];
    }),
  );
  const plan = yield* Script.prepare(pack, root, top, actors).pipe(
    Effect.provideService(Tree, tree),
  );
  const known: ReadonlyArray<readonly [string, Program.Declaration, string]> = [
    ["svc-listener", serving, version(7)],
    ["svc-other", idle, version(8)],
    ...(options.extra?.declared ?? []).map(
      ([name, declaration], i) => [name, declaration, version(9 + i)] as const,
    ),
  ];
  const extra = options.extra?.programs ?? [];
  let programs = [...plan.programs, servingProgram, idleProgram, ...extra];
  const versions = new Map<Program.Any, string>([
    ...plan.versions,
    [servingProgram, version(7)],
    [idleProgram, version(8)],
    ...extra.map((program, i) => [program, version(9 + i)] as const),
  ]);
  const f = yield* lab(draw, programs, undefined, options.hosted);
  for (const change of pack.changes) yield* f.change(change);
  const { ledger, computer, project } = f;
  // The project's owner, a second sender beside the guest who starts the job.
  const second = yield* f.install([f.host]);
  const opener = owned ? { ...second, sender: f.host } : { ...f, sender: f.guest };
  const { runner } = opener;
  const p = commands(
    runner,
    { place: computer, project },
    [opener.sender],
    programs,
    f.root,
    Context.make(Ledger, ledger),
  );
  const shapes = new Map<string, Shape>(
    scriptsIn(plan).map((item) => [item.registration, item.shape]),
  );
  /** The versions this host knows nothing about. */
  const unknown = new Set<string>();
  const declarations = (program: string, at: string) =>
    unknown.has(at)
      ? undefined
      : known.find(([name, , version]) => name === program && version === at)?.[1];
  const services = capabilities(
    {
      ledger,
      // A call that names no sender is refused, as a real host's check refuses it.
      verify: (metadata) => {
        const good = access.allowed && Object.keys(metadata).length > 0;
        return Effect.as(good ? Effect.void : Queue.offer(denied, true), good);
      },
      supply: (to, contract) => ({
        contract,
        call: (n) =>
          Effect.gen(function* () {
            const call = { to: to.name, id: to.id, n: Schema.decodeUnknownSync(Schema.Int)(n) };
            calls.push(call);
            yield* Queue.offer(arrivals, call);
            return n;
          }),
      }),
      declarations,
    },
    shapes,
  );
  let outage: Outage | undefined;
  const struck = yield* Queue.unbounded<true>();
  class Held extends Error {}
  /** A runner's transaction, as the bed's options change it. A write that is held back leaves nothing saved. */
  const transaction: Ledger["Service"]["transaction"] = (body) =>
    Effect.suspend(() => {
      let wrote = false;
      const attempt = (held: boolean) =>
        p.scripts.ledger.transaction((raw) => {
          const tx = options.change?.(raw) ?? raw;
          return body({
            ...tx,
            append: (stream, ...rest) => {
              if (stream === "os/defaults") {
                if (held) throw new Held();
                wrote = true;
              }
              return tx.append(stream, ...rest);
            },
          });
        });
      const { atDefault } = options;
      if (!atDefault) return attempt(false);
      return attempt(true).pipe(
        Effect.catchDefect((cause) =>
          cause instanceof Held
            ? Effect.andThen(atDefault("before"), attempt(false))
            : Effect.die(cause),
        ),
        Effect.tap(() => (wrote ? atDefault("after") : Effect.void)),
      );
    });
  /** The runners' ledger. It fails once with `Unreachable` when an outage is set. */
  const flaky = Ledger.of({
    ...p.scripts.ledger,
    transaction: (body) =>
      Effect.flatMap(ProcessLedger.Recipient, (id) => {
        if (!outage || outage.id !== id) return transaction(body);
        if (outage.after > 0) {
          outage = { id, after: outage.after - 1 };
          return transaction(body);
        }
        outage = undefined;
        return Effect.andThen(
          Queue.offer(struck, true),
          Effect.fail(new Unreachable({ cause: Redacted.make("away") })),
        );
      }),
  });
  const home = { project, place: computer };
  const guard = guardFor(runner, home, f.root);
  // An installed host's top processes name its root, which the guard follows them to.
  const installed = options.guarded
    ? {
        call: { root: f.root, caller: { name: "root", pid: Process.Pid.make("root") } },
        recovery: {
          root: f.root,
          guard: {
            ...guard,
            forJob: (...given: Parameters<typeof guard.forJob>) => {
              const job = guard.forJob(...given);
              return {
                ...job,
                input: (...asked: Parameters<typeof job.input>) =>
                  Effect.andThen(
                    options.beforeInput?.(job.owner.name, asked[0].id) ?? Effect.void,
                    Effect.tap(
                      job.input(...asked),
                      () => options.afterInput?.(job.owner.name, asked[0].id) ?? Effect.void,
                    ),
                  ),
                handoff: (...work: Parameters<typeof job.handoff>) =>
                  Effect.tap(
                    job.handoff(...work),
                    () => options.afterHandoff?.(job.owner.name, work[0].tool) ?? Effect.void,
                  ),
              };
            },
          },
        },
      }
    : { call: {}, recovery: {} };
  const book = approvals();
  const control = (yield* controls(home, [opener.sender], book.authority)).forRunner(
    runner,
    f.root,
  );
  const sources = yield* f.browser([opener.sender]);
  const length = options.wait ?? (yield* BindingWait);
  const open = (installs: ReadonlyArray<Program.Any>, at: typeof versions) =>
    ProcessLedger.recover({
      programs: installs,
      place: computer,
      versions: at,
      sendFrom: p.sendFrom,
      ...installed.recovery,
    }).pipe(
      Effect.provideService(ScriptHost, {
        ...p.scripts,
        ledger: flaky,
        place: options.place ?? p.scripts.place,
        permits: (tx, metadata, at) =>
          options.verify?.(metadata, at) ?? p.scripts.permits(tx, metadata, at),
        verify: (metadata, at) => {
          const answer = options.verify?.(metadata, at);
          return Effect.tap(
            answer === undefined ? p.scripts.verify(metadata, at) : Effect.succeed(answer),
            () =>
              Effect.flatMap(Looking, (looking) =>
                looking ? Effect.void : (options.afterVerify?.(at) ?? Effect.void),
              ),
          );
        },
        watch: (to, metadata, wait) =>
          p.scripts.watch(
            to,
            metadata,
            wait && { ...wait, look: Effect.provideService(wait.look, Looking, true) },
          ),
        setAside: (to, id) =>
          Effect.andThen(p.scripts.setAside(to, id), options.afterAside ?? Effect.void),
        dispatch: (issuer, action) =>
          Effect.andThen(
            options.beforeDispatch?.(action.to.name, action.message) ?? Effect.void,
            p.scripts.dispatch(issuer, action),
          ),
      }),
      Effect.provideService(BindingWait, length),
      Effect.provideService(BindingRecheck, options.recheck ?? Duration.minutes(4)),
      Effect.provideService(KnownPrograms, declarations),
      Effect.provideContext(Context.merge(services, options.extra?.services ?? Context.empty())),
      Effect.provideService(Tree, {
        ...sources,
        resume: (saved) =>
          Effect.suspend(() => {
            const reason = options.refuses?.();
            return reason ? Effect.fail(new TreeRefused({ reason })) : sources.resume(saved);
          }),
      }),
      Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
      Effect.provideService(RemoteLedger, {
        ...runner,
        append: (stream, key, entry, ...rest) =>
          Effect.tap(runner.append(stream, key, entry, ...rest), () =>
            stream.startsWith("processes/")
              ? (options.afterFact?.(stream.slice("processes/".length), entry.type) ?? Effect.void)
              : Effect.void,
          ),
      }),
    );
  let scope = yield* Scope.fork(yield* Effect.scope);
  let registry = yield* open(programs, versions).pipe(Scope.provide(scope));
  /** Take the host down, and open it again on the same ledger. */
  const down = Effect.suspend(() => Scope.close(scope, Exit.void));
  const up = Effect.gen(function* () {
    scope = yield* Scope.fork(yield* Effect.scope);
    registry = yield* open(programs, versions).pipe(Scope.provide(scope));
  });
  const restart = Effect.andThen(down, up);
  /** Take the host down, and open it with this program at a later version in place of the one with its name. */
  const reinstall = (program: Program.Any, at: typeof plan.version) =>
    Effect.andThen(
      Effect.andThen(
        down,
        Effect.sync(() => {
          const { name } = Program.binding(program);
          programs = [...programs.filter((one) => Program.binding(one).name !== name), program];
          versions.set(program, at);
        }),
      ),
      up,
    );
  let count = 0;
  /** Start a project process under a name: serving `changes`, not serving it, or an extra program. */
  const start = Effect.fnUntraced(function* (
    name: string,
    serves: boolean | Program.Any = true,
    at = room,
    /** As the project's runner starts one from a start file, which alone may change version while it runs. */
    root = false,
    args?: unknown,
  ) {
    const program = typeof serves !== "boolean" ? serves : serves ? servingProgram : idleProgram;
    const child = {
      name: Process.Name.make(name),
      room: at,
      program,
      version: versions.get(program)!,
      ...(root && { role: "root" as const }),
      ...(args !== undefined && { args }),
    };
    const answer = started(
      yield* registry.start(child as Parameters<typeof registry.start>[0], {
        ...installed.call,
        id: name + "-" + count++,
      }),
    );
    return { name: child.name, room: at, id: answer.id!, computer };
  });
  /** Start an extra program under a name with its args. */
  const run = Effect.fnUntraced(function* (name: string, program: Program.Any, args: unknown) {
    const child = {
      name: Process.Name.make(name),
      room,
      program,
      version: versions.get(program)!,
      args,
    };
    const answer = started(
      yield* registry.start(child as Parameters<typeof registry.start>[0], {
        ...installed.call,
        id: name + "-" + count++,
      }),
    );
    const to = { name: child.name, room, id: answer.id!, computer };
    yield* opener.run(p.submit(to, delivery("ask-" + count++), { ...wake, data: {} }));
    return to;
  });
  /** Send a process one input, as whoever opened the host. */
  const tell = (to: Parameters<typeof p.submit>[0], message: Schema.Json) =>
    opener.run(p.submit(to, delivery("tell-" + count++), message));
  const observe = <A, E>(stream: string, check: Effect.Effect<A, E>, ready: (a: A) => boolean) =>
    Effect.gen(function* () {
      for (;;) {
        const after = yield* ledger.transaction((tx) => tx.head(stream).revision);
        const value = yield* check;
        if (ready(value)) return value;
        yield* ledger.wait(stream, after);
      }
    });
  const rows = (name: typeof Process.Name.Type) => read(ledger, ProcessLedger.streamOf(name));
  const released = (name: typeof Process.Name.Type) =>
    observe(ProcessLedger.streamOf(name), rows(name), (all) =>
      all.some((row) => row.type === "released"),
    );
  const child = (name: typeof Process.Name.Type) =>
    observe(ProcessLedger.streamOf(name), registry.whereis(name), Option.isSome).pipe(
      Effect.map(Option.getOrThrow),
    );
  /** Stop a project process and wait until its name is free. */
  const stop = Effect.fnUntraced(function* (name: typeof Process.Name.Type) {
    const before = (yield* rows(name)).filter((row) => row.type === "released").length;
    yield* registry.terminateChild(name, { ...installed.call, id: "stop-" + name + "-" + count++ });
    yield* observe(
      ProcessLedger.streamOf(name),
      rows(name),
      (all) => all.filter((row) => row.type === "released").length > before,
    );
  });
  const job = Process.Name.make("job" + draw.id);
  let sent = 0;
  /**
   * Start the job, and send it nothing yet. `args` are its checked arguments and `name` a name of its own. `saved` replaces what its launch
   * saves as arguments, as nobody's checked start would.
   */
  const register = Effect.fnUntraced(function* (
    borrowed: readonly Borrowed[],
    at = room,
    start: { readonly args?: unknown; readonly name?: string; readonly saved?: Schema.Json } = {},
  ) {
    const name = Process.Name.make(start.name ?? job);
    const checked = Result.getOrThrow(plan.spec(name, at, start.args ?? {}, borrowed));
    const spec =
      start.saved === undefined
        ? checked
        : { ...checked, args: { ...checked.args, args: start.saved } };
    const { id } = started(
      yield* registry.start(spec, {
        ...installed.call,
        id: "launch" + (start.name === undefined ? "" : "-" + start.name),
      }),
    );
    const to = { name, id: id!, room: at, computer };
    const submit = (message: Schema.Json, by: "guest" | "owner" = "guest") => {
      const local = delivery("send-" + sent++);
      return by === "guest"
        ? f.run((owned ? f.p : p).submit(to, local, message))
        : second.run(second.p.submit(to, local, message));
    };
    return { to, submit, step: (slot: number) => Script.childName(id!, slot) };
  });
  const launch = (...given: Parameters<typeof register>) =>
    Effect.tap(register(...given), ({ submit }) => submit(wake));
  /** Start the job with these saved args, as an earlier build wrote them, then open the ledger again with this build. */
  const launchSaved = Effect.fnUntraced(function* (borrowed: Schema.Json) {
    const spec = Result.getOrThrow(plan.spec(job, room, {}, []));
    const before = Program.make(plan.registration, { args: Schema.Json }).pipe(
      Program.inputs(Schema.Json, () => Effect.void),
    );
    const earlier = yield* Scope.fork(yield* Effect.scope);
    yield* Scope.close(scope, Exit.void);
    const old = yield* open(
      [before, servingProgram, idleProgram],
      new Map([...versions, [before, spec.version!]]),
    ).pipe(Scope.provide(earlier));
    const args = { ...spec.args, borrowed } as Schema.Json;
    const child = { ...spec, program: before, args };
    const { id } = started(yield* old.start(child, { ...installed.call, id: "launch" }));
    yield* Scope.close(earlier, Exit.void);
    scope = yield* Scope.fork(yield* Effect.scope);
    registry = yield* open(programs, versions).pipe(Scope.provide(scope));
    const to = { name: job, id: id!, room, computer };
    const submit = (message: Schema.Json) =>
      f.run((owned ? f.p : p).submit(to, delivery("send-" + sent++), message));
    yield* submit(wake);
    return { to, submit, step: (slot: number) => Script.childName(id!, slot) };
  });
  const journal = (to: { readonly name: string; readonly id: string }) =>
    "journal/" + to.name + "#" + to.id;
  const records = (to: { readonly name: string; readonly id: string }) =>
    Effect.map(read(ledger, journal(to)), (all) =>
      all.map((row) => (row.body as { record?: Record<string, unknown> }).record ?? {}),
    );
  const wait = (record: Record<string, unknown>) =>
    (record["state"] as { states?: Record<string, unknown> } | undefined)?.states?.[
      "binding-wait"
    ] as
      | { readonly waiting?: boolean; readonly deadline?: number; readonly held?: unknown[] }
      | undefined;
  /** Wait until a runner has saved its wait with this many inputs held or more, and answer its deadline. */
  const blocked = (to: { readonly name: string; readonly id: string }, held = 0) =>
    observe(journal(to), records(to), (all) => {
      const now = wait(all.at(-1) ?? {});
      return now?.waiting === true && now.held!.length >= held;
    }).pipe(Effect.map((all) => wait(all.at(-1)!)!.deadline!));
  /** Wait until a runner has handled `count` timeouts. */
  const handled = (to: { readonly name: string; readonly id: string }, count: number) =>
    observe(journal(to), records(to), (all) => {
      const tags = all.map((r) => (r["msg"] as { _tag?: string } | undefined)?._tag);
      const fired = tags.flatMap((tag, i) => (tag === "fired" ? [i] : []));
      return fired.length >= count && tags.slice(fired[count - 1]!).includes("step_ok");
    });
  const ends = (all: ReadonlyArray<Record<string, unknown>>) =>
    all.filter((r) =>
      ["step_ok", "step_err"].includes(String((r["msg"] as { _tag?: string } | undefined)?._tag)),
    ).length;
  /** How many steps a runner has saved an end of, whether or not the step was dropped. */
  const steps = (to: { readonly name: string; readonly id: string }) =>
    Effect.map(records(to), ends);
  /** Wait until a runner has saved the ends of this many steps. */
  const saved = (to: { readonly name: string; readonly id: string }, count: number) =>
    observe(journal(to), records(to), (all) => ends(all) >= count);
  /** Wait until a runner has no timer that is due and its last step is saved, however many timers that took. */
  const quiet = (to: { readonly name: string; readonly id: string }) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      observe(journal(to), records(to), (all) => {
        const tags = all.map((r) => (r["msg"] as { _tag?: string } | undefined)?._tag);
        const state = all.at(-1)?.["state"] as
          | { readonly timers?: ReadonlyArray<{ readonly at: number }> }
          | undefined;
        return (
          tags.lastIndexOf("step_ok") > tags.lastIndexOf("fired") &&
          !state?.timers?.some((t) => t.at <= now)
        );
      }),
    );
  /** Wait until some runner of the job has saved the job's deadline: its first block. */
  const stalled = observe(
    "os/binding-deadlines",
    read(ledger, "os/binding-deadlines"),
    (all) => all.length > 0,
  );
  /** Fail one ledger read of the runner with this id, after `after` of its reads pass. */
  const fail = (id: string, after: number) =>
    Effect.sync(() => {
      outage = { id, after };
    });
  /** Wait until the failed read happened and the runner saved the step that met it. A runner that died of it never does. */
  const failed = (to: { readonly name: string; readonly id: string }) =>
    Effect.andThen(
      Queue.take(struck),
      observe(journal(to), records(to), (all) => {
        const tags = all.map((r) => (r["msg"] as { _tag?: string } | undefined)?._tag);
        return tags.lastIndexOf("step_ok") > tags.lastIndexOf("fired");
      }),
    );
  /** Pause or resume a public job. */
  const hold = Effect.fnUntraced(function* (to: PauseRequest["to"], action: "pause" | "resume") {
    const ask = request(to, action, "hold-" + count++);
    const answer = yield* control(command(ask), "exec", ask);
    if (answer._tag !== "accepted") return yield* Effect.die(new Error("refused " + action));
  });
  /** What became of each of the guest's sends. */
  const outcomes = Effect.map(f.run(f.p.find()), (sends) =>
    sends.flatMap(({ outcome }) => outcome?._tag ?? []),
  );
  /** Stop or kill a public job, as the host's own opener. */
  const act = (ask: JobRequest) => control(line(ask), "prompt", ask);
  /** Wait until `total` calls reached a provider. */
  const called = (total: number) =>
    Effect.gen(function* () {
      while (calls.length < total) yield* Queue.take(arrivals);
      return calls.slice();
    });
  return {
    ...f,
    plan,
    declarations,
    unknown,
    calls,
    called,
    access,
    /** Takes how one failed provider call ended for its leaf. */
    failure: Queue.take(failures),
    /** Takes one refused permission check by a provider call. */
    denied: Queue.take(denied),
    start,
    run,
    tell,
    versions,
    /** The installed guard, to ask it about one input. */
    guard,
    /** Every state a process has saved, as its journal keeps them now. */
    states: (to: { readonly name: string; readonly id: string }) =>
      Effect.map(records(to), (all) => {
        const { state } = all.findLast((r) => "state" in (r as object)) as {
          state: { states: Record<string, Schema.Json> };
        };
        return state.states;
      }),
    stop,
    child,
    released,
    rows,
    observe,
    blocked,
    stalled,
    fail,
    failed,
    handled,
    quiet,
    hold,
    act,
    outcomes,
    restart,
    reinstall,
    down,
    up,
    steps,
    saved,
    register,
    launch,
    launchSaved,
    job,
    registry: () => registry,
  };
});

/** Whether a runner's journal saved its end with this class. */
export const endedAs = (
  f: Pick<Effect.Success<ReturnType<typeof world>>, "ledger">,
  to: { readonly name: string; readonly id: string },
  reason: string,
) =>
  Effect.map(read(f.ledger, "journal/" + to.name + "#" + to.id), (rows) =>
    JSON.stringify(rows).includes('"class":"' + reason + '"'),
  );
