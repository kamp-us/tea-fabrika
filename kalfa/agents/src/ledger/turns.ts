import type { Ledger } from "@kalfa/ledger";
import { type Cause, Effect, Exit, Option, Queue, Schema, Scope, Semaphore, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import type { Agents } from "../Agents.ts";
import type { Check } from "../ledger.ts";
import {
  Ended,
  HarnessFailed,
  NoSession,
  type SessionId,
  TurnId,
  TurnIdReused,
  type Update,
} from "../values.ts";
import * as History from "./history.ts";

type Input = { readonly id: TurnId; readonly text: string };
type Failure =
  | History.AgentsRefused
  | History.AgentsUnavailable
  | History.UnknownTurn
  | HarnessFailed
  | NoSession
  | TurnIdReused;
type Reader = Queue.Enqueue<Update | Ended, Failure | Cause.Done>;
interface Job {
  readonly claim: History.Claim;
  readonly readers: Set<Reader>;
  end?: Ended;
}

export const make = Effect.fnUntraced(function* (
  book: Ledger["Service"],
  agents: Agents["Service"],
  check: Check,
) {
  const scope = yield* Scope.Scope;
  const sessions = new Map<SessionId, { gate: Semaphore.Semaphore; jobs: Map<TurnId, Job> }>();

  const run = Effect.fnUntraced(function* (id: SessionId, input: Input, job: Job) {
    const { claim, readers } = job;
    const confirm = Effect.fnUntraced(function* (operation: "turn" | "start", previous?: string) {
      const who = yield* check({ operation, id, input });
      if (who.caller !== claim.caller || who.job !== claim.job) return yield* new NoSession();
      if (previous && previous !== who.job && previous !== who.continueFrom)
        return yield* new NoSession();
    });
    const publish = (item: Update | Ended) => {
      if (Schema.is(Ended)(item)) job.end = item;
      for (const reader of readers) Queue.offerUnsafe(reader, item);
    };
    if (!readers.size) return;
    yield* confirm("turn");
    const saved = yield* History.read(book, id);
    yield* confirm("turn");
    if (saved.caller !== claim.caller) return yield* new NoSession();
    const prior = saved.turns.get(input.id);
    if (prior) {
      if (prior.claim.job !== claim.job) return yield* new NoSession();
      if (prior.claim.text !== input.text) return yield* new TurnIdReused();
      if (!prior.end) return yield* new History.UnknownTurn();
      publish(prior.end);
      return;
    }
    if (saved.pending) {
      if (saved.pending.job !== claim.job) return yield* new NoSession();
      return yield* new History.UnknownTurn();
    }
    const last = saved.session.last;
    const previous = last ? saved.turns.get(last.turn)?.claim.job : undefined;
    yield* confirm("start", previous);
    yield* agents.session(id);
    if (!readers.size) return;
    const parent = yield* History.claim(book, id, saved.revision, claim);
    yield* confirm("start", previous);
    let index = 0;
    yield* agents
      .turn(id, input)
      .pipe(
        Stream.runForEach((item) =>
          History.append(book, id, parent, index++, item).pipe(Effect.map(() => publish(item))),
        ),
      );
  });

  const turn = (id: SessionId, request: { readonly id?: TurnId; readonly text: string }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const input = {
          id: request.id ?? TurnId.make(SecureRandom.uuidV4Unsafe()),
          text: request.text,
        };
        const { caller, job } = yield* check({ operation: "turn", id, input });
        const attach = Effect.fnUntraced(function* (reader: Reader) {
          let session = sessions.get(id);
          if (!session) {
            session = { gate: Semaphore.makeUnsafe(1), jobs: new Map() };
            sessions.set(id, session);
          }
          const { jobs, gate } = session;
          const current = jobs.get(input.id);
          if (current) {
            if (current.claim.caller !== caller || current.claim.job !== job)
              return yield* new NoSession();
            if (current.claim.text !== input.text) return yield* new TurnIdReused();
            // The end may already be committed while the core stream is closing.
            if (current.end) {
              Queue.offerUnsafe(reader, current.end);
              Queue.endUnsafe(reader);
            } else current.readers.add(reader);
            return current;
          }
          const next: Job = {
            claim: { _tag: "claimed", turn: input.id, text: input.text, caller, job },
            readers: new Set([reader]),
          };
          jobs.set(input.id, next);
          // Closing a stream detaches its reader. Only closing the service interrupts
          // the writer, so even a lone prompt that disconnects can recover a late end.
          yield* run(id, input, next).pipe(
            gate.withPermit,
            Effect.onExit((outcome) =>
              Effect.sync(() => {
                jobs.delete(input.id);
                if (!jobs.size) sessions.delete(id);
                for (const reader of next.readers) {
                  if (Exit.isFailure(outcome)) Queue.failCauseUnsafe(reader, outcome.cause);
                  else Queue.endUnsafe(reader);
                }
              }),
            ),
            Effect.withTracerEnabled(false),
            Effect.forkIn(scope, { startImmediately: true }),
          );
          return next;
        });
        return Stream.callback<Update | Ended, Failure>((reader) =>
          Effect.acquireRelease(attach(reader), (current) =>
            Effect.sync(() => current.readers.delete(reader)),
          ),
        ).pipe(
          Stream.tap(() =>
            Effect.gen(function* () {
              const who = yield* check({ operation: "turn", id, input });
              if (who.caller !== caller || who.job !== job) return yield* new NoSession();
            }).pipe(Effect.withTracerEnabled(false)),
          ),
        );
      }).pipe(Effect.withTracerEnabled(false)),
    ).pipe(Stream.withSpan("agents.history.turn"));

  const prompt = Effect.fnUntraced(function* (id: SessionId, input: Parameters<typeof turn>[1]) {
    const last = yield* Stream.runLast(turn(id, input));
    if (Option.isNone(last) || !Schema.is(Ended)(last.value))
      return yield* new HarnessFailed({ operation: "prompt" });
    return last.value;
  });
  return { turn, prompt };
});
