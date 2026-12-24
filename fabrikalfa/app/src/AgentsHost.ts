/**
 * The project's side of its agents process, once for each opened project: it answers that process from the project's rows, and
 * hands it the turns that the agents ask for.
 */
import { NoSession } from "@kalfa/agents";
import { AgentsUnavailable } from "@kalfa/agents/ledger";
import * as Mac from "@kalfa/agents/mac";
import * as Agent from "@kalfa/agents/program";
import { Refused } from "@kalfa/container";
import { Membership, type ProjectId } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Ledger, RemoteLedger, type Transaction, Unreachable } from "@kalfa/ledger";
import { AgentRooms, PaidTurns } from "@kalfa/os";
import type { ListedHost } from "@kalfa/os/command";
import { OpenFailed } from "@kalfa/os/node";
import { dial, listen } from "@kalfa/os/socket";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  type Cause,
  Context,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
  Result,
  Schedule,
  Schema,
  Stream,
} from "effect";
import * as Digest from "effect/crypto/Digest";
import { Socket, SocketServer } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { askAgents, serveProject } from "./AgentsSocket.ts";
import { agentTurns } from "./AgentTurns.ts";
import type { sessionFiles } from "./SessionFiles.ts";
import type { Home } from "./SessionFill.ts";

const later = (what: string) =>
  new AgentsUnavailable({ reason: new Unreachable({ cause: Redacted.make(what) }) });
/**
 * The most bytes that one program in a home reads or prints. Twice as much would take both processes over 2 GB for a moment. More is
 * refused, for no later try would fit.
 */
export const MOST = 64 * 1024 * 1024;
/** Nobody could read it, so nobody knows. That is never a no. */
const unread = Effect.mapError(() => later("the project's rows"));

type Side = Effect.Success<ReturnType<typeof Mac.projectSide>>;
type MayUse = Parameters<typeof Mac.projectSide>[0]["mayUse"];

