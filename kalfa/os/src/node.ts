/** A single project or personal computer, for the lifetime of the caller's scope. */
import { Sender } from "@kalfa/identity";
import { Door, StartRefused, Target } from "@kalfa/kernel";
import { defaults, Failure, RemoteLedger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { type Journal, Process, Program, type Supervisor } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { admissions } from "@kalfa/program/view";
import { type Array, Context, Effect, Equal, Exit, Layer, Redacted, Schema, Scope } from "effect";
import { SecureRandom } from "effect/crypto";

import { acquire, Computer, failed, OpenFailed, owner } from "./Computer.ts";
import { stamped, writer } from "./Writers.ts";

export { Computer, OpenFailed };

const Recipient = Schema.Struct({ name: Process.Name, id: Process.Id });
type Programs = readonly Program.Any[];
type Needs<P extends Programs> = Exclude<
  ProcessLedger.RequirementsOf<P[number]>,
  Process | Journal | Supervisor
>;
interface Installation<P extends Programs> {
  readonly file: string;
  readonly computer: typeof Computer.Type;
  readonly programs: P;
  readonly senders: Array.NonEmptyReadonlyArray<Sender>;
  readonly versions?: ReadonlyMap<Program.Any, string>;
}

export interface Runner<P extends Programs> {
  readonly whereis: Process["Service"]["whereis"];
  readonly start: <A extends P[number]>(
    target: typeof Target.Type,
    child: ProcessLedger.ChildSpec<A>,
  ) => Effect.Effect<typeof Process.StartAnswer.Type, StartRefused, Door>;
  readonly send: (
    to: typeof Recipient.Type,
    delivery: Program.DeliveryId,
    body: Schema.Json,
  ) => Effect.Effect<void, StartRefused, Door>;
}

const invalid = (cause?: unknown) =>
  new StartRefused({ reason: "invalid", cause: Redacted.make(cause) });
const unavailable = (cause: unknown) =>
  new StartRefused({ reason: "unavailable", cause: Redacted.make(cause) });
const strict = { onExcessProperty: "error" } as const;

const install = Effect.fnUntraced(function* <P extends Programs>(options: Installation<P>) {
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
  const admitted = admissions(programs, { writer });
  const raw = yield* Layer.build(
    Sqlite.layer(Sqlite.fromNodeSqlite(db), defaults, admitted.list).pipe(
      Layer.provide(admitted.layer),
    ),
  ).pipe(Effect.mapError(failed("storage")));
  const { runner, client } = yield* stamped(raw, senders);
  const root = yield* owner(runner, computer);
  const provided = yield* Layer.build(
    Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
      Layer.provide(Layer.succeed(RemoteLedger, runner)),
    ),
  );
  const services = Context.merge(yield* Effect.context<Scope.Scope | Needs<P>>(), provided);
  const processes = yield* ProcessLedger.recover({
    programs,
    place: computer.place,
    versions,
    root,
  }).pipe(
    Effect.provideContext(Context.add(services, RemoteLedger, runner)),
    Effect.mapError(failed("history")),
  );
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
  const send: Runner<P>["send"] = Effect.fn("os.node.send")(
    function* (recipient, delivery, message) {
      const { name, id } = yield* Schema.decodeUnknownEffect(
        Recipient,
        strict,
      )(recipient).pipe(Effect.mapError(invalid));
      if (!Schema.is(Program.DeliveryId)(delivery) || !Schema.is(Schema.Json)(message))
        return yield* invalid();
      const body = structuredClone(message);
      const room = yield* ProcessLedger.roomOf(client, name, id).pipe(Effect.mapError(unavailable));
      if (!room) return yield* invalid();
      yield* check({ name, room, id: delivery });
      const sent = yield* ProcessLedger.deliver(client, { name, id, room }, delivery, body).pipe(
        Effect.mapError((cause) =>
          Schema.is(Failure)(cause) ? unavailable(cause) : invalid(cause),
        ),
      );
      if (!sent) return yield* invalid();
    },
  );
  return { start, send, whereis: processes.whereis };
});

/** A failed open gives up all partial workers and the lock even if the caller keeps its scope. */
export const open = <const P extends Programs>(
  options: Installation<P>,
): Effect.Effect<Runner<P>, OpenFailed, Scope.Scope | Needs<P>> =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    return yield* install(options).pipe(
      Scope.provide(scope),
      Effect.catchDefect((cause) => Effect.fail(failed("program")(cause))),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    );
  });
