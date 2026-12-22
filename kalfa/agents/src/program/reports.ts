import type { Ledger, Revision } from "@kalfa/ledger";
import { Cause, Effect, Semaphore } from "effect";

import { type AgentsUnavailable, bad, read } from "../ledger/history.ts";
import type { SessionId, StopReason, TurnId } from "../values.ts";
import { paidOf } from "./account.ts";
import type { Attempt, Paid, store } from "./attempts.ts";

interface Ids {
  readonly reference: string;
  readonly turn: TurnId;
  readonly attempt: string;
}
/** All a project learns about one turn. Nothing a person or a harness wrote is in here. */
export type Report =
  | (Ids & { readonly _tag: "ended"; readonly reason: StopReason })
  | (Ids & { readonly _tag: "malformed" | "stuck" | "refused" | "unknown" })
  /** The highest count replaces the others. Its cost is always the most that is known, and null
   * says nothing is. `seen` holds session totals that could not be used. They are no turn costs, so
   * never add them up. After another currency nobody can say what the turn cost in the end. */
  | (Ids & Paid & { readonly _tag: "cost"; readonly count: number });

export type Fate =
  | { readonly how: "ended"; readonly reason: StopReason }
  | { readonly how: "malformed" | "stuck" | "refused" };

const over = { malformed: "malformed", interrupted: "stuck", unsent: "refused" } as const;
/** How a claimed turn went, from its session's rows alone. */
export const fateOf = Effect.fnUntraced(function* (
  book: Ledger["Service"],
  session: SessionId,
  turn: TurnId,
) {
  const saved = (yield* read(book, session)).turns.get(turn);
  // The claim and the dispatch were two writes once. No claim proves nothing was sent.
  if (!saved) return { how: "refused" } satisfies Fate;
  if (saved.end) return { how: "ended", reason: saved.end.reason } satisfies Fate;
  if (saved.over) return { how: over[saved.over] } satisfies Fate;
  return undefined;
});

/** Tell the project what it has not confirmed yet. This reads only the Mac's own rows, so no lost
 * grant, stop or restart can hold a report back. */
export const make = Effect.fnUntraced(function* (
  book: Ledger["Service"],
  log: ReturnType<typeof store>,
  host: {
    readonly record: (report: Report) => Effect.Effect<void, AgentsUnavailable>;
    readonly exited?: ((session: SessionId) => Effect.Effect<boolean>) | undefined;
    readonly running: (session: SessionId, turn: TurnId) => boolean;
    readonly failure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>;
  },
) {
  const turns = yield* Semaphore.make(1);
  const failing = new Set<string>();
  const unread = new Set<string>();
  /** Attempts whose session has a row nobody can read. Nobody can say how those turns went. */
  const unreadable = new Set<string>();
  const look = (a: Attempt) =>
    fateOf(book, a.session, a.turn).pipe(
      Effect.tapErrorTag("AgentsUnavailable", ({ reason }) =>
        Effect.sync(() => {
          if (reason._tag === "BadRow") unreadable.add(a.id);
        }),
      ),
    );
  type View = Effect.Success<typeof log.view>;
  const one = Effect.fnUntraced(function* (
    view: View,
    a: Attempt & { readonly state: "claimed" | "refused" | "open" },
  ) {
    const ids = { reference: a.reference, turn: a.turn, attempt: a.id };
    if (a.state === "open") return true;
    if (!view.told(a.id, "end")) {
      let fate: Fate | undefined = { how: "refused" };
      if (a.state === "claimed") {
        // Asked before the rows are read. The other way round, a turn that ends in between is in
        // neither, and looks lost.
        const running = host.running(a.session, a.turn);
        fate = yield* look(a);
        if (!fate) {
          if (running) return true;
          if (!view.told(a.id, "unknown")) {
            yield* host.record({ _tag: "unknown", ...ids });
            yield* log.tell(a.id, "unknown");
          }
          if (!host.exited || !(yield* host.exited(a.session))) return false;
          yield* log.end(a.session, { _tag: "over", turn: a.turn, how: "interrupted" }, "saved");
          // An ending saved in the meantime wins.
          fate = yield* look(a);
          if (!fate) return false;
        }
      }
      yield* host.record(
        fate.how === "ended"
          ? { _tag: "ended", ...ids, reason: fate.reason }
          : { _tag: fate.how, ...ids },
      );
      yield* log.tell(a.id, "end");
    }
    const cost = view.cost(a);
    if (cost && !view.told(a.id, "cost", cost.count)) {
      yield* host.record({ _tag: "cost", ...ids, ...paidOf(cost), count: cost.count });
      yield* log.tell(a.id, "cost", cost.count);
    }
    return true;
  });
  const pass = turns.withPermit(
    Effect.gen(function* () {
      let settled = true;
      const view = yield* log.view;
      for (const row of view.unread) {
        if (unread.has(row)) continue;
        unread.add(row);
        yield* host.failure(Cause.fail(bad("unreadable row " + row)));
      }
      // The newest life reports for all of them.
      if (view.newest)
        for (const attempt of view.attempts.values())
          settled =
            (yield* one(view, attempt).pipe(
              Effect.tap(() => Effect.sync(() => failing.delete(attempt.id))),
              Effect.catchCauseIf(
                (cause) => !Cause.hasInterruptsOnly(cause),
                (cause) => {
                  // Say it once. The same failure comes back at every try.
                  const first = !failing.has(attempt.id);
                  failing.add(attempt.id);
                  return Effect.as(first ? host.failure(cause) : Effect.void, false);
                },
              ),
            )) && settled;
      const seen: Revision = view.seen;
      return { settled, seen, newest: view.newest };
    }),
  );
  return { pass, unreadable };
});
