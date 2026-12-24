/**
 * The agents a person may summon on this project: the agent program, its host of turns and the desk behind `summon` and
 * `stop`. The project holds no key of a person. It only hands on what their computer signed.
 */
import * as Agent from "@kalfa/agents/program";
import { type AgentId, Membership } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import { SendFailed } from "@kalfa/os";
import {
  type AgentDesk,
  type ProjectAgents,
  type ProjectPlace,
  ProgramVersion,
} from "@kalfa/os/command";
import { Process } from "@kalfa/program";
import { Context, Effect, Option, Redacted } from "effect";

/** Raise it when the agent program changes what it takes or saves. */
const version = ProgramVersion.make("1".padStart(64, "0"));

/** No turn runs here yet. It says no at once, since a host that never answers would keep the project from opening again. */
const closed = Agent.Turns.of({
  contract: Agent.operation,
  call: () => Effect.succeed(false),
  retire: () => Effect.void,
});

type Desked = Parameters<ReturnType<ProjectAgents<ProjectPlace>["make"]>["desk"]>[1];
const unavailable = (cause: unknown) =>
  Effect.fail(new SendFailed({ reason: "unavailable", cause: Redacted.make(cause) }));

/** What each refusal of the agent program is called at the desk. */
const refusals = {
  invalid: "refused",
  reserved: "refused",
  conflict: "settings",
  occupied: "occupied",
  not_started: "notStarted",
} as const;

/** The desk of one open project. `program` is the very one that the project installed. */
export const agentDesk = (
  program: ReturnType<typeof Agent.supervise>,
  { home, services, ledger }: Desked,
): AgentDesk => {
  const process = Context.get(services, Process);
  const agent = (
    members: Membership["Service"],
    { key, joined, left }: Parameters<AgentDesk["summon"]>[1],
  ) => {
    const made = Agent.make({
      signer: Agent.signatures(key, [joined, left]),
      error: Agent.NotSigned,
      program,
      version,
      home,
    });
    const given = services.pipe(
      Context.add(Ledger, ledger),
      Context.add(Membership, members),
      Context.add(Agent.Turns, closed),
    );
    return { ...made, given };
  };
  const saved: AgentDesk["saved"] = (id) =>
    Agent.settingsOf(id).pipe(
      Effect.provideService(Ledger, ledger),
      Effect.map((request) =>
        request
          ? {
              harness: request.harness,
              model: request.model.typed ?? "",
              ...(request.effort.typed === null ? {} : { effort: request.effort.typed }),
            }
          : undefined,
      ),
      Effect.catch(unavailable),
    );
  /** Whether this agent is still one of the project. */
  const present = (members: Membership["Service"], id: AgentId) =>
    Effect.map(
      members.view,
      Option.exists(({ agents }) =>
        agents.some((one) => one.id === id && one._tag === "summoned" && Option.isNone(one.leftBy)),
      ),
    );
  const summon: AgentDesk["summon"] = (members, signed, ask) => {
    const { given, ...by } = agent(members, signed);
    return by
      .summon(
        {
          project: ask.project,
          name: ask.name,
          harness: ask.harness,
          // Nobody checked these two against the harness yet. Its first turn does.
          model: { typed: ask.model, resolved: null },
          effort: { typed: ask.effort ?? null, resolved: null },
        },
        ask.id,
      )
      .pipe(
        Effect.flatMap(({ id, name }) =>
          Effect.gen(function* () {
            // A receipt says that it started once. Only the live process says that it runs.
            const live = yield* process.whereis(name);
            if (Option.exists(live, (one) => one.id === id)) return "runs" as const;
            return (yield* present(members, ask.id)) ? ("down" as const) : ("changed" as const);
          }),
        ),
        Effect.catchTag("ChangeRefused", ({ reason }) =>
          Effect.succeed(
            reason === "NameTaken" || reason === "AgentLeft"
              ? ("changed" as const)
              : ("refused" as const),
          ),
        ),
        Effect.catchTag("NotSigned", () => Effect.succeed("refused" as const)),
        Effect.catchTag("SummonRefused", (cause) =>
          cause.reason === "unconfirmed"
            ? unavailable(cause)
            : Effect.succeed(refusals[cause.reason]),
        ),
        Effect.catch(unavailable),
        Effect.provideContext(given),
      );
  };
  return {
    harnesses: ["claude_code"],
    takesTurns: false,
    saved,
    summon,
    end: Effect.fnUntraced(function* (members, signed, named, how) {
      const { given, ...by } = agent(members, signed);
      const settings = yield* saved(named.id);
      const ending = settings
        ? by[how](named.id).pipe(
            Effect.catchTag("SummonRefused", (cause) =>
              cause.reason === "unconfirmed"
                ? // A summon that was cut may have started the process. It is finished first, so that there is one to end.
                  Effect.flatMap(summon(members, signed, { ...named, ...settings }), (answer) =>
                    answer === "occupied" || answer === "notStarted"
                      ? Effect.void
                      : by[how](named.id),
                  )
                : Effect.fail(cause),
            ),
          )
        : // It joined, and nothing more was saved, so no process was ever asked for.
          Effect.asVoid(members.submit(signed.left));
      return yield* ending.pipe(
        Effect.as("ended" as const),
        Effect.catchTag(["ChangeRefused", "NotSigned"], () => Effect.succeed("refused" as const)),
        Effect.catch(unavailable),
        Effect.provideContext(given),
      );
    }),
  };
};

/** This project's agents, for `ProjectPrograms.agents`. */
export const projectAgents = (): ProjectAgents<ProjectPlace> => ({
  version,
  turns: {
    admissions: [],
    install: () => Effect.succeed(Context.make(Agent.Turns, closed)),
  },
  make: (restart) => {
    const program = Agent.supervise(restart);
    return { program, desk: (_place, host) => Effect.succeed(agentDesk(program, host)) };
  },
});
