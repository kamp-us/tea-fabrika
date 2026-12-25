import { type Failure, type Ledger, type Refusal, Revision } from "@kalfa/ledger";
import type { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Cause, Effect, Exit, Fiber, Result, Schema, type Scope } from "effect";

type To = typeof ProcessLedger.Addressed.fields.to.Type;
/** Rows come in groups. A look that is woken waits for the rest of its group, so a turn that saves several rows brings one look and not one for each. */
const together = "100 millis";
const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);

/**
 * What one look found. `blocked`: a source cannot be read, or a sender has no access now, so the next round looks again also when no source
 * changed. `id`: there is news, and this is the id of the one message that says so. Every look at the same saved state gives the same id.
 */
export type Look =
  | "nothing"
  | { readonly blocked: string }
  | { readonly id: typeof Program.DeliveryId.Type };

/** What a waiting process waits for, all of it read from saved rows. */
export interface Wait {
  /** The streams whose growth can bring news. Read again on each round. */
  readonly streams: Effect.Effect<readonly string[], Failure | Refusal>;
  /** Only reads. */
  readonly look: Effect.Effect<Look, Failure | Refusal>;
  /** Put the message with this id in the process's inbox, once however often it is asked. `gone`: it can never take one. */
  readonly tell: (id: typeof Program.DeliveryId.Type) => Effect.Effect<"told" | "later" | "gone">;
  /** Look again as soon as one of the streams grows. The look at the recheck stays, for a wake that never comes. */
  readonly wakes?: boolean;
}

/**
 * The watches of one host, in memory, one for each waiting process. A look runs outside the process, so one that finds nothing saves nothing.
 * The first look at a process comes at once, since its host may have slept through the news. The next ones come at the recheck, or sooner for
 * a wait that `wakes`.
 */
export function watcher(ledger: Ledger["Service"]) {
  // A process between two waits keeps its place here until its life ends, so its next wait is not its first.
  const watches = new Map<To["id"], Fiber.Fiber<void> | undefined>();
  const watch = Effect.fnUntraced(function* (
    to: To,
    { streams, look, tell, wakes }: Wait,
    first: boolean,
  ) {
    let seen: string | undefined;
    /** Where each stream ended before the last look. None after a read that failed, so the next try keeps its distance. */
    let ends: ReadonlyMap<string, Revision> | undefined;
    let trouble: string | undefined;
    const say = (reason: string | undefined, cause?: unknown) => {
      const same = reason === trouble;
      trouble = reason;
      if (same || reason === undefined) return Effect.void;
      return Effect.logWarning("A waiting process cannot be told its news yet", cause).pipe(
        Effect.annotateLogs({ process: to.name, id: to.id, reason }),
      );
    };
    const round = Effect.gen(function* () {
      ends = undefined;
      const names = yield* streams;
      // The heads come first, so a row saved during the look brings another one.
      const heads = yield* ledger.transaction((tx) => {
        const { holder, life } = Result.getOrThrow(ProcessLedger.registration(tx, to.name));
        // One whose restarts ran out can get another life. Until then it takes no message, and its news waits.
        if (holder?.id === to.id && ProcessLedger.isHeld(life)) return "held";
        if (holder?.id !== to.id || life.closing || life.stopping || life.fate._tag === "gone")
          return;
        return new Map(names.map((name) => [name, tx.head(name).revision]));
      });
      if (heads === undefined) return "gone";
      if (heads === "held") return "nothing";
      const now = JSON.stringify([...heads]);
      if (now === seen) {
        ends = heads;
        return "nothing";
      }
      const found = yield* look;
      ends = heads;
      seen = found === "nothing" ? now : undefined;
      yield* say(typeof found === "object" && "blocked" in found ? found.blocked : undefined);
      return typeof found === "object" && "id" in found ? yield* tell(found.id) : "nothing";
    }).pipe(
      Effect.catchCause((cause) => {
        const error = Cause.squash(cause);
        const reason = error instanceof Object && "_tag" in error ? String(error._tag) : "defect";
        return Effect.as(say(reason, cause), "later");
      }),
    );
    /** The next row of any stream, those the last look added too. A wait that fails is a wake that never comes. */
    const grown = Effect.gen(function* () {
      const before = ends;
      if (!wakes || !before) return yield* Effect.never;
      const waits = (yield* streams).map((name) =>
        ledger.wait(name, before.get(name) ?? Revision.make(0)),
      );
      yield* Effect.raceAllFirst(waits);
      yield* Effect.sleep(together);
    }).pipe(
      Effect.exit,
      Effect.flatMap((exit) => (Exit.isSuccess(exit) ? Effect.void : Effect.never)),
    );
    const rest = Effect.raceFirst(Effect.sleep(recheck), grown);
    if (!first) yield* rest;
    while ((yield* round) !== "gone") yield* rest;
  });
  return {
    /** Watch for this process, in place of its last watch. With no `wait` it does not wait now. */
    set: Effect.fnUntraced(function* (
      to: To,
      wait?: Wait,
    ): Effect.fn.Return<void, never, Scope.Scope> {
      const first = !watches.has(to.id);
      const last = watches.get(to.id);
      watches.set(to.id, undefined);
      if (last) yield* Fiber.interrupt(last);
      if (first) yield* Effect.addFinalizer(() => Effect.sync(() => watches.delete(to.id)));
      if (wait) watches.set(to.id, yield* Effect.forkScoped(watch(to, wait, first)));
    }),
    /** This process has ended. */
    end: (id: To["id"]) =>
      Effect.suspend(() => {
        const last = watches.get(id);
        watches.delete(id);
        return last ? Fiber.interrupt(last) : Effect.void;
      }),
  };
}
