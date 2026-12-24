// T10: mistakes that compile. SPEC: "A missing requirement does not compile."
import { it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { expect } from "vitest";

import { Ask, Process, Program, say } from "../../contenders/sql/kernel.ts";
import * as Sequence from "../../contenders/sql/lib/sequence.ts";
import { Folder } from "../../contenders/sql/programs/watch.ts";
import { file, rows, said } from "./support.ts";

const None = Schema.Struct({});
const Got = Program.event("got", { answer: Schema.String });

it.effect("BREAKS: a library that is used but not listed in `uses` compiles, opens, and fails at its first step", () =>
  Effect.gen(function* () {
    const ids = Sequence.make("ids");
    const p = yield* Process.open(Program.make("p", { inputs: { go: Program.input(None, function* () { yield* ids.next; }) } }), { filename: file("uses") });
    const error = yield* Effect.flip(p.send({ id: "1", input: "go", payload: {} }));
    expect((error as any).error).toContain("SqlError"); // the message does not name the library or the table
    expect((error as any).error).not.toContain("sequence");
  }).pipe(Effect.scoped));

it.effect("BREAKS: an ask that is not listed in `asks` compiles, and the host is never asked: no error, and `settled` says done", () =>
  Effect.gen(function* () {
    let asked = 0;
    const host = Ask.make("host", { request: None, answer: Schema.String, run: () => Effect.sync(() => (asked++, "x")) });
    const p = yield* Process.open(Program.make("p", {
      inputs: { go: Program.input(None, function* () { yield* host.ask({}); }), [host.answered]: host.onAnswer(function* ({ answer }) { yield* say(Got, { answer }); }) },
    }), { filename: file("asks") });
    yield* p.sendEncoded({ id: "1", input: "go", payload: "{}" });
    yield* p.settled;
    expect(asked).toBe(0);
    expect(yield* rows(p, "SELECT state FROM kalfa_ask")).toEqual([{ state: "pending" }]);
  }).pipe(Effect.scoped));

it.effect("BREAKS: an ask with no handler for its answer compiles: the host works, and nobody hears", () =>
  Effect.gen(function* () {
    const host = Ask.make("host", { request: None, answer: Schema.String, run: () => Effect.succeed("an hour of work") });
    const p = yield* Process.open(Program.make("p", { asks: [host], inputs: { go: Program.input(None, function* () { yield* host.ask({}); }) } }), { filename: file("answered") });
    yield* p.send({ id: "1", input: "go", payload: {} });
    yield* p.settled;
    expect(yield* rows(p, "SELECT id, state FROM kalfa_inbox")).toEqual([{ id: "1", state: "handled" }, { id: "ask/1", state: "failed" }]);
    expect(yield* said(p)).toEqual([]);
  }).pipe(Effect.scoped));

it.effect("Pattern 4 BREAKS when the host is provided inside the handler: it compiles, and a failed step has done its outside work", () =>
  Effect.gen(function* () {
    let asked = 0;
    const host = Layer.succeed(Folder, { changes: () => Effect.sync(() => (asked++, [])) });
    const p = yield* Process.open(Program.make("p", {
      inputs: {
        go: Program.input(None, function* () {
          yield* Folder.use((folder) => folder.changes("src")).pipe(Effect.provide(host)); // no type error: nothing is left to need
          yield* Effect.fail("late");
        }),
      },
    }), { filename: file("inside") });
    yield* Effect.flip(p.send({ id: "1", input: "go", payload: {} }));
    expect(asked).toBe(1);
  }).pipe(Effect.scoped));
