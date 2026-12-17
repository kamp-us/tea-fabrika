// Ticket 2852, fabrika/: a checkpoint save reads the recovery journal only for an account. A recording
// `Sql` lists the statements one save sends, and a stand-in account records each charge, on
// in-memory node:sqlite; `recovering` on the same rows is the oracle for the charge's flag.
// Ticket 2906: a save reads no checkpoint text back. Without an account it sends no SELECT; with one,
// no row it gets back holds checkpoint text, and its charge still equals a byte oracle kept by the test.
// Ticket 2997: a save writes only the checkpoint rows whose text differs. Temp triggers log each row the
// database writes, and a row oracle from the old and new text says which rows those must be.
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Arbitrary, Cause, Context, Effect, Exit, Layer, Order, Result, Schema } from "effect";
import * as Arr from "effect/Array";

import { processId } from "../Id.test-support.ts";
import { Doorbell } from "../ledger/Ledger.ts";
import * as LedgerSql from "../ledger/LedgerSql.ts";
import { nodeSql } from "../ledger/NodeSqlite.ts";
import { INPUT_BYTES } from "../processes/Children.ts";
import type { Accounting } from "../processes/Quotas.ts";
import type { Sql } from "../Sql.ts";
import { Checkpoint, ProcessStore } from "./ProcessStore.ts";
import { recovering } from "./RecoveryStore.ts";

const PID = Effect.runSync(processId);

const NAME = "counter:1";

const small = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));

/** The journal row: none, in a state where the runner does the program's work, in recovery, or text that is not JSON. */
const JournalRow = Schema.Literals([
  "none",
  "idle",
  "checking",
  "stepping",
  "restarting",
  "writing_dead",
  "not_json",
]);

/** Generator (h): one checkpoint save, with or without an account, over a journal row. */
const Save = Schema.Struct({
  account: Schema.Boolean,
  journal: JournalRow,
  count: small(9),
  placed: Schema.Array(small(3)).check(Schema.isMaxLength(3)),
});

const Saves = Arbitrary.array(Arbitrary.schema(Save), { minLength: 1, maxLength: 8 });

/** The store's Sql, recording every statement it is sent in `sent`. */
const recording = (sql: Sql, sent: Array<string>): Sql => ({
  exec: (query, ...params) => {
    sent.push(query);

    return sql.exec(query, ...params);
  },
  transaction: (step) => sql.transaction(step),
  size: () => sql.size(),
});

/** An account that takes every charge and records the recovery flag of each. */
const account = (flags: Array<boolean | undefined>): Accounting => ({
  check: Effect.void,
  recordFault: () => Effect.void,
  change: (_operation, _writes, _bytes, _at, recovery) => {
    flags.push(recovery);
  },
  protect: (step) => step(),
  status: Effect.die("these laws read no account status"),
  resume: Effect.void,
});

/** Writes the journal row as a recovery store saves it, or removes it. */
const writeJournal = (sql: Sql, state: typeof JournalRow.Type) => {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS process_recovery (name TEXT PRIMARY KEY, value TEXT NOT NULL)",
  );
  sql.exec("DELETE FROM process_recovery");

  if (state === "not_json") {
    sql.exec("INSERT INTO process_recovery (name,value) VALUES (?,?)", NAME, "{ not json");
  } else if (state !== "none") {
    sql.exec(
      "INSERT INTO process_recovery (name,value) VALUES (?,?)",
      NAME,
      JSON.stringify({ v: 2, name: NAME, journal: { _tag: state }, receipts: [] }),
    );
  }
};

const memory = Effect.acquireRelease(
  Effect.sync(() => new DatabaseSync(":memory:")),
  (db) => Effect.sync(() => db.close()),
);

const storeOver = Effect.fnUntraced(function* (sql: Sql, accounting: Accounting | undefined) {
  const quiet = Layer.succeed(Doorbell, { ring: () => Effect.void });
  const context = yield* Layer.build(
    ProcessStore.layer(
      sql,
      accounting === undefined ? { process: PID } : { process: PID, accounting },
    ).pipe(Layer.provide(LedgerSql.layer(sql, { reader: PID }).pipe(Layer.provide(quiet)))),
  );

  return Context.get(context, ProcessStore);
});

const options = {
  arbitrary: { seed: 119120, runs: runsFor({ fast: 25, full: 200 }) },
  timeout: 120_000,
};