export const agentsHost = Effect.fnUntraced(function* (
  { folder, project }: { readonly folder: string; readonly project: ProjectId },
  host: Pick<ListedHost, "ledger" | "turns" | "bind" | "agents" | "opened">,
  {
    files,
    version,
    failure,
    other,
  }: {
    readonly files: Pick<ReturnType<ReturnType<typeof sessionFiles>>, "of" | "prompt" | "prompted">;
    /** The version the project installed the agent program as. */
    readonly version: string;
    /** Hears privately why the other side got "ask again". The cause may hold a prompt. */
    readonly failure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>;
    /** The agents process runs another build. */
    readonly other: Effect.Effect<void>;
  },
) {
  const { ledger, agents } = host;
  const scope = yield* Effect.scope;
  // Missing only for a project that more than one key opened.
  if (!agents) return yield* new OpenFailed({ reason: "program" });
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(RemoteLedger, ledger),
  );
  const read = <A>(run: (tx: Transaction) => Result.Result<A, unknown>) =>
    ledger.transaction(run).pipe(
      Effect.flatMap(Effect.fromResult),
      Effect.catchDefect((cause) => Effect.fail(cause)),
      unread,
    );
  const on = <A, E>(run: Effect.Effect<A, E, Ledger | Digest.Digest>) =>
    run.pipe(Effect.provideService(Ledger, ledger), Effect.provide(Digest.layerWebCrypto));
  /** Whose session a prompt is for. One that nobody issued here is nobody's. */
  const promptOf = Effect.fnUntraced(function* (reference: string) {
    const prompt = yield* unread(on(files.prompted(reference)));
    return Option.isSome(prompt) ? prompt.value : yield* new NoSession();
  });
  /**
   * Who is behind a prompt, by what was saved for it: its session, its paid turn and its agent's start. Whoever asks names nobody.
   * The rows have to agree on the job, its room and the agent.
   */
  const current = Effect.fnUntraced(function* ({ reference }: { readonly reference: string }) {
    const { start, work, caller } = yield* promptOf(reference);
    const asked = yield* read((tx) => PaidTurns.asked(tx, reference));
    const session = yield* unread(on(files.of({ start, work })));
    const summoned = yield* side.summoned({ agent: work.agent });
    if (
      Option.isNone(asked) ||
      Option.isNone(session) ||
      Option.isNone(summoned) ||
      asked.value.agent.id !== work.agent ||
      asked.value.job !== session.value.job ||
      asked.value.room !== work.room
    )
      return yield* new NoSession();
    const { senders, payer } = asked.value;
    return {
      origin: { start, work, caller },
      senders,
      owner: summoned.value.request.human,
      payer,
    };
  });
  const mayUse: MayUse = (sender, { work: { room, agent } }) =>
    read((tx) => AgentRooms.mayUse(tx, { project, room, agent }, sender));
  const sideWith = (processes: Process["Service"]) =>
    Mac.projectSide({ current, mayUse }).pipe(
      Effect.provideService(Process, processes),
      Effect.provideService(Membership, members),
      Effect.provideService(Ledger, ledger),
    );
  // While the project opens a cut step already goes on and hands its prompt over again. So whatever the agents process asks to take a
  // prompt is answered from the rows at once. No agent is up yet, so none of them starts.
  let side: Side = yield* sideWith(Context.get(yield* Layer.build(Process.layerMemory()), Process));
  const running = yield* agents.pipe(
    Effect.flatMap(({ services }) => sideWith(Context.get(services, Process))),
    Effect.tap((now) => Effect.sync(() => (side = now))),
    Effect.forkScoped,
  );

  const lookup = Effect.fnUntraced(function* (
    input: Parameters<Parameters<typeof serveProject>[0]["lookup"]>[0],
  ) {
    const { start, work, caller } = yield* promptOf(input.reference);
    if (work.agent !== input.agent) return yield* new NoSession();
    return { ...input, start, work, caller };
  });
  const send = Effect.fnUntraced(function* ({
    receipt,
    message,
  }: Parameters<Parameters<typeof serveProject>[0]["send"]>[0]) {
    const { delivery, reference, outcome, token, work } = receipt;
    // An answer starts the agent's next step, so it waits until the whole project is open.
    yield* host.opened;
    const summoned = yield* (yield* Fiber.join(running)).summoned({ agent: work.agent });
    // Only an agent that is gone for good never takes its answer.
    if (Option.isNone(summoned) || summoned.value.life === "over") return false;
    const step = { _tag: outcome === "set" ? "config" : "prompt", data: { reference } };
    const { answer } = yield* host
      .bind("agent", version, delivery, step)
      .pipe(Effect.provideService(ProcessLedger.Recipient, summoned.value.started.id));
    const data = yield* Schema.encodeUnknownEffect(answered)(message);
    if (yield* answer(token.id, data)) return true;
    return yield* later("the agent did not take its answer");
  });
  yield* serveProject(
    {
      lookup,
      allowed: (ask) => side.allowed(ask),
      summoned: (ask) => side.summoned(ask),
      // Nobody sees it yet. The person who asked gets it as a notice of the project.
      refuse: () => Effect.void,
      files: (session) => on(files.of(session)),
      ...agentTurns(host, (cause) => cause),
      send,
    },
    failure,
  ).pipe(Effect.provideServiceEffect(SocketServer.SocketServer, listen(folder, sockets.project)));

  const ask = yield* askAgents(other).pipe(
    Effect.provideServiceEffect(Socket.Socket, dial(folder, sockets.agents)),
  );
  /**
   * Asks again until the agents process answers, however long that takes. Its no is an answer, and final. A step that gave up would be
   * tried again only a few times, and after the last one nobody hands its prompt over until the project opens the next time.
   */
  const reach = <A, E extends NoSession | AgentsUnavailable>(call: Effect.Effect<A, E>) =>
    Effect.retry(call, {
      while: ({ _tag }) => _tag === "AgentsUnavailable",
      schedule: Schedule.spaced("250 millis"),
    });
  /** The same for whoever has no word for "ask again": there is none left. */
  const outlast = <A>(call: Effect.Effect<A, NoSession | AgentsUnavailable>) =>
    Effect.catchTag(reach(call), "AgentsUnavailable", Effect.die);
  /** Ends once this agent is told to end. Its step would use up all the time it has for that, waiting for nobody. */
  const ending = Effect.fnUntraced(
    function* ({ agent }: Pick<Agent.TurnOperation, "agent">) {
      const summoned = yield* side.summoned({ agent });
      if (Option.isNone(summoned)) return yield* Effect.never;
      const { name, id } = summoned.value.started;
      const stream = ProcessLedger.streamOf(name);
      for (;;) {
        const { holder, life, revision } = yield* read((tx) =>
          Result.map(ProcessLedger.registration(tx, name, id), ({ holder, life }) => ({
            holder,
            life,
            revision: tx.head(stream).revision,
          })),
        );
        if (holder?.id !== id || life.closing || life.stopping) return;
        yield* unread(ledger.wait(stream, revision));
      }
    },
    Effect.retry(Schedule.spaced("1 second")),
  );
  return {
    turns: Agent.Turns.of({
      contract: Agent.operation,
      call: (operation) =>
        Effect.raceFirst(
          Effect.orDie(reach(ask.call(operation))),
          Effect.andThen(Effect.orDie(ending(operation)), Effect.interrupt),
        ),
      // Whoever stops an agent does not wait for a process that may be away.
      retire: (start, how) =>
        Effect.asVoid(Effect.forkIn(Effect.ignore(reach(ask.retire({ start, how }))), scope)),
    }),
    /**
     * Gives a prompt its name, which nobody hears before the project saved whose prompt it is. One that was named twice, since an
     * answer was lost, stays unused under the first name.
     */
    issue: Effect.fnUntraced(function* (origin: Agent.Origin, request: Agent.PrivateRequest) {
      const { reference } = yield* reach(ask.issue({ origin, request }));
      yield* unread(on(files.prompt({ reference, ...origin })));
      return { reference };
    }, Effect.withTracerEnabled(false)),
    /** Whose session a prompt is for, by the project's own row. */
    origin: Effect.fnUntraced(function* (reference: string) {
      const { start, work, caller } = yield* promptOf(reference);
      return { start, work, caller } satisfies Agent.Origin;
    }, Effect.withTracerEnabled(false)),
    // These three ask once: whoever asks looks again by itself.
    resume: (reference: string) => ask.resume({ reference }),
    outcome: (reference: string) => Effect.map(ask.outcome({ reference }), Option.getOrUndefined),
    said: (reference: string) => Effect.map(ask.said({ reference }), Option.getOrUndefined),
    /**
     * Where a session works. It waits while the agents process is away, and so does each program there: a fill that failed for that would
     * cost the session. So a program can run again after one that was cut, and has to be made for that.
     */
    home: Effect.fnUntraced(function* (
      origin: Agent.Origin,
    ): Effect.fn.Return<Home<Refused | NoSession>, NoSession> {
      const { folder, scratch } = yield* outlast(ask.home(origin));
      return {
        folder,
        scratch,
        read: Effect.fnUntraced(function* (command, { bytes, time }, stdin) {
          const given = stdin ? yield* Stream.mkUint8Array(stdin) : null;
          if (given && given.length > MOST)
            return yield* new Refused({
              reason: "failed",
              detail: "too many bytes for one program",
            });
          const answer = yield* outlast(
            ask.read({
              origin,
              command,
              limit: {
                bytes: Math.min(bytes, MOST),
                milliseconds: Math.ceil(Duration.toMillis(time)),
              },
              stdin: given,
            }),
          );
          if (answer._tag === "printed") return answer.bytes;
          const detail = "the agents process keeps what it saw";
          return yield* new Refused({ reason: answer.reason, detail });
        }, Effect.withTracerEnabled(false)),
      };
    }, Effect.withTracerEnabled(false)),
  };
});
const answered = Schema.toCodecJson(Schema.TaggedStruct("ended", { data: Agent.Prompt.answer }));
