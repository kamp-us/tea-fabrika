/**
 * The project's side of its agents process, once for each opened project: it answers that process from the project's rows, and
 * hands it the turns that the agents ask for.
 */
import { NoSession } from "@kalfa/agents";
import { AgentsUnavailable } from "@kalfa/agents/ledger";
import * as Mac from "@kalfa/agents/mac";
import * as Agent from "@kalfa/agents/program";
import { Membership, type ProjectId } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { type EntryId, Ledger, RemoteLedger, type Transaction, Unreachable } from "@kalfa/ledger";
import { AgentRooms, PaidTurns, type TurnRefused } from "@kalfa/os";
import type { ListedHost } from "@kalfa/os/command";
import { OpenFailed } from "@kalfa/os/node";
import { dial, listen } from "@kalfa/os/socket";
import { Process } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  Cause,
  Context,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
  Result,
  Schedule,
  Schema,
} from "effect";
import * as Digest from "effect/crypto/Digest";
import { Socket, SocketServer } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { askAgents, serveProject } from "./AgentsSocket.ts";
import { agentTurns } from "./AgentTurns.ts";
import type { sessionFiles } from "./SessionFiles.ts";
import type { TicketFailure } from "./TicketHistory.ts";

const later = (what: string) =>
  new AgentsUnavailable({ reason: new Unreachable({ cause: Redacted.make(what) }) });
/** Nobody could read it, so nobody knows. That is never a no. */
const unread = Effect.mapError(() => later("the project's rows"));
const readOn = <A>(
  ledger: Ledger["Service"],
  run: (tx: Transaction) => Result.Result<A, unknown>,
) =>
  ledger.transaction(run).pipe(
    Effect.flatMap(Effect.fromResult),
    Effect.catchDefect((cause) => Effect.fail(cause)),
    unread,
  );