/** Makes each save on a charged and a free store over the same rows, and checks what it read and answered. */
const checkSaves = Effect.fnUntraced(function* (saves: ReadonlyArray<typeof Save.Type>) {
  const raw = nodeSql(yield* memory);
  const sent: Array<string> = [];
  const flags: Array<boolean | undefined> = [];
  const charged = yield* storeOver(recording(raw, sent), account(flags));
  const free = yield* storeOver(recording(raw, sent), undefined);

  for (const [i, save] of saves.entries()) {
    writeJournal(raw, save.journal);
    // A row that is not JSON makes `recovering` throw: only a save that reads the journal meets it.
    const expected = Result.try(() => recovering(raw));
    sent.length = 0;
    flags.length = 0;

    const exit = yield* Effect.exit(
      (save.account ? charged : free).save(
        {
          saved: { v: 1, build: "test", model: { count: save.count }, after: 0 },
          turn: null,
          cmds: [],
        },
        Arr.map(Arr.dedupe(save.placed), (n) => ({
          id: `letter_${i}_${n}`,
          rev: n + 1,
          pos: n + 1,
        })),
      ),
    );

    if (save.account && Result.isFailure(expected)) {
      expect(
        Exit.isFailure(exit),
        `save ${i + 1} with an account over a journal that is not JSON fails`,
      ).toBe(true);

      if (Exit.isFailure(exit)) {
        expect(Cause.squash(exit.cause)).toMatchObject({ _tag: "LedgerError", reason: "bad_row" });
      }

      continue;
    }

    expect(
      Exit.isSuccess(exit),
      `save ${i + 1} (journal ${save.journal}) answers: ${String(exit)}`,
    ).toBe(true);

    if (save.account) {
      expect(flags.length, `save ${i + 1} was charged`).toBeGreaterThan(0);
      expect(flags, `recovery flags in save ${i + 1} (journal ${save.journal})`).toEqual(
        Arr.map(flags, () => Result.getOrThrow(expected)),
      );
    } else {
      expect(
        Arr.filter(sent, (query) => query.includes("process_recovery")),
        `statements naming the journal in save ${i + 1} (journal ${save.journal})`,
      ).toEqual([]);
    }
  }
});

it.effect.prop(
  "T2852 L8: without an account a checkpoint save reads no recovery journal and succeeds whatever the row holds; with one, every charge's recovery flag is recovering() on the same rows, and a row that is not JSON fails the save",
  { saves: Saves },
  ({ saves }) => checkSaves(saves),
  options,
);

// Review of PR 2864: main failed a save with no account over a journal row that is not JSON; it now
// succeeds, since that save does not read the journal. With an account it still fails.
it.effect("pinned: T2852 L8, a journal row that is not JSON, with and without an account", () =>
  checkSaves([
    { account: false, journal: "not_json", count: 1, placed: [0] },
    { account: true, journal: "not_json", count: 2, placed: [1] },
  ]),
);

/** What one save reached: the class of old and new text the plan names, (a) to (h). */
const Reach = Schema.Literals([
  "first",
  "same_whole",
  "split_resized",
  "same_split",
  "split_last_changed",
  "whole_changed",
  "size_across_shapes",
  "multibyte_boundary",
]);

/**
 * Generator (a) to (i): one step, with or without an account (a step with none, between charged
 * ones, is class (i)), the class it aims at, a small number the class shapes its text with, and
 * how many new letters the save places. Many processes share a first checkpoint, and only then does a
 * read that forgets its process find another process's rows, so with `copy` a `first` step starts its
 * new process with the text the process before it holds, and any other step runs again in a fresh
 * process that starts where the first one started.
 */
const Step = Schema.Struct({
  account: Schema.Boolean,
  reach: Reach,
  pick: small(63),
  letters: small(2),
  copy: Schema.Boolean,
});

const Steps = Arbitrary.array(Arbitrary.schema(Step), { minLength: 1, maxLength: 6 });

/** Ticket 2997 adds class (j): a split of two parts grown to three, or three shrunk to two. */
const Reach2997 = Schema.Literals([...Reach.literals, "three_parts"]);

/** Generator (a) to (j): `Step`, with class (j) among the classes it aims at. */
const Step2997 = Schema.Struct({ ...Step.fields, reach: Reach2997 });

