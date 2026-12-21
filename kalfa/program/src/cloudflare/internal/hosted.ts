/**
 * What a runner object keeps of its own: one row per hosted process in the object's sync KV storage, under `hosted/<process name>`, and the one
 * platform alarm. The journal on the Ledger stays the truth; a row holds what a wake needs to find the journal again, and two hints.
 */
import { StorageFailed } from "@kalfa/ledger";
import { Effect, Option, Redacted, Schema } from "effect";

import {
  Starting as Registration,
  Decision,
  Exited,
  RegisteredExit,
  TakenOverFact,
} from "../../internal/facts.ts";
import { Name, Pid, NotStarted } from "../../internal/schemas.ts";
import { OutputEntry } from "../../internal/view.ts";

/** An inbox revision a row counts from: 0 before the first entry. */
const Cursor = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** What every row holds: the process, its program's name, its args' JSON form, its pid, its journal key and this place's open of it. */
const Common = {
  registration: Schema.optionalKey(Registration),
  process: Name,
  program: Schema.String,
  /** The args in their JSON form, by the program's own schema; none for a program with none. */
  args: Schema.optionalKey(Schema.Json),
  /** Minted once, at the start: the same in every wake. */
  pid: Pid,
  /** The journal key, `<process name>#<start id>`. */
  journal: Schema.String,
  /** This place's open id on that journal: every wake opens it again and appends nothing. */
  open: Schema.String,
};

/**
 * One hosted process. `starting`: the start is under way, its init may have run, and no `started` fact is known to be kept. `live`: its
 * `started` fact is kept; `floor` is the last inbox revision placed before it, so older mail is not this start's; `cursor` and `earliest` are
 * hints from the last wake (the inbox revision it reached, and its earliest timer in epoch millis). A wake cut inside a step writes no hint, so
 * the next wake finds that step's entry past the cursor. The cursor is put after each step's end is on the output stream, so every end of a
 * step up to it is there.
 */
export const Row = Schema.Union([
  Schema.TaggedStruct("starting", {
    ...Common,
    previous: Schema.optionalKey(
      Schema.Struct({ pid: Pid, cursor: Cursor, decision: Schema.optionalKey(Decision) }),
    ),
  }),
  // BadRow stopped the start. Only its exit remains. Check for our started fact first if the append may not have landed.
  Schema.TaggedStruct("ending", { ...Common, check: Schema.Boolean }),
  // Output kept. Retry only the normal exit, even if there is no more mail.
  Schema.TaggedStruct("finished", {
    ...Common,
    failed: Schema.optionalKey(NotStarted),
    end: Schema.optionalKey(Schema.Union([Exited, TakenOverFact])),
  }),
  Schema.TaggedStruct("live", {
    ...Common,
    crash: Schema.optionalKey(RegisteredExit),
    waiting: Schema.optionalKey(Schema.Boolean),
    recover: Schema.optionalKey(Schema.Literal(true)),
    // A replay can confirm a timer or local answer that has no inbox entry to catch up.
    pending: Schema.optionalKey(OutputEntry),
    floor: Cursor,
    cursor: Cursor,
    earliest: Schema.NullOr(Schema.Finite),
  }),
]);

export type Row = typeof Row.Type;

export type Starting = Extract<Row, { readonly _tag: "starting" }>;

export type Ending = Extract<Row, { readonly _tag: "ending" }>;

export type Finished = Extract<Row, { readonly _tag: "finished" }>;

export type Live = Extract<Row, { readonly _tag: "live" }>;

/** The object's sync KV storage, as the platform's `ctx.storage.kv` gives it. */
export interface Kv {
  readonly get: (key: string) => unknown;
  readonly put: (key: string, value: unknown) => void;
  readonly delete: (key: string) => boolean;
  readonly list: (options: { readonly prefix: string }) => Iterable<[string, unknown]>;
}

/** The object's one platform alarm: set it to a point in epoch millis, read it, or clear it. */
export interface Alarm {
  readonly set: (at: number) => Effect.Effect<void>;
  readonly get: Effect.Effect<Option.Option<number>>;
  readonly clear: Effect.Effect<void>;
}

const PREFIX = "hosted/";

const keyOf = (name: Name): string => `${PREFIX}${name}`;

const codec = Schema.toCodecJson(Row);

const encodeRow = Schema.encodeSync(codec);

const decodeRow = Schema.decodeUnknownOption(codec, { onExcessProperty: "error" });

/** A stored value as a row, or a defect that names its key: bad bytes are never read as no row. */
const read = (key: string, value: unknown): Effect.Effect<Row> =>
  Option.match(decodeRow(value), {
    onNone: () =>
      Effect.die(new Error(`the runner's row ${key} does not read as a hosted process`)),
    onSome: (row) =>
      key === keyOf(row.process)
        ? Effect.succeed(row)
        : Effect.die(new Error("wrong hosted row key")),
  });

/** The rows of the KV storage `kv`, by name. */
export const rowsOn = (kv: Kv) => ({
  /** Every row, in name order. */
  all: Effect.try({
    try: () => [...kv.list({ prefix: PREFIX })],
    catch: (cause) => new StorageFailed({ cause: Redacted.make(cause) }),
  }).pipe(
    Effect.orDie,
    Effect.flatMap((entries) => Effect.forEach(entries, ([key, value]) => read(key, value))),
  ),
  /** The row of one name, or none. */
  of: (name: Name): Effect.Effect<Option.Option<Row>> =>
    Effect.suspend(() => {
      const key = keyOf(name);
      const value = kv.get(key);

      return value === undefined ? Effect.succeedNone : Effect.asSome(read(key, value));
    }),
  put: (row: Row): Effect.Effect<void> =>
    Effect.suspend(() => {
      const encoded = encodeRow(row);
      return Effect.try({
        try: () => kv.put(keyOf(row.process), encoded),
        catch: (cause) => new StorageFailed({ cause: Redacted.make(cause) }),
      }).pipe(Effect.orDie);
    }),
  delete: (name: Name): Effect.Effect<void> =>
    Effect.asVoid(Effect.sync(() => kv.delete(keyOf(name)))),
});
