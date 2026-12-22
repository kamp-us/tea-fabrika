/**
 * One more life for a process that ran out of restarts, decided by one row.
 *
 * The row's key is the process id and the pid that failed, so whoever looks, however often, there is one life for one
 * failure. A room's flow needs nobody: the project gives it a few lives of its own, each on a saved deadline, and then
 * leaves it for a repair of the system.
 */
import { child, EntryId, EntryName, type Ledger, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Cause,
  Clock,
  Duration,
  Effect,
  ErrorReporter,
  Option,
  Result,
  Schedule,
  Schema,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { registration } from "./Pause.ts";
import { rows, strict } from "./TreeLedger.ts";

const restarts = "os/restarts";
const lives = "os/lives";
/** How long to wait before a look that failed is made again. */
const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);

/**
 * The wait before each life the project gives a room's flow while that flow gets nothing done. The first covers a short
 * fault, the others one of a few minutes. Both values are the ones a hosted runner waits by default, for a failed wake
 * and for its longest sleep. Nobody measured them on a real room.
 */
export const recoverAfter = ["10 seconds", "5 minutes", "5 minutes"] as const;

const Row = Schema.Struct({
  id: Process.Id,
  failed: Process.Pid,
  next: Process.Pid,
  /** The version the flow runs, so that a later repair can tell a life of the broken one. */
  version: Schema.optionalKey(Schema.String),
  by: Schema.TaggedUnion({ system: { due: Schema.Natural } }),
});
type Row = typeof Row.Type;
const read = Schema.decodeUnknownSync(Row, strict);
const Loaded = Schema.Struct({
  registration: Schema.Literal("/bin/runner"),
  version: Schema.String,
});
const loaded = Schema.decodeUnknownOption(Loaded);
const Admitted = Schema.decodeUnknownSync(Schema.Struct({ pid: Process.Pid }));

type Start = ProcessLedger.Starting;
const keyOf = ({ id }: Start, failed: typeof Process.Pid.Type) =>
  child(EntryName.make(id), EntryId.make(failed));

/** The pid this exact process is held on, or none when it is not held any more. */
const heldOn = (tx: Transaction, start: Start) => {
  const { life } = registration(tx, { name: start.process, id: start.id });
  return life.holder?.id === start.id && ProcessLedger.isHeld(life) ? life.started?.pid : undefined;
};

/** Where the runner's present build was first loaded. An open of the same build starts nothing anew. */
const openedAt = (tx: Transaction) => {
  let version: string | undefined;
  let at = 0;
  for (const row of Result.getOrThrow(rows(tx, "os/code"))) {
    const build = row.type === "code.loaded" ? Option.getOrUndefined(loaded(row.body)) : undefined;
    if (!build || build.version === version) continue;
    version = build.version;
    at = row.position;
  }
  return at;
};

/** How many lives the project gave this flow since it last got something done, or since the runner's build changed. */
const spent = (tx: Transaction, start: Start, settled: number) => {
  const since = Math.max(settled, openedAt(tx));
  const given = new Set(
    Result.getOrThrow(rows(tx, restarts))
      .map((row) => read(row.body))
      .flatMap(({ id, next }) => (id === start.id ? [next] : [])),
  );
  return Result.getOrThrow(rows(tx, lives)).filter(
    ({ body, position }) => position > since && given.has(Admitted(body).pid),
  ).length;
};

/** Brings a room's flow back by itself, for as long as it is allowed another life. */
export const recovering = (ledger: Ledger["Service"], waits: readonly Duration.Input[]) => {
  const after = waits.map((wait) => Duration.toMillis(Duration.fromInputUnsafe(wait)));
  const attempt = Effect.fnUntraced(function* (
    start: Start,
    revive: Effect.Effect<boolean, unknown>,
  ) {
    const settled = yield* ProcessLedger.settled(ledger, start);
    const now = yield* Clock.currentTimeMillis;
    const next = Process.Pid.make(SecureRandom.uuidV4Unsafe());
    const row = yield* ledger.transaction((tx): Row | undefined => {
      const failed = heldOn(tx, start);
      if (!failed) return;
      const key = keyOf(start, failed);
      const saved = Option.getOrUndefined(tx.get(restarts, key));
      if (saved) return read(saved.body);
      const wait = after[spent(tx, start, settled)];
      if (wait === undefined) return;
      const body = Row.make({
        id: start.id,
        failed,
        next,
        ...(start.version === undefined ? {} : { version: start.version }),
        by: { _tag: "system", due: now + wait },
      });
      Result.getOrThrow(tx.append(restarts, key, { type: "restart", body }));
      return body;
    });
    if (row) {
      const left = row.by.due - (yield* Clock.currentTimeMillis);
      if (left > 0) yield* Effect.sleep(left);
      // A stop saved while the flow waited wins: then it is not held any more, and nothing is given.
      yield* ledger.transaction((tx) => {
        if (heldOn(tx, start) !== row.failed) return;
        const { id, failed, next } = row;
        const approval = { id, request: keyOf(start, failed), next };
        Result.getOrThrow(
          tx.append(
            ProcessLedger.streamOf(start.process),
            child(EntryName.make("owed"), EntryId.make(failed)),
            { type: "owed", body: { _tag: "owed", pid: failed, approval } },
          ),
        );
      });
    }
    // Also with no row: an earlier try can have saved the approval and lost its own answer.
    yield* revive;
  });
  return (start: Start, revive: Effect.Effect<boolean, unknown>): Effect.Effect<void> =>
    ProcessLedger.isShared(start.process)
      ? attempt(start, revive).pipe(
          Effect.mapError((cause) => new Error("a room's flow waits for storage", { cause })),
          Effect.catchDefect((defect) => Effect.fail(defect)),
          Effect.tapError((error) => ErrorReporter.report(Cause.die(error))),
          Effect.retry({ schedule: Schedule.spaced(recheck) }),
          Effect.ignore,
        )
      : Effect.void;
};
