/**
 * Plays `script.ts` against any implementation of the port. Imports no implementation.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { App, Open } from "../../port.ts";
import { type Expect, type Move, script } from "./script.ts";

export interface Row {
  /** The move's place in the script, counted from 1. */
  readonly move: number;
  readonly kind: Move["kind"];
  readonly expected: unknown;
  readonly got: unknown;
  readonly same: boolean;
}

export interface Outcome {
  readonly rows: ReadonlyArray<Row>;
  /** The first move that differs, counted from 1, or `null` when every move matched. */
  readonly firstDiff: number | null;
  readonly dir: string;
}

/** Deep equality. The order of an object's fields does not count. A field that is `undefined` counts as absent. */
export const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => same(item, b[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (!same(left[key], right[key])) return false;
  }
  return true;
};

const meets = (expect: Expect, got: unknown): boolean => {
  if ("exact" in expect) return same(expect.exact, got);
  if (typeof got !== "object" || got === null || !("failed" in got)) return false;
  const failure = got.failed;
  return (
    typeof failure === "object" &&
    failure !== null &&
    "tag" in failure &&
    failure.tag === expect.failedTag
  );
};

const firstSend = (id: string): Extract<Move, { kind: "send" }> => {
  const found = script.find((move) => move.kind === "send" && move.id === id);
  if (found === undefined || found.kind !== "send")
    throw new Error(`the script resends an id it never sent: ${id}`);
  return found;
};

const step = async (app: App, move: Move, number: number): Promise<Row> => {
  const row = (expected: unknown, got: unknown, matched: boolean): Row => ({
    move: number,
    kind: move.kind,
    expected,
    got,
    same: matched,
  });
  const expected =
    move.kind === "resend"
      ? firstSend(move.id).expect
      : move.kind === "reopen"
        ? "reopened"
        : move.expect;
  try {
    switch (move.kind) {
      case "send": {
        const got = await app.send(move.id, move.input, move.payload);
        return row(expected, got, meets(move.expect, got));
      }
      case "resend": {
        const first = firstSend(move.id);
        const got = await app.send(first.id, first.input, first.payload);
        return row(expected, got, meets(first.expect, got));
      }
      case "read": {
        const got =
          "argument" in move ? await app.read(move.name, move.argument) : await app.read(move.name);
        return row(expected, got, meets(move.expect, got));
      }
      case "events": {
        const got = await app.events();
        return row(expected, got, same(move.expect, got));
      }
      case "reopen": {
        await app.reopen();
        return row(expected, "reopened", true);
      }
    }
  } catch (error) {
    return row(expected, { threw: error instanceof Error ? error.message : String(error) }, false);
  }
};

const newFolder = (): string => fs.mkdtempSync(path.join(os.tmpdir(), "study-"));

const finish = (rows: ReadonlyArray<Row>, dir: string): Outcome => ({
  rows,
  firstDiff: rows.find((row) => !row.same)?.move ?? null,
  dir,
});

/** Plays the whole script on a new empty folder. */
export const play = async (open: Open): Promise<Outcome> => {
  const dir = newFolder();
  const app = await open(dir);
  const rows: Array<Row> = [];
  try {
    for (const [i, move] of script.entries()) rows.push(await step(app, move, i + 1));
  } finally {
    await app.close();
  }
  return finish(rows, dir);
};

/**
 * Plays the first `at` moves on `before`, closes it, opens THE SAME FOLDER with `after` and plays the rest.
 * This is how the client is run across a change of the program. `at` is from 0 to the count of moves.
 */
export const playAcross = async (before: Open, after: Open, at: number): Promise<Outcome> => {
  const dir = newFolder();
  const rows: Array<Row> = [];
  const first = await before(dir);
  try {
    for (const [i, move] of script.entries()) if (i < at) rows.push(await step(first, move, i + 1));
  } finally {
    await first.close();
  }
  const second = await after(dir);
  try {
    for (const [i, move] of script.entries())
      if (i >= at) rows.push(await step(second, move, i + 1));
  } finally {
    await second.close();
  }
  return finish(rows, dir);
};