/** Trouble in the project's rows can pass. Any other refusal is a no for good. */
const ruled = <A>(run: Effect.Effect<A, TurnRefused | TicketFailure>) =>
  Effect.mapError(run, ({ reason }) =>
    reason === "unavailable" ? later("the project's rows") : new NoSession(),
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

/**
 * The turns of a project that approved no harness, so nobody runs one. The question of a person ends there, and the line under its post
 * says how. `closed` says no to everything, and at once: a host that never answers would keep the project from opening again.
 */
export const noHarness = (
  closed: Agent.Turns["Service"],
  { ledger, turns }: Pick<ListedHost, "ledger" | "turns">,
  failure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>,
) => {
  const { mentions, record } = turns.own;
  const none = new NoSession();
  const told = (_tag: "unknown" | "refused", reference: string, turn: string) =>
    reach(ruled(record({ _tag, reference, turn, attempt: reference })));
  /** A hand-over that was cut comes again. Only a turn that had its yes can be `unknown`: it may have cost money. A job's is left as it is. */
  const cut = (reference: string, turn: string) =>
    Effect.gen(function* () {
      const asked = yield* reach(readOn(ledger, (tx) => PaidTurns.asked(tx, reference)));
      if (!Option.exists(asked, ({ _tag }) => _tag === "mention")) return;
      yield* Effect.catchTag(told("unknown", reference, turn), "NoSession", () =>
        told("refused", reference, turn),
      );
    }).pipe(Effect.ignore);
  const turnless = Agent.withMentions(
    {
      provider: Agent.Turns.of({
        ...closed,
        call: (input) =>
          input._tag === "prompt"
            ? Effect.andThen(cut(input.reference, input.turn), closed.call(input))
            : closed.call(input),
      }),
      mention: () => Effect.fail(none),
      reply: () => Effect.fail(none),
    },
    {
      // It is saved first, so that there is a turn whose line can say that it could not start.
      ask: ({ _tag, ...mention }) =>
        Effect.ignore(reach(ruled(mentions.ask(mention)))).pipe(
          Effect.andThen(Effect.ignore(told("refused", mention.reference, mention.reference))),
          Effect.andThen(Effect.fail(none)),
        ),
      answer: () => Effect.fail(none),
      failure,
    },
  );
  return { turns: turnless };
};

/**
 * What the project does with a no of its agents process. The line under the post says that an agent is signed out. Nobody sees
 * another no yet: the person who asked gets it as a notice of the project.
 */
export const refusing =
  (mentions: Pick<ListedHost["turns"]["own"]["mentions"], "signedOut">) =>
  ({ reference, why }: Parameters<Mac.ProjectSide["refuse"]>[0]) =>
    why === Mac.words.signedOut ? mentions.signedOut(reference) : Effect.void;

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
    readonly files: Pick<
      ReturnType<ReturnType<typeof sessionFiles>>,
      "of" | "prompt" | "prompted" | "mentioned"
    >;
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
  const read = <A>(run: (tx: Transaction) => Result.Result<A, unknown>) => readOn(ledger, run);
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
  const { mentions, record } = host.turns.own;
  /**
   * The turn of a mention that a no of this computer ended before it began, so that the line under its post says so. It changes nothing for
   * a turn that the project itself refused, or that is not in its rows.
   */
  const unstarted = (reference: string, turn: string) =>
    ruled(record({ _tag: "refused", reference, turn, attempt: reference })).pipe(
      Effect.catchTag("NoSession", () => Effect.void),
    );
  /** What the mail of a mention says. The agent's step waits under that, and not under a prompt. */
  const mailOf = (name: typeof Process.Name.Type, id: EntryId) =>
    read((tx) =>
      Result.fromOption(tx.get(InboxLedger.streamOf(name), id), () => "a turn without its mail"),
    ).pipe(
      Effect.flatMap(({ body }) => Schema.decodeUnknownEffect(ProcessLedger.Addressed)(body)),
      Effect.map(({ message }) => message),
    );
  const send = Effect.fnUntraced(function* ({
    receipt,
    message,
  }: Parameters<Parameters<typeof serveProject>[0]["send"]>[0]) {
    const { delivery, reference, outcome, token, turn, work } = receipt;
    // An answer starts the agent's next step, so it waits until the whole project is open.
    yield* host.opened;
    const summoned = yield* (yield* Fiber.join(running)).summoned({ agent: work.agent });
    // Only an agent that is gone for good never takes its answer.
    if (Option.isNone(summoned) || summoned.value.life === "over") return false;
    const { name } = summoned.value.started;
    const asked = yield* read((tx) => PaidTurns.asked(tx, reference));
    const mention = Option.filter(asked, ({ _tag }) => _tag === "mention");
    if (Option.isSome(mention) && outcome === "refused") yield* unstarted(reference, turn);
    const step = Option.isSome(mention)
      ? yield* mailOf(name, mention.value.send)
      : { _tag: outcome === "set" ? "config" : "prompt", data: { reference } };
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
      refuse: refusing(mentions),
      files: (session) => on(files.of(session)),
      ...agentTurns(host, (cause) => cause),
      words: (ask) => Effect.andThen(host.opened, ruled(mentions.words(ask))),
      send,
    },
    failure,
  ).pipe(Effect.provideServiceEffect(SocketServer.SocketServer, listen(folder, sockets.project)));

  const ask = yield* askAgents(other).pipe(
    Effect.provideServiceEffect(Socket.Socket, dial(folder, sockets.agents)),
  );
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
  /** As `reach`, for the project's own rows. The first trouble is told, since nobody else hears of it. */
  const patient = <A>(run: Effect.Effect<A, NoSession | AgentsUnavailable>) =>
    Effect.suspend(() => {
      let told = false;
      return reach(
        Effect.tapError(run, (error) => {
          if (told || error._tag === "NoSession") return Effect.void;
          told = true;
          return failure(Cause.fail(error));
        }),
      );
    });
  /** After a no for good it saves what that means for the turn, since no step comes back to it. */
  const noted = <A>(
    call: Effect.Effect<A, NoSession | AgentsUnavailable>,
    end: Effect.Effect<void, NoSession | AgentsUnavailable>,
  ) => Effect.tapErrorTag(call, "NoSession", () => Effect.ignore(patient(end)));
  const none = { reason: "cancelled", text: "", whole: false };
  // None of this waits until the project is open: a cut step goes on before that, and the opening waits for it.
  const turns = Agent.withMentions(
    {
      provider: Agent.Turns.of({
        contract: Agent.operation,
        call: (operation) => Effect.orDie(reach(ask.call(operation))),
        // Whoever stops an agent does not wait for a process that may be away.
        retire: (start, how) =>
          Effect.asVoid(Effect.forkIn(Effect.ignore(reach(ask.retire({ start, how }))), scope)),
      }),
      mention: (reference, origin, text) =>
        noted(reach(ask.mention({ reference, origin, text })), unstarted(reference, reference)),
      // An answer that never comes is saved as one with no words, so that its line does not wait for it.
      reply: (reference) =>
        noted(reach(ask.reply({ reference })), ruled(mentions.answer(reference, none))),
    },
    {
      ask: ({ _tag, ...mention }) =>
        noted(
          patient(
            Effect.gen(function* () {
              const { origin, text } = yield* ruled(mentions.ask(mention));
              // The agents process asks about the prompt as soon as it hears its name, so whose it is comes first.
              yield* ruled(on(files.mentioned(mention.reference, origin)));
              return { origin, text };
            }),
          ),
          unstarted(mention.reference, mention.reference),
        ),
      answer: (reference, answer) => patient(ruled(mentions.answer(reference, answer))),
      failure,
    },
  );
  return {
    turns: Agent.Turns.of({
      ...turns,
      call: (operation) =>
        Effect.raceFirst(
          turns.call(operation),
          Effect.andThen(Effect.orDie(ending(operation)), Effect.interrupt),
        ),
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
  };
});
const answered = Schema.toCodecJson(Schema.TaggedStruct("ended", { data: Agent.Prompt.answer }));
