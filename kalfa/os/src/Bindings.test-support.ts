import { Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  Cause,
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Queue,
  Result,
  Schedule,
  Schema,
  Scope,
} from "effect";

import {
  BindingRecheck,
  BindingWait,
  type Borrowed,
  capabilities,
  KnownPrograms,
  type Shape,
} from "./Bindings.ts";
import { Script, Tree } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { install, native, root, script, version } from "./Pack.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { commands, ScriptHost } from "./Send.ts";

const blank = {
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
class Watch extends Context.Service<Watch, Program.Provider<typeof watch>>()(
  "bindings-test/watch",
) {}
const probe = { probe: Schema.String.annotate({ actions: [] }) };
const go = { go: Schema.Struct({ n: Schema.Int }).annotate({ actions: [] }) };

export const room = "public";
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
  /** Runs before a runner sends an action, with the target's name. */
  readonly beforeDispatch?: (name: string) => Effect.Effect<void>;
  /** When set, a leaf tries its call again this often while it fails with `BindingUnavailable`. */
  readonly retry?: Duration.Duration;
  /** More programs to install, and the services they need. */
  readonly extra?: {
    readonly programs: ReadonlyArray<Program.Any>;
    readonly services: Context.Context<never>;
  };
}

interface Call {
  readonly to: string;
  readonly id: string;
  readonly n: number;
}

