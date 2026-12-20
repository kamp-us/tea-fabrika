// Throwaway. Drive each transition in a different Node process.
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

import {
  answerLesson,
  checkLesson,
  openLesson,
} from "../../../fabsh/prototype/onboarding/flow.mjs";

const Lesson = State.make("lesson", { schema: Schema.Json, defaultValue: () => null });
const Read = Schema.TaggedStruct("read", {});
const Answer = Schema.TaggedStruct("answer", { questionId: Schema.String, line: Schema.String });
const Check = Schema.TaggedStruct("check", { receipt: Schema.Json });

// The external effect in this trial is a SQLite write on the sample board.
// The board uses a different database from the journal. The two do not commit together.
function sampleBoard(folder, lesson, action) {
  const db = new DatabaseSync(join(folder, "PROTOTYPE-board.sqlite"));
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS releases(question TEXT PRIMARY KEY, reported INTEGER, changed INTEGER);
      CREATE TABLE IF NOT EXISTS changes(job TEXT,id INTEGER,snapshot TEXT,PRIMARY KEY(job,id));`);
    const { change, runId, pending } = lesson;
    const key = pending.questionId;
    db.exec("BEGIN IMMEDIATE");
    const original = db.prepare("SELECT reported,changed FROM releases WHERE question=?").get(key);
    if (!original && action !== "recover") {
      const written = action === "wrong" ? null : action === "conflict" ? 8 : change.id;
      db.prepare("INSERT OR IGNORE INTO changes VALUES(?,?,?)").run(
        runId,
        change.id,
        JSON.stringify(change),
      );
      if (written !== null)
        db.prepare("INSERT OR REPLACE INTO changes VALUES(?,?,?)").run(
          runId,
          written,
          JSON.stringify({
            ...change,
            id: written,
            landed: true,
            revision: change.revision + 1,
          }),
        );
      db.prepare("INSERT INTO releases VALUES(?,?,?)").run(
        key,
        action === "wrong" ? 8 : change.id,
        written,
      );
    }
    db.exec("COMMIT");
    const actual = db.prepare("SELECT reported,changed FROM releases WHERE question=?").get(key);
    const saved = db
      .prepare("SELECT snapshot FROM changes WHERE job=? AND id=?")
      .get(runId, change.id);
    const total = db
      .prepare("SELECT count(changed) AS count FROM releases WHERE question LIKE ?")
      .get(runId + "/%").count;
    console.log(
      JSON.stringify({
        board: original ? "read prior result" : actual ? "recorded result" : "unknown",
        writes: total,
        question: key,
        actual,
      }),
    );
    if (!actual || action === "lose") return null;
    // A report is deliberately independent of the observed target.
    return {
      questionId: key,
      reported: actual.reported,
      written: actual.changed,
      stored: saved ? JSON.parse(saved.snapshot) : null,
    };
  } finally {
    db.close();
  }
}

async function run(folder, owner, version, action, questionId) {
  const runId = owner === "Ada" ? "a17" : "n32";
  const lesson = Program.make("onboarding:" + runId).pipe(
    Program.init(function* () {
      if (!(yield* Lesson)) {
        const file = new URL(
          `../../../fabsh/prototype/onboarding/${version}/.kalfa/etc/onboarding.fab`,
          import.meta.url,
        );
        const opened = openLesson(readFileSync(file, "utf8"), runId);
        if (opened.error) throw new Error(opened.error);
        yield* Lesson.set(opened);
      }
    }),
    Program.inputs(Schema.Union([Read, Answer, Check]), function* (message) {
      if (message._tag === "read") return;
      const previous = yield* Lesson;
      const updated =
        message._tag === "answer"
          ? answerLesson(previous, message.questionId, message.line)
          : checkLesson(previous, message.receipt);
      if (updated.error) {
        console.log(JSON.stringify({ refused: updated.error }));
        return;
      }
      yield* Lesson.set(updated);
    }),
    Program.outputs(Schema.Json, function* () {
      return yield* Lesson;
    }),
  );
  const db = new DatabaseSync(join(folder, "PROTOTYPE-ledger.sqlite"));
  const journal = async (...messages) => {
    const states = await Effect.runPromise(
      Stream.fromIterable([...messages, Read.make({})]).pipe(
        lesson(),
        Stream.runCollect,
        Effect.provide(JournalLedger.layer()),
        Effect.provide(SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db))),
      ),
    );
    return states.at(-1);
  };
  try {
    let saved = await journal();
    if (["write", "release", "resend", "choose"].includes(action)) {
      const line =
        action === "write"
          ? '@t7 write --title "Fix the login typo"'
          : action === "choose"
            ? "@t7 choose --reviewer robin"
            : "@t7 release";
      const id = Program.DeliveryId.make(questionId.replaceAll("/", ":"));
      // Deliberately give the handler the same id a second time. A real inbox owns resends.
      saved = await journal(Program.deliver(Answer.make({ questionId, line }), { id }));
    } else if (saved.pending && action !== "read") {
      const receipt = sampleBoard(folder, saved, action);
      if (receipt) saved = await journal(Check.make({ receipt }));
    }
    console.log(JSON.stringify({ pid: process.pid, owner, version, action, lesson: saved }));
  } finally {
    db.close();
  }
}

if (process.argv[2] === "child") {
  await run(...process.argv.slice(3));
} else {
  const folder = mkdtempSync(join(tmpdir(), "PROTOTYPE-onboarding-"));
  console.log("Scratch databases", folder);
  function step(owner, version, action, question = "") {
    const stdout = execFileSync(
      process.execPath,
      [fileURLToPath(import.meta.url), "child", folder, owner, version, action, question],
      { encoding: "utf8" },
    );
    const lines = stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    for (const line of lines.slice(0, -1)) console.log(" ", JSON.stringify(line));
    const { pid, lesson } = lines.at(-1);
    console.log(
      pid,
      owner,
      "t7",
      version,
      action,
      "·",
      lesson.step,
      "·",
      lesson.change.title,
      lesson.change.reviewer ?? "—",
      "rev",
      lesson.change.revision,
      "·",
      lesson.question
        ? lesson.question.id + " " + lesson.question.input
        : lesson.pending
          ? "checking " + lesson.pending.questionId
          : lesson.stopped
            ? "stopped · " + lesson.why
            : "done",
    );
    if (process.argv.includes("--full")) console.log(JSON.stringify(lesson, null, 2));
    return lesson;
  }
  const opened = step("Ada", "project", "read");
  const waiting = step("Ada", "project", "write", opened.question.id);
  const other = step("Noor", "second", "read");
  step("Noor", "second", "choose", other.question.id);
  const ada = (action, question) => step("Ada", "second", action, question);
  ada("read");
  ada("release", waiting.question.id);
  const next = ada("wrong");
  ada("resend", waiting.question.id);
  ada("release", next.question.id);
  const again = ada("wrong");
  ada("resend", next.question.id);
  ada("release", again.question.id);
  ada("lose");
  ada("read");
  ada("recover");
  ada("resend", again.question.id);
  const noor = step("Noor", "project", "read");
  step("Noor", "project", "release", noor.question.id);
  step("Noor", "project", "conflict");
  step("Noor", "project", "resend", noor.question.id);
}
