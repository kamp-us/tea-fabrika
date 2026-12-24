import { serves, type Traced } from "@kalfa/fabsh";
import { type HumanId, type ProjectId, Sender } from "@kalfa/identity";
import {
  EntryId,
  type Ledger,
  type Placed,
  type Refusal,
  RemoteLedger,
  Revision,
  RevisionConflict,
  type Transaction,
} from "@kalfa/ledger";
import { Journal, Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  Context,
  type Duration,
  Effect,
  Equal,
  Exit,
  Option,
  Result,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { BindingRecheck, BindingWait, type Borrowed, KnownPrograms } from "./Bindings.ts";
import { wrongLines } from "./BorrowedLines.ts";
import { connect, foresee, linesOf, outside, type Room } from "./Connections.ts";
import { choose, disconnect, type Typed } from "./Disconnect.ts";
import { reopened } from "./Ending.ts";
import { guardFor, standaloneDoors, type Starts } from "./Execution.ts";
import type { Fabsh, Request } from "./Fabsh.ts";
import { type Checked, contextOf, known, type Supplies } from "./Given.ts";
import type { mentionInstaller, Summons } from "./MentionAccess.ts";
import { missingIn, ownAnswer } from "./NeedParts.ts";
import { publicName, roomName, stepName } from "./Pause.ts";
import { Changes, decide, FlowSteps, Input, Outcome } from "./programs/Flow.ts";
import { StartRoom, installedRoot } from "./programs/Root.ts";
import { recoverAfter, recovering } from "./Restart.ts";
import { look, oldest, type Rooming } from "./RoomTurn.ts";
import { runsWith } from "./RunsWith.ts";
import { contractOf } from "./Script.ts";
import { Selected, startMessage } from "./ScriptRunner.ts";
import {
  current as running,
  deliveryOf,
  failure,
  keyOf,
  readAddress,
  refusals,
  ScriptHost,
  type SendFailed,
} from "./Send.ts";
import { AgentClaim, LineClaim } from "./Start.ts";
import { book, summoned } from "./StartLedger.ts";
import { SendDoor } from "./Tree.ts";
import { rows, strict, unavailable as unavailableStep } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";
import { installation } from "./Versions.ts";
import { stamped } from "./Writers.ts";

const { to, send } = ProcessLedger.Addressed.fields;
const Route = Schema.Struct({ to, send });
export const shared = {
  program: Program.supervise(Program.make("/bin/flow").pipe(Program.inputs(Input, decide)), {
    restart: Schedule.recurs(3),
  }),
  version: ProgramVersion.make("1e487e886eea4c5d6a6ae32b060a0870c3de5356231fdc903a23f3973465a58b"),
};

const hex = Schema.encodeSync(Schema.StringFromHex);
const stream = "os/steps";
const Decision = Schema.Struct({
  ...Route.fields,
  entry: EntryId,
  senders: Schema.NonEmptyArray(Sender),
  result: Schema.TaggedUnion({
    started: { to },
    refused: { reason: Outcome.cases.refused.fields.reason },
  }),
});
const decode = Schema.decodeUnknownSync(Decision, strict);
export function stepDecision(row: import("@kalfa/ledger").Entry) {
  const decision = decode(row.body);
  if (
    row.stream !== stream ||
    row.type !== "decision" ||
    row.id !== keyOf(decision.send) ||
    !Equal.equals(row.metadata.identity, { _tag: "stamped", senders: decision.senders })
  )
    throw new Error("invalid step outcome");
  return decision;
}
/** The first sender of the single stamped start for this room child. */
export const roomStarter = (
  tx: Pick<Transaction, "read" | "head">,
  room: typeof to.Type,
  job: Pick<typeof to.Type, "name" | "id">,
) =>
  Result.gen(function* () {
    const entries = yield* rows(tx, stream);
    let starter: Sender | undefined;
    for (const row of entries) {
      const decision = yield* Result.mapError(
        Schema.decodeUnknownResult(Decision, strict)(row.body),
        unavailableStep,
      );
      const { result, senders } = decision;
      if (result._tag !== "started" || result.to.id !== job.id) continue;
      if (
        starter ||
        row.type !== "decision" ||
        row.id !== keyOf(decision.send) ||
        !Equal.equals(decision.to, room) ||
        !Equal.equals(result.to, { ...room, ...job }) ||
        !Equal.equals(row.metadata.identity, { _tag: "stamped", senders })
      )
        return yield* Result.fail(unavailableStep());
      starter = senders[0];
    }
    if (!starter) return yield* Result.fail(unavailableStep());
    return starter;
  });
type Check = (tx: Transaction) => Result.Result<void, SendFailed>;
type Choice = {
  readonly name: typeof Process.Name.Type;
  readonly check: Check;
  readonly approve: (id: typeof Process.Id.Type) => Effect.Effect<boolean>;
};
class Permission extends Context.Service<Permission, Choice>()("@kalfa/os/RoomPermission") {}

/** The registry supplies the expected revision. Compare it and recheck use on the same draft. */
function protectedLedger(
  ledger: Ledger["Service"],
  mentions: Installation<readonly Program.Any[]>["mentions"],
  computer: Installation<readonly Program.Any[]>["computer"],
  installed: Pick<ReturnType<typeof installation>, "executable">,
  root: typeof Process.Id.Type,
) {
  return RemoteLedger.of({
    ...ledger,
    append: (stream, id, entry, options) => {
      // The initial claim and its installer designation are indivisible. An
      // unbound process cannot run in the gap between two writes.
      if (
        entry.type === "starting" &&
        mentions &&
        mentions.targets.some((t) => ProcessLedger.streamOf(t.name) === stream)
      ) {
        const { targets, fingerprint, registerTarget } = mentions;
        const start = Schema.decodeUnknownSync(
          Schema.Struct({
            process: Process.Name,
            id: Process.Id,
            room: Schema.String,
            program: Schema.String,
          }),
        )(entry.body);
        const matching = targets.filter(
          (t) =>
            t.name === start.process &&
            t.room === start.room &&
            Program.binding(t.program).name === start.program,
        );
        if (matching.length) {
          return ledger
            .transaction<Result.Result<Placed, Refusal>>((tx) => {
              const expected = options?.expectedRevision;
              const actual = tx.head(stream).revision;
              if (expected === undefined || matching.length !== 1)
                throw new Error("ambiguous mention target");
              if (expected !== actual)
                return Result.fail(new RevisionConflict({ expected, actual }));
              const { scope, program } = matching[0]!;
              const placed = tx.append(stream, id, {
                ...entry,
                metadata: { ...entry.metadata, mention: fingerprint(scope) },
              });
              if (Result.isFailure(placed)) return placed;
              const { holder } = Result.getOrThrow(ProcessLedger.registration(tx, start.process));
              if (
                !holder ||
                holder.parent?.id !== root ||
                holder.parent.process !== "root" ||
                installed.executable(holder) !== program
              )
                throw new Error("wrong mention target");
              Result.getOrThrow(
                registerTarget(
                  tx,
                  computer,
                  installed,
                  { name: start.process, id: start.id, computer: computer.place, room: start.room },
                  scope,
                ),
              );
              return placed;
            })
            .pipe(Effect.flatMap(Effect.fromResult));
        }
      }
      if (entry.type !== "starting" || !stream.startsWith("processes/rooms/"))
        return ledger.append(stream, id, entry, options);
      return Effect.gen(function* () {
        const permit = Option.getOrThrow(yield* Effect.serviceOption(Permission));
        const expected = options?.expectedRevision;
        if (expected === undefined || ProcessLedger.streamOf(permit.name) !== stream)
          return yield* Effect.die("invalid room claim");
        const { id: child } = Schema.decodeUnknownSync(Schema.Struct({ id: Process.Id }))(
          entry.body,
        );
        if (!(yield* permit.approve(child))) return yield* Effect.die("confirmation required");
        return yield* ledger
          .transaction<Result.Result<Placed, Refusal>>((tx) => {
            const actual = tx.head(stream).revision;
            if (actual !== expected) return Result.fail(new RevisionConflict({ expected, actual }));
            const checked = permit.check(tx);
            if (Result.isFailure(checked)) throw checked.failure;
            return tx.append(stream, id, entry);
          })
          .pipe(Effect.flatMap(Effect.fromResult));
      });
    },
  });
}

type Holder = NonNullable<
  Result.Result.Success<ReturnType<typeof ProcessLedger.registration>>["holder"]
>;
/** The start of an agent that a person summons themselves. One made in a step is claimed by the guard. */
const summoning = (ledger: Ledger["Service"], summon: Summons): Ledger["Service"] => ({
  ...ledger,
  append: (stream, id, entry, options) =>
    Effect.flatMap(AgentClaim, (claimed) =>
      entry.type === "starting" && claimed === stream
        ? ledger
            .transaction<Result.Result<Placed, Refusal>>((tx) => {
              const expected = options?.expectedRevision;
              const actual = tx.head(stream).revision;
              if (expected === undefined) throw new Error("ambiguous agent start");
              return expected === actual
                ? summon(tx, stream, id, entry)
                : Result.fail(new RevisionConflict({ expected, actual }));
            })
            .pipe(Effect.flatMap(Effect.fromResult))
        : ledger.append(stream, id, entry, options),
    ),
});

/** One of the programs this project has installed. */
type Candidate = ReturnType<ReturnType<typeof installation>["candidates"]>[number];
const isSelections = Schema.is(Schema.Array(Selected));
/** Whether a step can take this name: the name of its process is made from it. */
const canName = (alias: string) =>
  Result.isSuccess(Schema.encodeResult(Schema.StringFromHex)(alias));
interface Installation<P extends readonly Program.Any[]> {
  readonly programs: P;
  readonly mentions?: ReturnType<typeof mentionInstaller>;
  readonly deployment?: string;
  readonly versions?: ReadonlyMap<Program.Any, string>;
  readonly computer: { readonly place: typeof Process.Place.Type; readonly project: ProjectId };
  readonly flow?: typeof shared;
  readonly rootAvailable?: Effect.Effect<boolean>;
  /** The wait before each life the project gives a room's flow that gets nothing done. No wait: it stays down. */
  readonly recover?: readonly Duration.Input[];
  /** The version of the runner that is open. A new one gives a flow that stayed down its lives again. */
  readonly build: string | undefined;
}

export function roomHost<P extends readonly Program.Any[]>(
  options: Installation<P>,
  ledger: Ledger["Service"],
  root: typeof Process.Id.Type,
  raw: Context.Context<Ledger>,
) {
  const {
    computer: { place },
    flow = shared,
  } = options;
  const programs = [...options.programs, flow.program];
  const doors = standaloneDoors();
  const versions = new Map(options.versions).set(flow.program, flow.version);
  const installed = installation(programs, versions, options.deployment, { place, root });
  const matches = (
    registration: string,
    version: string,
    declaration: Program.Declaration,
    program?: Program.Any,
  ) =>
    installed
      .candidates(registration, version)
      .find(
        (found) =>
          found.declaration === declaration &&
          (!program || program === found.program) &&
          installed.complete(found.program),
      );
  const availability = () => Effect.map(installed.inspect(ledger), ({ report }) => report);
  const { name: program } = Program.binding(flow.program);
  const operation = (room: string) => JSON.stringify(["room", room]);
  const request = (room: string, version: string) =>
    JSON.stringify([
      JSON.stringify(["root", root]),
      JSON.stringify([program, version, operation(room)]),
    ]);
  const choice = (tx: Transaction, room: string) => {
    const name = roomName(room);
    const registration = ProcessLedger.registration(tx, name);
    if (Result.isFailure(registration)) return {};
    const saved = registration.success;
    const { holder, life, first } = saved;
    if (!holder) return tx.head(ProcessLedger.streamOf(name)).revision === 0 ? undefined : {};
    if (
      holder.parent?.id !== root ||
      holder.parent.process !== "root" ||
      holder.program !== program ||
      !holder.version ||
      !installed.executable(holder) ||
      holder.place !== place ||
      holder.room !== room ||
      holder.role !== "flow" ||
      holder.request !== request(room, holder.version) ||
      holder.args !== undefined ||
      life.closing
    )
      return {};
    const to = { name, id: holder.id, computer: place, room };
    return { to, ready: !!first && life.started?.id === holder.id && life.fate._tag === "live" };
  };
  const current = (tx: Transaction, to: Request["to"]) => {
    const saved = choice(tx, to.room);
    return !!saved?.ready && Equal.equals(to, saved.to);
  };
  const unavailable = (cause: unknown) => Effect.fail(failure("unavailable", cause));
  // Public registrations can have any flow/ name. A script slot belongs to
  // the script only when the saved parent also matches the owner in its name.
  const publicActor = (to: Request["to"]) => {
    if (/^(?:steps|unnamed|rooms)\//u.test(to.name)) return Effect.succeed(false);
    if (!to.name.startsWith("flow/")) return Effect.succeed(true);
    const slot = Number(to.name.split("/").at(-1));
    if (!Number.isSafeInteger(slot) || slot < 0) return Effect.succeed(true);
    return ledger
      .transaction((tx) => {
        const { holder } = Result.getOrThrow(ProcessLedger.registration(tx, to.name));
        if (holder?.id !== to.id) return false;
        const owner = holder.parent?.id;
        return publicName(to.name, owner, root);
      })
      .pipe(
        Effect.mapError((cause) => failure("unavailable", cause)),
        Effect.catchDefect(unavailable),
      );
  };
  /** The newest process that had this name in the room and is gone, with what it declared. */
  const last = (room: string, alias: string) =>
    ledger
      .transaction((tx) => {
        const flow = choice(tx, room)?.to;
        const name = flow && stepName(flow.id, alias);
        if (!name || !tx.head(ProcessLedger.streamOf(name)).revision) return;
        const { holder, starts } = Result.getOrThrow(ProcessLedger.registration(tx, name));
        const start = holder ? undefined : starts.at(-1)?.start;
        const program = start && installed.executable(start);
        const declaration = program && Program.binding(program).declaration;
        if (!start?.version || !declaration) return;
        const to = { ...flow, name, id: start.id };
        return { to, registration: start.program, declaration, version: start.version };
      })
      .pipe(
        Effect.mapError((cause) => failure("unavailable", cause)),
        Effect.catchDefect(unavailable),
      );
  /** A registered process with the declaration of the program it runs, or none when this project does not have that program. */
  const describe = (holder: Holder) => {
    const executable = installed.executable(holder);
    const found = installed
      .candidates(holder.program, holder.version)
      .find((entry) => entry.program === executable);
    return found?.declaration && found.version && found.version === holder.version
      ? { registration: holder.program, declaration: found.declaration, version: found.version }
      : undefined;
  };
  /**
   * The process that the start file's line of this name started, while it can be used: one that is down and will restart can. Otherwise why
   * not, and the room of the process it is about. That room says who may hear of it. Nothing when there is no such line and none is `required`.
   */
  const summonedAs = (name: typeof Process.Name.Type, required: boolean) =>
    ledger
      .transaction((tx) => {
        const host = { computer: options.computer, root };
        const why = summoned(tx, host, name);
        if (why === "no-line" && !required) return undefined;
        const { holder } = Result.getOrThrow(ProcessLedger.registration(tx, name));
        if (why !== "ready") return { lacking: { name, why }, room: holder?.room };
        const to = holder?.room && { name, id: holder.id, computer: place, room: holder.room };
        const found = to && running(tx, to) && describe(holder);
        if (found) return { process: { to, ...found } };
        const { actual, pending } = book(tx, host);
        const room = holder?.room ?? actual.get(name)?.room ?? pending.get(name)?.choice.room;
        return { lacking: { name, why: "not-running" as const }, room };
      })
      .pipe(
        Effect.mapError((cause) => failure("unavailable", cause)),
        Effect.catchDefect(unavailable),
      );
  const local = (room: string, alias: string) =>
    ledger
      .transaction((tx) => {
        const flow = choice(tx, room)?.to;
        if (!flow) return;
        const name = stepName(flow.id, alias);
        const { holder, life, first } = Result.getOrThrow(ProcessLedger.registration(tx, name));
        if (!holder) return;
        const selected = describe(holder);
        if (
          !first ||
          life.closing ||
          life.started?.id !== holder.id ||
          holder.parent?.id !== flow.id ||
          holder.parent.process !== flow.name ||
          holder.room !== room ||
          holder.place !== place ||
          !selected
        )
          throw new Error("invalid named step");
        return { to: { name, id: holder.id, computer: place, room }, ...selected };
      })
      .pipe(
        Effect.mapError((cause) => failure("unavailable", cause)),
        Effect.catchDefect(unavailable),
      );
  /** Whether a start accepted in this room has the name: its step holds it already, or the room has yet to answer that start. */
  const claimed = (room: string, alias: string) =>
    ledger
      .transaction((tx) => {
        const found = choice(tx, room);
        if (!found) return false;
        const flow = found.to;
        // The room has steps and starts, and cannot run now to say which.
        if (!flow) return true;
        const { holder } = Result.getOrThrow(
          ProcessLedger.registration(tx, stepName(flow.id, alias)),
        );
        if (holder) return true;
        return Result.getOrThrow(rows(tx, InboxLedger.streamOf(flow.name))).some((row) => {
          if (row.type !== "addressed") return false;
          const { to, send, message } = readAddress(row.body);
          if (to.id !== flow.id || !Input.guards.start(message) || message.alias !== alias)
            return false;
          const key = keyOf(send);
          return Option.isNone(tx.get(stream, key)) && Option.isNone(tx.get(refusals, key));
        });
      })
      .pipe(
        Effect.mapError((cause) => failure("unavailable", cause)),
        Effect.catchDefect(unavailable),
      );
  /** The asker's own agent of this name, on the program that runs it. */
  const agent = (asker: HumanId, name: string) =>
    ledger
      .transaction((tx) => {
        const to = options.mentions?.ownAgent(tx, options.computer.project, asker, name);
        if (!to || to === "missing") return to;
        const { holder } = Result.getOrThrow(ProcessLedger.registration(tx, to.name));
        const executable = holder && installed.executable(holder);
        const found =
          holder &&
          installed
            .candidates(holder.program, holder.version)
            .find((entry) => entry.program === executable);
        return found?.declaration && found.version
          ? {
              to,
              registration: holder!.program,
              declaration: found.declaration,
              version: found.version,
            }
          : ("missing" as const);
      })
      .pipe(
        Effect.mapError((cause) => failure("unavailable", cause)),
        Effect.catchDefect(unavailable),
      );
  /** The job of this room that a start file or the host started under this name. */
  const named = Effect.fnUntraced(function* (room: string, name: string) {
    if (!Schema.is(Process.Name)(name)) return;
    const to = yield* ledger
      .transaction((tx) => {
        const { holder } = Result.getOrThrow(ProcessLedger.registration(tx, name));
        return holder?.room === room ? { name, id: holder.id, computer: place, room } : undefined;
      })
      .pipe(
        Effect.mapError((cause) => failure("unavailable", cause)),
        Effect.catchDefect(unavailable),
      );
    return to && (yield* publicActor(to)) ? to : undefined;
  });
  /** What this project has for its programs. Nothing is known of it before `recover`, so until then a program with a need lacks it. */
  let services: Context.Context<never> = Context.empty();
  /** The first role that this program needs and the project does not supply. A script asks its caller, and its own check says what for. */
  const hostless = ({ script, declaration }: Candidate) =>
    script || !declaration ? undefined : missingIn(services, declaration);
  /** The installed program that a start names, or none when this project cannot make the start. Admission and the room both ask here. */
  const startable = ({ alias, start, selections }: typeof Input.cases.start.Type) => {
    const { program } = start;
    const chosen: unknown = selections;
    if (!isSelections(chosen) || (alias !== undefined && !canName(alias))) return;
    const { registration } = program.source;
    const choice = chosen.find((item) => item.registration === registration)?.choice;
    const found = installed.select(registration, program.version, choice);
    return found?.declaration?.name === program.name &&
      installed.complete(found.program) &&
      !hostless(found)
      ? { ...found, declaration: found.declaration }
      : undefined;
  };
  const wiring: Room = {
    ledger,
    project: options.computer.project,
    executable: installed.executable,
  };
  /** Why a typed connection would not hold in this room now. */
  const unwired = Effect.fnUntraced(
    function* (room: string, message: Schema.Json) {
      const { _tag, ...edge } = yield* Schema.decodeUnknownEffect(Input.cases.edge)(message);
      const flow = yield* ledger.transaction((tx) => choice(tx, room)?.to);
      return flow ? yield* foresee(wiring, flow, edge) : outside;
    },
    Effect.mapError((cause) => failure("unavailable", cause)),
    Effect.catchDefect(unavailable),
  );
  /** Which connection a typed line would remove, or what is connected here. It only reads. Nothing while the room's flow is not ready. */
  const disconnecting = Effect.fnUntraced(
    function* (room: string, typed?: Typed) {
      return yield* ledger.transaction((tx) => {
        const flow = choice(tx, room);
        if (flow && !(typed ? flow.ready : flow.to)) return;
        return choose(tx, wiring, flow?.to, typed);
      });
    },
    Effect.mapError((cause) => failure("unavailable", cause)),
    Effect.catchDefect(unavailable),
  );
  const steps = (scripts: Rooming): FlowSteps["Service"] =>
    Effect.fnUntraced(function* (input, step) {
      if (Input.guards.look(input)) {
        yield* look(wiring, scripts);
        return;
      }
      const route = Schema.decodeUnknownSync(Route, strict)(step.metadata.flow);
      const { to, send } = route;
      const registration = yield* ProcessLedger.Recipient;
      if (registration !== to.id) return yield* Effect.die("wrong flow");
      const senders = yield* deliveryOf(ledger, route, step, input, options.computer).pipe(
        Effect.orDie,
      );
      if (Input.guards.disconnect(input)) {
        const { runner } = yield* Effect.scoped(stamped(raw, senders));
        const connection = Revision.make(input.connection);
        const entry = EntryId.make(step.id);
        yield* disconnect(runner, { ...route, entry, contributors: senders, connection });
        return;
      }
      if (Input.guards.edge(input)) {
        const { _tag, ...edge } = input;
        const entry = EntryId.make(step.id);
        const mail = yield* ledger
          .transaction((tx) => tx.get(InboxLedger.streamOf(to.name), entry))
          .pipe(Effect.orDie);
        const { position: since } = Option.getOrThrow(mail);
        const { runner } = yield* Effect.scoped(stamped(raw, senders));
        yield* connect(wiring, runner, { ...route, entry, since, contributors: senders }, edge);
        return;
      }
      const {
        start: { program, args, bindings },
        alias,
      } = input;
      const found = startable(input);
      const save = Effect.fnUntraced(function* (result: (typeof Decision.Type)["result"]) {
        const body = Decision.make({ ...route, entry: EntryId.make(step.id), senders, result });
        const { runner } = yield* Effect.scoped(stamped(raw, senders));
        yield* runner.append(stream, keyOf(send), { type: "decision", body }).pipe(Effect.orDie);
      });
      const invalid = Outcome.cases.refused.make({ reason: "invalid" });
      // The prompt gave the same answer before it saved this line. A line that an earlier build saved may still be refused here,
      // for whatever reason, and that is a refused start: the room goes on to its next line.
      if (!found) {
        yield* save(invalid);
        return;
      }
      const name = alias
        ? stepName(to.id, alias)
        : Process.Name.make("unnamed/" + to.id + "/" + hex(step.id));
      const message = startMessage(!!found.script, found.declaration);
      const record = Effect.fnUntraced(function* (result: typeof Outcome.Type) {
        if (!Outcome.guards.started(result)) return yield* save(result);
        const started = { ...to, name, id: result.id };
        if (message)
          yield* scripts.dispatch(to.id, {
            to: started,
            local: Program.DeliveryId.make(step.id),
            metadata: step.metadata,
            message,
          });
        yield* save({ _tag: "started", to: started });
      });
      const fields = found.declaration.args;
      const child = { name, program: found.program, room: to.room, version: program.version };
      const spec = found.script?.spec;
      const prepared = yield* Effect.result(
        Effect.gen(function* () {
          const decoded = yield* Schema.decodeUnknownEffect(
            Schema.toCodecJson(Schema.Struct(fields)),
            strict,
          )(args).pipe(runsWith(installed.executable.given(found.program)));
          if (!spec) return Object.keys(fields).length ? { args: decoded } : {};
          const saved = yield* Schema.decodeUnknownEffect(Changes)(step.metadata.changes ?? {});
          const changes = new Map(Object.entries(saved));
          const lent = bindings.flatMap((b): Borrowed[] => {
            if (!("to" in b)) return [];
            const change = changes.get(b.role);
            return [{ _tag: "process", role: b.role, to: b.to, ...(change && { change }) }];
          });
          const { contract } = found.script!;
          // A line that does not fit names what its process says and takes. Whoever may not use that process does not hear it: their job
          // asks for the right first, and reads its lines after that.
          const wrong = yield* ledger.transaction((tx) =>
            lent.every((b) => "name" in b || scripts.permits(tx, step.metadata, b.to.room, to))
              ? wrongLines(tx, { executable: installed.executable, contractOf }, contract, lent)
              : undefined,
          );
          if (wrong) return yield* Effect.fail(wrong);
          const roles = bindings.flatMap((b) => ("to" in b && !b.project ? [b.role] : []));
          return yield* Effect.fromResult(spec(name, to.room, decoded, lent, roles, true));
        }),
      );
      if (Result.isFailure(prepared)) {
        yield* record(invalid);
        return;
      }
      Object.assign(child, prepared.success);
      return { child, record };
    });
  const step = (send: typeof Route.fields.send.Type) =>
    ledger
      .transaction((tx) => {
        const row = Option.getOrUndefined(tx.get(stream, keyOf(send)));
        if (!row) return;
        const decision = stepDecision(row);
        if (!Equal.equals(decision.send, send)) throw new Error("invalid step outcome");
        return decision;
      })
      .pipe(
        Effect.mapError((cause) => failure("unavailable", cause)),
        Effect.catchDefect(unavailable),
      );
  let launch: StartRoom["Service"] | undefined;
  /** The project's own writer, and what its start file and rows let a program do. Only a host that reads the start file has them. */
  let project: { readonly runner: Ledger["Service"]; readonly starts: Starts } | undefined;
  /** How the project's own services answer these needs of a step's role, if they do. */
  const answersItself = (needs: Program.Declaration["needs"]) => ownAnswer({ services }, needs);
  /** The installed programs of which a process could serve all these uses. */
  const serving = (uses: readonly Traced[]) =>
    programs.flatMap((program) => {
      const { name: registration, declaration } = Program.binding(program);
      const provider = { registration, declaration, version: versions.get(program) ?? "" };
      return uses.every((use) => Result.isSuccess(serves(use, provider))) ? [registration] : [];
    });
  const recover = Effect.fnUntraced(function* (
    sendFrom: NonNullable<Parameters<typeof ProcessLedger.recoverOn>[1]["sendFrom"]>,
    scripts: Rooming,
    supplies: Supplies,
    startup?: {
      readonly runner: Ledger["Service"];
      readonly starts: Starts;
      /** `installed` again, read already. */
      readonly installation: ReturnType<typeof installation>;
      readonly checked: Checked;
    },
  ) {
    project = startup;
    services = known(supplies);
    const saved = yield* reopened(ledger).pipe(Effect.orDie);
    if (!startup) yield* installed.load(ledger);
    const summon = options.mentions?.summons(options.computer, installed, root);
    const guarded = (writer: Ledger["Service"]) =>
      protectedLedger(
        summon ? summoning(writer, summon) : writer,
        options.mentions,
        options.computer,
        installed,
        root,
      );
    const own = guarded(ledger);
    const runner = Context.pick(
      BindingWait,
      BindingRecheck,
    )(yield* Effect.context()).pipe(
      Context.add(ScriptHost, scripts),
      Context.add(
        KnownPrograms,
        (program, version) => installed.candidates(program, version)[0]?.declaration,
      ),
    );
    const given = contextOf(supplies, runner, startup?.checked);
    const room = Context.make(FlowSteps, steps(scripts));
    // Nobody stands behind a start file's line, so its claim is the project's own row. So is what a program sends as itself.
    const file = startup && guarded(startup.runner);
    const registry = yield* ProcessLedger.recoverOn(
      file
        ? {
            ...own,
            append: (stream, id, entry, options) =>
              Effect.flatMap(LineClaim, (claimed) =>
                (entry.type === "starting" && claimed === stream ? file : own).append(
                  stream,
                  id,
                  entry,
                  options,
                ),
              ),
          }
        : own,
      {
        place,
        // `contextOf` below gives each one what it needs. The fiber around this call gives none of them anything.
        programs: programs as readonly Program.Any[],
        versions,
        root,
        guard: {
          ...guardFor(
            ledger,
            options.computer,
            root,
            Option.getOrUndefined(yield* Effect.serviceOption(SendDoor)),
            doors,
            saved,
            startup?.starts,
            summon,
          ),
          exhausted: recovering(ledger, options.recover ?? recoverAfter, options.build),
        },
        sendFrom,
        installation: {
          ...(startup?.installation ?? installed),
          contextOf: (program) => (program === flow.program ? room : given(program)),
        },
        holdOnExhaustion: ProcessLedger.isShared,
      },
    );
    const caller = { name: "root", pid: Process.Pid.make(SecureRandom.uuidV4Unsafe()) };
    // A room is watched from its first start, and again each time a host opens it, for as long as that host is open.
    const scope = yield* Effect.scope;
    const attend = (room: string) =>
      ledger
        .transaction((tx) => choice(tx, room)?.to)
        .pipe(
          Effect.orDie,
          Effect.flatMap((to) => (to ? scripts.attend(to, oldest(wiring, to)) : Effect.void)),
          Scope.provide(scope),
        );
    for (const { holder } of yield* ProcessLedger.registrationsOn(ledger).pipe(Effect.orDie))
      if (holder?.room && holder.process === roomName(holder.room)) yield* attend(holder.room);
    launch = (room) =>
      registry
        .start(
          {
            name: roomName(room),
            program: flow.program,
            version: flow.version,
            role: "flow",
            room,
          },
          { root, caller, id: operation(room) },
        )
        .pipe(Effect.andThen(attend(room)));
    return registry;
  });
  const resolve = Effect.fnUntraced(function* (
    room: string,
    check: Check,
    confirm: Fabsh["confirm"],
  ) {
    const name = roomName(room);
    let approved: typeof Process.Id.Type | undefined;
    let required = false;
    const approve = Effect.fnUntraced(function* (id: typeof Process.Id.Type) {
      if (approved === id || !confirm) return true;
      required = (yield* confirm({ id, name, computer: place, room })) === "required";
      if (!required) approved = id;
      return !required;
    });
    const read = ledger
      .transaction((tx) => Result.map(check(tx), () => choice(tx, room)))
      .pipe(
        Effect.mapError((cause) => failure("unavailable", cause)),
        Effect.flatMap(Effect.fromResult),
        Effect.catchDefect(unavailable),
      );
    const existing = yield* read;
    if (existing) {
      if (!existing.ready || !existing.to) return;
      return (yield* approve(existing.to.id)) ? existing.to : ("required" as const);
    }
    if (!launch || !(yield* options.rootAvailable ?? Effect.succeed(true))) return;
    const result = yield* Stream.make(room).pipe(
      installedRoot(),
      Stream.runDrain,
      Effect.provide(Journal.layerMemory),
      Effect.provideService(StartRoom, launch),
      Effect.provideService(Permission, { name, check, approve }),
      Effect.exit,
    );
    if (required) return "required" as const;
    const chosen = yield* read;
    if (Exit.isFailure(result)) return yield* failure("unavailable", result.cause);
    if (!chosen?.ready || !chosen.to) return;
    return (yield* approve(chosen.to.id)) ? chosen.to : ("required" as const);
  });
  return {
    programs,
    bindDoor: doors.bind,
    matches,
    step,
    unwired,
    linesOf: linesOf(wiring),
    disconnecting,
    last,
    canStart: (input: typeof Input.cases.start.Type) => startable(input) !== undefined,
    current,
    local,
    named,
    agent,
    publicActor,
    claimed,
    summonedAs,
    answersItself,
    serving,
    hostless,
    resolve,
    recover,
    project: () => project,
    availability,
    executable: installed.executable,
    installed,
    candidates: installed.candidates,
    resolveChild: installed.resolveChild,
  };
}

export type Rooms = Pick<
  ReturnType<typeof roomHost>,
  | "programs"
  | "bindDoor"
  | "resolveChild"
  | "project"
  | "executable"
  | "canStart"
  | "current"
  | "unwired"
  | "linesOf"
  | "disconnecting"
  | "last"
  | "resolve"
  | "local"
  | "named"
  | "agent"
  | "publicActor"
  | "claimed"
  | "summonedAs"
  | "answersItself"
  | "serving"
  | "hostless"
  | "matches"
  | "step"
>;
