import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, expect, it } from "vitest";

import { reading } from "./SavedRows.test-support.ts";

// Covers `reading`, the open that laws use on the database of a process they killed (ticket 4839). The law kills a
// real writer, so it is an integration law.

/** How many rows the writer saves whole before it begins the write that never ends. */
const SAVED = 50;

/**
 * A process that saves `SAVED` rows, then begins one write, spills it to the file and never ends it. It says `ready`
 * once the file holds part of that write. `cache_size=1` makes SQLite spill, which is what leaves the journal.
 */
const writer = `
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(process.argv[1]);
  db.exec("CREATE TABLE t (body TEXT)");
  const add = db.prepare("INSERT INTO t VALUES (?)");
  for (let i = 0; i < ${SAVED}; i++) add.run("whole " + i);
  db.exec("PRAGMA cache_size=1; BEGIN");
  for (let i = 0; i < 5000; i++) add.run("x".repeat(500) + i);
  console.log("ready");
  setInterval(() => {}, 1000);
`;

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A folder of this law's own, removed after it. */
const fresh = () => {
  const folder = mkdtempSync(join(tmpdir(), "saved-rows-"));

  folders.push(folder);

  return folder;
};

/** The file of a writer killed in the middle of its write, and what lies beside it. */
const killed = async () => {
  const folder = fresh();
  const file = join(folder, "x.db");
  const child = spawn(process.execPath, ["-e", writer, file], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const ended = new Promise((resolve) => child.once("exit", resolve));

  // A writer that ends before it says `ready` fails the law at once, with its own error on stderr.
  await new Promise((resolve, reject) => {
    child.stdout.once("data", resolve);
    child.once("exit", (code) =>
      reject(new Error("the writer ended before its write, with " + code)),
    );
  });
  child.kill("SIGKILL");
  await ended;

  return { file, beside: () => readdirSync(folder).filter((name) => name !== "x.db") };
};

const count = (db: DatabaseSync) => db.prepare("SELECT count(*) AS n FROM t").get()?.["n"];

it("SR1 scenario: after a writer was killed in the middle of a write, `reading` reads every row saved whole and none of the cut write, and refuses a write of its own", async () => {
  // Plant: open the bare path with `readOnly: true` in `reading`, as the laws did before; or drop `query_only`.
  const { file, beside } = await killed();

  expect(beside(), "the cut write left its journal").toEqual(["x.db-journal"]);

  const db = reading(file);

  try {
    expect(count(db)).toBe(SAVED);
    expect(() => db.exec("INSERT INTO t VALUES ('the law')")).toThrow(/readonly/u);
    expect(count(db)).toBe(SAVED);
  } finally {
    db.close();
  }

  expect(beside(), "the journal is rolled back").toEqual([]);
});

it("SR2 scenario: the same file refuses even a read through an open with `readOnly: true`, which is the fault `reading` is for", async () => {
  // Plant: end the writer's write with COMMIT before it says ready, so no journal is left and this open reads.
  const { file } = await killed();
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });

  try {
    expect(() => count(db)).toThrow("attempt to write a readonly database");
  } finally {
    db.close();
  }
});

it("SR3 scenario: `reading` refuses a file that is not there, and makes none", () => {
  // Plant: drop `?mode=rw` from the open in `reading`, so SQLite makes an empty file.
  const file = join(fresh(), "missing.db");

  expect(() => reading(file)).toThrow("unable to open database file");
  expect(existsSync(file)).toBe(false);
});