const Steps2997 = Arbitrary.array(Arbitrary.schema(Step2997), { minLength: 1, maxLength: 6 });

const encodeText = Schema.encodeUnknownSync(Schema.fromJsonString(Checkpoint));

const checkpointOf = (pad: string) => ({
  saved: { v: 1, build: "test", model: { pad }, after: 0 },
  turn: null,
  cmds: [],
});

const EMPTY = encodeText(checkpointOf(""));

/** UTF-16 units before the pad and around it, in the store's own encoding. */
const PREFIX = EMPTY.indexOf('"pad":"') + '"pad":"'.length;

const OVERHEAD = EMPTY.length;

const utf8 = (text: string) => new TextEncoder().encode(text).length;

/** The store's split width for a process, in UTF-16 units. */
const widthFor = (process: string) => Math.floor((INPUT_BYTES - utf8(process) - 8) / 3);

/** The store's split rule, read back as the length of each part: a surrogate pair is never split. */
const partsOf = (text: string, width: number): ReadonlyArray<number> => {
  const lengths: Array<number> = [];

  for (let offset = 0; offset < text.length;) {
    let end = Math.min(offset + width, text.length);
    const last = text.charCodeAt(end - 1);

    if (end < text.length && last >= 0xd800 && last <= 0xdbff) {
      end--;
    }

    lengths.push(end - offset);
    offset = end;
  }

  return lengths;
};

const MIX = ["é", "€", "😀", "x"];

/** A whole checkpoint's pad: ASCII first, then every width of UTF-8 character. */
const smallWhole = (pick: number) =>
  "x" +
  Arr.join(
    Arr.makeBy((pick % 12) + 1, (i) => MIX[(i + pick) % 4] ?? "x"),
    "",
  );

/** A split pad with multibyte text up front and an ASCII tail well inside the last part. */
const longSplit = (width: number, pick: number) =>
  "é€😀" + "x".repeat(width + 64 + pick - OVERHEAD - 4);

/** `longSplit`, one part longer: three parts. */
const threeSplit = (width: number, pick: number) =>
  "é€😀" + "x".repeat(2 * width + 64 + pick - OVERHEAD - 4);

const isWhole = (pad: string, width: number) => OVERHEAD + pad.length <= width;

const isLongSplit = (pad: string, width: number) =>
  OVERHEAD + pad.length >= width + 64 && /[xy]{16}$/.test(pad);

const flip = (char: string) => (char === "x" ? "y" : "x");

/** One step's saves: a first one when the old text does not fit the class, then its own. */
type Aim = { readonly prep: string | undefined; readonly target: string };

/** What a step saves to reach its class from the pad saved before it, and the pad the process before it holds. */
const aim = (
  step: typeof Step2997.Type,
  old: string | undefined,
  previous: string | undefined,
  width: number,
): Aim => {
  const pick = step.pick;
  // Keeps the old pad when it fits the class; otherwise a first save writes one that does.
  const over = (
    fits: (pad: string) => boolean,
    make: () => string,
    next: (base: string) => string,
  ): Aim =>
    old !== undefined && fits(old)
      ? { prep: undefined, target: next(old) }
      : { prep: make(), target: next(make()) };
  const whole = (pad: string) => isWhole(pad, width);
  const split = (pad: string) => isLongSplit(pad, width);
  const made = () => smallWhole(pick);
  const long = () => longSplit(width, pick);
  const by = (pick % 7) + 1;

  switch (step.reach) {
    case "first":
      return { prep: undefined, target: step.copy && previous !== undefined ? previous : made() };
    case "same_whole":
      return over(whole, made, (base) => base);
    case "split_resized":
      return over(
        split,
        long,
        (base) => [base + "x".repeat(by), base.slice(0, -by), made()][pick % 3] ?? base,
      );
    case "same_split":
      return over(split, long, (base) => base);
    case "split_last_changed":
      return over(split, long, (base) => base.slice(0, -1) + flip(base.slice(-1)));
    case "whole_changed":
      return over(
        (pad) => whole(pad) && /^[xy]/.test(pad),
        made,
        (base) => flip(base.slice(0, 1)) + base.slice(1),
      );
    case "size_across_shapes": {
      // w + 1 ASCII units split in two; three x for one € keeps the bytes and makes it whole.
      const ascii = "x".repeat(width + 1 - OVERHEAD);
      const euro = "€" + "x".repeat(width + 1 - OVERHEAD - 3);
      const [start, end] = pick % 2 === 0 ? [ascii, euro] : [euro, ascii];

      return { prep: old === start ? undefined : start, target: end };
    }
    case "multibyte_boundary": {
      // A 😀 whose first half sits on the split index (even pick), or just before it (odd pick).
      const before = width - 1 - PREFIX - (pick % 2);
      const multibyte = Arr.join(
        Arr.makeBy(before, (i) => (i % 2 === 0 ? "é" : "€")),
        "",
      );

      return { prep: undefined, target: multibyte + "😀" + "x".repeat(64 + (pick % 16)) };
    }
    case "three_parts": {
      // Two parts grown to three (even pick), or three shrunk to two (odd pick).
      const [start, end] =
        pick % 2 === 0 ? [long(), threeSplit(width, pick)] : [threeSplit(width, pick), long()];
      const count = (pad: string) => partsOf(encodeText(checkpointOf(pad)), width).length;

      return {
        prep: old !== undefined && split(old) && count(old) === count(start) ? undefined : start,
        target: end,
      };
    }
  }
};

