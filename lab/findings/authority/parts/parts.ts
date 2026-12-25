/**
 * Which stored place decides that an input committed? This asks each model the same question from outside.
 *
 * One process takes four inputs. The folder is copied after the second (EARLY) and after the fourth (LATE). Then one
 * durable part of LATE alone is put back to what it was in EARLY, or emptied, and the world is opened again and asked:
 * what do you show, what do you do with the last two inputs when they come again, what does undo take back.
 *
 * - `decides`: it looks just as if the whole folder had been put back. That part is where the commit is.
 * - `same`: it looks as if nothing had been put back. The rest can do without that part's news, or makes it again.
 * - `parted`: neither. That part and another one both hold progress, and now they disagree.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Driver, Input, Running } from "../../../conformance/driver.ts";

const host = { changes: async () => [] };
/** How long an input may take before it counts as no answer. A normal one takes a few milliseconds. */
const LIMIT = 2000;
const START = 15_000;

/** A text is a word, or a word and a lot of padding when a run is meant to be big enough for a snapshot. */
export interface Shape {
  readonly two?: number;
  readonly three?: number;
}
const word = (text: string) => text.split(" ")[0]!;
const long = (text: string, size = 0) => (size === 0 ? text : `${text} ${"x".repeat(size)}`);

const inputs = ({ two, three }: Shape): ReadonlyArray<Input> => [
  { id: "in-0", tag: "save", data: { text: "one" } },
  { id: "in-1", tag: "save", data: { text: long("two", two) } },
  { id: "in-2", tag: "save", data: { text: long("three", three) } },
  { id: "in-3", tag: "archive", data: { id: undefined } }, // of "one", filled in below
];

// ---- the parts of a folder ---------------------------------------------------------------------------------------

export interface Part {
  readonly name: string;
  readonly file: string;
  /** Rows of one table, or whole files when there is none. */
  readonly rows?: { readonly table: string; readonly where: string } | undefined;
}
const isSqlite = (file: string) =>
  statSync(file).size > 0 && readFileSync(file).subarray(0, 15).toString() === "SQLite format 3";
const quiet = /-(wal|shm|journal)$/;

const tablesOf = (file: string): ReadonlyArray<string> => {
  const db = new DatabaseSync(file);
  try {
    return (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>
    ).map(({ name }) => name);
  } finally {
    db.close();
  }
};
const distinct = (file: string, sql: string): ReadonlyArray<string> => {
  const db = new DatabaseSync(file);
  try {
    return (db.prepare(sql).all() as Array<{ part: string }>).map(({ part }) => part);
  } finally {
    db.close();
  }
};

/** Every durable part of the process `notes-a`. A table of streams or of named states is as many parts as it has kinds. */
export const partsOf = (dir: string): ReadonlyArray<Part> => {
  const parts: Array<Part> = [];
  const loose = new Set<string>();
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    if (quiet.test(name) || !statSync(file).isFile()) continue;
    if (!isSqlite(file)) {
      // One file for each record (tx, atom), or one file of lines (service, reading).
      const key = decodeURIComponent(name);
      if (key.includes("notes-a")) loose.add(key.replace(/\/\d+$/, "/"));
      continue;
    }
    // One file for each process (sql): the others are not `notes-a`.
    if (/^(notes-b|watch|brief)\./.test(name)) continue;
    const hashed = distinct(
      file,
      "SELECT name AS part FROM pragma_table_info('kalfa_state')",
    ).includes("process");
    for (const table of tablesOf(file)) {
      const columns = distinct(file, `SELECT name AS part FROM pragma_table_info('${table}')`);
      // Only the rows of `notes-a`, where the table says whose a row is. The engine's tables of the workflow model do not.
      const owner = ["stream", "process", "journal", "entity_id"].find((column) =>
        columns.includes(column),
      );
      const own =
        table === "kalfa_state" && !columns.includes("process")
          ? "id LIKE '%/notes-a/%'"
          : table === "cluster_replies" && !hashed
            ? `request_id IN (SELECT request_id FROM main.cluster_messages WHERE entity_id = 'notes-a')`
            : owner === undefined || (hashed && table.startsWith("cluster_"))
              ? "1 = 1"
              : `${owner} LIKE '%notes-a%'`;
      const split = (expression: string, label: (part: string) => string) => {
        for (const part of distinct(
          file,
          `SELECT DISTINCT ${expression} AS part FROM "${table}" WHERE ${own}`,
        ))
          parts.push({
            name: `${table}[${label(part)}]`,
            file: name,
            rows: { table, where: `${expression} = '${part.replaceAll("'", "''")}' AND ${own}` },
          });
      };
      if (table === "ledger_entries")
        split("substr(stream, 1, instr(stream, '/') - 1)", (part) => `${part}/`);
      else if (table === "kalfa_state") {
        // cluster keys a row by one text, workflow by two columns. Undo's own row is a part of its own.
        const key = columns.includes("process") ? "process || '/' || name" : "id";
        parts.push({
          name: "kalfa_state[undo's row]",
          file: name,
          rows: { table, where: `(${key}) LIKE '%undo%' AND ${own}` },
        });
        parts.push({
          name: "kalfa_state[all other rows]",
          file: name,
          rows: { table, where: `(${key}) NOT LIKE '%undo%' AND ${own}` },
        });
      } else parts.push({ name: table, file: name, rows: { table, where: own } });
    }
  }
  for (const key of loose) parts.push({ name: key.endsWith("/") ? `${key}<n>` : key, file: key });
  return parts;
};

