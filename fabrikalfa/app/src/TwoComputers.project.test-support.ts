// The throwaway project that the installed checks set up, and what it has saved.
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

import { Schema } from "effect";

import { leftOut, noChanges } from "./LeftOut.test-support.ts";

/**
 * The project file of the installed checks. Both people may use `/public`, and A alone the desk. It has the rows that the product's readers ask for
 * and no row that has a default, so a required row that changes is red here (F1 and F2 of ticket 4739).
 */
export const projectFile = [
  "[access]",
  'repository = "sample/one"',
  "roles = []",
  "relationships = []",
  "[access.controls]",
  ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
  "[[access.rooms]]",
  'id = "desk"',
  'path = "/public/desk"',
  ...["read", "write", "use"].map((right) => right + ' = ["human:a"]'),
  // This kalfa's own host for builds asks for its settings before the project opens.
  "[ci.jobs]",
  "lint = { counts = true }",
  "",
].join("\n");

const LeftOut = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      state: Schema.Literal("unloaded"),
      program: Schema.String,
      reason: Schema.String,
    }),
  ),
);
/** The programs that a project served from this file left out and should have loaded: each that is not on the list, or is there for another reason. */
export const wronglyLeftOut = (lines: readonly string[]) =>
  lines.filter((line) => {
    const said = LeftOut(line);
    return (
      said._tag === "Some" &&
      ![...leftOut, ...noChanges].some(
        ({ program, reason }) => program === said.value.program && reason === said.value.reason,
      )
    );
  });

const entries = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      stream: Schema.String,
      type: Schema.String,
      body: Schema.fromJsonString(Schema.Json),
    }),
  ),
);
/** The saved entries of the project in this folder, read from a copy of its file and of the journal beside it. The original is never opened. */
export const savedIn = async (project: string, temp: string) => {
  const file = join(project, ".kalfa-mini", "history.db");
  const bytes = () =>
    [file, file + "-journal"].map((path) => (existsSync(path) ? readFileSync(path) : undefined));
  // While the project runs it may write between two reads. Two equal reads are one moment of the file.
  let copy = bytes();
  for (let again = bytes(); !isDeepStrictEqual(copy, again); again = bytes()) copy = again;
  const folder = await mkdtemp(join(temp, "copy-"));
  const path = join(folder, "history.db");
  await writeFile(path, copy[0]!);
  if (copy[1]) await writeFile(path + "-journal", copy[1]);
  const db = new DatabaseSync(path);
  try {
    return entries(
      db.prepare("SELECT stream, type, body FROM ledger_entries ORDER BY position").all(),
    );
  } finally {
    db.close();
    await rm(folder, { recursive: true });
  }
};
export type Saved = Awaited<ReturnType<typeof savedIn>>;
export const tickets = (rows: Saved) => rows.filter(({ stream }) => stream.startsWith("tracker/"));
