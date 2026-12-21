/** A single project or personal computer, for the lifetime of the caller's scope. */
import { dirname } from "node:path";

import { Sender } from "@kalfa/identity";
import { Door, StartRefused, Target } from "@kalfa/kernel";
import { defaults, Ledger, RemoteLedger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { type Journal, Process, type Program, type Supervisor } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { type Array, Context, Effect, Equal, Exit, Layer, Redacted, Schema, Scope } from "effect";
import { SecureRandom } from "effect/crypto";

import { acquire, Computer, failed, OpenFailed, owner } from "./Computer.ts";
import { controls } from "./Control.ts";
import type { ControlAuthority } from "./ControlAdmission.ts";
import type { Fabsh } from "./Fabsh.ts";
import { projectHost } from "./Gateway.ts";
import { attachPersonal, directory } from "./Personal.ts";
import { connection } from "./ProjectConnection.ts";
import { access, type ConnectionFailed } from "./ProjectFile.ts";
import { projectService } from "./ProjectTLS.ts";
import { shared, roomHost } from "./RoomFlow.ts";
import { routing } from "./Routing.ts";
import type { Binding, Call } from "./RoutingLedger.ts";
import { commands, ScriptHost } from "./Send.ts";
import { stamped, rules } from "./Writers.ts";

export { Computer, OpenFailed };
export { Owner } from "./RoutingLedger.ts";
export { prepare } from "./Personal.ts";
export { connectProject, confirmTrust } from "./ProjectConnection.ts";

type Programs = readonly Program.Any[];
type Required<P extends Programs> = Exclude<
  ProcessLedger.RequirementsOf<P[number]>,
  Process | Journal | Supervisor
>;
type Needs<P extends Programs> = Exclude<Required<P>, ScriptHost>;
interface Installation<P extends Programs> {
  readonly rootAvailable?: Effect.Effect<boolean>;
  readonly flow?: typeof shared;
  readonly file: string;
  readonly authorityHome?: string;
  readonly shell?: Fabsh;
  readonly computer: typeof Computer.Type;
  readonly programs: P;
  readonly senders: Array.NonEmptyReadonlyArray<Sender>;
  readonly authority?: ControlAuthority;
  readonly versions?: ReadonlyMap<Program.Any, string>;
}

export interface Runner<P extends Programs> extends Omit<
  ReturnType<typeof commands>,
  "sendFrom" | "scripts" | "bind" | "admit" | "prepare"
> {
  readonly control: ReturnType<Effect.Success<ReturnType<typeof controls>>["forRunner"]>;
  readonly gateway: ReturnType<typeof projectService> | undefined;
  readonly calls:
    | Pick<ReturnType<typeof routing>, "send" | "status" | "mount" | "door">
    | undefined;
  readonly attach: (
    binding: Binding,
    inputs: readonly Call["to"][],
    mounts?: readonly { path: string; binding: Binding }[],
  ) => Effect.Effect<ReturnType<typeof connection>, ConnectionFailed, Scope.Scope>;
  readonly whereis: Process["Service"]["whereis"];
  readonly start: <A extends P[number]>(
    target: typeof Target.Type,
    child: ProcessLedger.ChildSpec<A>,
  ) => Effect.Effect<typeof Process.StartAnswer.Type, StartRefused, Door>;
}

const invalid = (cause?: unknown) =>
  new StartRefused({ reason: "invalid", cause: Redacted.make(cause) });
const unavailable = (cause: unknown) =>
  new StartRefused({ reason: "unavailable", cause: Redacted.make(cause) });
const strict = { onExcessProperty: "error" } as const;

/** Private to the installer. Neither capability enters the runner or a program's context. */
export interface ProjectHost {
  readonly ledger: Ledger["Service"];
  readonly bind: ReturnType<typeof commands>["bind"];
}
type Services<P extends Programs, R> = (
  host: ProjectHost,
) => Effect.Effect<Context.Context<Required<P>>, OpenFailed, Scope.Scope | R>;
const install = Effect.fnUntraced(function* <P extends Programs, R>(
  options: Installation<P>,
  provide: Services<P, R>,
) {
  const computer = yield* Schema.decodeUnknownEffect(
    Computer,
    strict,
  )(options.computer).pipe(Effect.mapError(failed("computer")));
  const senders = yield* Schema.decodeUnknownEffect(
    Schema.NonEmptyArray(Sender),
    strict,
  )(options.senders).pipe(Effect.mapError(failed("computer")));
  const programs: ReadonlyArray<P[number]> = options.programs.slice();
  const versions = new Map(options.versions);
  const db = yield* acquire(options.file);
  const bound = yield* controls(computer, senders, options.authority);
  const admitted = rules([...programs, (options.flow ?? shared).program], bound.mayStop);
  const raw = yield* Layer.build(
    Sqlite.layer(Sqlite.fromNodeSqlite(db), defaults, admitted.list).pipe(
      Layer.provide(admitted.layer),
    ),
  ).pipe(Effect.mapError(failed("storage")));
  const { runner } = yield* stamped(raw, senders);
  const root = yield* owner(runner, computer);
  const provided = yield* Layer.build(
    Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
      Layer.provide(Layer.succeed(RemoteLedger, runner)),
    ),
  );
  const rooms = roomHost({ ...options, computer, programs, versions }, runner, root, raw);
  const { sendFrom, submit, send, find, lookup, step, fabsh, scripts, bind } = commands(
    runner,
    computer,
    senders,
    rooms.programs,
    root,
    raw,
    rooms,
  );
  const services = Context.merge(
    Context.merge(
      Context.make(Scope.Scope, yield* Effect.scope),
      yield* provide({ ledger: Context.get(raw, Ledger), bind }).pipe(
        Effect.provideService(ScriptHost, scripts),
      ),
    ).pipe(Context.add(ScriptHost, scripts)),
    provided,
  );
  const processes = yield* rooms
    .recover(sendFrom, scripts)
    .pipe(Effect.provideContext(services), Effect.mapError(failed("history")));
  const caller = { name: "root", pid: Process.Pid.make(SecureRandom.uuidV4Unsafe()) };
  const check = Effect.fnUntraced(function* (target: typeof Target.Type) {
    const { project, sender, senders: checked } = yield* (yield* Door).check(Object.freeze(target));
    if (
      computer.project !== project ||
      !Equal.equals(sender, senders[0]) ||
      !Equal.equals(checked === undefined ? [sender] : checked, senders)
    )
      return yield* new StartRefused({ reason: "unauthenticated" });
  });
  const start: Runner<P>["start"] = Effect.fn("os.node.start")(function* (target, child) {
    const request = yield* Schema.decodeUnknownEffect(
      Target,
      strict,
    )(target).pipe(Effect.mapError(invalid));
    const spec = { ...child, room: request.room };
    if (
      /^(?:rooms|steps|unnamed)\//u.test(request.name) ||
      request.name !== child.name ||
      (child.room !== undefined && request.room !== child.room) ||
      !programs.includes(child.program) ||
      versions.get(child.program) !== child.version
    )
      return yield* invalid();
    yield* check(request);
    const id = JSON.stringify([
      computer.project,
      senders.length === 1 ? senders[0] : senders,
      request.room,
      request.name,
      request.id,
    ]);
    return yield* processes
      .start(spec, { id, root, caller })
      .pipe(Effect.catchDefect((cause) => Effect.fail(unavailable(cause))));
  });
  const ledger = Context.get(raw, Ledger);
  const host = Computer.guards.project(computer)
    ? yield* projectHost(ledger, computer, root, programs, { rooms, options: options.shell ?? {} })
    : undefined;
  const route = { ledger, computer, root, senders, programs, rooms };
  const attach: Runner<P>["attach"] = Effect.fnUntraced(function* (binding, inputs, mounts = []) {
    if (
      !Computer.guards.personal(computer) ||
      root !== binding.issuer ||
      computer.project !== binding.project ||
      computer.owner !== binding.sender.actsFor ||
      !Equal.equals(senders.at(-1), binding.sender) ||
      (senders.length !== 1 &&
        !(
          senders.length === 2 &&
          Sender.guards.agent(senders[0]) &&
          senders[0].actsFor === computer.owner
        ))
    )
      return yield* access();
    const home = yield* attachPersonal(
      ledger,
      root,
      computer,
      yield* directory(dirname(options.file)),
    );
    const saved = yield* home.saved;
    if (saved.key !== binding.sender.key || saved.grant !== binding.grant) return yield* access();
    return connection(home, routing({ ...route, binding, inputs, mounts }));
  });
  const calls = host ? routing({ ...route, host }) : undefined;
  return {
    attach,
    calls: calls
      ? { send: calls.send, status: calls.status, mount: calls.mount, door: calls.door }
      : undefined,
    start,
    send,
    submit,
    find,
    lookup,
    step,
    fabsh,
    gateway: host ? projectService(host, runner, options.authorityHome) : undefined,
    control: bound.forRunner(runner, root),
    whereis: processes.whereis,
  };
});

/** A failed open gives up all partial workers and the lock even if the caller keeps its scope. */
export const openWith = <const P extends Programs, R>(
  options: Installation<P>,
  provide: Services<P, R>,
): Effect.Effect<Runner<P>, OpenFailed, Scope.Scope | Exclude<R, ScriptHost>> =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    return yield* install(options, provide).pipe(
      Scope.provide(scope),
      Effect.catchDefect((cause) => Effect.fail(failed("program")(cause))),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    );
  });

export const open = <const P extends Programs>(
  options: Installation<P>,
): Effect.Effect<Runner<P>, OpenFailed, Scope.Scope | Needs<P>> =>
  openWith<P, Required<P>>(options, () => Effect.context<Required<P>>());
