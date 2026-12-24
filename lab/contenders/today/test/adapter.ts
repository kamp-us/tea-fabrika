/** Today's product as the conformance suite drives it. */
import { join } from "node:path";

import { Context, Effect } from "effect";

import type { Driver, Host } from "../../../conformance/driver.ts";
import * as App from "../host/app.ts";
import * as Disk from "../host/disk.ts";
import * as Brief from "../programs/brief.fab.ts";
import * as Notes from "../programs/notes-undo.fab.ts";
import * as Watch from "../programs/watch-full.fab.ts";

const notes = App.load(Notes);
const watch = App.load(Watch);
const brief = App.load(Brief);

const connections: ReadonlyArray<App.Connection> = [
  { from: "notes-a", event: "found", to: "brief", input: "heard", map: ({ text, notes }) => ({ text, notes }) },
  { from: "watch", event: "changed", to: "brief", input: "changed", map: ({ path, change }) => ({ path, change }) },
];

export const world = (disk: Disk.Disk, host: Host) =>
  App.open(disk, {
    programs: [notes, watch, brief],
    start: [
      { name: "notes-a", program: notes },
      { name: "notes-b", program: notes },
      { name: "watch", program: watch, args: { folder: "repo", every: 3_600_000 } },
      { name: "brief", program: brief },
    ],
    connections,
    services: Context.make(Watch.Worktree, {
      contract: Watch.changes,
      call: ({ folder }: { readonly folder: string }) => Effect.promise(() => host.changes(folder)),
    } as never) as Context.Context<never>,
  });

const slim = (notes: ReadonlyArray<{ id: number; text: string }>) => notes.map(({ id, text }) => ({ id, text }));
const canonical = ({ name, data }: App.Event) => {
  if (name === "saved") return { tag: name, data: { id: data.id, text: data.text } };
  if (name === "archived") return { tag: name, data: { id: data.id } };
  if (name === "found" || name === "matched") return { tag: name, data: { ...data, notes: slim(data.notes) } };
  return { tag: name, data };
};

export const driver = (grain: Disk.Grain = "commit"): Driver => ({
  name: `today-${grain}`,
  can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  start: async (dir, host) => {
    const disk = Disk.open(join(dir, "ledger.db"), grain);
    const app = await world(disk, host);
    return {
      send: async (process, input) => {
        const result = await app.send(process, input.id, { _tag: input.tag, data: input.data });
        if (result !== "done") throw new Error(`${process} ${input.tag}: the step was ${result}`);
      },
      settle: app.settle,
      said: async (process) => (await app.events(process)).map(canonical),
      kill: app.kill,
      killAtStorageCall: disk.killAt,
    };
  },
});
