// Throwaway CLI: can the same onboarding lesson survive a Node process exit?
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import * as SqliteLedger from "@kalfa/ledger/sqlite";
import { Program, State } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";
import { Effect, Schema, Stream } from "effect";

import { openLesson, respond } from "../../../fabsh/prototype/onboarding/flow.mjs";

const fixture = (version) =>
  new URL(
    `../../../fabsh/prototype/onboarding/${version}/.kalfa/etc/onboarding.fab`,
    import.meta.url,
  );
const Lesson = State.make("lesson", { schema: Schema.Json, defaultValue: () => null });
const Read = Schema.TaggedStruct("read", {});
const Answer = Schema.TaggedStruct("answer", {
  questionId: Schema.String,
  line: Schema.String,
  wrong: Schema.Boolean,
});

async function run(dbPath, owner, version, action, questionId) {
  const runId = `${owner}:t7`;
  const lesson = Program.make("onboarding:" + runId).pipe(
    Program.init(function* () {
      if (!(yield* Lesson)) {
        const opened = openLesson(readFileSync(fixture(version), "utf8"), runId);
        if (opened.error) throw new Error(opened.error);
        yield* Lesson.set(opened);
      }
    }),
    Program.inputs(Schema.Union([Read, Answer]), function* (message) {
      if (message._tag === "read") return;
      const updated = respond(yield* Lesson, message.questionId, message.line, message.wrong);
      if (updated.error) {
        console.log(JSON.stringify({ refused: updated.error }));
        return;
      }
      console.log(JSON.stringify({ applied: message.line }));
      yield* Lesson.set(updated);
    }),
    Program.outputs(Schema.Json, function* () {
      return yield* Lesson;
    }),
  );
  let messages = [Read.make({})];
  if (action !== "read") {
    messages = [
      Program.deliver(
        Answer.make({
          questionId,
          line: action === "write" ? '@t7 write --title "Fix the login typo"' : "@t7 release",
          wrong: action === "wrong",
        }),
        { id: Program.DeliveryId.make(action) },
      ),
      Read.make({}),
    ];
  }
  const db = new DatabaseSync(dbPath);
  try {
    const states = await Effect.runPromise(
      Stream.fromIterable(messages).pipe(
        lesson(),
        Stream.runCollect,
        Effect.provide(JournalLedger.layer()),
        Effect.provide(SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db))),
      ),
    );
    console.log(
      JSON.stringify({
        pid: process.pid,
        owner,
        templateOnDisk: version,
        action,
        lesson: states.at(-1),
      }),
    );
  } finally {
    db.close();
  }
}

if (process.argv[2] === "child") {
  await run(...process.argv.slice(3));
} else {
  const folder = mkdtempSync(join(tmpdir(), "PROTOTYPE-onboarding-"));
  const dbPath = join(folder, "PROTOTYPE.sqlite");
  console.log("Scratch journal:", dbPath);
  function step(owner, version, action, questionId = "") {
    const stdout = execFileSync(
      process.execPath,
      [fileURLToPath(import.meta.url), "child", dbPath, owner, version, action, questionId],
      { encoding: "utf8" },
    );
    const rows = stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const result = rows.at(-1);
    console.log(JSON.stringify(rows, null, 2));
    return result.lesson;
  }

  const opened = step("Ada", "project", "read");
  const waiting = step("Ada", "project", "write", opened.question.id);
  step("Noor", "second", "read");
  const recovered = step("Ada", "second", "read");
  step("Ada", "second", "wrong", recovered.question.id);
  step("Ada", "second", "release", waiting.question.id);
  step("Ada", "second", "release", waiting.question.id);
}
