import { type AgentId, Sender } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import { Program, Tool } from "@kalfa/program";
import * as ProgramMcp from "@kalfa/program/mcp";
import {
  Cause,
  Effect,
  Equal,
  Exit,
  Fiber,
  Option,
  Result,
  Schema,
  Scope,
  Semaphore,
  Stream,
  Tracer,
} from "effect";

import { Agents } from "../Agents.ts";
import { type Check, makeHistory } from "../ledger.ts";
import { type AgentsUnavailable, bad, read, UnknownTurn } from "../ledger/history.ts";
import {
  NoSession,
  type Open,
  Permissions,
  type RequestId,
  type SessionId,
  type Tokens,
  type TurnId,
} from "../values.ts";
import { checkWork, whereis, Work } from "./agent.ts";
import { original } from "./receipts.ts";
import { operation, Prompt, Turns, type TurnOperation } from "./turn.ts";
import { type Binding, key, type Origin, Reply, store } from "./work.ts";

type Action = Parameters<Check>[0]["operation"] | "state" | "accept" | "deliver";
type Delivery = {
  readonly agent: AgentId;
  readonly delivery: Program.DeliveryId;
  readonly reference: string;
  readonly _tag: "prompt" | "config" | "answer" | "cancel";
};
type Required<A> = Effect.Effect<A, NoSession | AgentsUnavailable>;
type Message = { readonly _tag: "ended"; readonly data: typeof Prompt.answer.Type };
interface Host<D extends Program.Declaration, S> {
  readonly contributors?: (origin: Origin) => Required<readonly Sender[]>;
  /** Authenticate the original delivery, including on an empty wake. */
  readonly lookup: (input: Delivery) => Required<Delivery & Origin>;
  /** Recheck current authority for this action. Start also checks spend. */
  readonly authorize: (
    origin: Origin,
    action: Action,
  ) => Effect.Effect<typeof Work.Type, NoSession>;
  readonly open: (origin: Origin) => Pick<Open, "folder" | "permissions"> & {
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
interface Live {
  readonly scope: Scope.Closeable;
  readonly questions: Set<RequestId>;
  session?: SessionId;
  turn?: TurnId;
  receiving?: TurnId;
  request?: string;
  closed: boolean;
}
const same = Schema.toEquivalence(Work);
const message = ({ reference, token, outcome }: Reply): Message => ({
  _tag: "ended",
  data:
    outcome === "refused"
      ? Tool.fail(token, { _tag: "refused", reference })
      : Tool.succeed(token, { reference, outcome }),
});
const hidden = Effect.withTracerEnabled(false);

/** Install one provider per owning host. Its scope outlives a Program step or
 * restart. Only the host can issue a private request or deliver its receipt.
 * Supply a dedicated Agents service and a different book from the shared Ledger. */
export const makeTurns = Effect.fnUntraced(function* <D extends Program.Declaration, S>(
  book: Ledger["Service"],
  host: Host<D, S>,
) {
  const owner = yield* Scope.Scope;
  const shared = yield* Ledger;
  if (shared === book) return yield* new NoSession();
  const agents = yield* Agents;
  const log = store(book);
  const retired = new Set<string>();
  const create = Effect.fnUntraced(function* () {
    const scope = yield* Scope.fork(owner);
    return {
      scope,
      workers: new Map<string, Live>(),
      gate: yield* Semaphore.make(1),
      admission: yield* Semaphore.make(1),
    };
  });
  const starts = new Map<string, Effect.Success<ReturnType<typeof create>>>();
  const gate = yield* Semaphore.make(1);
  const group = Effect.fnUntraced(function* (id: string) {
    if (retired.has(id)) return yield* new NoSession();
    const state = starts.get(id) ?? (yield* create());
    starts.set(id, state);
    return state;
  }, gate.withPermit);
  const retire = Effect.fnUntraced(
    function* (id: string) {
      retired.add(id);
      const state = starts.get(id);
      starts.delete(id);
      if (state) yield* Scope.close(state.scope, Exit.void);
    },
    gate.withPermit,
    hidden,
  );
  const verify = Effect.fnUntraced(function* (origin: Origin, action: Action) {
    if (retired.has(origin.start)) return yield* new NoSession();
    const work = yield* host.authorize(origin, action);
    if (!Schema.is(Work)(work) || !same(work, origin.work)) return yield* new NoSession();
    return work;
  });
  const resolve = Effect.fnUntraced(function* (input: Delivery) {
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
    const { started, request } = yield* original(agent).pipe(Effect.provideService(Ledger, shared));
    if (started.id !== saved.start) return yield* new NoSession();
    yield* verify(saved, "accept");
    return { saved, request };
  });
  const checked = Effect.fnUntraced(function* (b: Binding) {
    const { saved, request } = yield* resolve(b);
    if (
      saved.caller !== b.caller ||
      saved.start !== b.start ||
      !same(saved.work, b.work) ||
      !Equal.equals(saved.request, b.request)
    )
      return yield* new NoSession();
    return request;
  });
  const history = (origin: Origin, scope: Scope.Closeable, client = agents) =>
    makeHistory(
      book,
      checkWork((r) => verify(origin, r.operation)),
    ).pipe(Scope.provide(scope), Effect.provideService(Agents, client));
  const state = Effect.fnUntraced(function* (reference: string) {
    const origin = yield* log.issued(reference);
    yield* verify(origin, "state");
    const live = starts.get(origin.start)?.workers.get(key(origin));
    if (!live) {
      // An admitted first request can still be waiting behind another job.
      // A lost worker with an earlier dispatch must never look like a new open.
      for (const { binding } of yield* log.admissions(origin.start)) {
        if (key(binding) !== key(origin)) continue;
        if (!(yield* log.dispatched(binding.reference))) return { _tag: "opening" } as const;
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

  const ended = Effect.fnUntraced(function* (b: Binding) {
    const session = yield* log.session(b);
    if (!session || b.request._tag !== "prompt") return yield* new UnknownTurn();
    const saved = yield* read(book, session);
    const expected = yield* checkWork(() => verify(b, "turn"))({
      operation: "session",
      id: session,
    });
    const turn = saved.turns.get(b.turn);
    if (
      !turn?.end ||
      turn.claim.text !== b.request.text ||
      turn.claim.job !== expected.job ||
      turn.claim.caller !== expected.caller
    )
      return yield* new UnknownTurn();
    return turn.end;
  });
  const configured = Effect.fnUntraced(function* (b: Binding) {
    const session = yield* log.session(b);
    if (!session || b.request._tag !== "config") return yield* new UnknownTurn();
    const saved = yield* read(book, session);
    const expected = yield* checkWork(() => verify(b, "session"))({
      operation: "session",
      id: session,
    });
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
  const validated = Effect.fnUntraced(function* (reference: string) {
    const receipt = yield* log.receipt(reference);
    if (!receipt || receipt.reference !== reference) return yield* new NoSession();
    const b = yield* log.binding(receipt.start, reference);
    yield* checked(b);
    if (
      (receipt.outcome === "set" && b.request._tag !== "config") ||
      b.delivery !== receipt.delivery ||
      b.turn !== receipt.turn ||
      !Equal.equals(b.token, receipt.token) ||
      b.caller !== receipt.caller ||
      !same(b.work, receipt.work)
    )
      return yield* new NoSession();
    if (receipt.outcome === "ended") yield* ended(b);
    if (receipt.outcome === "set") yield* configured(b);
    yield* verify(b, "deliver");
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
  const report = (cause: Cause.Cause<unknown>) =>
    Cause.hasInterruptsOnly(cause) ? Effect.interrupt : host.failure(cause);
  const send = (receipt: Reply) => deliver(receipt).pipe(Effect.catchCause(report));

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
    { declaration, caller }: ReturnType<typeof host.open>,
    live: Live,
  ) {
    const server = yield* ProgramMcp.server(declaration, caller);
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
      check: (worker, action) => Effect.succeed(worker === live && action._tag === "read"),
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
  const open = Effect.fnUntraced(function* (
    b: Binding,
    live: Live,
    selection: Pick<Open, "model" | "effort">,
  ) {
    const args = yield* checked(b);
    const options = host.open(b);
    const { folder, permissions } = options;
    const servers = yield* tools(options, live);
    const h = yield* history(b, live.scope);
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
    live.session = session.id;
    return session.id;
  });
  const confirmed = Effect.fnUntraced(function* (b: Binding) {
    if (b.request._tag === "prompt") yield* ended(b);
    else yield* configured(b);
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
  const eligible = Effect.fnUntraced(function* (b: Binding, id: SessionId) {
    const args = yield* checked(b);
    yield* verify(b, "reopen");
    const saved = yield* read(book, id);
    yield* outstanding(b, id);
    const current = yield* whereis(args.human, "@" + args.name);
    if (!Option.exists(current, (entry) => entry.id === b.start)) return yield* new NoSession();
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
  const restore = Effect.fnUntraced(function* (
    state: Effect.Success<ReturnType<typeof create>>,
    b: Binding,
  ) {
    const id = yield* log.session(b);
    if (!id || !(yield* log.dispatched(b.reference))) return yield* new NoSession();
    const name = key(b);
    const old = state.workers.get(name);
    if ((old?.session && old.session !== id) || !(yield* agents.closed(id)))
      return yield* new NoSession();

    const options = yield* eligible(b, id);
    yield* confirmed(b);

    // Close the old handle before reusing its id. Its finalizer must never
    // run against the connection we are about to acquire.
    if (old) yield* Scope.close(old.scope, Exit.void);
    const scope = yield* Scope.fork(state.scope);
    const live: Live = { scope, questions: new Set(), closed: false };
    state.workers.set(name, live);
    return yield* Effect.gen(function* () {
      const servers = yield* tools(options, live);
      const h = yield* history(b, scope);
      yield* Effect.acquireRelease(
        h.reopen(id, { servers }),
        (session) => agents.close(session.id),
        { interruptible: true },
      ).pipe(Scope.provide(scope));
      yield* eligible(b, id);
      if ((yield* agents.closed(id)) || retired.has(b.start)) return yield* new NoSession();
      live.session = id;
      return yield* Effect.void;
    }).pipe(Effect.onError(failed(live)));
  });
  // A live turn can hold the gate indefinitely. Refuse a live connection
  // before waiting, then check it again inside the gate against a competitor.
  const reopen = Effect.fnUntraced(function* (origin: Origin, reference: string) {
    const b = yield* log.admitted(origin, reference);
    const state = yield* group(b.start);
    const active = state.workers.get(key(b));
    if (active?.session && !(yield* agents.closed(active.session))) return yield* new NoSession();
    // Both the caller and final retirement can interrupt a held handshake.
    return yield* Effect.acquireUseRelease(
      Effect.forkIn(state.gate.withPermit(restore(state, b)), state.scope),
      Fiber.join,
      (fiber) => Fiber.interrupt(fiber),
    );
  }, hidden);
  const prompt = Effect.fnUntraced(function* (b: Binding, live: Live, id: SessionId, text: string) {
    // History can still be authorizing a reader after recording the end.
    // Withdraw the recipient at the source, before either of those waits.
    const stop = () => {
      delete live.receiving;
      delete live.request;
    };
    const h = yield* history(
      b,
      live.scope,
      Agents.of({
        ...agents,
        turn: (session, input) =>
          agents.turn(session, input).pipe(
            Stream.tap((item) =>
              Effect.sync(() => {
                if (item._tag === "ended") stop();
              }),
            ),
          ),
      }),
    );
    live.turn = b.turn;
    live.receiving = b.turn;
    if (b.request._tag === "prompt" && b.request.script) live.request = b.reference;
    yield* h.turn(id, { id: b.turn, text }).pipe(
      Stream.runForEach((item) =>
        Effect.sync(() => {
          if (item._tag === "permission_request") live.questions.add(item.request);
          if (item._tag === "permission_answered") live.questions.delete(item.request);
        }),
      ),
      Effect.ensuring(Effect.sync(stop)),
    );
    const end = yield* ended(b);
    delete live.turn;
    live.questions.clear();
    return end.usage.tokens;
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
  // The first admission without a receipt owns the head. After a crash a
  // dispatch marker allows recovery from history alone, never a second call.
  const drain = Effect.fnUntraced(function* (origin: Binding) {
    const { scope, workers } = yield* group(origin.start);
    const prior = new Set<string>();
    let selection: Pick<Open, "model" | "effort"> = {};
    for (const { binding: b, link } of yield* log.admissions(origin.start)) {
      const name = key(b);
      const receipt = yield* log.savedReply(b.reference);
      if (receipt) {
        if (receipt.outcome === "denied" && b.request._tag === "config") continue;
        if (receipt.outcome === "set" && b.request._tag === "config") {
          const { _tag, ...to } = b.request;
          selection = { ...selection, ...to };
        }
        prior.add(name);
        continue;
      }
      yield* checked(b);
      if (!(yield* log.claim(b))) {
        if (b.request._tag === "config") {
          yield* configured(b);
          const { _tag, ...to } = b.request;
          selection = { ...selection, ...to };
          yield* send(yield* log.finish(b, "set"));
        } else {
          yield* ended(b);
          yield* send(yield* log.finish(b, "ended"));
        }
        prior.add(name);
        continue;
      }
      let live = workers.get(name);
      if (!live) {
        live = { scope: yield* Scope.fork(scope), questions: new Set(), closed: prior.has(name) };
        workers.set(name, live);
      }
      prior.add(name);
      const attempt = Effect.fnUntraced(function* (worker: Live) {
        if (worker.closed) return "refused" as const;
        if (b.request._tag === "config") {
          const check = yield* Effect.result(verify(b, "set"));
          if (Result.isFailure(check)) {
            yield* host.failure(Cause.fail(check.failure));
            return worker.session ? ("refused" as const) : ("denied" as const);
          }
        }
        const id =
          worker.session ??
          (yield* open(b, worker, selection).pipe(Effect.onError(failed(worker))));
        if (yield* agents.closed(id)) return "refused" as const;
        yield* log.attach(b, id);
        if (b.request._tag === "config") {
          const { _tag, ...to } = b.request;
          const h = yield* history(b, worker.scope);
          yield* h.set(id, to, b.reference);
          selection = { ...selection, ...to };
          return "set" as const;
        }
        if (b.request._tag !== "prompt") return yield* new NoSession();
        yield* verify(b, "start");
        yield* trace(prompt(b, worker, id, b.request.text), link);
        return "ended" as const;
      });
      const response = yield* Effect.result(attempt(live));
      if (Result.isFailure(response)) {
        const error = response.failure;
        if (error._tag === "HarnessFailed") yield* failed(live)(Cause.fail(error));
        if (
          live.turn ||
          error._tag === "AgentsUnavailable" ||
          error._tag === "AgentsRefused" ||
          error._tag === "UnknownTurn"
        )
          return yield* error;
        yield* host.failure(Cause.fail(error));
      }
      yield* send(yield* log.finish(b, Result.isSuccess(response) ? response.success : "refused"));
    }
  });
  const run = Effect.fnUntraced(function* (
    input: TurnOperation,
    link: Parameters<typeof log.admit>[1],
  ) {
    const { agent, delivery, reference } = input;
    if (input._tag === "consume") {
      const receipt = yield* validated(reference);
      return (
        agent === receipt.work.agent &&
        delivery === receipt.delivery &&
        Equal.equals(input.answer, message(receipt).data)
      );
    }
    const { saved } = yield* resolve(input);
    const state = yield* group(saved.start);
    const request = saved.request;
    if (input._tag === "prompt" || input._tag === "config") {
      const b = { ...saved, ...input };
      const retry = yield* state.admission.withPermit(
        Effect.gen(function* () {
          yield* log.admit(b, link);
          return yield* log.receipt(reference);
        }),
      );
      const action = state.gate.withPermit(retry ? send(retry) : drain(b));
      yield* action.pipe(Effect.catchCause(report), Effect.forkIn(state.scope));
      return true;
    }
    yield* log.bindControl(reference, delivery);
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
    recipient,
    take,
    reopen,
    deliver,
    issue: log.issue,
    bindPickup,
    pending,
  };
});
