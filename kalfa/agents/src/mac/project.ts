/** The project's half of the check of who may. Only the project can read who its people are and which agents run. */
import { HumanId, Membership, ProjectId, Sender } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Option, Schema } from "effect";

import { type AgentsUnavailable, unavailable } from "../ledger/history.ts";
import { Args, Receipt, SummonRefused, Work } from "../program/agent.ts";
import type { Summons } from "../program/host.ts";
import { original } from "../program/receipts.ts";
import { Origin, Reply } from "../program/work.ts";
import { NoSession } from "../values.ts";
import type { Sentence } from "./words.ts";

/** NoSession is a no for good. Trouble that can pass has a type of its own. */
export type Asked<A> = Effect.Effect<A, NoSession | AgentsUnavailable>;

/** Who wants to do what. It names no person: the project finds those in its own rows. */
export const Ask = Schema.Struct({
  origin: Origin,
  /** What the request was issued under. Null only while it is being issued, since the project saves its row after that. */
  reference: Schema.NullOr(Reply.fields.reference),
  action: Schema.Literals([
    "open",
    "reopen",
    "set",
    "session",
    "close",
    "turn",
    "start",
    "answer",
    "cancel",
    "state",
    "accept",
    "deliver",
  ]),
});
export type Ask = typeof Ask.Type;
export const Allowed = Schema.Struct({
  project: ProjectId,
  owner: HumanId,
  senders: Schema.Array(Sender),
  harness: Schema.NonEmptyString,
  /** Whether the agent's own process runs now. After a restart it takes a moment. */
  up: Schema.Boolean,
});
export type Allowed = typeof Allowed.Type;
export const Summoned = Schema.Struct({
  request: Args,
  started: Receipt,
  /** `over` is for good: the agent left, or another one has its name. `down` can be up again. */
  life: Schema.Literals(["up", "down", "over"]),
});
export type Summoned = typeof Summoned.Type;

/** All that the agents' process asks the project about people and agents. A project that is away answers `AgentsUnavailable`. */
export interface ProjectSide {
  readonly allowed: (ask: Ask) => Asked<Allowed>;
  /** Nothing for an agent whose start was never saved. */
  readonly summoned: (ask: {
    readonly agent: typeof Work.Type.agent;
  }) => Effect.Effect<Option.Option<Summoned>, AgentsUnavailable>;
  /** Tells the person who asked why no container started. It may be told the same again. */
  readonly refuse: (told: {
    readonly reference: string;
    readonly why: Sentence;
  }) => Effect.Effect<void, AgentsUnavailable>;
}

/** The people of one request, read independently of whoever proposed it. */
export interface People {
  readonly origin: Origin;
  readonly senders: readonly Sender[];
  readonly owner: HumanId;
  readonly payer: HumanId;
}
/** The same, as a project answers it from its saved rows. */
interface SavedPeople extends People {
  /** Who asked for it: the person of its first sender, as everywhere in a project. Without this it is the last sender's. */
  readonly requester?: HumanId;
}
export type MayUse = (sender: Sender, origin: Origin) => Effect.Effect<boolean, AgentsUnavailable>;
const same = Schema.toEquivalence(Work);
const deny = () => new NoSession();

