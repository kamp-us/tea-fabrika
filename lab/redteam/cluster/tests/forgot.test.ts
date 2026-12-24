// What the three forgotten lines of ../types.ts cost at run time.
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";
import { Notes, NotesLive } from "../../../contenders/cluster/programs/notes.ts";
import { file, life, logs, rows, stored, wait, world } from "../lab.ts";
import { Forgot, ForgotLive, wire } from "../types.ts";

it.live("a program without the two annotations and the primary key compiles, runs, and has none of the guarantees", () =>
  Effect.gen(function* () {
    const f = file();
    logs.length = 0;
    yield* life(world(f, [NotesLive, ForgotLive as any], { wires: [wire] }), Effect.gen(function* () {
      const forgot = (yield* Forgot.client)("f");
      const note = { key: "same", id: 1, text: "x", archived: false };
      yield* forgot.heard(note);
      yield* forgot.heard(note);
      yield* (yield* Notes.client)("mine").save({ key: "1", text: "through a connection" });
      yield* wait(300);
    }) as any);
    expect(stored(f, "Forgot/f/seen")).toEqual(["x", "x"]); // one key, two steps
    // And the event of a save that succeeded never reached it. No error, no log line, nothing waiting on disk.
    expect(stored(f, "Notes/mine/notes").length).toBe(1);
    expect(rows(f, "SELECT count(*) AS n FROM cluster_messages WHERE entity_type = 'Forgot'")[0].n).toBe(0); // no inbox
    expect(logs).toEqual([]);
  }) as Effect.Effect<void>);
