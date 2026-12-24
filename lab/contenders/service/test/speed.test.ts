import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";

import { Process, Store } from "../kernel/index.ts";
import { NotesLive } from "../programs/notes.ts";
import { life } from "./support.ts";

it.live("speed: start one process, take 1,000 inputs, start it again", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    const times: Record<string, number> = {};
    const timed = <A, E, R>(name: string, body: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const from = performance.now();
        const result = yield* body;
        times[name] = Math.round((performance.now() - from) * 10) / 10;
        return result;
      });
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* timed("start, empty (ms)", Process.make(NotesLive, "notes-1"));
        yield* timed(
          "1,000 find inputs, one after another (ms)",
          Effect.forEach(Array.from({ length: 1000 }), () => process.call("find", { text: "x" }), { discard: true }),
        );
      }),
    );
    yield* life(disk, timed("start, 2,001 records to fold (ms)", Process.make(NotesLive, "notes-1")));
    process.stderr.write(`speed ${JSON.stringify(times)}\n`);
    expect(disk.get("notes-1")).toHaveLength(2001);
  }),
);
