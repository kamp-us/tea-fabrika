/** A single project or personal computer, for the lifetime of the caller's scope. */
import { dirname } from "node:path";

import { type AgentId, Sender } from "@kalfa/identity";
import { Door, StartRefused, Target } from "@kalfa/kernel";
import { defaults, EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { type Journal, Process, Program, type Supervisor } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  type Array,
  Context,
  Deferred,
  Effect,
  Equal,
  Exit,
  Layer,
  Redacted,
  Result,
  Schema,
  Scope,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { type Applied, applyAccess, approvedIn, isApplied } from "./AccessSetup.ts";
import { agentRooms, free } from "./AgentRoom.ts";
import { acquire, Computer, owner } from "./Computer.ts";
import { controls } from "./Control.ts";
import type { ControlAuthority } from "./ControlAdmission.ts";
import { Deliveries } from "./Deliveries.ts";
import { settleEnded } from "./DeliveryEnds.ts";
import type { Fabsh } from "./Fabsh.ts";
import { installFiles, type Local } from "./Files.ts";
import { projectHost } from "./Gateway.ts";
import { known, withoutTree } from "./Given.ts";
import { inspector } from "./Inspect.ts";
import { bin, inspectHost } from "./InspectHost.ts";
import { command, project } from "./InstalledBindings.ts";
import { ownerOf } from "./JobOwner.ts";
import { mentionInstaller, type MentionTarget } from "./MentionAccess.ts";
import { recovery } from "./Mentions.ts";
import { mentionRules, type MentionStates, mentionTurns, type Place } from "./MentionTurns.ts";
import { messageBytes } from "./MessageSize.ts";
import { failed, OpenFailed } from "./OpenFailed.ts";
import { mismatch } from "./Pack.ts";
import { type Binding as Asker, PaidTurns, type TurnHosts } from "./PaidTurns.ts";
import { attachPersonal, directory } from "./Personal.ts";
import { sqliteContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { admitting, type HostAdmission, start as startProject, type StartHost } from "./Project.ts";
import { connection } from "./ProjectConnection.ts";
import { access, type ConnectionFailed } from "./ProjectFile.ts";
import { projectService } from "./ProjectTLS.ts";
import { Publications } from "./Publications.ts";
import type { QueueHosts } from "./QueueHosts.ts";
import { shared } from "./RoomFlow.ts";
import { routing } from "./Routing.ts";
import type { Binding, Call } from "./RoutingLedger.ts";
import { scriptStart } from "./Script.ts";
import { requestOf, ScriptHost, SendFailed } from "./Send.ts";
import { AgentClaim, type StartupHost } from "./Start.ts";
import { scriptOf } from "./StartFile.ts";
import { Tree } from "./Tree.ts";
import { treeAdmissions } from "./TreeAdmission.ts";
import { stamped, rules } from "./Writers.ts";

export { Computer, OpenFailed };
export { bin } from "./InspectHost.ts";
export { terminal, type Update as TerminalUpdate } from "./Terminal.ts";
export { Owner } from "./RoutingLedger.ts";
export { RoomPublication } from "./ExportRows.ts";
export { prepare } from "./Personal.ts";
export { connectProject, confirmTrust } from "./ProjectConnection.ts";

const { roomHost, commands } = command;
const installedCommand = command.install.pipe(Effect.mapError(failed("program")));
const startupBuild = project.open.pipe(Effect.mapError(failed("program")));

type Programs = readonly Program.Any[];
type Required<P extends Programs> = Exclude<
  ProcessLedger.RequirementsOf<P[number]>,
  Process | Journal | Supervisor
>;
type Needs<P extends Programs> = Exclude<Exclude<Required<P>, ScriptHost>, Program.Follow>;
interface Installation<P extends Programs> extends Local {
  readonly mentionTargets?: readonly MentionTarget[];
  readonly rootAvailable?: Effect.Effect<boolean>;
  readonly flow?: typeof shared;
  /** The wait before each life the project gives a room's flow that gets nothing done. */
  readonly recover?: NonNullable<Parameters<typeof roomHost>[0]["recover"]>;
  readonly file: string;
  readonly authorityHome?: string;
  readonly deployment?: string;
  readonly computer: typeof Computer.Type;
  /** The most bytes one message may hold as saved: 200,000 when left out. */
  readonly messageBytes?: number;
  readonly programs: P;
  readonly senders: Array.NonEmptyReadonlyArray<Sender>;
  readonly authority?: ControlAuthority;
  /** What `setUp` gave this project. A project that has an approved file does not open without it. */
  readonly access?: Applied;
  readonly versions?: ReadonlyMap<Program.Any, string>;
  /** The rules its own hosts bring. They run after the ones every project has, and take none of those away. */
  readonly admissions?: readonly HostAdmission[];
  /** The programs of the project's start file. They join the one recovery, and the runner's `startup` reads the file. */
  readonly startup?: Pick<
    StartHost,
    "available" | "authorize" | "contracts" | "grants" | "replacements" | "supply"
  > & {
    readonly installation: StartupHost["Service"]["installation"];
  };
}

export interface Runner<P extends Programs> extends Omit<
  ReturnType<typeof commands>,
  | "named"
  | "notices"
  | "sendFrom"
  | "scripts"
  | "bind"
  | "wake"
  | "admit"
  | "prepare"
  | "observer"
  | "inspect"
  | "starts"
> {
  readonly files: Effect.Success<ReturnType<typeof installFiles>>["files"] | undefined;
  readonly fileDoor: Effect.Success<ReturnType<typeof installFiles>>["door"] | undefined;
  readonly posts: ReturnType<typeof projectPosts>["client"] | undefined;
  readonly availability: ReturnType<typeof roomHost>["availability"];
  readonly inspect: (
    target: typeof import("@kalfa/kernel").PauseTarget.Type,
  ) => ReturnType<Effect.Success<ReturnType<typeof controls>>["inspect"]>;
  readonly control: ReturnType<Effect.Success<ReturnType<typeof controls>>["forRunner"]>;
  readonly gateway: ReturnType<typeof projectService> | undefined;
  readonly calls:
    | (Pick<ReturnType<typeof routing>, "send" | "status" | "mount" | "door"> & {
        readonly result: (
          local: Program.DeliveryId,
        ) => ReturnType<ReturnType<typeof commands>["result"]>;
      })
    | undefined;
  readonly attach: (
    binding: Binding,
    inputs: readonly Call["to"][],
    mounts?: readonly { path: string; binding: Binding }[],
  ) => Effect.Effect<ReturnType<typeof connection>, ConnectionFailed, Scope.Scope>;
  readonly whereis: Process["Service"]["whereis"];
  readonly startup: Effect.Success<ReturnType<typeof startProject>> | undefined;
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

type Request = Parameters<ReturnType<typeof commands>["bind"]>;
/** The process and the senders of one saved request, as a binding names them. */
const requesterOf = (runner: Ledger["Service"], computer: typeof Computer.Type, request: Request) =>
  Effect.map(
    requestOf(runner, computer, ...request),
    ({ recipient: id, senders, to: { room, name } }) => ({
      project: computer.project,
      computer: computer.place,
      room,
      senders,
      name,
      id,
    }),
  );
type Requester = "project" | "computer" | "room" | "senders" | "name" | "id";
const publisher =
  (runner: Ledger["Service"], computer: typeof Computer.Type) =>
  (
    request: Request,
    binding: Omit<Parameters<typeof Publications.bind>[0], Requester>,
    ask: unknown,
  ) =>
    requesterOf(runner, computer, request).pipe(
      Effect.flatMap((asker) => Publications.bind({ ...binding, ...asker }).publish(ask)),
      Effect.provideService(Ledger, runner),
    );
const queuer =
  (runner: Ledger["Service"], computer: typeof Computer.Type, limit: number) =>
  (
    request: Request,
    binding: Omit<
      Parameters<typeof Deliveries.bind>[0],
      Requester | "request" | "message" | "most"
    >,
    ask: unknown,
  ) =>
    requesterOf(runner, computer, request).pipe(
      Effect.flatMap((asker) =>
        Deliveries.bind({
          ...binding,
          ...asker,
          request: EntryId.make(request[2]),
          message: request[3],
          // The rest of the message that carries a look has room in the other half.
          most: Math.floor(limit / 2),
        }).look(ask),
      ),
      Effect.provideService(Ledger, runner),
    );

/**
 * What a summon needs from the project. `home` makes an agent the project's own: it starts in its own room and under the
 * project's root, so the project takes it back when it opens again. `services` holds the project's own registry, which runs
 * an agent with what the installer gave its program.
 */
export interface AgentHost {
  readonly home: {
    readonly root: typeof Process.Id.Type;
    readonly caller: NonNullable<Parameters<Process["Service"]["startChild"]>[1]["caller"]>;
    readonly room: (agent: AgentId) => ReturnType<ReturnType<typeof agentRooms>>;
    readonly free: typeof free;
  };
  readonly services: Context.Context<Process | Journal | Supervisor>;
}
type On = <A, E>(run: Effect.Effect<A, E, Ledger>) => Effect.Effect<A, E>;
const ownTurns = (
  scope: Parameters<typeof mentionTurns>[0],
  { sender, place }: { readonly sender: typeof Sender.cases.command.Type; readonly place: Place },
  {
    admit,
    changed,
    record,
    signedOut,
  }: Pick<ReturnType<typeof PaidTurns.make>, "admit" | "changed" | "record" | "signedOut">,
  on: On,
) => {
  const { ask, words, answer } = mentionTurns(scope, sender, place);
  return {
    admit: (ask: unknown) => on(admit(sender, ask)),
    changed: (after: Parameters<typeof changed>[0]) => on(changed(after)),
    record: (report: unknown) => on(record(sender, report)),
    /** The turns that mentions ask for, as `mentionTurns` says. */
    mentions: {
      ask: (mention: unknown) => on(ask(mention)),
      words: (ask: unknown) => on(words(ask)),
      answer: (reference: string, said: unknown) => on(answer(reference, said)),
      signedOut,
    },
  };
};
/** Paid turns on the runner's Ledger. `ask`, `raise` and `status` name a saved request, and its people are looked up here.
 * `sender` is the one command key a project was opened with. */
const payments =
  (
    runner: Ledger["Service"],
    computer: typeof Computer.Type,
    root: typeof Process.Id.Type,
    /** The project's own computer and its posts. */
    home: { readonly sender: typeof Sender.cases.command.Type; readonly place: Place } | undefined,
    opened: (turns: ReturnType<typeof PaidTurns.make>) => void,
  ) =>
  (hosts: TurnHosts) => {
    const scope = {
      project: computer.project,
      computer: computer.place,
      root,
      ...(home ? { own: home.sender.key } : {}),
    };
    const turns = PaidTurns.make(scope, hosts, home && mentionRules(home.place));
    opened(turns);
    const { ask, raise, admit, status, record, changed, facts, signedOut } = turns;
    const on = <A, E>(run: Effect.Effect<A, E, Ledger>) =>
      Effect.provideService(run, Ledger, runner);
    const asked =
      <I, A, E>(use: (asker: Asker, input: I) => Effect.Effect<A, E, Ledger>) =>
      (request: Request, input: I) =>
        on(
          Effect.flatMap(requesterOf(runner, computer, request), (asker) =>
            use(
              {
                ...asker,
                program: request[0],
                version: request[1],
                request: EntryId.make(request[2]),
              },
              input,
            ),
          ),
        );
    return {
      ask: asked(ask),
      raise: asked(raise),
      admit: (...args: Parameters<typeof admit>) => on(admit(...args)),
      status: asked(status),
      record: (...args: Parameters<typeof record>) => on(record(...args)),
      changed: (after: Parameters<typeof changed>[0]) => on(changed(after)),
      facts: (...args: Parameters<typeof facts>) => on(facts(...args)),
      /** The project's own computer, for the agents summoned on it. Nothing when the project was not opened with one command
       * key. The installer never says who asks. */
      own: home && ownTurns(scope, home, { admit, changed, record, signedOut }, on),
    };
  };

const jobs =
  (runner: Ledger["Service"], computer: typeof Computer.Type, root: typeof Process.Id.Type) =>
  (request: Request) => {
    const scope = { project: computer.project, computer: computer.place, root };
    const lost = (cause: unknown) =>
      Schema.is(SendFailed)(cause)
        ? cause
        : new SendFailed({ reason: "unavailable", cause: Redacted.make(cause) });
    return requesterOf(runner, computer, request).pipe(
      Effect.flatMap((step) => runner.transaction((tx) => ownerOf(tx, scope, step))),
      Effect.map(({ job }) => job),
      Effect.mapError(lost),
      Effect.catchDefect((cause) => Effect.fail(lost(cause))),
      // A person's room and process belong in the project's rows, not in a trace.
      Effect.withTracerEnabled(false),
    );
  };

/** Private to the installer, this project's own reviewed code. No capability here enters the runner or a program's context. */
export interface ProjectHost {
  /** A summoned worker must write through the project's stamped process ledger
   * so the project can verify its start. Only project installers receive it. */
  readonly agentLedger?: Ledger["Service"];
  /** How this project summons agents, once it has opened: an installer that waits for it while it installs waits forever. */
  readonly agents?: Effect.Effect<AgentHost>;
  readonly contribution?: Effect.Success<ReturnType<typeof installFiles>>["contribution"];
  readonly installShares?: Effect.Success<ReturnType<typeof projectHost>>["installShares"];
  readonly bindShares?: Effect.Success<ReturnType<typeof projectHost>>["bindShares"];
  readonly ledger: Ledger["Service"];
  readonly bind: ReturnType<typeof commands>["bind"];
  /** The most bytes one message may hold as saved. */
  readonly messageBytes?: number;
  /** The repository and the programs' rights in the project's approved file. No program is told them. */
  readonly access?: Pick<Applied, "relationships" | "repository">;
}
/** The host an installer is given: with the id the project itself sends as. */
export interface RootedHost extends ProjectHost {
  readonly root: typeof Process.Id.Type;
}
/** The same host, which can also publish. */
export interface PublishingHost extends RootedHost {
  /**
   * `Publications` on the runner's Ledger, for one saved request, which the installer's own host services run with in their
   * context. The request's process and senders are looked up here, and the installer is not told them. Access is checked
   * before each write and not here, so a request whose sender lost it ends with a saved answer and no write. Only `bind` may
   * deliver that answer.
   */
  readonly publish: ReturnType<typeof publisher>;
  /**
   * Tells the process that got a saved request that there is news, in the name of the people behind it. The process gets `@wake`, which
   * holds nothing, and asks its host. Call it again for as long as there is news: one wake is under way at a time for each request, and one
   * that was refused or failed leaves its place to the next. It fails as `bind` does.
   */
  readonly wake: ReturnType<typeof commands>["wake"];
}
/** The same host, which can also follow a change into the queue of its host. */
export interface QueueingHost extends PublishingHost {
  /**
   * `Deliveries` on the runner's Ledger, for the delivery that one saved request began. Each later look names that same first
   * request. As with `publish`, access is checked where a try is saved, and only `bind` may deliver what a look found.
   */
  readonly queue: ReturnType<typeof queuer>;
  /**
   * One round over the deliveries whose jobs are over: what a stop owes is taken out of the queue, and what became of every other is saved. It asks
   * nobody and never fails: what cannot be settled now waits for the next round. Run it as the project opens, and again and again.
   */
  readonly settleEnded: Effect.Effect<void, never, QueueHosts>;
}
/** The same host, which can also decide and count paid turns. */
export interface PayingHost extends QueueingHost {
  /**
   * `PaidTurns` on the runner's Ledger. A step saves its request with `ask` before it sends the prompt. The computer that pays
   * then asks with `admit` and reports with `record`, each time as itself. `own` does both as the project's own computer.
   * `status` and `facts` answer nothing to whoever may not read the room.
   */
  readonly turns: ReturnType<typeof payments>;
  /**
   * Done once the whole project is open. When it does not open, whoever waits is interrupted and hears no answer. Never wait for it while
   * installing, or in a step's call: a step that was cut off runs again before its project is open, so either would wait forever.
   */
  readonly opened: Effect.Effect<void>;
  /** The outermost job that a step's saved request is for: the one its paid turn is counted for. No caller states it. */
  readonly jobOf: ReturnType<typeof jobs>;
}
type Services<P extends Programs, R> = (
  host: PayingHost,
) => Effect.Effect<Context.Context<Needs<P>>, OpenFailed, Scope.Scope | R>;
/** The one command key a project is opened with. Any other caller changes no room and no right. */
const isAlone = (
  senders: Array.NonEmptyReadonlyArray<Sender>,
): senders is readonly [typeof Sender.cases.command.Type] =>
  senders.length === 1 && Sender.guards.command(senders[0]);
const installerOf = (senders: Array.NonEmptyReadonlyArray<Sender>) =>
  isAlone(senders) ? senders[0].key : undefined;
/** The rights a host runs with are those of the approval that its project saved last. */
const checkAccess = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  computer: typeof Computer.Type,
  applied: Applied | undefined,
) {
  const last = yield* ledger.transaction(approvedIn).pipe(
    Effect.mapError(failed("storage")),
    Effect.flatMap((read) => Effect.fromResult(read).pipe(Effect.mapError(failed("history")))),
  );
  if (applied === undefined ? last === undefined : isSame(computer, applied, last)) return;
  return yield* new OpenFailed({ reason: "access" });
});
const isSame = (
  computer: typeof Computer.Type,
  applied: Applied,
  last: Result.Result.Success<ReturnType<typeof approvedIn>>,
) =>
  isApplied(applied) &&
  applied.project === computer.project &&
  applied.revision === last?.revision &&
  applied.digest === last.digest;

/**
 * Makes the project's rooms and rights what its approved file says, before it opens. `openWith` takes the answer. It
 * holds the project's file while it runs, so no host of the project is open.
 */
export const setUp = Effect.fn("os.node.setUp")(function* ({
  file,
  computer: { project },
  sender,
  ...given
}: {
  readonly file: string;
  readonly computer: typeof Computer.cases.project.Type;
  readonly sender: typeof Sender.cases.command.Type;
  readonly approved: Parameters<typeof applyAccess>[1]["file"];
  readonly installed: Parameters<typeof applyAccess>[1]["installed"];
  readonly faulty?: NonNullable<Parameters<typeof applyAccess>[1]["faulty"]>;
}) {
  const store = Sqlite.fromNodeSqlite(yield* acquire(file));
  const tree = treeAdmissions(project, sender.key);
  const ledger = yield* Ledger.pipe(
    Effect.provide(Sqlite.layer(store, defaults, tree.list).pipe(Layer.provide(tree.layer))),
    Effect.mapError(failed("storage")),
  );
  const { approved, ...programs } = given;
  return yield* applyAccess(ledger, { file: approved, project, sender, ...programs });
}, Effect.scoped);

const install = Effect.fnUntraced(function* <P extends Programs, R>(
  options: Installation<P>,
  provide: Services<P, R>,
  opened: PayingHost["opened"],
) {
  const computer = yield* Schema.decodeUnknownEffect(
    Computer,
    strict,
  )(options.computer).pipe(Effect.mapError(failed("computer")));
  const senders = yield* Schema.decodeUnknownEffect(
    Schema.NonEmptyArray(Sender),
    strict,
  )(options.senders).pipe(Effect.mapError(failed("computer")));
  const { startup } = options;
  const later = startup?.replacements ?? [];
  const programs: readonly Program.Any[] = [
    ...options.programs,
    ...(startup?.installation.programs ?? []),
    ...later.map((entry) => entry.program),
  ];
  // A project has a `/bin`. A personal computer has no tree of its own.
  const builtin = Computer.guards.project(computer) ? bin : undefined;
  const installed = [...new Set([...programs, ...(builtin?.programs ?? [])])];
  const versions = new Map([
    ...(options.versions ?? []),
    ...(startup?.installation.versions ?? []),
    ...later.map((entry) => [entry.program, entry.version] as const),
    ...(builtin?.versions ?? []),
  ]);
  const shell = (chosen: Fabsh = {}): Fabsh =>
    builtin
      ? {
          ...chosen,
          direct: new Map([...(chosen.direct ?? []), ...builtin.direct]),
          packs: new Map([...(chosen.packs ?? []), ...(startup?.installation.packs ?? [])]),
          script: (inspection) => {
            const found = startup && scriptOf(startup.installation, inspection);
            if (found) return Effect.succeed(found);
            return chosen.script?.(inspection) ?? Effect.fail(mismatch());
          },
        }
      : chosen;
  const binding = yield* installedCommand;
  const db = yield* acquire(options.file);
  const { access: applied } = options;
  // One value for every way in: the host's own controls and the gateway that laptops reach.
  // A project always tells of its open paid turns, whether or not its installer thought of them.
  const authority: ControlAuthority | undefined = Computer.guards.project(computer)
    ? {
        verify: () => Result.fail("denied"),
        policy: () => ({}),
        outside: PaidTurns.outside,
        ...options.authority,
        ...(applied ? { policy: applied.policy } : {}),
      }
    : options.authority;
  const bound = yield* controls(computer, senders, authority);
  const admitted = rules([...installed, (options.flow ?? shared).program], bound.mayStop, (start) =>
    rooms.executable(start),
  );
  const store = Sqlite.fromNodeSqlite(db);
  const tree = Computer.guards.project(computer)
    ? treeAdmissions(computer.project, installerOf(senders))
    : undefined;
  const own = admitting(options.admissions ?? []);
  const raw = yield* Layer.build(
    tree
      ? Sqlite.layer(store, defaults, [...tree.list, ...admitted.list, ...own.list]).pipe(
          Layer.provide(Layer.mergeAll(tree.layer, admitted.layer, own.layer)),
        )
      : Sqlite.layer(store, defaults, [...admitted.list, ...own.list]).pipe(
          Layer.provide(Layer.merge(admitted.layer, own.layer)),
        ),
  ).pipe(Effect.mapError(failed("storage")));
  admitted.install(Context.get(raw, Ledger));
  yield* checkAccess(Context.get(raw, Ledger), computer, applied);
  const build = {
    ...binding,
    ...(options.deployment ? { deployment: options.deployment } : {}),
  };
  const bootstrap = yield* stamped(raw, senders);
  const root = yield* owner(bootstrap.runner, computer);
  const { runner } = yield* stamped(raw, senders, build);
  const personal =
    Computer.guards.personal(computer) && Sender.guards.computer(senders.at(-1)!)
      ? yield* Effect.gen(function* () {
          const folder = yield* directory(dirname(options.file));
          const home = yield* attachPersonal(runner, root, computer, folder);
          const prepared = yield* home.saved;
          if (
            prepared.project !== computer.project ||
            prepared.human !== computer.owner ||
            prepared.issuer !== root ||
            !Equal.equals(senders.at(-1), {
              _tag: "computer",
              key: prepared.key,
              actsFor: computer.owner,
            })
          )
            return yield* access();
          yield* home.signer(prepared);
          const content = yield* Effect.try({
            try: () => sqliteContent(db, "personal_content"),
            catch: failed("storage"),
          });
          return yield* installFiles({
            ...options,
            ledger: runner,
            computer,
            prepared,
            issuer: root,
            senders,
            content,
          });
        }).pipe(Effect.mapError(failed("history")))
      : undefined;
  yield* runner
    .append("os/code", EntryId.make(SecureRandom.uuidV4Unsafe()), {
      type: "code.loaded",
      body: { _tag: "code.loaded", ...build },
    })
    .pipe(Effect.mapError(failed("storage")));
  const provided = yield* Layer.build(
    Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
      Layer.provide(Layer.succeed(RemoteLedger, runner)),
    ),
  );
  const rooms = roomHost(
    {
      ...options,
      computer,
      programs: installed,
      versions,
      build: build.version,
      mentions: mentionInstaller(options.mentionTargets ?? []),
    },
    runner,
    root,
    raw,
  );
  const limited = {
    project: computer.project,
    place: computer.place,
    messageBytes: options.messageBytes ?? messageBytes,
  };
  const content = Computer.guards.project(computer)
    ? yield* Effect.try({ try: () => sqliteContent(db), catch: failed("storage") })
    : undefined;
  // The installer says what a turn may cost only once it is there, and a room is read before that too.
  let paid: ReturnType<typeof PaidTurns.make> | undefined;
  const states: MentionStates = (...step) => paid?.states(...step) ?? (() => undefined);
  const posts = content
    ? (shell: Fabsh) =>
        projectPosts(
          runner,
          computer.place,
          { _tag: "project", project: computer.project, root },
          senders,
          content,
          shell,
          rooms,
          limited.messageBytes,
          undefined,
          states,
        ).client
    : undefined;
  const {
    sendFrom,
    submit,
    send,
    find,
    result,
    lookup,
    step,
    follow,
    observer,
    fabsh,
    scripts,
    bind,
    wake,
  } = commands(
    runner,
    limited,
    senders,
    rooms.programs,
    root,
    raw,
    rooms,
    rooms.executable,
    posts,
    bound,
    personal?.select,
  );
  const ledger = Context.get(raw, Ledger);
  const host = Computer.guards.project(computer)
    ? yield* projectHost(
        ledger,
        limited,
        root,
        installed,
        {
          rooms,
          host: build,
          ...(authority ? { authority } : {}),
          options: shell(options.shell),
          states,
        },
        content,
      )
    : undefined;
  const agents = yield* Deferred.make<AgentHost>();
  const installer = yield* provide({
    root,
    ledger,
    bind,
    wake,
    publish: publisher(runner, computer),
    queue: queuer(runner, computer, limited.messageBytes),
    settleEnded: Effect.provideService(settleEnded, Ledger, runner),
    turns: payments(
      runner,
      computer,
      root,
      content && isAlone(senders)
        ? {
            sender: senders[0],
            place: {
              project: computer.project,
              root,
              content,
              limit: limited.messageBytes,
              as: (agent) =>
                Effect.map(Effect.scoped(stamped(raw, [agent], build)), ({ runner }) => runner),
            },
          }
        : undefined,
      (turns) => {
        paid = turns;
      },
    ),
    opened,
    jobOf: jobs(runner, computer, root),
    messageBytes: limited.messageBytes,
    ...(applied
      ? { access: { repository: applied.repository, relationships: applied.relationships } }
      : {}),
    ...(host
      ? {
          ...(isAlone(senders) ? { agents: Deferred.await(agents) } : {}),
          agentLedger: runner,
          bindShares: host.bindShares,
          installShares: host.installShares,
        }
      : {}),
    ...(personal ? { contribution: personal.contribution } : {}),
  }).pipe(
    Effect.provideService(ScriptHost, scripts),
    Effect.provideService(Program.Follow, observer),
  );
  const supplies = {
    installer,
    host: Context.add(
      inspector(
        inspectHost({ ledger: runner, project: computer.project, candidates: rooms.candidates }),
      ),
      Program.Follow,
      observer,
    ),
  };
  const lost = withoutTree(installed, supplies);
  if (lost) {
    const path = [Program.binding(lost).name, Tree.key];
    return yield* failed("program")(new Program.InvalidProgram({ reason: "service", path }));
  }
  // The registry's own needs. The clock, the log and the waits of its processes are those around it when it opens.
  // They live in this open's own scope, also when the installer's answer holds its caller's.
  const services = Context.mergeAll(
    known(supplies),
    provided,
    Context.make(Scope.Scope, yield* Effect.scope),
  );
  const recover = (joined?: Parameters<StartHost["registry"]>[0]) =>
    rooms.recover(sendFrom, scripts, supplies, joined).pipe(
      Effect.provideContext(services),
      Effect.catchTag("ProgramUnavailable", (cause) => Effect.fail(failed("history")(cause))),
    );
  const started =
    startup && Computer.guards.project(computer)
      ? yield* startProject(startup, {
          ...startup,
          build: yield* startupBuild,
          computer,
          root,
          ledger,
          relationships: applied?.relationships ?? [],
          services,
          catalog: rooms.installed,
          registry: recover,
        }).pipe(Effect.mapError(failed("history")))
      : undefined;
  const processes = started?.registry ?? (yield* recover());
  if (host) yield* Effect.forkScoped(host.watchShares);
  if (content)
    yield* Effect.forkScoped(
      recovery(Context.get(raw, Ledger), computer, root, content, rooms, senders, build).watch,
    );
  const caller = { name: "root", pid: Process.Pid.make(SecureRandom.uuidV4Unsafe()) };
  if (Computer.guards.project(computer) && isAlone(senders))
    yield* Deferred.succeed(agents, {
      home: {
        root,
        caller,
        room: agentRooms(ledger, { project: computer.project, sender: senders[0] }),
        free,
      },
      services: Context.add(
        provided,
        Process,
        Process.of({
          ...processes,
          // The claim is for the registry, which saves the name with the start. The agent holds what `contextOf` gives its program.
          startChild: (child, call) =>
            processes
              .startChild(child, call)
              .pipe(Effect.provideService(AgentClaim, ProcessLedger.streamOf(child.name))),
        }),
      ),
    });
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
    const selected = scriptStart(child.program);

    const id = JSON.stringify([
      computer.project,
      senders.length === 1 ? senders[0] : senders,
      request.room,
      request.name,
      request.id,
    ]);
    return yield* processes
      .start(spec, {
        id,
        root,
        caller,
        ...(selected
          ? { beforeClaim: selected.fresh.pipe(Effect.mapError(invalid), Effect.orDie) }
          : {}),
      })
      .pipe(
        Effect.catchDefect((cause) =>
          Effect.fail(Schema.is(StartRefused)(cause) ? cause : unavailable(cause)),
        ),
      );
  });
  const route = { ledger, computer: limited, root, senders, programs: installed, rooms, build };
  const attach: Runner<P>["attach"] = Effect.fnUntraced(function* (binding, inputs, mounts = []) {
    if (
      !personal ||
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
    const calls = routing({ ...route, binding, inputs, mounts });
    return connection(
      home,
      { ...calls, door: personal.joined(calls.door) },
      (link) => personal.shares(link, binding),
      (link, room) => personal.questions(link, binding, room),
    );
  });
  const calls = host ? routing({ ...route, host }) : undefined;
  return {
    attach,
    files: personal?.files,
    fileDoor: personal?.door,
    posts: posts?.(shell(options.shell)),
    calls: calls
      ? {
          send: calls.send,
          status: calls.status,
          mount: calls.mount,
          door: calls.door,
          result: (local: Program.DeliveryId) => result({ issuer: root, local }),
        }
      : undefined,
    start,
    send,
    submit,
    find,
    result,
    lookup,
    step,
    follow,
    fabsh: (chosen: Fabsh) => fabsh(shell(chosen)),
    gateway: host ? projectService(host, runner, options.authorityHome) : undefined,
    availability: rooms.availability,
    inspect: (target: typeof import("@kalfa/kernel").PauseTarget.Type) =>
      bound.inspect(runner, root, target),
    control: bound.forRunner(runner, root),
    whereis: processes.whereis,
    startup: started,
  };
});

/** A failed open gives up all partial workers and the lock even if the caller keeps its scope. */
export const openWith = <const P extends Programs, R>(
  options: Installation<P>,
  provide: Services<P, R>,
): Effect.Effect<
  Runner<P>,
  OpenFailed,
  Scope.Scope | Exclude<Exclude<R, ScriptHost>, Program.Follow>
> =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const opened = yield* Deferred.make<void>();
    return yield* install(options, provide, Deferred.await(opened)).pipe(
      Scope.provide(scope),
      Effect.catchDefect((cause) => Effect.fail(failed("program")(cause))),
      Effect.tap(() => Deferred.succeed(opened, undefined)),
      // The waiting go first: a host may close only once its callers are done.
      Effect.onError((cause) =>
        Effect.andThen(Deferred.interrupt(opened), Scope.close(scope, Exit.failCause(cause))),
      ),
    );
  });

export const open = <const P extends Programs>(
  options: Installation<P>,
): Effect.Effect<Runner<P>, OpenFailed, Scope.Scope | Needs<P>> =>
  // Read before the host is there, so the answer holds what is around this call and nothing of the host.
  Effect.flatMap(Effect.context<Needs<P>>(), (around) =>
    openWith<P, never>(options, () => Effect.succeed(around)),
  );
