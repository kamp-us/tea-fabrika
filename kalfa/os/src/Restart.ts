/**
 * One more life for a process that ran out of restarts, decided by one row.
 *
 * The row's key is the process id and the pid that failed, so whoever looks, however often, there is one life for one
 * failure. A room's flow needs nobody: the project gives it a few lives of its own, each on a saved deadline, and then
 * leaves it for a repair of the system. A service needs a member, and `RestartOffer.ts` is how one says yes.
 */
import { HumanId } from "@kalfa/identity";
import {
  child,
  type Entry,
  EntryId,
  EntryName,
  type Ledger,
  type Transaction,
} from "@kalfa/ledger";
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

export const restarts = "os/restarts";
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
  by: Schema.TaggedUnion({
    system: { due: Schema.Natural },
    /** The person who said yes, the request that asked them, and the proof as a reader can check it again. */
    member: { human: HumanId, request: EntryId, proof: Schema.Json },
  }),
});
type Row = typeof Row.Type;
type Of<By extends Row["by"]["_tag"]> = Omit<Row, "by"> & {
  readonly by: Extract<Row["by"], { readonly _tag: By }>;
};
const read = Schema.decodeUnknownSync(Row, strict);
const isMember = (row: Row): row is Of<"member"> => row.by._tag === "member";
/** A member's approval, with the time it was saved. */
export const memberRow = (entry: Entry) => {
  const row = read(entry.body);
  return isMember(row) ? { ...row, at: entry.arrivedAt, position: entry.position } : undefined;
};

type Start = ProcessLedger.Starting;
/** The one key of one failure, which is also what a member signs. */
export const keyOf = ({ id }: Pick<Start, "id">, failed: typeof Process.Pid.Type) =>
  child(EntryName.make(id), EntryId.make(failed));
/** Saves which one pid may live next. The failed process goes on under it. */
export const approve = (tx: Transaction, start: Start, { id, failed, next }: Row) => {
  const approval = { id, request: keyOf(start, failed), next };
  Result.getOrThrow(
    tx.append(
      ProcessLedger.streamOf(start.process),
      child(EntryName.make("owed"), EntryId.make(failed)),
      { type: "owed", body: { _tag: "owed", pid: failed, approval } },
    ),
  );
};
export const save = (tx: Transaction, start: Start, row: Row) =>
  Result.getOrThrow(
    tx.append(restarts, keyOf(start, row.failed), { type: "restart", body: Row.make(row) }),
  );

/** The pid this exact process is held on, or none when it is not held any more. */
const heldOn = (tx: Transaction, start: Start) => {
  const { life } = registration(tx, { name: start.process, id: start.id });
  return life.holder?.id === start.id && ProcessLedger.isHeld(life) ? life.started?.pid : undefined;
};

const approved = Schema.decodeUnknownOption(
  Schema.Struct({ approval: Schema.Struct({ id: Process.Id, next: Process.Pid }) }),
);
const stampOf = Schema.decodeUnknownOption(
  Schema.Struct({ build: Schema.Struct({ version: Schema.String }) }),
);
const Loaded = Schema.Struct({
  registration: Schema.Literal("/bin/runner"),
  version: Schema.String,
});
const loaded = Schema.decodeUnknownOption(Loaded);
const Admitted = Schema.decodeUnknownSync(Schema.Struct({ pid: Process.Pid }));

/**
 * How many lives the project gave this flow since it last got something done, or since the runner's build changed. The
 * build that saved an approval is in the row's own stamp, so opening the same build again changes nothing. An approval
 * that one build saved and the next one began is the first life of the next one.
 */
