/** The log, torn and mixed up in ways its builder did not try. */
import * as Fs from "node:fs";
import * as Path from "node:path";

import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";

import { Process, Program, State, Store } from "../../contenders/service/kernel/index.ts";
import { ids, notes, NotesLive } from "../../contenders/service/programs/notes.ts";
import { life, log, onFile, temp, why } from "./kit.ts";

/** Ten notes, posted at once, so that steps lie next to each other in the log as they do under load. */
const busy = Effect.gen(function* () {
  const disk = Store.makeDisk();
  yield* life(
    disk,
    Effect.flatMap(Process.make(NotesLive, "n"), (process) =>
      Effect.forEach(Array.from({ length: 10 }, (_, n) => n), (n) => process.call("save", { text: `t${n}` }, { id: `m${n}` }), { concurrency: "unbounded" }),
    ),
  );
  return disk.get("n")!;
});
const quiet = Effect.gen(function* () {
  const disk = Store.makeDisk();
  yield* life(
    disk,
    Effect.flatMap(Process.make(NotesLive, "n"), (process) =>
      Effect.forEach(Array.from({ length: 4 }, (_, n) => n), (n) => process.call("save", { text: `t${n}` }, { id: `m${n}` })),
    ),
  );
  return disk.get("n")!;
});
const kind = (line: string) => JSON.parse(line)._tag as string;

/** Opens the log without any new input, waits for the pending ones, and says what is there. */
const open = (lines: ReadonlyArray<string>) => {
  const disk: Store.Disk = new Map([["n", [...lines]]]);
  return Effect.map(
    Effect.exit(
      life(
        disk,
        Effect.gen(function* () {
          const process = yield* Process.make(NotesLive, "n");
          yield* process.call("find", { text: "" });
          return {
            notes: (yield* process.read(notes)).map((note) => `${note.id}:${note.text}`),
            next: yield* process.read(ids.state),
            said: (yield* process.events).filter((event) => event.name === "saved").length,
          };
        }),
      ),
    ),
    (exit) => ({ exit, ran: log(disk, "n").slice(lines.length).filter((r) => r._tag === "step" && r.input !== undefined).length - 1 }),
  );
};

it.effect("BREAKS law 1: one repeated line in a busy log throws good steps away, runs them again and hands ids out twice", () =>
  Effect.gen(function* () {
    const lines = yield* busy;
    const clean = yield* open(lines);
    expect(clean).toMatchObject({ ran: 0, exit: { value: { next: 11, said: 10 } } });
    // The second line, an input, is there twice. Nothing else is wrong. The input itself is dropped as a repeat, as it should be.
    const { exit, ran } = yield* open([...lines.slice(0, 2), ...lines.slice(1)]);
    const value = exit._tag === "Success" ? exit.value : undefined;
    // `base` is a place in the log. One line more moves every place, so every second step looks like a rival's.
    expect(ran).toBe(5);
    expect(value?.notes).toHaveLength(14); // ten notes were saved
    expect(value?.notes).toContain("10:t1"); // id 10 was given to "t9", and its `saved` was answered
    expect(value?.notes).toContain("9:t8");
    // How far it goes: how many of the 21 places for the repeated line end with a different world.
    const bad: Array<string> = [];
    for (let at = 0; at < lines.length; at++) {
      const each = yield* open([...lines.slice(0, at + 1), ...lines.slice(at)]);
      if (JSON.stringify((each.exit as any).value) !== JSON.stringify((clean.exit as any).value)) bad.push(`${at} ${kind(lines[at]!)}`);
    }
    expect(bad).toHaveLength(18);
  }),
);

it.effect("WEAKER law 1: a line lost, or two lines swapped, runs an old input again. No record says which one it follows", () =>
  Effect.gen(function* () {
    const lines = yield* quiet; // process, then input and step four times
    const lost = yield* open(lines.filter((_, at) => at !== 2)); // the first step is gone
    expect(lost).toMatchObject({ ran: 1, exit: { value: { notes: ["1:t0", "2:t1", "3:t2", "4:t3", "5:t0"] } } });
    const swapped = [...lines];
    [swapped[1], swapped[2]] = [swapped[2]!, swapped[1]!]; // the first step stands before its own input
    expect(yield* open(swapped)).toMatchObject({ ran: 1, exit: { value: { notes: ["1:t0", "2:t1", "3:t2", "4:t3", "5:t0"], said: 5 } } });
  }),
);

it.effect("BREAKS T2: a store that appends a record twice (a retry after a lost answer) makes one background step count four times", () =>
  Effect.gen(function* () {
    const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
    const P = Program.make("p", { inputs: { go: Schema.Struct({}) }, events: {} });
    const live = Program.implement(P, { inputs: { go: () => count.update((n) => n + 1) } });
    const disk = Store.makeDisk();
    let repeats = 3;
    const raw = {
      append: (name: string, record: string) =>
        Effect.sync(() => {
          const twice = record.includes('"_tag":"step"') && repeats-- > 0;
          disk.set(name, [...(disk.get(name) ?? []), record, ...(twice ? [record] : [])]);
        }),
      read: (name: string, from: number) => Effect.sync(() => (disk.get(name) ?? []).slice(from)),
    };
    const total = yield* Effect.scoped(
      Effect.gen(function* () {
        const process = yield* Process.make(live, "p");
        yield* process.run(count.update((n) => n + 1)); // once
        return yield* process.read(count);
      }),
    ).pipe(Effect.provideService(Store.Store, Store.make(raw)));
    expect(total).toBe(4); // three appends were doubled, and each doubled append was taken for a loss
  }),
);

it.effect("CONFIRMED: a half line in the middle or a blank line is refused by name, and CRLF or a lost last newline are read", () =>
  Effect.gen(function* () {
    const lines = yield* quiet;
    const folder = temp();
    const file = Path.join(folder, "n.jsonl");
    const tryIt = (text: string) => {
      Fs.writeFileSync(file, text);
      return Effect.exit(onFile(folder, Effect.gen(function* () {
        const process = yield* Process.make(NotesLive, "n");
        yield* process.call("find", { text: "" });
        return (yield* process.read(notes)).length;
      })));
    };
    const whole = lines.map((line) => `${line}\n`);
    expect(yield* tryIt(whole.join("").slice(0, -1))).toMatchObject({ _tag: "Success", value: 4 });
    const mid = [...whole];
    mid[4] = whole[4]!.slice(0, 40);
    expect(why(yield* tryIt(mid.join("")))).toMatchObject({ _tag: "Corrupt", index: 4 });
    expect(why(yield* tryIt([...whole.slice(0, 4), "\n", ...whole.slice(4)].join("")))).toMatchObject({ _tag: "Corrupt", index: 4 });
    expect(yield* tryIt(whole.join("").replaceAll("\n", "\r\n"))).toMatchObject({ _tag: "Success", value: 4 });
    Fs.rmSync(folder, { recursive: true });
  }),
);
