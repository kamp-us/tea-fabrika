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
import { EntryId, Ledger, RemoteLedger, Unreachable } from "@kalfa/ledger";
import type { TurnHosts } from "@kalfa/os";
import { OpenFailed, type PayingHost } from "@kalfa/os/node";
import { dial, listen } from "@kalfa/os/socket";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  type Cause,
  Context,
  Deferred,
  type Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schedule,
  Schema,
} from "effect";
import * as Digest from "effect/crypto/Digest";
import { Socket, SocketServer } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { askAgents, serveProject } from "./AgentsSocket.ts";
import { prefix, type sessionFiles } from "./SessionFiles.ts";
import { strict } from "./TicketHistory.ts";

/** Which session a prompt is for. The project saves it once the prompt was issued and before it asks for the paid turn. */
export const Prompted = Schema.TaggedStruct("prompt", {
  reference: Agent.Reply.fields.reference,
  ...Agent.Origin.fields,
});
/** Where that row is, by the prompt's reference. */
export const promptedAt = (project: ProjectId, reference: string) => ({
  stream: prefix + project,
  id: EntryId.make("prompt:" + reference),
});
const later = (what: string) =>
  new AgentsUnavailable({ reason: new Unreachable({ cause: Redacted.make(what) }) });

export const agentsHost = Effect.fnUntraced(function* (
  { folder, project }: { readonly folder: string; readonly project: ProjectId },
  host: Pick<PayingHost, "ledger" | "turns" | "bind" | "agents">,
  {
    facts,
    current,
    mayUse,
    files,
    version,
    patience,
    failure,
    other,
  }: {
    /** What only the tickets know of a paid turn. */
    readonly facts: TurnHosts;
    /** Who asked for a request, and who pays. */
    readonly current: Parameters<typeof Mac.projectSide>[0]["current"];
    readonly mayUse: Parameters<typeof Mac.projectSide>[0]["mayUse"];
    readonly files: ReturnType<ReturnType<typeof sessionFiles>>["of"];
    /** The version the project installed the agent program as. */
    readonly version: string;
    /**
     * How long an agent's step tries to reach the agents process. After that the step fails and runs again later. A project that
     * opens waits for such a step, so this and the program's restarts are the longest it can be kept from opening.
     */
    readonly patience: Duration.Input;
    /** Hears privately why the other side got "ask again". The cause may hold a prompt. */
    readonly failure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>;
    /** The agents process runs another build. */
    readonly other: Effect.Effect<void>;
  },
) {
  const { ledger, agents } = host;
  const paid = host.turns(facts).own;
  // Both are missing only for a project that more than one key opened.
  if (!paid || !agents) return yield* new OpenFailed({ reason: "program" });
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(RemoteLedger, ledger),
  );
  const sideWith = (processes: Process["Service"]) =>
    Mac.projectSide({ current, mayUse }).pipe(
      Effect.provideService(Process, processes),
      Effect.provideService(Membership, members),
      Effect.provideService(Ledger, ledger),
    );
  // While the project opens it runs a cut step again and waits for it, and that step waits for the agents process. So whatever
  // that process asks to take a prompt is answered from the rows at once. No agent is up yet, so none of them starts.
  let side = yield* sideWith(Context.get(yield* Layer.build(Process.layerMemory()), Process));
  const opened = yield* Deferred.make<void>();
  yield* agents.pipe(
    Effect.flatMap(({ services }) => sideWith(Context.get(services, Process))),
    Effect.flatMap((now) => {
      side = now;
      return Deferred.succeed(opened, undefined);
    }),
    Effect.forkScoped,
  );
  /** What starts or ends a turn waits for the open project. */
  const open = <A, E>(answer: Effect.Effect<A, E>) =>
    Effect.andThen(Deferred.await(opened), answer);

  const lookup = Effect.fnUntraced(function* (
    input: Parameters<Parameters<typeof serveProject>[0]["lookup"]>[0],
  ) {
    const { stream, id } = promptedAt(project, input.reference);
    const row = yield* ledger.transaction((tx) => tx.get(stream, id));
    if (Option.isNone(row)) return yield* new NoSession();
    const { reference, start, work, caller } = yield* Schema.decodeUnknownEffect(
      Prompted,
      strict,
    )(row.value.body);
    if (reference !== input.reference || work.agent !== input.agent) return yield* new NoSession();
    return { ...input, start, work, caller };
  });
  const send = Effect.fnUntraced(function* ({
    receipt,
    message,
  }: Parameters<Parameters<typeof serveProject>[0]["send"]>[0]) {
    const { delivery, reference, outcome, token, work } = receipt;
    const summoned = yield* side.summoned({ agent: work.agent });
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
      look: ({ work }) => Effect.succeed(work),
      files: (session) =>
        files(session).pipe(
          Effect.provideService(Ledger, ledger),
          Effect.provide(Digest.layerWebCrypto),
        ),
      admit: (ask) => open(paid.admit(ask)),
      changed: (after) => open(paid.changed(after)),
      record: (report) => open(paid.record(report)),
      send: (reply) => open(send(reply)),
    },
    failure,
  ).pipe(Effect.provideServiceEffect(SocketServer.SocketServer, listen(folder, sockets.project)));

  const ask = yield* askAgents(other).pipe(
    Effect.provideServiceEffect(Socket.Socket, dial(folder, sockets.agents)),
  );
  /** Asks again until the agents process answers. Running out of time is a failure: a "no" would be final. */
  const reach = <A>(call: Effect.Effect<A, AgentsUnavailable>) =>
    call.pipe(
      Effect.retry(Schedule.spaced("250 millis")),
      Effect.timeoutOrElse({
        duration: patience,
        orElse: () => Effect.fail(later("the agents process is away")),
      }),
    );
  return {
    turns: Agent.Turns.of({
      contract: Agent.operation,
      call: (operation) => Effect.orDie(reach(ask.call(operation))),
      retire: (start, how) => Effect.ignore(reach(ask.retire({ start, how }))),
    }),
    issue: ask.issue,
  };
});
const answered = Schema.toCodecJson(Schema.TaggedStruct("ended", { data: Agent.Prompt.answer }));