/** Who may, by the rows of everybody who has a say. It tells nobody. */
export const access = Effect.fnUntraced(function* (mayUse: MayUse) {
  const members = yield* Membership;
  const registry = yield* Process;
  const shared = yield* Ledger;
  return Effect.fnUntraced(
    /** Without people it says only whose agent this is and whether it is still here. */
    function* (origin: Origin, people?: SavedPeople) {
      const { work, start, caller } = origin;
      if (
        !Schema.is(Work)(work) ||
        (people &&
          (!Schema.is(Work)(people.origin.work) ||
            !same(work, people.origin.work) ||
            start !== people.origin.start ||
            caller !== people.origin.caller ||
            !people.senders.length ||
            (people.requester ?? people.senders.at(-1)?.actsFor) !== work.starter))
      )
        return yield* deny();
      const { request, started } = yield* original(work.agent).pipe(
        Effect.provideService(Ledger, shared),
      );
      const live = yield* registry.whereis(started.name);
      const view = yield* members.view;
      if (
        Option.isNone(view) ||
        (Option.isSome(live) && (live.value.program !== "agent" || live.value.id !== start)) ||
        started.id !== start ||
        view.value.id !== request.project ||
        (people && (request.human !== people.owner || people.owner !== people.payer))
      )
        return yield* deny();
      const project = view.value;
      const agent = project.agent(request.human, request.name);
      if (
        !Option.exists(
          agent,
          (a) => Sender.guards.agent(a) && a.key === undefined && a.id === work.agent,
        )
      )
        return yield* deny();
      const senders = people?.senders ?? [];
      for (const sender of senders) {
        const current =
          sender.key !== undefined
            ? project.sender(sender.key)
            : Sender.guards.agent(sender) && project.agent(sender.actsFor, sender.name);
        if (!current || !Option.contains(current, sender) || !(yield* mayUse(sender, origin)))
          return yield* deny();
      }
      const { harness, human: owner } = request;
      return { project: project.id, owner, senders, harness, up: Option.isSome(live) };
    },
    Effect.catchTags({
      SummonRefused: deny,
      IdentityUnavailable: (e) => unavailable(e.reason),
      // A read asks the book to keep nothing, so there is nothing to refuse.
      AgentsRefused: Effect.die,
    }),
  );
});

/** The project's answers to an agents' process, all but `refuse`, which only the app can save. It runs where the project is. */
export const projectSide = Effect.fnUntraced(function* ({
  current,
  mayUse,
}: {
  /** Asked only for a request that has its name, since nothing is saved before that. */
  readonly current: (ask: Ask & { readonly reference: string }) => Asked<SavedPeople>;
  readonly mayUse: MayUse;
}) {
  const may = yield* access(mayUse);
  const members = yield* Membership;
  const registry = yield* Process;
  const shared = yield* Ledger;
  const summoned: ProjectSide["summoned"] = Effect.fnUntraced(
    function* ({ agent }) {
      const { request, started } = yield* original(agent).pipe(
        Effect.provideService(Ledger, shared),
      );
      const live = yield* registry.whereis(started.name);
      const view = yield* members.view;
      const project = Option.filter(view, ({ id }) => id === request.project);
      const left = Option.exists(project, ({ agents }) =>
        agents.some((a) => a._tag === "summoned" && a.id === agent && Option.isSome(a.leftBy)),
      );
      // Another one under this name can only have come after it.
      const taken = Option.exists(live, ({ id }) => id !== started.id);
      const up = Option.exists(live, ({ program }) => program === "agent");
      return Option.some({
        request,
        started,
        life: left || taken ? ("over" as const) : up ? ("up" as const) : ("down" as const),
      });
    },
    Effect.catchTags({
      SummonRefused: () => Effect.succeedNone,
      IdentityUnavailable: (e) => unavailable(e.reason),
      // A read asks the book to keep nothing, so there is nothing to refuse.
      AgentsRefused: Effect.die,
    }),
    Effect.withTracerEnabled(false),
  );
  const side: Omit<ProjectSide, "refuse"> = {
    allowed: Effect.fnUntraced(function* (ask: Ask) {
      const { reference } = ask;
      if (reference !== null) return yield* may(ask.origin, yield* current({ ...ask, reference }));
      // Nobody is saved behind it yet. The one thing to do with this answer is to keep the prompt.
      if (ask.action !== "accept") return yield* deny();
      return yield* may(ask.origin);
    }, Effect.withTracerEnabled(false)),
    summoned,
  };
  return side;
});

/** The saved starts, asked of a project in another process. */
export const summonsFrom = ({ summoned }: Pick<ProjectSide, "summoned">): Summons<never> => ({
  original: Effect.fnUntraced(function* (agent) {
    const saved = yield* summoned({ agent });
    if (Option.isNone(saved)) return yield* new SummonRefused({ reason: "unconfirmed" });
    return saved.value;
  }),
  runs: ({ agent }, start) =>
    Effect.map(
      summoned({ agent }),
      Option.exists(({ started, life }) => life === "up" && started.id === start),
    ),
});
