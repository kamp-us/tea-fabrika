/**
 * A snapshot is a copy of what the records say. At open the models below read it first, and only the records after it.
 * So who wins when the two disagree? Each case changes one of the two on disk, alone, for `notes-a`.
 *
 * Up to `1d85a16` (record) and `3919df3` (component) the snapshot won every case here. Both now check it at open.
 */
import { cpSync, mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it, vi } from "vitest";

vi.mock("../../../conformance/suite.ts", async (load) => ({
  ...(await load<object>()),
  conformance: () => undefined,
}));
import type { Running } from "../../../conformance/driver.ts";
import { drivers } from "../c7/drivers.ts";

vi.setConfig({ testTimeout: 60_000 });
const host = { changes: async () => [] };
const LIMIT = 5000;
const timed = async <A>(work: Promise<A>): Promise<A | string> => {
  work.catch(() => undefined);
  return Promise.race([
    work.catch((error) => `error: ${String(error)}`),
    new Promise<string>((resolve) => setTimeout(() => resolve("hangs"), LIMIT)),
  ]);
};
const notes = async (dir: string): Promise<unknown> => {
  const driver = await drivers[name(dir)]!();
  const running = (await timed(driver.start(dir, host))) as Running | string;
  if (typeof running === "string") return running;
  const sent = await timed(
    running.send("notes-a", { id: "look", tag: "find", data: { text: "" } }),
  );
  const said = typeof sent === "string" ? sent : await timed(running.said("notes-a"));
  await timed(running.kill());
  if (typeof said === "string") return said;
  return ((said.findLast(({ tag }) => tag === "found")?.data as any)?.notes ?? []).map(
    (note: any) => note.text.slice(0, 4),
  );
};
const models = new Map<string, string>();
const name = (dir: string) => models.get(dir)!;

const grown = async (model: string, texts: ReadonlyArray<string>) => {
  const dir = mkdtempSync(join(tmpdir(), "snap-"));
  models.set(dir, model);
  const running = await (await drivers[model]!()).start(dir, host);
  for (const text of texts)
    await running.send("notes-a", { id: text.slice(0, 4), tag: "save", data: { text } });
  await running.settle();
  await running.kill();
  await new Promise((resolve) => setTimeout(resolve, 50));
  return dir;
};
/** Runs SQL on a copy of the folder, and says how many rows it changed. */
const changed = (from: string, sql: string) => {
  const dir = mkdtempSync(join(tmpdir(), "snap-"));
  cpSync(from, dir, { recursive: true });
  models.set(dir, name(from));
  let changes = 0;
  for (const file of readdirSync(dir)) {
    if (/-(wal|shm|journal)$/.test(file) || statSync(join(dir, file)).size === 0) continue;
    const db = new DatabaseSync(join(dir, file));
    try {
      changes += Number(db.prepare(sql).run().changes);
    } finally {
      db.close();
    }
  }
  expect(changes, "the change on disk took").toBeGreaterThan(0);
  return dir;
};
const pad = (text: string, size: number) => `${text} ${"x".repeat(size)}`;

/** [model, saves, table of the records, table of the snapshot, what a wrong word in the snapshot does] */
const cases = [
  [
    "record, a snapshot every 3 lines",
    ["one-", "two-", "tre-"],
    "kalfa_record",
    "kalfa_snapshot",
    "WAS-",
  ],
  ["component", ["one-", pad("two-", 20_000), pad("tre-", 120_000)], "steps", "snapshots", "one-"],
] as const;

describe.each(cases)("%s", (model, texts, records, snapshots, first) => {
  it.skipIf(drivers[model] === undefined)(
    `the records gone: nothing is shown. A wrong word in the snapshot: the first note reads "${first}"`,
    async () => {
      const dir = await grown(model, texts);
      const db = new DatabaseSync(
        join(
          dir,
          readdirSync(dir).find(
            (file) => !/-(wal|shm|journal)$/.test(file) && statSync(join(dir, file)).size > 0,
          )!,
        ),
      );
      const columns = (table: string) =>
        (
          db.prepare(`SELECT name, type FROM pragma_table_info('${table}')`).all() as Array<{
            name: string;
            type: string;
          }>
        ).map(({ name }) => name);
      const owner = columns(snapshots).find((column) =>
        ["process", "journal", "id"].includes(column),
      )!;
      const body = columns(snapshots).find((column) => ["body", "text", "json"].includes(column))!;
      db.close();
      const wrong = changed(
        dir,
        `UPDATE ${snapshots} SET ${body} = replace(${body}, 'one-', 'WAS-') WHERE ${owner} = 'notes-a'`,
      );
      const none = changed(wrong, `DELETE FROM ${snapshots} WHERE ${owner} = 'notes-a'`);
      // Before the opens below, so that each one sees only its own change.
      const lost = changed(dir, `DELETE FROM ${records} WHERE ${owner} = 'notes-a'`);
      const seen = await Promise.all([dir, wrong, none, lost].map(notes));
      expect(seen).toEqual([
        ["one-", "two-", "tre-"],
        [first, "two-", "tre-"],
        ["one-", "two-", "tre-"],
        [],
      ]);
    },
  );
});

it.skipIf(drivers.ledger === undefined)(
  "ledger: a snapshot that the newest step names, and that is gone: the process does not open, and says why",
  async () => {
    const dir = await grown("ledger", ["one-", pad("two-", 70_000), pad("tre-", 600_000)]);
    const lost = changed(dir, "DELETE FROM ledger_entries WHERE stream LIKE 'snapshots/%notes-a%'");
    // The adapter's clock stands still, so it hangs between two tries. With a real clock it ends.
    const at = (path: string) =>
      import(new URL(`../../../candidates/ledger/${path}`, import.meta.url).href);
    const [{ one }, { Notes, NotesLayer }] = await Promise.all([
      at("test/support.ts"),
      at("programs/Notes.ts"),
    ]);
    const opened = (folder: string) =>
      timed(
        one(folder, Notes, NotesLayer, { id: "notes-a" }).then(
          () => "opens",
          (error: unknown) => `fails: ${String(error)}`,
        ),
      );
    expect(await opened(dir)).toBe("opens");
    expect(await opened(lost)).toMatch(/^fails: /);
  },
);