/** Whether a target save landed in the class it aimed at, read from its old and new text. */
const reached = (
  step: typeof Step2997.Type,
  old: string | undefined,
  next: string,
  width: number,
): boolean => {
  const oldParts = old === undefined ? [] : partsOf(old, width);
  const nextParts = partsOf(next, width);
  const sameBytes = old !== undefined && utf8(old) === utf8(next);

  switch (step.reach) {
    case "first":
      return old === undefined;
    case "same_whole":
      return old === next && nextParts.length === 1;
    case "split_resized":
      return oldParts.length > 1 && !sameBytes;
    case "same_split":
      return old === next && nextParts.length > 1;
    case "split_last_changed":
      return (
        oldParts.length > 1 &&
        sameBytes &&
        old !== next &&
        Arr.join(Arr.map(oldParts, String), ",") === Arr.join(Arr.map(nextParts, String), ",") &&
        old.slice(0, oldParts[0]) === next.slice(0, nextParts[0])
      );
    case "whole_changed":
      return oldParts.length === 1 && nextParts.length === 1 && sameBytes && old !== next;
    case "size_across_shapes":
      return sameBytes && oldParts.length !== nextParts.length;
    case "multibyte_boundary":
      return nextParts.length > 1 && nextParts[0] === width - 1 + (step.pick % 2);
    case "three_parts":
      return (
        Arr.join(
          Arr.map(Arr.sort([oldParts.length, nextParts.length], Order.Number), String),
          ",",
        ) === "2,3"
      );
  }
};

/** One `change` call, whole. */
type Charge = { readonly operation: string; readonly writes: number; readonly bytes: number };

/** An account that takes every charge and records each call whole. */
const ledgerAccount = (charges: Array<Charge>): Accounting => ({
  check: Effect.void,
  recordFault: () => Effect.void,
  change: (operation, writes, bytes) => {
    charges.push({ operation, writes, bytes });
  },
  protect: (step) => step(),
  status: Effect.die("these laws read no account status"),
  resume: Effect.void,
});

/** One statement the store sent and the rows it got back. */
type Answer = { readonly query: string; readonly rows: ReadonlyArray<Record<string, unknown>> };

/** The store's Sql, recording each statement with the rows it answered. */
const answering = (sql: Sql, answers: Array<Answer>): Sql => ({
  exec: (query, ...params) => {
    const rows = sql.exec(query, ...params);
    answers.push({ query, rows });

    return rows;
  },
  transaction: (step) => sql.transaction(step),
  size: () => sql.size(),
});

/** UTF-8 bytes of text in the rows a statement naming a checkpoint table answered. */
const checkpointTextRead = (answers: ReadonlyArray<Answer>) =>
  Arr.reduce(
    Arr.filter(answers, ({ query }) => /process_state|process_checkpoint_parts/.test(query)),
    0,
    (total, { rows }) =>
      Arr.reduce(rows, total, (sum, row) =>
        Arr.reduce(
          Object.values(row),
          sum,
          (inner, value) => inner + (typeof value === "string" ? utf8(value) : 0),
        ),
      ),
  );

