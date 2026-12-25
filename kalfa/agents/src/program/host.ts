import { type AgentId, Sender } from "@kalfa/identity";
import { Ledger, Revision } from "@kalfa/ledger";
import { type Process, Program, Tool } from "@kalfa/program";
import * as ProgramMcp from "@kalfa/program/mcp";
import {
  Cause,
  Clock,
  Duration,
  Effect,
  Equal,
  Exit,
  Fiber,
  Option,
  Queue,
  Result,
  Schema,
  Schedule,
  Scope,
  Semaphore,
  Stream,
  Tracer,
} from "effect";

import { Agents } from "../Agents.ts";
import { type Check, makeHistory } from "../ledger.ts";
import {
  AgentsRefused,
  AgentsUnavailable,
  bad,
  read,
  rowsOf,
  UnknownTurn,
} from "../ledger/history.ts";
import {
  HarnessFailed,
  NoSession,
  type Open,
  Permissions,
  type RequestId,
  type SessionId,
  type StopReason,
  type Tokens,
  TurnId,
} from "../values.ts";
import { account, type Spent } from "./account.ts";
import {
  type Args,
  checkWork,
  type Receipt,
  seat,
  type SummonRefused,
  whereis,
  Work,
} from "./agent.ts";
import * as Attempts from "./attempts.ts";
import type { Answer } from "./mention.ts";
import type { Place } from "./oneOpen.ts";
import { original } from "./receipts.ts";
import * as Reports from "./reports.ts";
import { operation, Prompt, Turns, type TurnOperation } from "./turn.ts";
import {
  type Binding,
  key,
  type Origin,
  type PrivateRequest,
  Reply,
  type Requested,
  store,
} from "./work.ts";

type Action = Parameters<Check>[0]["operation"] | "state" | "accept" | "deliver";
type Delivery = {
  readonly agent: AgentId;
  readonly delivery: Program.DeliveryId;
  readonly reference: string;
  readonly _tag: "prompt" | "config" | "answer" | "cancel";
};
type Required<A> = Effect.Effect<A, NoSession | AgentsUnavailable>;
type Message = { readonly _tag: "ended"; readonly data: typeof Prompt.answer.Type };
/** The project rows a wait was decided on, so no change after them is missed. */
const After = Schema.Struct({ pauses: Revision, turns: Revision, budgets: Revision });
type After = typeof After.Type;
/** All a project is asked about one turn. It knows the rest from its own rows. */
export interface Ask {
  readonly reference: string;
  readonly turn: TurnId;
  readonly attempt: string;
}
export const Decision = Schema.TaggedUnion({ yes: {}, no: {}, wait: { after: After } });
export type Decision = typeof Decision.Type;
/** How a request that never started is checked. One that is handed over, or waits its turn, asks only who may: "queued". A prompt
 * that starts and a change of the settings that is made get the full check, and can be asked for again. */
export type Unstarted = "queued" | "starting" | "setting";
/** "taking": the agent's own step takes its answer. It gets the full check, but the agent need not be up: a step that runs again
 * after a restart is over before its agent is up, so one that waited for that would wait for itself. */
type As = Unstarted | "taking";
interface Host<D extends Program.Declaration, S> {
  readonly contributors?: (origin: Requested) => Required<readonly Sender[]>;
  /** Authenticate the original delivery, including on an empty wake. A prompt it does not know is
   * not refused, since anybody could have handed it over. Lost access is for authorize to say. */
  readonly lookup: (input: Delivery) => Required<Delivery & Origin>;
  /** The project decides which turns start, and hears how each one went. Every call can be
   * repeated, and a lost answer is asked for again under the same attempt. */
  readonly project: {
    readonly admit: (ask: Ask) => Effect.Effect<Decision, AgentsUnavailable>;
    /** Answer once something changed after these rows. */
    readonly changed: (after: After) => Effect.Effect<void>;
    readonly record: (report: Reports.Report) => Effect.Effect<void, AgentsUnavailable>;
    /** What a mention's prompt says after its fixed text. It is asked after every yes and right before the claim, so the project
     * checks the post and everybody behind it once more. NoSession is final: the turn never starts. Without this no mention does. */
    readonly words?: (ask: Ask) => Required<string>;
  };
  /** True only when the worker that sent this session's last prompt, its harness and every process
   * that harness started are gone. A dropped connection or a restart is no proof. */
  readonly exited?: (session: SessionId) => Effect.Effect<boolean>;
  /** Bounds for what goes on by itself after a stop. The stop never waits for either. */
  readonly waits?: {
    /** How long a canceled turn may take to end. 30 seconds if absent. */
    readonly cancel?: Duration.Input;
    /** How long to listen for a late cost after the last ending. One minute if absent. */
    readonly cost?: Duration.Input;
  };
  /** Recheck current authority for this action. The project alone decides about money. NoSession
   * refuses an unstarted request for good, so say it only when it may not run. Die for a check that
   * can pass later: a prompt waits, and nothing starts. A change of the settings waits only for a
   * death by AgentsUnavailable, and any other refuses it. */
  readonly authorize: (
    origin: Requested,
    action: Action,
    as?: As,
  ) => Effect.Effect<typeof Work.Type, NoSession>;
  /** Who may read an answer, asked by somebody who only looks, as often as once a second. So it
   * tells nobody anything. NoSession is final. AgentsUnavailable is trouble that can pass. */
  readonly look: (origin: Requested) => Required<typeof Work.Type>;
  readonly open: (origin: Requested) => Pick<Open, "folder" | "permissions"> & {
    readonly declaration: D;
    readonly caller: Parameters<typeof ProgramMcp.server<D, S>>[1];
  };
  readonly transport: (
    server: ProgramMcp.Server,
  ) => Effect.Effect<Open["servers"], NoSession, Scope.Scope>;
  /** Atomically check the recipient and caller and use token.id as the send id. */
  readonly send: (receipt: Reply, message: Message) => Required<boolean>;
  /** Receives failures privately, including defects in a detached worker. */
  readonly failure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>;
}
/** What the turns ask about a summoned agent. `R` is what the second question needs of whoever reopens a session. */
export interface Summons<R> {
  /** The start that was saved for it, if it still answers. */
  readonly original: (
    agent: AgentId,
  ) => Effect.Effect<
    { readonly request: typeof Args.Type; readonly started: typeof Receipt.Type },
    SummonRefused | AgentsUnavailable | AgentsRefused
  >;
  /** Whether that start of it runs now. */
  readonly runs: (
    request: typeof Args.Type,
    start: Origin["start"],
  ) => Effect.Effect<boolean, AgentsUnavailable, R>;
}
interface Live {
  readonly scope: Scope.Closeable;
  readonly questions: Set<RequestId>;
  session?: SessionId;
  turn?: TurnId;
  receiving?: TurnId;
  request?: string;
  closed: boolean;
  /** The turn this connection runs or just ran, and what the harness said about it. */
  run?: Run;
}
interface Run {
  readonly turn: TurnId;
  readonly binding: Binding;
  readonly attempt: string;
  /** Set once the claim is saved. It ends when the ending is saved, or the turn is lost. */
  writer?: Fiber.Fiber<unknown, unknown>;
  cancel: boolean;
  how?: "malformed" | "interrupted";
  spent?: Spent;
  endedAt?: number;
}
/** Why a request did not go on. Older is for the newest life to finish. */
type Hold = "unknown" | "retry" | "wait" | "older";
type Finish = Reports.Fate | { readonly how: "set" | "denied" };
interface Group {
  readonly scope: Scope.Closeable;
  readonly workers: Map<string, Live>;
  readonly gate: Semaphore.Semaphore;
  readonly admission: Semaphore.Semaphore;
  readonly held: Map<string, Hold>;
  /** Answers their step could not take yet: when each is tried again, and how long it waited for that. In milliseconds. */
  readonly owed: Map<string, { readonly due: number; readonly wait: number }>;
  /** What waited as an earlier process died. It may open its job's session again by itself. */
  readonly left: Set<string>;
  sweep?: Set<Hold> | undefined;
}
const same = Schema.toEquivalence(Work);
const message = ({ reference, token, outcome, reason }: Reply): Message => ({
  _tag: "ended",
  data:
    outcome === "refused"
      ? Tool.fail(token, { _tag: "refused", reference })
      : Tool.succeed(
          token,
          outcome === "ended"
            ? // An older row gets its reason when it is read.
              { reference, outcome, reason: reason! }
            : { reference, outcome },
        ),
});
const hidden = Effect.withTracerEnabled(false);
const mentions = ({ request }: Binding) => request._tag === "prompt" && request.mention === true;
/** A failure that says nothing about the request, so the same request can be tried again. */
const passing = Schema.is(Schema.Union([AgentsUnavailable, AgentsRefused, UnknownTurn]));
/** Whether something that was asked is away and may answer the next time. A check cannot fail with that, so it dies with it. */
const away = (cause: Cause.Cause<unknown>) =>
  !Cause.hasInterruptsOnly(cause) && Schema.is(AgentsUnavailable)(Cause.squash(cause));
