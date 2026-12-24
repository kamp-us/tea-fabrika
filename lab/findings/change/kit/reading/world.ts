// Starts the programs over saved files. You should not need to change this file.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { Effect, Layer, Stream } from "effect";

import { Journal, Process } from "./kalfa/index.ts";
import { Brief, BriefLayer } from "./programs/Brief.ts";
import { Notes, NotesLayer } from "./programs/Notes.ts";
import { wire } from "./wiring.ts";
import { type Event, run, type World } from "./world-api.ts";

const event = (said: any): Event => {
  const { _tag, ...data } = JSON.parse(JSON.stringify(said));
  return { event: _tag, data };
};

export const open = (folder: string): Promise<World> => {
  const file = (process: string) => join(folder, `${process}.jsonl`);
  const journal = Layer.succeed(Journal.Journal, {
    read: (process) =>
      Effect.sync(() =>
        existsSync(file(process))
          ? readFileSync(file(process), "utf8")
              .split("\n")
              .filter((line) => line !== "")
          : [],
      ),
    append: (process, line) => Effect.sync(() => appendFileSync(file(process), `${line}\n`)),
  });
  return run(
    Layer.mergeAll(NotesLayer, BriefLayer).pipe(Layer.provideMerge(journal)),
    Effect.gen(function* () {
      const notes = yield* Process.make(Notes, { id: "notes" });
      const brief = yield* Process.make(Brief, { id: "brief" });
      const all = { notes, brief } as Record<string, Process.Process<any>>;
      const heard: Record<string, Array<Event>> = { notes: [], brief: [] };
      for (const name of ["notes", "brief"]) {
        const before = yield* journalLength(file(name));
        yield* all[name]!.events.pipe(
          Stream.drop(before),
          Stream.runForEach((said) => Effect.sync(() => heard[name]!.push(event(said)))),
          Effect.forkScoped,
        );
      }
      yield* wire(notes, brief);
      return {
        send: (name, input, payload, id) =>
          Effect.map(
            all[name]!.send(input as never, payload as never, { id }) as Effect.Effect<
              ReadonlyArray<unknown>,
              unknown
            >,
            (said) => said.map(event),
          ).pipe(Effect.tap(Effect.sleep("5 millis"))),
        heard: { notes: () => heard["notes"]!, brief: () => heard["brief"]! },
        settle: Effect.sleep("150 millis"),
      };
    }),
  );
};

/** How many events the file already holds. */
const journalLength = (path: string) =>
  Effect.sync(() =>
    existsSync(path)
      ? readFileSync(path, "utf8")
          .split("\n")
          .filter((line) => line !== "")
          .reduce((n, line) => n + JSON.parse(line).events.length, 0)
      : 0,
  );
