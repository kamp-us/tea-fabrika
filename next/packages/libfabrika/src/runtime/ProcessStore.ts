/**
 * A process's own storage: its saved model, its unfinished turn and its Cmds' dispatch state, kept
 * in the process object's SQLite. It also appends the runtime's own records to the process's
 * stream, and nothing else. Tables come with the first call.
 */
import { Context, Effect, Layer, Option, Result, Schema } from "effect";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { Ledger, LedgerError } from "../ledger/Ledger.ts";
import { lineFor } from "../ledger/Log.ts";
import { INPUT_BYTES } from "../processes/Children.ts";
import { type From } from "../processes/Mailbox.ts";
import { Activity } from "../processes/Process.ts";
import { Quotas, QuotasError, type Accounting } from "../processes/Quotas.ts";
import { Rev } from "../Rev.ts";
import { type Sql } from "../Sql.ts";
import { recovering } from "./RecoveryStore.ts";

/**
 * Schema for what a process saves: its model as the runner keeps it, the turn it was in, and its
 * Cmds. The runner gives `turn` and `cmds` their shapes; the store keeps them as JSON.
 *
 * @category schemas
 */
export const Checkpoint = Schema.Struct({
  saved: Schema.Struct({
    v: Schema.Int,
    build: Schema.String,
    model: Schema.Json,
    after: Rev,
  }),
  turn: Schema.NullOr(Schema.Json),
  cmds: Schema.Array(Schema.Json),
});

/**
 * What a process saves between turns, as `Checkpoint` decodes it.
 *
 * @category models
 */
export type Checkpoint = typeof Checkpoint.Type;

/**
 * Schema for where an accepted letter sits in its inbox, kept so a resend finds its first placing.
 *
 * @category schemas
 */
export const Placed = Schema.Struct({ id: Schema.String, rev: Rev, pos: Rev });

/**
 * Where an accepted letter sits in its inbox, as `Placed` decodes it.
 *
 * @category models
 */
export type Placed = typeof Placed.Type;

/**
 * Schema for the only events the runtime writes to a process's stream: a step it installed, a
 * Cmd's answer it saved there, an upgrade it ran on saved state, and a code change it made or
 * refused. A program never writes any of them.
 *
 * @category schemas
 */
export const RuntimeRecord = Schema.TaggedUnion({
  "code.swapped": { program: Schema.NonEmptyString, hash: Schema.NonEmptyString, was: Schema.NonEmptyString },
  "code.refused": {
    program: Schema.NonEmptyString,
    hash: Schema.NonEmptyString,
    was: Schema.NonEmptyString,
    reason: Schema.Literals(["shape", "newer", "load"]),
  },
  "cmd.answered": { m: Schema.Json, cmd: Schema.NonEmptyString, build: Schema.NonEmptyString },
  stepped: { input: Schema.NonEmptyString, pos: Rev, build: Schema.NonEmptyString },
  "state.upgraded": {
    program: Schema.NonEmptyString,
    from: Schema.Int,
    to: Schema.Int,
    ran: Schema.Array(Schema.String),
    build: Schema.NonEmptyString,
  },
});

/**
 * One event the runtime wrote to a process's stream, as `RuntimeRecord` decodes it.
 *
 * @category models
 */
export type RuntimeRecord = typeof RuntimeRecord.Type;

const TABLES = [
  "CREATE TABLE IF NOT EXISTS process_state (process TEXT PRIMARY KEY, checkpoint TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS process_checkpoint_parts (process TEXT NOT NULL, part INTEGER NOT NULL, checkpoint TEXT NOT NULL, PRIMARY KEY (process, part))",
  "CREATE TABLE IF NOT EXISTS process_letters (process TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL, pos INTEGER NOT NULL, PRIMARY KEY (process, id))",
  "CREATE INDEX IF NOT EXISTS process_letters_id ON process_letters (id, rev)",
  "CREATE TABLE IF NOT EXISTS process_activity (process TEXT PRIMARY KEY, activity TEXT NOT NULL)",
];

const encodeActivity = Schema.encodeSync(Schema.fromJsonString(Activity));

const encodeCheckpoint = Schema.encodeUnknownSync(Schema.fromJsonString(Checkpoint));

const decodeCheckpoint = Schema.decodeUnknownSync(Schema.fromJsonString(Checkpoint));

const decodePlaced = Schema.decodeUnknownSync(Placed);

const decodeRecord = Schema.decodeUnknownResult(RuntimeRecord);

const encodeRecord = Schema.encodeSync(RuntimeRecord);

/**
 * What the store holds for a process before a save, measured in SQLite so no checkpoint text
 * leaves it: no row yet, one whole row, or an empty head with the text split across parts.
 */
