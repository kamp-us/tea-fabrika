import {
  AgentId,
  Change,
  ChangeRefused,
  IdentityUnavailable,
  Kept,
  Membership,
  Signed,
  type Signer,
} from "@kalfa/identity";
import { Process, Tool } from "@kalfa/program";
import { Clock, Effect, Option, Result, Schema } from "effect";

import { AgentsRefused, AgentsUnavailable } from "../ledger/history.ts";
import { type Args, nameOf, Request, Started, type supervise, SummonRefused } from "./agent.ts";
import { original, pin, record, requested } from "./receipts.ts";
import { Turns } from "./turn.ts";

const projectOf = Effect.fnUntraced(function* (
  members: Membership["Service"],
  id: (typeof Request.Type)["project"],
) {
  const project = yield* members.view;
  if (Option.isNone(project)) return yield* new ChangeRefused({ reason: "NotCreated" });
  if (project.value.id !== id) return yield* new ChangeRefused({ reason: "OtherProject" });
  return project.value;
});

const joined = Effect.fnUntraced(function* (
  members: Membership["Service"],
  args: typeof Args.Type,
) {
  const project = yield* projectOf(members, args.project);
  const agent = project.agents.find((item) => item.id === args.agent);
  if (agent?._tag !== "summoned" || agent.name !== args.name || agent.human !== args.human)
    return yield* new SummonRefused({ reason: "conflict" });
  return { project, left: Option.isSome(agent.leftBy) };
});

const checked = Schema.decodeUnknownOption(Request, { onExcessProperty: "error" });
const invalid = () => new SummonRefused({ reason: "invalid" });
const startRequest = (agent: AgentId) => "agents.summon:" + agent;

// After a join, an unfinished start has no answer for Program to save.
// A bad row or a definite refusal cannot be fixed by replaying the step.
const incomplete = (failure: unknown) => {
  if (Schema.is(AgentsUnavailable)(failure) || Schema.is(IdentityUnavailable)(failure))
    return failure.reason._tag !== "BadRow";
  return Schema.is(SummonRefused)(failure) && failure.reason === "unconfirmed";
};

/** Bind a human signer and the stable host program. Always use the same
 * owning registry and caller for retries and controls, including after a crash.
 * Let defects from summonInStep escape the step. An unfinished start must
 * replay with the same key before a later tool can act on the outcome. */