/** The rows a checkpoint text leaves: the head's value, and the parts' texts when it splits. */
const rowsOf = (
  text: string,
  width: number,
): { readonly head: string; readonly parts: ReadonlyArray<string> } => {
  const lengths = partsOf(text, width);

  if (lengths.length <= 1) {
    return { head: text, parts: [] };
  }

  const ends = Arr.scan(lengths, 0, (end, length) => end + length);

  return {
    head: "",
    parts: Arr.map(lengths, (length, i) => text.slice(ends[i] ?? 0, (ends[i] ?? 0) + length)),
  };
};

/** One row the database wrote, as the temp triggers log it. */
const rowKey = (table: string, op: string, process: string, part: number | undefined) =>
  `${table} ${op} ${process} ${part === undefined ? "head" : String(part)}`;

/** The row oracle: the rows one save must write, from the old and new text, sorted. */
const rowsWritten = (
  process: string,
  old: string | undefined,
  next: string,
  width: number,
): ReadonlyArray<string> => {
  const before = old === undefined ? undefined : rowsOf(old, width);
  const after = rowsOf(next, width);
  const head =
    before === undefined
      ? [rowKey("process_state", "insert", process, undefined)]
      : before.head === after.head
        ? []
        : [rowKey("process_state", "update", process, undefined)];
  const kept = Arr.flatMap(after.parts, (text, part) => {
    const was = before?.parts[part];

    return was === undefined
      ? [rowKey("process_checkpoint_parts", "insert", process, part)]
      : was === text
        ? []
        : [rowKey("process_checkpoint_parts", "update", process, part)];
  });
  const dropped = Arr.map(Arr.drop(before?.parts ?? [], after.parts.length), (_, i) =>
    rowKey("process_checkpoint_parts", "delete", process, after.parts.length + i),
  );

  return Arr.sort([...head, ...kept, ...dropped], Order.String);
};

/** Temp triggers that log every row written to the checkpoint tables, in this connection only. */
const LOG = [
  "CREATE TEMP TABLE written (tbl TEXT NOT NULL, op TEXT NOT NULL, process TEXT NOT NULL, part INTEGER)",
  ...Arr.flatMap(["process_state", "process_checkpoint_parts"], (table) => {
    const part = (row: string) => (table === "process_state" ? "NULL" : `${row}.part`);

    return [
      `CREATE TEMP TRIGGER ${table}_insert AFTER INSERT ON ${table} BEGIN INSERT INTO written VALUES ('${table}', 'insert', new.process, ${part("new")}); END`,
      `CREATE TEMP TRIGGER ${table}_update AFTER UPDATE ON ${table} BEGIN INSERT INTO written VALUES ('${table}', 'update', new.process, ${part("new")}); END`,
      `CREATE TEMP TRIGGER ${table}_delete AFTER DELETE ON ${table} BEGIN INSERT INTO written VALUES ('${table}', 'delete', old.process, ${part("old")}); END`,
    ];
  }),
];

/** The rows the log holds, sorted, and an empty log after. */
const takeWritten = (raw: Sql): ReadonlyArray<string> => {
  const rows = Arr.map(raw.exec("SELECT tbl, op, process, part FROM written"), (row) =>
    rowKey(
      String(row.tbl),
      String(row.op),
      String(row.process),
      row.part === null ? undefined : Number(row.part),
    ),
  );
  raw.exec("DELETE FROM written");

  return Arr.sort(rows, Order.String);
};

type Law = "L1" | "L2" | "L3" | "T2997 L1" | "T2997 L2" | "T2997 L3" | "T2996 L2";

const logsRows = (law: Law) => law.startsWith("T2997");

