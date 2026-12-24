// The two sides that the real reviewer stands between, each as strict as the real one: the agents' side keeps its conversations and folders,
// and the project's side answers each step about its own requests alone. Both outlive a life of the reviewer, which a law stops at any call.
import { NoSession } from "@kalfa/agents";
import * as Agent from "@kalfa/agents/program";
import { CommitId } from "@kalfa/git/CommitId";
import { Repository } from "@kalfa/git/Repository";
import { AgentId, AgentName, HumanId, Sender } from "@kalfa/identity";
import { EntryId, Ledger, type Transaction } from "@kalfa/ledger";
import { TurnRefused } from "@kalfa/os";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Deferred, Effect, type Result, type Scope } from "effect";
import { Digest } from "effect/crypto";

import { type ReviewAgents, reviewerOn, type Reviewing } from "./Reviewer.ts";
import { basis, turn } from "./ReviewRows.test-support.ts";
import { type Asked, endOf, type Ended, Reviews, Sent, unsent } from "./ReviewRows.ts";
import { briefs } from "./RoleBriefs.test-support.ts";
import { sources } from "./SessionFiles.test-support.ts";
import { TicketFailure } from "./TicketHistory.ts";
import { memory, project } from "./Tracker.test-support.ts";

type Origin = Agent.Origin;
export type Heard = Effect.Success<ReturnType<ReviewAgents<never>["said"]>>;
type Desk = Parameters<typeof reviewerOn>[0];
export type Status = Effect.Success<ReturnType<Desk["turns"]["status"]>>;
type Find = ReviewAgents<never>["find"];

const id = (n: number) => Process.Id.make("00000000-0000-4000-8000-" + String(n).padStart(12, "0"));
export const job = id(20);
/** The outermost job, which called the one that holds the ticket. A role brief is kept for this one. */
const outer = id(19);
/** Two starts of the reviewer: the first one, and the one after it was summoned again. */
export const starts = { first: id(31), again: id(32) } as const;
export const by = (start: typeof Process.Id.Type | null, name = "scout") =>
  Program.ActorName.make({
    name,
    ...(start && { to: { name: "agent-" + start, id: start, computer: "mini", room: "shared" } }),
  });
const person = (who: string) =>
  Sender.cases.agent.make({
    id: AgentId.make("a-" + who),
    name: AgentName.make(who),
    actsFor: HumanId.make(who),
  });
/** What went wrong at a stand-in. A law reads it at its end, so that nothing between can swallow it. */
type Fault = string;

/** Where the conversations have their folders. */
export interface Disk<C extends readonly [CommitId, ...CommitId[]]> {
  readonly git: Repository["Service"];
  readonly commits: C;
  readonly home: (origin: Origin) => Effect.Success<ReturnType<ReviewAgents<never>["home"]>>;
  /** The first fill, as an agent starts there. */
  readonly begin: (origin: Origin, commit: CommitId) => Effect.Effect<void>;
  /** The commit an agent finds there, or nothing in a folder that is half full. */
  readonly reads: (origin: Origin) => Effect.Effect<CommitId | undefined>;
  /** A later fill, with every call in it that a life can end at. */
  readonly refill: (
    port: <A, E>(name: string, folder: string, call: Effect.Effect<A, E>) => Effect.Effect<A, E>,
    refuse: () => boolean,
  ) => Reviewing<never>["refill"];
}
const memoryDisk = Effect.map(
  sources,
  ({ git, commits }): Disk<Effect.Success<typeof sources>["commits"]> => {
    const folders = new Map<string, CommitId | undefined>();
    return {
      git,
      commits,
      home: (origin) => ({
        folder: Agent.key(origin),
        scratch: "/scratch",
        read: () => Effect.die("read by hand"),
      }),
      begin: (origin, commit) => Effect.sync(() => void folders.set(Agent.key(origin), commit)),
      reads: (origin) => Effect.sync(() => folders.get(Agent.key(origin))),
      // A fill has two halves, and may end between them.
      refill: (port, refuse) =>
        ((commit: CommitId, { folder }: { readonly folder: string }) =>
          Effect.gen(function* () {
            yield* port(
              "empty",
              folder,
              Effect.sync(() => void folders.set(folder, undefined)),
            );
            if (refuse()) return yield* Effect.fail("refused");
            yield* port(
              "fill",
              folder,
              Effect.sync(() => void folders.set(folder, commit)),
            );
            return undefined;
          })) as unknown as Reviewing<never>["refill"],
    };
  },
);