/** How often the Mac tries again what nothing will wake it for. */
const recheck = Duration.seconds(5);
/** The longest time between two tries of one answer. */
const longest = Duration.minutes(5);
/** An answer to try at the next look. */
const soon = { due: 0, wait: 0 };
/** A paid turn's rows wait out a storage outage instead of being lost to it. */
const persist = <A>(save: Effect.Effect<A, AgentsUnavailable | AgentsRefused>) =>
  save.pipe(
    Effect.retry({
      while: (error) => error._tag === "AgentsUnavailable" && error.reason._tag !== "BadRow",
      schedule: Schedule.spaced("1 second"),
    }),
  );

/** The project's own rows, read where the project is. A session is reopened by the live registry of whoever asks. */
export const summonsHere = Effect.fnUntraced(function* (book: Ledger["Service"]) {
  const shared = yield* Ledger;
  if (shared === book) return yield* new NoSession();
  return {
    original: (agent) => original(agent).pipe(Effect.provideService(Ledger, shared)),
    runs: ({ human, name }, start) =>
      Effect.map(
        whereis(human, "@" + name),
        Option.exists(({ id }) => id === start),
      ),
  } satisfies Summons<Process>;
});

/** Install one provider per owning host. Its scope outlives a Program step or
 * restart. Only the host can issue a private request or deliver its receipt.
 * Supply a dedicated Agents service and a different book from the shared Ledger. */
export const makeTurns = Effect.fnUntraced(function* <D extends Program.Declaration, S>(
  book: Ledger["Service"],
  host: Host<D, S>,
) {
  return yield* turnsOver(book, host, yield* summonsHere(book));
});