/** Runs each step's saves on a charged and a free store over the same rows, and checks one law on every save. */
const checkSteps = Effect.fnUntraced(function* (
  steps: ReadonlyArray<typeof Step2997.Type>,
  law: Law,
) {
  const raw = nodeSql(yield* memory);
  const answers: Array<Answer> = [];
  const charges: Array<Charge> = [];
  const sql = answering(raw, answers);
  // Every process name has the same length, so the same text splits the same way in each.
  let process = `${PID}_s0`;
  let previous: string | undefined = undefined;
  let charged = yield* (yield* storeOver(sql, ledgerAccount(charges))).select(process);
  let free = yield* (yield* storeOver(sql, undefined)).select(process);
  // The oracle: the pad of the last text any save wrote, charged or not, per process.
  const pads = new Map<string, string>();

  if (logsRows(law)) {
    // The first call makes the tables; the triggers then watch them.
    yield* free.load;

    for (const query of LOG) {
      raw.exec(query);
    }
  }

  const saveOne = Effect.fnUntraced(function* (
    step: typeof Step2997.Type,
    index: number,
    pad: string,
    letters: number,
  ) {
    const old = pads.get(process);
    const oldText = old === undefined ? undefined : encodeText(checkpointOf(old));
    const text = encodeText(checkpointOf(pad));
    const label = `step ${index + 1} (${step.reach}, account ${String(step.account)})`;
    answers.length = 0;
    charges.length = 0;

    yield* (step.account ? charged : free).save(
      checkpointOf(pad),
      Arr.makeBy(letters, (n) => ({ id: `letter_${index}_${n}`, rev: n + 1, pos: n + 1 })),
    );
    pads.set(process, pad);

    if (law === "L1" && !step.account) {
      expect(
        Arr.filter(answers, ({ query }) => /^\s*SELECT\b/i.test(query)).map(({ query }) => query),
        `SELECTs a save with no account sent at ${label}`,
      ).toEqual([]);
    }

    if (law === "L2" && step.account) {
      expect(checkpointTextRead(answers), `checkpoint text bytes read back at ${label}`).toBe(0);
    }

    if (law === "L3") {
      if (step.account) {
        expect(charges[0], `the checkpoint charge at ${label}`).toEqual({
          operation: "checkpoint",
          writes: oldText === text ? 0 : 1,
          bytes:
            utf8(text) -
            (oldText === undefined ? 0 : utf8(oldText)) +
            (oldText === undefined ? utf8(process) : 0),
        });
      }

      expect(yield* charged.load, `load after ${label}`).toEqual(checkpointOf(pad));
    }

    if (law === "T2996 L2") {
      // Every process saved so far, the one just saved among them, and one never saved.
      for (const name of [...pads.keys(), `${PID}_never`]) {
        const store = yield* free.select(name);
        answers.length = 0;
        const exists = yield* store.exists;
        const strings = Arr.flatMap(answers, ({ rows }) =>
          Arr.filter(Arr.flatMap(rows, Object.values), (value) => typeof value === "string"),
        );
        expect(strings, `strings exists read for ${name} after ${label}`).toEqual([]);
        expect(exists, `exists for ${name} after ${label}`).toBe((yield* store.load) !== null);
      }
    }

    if (logsRows(law)) {
      const written = takeWritten(raw);
      const width = widthFor(process);

      if (law === "T2997 L1" && oldText === text) {
        expect(written, `rows written by a save of the same text at ${label}`).toEqual([]);
      }

      if (law === "T2997 L2") {
        expect(written, `rows written at ${label}`).toEqual(
          rowsWritten(process, oldText, text, width),
        );

        const [head] = raw.exec("SELECT checkpoint FROM process_state WHERE process=?", process);
        const parts = raw.exec(
          "SELECT checkpoint FROM process_checkpoint_parts WHERE process=? ORDER BY part",
          process,
        );
        expect(
          { head: head?.checkpoint, parts: Arr.map(parts, (row) => row.checkpoint) },
          `the process's rows after ${label}`,
        ).toEqual(rowsOf(text, width));
      }

      if (law === "T2997 L3" && step.account) {
        expect(
          charges[0]?.writes,
          `the checkpoint charge's writes at ${label}, after rows ${written.join("; ")}`,
        ).toBe(written.length > 0 ? 1 : 0);
      }
    }

    return { oldText, text };
  });

  /** A step's saves in the current process, with the checks that it reached its class and split as the rule says. */
  const play = Effect.fnUntraced(function* (
    step: typeof Step2997.Type,
    index: number,
    aimed: Aim,
    width: number,
  ) {
    if (aimed.prep !== undefined) {
      yield* saveOne(step, index, aimed.prep, 0);
    }

    const { oldText, text } = yield* saveOne(step, index, aimed.target, step.letters);
    expect(
      reached(step, oldText, text, width),
      `class ${step.reach} reached at step ${index + 1}`,
    ).toBe(true);

    // The rows hold the split the test expects, so a drift in the width rule fails here, not silently.
    const [head] = raw.exec("SELECT checkpoint FROM process_state WHERE process=?", process);
    const rows = raw.exec(
      "SELECT checkpoint FROM process_checkpoint_parts WHERE process=? ORDER BY part",
      process,
    );
    const expected = partsOf(text, width);
    expect(
      expected.length > 1
        ? Arr.map(rows, (row) => String(row.checkpoint).length)
        : [String(head?.checkpoint).length],
      `the store's parts at step ${index + 1}`,
    ).toEqual(expected);
  });

  const enter = Effect.fnUntraced(function* (name: string) {
    process = name;
    charged = yield* charged.select(name);
    free = yield* free.select(name);
  });

  for (const [index, step] of steps.entries()) {
    if (step.reach === "first") {
      previous = pads.get(process);
      yield* enter(`${PID}_p${index}`);
    }

    const width = widthFor(process);
    const before = pads.get(process);
    const aimed = aim(step, before, previous, width);
    yield* play(step, index, aimed, width);

    if (step.copy && step.reach !== "first") {
      // The same step in a fresh process that holds what this one held: two processes, one text.
      yield* enter(`${PID}_c${index}`);

      if (before !== undefined) {
        yield* saveOne(step, index, before, 0);
      }

      yield* play(step, index, aimed, width);
    }
  }
});

