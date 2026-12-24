import type { Ledger } from "@kalfa/ledger";
import { Effect, Redacted, Result } from "effect";

import { Agents } from "./Agents.ts";
import * as History from "./ledger/history.ts";
import * as Turns from "./ledger/turns.ts";
import {
  HarnessFailed,
  NoSession,
  type Open,
  type RequestId,
  type Selection,
  type SessionId,
  type TurnId,
} from "./values.ts";

export { AgentsRefused, AgentsUnavailable, UnknownTurn } from "./ledger/history.ts";

/** What a reopening gives again: the harness keeps neither. */
type Again = Pick<Open, "servers" | "systemPrompt">;
type Request =
  | { readonly operation: "open"; readonly input: Open }
  | { readonly operation: "reopen"; readonly id: SessionId; readonly input: Again }
  | { readonly operation: "set"; readonly id: SessionId; readonly input: Selection }
  | { readonly operation: "session" | "close"; readonly id: SessionId }
  | {
      readonly operation: "turn" | "start";
      readonly id: SessionId;
      readonly input: { readonly id: TurnId; readonly text: string };
    }
  | {
      readonly operation: "answer";
      readonly id: SessionId;
      readonly request: RequestId;
      readonly reply: "allow" | "reject";
    }
  | { readonly operation: "cancel"; readonly id: SessionId; readonly turn: TurnId };

/** Derive both identities from the authenticated request. Check current permission
 * for this exact action and input. A redelivery must never authorize start.
 * Only an explicitly authorized continuation may name a different prior job. */
export type Check = (
  request: Request,
) => Effect.Effect<
  { readonly caller: string; readonly job: string; readonly continueFrom?: string },
  NoSession
>;

const snapshot = (servers: Open["servers"]) =>
  Effect.try({
    try: () => structuredClone(servers),
    catch: () => new HarnessFailed({ operation: "start" }),
  });

// Native spans hold their success value. Only the caller may see it.
const protect =
  <Args extends unknown[], A, E>(name: string, call: (...args: Args) => Effect.Effect<A, E>) =>
  (...args: Args) =>
    call(...args).pipe(
      Effect.withTracerEnabled(false),
      Effect.map((value) => Redacted.make(value)),
      Effect.withSpan("agents.history." + name),
      Effect.map(Redacted.value),
    );

/** Build once per owning host with its private stamped Ledger and dedicated
 * Agents service. Admissions must give reasons safe to show the caller. */
export const makeHistory = Effect.fnUntraced(function* (book: Ledger["Service"], check: Check) {
  const agents = yield* Agents;
  const { turn, prompt } = yield* Turns.make(book, agents, check);
  const authorized = Effect.fnUntraced(function* (
    request: Exclude<Request, { operation: "open" }>,
  ) {
    const { caller, job } = yield* check(request);
    const saved = yield* History.read(book, request.id);
    const again = yield* check(request);
    if (saved.caller !== caller || again.caller !== caller || again.job !== job)
      return yield* new NoSession();
    if (saved.pending && saved.pending.job !== job) return yield* new NoSession();
    const continued = saved.previous !== job ? saved.previous : undefined;
    if (continued && again.continueFrom !== continued) return yield* new NoSession();
    // A continuation can use the conversation. Only the original job can read its end.
    const session = continued ? { ...saved.session, last: null } : saved.session;
    return { saved, job, session, continued };
  });
  const open = Effect.fnUntraced(function* (source: Open) {
    const input = {
      ...source,
      permissions: { ...source.permissions },
      servers: yield* snapshot(source.servers),
    };
    const request = { operation: "open", input } as const;
    const { caller, job } = yield* check(request);
    const session = yield* agents.open(input);
    return yield* Effect.gen(function* () {
      yield* History.open(book, session, caller, job);
      const again = yield* check(request);
      if (again.caller !== caller || again.job !== job) return yield* new NoSession();
      return session;
    }).pipe(Effect.onError(() => agents.close(session.id)));
  });
  const session = Effect.fnUntraced(function* (id: SessionId) {
    return (yield* authorized({ operation: "session", id })).session;
  });
  const reopen = Effect.fnUntraced(function* (id: SessionId, input: Again) {
    const request = {
      operation: "reopen",
      id,
      input: { ...input, servers: yield* snapshot(input.servers) },
    } as const;
    const { saved, job, session: seed, continued } = yield* authorized(request);
    if (saved.pending) return yield* new History.UnknownTurn();
    const session = yield* agents.reopen(seed, request.input);
    return yield* Effect.gen(function* () {
      yield* History.reopen(book, saved.revision, seed, session);
      const again = yield* check(request);
      if (
        again.caller !== saved.caller ||
        again.job !== job ||
        (continued && again.continueFrom !== continued)
      )
        return yield* new NoSession();
      return session;
    }).pipe(Effect.onError(() => agents.close(id)));
  });
  const set = Effect.fnUntraced(function* (id: SessionId, to: Selection, reference?: string) {
    const input = { ...to };
    const { saved } = yield* authorized({ operation: "set", id, input });
    if (saved.pending) return yield* new History.UnknownTurn();
    // The harness may have applied the model before it refused the effort.
    const changed = yield* Effect.result(agents.set(id, input));
    const current = yield* agents.session(id);
    // The exact accepted request is evidence even if both words were unchanged.
    const accepted = Result.isSuccess(changed) ? reference : undefined;
    if (
      accepted !== undefined ||
      current.model.typed !== saved.session.model.typed ||
      current.effort.typed !== saved.session.effort.typed ||
      current.model.resolved !== saved.session.model.resolved ||
      current.effort.resolved !== saved.session.effort.resolved
    )
      yield* History.configure(book, saved.revision, current, accepted);
    yield* Effect.fromResult(changed);
    return yield* session(id);
  });
  const answer = Effect.fnUntraced(function* (
    id: SessionId,
    request: RequestId,
    reply: "allow" | "reject",
  ) {
    const { saved, job } = yield* authorized({ operation: "answer", id, request, reply });
    if (saved.pending?.job !== job) return yield* new NoSession();
    return yield* agents.answer(id, request, reply);
  });
  const cancel = Effect.fnUntraced(function* (id: SessionId, turn: TurnId) {
    const { saved, job } = yield* authorized({ operation: "cancel", id, turn });
    if (saved.turns.get(turn)?.claim.job !== job) return yield* new NoSession();
    yield* agents.cancel(id, turn);
  });
  const close = Effect.fnUntraced(function* (id: SessionId) {
    yield* authorized({ operation: "close", id });
    yield* agents.close(id);
  });
  return {
    open: protect("open", open),
    session: protect("session", session),
    reopen: protect("reopen", reopen),
    turn,
    prompt: protect("prompt", prompt),
    set: protect("set", set),
    answer: protect("answer", answer),
    cancel: protect("cancel", cancel),
    close: protect("close", close),
  };
});
