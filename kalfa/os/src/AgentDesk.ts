/**
 * The project's side of a summon and of its end. It checks who asks and what they signed, and then hands the work to the desk
 * that the project's installer gave. It never sees a person's key, and knows nothing of what an agent is.
 */
import {
  type AgentId,
  type AgentName,
  Change,
  type KeyId,
  type Membership,
  type ProjectId,
  Signed,
} from "@kalfa/identity";
import type { Ledger, Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Array, Effect, Fiber, Option, Result, Schema, Scope, Semaphore } from "effect";

import { canLive } from "./AgentRoom.ts";
import type { Operation, Refusal, Reply, Settings } from "./AgentWire.ts";
import type { ConnectionFailed } from "./ConnectionFailed.ts";
import { roomName, stepName } from "./Pause.ts";
import type { Prepared } from "./Preparation.ts";
import { access, type Read } from "./Read.ts";
import { flowStart } from "./Requests.ts";
import type { Binding } from "./RoutingLedger.ts";
import { failure, keyOf, refusals, SendFailed, standingOf } from "./Send.ts";
import { membershipOf } from "./SignedChange.ts";
import { rows, strict } from "./TreeLedger.ts";

/** One agent, and the project it is in. */
interface Named {
  readonly project: ProjectId;
  readonly id: AgentId;
  readonly name: AgentName;
}
/** What the asking computer's own device signed: that this agent joins, and that it leaves. */
interface Given {
  readonly key: KeyId;
  readonly joined: Signed.Signed;
  readonly left: Signed.Signed;
}
type Members = Membership["Service"];
/**
 * What an installer gives a project so that people can summon agents on it. Each call may be cut at any point and made
 * again with the same agent, so it must finish what the first one began. One runs at a time.
 */
export interface AgentDesk {
  /** The harnesses an agent may be summoned with here. With none, nobody summons one, and an agent from before can still be ended. */
  readonly harnesses: readonly string[];
  /** Whether an agent here can take a turn yet. */
  readonly takesTurns: boolean;
  /** What a summon of this agent asked for, once that is saved. */
  readonly saved: (agent: AgentId) => Effect.Effect<Settings | undefined, SendFailed>;
  /** Joins and starts the agent. It answers `runs` only after it saw the live process. */
  readonly summon: (
    members: Members,
    given: Given,
    ask: Named & Settings,
  ) => Effect.Effect<"runs" | Exclude<Refusal, "noAgents" | "missing">, SendFailed>;
  /** Ends the agent for good, whatever its summon got done. */
  readonly end: (
    members: Members,
    given: Given,
    agent: Named,
    how: "stop" | "kill",
  ) => Effect.Effect<"ended" | "refused", SendFailed>;
}

/** How long one summon or stop may hold up the others. A laptop has stopped waiting by then, and asks again. */
export const patience = "20 seconds";

const decode = Schema.decodeUnknownOption(Signed.Json, strict);
const readLine = Schema.decodeUnknownOption(ProcessLedger.Addressed, strict);
const encode = Schema.encodeSync(Signed.Json);
/** A signed change in its one text. Any other text of it would be a second change that says the same. */
const signedOf = (text: string) => Option.filter(decode(text), (signed) => encode(signed) === text);
const refused = (reason: Refusal): Reply => ({ _tag: "agentRefused", reason });

/** Whether the room's flow may still start a job of this name: it has the accepted line, and nothing says yet what became of it. */
const mayStart = (tx: Transaction, flow: typeof Process.Name.Type, name: string) =>
  Result.map(rows(tx, InboxLedger.streamOf(flow)), (lines) =>
    lines.some(({ body }) => {
      const line = Option.getOrUndefined(readLine(body));
      if (!line || Option.getOrUndefined(flowStart(line.message))?.alias !== name) return false;
      const key = keyOf(line.send);
      return (
        ["os/steps", refusals].every((stream) => Option.isNone(tx.get(stream, key))) &&
        standingOf(Result.getOrThrow(ProcessLedger.registration(tx, flow)), line.to.id) !== "gone"
      );
    }),
  );