/** A world with the job's script, a serving program and a program that serves nothing, both startable by name. */
export const world = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  options: Options = {},
) {
  const calls: Call[] = [];
  const arrivals = yield* Queue.unbounded<Call>();
  const access = { allowed: true };
  const denied = yield* Queue.unbounded<true>();
  /** How each failed provider call ended for its leaf: the failure's tag, or `defect`. */
  const failures = yield* Queue.unbounded<string>();
  const listener = Program.make("listener", { ...blank, inputs: probe, provides: [watch] });
  const push = Program.make("push", {
    ...blank,
    inputs: go,
    needs: [{ service: Watch, contract: watch }] as const,
  });
  const { pack, tree } = yield* install(draw, [
    script("outer", outer),
    script("inner", inner),
    native("listener", {
      declaration: listener,
      implementation: Program.implement(listener, { inputs: { probe: () => Effect.void } }),
    }),
    native("push", {
      declaration: push,
      implementation: Program.implement(push, {
        inputs: {
          go: ({ n }) =>
            Effect.asVoid(
              Effect.flatMap(Watch, (w) => {
                const call = w
                  .call(n)
                  .pipe(
                    Effect.tapCause((cause) =>
                      Queue.offer(
                        failures,
                        Cause.hasDies(cause)
                          ? "defect"
                          : String((Cause.squash(cause) as { _tag?: unknown })._tag),
                      ),
                    ),
                  );
                const every = options.retry;
                return every === undefined
                  ? call
                  : Effect.retry(call, {
                      while: (e) => e._tag === "BindingUnavailable",
                      schedule: Schedule.spaced(every),
                    });
              }),
            ),
        },
      }),
    }),
  ]);
  const plan = yield* Script.prepare(pack, root, "outer").pipe(Effect.provideService(Tree, tree));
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
  const known = new Map<string, readonly [Program.Declaration, string]>([
    ["svc-listener", [serving, version(7)]],
    ["svc-other", [idle, version(8)]],
  ]);
  const extra = options.extra?.programs ?? [];
  const programs = [...plan.programs, servingProgram, idleProgram, ...extra];
  const versions = new Map([
    ...plan.versions,
    [servingProgram, version(7)],
    [idleProgram, version(8)],
    ...extra.map((program, i) => [program, version(9 + i)] as const),
  ]);
  const f = yield* lab(draw, programs);
  for (const change of pack.changes) yield* f.change(change);
  const { runner, ledger, computer, project, guest } = f;
  const p = commands(
    runner,
    { place: computer, project },
    [guest],
    programs,
    f.root,
    Context.make(Ledger, ledger),
  );
  const shapes = new Map<string, Shape>(
    [plan, ...plan.imports.values()].flatMap((item) =>
      "shape" in item ? [[item.registration, item.shape as Shape] as const] : [],
    ),
  );
  const declarations = (program: string, at: string) => {
    const found = known.get(program);
    return found && found[1] === at ? found[0] : undefined;
  };
  const services = capabilities(
    {
      ledger,
      verify: () =>
        Effect.as(access.allowed ? Effect.void : Queue.offer(denied, true), access.allowed),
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
  const open = ProcessLedger.recover({
    programs,
    place: computer,
    versions,
    sendFrom: p.sendFrom,
  }).pipe(
    Effect.provideService(ScriptHost, {
      ...p.scripts,
      dispatch: (issuer, action) =>
        Effect.andThen(
          options.beforeDispatch?.(action.to.name) ?? Effect.void,
          p.scripts.dispatch(issuer, action),
        ),
    }),
    Effect.provideService(BindingWait, options.wait ?? (yield* BindingWait)),
    Effect.provideService(BindingRecheck, options.recheck ?? Duration.minutes(4)),
    Effect.provideService(KnownPrograms, declarations),
    Effect.provideContext(Context.merge(services, options.extra?.services ?? Context.empty())),
    Effect.provideService(Tree, yield* f.browser()),
    Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
    Effect.provideService(RemoteLedger, runner),
  );
  let scope = yield* Scope.fork(yield* Effect.scope);
  let registry = yield* open.pipe(Scope.provide(scope));
  const restart = Effect.gen(function* () {
    yield* Scope.close(scope, Exit.void);
    scope = yield* Scope.fork(yield* Effect.scope);
    registry = yield* open.pipe(Scope.provide(scope));
  });
  let count = 0;
  /** Start a project process under a name, serving `changes` or not. */
  const start = Effect.fnUntraced(function* (name: string, serves = true) {
    const child = {
      name: Process.Name.make(name),
      room,
      program: serves ? servingProgram : idleProgram,
      version: serves ? version(7) : version(8),
    };
    const answer = started(yield* registry.start(child, { id: name + "-" + count++ }));
    return { name: child.name, room, id: answer.id!, computer };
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
        id: name + "-" + count++,
      }),
    );
    const to = { name: child.name, room, id: answer.id!, computer };
    yield* f.run(p.submit(to, delivery("ask-" + count++), wake));
    return to;
  });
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
    yield* registry.terminateChild(name, { id: "stop-" + name + "-" + count++ });
    yield* observe(
      ProcessLedger.streamOf(name),
      rows(name),
      (all) => all.filter((row) => row.type === "released").length > before,
    );
  });
  const job = Process.Name.make("job" + draw.id);
  let sent = 0;
  const launch = Effect.fnUntraced(function* (borrowed: readonly Borrowed[]) {
    const spec = Result.getOrThrow(plan.spec(job, room, {}, borrowed));
    const { id } = started(yield* registry.start(spec, { id: "launch" }));
    const to = { name: job, id: id!, room, computer };
    const submit = (message: Schema.Json) =>
      f.run(p.submit(to, delivery("send-" + sent++), message));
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
    ] as { readonly waiting?: boolean; readonly deadline?: number } | undefined;
  /** Wait until a runner has saved its wait, and answer its deadline. */
  const blocked = (to: { readonly name: string; readonly id: string }) =>
    observe(journal(to), records(to), (all) => wait(all.at(-1) ?? {})?.waiting === true).pipe(
      Effect.map((all) => wait(all.at(-1)!)!.deadline!),
    );
  /** Wait until a runner has handled `count` timeouts. */
  const handled = (to: { readonly name: string; readonly id: string }, count: number) =>
    observe(journal(to), records(to), (all) => {
      const tags = all.map((r) => (r["msg"] as { _tag?: string } | undefined)?._tag);
      const fired = tags.flatMap((tag, i) => (tag === "fired" ? [i] : []));
      return fired.length >= count && tags.slice(fired[count - 1]!).includes("step_ok");
    });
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
    calls,
    called,
    access,
    /** Takes how one failed provider call ended for its leaf. */
    failure: Queue.take(failures),
    /** Takes one refused permission check by a provider call. */
    denied: Queue.take(denied),
    start,
    run,
    versions,
    stop,
    child,
    released,
    rows,
    observe,
    blocked,
    handled,
    restart,
    launch,
    job,
    registry: () => registry,
  };
});