export const make = <E, I, R>({
  signer,
  error,
  program,
  caller,
}: {
  readonly signer: Signer<E, R>;
  readonly error: Schema.Codec<E, I>;
  readonly program: ReturnType<typeof supervise>;
  readonly caller?: Parameters<Process["Service"]["startChild"]>[1]["caller"];
}) => {
  const leave = Effect.fnUntraced(function* (
    members: Membership["Service"],
    args: typeof Args.Type,
    signed: Signed.Signed,
  ) {
    yield* members.submit(signed).pipe(
      Effect.catchTag("ChangeRefused", (refused) =>
        Effect.gen(function* () {
          if (refused.reason !== "AgentLeft" || !(yield* joined(members, args)).left)
            return yield* refused;
        }),
      ),
    );
  });

  const join = Effect.fnUntraced(function* (request: typeof Request.Type, agent: AgentId) {
    const members = yield* Membership;
    const project = yield* projectOf(members, request.project);
    const key = project.key(signer.key);
    if (Option.isNone(key)) return yield* new ChangeRefused({ reason: "UnknownKey" });
    const human = key.value.human;
    const address = nameOf(human, request.name);
    if (Option.isNone(address)) return yield* invalid();
    const name = address.value;
    const args = { ...request, human, agent };
    const change = Change.Joined.make({
      project: project.id,
      agent: { id: agent, name: request.name },
    });
    yield* members.submit(yield* Signed.make(change, signer));
    return { members, args, name };
  });

  // Identity may have kept the join before its reply or the request was lost.
  // A temporary failure of either check leaves the original failure for replay.
  const failedJoin = Effect.fnUntraced(function* (
    request: typeof Request.Type,
    agent: AgentId,
    failure: IdentityUnavailable,
  ) {
    const known = yield* requested(agent).pipe(
      Effect.catch((reason) => (incomplete(reason) ? Effect.die(failure) : Effect.fail(reason))),
    );
    if (known) return yield* Effect.die(failure);
    const members = yield* Membership;
    const project = yield* members.view.pipe(
      Effect.catch((reason) => (incomplete(reason) ? Effect.die(failure) : Effect.fail(reason))),
    );
    const kept = Option.exists(
      project,
      (current) =>
        current.id === request.project &&
        current.agents.some(
          (item) =>
            item._tag === "summoned" &&
            item.id === agent &&
            item.name === request.name &&
            item.summonedBy === signer.key,
        ),
    );
    if (kept) return yield* Effect.die(failure);
    return yield* failure;
  });

  const start = Effect.fnUntraced(function* ({
    members,
    args,
    name,
  }: Effect.Success<ReturnType<typeof join>>) {
    const { human, agent } = args;
    const saved = yield* pin(args);
    if (saved) return Started.cases.already_started.make(saved);
    const current = yield* joined(members, args);
    if (current.left || !current.project.agentsFor(human).some((item) => item.id === agent))
      return yield* new ChangeRefused({ reason: "AgentLeft" });
    const process = yield* Process;
    const answer = yield* process.startChild(
      { name, program, args },
      { id: startRequest(agent), caller, retryOnPending: true },
    );
    if (answer._tag === "already_started" || answer._tag === "not_started") {
      const left = Change.Left.make({ project: args.project, agent });
      yield* leave(members, args, yield* Signed.make(left, signer));
      return yield* new SummonRefused({
        reason: answer._tag === "already_started" ? "occupied" : "not_started",
      });
    }
    if (answer._tag !== "started" || answer.id === undefined)
      return yield* new SummonRefused({ reason: "unconfirmed" });
    const receipt = { agent, name, id: answer.id, pid: answer.pid };
    const first = yield* record(args, receipt);
    return first.started
      ? Started.cases.already_started.make(first.started)
      : Started.cases.started.make(receipt);
  });

  const tool = Tool.make("agents.program.summon", {
    parameters: Request,
    success: Started,
    error: Schema.Union([
      ChangeRefused,
      IdentityUnavailable,
      AgentsUnavailable,
      AgentsRefused,
      SummonRefused,
      error,
    ]),
    execute: Effect.fnUntraced(function* (request, key) {
      const agent = AgentId.make(key);
      const membership = yield* join(request, agent).pipe(
        Effect.catchIf(Schema.is(IdentityUnavailable), (failure) =>
          incomplete(failure) ? failedJoin(request, agent, failure) : Effect.fail(failure),
        ),
      );
      return yield* start(membership).pipe(
        Effect.catch((error) => (incomplete(error) ? Effect.die(error) : Effect.fail(error))),
      );
    }),
  });
  const summon = Effect.fn("agents.program.summon")(function* (
    request: typeof Request.Type,
    id: AgentId,
  ) {
    const input = checked(request);
    if (Option.isNone(input) || !Schema.is(AgentId)(id)) return yield* invalid();
    return yield* start(yield* join(input.value, id));
  });
  const summonInStep = Effect.fn("agents.program.summonInStep")(function* (
    request: typeof Request.Type,
  ) {
    const input = checked(request);
    if (Option.isNone(input)) return yield* invalid();
    return yield* tool(input.value);
  });

  const end = (operation: "stop" | "kill") =>
    Effect.fn("agents.program." + operation)(function* (agent: AgentId) {
      if (!Schema.is(AgentId)(agent)) return yield* invalid();
      const { request, started } = yield* original(agent);
      const members = yield* Membership;
      const { project, left } = yield* joined(members, request);
      if (left) return yield* Effect.void;
      const signed = yield* Signed.make(
        Change.Left.make({ project: request.project, agent }),
        signer,
      );
      const accepted = project.apply(
        new Kept.Kept({ signed, keptAt: yield* Clock.currentTimeMillis }),
      );
      if (Result.isFailure(accepted)) return yield* accepted.failure;
      const process = yield* Process;
      yield* process.terminateChild(
        { name: started.name, id: started.id },
        {
          id: "agents." + operation + ":" + started.id,
          startRequest: startRequest(agent),
          caller,
          ...(operation === "kill" ? { signal: "kill" as const } : {}),
        },
      );
      yield* Turns.use((host) => host.retire(started.id, operation));
      return yield* leave(members, request, signed);
    });
  return { summon, summonInStep, stop: end("stop"), kill: end("kill") };
};