/** One conversation, and what may be asked of it. */
interface Session {
  readonly turns: string[];
  open: boolean;
  /** One that was cut off takes no prompt ever again. */
  cut: boolean;
}
interface Turn {
  readonly origin: Origin;
  readonly text: string;
  sent: boolean;
  /** What it found in its folder, once it started. */
  read?: CommitId | undefined;
  end?: NonNullable<Heard>;
  /** How many looks it still takes until it ends by itself. */
  looks: number;
}
const APPROVED = {
  how: "ended",
  reason: "end_turn",
  text: "# Verdict: approved",
  whole: true,
} as const;

export const worldOn = Effect.fnUntraced(function* <C extends readonly [CommitId, ...CommitId[]]>(
  disk: Disk<C>,
  pause: Effect.Effect<void> = Effect.yieldNow,
) {
  const { git, commits } = disk;
  const { ledger, host } = yield* memory;
  const on = <A, E>(step: (tx: Transaction) => Result.Result<A, E>) =>
    ledger.transaction(step).pipe(Effect.flatMap(Effect.fromResult));
  const save = (row: Parameters<typeof host.reviews.save>[2]) =>
    on((tx) => host.reviews.save(tx, project, row));
  const rows = on((tx) => Reviews.read(tx, project));

  // ---- where a life stops
  const calls: string[] = [];
  let stop:
    | {
        readonly at: number;
        readonly when: "before" | "after";
        readonly hit: Deferred.Deferred<void>;
      }
    | undefined;
  /** One call that leaves the reviewer. Another one may go on in the middle of it. */
  const port = <A, E, R>(name: string, call: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
      calls.push(name);
      const run = Effect.andThen(Effect.yieldNow, call);
      if (!stop || calls.length !== stop.at) return run;
      const over = Effect.andThen(Deferred.succeed(stop.hit, undefined), Effect.never);
      return stop.when === "before" ? over : Effect.andThen(Effect.exit(run), over);
    });

  // ---- the agents' side
  const faults: Fault[] = [];
  const sessions = new Map<string, Session>();
  const folders = new Map<string, Session>();
  const turns = new Map<string, Turn>();
  const script = {
    /** The start that the agent has now. An older one is stopped. */
    start: starts.first as typeof Process.Id.Type,
    /** What the next turns say at their end, by the commit they read. */
    says: (() => APPROVED) as (commit: CommitId | undefined) => NonNullable<Heard>,
    looks: 2,
    /** The next fills are refused with the folder half full. */
    refuseFill: false,
    /** `false`: the connection is gone for good. `none`: there is no such session any more. */
    resumes: true as boolean | "none",
    status: undefined as Status,
    asks: undefined as TurnRefused["reason"] | undefined,
    /** The role briefs that this build has. */
    briefs: briefs as Reviewing<never>["briefs"],
    outer,
    room: "shared",
  };
  const stateOf = (origin: Origin) => sessions.get(Agent.key(origin));
  const running = (session: Session) =>
    session.turns.find((reference) => !turns.get(reference)!.end);
  const known = (reference: string) =>
    Effect.suspend(() => {
      const found = turns.get(reference);
      return found ? Effect.succeed(found) : Effect.fail(new NoSession());
    });
  const ending = (one: Turn, end: NonNullable<Heard>) => {
    one.end = end;
    const session = stateOf(one.origin);
    if (end.how === "stuck" && session) {
      session.cut = true;
      session.open = false;
    }
  };
  const find: Find = ({ to }) =>
    port(
      "find",
      to.id === script.start
        ? Effect.succeed({
            agent: turn("any").agent,
            origin: { start: script.start, caller: "caller" },
          })
        : Effect.fail({ _tag: "NoReviewer" } as const),
    );
  const agents: ReviewAgents<never> = {
    find: (...given) => (agents_find ?? find)(...given),
    issue: (origin, prompt) =>
      port(
        "issue",
        Effect.suspend(() => {
          if (origin.start !== script.start) return Effect.fail(new NoSession());
          if (prompt._tag !== "prompt") return Effect.die("no prompt");
          const reference = "00000000-0000-4000-9000-" + String(turns.size).padStart(12, "0");
          turns.set(reference, { origin, text: prompt.text, sent: false, looks: script.looks });
          return Effect.succeed({ reference } as Effect.Success<
            ReturnType<ReviewAgents<never>["issue"]>
          >);
        }),
      ),
    origin: (reference) =>
      port(
        "origin",
        Effect.map(known(reference), ({ origin }) => origin),
      ),
    send: (agent, reference) =>
      port(
        "send",
        Effect.gen(function* () {
          const one = yield* Effect.orDie(known(reference));
          if (agent !== one.origin.work.agent) faults.push("sent to another agent");
          if (one.sent) return;
          one.sent = true;
          let session = stateOf(one.origin);
          if (one.origin.start !== script.start || (session && (session.cut || !session.open)))
            return ending(one, { how: "refused" });
          if (!session) {
            // Its first start fills the folder, with what the project's rows say.
            const files = yield* host
              .files({ project, jobOf: () => Effect.die("a session asks for no job") })
              .of(one.origin)
              .pipe(Effect.provideService(Ledger, ledger), Effect.provide(Digest.layerWebCrypto));
            const commit =
              files._tag === "Some" && files.value._tag === "session"
                ? files.value.commit
                : undefined;
            if (!commit) return yield* Effect.die("a session without files");
            yield* disk.begin(one.origin, commit);
            session = { turns: [], open: true, cut: false };
            sessions.set(Agent.key(one.origin), session);
            folders.set(disk.home(one.origin).folder, session);
          }
          if (running(session)) faults.push("two turns at once in one conversation");
          one.read = yield* disk.reads(one.origin);
          if (!one.read) faults.push("a turn in a folder that is half full");
          session.turns.push(reference);
        }).pipe(Effect.orDie),
      ),
    outcome: (reference) =>
      port(
        "outcome",
        Effect.map(known(reference), ({ end }) =>
          end?.how === "ended" ? { how: "ended", reason: end.reason } : end,
        ),
      ),
    said: (reference) =>
      port(
        "said",
        Effect.gen(function* () {
          const one = yield* known(reference);
          if (!one.end && one.origin.start !== script.start) return yield* new NoSession();
          if (one.sent && !one.end && --one.looks < 0) ending(one, script.says(one.read));
          return one.end;
        }),
      ),
    resume: (reference) =>
      port(
        "resume",
        Effect.gen(function* () {
          const { origin } = yield* known(reference);
          const session = stateOf(origin);
          // Only a turn that ran says which conversation is meant.
          if (!session?.turns.includes(reference) || script.resumes === "none")
            return yield* new NoSession();
          if (!script.resumes || session.cut || origin.start !== script.start) return false;
          session.open = true;
          return true;
        }),
      ),
    home: (origin) =>
      port(
        "home",
        stateOf(origin) ? Effect.succeed(disk.home(origin)) : Effect.fail(new NoSession()),
      ),
  };
  let agents_find: Find | undefined;
  /** Every step of a fill must find nobody at work. */
  const refill = disk.refill(
    (name, folder, call) =>
      port(
        name,
        Effect.suspend(() => {
          const session = folders.get(folder)!;
          if (running(session)) faults.push("a fill in a running turn");
          for (const { origin, end } of [...left].map((reference) => turns.get(reference)!))
            if (!end && session === stateOf(origin)) faults.push("a fill after `sent`");
          return call;
        }),
      ),
    () => script.refuseFill,
  );

  // ---- the project's side
  interface Step {
    readonly step: typeof Process.Id.Type;
    readonly senders: readonly [Sender, ...Sender[]];
    readonly commit: CommitId;
    asker: "Live" | "Lost" | "Gone";
    /** What it asked to be paid for. */
    asked: unknown[];
  }
  const steps = new Map<string, Step>();
  const step = (request: string, commit: CommitId, people: readonly [string, ...string[]]) => {
    const found = steps.get(request) ?? {
      step: id(100 + steps.size),
      senders: people.map(person) as [Sender, ...Sender[]],
      commit,
      asker: "Live" as const,
      asked: [],
    };
    steps.set(request, found);
    return found;
  };
  const messageOf = ({ commit }: Step) => ({ _tag: "check", data: { commit } });
  /** A step is told about its own request alone, and by the very process that asked. */
  const mine = (request: string) =>
    Effect.map(ProcessLedger.Recipient, (recipient) => {
      const found = steps.get(request);
      return found && recipient === found.step ? found : undefined;
    });
  /** The turns with a `sent` row. */
  const left = new Set<string>();
  const desk = {
    ledger: { ...ledger, transaction: (run) => port("ledger", ledger.transaction(run)) },
    asker: (request) =>
      port(
        "asker",
        Effect.map(mine(request), (found) =>
          !found || found.asker === "Gone"
            ? { _tag: "Gone" }
            : {
                _tag: found.asker,
                message: messageOf(found),
                from: { room: script.room, senders: found.senders } as never,
              },
        ),
      ),
    // A script that another one called works for whoever typed the first one.
    jobOf: ([, , request]) =>
      Effect.suspend(() =>
        steps.has(request) ? Effect.succeed(script.outer) : Effect.die("no such request"),
      ),
    turns: {
      ask: (request, given) =>
        port(
          "ask",
          Effect.gen(function* () {
            const found = yield* mine(request[2]);
            if (!found || JSON.stringify(request[3]) !== JSON.stringify(messageOf(found)))
              return yield* new TurnRefused({ reason: "denied" });
            if (script.asks) return yield* new TurnRefused({ reason: script.asks });
            const { reference } = given as { reference: string };
            const before = found.asked.find(
              (other) => (other as { reference: string }).reference === reference,
            );
            if (before && JSON.stringify(before) !== JSON.stringify(given))
              return yield* new TurnRefused({ reason: "changed" });
            if (!before) found.asked.push(given);
            return undefined;
          }),
        ),
      status: (request) =>
        port(
          "status",
          Effect.gen(function* () {
            const found = yield* mine(request[2]);
            if (!found || found.asker === "Gone")
              return yield* new TurnRefused({ reason: "denied" });
            return script.status;
          }),
        ),
    },
    bind: () => Effect.die("nothing is answered here"),
  } satisfies Desk as Desk;

  /** One life of the reviewer, until the law's scope closes. */
  const open = <E>(agents: ReviewAgents<E>, refill: Reviewing<E>["refill"]) =>
    reviewerOn(desk, { name: "review", version: "v" }, project, {
      tracker: host,
      agents,
      refill,
      briefs: script.briefs,
    }).pipe(Effect.provideService(Repository, git), Effect.provide(Digest.layerWebCrypto));
  type Reviewer = Effect.Success<ReturnType<typeof open>>;
  const about = (commit: CommitId, more: Partial<Asked> = {}) => ({
    job,
    version: 1,
    change: turn("any").change,
    basis: { ...basis, commit, base: [commits[0]] },
    ...more,
  });
  /** Does this until it is no "ask again". A review that waits for ever ends the law. */
  const patient = <A, E extends { readonly _tag: string }, R>(run: Effect.Effect<A, E, R>) =>
    run.pipe(
      Effect.catch((error) =>
        ["Refused", "TooLarge", "NoReviewer", "NoRoleBrief"].includes(error._tag)
          ? Effect.fail(error)
          : error instanceof TicketFailure && error.reason !== "unavailable"
            ? Effect.die(error)
            : Effect.succeed("again" as const),
      ),
      Effect.tap(() => pause),
      Effect.repeat({ until: (found) => found !== "again", times: 500 }),
      Effect.flatMap((found) =>
        found === "again" ? Effect.die("it waits for ever") : Effect.succeed(found),
      ),
    );
  /** The saved request of a step, as the runner hands it on. */
  const boundOf = (
    request: string,
    commit: CommitId,
    people: readonly [string, ...string[]] = ["ada"],
  ): Parameters<Reviewer["take"]>[0] => [
    "review",
    "v",
    Program.DeliveryId.make(request),
    messageOf(step(request, commit, people)),
  ];
  /**
   * What the host of `review` does with one request, in its order: the turn's row, the money's yes with the folder, the row `sent`, the
   * prompt, and the end. All that was saved before it is taken up again.
   */
  const review = (
    reviewer: Reviewer,
    request: string,
    commit: CommitId,
    {
      people = ["ada"],
      until = "end",
    }: {
      readonly people?: readonly [string, ...string[]];
      /** The last thing it does. */
      readonly until?: "asked" | "taken" | "sent" | "end";
    } = {},
  ) =>
    Effect.gen(function* () {
      const at = step(request, commit, people);
      const bound = boundOf(request, commit, people);
      const work = Effect.gen(function* () {
        let one = (yield* rows).turnOf(request);
        if (!one) {
          const found = yield* patient(reviewer.find(by(script.start), job, bound));
          const asked = about(commit);
          const known = { ...asked, basis: { ...asked.basis, brief: found.brief } };
          const { reference } = yield* patient(reviewer.issue(bound, found, known));
          one = turn(request, { step: at.step, agent: found.agent, reference, ...known });
          yield* save(one);
        }
        if (until === "asked") return undefined;
        const before = yield* rows;
        const done = before.endOf(one);
        if (done) return done;
        const { reference } = one;
        const finish = (end: Ended) => Effect.as(save(end), end);
        if (!before.isSent(one)) {
          const no = yield* patient(Effect.as(reviewer.take(bound, one), undefined)).pipe(
            Effect.catchTag("Refused", ({ why }) => Effect.succeed(why)),
          );
          if (no) return yield* finish(unsent(one, no));
          if (until === "taken") return undefined;
          yield* save(Sent.make({ request: EntryId.make(request) }));
        }
        left.add(reference);
        const turned = one;
        const look = patient(reviewer.said(turned));
        let said = yield* look;
        if (!said) yield* patient(reviewer.send(turned));
        if (until === "sent") return undefined;
        for (let looks = 0; !said; looks++) {
          if (looks > 3000) return yield* Effect.die("a turn without an end");
          yield* pause;
          said = yield* look;
        }
        return yield* finish(endOf(turned, said));
      });
      return yield* Effect.provideService(work, ProcessLedger.Recipient, at.step);
    });
  /** A computer that starts again. `apart`: the agents run on. `together`: their turns are cut off, and each conversation is closed. */
  const restart = (how: "apart" | "together") => {
    stop = undefined;
    calls.length = 0;
    if (how === "apart") return;
    for (const session of sessions.values()) {
      const reference = running(session);
      if (reference) ending(turns.get(reference)!, { how: "stuck" });
      session.open = false;
    }
  };
  return {
    commits,
    ledger,
    save,
    rows,
    script,
    faults,
    turns,
    steps,
    calls,
    files: host.files({ project, jobOf: () => Effect.die("a session asks for no job") }),
    about,
    step,
    messageOf,
    boundOf,
    patient,
    review,
    restart,
    /** Another way to find the agent than the strict one. */
    findBy: (other: Find) => {
      agents_find = other;
    },
    /** Runs one or more reviews in a life of their own, with these stand-ins. */
    life: <A, E>(use: (reviewer: Reviewer) => Effect.Effect<A, E, Scope.Scope>) =>
      Effect.scoped(Effect.flatMap(open(agents, refill), use)),
    /** The same with other agents. */
    lifeWith: open,
    /** Every turn that ran, oldest first, with its conversation and the commit it found. */
    ran: () =>
      [...turns.values()].flatMap(({ sent, read, origin }) =>
        sent && read ? [{ read, origin }] : [],
      ),
    stopAt: Effect.fnUntraced(function* (at: number, when: "before" | "after") {
      const hit = yield* Deferred.make<void>();
      calls.length = 0;
      stop = { at, when, hit };
      return Deferred.await(hit);
    }),
    /** Says this at once, for a turn that is asked about. */
    end: (reference: string, end: NonNullable<Heard> | undefined) => {
      const one = turns.get(reference)!;
      one.sent = true;
      one.looks = Infinity;
      if (end) one.end = end;
    },
  };
}, Effect.provide(Digest.layerWebCrypto));
export const world = Effect.flatMap(memoryDisk, (disk) => worldOn(disk)).pipe(
  Effect.provide(Digest.layerWebCrypto),
);
export type World = Effect.Success<typeof world>;
