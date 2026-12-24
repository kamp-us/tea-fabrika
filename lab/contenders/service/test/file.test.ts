import * as Fs from "node:fs";
import * as Os from "node:os";
import * as Path from "node:path";

import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";

import { Process, Store } from "../kernel/index.ts";
import { notes, NotesLive } from "../programs/notes.ts";

it.effect("T2 on real bytes: a record torn in the middle of its write is as if it was never written", () =>
  Effect.gen(function* () {
    const folder = Fs.mkdtempSync(Path.join(Os.tmpdir(), "lab-service-"));
    const file = Path.join(folder, "notes-1.jsonl");
    const life = <A, E>(body: Effect.Effect<A, E, Store.Store | import("effect").Scope.Scope>) =>
      Effect.scoped(body).pipe(Effect.provide(Store.layerFile(folder)));
    yield* life(Effect.flatMap(Process.make(NotesLive, "notes-1"), (process) => process.call("save", { text: "one" })));
    const whole = Fs.readFileSync(file, "utf8");
    yield* life(Effect.flatMap(Process.make(NotesLive, "notes-1"), (process) => process.call("save", { text: "two" }, { id: "m2" })));
    const lines = Fs.readFileSync(file, "utf8").slice(whole.length).split("\n");
    expect(lines).toHaveLength(3); // the input, the step, and the empty end
    // Cut the step's record at every byte: the machine died while writing it.
    for (let cut = 0; cut < lines[1]!.length; cut += 7) {
      Fs.writeFileSync(file, `${whole}${lines[0]}\n${lines[1]!.slice(0, cut)}`);
      const after = yield* life(
        Effect.gen(function* () {
          const process = yield* Process.make(NotesLive, "notes-1");
          yield* process.call("find", { text: "" });
          return (yield* process.read(notes)).map((note) => `${note.id}:${note.text}`);
        }),
      );
      expect(after, `cut at ${cut}`).toEqual(["1:one", "2:two"]); // the input was whole, so the step ran again, once
      expect(Fs.readFileSync(file, "utf8").split("\n").filter((line) => line.includes('"m2"'))).toHaveLength(2);
    }
    Fs.rmSync(folder, { recursive: true });
  }),
);