const spent = (tx: Transaction, start: Start, settled: number, build: string | undefined) => {
  const given = Result.getOrThrow(rows(tx, ProcessLedger.streamOf(start.process))).flatMap(
    ({ type, body, position, metadata }) => {
      const approval = Option.getOrUndefined(approved(body))?.approval;
      if (type !== "owed" || position <= settled || approval?.id !== start.id) return [];
      const by = Option.getOrUndefined(stampOf(metadata))?.build.version;
      return [{ next: approval.next, position, by }];
    },
  );
  if (build === undefined || given.every(({ by }) => by === build)) return given.length;
  const opens = Result.getOrThrow(rows(tx, "os/code")).flatMap(({ type, body, position }) =>
    type === "code.loaded" && Option.exists(loaded(body), ({ version }) => version === build)
      ? [position]
      : [],
  );
  const began = new Map(
    Result.getOrThrow(rows(tx, lives)).map(
      ({ body, position }) => [Admitted(body).pid, position] as const,
    ),
  );
  const other = given.findLastIndex(({ next, position, by }) => {
    const life = began.get(next) ?? 0;
    return by !== build && !opens.some((open) => open > position && open < life);
  });
  return given.length - 1 - other;
};

/** Brings a room's flow back by itself, for as long as it is allowed another life, and a service once a member approved. */
export const recovering = (
  ledger: Ledger["Service"],
  waits: readonly Duration.Input[],
  build?: string,
) => {
  const after = waits.map((wait) => Duration.toMillis(Duration.fromInputUnsafe(wait)));
  const attempt = Effect.fnUntraced(function* (
    start: Start,
    revive: Effect.Effect<boolean, unknown>,
  ) {
    const settled = yield* ProcessLedger.settled(ledger, start);
    const now = yield* Clock.currentTimeMillis;
    const next = Process.Pid.make(SecureRandom.uuidV4Unsafe());
    const row = yield* ledger.transaction((tx): Of<"system"> | undefined => {
      const failed = heldOn(tx, start);
      if (!failed) return;
      const saved = Option.getOrUndefined(tx.get(restarts, keyOf(start, failed)));
      if (saved) {
        const row = read(saved.body);
        if (row.by._tag !== "system") throw new Error("a room's flow takes no approval");
        return { ...row, by: row.by };
      }
      const wait = after[spent(tx, start, settled, build)];
      if (wait === undefined) return;
      const { id, version } = start;
      const by = { _tag: "system", due: now + wait } as const;
      const body = { id, failed, next, ...(version === undefined ? {} : { version }), by };
      save(tx, start, body);
      return body;
    });
    if (row) {
      const left = row.by.due - (yield* Clock.currentTimeMillis);
      if (left > 0) yield* Effect.sleep(left);
      // A stop saved while the flow waited wins: then it is not held any more, and nothing is given.
      yield* ledger.transaction((tx) => {
        if (heldOn(tx, start) === row.failed) approve(tx, start, row);
      });
    }
    // Also with no row: an earlier try can have saved the approval and lost its own answer.
    yield* revive;
  });
  /** A service waits on its own facts for a member's approval. The slow look finds one whose wake was lost. */
  const awaiting = Effect.fnUntraced(function* (
    start: Start,
    revive: Effect.Effect<boolean, unknown>,
  ) {
    const stream = ProcessLedger.streamOf(start.process);
    for (;;) {
      const { life, revision } = yield* ledger.transaction((tx) => ({
        life: registration(tx, { name: start.process, id: start.id }).life,
        revision: tx.head(stream).revision,
      }));
      if (life.holder?.id !== start.id || life.stopping !== undefined) return;
      if (life.approval ? yield* revive : !ProcessLedger.isHeld(life)) return;
      yield* ledger.wait(stream, revision).pipe(Effect.timeoutOption(recheck));
    }
  });
  return (start: Start, revive: Effect.Effect<boolean, unknown>): Effect.Effect<void> =>
    (ProcessLedger.isShared(start.process) ? attempt : awaiting)(start, revive).pipe(
      Effect.mapError((cause) => new Error("a held process waits for storage", { cause })),
      Effect.catchDefect((defect) => Effect.fail(defect)),
      Effect.tapError((error) => ErrorReporter.report(Cause.die(error))),
      Effect.retry({ schedule: Schedule.spaced(recheck) }),
      Effect.ignore,
    );
};