const filesOf = (dir: string, part: Part) =>
  readdirSync(dir).filter((name) => decodeURIComponent(name).startsWith(part.file));

/** What a part holds, as one text, to see whether it moved at all. */
const contents = (dir: string, part: Part): string => {
  if (part.rows === undefined)
    return filesOf(dir, part)
      .map((name) => `${name}\n${readFileSync(join(dir, name), "utf8")}`)
      .join("\n");
  const db = new DatabaseSync(join(dir, part.file));
  try {
    const rows = db.prepare(`SELECT * FROM "${part.rows.table}" WHERE ${part.rows.where}`);
    rows.setReadBigInts(true);
    return JSON.stringify(rows.all(), (_, value) =>
      typeof value === "bigint" ? String(value) : value,
    );
  } finally {
    db.close();
  }
};

/** Changes one part of the folder `dir`: to what it is in `early`, or to nothing. */
const put = (dir: string, part: Part, early: string | undefined): void => {
  if (part.rows === undefined) {
    for (const name of filesOf(dir, part)) rmSync(join(dir, name));
    if (early !== undefined)
      for (const name of filesOf(early, part)) cpSync(join(early, name), join(dir, name));
    return;
  }
  const { table, where } = part.rows;
  const db = new DatabaseSync(join(dir, part.file));
  try {
    // Undo in the sql model listens with triggers. It makes them again at each open, so they are out of the way here.
    for (const { name } of db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'")
      .all() as Array<{ name: string }>)
      db.exec(`DROP TRIGGER "${name}"`);
    db.exec("PRAGMA foreign_keys = OFF");
    if (early !== undefined) db.prepare("ATTACH ? AS early").run(join(early, part.file));
    db.exec("BEGIN");
    db.exec(`DELETE FROM main."${table}" WHERE ${where}`);
    if (early !== undefined)
      db.exec(`INSERT INTO main."${table}" SELECT * FROM early."${table}" WHERE ${where}`);
    db.exec("COMMIT");
  } finally {
    db.close();
  }
};

// ---- what a person sees ------------------------------------------------------------------------------------------

export interface Seen {
  /** The notes shown right after the reopen. */
  readonly shows: string;
  /** The notes shown after the last two inputs came again under their old ids. */
  readonly again: string;
  readonly undo: string;
  readonly redo: string;
  /** The notes shown after one more save. */
  readonly fresh: string;
  /** The saves and the archive on the record of events, right after the reopen. */
  readonly said: string;
}
export const line = (seen: Seen) =>
  `shows ${seen.shows}; sent again: ${seen.again}; undo: ${seen.undo}; redo: ${seen.redo}; a new save: ${seen.fresh}; on record: ${seen.said}`;

const timed = <A>(work: Promise<A>, limit = LIMIT): Promise<A | "no answer"> => {
  work.catch(() => undefined);
  return Promise.race([
    work,
    new Promise<"no answer">((resolve) => setTimeout(() => resolve("no answer"), limit)),
  ]);
};
const why = (error: unknown) => String(error).replace(/\s+/g, " ").slice(0, 160);

const look = async (
  driver: Driver,
  from: string,
  script: (ask: (input?: Input) => Promise<string>, record: () => Promise<string>) => Promise<void>,
) => {
  const dir = mkdtempSync(join(tmpdir(), "parts-"));
  cpSync(from, dir, { recursive: true });
  let running: Running | "no answer" | undefined;
  let n = 0;
  try {
    running = await timed(driver.start(dir, host), START);
    const ask = async (input?: Input): Promise<string> => {
      if (running === "no answer") return "does not open";
      try {
        if (input !== undefined && (await timed(running!.send("notes-a", input))) === "no answer")
          return "no answer";
        const text = `look-${n}`;
        // A search for "" lists every note. Its id is new each time.
        if (
          (await timed(running!.send("notes-a", { id: text, tag: "find", data: { text: "" } }))) ===
          "no answer"
        )
          return "no answer";
        n += 1;
        const said = await timed(running!.said("notes-a"));
        if (said === "no answer") return "no answer";
        const found = said.findLast(({ tag }) => tag === "found") as { data: any } | undefined;
        return `[${(found?.data.notes ?? []).map((note: any) => `${note.id} ${word(note.text)}`).join(", ")}]`;
      } catch (error) {
        return `error: ${why(error)}`;
      }
    };
    const record = async () => {
      if (running === "no answer") return "does not open";
      try {
        const said = await timed(running!.said("notes-a"));
        if (said === "no answer") return said;
        return (
          said
            .filter(({ tag }) => tag === "saved" || tag === "archived")
            .map(({ data, tag }) => (tag === "saved" ? word((data as any).text) : tag))
            .join(" ") || "nothing"
        );
      } catch (error) {
        return `error: ${why(error)}`;
      }
    };
    await script(ask, record);
  } catch (error) {
    const failed = async () => `does not open: ${why(error)}`;
    await script(failed, failed);
  } finally {
    if (running !== undefined && running !== "no answer")
      await timed(running.kill().catch(() => undefined));
    rmSync(dir, { recursive: true, force: true });
  }
};

