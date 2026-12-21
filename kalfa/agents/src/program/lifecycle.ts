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
import { original, pin, record } from "./receipts.ts";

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

// A quick tool journals every typed error. Carry an unfinished attempt only
// across that boundary as a defect, then restore the original typed failure.
// A replay can retry the same use without renumbering the step's other tools.
class IncompleteSummon extends Schema.TaggedError<IncompleteSummon>()("IncompleteSummon", {
  reason: Schema.Union([IdentityUnavailable, AgentsUnavailable, SummonRefused]),
}) {
  override readonly cause = this.reason;
}
const incomplete = (failure: unknown) => {
  if (Schema.is(AgentsUnavailable)(failure) || Schema.is(IdentityUnavailable)(failure))
    return failure.reason._tag !== "BadRow" ? new IncompleteSummon({ reason: failure }) : undefined;
  if (Schema.is(SummonRefused)(failure) && failure.reason === "unconfirmed")
    return new IncompleteSummon({ reason: failure });
  return undefined;
};

/** Bind a human signer and the stable host program. Always use the same
 * owning registry and caller for retries and controls, including after a crash. */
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

  const start = Effect.fnUntraced(function* (request: typeof Request.Type, agent: AgentId) {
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
      const left = Change.Left.make({ project: project.id, agent });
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
    execute: (request, key) =>
      start(request, AgentId.make(key)).pipe(
        Effect.catch((reason) => {
          const pending = incomplete(reason);
          return pending ? Effect.die(pending) : Effect.fail(reason);
        }),
      ),
  });
  const summon = Effect.fn("agents.program.summon")(function* (
    request: typeof Request.Type,
    id: AgentId,
  ) {
    const input = checked(request);
    if (Option.isNone(input) || !Schema.is(AgentId)(id)) return yield* invalid();
    return yield* start(input.value, id);
  });
  const summonInStep = Effect.fn("agents.program.summonInStep")(function* (
    request: typeof Request.Type,
  ) {
    const input = checked(request);
    if (Option.isNone(input)) return yield* invalid();
    return yield* tool(input.value).pipe(
      Effect.catchDefect((cause) =>
        Schema.is(IncompleteSummon)(cause) ? Effect.fail(cause.reason) : Effect.die(cause),
      ),
    );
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
      return yield* leave(members, request, signed);
    });
  return { summon, summonInStep, stop: end("stop"), kill: end("kill") };
};
