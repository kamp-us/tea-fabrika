// T1, T3, T4, T6: what a handler, a sender or a second copy can do to "a step is one transaction".
// Each test is green when the counterexample still happens, or, where its name says HOLDS, when the law held.
import { SqliteClient } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient } from "effect/sql";
import { execFile } from "node:child_process";
import { expect } from "vitest";

import { Ask, Cell, Process, Program, say } from "../../contenders/sql/kernel.ts";
import { Notes } from "../../contenders/sql/programs/notes.ts";
import { file, inbox, rows, said, sqlText } from "./support.ts";

const None = Schema.Struct({});
const a = Cell.make("a", Schema.Int, { initial: 0 });
const b = Cell.make("b", Schema.Int, { initial: 0 });
const Ping = Program.event("ping", {});
const both = Effect.all([Cell.get(a), Cell.get(b)]);
const one = (body: () => Generator<any, void, never>) => Program.make("p", { inputs: { go: Program.input(None, body as any), ok: Program.input(None, function* () { yield* say(Ping, {}); }) } });
const go = (id: string) => ({ id, input: "go", payload: {} }) as const;

it.effect("T1 BREAKS: a handler that runs COMMIT leaves half a step, and the step is reported as failed", () =>
  Effect.gen(function* () {
    const p = yield* Process.open(one(function* () {
      yield* Cell.set(a, 1);
      yield* sqlText("COMMIT");
      yield* Cell.set(b, 1);
      yield* say(Ping, {});
    }), { filename: file("commit") });
    const error = yield* Effect.flip(p.send(go("1")));
    expect(error._tag).toBe("StepFailed");
    expect(yield* p.query(both)).toEqual([1, 0]); // the first write stayed
    expect(yield* inbox(p)).toEqual(["1 failed"]);
  }).pipe(Effect.scoped));

it.effect("T1 BREAKS: COMMIT then BEGIN splits a step in two, and a failure after it keeps the first half", () =>
  Effect.gen(function* () {
    const p = yield* Process.open(one(function* () {
      yield* Cell.set(a, 1);
      yield* say(Ping, {});
      yield* sqlText("COMMIT");
      yield* sqlText("BEGIN");
      yield* Cell.set(b, 1);
      yield* Effect.fail("late");
    }), { filename: file("commit-begin") });
    yield* Effect.flip(p.send(go("1")));
    expect(yield* p.query(both)).toEqual([1, 0]);
    expect((yield* said(p)).length).toBe(1); // a failed step said an event
  }).pipe(Effect.scoped));

it.effect("HOLDS: INSERT OR ROLLBACK ends the transaction inside a step; a handler that catches it still commits nothing", () =>
  Effect.gen(function* () {
    const p = yield* Process.open(one(function* () {
      yield* Cell.set(a, 1);
      yield* Effect.ignore(sqlText("INSERT OR ROLLBACK INTO kalfa_cell (name, value) VALUES ('a', '9')"));
      yield* Effect.ignore(Cell.set(b, 1));
    }), { filename: file("or-rollback") });
    yield* Effect.flip(p.send(go("1")));
    expect(yield* p.query(both)).toEqual([0, 0]);
    expect(yield* inbox(p)).toEqual(["1 failed"]);
  }).pipe(Effect.scoped));

it.effect("HOLDS: a fiber that outlives its step cannot write after the commit", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<void>();
    const late = yield* Deferred.make<unknown>();
    const p = yield* Process.open(one(function* () {
      yield* Effect.forkDetach(Deferred.await(gate).pipe(Effect.andThen(Cell.set(a, 1)), Effect.exit, Effect.flatMap((exit) => Deferred.succeed(late, exit))));
    }), { filename: file("fork") });
    yield* p.send(go("1"));
    yield* Deferred.succeed(gate, undefined);
    expect(String(yield* Deferred.await(late))).toContain("SqlError");
    expect(yield* p.query(both)).toEqual([0, 0]);
  }).pipe(Effect.scoped));

it.live("a handler that opens its own second connection: it compiles, and it can only lock itself out", () =>
  Effect.gen(function* () {
    const filename = file("second");
    const direct = Program.make("p", {
      inputs: {
        go: Program.input(None, function* () {
          yield* Cell.set(a, 1);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const other = yield* SqliteClient.make({ filename, busyTimeout: "50 millis" });
              yield* other`INSERT INTO kalfa_cell (name, value) VALUES ('b', '1')`;
            }),
          ).pipe(Effect.provide(Reactivity.layer));
        }),
      },
    });
    const p = yield* Process.open(direct, { filename });
    const error = yield* Effect.flip(p.send(go("1")));
    expect(String((error as any).error)).toMatch(/SqlError|locked/);
    expect(yield* p.query(both)).toEqual([0, 0]);
  }).pipe(Effect.scoped));