const seenIn = async (driver: Driver, dir: string, sent: ReadonlyArray<Input>): Promise<Seen> => {
  const seen = { shows: "", again: "", undo: "", redo: "", fresh: "", said: "" };
  await Promise.all([
    look(driver, dir, async (ask, record) => {
      seen.said = await record();
      seen.shows = await ask();
      const third = await ask(sent[2]);
      const both = await ask(sent[3]);
      seen.again = third.startsWith("[") ? both : third;
    }),
    look(driver, dir, async (ask) => {
      seen.undo = await ask({ id: "look-undo", tag: "undo", data: {} });
      seen.redo = await ask({ id: "look-redo", tag: "redo", data: {} });
    }),
    look(driver, dir, async (ask) => {
      seen.fresh = await ask({ id: "look-fresh", tag: "save", data: { text: "new" } });
    }),
  ]);
  return seen;
};

// ---- the experiment ----------------------------------------------------------------------------------------------

export type Verdict = "decides" | "same" | "parted";
export interface Row {
  readonly part: string;
  /** Whether the last two inputs changed it at all. */
  readonly moved: boolean;
  readonly back?: { readonly verdict: Verdict; readonly seen: Seen };
  readonly gone?: { readonly verdict: Verdict; readonly seen: Seen };
}
export interface Result {
  readonly late: Seen;
  readonly early: Seen;
  readonly rows: ReadonlyArray<Row>;
}

export const experiment = async (
  driver: Driver,
  shape: Shape = {},
  only?: ReadonlyArray<string>,
): Promise<Result> => {
  const base = mkdtempSync(join(tmpdir(), "parts-base-"));
  const [work, early, late, empty] = ["work", "early", "late", "empty"].map((name) =>
    join(base, name),
  ) as [string, string, string, string];
  for (const dir of [work, empty]) mkdirSync(dir);
  const sent = inputs(shape).map((input) => ({ ...input }));
  try {
    for (const [from, to, copy] of [
      [0, 2, early],
      [2, 4, late],
    ] as ReadonlyArray<readonly [number, number, string]>) {
      const running = await driver.start(work, host);
      for (let at = from; at < to; at++) {
        if (at === 3) {
          const first = (await running.said("notes-a")).find(({ tag }) => tag === "saved") as {
            data: any;
          };
          (sent[3] as any).data = { id: first.data.id };
        }
        await running.send("notes-a", sent[at]!);
      }
      await running.settle();
      await running.kill();
      await new Promise((resolve) => setTimeout(resolve, 50));
      cpSync(work, copy, { recursive: true });
    }
    const [lateSeen, earlySeen, emptySeen] = (await Promise.all(
      [late, early, empty].map((dir) => seenIn(driver, dir, sent)),
    )) as [Seen, Seen, Seen];
    const judge = (seen: Seen, back: Seen): Verdict =>
      line(seen) === line(lateSeen) ? "same" : line(seen) === line(back) ? "decides" : "parted";
    const rows: Array<Row> = [];
    for (const part of partsOf(late)) {
      if (only !== undefined && !only.includes(part.name)) continue;
      const moved =
        !existsSync(join(early, part.file)) && part.rows !== undefined
          ? true
          : contents(early, part) !== contents(late, part);
      if (!moved) {
        rows.push({ part: part.name, moved });
        continue;
      }
      const changed = async (to: string | undefined) => {
        const dir = mkdtempSync(join(base, "changed-"));
        cpSync(late, dir, { recursive: true });
        put(dir, part, to);
        return seenIn(driver, dir, sent);
      };
      const [back, gone] = await Promise.all([changed(early), changed(undefined)]);
      rows.push({
        part: part.name,
        moved,
        back: { verdict: judge(back, earlySeen), seen: back },
        gone: { verdict: judge(gone, emptySeen), seen: gone },
      });
    }
    return { late: lateSeen, early: earlySeen, rows };
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
};
