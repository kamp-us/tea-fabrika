import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";

import { Process, Store } from "../kernel/index.ts";
import { NotesLive } from "../programs/notes.ts";
import { WatchLive, Worktree } from "../programs/watch.ts";
import { life } from "./support.ts";

const script = [
  ["save", { text: "one" }],
  ["save", { text: "two" }],
  ["archive", { id: 1 }],
  ["undo", {}],
  ["find", { text: "" }],
  ["redo", {}],
  ["save", { text: "three" }],
  ["archive", { id: 9 }],
] as const;

it.effect("Law 1: a stop at any step is the same run as no stop", () =>
  Effect.gen(function* () {
    const run = (stops: ReadonlySet<number>) =>
      Effect.gen(function* () {
        let disk = Store.makeDisk();
        let at = 0;
        while (at < script.length) {
          // The state goes through text: the next life starts from the JSON of the disk and nothing else.
          disk = new Map(JSON.parse(JSON.stringify([...disk])));
          yield* life(
            disk,
            Effect.gen(function* () {
              const process = yield* Process.make(NotesLive, "notes-1");
              do {
                const [name, payload] = script[at]!;
                yield* process.call(name, payload as never, { id: `m${at}` });
                at++;
              } while (at < script.length && !stops.has(at));
            }),
          );
        }
        // A step's key is a random name for that one try. Everything else must match.
        return disk.get("notes-1")?.map((line) => ({ ...JSON.parse(line), key: undefined }));
      });
    const straight = yield* run(new Set());
    expect(straight).toHaveLength(1 + 2 * script.length);
    for (let stop = 1; stop < script.length; stop++) expect(yield* run(new Set([stop])), `stop at ${stop}`).toEqual(straight);
    expect(yield* run(new Set(script.map((_, at) => at)))).toEqual(straight);
  }),
);

it.effect("Law 2: a step that runs again does not ask the outside world again", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    let asked = 0;
    const host = Worktree.of({
      changes: () => Effect.sync(() => [{ path: "a.ts", change: `c${++asked}` }]),
    });
    const open = Effect.provideService(Process.make(WatchLive("src", "1000 days"), "watch-1"), Worktree, host);
    const first = yield* life(disk, Effect.flatMap(open, (process) => process.call("scan", {}, { id: "s1" })));
    const askedThen = asked;
    // Take the step's record away, as if the machine died after the host answered and before the step was saved.
    const log = disk.get("watch-1") ?? [];
    disk.set("watch-1", log.filter((line) => !(line.includes('"step"') && line.includes('"input":"s1"'))));
    const again = yield* life(disk, Effect.flatMap(open, (process) => process.call("scan", {}, { id: "s1" })));
    expect(again).toEqual(first); // the code ran again, with the recorded answer
    expect(asked).toBe(askedThen); // and the host was not asked for this input again
  }),
);
