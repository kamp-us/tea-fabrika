/**
 * What an answer of 100 and of 10,000 rows costs, on each wiring. `view` is a call in the same process, `door` is
 * JSON text in and JSON text out, and `client` is upstream's typed client over that door. The wirings take turns.
 * `TIMES=1` writes `times.json`.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

import { folder } from "../../test/kit.ts";
import { start } from "./client.ts";
import { type Wiring, wirings } from "./program.ts";
import { serve } from "./serve.ts";

type App = Awaited<ReturnType<typeof start>>;
const rounds = process.env.TIMES === undefined ? 3 : 200;
const middle = (all: Array<number>) => all.sort((a, b) => a - b)[Math.floor(all.length / 2)]!;

it("a large answer on each wiring", { timeout: 120_000 }, async () => {
  const times: Record<string, Record<string, Record<string, number>>> = {};
  for (const n of [100, 10_000]) {
    const apps: Array<{ readonly wiring: Wiring; readonly app: App }> = [];
    for (const wiring of Object.keys(wirings) as Array<Wiring>) {
      const app = await start(folder(), wiring, serve, false);
      await app.tell("fill", { n });
      apps.push({ wiring, app });
    }
    const body = JSON.stringify({
      _tag: "Request",
      id: 0,
      tag: "read:rows",
      payload: null,
      headers: [],
    });
    const ways = (app: App) => ({
      view: async () => ((await app.run(app.p.view("read:rows"))) as Array<unknown>).length,
      door: async () => {
        const text = await (
          await app.handler(new Request("http://door/", { method: "POST", body }))
        ).text();
        return text.split('"text"').length - 1;
      },
      client: async () => {
        const exit = await app.call((client) => client["read:rows"]());
        return exit._tag === "Success" ? exit.value.length : -1;
      },
    });
    const taken = new Map<string, Array<number>>();
    for (let round = -Math.ceil(rounds / 4); round < rounds; round++)
      for (let turn = 0; turn < apps.length; turn++) {
        const { app, wiring } = apps[(turn + Math.abs(round)) % apps.length]!;
        for (const [way, call] of Object.entries(ways(app))) {
          const from = performance.now();
          const rows = await call();
          const took = performance.now() - from;
          expect(rows).toBe(n);
          if (round < 0) continue;
          const key = `${way} ${wiring}`;
          taken.set(key, [...(taken.get(key) ?? []), took]);
        }
      }
    for (const [key, all] of taken) {
      const [way, wiring] = key.split(" ") as [string, string];
      ((times[n] ??= {})[way] ??= {})[wiring] = Number(middle(all).toFixed(3));
    }
  }
  if (process.env.TIMES !== undefined)
    writeFileSync(join(import.meta.dirname, "times.json"), `${JSON.stringify(times, null, 1)}\n`);
});
