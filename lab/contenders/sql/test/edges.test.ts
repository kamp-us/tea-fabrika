// Two edges the report would otherwise only guess at.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { Ask, Process, Program, say } from "../kernel.ts";
import { Notes } from "../programs/notes.ts";
import { saidBy, tempFile } from "./support.ts";

it.effect("an in-memory store: steps work, but the read-only connection is another, empty database", () =>
  Effect.gen(function* () {
    const notes = yield* Process.open(Notes, { filename: ":memory:" });
    expect(yield* notes.send({ id: "1", input: "save", payload: { text: "in memory" } })).toEqual([
      { event: "saved", payload: { note: { id: 1, text: "in memory" } } },
    ]);
    // `query` opens a second connection, and for ":memory:" that is a different database. The kernel's read-only
    // enforcement needs a file, or a shared-cache name that this driver does not offer.
    expect((yield* Effect.flip(saidBy(notes)))._tag).toBe("SqlError");
  }).pipe(Effect.scoped),
);

const Done = Program.event("done", { answer: Schema.String });
it.effect("a host call that fails stays asked: it is tried again on every drain, with no limit and no word", () =>
  Effect.gen(function* () {
    let tries = 0;
    const flaky = Ask.make("flaky", {
      request: Schema.Struct({}),
      answer: Schema.String,
      run: () => Effect.suspend(() => (++tries < 3 ? Effect.fail("host is down") : Effect.succeed("up"))),
    });
    const Flaky = Program.make("flaky", {
      asks: [flaky],
      inputs: {
        go: Program.input(Schema.Struct({}), function* () {
          yield* flaky.ask({});
        }),
        nudge: Program.input(Schema.Struct({}), function* () {}),
        [flaky.answered]: flaky.onAnswer(function* ({ answer }) {
          yield* say(Done, { answer });
        }),
      },
    });
    const process = yield* Process.open(Flaky, { filename: tempFile("flaky") });
    yield* process.send({ id: "1", input: "go", payload: {} }); // first try, fails
    yield* process.settled; // a drain: second try, fails
    expect(tries).toBe(2);
    expect(yield* saidBy(process)).toEqual([]); // nothing told anyone that the host failed
    yield* process.send({ id: "2", input: "nudge", payload: {} }); // any later input drains too: third try
    yield* process.settled;
    expect(tries).toBe(3);
    expect(yield* saidBy(process)).toEqual([{ event: "done", payload: { answer: "up" } }]);
  }).pipe(Effect.scoped),
);
