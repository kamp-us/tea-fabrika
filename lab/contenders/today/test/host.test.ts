/** The harness itself: its fast reader says what the product's own reader says. */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

import { draw } from "../../../conformance/model.ts";
import * as Disk from "../host/disk.ts";
import { world } from "./adapter.ts";
import { folder } from "./support.ts";

it("the harness reads the same events as ProcessLedger.publications, in the same order", async () => {
  for (const seed of [3, 4]) {
    const dir = join(folder(), String(seed));
    mkdirSync(dir);
    let answer: any = [];
    const app = await world(Disk.open(join(dir, "ledger.db")), { changes: async () => answer });
    let n = 0;
    for (const op of draw(seed, 30, { undo: true, watch: true, brief: true })) {
      if (op.on === "watch") answer = op.host;
      const { on, tag, note, host, ...data } = op as any;
      await app.send(on, `op-${n++}`, { _tag: tag, data: tag === "archive" ? { id: note + 1 } : data });
      await app.settle();
    }
    for (const name of ["notes-a", "notes-b", "watch", "brief"])
      expect(await app.events(name)).toEqual(await app.publications(name));
    await app.kill();
  }
});
