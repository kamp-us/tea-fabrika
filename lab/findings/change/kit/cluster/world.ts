import { readFileSync } from "node:fs";
import { join } from "node:path";

// Starts the programs over one SQLite file. You should not need to change this file.
import { Context, Effect, Layer } from "effect";

import { layer } from "./kernel.ts";
import { Brief, BriefLive } from "./programs/brief.ts";
import { Notes, NotesLive } from "./programs/notes.ts";
import { wiring } from "./wiring.ts";
import { type Event, run, type World } from "./world-api.ts";

// The kernel's own list of connections, found by its key.
const Wired = Context.Reference<ReadonlyArray<any>>("kalfa/Connections", {
  defaultValue: () => [],
});
/** The names of all events that a program declares. */
const names = (file: string) =>
  [
    ...readFileSync(new URL(`./programs/${file}.ts`, import.meta.url), "utf8").matchAll(
      /\bevent\(\s*["'`]([^"'`]+)/g,
    ),
  ].map((m) => m[1]!);

export const open = (folder: string): Promise<World> => {
  const heard: Record<string, Array<Event>> = { notes: [], brief: [] };
  // Hears every event of both processes, for `said`: one more connection for each, that only writes it down.
  const listeners = [
    ["Notes/notes", "notes"],
    ["Brief/brief", "brief"],
  ].flatMap(([from, name]) =>
    [...new Set(names(name!))].map((event) => ({
      from,
      event,
      deliver: (_key: string, value: unknown) =>
        Effect.sync(
          () => void heard[name!]!.push({ event, data: JSON.parse(JSON.stringify(value)) }),
        ),
    })),
  );
  const ears = Layer.effect(
    Wired,
    Effect.map(Effect.service(Wired), (real) => [...real, ...listeners]),
  );
  return run(
    Layer.mergeAll(NotesLive, BriefLive).pipe(
      Layer.provide(ears.pipe(Layer.provide(wiring))),
      Layer.provideMerge(
        layer({
          filename: join(folder, "db.sqlite"),
          shardingConfig: { entityMessagePollInterval: "100 millis" },
        }),
      ),
    ) as Layer.Layer<any>,
    Effect.gen(function* () {
      const clients = {
        notes: (yield* Notes.client)("notes"),
        brief: (yield* Brief.client)("brief"),
      } as Record<string, any>;
      return {
        send: (name: string, input: string, payload: any, id: string) =>
          Effect.gen(function* () {
            const before = heard[name]!.length;
            const failed: Array<Event> = [];
            // A typed error is an answer too: it is shown as an event with its tag as the name.
            yield* (
              clients[name][input]({ ...payload, key: id }) as Effect.Effect<unknown, any>
            ).pipe(
              Effect.catchIf(
                (error: any) =>
                  /^[A-Z]/.test(error?._tag ?? "") &&
                  !/^(Persistence|Mailbox|Entity|Malformed|Already|Rpc)/.test(error._tag),
                (error: any) =>
                  Effect.sync(() => {
                    const { _tag, ...data } = JSON.parse(JSON.stringify(error));
                    failed.push({ event: _tag[0].toLowerCase() + _tag.slice(1), data });
                  }),
              ),
              Effect.timeout("10 seconds"),
            );
            return [...heard[name]!.slice(before), ...failed];
          }),
        heard: { notes: () => heard["notes"]!, brief: () => heard["brief"]! },
        settle: Effect.sleep("800 millis"),
      };
    }) as Effect.Effect<any, any, any>,
  );
};