const Stored = Schema.TaggedUnion({
  none: {},
  whole: { size: Schema.Int },
  split: { size: Schema.Int, parts: Schema.Int },
});

const decodeSize = Schema.decodeUnknownSync(Schema.Struct({ size: Schema.Int }));

const decodeSplit = Schema.decodeUnknownSync(Schema.Struct({ size: Schema.Int, parts: Schema.Int }));

/** The old checkpoint's UTF-8 size and shape. `octet_length` reads a row's size without its text. */
const measure = (sql: Sql, process: string): typeof Stored.Type => {
  const [head] = sql.exec("SELECT octet_length(checkpoint) AS size FROM process_state WHERE process=?", process);

  if (head === undefined) {
    return Stored.cases.none.make({});
  }

  const { size } = decodeSize(head);

  // An empty head names a checkpoint split across rows; a whole checkpoint is JSON, never empty.
  return size > 0
    ? Stored.cases.whole.make({ size })
    : Stored.cases.split.make(
        decodeSplit(
          sql.exec(
            "SELECT count(*) AS parts, coalesce(sum(octet_length(checkpoint)), 0) AS size FROM process_checkpoint_parts WHERE process=?",
            process,
          )[0],
        ),
      );
};

/**
 * Whether the new parts are the stored text. Equal text has equal size and, at the store's fixed
 * width, the same parts, so content is compared only then, inside SQLite, one part at a time. A
 * build that changed the width would split the same text differently: its first save is charged
 * one write where the text did not change, and the byte difference stays exact.
 */
const unchanged = (
  sql: Sql,
  process: string,
  stored: typeof Stored.Type,
  parts: ReadonlyArray<string>,
  size: number,
): boolean =>
  Stored.match(stored, {
    none: () => false,
    whole: (old) =>
      old.size === size &&
      parts.length === 1 &&
      sql.exec("SELECT 1 AS same FROM process_state WHERE process=? AND checkpoint=?", process, parts[0] ?? "")
        .length === 1,
    split: (old) =>
      old.size === size &&
      old.parts === parts.length &&
      Arr.every(
        parts,
        (text, part) =>
          sql.exec(
            "SELECT 1 AS same FROM process_checkpoint_parts WHERE process=? AND part=? AND checkpoint=?",
            process,
            part,
            text,
          ).length === 1,
      ),
  });

type ProcessStorage = {
  /** The same store for another process id, over the same SQL and ledger. */
  readonly select: (process: string) => Effect.Effect<ProcessStorage>;
  /** The saved activity marker, or undefined when none was written. */
  readonly readActivity: Effect.Effect<typeof Activity.Type | undefined, LedgerError>;
  /** Makes the activity marker durable before the runner starts or finishes a step. */
  readonly activity: (value: typeof Activity.Type) => Effect.Effect<void, LedgerError | QuotasError>;
  /** The saved checkpoint, or null before the first save. */
  readonly load: Effect.Effect<Checkpoint | null, LedgerError>;
  /** Replaces the checkpoint and adds `placed` to the letter index, in one transaction. */
  readonly save: (
    value: {
      readonly saved: unknown;
      readonly turn: unknown;
      readonly cmds: ReadonlyArray<unknown>;
    },
    placed?: ReadonlyArray<Placed>,
  ) => Effect.Effect<void, LedgerError | QuotasError>;
  /** An accepted letter's first placing, or null when this process never accepted it. */
  readonly placed: (id: string) => Effect.Effect<Placed | null, LedgerError>;
  /**
   * A letter's first placing by any life in this store, or null. One object's store holds one
   * registered name, so this is every life of that name: a successor keeps its predecessors'
   * accepted history without copying their rows.
   */
  readonly placedByAny: (id: string) => Effect.Effect<Placed | null, LedgerError>;
  /** Appends one RuntimeRecord to the process's stream. A retry answers its first placing. */
  readonly record: (id: string, event: unknown, from: From) => Effect.Effect<unknown, LedgerError>;
};

/**
 * Service that keeps one process's own state in its object's SQLite: its checkpoint, the index of
 * the letters it accepted, and its activity marker.
 *
 * **Details**
 *
 * A checkpoint and the letters placed with it are saved in one transaction, so a crash keeps both
 * or neither. `record` appends one `RuntimeRecord` to the process's stream, and refuses anything
 * else. Every failure is a `LedgerError`: `bad_row` for a row that does not decode, `refused` for
 * a record the ledger or the schema turns down, `storage` for the rest.
 *
 * @category services
 */
