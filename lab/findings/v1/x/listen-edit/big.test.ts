/** A first build's record of 2.4 MB of notes. A `retell` that said all of them in one step could not open it. */
import { expect, it } from "vitest";

import { open as firstC2 } from "../../study/notes/c2/open.ts";
import { open as firstRival } from "../../study/notes/rival/open.ts";
import { folder } from "../../test/kit.ts";
import { open as c2 } from "./c2/open.ts";
import { open as rival } from "./rival/open.ts";

for (const [name, before, after] of [
  ["candidate 2", firstC2, c2],
  ["the rival", firstRival, rival],
] as const)
  it(`${name}: 600 long notes are all heard, and only once`, { timeout: 30_000 }, async () => {
    const dir = folder();
    const old = await before(dir);
    const text = `a.ts ${"x".repeat(4000)}`;
    for (let n = 0; n < 600; n++) await old.send(`s${n}`, "save", { text });
    await old.close();
    const times: number[] = [];
    for (let n = 0; n < 2; n++) {
      const started = performance.now();
      const app = await after(dir);
      expect(await app.send("c", "connect", {})).toEqual({ ok: { heard: 600 } });
      times.push(Math.round(performance.now() - started));
      await app.close();
    }
    process.stderr.write(`${name}: first open ${times[0]} ms, second ${times[1]} ms\n`);
  });