const sizeOptions = {
  arbitrary: { seed: 119120, runs: runsFor({ fast: 15, full: 100 }) },
  timeout: 120_000,
};

it.effect.prop(
  "T2906 L1: without an account a checkpoint save sends no SELECT, among charged saves too, whatever text it replaces",
  { steps: Steps },
  ({ steps }) => checkSteps(steps, "L1"),
  sizeOptions,
);

it.effect.prop(
  "T2906 L2: with an account no row a save gets back from a checkpoint table holds checkpoint text",
  { steps: Steps },
  ({ steps }) => checkSteps(steps, "L2"),
  sizeOptions,
);

it.effect.prop(
  "T2906 L3: with an account each save's checkpoint charge is the byte oracle over the last text any save wrote, and load answers the last saved value",
  { steps: Steps },
  ({ steps }) => checkSteps(steps, "L3"),
  sizeOptions,
);

it.effect.prop(
  "T2997 L1: a save of the text the process already holds writes no checkpoint row, with or without an account",
  { steps: Steps2997 },
  ({ steps }) => checkSteps(steps, "T2997 L1"),
  sizeOptions,
);

it.effect.prop(
  "T2997 L2: every save writes exactly the rows whose text differs, deletes only its own parts past the new end, and leaves its rows the split of the new text",
  { steps: Steps2997 },
  ({ steps }) => checkSteps(steps, "T2997 L2"),
  sizeOptions,
);

it.effect.prop(
  "T2997 L3: with an account the checkpoint charge's writes is 1 exactly when the save wrote a checkpoint row, else 0",
  { steps: Steps2997 },
  ({ steps }) => checkSteps(steps, "T2997 L3"),
  sizeOptions,
);

/** A step of a fixed run: charged, no letters, no copy. */
const charged = (reach: typeof Reach.Type, pick: number): typeof Step.Type => ({
  account: true,
  reach,
  pick,
  letters: 0,
  copy: false,
});

// Review of PR 2995: two processes holding the same text. A compare or a size read that forgets
// its process meets the other process's rows; drawn runs rarely gave two processes one text.
const sharedWhole = [charged("first", 5), charged("first", 5), charged("same_whole", 5)];
const sharedSplit = [
  charged("first", 5),
  charged("same_split", 5),
  charged("first", 5),
  charged("same_split", 5),
];

it.effect("scenario: T2906 L2 and L3, two processes with the same whole text", () =>
  Effect.gen(function* () {
    yield* checkSteps(sharedWhole, "L2");
    yield* checkSteps(sharedWhole, "L3");
  }),
);

it.effect("scenario: T2906 L2 and L3, two processes with the same split text", () =>
  Effect.gen(function* () {
    yield* checkSteps(sharedSplit, "L2");
    yield* checkSteps(sharedSplit, "L3");
  }),
);

it.effect.prop(
  "T2996 L2: exists answers exactly whether load finds a checkpoint, for every process, and no row it reads holds a string",
  { steps: Steps2997 },
  ({ steps }) => checkSteps(steps, "T2996 L2"),
  sizeOptions,
);