export class ProcessStore extends Context.Service<ProcessStore, ProcessStorage>()(
  "@kampus/libfabrika/runtime/ProcessStore",
) {
  static readonly layer = (
    sql: Sql,
    options: {
      readonly process: string;
      readonly accounting?: Accounting;
      /** The object's storage calls, wrapped in Effect by its platform edge. Node uses SQL. */
      readonly storage?:
        | {
            readonly put: (key: string, value: unknown) => Effect.Effect<void, LedgerError | QuotasError>;
            readonly sync: () => Effect.Effect<void, LedgerError | QuotasError>;
            readonly get?: (key: string) => Effect.Effect<unknown, LedgerError>;
          }
        | undefined;
    },
  ): Layer.Layer<ProcessStore, never, Ledger> =>
    Layer.effect(
      ProcessStore,
      Effect.gen(function* () {
        const ledger = yield* Ledger;
        const quotas = Option.getOrUndefined(yield* Effect.serviceOption(Quotas));
        let ready = false;

        const tables = () => {
          if (!ready) {
            for (const query of TABLES) {
              sql.exec(query);
            }
          }

          ready = true;
        };

        const failed = (error: unknown) =>
          error instanceof LedgerError
            ? error
            : new LedgerError({
                reason: Schema.isSchemaError(error) ? "bad_row" : "storage",
                cause: error,
              });

        // A read changes no row, so it is charged nothing and fails only as the ledger does.
        const read = Effect.fnUntraced(function* <A>(step: () => A) {
          return yield* Effect.try({
            try: () => {
              tables();

              return step();
            },
            catch: failed,
          });
        });

        const stored = Effect.fnUntraced(function* <A>(step: (at: number) => A) {
          return yield* Effect.clockWith((clock) =>
            Effect.try({
              try: () => {
                tables();

                return options.accounting === undefined
                  ? step(clock.currentTimeMillisUnsafe())
                  : options.accounting.protect(() => step(clock.currentTimeMillisUnsafe()));
              },
              catch: (error) => (error instanceof QuotasError ? error : failed(error)),
            }),
          );
        });

        const bytes = (text: string) => new TextEncoder().encode(text).length;
        const get = options.storage?.get;

        const readActivity =
          get === undefined
            ? read(() => {
                const [row] = sql.exec("SELECT activity FROM process_activity WHERE process=?", options.process);

                return row === undefined
                  ? undefined
                  : Schema.decodeUnknownSync(Schema.fromJsonString(Activity))(row.activity);
              })
            : get("activity").pipe(
                Effect.flatMap((raw) =>
                  raw === undefined
                    ? Effect.succeed(undefined)
                    : Schema.decodeUnknownEffect(Activity)(raw).pipe(
                        Effect.mapError((cause) => new LedgerError({ reason: "bad_row", cause })),
                      ),
                ),
              );

        // One marker write: its text against the old one, and the key it is kept under the first time.
        const chargeActivity = (key: string, text: string, old: string | undefined, at: number) =>
          options.accounting?.change(
            "activity",
            1,
            bytes(text) - (old === undefined ? 0 : bytes(old)) + (old === undefined ? bytes(key) : 0),
            at,
            recovering(sql),
          );

        return {
          select: Effect.fn("process.select")(function* (process: string) {
            const selected = ProcessStore.pipe(
              Effect.provide(ProcessStore.layer(sql, { ...options, process })),
              Effect.provideService(Ledger, ledger),
            );

            return yield* quotas === undefined ? selected : selected.pipe(Effect.provideService(Quotas, quotas));
          }),
          readActivity,
          activity: Effect.fn("process.activity")(function* (value: typeof Activity.Type) {
            const text = encodeActivity(value);
            const storage = options.storage;

            // Node keeps the marker as a SQL row, charged in the transaction that writes it.
            if (storage === undefined) {
              return yield* stored((at) =>
                sql.transaction(() => {
                  const [old] = sql.exec("SELECT activity FROM process_activity WHERE process=?", options.process);

                  if (old?.activity === text) {
                    return;
                  }

                  chargeActivity(options.process, text, old === undefined ? undefined : String(old.activity), at);
                  sql.exec(
                    "INSERT INTO process_activity (process,activity) VALUES (?,?) ON CONFLICT(process) DO UPDATE SET activity=excluded.activity",
                    options.process,
                    text,
                  );
                }),
              );
            }

            // The object keeps the marker in its own key-value storage, where the wake rule reads it.
            // With an account, the put is charged first, so a charge that does not fit writes nothing.
            if (options.accounting !== undefined) {
              const old = yield* readActivity;
              const oldText = old === undefined ? undefined : encodeActivity(old);

              if (oldText !== text) {
                yield* stored((at) => sql.transaction(() => chargeActivity("activity", text, oldText, at)));
              }
            }

            yield* storage.put("activity", value);
            yield* storage.sync();
          }),
          load: read(() => {
            const [row] = sql.exec("SELECT checkpoint FROM process_state WHERE process=?", options.process);

            if (row === undefined) {
              return null;
            }

            // An empty head names a checkpoint split across rows in the same transaction.
            const text =
              row.checkpoint === ""
                ? Arr.join(
                    Arr.map(
                      sql.exec(
                        "SELECT checkpoint FROM process_checkpoint_parts WHERE process=? ORDER BY part",
                        options.process,
                      ),
                      (part) => String(part.checkpoint ?? ""),
                    ),
                    "",
                  )
                : row.checkpoint;

            return decodeCheckpoint(text);
          }),
          save: (value, placed = []) =>
            stored((at) => {
              const text = encodeCheckpoint(value);
              // UTF-8 takes at most three bytes per UTF-16 unit. Leave room for the row's keys,
              // and keep surrogate pairs together when a checkpoint crosses a row boundary.
              const width = Math.floor((INPUT_BYTES - new TextEncoder().encode(options.process).length - 8) / 3);
              const parts: Array<string> = [];

              for (let offset = 0; offset < text.length;) {
                let end = Math.min(offset + width, text.length);

                if (end < text.length && /[\uD800-\uDBFF]/.test(Str.slice(end - 1, end)(text))) {
                  end--;
                }

                parts.push(Str.slice(offset, end)(text));
                offset = end;
              }

              sql.transaction(() => {
                const account = options.accounting;
                // Only an account reads the flag: without one, the journal row is not read at all.
                const isRecovery = account !== undefined && recovering(sql);

                // Only an account reads anything, and then sizes, not text: without one, a save only writes.
                if (account !== undefined) {
                  const stored = measure(sql, options.process);
                  const size = bytes(text);
                  const old = Stored.match(stored, {
                    none: () => 0,
                    whole: (row) => row.size,
                    split: (row) => row.size,
                  });
                  // The first save also stores the process's key.
                  const key = Stored.isAnyOf(["none"])(stored) ? bytes(options.process) : 0;
                  account.change(
                    "checkpoint",
                    unchanged(sql, options.process, stored, parts, size) ? 0 : 1,
                    size - old + key,
                    at,
                    isRecovery,
                  );
                }

                sql.exec("DELETE FROM process_checkpoint_parts WHERE process=?", options.process);
                sql.exec(
                  "INSERT INTO process_state (process, checkpoint) VALUES (?, ?) ON CONFLICT (process) DO UPDATE SET checkpoint = excluded.checkpoint",
                  options.process,
                  parts.length > 1 ? "" : text,
                );

                if (parts.length > 1) {
                  for (const [part, checkpoint] of parts.entries()) {
                    sql.exec(
                      "INSERT INTO process_checkpoint_parts (process, part, checkpoint) VALUES (?, ?, ?)",
                      options.process,
                      part,
                      checkpoint,
                    );
                  }
                }

                for (const { id, rev, pos } of placed) {
                  // The lookup feeds only the charge, so it runs only with an account.
                  if (
                    account !== undefined &&
                    sql.exec("SELECT id FROM process_letters WHERE process=? AND id=?", options.process, id).length ===
                      0
                  ) {
                    account.change(
                      "checkpoint",
                      1,
                      bytes(JSON.stringify({ process: options.process, id, rev, pos })),
                      at,
                      isRecovery,
                    );
                  }

                  sql.exec(
                    "INSERT OR IGNORE INTO process_letters (process, id, rev, pos) VALUES (?, ?, ?, ?)",
                    options.process,
                    id,
                    rev,
                    pos,
                  );
                }
              });
            }),
          placed: (id) =>
            read(() => {
              const [row] = sql.exec(
                "SELECT id, rev, pos FROM process_letters WHERE process=? AND id=?",
                options.process,
                id,
              );

              return row === undefined ? null : decodePlaced(row);
            }),
          placedByAny: (id) =>
            read(() => {
              const [row] = sql.exec("SELECT id, rev, pos FROM process_letters WHERE id=? ORDER BY rev LIMIT 1", id);

              return row === undefined ? null : decodePlaced(row);
            }),
          record: Effect.fn("process.record")(function* (id: string, event: unknown, from: From) {
            const decoded = decodeRecord(event);

            if (Result.isFailure(decoded)) {
              return yield* new LedgerError({ reason: "refused" });
            }

            const append = ledger.append(options.process, id, lineFor(from, encodeRecord(decoded.success)));
            const answer = yield* quotas === undefined ? append : quotas.runtime(options.process, append);

            if (answer._tag === "refused") {
              return yield* new LedgerError({ reason: "refused", message: answer.reason });
            }

            return answer;
          }),
        };
      }),
    );
}