/**
 * Whether this room has or had a job of this name: a step of any start of its flow, or a process of its own. While its flow may
 * still start one, nobody can tell.
 */
const had = (tx: Transaction, { room }: Read, name: string) =>
  Result.gen(function* () {
    const starts = (process: typeof Process.Name.Type) =>
      Result.map(rows(tx, ProcessLedger.streamOf(process)), (found) =>
        found.flatMap(({ body }) =>
          Schema.is(ProcessLedger.Starting)(body) && body.room === room ? [body.id] : [],
        ),
      );
    const flow = roomName(room);
    const flows = yield* starts(flow);
    const isStep = flows.some(
      (id) => tx.head(ProcessLedger.streamOf(stepName(id, name))).revision > 0,
    );
    if (isStep || (yield* starts(Process.Name.make(name))).length > 0) return true;
    return (yield* mayStart(tx, flow, name)) ? yield* Result.fail(failure("unavailable")) : false;
  });

export const agentRequests = (
  ledger: Ledger["Service"],
  project: ProjectId,
  /** The row a computer registered with. Its `author` is the device key it signs with. */
  registered: (key: KeyId) => Effect.Effect<Prepared, ConnectionFailed>,
) => {
  let open: { readonly desk: AgentDesk; readonly scope: Scope.Scope } | undefined;
  const unavailable = (cause: unknown) => failure("unavailable", cause);
  const seat = Semaphore.makeUnsafe(1);
  /**
   * One at a time. A connection that is cut while it waits is gone from the line. One that is cut later leaves its work
   * running, so that no agent stays half made because a laptop fell asleep. The time limit gives the seat to the next.
   */
  const alone = <A>(scope: Scope.Scope, work: Effect.Effect<A, SendFailed>) =>
    Effect.uninterruptibleMask((restore) =>
      restore(seat.take(1)).pipe(
        Effect.andThen(
          Effect.interruptible(work).pipe(
            Effect.timeoutOrElse({
              duration: patience,
              orElse: () => Effect.fail(unavailable(new Error("it took too long"))),
            }),
            Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
            Effect.ensuring(seat.release(1)),
            Effect.forkIn(scope),
          ),
        ),
        Effect.flatMap((running) => restore(Fiber.join(running))),
      ),
    );
  /** What this person has here now. Nobody else's agent is ever in the answer. */
  const mine = <A>(
    { sender }: Binding,
    find: (
      agents: ReadonlyArray<{ readonly id: AgentId; readonly name: AgentName }>,
      tx: Transaction,
      state: Result.Result.Success<ReturnType<typeof access>>,
    ) => Result.Result<A, unknown>,
  ) =>
    ledger
      .transaction((tx) =>
        Result.mapError(access(tx, project, [sender]), (cause) =>
          failure(cause.reason === "unauthenticated" ? "unauthenticated" : "unavailable", cause),
        ).pipe(
          Result.flatMap((state) =>
            Result.mapError(
              find(
                state.project
                  .agentsFor(sender.actsFor)
                  .filter((agent) => agent._tag === "summoned"),
                tx,
                state,
              ),
              (cause) => (Schema.is(SendFailed)(cause) ? cause : unavailable(cause)),
            ),
          ),
        ),
      )
      .pipe(
        Effect.mapError(unavailable),
        Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
        Effect.flatMap(Effect.fromResult),
      );
  /** Both changes, if this computer's own device signed them for this agent, and nothing else was signed. */
  const check = Effect.fnUntraced(function* (
    { sender }: Binding,
    { id, joined, left }: Pick<typeof Operation.cases.stopAgent.Type, "id" | "joined" | "left">,
  ) {
    const { author } = yield* registered(sender.key).pipe(
      Effect.mapError((cause) =>
        failure(cause.reason === "access" ? "unauthenticated" : "unavailable", cause),
      ),
    );
    const both = Option.all({ joined: signedOf(joined), left: signedOf(left) });
    if (Option.isNone(both)) return undefined;
    const given = { key: author, ...both.value };
    const join = Result.getOrUndefined(Change.read(given.joined.body));
    if (
      given.joined.key !== author ||
      given.left.key !== author ||
      join?._tag !== "joined" ||
      join.project !== project ||
      join.agent.id !== id ||
      given.left.body !== Change.text(Change.Left.make({ project, agent: id }))
    )
      return undefined;
    return { given, agent: { project, id, name: join.agent.name } };
  });

  const look = Effect.fnUntraced(function* (
    { desk }: NonNullable<typeof open>,
    binding: Binding,
    { name, pin }: typeof Operation.cases.agent.Type,
  ): Effect.fn.Return<Reply, SendFailed> {
    const found = yield* mine(binding, (agents, tx, { gate }) =>
      Result.gen(function* () {
        const agent = agents.find((one) => one.name === name);
        if (!pin) return { agent, had: false };
        // Whoever may read a room may see its jobs, so they may know this too.
        if (Result.isFailure(gate.check(pin.room, "read")))
          return yield* Result.fail(failure("denied"));
        return { agent, had: yield* had(tx, pin, name) };
      }),
    );
    if (!found.agent) return { _tag: "agentFound", had: found.had };
    const { id } = found.agent;
    const settings = yield* desk.saved(id);
    return {
      _tag: "agentFound",
      had: found.had,
      agent: { id, ...(settings ? { settings } : {}) },
    };
  });
  const summon = Effect.fnUntraced(function* (
    { desk, scope }: NonNullable<typeof open>,
    binding: Binding,
    op: typeof Operation.cases.summonAgent.Type,
  ): Effect.fn.Return<Reply, SendFailed> {
    const { harness, model, effort } = op;
    if (!Array.isReadonlyArrayNonEmpty(desk.harnesses)) return refused("noAgents");
    if (!desk.harnesses.includes(harness)) return { _tag: "noHarness", harnesses: desk.harnesses };
    const signed = yield* check(binding, op);
    if (!signed || signed.agent.name !== op.name) return refused("refused");
    const ask = { ...signed.agent, harness, model, ...(effort === undefined ? {} : { effort }) };
    const answer = yield* alone(
      scope,
      Effect.gen(function* () {
        // The agent runs in its own room, so that is the one its person needs the right to run in.
        const able = yield* mine(binding, (_agents, _tx, state) =>
          Result.succeed(canLive(state, binding.sender.actsFor, op.name)),
        );
        if (!able) return "refused";
        const members = yield* membershipOf(ledger, binding);
        return yield* desk.summon(members, signed.given, ask);
      }),
    );
    return answer === "runs" ? { _tag: "agentRuns", takesTurns: desk.takesTurns } : refused(answer);
  });
  const stop = Effect.fnUntraced(function* (
    { desk, scope }: NonNullable<typeof open>,
    binding: Binding,
    op: typeof Operation.cases.stopAgent.Type,
  ): Effect.fn.Return<Reply, SendFailed> {
    const signed = yield* check(binding, op);
    if (!signed) return refused("refused");
    return yield* alone(
      scope,
      Effect.gen(function* (): Effect.fn.Return<Reply, SendFailed> {
        const own = yield* mine(binding, (agents) =>
          Result.succeed(agents.find((agent) => agent.id === op.id)),
        );
        if (!own) return refused("missing");
        if (own.name !== signed.agent.name) return refused("refused");
        const members = yield* membershipOf(ledger, binding);
        const answer = yield* desk.end(members, signed.given, signed.agent, op.how);
        return answer === "ended" ? { _tag: "agentEnded" } : refused(answer);
      }),
    );
  });
  return {
    /** Opens the desk for as long as the scope lives. Until then, and for a project without one, there are no agents. */
    install: (desk: AgentDesk) =>
      Effect.flatMap(Effect.scope, (scope) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            open = { desk, scope };
          }),
          () =>
            Effect.sync(() => {
              open = undefined;
            }),
        ),
      ),
    exchange: (binding: Binding, op: Operation): Effect.Effect<Reply, SendFailed> => {
      if (!open) return Effect.succeed(refused("noAgents"));
      if (op._tag === "agent") return look(open, binding, op);
      return op._tag === "summonAgent" ? summon(open, binding, op) : stop(open, binding, op);
    },
  };
};