/** The same, with nothing read from the project but through `summons`, so it can run in a process of its own. */
export const turnsOver = Effect.fnUntraced(function* <D extends Program.Declaration, S, R>(
  book: Ledger["Service"],
  host: Host<D, S>,
  summons: Summons<R>,
  /** Whether this start is over for good. A project in this process tells `retire` itself, so it has nothing to add. */
  over: (
    agent: AgentId,
    start: Origin["start"],
  ) => Effect.Effect<boolean, AgentsUnavailable> = () => Effect.succeed(false),
  /** For the disposable trial alone: one session is open at a time, and whoever asks for another one waits here. */
  place?: Place,
) {
  const owner = yield* Scope.Scope;
  const agents = yield* Agents;
  const log = store(book);
  const own = Attempts.store(book, yield* Clock.currentTimeMillis);
  const waits = {
    cancel: Duration.fromInputUnsafe(host.waits?.cancel ?? "30 seconds"),
    cost: Duration.fromInputUnsafe(host.waits?.cost ?? "1 minute"),
  };
  const nudge = yield* Queue.sliding<void>(1);
  const wake = Effect.sync(() => {
    Queue.offerUnsafe(nudge, undefined);
  });
  const totals = yield* Queue.unbounded<{ session: SessionId; spent: Spent }>();
  /** Turns this life is still writing down. */
  const running = new Set<string>();
  const retired = new Set<string>();
  const create = Effect.fnUntraced(function* () {
    return {
      scope: yield* Scope.fork(owner),
      workers: new Map(),
      gate: yield* Semaphore.make(1),
      admission: yield* Semaphore.make(1),
      held: new Map(),
      owed: new Map(),
      left: new Set(),
    } satisfies Group;
  });
  const starts = new Map<Origin["start"], Group>();
  const gate = yield* Semaphore.make(1);
  const group = Effect.fnUntraced(function* (id: Origin["start"]) {
    if (retired.has(id)) return yield* new NoSession();
    const state: Group = starts.get(id) ?? (yield* create());
    starts.set(id, state);
    return state;
  }, gate.withPermit);
  /** Sessions that close by themselves once their time is over, by the job's name. */
  const leaving = new Map<string, { readonly live: Live; readonly closed: Fiber.Fiber<void> }>();
  const leave = Effect.fnUntraced(function* (name: string, live: Live, time: Effect.Effect<void>) {
    const closed = yield* time.pipe(
      Effect.ensuring(Scope.close(live.scope, Exit.void)),
      Effect.forkIn(owner),
    );
    const entry = { live, closed };
    leaving.set(name, entry);
    closed.addObserver(() => {
      if (leaving.get(name) === entry) leaving.delete(name);
    });
    return closed;
  });
  /** The rest of the time in which a cost can come late. */
  const settle = Effect.fnUntraced(function* ({ run }: Live) {
    if (run?.endedAt === undefined) return;
    const passed = (yield* Clock.currentTimeMillis) - run.endedAt;
    yield* Effect.sleep(Duration.subtract(waits.cost, Duration.millis(passed)));
  });
  /**
   * Closes the session of a job that has nothing to do, once a cost can no longer come late. One of a stopped agent closes by itself,
   * and the next open waits for its container.
   */
  const shut = Effect.fnUntraced(function* (name: string) {
    for (const { workers } of starts.values()) {
      const live = workers.get(name);
      if (live) yield* Fiber.await(yield* leave(name, live, settle(live)));
    }
  });
  /** A stopped job is over, but its harness may still answer the cancel or report a cost. */
  const linger = Effect.fnUntraced(function* (live: Live) {
    const { run, session } = live;
    if (run?.writer && session) {
      run.cancel = true;
      yield* agents.cancel(session, run.turn).pipe(Effect.forkIn(owner));
      const over = yield* Fiber.await(run.writer).pipe(Effect.timeoutOption(waits.cancel));
      if (Option.isNone(over)) return;
    }
    if (!live.closed) yield* settle(live);
  });
  const retire = Effect.fnUntraced(
    function* (id: Origin["start"], how: "stop" | "kill") {
      retired.add(id);
      const state = starts.get(id);
      starts.delete(id);
      // This life starts nothing more even if the row is late. The row holds a later life back too, so it is tried until it is saved.
      const save = own.stop(id);
      yield* save.pipe(
        Effect.catchCause((cause) =>
          Effect.andThen(
            host.failure(cause),
            persist(save).pipe(Effect.catchCause(host.failure), Effect.forkIn(owner)),
          ),
        ),
      );
      if (state) {
        yield* Scope.close(state.scope, Exit.void);
        for (const [name, live] of state.workers) {
          if (how === "stop" && leaving.get(name)?.live === live) continue;
          const prompted = live.run?.writer !== undefined || live.run?.endedAt !== undefined;
          const close = Scope.close(live.scope, Exit.void);
          if (how === "kill" || !prompted || live.closed) yield* close;
          else yield* leave(name, live, linger(live));
        }
      }
      yield* wake;
    },
    // Whoever asks may go away meanwhile. By then nobody else knows these sessions, so the rest would run for good.
    Effect.uninterruptible,
    gate.withPermit,
    hidden,
  );
  const guarded = Effect.fnUntraced(function* <E>(
    origin: Requested,
    ask: Effect.Effect<typeof Work.Type, E>,
  ) {
    if (retired.has(origin.start)) return yield* new NoSession();
    const work = yield* ask;
    if (!Schema.is(Work)(work) || !same(work, origin.work)) return yield* new NoSession();
    return work;
  });
  type May = (origin: Requested, action: Action, as?: As) => Required<typeof Work.Type>;
  const verify = (origin: Requested, action: Action, as?: As) =>
    guarded(origin, host.authorize(origin, action, as));
  const taking: May = (origin, action) => verify(origin, action, "taking");
  const look: May = (origin) => guarded(origin, host.look(origin));
  /** The request this delivery was issued for. It does not say who may run it now. */
  const known = Effect.fnUntraced(function* (input: Delivery) {
    const { agent, delivery, reference, _tag } = input;
    const saved = yield* log.issued(reference);
    const caller = yield* host.lookup({ agent, delivery, reference, _tag });
    if (
      caller.start !== saved.start ||
      caller.caller !== saved.caller ||
      !Schema.is(Work)(caller.work) ||
      !same(caller.work, saved.work) ||
      caller.delivery !== delivery ||
      caller.agent !== agent ||
      caller.reference !== reference ||
      caller._tag !== _tag ||
      saved.work.agent !== agent ||
      saved.request._tag !== _tag
    )
      return yield* new NoSession();
    const { started, request } = yield* summons.original(agent);
    if (started.id !== saved.start) return yield* new NoSession();
    return { saved, request };
  });
  const checked = Effect.fnUntraced(function* (b: Binding, as?: Unstarted, may: May = verify) {
    const { saved, request } = yield* known(b);
    yield* may(saved, "accept", as);
    if (
      saved.caller !== b.caller ||
      saved.start !== b.start ||
      !same(saved.work, b.work) ||
      !Equal.equals(saved.request, b.request)
    )
      return yield* new NoSession();
    return request;
  });
  const history = (origin: Requested, scope: Scope.Closeable, as?: Unstarted, using = agents) =>
    makeHistory(
      book,
      checkWork((r) => verify(origin, r.operation, as)),
    ).pipe(Scope.provide(scope), Effect.provideService(Agents, using));
  const state = Effect.fnUntraced(function* (reference: string) {
    const origin = yield* log.issued(reference);
    yield* verify(origin, "state");
    const live = starts.get(origin.start)?.workers.get(key(origin));
    if (!live) {
      // An admitted first request can still be waiting behind another job.
      // A lost worker with an earlier dispatch must never look like a new open.
      for (const { binding } of yield* log.admissions(origin.start)) {
        if (key(binding) !== key(origin)) continue;
        if (
          !(yield* log.dispatched(binding.reference)) &&
          !(yield* log.savedReply(binding.reference))
        )
          return { _tag: "opening" } as const;
        if (
          binding.request._tag !== "config" ||
          (yield* log.savedReply(binding.reference))?.outcome !== "denied"
        )
          break;
      }
      return { _tag: "closed" } as const;
    }
    if (live.closed || (live.session && (yield* agents.closed(live.session))))
      return { _tag: "closed" } as const;
    if (!live.session) return { _tag: "opening" } as const;
    if (!live.turn) return { _tag: "idle" } as const;
    return live.questions.size ? ({ _tag: "asking" } as const) : ({ _tag: "turn" } as const);
  }, hidden);

  // A private copy belongs to one admitted, still pending turn. The receiver
  // rechecks the live handle in its synchronous commit after the book reads.
  const recipient = Effect.fnUntraced(
    function* (reference: string) {
      if (!host.contributors) return;
      const issued = yield* log.issued(reference);
      const b = yield* log.binding(issued.start, reference);
      if (
        b._tag !== "prompt" ||
        b.request._tag !== "prompt" ||
        !b.request.script ||
        !(yield* log.dispatched(reference)) ||
        (yield* log.savedReply(reference))
      )
        return;
      const args = yield* checked(b);
      const { script } = b.request;
      const { start, work, caller, turn, delivery } = b;
      const live = starts.get(start)?.workers.get(key(b));
      const session = yield* log.session(b);
      if (!session || !live) return;
      const { pending } = yield* read(book, session);
      const expected = yield* checkWork(() => verify(b, "turn"))({
        operation: "session",
        id: session,
      });
      if (
        !pending ||
        pending.turn !== turn ||
        pending.caller !== expected.caller ||
        pending.job !== expected.job ||
        pending.text !== b.request.text ||
        !Equal.equals(script.senders, yield* host.contributors(b)) ||
        (yield* agents.closed(session))
      )
        return;
      const active = () =>
        !retired.has(start) && !live.closed && live.session === session && live.receiving === turn;
      if (!active()) return;
      const agent = Sender.cases.agent.make({
        id: work.agent,
        actsFor: args.human,
        name: args.name,
      });
      return {
        active,
        value: {
          ...script,
          agent,
          requester: work.starter,
          project: args.project,
          room: work.room,
          role: work.role,
          job: work.job,
          start,
          reference,
          delivery,
          session,
          turn,
          caller,
        },
      };
    },
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.succeed(undefined),
    ),
    hidden,
  );

  const take = Effect.fnUntraced(function* <A, E>(
    reference: string,
    inbox: (reference: string, session: string, turn: string) => Effect.Effect<A, E>,
  ) {
    const current = yield* recipient(reference);
    if (!current?.active()) return;
    return yield* inbox(reference, current.value.session, current.value.turn);
  }, hidden);

  const ended = Effect.fnUntraced(function* (b: Binding, may: May = verify) {
    const session = yield* log.session(b);
    if (!session || b.request._tag !== "prompt") return yield* new UnknownTurn();
    const saved = yield* read(book, session);
    const { caller, job } = seat(yield* may(b, "turn"));
    const turn = saved.turns.get(b.turn);
    if (
      !turn?.end ||
      turn.claim.text !== b.request.text ||
      turn.claim.job !== job ||
      turn.claim.caller !== caller
    )
      return yield* new UnknownTurn();
    const { reason } = turn.end;
    return { reason, ...turn.last, session };
  });
  /** A saved answer. One from before endings had a reason gets it from the session. */
  const receiptOf = Effect.fnUntraced(function* (reference: string, may?: May) {
    const receipt = yield* log.receipt(reference);
    if (receipt?.outcome !== "ended" || receipt.reason !== undefined) return receipt;
    const { reason } = yield* ended(yield* log.binding(receipt.start, reference), may);
    return { ...receipt, reason };
  });
  /** What `issue` was given for this reference. */
  const origin = Effect.fnUntraced(function* (reference: string) {
    const { start, work, caller } = yield* log.issued(reference);
    return { start, work, caller } satisfies Origin;
  }, hidden);
  /** How a private turn ended, from this computer's own book, whoever has access by now. Nothing while it waits or runs, or
   * while its end is not known. The project cannot say it: it hears nothing of a turn refused before its first attempt. */
  const settled = Effect.fnUntraced(function* (
    reference: string,
  ): Effect.fn.Return<Reports.Fate | undefined, NoSession | AgentsUnavailable | AgentsRefused> {
    const { start, request } = yield* log.issued(reference);
    if (request._tag !== "prompt") return yield* new NoSession();
    const receipt = yield* log.receipt(reference);
    if (receipt?.outcome === "ended" && receipt.reason)
      return { how: "ended", reason: receipt.reason };
    if (receipt && receipt.outcome !== "ended" && receipt.outcome !== "set")
      return { how: receipt.outcome };
    // No step of a stopped start is told how its turn went, so none of its turns gets a reply after the stop.
    if (!receipt && !retired.has(start) && !(yield* own.stopped(start))) return undefined;
    if (!(yield* log.dispatched(reference))) return { how: "refused" };
    const b = yield* log.binding(start, reference);
    const session = yield* log.session(b);
    // An older row can stand alone. Then the turn stopped before its prompt.
    return session ? yield* Reports.fateOf(book, session, b.turn) : { how: "refused" };
  }, hidden);
  const configured = Effect.fnUntraced(function* (b: Binding, may: May = verify) {
    const session = yield* log.session(b);
    if (!session || b.request._tag !== "config") return yield* new UnknownTurn();
    const saved = yield* read(book, session);
    const expected = seat(yield* may(b, "session"));
    const choice = saved.settings.get(b.reference);
    if (
      !choice ||
      saved.caller !== expected.caller ||
      saved.previous !== expected.job ||
      (b.request.model !== undefined && choice.model.typed !== b.request.model) ||
      (b.request.effort !== undefined && choice.effort.typed !== b.request.effort)
    )
      return yield* new UnknownTurn();
  });
  // Validate before admission, then check the same evidence independently in the answer step.
  const validated = Effect.fnUntraced(function* (reference: string, may: May = verify) {
    const receipt = yield* receiptOf(reference, may);
    if (!receipt || receipt.reference !== reference) return yield* new NoSession();
    const b = yield* log.binding(receipt.start, reference);
    // Malformed, stuck and refused carry no answer, a refused change of the settings too. The live step alone may hear them.
    const bare = receipt.outcome !== "ended" && receipt.outcome !== "set";
    if (!bare) yield* checked(b, undefined, may);
    if (
      (receipt.outcome === "set" && b.request._tag !== "config") ||
      b.delivery !== receipt.delivery ||
      b.turn !== receipt.turn ||
      !Equal.equals(b.token, receipt.token) ||
      b.caller !== receipt.caller ||
      !same(b.work, receipt.work)
    )
      return yield* new NoSession();
    if (receipt.outcome === "ended") yield* ended(b, may);
    if (receipt.outcome === "set") yield* configured(b, may);
    if (!bare) yield* may(b, "deliver");
    return receipt;
  });
  const deliver = Effect.fnUntraced(function* (reply: unknown) {
    const value = yield* Schema.decodeUnknownEffect(Reply)(reply, {
      onExcessProperty: "error",
    }).pipe(Effect.mapError(bad));
    const receipt = yield* validated(value.reference);
    if (!Schema.toEquivalence(Reply)(receipt, value)) return yield* new NoSession();
    if (!(yield* host.send(receipt, message(receipt)))) return yield* new UnknownTurn();
  }, hidden);
  /** How a prompt's turn ended and what the agent said last, or nothing while it has not ended.
   * The words need every check that telling the step needs. An end without words needs none, so an
   * asker who lost access still learns that the turn was refused. It is a look: it tells nobody
   * anything. NoSession is final, and AgentsUnavailable means look again. */
  const saidTo = Effect.fnUntraced(
    function* (reference: string, may: May) {
      const { start, request } = yield* log.issued(reference);
      if (request._tag !== "prompt") return yield* new NoSession();
      const receipt = yield* log.receipt(reference);
      // A stopped start says no more words, and a turn it left open never gets its end here. The
      // row says so to a later life too.
      if (!receipt || receipt.outcome === "ended")
        if (retired.has(start) || (yield* own.stopped(start))) return yield* new NoSession();
      if (!receipt) return;
      const { outcome, turn } = yield* validated(reference, may);
      if (outcome === "set") return yield* new NoSession();
      if (outcome !== "ended") return { how: outcome };
      const b = yield* log.binding(start, reference);
      const { reason, text, whole, session } = yield* ended(b, may);
      return { how: outcome, reason, text, whole: whole && (yield* own.whole(session, turn)) };
    },
    Effect.catchTags({
      UnknownTurn: () => new NoSession(),
      SummonRefused: () => new NoSession(),
      // A read asks the book to keep nothing, so there is nothing to refuse.
      AgentsRefused: Effect.die,
    }),
    hidden,
  );
  const said = (reference: string) => saidTo(reference, look);
  /** The answer of a mention's turn, for the agent's own step to have it posted. NoSession when there is none to post. The step
   * already took this answer, so its agent need not be up, as for `consume`. A check that dies is asked again. */
  const reply = Effect.fnUntraced(
    function* (reference: string) {
      const { request } = yield* log.issued(reference);
      if (request._tag !== "prompt" || !request.mention) return yield* new NoSession();
      const end = yield* saidTo(reference, taking);
      if (end?.how !== "ended") return yield* new NoSession();
      const { reason, text, whole } = end;
      return { reason, text, whole } satisfies Answer;
    },
    Effect.catchTag("AgentsRefused", Effect.die),
    hidden,
  );
  const report = (cause: Cause.Cause<unknown>) =>
    Cause.hasInterruptsOnly(cause) ? Effect.interrupt : host.failure(cause);
  /** Try an answer again later. After a project that was away that is soon. After a no it is later each time, since access may
   * never come back. A step that asks for its answer again gets it at once. */
  const postpone = Effect.fnUntraced(function* (
    { owed }: Group,
    reference: string,
    cause: Cause.Cause<unknown>,
  ) {
    const least = Duration.toMillis(recheck);
    const before = away(cause) ? 0 : (owed.get(reference)?.wait ?? 0);
    const wait = Math.min(Math.max(2 * before, least), Duration.toMillis(longest));
    owed.set(reference, { due: (yield* Clock.currentTimeMillis) + wait, wait });
  });
  const send = Effect.fnUntraced(function* (state: Group, receipt: Reply, loud = true) {
    const { reference } = receipt;
    yield* deliver(receipt).pipe(
      Effect.tap(() => Effect.sync(() => state.owed.delete(reference))),
      Effect.catchCause((cause) =>
        Effect.gen(function* () {
          if (Cause.hasInterruptsOnly(cause)) return yield* Effect.interrupt;
          // A step that is gone sends for it again. Anything else can pass: lost access, a failed read, a check that died.
          if (Option.exists(Cause.findErrorOption(cause), (e) => e._tag === "UnknownTurn"))
            state.owed.delete(reference);
          else {
            yield* postpone(state, reference, cause);
            yield* wake;
          }
          if (loud) yield* host.failure(cause);
        }),
      ),
    );
  });

  const failed =
    (live: Live) =>
    <E>(cause: Cause.Cause<E>) => {
      live.closed = true;
      return Scope.close(live.scope, Exit.failCause(cause));
    };
  type Copy = { readonly text: string; readonly name: string; readonly receipt: string };
  type Pickup = (reference: string) => Effect.Effect<Copy | undefined>;
  let pickup: Pickup | undefined;
  const bindPickup = (receive: Pickup) => {
    if (pickup) throw new Error("worker pickup already installed");
    pickup = receive;
  };
  const pending = () =>
    Array.from(starts.values()).flatMap(({ workers }) =>
      Array.from(workers.values()).flatMap((w) => (!w.closed && w.request ? [w.request] : [])),
    );
  // This server belongs to exactly one worker. A tool call never names a
  // file or a recipient. Each prompt supplies its own short-lived reference.
  const tools = Effect.fnUntraced(function* (
    b: Binding,
    { declaration, caller }: ReturnType<typeof host.open>,
    live: Live,
  ) {
    const { start } = b;
    const server = yield* ProgramMcp.server(declaration, {
      ...caller,
      // A stopped job's harness can outlive the job for a moment. Its tools do not. One session runs turns for more than one
      // person, so a call is asked about under the turn that runs now, and after it under that same turn.
      check: (sender, action) =>
        retired.has(start)
          ? Effect.succeed(false)
          : host.open(live.run?.binding ?? b).caller.check(sender, action),
    });
    const transport = (endpoint: ProgramMcp.Server) =>
      host.transport(endpoint).pipe(Scope.provide(live.scope));
    const ordinary = yield* transport(server);
    const receive = pickup;
    if (!receive) return ordinary;
    // The harness opens its transports once. Keep the program's declaration
    // intact, even when the first prompt has no edit or the same tool name.
    const output = Schema.Union([
      Schema.Struct({ available: Schema.Literal(false) }),
      Schema.Struct({
        available: Schema.Literal(true),
        name: Schema.String,
        text: Schema.String,
        receipt: Schema.String,
      }),
    ]);
    const inbox = Program.make(server.name === "kalfa_share" ? "kalfa_pickup" : "kalfa_share", {
      args: {},
      inputs: {},
      events: {},
      outputs: { script: output },
      startup: { actions: [] },
      needs: [],
    });
    const reader = yield* ProgramMcp.server(inbox, {
      sender: live,
      check: (worker, action) =>
        Effect.succeed(worker === live && !retired.has(start) && action._tag === "read"),
      send: () => Effect.fail("not_allowed" as const),
      read: Effect.fnUntraced(function* (
        worker: Live,
      ): Effect.fn.Return<{ script: typeof output.Type }> {
        const copy = worker.request && !worker.closed ? yield* receive(worker.request) : undefined;
        return { script: copy ? { ...copy, available: true } : { available: false } };
      }, hidden),
    });
    const endpoint = yield* transport(reader);
    return [...ordinary, ...endpoint];
  });
  /** Follow one connection in wire order: the prompt, how it was answered, and every total. */
  const watch = (live: Live, session: SessionId, fresh: boolean) => {
    const costs = account(fresh);
    return agents.observe(session, {
      prompted: (turn) => {
        if (live.run?.turn !== turn) return false;
        live.run.spent = costs.begin(turn);
        return live.run.cancel;
      },
      answered: (turn, how) => {
        if (live.run?.turn === turn && how !== "ended") live.run.how = how;
      },
      total: (cost) => {
        const spent = costs.total(cost);
        if (spent) Queue.offerUnsafe(totals, { session, spent });
      },
    });
  };
  const open = Effect.fnUntraced(function* (
    b: Binding,
    live: Live,
    selection: Pick<Open, "model" | "effort">,
    as?: Unstarted,
  ) {
    const args = yield* checked(b, as);
    const options = host.open(b);
    const { folder, permissions } = options;
    const servers = yield* tools(b, options, live);
    const h = yield* history(b, live.scope, as);
    const session = yield* Effect.acquireRelease(
      h.open({
        harness: args.harness,
        folder,
        permissions,
        servers,
        ...(args.model.typed === null ? {} : { model: args.model.typed }),
        ...(args.effort.typed === null ? {} : { effort: args.effort.typed }),
        ...selection,
      }),
      (s) => agents.close(s.id),
      { interruptible: true },
    ).pipe(Scope.provide(live.scope));
    yield* watch(live, session.id, true);
    live.session = session.id;
    return session.id;
  });
  const confirmed = Effect.fnUntraced(function* (b: Binding) {
    if (b.request._tag !== "prompt") return yield* configured(b);
    const session = yield* log.session(b);
    const fate = session && (yield* Reports.fateOf(book, session, b.turn));
    // A turn that is over with no answer blocks nothing. An answer is checked as before.
    if (!fate || fate.how === "ended") yield* ended(b);
  });
  // A dispatch can outlive a failed attachment write, before the session
  // shows a pending turn. A lost receipt is safe only with a saved result.
  const outstanding = Effect.fnUntraced(function* (b: Binding, id: SessionId) {
    const name = key(b);
    for (const { binding } of yield* log.admissions(b.start)) {
      if (binding.reference === b.reference || key(binding) !== name) continue;
      if (yield* log.savedReply(binding.reference)) continue;
      if (!(yield* log.dispatched(binding.reference))) continue;
      if ((yield* log.session(binding)) !== id) return yield* new UnknownTurn();
      yield* checked(binding);
      yield* confirmed(binding);
    }
  });
  const eligible = Effect.fnUntraced(function* <Q>(
    b: Binding,
    id: SessionId,
    runs: Summons<Q>["runs"],
    as?: Unstarted,
  ) {
    const args = yield* checked(b, as);
    yield* verify(b, "reopen", as);
    const saved = yield* read(book, id);
    yield* outstanding(b, id);
    if (!(yield* runs(args, b.start))) return yield* new NoSession();
    const options = host.open(b);
    if (
      retired.has(b.start) ||
      saved.session.harness !== args.harness ||
      saved.session.folder !== options.folder ||
      !Schema.toEquivalence(Permissions)(saved.session.permissions, options.permissions)
    )
      return yield* new NoSession();
    if (saved.pending) return yield* new UnknownTurn();
    return options;
  });
  /** Open the session that `from` used again, for `b`. */
  const restore = Effect.fnUntraced(function* <Q>(
    state: Group,
    b: Binding,
    from: Binding,
    runs: Summons<Q>["runs"],
    as?: Unstarted,
  ) {
    const id = yield* log.session(from);
    if (!id || !(yield* log.dispatched(from.reference))) return yield* new NoSession();
    const name = key(b);
    const old = state.workers.get(name);
    if ((old?.session && old.session !== id) || !(yield* agents.closed(id)))
      return yield* new NoSession();

    const options = yield* eligible(b, id, runs, as);
    yield* confirmed(from);

    // Close the old handle before reusing its id. Its finalizer must never
    // run against the connection we are about to acquire.
    if (old) yield* Scope.close(old.scope, Exit.void);
    const scope = yield* Scope.fork(owner);
    const live: Live = { scope, questions: new Set(), closed: false };
    state.workers.set(name, live);
    return yield* Effect.gen(function* () {
      const servers = yield* tools(b, options, live);
      const h = yield* history(b, scope, as);
      yield* Effect.acquireRelease(
        h.reopen(id, { servers }),
        (session) => agents.close(session.id),
        { interruptible: true },
      ).pipe(Scope.provide(scope));
      yield* eligible(b, id, runs, as);
      if ((yield* agents.closed(id)) || retired.has(b.start)) return yield* new NoSession();
      yield* watch(live, id, (yield* read(book, id)).turns.size === 0);
      live.session = id;
      return live;
    }).pipe(Effect.onError(failed(live)));
  });
  /** The session of the last request before this one that used one, opened again for this one. Each check says "ask again" while
   * the project or the agent is away, as for an opening, so the project's own yes is enough here. */
  const resume = Effect.fnUntraced(function* (state: Group, b: Binding, as: Unstarted) {
    let from = b;
    for (const { binding } of yield* log.admissions(b.start)) {
      if (binding.reference === b.reference) break;
      if (key(binding) === key(b) && (yield* log.session(binding))) from = binding;
    }
    return yield* restore(state, b, from, () => Effect.succeed(true), as);
  });
  // A live turn can hold the gate indefinitely. Refuse a live connection
  // before waiting, then check it again inside the gate against a competitor.
  const reopen = Effect.fnUntraced(function* (origin: Origin, reference: string) {
    // With one place each question opens its session by itself, once it is its turn.
    if (place) return yield* new NoSession();
    const b = yield* log.admitted(origin, reference);
    const state = yield* group(b.start);
    const active = state.workers.get(key(b));
    if (active?.session && !(yield* agents.closed(active.session))) return yield* new NoSession();
    // Both the caller and final retirement can interrupt a held handshake.
    return yield* Effect.acquireUseRelease(
      Effect.forkIn(
        state.gate.withPermit(Effect.asVoid(restore(state, b, b, summons.runs))),
        state.scope,
      ),
      Fiber.join,
      (fiber) => Fiber.interrupt(fiber),
    );
  }, hidden);
  /** Send a claimed prompt and save what comes back. Nothing here can refuse the turn, and it runs
   * outside the job's group, so no lost grant or stop costs the ending or the cost. */
  const prompt = Effect.fnUntraced(function* (
    b: Binding,
    live: Live,
    run: Run,
    id: SessionId,
    text: string,
    rows: Effect.Success<ReturnType<typeof rowsOf>>,
  ) {
    const stop = () => {
      delete live.receiving;
      delete live.request;
    };
    let dropped = false;
    const finish = (body: Parameters<typeof own.end>[1], paid: boolean) =>
      Effect.gen(function* () {
        const now = () => Attempts.paidOf(run.spent ?? { cost: null });
        yield* persist(own.end(id, body, paid ? now : undefined, !dropped));
        run.endedAt = yield* Clock.currentTimeMillis;
      });
    let index = 0;
    /** Save one update. One that no row can hold is left out, and costs the turn nothing else. */
    const keep = (item: Parameters<typeof own.update>[3]) =>
      persist(own.update(id, rows, index, item)).pipe(
        Effect.andThen(Effect.sync(() => index++)),
        Effect.catchCause((cause) => {
          if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
          if (dropped) return Effect.void;
          dropped = true;
          // Say it once, and never with the update in it.
          const error = Option.filter(
            Cause.findErrorOption(cause),
            (e) => e._tag === "AgentsRefused",
          );
          return host.failure(
            Cause.fail(Option.getOrElse(error, () => bad("no row can hold this update"))),
          );
        }),
      );
    let tokens: Tokens | null = null;
    live.receiving = b.turn;
    if (b.request._tag === "prompt" && b.request.script) live.request = b.reference;
    const sent = yield* agents.turn(id, { id: b.turn, text }).pipe(
      Stream.runForEach((item) =>
        Effect.gen(function* () {
          if (item._tag === "ended") {
            stop();
            tokens = item.usage.tokens;
            return yield* finish(item, true);
          }
          // A harness may say the prompt back, and the words of a post stay out of this book.
          if (
            mentions(b) &&
            item._tag === "update" &&
            item.update.sessionUpdate === "user_message_chunk"
          )
            return;
          yield* keep(item);
          if (item._tag === "permission_request") live.questions.add(item.request);
          if (item._tag === "permission_answered") live.questions.delete(item.request);
        }),
      ),
      Effect.ensuring(Effect.sync(stop)),
      Effect.exit,
    );
    live.questions.clear();
    if (Exit.isSuccess(sent)) return tokens;
    const { cause } = sent;
    const unsent = Option.exists(Cause.findErrorOption(cause), (e) => e._tag === "NoSession");
    const how = unsent ? "unsent" : run.how;
    if (how) yield* finish({ _tag: "over", turn: b.turn, how }, !unsent);
    return yield* Effect.failCause(cause);
  });
  // Native span exits retain the full return value. Only the counts cross this
  // boundary. The original failure stays in the private worker.
  const trace = Effect.fnUntraced(function* <E>(
    run: Effect.Effect<Tokens | null, E>,
    link: Parameters<typeof log.admit>[1],
  ) {
    let failed: Cause.Cause<E> | undefined;
    yield* run.pipe(
      hidden,
      Effect.matchCauseEffect({
        onFailure: (cause) =>
          Effect.sync(() => {
            failed = cause;
          }),
        onSuccess: (tokens) =>
          tokens
            ? Effect.annotateCurrentSpan({
                "gen_ai.usage.input_tokens": tokens.input,
                "gen_ai.usage.output_tokens": tokens.output,
                ...(tokens.cached === null
                  ? {}
                  : { "gen_ai.usage.cache_read.input_tokens": tokens.cached }),
              })
            : Effect.void,
      }),
      Effect.withSpan("agents.turn", link ? { parent: Tracer.externalSpan(link) } : {}),
      Effect.withTracerEnabled(link !== null),
    );
    if (failed) return yield* Effect.failCause(failed);
  });
  const names = (session: SessionId, turn: TurnId) => JSON.stringify([session, turn]);
  /** Claim one attempt with a yes, then prompt at once. */
  const begin = (
    b: Binding,
    live: Live,
    attempt: string,
    id: SessionId,
    /** What the book keeps of the prompt, and what the harness gets. They differ for a mention alone. */
    { text, sent }: { readonly text: string; readonly sent: string },
    saved: Effect.Success<ReturnType<typeof read>>,
    link: Parameters<typeof log.admit>[1],
  ) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const { job } = b.work;
        const run: Run = { turn: b.turn, binding: b, attempt, cancel: false };
        // Hashed up front, so nothing waits between the claim and the prompt.
        const rows = yield* rowsOf(b.turn);
        const name = names(id, b.turn);
        const { caller } = saved;
        const before = live.run;
        live.run = run;
        live.turn = b.turn;
        running.add(name);
        const forget = () => {
          running.delete(name);
          delete live.turn;
        };
        const claimed = yield* own
          .claim(b, attempt, id, saved.revision, rows, {
            _tag: "claimed",
            job,
            caller,
            text,
            turn: b.turn,
          })
          .pipe(Effect.onError(() => Effect.sync(forget)));
        if (claimed !== "claimed") {
          forget();
          if (before) live.run = before;
          return claimed;
        }
        run.writer = yield* restore(trace(prompt(b, live, run, id, sent, rows), link)).pipe(
          // A lost turn's connection is no use to the next one.
          Effect.onError(failed(live)),
          Effect.ensuring(Effect.andThen(Effect.sync(forget), wake)),
          Effect.forkIn(owner, { startImmediately: true }),
        );
        const exit = yield* restore(Fiber.await(run.writer));
        if (Exit.isFailure(exit)) yield* report(exit.cause);
        return "claimed" as const;
      }),
    );
  /** Close a worker that could not open, and forget it, so the job's next try opens again as it would after a restart. A stop
   * leaves it closed, and so does a harness that does not speak the protocol at all. */
  const renew = (state: Group, b: Binding, live: Live) =>
    Effect.fnUntraced(function* <E>(cause: Cause.Cause<E>) {
      yield* failed(live)(cause);
      const mute = Option.exists(
        Cause.findErrorOption(cause),
        (e) => Schema.is(HarnessFailed)(e) && e.operation === "initialize",
      );
      if (!mute && !Cause.hasInterruptsOnly(cause)) state.workers.delete(key(b));
    });
  /** Take one prompt that has not started as far as it can go. */
  const attempt = Effect.fnUntraced(function* (
    state: Group,
    b: Binding,
    live: Live,
    selection: Pick<Open, "model" | "effort">,
    link: Parameters<typeof log.admit>[1],
  ): Effect.fn.Return<
    Hold | "refused" | "again",
    NoSession | AgentsUnavailable | AgentsRefused | UnknownTurn | HarnessError
  > {
    if (b.request._tag !== "prompt") return yield* new NoSession();
    if (live.closed) return "refused";
    const id =
      live.session ??
      (yield* open(b, live, selection, "starting").pipe(Effect.onError(renew(state, b, live))));
    if (yield* agents.closed(id)) return "refused";
    yield* verify(b, "start", "starting");
    const saved = yield* read(book, id);
    const expected = yield* checkWork(() => verify(b, "turn", "starting"))({
      operation: "session",
      id,
    });
    if (saved.caller !== expected.caller || saved.previous !== expected.job)
      return yield* new NoSession();
    if (saved.pending) return yield* new UnknownTurn();
    const ready = yield* own.save(b, id, place !== undefined);
    if (ready === "older") return "older";
    if (ready === "closed") return "refused";
    if (ready === "moved") return "again";
    const { reference, turn } = b;
    const { words } = host.project;
    if (mentions(b) && !words) return "refused";
    const ask = { reference, turn, attempt: ready.id };
    const answer = yield* host.project.admit(ask);
    const decision = yield* Schema.decodeUnknownEffect(Decision)(answer).pipe(Effect.mapError(bad));
    if (decision._tag === "no") return "refused";
    if (decision._tag === "wait") {
      yield* host.project.changed(decision.after).pipe(
        Effect.andThen(Effect.suspend(() => sweep(state, b.start, ["wait"]))),
        Effect.catchCause((cause) =>
          Effect.gen(function* () {
            yield* report(cause);
            state.held.set(b.reference, "retry");
            yield* wake;
          }),
        ),
        Effect.forkIn(state.scope),
      );
      return "wait";
    }
    const { text } = b.request;
    const sent = mentions(b) && words ? text + "\n\n" + (yield* words(ask)) : text;
    const claimed = yield* begin(b, live, ready.id, id, { text, sent }, saved, link);
    return claimed === "closed" ? "refused" : "again";
  });
  /** A step hears how a turn went once the project has it. */
  const conclude = Effect.fnUntraced(function* (state: Group, b: Binding, result: Finish) {
    if (b.request._tag === "prompt") {
      yield* reports;
      const view = yield* own.view;
      if (!view.newest) return "older" as const;
      if (!view.knows(b.reference)) return "retry" as const;
    }
    const reason: StopReason | undefined = result.how === "ended" ? result.reason : undefined;
    yield* send(state, yield* log.finish(b, result.how, reason));
    return "done" as const;
  });
  const refuse = Effect.fnUntraced(function* (state: Group, b: Binding) {
    // A newer life may have it already. Then only that one may answer.
    if (!(yield* own.close(b))) return "older" as const;
    return yield* conclude(state, b, { how: "refused" });
  });
  /** Settings are not paid for. A lost change is read back from the session, never sent twice. So it is claimed right before the
   * harness hears of it: while the project is away for a question before that, it waits and is made later. */
  const configure = Effect.fnUntraced(function* (
    state: Group,
    b: Binding,
    live: Live,
    selection: Pick<Open, "model" | "effort">,
  ) {
    if (live.closed) return "refused" as const;
    const check = yield* Effect.exit(verify(b, "set", "setting"));
    if (Exit.isFailure(check)) {
      if (away(check.cause)) return yield* Effect.failCause(check.cause);
      yield* report(check.cause);
      return "denied" as const;
    }
    const id =
      live.session ??
      (yield* open(b, live, selection, "setting").pipe(
        Effect.onError(renew(state, b, live)),
        Effect.catchCause((cause) => {
          const error = Cause.findErrorOption(cause);
          // The request itself failed, which uses the session up. Any other failure costs the job nothing, as after a failed check:
          // lost access, or a harness that never ran.
          const used = Option.exists(
            error,
            (e) =>
              !passing(e) &&
              e._tag !== "NoSession" &&
              !(e._tag === "HarnessFailed" && e.operation === "start"),
          );
          if (away(cause) || used) return Effect.failCause(cause);
          return Effect.as(report(cause), undefined);
        }),
      ));
    if (!id) return "denied" as const;
    if (yield* agents.closed(id)) return "refused" as const;
    if (b.request._tag !== "config") return yield* new NoSession();
    const { _tag, ...to } = b.request;
    let claimed = false;
    // Every check of `set` comes before this call, so one that waits leaves no claim behind.
    const claiming = Agents.of({
      ...agents,
      set: (...asked) =>
        Effect.gen(function* () {
          claimed = true;
          if (!(yield* log.claim(b))) return yield* new UnknownTurn();
          yield* log.attach(b, id);
        }).pipe(Effect.orDie, Effect.andThen(agents.set(...asked))),
    });
    const h = yield* history(b, live.scope, "setting", claiming);
    return yield* h.set(id, to, b.reference).pipe(
      Effect.as("set" as const),
      // A no before the harness heard of it leaves the job as it was, also when this very change opened the session.
      Effect.catchTag("NoSession", (error) =>
        claimed ? Effect.fail(error) : Effect.as(report(Cause.fail(error)), "denied" as const),
      ),
    );
  });
  /** What a claimed prompt came to. Nothing is known without a saved ending or proof. */
  const outcome = Effect.fnUntraced(function* (b: Binding, attempt: string | undefined) {
    const session = yield* log.session(b);
    // An older row can stand alone. Then the turn stopped before its prompt.
    if (!session) return { how: "refused" } satisfies Finish;
    const fate = yield* Reports.fateOf(book, session, b.turn);
    // The report loop looks for proof for every turn the project knows of.
    if (fate || attempt || !host.exited || !(yield* host.exited(session))) return fate;
    yield* persist(own.end(session, { _tag: "over", turn: b.turn, how: "interrupted" }, "saved"));
    return yield* Reports.fateOf(book, session, b.turn);
  });
  const step = Effect.fnUntraced(function* (
    state: Group,
    b: Binding,
    link: Parameters<typeof log.admit>[1],
    selection: Pick<Open, "model" | "effort">,
    known: boolean,
  ) {
    const { workers } = state;
    const name = key(b);
    const worker = Effect.fnUntraced(function* (as: Unstarted) {
      const old = workers.get(name);
      // A mention goes on in its session by itself. For a job a person chooses, but for what already waited here.
      if (known && (place || mentions(b) || state.left.has(b.reference)))
        if (!old?.session || (yield* agents.closed(old.session)))
          return yield* resume(state, b, as);
      // A session that ended before anything was asked of it holds nothing, so another one takes its place.
      const empty = old?.session && !known && !old.closed && (yield* agents.closed(old.session));
      if (old && !empty) return old;
      if (old) yield* Scope.close(old.scope, Exit.void);
      const live: Live = { scope: yield* Scope.fork(owner), questions: new Set(), closed: known };
      workers.set(name, live);
      return live;
    });
    /** Everything that needs the session. It answers nothing while another job has the one place. */
    const placed = <A, E, R>(who: string, use: Effect.Effect<A, E, R>) =>
      place ? place({ job: name, who, close: shut }, use) : use;
    if (b.request._tag === "config") {
      const claimed = yield* log.dispatched(b.reference);
      const access = yield* Effect.result(checked(b, "setting"));
      if (Result.isFailure(access)) {
        // As for a prompt: lost access is final for a change that was not claimed. The harness never heard of it.
        if (claimed || access.failure._tag !== "NoSession") return yield* access.failure;
        yield* host.failure(Cause.fail(access.failure));
        return yield* conclude(state, b, { how: "denied" });
      }
      if (claimed) {
        yield* configured(b);
        return yield* conclude(state, b, { how: "set" });
      }
      const result = yield* worker("setting").pipe(
        Effect.flatMap((live) => broken(live, configure(state, b, live, selection))),
        (use) => placed(access.success.name, use),
        Effect.result,
      );
      if (Result.isSuccess(result)) {
        const how = result.success;
        return how ? yield* conclude(state, b, { how }) : "retry";
      }
      yield* lost(result.failure);
      return yield* conclude(state, b, { how: "refused" });
    }
    for (;;) {
      const claim = yield* log.dispatched(b.reference);
      if (claim) {
        const fate = yield* outcome(b, claim.attempt);
        if (!fate) return yield* new UnknownTurn();
        return yield* conclude(state, b, fate);
      }
      if (yield* own.closed(b)) return yield* refuse(state, b);
      const access = yield* Effect.result(checked(b, "starting"));
      if (Result.isFailure(access)) {
        // Lost access is final for a turn that never started. Anything else can pass.
        if (access.failure._tag !== "NoSession") return yield* access.failure;
        yield* host.failure(Cause.fail(access.failure));
        return yield* refuse(state, b);
      }
      if (yield* owing(b.start)) return "retry";
      const result = yield* worker("starting").pipe(
        Effect.flatMap((live) => broken(live, attempt(state, b, live, selection, link))),
        (use) => placed(access.success.name, use),
        Effect.result,
      );
      if (Result.isFailure(result)) {
        yield* lost(result.failure);
        return yield* refuse(state, b);
      }
      if (result.success === "refused") return yield* refuse(state, b);
      if (result.success !== "again") return result.success ?? "retry";
    }
  });
  /** The project hears how the last turn went, and what it cost, before it is asked for another. */
  const owing = Effect.fnUntraced(function* (start: Origin["start"]) {
    if (!(yield* own.view).owes(start, unreadable)) return false;
    yield* reports;
    return (yield* own.view).owes(start, unreadable);
  });
  /** Whether a prompt that has to wait its turn can never start: it was canceled, or its access is
   * gone. A failed read says neither. */
  const hopeless = Effect.fnUntraced(function* (b: Binding) {
    if (b.request._tag !== "prompt" || (yield* log.dispatched(b.reference))) return false;
    if (yield* own.closed(b)) return true;
    const access = yield* Effect.result(checked(b, "queued"));
    return Result.isFailure(access) && access.failure._tag === "NoSession";
  });
  type HarnessError = Effect.Error<ReturnType<typeof open>>;
  /** A harness that failed is no use to the next request. */
  const broken = <A, E extends { readonly _tag: string }, Q>(
    live: Live,
    use: Effect.Effect<A, E, Q>,
  ) =>
    Effect.tapError(use, (error) =>
      error._tag === "HarnessFailed" ? failed(live)(Cause.fail(error)) : Effect.void,
    );
  /** Tell a refusal from a failure that says nothing about the request. */
  const lost = Effect.fnUntraced(function* (
    error: HarnessError | Effect.Error<ReturnType<typeof resume>>,
  ) {
    if (passing(error)) return yield* error;
    yield* host.failure(Cause.fail(error));
  });
  /** Whether a request that is over used its session. A prompt refused before it had one leaves the session for the next. */
  const spentOn = Effect.fnUntraced(function* (
    b: Binding,
    how: typeof Reply.Type.outcome | "denied",
  ) {
    if (how === "denied") return false;
    return (
      how !== "refused" || b.request._tag !== "prompt" || (yield* log.session(b)) !== undefined
    );
  });
  // One turn at a time per start, in the order its requests came in. A request that waits, or whose
  // turn is unknown, holds its own job and no other.
  const drain = Effect.fnUntraced(function* (
    state: Group,
    start: Origin["start"],
    asked?: string,
    again?: ReadonlySet<Hold>,
  ) {
    const waiting = !own.begun();
    yield* own.begin;
    // The loop listens for no cost row until this, so it has to look again.
    if (waiting) yield* wake;
    const { held, owed } = state;
    const prior = new Set<string>();
    const blocked = new Set<string>();
    let selection: Pick<Open, "model" | "effort"> = {};
    for (const { binding: b, link } of yield* log.admissions(start)) {
      const name = key(b);
      const { reference } = b;
      const receipt = yield* log.savedReply(reference);
      if (receipt) {
        if (receipt.outcome === "set" && b.request._tag === "config") {
          const { _tag, ...to } = b.request;
          selection = { ...selection, ...to };
        }
        // A denied change is none here: it leaves the job as it was.
        if (yield* spentOn(b, receipt.outcome)) prior.add(name);
        const { due } = owed.get(reference) ?? { due: Infinity };
        if (again?.has("retry") && due <= (yield* Clock.currentTimeMillis)) {
          // One that cannot be read now, or whose check died, holds up no other.
          const saved = yield* Effect.exit(receiptOf(reference));
          if (Exit.isFailure(saved)) yield* postpone(state, reference, saved.cause);
          else if (saved.value) yield* send(state, saved.value, false);
        }
        continue;
      }
      const before = held.get(reference);
      // A call tries everything again but a wait, which has news of its own.
      const skip = again ? before && !again.has(before) : before === "wait";
      const behind = blocked.has(name) || (skip && reference !== asked);
      if (behind) {
        blocked.add(name);
        const over = yield* hopeless(b).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.succeed(false),
          ),
        );
        if (!over) continue;
      }
      const hold = Effect.fnUntraced(function* (why: Hold) {
        blocked.add(name);
        held.set(reference, why);
        if (before !== why) yield* wake;
      });
      const go = behind ? refuse(state, b) : step(state, b, link, selection, prior.has(name));
      yield* go.pipe(
        Effect.flatMap((result) => {
          if (result !== "done") return hold(result);
          held.delete(reference);
          return Effect.void;
        }),
        Effect.catchCause((cause) =>
          Effect.gen(function* () {
            const error = Cause.findErrorOption(cause);
            const why = Option.exists(error, (e) => e._tag === "UnknownTurn") ? "unknown" : "retry";
            yield* hold(why);
            // A quiet try says a failure once.
            if (!again || before !== why) yield* report(cause);
            else if (Cause.hasInterruptsOnly(cause)) return yield* Effect.interrupt;
          }),
        ),
      );
      const done = yield* log.savedReply(reference);
      if (done?.outcome === "set" && b.request._tag === "config") {
        const { _tag, ...to } = b.request;
        selection = { ...selection, ...to };
      }
      if (!done || (yield* spentOn(b, done.outcome))) prior.add(name);
    }
  });
  /** Look again at what was held for these reasons, once however often it is asked. */
  const sweep = (
    state: Group,
    start: Origin["start"],
    why: readonly Hold[],
    asked?: string,
  ): Effect.Effect<void> =>
    Effect.suspend(() => {
      if (state.sweep && asked === undefined) {
        for (const hold of why) state.sweep.add(hold);
        return Effect.void;
      }
      const next = new Set(why);
      if (asked === undefined) state.sweep = next;
      return Effect.suspend(() => {
        if (state.sweep === next) state.sweep = undefined;
        return drain(state, start, asked, next);
      }).pipe(
        state.gate.withPermit,
        Effect.catchCause(report),
        Effect.forkIn(state.scope),
        Effect.asVoid,
      );
    });

  const { pass: reports, unreadable } = yield* Reports.make(book, own, {
    record: host.project.record,
    exited: host.exited,
    running: (session, turn) => running.has(names(session, turn)),
    failure: host.failure,
  });
  /** One loop for the whole life, outside every job. */
  const loop = Effect.gen(function* () {
    let seen = first;
    // A restarted worker takes over at its first request, or at the first tick.
    let tick = false;
    let open = true;
    let failing = false;
    for (;;) {
      const asked = Queue.take(nudge);
      const rows = book.wait(Attempts.costs, seen).pipe(Effect.catch(() => Effect.never));
      // Until a worker begins, no row is its to report, and its first pass reads them all. Waiting on
      // them would end at every look, and start the clock over each time.
      const news = (own.begun() ? Effect.raceFirst(asked, rows) : asked).pipe(Effect.as(false));
      // After a failed pass only the clock wakes this. The news it missed is still there.
      if (failing) tick = yield* Effect.as(Effect.sleep(recheck), true);
      else
        tick = yield* open ? Effect.raceFirst(news, Effect.as(Effect.sleep(recheck), true)) : news;
      if (!tick && !own.begun()) continue;
      const pass = yield* own.begin.pipe(Effect.andThen(reports), Effect.exit);
      if (Exit.isFailure(pass) && Cause.hasInterruptsOnly(pass.cause)) return;
      open = true;
      if (Exit.isFailure(pass) && !failing) yield* host.failure(pass.cause);
      failing = Exit.isFailure(pass);
      if (Exit.isSuccess(pass)) {
        ({ seen } = pass.value);
        open = !pass.value.settled;
        // Only the newest life starts and reports turns.
        if (!pass.value.newest) return;
      }
      for (const [start, state] of starts) {
        const why = Array.from(state.held.values()).filter(
          (h) => h === "unknown" || (tick && h === "retry"),
        );
        // A waiting turn is not asked for again here, but it is refused once its access is gone.
        if (tick && (state.owed.size || state.held.size)) why.push("retry");
        if (why.length) yield* sweep(state, start, why);
        open ||= state.held.size > 0 || state.owed.size > 0;
      }
    }
  });
  const costs = Effect.gen(function* () {
    const { session, spent } = yield* Queue.take(totals);
    const now = () => Attempts.paidOf(spent);
    yield* persist(own.spend(session, spent.turn, now)).pipe(Effect.catchCause(report));
  }).pipe(Effect.forever);
  const first = yield* own.look.pipe(
    Effect.catchCause((cause) => Effect.as(report(cause), Revision.make(0))),
  );
  yield* loop.pipe(hidden, Effect.catchCause(report), Effect.forkIn(owner));
  yield* costs.pipe(hidden, Effect.forkIn(owner));
  /** Program sends a step's request again after a restart. If access is gone by then, a turn that
   * already has a place keeps it, and every check runs once more before anything is told. */
  const remember = Effect.fnUntraced(
    function* ({ reference, delivery }: TurnOperation) {
      const { start } = yield* log.issued(reference);
      const b = yield* log.binding(start, reference);
      if (b.delivery !== delivery) return;
      const state = yield* group(start);
      if (yield* log.receipt(reference)) state.owed.set(reference, soon);
      else if (!state.held.has(reference)) state.held.set(reference, "retry");
      yield* wake;
    },
    Effect.catch(() => Effect.void),
  );
  const run = Effect.fnUntraced(function* (
    input: TurnOperation,
    link: Parameters<typeof log.admit>[1],
  ) {
    const { agent, delivery, reference } = input;
    // Only the project can answer these two. `withMentions` does, before they get here.
    if (input._tag === "mention" || input._tag === "reply") return false;
    if (input._tag === "consume") {
      const receipt = yield* validated(reference, taking);
      return (
        agent === receipt.work.agent &&
        delivery === receipt.delivery &&
        Equal.equals(input.answer, message(receipt).data)
      );
    }
    const { saved } = yield* known(input).pipe(
      Effect.tapErrorTag("NoSession", () => remember(input)),
    );
    // A prompt and a change of the settings ask only who may. They start nothing yet, and their own step checks all the rest.
    const prompt = input._tag === "prompt";
    const queued = prompt || input._tag === "config" ? "queued" : undefined;
    const lost = yield* verify(saved, "accept", queued).pipe(
      Effect.as(false),
      Effect.catch((error) =>
        prompt
          ? Effect.as(report(Cause.fail(error)), true)
          : Effect.andThen(remember(input), Effect.fail(error)),
      ),
    );
    const state = yield* group(saved.start);
    const request = saved.request;
    if (input._tag === "prompt" || input._tag === "config") {
      const b = { ...saved, ...input };
      const retry = yield* state.admission
        .withPermit(
          Effect.gen(function* () {
            yield* log.admit(b, link);
            // Saved before anything can start it, so access that comes back starts nothing.
            if (lost) yield* Effect.andThen(own.begin, own.close(b));
            return yield* receiptOf(reference);
          }),
        )
        .pipe(Effect.tapErrorTag("NoSession", () => remember(input)));
      const action = state.gate.withPermit(
        retry ? send(state, retry) : drain(state, b.start, reference),
      );
      yield* action.pipe(Effect.catchCause(report), Effect.forkIn(state.scope));
      return true;
    }
    yield* log.bindControl(reference, delivery);
    if (request._tag === "cancel") {
      // A claim either sees the saved cancel, or is already in this worker's hands.
      const waiting = (yield* log.admissions(saved.start)).find(
        ({ binding }) => binding.turn === request.turn && key(binding) === key(saved),
      );
      yield* own.cancel(saved, request.turn, waiting?.binding.reference);
      // Read only now: a worker can open and claim the turn while the cancel is saved.
      const { turn, run } = state.workers.get(key(saved)) ?? {};
      const mine = turn === request.turn ? run : undefined;
      if (mine) mine.cancel = true;
      const binding = mine?.binding ?? waiting?.binding;
      // Once the prompt is on the wire, the harness has to be told below.
      if (binding && !mine?.spent) {
        if (!mine) yield* sweep(state, saved.start, ["wait", "retry"], binding.reference);
        const claim = yield* log.dispatched(binding.reference);
        // With no claim by now there never is one. This worker's own claim sends the cancel right
        // behind the prompt. Another worker's turn is out of reach, unless it is over.
        if (!claim || (mine && claim.attempt === mine.attempt)) return true;
        return (yield* outcome(binding, claim.attempt)) !== undefined;
      }
    }
    const live = state.workers.get(key(saved));
    if (!live?.session || live.closed || !("turn" in request) || request.turn !== live.turn)
      return false;
    const h = yield* history(saved, live.scope);
    if (request._tag === "answer") {
      if (!live.questions.has(request.request)) return false;
      yield* h.answer(live.session, request.request, request.reply);
    } else yield* h.cancel(live.session, request.turn);
    return true;
  });
  /**
   * Closes this job's session for good if it has nothing to do, and answers false if it has: a turn that runs, or a prompt
   * without its answer, also one from an earlier life. A stopped agent's prompts never get one, so they do not count. It
   * takes the lock of the admission, and not `state.gate`, which another job's turn can hold. A prompt that is admitted after the
   * look finds its session closed. The time for a late cost passes outside the lock.
   */
  const release = Effect.fnUntraced(function* (origin: Origin) {
    const { start } = origin;
    const name = key(origin);
    const state = starts.get(start);
    const look = Effect.gen(function* () {
      if (!retired.has(start) && !(yield* own.stopped(start)))
        for (const { binding } of yield* log.admissions(start))
          if (binding._tag === "prompt" && key(binding) === name)
            if (!(yield* log.savedReply(binding.reference))) return false;
      const left = leaving.get(name);
      const live = left?.live ?? state?.workers.get(name);
      if (live?.turn) return false;
      if (left || !live) return left?.closed ?? true;
      live.closed = true;
      return yield* leave(name, live, settle(live));
    });
    const found = yield* state ? state.admission.withPermit(look) : look;
    if (typeof found === "boolean") return found;
    yield* Fiber.await(found);
    return true;
  }, hidden);
  /** For each start in the book that was not stopped. One that fails holds up no other, and the private log says why. */
  const each = <E>(use: (start: Origin["start"]) => Effect.Effect<void, E>) =>
    persist(log.starts).pipe(
      Effect.flatMap(
        Effect.forEach(
          (start) =>
            Effect.flatMap(persist(own.stopped(start)), (stopped) =>
              stopped || retired.has(start) ? Effect.void : use(start),
            ).pipe(Effect.catchCause(report)),
          { discard: true },
        ),
      ),
      Effect.catchCause(report),
      hidden,
    );
  /** What a new process does before it takes any request. It goes on at once with every request that has no answer yet, in its job's
   * session, which is opened again for it. A request that came first would begin the worker without that, and what waits behind an
   * earlier turn would be refused for good. It also tells every saved answer again, since no row says which one was heard. Each keeps
   * its id, so its step takes it once. It waits for this book alone, and everything it asks the project goes on beside. */
  const takeUp = each(
    Effect.fnUntraced(function* (start) {
      const state = yield* group(start);
      for (const { binding } of yield* persist(log.admissions(start)))
        if (yield* persist(log.savedReply(binding.reference)))
          state.owed.set(binding.reference, soon);
        else state.left.add(binding.reference);
      yield* sweep(state, start, ["retry"]);
    }),
  );
  /** Stop each start that is over, as `retire` would have if its call had not been lost. Ask at the start and then now and again.
   * One that is only down goes on, and so does one nobody can be asked about: the next time says more. */
  const stopOver = each(
    Effect.fnUntraced(function* (start) {
      const [first] = yield* log.admissions(start);
      if (!first) return;
      const gone = over(first.binding.work.agent, start).pipe(
        Effect.catchTag("AgentsUnavailable", () => Effect.succeed(false)),
      );
      if (yield* gone) yield* retire(start, "stop");
    }),
  );
  const provider = Turns.of({
    contract: operation,
    retire,
    call: Effect.fnUntraced(function* (input) {
      const span = yield* Effect.option(Effect.currentSpan);
      const link = Option.map(span, ({ spanId, traceId, sampled }) => ({
        spanId,
        traceId,
        sampled,
      }));
      return yield* run(input, Option.getOrNull(link)).pipe(
        Effect.catchCause((cause) =>
          Effect.gen(function* () {
            yield* report(cause);
            // Leave a temporary outage unconfirmed. Program reruns this same
            // step before later deliveries, retaining the original use and token.
            const failure = Cause.findErrorOption(cause);
            if (
              Cause.hasDies(cause) ||
              Option.exists(
                failure,
                (error) => error._tag === "AgentsUnavailable" && error.reason._tag !== "BadRow",
              )
            )
              return yield* Effect.die(new UnknownTurn());
            return false;
          }),
        ),
        hidden,
      );
    }),
  });
  return {
    provider,
    state,
    said,
    reply,
    recipient,
    take,
    reopen,
    deliver,
    issue: (origin: Origin, request: PrivateRequest) => log.issue(origin, request),
    /** Issues the prompt of a mention under the mention's own id. The same one again changes nothing. */
    mention: (id: string, origin: Origin, text: string) =>
      Effect.asVoid(log.issue(origin, { _tag: "prompt", text, mention: true }, id)),
    origin,
    outcome: settled,
    bindPickup,
    pending,
    takeUp,
    stopOver,
    release,
  };
});