it.effect("T3 BREAKS: a handler that ends in an interrupt blocks the inbox for good, and the file never opens again", () =>
  Effect.gen(function* () {
    const filename = file("poison");
    const program = one(function* () {
      const child = yield* Effect.forkChild(Effect.never);
      yield* Fiber.interrupt(child);
      yield* Fiber.join(child); // joining an interrupted fiber is an interrupt, not a failure
    });
    yield* Effect.scoped(Effect.gen(function* () {
      const p = yield* Process.open(program, { filename });
      expect((yield* Effect.exit(p.send(go("1"))))._tag).toBe("Failure");
      expect((yield* Effect.exit(p.send({ id: "2", input: "ok", payload: {} })))._tag).toBe("Failure"); // an innocent input
      expect(yield* inbox(p)).toEqual(["1 pending", "2 pending"]);
    }));
    expect((yield* Effect.exit(Effect.scoped(Process.open(program, { filename }))))._tag).toBe("Failure");
  }));

it.effect("T6 BREAKS: one id with two different messages: the second is dropped and answered with the first one's events", () =>
  Effect.gen(function* () {
    const p = yield* Process.open(Notes, { filename: file("reuse") });
    yield* p.send({ id: "1", input: "save", payload: { text: "one" } });
    const answer = yield* p.send({ id: "1", input: "archive", payload: { id: 1 } });
    expect(answer[0]!.event).toBe("saved"); // the sender asked to archive
    expect(yield* rows(p, "SELECT archived FROM note")).toEqual([{ archived: 0 }]);
  }).pipe(Effect.scoped));

it.effect("BREAKS: a sender that picks the id `ask/1` makes the kernel throw the host's answer away", () =>
  Effect.gen(function* () {
    const Got = Program.event("got", { answer: Schema.String });
    let asked = 0;
    const host = Ask.make("host", { request: None, answer: Schema.String, run: () => Effect.sync(() => (asked++, "paid work")) });
    const program = Program.make("p", {
      asks: [host],
      inputs: {
        go: Program.input(None, function* () { yield* host.ask({}); }),
        ok: Program.input(None, function* () {}),
        [host.answered]: host.onAnswer(function* ({ answer }) { yield* say(Got, { answer }); }),
      },
    });
    const p = yield* Process.open(program, { filename: file("ask-id") });
    yield* p.sendEncoded({ id: "ask/1", input: "ok", payload: "{}" });
    yield* p.sendEncoded({ id: "2", input: "go", payload: "{}" });
    yield* p.settled;
    expect(asked).toBe(1);
    expect(yield* rows(p, "SELECT state FROM kalfa_ask")).toEqual([{ state: "answered" }]);
    expect(yield* said(p)).toEqual([]); // answered, and nobody heard it
  }).pipe(Effect.scoped));

it.live("T4 and T6 BREAK: two operating system processes on one file both run the same message", () =>
  Effect.gen(function* () {
    const filename = file("copies");
    yield* Effect.scoped(Process.open(Notes, { filename })); // the file is made and migrated first
    const child = new URL("./child/copy.ts", import.meta.url).pathname;
    const start = String(Date.now() + 1500);
    const run = (name: string) =>
      Effect.promise(() => new Promise<string>((resolve) =>
        execFile(process.execPath, ["--no-warnings", child, filename, start, "400", name], (error, out, err) => resolve(`${out}${error === null ? "" : err}`))));
    const reports = yield* Effect.all([run("x"), run("y")], { concurrency: 2 });
    const p = yield* Process.open(Notes, { filename });
    const twice = yield* rows(p, "SELECT text, count(*) AS n FROM note GROUP BY text HAVING n > 1");
    const failed = yield* rows(p, "SELECT id, error FROM kalfa_inbox WHERE state = 'failed'");
    if (process.env["SHOW"] !== undefined) process.stderr.write(`${reports.join("")}notes saved twice: ${twice.length} of 400, inputs marked failed: ${failed.length}\n`);
    expect(twice.length).toBeGreaterThan(0);
  }).pipe(Effect.scoped), 60_000);

it.effect("T6 and Law 1 BREAK a little: a message that comes twice uses up a step number, and Undo's event shows it", () =>
  Effect.gen(function* () {
    const undoneStep = (repeat: boolean) =>
      Effect.gen(function* () {
        const p = yield* Process.open(Notes, { filename: file("numbers") });
        yield* p.send({ id: "1", input: "save", payload: { text: "one" } });
        if (repeat) yield* p.send({ id: "1", input: "save", payload: { text: "one" } });
        yield* p.send({ id: "2", input: "save", payload: { text: "two" } });
        return (yield* p.send({ id: "3", input: "undo", payload: {} }))[0]!.payload;
      });
    expect(yield* undoneStep(false)).toEqual({ step: 2 });
    expect(yield* undoneStep(true)).toEqual({ step: 3 });
  }).pipe(Effect.scoped));
